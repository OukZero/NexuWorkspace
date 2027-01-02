import type { DatabaseSync } from 'node:sqlite'
import { reconcileExistence, runDiscovery, type ScanCtx, type ScanOutcome, type ScanProgress, type ScanStatus } from './discovery'
import { inTx } from './purge'
import type { RepoRegistry } from './repos'

/**
 * Coordina las pasadas de descubrimiento: una activa por repo, cancelación, estado/progreso y recuperación tras un cierre.
 * La identidad de la pasada vive en la base (`scan_id` + `state = 'indexing'`): una revocación, un registro nuevo, una cancelación o
 * una pasada posterior la invalidan, así que el `AbortController` es solo una optimización; lo que impide escribir a una pasada
 * vieja es la comprobación dentro de cada transacción (`repos.check(projectId, scanId)`).
 */
export interface ScanStatusInfo {
  projectId: number
  /** `indexing` solo mientras hay una pasada viva en este proceso. */
  running: boolean
  scanId: number
  startedAt: number
  finishedAt: number
  /** Resultado de la última pasada de esta sesión; `''` si no hubo ninguna. */
  outcome: ScanStatus | ''
  progress: ScanProgress | null
}

const SEQ = 'pi_scan_seq'
const MSG_INCOMPLETE = 'Pasada incompleta: alguna carpeta no se pudo leer.'
const MSG_LIMIT = 'Pasada incompleta: se alcanzó un límite de archivos o de profundidad.'
const MSG_ERROR = 'La pasada terminó con un error.'

export interface RunnerOpts {
  now?: () => number
  racyWindowMs?: number
  limits?: ScanCtx['limits']
  hooks?: ScanCtx['hooks']
}

export function createScanRunner(conn: DatabaseSync, reg: RepoRegistry, o: RunnerOpts = {}) {
  const now = o.now ?? Date.now
  const live = new Map<number, { ctl: AbortController; done: Promise<ScanOutcome>; info: ScanStatusInfo }>()
  const last = new Map<number, ScanStatusInfo>()

  const nextScanId = (): number => {
    const r = conn.prepare('SELECT value FROM pai_meta WHERE key = ?').get(SEQ) as { value: string } | undefined
    const n = (r ? Number(r.value) || 0 : 0) + 1
    conn.prepare('INSERT OR REPLACE INTO pai_meta (key, value) VALUES (?, ?)').run(SEQ, String(n))
    return n
  }
  const settle = (pid: number, scanId: number, state: 'cancelled' | 'stale' | 'error', msg: string): void => {
    // solo sale de `indexing` de ESTA pasada; si alguien la invalidó (revocación, otra pasada) no se toca nada
    conn.prepare("UPDATE pai_pi_repos SET state = ?, error = ?, updated_at = ? WHERE project_id = ? AND scan_id = ? AND state = 'indexing' AND purge_pending = 0").run(state, msg, now(), pid, scanId)
  }
  const authorizer = (pid: number) => () => void reg.authorize(pid)

  return {
    /** Lanza una pasada y vuelve enseguida. `deep` relee todos los archivos. Lanza si no está autorizado o ya hay una en curso. */
    start(projectId: number, opts: { deep?: boolean } = {}): ScanStatusInfo {
      const pid = Number(projectId)
      if (live.has(pid)) throw new Error('Ya hay una pasada en curso para este proyecto.')
      reg.authorize(pid) // revalida permiso, ruta y exclusiones (puede revocar); nunca se usa dentro de una transacción
      let scanId = 0
      let prevStartedAt = 0
      inTx(conn, () => {
        const c = reg.check(pid)
        if (!c.ok) throw new Error(c.reason)
        const r = conn.prepare('SELECT last_started_at FROM pai_pi_repos WHERE project_id = ?').get(pid) as { last_started_at: number }
        prevStartedAt = r.last_started_at
        scanId = nextScanId()
        conn.prepare("UPDATE pai_pi_repos SET state = 'indexing', scan_id = ?, last_started_at = ?, error = '', updated_at = ? WHERE project_id = ?").run(scanId, now(), now(), pid)
      })
      const ctl = new AbortController()
      const info: ScanStatusInfo = { projectId: pid, running: true, scanId, startedAt: now(), finishedAt: 0, outcome: '', progress: null }
      const done = runDiscovery({
        conn,
        projectId: pid,
        scanId,
        deep: !!opts.deep,
        prevStartedAt,
        signal: ctl.signal,
        now,
        authorize: authorizer(pid),
        check: reg.check,
        onProgress: (p) => void (info.progress = p),
        hooks: o.hooks,
        racyWindowMs: o.racyWindowMs,
        limits: o.limits
      }).then(async (out) => {
        info.outcome = out.status
        info.finishedAt = now()
        info.running = false
        info.progress = { ...out.counts, phase: 'finishing' }
        if (out.status === 'cancelled') settle(pid, scanId, 'cancelled', '')
        else if (out.status === 'limit') settle(pid, scanId, 'stale', MSG_LIMIT)
        else if (out.status === 'incomplete') settle(pid, scanId, 'stale', MSG_INCOMPLETE)
        else if (out.status === 'error') settle(pid, scanId, 'error', MSG_ERROR)
        live.delete(pid)
        last.set(pid, info)
        if (out.status === 'cancelled' || out.status === 'limit' || out.status === 'incomplete') {
          await reconcileExistence(conn, pid, authorizer(pid), reg.check).catch(() => 0) // sin leer contenido; puede revocar si ya no procede
        }
        return out
      })
      live.set(pid, { ctl, done, info })
      return { ...info }
    },

    /** Pide cancelar. La pasada termina sin barrer borrados y deja el repo como `cancelled`. */
    cancel(projectId: number): boolean {
      const l = live.get(Number(projectId))
      if (!l) return false
      l.ctl.abort()
      return true
    },

    cancelAll(): void {
      for (const l of live.values()) l.ctl.abort()
    },

    isLive: (projectId: number): boolean => live.has(Number(projectId)),

    /** Espera a que acabe la pasada en curso (pruebas y cierre ordenado). */
    async whenIdle(projectId: number): Promise<ScanOutcome | null> {
      const l = live.get(Number(projectId))
      return l ? l.done : null
    },

    status(projectId: number): ScanStatusInfo {
      const pid = Number(projectId)
      const l = live.get(pid)
      if (l) return { ...l.info, progress: l.info.progress ? { ...l.info.progress } : null }
      return last.get(pid) ?? { projectId: pid, running: false, scanId: 0, startedAt: 0, finishedAt: 0, outcome: '', progress: null }
    },

    /**
     * Tras un cierre o una restauración: un repo en `indexing` sin pasada viva se cancela (NUNCA se reanuda sola). Síncrono para que
     * la interfaz no muestre una pasada que ya no existe. Devuelve los repos recuperados.
     */
    recover(): number[] {
      const out: number[] = []
      for (const r of conn.prepare("SELECT project_id FROM pai_pi_repos WHERE state = 'indexing' AND purge_pending = 0").all() as { project_id: number }[]) {
        if (live.has(r.project_id)) continue
        conn.prepare("UPDATE pai_pi_repos SET state = 'cancelled', error = '', updated_at = ? WHERE project_id = ? AND state = 'indexing'").run(now(), r.project_id)
        out.push(r.project_id)
      }
      return out
    },

    /** Reconciliación de existencia (solo `lstat`) de los repos recuperados. Idempotente; ignora los que ya no están autorizados. */
    async reconcile(ids: number[]): Promise<number> {
      let n = 0
      for (const id of ids) n += await reconcileExistence(conn, id, authorizer(id), reg.check).catch(() => 0)
      return n
    }
  }
}

export type ScanRunner = ReturnType<typeof createScanRunner>
