// Lo que el cerebro deduce de tareas, sesiones, planes y código (Hito 8). Puro y determinista: sin IA.
// Distingue siempre intención, propuesta del modelo, declaración del usuario, cambio aplicado y verificación.
import type { Activity, Task } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { normProject } from '../activity/exclusions'
import { clean } from '../context/context-builder'
import { topicSimilarity, topicTokens } from '../context/project/learning'
import { norm } from '../context/retriever'
import type { LockedDep, StackDep } from './stack'
import type { Draft, LinkDraft } from './store'
import { STAGE_NAME, stageOf, trace } from './trace'

export interface BrainRepo {
  id: number
  name: string
  root: string
  /** Directas. `version` = lo declarado; `installed` = lo que fija un lockfile, si existe. */
  deps: StackDep[]
  /** Solo las que resuelve un lockfile; el usuario no las declaró. */
  transitive?: LockedDep[]
  notes?: string[]
  scripts: string[]
}
export interface BrainPlan {
  id: string
  convId: string
  repoId: number
  request: string
  state: string
  applied: boolean
  files: string[]
  checks: { label: string; ok: boolean | null }[]
  /** Tarea de la conversación que lo pidió: su exclusión de privacidad también alcanza al plan. */
  taskId?: string
  approvedAt?: number
  attempts?: { n: number; failed: string[]; error: string }[]
  verdict?: { ok: boolean; note: string; at: number }
}
/** Fila de `pai_plans` → lo que el cerebro usa. Una fila ilegible no aporta nada. */
export function planFromRow(r: { id: string; conv_id: string; project_id: number; request: string; state: string; result: string; approved_at: number }, taskId?: string): BrainPlan | null {
  try {
    const res = JSON.parse(r.result) as { applied?: boolean; changed?: { path: string }[]; checks?: { label: string; ok: boolean | null }[]; attempts?: BrainPlan['attempts']; verdict?: BrainPlan['verdict'] }
    return { id: r.id, convId: r.conv_id, taskId, repoId: r.project_id, request: r.request, state: r.state, applied: res.applied === true, approvedAt: Number(r.approved_at), files: (res.changed ?? []).map((c) => c.path), checks: (res.checks ?? []).map((c) => ({ label: c.label, ok: c.ok })), attempts: res.attempts, verdict: res.verdict }
  } catch {
    return null
  }
}
export interface BrainTaskData {
  tasks: Task[]
  /** Mensajes por conversación de tarea. */
  chats: { convId: string; taskId: string; messages: { role: string; text: string; ts: number }[]; activity?: Activity[] }[]
  minutes: Map<string, number>
  repos: BrainRepo[]
  plans: BrainPlan[]
  /** Conversaciones del asistente: también son fuente de decisiones (Hito 10). */
  conversations?: { id: string; title: string; project: string; repoId: number; messages: { role: string; text: string; ts: number }[] }[]
}

const DECISION = /\b(decidimos|hemos decidido|he decidido|acordamos|optamos por|elegimos|usaremos|vamos con|me quedo con|prefiero|preferimos|mejor (usa|usamos|con)|a partir de ahora|de ahora en adelante|quiero que (uses|usemos|sea)|hagamoslo con|mantengamos)\b/
const DISCARDED = /\b(descartamos|descarto|no vamos a (usar|hacer)|en (vez|lugar) de|mejor no (usar|hacer))\b/
const CONFIRMED = /\b(ya funciona|funciono|quedo (resuelto|solucionado|funcionando)|(esta|quedo) arreglado|resuelto, gracias|confirmado que funciona)\b/
const NEGATED = /\b(no|aun no|todavia no|sigue sin)\s+(ya )?(funciona|funciono|quedo|esta)\b/

export interface Statement {
  type: 'decision' | 'discarded' | 'confirmation'
  text: string
  ts: number
}
/** Solo lo que escribió el USUARIO; las respuestas del modelo no son decisiones suyas. */
export function userStatements(messages: { role: string; text: string; ts: number }[]): Statement[] {
  const out: Statement[] = []
  for (const m of messages) {
    if (m.role !== 'user') continue
    for (const raw of m.text.replace(/```[\s\S]*?```/g, ' ').split(/(?<=[.!?;\n])\s+/)) {
      const s = raw.trim()
      if (s.length < 8 || s.length > 400 || s.endsWith('?') || redact(s) !== s) continue
      const n = norm(s)
      const type = DISCARDED.test(n) ? 'discarded' : DECISION.test(n) ? 'decision' : CONFIRMED.test(n) && !NEGATED.test(n) ? 'confirmation' : null
      if (type) out.push({ type, text: clean(s, 220), ts: m.ts })
    }
  }
  return out.slice(-12)
}

/** Proyecto de una tarea: el repo autorizado que contiene su carpeta; si no, el texto que el usuario le puso. */
export function taskProject(t: Task, repos: BrainRepo[]): { project: string; repoId: number } {
  const folder = (t.folder ?? '').toLowerCase().replace(/[\\/]+$/, '')
  const repo = folder
    ? repos.find((r) => {
        const root = r.root.toLowerCase().replace(/[\\/]+$/, '')
        return folder === root || folder.startsWith(root + '\\') || folder.startsWith(root + '/')
      })
    : undefined
  if (repo) return { project: normProject(repo.name), repoId: repo.id }
  const key = normProject(t.project)
  return { project: key, repoId: repos.find((r) => normProject(r.name) === key)?.id ?? 0 }
}

const bullet = (label: string, list: string[]): string => (list.length ? `${label}: ${list.slice(0, 6).map((x) => x.replace(/\.+$/, '')).join('; ')}.` : '')
const list = (values: string[], max: number): string[] => [...new Set(values.map((v) => clean(v, 200)).filter((v) => v && redact(v) === v))].slice(0, max)

/** Aprendizaje al terminar una tarea: solo si hay algo registrado (resumen de sesión o confirmación del usuario). */
export function solutionsFromTasks(d: BrainTaskData): Draft[] {
  const out: Draft[] = []
  // se normaliza una vez por repo: hacerlo por tarea y dependencia cuesta con muchos datos
  const names = new Map(d.repos.map((r) => [r.id, r.deps.filter((x) => x.name.length >= 2).map((x) => [x.name, norm(x.name)] as const)]))
  for (const t of d.tasks) {
    if (t.status !== 'done' || (t.recurrence && t.recurrence.type !== 'none')) continue
    const sessions = t.sessions ?? []
    const chats = d.chats.filter((c) => c.taskId === t.id)
    const said = userStatements(chats.flatMap((c) => c.messages))
    const run = trace(chats.flatMap((c) => c.activity ?? []))
    if (!sessions.length && !said.length && !run.files.length) continue
    const done = list(sessions.flatMap((s) => s.done), 8)
    const decisions = list(said.filter((s) => s.type === 'decision').map((s) => s.text), 5)
    const discarded = list(said.filter((s) => s.type === 'discarded').map((s) => s.text), 5)
    const confirmed = said.find((s) => s.type === 'confirmation')
    const modelDecisions = list(sessions.flatMap((s) => s.decisions), 5)
    if (!done.length && !decisions.length && !confirmed && !modelDecisions.length && !run.files.length) continue
    const stage = stageOf({ executed: run.files.length > 0, decided: decisions.length > 0, current: run.current, approved: !!confirmed })
    const checked = run.current.map((c) => `${c.command} ${c.ok ? 'correcto' : 'con fallos'}`).join('; ')
    const verification = [
      confirmed ? 'el usuario dijo que funciona' : 'sin verificar por ti (terminar la tarea no lo demuestra)',
      STAGE_NAME[stage],
      checked,
      run.stale ? 'hubo cambios posteriores a la última comprobación' : ''
    ].filter(Boolean).join('; ')
    const pending = list(sessions.flatMap((s) => s.pending), 5)
    const files = list([...run.files, ...sessions.flatMap((s) => s.files)], 20)
    const about = norm(`${t.title} ${t.description} ${done.join(' ')} ${decisions.join(' ')} ${modelDecisions.join(' ')}`)
    const words = new Set(about.split(/[^a-z0-9@/._-]+/).map((w) => w.replace(/[._-]+$/, '')))
    const technologies = (names.get(taskProject(t, d.repos).repoId) ?? []).filter(([, n]) => words.has(n)).map(([n]) => n).slice(0, 8)
    const title = clean(t.title, 100)
    const { project, repoId } = taskProject(t, d.repos)
    const text = [
      `Problema (tarea): ${title}.`,
      bullet('Hecho según el resumen de la IA', done),
      bullet('Decisiones del usuario', decisions),
      bullet('Decisiones recogidas por la IA', modelDecisions),
      bullet('Descartado por el usuario', discarded),
      bullet('Archivos cambiados', run.files.slice(0, 6)),
      bullet('Quedó pendiente', pending.slice(0, 3)),
      `Verificación: ${verification}.`
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 1200)
    out.push({
      kind: 'solution',
      title,
      text,
      project,
      repoId,
      taskId: t.id,
      convId: chats.find((c) => c.activity?.length)?.convId ?? sessions.at(-1)?.convId ?? chats.find((c) => c.messages.length)?.convId,
      origin: done.length || modelDecisions.length ? 'model' : 'derived',
      confidence: stage === 'verified' ? 0.9 : confirmed || stage === 'tested' ? 0.8 : 0.5,
      evidence: {
        intent: title,
        problem: clean(redact(t.description ?? ''), 300),
        taskTitle: title,
        stage,
        checks: run.current.map((c) => ({ label: c.command, ok: c.ok })),
        executedFiles: run.files,
        corrections: run.corrections.map((c) => ({ command: c.command, error: c.error })),
        technologies,
        limitations: pending,
        modelSummary: { done, decisions: modelDecisions, pending },
        userDecisions: decisions,
        discarded,
        userConfirmation: confirmed?.text ?? '',
        files,
        minutes: Math.round(d.minutes.get(t.id) ?? 0),
        verification
      },
      terms: topicTokens(`${t.title} ${t.description} ${done.join(' ')} ${(t.tags ?? []).join(' ')}`).slice(0, 30),
      dedupe: `task:${t.id}`
    })
  }
  return out
}

/** Planes supervisados ya aplicados: hubo autorización y cambio; la verificación son las comprobaciones, no la aplicación. */
export function solutionsFromPlans(d: BrainTaskData): Draft[] {
  const out: Draft[] = []
  for (const p of d.plans) {
    const ran = p.checks.filter((c) => c.ok !== null)
    // sin aplicar solo se aprende si de verdad falló: un cambio listo y sin usar no enseña nada
    if (!p.applied && !ran.some((c) => !c.ok)) continue
    const repo = d.repos.find((r) => r.id === p.repoId)
    if (!repo) continue // revocado o excluido: no se aprende
    const checked = !ran.length ? 'aplicado sin comprobaciones ejecutadas' : ran.every((c) => c.ok) ? `comprobaciones superadas (${ran.map((c) => c.label).join(', ')})` : `comprobaciones con fallos (${ran.filter((c) => !c.ok).map((c) => c.label).join(', ')})`
    const said = p.verdict ? `; ${p.verdict.ok ? 'dijiste que funciona' : `CUESTIONADO: dijiste que no funciona${p.verdict.note ? ` («${clean(p.verdict.note, 160)}»)` : ''}`}` : '; sin verificar por ti'
    const verification = checked + said
    const request = clean(p.request, 300)
    // aplicar exige revisar el diff, pero nadie ha confirmado el comportamiento: con pruebas superadas queda en «tested», no verificado
    const stage = p.verdict?.ok === false ? 'failing' : stageOf({ executed: true, decided: true, approved: p.verdict?.ok === true, current: p.checks.map((c) => ({ kind: /prueba|test/i.test(c.label) ? 'test' : 'build', ok: c.ok })) })
    const where = `${p.files.length} archivo(s): ${p.files.slice(0, 6).join(', ')}`
    out.push({
      kind: 'solution',
      title: (p.applied ? request : `Sin resolver: ${request}`).slice(0, 100),
      text: `Petición: ${request}. ${p.applied ? 'Cambio autorizado y aplicado en' : 'Intento autorizado que NO se aplicó, sobre'} ${where}. Verificación: ${verification}.`,
      taskId: p.taskId,
      project: normProject(repo.name),
      repoId: repo.id,
      convId: p.convId,
      origin: 'derived',
      confidence: p.verdict?.ok === false || !p.applied ? 0.3 : p.verdict?.ok ? 0.9 : ran.length && ran.every((c) => c.ok) ? 0.8 : 0.5,
      // cada cosa por separado: aprobado, ejecutado, comprobado y confirmado no son lo mismo
      evidence: { intent: request, planId: p.id, approved: true, approvedAt: p.approvedAt ?? 0, executedFiles: p.files.slice(0, 30), applied: p.applied, stage, files: p.files.slice(0, 30), checks: p.checks, attempts: p.attempts ?? [], userConfirmation: p.verdict?.ok ? p.verdict.note || 'dijiste que funciona' : '', questioned: p.verdict?.ok === false, verification },
      terms: topicTokens(`${p.request} ${p.files.join(' ').replace(/[/._-]/g, ' ')}`).slice(0, 30),
      dedupe: `plan:${p.id}`
    })
    // un fallo que se corrigió en la misma ejecución es una corrección reutilizable (sin afirmar la causa)
    if (p.attempts?.length && ran.length && ran.every((c) => c.ok)) {
      const failed = [...new Set(p.attempts.flatMap((a) => a.failed))].join(', ')
      out.push({
        kind: 'correction',
        title: `Fallaba ${failed}: ${request}`.slice(0, 100),
        text: `En «${request}» fallaba ${failed} y tras ${p.attempts.length} intento(s) de corrección superó las comprobaciones. Archivos: ${p.files.slice(0, 6).join(', ')}. No consta la causa${said}.`,
        project: normProject(repo.name),
        repoId: repo.id,
        taskId: p.taskId,
        convId: p.convId,
        origin: 'derived',
        confidence: p.verdict?.ok === false ? 0.3 : 0.6,
        evidence: { planId: p.id, attempts: p.attempts, checks: p.checks, files: p.files.slice(0, 30), executedFiles: p.files.slice(0, 30), questioned: p.verdict?.ok === false },
        terms: topicTokens(`${p.request} ${p.attempts.map((a) => a.error).join(' ')}`).slice(0, 30),
        dedupe: `plan-fix:${p.id}`
      })
    }
  }
  return out
}

/** Tecnología → proyecto, solo a partir de dependencias declaradas en manifiestos analizados. */
export function techLinks(repos: BrainRepo[]): LinkDraft[] {
  return repos.flatMap((r) =>
    r.deps.slice(0, 300).map((dep): LinkDraft => ({ type: 'used_in', src: `tech:${dep.name.toLowerCase()}`, dst: `project:${normProject(r.name)}`, provenance: 'verified-code', evidence: `dependencia declarada${dep.version ? ` (${dep.version})` : ''}`, confidence: 1 }))
  )
}

export interface Reuse {
  score: number
  shared: string[]
  /** Dependencias que tiene el proyecto de origen y no el de destino, y al revés. */
  onlyFrom: string[]
  onlyTo: string[]
  /** Dependencias comunes con distinta versión mayor. */
  versions: string[]
}
/** ¿Se parece un conocimiento de otro proyecto a este problema? Es una inferencia y se presenta como tal. */
export function reuseScore(item: { text: string; terms: string[]; repoId: number }, problem: string, targetRepo: number, repos: BrainRepo[]): Reuse | null {
  const words = new Set(topicTokens(problem))
  const shared = item.terms.filter((t) => words.has(t))
  const score = Math.max(topicSimilarity(problem, item.text), words.size ? shared.length / words.size : 0)
  if (shared.length < 2 || score < 0.2) return null
  const deps = (id: number): string[] => repos.find((r) => r.id === id)?.deps.map((x) => x.name) ?? []
  const a = deps(item.repoId)
  const b = deps(targetRepo)
  const known = a.length > 0 && b.length > 0
  const version = (id: number, name: string): string => {
    const x = repos.find((r) => r.id === id)?.deps.find((dep) => dep.name === name)
    return (x?.installed || x?.version || '').replace(/^[^\d]*/, '')
  }
  const versions = a.filter((x) => b.includes(x)).flatMap((x) => {
    const [from, to] = [version(item.repoId, x), version(targetRepo, x)]
    return from && to && from.split('.')[0] !== to.split('.')[0] ? [`${x} ${from} → ${to}`] : []
  }).slice(0, 4)
  return { score, versions, shared: shared.slice(0, 6), onlyFrom: known ? a.filter((x) => !b.includes(x)).slice(0, 5) : [], onlyTo: known ? b.filter((x) => !a.includes(x)).slice(0, 5) : [] }
}
