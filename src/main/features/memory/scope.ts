import fs from 'fs'
import path from 'path'
import type { DatabaseSync } from 'node:sqlite'
import { isExcluded, listExclusions, normFolder, normProject, within, type TaskRef } from '../personal/activity/exclusions'
import { assertAuthorizable, forbiddenLocations, type GuardEnv } from '../personal/conversations/guard'

/**
 * Ámbito del indexador documental (F3.3.2.1). Solo SQL y rutas, sin Electron, para poder probarlo aislado.
 * Decide qué se puede indexar y, sobre todo, qué se puede DEVOLVER: la puerta se aplica al leer, no solo al indexar, así que
 * una exclusión o una revocación bloquean al instante aunque quede algo en la base o en la caché de vectores.
 *
 * Fuentes: `task` (carpetas de tareas), `root` (raíces manuales), `notes` (notas propias en userData), y las claves virtuales
 * `memoria://…` y `chat://…`. Una carpeta de tarea NUNCA pasa a ser un repositorio autorizado: esto solo restringe, no concede.
 */
export interface DocTask extends TaskRef {
  /** Rama aislada de la tarea (también es contenido suyo). */
  branchDir?: string
}
export interface DocScope {
  tasks: DocTask[]
  /** chat → tarea a la que pertenece. */
  chatTask: Record<string, string>
  /** diseño de arquitectura → carpeta del proyecto ('' si no tiene). Un id que no esté aquí es de procedencia desconocida. */
  archDir: Record<string, string>
  /** Carpeta de notas propias: solo lo que cuelga de ella queda exento. Sin ella, toda nota con ruta de archivo se exime (compatibilidad). */
  notesDir?: string
  env: GuardEnv
}
export interface DocGate {
  /** Motivo por el que una clave del índice NO puede indexarse ni devolverse; `null` si puede. */
  denied(key: string, source: string): string | null
  /** Lo mismo para una carpeta fuente (raíz o carpeta de tarea). */
  dirDenied(dir: string): string | null
  /** Lo mismo para una clave cuya procedencia solo consta en su texto (registros de tarea huérfanos y diseños importados). */
  deniedContent(key: string, firstText: string): string | null
}

const TASK_KEY = 'memoria://tarea-'
const ARQ_KEY = 'memoria://arq-'
const CHAT_KEY = 'chat://'
const IMP = 'memoria://import-'
/** Una clave importada conserva el tipo y el id originales para poder aplicarle las mismas exclusiones. */
const IMP_CHAT = IMP + 'chat-'
const IMP_ARQ = IMP + 'arq-'
const IMP_TASK = IMP + 'tarea-'

/** Proyecto con el que se cerró una tarea: «Tarea cerrada: título (proyecto)» en la primera línea del registro. */
export const taskProjectOf = (text: string): string => /\(([^()]*)\)\s*$/.exec(text.split('\n', 1)[0] ?? '')?.[1] ?? ''
/** Carpeta del proyecto de un diseño: la línea «Proyecto: …» de su cabecera. */
export const archDirOf = (text: string): string => /^Proyecto: (.+)$/m.exec(text)?.[1]?.trim() ?? ''

/** Aviso a quien guarde una caché derivada (vectores en memoria) de que el contenido cambió. Lo registra el indexador. */
let onPurge: (() => void) | null = null
export const setPurgeListener = (fn: (() => void) | null): void => {
  onPurge = fn
}

const hasTable = (conn: DatabaseSync, name: string): boolean => !!conn.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)

export function docGate(conn: DatabaseSync, scope: DocScope): DocGate {
  const ex = listExclusions(conn)
  const folderEx = ex.filter((e) => e.kind === 'folder').map((e) => e.value)
  const excludedTasks = scope.tasks.filter((t) => isExcluded(ex, t))
  // también por id: la tarea pudo borrarse y su exclusión sigue valiendo para lo que dejó (chats, registros)
  const excludedIds = new Set([...excludedTasks.map((t) => t.id), ...ex.filter((e) => e.kind === 'task').map((e) => e.value)])
  const known = new Set(scope.tasks.map((t) => t.id))
  const excludedDirs = [...new Set([...folderEx, ...excludedTasks.flatMap((t) => [...(t.folders ?? []), t.folder ?? '', t.branchDir ?? '']).map(normFolder).filter(Boolean)])]
  // sin autorización verificable: un proyecto con acceso «ninguno» no aporta contenido a la memoria
  const revoked = hasTable(conn, 'pai_projects') ? (conn.prepare("SELECT path FROM pai_projects WHERE access = 'none'").all() as { path: string }[]).map((r) => normFolder(r.path)).filter(Boolean) : []
  const trees = forbiddenLocations(scope.env).filter((f) => f.kind === 'tree').map((f) => ({ n: normFolder(f.path), why: f.why })).filter((f) => f.n)

  const dirReason = (n: string): string | null => {
    if (!n) return 'Ruta no válida.'
    if (excludedDirs.some((d) => within(n, d))) return 'Excluida por privacidad.'
    if (revoked.some((d) => within(n, d))) return 'El proyecto no está autorizado.'
    return null
  }
  const notesDir = scope.notesDir ? normFolder(scope.notesDir) : ''
  const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)
  const firstText = (key: string): string => {
    try {
      return (conn.prepare('SELECT text FROM chunks WHERE path = ? ORDER BY ord LIMIT 1').get(key) as { text: string } | undefined)?.text ?? ''
    } catch {
      return ''
    }
  }
  const taskText = (id: string, text: string): string | null => {
    if (excludedIds.has(id)) return 'Tarea excluida por privacidad.'
    // una tarea ya borrada: lo único que queda de su procedencia es el proyecto escrito en el registro
    if (!known.has(id) && isExcluded(ex, { id, project: taskProjectOf(text), folders: [] })) return 'Proyecto excluido por privacidad.'
    return null
  }
  const archText = (id: string, text: string): string | null => {
    const d = normFolder(archDirOf(text))
    return d ? dirReason(d) : null
  }
  const chatId = (id: string, unknown: boolean): string | null => {
    if (excludedIds.has(scope.chatTask[id] ?? '')) return 'Conversación de una tarea excluida.'
    // sin la conversación no se puede saber de qué tarea venía: no se devuelve (la próxima pasada la retira)
    return unknown && !has(scope.chatTask, id) ? 'Conversación de procedencia desconocida.' : null
  }
  return {
    denied(key, source) {
      if (key.startsWith(TASK_KEY)) return taskText(key.slice(TASK_KEY.length), known.has(key.slice(TASK_KEY.length)) ? '' : firstText(key))
      if (key.startsWith(IMP_TASK)) return taskText(key.slice(IMP_TASK.length), firstText(key))
      if (key.startsWith(CHAT_KEY)) return chatId(key.slice(CHAT_KEY.length), true)
      if (key.startsWith(IMP_CHAT)) return chatId(key.slice(IMP_CHAT.length), false)
      if (key.startsWith(ARQ_KEY)) {
        const id = key.slice(ARQ_KEY.length)
        if (!has(scope.archDir, id)) return 'Diseño de procedencia desconocida.'
        const d = normFolder(scope.archDir[id])
        return d ? dirReason(d) : null
      }
      if (key.startsWith(IMP_ARQ)) return archText(key.slice(IMP_ARQ.length), firstText(key))
      if (key.startsWith('memoria://')) return null
      // las notas viven en userData a propósito y no son de ningún proyecto; con ruta de archivo, solo si cuelgan de la carpeta de notas
      if (source === 'notes' && (!notesDir || within(normFolder(key), notesDir))) return null
      const n = normFolder(key)
      return dirReason(n) ?? trees.find((f) => within(n, f.n))?.why ?? null
    },
    dirDenied(dir) {
      let real: string
      try {
        real = fs.realpathSync.native(dir)
      } catch {
        return 'La carpeta no existe o no es accesible.'
      }
      // un enlace/junction que apunta a otro sitio no es la carpeta que se autorizó
      if (normFolder(real) !== normFolder(dir)) return 'La carpeta es un enlace o cambió de destino.'
      try {
        assertAuthorizable(real, scope.env)
      } catch (e) {
        return (e as Error).message
      }
      return dirReason(normFolder(real))
    },
    deniedContent(key, text) {
      if (key.startsWith(TASK_KEY)) return taskText(key.slice(TASK_KEY.length), text)
      if (key.startsWith(ARQ_KEY) || key.startsWith(IMP_ARQ)) return archText('', text)
      return this.denied(key, '')
    }
  }
}

const dropKey = (conn: DatabaseSync, key: string): number => {
  const n = Number(conn.prepare('DELETE FROM chunks WHERE path = ?').run(key).changes)
  conn.prepare('DELETE FROM files WHERE path = ?').run(key)
  if (hasTable(conn, 'feedback')) conn.prepare('DELETE FROM feedback WHERE path = ?').run(key)
  return n
}

/** Borra del índice todo lo que la puerta deniega. Sin transacción propia: la abre el llamador (o se aplica fila a fila). */
export function purgeDocs(conn: DatabaseSync, gate: DocGate): number {
  if (!hasTable(conn, 'files')) return 0
  let n = 0
  for (const f of conn.prepare('SELECT path, source FROM files').all() as { path: string; source: string }[]) if (gate.denied(f.path, f.source)) n += dropKey(conn, f.path) + 1
  if (n) onPurge?.()
  return n
}

/** Revocación de un proyecto: fuera del índice todo lo que cuelga de su carpeta. */
export function purgeDocsUnder(conn: DatabaseSync, dir: string): number {
  if (!hasTable(conn, 'files')) return 0
  const root = normFolder(dir)
  if (!root) return 0
  let n = 0
  for (const f of conn.prepare('SELECT path, source FROM files').all() as { path: string; source: string }[]) {
    if (f.source !== 'notes' && !f.path.includes('://') && within(normFolder(f.path), root)) n += dropKey(conn, f.path) + 1
  }
  if (n) onPurge?.()
  return n
}

/**
 * Raíces manuales que llegan del renderer: no se confía en ellas. Cada una debe ser una carpeta real, absoluta, sin enlaces
 * y autorizable (no la unidad, ni tu usuario, ni credenciales, ni los datos de la app). Devuelve las rutas canónicas.
 */
export function validateRoots(list: unknown[], env: GuardEnv): { ok: string[]; rejected: { path: string; why: string }[] } {
  const ok: string[] = []
  const rejected: { path: string; why: string }[] = []
  for (const raw of list) {
    const p = typeof raw === 'string' ? raw.trim() : ''
    if (!p) continue
    try {
      if (!path.isAbsolute(p) || p.includes('\0') || p.startsWith('\\\\') || p.startsWith('//') || p.split(/[\\/]+/).includes('..')) throw new Error('Debe ser una ruta absoluta de una unidad local, sin «..».')
      const real = fs.realpathSync.native(p)
      if (!fs.statSync(real).isDirectory()) throw new Error('No es una carpeta.')
      if (normFolder(real) !== normFolder(p)) throw new Error('Es un enlace: elige la carpeta real.')
      assertAuthorizable(real, env)
      ok.push(real)
    } catch (e) {
      rejected.push({ path: p, why: (e as Error).message })
    }
  }
  return { ok, rejected }
}

export interface ImportFile {
  path: string
  source: string
  chunks: { text?: unknown }[]
}
export type ImportVerdict = { key: string; source: string } | { skip: string }

/**
 * Procedencia de un archivo importado, ANTES de guardarlo. El contenido viene de un JSON ajeno: nada de lo que declare vale.
 * - Ruta de archivo: solo si cuelga de una carpeta fuente válida de esta instalación (`sourceDirs`) y no está excluida.
 *   Las notas con ruta ajena se guardan como `memoria://import-nota-…` (suyas, sin atribuir a ningún proyecto).
 * - chat/diseño/tarea de otra instalación: se guardan como `memoria://import-<tipo>-<id>`, que conserva el id para que una
 *   exclusión de esa tarea o carpeta las alcance después; los diseños además se comprueban por su «Proyecto:».
 * - Cualquier otra cosa (esquemas desconocidos, rutas relativas o UNC, carpetas vetadas) se descarta.
 */
export function vetImport(f: ImportFile, g: DocGate, scope: DocScope, sourceDirs: string[], hash: (s: string) => string): ImportVerdict {
  const key = f.path
  if (typeof key !== 'string' || !key || key.length > 1000 || key.includes('\0')) return { skip: 'ruta no válida' }
  const first = typeof f.chunks[0]?.text === 'string' ? (f.chunks[0].text as string) : ''
  const id = (prefix: string): string => key.slice(prefix.length)
  const okId = (s: string): boolean => /^[A-Za-z0-9_-]{1,80}$/.test(s)
  if (key.startsWith(CHAT_KEY) || key.startsWith(ARQ_KEY) || key.startsWith(TASK_KEY)) {
    const p = key.startsWith(CHAT_KEY) ? CHAT_KEY : key.startsWith(ARQ_KEY) ? ARQ_KEY : TASK_KEY
    if (!okId(id(p))) return { skip: 'id no válido' }
    const own = (o: object): boolean => Object.prototype.hasOwnProperty.call(o, id(p))
    const known = p === CHAT_KEY ? own(scope.chatTask) : p === ARQ_KEY ? own(scope.archDir) : scope.tasks.some((t) => t.id === id(p))
    if (known && p !== TASK_KEY) return { skip: 'ya existe aquí' }
    const out = (p === CHAT_KEY ? IMP_CHAT : p === ARQ_KEY ? IMP_ARQ : IMP_TASK) + id(p)
    const why = g.deniedContent(out, first) ?? g.denied(p === TASK_KEY ? key : out, f.source)
    return why ? { skip: why } : { key: out, source: p === CHAT_KEY ? 'chat' : 'memory' }
  }
  if (key.startsWith(IMP_CHAT) || key.startsWith(IMP_ARQ) || key.startsWith(IMP_TASK)) {
    const why = g.deniedContent(key, first) ?? g.denied(key, f.source)
    return why ? { skip: why } : { key, source: key.startsWith(IMP_CHAT) ? 'chat' : 'memory' }
  }
  if (key.startsWith('memoria://')) return /^memoria:\/\/[A-Za-z0-9_-]{1,80}$/.test(key) && f.source === 'memory' ? { key, source: 'memory' } : { skip: 'clave no reconocida' }
  if (key.includes('://') || !path.isAbsolute(key) || key.startsWith('\\\\') || key.startsWith('//') || key.split(/[\\/]+/).includes('..')) return { skip: 'ruta no verificable' }
  const n = normFolder(key)
  // las notas propias viven en userData (zona vetada para código) y son legítimas; el resto de rutas se mira como código aunque diga ser nota
  if (scope.notesDir && f.source === 'notes' && within(n, normFolder(scope.notesDir))) return { key, source: 'notes' }
  const why = g.denied(key, 'code')
  if (why) return { skip: why }
  if (scope.notesDir && f.source === 'notes') return { key: `memoria://import-nota-${hash(key)}`, source: 'notes' }
  if (f.source === 'docs' && sourceDirs.some((d) => within(n, normFolder(d)))) return { key, source: 'docs' }
  return { skip: 'procedencia no verificable' }
}
