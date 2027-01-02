import type { DatabaseSync } from 'node:sqlite'
import type {
  PersonalPiFileRow,
  PersonalPiFilesQuery,
  PersonalPiGraph,
  PersonalPiGraphEdge,
  PersonalPiInclude,
  PersonalPiItemDetail,
  PersonalPiNetwork,
  PersonalPiPage,
  PersonalPiProvenance,
  PersonalPiRelationRow,
  PersonalPiRelationsQuery,
  PersonalPiState,
  PersonalPiSymbolRow,
  PersonalPiSymbolsQuery,
  PersonalPiVigencia
} from '../../../../../shared/types'
import { ANALYZER_VERSION } from '../analysis/contract'
import { RepoDenied, type RepoAuth } from '../repos'
import { QUERY_LIMITS, filesArgs, graphArgs, itemArgs, projectArg, relationsArgs, symbolsArgs } from './args'

/**
 * Consultas del conocimiento (F3.3.4 S3.6). Servicio de SOLO LECTURA sobre el catálogo de `memoria.db`: no abre archivos del repo, no
 * escribe, no ejecuta nada y no depende de la interfaz. Cada llamada:
 *  1. valida los argumentos (`args.ts`),
 *  2. comprueba con `reg.check` (sin efectos) proyecto autorizado, repo registrado, sin revocación ni purga pendiente,
 *  3. aplica en SQL las exclusiones del repo a TODOS los extremos devueltos,
 *  4. filtra por vigencia (por defecto solo lo `current`) y acota resultados.
 * Una revocación se nota en la siguiente consulta: no se guarda nada entre llamadas.
 */

export interface QueryGate {
  check(projectId: number): { ok: true; auth: RepoAuth } | { ok: false; reason: string }
}

const UNRESOLVED = ['not-found', 'ambiguous', 'unsupported', 'unverifiable']
/** Tipos de elemento que describen relaciones, no declaraciones: fuera de la búsqueda de símbolos salvo petición explícita. */
const NON_DECL = ['import', 'export', 'reexport', 'module']
const NET_MAX = 70
const NET_SCAN = 20000
const NOT_IN_CATALOG = 'El archivo no está en el catálogo del proyecto (o está excluido).'

const likeEsc = (s: string): string => s.replace(/[\\%_]/g, (c) => '\\' + c)
const chunks = <T>(a: T[], n: number): T[][] => {
  const o: T[][] = []
  for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n))
  return o
}

/** Condición SQL de vigencia sobre las columnas `valid`/`invalid_reason` de un alias. */
function vigSql(a: string, inc: PersonalPiInclude): string {
  if (inc === 'all') return '1=1'
  return inc === 'current' ? `(${a}.valid = 1 AND ${a}.invalid_reason = '')` : `${a}.valid = 1`
}
function vigOf(valid: number, reason: string): PersonalPiVigencia {
  if (!valid) return 'invalid'
  return reason ? 'previous' : 'current'
}

/** Condición que excluye las rutas bajo las carpetas/archivos excluidos del repo (se aplica a cada extremo devuelto). */
function exclSql(col: string, excluded: string[]): { sql: string; params: string[] } {
  const parts: string[] = []
  const params: string[] = []
  for (const e of excluded) {
    const p = e.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    if (!p) continue
    parts.push(`NOT (${col} = ? OR ${col} LIKE ? ESCAPE '\\')`)
    params.push(p, likeEsc(p) + '/%')
  }
  return { sql: parts.length ? parts.join(' AND ') : '1=1', params }
}

export function createKnowledgeQuery(conn: DatabaseSync, reg: QueryGate) {
  function gate(projectId: unknown): { pid: number; auth: RepoAuth; repoState: PersonalPiState } {
    const pid = projectArg(projectId)
    const g = reg.check(pid)
    if (!g.ok) throw new RepoDenied(g.reason)
    const r = conn.prepare('SELECT state FROM pai_pi_repos WHERE project_id = ?').get(pid) as { state: PersonalPiState } | undefined
    return { pid, auth: g.auth, repoState: r?.state ?? 'pending' }
  }

  const page = <T>(pid: number, repoState: PersonalPiState, rows: T[], limit: number, offset: number, reason = ''): PersonalPiPage<T> => {
    const truncated = rows.length > limit
    return { projectId: pid, items: truncated ? rows.slice(0, limit) : rows, truncated, nextOffset: truncated ? offset + limit : null, reason, repoState }
  }

  /** ¿Está el archivo en el catálogo, indexado y no excluido? Es la única «resolución de ruta»: una búsqueda, nunca acceso al disco. */
  function inCatalog(pid: number, rel: string, excluded: string[]): boolean {
    const x = exclSql('rel_path', excluded)
    const row = conn.prepare(`SELECT 1 AS ok FROM pai_pi_files WHERE project_id = ? AND rel_path = ? AND state = 'indexed' AND ${x.sql}`).get(pid, rel, ...x.params)
    return !!row
  }

  // ───────────── A. archivos ─────────────
  const analysisCase = `CASE
    WHEN f.state <> 'indexed' OR f.hash = '' OR f.kind NOT IN ('code','doc','manifest','config') THEN 'none'
    WHEN f.analysis_hash = '' THEN 'pending'
    WHEN f.analysis_hash <> f.hash THEN 'stale'
    WHEN f.analysis_version <> (CASE f.kind WHEN 'code' THEN ${ANALYZER_VERSION.symbols} WHEN 'doc' THEN ${ANALYZER_VERSION.docs} ELSE ${ANALYZER_VERSION.tech} END) THEN 'outdated'
    ELSE 'analyzed' END`
  const prevExists = `(EXISTS (SELECT 1 FROM pai_pi_items i WHERE i.file_id = f.id AND i.valid = 1 AND i.invalid_reason = 'previous')
    OR EXISTS (SELECT 1 FROM pai_pi_relations r WHERE r.file_id = f.id AND r.valid = 1 AND r.invalid_reason = 'previous'))`

  function files(projectId: unknown, raw?: PersonalPiFilesQuery): PersonalPiPage<PersonalPiFileRow> {
    const { pid, auth, repoState } = gate(projectId)
    const q = filesArgs(raw)
    const x = exclSql('f.rel_path', auth.excludedRel)
    const where = [`f.project_id = ?`, `f.state = 'indexed'`, x.sql]
    const params: (string | number)[] = [pid, ...x.params]
    if (q.pathPrefix) {
      where.push('substr(f.rel_path, 1, ?) = ?')
      params.push(q.pathPrefix.length, q.pathPrefix)
    }
    if (q.ext) {
      where.push(`f.rel_path LIKE ? ESCAPE '\\'`)
      params.push('%' + likeEsc(q.ext))
    }
    if (q.kind) (where.push('f.kind = ?'), params.push(q.kind))
    if (q.modifiedSince !== undefined) (where.push('f.mtime >= ?'), params.push(q.modifiedSince))
    if (q.analysis) (where.push(`(${analysisCase}) = ?`), params.push(q.analysis))
    if (q.hasPrevious) where.push(prevExists)
    const rows = conn
      .prepare(
        `SELECT f.id, f.rel_path, f.kind, f.size, f.mtime, f.state, (${analysisCase}) AS analysis, ${prevExists} AS has_prev
         FROM pai_pi_files f WHERE ${where.join(' AND ')} ORDER BY f.rel_path LIMIT ? OFFSET ?`
      )
      .all(...params, q.limit + 1, q.offset) as { id: number; rel_path: string; kind: string; size: number; mtime: number; state: PersonalPiFileRow['state']; analysis: PersonalPiFileRow['analysis']; has_prev: number }[]
    // una sola consulta agrupada para toda la página (sin N+1)
    const shown = rows.slice(0, q.limit)
    const an = new Map<number, { id: string; version: number }[]>()
    if (shown.length) {
      const ids = shown.map((r) => r.id)
      const g = conn
        .prepare(`SELECT file_id, analyzer, analyzer_version FROM pai_pi_items WHERE file_id IN (${ids.map(() => '?').join(',')}) AND analyzer <> '' AND valid = 1 AND invalid_reason = '' GROUP BY file_id, analyzer, analyzer_version ORDER BY analyzer`)
        .all(...ids) as { file_id: number; analyzer: string; analyzer_version: number }[]
      for (const r of g) (an.get(r.file_id) ?? an.set(r.file_id, []).get(r.file_id)!).push({ id: r.analyzer, version: r.analyzer_version })
    }
    const out: PersonalPiFileRow[] = rows.map((r) => ({
      rel: r.rel_path,
      ext: /\.[^./]+$/.exec(r.rel_path)?.[0] ?? '',
      kind: r.kind,
      size: r.size,
      mtime: r.mtime,
      state: r.state,
      analysis: r.analysis,
      analyzers: an.get(r.id) ?? [],
      hasPrevious: !!r.has_prev
    }))
    return page(pid, repoState, out, q.limit, q.offset)
  }

  // ───────────── B. símbolos ─────────────
  type SymRow = { item_key: string; name: string; type: string; line: number; rel_path: string; analyzer: string; analyzer_version: number; origin: string; input_hash: string; valid: number; invalid_reason: string }
  const symCols = 'i.item_key, i.name, i.type, i.line, f.rel_path, i.analyzer, i.analyzer_version, i.origin, i.input_hash, i.valid, i.invalid_reason'
  const toSym = (r: SymRow, exportedAs: string[]): PersonalPiSymbolRow => ({
    key: r.item_key,
    name: r.name,
    type: r.type,
    file: r.rel_path,
    line: r.line,
    exportedAs,
    provenance: { analyzer: r.analyzer, analyzerVersion: r.analyzer_version, origin: r.origin, inputHash: r.input_hash, vigencia: vigOf(r.valid, r.invalid_reason), invalidReason: r.invalid_reason }
  })

  /** Nombres con los que se exporta cada elemento (relaciones `exports` vigentes con correspondencia demostrada). Una consulta por página. */
  function exportsOf(pid: number, keys: string[]): Map<string, string[]> {
    const m = new Map<string, string[]>()
    for (const part of chunks(keys, 400)) {
      const rows = conn
        .prepare(`SELECT target_key, target FROM pai_pi_relations WHERE project_id = ? AND kind = 'exports' AND origin = 'derived' AND valid = 1 AND invalid_reason = '' AND target_key IN (${part.map(() => '?').join(',')}) ORDER BY target`)
        .all(pid, ...part) as { target_key: string; target: string }[]
      for (const r of rows) (m.get(r.target_key) ?? m.set(r.target_key, []).get(r.target_key)!).push(r.target)
    }
    return m
  }

  /** `symbols` = declaraciones de código; `tech` = lo que dicen los manifiestos (tecnologías, dependencias, scripts…). Misma puerta y mismas exclusiones. */
  function symbolsOf(analyzer: 'symbols' | 'tech', projectId: unknown, raw?: PersonalPiSymbolsQuery): PersonalPiPage<PersonalPiSymbolRow> {
    const { pid, auth, repoState } = gate(projectId)
    const q = symbolsArgs(raw)
    const x = exclSql('f.rel_path', auth.excludedRel)
    const where = ['i.project_id = ?', `i.analyzer = '${analyzer}'`, vigSql('i', q.include), x.sql, `f.state = 'indexed'`]
    const params: (string | number)[] = [pid, ...x.params]
    if (q.name) {
      if (q.match === 'exact') (where.push('i.name = ?'), params.push(q.name))
      else (where.push(`i.name LIKE ? ESCAPE '\\'`), params.push(q.match === 'prefix' ? likeEsc(q.name) + '%' : '%' + likeEsc(q.name) + '%'))
    }
    if (q.type) (where.push('i.type = ?'), params.push(q.type))
    else where.push(`i.type NOT IN (${NON_DECL.map(() => '?').join(',')})`), params.push(...NON_DECL)
    let reason = ''
    if (q.file) {
      if (!inCatalog(pid, q.file, auth.excludedRel)) reason = NOT_IN_CATALOG
      where.push('f.rel_path = ?')
      params.push(q.file)
    }
    const rows = reason
      ? []
      : (conn
          .prepare(`SELECT ${symCols} FROM pai_pi_items i JOIN pai_pi_files f ON f.id = i.file_id WHERE ${where.join(' AND ')} ORDER BY i.name, f.rel_path, i.line, i.item_key LIMIT ? OFFSET ?`)
          .all(...params, q.limit + 1, q.offset) as SymRow[])
    const shown = rows.slice(0, q.limit)
    const ex = exportsOf(pid, shown.map((r) => r.item_key))
    return page(pid, repoState, rows.map((r) => toSym(r, ex.get(r.item_key) ?? [])), q.limit, q.offset, reason)
  }
  const symbols = (projectId: unknown, raw?: PersonalPiSymbolsQuery) => symbolsOf('symbols', projectId, raw)
  /** Elementos declarados en manifiestos (tecnología, dependencia, punto de entrada, script…). Aditiva: no cambia `symbols`. */
  const manifest = (projectId: unknown, raw?: PersonalPiSymbolsQuery) => symbolsOf('tech', projectId, raw)

  // ───────────── D. relaciones ─────────────
  type RelRow = {
    relation_key: string; kind: PersonalPiRelationRow['kind']; from_rel: string; target: string; resolved: string; status: string; detail: string
    symbol: string; alias: string; form: string; type_only: number; target_key: string; line: number; origin: string; analyzer: string
    analyzer_version: number; input_hash: string; valid: number; invalid_reason: string; o_analyzer: string | null; o_ver: number | null
  }
  const relCols = `r.relation_key, r.kind, ff.rel_path AS from_rel, r.target, r.resolved, r.status, r.detail, r.symbol, r.alias, r.form, r.type_only, r.target_key,
    r.line, r.origin, r.analyzer, r.analyzer_version, r.input_hash, r.valid, r.invalid_reason, o.analyzer AS o_analyzer, o.analyzer_version AS o_ver`
  // La observación de la que sale una relación derivada comparte clave tras el prefijo `structure|` (10 caracteres).
  // `o.relation_key <> ''` es lo que permite usar el índice único parcial `pai_pi_relations_key` (sin ello, SQLite recorre todas las
  // relaciones del proyecto por cada fila devuelta: cuadrático, 2,4 s con 100 relaciones por archivo; medido con tools/profile-personal-queries.js).
  const oJoin = `LEFT JOIN pai_pi_relations o ON o.project_id = r.project_id AND r.origin = 'derived' AND o.relation_key <> '' AND o.relation_key = substr(r.relation_key, 11)`
  // Orden de unión forzado según el filtro (el planificador no tiene estadísticas y arrancaba por TODAS las relaciones del proyecto):
  // «out» parte del archivo (UNIQUE project+ruta), «in» del índice por destino y por símbolo del índice de clave de destino.
  const relFromBy = (mode: 'out' | 'in' | 'sym' | 'any'): string =>
    mode === 'out'
      ? `pai_pi_files ff CROSS JOIN pai_pi_relations r INDEXED BY pai_pi_relations_file ON r.file_id = ff.id ${oJoin}`
      : mode === 'any'
        ? `pai_pi_relations r JOIN pai_pi_files ff ON ff.id = r.file_id ${oJoin}`
        : `pai_pi_relations r INDEXED BY ${mode === 'in' ? 'pai_pi_relations_target' : 'pai_pi_relations_tkey'} JOIN pai_pi_files ff ON ff.id = r.file_id ${oJoin}`
  const relFrom = relFromBy('sym')

  const toRel = (r: RelRow): PersonalPiRelationRow => ({
    key: r.relation_key,
    kind: r.kind,
    from: r.from_rel,
    specifier: r.target,
    to: r.status === 'resolved' ? r.resolved : '',
    resolution: r.status as PersonalPiRelationRow['resolution'],
    detail: r.detail,
    symbol: r.symbol,
    alias: r.alias,
    form: r.form,
    typeOnly: !!r.type_only,
    targetKey: r.target_key,
    line: r.line,
    provenance: { analyzer: r.analyzer, analyzerVersion: r.analyzer_version, origin: r.origin, inputHash: r.input_hash, vigencia: vigOf(r.valid, r.invalid_reason), invalidReason: r.invalid_reason },
    evidence: r.o_analyzer ? { analyzer: r.o_analyzer, version: r.o_ver ?? 0 } : null
  })

  function relations(projectId: unknown, raw?: PersonalPiRelationsQuery): PersonalPiPage<PersonalPiRelationRow> {
    const { pid, auth, repoState } = gate(projectId)
    const q = relationsArgs(raw)
    const xf = exclSql('ff.rel_path', auth.excludedRel)
    const xt = exclSql('r.resolved', auth.excludedRel)
    // solo relaciones derivadas (resolución): la observada es su evidencia, no se lista como conocimiento aparte
    const where = ['r.project_id = ?', 'ff.project_id = r.project_id', `r.origin = 'derived'`, `r.analyzer = 'structure'`, `ff.state = 'indexed'`, vigSql('r', q.include), xf.sql, `(r.resolved = '' OR ${xt.sql})`]
    const params: (string | number)[] = [pid, ...xf.params, ...xt.params]
    let reason = ''
    if (q.file) {
      if (!inCatalog(pid, q.file, auth.excludedRel)) reason = NOT_IN_CATALOG
      if (q.direction === 'out') where.push('ff.rel_path = ?')
      else where.push(`r.resolved = ?`, `r.status = 'resolved'`, `r.kind IN ('imports','reexports')`)
      params.push(q.file)
    }
    if (q.symbolKey) (where.push('r.target_key = ?'), params.push(q.symbolKey))
    const mode = q.file ? (q.direction === 'out' ? 'out' : 'in') : q.symbolKey ? 'sym' : 'any'
    if (q.kind) (where.push('r.kind = ?'), params.push(q.kind))
    if (q.resolution) (where.push('r.status = ?'), params.push(q.resolution))
    if (q.unresolvedOnly) where.push(`r.status IN (${UNRESOLVED.map(() => '?').join(',')})`), params.push(...UNRESOLVED)
    const rows = reason
      ? []
      : (conn
          .prepare(`SELECT ${relCols} FROM ${relFromBy(mode)} WHERE ${where.join(' AND ')} ORDER BY ff.rel_path, r.line, r.relation_key LIMIT ? OFFSET ?`)
          .all(...params, q.limit + 1, q.offset) as RelRow[])
    return page(pid, repoState, rows.map(toRel), q.limit, q.offset, reason)
  }

  // ───────────── detalle de un elemento ─────────────
  function item(projectId: unknown, rawKey: unknown): PersonalPiItemDetail {
    const { pid, auth, repoState } = gate(projectId)
    const key = itemArgs(rawKey)
    const none = (reason: string): PersonalPiItemDetail => ({ found: false, reason, symbol: null, exports: [], consumers: [], consumersTruncated: false })
    const x = exclSql('f.rel_path', auth.excludedRel)
    const row = conn
      .prepare(`SELECT ${symCols} FROM pai_pi_items i JOIN pai_pi_files f ON f.id = i.file_id WHERE i.project_id = ? AND i.item_key = ? AND i.item_key <> '' AND f.state = 'indexed' AND ${x.sql}`)
      .get(pid, key, ...x.params) as SymRow | undefined
    if (!row) return none('No hay ningún elemento con esa clave en el catálogo del proyecto.')
    // un elemento retirado no se presenta como conocimiento: solo se explica que fue invalidado
    if (!row.valid) return none(`El elemento fue invalidado (${row.invalid_reason || 'sin motivo registrado'}).`)
    void repoState
    const sym = toSym(row, exportsOf(pid, [key]).get(key) ?? [])
    const xf = exclSql('ff.rel_path', auth.excludedRel)
    const base = `SELECT ${relCols} FROM ${relFrom} WHERE r.project_id = ? AND r.origin = 'derived' AND r.analyzer = 'structure' AND ff.state = 'indexed' AND r.valid = 1 AND r.invalid_reason = '' AND r.target_key = ? AND ${xf.sql}`
    const exp = conn.prepare(`${base} AND r.kind = 'exports' ORDER BY ff.rel_path, r.line LIMIT 20`).all(pid, key, ...xf.params) as RelRow[]
    const con = conn
      .prepare(`${base} AND r.kind IN ('imports','reexports') ORDER BY ff.rel_path, r.line, r.relation_key LIMIT ?`)
      .all(pid, key, ...xf.params, QUERY_LIMITS.maxConsumers + 1) as RelRow[]
    return {
      found: true,
      reason: '',
      symbol: sym,
      exports: exp.map(toRel),
      consumers: con.slice(0, QUERY_LIMITS.maxConsumers).map(toRel),
      consumersTruncated: con.length > QUERY_LIMITS.maxConsumers
    }
  }

  // ───────────── navegación: recorrido acotado por niveles ─────────────
  /**
   * Un recorrido por niveles (una consulta por nivel, ≤ `maxDepth`), con conjunto de visitados: ni ciclos ni duplicados ni N+1.
   * Es determinista (cada nivel ordenado) y nunca devuelve más de `limit` aristas. Solo sigue aristas `resolved` entre archivos.
   */
  function graph(projectId: unknown, raw: unknown): PersonalPiGraph {
    const { pid, auth, repoState } = gate(projectId)
    const q = graphArgs(raw)
    const out: PersonalPiGraph = { projectId: pid, found: false, reason: '', file: q.file, direction: q.direction, depth: q.depth, nodes: [], edges: [], truncated: false, unresolved: 0, repoState }
    if (!inCatalog(pid, q.file, auth.excludedRel)) return { ...out, reason: NOT_IN_CATALOG }
    const xs = exclSql('fs.rel_path', auth.excludedRel)
    const xd = exclSql('r.resolved', auth.excludedRel)
    const vig = vigSql('r', q.include)
    const fwd = q.direction === 'imports'
    // dirección: `imports` parte de los archivos de la frontera como origen; `importedBy`, como destino
    const sql = (n: number): string =>
      `SELECT fs.rel_path AS src, r.resolved AS dst, r.kind, r.type_only, r.valid, r.invalid_reason
       FROM ${fwd ? 'pai_pi_files fs CROSS JOIN pai_pi_relations r INDEXED BY pai_pi_relations_file ON r.file_id = fs.id' : 'pai_pi_relations r INDEXED BY pai_pi_relations_target JOIN pai_pi_files fs ON fs.id = r.file_id'}
       WHERE r.project_id = ? AND ${fwd ? 'fs.rel_path' : 'r.resolved'} IN (${Array(n).fill('?').join(',')})
         AND fs.project_id = r.project_id AND fs.state = 'indexed' AND r.origin = 'derived' AND r.analyzer = 'structure'
         AND r.kind IN ('imports','reexports') AND r.status = 'resolved' AND r.resolved <> '' AND ${vig} AND ${xs.sql} AND ${xd.sql}
       ORDER BY src, dst, r.kind, r.type_only`
    const depthOf = new Map<string, number>([[q.file, 0]])
    const seenEdge = new Set<string>()
    let frontier = [q.file]
    for (let d = 1; d <= q.depth && frontier.length && !out.truncated; d++) {
      const next: string[] = []
      const level: { src: string; dst: string; kind: 'imports' | 'reexports'; type_only: number; valid: number; invalid_reason: string }[] = []
      for (const part of chunks(frontier, 300)) level.push(...(conn.prepare(sql(part.length)).all(pid, ...part, ...xs.params, ...xd.params) as typeof level))
      level.sort((a, b) => (a.src < b.src ? -1 : a.src > b.src ? 1 : a.dst < b.dst ? -1 : a.dst > b.dst ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.type_only - b.type_only))
      for (const e of level) {
        const from = fwd ? e.src : e.dst
        const to = fwd ? e.dst : e.src
        const id = `${e.src}\0${e.dst}\0${e.kind}\0${e.type_only}`
        if (seenEdge.has(id)) continue
        if (out.edges.length >= q.limit) {
          out.truncated = true
          break
        }
        seenEdge.add(id)
        // `from`/`to` expresan el sentido del recorrido; la arista real conserva origen=importador, destino=importado
        out.edges.push({ from: e.src, to: e.dst, kind: e.kind, typeOnly: !!e.type_only, depth: d, vigencia: vigOf(e.valid, e.invalid_reason) } as PersonalPiGraphEdge)
        if (!depthOf.has(to)) {
          depthOf.set(to, d)
          next.push(to)
        }
        void from
      }
      frontier = next
    }
    // ¿queda grafo más allá de la profundidad pedida? (una consulta acotada, sin recorrerlo)
    if (!out.truncated && frontier.length) {
      const more = conn.prepare(sql(Math.min(frontier.length, 300)) + ' LIMIT 1').get(pid, ...frontier.slice(0, 300), ...xs.params, ...xd.params)
      if (more) out.truncated = true
    }
    // dependencias del archivo de partida que no se pudieron resolver: se informan, nunca se omiten en silencio
    const un = conn
      .prepare(
        `SELECT COUNT(*) AS n FROM pai_pi_relations r JOIN pai_pi_files fs ON fs.id = r.file_id WHERE r.project_id = ? AND fs.rel_path = ? AND r.origin = 'derived' AND r.analyzer = 'structure'
         AND r.kind IN ('imports','reexports') AND r.status IN (${UNRESOLVED.map(() => '?').join(',')}) AND ${vig}`
      )
      .get(pid, q.file, ...UNRESOLVED) as { n: number }
    out.unresolved = fwd ? un.n : 0
    out.nodes = [...depthOf].map(([rel, depth]) => ({ rel, depth })).sort((a, b) => a.depth - b.depth || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0))
    out.found = true
    return out
  }

  /**
   * Vista global para el panel «red neuronal»: los archivos más conectados y las dependencias demostradas entre ellos.
   * Solo lectura sobre las mismas aristas `resolved` que `graph` (no hay otro motor); se acota a `NET_MAX` nodos por grado.
   */
  function network(projectId: unknown): PersonalPiNetwork {
    const { pid, auth, repoState } = gate(projectId)
    const out: PersonalPiNetwork = { projectId: pid, found: false, reason: '', nodes: [], edges: [], totalFiles: 0, totalEdges: 0, truncated: false, repoState }
    const xs = exclSql('fs.rel_path', auth.excludedRel)
    const xd = exclSql('r.resolved', auth.excludedRel)
    const rows = conn
      .prepare(
        `SELECT DISTINCT fs.rel_path AS src, r.resolved AS dst FROM pai_pi_relations r JOIN pai_pi_files fs ON fs.id = r.file_id
         WHERE r.project_id = ? AND fs.project_id = r.project_id AND fs.state = 'indexed' AND r.origin = 'derived' AND r.analyzer = 'structure'
           AND r.kind IN ('imports','reexports') AND r.status = 'resolved' AND r.resolved <> '' AND r.resolved <> fs.rel_path
           AND ${vigSql('r', 'current')} AND ${xs.sql} AND ${xd.sql} LIMIT ${NET_SCAN}`
      )
      .all(pid, ...xs.params, ...xd.params) as { src: string; dst: string }[]
    out.totalFiles = (conn.prepare(`SELECT COUNT(*) AS n FROM pai_pi_files WHERE project_id = ? AND state = 'indexed' AND kind = 'code'`).get(pid) as { n: number }).n
    out.totalEdges = rows.length
    if (!rows.length) return { ...out, reason: out.totalFiles ? 'Aún no hay dependencias demostradas entre archivos.' : 'El proyecto no tiene archivos de código en el catálogo.' }
    const deg = new Map<string, { in: number; out: number }>()
    const bump = (k: string, f: 'in' | 'out'): void => { const d = deg.get(k) ?? { in: 0, out: 0 }; d[f]++; deg.set(k, d) }
    for (const r of rows) { bump(r.src, 'out'); bump(r.dst, 'in') }
    const top = [...deg].sort((a, b) => b[1].in + b[1].out - (a[1].in + a[1].out) || (a[0] < b[0] ? -1 : 1)).slice(0, NET_MAX)
    const keep = new Set(top.map(([k]) => k))
    out.nodes = top.map(([rel, d]) => ({ rel, in: d.in, out: d.out }))
    out.edges = rows.filter((r) => keep.has(r.src) && keep.has(r.dst)).map((r) => ({ from: r.src, to: r.dst }))
    out.truncated = deg.size > NET_MAX || rows.length >= NET_SCAN
    out.found = true
    return out
  }

  return { files, symbols, manifest, relations, item, graph, network }
}

export type KnowledgeQuery = ReturnType<typeof createKnowledgeQuery>
export type { PersonalPiProvenance }
