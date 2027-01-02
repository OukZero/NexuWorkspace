// Consultas operativas de NexuWorkspace (Hito 7). Puro y de SOLO LECTURA: recibe una foto de los datos y nunca la modifica.
// No hay SQL ni nada que el modelo pueda escribir: solo estas herramientas, con argumentos validados.
import type { Entry, FocusBlock, Status, Task } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { isExcluded, normProject } from '../activity/exclusions'
import type { TaskRef } from '../activity/exclusions'
import { clean } from '../context/context-builder'
import { norm } from '../context/retriever'

export interface OpConversation {
  /** Título de la conversación (de tarea o del asistente). */
  title: string
  taskId?: string
  messages: { role: string; text: string; ts: number }[]
}
export interface OpData {
  tasks: Task[]
  entries: Entry[]
  notes: { title: string; updatedAt: number; taskId?: string }[]
  meetings: { title: string; createdAt: number; taskId?: string }[]
  focusBlocks: FocusBlock[]
  conversations: OpConversation[]
  /** Observaciones derivadas de la actividad (analítica existente), ya redactadas. */
  observations: string[]
  now: number
}

export const TOOLS = ['tasks', 'priorities', 'projects', 'time', 'activity', 'decisions', 'stale', 'patterns', 'search'] as const
export type ToolName = (typeof TOOLS)[number]
export const STATUS_FILTERS = ['open', 'all', 'next', 'today', 'doing', 'review', 'done'] as const
export type StatusFilter = (typeof STATUS_FILTERS)[number]

export interface ToolCall {
  tool: ToolName
  status?: StatusFilter
  project?: string
  from?: number
  to?: number
  terms?: string[]
  limit?: number
  offset?: number
}
export interface ToolResult {
  tool: ToolName
  title: string
  lines: string[]
  /** Elementos que cumplen la consulta (no solo los devueltos). */
  total: number
  offset: number
  notes: string[]
}

export const MAX_LIMIT = 50
const DAY = 86_400_000
const STATUS_NAME: Record<Status, string> = { next: 'Próximas', today: 'Hoy', doing: 'En curso', review: 'En revisión', done: 'Hecha' }
const PRIORITY_NAME = { high: 'alta', med: 'media', low: 'baja' } as const

/** Argumentos validados: cualquier cosa fuera de la lista se rechaza, los límites se acotan. */
export function validateCall(raw: unknown): Required<Pick<ToolCall, 'tool' | 'limit' | 'offset'>> & ToolCall {
  if (typeof raw !== 'object' || raw === null) throw new Error('Consulta no válida.')
  const a = raw as Record<string, unknown>
  const known = ['tool', 'status', 'project', 'from', 'to', 'terms', 'limit', 'offset']
  if (Object.keys(a).some((k) => !known.includes(k))) throw new Error('La consulta tiene argumentos desconocidos.')
  if (!TOOLS.includes(a.tool as ToolName)) throw new Error('Herramienta de consulta desconocida.')
  if (a.status !== undefined && !STATUS_FILTERS.includes(a.status as StatusFilter)) throw new Error('Estado no válido.')
  if (a.project !== undefined && (typeof a.project !== 'string' || a.project.length > 200)) throw new Error('Proyecto no válido.')
  for (const k of ['from', 'to'] as const) if (a[k] !== undefined && !Number.isFinite(a[k])) throw new Error('Fecha no válida.')
  if (a.from !== undefined && a.to !== undefined && (a.from as number) > (a.to as number)) throw new Error('El período no es válido.')
  if (a.terms !== undefined && (!Array.isArray(a.terms) || a.terms.length > 8 || a.terms.some((t) => typeof t !== 'string' || t.length > 60))) throw new Error('Términos no válidos.')
  const int = (v: unknown, def: number, min: number, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : def)
  return { ...(a as unknown as ToolCall), tool: a.tool as ToolName, limit: int(a.limit, 20, 1, MAX_LIMIT), offset: int(a.offset, 0, 0, 100_000) }
}

/** Quita lo que el usuario excluyó (tareas, proyectos y carpetas) y todo lo que cuelga de ello. */
export function filterExcluded(data: OpData, exclusions: { kind: 'project' | 'folder' | 'task'; value: string }[], refOf: (t: Task) => TaskRef): OpData {
  if (!exclusions.length) return data
  const out = new Set(data.tasks.filter((t) => isExcluded(exclusions, refOf(t))).map((t) => t.id))
  const projects = new Set(exclusions.filter((e) => e.kind === 'project').map((e) => e.value))
  const ok = (x: { taskId?: string }): boolean => !x.taskId || !out.has(x.taskId)
  return {
    ...data,
    tasks: data.tasks.filter((t) => !out.has(t.id) && !projects.has(normProject(t.project))),
    entries: data.entries.filter(ok),
    notes: data.notes.filter(ok),
    meetings: data.meetings.filter(ok),
    focusBlocks: data.focusBlocks.filter(ok),
    conversations: data.conversations.filter(ok)
  }
}

const safe = (s: string | undefined, max: number): string => {
  const v = s ?? ''
  return redact(v) === v ? clean(v, max) : '(texto omitido: parece contener un secreto)'
}
export const day = (ts: number): string => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const hours = (min: number): string => {
  const m = Math.round(min)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}
const isTemplate = (t: Task): boolean => !!t.recurrence && t.recurrence.type !== 'none'
const projectName = (t: Task | undefined): string => (t ? safe(t.project, 60) || '(sin proyecto)' : '(tarea eliminada)')
const inProject = (t: Task | undefined, project?: string): boolean => !project || (!!t && normProject(t.project) === normProject(project))
const inRange = (ts: number | null | undefined, from?: number, to?: number): boolean => ts != null && (from === undefined || ts >= from) && (to === undefined || ts <= to)

/** Minutos de un registro dentro del período (un temporizador en marcha cuenta hasta ahora). */
function minutesIn(e: Entry, from: number, to: number, now: number): number {
  const a = Math.max(e.start, from)
  const b = Math.min(e.end ?? now, to)
  return b > a ? (b - a) / 60_000 : 0
}

/** Fin del último registro de tiempo de cada tarea (una sola pasada: no crece con tareas × registros). */
function lastEntries(d: OpData): Map<string, number> {
  const m = new Map<string, number>()
  for (const e of d.entries) m.set(e.taskId, Math.max(m.get(e.taskId) ?? 0, e.end ?? d.now))
  return m
}

function lastActivity(entries: Map<string, number>, t: Task): number {
  let last = Math.max(t.createdAt, entries.get(t.id) ?? 0)
  for (const s of t.sessions ?? []) last = Math.max(last, s.ts)
  for (const l of t.log ?? []) last = Math.max(last, l.ts)
  return Math.max(last, t.doneAt ?? 0)
}

function taskLine(d: OpData, t: Task): string {
  const total = d.entries.filter((e) => e.taskId === t.id).reduce((s, e) => s + minutesIn(e, 0, d.now, d.now), 0)
  const subs = t.subtasks ?? []
  return [
    `- «${safe(t.title, 100)}»`,
    STATUS_NAME[t.status],
    `prioridad ${PRIORITY_NAME[t.priority]}`,
    `proyecto ${projectName(t)}`,
    `creada ${day(t.createdAt)}`,
    t.doneAt ? `terminada ${day(t.doneAt)}` : '',
    t.carried ? `arrastrada ${t.carried} día(s)` : '',
    subs.length ? `subtareas ${subs.filter((s) => s.done).length}/${subs.length}` : '',
    total >= 1 ? `tiempo registrado ${hours(total)}` : '',
    t.estimateMin ? `estimado ${hours(t.estimateMin)}` : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

const openTasks = (d: OpData, project?: string): Task[] => d.tasks.filter((t) => !t.archived && !isTemplate(t) && t.status !== 'done' && inProject(t, project))
const ORDER: Record<Status, number> = { doing: 0, today: 1, review: 2, next: 3, done: 4 }
const RANK = { high: 0, med: 1, low: 2 } as const

const page = <T>(all: T[], c: { limit: number; offset: number }, line: (x: T) => string): { lines: string[]; total: number; offset: number } => ({
  lines: all.slice(c.offset, c.offset + c.limit).map(line),
  total: all.length,
  offset: c.offset
})

type Call = ReturnType<typeof validateCall>
const RUN: Record<ToolName, (d: OpData, c: Call) => Omit<ToolResult, 'tool'>> = {
  tasks(d, c) {
    const status = c.status ?? 'open'
    let list: Task[]
    if (status === 'open') list = openTasks(d, c.project)
    else list = d.tasks.filter((t) => !isTemplate(t) && inProject(t, c.project) && (status === 'all' || t.status === status) && (status === 'done' || !t.archived))
    if (c.from !== undefined || c.to !== undefined) list = list.filter((t) => inRange(status === 'done' ? t.doneAt : t.createdAt, c.from, c.to))
    list = [...list].sort((a, b) => (status === 'done' ? (b.doneAt ?? 0) - (a.doneAt ?? 0) : ORDER[a.status] - ORDER[b.status] || RANK[a.priority] - RANK[b.priority] || a.createdAt - b.createdAt))
    const label = status === 'open' ? 'Tareas pendientes' : status === 'done' ? 'Tareas terminadas' : status === 'all' ? 'Tareas' : `Tareas en «${STATUS_NAME[status]}»`
    return { title: label, notes: [], ...page(list, c, (t) => taskLine(d, t)) }
  },

  priorities(d, c) {
    const scored = openTasks(d, c.project).map((t) => {
      const why: string[] = []
      let s = 0
      if (t.status === 'doing') (s += 50), why.push('ya está en curso')
      else if (t.status === 'today') (s += 30), why.push('está marcada para hoy')
      else if (t.status === 'review') (s += 20), why.push('está en revisión')
      if (t.priority === 'high') (s += 25), why.push('prioridad alta registrada')
      else if (t.priority === 'low') s -= 10
      if (t.carried) (s += Math.min(10, t.carried * 2)), why.push(`se ha arrastrado ${t.carried} día(s)`)
      const block = d.focusBlocks.find((b) => b.taskId === t.id && b.end >= d.now && b.start <= d.now + 2 * DAY)
      if (block) (s += 15), why.push(`tiene tiempo reservado el ${day(block.start)}`)
      s += Math.min(5, (d.now - t.createdAt) / (7 * DAY))
      return { t, s, why }
    })
    scored.sort((a, b) => b.s - a.s || a.t.createdAt - b.t.createdAt)
    return {
      title: 'Candidatas a priorizar',
      notes: ['Este orden es una RECOMENDACIÓN calculada por la app (estado, prioridad, arrastre, reservas y antigüedad); no es un dato guardado en las tareas.'],
      ...page(scored, c, (x) => `${taskLine(d, x.t)} · motivo: ${x.why.join(', ') || 'solo antigüedad'}`)
    }
  },

  projects(d, c) {
    const since = d.now - 30 * DAY
    const map = new Map<string, { name: string; open: number; doing: number; done: number; min: number }>()
    const of = (t: Task): { name: string; open: number; doing: number; done: number; min: number } => {
      const key = normProject(t.project)
      let v = map.get(key)
      if (!v) map.set(key, (v = { name: projectName(t), open: 0, doing: 0, done: 0, min: 0 }))
      return v
    }
    const byId = new Map(d.tasks.map((t) => [t.id, t]))
    for (const t of openTasks(d, c.project)) {
      of(t).open++
      if (t.status === 'doing') of(t).doing++
    }
    for (const t of d.tasks) if (!isTemplate(t) && inProject(t, c.project) && inRange(t.doneAt, since)) of(t).done++
    for (const e of d.entries) {
      const t = byId.get(e.taskId)
      const m = minutesIn(e, since, d.now, d.now)
      if (t && m && inProject(t, c.project)) of(t).min += m
    }
    const list = [...map.values()].sort((a, b) => b.open - a.open || b.min - a.min)
    return {
      title: 'Proyectos',
      notes: ['El proyecto es un texto libre de cada tarea: dos grafías distintas cuentan como proyectos distintos.'],
      ...page(list, c, (p) => `- ${p.name}: ${p.open} pendientes (${p.doing} en curso) · ${p.done} terminadas y ${hours(p.min)} registradas en los últimos 30 días`)
    }
  },

  time(d, c) {
    const from = c.from ?? d.now - 7 * DAY
    const to = c.to ?? d.now
    const byId = new Map(d.tasks.map((t) => [t.id, t]))
    const projects = new Map<string, number>()
    const tasks = new Map<string, number>()
    let total = 0
    let running = false
    for (const e of d.entries) {
      const t = byId.get(e.taskId)
      const m = minutesIn(e, from, to, d.now)
      if (!m || !inProject(t, c.project)) continue
      total += m
      if (!e.end) running = true
      projects.set(projectName(t), (projects.get(projectName(t)) ?? 0) + m)
      tasks.set(e.taskId, (tasks.get(e.taskId) ?? 0) + m)
    }
    const top = [...tasks].sort((a, b) => b[1] - a[1])
    const lines = [...projects].sort((a, b) => b[1] - a[1]).map(([p, m]) => `- Proyecto ${p}: ${hours(m)}`)
    lines.push(...top.slice(c.offset, c.offset + c.limit).map(([id, m]) => `- Tarea «${safe(byId.get(id)?.title, 100) || 'eliminada'}»: ${hours(m)}`))
    return {
      title: `Tiempo registrado del ${day(from)} al ${day(to)} (total ${hours(total)})`,
      lines: total ? lines : [],
      total: total ? top.length : 0,
      offset: c.offset,
      notes: ['Solo cuenta lo registrado con el temporizador o a mano en NexuWorkspace.', ...(running ? ['Hay un temporizador en marcha: se cuenta hasta ahora.'] : [])]
    }
  },

  activity(d, c) {
    const from = c.from ?? d.now - 7 * DAY
    const to = c.to ?? d.now
    const byId = new Map(d.tasks.map((t) => [t.id, t]))
    const rows: { ts: number; text: string }[] = []
    for (const t of d.tasks) {
      if (isTemplate(t) || !inProject(t, c.project)) continue
      const name = `«${safe(t.title, 90)}» (${projectName(t)})`
      if (inRange(t.doneAt, from, to)) rows.push({ ts: t.doneAt!, text: `terminaste ${name}` })
      if (inRange(t.createdAt, from, to)) rows.push({ ts: t.createdAt, text: `se creó ${name}` })
      for (const s of t.sessions ?? []) if (inRange(s.ts, from, to) && s.done.length) rows.push({ ts: s.ts, text: `avance en ${name} (resumen de sesión): ${safe(s.done.join('; '), 220)}` })
    }
    const worked = new Map<string, { ts: number; min: number; notes: Set<string> }>()
    for (const e of d.entries) {
      const m = minutesIn(e, from, to, d.now)
      if (!m || !inProject(byId.get(e.taskId), c.project)) continue
      const k = `${day(Math.max(e.start, from))}|${e.taskId}`
      const w = worked.get(k) ?? { ts: Math.max(e.start, from), min: 0, notes: new Set<string>() }
      w.min += m
      if (e.note?.trim()) w.notes.add(safe(e.note, 100))
      worked.set(k, w)
    }
    for (const [k, w] of worked) {
      const t = byId.get(k.split('|')[1])
      rows.push({ ts: w.ts, text: `trabajaste ${hours(w.min)} en «${safe(t?.title, 90) || 'tarea eliminada'}» (${projectName(t)})${w.notes.size ? `: ${[...w.notes].slice(0, 3).join('; ')}` : ''}` })
    }
    for (const n of d.notes) if (inRange(n.updatedAt, from, to) && inProject(byId.get(n.taskId ?? ''), c.project)) rows.push({ ts: n.updatedAt, text: `nota actualizada «${safe(n.title, 90)}»` })
    for (const m of d.meetings) if (inRange(m.createdAt, from, to) && inProject(byId.get(m.taskId ?? ''), c.project)) rows.push({ ts: m.createdAt, text: `reunión «${safe(m.title, 90)}»` })
    rows.sort((a, b) => b.ts - a.ts)
    return {
      title: `Actividad del ${day(from)} al ${day(to)}`,
      notes: ['No existe un historial completo de cambios de las tareas: esto sale de fechas de creación y fin, registros de tiempo, resúmenes de sesión, notas y reuniones.'],
      ...page(rows, c, (r) => `- ${day(r.ts)}: ${r.text}`)
    }
  },

  decisions(d, c) {
    const terms = (c.terms ?? []).map(norm)
    const rows: { ts: number; text: string }[] = []
    for (const t of d.tasks) {
      if (!inProject(t, c.project)) continue
      for (const s of t.sessions ?? []) {
        if (!inRange(s.ts, c.from, c.to)) continue
        for (const x of s.decisions) rows.push({ ts: s.ts, text: `decisión en «${safe(t.title, 70)}» (${projectName(t)}): ${safe(x, 220)}` })
        for (const x of s.pending) rows.push({ ts: s.ts, text: `quedó pendiente en «${safe(t.title, 70)}» (${projectName(t)}): ${safe(x, 220)}` })
      }
    }
    const list = rows.filter((r) => !terms.length || terms.some((w) => norm(r.text).includes(w))).sort((a, b) => b.ts - a.ts)
    return {
      title: 'Decisiones y pendientes de los resúmenes de sesión',
      notes: ['Los resúmenes de sesión los redacta la IA al cerrar una conversación: trátalos como registro, no como confirmado por el usuario.', 'Un «pendiente» de una sesión antigua puede haberse resuelto después.'],
      ...page(list, c, (r) => `- ${day(r.ts)}: ${r.text}`)
    }
  },

  stale(d, c) {
    const limit = d.now - 14 * DAY
    const entries = lastEntries(d)
    const list = openTasks(d, c.project)
      .map((t) => ({ t, last: lastActivity(entries, t) }))
      .filter((x) => x.last < limit || (x.t.carried ?? 0) >= 3)
      .sort((a, b) => a.last - b.last)
    return {
      title: 'Tareas pendientes sin movimiento (14 días o más) o muy arrastradas',
      notes: ['«Último movimiento» es el último registro de tiempo, nota de sesión o avance; las ediciones de texto no quedan registradas.'],
      ...page(list, c, (x) => `${taskLine(d, x.t)} · último movimiento ${day(x.last)}`)
    }
  },

  patterns(d, c) {
    const from = d.now - 56 * DAY
    const entries = d.entries.filter((e) => (e.end ?? d.now) > from)
    const byId = new Map(d.tasks.map((t) => [t.id, t]))
    const projects = new Map<string, number>()
    const bands = { mañana: 0, tarde: 0, noche: 0 }
    let total = 0
    for (const e of entries) {
      const m = minutesIn(e, from, d.now, d.now)
      total += m
      projects.set(projectName(byId.get(e.taskId)), (projects.get(projectName(byId.get(e.taskId))) ?? 0) + m)
      const h = new Date(e.start).getHours()
      bands[h >= 6 && h < 13 ? 'mañana' : h >= 13 && h < 20 ? 'tarde' : 'noche']++
    }
    const done = d.tasks.filter((t) => inRange(t.doneAt, from)).length
    const lines: string[] = []
    if (entries.length) {
      lines.push(`- Registros de tiempo en 8 semanas: ${entries.length}, total ${hours(total)}`)
      lines.push(`- Reparto por proyecto: ${[...projects].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([p, m]) => `${p} ${Math.round((m / Math.max(1, total)) * 100)} %`).join(', ')}`)
      lines.push(`- Inicio de los registros: mañana ${bands.mañana}, tarde ${bands.tarde}, noche ${bands.noche}`)
    }
    if (done) lines.push(`- Tareas terminadas en 8 semanas: ${done}`)
    lines.push(...d.observations.slice(0, 4).map((o) => `- ${safe(o, 260)}`))
    return {
      title: 'Recuentos de actividad (últimas 8 semanas)',
      lines: lines.slice(c.offset, c.offset + c.limit),
      total: lines.length,
      offset: c.offset,
      notes: [entries.length < 20 ? 'Muestra pequeña: no hay evidencia suficiente para hablar de patrones.' : 'Son recuentos; cualquier patrón que se extraiga es una inferencia.']
    }
  },

  search(d, c) {
    const terms = (c.terms ?? []).map(norm).filter((t) => t.length >= 3)
    const rows: { ts: number; text: string }[] = []
    if (terms.length)
      for (const conv of d.conversations)
        for (const m of conv.messages) {
          if (m.role !== 'user' || !inRange(m.ts, c.from, c.to)) continue
          const n = norm(m.text)
          if (terms.every((w) => n.includes(w))) rows.push({ ts: m.ts, text: `en «${safe(conv.title, 70)}» dijiste: ${safe(m.text, 220)}` })
        }
    rows.sort((a, b) => b.ts - a.ts)
    return { title: 'Mensajes tuyos en conversaciones anteriores', notes: ['Solo se buscan tus mensajes, no las respuestas de la IA.'], ...page(rows, c, (r) => `- ${day(r.ts)} ${r.text}`) }
  }
}

export function runTool(data: OpData, raw: unknown): ToolResult {
  const call = validateCall(raw)
  return { tool: call.tool, ...RUN[call.tool](data, call) }
}
