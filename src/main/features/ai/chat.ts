// Conversaciones con Claude: cada una ejecuta `claude -p` (stream-json) en la carpeta de su tarea y reanuda su propia sesión.
import { trackChild } from '../../lifecycle'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { BrowserWindow, app } from 'electron'
import { ChildProcess, spawn } from 'child_process'
import { attachRoot, trusted as trustedAttachments } from './attachments'
import { designInstructions, mockupsDir, stageAssets, styleDir } from './mockups'
import type { Activity, Attachment, Chat, ChatMessage, ChatMode, ChatUsage, Hunk, LimitWindow, PermissionChoice, PermissionRequest, Provider, Task } from '../../../shared/types'
import { clip } from '../../../shared/util'
import { profilesOf } from '../../../shared/templates'
import { buildInvocation, readUsage, type CopilotEvent, type CopilotUsage } from './copilot'
import { geminiArgs, parseGeminiLine } from './gemini'
import { randomUUID } from 'crypto'
import { broadcast, commit, getDb, push } from '../../db'
import { childEnv } from '../../childEnv'
import { copilotDirs, effectiveTask, groupAccess, groupNote } from '../tasks/groups'
import { allowForever, claudeAllow, claudeDeny, copilotAllow, copilotDeny, isAllowed, ruleFor } from '../../permissions'
import { notify } from '../../notify'
import { takeCheckpoint } from '../dev/isolation'
import { ensureTimer } from '../time/timer'
import { emit, getMain, showWin } from '../../windows'
import { diagramNote } from './diagrams'
import { tasksRepo } from '../../data/repos'
import { RESTRICTION_FLAGS, READ_TOOLS } from '../personal/conversations/engine'
import { EDIT_BLOCKED, type EditSession, WRITE_TOOLS, createEditSession } from '../personal/conversations/directEdit'
import { sensitiveFileDeny, whyForbidden, getGuardEnv } from '../personal/conversations/guard'
import { taskFolders } from '../tasks/groups'

const MAX_ACTIVITY = 300
const HUNK_MAX = 4000
const MAX_USAGE_RECORDS = 5000
const DEFAULT_WINDOW = 200_000

// errores de sesión de Claude Code (login vencido, sin autenticar, token inválido)
const AUTH_RE = /authenticat|auth login|setup-token|OAUTH_TOKEN|not logged in|please run \/?login|invalid api key|credentials/i
const sysMsg = (text: string): ChatMessage => ({
  role: 'system',
  text: clip(text, 500),
  ts: Date.now(),
  ...(AUTH_RE.test(text) ? { action: 'login' as const } : {})
})

const procs = new Map<string, ChildProcess>() // id de conversación -> proceso
const asking = new Map<string, Map<string, Record<string, unknown>>>() // id de conversación -> (id de solicitud -> entrada de la herramienta)
const editing = new Map<string, EditSession>() // turnos de Nexu «Editar» en curso

// ---------- permisos interactivos (control_request de Claude Code) ----------
interface ControlEvent {
  type?: string
  request_id?: string
  request?: { subtype?: string; tool_name?: string; input?: Record<string, unknown>; description?: string }
}

const reply = (child: ChildProcess, requestId: string, response: Record<string, unknown>, error?: string): void => {
  const body = error ? { subtype: 'error', request_id: requestId, error } : { subtype: 'success', request_id: requestId, response }
  child.stdin?.write(JSON.stringify({ type: 'control_response', response: body }) + '\n')
}

/** Resumen corto de lo que la herramienta quiere hacer (comando, archivo, URL…). */
function targetOf(tool: string, input: Record<string, unknown>): string {
  const s = (k: string): string | undefined => (typeof input[k] === 'string' ? (input[k] as string) : undefined)
  return clip(s('command') ?? s('file_path') ?? s('notebook_path') ?? s('url') ?? s('query') ?? s('pattern') ?? (Object.keys(input).length ? JSON.stringify(input) : tool), 400)
}

function onControl(convId: string, child: ChildProcess, ev: ControlEvent): void {
  const chat = chatOf(convId)
  const id = ev.request_id
  if (!id) return
  if (ev.type === 'control_cancel_request') {
    asking.get(convId)?.delete(id)
    chat.pending = chat.pending?.filter((p) => p.id !== id)
    push()
    return
  }
  const r = ev.request
  if (r?.subtype !== 'can_use_tool' || !r.tool_name) return reply(child, id, {}, 'Solicitud no soportada por Nexu')
  const tool = r.tool_name
  const input = r.input ?? {}
  // preguntas al usuario y planes necesitan una interfaz propia que el chat no tiene: Claude debe preguntar en texto
  if (tool === 'AskUserQuestion' || tool === 'ExitPlanMode') {
    return reply(child, id, { behavior: 'deny', message: 'Esta herramienta no está disponible en este chat. Haz la pregunta o presenta el plan como texto normal.' })
  }
  const edit = editing.get(convId)
  if (edit) {
    // «Editar»: la app decide cada escritura; solo se pregunta al reemplazar entero un archivo que ya existe
    const v = edit.decide(tool, input)
    if (v.kind === 'deny') return reply(child, id, { behavior: 'deny', message: v.reason })
    if (v.kind === 'allow') return allowWrite(edit, child, id, v, input)
  }
  const command = tool === 'Bash' && typeof input['command'] === 'string' ? (input['command'] as string) : undefined
  // ya permitido en Ajustes (p. ej. con «Permitir siempre» durante esta misma respuesta)
  if (command !== undefined && isAllowed(command)) return reply(child, id, { behavior: 'allow', updatedInput: input })

  const rule = command !== undefined ? ruleFor(command) : undefined
  const pending = (chat.pending ??= [])
  const why = edit ? 'Reemplaza por completo un archivo que ya existe (se guarda una copia).' : r.description
  pending.push({ id, tool, target: targetOf(tool, input), ...(why ? { description: clip(why, 300) } : {}), ...(rule ? { rule } : {}), ts: Date.now() })
  let m = asking.get(convId)
  if (!m) asking.set(convId, (m = new Map()))
  m.set(id, input)
  push()
  const unfocused = !BrowserWindow.getAllWindows().some((w) => w.isFocused())
  notify({ kind: 'permission', title: 'Claude pide permiso', body: clip(targetOf(tool, input), 140), goto: `chat:${convId}`, os: unfocused, flash: unfocused, tg: false })
  const req = pending[pending.length - 1]
  permissionListener?.(convId, req, tasksRepo.find(chat.taskId)?.title ?? 'Tarea')
}

function allowWrite(edit: EditSession, child: ChildProcess, id: string, v: ReturnType<EditSession['decide']>, input: Record<string, unknown>): void {
  try {
    edit.allow(v)
  } catch (e) {
    const message = `No se pudo guardar la copia previa de «${v.file}»: no se modifica (${e instanceof Error ? e.message : e}).`
    edit.reject(v, message)
    return reply(child, id, { behavior: 'deny', message })
  }
  reply(child, id, { behavior: 'allow', updatedInput: input })
}

type PermissionListener = (convId: string, req: PermissionRequest, taskTitle: string) => void
let permissionListener: PermissionListener | null = null
/** Un canal externo (Telegram) se suscribe aquí: así el chat no depende de él. */
export function onPermissionRequest(fn: PermissionListener | null): void {
  permissionListener = fn
}

/** Respuesta del usuario a una solicitud de permiso. «always» agrega el comando a la lista permitida de Ajustes. */
export function permit(convId: string, id: string, choice: PermissionChoice): void {
  const child = procs.get(convId)
  const input = asking.get(convId)?.get(id)
  const chat = chatOf(convId)
  const req = chat.pending?.find((p) => p.id === id)
  if (!child || !input || !req) throw new Error('Esta solicitud ya no está pendiente.')
  asking.get(convId)?.delete(id)
  chat.pending = chat.pending?.filter((p) => p.id !== id)
  const edit = editing.get(convId)
  if (choice === 'deny') {
    if (edit && WRITE_TOOLS.includes(req.tool)) edit.reject(edit.decide(req.tool, input), `No autorizaste reemplazar «${req.target}».`)
    reply(child, id, { behavior: 'deny', message: 'El usuario rechazó esta acción. No la reintentes; pregunta cómo continuar.' })
  } else if (edit) {
    // se decide otra vez: el archivo o el permiso pudieron cambiar mientras esperaba
    const v = edit.decide(req.tool, input)
    if (v.kind === 'deny') reply(child, id, { behavior: 'deny', message: v.reason })
    else allowWrite(edit, child, id, v, input)
  } else {
    if (choice === 'always' && req.rule) allowForever(req.rule)
    reply(child, id, { behavior: 'allow', updatedInput: input })
  }
  commit()
}

// ---------- límites de la cuenta ----------
const alerted = new Map<string, number>() // ventana + reinicio -> nivel ya avisado (80 o 95)

/** Avisa al cruzar el 80 % y el 95 % de la sesión de 5 h o de la semana (una vez por ventana). */
function limitAlerts(): void {
  const db = getDb()
  if (db.settings.limitAlerts === false || !db.limits) return
  const cheap = db.settings.cheapAt ?? 0
  const wins: Array<[string, string, LimitWindow | undefined]> = [
    ['5h', 'la sesión de 5 horas', db.limits.fiveHour],
    ['7d', 'la semana', db.limits.sevenDay]
  ]
  for (const [key, label, w] of wins) {
    if (!w) continue
    const pct = Math.round(w.utilization * 100)
    const level = pct >= 95 ? 95 : pct >= 80 ? 80 : 0
    const k = `${key}:${w.resetsAt}`
    if (level <= (alerted.get(k) ?? 0)) continue
    alerted.set(k, level)
    const when = new Date(w.resetsAt * 1000).toLocaleString('es', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
    const tip = cheap > 0 ? `Desde el ${cheap} % las respuestas usan el modelo más barato.` : 'Puedes pasar al modelo más barato desde el chat, o activarlo solo en Ajustes.'
    notify({ kind: 'attention', title: `Vas en ${pct} % de ${label}`, body: `Se reinicia ${when}. ${tip}`, os: true })
  }
}

/** Mayor % de uso de la cuenta entre las ventanas que aún no se reinician. */
export function accountUsagePct(): number {
  const l = getDb().limits
  const now = Date.now() / 1000
  return Math.round(Math.max(0, ...[l?.fiveHour, l?.sevenDay].filter((w): w is LimitWindow => !!w && w.resetsAt > now).map((w) => w.utilization)) * 100)
}

/** Modelo más barato disponible para el proveedor ('' si no se puede determinar). */
export function cheapestModel(provider: Provider): string {
  if (provider === 'claude') return 'haiku'
  const list = getDb().settings.copilotModels.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return list.find((m) => /mini|haiku|flash|nano/i.test(m)) ?? ''
}

/** Modelo de Anthropic que ofrece Copilot, usado por defecto en Diseño (se puede cambiar en el selector del chat). */
const DESIGN_COPILOT_MODEL = 'claude-sonnet-5.5'

const newChat = (taskId: string, title?: string): Chat => ({ taskId, createdAt: Date.now(), title, sessionId: null, messages: [], activity: [], running: false })

/** Instrucciones extra solo para las conversaciones de la ventana Diagramas. */
const dNote = (chat: Chat, convId: string): string => (chat.kind === 'diagram' ? diagramNote(convId) : '')

function chatOf(convId: string): Chat {
  const c = getDb().chats[convId]
  if (!c) throw new Error('Conversación no encontrada')
  return c
}

/** Carpeta de trabajo de las tareas sin carpeta propia: vive en los datos de la app, no en un proyecto. */
function scratchDir(): string {
  const dir = path.join(app.getPath('userData'), 'espacio-sin-carpeta')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** Crea una conversación nueva (vacía) para la tarea y devuelve su id. */
export function createConversation(taskId: string, kind?: 'design' | 'review' | 'diagram'): string {
  const db = getDb()
  if (!db.tasks.some((t) => t.id === taskId)) throw new Error('Tarea no encontrada')
  const n = Object.values(db.chats).filter((c) => c.taskId === taskId && (!c.kind || c.kind === 'review')).length + 1
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
  // Diseño funciona con Claude o con Copilot (usando sus modelos de Anthropic), no con Gemini; el modelo de Claude («haiku», «sonnet»…) no sirve a Copilot ni a Gemini
  const provider = kind === 'design' ? (db.settings.defaultProvider === 'copilot' ? 'copilot' : undefined) : db.settings.defaultProvider
  const model = kind === 'design' && provider === 'copilot' ? DESIGN_COPILOT_MODEL : provider && provider !== 'claude' ? undefined : db.settings.defaultChatModel?.trim()
  db.chats[id] = {
    ...newChat(taskId, kind === 'design' ? 'Diseño' : kind === 'review' ? 'Revisión' : kind === 'diagram' ? 'Diagrama' : `Conversación ${n}`),
    ...(kind ? { kind } : {}),
    ...(model && kind !== 'review' ? { model } : {}),
    ...(provider && provider !== 'claude' ? { provider } : {})
  }
  commit()
  return id
}

type Described = Pick<Activity, 'kind' | 'label' | 'target'> & { hunks?: Hunk[] }

interface ToolBlock {
  name: string
  input?: Record<string, unknown>
}

function describe(block: ToolBlock, folder: string): Described {
  const i = (block.input ?? {}) as Record<string, string | undefined> & { edits?: Array<{ old_string?: string; new_string?: string }> }
  const rel = (p?: string): string => {
    if (!p) return ''
    const r = path.relative(folder, p)
    return r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p
  }
  // fragmentos antes/después para poder ver qué cambió (recortados para no inflar data.json)
  const hunk = (o: string | null | undefined, n: string | undefined): Hunk => ({ old: o == null ? null : clip(o, HUNK_MAX), new: clip(n, HUNK_MAX) })
  switch (block.name) {
    case 'Edit':
      return { kind: 'edit', label: 'Editó', target: rel(i.file_path), hunks: [hunk(i.old_string, i.new_string)] }
    case 'MultiEdit':
      return { kind: 'edit', label: 'Editó', target: rel(i.file_path), hunks: (i.edits ?? []).slice(0, 30).map((e) => hunk(e.old_string, e.new_string)) }
    case 'Write':
      return { kind: 'edit', label: 'Escribió', target: rel(i.file_path), hunks: [hunk(null, i.content)] }
    case 'NotebookEdit':
      return { kind: 'edit', label: 'Editó', target: rel(i.notebook_path), hunks: [hunk(null, i.new_source)] }
    case 'Read':
      return { kind: 'read', label: 'Leyó', target: rel(i.file_path) }
    case 'Bash':
      return { kind: 'run', label: 'Ejecutó', target: clip(i.command, 160) }
    case 'Grep':
      return { kind: 'search', label: 'Buscó', target: clip(i.pattern, 100) }
    case 'Glob':
      return { kind: 'search', label: 'Listó', target: clip(i.pattern, 100) }
    case 'WebFetch':
      return { kind: 'other', label: 'Abrió', target: clip(i.url, 120) }
    case 'WebSearch':
      return { kind: 'other', label: 'Buscó en la web', target: clip(i.query, 100) }
    default:
      return { kind: 'other', label: block.name, target: '' }
  }
}

interface RawUsage {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

interface ModelUsage {
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
  costUSD?: number
  contextWindow?: number
}

export interface StreamEvent {
  type?: string
  subtype?: string
  session_id?: string
  is_error?: boolean
  result?: string
  parent_tool_use_id?: string | null
  total_cost_usd?: number
  num_turns?: number
  duration_ms?: number
  usage?: RawUsage
  modelUsage?: Record<string, ModelUsage>
  rate_limit_info?: { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number; status?: string }> }
  slash_commands?: string[]
  compact_metadata?: { pre_tokens?: number; post_tokens?: number; trigger?: string }
  event?: { type?: string; delta?: { type?: string; text?: string } }
  message?: {
    model?: string
    usage?: RawUsage
    // los comandos / devuelven su salida como texto plano; el resto, bloques
    content?:
      | string
      | Array<{
          type: string
          text?: string
          id?: string
          name?: string
          input?: Record<string, unknown>
          tool_use_id?: string
          is_error?: boolean
          content?: string | Array<{ text?: string }>
        }>
  }
}

const blocksOf = (ev: StreamEvent): Exclude<NonNullable<StreamEvent['message']>['content'], string | undefined> => {
  const c = ev.message?.content
  return Array.isArray(c) ? c : []
}

const COMMAND_OUT = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/

const newUsage = (): ChatUsage => ({
  contextTokens: 0,
  contextWindow: DEFAULT_WINDOW,
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreateTokens: 0,
  costUsd: 0,
  durationMs: 0,
  updatedAt: Date.now()
})

const toWindow = (w?: { utilization?: number; resetsAt?: number; status?: string }): LimitWindow | undefined =>
  w && typeof w.utilization === 'number' && typeof w.resetsAt === 'number' ? { utilization: w.utilization, resetsAt: w.resetsAt, status: w.status } : undefined

/** Guarda los límites de la cuenta que informa Claude Code (ventana de 5 h y semana). Devuelve false si el evento no los traía. */
export function applyRateLimitEvent(ev: StreamEvent): boolean {
  const w = ev.rate_limit_info?.unifiedWindows
  const five = toWindow(w?.['five_hour'])
  const seven = toWindow(w?.['seven_day'])
  if (!five && !seven) return false
  const db = getDb()
  db.limits = { fiveHour: five ?? db.limits?.fiveHour, sevenDay: seven ?? db.limits?.sevenDay, updatedAt: Date.now() }
  limitAlerts()
  push()
  return true
}

/** Tamaño del contexto del último turno + consumo acumulado de la sesión y del panel de consumo. */
function trackResult(taskId: string, chat: Chat, ev: StreamEvent): void {
  const cu = (chat.usage ??= newUsage())
  const models = Object.entries(ev.modelUsage ?? {})
  let input = 0
  let output = 0
  let cacheRead = 0
  let cacheCreate = 0
  let cost = ev.total_cost_usd ?? 0
  let model = cu.model ?? ''
  if (models.length) {
    cost = 0
    let top = -1
    for (const [name, m] of models) {
      input += m.inputTokens ?? 0
      output += m.outputTokens ?? 0
      cacheRead += m.cacheReadInputTokens ?? 0
      cacheCreate += m.cacheCreationInputTokens ?? 0
      cost += m.costUSD ?? 0
      if ((m.costUSD ?? 0) > top) {
        top = m.costUSD ?? 0
        model = name
      }
      if (m.contextWindow) cu.contextWindow = m.contextWindow
    }
  } else if (ev.usage) {
    input = ev.usage.input_tokens ?? 0
    output = ev.usage.output_tokens ?? 0
    cacheRead = ev.usage.cache_read_input_tokens ?? 0
    cacheCreate = ev.usage.cache_creation_input_tokens ?? 0
  }
  cu.model = model || cu.model
  cu.inputTokens += input
  cu.outputTokens += output
  cu.cacheReadTokens += cacheRead
  cu.cacheCreateTokens += cacheCreate
  cu.costUsd += cost
  cu.turns += ev.num_turns ?? 1
  cu.durationMs += ev.duration_ms ?? 0
  cu.updatedAt = Date.now()

  const db = getDb()
  db.usage.push({ ts: Date.now(), taskId, model: cu.model ?? '', input, output, cacheRead, cacheCreate, costUsd: cost })
  if (db.usage.length > MAX_USAGE_RECORDS) db.usage.splice(0, db.usage.length - MAX_USAGE_RECORDS)
}

function handle(convId: string, folder: string, ev: StreamEvent): void {
  const chat = chatOf(convId)
  if (ev.session_id && !chat.sessionId) chat.sessionId = ev.session_id

  if (ev.type === 'stream_event') {
    const d = ev.event?.delta
    if (ev.event?.type === 'content_block_delta' && d?.type === 'text_delta' && d.text) broadcast('chat:delta', { convId, text: d.text })
    return
  }
  if (ev.type === 'system' && ev.subtype === 'init' && ev.slash_commands?.length) {
    getDb().commands = ev.slash_commands // alimenta el autocompletado de comandos / del chat
    return
  }
  if (ev.type === 'system' && ev.subtype === 'compact_boundary') {
    const { pre_tokens: pre = 0, post_tokens: post = 0 } = ev.compact_metadata ?? {}
    const cu = (chat.usage ??= newUsage())
    if (post) cu.contextTokens = post
    chat.compactions = (chat.compactions ?? 0) + 1
    chat.messages.push({ role: 'system', text: `Conversación compactada${pre ? `: ${Math.round(pre / 1000)}k → ${Math.round(post / 1000)}k tokens` : ''}.`, ts: Date.now() })
    push()
    return
  }
  if (ev.type === 'rate_limit_event') {
    applyRateLimitEvent(ev)
    return
  }
  if (ev.type === 'assistant') {
    // el contexto de este turno = todo lo que se envió al modelo (entrada + caché), sin contar subagentes
    const u = ev.message?.usage
    if (u && !ev.parent_tool_use_id) {
      const ctx = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
      // los comandos / emiten mensajes sin uso real (todo en 0): no pisan el último tamaño conocido
      if (ctx > 0) {
        const cu = (chat.usage ??= newUsage())
        cu.contextTokens = ctx
        if (ev.message?.model) cu.model = ev.message.model
        cu.updatedAt = Date.now()
      }
    }
    for (const b of blocksOf(ev)) {
      if (b.type === 'text' && b.text?.trim()) chat.messages.push({ role: 'assistant', text: b.text.trim(), ts: Date.now() })
      if (b.type === 'tool_use' && b.id && b.name) {
        chat.activity.push({ id: b.id, ts: Date.now(), tool: b.name, status: 'running', ...describe({ name: b.name, input: b.input }, folder) })
        if (chat.activity.length > MAX_ACTIVITY) chat.activity.splice(0, chat.activity.length - MAX_ACTIVITY)
      }
    }
    push()
    return
  }
  if (ev.type === 'user') {
    // salida de un comando / (p. ej. /context): se muestra como respuesta; «Compacted» ya lo cubre el aviso de compactación
    const raw = ev.message?.content
    if (typeof raw === 'string') {
      const out = COMMAND_OUT.exec(raw)?.[1]?.trim()
      if (out && !/^compacted$/i.test(out)) chat.messages.push({ role: 'assistant', text: '```\n' + clip(out, 6000) + '\n```', ts: Date.now() })
      push()
      return
    }
    for (const b of blocksOf(ev)) {
      if (b.type !== 'tool_result') continue
      const a = chat.activity.find((x) => x.id === b.tool_use_id)
      if (!a) continue
      a.status = b.is_error ? 'error' : 'ok'
      if (b.is_error) {
        const txt = Array.isArray(b.content) ? b.content.map((c) => c.text || '').join(' ') : b.content
        a.detail = clip(txt, 200)
      }
    }
    push()
    return
  }
  if (ev.type === 'result') {
    chat.gotResult = true
    trackResult(chat.taskId, chat, ev)
    if (ev.is_error) chat.messages.push(sysMsg(ev.result || ev.subtype || 'Error de Claude'))
    push()
  }
}

// ---------- GitHub Copilot ----------
type ToolReq = Record<string, unknown>
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** Actividad a partir de una solicitud de herramienta de Copilot (los nombres de herramienta son los de su CLI). */
function describeCopilotTool(req: ToolReq, folder: string): { id: string; tool: string; d: Described } {
  const tool = str(req['name']) ?? str(req['toolName']) ?? 'herramienta'
  const rawArgs = req['arguments'] ?? req['args'] ?? req['input']
  let args: Record<string, unknown> = {}
  if (typeof rawArgs === 'string') {
    try {
      args = JSON.parse(rawArgs) as Record<string, unknown>
    } catch {
      /* argumentos no JSON */
    }
  } else if (rawArgs && typeof rawArgs === 'object') args = rawArgs as Record<string, unknown>
  const p = str(args['path']) ?? str(args['file_path'])
  const claudeLike: Record<string, string> = { powershell: 'Bash', bash: 'Bash', view: 'Read', create: 'Write', edit: 'Edit', grep: 'Grep', glob: 'Glob', web_fetch: 'WebFetch', web_search: 'WebSearch' }
  const mapped = claudeLike[tool]
  const d = mapped
    ? describe(
        {
          name: mapped,
          input: {
            file_path: p,
            command: str(args['command']),
            pattern: str(args['pattern']),
            url: str(args['url']),
            query: str(args['query']),
            old_string: str(args['old_str']) ?? str(args['old_string']),
            new_string: str(args['new_str']) ?? str(args['new_string']),
            content: str(args['file_text']) ?? str(args['content'])
          }
        },
        folder
      )
    : ({ kind: 'other', label: tool, target: clip(p ?? str(args['command']) ?? '', 120) } as Described)
  return { id: str(req['toolCallId']) ?? str(req['id']) ?? Math.random().toString(36).slice(2), tool, d }
}

function handleCopilot(convId: string, folder: string, ev: CopilotEvent): void {
  const chat = chatOf(convId)
  switch (ev.type) {
    case 'assistant.message_delta':
      if (ev.data?.deltaContent) broadcast('chat:delta', { convId, text: ev.data.deltaContent })
      return
    case 'assistant.message': {
      const text = ev.data?.content?.trim()
      if (text) chat.messages.push({ role: 'assistant', text, ts: Date.now() })
      for (const req of ev.data?.toolRequests ?? []) {
        const { id, tool, d } = describeCopilotTool(req, folder)
        chat.activity.push({ id, ts: Date.now(), tool, status: 'running', ...d })
      }
      if (chat.activity.length > MAX_ACTIVITY) chat.activity.splice(0, chat.activity.length - MAX_ACTIVITY)
      push()
      return
    }
    case 'result':
      chat.gotResult = true
      if (ev.sessionId) chat.sessionId = ev.sessionId
      if (ev.exitCode) chat.messages.push(sysMsg(`Copilot terminó con código ${ev.exitCode}.`))
      push()
  }
}

/** Uso de una ejecución de Copilot: tokens, solicitudes premium y tamaño del contexto. */
function trackCopilot(taskId: string, chat: Chat, u: CopilotUsage): void {
  const t = (k: string): number => u.tokenDetails?.[k]?.tokenCount ?? 0
  const input = t('input')
  const output = t('output')
  const cacheRead = t('cache_read')
  const cacheCreate = t('cache_write')
  const premium = u.totalPremiumRequestCost ?? 0
  const model = u.currentModel ?? chat.model ?? ''
  const cu = (chat.usage ??= newUsage())
  cu.model = model || cu.model
  cu.inputTokens += input
  cu.outputTokens += output
  cu.cacheReadTokens += cacheRead
  cu.cacheCreateTokens += cacheCreate
  cu.premiumRequests = (cu.premiumRequests ?? 0) + premium
  cu.turns += 1
  cu.durationMs += u.totalApiDurationMs ?? 0
  if (u.lastCallInputTokens) cu.contextTokens = u.lastCallInputTokens
  cu.updatedAt = Date.now()
  const db = getDb()
  db.usage.push({ ts: Date.now(), taskId, model, input, output, cacheRead, cacheCreate, costUsd: 0, provider: 'copilot', premium })
  if (db.usage.length > MAX_USAGE_RECORDS) db.usage.splice(0, db.usage.length - MAX_USAGE_RECORDS)
}

/** Proveedor y modelo de una conversación. El proveedor no cambia una vez iniciada la sesión (cada uno tiene la suya). */
export function configure(convId: string, cfg: { provider?: Provider; model?: string; mode?: ChatMode; profileId?: string }): void {
  const chat = chatOf(convId)
  if (chat.running) throw new Error('Espera a que termine la respuesta para cambiar el modelo.')
  if (cfg.provider && cfg.provider !== (chat.provider ?? 'claude')) {
    if (chat.sessionId) throw new Error('Esta conversación ya empezó con otro proveedor. Reiníciala o crea una nueva para cambiar.')
    if (chat.kind === 'design' && cfg.provider === 'gemini') throw new Error('La pestaña Diseño solo funciona con Claude o con GitHub Copilot.')
    chat.provider = cfg.provider
    chat.model = ''
  }
  if (cfg.model !== undefined) chat.model = clip(cfg.model.trim(), 60)
  if (cfg.mode === 'agent' || cfg.mode === 'ask' || cfg.mode === 'plan') chat.mode = cfg.mode
  if (cfg.profileId !== undefined) {
    const p = profilesOf(getDb().settings).find((x) => x.id === cfg.profileId)
    if (p) {
      chat.profileId = p.id
      chat.mode = p.mode
      if (!p.model || (chat.provider ?? 'claude') === 'claude') chat.model = p.model
    } else delete chat.profileId
  }
  commit()
}

/** Aviso de escritorio cuando Claude termina (o necesita atención) y la app no está en primer plano. */
function notifyDone(convId: string, task: Task, chat: Chat, runStart: number, failed: string | null, who = 'Claude'): void {
  // el aviso del sistema solo sale si lo permiten los Ajustes y la app no está en primer plano; en la campanita queda siempre
  const os = getDb().settings.notifyOnDone && !BrowserWindow.getAllWindows().some((w) => w.isFocused())
  const edited = [...new Set(chat.activity.filter((a) => a.kind === 'edit' && a.status !== 'error' && a.ts >= runStart).map((a) => a.target))]
  const last = [...chat.messages].reverse().find((m) => m.role === 'assistant')
  const body =
    failed ??
    (edited.length
      ? `Modificó ${edited.length} archivo${edited.length > 1 ? 's' : ''}: ${clip(edited.slice(0, 3).join(', '), 110)}${edited.length > 3 ? '…' : ''}`
      : clip((last?.text ?? 'Respuesta lista').replace(/\s+/g, ' '), 140))
  notify({ kind: failed ? 'attention' : 'done', title: `${failed ? `${who} necesita atención` : `${who} terminó`} · ${clip(task.title, 50)}`, body, goto: `chat:${convId}`, os, flash: os })
}

/** Contenido del mensaje para Claude: las fotos van como bloques de imagen; todos los adjuntos se mencionan por ruta. */
function buildContent(text: string, files: Attachment[]): string | Array<Record<string, unknown>> {
  if (!files.length) return text
  const list = files.map((f) => `- ${f.path}`).join('\n')
  const blocks: Array<Record<string, unknown>> = files
    .filter((f) => f.image)
    .map((f) => ({ type: 'image', source: { type: 'base64', media_type: f.mime, data: fs.readFileSync(f.path).toString('base64') } }))
  blocks.push({ type: 'text', text: `${text || 'Revisa los archivos adjuntos.'}\n\nArchivos adjuntos (puedes leerlos con tus herramientas):\n${list}` })
  return blocks
}

/** `model`: texto completo que ve el modelo (contexto + mensaje); el chat solo muestra `rawText` con las etiquetas del contexto. */
export interface SendExtra {
  model: string
  labels: string[]
  /** Nexu «Preguntar»: este turno no puede editar archivos ni ejecutar comandos. */
  readOnly?: boolean
  /** Nexu «Editar»: crea y modifica archivos en las carpetas con escritura; no ejecuta nada. */
  edit?: boolean
  /** Modo efectivo de este mensaje, para el historial. */
  mode?: ChatMessage['mode']
}

/** Carpetas donde «Editar» puede escribir en esta tarea; lanza con el motivo si no hay ninguna. */
function editRoots(found: Task): ReturnType<typeof taskFolders> {
  const roots = taskFolders(found).filter((f) => fs.existsSync(f.path))
  const writable = roots.filter((f) => f.access === 'write')
  const blocked = writable.flatMap((f) => (whyForbidden(f.path, getGuardEnv()) ? [f.path] : []))
  if (writable.length && blocked.length === writable.length) throw new Error(`Estás en «Editar», pero «${blocked[0]}» es una ubicación protegida (datos de aplicaciones, claves o sistema) y ahí no se escribe. Mueve el proyecto a otra carpeta.`)
  if (!writable.length) throw new Error('Estás en «Editar», pero esta tarea no tiene ninguna carpeta con permiso de escritura: añádela en «Editar tarea» (carpeta, entorno o grupo de carpetas).')
  return roots.map((f) => (whyForbidden(f.path, getGuardEnv()) ? { ...f, access: 'read' as const } : f))
}

export function send(convId: string, rawText: string, rawFiles?: Attachment[], extra?: SendExtra): void {
  const db = getDb()
  const chat = chatOf(convId)
  const found = db.tasks.find((t) => t.id === chat.taskId)
  if (!found) throw new Error('Tarea no encontrada')
  // carpeta propia de la tarea o, si no tiene, la primera de escritura de sus grupos
  const eff = effectiveTask(found)
  // conversación aislada: trabaja en su copia del repositorio
  if (chat.worktree && !fs.existsSync(chat.worktree.dir)) {
    chat.messages.push({ role: 'system', text: 'La copia aislada de esta conversación ya no existe; se trabaja en la carpeta original.', ts: Date.now() })
    delete chat.worktree
  }
  const base = chat.worktree ? { ...eff, folder: chat.worktree.dir } : eff
  if (base.folder && !fs.existsSync(base.folder)) throw new Error('La carpeta del proyecto no existe: ' + base.folder)
  // sin carpeta (tareas de soporte o configuración) la conversación trabaja en una carpeta propia de la app
  const task = base.folder ? base : { ...base, folder: scratchDir() }
  const text = String(rawText || '').trim()
  const files = trustedAttachments(rawFiles)
  if (!text && !files.length) return
  if (chat.running) throw new Error('Claude sigue respondiendo en esta conversación.')

  // la pestaña toma el nombre del primer mensaje (los comandos / no cuentan)
  if (!chat.messages.some((m) => m.role === 'user') && !text.startsWith('/')) {
    chat.title = clip((text || files[0].name).replace(/\s+/g, ' '), 28)
  }
  // se comprueba ANTES de guardar el mensaje: si no se puede editar con seguridad, no queda rastro a medias
  let writeRoots: ReturnType<typeof taskFolders> | null = null
  if (extra?.edit) {
    if ((chat.provider ?? 'claude') !== 'claude') throw new Error('«Editar» directo solo está disponible con Claude, que permite limitar cada escritura. Con este proveedor usa «Planificar».')
    if (chat.worktree || chat.kind) throw new Error('Esta conversación no admite «Editar» directo.')
    writeRoots = editRoots(found)
  }
  chat.messages.push({ role: 'user', ...(extra?.mode ? { mode: extra.mode } : {}), text, ts: Date.now(), ...(files.length ? { attachments: files } : {}), ...(extra?.labels.length ? { context: extra.labels } : {}) })
  const modelText = extra?.model ?? text
  chat.running = true
  chat.gotResult = false
  ensureTimer(task.id)
  commit()

  const msgTs = chat.messages[chat.messages.length - 1].ts
  const startRun = (): void => {
  const provider: Provider = chat.provider ?? 'claude'
  const prof = profilesOf(db.settings).find((p) => p.id === chat.profileId)
  const readOnly = chat.kind === 'review' || chat.kind === 'diagram' ||!!prof?.readOnly || !!extra?.readOnly
  const askOnly = !!extra?.readOnly
  // cuenta cerca del límite: pasa al modelo más barato (si se activó en Ajustes)
  let useModel = chat.model
  const cheapAt = db.settings.cheapAt ?? 0
  const pct = accountUsagePct()
  if (cheapAt > 0 && pct >= cheapAt && cheapestModel(provider) && chat.model !== cheapestModel(provider) && chat.kind !== 'review') {
    useModel = cheapestModel(provider)
    const key = `${Math.floor(Date.now() / 3600000)}`
    if (chat.limitHint !== key) {
      chat.limitHint = key
      chat.messages.push({ role: 'system', text: `La cuenta va en ${pct} % de su límite: esta respuesta usa «${useModel}», el modelo más barato. Se cambia en Ajustes → Sistema.`, ts: Date.now() })
    }
  }
  const runStart = Date.now()
  const isCommand = provider === 'claude' && text.startsWith('/')
  let child: ChildProcess
  let usageFile = ''
  let interactive = false
  let onLine: (line: string) => void

  if (provider === 'copilot') {
    // CLI de GitHub Copilot: una ejecución no interactiva por mensaje; la sesión se retoma con el mismo --session-id
    const dirs = copilotDirs(task)
    if (dirs.skipped.length) {
      chat.messages.push({ role: 'system', text: `Carpetas omitidas con Copilot (solo lectura no soportada, o no existen): ${dirs.skipped.join(', ')}`, ts: Date.now() })
    }
    let prompt = files.length ? `${modelText || 'Revisa los archivos adjuntos.'}\n\nArchivos adjuntos (puedes leerlos con tus herramientas):\n${files.map((f) => `- ${f.path}`).join('\n')}` : modelText
    // Copilot no tiene system prompt adicional: la lista de carpetas del grupo va al inicio del primer mensaje (la sesión la conserva)
    const design = chat.kind === 'design'
    const designNote = design && !chat.sessionId ? fs.readFileSync(designInstructions(task.id, task.title), 'utf8') : ''
    const note = chat.sessionId ? designNote : [groupNote(task), prof?.instructions, dNote(chat, convId), designNote].filter(Boolean).join('\n\n')
    if (note) prompt = `[Contexto de carpetas]\n${note}\n\n[Pedido]\n${prompt}`
    // Diseño: las imágenes adjuntas se copian junto a los mockups, como con Claude
    if (design && files.length) {
      const assets = stageAssets(task.id, files)
      if (assets.length) prompt += `\n\nImágenes disponibles para el mockup (úsalas en el HTML con <img src="…"> tal cual):\n${assets.map((a) => `- ${a}`).join('\n')}`
    }
    const inv = buildInvocation({
      cmd: db.settings.copilotCmd.trim() || 'copilot',
      prompt,
      sessionId: chat.sessionId,
      model: useModel,
      allow: askOnly ? [] : copilotAllow(chat.mode === 'agent'),
      deny: readOnly ? [...copilotDeny(), 'write', ...(askOnly ? ['shell'] : [])] : copilotDeny(),
      addDirs: [...dirs.dirs, ...(files.length ? [attachRoot()] : []), ...(design ? [mockupsDir(task.id), styleDir()] : [])],
      images: files.filter((f) => f.image).map((f) => f.path)
    })
    chat.sessionId = inv.sessionId
    usageFile = inv.usageFile
    child = trackChild(spawn(inv.file, inv.argv, { cwd: task.folder, windowsHide: true, env: childEnv() }))
    child.stdin?.on('error', () => {})
    child.stdin?.end()
    onLine = (line) => handleCopilot(convId, task.folder, JSON.parse(line) as CopilotEvent)
  } else if (provider === 'gemini') {
    // CLI de Gemini con clave de API: una ejecución por mensaje. La primera crea la sesión con un UUID; las siguientes usan --resume latest.
    // El id se guarda solo al recibir «result»: si el primer intento falla, el CLI no tiene sesión y --resume daría error.
    const resume = !!chat.sessionId
    const sid = chat.sessionId ?? randomUUID()
    let prompt = files.length ? `${modelText || 'Revisa los archivos adjuntos.'}\n\nArchivos adjuntos (puedes leerlos con tus herramientas):\n${files.map((f) => `- ${f.path}`).join('\n')}` : modelText
    // igual que Copilot: el contexto de carpetas y las instrucciones del perfil van al primer mensaje de la sesión
    const note = resume ? '' : [groupNote(task), prof?.instructions, dNote(chat, convId)].filter(Boolean).join('\n\n')
    if (note) prompt = `[Contexto de carpetas]\n${note}\n\n[Pedido]\n${prompt}`
    // sin modelo elegido se usa uno concreto: el «auto» del CLI no devuelve respuesta con clave de API
    child = trackChild(spawn(`${db.settings.geminiCmd.trim() || 'gemini'} ${geminiArgs({ sessionId: sid, resume, model: useModel || 'gemini-3-flash-preview', readOnly, agent: !askOnly && chat.mode === 'agent' }).join(' ')}`, { shell: true, cwd: task.folder, windowsHide: true }))
    child.stdin?.on('error', () => {})
    child.stdin?.end(prompt)
    // el texto llega en fragmentos (delta) o completo; los fragmentos se acumulan y se guardan al terminar
    let streamed = ''
    let toolNoted = false
    onLine = (line) => {
      const ev = parseGeminiLine(line)
      if (!ev) return
      if (ev.type === 'message' && ev.role === 'assistant' && ev.content) {
        if (ev.delta) {
          streamed += ev.content
          broadcast('chat:delta', { convId, text: ev.content })
        } else {
          streamed = ''
          chat.messages.push({ role: 'assistant', text: ev.content.trim(), ts: Date.now() })
          push()
        }
      } else if (ev.type === 'result') {
        chat.gotResult = true
        chat.sessionId = sid
        if (streamed.trim()) chat.messages.push({ role: 'assistant', text: streamed.trim(), ts: Date.now() })
        streamed = ''
        // el motivo real (p. ej. cuota diaria agotada) llega en «error» del propio resultado
        if (ev.status && ev.status !== 'success') {
          const why = typeof ev.error === 'string' ? ev.error : ev.error?.message
          chat.messages.push(sysMsg(`Gemini no pudo responder: ${why ? why.split('\n')[0].slice(0, 300) : `estado ${ev.status}`}`))
        }
        push()
      } else if (ev.type === 'tool_use') {
        // sin esta señal la respuesta parece colgada mientras el CLI lee archivos (puede tardar decenas de segundos)
        if (!toolNoted) {
          toolNoted = true
          chat.messages.push(sysMsg('Gemini está consultando archivos del proyecto…'))
          push()
        }
      } else if (ev.type === 'error') {
        const msg = typeof ev.error === 'string' ? ev.error : ev.error?.message
        chat.messages.push(sysMsg(`Gemini: ${msg || 'error desconocido'}`))
        push()
      }
    }
  } else {
    // la entrada por stream-json (en vez de texto plano) es lo que permite ejecutar comandos / como /compact
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages']
    // modo del chat: «agent» actúa sin preguntar; «ask» pregunta antes de editar o ejecutar; sin elegir, manda la política de Ajustes
    const mode: ChatMode | undefined = askOnly ? undefined : chat.mode
    // «plan»: Claude investiga en solo lectura y responde con un plan, sin editar ni ejecutar
    if (writeRoots) args.push(...RESTRICTION_FLAGS)
    args.push('--permission-mode', askOnly || writeRoots ? 'default' : mode === 'plan' ? 'plan' : mode === 'ask' ? 'default' : 'acceptEdits')
    // aprobación interactiva: lo que no esté permitido ni bloqueado llega como control_request y lo contesta la interfaz
    // «Editar»: ninguna escritura queda preaprobada; todas llegan como control_request y las decide la app
    interactive = !!writeRoots || (!askOnly && (mode ? mode === 'ask' : db.settings.commandPolicy === 'ask'))
    if (writeRoots) editing.set(convId, createEditSession({ cwd: task.folder, roots: writeRoots, backupDir: path.join(app.getPath('userData'), 'edit-backups', convId.replace(/[^\w-]/g, ''), String(msgTs)) }))
    if (interactive) args.push('--permission-prompt-tool', 'stdio')
    if (chat.sessionId) args.push('--resume', chat.sessionId)
    if (useModel) args.push('--model', useModel)
    if (db.settings.autocompactTokens >= 100_000) args.push('--autocompact', String(db.settings.autocompactTokens))
    // comandos de shell permitidos (Ajustes); el bloqueo fijo va junto con la denegación de edición de las carpetas de solo lectura
    const allow = writeRoots ? [...READ_TOOLS] : askOnly ? [] : claudeAllow(mode === 'agent')
    // Diseño: consultar la web para referencias (marca, colores, estructura). Un solo --allowedTools con todo.
    if (!writeRoots && (chat.kind === 'design' || db.settings.claudeWeb !== false)) allow.push('WebFetch', 'WebSearch')
    if (allow.length) args.push('--allowedTools', ...allow.map((r) => `"${r}"`))
    // grupos de carpetas: acceso de lectura/escritura (--add-dir) y solo lectura (regla de denegación de edición)
    // la revisión es de solo lectura: no puede editar ni crear archivos
    const blocked = writeRoots ? [...EDIT_BLOCKED, ...sensitiveFileDeny()] : readOnly ? ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', ...(askOnly ? ['Bash', 'PowerShell'] : [])] : []
    const access = groupAccess(task, [...claudeDeny(), ...blocked])
    args.push(...access.args)
    if (files.length) args.push('--add-dir', `"${attachRoot()}"`) // para que Claude pueda leer los adjuntos no gráficos
    // pestaña Diseño: acceso a la carpeta de mockups de la tarea e instrucciones de diseño como parte del system prompt
    if (chat.kind === 'design') {
      args.push('--add-dir', `"${mockupsDir(task.id)}"`, '--add-dir', `"${styleDir()}"`, '--append-system-prompt-file', `"${designInstructions(task.id, task.title)}"`)
    } else {
      // todas las carpetas de los grupos de la tarea: Claude sabe que existen y que debe trabajar en el conjunto
      const parts = [groupNote(task), prof?.instructions, dNote(chat, convId), chat.worktree ? `Trabajas en una copia aislada del repositorio (rama «${chat.worktree.branch}», carpeta ${chat.worktree.dir}). Haz todos los cambios ahí; no toques la carpeta original.` : ''].filter(Boolean)
      if (parts.length) {
        const dir = path.join(os.tmpdir(), 'mis-tareas')
        fs.mkdirSync(dir, { recursive: true })
        const file = path.join(dir, `sistema-${convId}.txt`)
        fs.writeFileSync(file, parts.join('\n\n'), 'utf8')
        args.push('--append-system-prompt-file', `"${file}"`)
      }
    }
    if (access.skipped.length) {
      chat.messages.push({ role: 'system', text: `Carpetas omitidas (no existen o no se pudo garantizar solo lectura): ${access.skipped.join(', ')}`, ts: Date.now() })
    }
    child = trackChild(spawn(`${db.settings.claudeCmd} ${args.join(' ')}`, { shell: true, cwd: task.folder, windowsHide: true }))
    child.stdin?.on('error', () => {})
    // Diseño: las imágenes adjuntas se copian junto a los mockups y se le indica a Claude cómo referenciarlas
    let promptText = modelText
    if (chat.kind === 'design' && files.length) {
      const assets = stageAssets(task.id, files)
      if (assets.length) promptText = `${modelText || 'Revisa los archivos adjuntos.'}\n\nImágenes disponibles para el mockup (úsalas en el HTML con <img src="…"> tal cual):\n${assets.map((a) => `- ${a}`).join('\n')}`
    }
    const first = JSON.stringify({ type: 'user', message: { role: 'user', content: buildContent(promptText, files) } }) + '\n'
    // con aprobación interactiva stdin queda abierto para las respuestas; se cierra al llegar el resultado
    if (interactive) child.stdin?.write(first)
    else child.stdin?.end(first)
    onLine = (line) => {
      const ev = JSON.parse(line) as StreamEvent & ControlEvent
      if (ev.type === 'control_request' || ev.type === 'control_cancel_request') return onControl(convId, child, ev)
      if (ev.type === 'result' && interactive) child.stdin?.end()
      // lo que queda fuera de las carpetas lo rechaza el propio CLI sin preguntar: se anota aquí para explicarlo al final
      const edit = editing.get(convId)
      if (edit && ev.type === 'assistant') for (const b of (ev as { message?: { content?: Array<{ type?: string; name?: string; input?: Record<string, unknown> }> } }).message?.content ?? []) if (b.type === 'tool_use' && b.name && WRITE_TOOLS.includes(b.name)) edit.decide(b.name, b.input ?? {})
      handle(convId, task.folder, ev)
    }
  }
  procs.set(convId, child)

  let buf = ''
  let err = ''
  child.stdout?.on('data', (b: Buffer) => {
    buf += b
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      try {
        onLine(line)
      } catch {
        /* línea no JSON */
      }
    }
  })
  child.stderr?.on('data', (b: Buffer) => (err += b))

  const finish = (code: number | null, spawnErr?: Error): void => {
    if (procs.get(convId) !== child) return
    procs.delete(convId)
    asking.delete(convId)
    delete chat.pending
    chat.running = false
    const edit = editing.get(convId)
    editing.delete(convId)
    for (const a of chat.activity) if (a.status === 'running') a.status = chat.cancelled ? 'error' : 'ok'
    if (provider === 'copilot') {
      const u = readUsage(usageFile)
      if (u) trackCopilot(chat.taskId, chat, u)
    }
    let failed: string | null = null
    const name = provider === 'copilot' ? 'copilot' : provider === 'gemini' ? 'gemini' : 'claude'
    if (chat.cancelled) chat.messages.push({ role: 'system', text: 'Respuesta cancelada.', ts: Date.now() })
    else if (spawnErr || (code !== 0 && !chat.gotResult)) {
      const cmd = provider === 'copilot' ? db.settings.copilotCmd : provider === 'gemini' ? db.settings.geminiCmd : db.settings.claudeCmd
      const hint = provider === 'copilot' ? ' Si no has iniciado sesión: copilot login.' : provider === 'gemini' ? ' Define GEMINI_API_KEY (variable de entorno de usuario) y reinicia la app.' : ''
      // comando inexistente: con shell:true cmd.exe responde «no se reconoce…» (código 1) en vez de lanzar ENOENT
      const missing = provider === 'claude' && (spawnErr as NodeJS.ErrnoException | undefined)?.code !== 'EPERM' && /ENOENT|no se reconoce|not recognized|command not found/i.test(`${spawnErr?.message ?? ''} ${err}`)
      const m = missing
        ? { ...sysMsg('Claude Code no está instalado en este equipo (o no está en el PATH). Instálalo con un clic y vuelve a reintentar el mensaje.'), action: 'install' as const }
        : sysMsg(spawnErr?.message || err.trim() || `${name} terminó con código ${code}. ¿Responde "${cmd} --version" en PowerShell?${hint}`)
      // con Copilot el botón de inicio de sesión abre `copilot login` (lo decide el chat según el proveedor); «install» es solo de Claude
      if (provider === 'copilot') {
        if (m.action === 'install') delete m.action
        else if (/not logged in|authenticat|login|credentials|token/i.test(`${err} ${spawnErr?.message ?? ''}`)) m.action = 'login'
      }
      chat.messages.push(m)
      failed = m.text
    } else {
      const last = chat.messages[chat.messages.length - 1]
      if (last?.role === 'system' && last.ts >= runStart) failed = last.text // Claude respondió con un error (p. ej. sesión vencida)
    }
    // resumen comprobado en disco (también si se canceló: lo ya escrito sigue ahí)
    if (edit) chat.messages.push({ role: 'system', text: edit.report(), ts: Date.now() })
    const wasCancelled = chat.cancelled
    chat.cancelled = false
    commit()
    if (!wasCancelled && !isCommand) notifyDone(convId, task, chat, runStart, failed, provider === 'copilot' ? 'Copilot' : provider === 'gemini' ? 'Gemini' : 'Claude')
  }
  child.on('error', (e) => finish(1, e))
  child.on('close', (code) => finish(code))
  }

  // punto de restauración antes de que la IA toque nada (no en comandos / ni en revisiones de solo lectura)
  const snap = text.startsWith('/') || chat.kind === 'review' || profilesOf(db.settings).find((p) => p.id === chat.profileId)?.readOnly ? Promise.resolve() : takeCheckpoint(convId, chat, task.folder, msgTs)
  void snap
    .then(() => startRun())
    .catch((e: Error) => {
      chat.running = false
      chat.messages.push(sysMsg(e.message))
      commit()
    })
}

const kill = (c: ChildProcess): void => {
  if (c.pid) spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true })
}

export function cancel(convId: string): void {
  const child = procs.get(convId)
  if (!child) return
  chatOf(convId).cancelled = true
  kill(child)
}

export function reset(convId: string): void {
  if (procs.has(convId)) throw new Error('Espera a que termine o cancela la respuesta.')
  const old = chatOf(convId)
  getDb().chats[convId] = { ...newChat(old.taskId, old.title), createdAt: old.createdAt, ...(old.provider ? { provider: old.provider } : {}), ...(old.model ? { model: old.model } : {}), ...(old.mode ? { mode: old.mode } : {}), ...(old.profileId ? { profileId: old.profileId } : {}), ...(old.worktree ? { worktree: old.worktree } : {}) }
  commit()
}

export function killAll(): void {
  for (const c of procs.values()) kill(c)
}