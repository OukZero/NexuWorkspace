import { ANALYZER_VERSION } from '../contract'
import type { CatalogFile, DeclItem, ObservedRel, Resolution } from './types'

/**
 * Correspondencia de símbolos (F3.3.4 S3.5), pura. Dado un archivo destino y un nombre exportado, decide qué declaración del catálogo
 * lo respalda. Solo se afirma lo demostrable: si hay varios candidatos, la declaración no es del ámbito superior, el archivo no está
 * analizado con la versión vigente o la cadena de reexportaciones no se puede seguir, el resultado es «solo archivo» (con motivo).
 * Un nombre NO es un identificador: la clave del elemento (`item_key`) sí.
 */

export interface MatchEnv {
  file(rel: string): CatalogFile | undefined
  fileById(id: number): CatalogFile | undefined
  /** Relaciones observadas de exportación/reexportación del archivo (todas; el filtrado de validez lo hace el matcher). */
  exportsOf(fileId: number): ObservedRel[]
  declsOf(fileId: number): DeclItem[]
  resolve(fromRel: string, spec: string): Resolution
  /** Sello del archivo y de sus datos de análisis en el momento del cálculo; se revalida dentro de la transacción antes de escribir. */
  stamp(f: CatalogFile): string
}

/** Resultado: `matched` = hay elemento demostrado; `file-only` = solo la dependencia entre archivos. */
export type Match =
  | { k: 'matched'; key: string; rel: string; trail: string[] }
  | { k: 'file-only'; detail: string; /** ¿es una conclusión estable (ausencia/ambigüedad demostrada) o falta evidencia? */ definite: boolean; rel: string; trail: string[] }

const MAX_DEPTH = 8

/** Un archivo solo da pruebas de símbolos si su análisis es el vigente (misma huella y versión del analizador `symbols`). */
export function fresh(f: CatalogFile): boolean {
  return f.hash !== '' && f.analysisHash === f.hash && f.analysisVersion === ANALYZER_VERSION.symbols
}

/** ¿Es la declaración de ámbito superior con este nombre? El tramo local de `item_key` (`analizador|tipo|ruta|local~sufijo`) debe ser el nombre. */
function topLevel(d: DeclItem): string {
  const parts = d.key.split('|')
  if (parts.length < 4 || parts[3].startsWith('#')) return '' // clave abreviada por longitud: no verificable
  const local = parts.slice(3).join('|')
  const i = local.indexOf('~')
  return i < 0 ? local : local.slice(0, i)
}

function declFor(env: MatchEnv, f: CatalogFile, name: string): { key: string } | { detail: string } {
  if (!name) return { detail: 'unnamed' }
  const c = env.declsOf(f.id).filter((d) => d.name === name && topLevel(d) === name)
  if (c.length === 1) return { key: c[0].key }
  return { detail: c.length ? 'declaration-ambiguous' : 'declaration-not-found' }
}

/** Filas confirmadas (válidas y no `previous`) de exportación del archivo. */
function confirmed(env: MatchEnv, f: CatalogFile): ObservedRel[] | null {
  const rows = env.exportsOf(f.id).filter((r) => r.valid)
  return rows.some((r) => r.previous) ? null : rows
}

/** Resuelve el nombre exportado `name` de `file`, siguiendo reexportaciones con tope de profundidad y detección de ciclos. */
export function matchExport(env: MatchEnv, file: CatalogFile, name: string, typeOnlyUse = false, depth = 0, seen: Set<string> = new Set()): Match {
  const trail = [env.stamp(file)]
  const only = (detail: string, definite: boolean, extra: string[] = []): Match => ({ k: 'file-only', detail, definite, rel: file.rel, trail: [...trail, ...extra] })
  if (depth > MAX_DEPTH) return only('depth-limit', false)
  const guard = `${file.id}#${name}`
  if (seen.has(guard)) return only('cycle', true)
  seen.add(guard)
  if (!fresh(file)) return only('target-unanalyzed', false)
  const rows = confirmed(env, file)
  if (!rows) return only('target-previous', false)

  const direct = rows.filter((r) => r.kind === 'exports' && r.alias === name)
  // las repeticiones exactas (sobrecargas) no son candidatos distintos
  const distinct = new Map<string, ObservedRel>()
  for (const r of direct) distinct.set(`${r.form}|${r.symbol}`, r)
  if (distinct.size > 1) return only('export-ambiguous', true)
  if (distinct.size === 1) {
    const r = [...distinct.values()][0]
    if (r.form === 'commonjs') return only('commonjs', true)
    const d = declFor(env, file, r.symbol)
    if ('key' in d) return { k: 'matched', key: d.key, rel: file.rel, trail }
    return only(d.detail, true)
  }

  const re = rows.filter((r) => r.kind === 'reexports' && r.alias === name && (r.form === 'named' || r.form === 'namespace'))
  if (re.length > 1) return only('export-ambiguous', true)
  if (re.length === 1) {
    const r = re[0]
    if (r.form === 'namespace') return only('namespace-reexport', true)
    const t = env.resolve(file.rel, r.target)
    if (t.status !== 'resolved') return only(t.status === 'external' ? 'reexport-external' : `reexport-${t.status}`, t.status === 'external' || t.status === 'ambiguous' || t.status === 'not-found')
    const tf = env.file(t.target)
    if (!tf) return only('reexport-not-found', false)
    const inner = matchExport(env, tf, r.symbol, typeOnlyUse, depth + 1, seen)
    return { ...inner, trail: [...trail, ...inner.trail] }
  }

  // `export * from` nunca reexporta `default`
  if (name !== 'default') {
    const stars = rows.filter((r) => r.kind === 'reexports' && r.form === 'all' && (typeOnlyUse || !r.typeOnly))
    const found: Extract<Match, { k: 'matched' }>[] = []
    let unknown = ''
    const extra: string[] = []
    for (const s of stars) {
      const t = env.resolve(file.rel, s.target)
      if (t.status !== 'resolved') {
        // un `export *` externo o sin resolver podría aportar el nombre: no se puede afirmar su ausencia
        unknown = unknown || (t.status === 'external' ? 'star-external' : `star-${t.status}`)
        continue
      }
      const tf = env.file(t.target)
      if (!tf) {
        unknown = unknown || 'star-not-found'
        continue
      }
      const m = matchExport(env, tf, name, typeOnlyUse, depth + 1, new Set(seen))
      extra.push(...m.trail)
      if (m.k === 'matched') found.push(m)
      else if (!m.definite) unknown = unknown || m.detail
      else if (m.detail !== 'symbol-not-found' && m.detail !== 'cycle') unknown = unknown || m.detail
    }
    if (found.length === 1 && !unknown) return { ...found[0], trail: [...trail, ...extra] }
    if (found.length > 1) return only('star-ambiguous', true, extra)
    if (found.length === 1) return only('star-unverifiable', false, extra) // otro `export *` no verificable podría chocar
    if (unknown) return only(unknown, false, extra)
  }
  // sin ninguna vía: ausencia demostrada (archivo analizado con la versión vigente y sin filas `previous`)
  if (rows.some((r) => r.form === 'commonjs')) return only('commonjs', true)
  return only('symbol-not-found', true)
}

/** Declaración local de un símbolo exportado por el propio archivo (relaciones `exports`). */
export function matchLocal(env: MatchEnv, file: CatalogFile, row: ObservedRel): Match {
  const trail = [env.stamp(file)]
  if (row.form === 'commonjs') return { k: 'file-only', detail: 'commonjs', definite: true, rel: file.rel, trail }
  if (!fresh(file)) return { k: 'file-only', detail: 'target-unanalyzed', definite: false, rel: file.rel, trail }
  const d = declFor(env, file, row.symbol)
  if ('key' in d) return { k: 'matched', key: d.key, rel: file.rel, trail }
  return { k: 'file-only', detail: d.detail, definite: true, rel: file.rel, trail }
}
