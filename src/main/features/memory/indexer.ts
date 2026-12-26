import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type { MemoryHit, MemoryStatus, Task } from '../../../shared/types'
import { dataPath, getDb } from '../../db'
import { tasksRepo } from '../../data/repos'
import { DIMS, MODEL, embed, modelState } from './embedder'
import { type DumpFile, clearAll, counts, dump, fileHash, getRoots, indexedPaths, putDumped, putFile, removeFile, search } from './store'

const CODE = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.cs', '.java', '.go', '.rs', '.sql', '.html', '.css', '.sh', '.ps1'])
const DOCS = new Set(['.md', '.mdx', '.txt'])
/** Despliegue e infraestructura (AWS, CI, contenedores). Sin .tfvars/.tfstate: son los que guardan valores y secretos. */
const INFRA_EXT = new Set(['.yml', '.yaml', '.tf', '.toml'])
const INFRA_NAME = /^(dockerfile|docker-compose.*|makefile|procfile|serverless\.[a-z]+|cdk\.json|samconfig\.toml|buildspec.*|appspec.*|template\.(json|ya?ml))$/i
const LOCKFILE = /lock/i
const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build', 'release', 'coverage', '.next', '.cache', '.tmp-emb', 'playwright-report', 'test-results'])
/** Archivos que nunca se indexan: pueden contener secretos. */
const SECRET = /(^\.env)|\.(pem|key|pfx|p12|crt)$|secret|credential|id_rsa|token/i
const MAX_BYTES = 200 * 1024
const MEMORY_PREFIX = 'memoria://'
const CHAT_PREFIX = 'chat://'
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

const isInfra = (name: string): boolean => !LOCKFILE.test(name) && (INFRA_EXT.has(path.extname(name).toLowerCase()) || INFRA_NAME.test(name))

/** Tapa credenciales evidentes antes de vectorizar: el texto se guarda y se puede exportar. */
export function redact(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[clave privada oculta]')
    .replace(/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, '[clave AWS oculta]')
    .replace(/(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)(\w*)(\s*[:=]\s*)(['"]?)[^\s'",]{6,}/gi, '$1$2$3$4[oculto]')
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
      if (CODE.has(ext) || DOCS.has(ext) || isInfra(e.name)) yield full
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

async function indexText(key: string, source: MemoryHit['source'], rawText: string): Promise<void> {
  const text = redact(rawText)
  // la versión del formato va en el hash: al cambiar cómo se vectoriza, todo se reindexa solo
  const hash = crypto.createHash('sha1').update(`${FORMAT}|${text}`).digest('hex')
  if (fileHash(key) === hash) return
  const parts = chunk(text)
  // el nombre del archivo da contexto al modelo (qué módulo es) sin guardarse en el fragmento
  const label = key.startsWith(MEMORY_PREFIX) ? 'recuerdo' : key.startsWith(CHAT_PREFIX) ? 'conversación' : path.basename(key)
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
        files.push({ file: f, source: s.kind === 'notes' ? 'notes' : DOCS.has(ext) ? 'docs' : CODE.has(ext) ? 'code' : 'infra' })
      }
    }
    const chats = chatDocs()
    const archs = archDocs()
    progress.total = files.length + chats.length + archs.length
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
    for (const d of [...chats, ...archs]) {
      try {
        await indexText(d.key, d.source, d.text)
      } catch (err) {
        if (modelState().model === 'error') throw err
      }
      progress.done++
    }
    // fuera lo que ya no existe; los recuerdos y decisiones de tareas no son archivos y se conservan
    const live = new Set([...chats, ...archs].map((d) => d.key))
    for (const p of indexedPaths()) {
      const virtual = p.startsWith(CHAT_PREFIX) || p.startsWith(`${MEMORY_PREFIX}arq-`)
      if (virtual ? !live.has(p) : !p.startsWith(MEMORY_PREFIX) && !seen.has(p)) removeFile(p)
    }
  } finally {
    indexing = false
  }
}

interface VirtualDoc {
  key: string
  source: MemoryHit['source']
  text: string
}

const MAX_CHAT_CHARS = 60_000

/** Conversaciones de Nexu como texto: solo lo que dijeron el usuario y el asistente, lo más reciente primero si no cabe. */
function chatDocs(): VirtualDoc[] {
  const db = getDb()
  const out: VirtualDoc[] = []
  for (const [id, c] of Object.entries(db.chats ?? {})) {
    const lines: string[] = []
    let total = 0
    for (let i = c.messages.length - 1; i >= 0; i--) {
      const m = c.messages[i]
      if (m.role === 'system' || !m.text.trim()) continue
      const line = `${m.role === 'user' ? 'Usuario' : m.agentName ?? 'Claude'}: ${m.text.trim().slice(0, 2000)}`
      if (total + line.length > MAX_CHAT_CHARS) break
      total += line.length
      lines.unshift(line)
    }
    // sin al menos un intercambio no hay nada que aprender
    if (lines.length < 2) continue
    const task = db.tasks.find((t) => t.id === c.taskId)
    const head = `Conversación${c.title ? `: ${c.title}` : ''}${task ? ` · tarea «${task.title}»` : ''}`
    out.push({ key: `${CHAT_PREFIX}${id}`, source: 'chat', text: `${head}\n\n${lines.join('\n\n')}` })
  }
  return out
}

/** Diseños de arquitectura (ya generados con la IA): se indexan tal cual, sin llamadas nuevas. */
function archDocs(): VirtualDoc[] {
  const out: VirtualDoc[] = []
  for (const a of getDb().architectures ?? []) {
    const answers = a.messages.filter((m) => m.role === 'assistant').map((m) => m.text.trim()).filter(Boolean)
    if (!answers.length) continue
    const head = `Arquitectura: ${a.title} (${a.kind}, alcance ${a.scope})${a.dir ? `\nProyecto: ${a.dir}` : ''}${a.brief ? `\n${a.brief}` : ''}`
    out.push({ key: `${MEMORY_PREFIX}arq-${a.id}`, source: 'memory', text: `${head}\n\n${answers.join('\n\n')}` })
  }
  return out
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

/** Qué se exporta: lo que no se puede regenerar desde los repos. El código y la infraestructura se reindexan solos. */
const EXPORTABLE: MemoryHit['source'][] = ['memory', 'chat', 'notes', 'docs']

export interface MemoryExport {
  app: 'nexu-memory'
  version: 1
  model: string
  dims: number
  exportedAt: number
  files: DumpFile[]
}

export const buildExport = (): MemoryExport => ({ app: 'nexu-memory', version: 1, model: MODEL, dims: DIMS, exportedAt: Date.now(), files: dump(EXPORTABLE) })

/** Carga un archivo exportado. Valida la forma y el modelo: vectores de otro modelo no se pueden mezclar. */
export function applyImport(raw: unknown): number {
  const x = raw as Partial<MemoryExport> | null
  if (!x || x.app !== 'nexu-memory' || !Array.isArray(x.files)) throw new Error('No es un archivo de memoria de Nexu.')
  if (x.model !== MODEL || x.dims !== DIMS) throw new Error(`El archivo usa otro modelo (${String(x.model)}); no se puede mezclar.`)
  let n = 0
  for (const f of x.files) {
    if (typeof f?.path !== 'string' || !Array.isArray(f.chunks) || !EXPORTABLE.includes(f.source)) continue
    // los chats y diseños que no existen aquí se renombran: si no, la próxima pasada los tomaría por huérfanos y los borraría
    let key = f.path
    if (key.startsWith(CHAT_PREFIX)) key = getDb().chats?.[key.slice(CHAT_PREFIX.length)] ? '' : `${MEMORY_PREFIX}import-${key.slice(CHAT_PREFIX.length)}`
    else if (key.startsWith(`${MEMORY_PREFIX}arq-`)) key = (getDb().architectures ?? []).some((d) => key === `${MEMORY_PREFIX}arq-${d.id}`) ? '' : `${MEMORY_PREFIX}import-${key.slice(MEMORY_PREFIX.length)}`
    if (!key) continue // ya lo tiene esta instalación
    putDumped({ ...f, path: key })
    n++
  }
  return n
}
