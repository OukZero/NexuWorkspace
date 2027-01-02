// Pegamento con la app (Electron, ajustes, memoria documental). La lógica vive en el resto del módulo y se prueba sin esto.
import type { PersonalContextReport, Task } from '../../../../shared/types'
import { getDb } from '../../../db'
import { modelState } from '../../memory/embedder'
import { operationalForChat, taskExcluded } from '../operational/runtime'
import { centralBrain } from '../brain/runtime'
import { query } from '../../memory/indexer'
import { personal } from '../index'
import { type PersonalContext, personalContext, toReport } from './index'
import type { ProjectIntelligence } from './project/service'

/** Último informe por conversación. Solo en memoria: no se persiste ni se envía fuera. */
const last = new Map<string, PersonalContextReport>()
export const lastReport = (convId: string): PersonalContextReport | null => last.get(convId) ?? null
export const forgetReport = (convId: string): void => void last.delete(convId)

/** Conocimiento de proyecto (Hito 2). Import dinámico: `conversations` importa este módulo y uno estático sería circular. */
async function projectIntel(): Promise<ProjectIntelligence> {
  return (await import('../conversations')).personalService().pk
}
export interface ChatScope {
  /** Conversación personal: fija el ámbito de la selección explícita. */
  convId?: string
  /** Proyectos de la conversación personal: acotan los candidatos a ellos. */
  convProjectIds?: number[]
  /** Carpeta de trabajo de la sesión (tarea: la de su rama). */
  cwd?: string
  /** Ámbito de la selección explícita; por defecto `conv:<id>` o `chat`. */
  scope?: string
}

export const personalEnabled = (): boolean => getDb().settings.personalAi === true

/** Contexto personal para un mensaje del chat; con el ajuste desactivado no abre la base ni busca nada. */
export async function personalForChat(message: string, task?: ChatTask, scope?: ChatScope): Promise<PersonalContext> {
  const base = await personalForChatBase(message, task)
  // sin Personal AI no hay recuperación de proyecto, ni aprendizaje, ni escrituras; los comandos / viajan limpios
  if (!base.enabled || !message.trim() || message.trimStart().startsWith('/')) return base
  // los datos actuales se consultan primero y aparte: no dependen de la memoria ni de lo aprendido
  return withData(withBrain(await withProject(base, message, task, scope), message, task, scope), message, scope)
}

/** Hito 8: conocimiento relacionado y novedades aplicables. Si falla no se añade nada (ni a medias). */
function withBrain(c: PersonalContext, message: string, task?: ChatTask, sc?: ChatScope): PersonalContext {
  try {
    if (taskExcluded(task)) return c
    const b = centralBrain().context(message, { taskId: task?.id, repoIds: sc?.convProjectIds })
    if (!b) return c
    return { ...c, text: c.text ? `${c.text}\n\n${b.text}` : b.text, used: [...c.used, ...b.used], estimatedTokens: c.estimatedTokens + b.estimatedTokens }
  } catch (e) {
    console.error('[personal] cerebro no disponible:', (e as Error).message)
    return c
  }
}

type ChatTask = Pick<Task, 'title' | 'project'> & Partial<Task>

/** Hito 7: si la pregunta lo pide, antepone los datos actuales de la app (consultas tipadas de solo lectura). */
function withData(c: PersonalContext, message: string, sc?: ChatScope): PersonalContext {
  try {
    const op = operationalForChat(message, sc?.scope ?? (sc?.convId ? `conv:${sc.convId}` : 'chat'))
    if (!op) return c
    return { ...c, text: c.text ? `${op.text}\n\n${c.text}` : op.text, used: [...op.used, ...c.used], estimatedTokens: c.estimatedTokens + op.estimatedTokens }
  } catch (e) {
    console.error('[personal] datos operativos no disponibles:', (e as Error).message)
    return c
  }
}

/** Añade el bloque de proyecto y aprende del mensaje. Un fallo aquí NUNCA quita lo personal ni interrumpe el chat. */
async function withProject(base: PersonalContext, message: string, task: ChatTask | undefined, sc?: ChatScope): Promise<PersonalContext> {
  try {
    const pk = await projectIntel()
    const scope = sc?.scope ?? (sc?.convId ? `conv:${sc.convId}` : 'chat')
    const p = pk.context({ message, scope, convProjectIds: sc?.convProjectIds, cwd: sc?.cwd, taskProject: task?.project })
    // aprendizaje supervisado: solo propuestas pendientes; nada se confirma aquí
    if (!taskExcluded(task)) pk.learn(message, p.project?.id ?? null, sc?.convId ?? '')
    const project = p.project
      ? { id: p.project.id, name: p.project.name, by: p.project.by, intent: p.intent, summary: p.summary, freshness: p.freshness, ms: Math.round(p.timings.totalMs * 10) / 10 }
      : undefined
    if (!p.text) return project ? { ...base, project } : base
    return { ...base, text: base.text ? `${base.text}\n\n${p.text}` : p.text, used: [...base.used, ...p.used], estimatedTokens: base.estimatedTokens + p.estimatedTokens, project }
  } catch (e) {
    console.error('[personal] conocimiento de proyecto no disponible:', (e as Error).message)
    return base
  }
}

async function personalForChatBase(message: string, task?: Pick<Task, 'title' | 'project'>): Promise<PersonalContext> {
  // la memoria es opcional: cualquier fallo (ajustes, base, modelo) deja el chat como si estuviera apagada, sin texto parcial
  try {
    return await personalContext(message, [task?.project ?? '', task?.title ?? ''].filter(Boolean), {
      enabled: personalEnabled(),
      reader: personal,
      // la búsqueda documental solo si el modelo de embeddings ya está cargado: nunca dispara una descarga desde el chat
      docs: modelState().model === 'listo' ? (q, n) => query(q, n) : undefined
    })
  } catch (e) {
    console.error('[personal] contexto no disponible:', (e as Error).message)
    return { enabled: false, text: '', used: [], estimatedTokens: 0 }
  }
}

export function remember(convId: string, c: PersonalContext): void {
  if (c.used.length) last.set(convId, toReport(c))
  else last.delete(convId)
}
