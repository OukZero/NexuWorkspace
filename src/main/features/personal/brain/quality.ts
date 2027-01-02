// Calidad del conocimiento (Hito 10): de dónde sale, qué lo respalda, qué falta y con qué choca.
// Puro y calculado al leer: no se guarda ni se rellena nada retroactivamente; lo que no consta se dice.
import type { BrainItem, BrainQuality, BrainVerification } from '../../../../shared/types'
import { clean } from '../context/context-builder'
import { topicSimilarity } from '../context/project/learning'
import { norm } from '../context/retriever'
import { taskProject } from './derive'
import type { BrainTaskData } from './derive'
import { trace } from './trace'

const DAY = 86_400_000
const OLD = 180 * DAY
const SAME_TOPIC = 0.45

export interface Run {
  ok: boolean
  ts: number
  taskId: string
  convId: string
}
export interface EvidenceIndex {
  /** Última ejecución de cada comprobación, por proyecto. */
  last: Map<string, Run>
  /** Última vez que se superó cada comprobación dentro de una tarea. */
  passed: Map<string, number>
  /** Último cambio de cada archivo, por proyecto. */
  edited: Map<string, { ts: number; taskId: string }>
  /** Planes cuyo resultado probaste: lo que dijiste manda sobre las comprobaciones. */
  verdicts?: Map<string, { ok: boolean; ts: number; convId: string }>
}

const key = (a: string, b: string): string => `${a}\n${b}`

/** Lo que pasó después importa: permite cuestionar una afirmación que en su momento era cierta. */
export function evidenceIndex(d: BrainTaskData): EvidenceIndex {
  const last = new Map<string, Run>()
  const passed = new Map<string, number>()
  const edited = new Map<string, { ts: number; taskId: string }>()
  const tasks = new Map(d.tasks.map((t) => [t.id, t]))
  for (const c of d.chats) {
    const task = tasks.get(c.taskId)
    if (!task || !c.activity?.length) continue
    const { project } = taskProject(task, d.repos)
    for (const run of trace(c.activity).checks) {
      if (run.ok === null) continue
      const k = key(project, run.command)
      if (!last.has(k) || last.get(k)!.ts < run.ts) last.set(k, { ok: run.ok, ts: run.ts, taskId: c.taskId, convId: c.convId })
      const own = key(c.taskId, run.command)
      if (run.ok && (passed.get(own) ?? 0) < run.ts) passed.set(own, run.ts)
    }
    for (const a of c.activity) {
      if (a.kind !== 'edit' || a.status !== 'ok' || !a.target) continue
      const k = key(project, a.target.replace(/\\/g, '/'))
      if ((edited.get(k)?.ts ?? 0) < a.ts) edited.set(k, { ts: a.ts, taskId: c.taskId })
    }
  }
  const verdicts = new Map((d.plans ?? []).flatMap((p) => (p.verdict ? [[p.id, { ok: p.verdict.ok, ts: p.verdict.at, convId: p.convId }] as const] : [])))
  return { last, passed, edited, verdicts }
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const checksOf = (i: BrainItem): { label: string; ok: boolean | null }[] => (Array.isArray(i.evidence.checks) ? (i.evidence.checks as { label: string; ok: boolean | null }[]).filter((c) => c && typeof c.label === 'string') : [])

/** Una comprobación que este conocimiento daba por superada y que después falló en el mismo proyecto. */
export function questionedBy(i: BrainItem, ix: EvidenceIndex): { command: string; run: Run } | null {
  const said = typeof i.evidence.planId === 'string' ? ix.verdicts?.get(i.evidence.planId) : undefined
  if (said && !said.ok) return { command: 'tu prueba del resultado', run: { ok: false, ts: said.ts, taskId: i.taskId ?? '', convId: said.convId } }
  if (!i.taskId) return null
  for (const c of checksOf(i)) {
    if (!c.ok) continue
    const mine = ix.passed.get(key(i.taskId, c.label))
    const later = ix.last.get(key(i.project, c.label))
    if (mine !== undefined && later && !later.ok && later.ts > mine) return { command: c.label, run: later }
  }
  return null
}

/** La afirmación sin el envoltorio («Decisión tuya en la tarea…»), que haría parecidas cosas que no lo son. */
export const claimOf = (i: { text: string; evidence: Record<string, unknown> }): string => text(i.evidence.quote) || i.text
const NEGATION = /\b(no|sin|nunca|descartamos|descarto|evita\w*|en vez de|en lugar de)\b/
const versions = (s: string): string[] => s.match(/\b\d+(?:\.\d+)+\b|\b(?:java|node|angular|react|python|net)\s?\d+\b/g) ?? []

/** Cómo se relacionan dos conocimientos del mismo tipo. Nunca decide cuál tiene razón. */
export function relate(a: BrainItem, b: BrainItem): BrainQuality['conflicts'][number]['relation'] | null {
  if (a.id === b.id || a.kind !== b.kind || a.kind === 'recommendation' || a.kind === 'vulnerability') return null
  if (a.supersedes === b.id) return 'reemplaza a'
  if (b.supersedes === a.id) return 'reemplazado por'
  const x = norm(claimOf(a))
  const y = norm(claimOf(b))
  if (x === y || topicSimilarity(x, y) < SAME_TOPIC) return null
  if (a.project && b.project && a.project !== b.project) return 'diferencia entre proyectos'
  const [va, vb] = [versions(x), versions(y)]
  if (va.length && vb.length && !va.some((v) => vb.includes(v))) return 'diferencia de versiones'
  if (NEGATION.test(x) !== NEGATION.test(y)) return 'contradicción posible'
  if (Math.abs(a.createdAt - b.createdAt) > 90 * DAY) return 'posible cambio en el tiempo'
  return 'contradicción posible'
}

function provenance(i: BrainItem): BrainQuality['provenance'] {
  const e = i.evidence
  const imported = e.imported as { package?: string } | undefined
  const source = e.source as { name?: string; url?: string } | undefined
  const task = text(e.taskTitle)
  const where = imported
    ? `importado del paquete «${imported.package ?? 'sin nombre'}»`
    : source?.url
      ? `${source.name ?? 'fuente externa'}: ${source.url}`
      : text(e.conversationTitle)
        ? `conversación del asistente «${text(e.conversationTitle)}»`
        : e.planId
          ? 'plan autorizado y aplicado'
          : i.taskId
            ? `tarea${task ? ` «${task}»` : ''}`
            : ''
  const how = text(e.detection)
  let origin = 'desconocido'
  if (imported) origin = 'otra instalación de Nexu'
  else if (source?.url) origin = 'fuente externa'
  else if (how === 'frase tuya en el chat' || e.author === 'usuario') origin = 'lo escribiste tú'
  else if (how === 'aceptación de una propuesta') origin = 'propuesta de la IA que aceptaste con una respuesta corta'
  else if (e.author === 'asistente') origin = 'propuesta de la IA, sin aceptación registrada'
  else if (how === 'resumen de la sesión') origin = 'resumen escrito por la IA'
  else if (where && i.origin === 'model') origin = 'resumen escrito por la IA'
  else if (where) origin = 'deducido de tu actividad'
  return { origin, where: where || 'no consta', at: i.createdAt, complete: origin !== 'desconocido' && !!where }
}

function verification(i: BrainItem, ix: EvidenceIndex, sameTask: BrainItem[]): { state: BrainVerification; note: string } {
  if (i.kind === 'recommendation' || i.kind === 'vulnerability') return { state: 'no-aplica', note: 'Es un aviso externo: la compatibilidad con tu proyecto no se ha comprobado.' }
  const bad = questionedBy(i, ix)
  if (bad) return { state: 'cuestionado', note: `«${bad.command}» falló después en este proyecto (${new Date(bad.run.ts).toISOString().slice(0, 10)}).` }
  // una decisión no se prueba: solo consta si en su tarea hubo cambios
  if (i.kind === 'decision') {
    const done = sameTask.some((s) => s.kind === 'solution' && strings(s.evidence.executedFiles).length)
    return done ? { state: 'ejecutado', note: 'En su tarea hubo cambios; no consta que se haya comprobado esta decisión.' } : { state: 'sin-evidencia', note: 'No consta que se haya implementado.' }
  }
  const imported = !!i.evidence.imported
  const checks = checksOf(i)
  const stage = text(i.evidence.stage)
  // lo confirmado no se reescribe, pero si después probaste el resultado, cuenta al leerlo
  const verdict = typeof i.evidence.planId === 'string' ? ix.verdicts?.get(i.evidence.planId) : undefined
  if (verdict?.ok) return { state: 'verificado', note: 'Lo probaste y dijiste que funciona.' }
  if (checks.some((c) => c.ok === false) || stage === 'failing') return { state: 'fallo', note: 'La última comprobación registrada falló.' }
  const passed = checks.filter((c) => c.ok).map((c) => c.label)
  const tested = stage === 'tested' || stage === 'verified'
  if (imported && passed.length) return { state: 'comprobado', note: `En el origen constaba superado: ${passed.join(', ')}. Aquí no se ha ejecutado.` }
  // «verificado» exige pruebas superadas y que tú dijeras que funciona; un código de salida 0 solo no basta
  if (tested && text(i.evidence.userConfirmation)) return { state: 'verificado', note: `Pruebas superadas (${passed.join(', ')}) y dijiste que funciona.` }
  if (tested) return { state: 'pruebas', note: `Superado: ${passed.join(', ')}. No consta qué comportamiento validan.` }
  if (passed.length) return { state: 'comprobado', note: `Superado: ${passed.join(', ')}; no son pruebas.` }
  if (stage === 'executed' || strings(i.evidence.executedFiles).length) return { state: 'ejecutado', note: 'Hubo cambios, sin comprobaciones con resultado.' }
  return { state: 'sin-evidencia', note: 'No hay ejecución ni comprobación registradas.' }
}

function missing(i: BrainItem, v: BrainVerification, peers: BrainItem[]): BrainQuality['missing'] {
  const e = i.evidence
  const out: BrainQuality['missing'] = []
  const need = (what: string, why: string): void => void out.push({ what, why })
  if (i.kind === 'solution') {
    if (!e.planId && !text(e.problem)) need('Descripción del problema', 'sin ella es difícil saber si otro caso es el mismo')
    if (!strings(e.files).length) need('Archivos afectados', 'no se sabe qué se cambió')
    if (v === 'sin-evidencia' || v === 'ejecutado') need('Pruebas', 'no puede considerarse verificada')
    if (!text(e.userConfirmation) && v !== 'verificado') need('Resultado confirmado', 'no consta que resolviera el problema')
    if (strings(e.limitations).length) need('Trabajo pendiente', strings(e.limitations).slice(0, 2).join('; '))
  } else if (i.kind === 'decision') {
    if (!text(e.reason) && !text(e.userReason)) need('Motivo', 'sin él no se sabe cuándo deja de tener sentido')
    const dropped = peers.some((p) => p.taskId === i.taskId && strings(p.evidence.discarded).length)
    if (!dropped && !norm(claimOf(i)).match(NEGATION)) need('Alternativas consideradas', 'no constan')
    if (v === 'sin-evidencia') need('Implementación', 'es una intención hasta que haya cambios')
  } else if (i.kind === 'correction') {
    need('Causa', 'se sabe qué archivos cambiaron, no por qué fallaba')
  } else {
    if (!text(e.installed) && !text(e.declared)) need('Versión actual', 'no se puede saber si te afecta')
    if (i.kind === 'recommendation' && !text(e.latest)) need('Versión recomendada', 'no hay destino concreto')
    need('Compatibilidad con el proyecto', 'no se ha comprobado: investiga antes de aplicar')
    if (i.kind === 'recommendation' && !peers.some((p) => p.kind === 'vulnerability' && p.repoId === i.repoId && p.evidence.tech === e.tech)) need('Vulnerabilidades', 'no consta una consulta que afecte a esta dependencia')
  }
  return out
}

export interface AssessContext {
  /** Conocimiento visible y vigente o pendiente con el que comparar. */
  peers: BrainItem[]
  index: EvidenceIndex
  now: number
  /** La tarea o conversación de origen sigue existiendo. */
  sourceExists?: boolean
}

export function assess(i: BrainItem, c: AssessContext): BrainQuality {
  const from = provenance(i)
  const sameTask = i.taskId ? c.peers.filter((p) => p.taskId === i.taskId && p.id !== i.id) : []
  const v = verification(i, c.index, sameTask)
  const live = c.peers.filter((p) => (p.status === 'confirmed' || p.status === 'pending') && (p.status === 'confirmed' || i.status === 'confirmed'))
  const conflicts = live.flatMap((p) => {
    const relation = relate(i, p)
    return relation ? [{ id: p.id, relation, text: clean(claimOf(p), 160) }] : []
  }).slice(0, 4)
  const contradicted = conflicts.some((x) => x.relation === 'contradicción posible')

  const stamp = Number(i.evidence.decidedAt) || i.updatedAt
  const touched = strings(i.evidence.executedFiles).filter((f) => {
    const x = c.index.edited.get(key(i.project, f))
    return !!x && x.taskId !== i.taskId && x.ts > i.createdAt
  })
  const replaced = conflicts.find((x) => x.relation === 'reemplazado por')
  const freshness: BrainQuality['freshness'] =
    i.status === 'obsolete' || replaced
      ? { state: 'obsoleto', why: replaced ? 'Lo reemplazaste por otro conocimiento.' : 'Está marcado como obsoleto o su fuente cambió.' }
      : v.state === 'cuestionado' || v.state === 'fallo'
        ? { state: 'revisar', why: 'Una comprobación posterior no lo respalda.' }
        : touched.length
          ? { state: 'revisar', why: `Después se cambió: ${touched.slice(0, 3).join(', ')}.` }
          : c.now - stamp > OLD
            ? { state: 'revisar', why: `Lleva ${Math.round((c.now - stamp) / DAY)} días sin revisarse.` }
            : c.sourceExists === false
              ? { state: 'revisar', why: 'La fuente de origen ya no existe.' }
              : { state: 'vigente', why: '' }

  const confirmed = i.status === 'confirmed'
  const mine = from.origin === 'lo escribiste tú'
  const proven = v.state === 'verificado' || v.state === 'pruebas'
  const nature: BrainQuality['nature'] =
    i.kind === 'recommendation' || i.kind === 'vulnerability'
      ? 'recomendación externa'
      : confirmed
        ? i.kind === 'decision' ? 'decisión confirmada' : 'confirmado por ti'
        : mine ? 'dicho por ti, sin confirmar' : from.origin.startsWith('propuesta') ? 'propuesta' : from.origin === 'desconocido' ? 'procedencia desconocida' : 'inferencia'

  const reasons: string[] = []
  let level = 0
  if (confirmed) (level += 2), reasons.push('lo confirmaste')
  else if (mine) level++, reasons.push('son tus palabras, sin confirmar')
  else reasons.push('no lo has confirmado')
  if (proven) level++, reasons.push('tiene pruebas superadas')
  else if (v.state === 'sin-evidencia') reasons.push('no hay evidencia de ejecución')
  if (contradicted) level -= 2, reasons.push('hay un registro que lo contradice')
  if (v.state === 'cuestionado' || v.state === 'fallo') level -= 2, reasons.push('una comprobación lo cuestiona')
  if (freshness.state !== 'vigente') level--, reasons.push('puede estar desactualizado')
  // sin procedencia no hay puntuación que valga
  const confidence: BrainQuality['confidence'] = !from.complete ? 'sin determinar' : level >= 3 ? 'alta' : level >= 1 ? 'media' : 'baja'
  if (!from.complete) reasons.unshift('no consta de dónde salió')

  const lacks = missing(i, v.state, c.peers)
  const reuse =
    freshness.state === 'obsoleto'
      ? 'No reutilizar: está reemplazado u obsoleto.'
      : !confirmed || contradicted || v.state === 'cuestionado' || v.state === 'fallo'
        ? 'Solo como pista: compruébalo antes.'
        : i.project
          ? `Aplicable en ${i.project}; en otro proyecto, adaptar y validar.`
          : 'Regla general confirmada por ti.'
  return { nature, provenance: from, verification: v.state, verificationNote: v.note, confidence, reasons, missing: lacks, conflicts, freshness, reuse }
}
