// Decide si un mensaje pregunta por datos de NexuWorkspace y qué consultas hacer (Hito 7). Puro y determinista:
// así funciona igual con cualquier proveedor y el modelo nunca elige qué leer.
import { normProject } from '../activity/exclusions'
import { norm } from '../context/retriever'
import type { StatusFilter, ToolCall } from './queries'

export interface Intent {
  calls: ToolCall[]
  /** Avisos que el modelo debe transmitir (datos que la app no guarda). */
  notes: string[]
}

const DAY = 86_400_000
export const NO_DUE =
  'NexuWorkspace no guarda fecha de vencimiento en las tareas: no se puede saber cuáles están vencidas o próximas a vencer. Dilo así y ofrece lo que sí hay (pendientes antiguas o arrastradas).'

// solo si habla de SU trabajo: así «añade validación a las tareas» (encargo de código) no dispara consultas
const PERSONAL = /\b(mi|mis|tengo|he|hice|estoy|estuve|llevo|debo|deberia|me|muestrame|dame|listame|voy|trabaje|avance|decidimos|acordamos|tomamos|hablamos|dije|quedaron)\b|\b(que|cuales|cuantas) (tareas|proyectos|decisiones|problemas|objetivos)\b/

const midnight = (ts: number): number => new Date(ts).setHours(0, 0, 0, 0)
/** Lunes de la semana de `ts` (hora local). */
const monday = (ts: number): number => {
  const d = new Date(midnight(ts))
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}

export function parseRange(n: string, now: number): { from: number; to: number } | null {
  const today = midnight(now)
  const last = /\bultim[oa]s (\d{1,3}) (dias|semanas|meses)\b/.exec(n)
  if (last) return { from: midnight(now - Number(last[1]) * (last[2] === 'dias' ? 1 : last[2] === 'semanas' ? 7 : 30) * DAY), to: now }
  if (/\b(anteayer|antes de ayer)\b/.test(n)) return { from: midnight(today - 2 * DAY + DAY / 2), to: midnight(today - DAY + DAY / 2) - 1 }
  if (/\bayer\b/.test(n)) return { from: midnight(today - DAY / 2), to: today - 1 }
  if (/\b(la )?semana (pasada|anterior)\b/.test(n)) return { from: monday(monday(now) - DAY), to: monday(now) - 1 }
  if (/\b(esta|la) semana\b/.test(n)) return { from: monday(now), to: now }
  if (/\b(el )?mes (pasado|anterior)\b/.test(n)) {
    const d = new Date(today)
    return { from: new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), to: new Date(d.getFullYear(), d.getMonth(), 1).getTime() - 1 }
  }
  if (/\beste mes\b/.test(n)) return { from: new Date(new Date(today).getFullYear(), new Date(today).getMonth(), 1).getTime(), to: now }
  if (/\bultimamente\b/.test(n)) return { from: midnight(now - 14 * DAY), to: now }
  if (/\bhoy\b/.test(n)) return { from: today, to: now }
  return null
}

/** Proyecto de las tareas citado en el mensaje (el nombre más largo que aparezca). */
export function mentionedProject(n: string, projects: string[]): string | undefined {
  const found = projects
    .filter((p) => normProject(p).length >= 3)
    .filter((p) => new RegExp(`(^|[^a-z0-9])${norm(p.trim()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(n))
  return found.sort((a, b) => b.length - a.length)[0]
}

const SEARCH = /\b(?:hablamos|hable|mencione|dije|conversamos|comentamos|comente)\s+(?:algo\s+)?(?:de|del|sobre)\s+(.{3,80})/
const STOP = new Set(['el', 'la', 'los', 'las', 'de', 'del', 'un', 'una', 'en', 'que', 'mi', 'mis', 'con', 'por', 'para', 'antes'])
const FOLLOW_UP = /^\W*(y\b|tambien\b|ahora\b|muestrame mas\b|muestra mas\b|mas\b|las siguientes|siguientes\b|sigue\b)/

export function detectIntent(message: string, projects: string[], now: number, previous?: Intent): Intent | null {
  const n = norm(message).trim()
  if (!n || n.startsWith('/')) return null
  const range = parseRange(n, now)
  const project = mentionedProject(n, projects)
  const scope = project ? { project } : {}
  const calls: ToolCall[] = []
  const notes: string[] = []
  const add = (c: ToolCall): void => {
    if (!calls.some((x) => x.tool === c.tool && x.status === c.status)) calls.push({ ...scope, ...c })
  }

  if (PERSONAL.test(n)) {
    const due = /\b(vencid|vencen|vencimiento|vence\b|atrasad|retrasad|plazos?\b|deadline|fecha limite)/.test(n)
    const priority = /(prioriz|prioridad|por donde (empiezo|sigo)|que (deberia|debo) (hacer|atacar)|en que (me )?(deberia )?(enfoco|enfocar|concentro|concentrar))/.test(n)
    const stale = /(sin (actualizar|tocar|avanzar|movimiento)|estancad|olvidad|de lado|abandonad|mucho tiempo (sin|que no)|no se actualizan)/.test(n)
    const taskWord = /\b(tareas?|pendientes?|por hacer)\b/.test(n)
    const time = /(cuant[oa]s? (tiempo|horas)|mis horas|horas (trabajadas|registradas|dedicadas)|tiempo (le )?(he )?(dedicad|trabajad|registrad|inverti)|registros? de tiempo|a que (le )?dedique)/.test(n)
    const activity = /(que (es lo que )?(hice|he hecho|avance|he avanzado|trabaje|he trabajado|he estado|estuve haciendo|termine|he terminado|complete)|mi actividad|mis avances|resumen (de|del) (mi )?(dia|semana|mes)|que hice|ultimamente)/.test(n)
    const projectsQ = /((en que|que|cuales|mis) proyectos|proyectos (estoy|tienen|tengo|con))/.test(n)
    const decisions = /(decidimos|acordamos|decisiones|quedaron? pendientes?|problemas .*pendientes?|pendientes? .*problemas?)/.test(n)
    const patterns = /(patron|forma de trabajar|como trabajo|mis habitos|mis costumbres)/.test(n)
    const progress = /(como (va|voy|vamos)|estado (de|del)|avance (de|del|en))/.test(n) && (!!project || /\bmi (trabajo|proyecto)\b/.test(n))

    if (due) {
      notes.push(NO_DUE)
      add({ tool: 'stale' })
      add({ tool: 'tasks', status: 'open' })
    }
    if (priority) add({ tool: 'priorities', limit: 8 })
    if (stale || /objetivos/.test(n)) add({ tool: 'stale' })
    if (projectsQ) add({ tool: 'projects' })
    if (time) add({ tool: 'time', ...(range ?? {}) })
    if (activity && !time) add({ tool: 'activity', ...(range ?? {}) })
    if (decisions) add({ tool: 'decisions', ...(range ?? {}) })
    if (patterns) add({ tool: 'patterns' })
    if (progress) {
      add({ tool: 'tasks', status: 'open', limit: 15 })
      add({ tool: 'activity', ...(range ?? { from: midnight(now - 14 * DAY), to: now }), limit: 15 })
      add({ tool: 'decisions', limit: 8 })
    }
    const doneQ = /\b(completad|terminad|finalizad|hechas|cerradas)/.test(n) && taskWord
    if (doneQ) add({ tool: 'tasks', status: 'done', ...(range ?? {}) })
    else if (taskWord && !calls.length) {
      const status: StatusFilter = /\ben curso\b/.test(n) ? 'doing' : /\ben revision\b/.test(n) ? 'review' : /\bpara hoy\b|\bde hoy\b/.test(n) ? 'today' : 'open'
      add({ tool: 'tasks', status, ...(/\bcread[ao]s?\b|\bnuevas?\b/.test(n) && range ? range : {}) })
    }
  }

  const about = SEARCH.exec(n)
  if (about) {
    const terms = about[1].split(/[^a-z0-9#+.]+/).filter((w) => w.length >= 3 && !STOP.has(w)).slice(0, 4)
    if (terms.length) add({ tool: 'search', terms, ...(range ?? {}) })
  }

  if (calls.length || notes.length) return { calls, notes }
  // seguimiento corto («¿y ayer?», «muéstrame más»): misma consulta con el nuevo período o la página siguiente
  if (previous && n.length <= 60 && FOLLOW_UP.test(n)) {
    const next = /\b(mas|siguientes|sigue)\b/.test(n)
    if (!next && !range && !project) return null
    return { notes: previous.notes, calls: previous.calls.map((c) => ({ ...c, ...scope, ...(range ?? {}), ...(next ? { offset: (c.offset ?? 0) + (c.limit ?? 20) } : {}) })) }
  }
  return null
}
