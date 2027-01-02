import type { DatabaseSync } from 'node:sqlite'
import { LIMITS, preflight, type FileKind } from '../discovery-rules'
import { inTx } from '../purge'
import type { RepoRegistry } from '../repos'
import {
  ANALYSIS_LIMITS,
  ANALYZER_VERSION,
  ITEM_LIMITS,
  analyzerOf,
  needsAnalysis,
  validateResult,
  type AnalysisItem,
  type AnalyzerId,
  type RawItem,
  type ValidatedResult
} from './contract'
import { readVerified, type ReadFail } from './safe-read'
import type { ExecOutcome } from './worker-pool'
import type { WorkerInput } from './worker-protocol'

/**
 * Pasada de análisis (F3.3.4 S1), independiente del descubrimiento. Identidad propia en `pai_pi_analysis` (`pass_id` creciente):
 * la vigente es la más reciente en estado `running`; cualquier pasada posterior la deja `superseded` y deja de poder escribir.
 * NO hay autorización paralela: antes de cada lectura se usa `reg.authorize` (fuera de transacción) y, para persistir,
 * `reg.check` (solo lectura) DENTRO de la transacción junto con la comprobación de que esta pasada sigue siendo la vigente.
 * Solo lee archivos del catálogo (`pai_pi_files`) y vuelve a comprobar su hash; sin analizadores registrados solo verifica.
 */
export type PassState = 'running' | 'complete' | 'incomplete' | 'cancelled' | 'revoked' | 'superseded' | 'error'
export interface PassCounts {
  total: number
  verified: number
  analyzed: number
  stale: number
  missing: number
  skipped: number
  errors: number
}
export interface PassInfo extends PassCounts {
  projectId: number
  passId: number
  state: PassState
  running: boolean
  startedAt: number
  finishedAt: number
  /** ¿El catálogo estaba completo (descubrimiento terminado sin límites ni errores) al empezar? Si no, la pasada nunca es `complete`. */
  catalogComplete: boolean
  /** Archivos con resultado parcial (se guardó lo válido, pero no cuentan como analizados). Solo en memoria. */
  partial: number
  /** ¿Se alcanzó algún límite (por archivo o de proyecto) y se dejó de guardar? Solo en memoria. */
  truncated: boolean
  /** Avisos agregados (códigos fijos, sin contenido). Solo en memoria. */
  warnings: Record<string, number>
}

/**
 * Analizador EN PROCESO (solo pruebas y compatibilidad): sin plazo ni aislamiento real. Puede devolver un `AnalyzerResult`
 * o, por compatibilidad con S1, una lista de `AnalysisItem` (se normaliza). En producción se usa `executor` (worker terminable).
 */
export type Analyzer = (input: { rel: string; kind: FileKind; content: string; hash: string }) => unknown
export type AnalyzerRegistry = Partial<Record<AnalyzerId, Analyzer>>
/** Ejecuta un analizador fuera del hilo principal (worker). Siempre resuelve; el resultado se vuelve a validar en Main. */
export type Executor = (analyzer: AnalyzerId, input: WorkerInput, signal: AbortSignal) => Promise<ExecOutcome>

export interface AnalysisOpts {
  now?: () => number
  analyzers?: AnalyzerRegistry
  /** Ejecución aislada (producción). Si se indica, `available` decide qué analizadores están operativos. */
  executor?: Executor
  available?: (a: AnalyzerId) => boolean
  limits?: { perProject?: number }
  batchSize?: number
  /** S3.5: resolución de relaciones tras persistir los lotes. Un fallo solo deja un aviso: nunca invalida la pasada. */
  afterPass?: (info: PassInfo, signal: AbortSignal) => Promise<void>
  hooks?: {
    /** Tras revalidar y justo antes de abrir el archivo. */
    beforeRead?: (rel: string) => void | Promise<void>
    /** Con el lote ya leído, justo antes de abrir la transacción. */
    beforeFlush?: () => void | Promise<void>
  }
}

const SEQ = 'pi_analysis_seq'
const BATCH = 25

interface Row {
  id: number
  rel_path: string
  kind: FileKind
  state: string
  hash: string
  analysis_hash: string
  analysis_version: number
}
interface Verdict {
  fileId: number
  rel: string
  hash: string
  kind: 'ok' | 'stale' | 'missing' | 'skipped' | 'error'
  /** Resultado ya validado (null: solo se verificó el archivo, sin analizador operativo). */
  res?: ValidatedResult
  /** Motivo técnico si el analizador no llegó a devolver resultado (plazo, caída, memoria…). */
  fail?: 'timeout' | 'crash' | 'memory' | 'error'
}

/** Normaliza el formato de S1 (lista de `AnalysisItem`) al contrato nuevo. Lo que declare otro analizador o versión se descarta elemento a elemento. */
function legacyToRaw(a: AnalyzerId, list: unknown[]): { status: 'ok'; items: unknown[]; relations: []; warnings: []; truncated: false } {
  const items = list.map((x) => {
    const i = x as AnalysisItem | null
    if (!i || typeof i !== 'object' || i.analyzer !== a || i.analyzerVersion !== ANALYZER_VERSION[a] || i.valid === false) return null
    const r: RawItem = { origin: i.origin, type: i.type, name: i.name, description: i.description, line: i.line, provenance: i.provenance, confidence: i.confidence, version: i.version }
    return r
  })
  return { status: 'ok', items, relations: [], warnings: [], truncated: false }
}

/** Marca inválidos los resultados que salen de un archivo (elementos y relaciones). No borra: se reconstruyen en la siguiente pasada. */
export function invalidateFile(conn: DatabaseSync, fileId: number, reason: string): void {
  const why = reason.slice(0, ITEM_LIMITS.reason)
  conn.prepare("UPDATE pai_pi_items SET valid = 0, invalid_reason = ? WHERE file_id = ? AND valid = 1").run(why, fileId)
  conn.prepare("UPDATE pai_pi_relations SET valid = 0, invalid_reason = ? WHERE file_id = ? AND valid = 1").run(why, fileId)
}

/**
 * Invalida lo producido por una versión de analizador que ya no es la vigente. PRIMITIVA: la pasada solo la invoca (vía
 * `retireObsolete`) cuando existe una pasada completa y válida con la versión nueva; nunca de forma ansiosa ni desde una
 * pasada fallida, cancelada o incompleta. `only` limita el efecto a ciertos analizadores (los demás conservan sus resultados).
 */
export function invalidateOutdated(conn: DatabaseSync, projectId: number, only?: readonly AnalyzerId[]): void {
  for (const a of (only ?? (Object.keys(ANALYZER_VERSION) as AnalyzerId[]))) {
    for (const t of ['pai_pi_items', 'pai_pi_relations']) {
      conn.prepare(`UPDATE ${t} SET valid = 0, invalid_reason = 'version' WHERE project_id = ? AND analyzer = ? AND analyzer_version <> ? AND valid = 1`).run(projectId, a, ANALYZER_VERSION[a])
    }
  }
}

/** Lee de vuelta el resumen de avisos guardado en `pai_pi_analysis.error` (solo códigos fijos y contadores). */
function parseSummary(txt: string): { partial: number; truncated: boolean; warnings: Record<string, number> } {
  const warnings: Record<string, number> = {}
  let partial = 0
  for (const part of txt.split(',')) {
    const m = /^([a-z-]+):(\d+)$/.exec(part)
    if (!m) continue
    if (m[1] === 'partial') partial = Number(m[2])
    else warnings[m[1]] = Number(m[2])
  }
  return { partial, truncated: !!(warnings['project-limit'] || warnings['per-file-limit']), warnings }
}

export function createAnalysisRunner(conn: DatabaseSync, reg: RepoRegistry, o: AnalysisOpts = {}) {
  const now = o.now ?? Date.now
  const analyzers = o.analyzers ?? {}
  const batchSize = o.batchSize ?? BATCH
  const live = new Map<number, { ctl: AbortController; done: Promise<PassInfo>; info: PassInfo }>()
  const authorizer = (pid: number) => () => void reg.authorize(pid)

  const nextPassId = (): number => {
    const r = conn.prepare('SELECT value FROM pai_meta WHERE key = ?').get(SEQ) as { value: string } | undefined
    // además del contador se respeta el máximo existente: una restauración nunca reutiliza un identificador
    const m = conn.prepare('SELECT COALESCE(MAX(pass_id), 0) AS m FROM pai_pi_analysis').get() as { m: number }
    const n = Math.max(r ? Number(r.value) || 0 : 0, m.m) + 1
    conn.prepare('INSERT OR REPLACE INTO pai_meta (key, value) VALUES (?, ?)').run(SEQ, String(n))
    return n
  }
  /** ¿Sigue siendo esta la pasada vigente de su proyecto? (Solo lectura; válido dentro de una transacción.) */
  const isCurrent = (pid: number, passId: number): boolean => {
    const r = conn.prepare("SELECT state, (SELECT MAX(pass_id) FROM pai_pi_analysis WHERE project_id = ?) AS newest FROM pai_pi_analysis WHERE pass_id = ? AND project_id = ?").get(pid, passId, pid) as { state: string; newest: number } | undefined
    return !!r && r.state === 'running' && r.newest === passId
  }
  /** Barrera de escritura: autorización vigente, repo no en descubrimiento y pasada vigente. Solo lectura. */
  const barrier = (pid: number, passId: number): { ok: true; excludedRel: string[]; root: string } | { ok: false; why: 'revoked' | 'superseded' } => {
    const c = reg.check(pid)
    if (!c.ok) return { ok: false, why: 'revoked' }
    const st = conn.prepare('SELECT state FROM pai_pi_repos WHERE project_id = ?').get(pid) as { state: string } | undefined
    // un descubrimiento en curso reescribe el catálogo: el análisis cede
    if (!st || st.state === 'indexing' || !isCurrent(pid, passId)) return { ok: false, why: 'superseded' }
    return { ok: true, excludedRel: c.auth.excludedRel, root: c.auth.root }
  }
  /** Resumen persistible de avisos (códigos fijos y contadores; nunca contenido). */
  const summary = (i: PassInfo): string => {
    const parts = Object.entries(i.warnings).map(([k, v]) => `${k}:${v}`)
    if (i.partial) parts.push(`partial:${i.partial}`)
    return parts.join(',').slice(0, 300)
  }
  const finish = (pid: number, passId: number, state: Exclude<PassState, 'running'>, c: PassCounts, error = ''): void => {
    // solo sale de `running` ESTA pasada; si otra ya la dejó `superseded` no se pisa
    conn.prepare("UPDATE pai_pi_analysis SET state = ?, finished_at = ?, total = ?, verified = ?, analyzed = ?, stale = ?, missing = ?, skipped = ?, errors = ?, error = ? WHERE pass_id = ? AND project_id = ? AND state = 'running'").run(
      state, now(), c.total, c.verified, c.analyzed, c.stale, c.missing, c.skipped, c.errors, error, passId, pid
    )
  }

  /** Cuerpo de la pasada. Nunca lanza: todo desenlace se refleja en el estado. */
  async function run(info: PassInfo, signal: AbortSignal): Promise<PassState> {
    const pid = info.projectId
    const passId = info.passId
    const c: PassCounts = info
    const select = conn.prepare('SELECT id, rel_path, kind, state, hash, analysis_hash, analysis_version FROM pai_pi_files WHERE id = ? AND project_id = ?')
    // Instantánea de candidatos; cada archivo se vuelve a consultar antes de leerlo (el catálogo puede haber cambiado).
    const ids = (conn.prepare("SELECT id FROM pai_pi_files WHERE project_id = ? AND state = 'indexed' AND hash <> '' ORDER BY id").all(pid) as { id: number }[]).map((r) => r.id)
    for (let i = 0; i < ids.length; i += batchSize) {
      const verdicts: Verdict[] = []
      for (const id of ids.slice(i, i + batchSize)) {
        if (signal.aborted) return isCurrent(pid, passId) ? 'cancelled' : 'superseded'
        // 1) autorización (puede revocar) y barrera: nada de lo siguiente se hace si el permiso o el repo ya no valen
        try {
          authorizer(pid)()
        } catch {
          return 'revoked'
        }
        const b = barrier(pid, passId)
        if (!b.ok) return b.why
        // 2) el archivo debe seguir registrado, indexado y pendiente de análisis, con el hash ACTUAL del catálogo
        const row = select.get(id, pid) as Row | undefined
        if (!row || row.state !== 'indexed' || !row.hash) continue // desapareció del catálogo: lo gestiona el descubrimiento
        if (!needsAnalysis({ kind: row.kind, state: row.state, hash: row.hash, analysisHash: row.analysis_hash, analysisVersion: row.analysis_version })) continue
        c.total++
        await o.hooks?.beforeRead?.(row.rel_path)
        if (signal.aborted) continue
        // La carrera revocación/exclusión durante la espera anterior se cierra repitiendo la barrera JUSTO antes de abrir.
        try {
          authorizer(pid)()
        } catch {
          return 'revoked'
        }
        const b2 = barrier(pid, passId)
        if (!b2.ok) return b2.why
        const r = await readVerified(b2.root, row.rel_path, b2.excludedRel, row.hash, LIMITS.maxHashBytes)
        if (!r.ok) {
          const why: ReadFail = r.why
          if (why === 'stale' || why === 'changed') verdicts.push({ fileId: row.id, rel: row.rel_path, hash: row.hash, kind: 'stale' })
          else if (why === 'missing') verdicts.push({ fileId: row.id, rel: row.rel_path, hash: row.hash, kind: 'missing' })
          else if (why === 'size' || why === 'binary' || why === 'excluded') verdicts.push({ fileId: row.id, rel: row.rel_path, hash: row.hash, kind: 'skipped' })
          else verdicts.push({ fileId: row.id, rel: row.rel_path, hash: row.hash, kind: 'error' })
          continue
        }
        // 3) análisis del contenido recién verificado. Con executor corre en un worker terminable (plazo y cancelación reales);
        //    el resultado se valida elemento a elemento ANTES de persistir (el worker no trae nada de confianza).
        const a = analyzerOf(row.kind)
        if (a && usable(a)) {
          const input: WorkerInput = { rel: row.rel_path, kind: row.kind, content: r.content, hash: r.hash }
          let out: ExecOutcome
          try {
            out = o.executor ? await o.executor(a, input, signal) : { ok: true, result: await analyzers[a]!({ ...input, kind: row.kind }) }
          } catch {
            out = { ok: false, why: 'error' }
          }
          if (signal.aborted) continue // cancelado durante el análisis: el resultado, aunque llegue, no se acepta
          if (!out.ok) {
            if (out.why === 'cancelled') continue
            warn(info, out.why === 'timeout' ? 'worker-timeout' : out.why === 'crash' ? 'worker-crash' : out.why === 'memory' ? 'worker-memory' : 'analyzer-error')
            verdicts.push({ fileId: row.id, rel: row.rel_path, hash: row.hash, kind: 'error', fail: out.why })
            continue
          }
          const raw = Array.isArray(out.result) ? legacyToRaw(a, out.result) : out.result
          const res = validateResult(a, { rel: row.rel_path, hash: r.hash }, raw)
          for (const w of res.warnings) warn(info, w.code, w.count)
          if (res.truncated) info.truncated = true
          verdicts.push({ fileId: row.id, rel: row.rel_path, hash: row.hash, kind: 'ok', res })
          continue
        }
        verdicts.push({ fileId: row.id, rel: row.rel_path, hash: row.hash, kind: 'ok' }) // sin analizador operativo: solo verificado
      }
      if (!verdicts.length) continue
      await o.hooks?.beforeFlush?.()
      // cancelada o desplazada mientras se esperaba: no se persiste ningún lote más
      if (signal.aborted) return isCurrent(pid, passId) ? 'cancelled' : 'superseded'
      // 4) persistencia: transacción corta y síncrona; se revalida TODO dentro antes de escribir
      const res = persist(pid, passId, verdicts, info)
      if (res !== 'ok') return res
    }
    if (signal.aborted) return !isCurrent(pid, passId) ? 'superseded' : 'cancelled'
    if (o.afterPass) {
      try {
        await o.afterPass(info, signal)
      } catch {
        warn(info, 'relations-error')
      }
      if (signal.aborted) return !isCurrent(pid, passId) ? 'superseded' : 'cancelled'
    }
    // una pasada solo es `complete` si el catálogo estaba completo y TODO archivo candidato quedó verificado (sin parciales ni truncados)
    if (!(info.catalogComplete && c.verified === c.total && info.partial === 0 && !info.truncated)) return 'incomplete'
    // solo ahora, con una pasada completa y válida, se retiran los resultados de versiones anteriores
    const ret = retireObsolete(pid, passId)
    return ret === 'ok' ? 'complete' : ret
  }

  /** ¿Hay un analizador operativo para este id? (con executor, lo dice `available`; en proceso, que esté registrado.) */
  function usable(a: AnalyzerId): boolean {
    return o.executor ? !!o.available?.(a) : !!analyzers[a]
  }
  function warn(info: PassInfo, code: string, n = 1): void {
    info.warnings[code] = (info.warnings[code] ?? 0) + n
  }

  /**
   * Retira (invalida, no borra) lo que produjo una versión anterior de un analizador, pero SOLO si todos sus archivos del
   * catálogo ya están analizados con la versión vigente. Otros analizadores no se tocan. Barrera y escritura en una transacción.
   */
  function retireObsolete(pid: number, passId: number): 'ok' | 'revoked' | 'superseded' {
    try {
      return inTx(conn, () => {
        const b = barrier(pid, passId)
        if (!b.ok) return b.why
        const ready: AnalyzerId[] = []
        for (const a of Object.keys(ANALYZER_VERSION) as AnalyzerId[]) {
          if (!usable(a)) continue
          const kinds = (['manifest', 'config', 'doc', 'code', 'other'] as FileKind[]).filter((k) => analyzerOf(k) === a)
          if (!kinds.length) continue
          const pending = conn
            .prepare(`SELECT COUNT(*) AS n FROM pai_pi_files WHERE project_id = ? AND state = 'indexed' AND hash <> '' AND kind IN (${kinds.map(() => '?').join(',')}) AND (analysis_hash <> hash OR analysis_version <> ?)`)
            .get(pid, ...kinds, ANALYZER_VERSION[a]) as { n: number }
          if (pending.n === 0) ready.push(a)
        }
        if (ready.length) invalidateOutdated(conn, pid, ready)
        return 'ok' as const
      })
    } catch {
      return 'ok'
    }
  }

  function persist(pid: number, passId: number, verdicts: Verdict[], info: PassInfo): 'ok' | 'revoked' | 'superseded' {
    const c: PassCounts = info
    try {
      return inTx(conn, () => {
        const b = barrier(pid, passId)
        if (!b.ok) return b.why // sin escribir nada: se deshace vacío
        const get = conn.prepare('SELECT hash, state, kind, rel_path FROM pai_pi_files WHERE id = ? AND project_id = ?')
        const mark = conn.prepare("UPDATE pai_pi_files SET hash = '', reason = ?, analysis_hash = '', analysis_version = 0 WHERE id = ? AND project_id = ? AND hash = ?")
        const done = conn.prepare('UPDATE pai_pi_files SET analysis_hash = ?, analysis_version = ?, analyzed_at = ? WHERE id = ? AND project_id = ? AND hash = ?')
        const delItems = conn.prepare('DELETE FROM pai_pi_items WHERE file_id = ? AND analyzer = ?')
        const delRel = conn.prepare('DELETE FROM pai_pi_relations WHERE file_id = ? AND analyzer = ?')
        const ins = conn.prepare(
          'INSERT INTO pai_pi_items (project_id, file_id, type, name, description, line, provenance, confidence, version, detected_at, origin, analyzer, analyzer_version, input_hash, item_key, valid, invalid_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        const insRel = conn.prepare(
          "INSERT INTO pai_pi_relations (project_id, file_id, kind, target, resolved, line, origin, analyzer, analyzer_version, input_hash, valid, invalid_reason, relation_key, symbol, alias, form, type_only) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, 1, '', ?, ?, ?, ?, ?)"
        )
        // los índices por clave son parciales (`<> ''`): sin repetir la condición SQLite recorre todo el proyecto en cada fila
        const byKey = conn.prepare("SELECT id, valid, file_id FROM pai_pi_items WHERE project_id = ? AND item_key = ? AND item_key <> ''")
        const delKey = conn.prepare('DELETE FROM pai_pi_items WHERE id = ?')
        const mineItems = conn.prepare('SELECT COUNT(*) AS n FROM pai_pi_items WHERE file_id = ? AND analyzer = ? AND valid = 1')
        const mineRel = conn.prepare('SELECT COUNT(*) AS n FROM pai_pi_relations WHERE file_id = ? AND analyzer = ? AND valid = 1')
        const staleItems = conn.prepare("UPDATE pai_pi_items SET valid = 0, invalid_reason = 'stale' WHERE file_id = ? AND analyzer = ? AND valid = 1 AND input_hash <> ?")
        const staleRel = conn.prepare("UPDATE pai_pi_relations SET valid = 0, invalid_reason = 'stale' WHERE file_id = ? AND analyzer = ? AND valid = 1 AND input_hash <> ?")
        // Parcial: lo de otro contenido NO se retira (su ausencia no es demostrable); se conserva vigente pero marcado `previous`.
        const prevItems = conn.prepare("UPDATE pai_pi_items SET invalid_reason = 'previous' WHERE file_id = ? AND analyzer = ? AND valid = 1 AND input_hash <> ? AND invalid_reason = ''")
        const prevRel = conn.prepare("UPDATE pai_pi_relations SET invalid_reason = 'previous' WHERE file_id = ? AND analyzer = ? AND valid = 1 AND input_hash <> ? AND invalid_reason = ''")
        // una relación nueva confirma a su equivalente anterior: se sustituye la anterior (no cuenta como duplicado de lo actual)
        const delPrevSame = conn.prepare("DELETE FROM pai_pi_relations WHERE file_id = ? AND analyzer = ? AND kind = ? AND target = ? AND line = ? AND valid = 1 AND input_hash <> ?")
        // con identidad estable (S3.5) la sustitución se hace por clave, no por línea: moverse de línea no crea otra relación
        const hasKey = conn.prepare("SELECT 1 AS x FROM pai_pi_relations WHERE project_id = ? AND relation_key = ? AND relation_key <> '' AND valid = 1 AND input_hash = ? AND invalid_reason = '' LIMIT 1")
        const delByKey = conn.prepare("DELETE FROM pai_pi_relations WHERE project_id = ? AND relation_key = ? AND relation_key <> ''")
        const keyValid = conn.prepare("SELECT valid FROM pai_pi_relations WHERE project_id = ? AND relation_key = ? AND relation_key <> ''")
        const hasRel = conn.prepare('SELECT 1 AS x FROM pai_pi_relations WHERE file_id = ? AND analyzer = ? AND kind = ? AND target = ? AND line = ? AND valid = 1 AND input_hash = ? LIMIT 1')
        // El tope se cuenta DENTRO de la transacción (BEGIN IMMEDIATE serializa a los escritores): dos pasadas no lo rebasan juntas.
        const cap = o.limits?.perProject ?? ANALYSIS_LIMITS.perProject
        let valid = (conn.prepare("SELECT COUNT(*) AS n FROM pai_pi_items WHERE project_id = ? AND valid = 1 AND analyzer <> ''").get(pid) as { n: number }).n
        let relValid = (conn.prepare("SELECT COUNT(*) AS n FROM pai_pi_relations WHERE project_id = ? AND valid = 1 AND analyzer <> ''").get(pid) as { n: number }).n
        const t = now()
        for (const v of verdicts) {
          const cur = get.get(v.fileId, pid) as { hash: string; state: string; kind: FileKind; rel_path: string } | undefined
          // el catálogo cambió desde la lectura (otro descubrimiento): ese resultado ya no vale y no se escribe
          if (!cur || cur.state !== 'indexed' || cur.hash !== v.hash || cur.rel_path !== v.rel) {
            c.skipped++
            continue
          }
          // una exclusión añadida durante el análisis impide guardar y retira lo que hubiera de ese archivo
          if (!preflight(cur.rel_path, b.excludedRel).open) {
            invalidateFile(conn, v.fileId, 'excluded')
            c.skipped++
            continue
          }
          if (v.kind === 'stale' || v.kind === 'missing') {
            // hash '' = «pendiente de redescubrir»: el descubrimiento lo relee (needsHash) y, si ya no existe, lo barre
            mark.run(v.kind === 'stale' ? 'stale' : 'missing', v.fileId, pid, v.hash)
            invalidateFile(conn, v.fileId, v.kind)
            c[v.kind]++
            continue
          }
          if (v.kind === 'skipped') {
            c.skipped++
            continue
          }
          if (v.kind === 'error') {
            c.errors++ // plazo, caída o fallo del analizador: no se toca el conocimiento vigente
            continue
          }
          const res = v.res
          if (!res) {
            c.verified++ // sin analizador operativo: solo se verificó
            continue
          }
          // identidad y versión se revalidan con lo vigente AHORA: nada de lo que se guarda puede venir de otro analizador/versión/contenido
          const a = analyzerOf(cur.kind)
          if (!a || !usable(a) || res.items.some((i) => i.analyzer !== a || i.analyzerVersion !== ANALYZER_VERSION[a] || i.inputHash !== cur.hash || i.filePath !== cur.rel_path) || res.relations.some((r) => r.analyzer !== a || r.analyzerVersion !== ANALYZER_VERSION[a] || r.inputHash !== cur.hash)) {
            c.errors++
            continue
          }
          if (res.status === 'unsupported' || res.status === 'unparseable') {
            // No hay elementos nuevos. `unsupported` es demostrable (el archivo ya no es de este tipo): lo de OTRO contenido se retira.
            // `unparseable` no demuestra ausencia alguna: se conserva lo anterior marcado `previous` (igual que en `partial`), sin
            // darlo por confirmado y sin marcar el archivo como analizado.
            if (res.status === 'unsupported') {
              const n = (staleItems.run(v.fileId, a, cur.hash) as { changes: number | bigint }).changes
              staleRel.run(v.fileId, a, cur.hash)
              valid -= Number(n)
              done.run(v.hash, ANALYZER_VERSION[a], t, v.fileId, pid, v.hash)
              c.verified++
            } else {
              prevItems.run(v.fileId, a, cur.hash)
              prevRel.run(v.fileId, a, cur.hash)
              c.errors++
            }
            continue
          }
          // ok | partial: ¿cabe todo? Si no, un `ok` se degrada a `partial` (nunca se sobrescribe con algo recortado).
          const mi = (mineItems.get(v.fileId, a) as { n: number }).n
          const mr = (mineRel.get(v.fileId, a) as { n: number }).n
          let full = res.status === 'ok'
          if (full && (valid - mi + res.items.length > cap || relValid - mr + res.relations.length > ANALYSIS_LIMITS.relationsPerProject)) {
            full = false
            info.truncated = true
            warn(info, 'project-limit')
          }
          if (full) {
            // reemplazo completo del archivo: lo que dejó de producirse se retira (el alcance, un archivo, es demostrable)
            delItems.run(v.fileId, a)
            delRel.run(v.fileId, a)
            valid -= mi
            relValid -= mr
            for (const it of res.items) {
              const clash = byKey.get(pid, it.itemKey) as { id: number; valid: number; file_id: number | null } | undefined
              if (clash) {
                if (clash.valid === 1) valid--
                delKey.run(clash.id) // identidad = archivo + elemento: solo puede ser una fila inválida de este mismo archivo
              }
              ins.run(pid, v.fileId, it.type, it.name, it.description, it.line, it.provenance, it.confidence, it.version, t, it.origin, it.analyzer, it.analyzerVersion, it.inputHash, it.itemKey, 1, '')
              valid++
            }
            for (const r of res.relations) {
              insRel.run(pid, v.fileId, r.kind, r.target, r.line, r.origin, r.analyzer, r.analyzerVersion, r.inputHash, r.relationKey, r.symbol, r.alias, r.form, r.typeOnly ? 1 : 0)
              relValid++
            }
            done.run(v.hash, ANALYZER_VERSION[a], t, v.fileId, pid, v.hash)
            c.verified++
            c.analyzed++
            continue
          }
          // parcial: se confirman/actualizan los elementos producidos y NO se retira nada por ausencia. Lo producido con otro
          // contenido sigue vigente pero queda marcado `previous` (anterior conservado, no confirmado por este análisis);
          // lo actual lleva el hash vigente. El archivo no se marca como analizado; un `ok` posterior retira lo que ya no exista.
          prevItems.run(v.fileId, a, cur.hash)
          prevRel.run(v.fileId, a, cur.hash)
          for (const it of res.items) {
            const clash = byKey.get(pid, it.itemKey) as { id: number; valid: number } | undefined
            if (!clash && valid >= cap) {
              info.truncated = true
              warn(info, 'project-limit')
              break // tope alcanzado: no se genera ni se escribe nada más (y no se borra nada antiguo para hacer sitio)
            }
            if (clash) {
              if (clash.valid === 1) valid--
              delKey.run(clash.id)
            }
            ins.run(pid, v.fileId, it.type, it.name, it.description, it.line, it.provenance, it.confidence, it.version, t, it.origin, it.analyzer, it.analyzerVersion, it.inputHash, it.itemKey, 1, '')
            valid++
          }
          for (const r of res.relations) {
            if (relValid >= ANALYSIS_LIMITS.relationsPerProject) {
              info.truncated = true
              warn(info, 'project-limit')
              break
            }
            if (r.relationKey) {
              if (hasKey.get(pid, r.relationKey, r.inputHash)) continue
              const old = keyValid.get(pid, r.relationKey) as { valid: number } | undefined
              if (old) {
                delByKey.run(pid, r.relationKey) // la nueva evidencia confirma/sustituye a la de otro contenido (misma identidad)
                if (old.valid === 1) relValid--
              }
            } else {
              if (hasRel.get(v.fileId, a, r.kind, r.target, r.line, r.inputHash)) continue
              if (Number((delPrevSame.run(v.fileId, a, r.kind, r.target, r.line, r.inputHash) as { changes: number | bigint }).changes) > 0) relValid--
            }
            insRel.run(pid, v.fileId, r.kind, r.target, r.line, r.origin, r.analyzer, r.analyzerVersion, r.inputHash, r.relationKey, r.symbol, r.alias, r.form, r.typeOnly ? 1 : 0)
            relValid++
          }
          info.partial++
          c.errors++
        }
        conn.prepare('UPDATE pai_pi_analysis SET total = ?, verified = ?, analyzed = ?, stale = ?, missing = ?, skipped = ?, errors = ? WHERE pass_id = ? AND state = ?').run(
          c.total, c.verified, c.analyzed, c.stale, c.missing, c.skipped, c.errors, passId, 'running'
        )
        return 'ok' as const
      })
    } catch {
      c.errors++
      return 'ok'
    }
  }

  return {
    /** Lanza una pasada y vuelve enseguida. Una pasada viva del mismo proyecto queda `superseded` (la nueva manda). */
    start(projectId: number): PassInfo {
      const pid = Number(projectId)
      reg.authorize(pid) // nunca dentro de una transacción
      let passId = 0
      let catalogComplete = false
      const startedAt = now()
      inTx(conn, () => {
        const c = reg.check(pid)
        if (!c.ok) throw new Error(c.reason)
        const st = conn.prepare('SELECT state FROM pai_pi_repos WHERE project_id = ?').get(pid) as { state: string }
        if (st.state === 'indexing') throw new Error('El descubrimiento de este proyecto está en curso.')
        // el catálogo solo es completo si el último descubrimiento terminó sin límites ni carpetas ilegibles
        catalogComplete = st.state === 'updated'
        conn.prepare("UPDATE pai_pi_analysis SET state = 'superseded', finished_at = ? WHERE project_id = ? AND state = 'running'").run(startedAt, pid)
        passId = nextPassId()
        conn.prepare("INSERT INTO pai_pi_analysis (pass_id, project_id, state, started_at, catalog_complete) VALUES (?, ?, 'running', ?, ?)").run(passId, pid, startedAt, catalogComplete ? 1 : 0)
      })
      live.get(pid)?.ctl.abort()
      const ctl = new AbortController()
      const info: PassInfo = { projectId: pid, passId, state: 'running', running: true, startedAt, finishedAt: 0, catalogComplete, total: 0, verified: 0, analyzed: 0, stale: 0, missing: 0, skipped: 0, errors: 0, partial: 0, truncated: false, warnings: {} }
      // se registra ANTES de arrancar: un gancho o un cancelar síncrono durante el primer archivo ya encuentra la pasada viva
      const entry = { ctl, done: undefined as unknown as Promise<PassInfo>, info }
      live.set(pid, entry)
      entry.done = run(info, ctl.signal)
        .catch((): PassState => 'error')
        .then((state) => {
          const st = state === 'running' ? 'error' : state
          finish(pid, passId, st, info, st === 'error' ? 'La pasada de análisis terminó con un error.' : summary(info))
          info.state = st
          info.running = false
          info.finishedAt = now()
          if (live.get(pid)?.info === info) live.delete(pid)
          return info
        })
      return { ...info }
    },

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
    async whenIdle(projectId: number): Promise<PassInfo | null> {
      const l = live.get(Number(projectId))
      return l ? l.done : null
    },
    status(projectId: number): PassInfo | null {
      const pid = Number(projectId)
      const l = live.get(pid)
      if (l) return { ...l.info }
      // la base es la única fuente de verdad de lo ya terminado (nada en memoria que sobreviva a un `forget` o a una purga)
      const r = conn.prepare('SELECT * FROM pai_pi_analysis WHERE project_id = ? ORDER BY pass_id DESC LIMIT 1').get(pid) as Record<string, number | string> | undefined
      if (!r) return null
      return {
        projectId: pid, passId: Number(r.pass_id), state: r.state as PassState, running: false, startedAt: Number(r.started_at), finishedAt: Number(r.finished_at),
        catalogComplete: r.catalog_complete === 1, total: Number(r.total), verified: Number(r.verified), analyzed: Number(r.analyzed), stale: Number(r.stale),
        missing: Number(r.missing), skipped: Number(r.skipped), errors: Number(r.errors), ...parseSummary(String(r.error ?? ''))
      }
    },

    /** Al dejar de analizar un proyecto: detiene la pasada viva y borra su historial (la purga del conocimiento no conoce esta tabla). */
    forget(projectId: number): void {
      const pid = Number(projectId)
      live.get(pid)?.ctl.abort()
      conn.prepare('DELETE FROM pai_pi_analysis WHERE project_id = ?').run(pid)
    },

    /**
     * Tras un cierre o una restauración: una pasada `running` sin proceso vivo se marca `cancelled` (NUNCA se reanuda sola: la
     * siguiente se pide explícitamente y relee todo con las comprobaciones de siempre) y se borran las de proyectos que ya no existen.
     */
    recover(): number[] {
      const out: number[] = []
      for (const r of conn.prepare("SELECT pass_id, project_id FROM pai_pi_analysis WHERE state = 'running'").all() as { pass_id: number; project_id: number }[]) {
        if (live.get(r.project_id)?.info.passId === r.pass_id) continue
        conn.prepare("UPDATE pai_pi_analysis SET state = 'cancelled', finished_at = ? WHERE pass_id = ? AND state = 'running'").run(now(), r.pass_id)
        out.push(r.project_id)
      }
      conn.prepare('DELETE FROM pai_pi_analysis WHERE project_id NOT IN (SELECT project_id FROM pai_pi_repos)').run()
      return out
    }
  }
}

export type AnalysisRunner = ReturnType<typeof createAnalysisRunner>
