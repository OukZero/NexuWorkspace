import type {
  PersonalPiFilesQuery,
  PersonalPiGraphQuery,
  PersonalPiInclude,
  PersonalPiRelationsQuery,
  PersonalPiSymbolsQuery
} from '../../../../../shared/types'

/**
 * Validación de los argumentos de las consultas del conocimiento (F3.3.4 S3.6). El renderer es una frontera no confiable: aquí se
 * normaliza todo a un conjunto cerrado de filtros y se acota cada número. Nunca se acepta SQL, una ruta del sistema ni una
 * lista abierta de campos; las rutas son solo claves de búsqueda en el catálogo (no se abre ningún archivo).
 */

export const QUERY_LIMITS = {
  /** Resultados por página. */
  defaultLimit: 50,
  maxLimit: 200,
  maxOffset: 100_000,
  /** Profundidad del recorrido del grafo. */
  defaultDepth: 2,
  maxDepth: 8,
  /** Aristas máximas devueltas por un recorrido. */
  defaultEdges: 200,
  maxEdges: 500,
  maxString: 300,
  /** Consumidores devueltos en el detalle de un elemento. */
  maxConsumers: 50
} as const

export class QueryArgError extends Error {}

const bad = (m: string): never => {
  throw new QueryArgError(m)
}

function obj(v: unknown, what: string): Record<string, unknown> {
  if (v === undefined || v === null) return {}
  if (typeof v !== 'object' || Array.isArray(v)) return bad(`${what}: se esperaba un objeto de filtros.`)
  return v as Record<string, unknown>
}

function str(v: unknown, name: string): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string') return bad(`${name}: debe ser texto.`)
  if (v.length > QUERY_LIMITS.maxString) return bad(`${name}: demasiado largo (máx. ${QUERY_LIMITS.maxString}).`)
  if (v.includes('\0')) return bad(`${name}: contiene caracteres no válidos.`)
  return v
}

function oneOf<T extends string>(v: unknown, name: string, allowed: readonly T[]): T | undefined {
  const s = str(v, name)
  if (s === undefined) return undefined
  if (!(allowed as readonly string[]).includes(s)) return bad(`${name}: valor no admitido.`)
  return s as T
}

function int(v: unknown, name: string, min: number, max: number, dflt: number): number {
  if (v === undefined || v === null) return dflt
  if (typeof v !== 'number' || !Number.isInteger(v)) return bad(`${name}: debe ser un entero.`)
  if (v < min || v > max) return bad(`${name}: fuera de rango (${min}–${max}).`)
  return v
}

/** Ruta relativa del catálogo: solo clave de búsqueda. Sin rutas absolutas, unidades ni `..`. */
export function relPath(v: unknown, name: string): string | undefined {
  const s = str(v, name)
  if (s === undefined) return undefined
  const p = s.replace(/\\/g, '/')
  if (p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.startsWith('//')) return bad(`${name}: debe ser una ruta relativa al repo.`)
  if (p.split('/').some((x) => x === '..')) return bad(`${name}: no se admite «..».`)
  return p.replace(/^\.\//, '')
}

export function projectArg(v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) return bad('Proyecto no válido.')
  return v
}

const INCLUDE = ['current', 'withPrevious', 'all'] as const
const KINDS = ['manifest', 'doc', 'code', 'config', 'other'] as const
const ANALYSIS = ['analyzed', 'stale', 'pending', 'outdated', 'none'] as const
const REL_KINDS = ['imports', 'exports', 'reexports'] as const
const RESOLUTION = ['resolved', 'external', 'not-found', 'ambiguous', 'unsupported', 'unverifiable'] as const

const paging = (o: Record<string, unknown>): { limit: number; offset: number } => ({
  limit: int(o.limit, 'limit', 1, QUERY_LIMITS.maxLimit, QUERY_LIMITS.defaultLimit),
  offset: int(o.offset, 'offset', 0, QUERY_LIMITS.maxOffset, 0)
})
const include = (o: Record<string, unknown>): PersonalPiInclude => oneOf(o.include, 'include', INCLUDE) ?? 'current'

export function filesArgs(v: unknown): Required<Pick<PersonalPiFilesQuery, 'limit' | 'offset'>> & PersonalPiFilesQuery {
  const o = obj(v, 'files')
  const ext = str(o.ext, 'ext')
  if (ext !== undefined && !/^\.[A-Za-z0-9_+-]{1,16}$/.test(ext)) bad('ext: debe ser una extensión con punto (p. ej. .ts).')
  if (o.hasPrevious !== undefined && typeof o.hasPrevious !== 'boolean') bad('hasPrevious: debe ser booleano.')
  if (o.modifiedSince !== undefined && (typeof o.modifiedSince !== 'number' || !Number.isFinite(o.modifiedSince) || o.modifiedSince < 0)) bad('modifiedSince: marca de tiempo no válida.')
  return {
    pathPrefix: relPath(o.pathPrefix, 'pathPrefix'),
    ext,
    kind: oneOf(o.kind, 'kind', KINDS),
    analysis: oneOf(o.analysis, 'analysis', ANALYSIS),
    hasPrevious: o.hasPrevious as boolean | undefined,
    modifiedSince: o.modifiedSince as number | undefined,
    ...paging(o)
  }
}

export function symbolsArgs(v: unknown): Required<Pick<PersonalPiSymbolsQuery, 'limit' | 'offset' | 'include' | 'match'>> & PersonalPiSymbolsQuery {
  const o = obj(v, 'symbols')
  const type = str(o.type, 'type')
  if (type !== undefined && !/^[a-z][a-z0-9_-]{0,39}$/i.test(type)) bad('type: tipo de elemento no válido.')
  return {
    name: str(o.name, 'name'),
    match: oneOf(o.match, 'match', ['exact', 'prefix', 'contains'] as const) ?? 'exact',
    type,
    file: relPath(o.file, 'file'),
    include: include(o),
    ...paging(o)
  }
}

export function relationsArgs(v: unknown): Required<Pick<PersonalPiRelationsQuery, 'limit' | 'offset' | 'include' | 'direction'>> & PersonalPiRelationsQuery {
  const o = obj(v, 'relations')
  if (o.unresolvedOnly !== undefined && typeof o.unresolvedOnly !== 'boolean') bad('unresolvedOnly: debe ser booleano.')
  const q = {
    file: relPath(o.file, 'file'),
    direction: oneOf(o.direction, 'direction', ['out', 'in'] as const) ?? 'out',
    kind: oneOf(o.kind, 'kind', REL_KINDS),
    symbolKey: str(o.symbolKey, 'symbolKey'),
    resolution: oneOf(o.resolution, 'resolution', RESOLUTION),
    unresolvedOnly: o.unresolvedOnly as boolean | undefined,
    include: include(o),
    ...paging(o)
  }
  // Nunca se devuelve «todas las relaciones del repo» sin un ancla: o un archivo, o un elemento, o un filtro de incertidumbre.
  if (!q.file && !q.symbolKey && !q.unresolvedOnly && !q.resolution) bad('relations: indica `file`, `symbolKey`, `resolution` o `unresolvedOnly`.')
  return q
}

export function itemArgs(v: unknown): string {
  const k = str(v, 'key')
  if (!k) return bad('Indica la clave del elemento.')
  return k
}

export function graphArgs(v: unknown): Required<Pick<PersonalPiGraphQuery, 'direction' | 'depth' | 'limit' | 'include'>> & { file: string } {
  const o = obj(v, 'graph')
  const file = relPath(o.file, 'file')
  if (!file) bad('graph: indica `file`.')
  return {
    file: file as string,
    direction: oneOf(o.direction, 'direction', ['imports', 'importedBy'] as const) ?? 'imports',
    depth: int(o.depth, 'depth', 1, QUERY_LIMITS.maxDepth, QUERY_LIMITS.defaultDepth),
    limit: int(o.limit, 'limit', 1, QUERY_LIMITS.maxEdges, QUERY_LIMITS.defaultEdges),
    include: include(o)
  }
}
