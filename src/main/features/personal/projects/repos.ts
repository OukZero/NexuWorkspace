import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { PersonalPiRepo, PersonalPiState, PersonalPlanProject } from '../../../../shared/types'
import { listExclusions, normFolder, normProject, within } from '../activity/exclusions'
import { assertAuthorizable, getGuardEnv, whyForbidden } from '../conversations/guard'
import { effectivePermissions } from '../conversations/permissions'
import { canonicalDir } from '../conversations/paths'
import { deleteKnowledge, inTx, markPurge, purgeKnowledge, purgePrefix, revokeKnowledge } from './purge'

/**
 * Registro de Project Intelligence. La AUTORIDAD de qué carpetas se pueden leer es `pai_projects` (acceso global) y, para una
 * conversación, el mínimo con su permiso (`effectivePermissions`). `pai_pi_repos` solo guarda el estado técnico del análisis:
 * una fila ahí NUNCA autoriza nada; cada operación vuelve a consultar el proyecto, el disco y las exclusiones.
 * Registrar un repo para análisis es una acción explícita del usuario (no basta con autorizar la carpeta).
 */
interface RepoRow {
  project_id: number
  root: string
  state: PersonalPiState
  analyzer_version: number
  files_total: number
  files_indexed: number
  files_skipped: number
  last_analysis_at: number
  error: string
  purge_pending: number
  scan_id: number
  last_started_at: number
  created_at: number
}
interface ProjectRow {
  id: number
  name: string
  path: string
  access: 'none' | 'read' | 'write'
}

/** Lo que obtiene quien pasa la autorización: ruta real revalidada y subcarpetas excluidas (relativas, con «/»). */
export interface RepoAuth {
  projectId: number
  name: string
  root: string
  excludedRel: string[]
}

export class RepoDenied extends Error {}

/** Única regla de «hay un análisis utilizable»: la comparten el resumen de proyecto y la planificación. */
export const analysisUsable = (state: string, analyzedAt: number): boolean => analyzedAt > 0 && (state === 'updated' || state === 'stale')

const relOf = (root: string, abs: string): string => path.relative(root, abs).split(path.sep).join('/')

export function createRepoRegistry(conn: DatabaseSync, now: () => number = Date.now) {
  const project = (id: number): ProjectRow | undefined => conn.prepare('SELECT id, name, path, access FROM pai_projects WHERE id = ?').get(Number(id)) as ProjectRow | undefined
  const repo = (id: number): RepoRow | undefined => conn.prepare('SELECT * FROM pai_pi_repos WHERE project_id = ?').get(Number(id)) as RepoRow | undefined

  /** Decide si el repo se puede usar AHORA. No modifica nada. `block`: debe quedar bloqueado en el registro. */
  function evaluate(p: ProjectRow | undefined, r: RepoRow | undefined): { ok: true; auth: RepoAuth } | { ok: false; reason: string; block: boolean; purge: boolean } {
    const no = (reason: string, block = false, purge = false) => ({ ok: false as const, reason, block, purge })
    if (!p) return no('El proyecto ya no está autorizado.', true, true)
    if (!r) return no('El proyecto no está registrado para análisis.')
    if (r.purge_pending) return no('Hay una purga pendiente: el conocimiento está bloqueado hasta completarla.')
    if (r.state === 'no_access') return no(r.error || 'El análisis de este proyecto está desactivado.')
    if (p.access === 'none') return no('El proyecto no tiene permiso de lectura.', true, true)
    let real: string
    try {
      real = canonicalDir(p.path)
    } catch {
      return no('La carpeta ya no existe o no es válida.', true)
    }
    if (normFolder(real) !== normFolder(p.path) || normFolder(real) !== normFolder(r.root)) return no('La ruta de la carpeta cambió: se bloquea hasta que la vuelvas a registrar.', true)
    if (whyForbidden(real, getGuardEnv())) return no('Ubicación sensible: no se puede analizar.', true)
    const ex = listExclusions(conn)
    const n = normFolder(real)
    if (ex.some((e) => (e.kind === 'folder' && within(n, e.value)) || (e.kind === 'project' && e.value === normProject(p.name)))) return no('Excluida por privacidad.', true, true)
    const excludedRel = ex.filter((e) => e.kind === 'folder' && within(e.value, n) && e.value !== n).map((e) => relOf(n, e.value))
    return { ok: true, auth: { projectId: p.id, name: p.name, root: real, excludedRel } }
  }

  const block = (id: number, reason: string): void =>
    void conn.prepare("UPDATE pai_pi_repos SET state = 'no_access', error = ?, updated_at = ? WHERE project_id = ?").run(reason, now(), Number(id))

  /** Autoriza una operación sobre el repo (indexar). Lanza `RepoDenied`; si el motivo es permanente bloquea el registro. */
  function authorize(projectId: number): RepoAuth {
    const e = evaluate(project(projectId), repo(projectId))
    if (e.ok) return e.auth
    if (e.block && repo(projectId)) {
      if (e.purge) revokeKnowledge(conn, projectId, now())
      block(projectId, e.reason)
    }
    throw new RepoDenied(e.reason)
  }

  const toInfo = (p: ProjectRow, r: RepoRow): PersonalPiRepo => {
    const e = evaluate(p, r)
    return {
      projectId: p.id,
      name: p.name,
      path: p.path,
      access: p.access,
      state: r.state,
      authorized: e.ok,
      reason: e.ok ? '' : e.reason,
      registeredAt: r.created_at,
      lastAnalysisAt: r.last_analysis_at,
      filesIndexed: r.files_indexed,
      purgePending: !!r.purge_pending,
      error: r.error,
      filesTotal: r.files_total,
      filesSkipped: r.files_skipped,
      scanning: r.state === 'indexing',
      lastStartedAt: r.last_started_at
    }
  }

  /**
   * Barrera de solo lectura para usar DENTRO de una transacción: no modifica, no purga, no lanza ni abre transacciones (`authorize`
   * puede hacer las tres cosas). Con `scanId` exige además que esa pasada siga siendo la vigente (`state='indexing'` y mismo `scan_id`):
   * una revocación, un registro nuevo o una pasada posterior la invalidan. Nunca autoriza solo por la fila de `pai_pi_repos`.
   */
  function check(projectId: number, scanId?: number): { ok: true; auth: RepoAuth } | { ok: false; reason: string; superseded: boolean } {
    const r = repo(projectId)
    const e = evaluate(project(projectId), r)
    if (!e.ok) return { ok: false, reason: e.reason, superseded: false }
    if (scanId !== undefined && (!r || r.state !== 'indexing' || r.scan_id !== Number(scanId))) return { ok: false, reason: 'La pasada ya no es la vigente.', superseded: true }
    return { ok: true, auth: e.auth }
  }

  /** ¿Se puede planificar sobre este repo AHORA? Solo consulta: no bloquea ni purga. */
  function readiness(projectId: number): PersonalPlanProject {
    const p = project(projectId)
    const r = repo(projectId)
    const name = p?.name ?? 'proyecto'
    const res = (state: PersonalPlanProject['state'], reason: string, stale = false): PersonalPlanProject => ({ projectId: Number(projectId), name, state, stale, reason })
    if (!p) return res('revoked', 'El proyecto ya no está autorizado.')
    if (!r) return res('unregistered', `«${name}» no está preparado para análisis: en «Carpetas autorizadas» pulsa «Preparar para análisis» y después «Explorar».`)
    const e = evaluate(p, r)
    if (!e.ok) return res('revoked', `«${name}» no está disponible: ${e.reason}`)
    if (r.state === 'indexing') return res('exploring', `«${name}» se está explorando: podrás planificar cuando termine.`)
    if (analysisUsable(r.state, r.last_analysis_at)) return res('ready', '', r.state === 'stale')
    if (r.state === 'error') return res('error', `El análisis de «${name}» terminó con error${r.error ? ` (${r.error})` : ''}: vuelve a explorarlo en «Carpetas autorizadas».`)
    if (r.state === 'cancelled') return res('incomplete', `La exploración de «${name}» no terminó: vuelve a explorarlo en «Carpetas autorizadas».`)
    return res('pending', `«${name}» todavía no se ha explorado: pulsa «Explorar» en «Carpetas autorizadas».`)
  }

  return {
    authorize,
    check,
    readiness,

    /** Permiso para una conversación: el repo debe estar autorizado Y la conversación debe tenerlo (mínimo de ambos). */
    authorizeForConversation(convId: string, projectId: number): RepoAuth & { access: 'read' | 'write' } {
      const auth = authorize(projectId)
      const f = effectivePermissions(conn, convId).folders.find((x) => x.projectId === Number(projectId))
      if (!f) throw new RepoDenied('La conversación no tiene acceso a este proyecto.')
      return { ...auth, access: f.access }
    },

    /** Registra para análisis un proyecto YA autorizado. No lee archivos. */
    register(projectId: number): PersonalPiRepo {
      const p = project(projectId)
      if (!p) throw new Error('El proyecto no está autorizado.')
      if (p.access === 'none') throw new Error('El proyecto no tiene permiso de lectura.')
      const real = canonicalDir(p.path) // vuelve a validar en main: la ruta guardada pudo cambiar
      if (normFolder(real) !== normFolder(p.path)) throw new Error('La ruta de la carpeta cambió: vuelve a añadirla.')
      assertAuthorizable(real, getGuardEnv())
      const ex = listExclusions(conn)
      const n = normFolder(real)
      if (ex.some((e) => (e.kind === 'folder' && within(n, e.value)) || (e.kind === 'project' && e.value === normProject(p.name)))) throw new Error('El proyecto está excluido por privacidad.')
      const cur = repo(p.id)
      if (cur && (cur.state !== 'no_access' || cur.purge_pending)) throw new Error('El proyecto ya está registrado para análisis.')
      const t = now()
      inTx(conn, () => {
        if (cur) {
          conn
            .prepare("UPDATE pai_pi_repos SET root = ?, state = 'pending', error = '', purge_pending = 0, revoked_at = 0, analyzer_version = 0, last_analysis_at = 0, updated_at = ? WHERE project_id = ?")
            .run(real, t, p.id)
        } else {
          conn.prepare("INSERT INTO pai_pi_repos (project_id, root, state, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)").run(p.id, real, t, t)
        }
      })
      return toInfo(p, repo(p.id) as RepoRow)
    },

    /** Deja de analizar el proyecto (sigue autorizado): borra todo lo derivado y el registro técnico. */
    unregister(projectId: number): true {
      if (!repo(projectId)) throw new Error('El proyecto no está registrado para análisis.')
      revokeKnowledge(conn, projectId, now())
      inTx(conn, () => conn.prepare('DELETE FROM pai_pi_repos WHERE project_id = ?').run(Number(projectId)))
      return true
    },

    list(): PersonalPiRepo[] {
      const rs = conn.prepare('SELECT * FROM pai_pi_repos ORDER BY project_id').all() as unknown as RepoRow[]
      const out: PersonalPiRepo[] = []
      for (const r of rs) {
        const p = project(r.project_id)
        if (p) out.push(toInfo(p, r)) // sin proyecto no se muestra: `recover()` lo purga
      }
      return out
    },

    /** Reintenta purgas interrumpidas y elimina cualquier resto huérfano (sin proyecto, sin archivo o sin repo). */
    recover(): { resumed: number; orphans: number } {
      let resumed = 0
      let orphans = 0
      for (const r of conn.prepare('SELECT project_id FROM pai_pi_repos WHERE purge_pending = 1').all() as { project_id: number }[]) {
        purgeKnowledge(conn, r.project_id, now())
        resumed++
      }
      for (const r of conn.prepare('SELECT project_id FROM pai_pi_repos').all() as { project_id: number }[]) {
        if (project(r.project_id)) continue
        inTx(conn, () => {
          deleteKnowledge(conn, r.project_id)
          conn.prepare('DELETE FROM pai_pi_repos WHERE project_id = ?').run(r.project_id)
        })
        orphans++
      }
      orphans += inTx(conn, () => {
        let n = 0
        n += Number(conn.prepare('DELETE FROM pai_pi_files WHERE project_id NOT IN (SELECT project_id FROM pai_pi_repos)').run().changes)
        n += Number(conn.prepare('DELETE FROM pai_pi_items WHERE project_id NOT IN (SELECT project_id FROM pai_pi_repos) OR (file_id IS NOT NULL AND file_id NOT IN (SELECT id FROM pai_pi_files))').run().changes)
        n += Number(conn.prepare('DELETE FROM pai_pi_relations WHERE project_id NOT IN (SELECT project_id FROM pai_pi_repos) OR file_id NOT IN (SELECT id FROM pai_pi_files)').run().changes)
        return n
      })
      return { resumed, orphans }
    },

    /**
     * Aplica las exclusiones de privacidad al conocimiento ya guardado (retroactivo). Idempotente; se llama tras añadir una
     * exclusión. Aunque no se llamara, `authorize` las comprueba en cada uso: esto además borra lo derivado.
     */
    enforceExclusions(): { purged: number; scrubbed: number } {
      let purged = 0
      let scrubbed = 0
      for (const r of conn.prepare('SELECT * FROM pai_pi_repos').all() as unknown as RepoRow[]) {
        const p = project(r.project_id)
        if (!p) continue
        const ex = listExclusions(conn)
        const n = normFolder(r.root)
        if (ex.some((e) => (e.kind === 'folder' && within(n, e.value)) || (e.kind === 'project' && e.value === normProject(p.name)))) {
          if (r.state !== 'no_access' || r.purge_pending || r.files_total) {
            revokeKnowledge(conn, p.id, now())
            block(p.id, 'Excluida por privacidad.')
            purged++
          }
          continue
        }
        for (const e of ex) if (e.kind === 'folder' && within(e.value, n) && e.value !== n) scrubbed += purgePrefix(conn, p.id, relOf(n, e.value), now())
      }
      return { purged, scrubbed }
    },

    /** Para tests y diagnóstico: ¿queda algún conocimiento de este proyecto? */
    knowledgeCount(projectId: number): number {
      const c = (t: string): number => Number((conn.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE project_id = ?`).get(Number(projectId)) as { n: number }).n)
      return c('pai_pi_files') + c('pai_pi_items') + c('pai_pi_relations')
    },

    markPurge: (projectId: number): void => markPurge(conn, projectId, now())
  }
}

export type RepoRegistry = ReturnType<typeof createRepoRegistry>
