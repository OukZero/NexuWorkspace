// Patrones que se pueden PROPONER a partir de tareas y tiempo (Hito 7). Puro y determinista: sin IA y solo con evidencia suficiente.
// Nada se confirma aquí: van a la bandeja de propuestas, donde el usuario confirma, modifica o rechaza.
import { redact } from '../../memory/redact'
import { normProject } from '../activity/exclusions'
import { clean } from '../context/context-builder'
import { day, hours } from './queries'
import type { OpData } from './queries'

export interface Pattern {
  /** Identidad estable: lo rechazado no se vuelve a proponer aunque cambien las cifras. */
  dedupe: string
  text: string
  confidence: number
}

const DAY = 86_400_000
export const WINDOW_DAYS = 30
export const MIN = { minutes: 600, days: 5, share: 0.5, entries: 20, bandShare: 0.65, tagged: 5 }

export function detectPatterns(d: OpData): Pattern[] {
  const from = d.now - WINDOW_DAYS * DAY
  const byId = new Map(d.tasks.map((t) => [t.id, t]))
  const projects = new Map<string, { name: string; min: number; days: Set<string> }>()
  let total = 0
  let entries = 0
  let morning = 0
  for (const e of d.entries) {
    const min = (Math.min(e.end ?? d.now, d.now) - Math.max(e.start, from)) / 60_000
    const t = byId.get(e.taskId)
    if (min <= 0 || !t) continue
    entries++
    total += min
    if (new Date(e.start).getHours() < 13) morning++
    const key = normProject(t.project)
    if (!key) continue
    const p = projects.get(key) ?? { name: clean(t.project, 60), min: 0, days: new Set<string>() }
    p.min += min
    p.days.add(day(e.start))
    projects.set(key, p)
  }
  const period = `entre el ${day(from)} y el ${day(d.now)}`
  const out: Pattern[] = []
  const confidence = (n: number, full: number): number => Math.round(Math.min(0.9, 0.4 + (0.5 * n) / full) * 100) / 100
  for (const [key, p] of projects) {
    if (total >= MIN.minutes && p.days.size >= MIN.days && p.min / total >= MIN.share)
      out.push({ dedupe: `actividad proyecto ${key}`, text: `Tu trabajo ${period} se concentró en «${p.name}»: ${hours(p.min)} de ${hours(total)} registradas, en ${p.days.size} días.`, confidence: confidence(p.days.size, 20) })
  }
  if (entries >= MIN.entries) {
    const share = morning / entries
    const band = share >= MIN.bandShare ? 'por la mañana' : 1 - share >= MIN.bandShare ? 'por la tarde o la noche' : ''
    if (band) out.push({ dedupe: `actividad horario ${band}`, text: `Sueles empezar a registrar trabajo ${band} (${Math.round((share >= MIN.bandShare ? share : 1 - share) * 100)} % de ${entries} registros ${period}).`, confidence: confidence(entries, 60) })
  }
  const tags = new Map<string, number>()
  for (const t of d.tasks) if (t.doneAt && t.doneAt >= from) for (const g of new Set(t.tags ?? [])) tags.set(g, (tags.get(g) ?? 0) + 1)
  for (const [tag, n] of tags) if (n >= MIN.tagged) out.push({ dedupe: `actividad etiqueta ${tag.toLowerCase()}`, text: `Terminas con frecuencia tareas etiquetadas «${clean(tag, 40)}» (${n} ${period}).`, confidence: confidence(n, 20) })
  return out.filter((p) => redact(p.text) === p.text).slice(0, 5)
}
