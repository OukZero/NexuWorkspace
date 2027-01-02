import crypto from 'crypto'

/**
 * Cálculo puro y determinista de las métricas semanales (F3.1). No toca la base, no usa el reloj salvo para convertir una
 * marca de tiempo a hora LOCAL (zona del sistema) y no recibe ni devuelve texto de tareas: solo ids, proyecto normalizado y contadores.
 * Cambiar CUALQUIER fórmula de este archivo exige subir `ALGO_VERSION`: así los resultados antiguos no se confunden con los nuevos.
 */
export const ALGO_VERSION = 1

export const METRICS = {
  temporal: 'activity.temporal',
  completed: 'tasks.completed',
  projects: 'projects.distribution',
  flow: 'tasks.flow'
} as const
export type MetricName = (typeof METRICS)[keyof typeof METRICS]
export const METRIC_NAMES: string[] = Object.values(METRICS)

export interface Ev {
  task_id: string
  project: string
  type: string
  from_status: string | null
  to_status: string | null
  from_priority: string | null
  to_priority: string | null
  at: number
}

export interface Thresholds {
  /** Eventos mínimos de un ámbito en una semana para guardar su observación (con menos, la muestra es insuficiente). */
  minWeekEvents: number
  /** Semanas con muestra suficiente que hacen falta antes de que una fase posterior pueda hablar de patrones. */
  minWeeks: number
  /** Eventos totales mínimos para lo mismo. */
  minTotalEvents: number
}
/** Referencias iniciales, no umbrales universales: se pueden ajustar al crear el motor. */
export const DEFAULT_THRESHOLDS: Thresholds = { minWeekEvents: 5, minWeeks: 4, minTotalEvents: 30 }

/** Lunes 00:00 de la semana LOCAL que contiene `ms`. Semana = lunes a domingo, con inicio inclusivo y fin exclusivo. */
export function weekStart(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d.getTime()
}
/** Lunes siguiente (suma días de calendario, no 168 h: respeta el cambio de hora). */
export function nextWeek(start: number): number {
  const d = new Date(start)
  d.setDate(d.getDate() + 7)
  return d.getTime()
}

export const BANDS = ['night', 'morning', 'afternoon', 'evening'] as const
export type Band = (typeof BANDS)[number]
/** Franjas por hora local: madrugada 0–5, mañana 6–11, tarde 12–17, noche 18–23. */
export const bandOf = (hour: number): Band => (hour < 6 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening')

const r4 = (x: number): number => Math.round(x * 10000) / 10000
const PRIORITY_RANK: Record<string, number> = { low: 0, med: 1, high: 2 }

/** Actividad REGISTRADA (cualquier transición) por día de la semana (lunes = 0) y franja. No son horas de trabajo. */
export function temporal(evs: Ev[]): { events: number; byWeekday: number[]; byBand: Record<Band, number> } {
  const byWeekday = [0, 0, 0, 0, 0, 0, 0]
  const byBand: Record<Band, number> = { night: 0, morning: 0, afternoon: 0, evening: 0 }
  for (const e of evs) {
    const d = new Date(e.at)
    byWeekday[(d.getDay() + 6) % 7]++
    byBand[bandOf(d.getHours())]++
  }
  return { events: evs.length, byWeekday, byBand }
}

/** Eventos de finalización frente a tareas distintas finalizadas (una tarea puede cerrarse varias veces en la semana). */
export function completed(evs: Ev[]): { completionEvents: number; uniqueTasks: number; repeatedCompletions: number; reopenedEvents: number } {
  const ids = new Set<string>()
  let n = 0
  let reopened = 0
  for (const e of evs) {
    if (e.type === 'completed') (n++, ids.add(e.task_id))
    else if (e.type === 'reopened') reopened++
  }
  return { completionEvents: n, uniqueTasks: ids.size, repeatedCompletions: n - ids.size, reopenedEvents: reopened }
}

/** Reparto por proyecto. El proyecto vacío va aparte (`unidentified`); nunca se le inventa uno. */
export function distribution(evs: Ev[]): { events: number; projects: { project: string; events: number; share: number }[]; others: { projects: number; events: number; share: number }; unidentified: { events: number; share: number } } {
  const by = new Map<string, number>()
  let none = 0
  for (const e of evs) {
    if (!e.project) none++
    else by.set(e.project, (by.get(e.project) ?? 0) + 1)
  }
  const total = evs.length || 1
  const all = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
  const top = all.slice(0, MAX_PROJECTS)
  const rest = all.slice(MAX_PROJECTS)
  const restEvents = rest.reduce((s, [, n]) => s + n, 0)
  return {
    events: evs.length,
    projects: top.map(([project, events]) => ({ project, events, share: r4(events / total) })),
    others: { projects: rest.length, events: restEvents, share: r4(restEvents / total) },
    unidentified: { events: none, share: r4(none / total) }
  }
}
const MAX_PROJECTS = 50

/** Flujo de tareas: altas, cierres, reaperturas y cambios. Solo lo capturado; nunca se reconstruye lo anterior a la captura. */
export function flow(evs: Ev[]): { events: number; created: number; completed: number; reopened: number; statusChanged: number; priorityChanged: number; priorityRaised: number; priorityLowered: number; toStatus: Record<string, number> } {
  const out = { events: evs.length, created: 0, completed: 0, reopened: 0, statusChanged: 0, priorityChanged: 0, priorityRaised: 0, priorityLowered: 0, toStatus: {} as Record<string, number> }
  for (const e of evs) {
    if (e.type === 'created') out.created++
    else if (e.type === 'completed') out.completed++
    else if (e.type === 'reopened') out.reopened++
    else if (e.type === 'status_changed') {
      out.statusChanged++
      if (e.to_status) out.toStatus[e.to_status] = (out.toStatus[e.to_status] ?? 0) + 1
    } else if (e.type === 'priority_changed') {
      out.priorityChanged++
      const a = PRIORITY_RANK[e.from_priority ?? ''] ?? -1
      const b = PRIORITY_RANK[e.to_priority ?? ''] ?? -1
      if (a >= 0 && b >= 0) b > a ? out.priorityRaised++ : out.priorityLowered++
    }
  }
  out.toStatus = Object.fromEntries(Object.entries(out.toStatus).sort((a, b) => (a[0] < b[0] ? -1 : 1)))
  return out
}

/** Clave de unicidad de un evento (la misma que el índice `pai_task_events_once`): sirve para descartar duplicados. */
export const eventKey = (e: Ev): string => [e.task_id, e.type, e.at, e.from_status ?? '', e.to_status ?? '', e.from_priority ?? '', e.to_priority ?? ''].join('\u0001')
const tuple = (e: Ev): string => eventKey(e) + '\u0001' + e.project

/** Identidad estable de una observación derivada. Incluye la versión del algoritmo: otra versión nunca pisa a esta. */
export const identityOf = (metric: string, kind: string, value: string, ps: number, pe: number, algo = ALGO_VERSION): string => `derived:${metric}|${kind}|${value}|${ps}|${pe}|v${algo}`

/** Hash determinista de TODO lo que influye en el resultado: algoritmo, zona horaria, métrica, ámbito, periodo y los eventos (ordenados). */
export function inputHash(metric: string, kind: string, value: string, ps: number, pe: number, tz: string, evs: Ev[], algo = ALGO_VERSION): string {
  const h = crypto.createHash('sha256')
  h.update(JSON.stringify([algo, metric, kind, value, ps, pe, tz]))
  h.update('\n')
  h.update(evs.map(tuple).sort().join('\n'))
  return h.digest('hex')
}

/**
 * Suficiencia de la muestra (0..1) = eventos / mínimo exigido. NO es una probabilidad ni una medida de certeza estadística:
 * 1 solo significa «hay datos suficientes para describir». En las observaciones manuales `confidence` es una valoración
 * aportada por quien las crea; ambos significados no son comparables entre sí.
 */
export const confidenceOf = (sample: number, th: Thresholds): number => Math.round(Math.min(1, sample / Math.max(1, th.minTotalEvents)) * 100) / 100

const ymd = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** Texto legible de una observación. Solo fechas y contadores: sin proyecto, título ni contenido. */
export function describe(metric: string, ps: number, pe: number, sample: number): string {
  const week = `semana del ${ymd(ps)} al ${ymd(pe - 1)}`
  const what: Record<string, string> = {
    [METRICS.temporal]: 'actividad registrada por día de la semana y franja horaria (no son horas trabajadas)',
    [METRICS.completed]: 'finalizaciones registradas y tareas distintas finalizadas',
    [METRICS.projects]: 'reparto de la actividad registrada por proyecto',
    [METRICS.flow]: 'altas, finalizaciones, reaperturas y cambios de estado o prioridad registrados'
  }
  return `Observación descriptiva de la ${week}: ${what[metric] ?? metric}. Muestra: ${sample} eventos. Es un recuento de esa semana, no un patrón.`
}
