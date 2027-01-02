import { app, BrowserWindow } from 'electron'
import type { DB, Settings } from '../shared/types'
import { REDMINE_URL } from '../shared/util'
import { readLegacyJson, type Store } from './store'
import { sqliteStore } from './sqlite-store'

export const DEFAULT_SETTINGS: Settings = {
  openMode: 'chat', // 'chat' = chat de la app, 'desktop' = Claude Desktop (claude://code/new), 'terminal' = PowerShell + claude
  summaryMode: 'ai', // resumen automático al pausar/detener: 'ai' (claude -p), 'local' (sin IA) u 'off'
  claudeCmd: 'claude',
  whisperCmd: '', // whisper-cli.exe propio; vacío = el que viene integrado en la app
  whisperModel: '',
  whisperLang: 'es',
  meetingKeepAudio: false,
  meetingsDir: '',
  meetingAudioDays: 0,
  myNames: '',
  meetingAutoTasks: true,
  copilotCmd: 'copilot',
  geminiCmd: 'gemini',
  copilotModels: [
    'auto',
    'claude-sonnet-5.5',
    'claude-sonnet-5',
    'claude-opus-5.5',
    'claude-haiku-5.5',
    'gpt-6.1-sol',
    'gpt-6.1-terra',
    'gpt-6-sol',
    'gpt-6-luna',
    'gpt-6-astra',
    'gpt-5.6-sol',
    'gpt-5.6-terra',
    'gpt-5.6-luna',
    'gpt-5.3-codex',
    'mai-code-1.1-flash',
    'gemini-4-argon'
  ].join('\n'),
  allowedCommands: ['git status', 'git diff', 'git log', 'git show', 'git branch', 'git rev-parse', 'npm run', 'npm test', 'npm ls', 'npx tsc', 'npx eslint', 'dotnet build', 'dotnet test', 'dotnet restore'].join('\n'),
  commandPolicy: 'ask',
  copilotQuota: 0,
  targetHours: 8,
  reminderTime: '17:30',
  idleMinutes: 5,
  autocompactTokens: 150_000, // sin compactar, un chat largo vuelve a procesar toda la conversación en cada paso
  contextWarnTokens: 100_000,
  contextCriticalTokens: 160_000,
  notifyOnDone: true,
  terminal: 'auto',
  terminalMode: 'integrated',
  closeToTray: false,
  launchAtLogin: false,
  dailyTime: '09:00',
  defaultContext: ['task', 'branch', 'notes'],
  autoSessionNotes: true,
  reviewInstructions: '',
  redmineUrl: REDMINE_URL,
  redmineActivity: 'Work (Office)',
  promptTemplate:
    'Trabaja en esta tarea:\n\n# {{title}}\n\n{{description}}\n\nProyecto: {{project}}\nCliente: {{client}}\n\nAntes de editar, revisa el código relevante y propón un plan breve.'
}

let db: DB
let store: Store | undefined
const current = (): Store => {
  if (!store) throw new Error('La base de datos no está inicializada (initDb)')
  return store
}
const targets = new Set<BrowserWindow>() // ventanas que reciben el estado

export const getDb = (): DB => db

export function registerWindow(w: BrowserWindow): void {
  targets.add(w)
  w.on('closed', () => targets.delete(w))
}

// ---------- persistencia (JSON atómico) ----------
/** Completa y migra los datos leídos de disco (o importados) hasta el formato actual. */
function normalize(raw: Partial<DB>): DB {
  const d: DB = {
    tasks: [],
    entries: [],
    lastReminderDay: '',
    paused: null,
    chats: {},
    groups: [],
    usage: [],
    ...raw,
    settings: { ...DEFAULT_SETTINGS, ...raw.settings }
  }
  d.settings.redmineUrl = REDMINE_URL // fija: pisa lo que hubiera guardado
  // las listas de modelos de Copilot de las primeras versiones tenían nombres inventados: se reemplazan por la lista real
  const oldModels = ['auto\nclaude-sonnet-5\ngpt-5.4', 'auto\nclaude-sonnet-5\nclaude-opus-5-5\nclaude-haiku-5-5\ngpt-5.4\ngpt-5.4-mini\ngemini-3-pro']
  if (oldModels.includes(d.settings.copilotModels)) d.settings.copilotModels = DEFAULT_SETTINGS.copilotModels
  // migración única: el chat de la app pasa a ser el modo por defecto al hacer click en una tarea
  if (!d.settings.openModeChat) {
    d.settings.openMode = 'chat'
    d.settings.openModeChat = true
  }
  // migración única: quien tenía la compactación apagada (0) pasa a 150k; después se respeta lo que elija
  if (!d.settings.tokenSavingsApplied) {
    if (!d.settings.autocompactTokens) d.settings.autocompactTokens = DEFAULT_SETTINGS.autocompactTokens
    d.settings.tokenSavingsApplied = true
  }
  // migración: antes había un solo chat por tarea y su clave era el id de la tarea
  for (const [key, c] of Object.entries(d.chats)) {
    c.taskId ??= key
    c.createdAt ??= c.messages[0]?.ts ?? Date.now()
    // un chat no puede seguir "respondiendo" tras reiniciar la app
    c.running = false
    delete c.pending
  }
  return d
}

export function initDb(): void {
  const dir = app.getPath('userData')
  store = sqliteStore(dir)
  // migración única desde el data.json de versiones anteriores (el fichero original se conserva)
  if (store.isNew()) {
    const legacy = readLegacyJson(dir)
    if (Object.keys(legacy).length > 0) {
      db = normalize(legacy)
      save()
      return
    }
  }
  db = normalize(store.read())
}

export const dataPath = (): string => current().location()
export const backupsDir = (): string => current().backupsDir()

/** Reemplaza todos los datos (importar): antes se guarda una copia de lo actual. */
export function replaceDb(raw: Partial<DB>): void {
  if (!Array.isArray(raw.tasks) || !Array.isArray(raw.entries)) throw new Error('El archivo no parece una exportación de Nexu (faltan tareas u horas).')
  current().snapshot('pre-importacion')
  db = normalize(raw)
  notifySaved('baseline') // lo importado es una línea base, no «cambios» que registrar
  commit()
}

/**
 * Observador del guardado (Personal AI: actividad de tareas). Se invoca tras escribir en `shutoki.db`; si falla, se
 * ignora: nada de la memoria personal puede impedir ni retrasar un guardado.
 */
type SaveObserver = (kind: 'save' | 'baseline') => void
let saveObserver: SaveObserver | null = null
export function setSaveObserver(fn: SaveObserver | null): void {
  saveObserver = fn
}
function notifySaved(kind: 'save' | 'baseline'): void {
  try {
    saveObserver?.(kind)
  } catch (e) {
    console.error('[db] observador:', (e as Error).message)
  }
}

export function save(): void {
  current().write(db)
  notifySaved('save')
}

export function push(): void {
  for (const w of targets) if (!w.isDestroyed()) w.webContents.send('state', db)
}

/** Envía un evento a todas las ventanas con contenido (principal y de chat), no a la flotante. */
export function broadcast(channel: string, payload?: unknown): void {
  for (const w of targets) if (!w.isDestroyed()) w.webContents.send(channel, payload)
}

export function commit(): void {
  save()
  push()
}

export const uid = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
