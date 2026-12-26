import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type { MemoryHit, MemoryStatus, Task } from '../../../shared/types'
import { dataPath } from '../../db'
import { tasksRepo } from '../../data/repos'
import { embed, modelState } from './embedder'
import { clearAll, counts, fileHash, getRoots, indexedPaths, putFile, removeFile, search } from './store'

const CODE = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.cs', '.java', '.go', '.rs', '.sql', '.html', '.css', '.sh', '.ps1'])
const DOCS = new Set(['.md', '.mdx', '.txt'])
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build', 'release', 'coverage', '.next', '.cache', '.tmp-emb', 'playwright-report', 'test-results'])
/** Archivos que nunca se indexan: pueden contener secretos. */
const SECRET = /(^\.env)|\.(pem|key|pfx|p12|crt)$|secret|credential|id_rsa|token/i
const MAX_BYTES = 200 * 1024
const MEMORY_PREFIX = 'memoria://'
/** Súbelo cuando cambie la forma de trocear o vectorizar. */
const FORMAT = 2

const progress = { done: 0, total: 0 }
let indexing = false

/** Parte el texto en fragmentos de ~`max` caracteres cortando en líneas en blanco o, si no hay, en saltos de línea. */
export function chunk(text: string, max = 1200): string[] {
  const out: string[] = []
  let cur = ''
  const flush = (): void => {
    if (cur.trim()) out.push(cur.trim())
    cur = ''
  }
  for (const para of text.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    if (cur && cur.length + para.length + 2 > max) flush()
    if (para.length <= max) {
      cur += (cur ? '\n\n' : '') + para
      continue
    }
    // párrafo gigante (p. ej. una función larga): por líneas
    for (const line of para.split('\n')) {
      if (cur && cur.length + line.length + 1 > max) flush()
      cur += (cur ? '\n' : '') + line.slice(0, max)
    }
  }
  flush()
  return out
}

function* walk(dir: string, depth = 0): Generator<string> {
  if (depth > 12) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) yield* walk(full, depth + 1)
    } else if (e.isFile() && !SECRET.test(e.name)) {
      const ext = path.extname(e.name).toLowerCase()
      if (CODE.has(ext) || DOCS.has(ext)) yield full
    }
  }
}

/** Carpetas a indexar: las de las tareas (y sus ramas), las añadidas a mano y las notas. */
function sources(): { dir: string; kind: 'repo' | 'notes' }[] {
  const dirs = new Set<string>(getRoots())
  for (const t of tasksRepo.all()) {
    for (const d of [t.folder, t.branchDir]) if (d && fs.existsSync(d)) dirs.add(path.resolve(d))
  }
  const out: { dir: string; kind: 'repo' | 'notes' }[] = [...dirs].map((dir) => ({ dir, kind: 'repo' as const }))
  const notes = path.join(path.dirname(dataPath()), 'notes')
  if (fs.existsSync(notes)) out.push({ dir: notes, kind: 'notes' })
  return out
}

async function indexText(key: string, source: MemoryHit['source'], text: string): Promise<void> {
  // la versión del formato va en el hash: al cambiar cómo se vectoriza, todo se reindexa solo
  const hash = crypto.createHash('sha1').update(`${FORMAT}|${text}`).digest('hex')
  if (fileHash(key) === hash) return
  const parts = chunk(text)
  // el nombre del archivo da contexto al modelo (qué módulo es) sin guardarse en el fragmento
  const label = key.startsWith(MEMORY_PREFIX) ? 'recuerdo' : path.basename(key)
  const vecs: Float32Array[] = []
  for (let i = 0; i < parts.length; i += 16) vecs.push(...(await embed(parts.slice(i, i + 16).map((p) => `${label}\n${p}`), 'passage')))
  putFile(key, hash, source, parts.map((t, ord) => ({ ord, text: t, vec: vecs[ord] })))
}

/** Indexa lo que cambió (o todo si `full`). Solo una pasada a la vez; los errores de un archivo no frenan el resto. */
export async function reindex(full = false): Promise<void> {
  if (indexing) return
  indexing = true
  progress.done = 0
  progress.total = 0
  try {
    if (full) clearAll()
    const files: { file: string; source: MemoryHit['source'] }[] = []
    for (const s of sources()) {
      for (const f of walk(s.dir)) {
        const ext = path.extname(f).toLowerCase()
        files.push({ file: f, source: s.kind === 'notes' ? 'notes' : DOCS.has(ext) ? 'docs' : 'code' })
      }
    }
    progress.total = files.length
    const seen = new Set(files.map((f) => f.file))
    for (const { file, source } of files) {
      try {
        if (fs.statSync(file).size <= MAX_BYTES) await indexText(file, source, fs.readFileSync(file, 'utf8'))
      } catch (err) {
        // un archivo ilegible no debe cortar la pasada, pero el modelo caído sí
        if (modelState().model === 'error') throw err
      }
      progress.done++
    }
    // fuera lo que ya no existe (las decisiones guardadas a mano no son archivos y se conservan)
    for (const p of indexedPaths()) if (!p.startsWith(MEMORY_PREFIX) && !seen.has(p)) removeFile(p)
  } finally {
    indexing = false
  }
}

/** Guarda una decisión o dato a recordar como fragmento propio. */
export async function remember(text: string, title?: string): Promise<void> {
  const body = text.trim()
  if (!body) throw new Error('No hay nada que recordar.')
  await indexText(`${MEMORY_PREFIX}${Date.now().toString(36)}`, 'memory', title ? `${title.trim()}\n\n${body}` : body)
}

/**
 * Registro de decisiones: al cerrar una tarea guarda título, descripción y lo que dejaron las notas de sesión.
 * Sin IA (las notas ya la usaron); la ruta es fija por tarea, así que cerrarla otra vez reemplaza el registro.
 */
export async function recordTask(task: Task): Promise<void> {
  const notes = task.sessions ?? []
  const list = (label: string, items: string[]): string => (items.length ? `${label}:\n${items.map((i) => `- ${i}`).join('\n')}` : '')
  const uniq = (xs: string[]): string[] => [...new Set(xs.map((x) => x.trim()).filter(Boolean))]
  const parts = [
    `Tarea cerrada: ${task.title}${task.project ? ` (${task.project})` : ''}`,
    task.description.trim(),
    list('Decisiones', uniq(notes.flatMap((n) => n.decisions))),
    list('Hecho', uniq(notes.flatMap((n) => n.done))),
    list('Archivos', uniq(notes.flatMap((n) => n.files)).slice(0, 15))
  ].filter(Boolean)
  // sin nada más que el título no aporta: no ensucia la memoria
  if (parts.length < 3) return
  await indexText(`${MEMORY_PREFIX}tarea-${task.id}`, 'memory', parts.join('\n\n'))
}

export async function query(q: string, limit = 8): Promise<MemoryHit[]> {
  if (!q.trim()) return []
  const [vec] = await embed([q.trim()], 'query')
  return search(vec, q, Math.min(Math.max(limit, 1), 30))
}

export function status(): MemoryStatus {
  return { roots: getRoots(), ...counts(), indexing, progress: { ...progress }, ...modelState() }
}
