// Pegamento del cerebro con la app: fuentes reales (solo lectura), permisos vigentes y exclusiones.
import type { BrainFilter, BrainItem, BrainView, NewsItem } from '../../../../shared/types'
import { getDb } from '../../../db'
import { memDb } from '../../memory/store'
import { newsState } from '../../memory/news'
import { foldersOf } from '../activity'
import { isExcluded, listExclusions, normFolder, normProject, within } from '../activity/exclusions'
import { personal } from '../index'
import { createRepoRegistry } from '../projects/repos'
import { mergeStack, repoStack } from './manifest'
import { type BrainPlan, type BrainRepo, planFromRow } from './derive'
import { createBrain } from './service'
import type { Brain, BrainData } from './service'
import { createBrainStore } from './store'
import type { BrainStore } from './store'

const optional = <T>(fn: () => T[]): T[] => {
  try {
    return fn()
  } catch (e) {
    console.error('[personal] fuente del cerebro no disponible:', (e as Error).message)
    return []
  }
}

/** Repos con autorización vigente (revocado, purgando o excluido = no existe) y lo que su análisis declara. */
function repos(excluded: Set<string>, folders: string[]): BrainRepo[] {
  const conn = memDb()
  const pi = createRepoRegistry(conn)
  const names = new Map((conn.prepare('SELECT id, name FROM pai_projects').all() as { id: number; name: string }[]).map((r) => [r.id, r.name]))
  const out: BrainRepo[] = []
  for (const r of pi.list()) {
    const ok = pi.check(r.projectId)
    const name = names.get(r.projectId) ?? ''
    const root = String((conn.prepare('SELECT root FROM pai_pi_repos WHERE project_id = ?').get(r.projectId) as { root: string } | undefined)?.root ?? '')
    if (!ok.ok || !name || excluded.has(normProject(name)) || folders.some((f) => within(normFolder(root), f))) continue
    const items = conn.prepare("SELECT type, name, version FROM pai_pi_items WHERE project_id = ? AND type IN ('dependency','script') AND valid = 1 LIMIT 600").all(r.projectId) as { type: string; name: string; version: string }[]
    const files = (conn.prepare("SELECT rel_path FROM pai_pi_files WHERE project_id = ? AND kind IN ('manifest','config') AND state = 'indexed' LIMIT 2000").all(r.projectId) as { rel_path: string }[]).map((f) => f.rel_path)
    const stack = repoStack(root, files)
    out.push({ id: r.projectId, name, root, deps: mergeStack(items.filter((i) => i.type === 'dependency').map((i) => ({ name: i.name, version: i.version })), stack), transitive: stack.transitive, notes: stack.notes, scripts: items.filter((i) => i.type === 'script').map((i) => i.name) })
  }
  return out
}

function plans(): BrainPlan[] {
  const rows = memDb().prepare("SELECT id, conv_id, project_id, request, state, result, approved_at FROM pai_plans WHERE state IN ('done','partial') ORDER BY updated_at DESC LIMIT 100").all() as { id: string; conv_id: string; project_id: number; request: string; state: string; result: string; approved_at: number }[]
  const chats = getDb().chats
  return rows.flatMap((r) => planFromRow(r, chats[r.conv_id]?.taskId) ?? [])
}

function preferences(): { text: string; project: string }[] {
  const rows = memDb()
    .prepare(
      "SELECT e.text, p.name FROM pai_pk_entries e LEFT JOIN pai_projects p ON p.id = e.project_id WHERE e.status = 'active' AND e.kind IN ('personal-preference','restriction','project-convention','architectural-decision') ORDER BY e.id DESC LIMIT 200"
    )
    .all() as { text: string; name: string | null }[]
  return rows.map((r) => ({ text: r.text, project: r.name ? normProject(r.name) : '' }))
}

/** Conversaciones del asistente. Si tocan algún proyecto excluido o sin autorización, se dejan fuera enteras. */
function conversations(available: BrainRepo[]): NonNullable<BrainData['conversations']> {
  const conn = memDb()
  const convs = conn.prepare('SELECT id, title FROM pai_conversations ORDER BY last_activity_at DESC LIMIT 500').all() as { id: string; title: string }[]
  const projectsOf = conn.prepare('SELECT project_id FROM pai_conv_projects WHERE conv_id = ?')
  const messagesOf = conn.prepare("SELECT role, text, ts FROM pai_conv_messages WHERE conv_id = ? AND role IN ('user','assistant') ORDER BY id DESC LIMIT 200")
  return convs.flatMap((c) => {
    const ids = (projectsOf.all(c.id) as { project_id: number }[]).map((p) => p.project_id)
    const repos = ids.map((id) => available.find((r) => r.id === id))
    if (repos.some((r) => !r)) return []
    const messages = (messagesOf.all(c.id) as { role: string; text: string; ts: number }[]).reverse()
    if (!messages.length) return []
    // con varios proyectos no se puede saber de cuál habla: queda sin proyecto
    const only = repos.length === 1 ? repos[0]! : null
    return [{ id: c.id, title: c.title, project: only ? normProject(only.name) : '', repoId: only?.id ?? 0, messages }]
  })
}

export function loadBrainData(): BrainData {
  personal()
  const db = getDb()
  const ex = listExclusions(memDb())
  const projects = new Set(ex.filter((e) => e.kind === 'project').map((e) => e.value))
  const taskIds = new Set(db.tasks.filter((t) => isExcluded(ex, { id: t.id, project: t.project, folders: foldersOf(t) })).map((t) => t.id))
  for (const e of ex) if (e.kind === 'task') taskIds.add(e.value)
  const minutes = new Map<string, number>()
  for (const e of db.entries) minutes.set(e.taskId, (minutes.get(e.taskId) ?? 0) + ((e.end ?? Date.now()) - e.start) / 60_000)
  const available = repos(projects, ex.filter((e) => e.kind === 'folder').map((e) => e.value))
  return {
    conversations: optional(() => conversations(available)),
    tasks: db.tasks.filter((t) => !taskIds.has(t.id)),
    chats: Object.entries(db.chats).filter(([, c]) => !taskIds.has(c.taskId)).map(([convId, c]) => ({ convId, taskId: c.taskId, messages: c.messages, activity: c.activity })),
    minutes,
    repos: available,
    plans: optional(plans),
    news: optional<NewsItem>(() => newsState().items),
    preferences: optional(preferences),
    excluded: { taskIds, projects },
    now: Date.now()
  }
}

let store: BrainStore | null = null
let brain: Brain | null = null
export function brainStore(): BrainStore {
  personal() // aplica las migraciones antes de tocar las tablas
  return (store ??= createBrainStore(memDb()))
}
export const centralBrain = (): Brain => (brain ??= createBrain(brainStore(), loadBrainData))

const STATUSES = ['pending', 'confirmed', 'rejected', 'obsolete']
const KINDS = ['solution', 'recommendation', 'decision', 'correction', 'vulnerability']

/** Bandeja e inspección: refresca (determinista, sin IA) y devuelve cada elemento con sus relaciones y conflicto. */
export function brainView(raw: unknown): BrainView {
  const f = (typeof raw === 'object' && raw !== null ? raw : {}) as BrainFilter
  const filter: BrainFilter = {
    status: STATUSES.includes(f.status ?? '') ? f.status : 'pending',
    kind: KINDS.includes(f.kind ?? '') ? f.kind : undefined,
    kinds: Array.isArray(f.kinds) ? f.kinds.filter((k) => KINDS.includes(k)).slice(0, KINDS.length) : undefined
  }
  const b = centralBrain()
  const d = b.refresh()
  const s = brainStore()
  const items: BrainItem[] = s.list(filter).filter(b.visible(d))
  const quality = b.assessor(d)
  return {
    items: items.map((i) => ({ ...i, links: s.linksOf(`knowledge:${i.id}`, 20), conflict: i.status === 'pending' ? (s.conflictOf(i)?.text ?? '') : '', quality: quality(i) })),
    projects: d.repos.map((r) => r.name),
    notes: d.repos.flatMap((r) => (r.notes ?? []).map((n) => `${r.name}: ${n}`)).slice(0, 10)
  }
}

/** Única salida a internet del cerebro, y solo a OSV: sin cabeceras ni datos del usuario. */
export async function osvFetch(url: string, body?: unknown): Promise<unknown> {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000)
  })
  if (!res.ok) throw new Error(`OSV respondió ${res.status}: no se pudo consultar.`)
  return res.json()
}
