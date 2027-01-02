import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type { MemoryHit, MemoryStatus, Task } from '../../../shared/types'
import { dataPath, getDb } from '../../db'
import { tasksRepo } from '../../data/repos'
import { DIMS, MODEL, embed, modelState } from './embedder'
import { redact } from './redact'
import { getGuardEnv } from '../personal/conversations/guard'
import { type DocGate, type DocScope, docGate, purgeDocs, setPurgeListener, vetImport } from './scope'
import { type DumpFile, clearAll, counts, dropCache, dump, fileHash, getRoots, indexedPaths, memDb, putDumped, putFile, removeFile, search } from './store'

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

export { redact }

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

/** Ámbito actual (tareas, chats, diseños y guarda) para la puerta de privacidad. */
function docScope(): DocScope {
  const db = getDb()
  const groups = db.groups ?? []
  return {
    tasks: db.tasks.map((t) => ({
      id: t.id,
      project: t.project,
      folder: t.folder,
      branchDir: t.branchDir,
      folders: [t.folder, ...(t.groupIds ?? []).flatMap((id) => groups.find((g) => g.id === id)?.folders.map((f) => f.path) ?? [])].filter((f): f is string => !!f?.trim())
    })),
    chatTask: Object.fromEntries(Object.entries(db.chats ?? {}).map(([id, c]) => [id, c.taskId])),
    archDir: Object.fromEntries((db.architectures ?? []).map((a) => [a.id, a.dir ?? ''])),
    notesDir: path.join(path.dirname(dataPath()), 'notes'),
    env: getGuardEnv()
  }
}
/** Puerta sobre la base viva. Si no se puede construir (guarda sin configurar, base caída) no se indexa ni se devuelve nada. */
const gate = (): DocGate => docGate(memDb(), docScope())

// cualquier purga (también la de revocar un proyecto, que vive fuera de este módulo) descarta la caché de vectores
setPurgeListener(dropCache)

/** Quita del índice lo que ya no puede estar (exclusiones nuevas, proyecto revocado, copia restaurada). Devuelve cuántos archivos. */
export function enforceDocScope(): number {
  return purgeDocs(memDb(), gate())
}

/**
 * Carpetas a indexar: las de las tareas (y sus ramas), las añadidas a mano y las notas. Cada una se revalida contra la guarda,
 * las exclusiones y los proyectos revocados; las que no pasan se omiten (y lo ya indexado de ellas se retira al final).
 */
function sources(g: DocGate): { dir: string; kind: 'repo' | 'notes' }[] {
  const dirs = new Set<string>(getRoots())
  for (const t of tasksRepo.all()) {
    for (const d of [t.folder, t.branchDir]) if (d && fs.existsSync(d)) dirs.add(path.resolve(d))
  }
  const out: { dir: string; kind: 'repo' | 'notes' }[] = [...dirs].filter((dir) => !g.dirDenied(dir)).map((dir) => ({ dir, kind: 'repo' as const }))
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
    const g = gate()
    purgeDocs(memDb(), g) // primero se retira lo que ya no se puede tener
    const files: { file: string; source: MemoryHit['source'] }[] = []
    for (const s of sources(g)) {
      for (const f of walk(s.dir)) {
        const source: MemoryHit['source'] = s.kind === 'notes' ? 'notes' : DOCS.has(path.extname(f).toLowerCase()) ? 'docs' : CODE.has(path.extname(f).toLowerCase()) ? 'code' : 'infra'
        if (!g.denied(f, source)) files.push({ file: f, source })
      }
    }
    const chats = chatDocs().filter((d) => !g.denied(d.key, d.source))
    const archs = archDocs().filter((d) => !g.denied(d.key, d.source))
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
  try {
    if (gate().denied(`${MEMORY_PREFIX}tarea-${task.id}`, 'memory')) return // tarea excluida: no deja registro
  } catch {
    return // sin puerta no hay certeza: no se guarda
  }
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
  // puerta al LEER: aunque quede algo en la base o en la caché, lo excluido o revocado no sale. Se pide de más para no quedarse corto.
  const g = gate()
  const cap = Math.min(Math.max(limit, 1), 30)
  return search(vec, q, Math.min(cap * 4, 120)).filter((h) => !g.denied(h.path, h.source)).slice(0, cap)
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
  // la procedencia se decide AQUÍ, antes de guardar: el JSON es ajeno y no se confía en lo que declare. Chats, diseños y tareas de
  // otra instalación pasan a `memoria://import-<tipo>-<id>` (así la próxima pasada no los toma por huérfanos y las exclusiones los alcanzan).
  const scope = docScope()
  const g = docGate(memDb(), scope)
  const dirs = sources(g).filter((s) => s.kind === 'repo').map((s) => s.dir)
  const sha = (s: string): string => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16)
  for (const f of x.files) {
    if (typeof f?.path !== 'string' || !Array.isArray(f.chunks) || !EXPORTABLE.includes(f.source)) continue
    const v = vetImport(f, g, scope, dirs, sha)
    if ('skip' in v) continue
    putDumped({ ...f, path: v.key, source: v.source as MemoryHit['source'] })
    n++
  }
  return n
}
