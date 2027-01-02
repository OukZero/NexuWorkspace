import { createHash } from 'node:crypto'
import { redact } from '../../../memory/redact'
import type { FileKind } from '../discovery-rules'

/**
 * Contrato del análisis estructural (F3.3.4, S0). Solo tipos y reglas PURAS: sin disco, base de datos ni analizadores.
 * Lo que un analizador devuelve se valida aquí antes de persistirse; un resultado que no cumple se descarta, no se corrige.
 */

export const ANALYZERS = ['tech', 'docs', 'structure', 'symbols'] as const
export type AnalyzerId = (typeof ANALYZERS)[number]

/**
 * Versión de cada analizador. Subirla invalida (no borra) lo que produjo con la anterior y lo marca para recalcular.
 * El contrato arranca en 1: la v8 deja 0 en todo lo previo, que nunca coincide.
 */
export const ANALYZER_VERSION: Readonly<Record<AnalyzerId, number>> = { tech: 1, docs: 1, structure: 1, symbols: 2 }

/**
 * Cómo se obtuvo el dato (eje distinto de `provenance`, que dice de dónde viene).
 *  - observed: leído tal cual de un archivo concreto (nombre declarado, encabezado, import).
 *  - derived: calculado de forma determinista a partir de observaciones (p. ej. «el proyecto usa React» por una dependencia).
 *  - inferred: conclusión heurística; nunca se presenta como confirmada.
 */
export const ORIGINS = ['observed', 'derived', 'inferred'] as const
export type Origin = (typeof ORIGINS)[number]

/** Fuentes que un analizador puede declarar. `proposal` y `confirmed` quedan reservadas a la confirmación del usuario. */
export const ANALYZER_PROVENANCE = ['code', 'docs', 'inferred'] as const
export type AnalyzerProvenance = (typeof ANALYZER_PROVENANCE)[number]

export const ITEM_LIMITS = {
  key: 240,
  name: 200,
  description: 512,
  type: 40,
  /** Motivo de invalidez: texto corto y fijo, nunca contenido del archivo. */
  reason: 120,
  /** Resultados por archivo (el resto se descarta y se registra como truncado). */
  perFile: 500
} as const

/** Resultado de un analizador, listo para validar y persistir. `filePath` es relativo al repo; el id de fila se resuelve al guardar. */
export interface AnalysisItem {
  origin: Origin
  analyzer: AnalyzerId
  analyzerVersion: number
  /** Identidad estable: la misma entrada produce la misma clave en cada pasada (evita duplicados al recalcular). */
  itemKey: string
  type: string
  name: string
  description: string
  line: number
  provenance: AnalyzerProvenance
  /** ∈ [0, 1]. `observed` siempre 1 (se leyó tal cual); `inferred` siempre < 1. */
  confidence: number
  version: string
  /** Archivo de origen. Obligatorio en `observed`; en `derived`/`inferred` es null cuando el resultado abarca el proyecto. */
  filePath: string | null
  /** Hash del contenido (observed) o de las entradas (derived/inferred) del que sale el resultado. */
  inputHash: string
  valid: boolean
  /** Obligatorio si `valid` es false; vacío si es true. */
  invalidReason: string
}

const CTRL = /[\u0000-\u001f\u007f]/

/** Clave estable `analizador:tipo:ámbito:nombre`. Normaliza y acota; no admite caracteres de control. */
export function itemKey(analyzer: AnalyzerId, type: string, scope: string, name: string): string {
  const part = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\|/g, '/').trim()
  return [analyzer, part(type), part(scope), part(name)].join('|').slice(0, ITEM_LIMITS.key)
}

/**
 * Valida un resultado. Devuelve el motivo (texto fijo) si debe descartarse, o null si es válido.
 * Garantiza que una inferencia nunca se registre como observación y que no se guarde nada con aspecto de secreto.
 */
export function validateItem(i: AnalysisItem): string | null {
  if (!ORIGINS.includes(i.origin)) return 'origin'
  if (!ANALYZERS.includes(i.analyzer)) return 'analyzer'
  if (!(ANALYZER_PROVENANCE as readonly string[]).includes(i.provenance)) return 'provenance'
  if (!Number.isInteger(i.analyzerVersion) || i.analyzerVersion < 1) return 'analyzer-version'
  if (!i.itemKey || i.itemKey.length > ITEM_LIMITS.key || CTRL.test(i.itemKey)) return 'item-key'
  if (!i.itemKey.startsWith(`${i.analyzer}|`)) return 'item-key-analyzer'
  if (!i.type || i.type.length > ITEM_LIMITS.type) return 'type'
  if (!i.name || i.name.length > ITEM_LIMITS.name || CTRL.test(i.name)) return 'name'
  if (i.description.length > ITEM_LIMITS.description) return 'description'
  if (!Number.isInteger(i.line) || i.line < 0) return 'line'
  if (!(i.confidence >= 0 && i.confidence <= 1)) return 'confidence'
  if (!i.inputHash) return 'input-hash'
  if (i.filePath !== null && (!i.filePath || i.filePath.startsWith('/') || i.filePath.includes('..') || CTRL.test(i.filePath))) return 'file-path'
  // Coherencia origen ↔ procedencia: lo inferido es siempre `inferred` y lo observado nunca lo es.
  if (i.origin === 'inferred' && i.provenance !== 'inferred') return 'inferred-provenance'
  if (i.origin !== 'inferred' && i.provenance === 'inferred') return 'observed-as-inferred'
  if (i.origin === 'observed' && (i.filePath === null || i.confidence !== 1)) return 'observed-evidence'
  if (i.origin === 'inferred' && i.confidence >= 1) return 'inferred-confidence'
  if (i.valid && i.invalidReason) return 'valid-with-reason'
  if (!i.valid && (!i.invalidReason || i.invalidReason.length > ITEM_LIMITS.reason)) return 'invalid-reason'
  // Nunca se persiste algo que el redactor altere (posible secreto).
  for (const s of [i.name, i.description, i.version]) if (redact(s) !== s) return 'sensitive'
  return null
}

/** Analizador que se encarga de cada tipo de archivo catalogado (null: no se analiza). */
export function analyzerOf(kind: FileKind): AnalyzerId | null {
  switch (kind) {
    case 'manifest':
    case 'config':
      return 'tech'
    case 'doc':
      return 'docs'
    case 'code':
      return 'symbols'
    default:
      return null
  }
}

/**
 * ¿Hay que (re)analizar este archivo? Cierto si nunca se analizó, si cambió su contenido desde el último análisis
 * o si la versión del analizador que lo procesó ya no es la vigente. Solo aplica a archivos catalogados como `indexed`.
 */
export function needsAnalysis(f: { kind: FileKind; state: string; hash: string; analysisHash: string; analysisVersion: number }): boolean {
  if (f.state !== 'indexed' || !f.hash) return false
  const a = analyzerOf(f.kind)
  if (!a) return false
  return f.analysisHash !== f.hash || f.analysisVersion !== ANALYZER_VERSION[a]
}

// ───────────────────────── S3.1: contrato ampliado, identidad por archivo y validación por elemento ─────────────────────────

/** Estado con el que un analizador cierra un archivo. `unsupported` ≠ `unparseable`: no es mi formato / es mi formato pero no pude leerlo. */
export const RESULT_STATUS = ['ok', 'partial', 'unsupported', 'unparseable'] as const
export type ResultStatus = (typeof RESULT_STATUS)[number]

/** Únicas relaciones admitidas (CHECK del esquema). Contención y declaración se modelan como elementos con ámbito, no como relaciones. */
export const RELATION_KINDS = ['imports', 'exports', 'reexports'] as const
export type RelationKind = (typeof RELATION_KINDS)[number]

/** Códigos fijos de aviso: nunca llevan contenido del archivo ni de los resultados (solo el código y un contador). */
export const WARNING_CODES = [
  'invalid-item', // un elemento no superó la validación y se descartó
  'invalid-relation',
  'duplicate-key', // dos elementos de un archivo compartían identidad: se desambiguó o se descartó el repetido
  'per-file-limit', // más resultados de los admitidos por archivo
  'project-limit', // tope de elementos por proyecto alcanzado
  'depth-limit',
  'size-limit',
  'worker-timeout',
  'worker-crash',
  'worker-memory',
  'invalid-result', // el resultado completo no tenía la forma esperada
  'analyzer-error',
  'malformed-entry' // una entrada o sección del manifiesto no se pudo leer (S3.2): lo demás sí
] as const
export type WarningCode = (typeof WARNING_CODES)[number]

export interface AnalysisWarning {
  code: WarningCode
  /** Cuántas veces ocurrió (agregado: evita inundar de avisos). */
  count: number
}

export const ANALYSIS_LIMITS = {
  /** Elementos válidos persistidos por proyecto (decisión 3.5). Al alcanzarlo se detiene la escritura y se informa `partial`/`truncated`. */
  perProject: 200_000,
  /** Relaciones por archivo y por proyecto. */
  relationsPerFile: 500,
  relationsPerProject: 400_000,
  target: 300,
  warnings: WARNING_CODES.length,
  /** Tiempo efectivo por archivo en el worker; pasado esto se termina el hilo. */
  timeoutMs: 10_000,
  /** Memoria del worker (MiB, `resourceLimits.maxOldGenerationSizeMb`). */
  workerMemoryMb: 256
} as const

/** Lo que el analizador declara de cada elemento. Identidad, versión, hash y ruta los rellena Main: un worker no puede falsearlos. */
export interface RawItem {
  origin: Origin
  type: string
  name: string
  description?: string
  line?: number
  provenance: AnalyzerProvenance
  confidence?: number
  version?: string
  /** Identidad local dentro del archivo (p. ej. «Clase.metodo»). Por defecto, el nombre. */
  local?: string
}

/** Formas de relación observadas (S3.5). `local` = declaración exportada del propio archivo; el resto, sintaxis de módulos. */
export const RELATION_FORMS = ['named', 'default', 'namespace', 'all', 'side-effect', 'require', 'local', 'commonjs'] as const
export type RelationForm = (typeof RELATION_FORMS)[number]

export interface RawRelation {
  /** imports/reexports: especificador del módulo. exports (local): nombre exportado. */
  kind: RelationKind
  target: string
  line?: number
  /** Nombre en el módulo de origen (importado / reexportado / enlace local exportado); '*' = todo; '' = sin símbolo. */
  symbol?: string
  /** Nombre visible en este archivo (enlace local importado / nombre exportado). */
  alias?: string
  form?: RelationForm
  typeOnly?: boolean
}

/** Lo que devuelve un analizador (también lo que viaja del worker a Main: se vuelve a validar al recibirlo). */
export interface AnalyzerResult {
  status: ResultStatus
  items: RawItem[]
  relations: RawRelation[]
  warnings: AnalysisWarning[]
  truncated: boolean
}

export interface AnalysisRelation {
  origin: Origin
  analyzer: AnalyzerId
  analyzerVersion: number
  kind: RelationKind
  target: string
  line: number
  filePath: string
  inputHash: string
  /** Identidad estable archivo+sintaxis (no depende de la línea). Vacía si el analizador no aporta evidencia estructurada. */
  relationKey: string
  symbol: string
  alias: string
  form: RelationForm | ''
  typeOnly: boolean
}

/** Resultado ya validado y con identidad completa; es lo único que el motor persiste. */
export interface ValidatedResult {
  status: ResultStatus
  items: AnalysisItem[]
  relations: AnalysisRelation[]
  warnings: AnalysisWarning[]
  truncated: boolean
}

/**
 * Clave estable por archivo: `analizador|tipo|ruta|local[@línea[#n]]`. La ruta es la canónica relativa al repo (jamás absoluta),
 * así dos archivos con el mismo símbolo no se pisan. Si no cabe en el límite se sustituye la cola por un SHA-256 (determinista).
 */
export function fileItemKey(analyzer: AnalyzerId, rel: string, type: string, local: string, suffix = ''): string {
  const part = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\|/g, '/').trim()
  const direct = [analyzer, part(type), part(rel), part(local)].join('|') + suffix
  if (direct.length <= ITEM_LIMITS.key) return direct
  const h = createHash('sha256').update([part(type), part(rel), part(local), suffix].join('\u0000')).digest('hex').slice(0, 40)
  return `${analyzer}|${part(type).slice(0, ITEM_LIMITS.type)}|#${h}`
}

const REL_PATH = /^(?!\/)(?![A-Za-z]:)(?!.*(^|\/)\.\.(\/|$))[^\u0000-\u001f\u007f\\]+$/

/** ¿Es una ruta relativa canónica (sin absoluta, `..`, barras invertidas ni control)? */
export function isCanonicalRel(p: string): boolean {
  return typeof p === 'string' && p.length > 0 && p.length <= 1024 && REL_PATH.test(p)
}

export function validateRelation(r: RawRelation): string | null {
  if (!r || typeof r !== 'object') return 'shape'
  if (!(RELATION_KINDS as readonly string[]).includes(r.kind)) return 'kind'
  if (typeof r.target !== 'string' || !r.target || r.target.length > ANALYSIS_LIMITS.target || CTRL.test(r.target)) return 'target'
  if (r.line !== undefined && (!Number.isInteger(r.line) || r.line < 0)) return 'line'
  if (redact(r.target) !== r.target) return 'sensitive'
  for (const k of ['symbol', 'alias'] as const) {
    const v = r[k]
    if (v !== undefined && (typeof v !== 'string' || v.length > 200 || CTRL.test(v) || redact(v) !== v)) return k
  }
  if (r.form !== undefined && !(RELATION_FORMS as readonly string[]).includes(r.form)) return 'form'
  if (r.typeOnly !== undefined && typeof r.typeOnly !== 'boolean') return 'typeOnly'
  return null
}

/**
 * Identidad estable de una relación observada: analizador, tipo, archivo y la sintaxis (especificador, forma, símbolo, alias, solo-tipo).
 * No incluye la línea (mover código no cambia la relación) ni el contenido. `ord` desambigua repeticiones exactas en el mismo archivo.
 */
export function relationKey(analyzer: AnalyzerId, rel: string, r: { kind: string; target: string; symbol: string; alias: string; form: string; typeOnly: boolean }, ord = 0): string {
  const part = (x: string): string => x.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\|/g, '/')
  const body = [r.kind, part(rel), part(r.target), r.form, part(r.symbol), part(r.alias), r.typeOnly ? 't' : ''].join('|')
  const direct = analyzer + '|' + body + (ord ? '#' + ord : '')
  if (direct.length <= ITEM_LIMITS.key) return direct
  return analyzer + '|' + r.kind + '|#' + createHash('sha256').update(body + '\u0000' + ord).digest('hex').slice(0, 40)
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * Valida la salida de un analizador elemento a elemento y construye lo persistible. Main aporta los campos de confianza
 * (analizador, versión, hash verificado, ruta); todo lo demás se comprueba. Devuelve avisos agregados, sin contenido.
 * Un resultado con la forma rota (no objeto, estado desconocido) se reduce a `unparseable` sin elementos.
 */
export function validateResult(
  analyzer: AnalyzerId,
  ctx: { rel: string; hash: string },
  raw: unknown,
  caps: { perFile?: number; relationsPerFile?: number } = {}
): ValidatedResult {
  const warn = new Map<WarningCode, number>()
  const bump = (c: WarningCode, n = 1): void => void warn.set(c, (warn.get(c) ?? 0) + n)
  const out = (status: ResultStatus, items: AnalysisItem[], relations: AnalysisRelation[], truncated: boolean): ValidatedResult => ({
    status,
    items,
    relations,
    truncated,
    warnings: [...warn].map(([code, count]) => ({ code, count }))
  })
  if (!isObj(raw) || !(RESULT_STATUS as readonly string[]).includes(raw.status as string) || !Array.isArray(raw.items) || !Array.isArray(raw.relations)) {
    bump('invalid-result')
    return out('unparseable', [], [], false)
  }
  if (!isCanonicalRel(ctx.rel) || !ctx.hash) {
    bump('invalid-result')
    return out('unparseable', [], [], false)
  }
  let status = raw.status as ResultStatus
  let truncated = raw.truncated === true
  // Avisos que declara el analizador (p. ej. `malformed-entry`): solo códigos conocidos y contadores acotados; nunca texto libre.
  if (Array.isArray(raw.warnings)) {
    for (const w of raw.warnings.slice(0, WARNING_CODES.length) as unknown[]) {
      if (isObj(w) && (WARNING_CODES as readonly string[]).includes(w.code as string) && Number.isInteger(w.count) && (w.count as number) > 0 && (w.count as number) <= 100_000) bump(w.code as WarningCode, w.count as number)
    }
  }
  if (status === 'unsupported' || status === 'unparseable') {
    // Estos estados no aportan elementos: cualquier cosa adjunta se ignora (no se mezcla «no sé leerlo» con resultados).
    return out(status, [], [], truncated)
  }
  const perFile = caps.perFile ?? ITEM_LIMITS.perFile
  const relCap = caps.relationsPerFile ?? ANALYSIS_LIMITS.relationsPerFile
  const items: AnalysisItem[] = []
  const used = new Map<string, number>()
  let degraded = false
  for (const it of raw.items as unknown[]) {
    if (items.length >= perFile) {
      bump('per-file-limit')
      truncated = true
      degraded = true
      break
    }
    if (!isObj(it) || typeof it.type !== 'string' || typeof it.name !== 'string') {
      bump('invalid-item')
      degraded = true
      continue
    }
    const local = typeof it.local === 'string' && it.local ? it.local : it.name
    const line = it.line === undefined ? 0 : (it.line as number)
    const base = fileItemKey(analyzer, ctx.rel, it.type, local)
    // Dos elementos con la misma identidad en un archivo: el segundo se desambigua por línea (y contador), nunca se pisa.
    let key = base
    const seen = used.get(base) ?? 0
    if (seen > 0) {
      bump('duplicate-key')
      key = fileItemKey(analyzer, ctx.rel, it.type, local, `@${Number.isInteger(line) ? line : 0}${seen > 1 ? `#${seen}` : ''}`)
    }
    used.set(base, seen + 1)
    const cand: AnalysisItem = {
      origin: it.origin as Origin,
      analyzer,
      analyzerVersion: ANALYZER_VERSION[analyzer],
      itemKey: key,
      type: it.type,
      name: it.name,
      description: typeof it.description === 'string' ? it.description : it.description === undefined ? '' : (null as unknown as string),
      line: line,
      provenance: it.provenance as AnalyzerProvenance,
      confidence: it.confidence === undefined ? (it.origin === 'inferred' ? 0.5 : 1) : (it.confidence as number),
      version: typeof it.version === 'string' ? it.version : it.version === undefined ? '' : (null as unknown as string),
      filePath: ctx.rel,
      inputHash: ctx.hash,
      valid: true,
      invalidReason: ''
    }
    if (cand.description === null || cand.version === null || validateItem(cand)) {
      bump('invalid-item')
      degraded = true
      continue
    }
    items.push(cand)
  }
  const relations: AnalysisRelation[] = []
  const seenRel = new Set<string>()
  const ordOf = new Map<string, number>()
  for (const r of raw.relations as unknown[]) {
    if (relations.length >= relCap) {
      bump('per-file-limit')
      truncated = true
      degraded = true
      break
    }
    if (!isObj(r) || validateRelation(r as unknown as RawRelation)) {
      bump('invalid-relation')
      degraded = true
      continue
    }
    const rr = r as unknown as RawRelation
    const line = rr.line ?? 0
    const structured = rr.form !== undefined
    const body = { kind: rr.kind, target: rr.target, symbol: rr.symbol ?? '', alias: rr.alias ?? '', form: rr.form ?? '', typeOnly: rr.typeOnly === true }
    if (structured) {
      // con evidencia estructurada la identidad no incluye la línea: una repetición exacta recibe un ordinal estable (no se descarta)
      const sig = `${body.kind}|${body.target}|${body.form}|${body.symbol}|${body.alias}|${body.typeOnly}`
      const ord = ordOf.get(sig) ?? 0
      ordOf.set(sig, ord + 1)
      relations.push({
        origin: 'observed', analyzer, analyzerVersion: ANALYZER_VERSION[analyzer], kind: rr.kind, target: rr.target, line, filePath: ctx.rel, inputHash: ctx.hash,
        relationKey: relationKey(analyzer, ctx.rel, body, ord), symbol: body.symbol, alias: body.alias, form: rr.form as RelationForm, typeOnly: body.typeOnly
      })
      continue
    }
    const sig = `${rr.kind}|${rr.target}|${line}`
    if (seenRel.has(sig)) continue // repetida exacta: sin información nueva
    seenRel.add(sig)
    relations.push({
      origin: 'observed', analyzer, analyzerVersion: ANALYZER_VERSION[analyzer], kind: rr.kind, target: rr.target, line, filePath: ctx.rel, inputHash: ctx.hash,
      relationKey: '', symbol: '', alias: '', form: '', typeOnly: false
    })
  }
  // `ok` solo si no se omitió nada; lo que el analizador diga `ok` pero perdió elementos se degrada a `partial`.
  if (status === 'ok' && (degraded || truncated)) status = 'partial'
  if (status === 'partial') truncated = truncated || false
  return out(status, items, relations, truncated)
}
