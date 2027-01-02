import { isSensitiveFile } from '../conversations/guard'

/**
 * Reglas PURAS del descubrimiento (sin Electron, IPC, disco ni base de datos): qué se mira, qué se ignora y cómo se clasifica.
 * Todo lo que decide si un archivo se abre vive aquí y está probado; `discovery.ts` solo aplica estas reglas.
 */

/** Límites centralizados. Al alcanzar uno la pasada termina INCOMPLETA (nunca se barren los borrados). */
export const LIMITS = {
  /** Archivos elegibles por repo. */
  maxFiles: 50_000,
  /** Profundidad máxima de carpetas desde la raíz. */
  maxDepth: 20,
  /** Archivos por lote transaccional. */
  batch: 200,
  /** Tamaño máximo que se lee para calcular el hash; por encima, fila `skipped` con motivo `size`. */
  maxHashBytes: 5 * 1024 * 1024,
  /** Cada cuántas entradas se cede el bucle de eventos. */
  yieldEvery: 64,
  /** Ventana de resolución temporal (FAT/exFAT = 2 s) para la regla «racy». */
  racyWindowMs: 2000
} as const

/**
 * Versión de las reglas de descubrimiento. Si cambian (exclusiones, clasificación, algoritmo de hash), subirla hace que el catálogo
 * se revise entero en la siguiente pasada aunque tamaño y mtime coincidan.
 */
export const DISCOVERY_VERSION = 1

/** Carpetas que no se recorren ni se listan. `.tmp-emb` NO está: es una carpeta de este repo, no una regla global. */
export const EXCLUDED_DIRS: readonly string[] = [
  '.git', 'node_modules', '.venv', 'venv', 'target', 'bin', 'obj', '__pycache__', '.gradle', 'vendor', '.terraform', '.aws', '.ssh', 'dist', 'build'
]
const EXCLUDED_SET = new Set(EXCLUDED_DIRS.map((d) => d.toLowerCase()))
export const isExcludedDir = (name: string): boolean => EXCLUDED_SET.has(name.toLowerCase())

/** Además de `SENSITIVE_FILE_GLOBS` del guardián (se reutiliza): estado de infraestructura y almacenes de claves. */
const EXTRA_SENSITIVE = [/\.tfvars$/i, /\.tfstate(\.|$)/i, /\.(jks|keystore|ppk|gpg|asc)$/i, /^\.dockercfg$/i, /^\.htpasswd$/i]
export function isSensitivePath(rel: string): boolean {
  const base = rel.replace(/\\/g, '/').split('/').pop() ?? ''
  return isSensitiveFile(rel) || EXTRA_SENSITIVE.some((r) => r.test(base))
}

export type FileKind = 'manifest' | 'doc' | 'code' | 'config' | 'other'

const MANIFEST_NAMES = new Set([
  'package.json', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts', 'go.mod', 'cargo.toml',
  'pyproject.toml', 'requirements.txt', 'composer.json', 'gemfile', 'global.json', 'directory.build.props', 'tsconfig.json'
])
const MANIFEST_EXT = new Set(['.csproj', '.fsproj', '.vbproj', '.sln'])
/** Lockfiles y derivados: ruido enorme sin valor para entender el proyecto. */
const IGNORED_NAMES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'composer.lock', 'cargo.lock', 'poetry.lock', 'gemfile.lock', '.ds_store', 'thumbs.db'])
const DOC_EXT = new Set(['.md', '.mdx', '.rst', '.txt', '.adoc'])
const CODE_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.py', '.java', '.kt', '.go', '.rs', '.cs', '.rb', '.php', '.c', '.cc', '.cpp', '.h', '.hpp',
  '.swift', '.scala', '.sql', '.sh', '.ps1', '.vue', '.svelte', '.css', '.scss', '.html'
])
const CONFIG_EXT = new Set(['.json', '.yaml', '.yml', '.toml', '.ini', '.xml', '.properties', '.cfg', '.conf'])
const CONFIG_NAMES = new Set(['dockerfile', '.editorconfig', '.gitignore', '.dockerignore', '.gitattributes', 'makefile', '.env.example', '.env.sample'])

/** Lista blanca por nombre/extensión. `null` = no se mira (binarios, medios, lockfiles, desconocidos): no genera fila ni se abre. */
export function classify(name: string): FileKind | null {
  const n = name.toLowerCase()
  if (IGNORED_NAMES.has(n)) return null
  if (MANIFEST_NAMES.has(n)) return 'manifest'
  if (CONFIG_NAMES.has(n)) return 'config'
  const dot = n.lastIndexOf('.')
  const ext = dot > 0 ? n.slice(dot) : ''
  if (MANIFEST_EXT.has(ext)) return 'manifest'
  if (/^readme(\.|$)/.test(n) || /^(changelog|contributing|license)(\.|$)/.test(n)) return 'doc'
  if (DOC_EXT.has(ext)) return 'doc'
  if (CODE_EXT.has(ext)) return 'code'
  if (CONFIG_EXT.has(ext)) return 'config'
  return null
}

/** ¿Esta ruta relativa (con «/») cae dentro de una carpeta excluida por el usuario? */
export const underExcluded = (rel: string, excludedRel: readonly string[]): boolean => {
  // `excludedRel` sale de rutas normalizadas en minúsculas (Windows no distingue mayúsculas): se compara igual, o `Src/Privado` se colaría.
  // En un sistema que sí distinga, esto excluye de más, que es el lado seguro.
  const r = rel.toLowerCase()
  return excludedRel.some((e) => e && (r === e.toLowerCase() || r.startsWith(e.toLowerCase() + '/')))
}

/** Profundidad de carpetas de una ruta relativa de archivo: `a/b/c.ts` → 2. */
export const depthOf = (rel: string): number => rel.split('/').length - 1

/** Decisión previa a abrir NADA de una ruta de archivo. `reason` es siempre un código genérico, nunca la ruta. */
export type Pre = { open: true; kind: FileKind } | { open: false; why: 'sensitive' | 'excluded' | 'ignored' | 'depth' }
export function preflight(rel: string, excludedRel: readonly string[]): Pre {
  if (underExcluded(rel, excludedRel)) return { open: false, why: 'excluded' }
  if (rel.split('/').slice(0, -1).some(isExcludedDir)) return { open: false, why: 'excluded' }
  if (isSensitivePath(rel)) return { open: false, why: 'sensitive' }
  if (depthOf(rel) > LIMITS.maxDepth) return { open: false, why: 'depth' }
  const kind = classify(rel.split('/').pop() ?? '')
  return kind ? { open: true, kind } : { open: false, why: 'ignored' }
}

/**
 * Regla «racy»: un archivo cuyo mtime cae dentro de la ventana de resolución anterior al momento de referencia pudo cambiar sin que
 * mtime cambiara, así que se relee aunque tamaño y mtime coincidan. La referencia es el INICIO de la pasada previa y, si es anterior,
 * el instante en que se leyó ese archivo (así una pasada previa cancelada no la adelanta). Límite documentado: un cambio que conserve
 * tamaño y mtime fuera de esa ventana no se detecta en modo rápido (sí en `deep`).
 */
export const isRacy = (mtimeMs: number, ref: number, window: number = LIMITS.racyWindowMs): boolean => ref <= 0 || mtimeMs >= ref - window

export interface PrevFile {
  size: number
  mtime: number
  analyzerVersion: number
  hash: string
  state: string
  analyzedAt: number
}
/** ¿Hay que releer el contenido? Archivo nuevo, modo profundo, reglas nuevas, estado no indexado, tamaño/mtime distintos o racy. */
export function needsHash(prev: PrevFile | undefined, cur: { size: number; mtimeMs: number }, o: { deep: boolean; prevScanStartedAt: number; racyWindowMs?: number }): boolean {
  if (!prev || o.deep || !prev.hash || prev.state !== 'indexed' || prev.analyzerVersion !== DISCOVERY_VERSION) return true
  if (prev.size !== cur.size || prev.mtime !== Math.floor(cur.mtimeMs)) return true
  const ref = o.prevScanStartedAt > 0 ? Math.min(o.prevScanStartedAt, prev.analyzedAt || o.prevScanStartedAt) : 0
  return isRacy(cur.mtimeMs, ref, o.racyWindowMs)
}
