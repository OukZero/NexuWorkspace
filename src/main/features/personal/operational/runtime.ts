// Pegamento del Hito 7 con la app: foto de los datos reales (solo lectura) y propuestas de actividad.
import type { Task } from '../../../../shared/types'
import { getDb } from '../../../db'
import { memDb } from '../../memory/store'
import { listMeetings } from '../../meetings/service'
import { listNotes } from '../../notes/service'
import { foldersOf } from '../activity'
import { isExcluded, listExclusions, normProject } from '../activity/exclusions'
import type { TaskRef } from '../activity/exclusions'
import { analyticsQuery } from '../analytics'
import { personal } from '../index'
import { operationalContext } from './index'
import type { OperationalContext } from './index'
import type { Intent } from './intent'
import { detectPatterns } from './patterns'
import { filterExcluded } from './queries'
import type { OpConversation, OpData } from './queries'

const refOf = (t: Task): TaskRef => ({ id: t.id, project: t.project, folders: foldersOf(t) })
const exclusions = (): ReturnType<typeof listExclusions> => (personal(), listExclusions(memDb()))
/** Un origen que falla (notas, reuniones, analítica) no impide consultar tareas y tiempo. */
const optional = <T>(fn: () => T[]): T[] => {
  try {
    return fn()
  } catch (e) {
    console.error('[personal] fuente no disponible:', (e as Error).message)
    return []
  }
}

/** Mensajes de las conversaciones de tarea y del asistente (las más recientes, con tope). */
function conversations(): OpConversation[] {
  const db = getDb()
  const out: OpConversation[] = Object.values(db.chats).map((c) => ({ title: c.title || db.tasks.find((t) => t.id === c.taskId)?.title || 'Conversación', taskId: c.taskId, messages: c.messages }))
  return out.concat(
    optional(() => {
      const rows = memDb()
        .prepare('SELECT c.title AS title, m.role AS role, m.text AS text, m.ts AS ts FROM pai_conv_messages m JOIN pai_conversations c ON c.id = m.conv_id WHERE m.role = ? ORDER BY m.ts DESC LIMIT 2000')
        .all('user') as { title: string; role: string; text: string; ts: number }[]
      return rows.map((r) => ({ title: r.title, messages: [{ role: r.role, text: r.text, ts: r.ts }] }))
    })
  )
}

export function loadData(): OpData {
  const db = getDb()
  const data: OpData = {
    tasks: db.tasks,
    entries: db.entries,
    notes: optional(listNotes),
    meetings: optional(listMeetings),
    focusBlocks: db.focusBlocks ?? [],
    conversations: conversations(),
    observations: optional(() => analyticsQuery().map((o) => o.description)),
    now: Date.now()
  }
  return filterExcluded(data, exclusions(), refOf)
}

const projectNames = (): string[] => [...new Set(getDb().tasks.map((t) => t.project?.trim()).filter(Boolean) as string[])]

/** Última consulta de cada conversación, para «¿y ayer?» o «muéstrame más». Solo en memoria. */
const previous = new Map<string, Intent>()

export function operationalForChat(message: string, key: string): OperationalContext | null {
  const r = operationalContext(message, projectNames, loadData, { previous: previous.get(key) })
  if (r) previous.set(key, r.intent)
  return r
}

/** ¿La tarea del chat está excluida? Entonces no se aprende de sus mensajes. */
export function taskExcluded(t: Partial<Task> | undefined): boolean {
  if (!t) return false
  const list = exclusions()
  if (!list.length) return false
  return t.id ? isExcluded(list, refOf(t as Task)) : list.some((e) => e.kind === 'project' && e.value === normProject(t.project))
}

export const activityPatterns = (): ReturnType<typeof detectPatterns> => detectPatterns(loadData())
export const aliveConversations = (): Set<string> => {
  const ids = new Set(Object.keys(getDb().chats))
  for (const r of memDb().prepare('SELECT id FROM pai_conversations').all() as { id: string }[]) ids.add(r.id)
  return ids
}
