// Archivos originales del paquete portable (Hito 16): qué viaja, qué no y por qué. Solo lee; nunca sigue enlaces ni modifica nada.
import fs from 'node:fs'
import path from 'node:path'
import type { KxFileCategory, KxFileEntry, KxFileSelection } from '../../../../shared/types'
import { classify, isSensitivePath, underExcluded } from '../projects/discovery-rules'
import { PackageError, sha256 } from './container'

export const FILE_LIMITS = { files: 20_000, fileBytes: 50 * 1024 * 1024, totalBytes: 400 * 1024 * 1024, depth: 30 }

/** Nunca viajan ni se escriben, se pida lo que se pida: historial de Git (trae hooks y credenciales) y carpetas de claves. */
const NEVER_DIRS = new Set(['.git', '.ssh', '.aws', '.gnupg', '.azure', '.kube'])
/** Regenerables: fuera por defecto, pero se pueden pedir (a veces `bin` o `build` guardan código de verdad). */
const REGENERABLE_DIRS = new Set(['node_modules', 'bin', 'obj', '.vs', 'dist', 'build', 'out', 'target', '__pycache__', '.venv', 'venv', '.gradle', '.next', '.nuxt', 'coverage', '.cache', 'vendor', '.terraform', 'testresults', 'test-results'])
const TEMP = /\.(log|tmp|temp|swp|pyc|tsbuildinfo)$|^(thumbs\.db|\.ds_store)$|~$/i
const DATABASE = /\.(db|db3|sqlite3?|mdf|ldf|ndf|bak|dmp)(-wal|-shm|-journal)?$/i

const QUOTE = `["'\`]`
const WORD = '(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|client[_-]?secret|contrase[ñn]a)'
/**
 * Detector para CONTENIDO de archivos. `redact` (pensado para prosa) marca `password: string` o `token = randomUUID()`, así que en
 * código solo cuentan los formatos de token reconocibles y los valores literales; en configuración, también los valores sin comillas.
 */
const SECRET_ALWAYS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/,
  /\bsk-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\bnpm_[A-Za-z0-9]{36}/,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/,
  /\b[a-z][a-z0-9+.-]{1,19}:\/\/[^\s:/@'"${}<>]+:[^\s@/'"${}<>]{3,}@/i,
  /(?:Password|Pwd|AccountKey|SharedAccessKey)=(?![{$<*%])[^;"'\s]{4,};/i,
  new RegExp(`${WORD}\\w*${QUOTE}?\\s*[:=]\\s*${QUOTE}(?![{$<*%])[^"'\`\\s]{6,}${QUOTE}`, 'i')
]
const SECRET_CONFIG = new RegExp(`^\\s*[\\w.-]*${WORD}[\\w.-]*\\s*[:=]\\s*(?![{$<*%"'])[^\\s"',#]{6,}\\s*$`, 'im')
const UNQUOTED_CONFIG = /\.(ya?ml|ini|toml|properties|cfg|conf)$/i

export const looksSecret = (rel: string, text: string): boolean => SECRET_ALWAYS.some((r) => r.test(text)) || (UNQUOTED_CONFIG.test(rel) && SECRET_CONFIG.test(text))
export const isBinary = (b: Buffer): boolean => b.subarray(0, 8192).includes(0)

const categoryOf = (rel: string, binary: boolean): KxFileCategory => {
  const kind = classify(rel.split('/').pop() ?? '')
  return binary || !kind || kind === 'other' ? 'resource' : kind
}

const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i
/** Motivo por el que una ruta de un paquete no puede escribirse en este equipo, o `null`. La misma regla vale al exportar. */
export function unsafeRel(rel: string): string | null {
  if (typeof rel !== 'string' || !rel || rel.length > 400) return 'la ruta está vacía o es demasiado larga'
  if (/^[/\\]|^[A-Za-z]:|\\/.test(rel)) return 'no es una ruta relativa con «/»'
  const parts = rel.split('/')
  if (parts.length > FILE_LIMITS.depth) return 'hay demasiados niveles de carpetas'
  for (const p of parts) {
    // eslint-disable-next-line no-control-regex
    if (!p || p === '.' || p === '..' || /[<>:"|?*\u0000-\u001f]/.test(p)) return 'contiene un nombre no permitido'
    if (/[. ]$/.test(p) || DEVICE.test(p)) return 'contiene un nombre que Windows no admite'
    if (NEVER_DIRS.has(p.toLowerCase()) || /^git~\d$/i.test(p)) return 'apunta a una carpeta reservada (.git o de claves)'
  }
  return null
}

export interface Collected {
  entries: KxFileEntry[]
  /** Contenido por hash: dos archivos iguales se guardan una vez. */
  blobs: Map<string, Buffer>
  bytes: number
}

export function collectFiles(root: string, excludedRel: readonly string[], selection: KxFileSelection = {}, tick?: (done: number, total: number) => void): Collected {
  const omit = (selection.omit ?? []).map((p) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()).filter(Boolean)
  const allow = new Set((selection.allow ?? []).map((p) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()))
  const kinds = selection.categories
  const entries: KxFileEntry[] = []
  const blobs = new Map<string, Buffer>()
  let bytes = 0
  let count = 0

  const out = (p: string, reason: string, overridable: boolean, size = 0, category: KxFileCategory = 'resource'): void =>
    void entries.push({ path: p, status: 'excluded', reason, overridable, size, category, sha256: '', mtime: 0, binary: false })

  const walk = (dir: string, rel: string, depth: number): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const child = rel ? `${rel}/${e.name}` : e.name
      const low = child.toLowerCase()
      const abs = path.join(dir, e.name)
      const shown = e.isDirectory() ? `${child}/` : child
      // lo que el usuario excluyó por privacidad manda sobre cualquier excepción
      if (underExcluded(child, excludedRel)) { out(shown, 'excluido por tu configuración de privacidad', false); continue }
      if (omit.includes(low)) { out(shown, 'no seleccionado', false); continue }
      if (e.isSymbolicLink()) { out(child, 'enlace simbólico o unión: no se sigue', false); continue }
      if (e.isDirectory()) {
        const name = e.name.toLowerCase()
        if (NEVER_DIRS.has(name)) out(shown, name === '.git' ? 'historial de Git: no se incluye' : 'carpeta de credenciales', false)
        else if (REGENERABLE_DIRS.has(name) && !allow.has(low)) out(shown, 'regenerable (dependencias, compilación o caché)', true)
        else if (depth >= FILE_LIMITS.depth) out(shown, 'demasiados niveles de carpetas', false)
        else walk(abs, child, depth + 1)
        continue
      }
      if (!e.isFile()) { out(child, 'archivo especial', false); continue }
      const bad = unsafeRel(child)
      if (bad) { out(child, bad, false); continue }
      if (isSensitivePath(child)) { out(child, 'archivo sensible (credenciales, claves o entorno)', false); continue }
      const st = fs.lstatSync(abs)
      if (st.nlink > 1) { out(child, 'enlace duro: podría apuntar fuera del proyecto', false, st.size); continue }
      if (TEMP.test(e.name) && !allow.has(low)) { out(child, 'temporal o registro', true, st.size); continue }
      if (DATABASE.test(e.name) && !allow.has(low)) { out(child, 'base de datos local', true, st.size); continue }
      if (st.size > FILE_LIMITS.fileBytes) { out(child, 'supera el tamaño máximo por archivo', false, st.size); continue }
      let data: Buffer
      try {
        data = fs.readFileSync(abs)
      } catch {
        entries.push({ path: child, status: 'unreadable', reason: 'no se pudo leer', overridable: false, size: st.size, category: 'resource', sha256: '', mtime: 0, binary: false })
        continue
      }
      const binary = isBinary(data)
      const category = categoryOf(child, binary)
      if (kinds && !kinds.includes(category)) { out(child, 'tipo no seleccionado', false, data.length, category); continue }
      // UTF-16 tiene ceros: se revisa también descodificado para que no esconda un secreto
      const utf16 = data.length > 2 && data[0] === 0xff && data[1] === 0xfe
      if ((!binary || utf16) && looksSecret(child, data.toString(utf16 ? 'utf16le' : 'utf8')) && !allow.has(low)) {
        out(child, 'posible secreto en el contenido', true, data.length, category)
        continue
      }
      bytes += data.length
      tick?.(count + 1, 0)
      if (++count > FILE_LIMITS.files) throw new PackageError(`El proyecto supera los ${FILE_LIMITS.files} archivos: excluye carpetas y vuelve a intentarlo.`)
      if (bytes > FILE_LIMITS.totalBytes) throw new PackageError(`El contenido seleccionado supera los ${FILE_LIMITS.totalBytes / 1024 / 1024} MB: excluye carpetas o tipos.`)
      const hash = sha256(data)
      blobs.set(hash, data)
      entries.push({ path: child, status: 'included', reason: '', overridable: false, size: data.length, category, sha256: hash, mtime: Math.floor(st.mtimeMs), binary })
    }
  }
  walk(root, '', 0)
  return { entries, blobs, bytes }
}

/** Dependencias que se rompen al recortar: un archivo incluido importa otro que se quedó fuera. */
export function missingImports(entries: KxFileEntry[], imports: { from: string; to: string }[]): string[] {
  const included = new Set(entries.filter((e) => e.status === 'included').map((e) => e.path))
  return [...new Set(imports.filter((i) => i.to && included.has(i.from) && !included.has(i.to)).map((i) => `${i.from} → ${i.to}`))]
}
