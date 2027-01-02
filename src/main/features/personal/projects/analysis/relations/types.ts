import { ANALYZER_VERSION, type RelationForm } from '../contract'

/**
 * Tipos compartidos del motor de relaciones (F3.3.4 S3.5). Todo el motor es función pura sobre estos datos: el acceso a la base de datos
 * vive solo en `relation-store.ts` y `relation-runner.ts`.
 */

/** Versión del resolvedor: entra en la huella de cada relación derivada. Subirla recalcula todo en la siguiente pasada. */
export const RESOLVER_VERSION = ANALYZER_VERSION.structure

/** Estado de una resolución. `resolved` solo si el destino es un archivo del catálogo; nunca se inventa un destino. */
export type ResolveStatus = 'resolved' | 'external' | 'not-found' | 'ambiguous' | 'unsupported' | 'unverifiable'

/** Archivo del catálogo (solo metadatos; el contenido no se vuelve a leer salvo `tsconfig.json`). */
export interface CatalogFile {
  id: number
  rel: string
  hash: string
  kind: string
  analysisHash: string
  analysisVersion: number
}

/** Relación observada (origen `observed`, analizador `symbols`) tal como está persistida. */
export interface ObservedRel {
  id: number
  fileId: number
  key: string
  kind: 'imports' | 'exports' | 'reexports'
  target: string
  symbol: string
  alias: string
  form: RelationForm | ''
  typeOnly: boolean
  line: number
  inputHash: string
  /** `previous` explícito o implícito (la huella de entrada ya no es la del archivo): se conserva pero no se confirma. */
  previous: boolean
  valid: boolean
  invalidReason: string
}

/** Declaración del catálogo (elemento `symbols` válido) del ámbito superior de un archivo. */
export interface DeclItem {
  key: string
  type: string
  name: string
}

export interface Resolution {
  status: ResolveStatus
  /** Ruta relativa del archivo destino (solo `resolved`). */
  target: string
  /** Motivo corto y fijo (nunca contenido del repo). */
  detail: string
}

/** Configuración de resolución derivada de un `tsconfig.json` (solo alias deterministas). */
export interface ResolverConfig {
  state: 'none' | 'valid' | 'invalid' | 'unsupported' | 'unverifiable'
  /** Carpeta (relativa al repo) del tsconfig; `baseUrl` y `paths` se interpretan desde ella. */
  dir: string
  /** Carpeta base para los alias, relativa al repo (`''` = raíz). `null` si no hay `baseUrl`. */
  baseUrl: string | null
  paths: { pattern: string; targets: string[] }[]
  /** Huella (estado + contenido del tsconfig): entra en la huella de las relaciones que dependen de ella. */
  hash: string
}

/** Relación derivada deseada (resultado del constructor, aún sin persistir). */
export interface DesiredRel {
  /** Clave de la relación derivada; 1:1 con la observada. */
  relationKey: string
  obsKey: string
  fileId: number
  kind: 'imports' | 'exports' | 'reexports'
  target: string
  resolved: string
  line: number
  status: ResolveStatus
  detail: string
  symbol: string
  alias: string
  form: RelationForm | ''
  typeOnly: boolean
  /** Clave del elemento (`pai_pi_items.item_key`) demostrado como destino; vacía si solo se prueba la dependencia entre archivos. */
  targetKey: string
  resolverHash: string
  /** La fuente es `previous`: la derivada también (se conserva, no se presenta como vigente). */
  previous: boolean
  /** La observada ya no es válida: la derivada se invalida con esa causa. */
  invalidReason: string
  /** Evidencia no concluyente (destino sin analizar, catálogo incompleto…): nunca sustituye a una relación más fuerte ya persistida. */
  weak: boolean
  /** Archivos consultados (`ruta@huella`): se revalida que no hayan cambiado antes de escribir. */
  trail: string[]
}
