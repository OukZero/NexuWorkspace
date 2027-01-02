import { ANALYZERS, ANALYZER_VERSION, analyzerOf, type AnalyzerId } from './contract'
import type { FileKind } from '../discovery-rules'

/**
 * Registro de analizadores (F3.3.4, S3.1). Solo METADATOS: qué analizadores existen, su versión y qué archivos admiten.
 * El código ejecutable vive en una tabla ESTÁTICA dentro del worker (`worker-entry.ts`): aquí no hay rutas de módulo,
 * `require` dinámico ni nada que el Renderer o el usuario pueda aportar. Un analizador sin implementación consta como
 * `pending` y nunca como operativo.
 */
export type AnalyzerState = 'available' | 'pending'

export interface AnalyzerDef {
  id: AnalyzerId
  version: number
  kinds: readonly FileKind[]
  /** `available` solo si la implementación existe y se ha registrado a propósito; en S3.1 ninguno. */
  state: AnalyzerState
  /** Nombre del módulo esperado (estático). Un registro cuyo módulo no coincida con el esperado se rechaza. */
  module: string
}

/** Módulo y tipos de archivo esperados de cada id: la fuente de verdad contra la que se valida un registro. */
export const EXPECTED: Readonly<Record<AnalyzerId, { module: string; kinds: readonly FileKind[] }>> = {
  tech: { module: 'analyzers/tech', kinds: ['manifest', 'config'] },
  docs: { module: 'analyzers/docs', kinds: ['doc'] },
  structure: { module: 'analyzers/structure', kinds: [] },
  symbols: { module: 'analyzers/symbols', kinds: ['code'] }
}

export type Compat = { ok: true } | { ok: false; why: 'unknown' | 'pending' | 'kind' }

export interface AnalyzerRegistry {
  get(id: string): AnalyzerDef | undefined
  list(): AnalyzerDef[]
  version(id: string): number | undefined
  isAvailable(id: string): boolean
  /** ¿Puede este analizador procesar un archivo de ese tipo? Distingue desconocido, pendiente y tipo no admitido. */
  compatible(id: string, kind: FileKind): Compat
  /** Analizador que corresponde a un tipo de archivo y está operativo (null si ninguno). */
  forKind(kind: FileKind): AnalyzerId | null
}

/** Construye un registro; rechaza ids repetidos o desconocidos, versiones distintas de la vigente y módulos inesperados. */
export function createAnalyzerRegistry(defs: readonly AnalyzerDef[]): AnalyzerRegistry {
  const map = new Map<string, AnalyzerDef>()
  for (const d of defs) {
    if (!(ANALYZERS as readonly string[]).includes(d.id)) throw new Error('Analizador desconocido.')
    if (map.has(d.id)) throw new Error('Analizador duplicado.')
    if (d.version !== ANALYZER_VERSION[d.id]) throw new Error('Versión de analizador no vigente.')
    if (d.module !== EXPECTED[d.id].module) throw new Error('El módulo no corresponde al analizador.')
    if (d.state !== 'available' && d.state !== 'pending') throw new Error('Estado de analizador no válido.')
    if (d.kinds.some((k) => !EXPECTED[d.id].kinds.includes(k))) throw new Error('Tipos de archivo no admitidos por el analizador.')
    map.set(d.id, { ...d, kinds: [...d.kinds] })
  }
  return {
    get: (id) => map.get(id),
    list: () => [...map.values()],
    version: (id) => map.get(id)?.version,
    isAvailable: (id) => map.get(id)?.state === 'available',
    compatible(id, kind) {
      const d = map.get(id)
      if (!d) return { ok: false, why: 'unknown' }
      if (d.state !== 'available') return { ok: false, why: 'pending' }
      return d.kinds.includes(kind) && analyzerOf(kind) === id ? { ok: true } : { ok: false, why: 'kind' }
    },
    forKind(kind) {
      const a = analyzerOf(kind)
      return a && map.get(a)?.state === 'available' && map.get(a)!.kinds.includes(kind) ? a : null
    }
  }
}

/** Registro de producción: `tech` (S3.2), `docs` (S3.3) y `symbols` (S3.4) tienen implementación; structure sigue `pending`. Debe coincidir con IMPLS de worker-entry. */
const IMPLEMENTED: ReadonlySet<string> = new Set(['tech', 'docs', 'symbols'])

export function defaultRegistry(): AnalyzerRegistry {
  return createAnalyzerRegistry(
    ANALYZERS.map((id) => ({ id, version: ANALYZER_VERSION[id], kinds: EXPECTED[id].kinds, state: (IMPLEMENTED.has(id) ? 'available' : 'pending') as AnalyzerState, module: EXPECTED[id].module }))
  )
}
