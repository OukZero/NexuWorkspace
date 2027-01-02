import type { DatabaseSync } from 'node:sqlite'
import { performance } from 'node:perf_hooks'
import { inTx } from '../../purge'
import type { RepoRegistry } from '../../repos'
import { readVerified } from '../safe-read'
import { ANALYSIS_LIMITS, ANALYZER_VERSION } from '../contract'
import { buildFile, type BuildEnv } from './relation-builder'
import { addStats, createRelationStore, zeroStats, type ApplyStats } from './relation-store'
import { NO_CONFIG, buildPathIndex, parseTsconfig, resolveSpecifier } from './module-resolver'
import { fresh, type Match } from './symbol-matcher'
import type { CatalogFile, DeclItem, DesiredRel, ObservedRel, Resolution, ResolverConfig } from './types'

/**
 * Orquestación de la resolución de relaciones (F3.3.4 S3.5). Reglas:
 *  - Solo trabaja con el catálogo y las relaciones/elementos ya persistidos; la única lectura de archivos es la de los `tsconfig.json`
 *    del catálogo, por la vía segura de siempre (`readVerified`: sin enlaces, dentro del repo, con huella).
 *  - Es asíncrono y cooperativo: el cálculo puro se trocea por tiempo (`SLICE_MS`) y se cede el bucle de eventos entre trozos, de modo que
 *    Main no se bloquea; no hay un segundo motor de workers (la extracción pesada ya corre en el worker del análisis).
 *  - La autorización se vuelve a comprobar ANTES de cada lote (`reg.authorize`, fuera de transacción) y DENTRO de la transacción
 *    (`reg.check` + repo fuera de `indexing` + sellos de los archivos consultados sin cambios). Cualquier cambio → no se escribe ese lote.
 *  - Cada lote es una transacción atómica: cancelación, plazo o fallo dejan lotes completos o nada; reanudar es idempotente.
 */

export type RelationState = 'complete' | 'incomplete' | 'cancelled' | 'timeout' | 'revoked' | 'superseded' | 'error'
export interface RelationResult {
  state: RelationState
  files: number
  stats: ApplyStats
  compacted: number
  /** Cuántas relaciones por estado de resolución en este recálculo (diagnóstico agregado; sin contenido). */
  byStatus: Record<string, number>
  warnings: Record<string, number>
}

export interface RelationRunnerOptions {
  /** Archivos por lote (transacción). */
  batchFiles?: number
  /** Plazo total de una resolución. */
  deadlineMs?: number
  /** Presupuesto de tiempo continuo en el bucle de eventos antes de ceder. */
  sliceMs?: number
  now?: () => number
  /** Ganchos de prueba/observabilidad: se invocan sin datos del repo. */
  hooks?: { beforeApply?: () => void | Promise<void>; afterSlice?: () => void }
}

const SLICE_MS = 8
const BATCH_FILES = 100
const TSCONFIG_MAX = 256 * 1024
const MAX_TSCONFIGS = 200
const CACHE_CAP = 4000

const yieldLoop = (): Promise<void> => new Promise((r) => setImmediate(r))
const dirOf = (rel: string): string => (rel.lastIndexOf('/') < 0 ? '' : rel.slice(0, rel.lastIndexOf('/')))

export function createRelationRunner(conn: DatabaseSync, reg: RepoRegistry, o: RelationRunnerOptions = {}) {
  const store = createRelationStore(conn)
  const live = new Map<number, { ctl: AbortController; done: Promise<RelationResult> }>()
  const batchFiles = o.batchFiles ?? BATCH_FILES
  const sliceMs = o.sliceMs ?? SLICE_MS

  const obsStmt = conn.prepare(
    `SELECT id, file_id, relation_key, kind, target, symbol, alias, form, type_only, line, input_hash, valid, invalid_reason FROM pai_pi_relations
     WHERE file_id = ? AND origin = 'observed' AND analyzer = 'symbols' AND relation_key <> '' ORDER BY id`
  )
  const itemStmt = conn.prepare("SELECT item_key, type, name FROM pai_pi_items WHERE file_id = ? AND analyzer = 'symbols' AND valid = 1 AND invalid_reason = '' ORDER BY id")
  const sigRel = conn.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS m, COALESCE(SUM(valid), 0) AS v, COALESCE(SUM(invalid_reason = 'previous'), 0) AS p FROM pai_pi_relations WHERE file_id = ? AND origin = 'observed'")
  const sigItem = conn.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS m, COALESCE(SUM(valid), 0) AS v, COALESCE(SUM(invalid_reason = 'previous'), 0) AS p FROM pai_pi_items WHERE file_id = ? AND analyzer = 'symbols'")
  const fileById = conn.prepare('SELECT id, rel_path, hash, kind, analysis_hash, analysis_version FROM pai_pi_files WHERE id = ? AND project_id = ?')
  const repoState = conn.prepare('SELECT state FROM pai_pi_repos WHERE project_id = ?')

  const sealOf = (f: { rel: string; hash: string; analysisHash: string; analysisVersion: number }, fileId: number): string => {
    const a = sigRel.get(fileId) as Record<string, number>
    const b = sigItem.get(fileId) as Record<string, number>
    return [`${f.rel}@${f.hash}`, f.analysisHash, f.analysisVersion, a.n, a.m, a.v, a.p, b.n, b.m, b.v, b.p].join('\u0001')
  }
  const toFile = (r: Record<string, unknown>): CatalogFile => ({
    id: Number(r.id),
    rel: String(r.rel_path),
    hash: String(r.hash),
    kind: String(r.kind),
    analysisHash: String(r.analysis_hash),
    analysisVersion: Number(r.analysis_version)
  })

  async function resolveProject(pid: number, signal: AbortSignal, deadlineMs: number): Promise<RelationResult> {
    const out: RelationResult = { state: 'incomplete', files: 0, stats: zeroStats(), compacted: 0, byStatus: {}, warnings: {} }
    const warn = (c: string): void => {
      out.warnings[c] = (out.warnings[c] ?? 0) + 1
    }
    const t0 = (o.now ?? Date.now)()
    const late = (): boolean => (o.now ?? Date.now)() - t0 > deadlineMs
    const stop = (): RelationState | '' => (signal.aborted ? 'cancelled' : late() ? 'timeout' : '')

    // 1) autorización y estado del catálogo (fuera de transacción; lanza si no hay permiso)
    let auth: { root: string; excludedRel: string[] }
    try {
      auth = reg.authorize(pid)
    } catch {
      out.state = 'revoked'
      return out
    }
    const st0 = repoState.get(pid) as { state: string } | undefined
    if (!st0 || st0.state === 'indexing') {
      out.state = 'superseded'
      return out
    }
    const catalogComplete = st0.state === 'updated'

    // 2) catálogo en memoria (metadatos): índice de rutas y mapas por ruta/id. Todo archivo catalogado EXISTE, aunque no se haya analizado.
    const byRel = new Map<string, CatalogFile>()
    const byId = new Map<number, CatalogFile>()
    for (const r of conn.prepare('SELECT id, rel_path, hash, kind, analysis_hash, analysis_version FROM pai_pi_files WHERE project_id = ?').all(pid) as Record<string, unknown>[]) {
      const f = toFile(r)
      byRel.set(f.rel, f)
      byId.set(f.id, f)
    }
    const index = buildPathIndex(byRel.keys())

    // 3) configuraciones de resolución: `tsconfig.json` del catálogo, leídos con la vía segura (sin seguir enlaces ni salir del repo)
    const configs = new Map<string, ResolverConfig>()
    const tsc = [...byRel.values()].filter((f) => f.rel === 'tsconfig.json' || f.rel.endsWith('/tsconfig.json')).sort((a, b) => (a.rel < b.rel ? -1 : 1))
    if (tsc.length > MAX_TSCONFIGS) warn('tsconfig-limit')
    for (const f of tsc.slice(0, MAX_TSCONFIGS)) {
      if (stop()) break
      const dir = dirOf(f.rel)
      if (!f.hash) {
        configs.set(dir, { ...NO_CONFIG, state: 'unverifiable', dir, hash: `unreadable:${f.rel}` })
        continue
      }
      try {
        reg.authorize(pid)
      } catch {
        out.state = 'revoked'
        return out
      }
      const rd = await readVerified(auth.root, f.rel, auth.excludedRel, f.hash, TSCONFIG_MAX)
      configs.set(dir, rd.ok ? parseTsconfig(rd.content, dir, f.hash) : { ...NO_CONFIG, state: 'unverifiable', dir, hash: `unreadable:${rd.why}:${f.hash}` })
    }
    for (const f of tsc.slice(MAX_TSCONFIGS)) configs.set(dirOf(f.rel), { ...NO_CONFIG, state: 'unsupported', dir: dirOf(f.rel), hash: `limit:${f.hash}` })
    const configFor = (fromRel: string): ResolverConfig => {
      for (let d = dirOf(fromRel); ; d = dirOf(d)) {
        const c = configs.get(d)
        if (c) return c
        if (d === '') return NO_CONFIG
      }
    }
    const early = stop()
    if (early) {
      out.state = early
      return out
    }

    // 4) entorno de resolución con memoria acotada (lecturas por archivo bajo demanda: el catálogo ya tiene los datos, no se relee nada)
    const obsCache = new Map<number, { rows: ObservedRel[]; stamp: string }>()
    const declCache = new Map<number, DeclItem[]>()
    const resolveCache = new Map<string, Resolution>()
    const matchCache = { m: new Map<string, Match>() }
    const loadObs = (fileId: number): { rows: ObservedRel[]; stamp: string } => {
      let e = obsCache.get(fileId)
      if (!e) {
        if (obsCache.size > CACHE_CAP) obsCache.clear()
        const f = byId.get(fileId)
        const rows = (obsStmt.all(fileId) as Record<string, unknown>[]).map(
          (r): ObservedRel => ({
            id: Number(r.id),
            fileId: Number(r.file_id),
            key: String(r.relation_key),
            kind: r.kind as ObservedRel['kind'],
            target: String(r.target),
            symbol: String(r.symbol),
            alias: String(r.alias),
            form: String(r.form) as ObservedRel['form'],
            typeOnly: Number(r.type_only) === 1,
            line: Number(r.line),
            inputHash: String(r.input_hash),
            // `previous` explícito o implícito: la huella de entrada ya no es la del archivo (se conserva, no se confirma)
            previous: String(r.invalid_reason) === 'previous' || (!!f && String(r.input_hash) !== f.hash),
            valid: Number(r.valid) === 1,
            invalidReason: String(r.invalid_reason)
          })
        )
        e = { rows, stamp: f ? sealOf(f, fileId) : '' }
        obsCache.set(fileId, e)
      }
      return e
    }
    const env: BuildEnv = {
      file: (rel) => byRel.get(rel),
      fileById: (id) => byId.get(id),
      exportsOf: (id) => loadObs(id).rows.filter((r) => r.kind !== 'imports'),
      declsOf: (id) => {
        let d = declCache.get(id)
        if (!d) {
          if (declCache.size > CACHE_CAP) declCache.clear()
          d = (itemStmt.all(id) as Record<string, unknown>[]).map((r) => ({ key: String(r.item_key), type: String(r.type), name: String(r.name) }))
          declCache.set(id, d)
        }
        return d
      },
      resolve: (from, spec) => {
        const cfg = configFor(from)
        // la caché distingue la configuración aplicable (por directorio) y el origen solo si el especificador es relativo
        const k = `${spec.startsWith('.') ? from : cfg.dir}\u0000${spec}`
        let r = resolveCache.get(k)
        if (!r) {
          if (resolveCache.size > CACHE_CAP * 8) resolveCache.clear()
          r = resolveSpecifier(from, spec, cfg, { index, catalogComplete, excludedRel: auth.excludedRel })
          resolveCache.set(k, r)
        }
        return r
      },
      stamp: (f) => loadObs(f.id).stamp,
      configFor
    }

    // 5) compactación (solo derivadas ya invalidadas por una resolución anterior) y lista de archivos origen
    try {
      out.compacted = inTx(conn, () => {
        const c = reg.check(pid)
        if (!c.ok) return 0
        const st = repoState.get(pid) as { state: string } | undefined
        return st && st.state !== 'indexing' ? store.compact(pid) : 0
      })
    } catch {
      warn('compact-error')
    }
    const sources = (
      conn
        .prepare(
          `SELECT DISTINCT file_id FROM pai_pi_relations WHERE project_id = ? AND ((origin = 'observed' AND analyzer = 'symbols' AND relation_key <> '') OR (origin = 'derived' AND analyzer = 'structure')) ORDER BY file_id`
        )
        .all(pid) as { file_id: number }[]
    )
      .map((r) => Number(r.file_id))
      .filter((id) => byId.has(id))

    // 6) cálculo troceado por tiempo + aplicación por lotes
    const room = { n: Math.max(0, ANALYSIS_LIMITS.relationsPerProject - store.count(pid)) }
    let lastYield = performance.now()
    let pending: { src: CatalogFile; desired: DesiredRel[]; complete: boolean }[] = []

    const flush = async (): Promise<RelationState | ''> => {
      if (!pending.length) return ''
      const batch = pending
      pending = []
      const s = stop()
      if (s) return s
      try {
        reg.authorize(pid) // fuera de la transacción: puede bloquear/purgar si la autorización cambió
      } catch {
        return 'revoked'
      }
      await o.hooks?.beforeApply?.()
      const s2 = stop()
      if (s2) return s2
      try {
        return inTx(conn, (): RelationState | '' => {
          const c = reg.check(pid)
          if (!c.ok) return 'revoked'
          const st = repoState.get(pid) as { state: string } | undefined
          if (!st || st.state === 'indexing') return 'superseded'
          // sellos: nada de lo consultado (origen, destinos, sus relaciones y elementos) cambió desde el cálculo
          const checked = new Set<string>(batch.flatMap((b) => b.desired.flatMap((d) => d.trail)))
          const bad = new Set<string>()
          for (const t of checked) {
            const head = t.split('')[0]
            const rel = head.slice(0, head.lastIndexOf('@'))
            const f = byRel.get(rel)
            const row = f ? (fileById.get(f.id, pid) as Record<string, unknown> | undefined) : undefined
            if (!f || !row || sealOf(toFile(row), f.id) !== t) bad.add(t)
          }
          const apply = batch.filter((b) => !b.desired.some((d) => d.trail.some((t) => bad.has(t))))
          if (apply.length < batch.length) warn('stale-batch')
          for (const b of apply) {
            // el origen debe seguir siendo el mismo archivo del catálogo
            addStats(out.stats, store.applyFile(pid, b.src, b.desired, { sourceComplete: b.complete, room }))
            out.files++
          }
          return ''
        })
      } catch {
        warn('apply-error')
        return 'error'
      }
    }

    for (const id of sources) {
      const s = stop()
      if (s) {
        out.state = s
        return out
      }
      const src = byId.get(id)
      if (!src) continue
      const obs = loadObs(id)
      const desired = buildFile(src, obs.rows, env, matchCache)
      for (const d of desired) out.byStatus[d.status] = (out.byStatus[d.status] ?? 0) + 1
      // ausencia demostrada solo si el análisis del origen es el vigente y no quedan filas anteriores sin confirmar
      const complete = fresh(src) && !obs.rows.some((r) => r.previous)
      pending.push({ src, desired, complete })
      if (pending.length >= batchFiles) {
        const r = await flush()
        if (r) {
          out.state = r
          return out
        }
      }
      if (performance.now() - lastYield > sliceMs) {
        o.hooks?.afterSlice?.()
        await yieldLoop()
        lastYield = performance.now()
      }
    }
    const r = await flush()
    if (r) {
      out.state = r
      return out
    }
    out.state = 'complete'
    return out
  }

  return {
    /** Recalcula las relaciones del proyecto. Una resolución viva del mismo proyecto se reutiliza (no se lanzan dos a la vez). */
    resolve(projectId: number, signal?: AbortSignal, deadlineMs: number = o.deadlineMs ?? 60_000): Promise<RelationResult> {
      const pid = Number(projectId)
      const cur = live.get(pid)
      if (cur) return cur.done
      const ctl = new AbortController()
      if (signal) {
        if (signal.aborted) ctl.abort()
        else signal.addEventListener('abort', () => ctl.abort(), { once: true })
      }
      const done = resolveProject(pid, ctl.signal, deadlineMs)
        .catch((): RelationResult => ({ state: 'error', files: 0, stats: zeroStats(), compacted: 0, byStatus: {}, warnings: { crash: 1 } }))
        .then((r) => {
          if (live.get(pid)?.done === done) live.delete(pid)
          return r
        })
      live.set(pid, { ctl, done })
      return done
    },
    cancel(projectId: number): boolean {
      const l = live.get(Number(projectId))
      if (!l) return false
      l.ctl.abort()
      return true
    },
    isLive: (projectId: number): boolean => live.has(Number(projectId)),
    /** Versión del resolvedor persistida en cada relación derivada. */
    version: ANALYZER_VERSION.structure
  }
}
export type RelationRunner = ReturnType<typeof createRelationRunner>
