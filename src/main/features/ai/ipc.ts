import { api } from '../../api'
import { commit, getDb } from '../../db'
import { pad } from '../../../shared/util'
import { NO_COPILOT, autoAiAllowed, claudeOnly } from '../../../shared/provider'
import * as checks from '../dev/checks'
import * as iso from '../dev/isolation'
import { planAssistant, readAndAnswer } from './assistant'
import { askArch, deleteArch, listArch, saveArch } from './architecture'
import * as attachments from './attachments'
import { deleteDiagram, diagramChat, exportDiagram, listDiagrams, saveDiagram } from './diagrams'
import * as chat from './chat'
import { checkCopilot } from './copilot'
import { openCopilotLogin } from '../dev/launch'
import { listLearning, openLesson, setLessonDone } from './learning'
import { buildContext, expandVars, repoDirOf, taskById as findTask, withContext } from './context'
import { addStyleRef, deleteMockup, exportMockup, getStyle, listMockups, removeStyleRef, revealMockups, saveStyle } from './mockups'
import { personalForChat, remember as rememberReport } from '../personal/context/runtime'
import { restrictedPreflight } from '../personal/conversations'
import { MODE_NOTE } from '../personal/conversations/directEdit'
import { personalEnabled } from '../personal/context/runtime'
import * as sessions from './sessions'
import * as skills from './skills'
import { summarizeConversation } from './summary'
import { refreshLimits } from './usage'

const stamp = (): string => {
  const d = new Date()
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const summarizing = new Set<string>()

/** Envío a una conversación de tarea con su contexto y memoria. `opts` lo usa Nexu para «Preguntar» (solo lectura). */
export async function sendTaskMessage(convId: string, rawText: string, files?: Parameters<typeof chat.send>[2], ctx?: Parameters<typeof buildContext>[1], opts: { readOnly?: boolean; edit?: boolean; mode?: 'ask' | 'edit'; note?: string } = {}): Promise<void> {
  const c = getDb().chats[convId]
  // «Editar» necesita que el CLI confine sus herramientas: sin eso no se lanza (falla cerrado)
  if (opts.edit) {
    const pf = await restrictedPreflight()
    if (!pf.ok) throw new Error(pf.reason)
  }
  // los comandos / (p. ej. /compact) viajan sin contexto; las variables de plantilla se rellenan con los datos de la tarea
  if (c && !rawText.trimStart().startsWith('/')) {
    const task = findTask(c.taskId)
    const text = await expandVars(task, rawText)
    const preview = ctx?.kinds.length ? await buildContext(task, ctx) : null
    // memoria personal (opcional, desactivada por defecto): va delante como datos; con el ajuste apagado no hace nada
    const mem = await personalForChat(text, task, { scope: `chat:${convId}`, convId, cwd: task?.branchDir || task?.folder || undefined })
    rememberReport(convId, mem)
    if (preview?.text || mem.text || text !== rawText || opts.readOnly || opts.note) {
      const plain = preview ? withContext(preview, text) : text
      // el registro de planes de la conversación viaja con el mensaje (son datos)
      const body = opts.note ? `${opts.note}\n\n${plain}` : plain
      const data = mem.used.filter((u) => u.kind === 'operational')
      const recalled = mem.used.length - data.length
      const labels = [...(preview?.labels ?? []), ...data.map((u) => `Datos de Nexu · ${u.label}`), ...(recalled ? [`Memoria personal (${recalled})`] : []), ...(mem.project && mem.used.some((u) => u.kind === 'project') ? [`Proyecto: ${mem.project.name}`] : [])]
      chat.send(convId, text, files, { model: mem.text ? `${mem.text}\n\n${body}` : body, labels, readOnly: opts.readOnly, edit: opts.edit, mode: opts.mode })
      return
    }
  }
  chat.send(convId, rawText, files, opts.readOnly || opts.edit ? { model: rawText, labels: [], readOnly: opts.readOnly, edit: opts.edit, mode: opts.mode } : undefined)
}

/**
 * Con Nexu unificado el selector de la conversación manda también en las superficies que no lo muestran (chat acoplado, mini):
 * sin «Editar» elegido no se escribe, y «Editar» significa lo mismo que en el chat (archivos, sin ejecutar nada).
 */
function selectorMode(convId: string, text: string): { readOnly?: boolean; edit?: boolean; mode?: 'ask' | 'edit'; note?: string } {
  const c = getDb().chats[convId]
  if (!c || c.kind || !personalEnabled() || text.trimStart().startsWith('/') || c.mode === 'plan') return {}
  return c.mode === 'agent' ? { edit: true, mode: 'edit', note: MODE_NOTE.edit } : { readOnly: true, mode: 'ask', note: MODE_NOTE.ask }
}

/** Chat con la IA, contexto, notas de sesión, diseño (mockups), adjuntos, asistente, skills y uso. */
export function registerAiIpc(): void {
  api('copilot:status', () => checkCopilot(getDb().settings.copilotCmd.trim() || 'copilot'))
  api('copilot:login', () => openCopilotLogin())
  api('assistant:plan', (text) => planAssistant(text))
  api('assistant:read', (url, question) => readAndAnswer(url, question))

  // las conversaciones se identifican por su propio id (una tarea puede tener varias)
  api('chat:new', (taskId, kind) => chat.createConversation(taskId, kind))

  // ---------- pestaña Diseño ----------
  api('mockup:list', (taskId) => listMockups(taskId))
  api('mockup:delete', (taskId, name) => deleteMockup(taskId, name))
  api('mockup:export', (taskId, name, format, width) => exportMockup(taskId, name, format, width))
  api('design:style-get', () => getStyle())
  api('design:style-save', (p) => saveStyle(p))
  api('design:style-add', (name, data) => addStyleRef(name, data))
  api('design:style-remove', (name) => removeStyleRef(name))
  api('diagram:list', () => listDiagrams())
  api('diagram:save', (p) => saveDiagram(p))
  api('diagram:delete', (id) => deleteDiagram(id))
  api('diagram:chat', (id, taskId) => diagramChat(id, taskId))
  api('diagram:export', (name, format, content) => exportDiagram(name, format, content))
  api('arch:list', () => listArch())
  api('arch:save', (p) => saveArch(p))
  api('arch:delete', (id) => deleteArch(id))
  api('arch:ask', (id, step, text) => askArch(id, step, text))
  api('learn:list', () => listLearning())
  api('learn:open', (id, force) => openLesson(id, force))
  api('learn:done', (id, done) => setLessonDone(id, done))
  api('mockup:reveal', (taskId) => revealMockups(taskId))
  api('attach:pick', (convId) => attachments.pick(convId))
  api('attach:save', (convId, name, data) => attachments.saveBytes(convId, name, data))
  api('attach:preview', (p) => attachments.preview(p))
  api('chat:send', async (convId, rawText, files, ctx): Promise<true> => {
    await sendTaskMessage(convId, rawText, files, ctx, selectorMode(convId, String(rawText ?? '')))
    return true // aceptado (el renderer restaura el input si la llamada falla)
  })
  api('chat:context', async (taskId, kinds) => buildContext(findTask(taskId), { kinds }))
  api('session:note', (convId) => sessions.createNote(convId))
  api('session:delete', (taskId, noteId) => sessions.deleteNote(taskId, noteId))
  api('session:toSubtask', (taskId, text) => sessions.pendingToSubtask(taskId, text))
  api('chat:cancel', (convId) => chat.cancel(convId))
  api('chat:permit', (convId, id, choice) => chat.permit(convId, id, choice))
  api('chat:config', (convId, cfg) => chat.configure(convId, cfg))
  api('chat:reset', (convId) => chat.reset(convId))
  api('chat:worktree', async (convId, op) => {
    const c = getDb().chats[convId]
    if (!c) throw new Error('Conversación no encontrada')
    if (c.running) throw new Error('Espera a que termine la respuesta.')
    if (op === 'create') {
      if (c.worktree) throw new Error('Esta conversación ya trabaja en una copia aislada.')
      // las sesiones de Claude van ligadas a la carpeta donde empezaron: cambiarla a medias las pierde
      if (c.sessionId) throw new Error('Solo se puede aislar una conversación nueva (aún sin mensajes). Crea otra conversación con «＋».')
      const task = findTask(c.taskId)
      const dir = await repoDirOf(task)
      if (!dir) throw new Error('La tarea no tiene un repositorio de Git.')
      c.worktree = await iso.createWorktree(dir, convId, task.branch || task.title)
      commit()
      return `Copia aislada creada en la rama «${c.worktree.branch}».`
    }
    if (!c.worktree) throw new Error('Esta conversación no usa una copia aislada.')
    if (op === 'merge') return iso.mergeWorktree(c.worktree)
    await iso.removeWorktree(c.worktree)
    const branch = c.worktree.branch
    delete c.worktree
    commit()
    return `Copia eliminada. La rama «${branch}» se conserva en el repositorio.`
  })
  api('chat:worktreeInfo', async (convId) => {
    const wt = getDb().chats[convId]?.worktree
    return wt ? { ...wt, ...(await iso.worktreeInfo(wt)) } : null
  })
  api('chat:restore', async (convId, cpId) => {
    const c = getDb().chats[convId]
    if (!c) throw new Error('Conversación no encontrada')
    if (c.running) throw new Error('Espera a que termine la respuesta (o cancélala) antes de volver atrás.')
    const cp = c.checkpoints?.find((x) => x.id === cpId)
    if (!cp) throw new Error('Ese punto de restauración ya no existe.')
    const task = findTask(c.taskId)
    const dir = c.worktree?.dir ?? (await checks.checkDir(task))
    const msg = await iso.restoreCheckpoint(convId, c, dir, cp)
    c.messages.push({ role: 'system', text: msg, ts: Date.now() })
    commit()
    return msg
  })
  api('chat:close', (convId) => {
    const c = getDb().chats[convId]
    if (!c) return
    c.closed = true
    commit()
    // nota de sesión automática (en segundo plano: cerrar la pestaña no espera a la IA)
    if (getDb().settings.autoSessionNotes !== false && autoAiAllowed(getDb().settings) && !c.running && c.kind !== 'design' && c.kind !== 'diagram' && sessions.hasNewWork(c)) void sessions.createNote(convId).catch(() => undefined)
  })
  api('chat:reopen', (convId) => {
    const c = getDb().chats[convId]
    if (!c) return
    c.closed = false
    commit()
  })

  // Resume la conversación (solo lo nuevo desde el último resumen) y lo agrega a "Lo realizado" de la tarea
  api('chat:summarize', async (convId) => {
    const db = getDb()
    const c = db.chats[convId]
    if (!c) throw new Error('No hay conversación para resumir.')
    const t = findTask(c.taskId)
    if (c.running) throw new Error('Espera a que Claude termine de responder.')
    if (summarizing.has(convId)) throw new Error('Ya se está generando el resumen.')
    const from = c.summarizedCount || 0
    const upto = c.messages.length
    const msgs = c.messages.slice(from).filter((m) => m.role === 'user' || m.role === 'assistant')
    if (!msgs.length) throw new Error('No hay mensajes nuevos desde el último resumen.')
    const since = c.messages[from]?.ts || 0
    const files = [...new Set(c.activity.filter((a) => a.kind === 'edit' && a.status !== 'error' && a.ts >= since).map((a) => a.target))]
    summarizing.add(convId)
    try {
      const r = await summarizeConversation({ messages: msgs, files, claudeCmd: db.settings.claudeCmd })
      const task = db.tasks.find((x) => x.id === t.id)
      if (!task) throw new Error('La tarea ya no existe.')
      const block = `[${stamp()}]\n${r.text}`
      task.workDone = task.workDone ? `${task.workDone.trimEnd()}\n\n${block}` : block
      c.summarizedCount = upto // si el chat se reinició mientras tanto, c es un objeto descartado y no afecta
      commit()
      return r
    } finally {
      summarizing.delete(convId)
    }
  })

  api('skills:list', () => skills.listSkills())
  api('skills:install', (n) => (claudeOnly(getDb().settings), skills.installSkill(n)))
  api('skills:remove', (n) => skills.removeSkill(n))
  api('skills:installRecommended', () => (claudeOnly(getDb().settings), skills.installRecommended()))
  api('usage:refresh', async (): Promise<true> => {
    // el sondeo de límites habla con Claude Code: con Copilot no existe
    if (!autoAiAllowed(getDb().settings)) throw new Error(NO_COPILOT)
    await refreshLimits()
    return true
  })
}
