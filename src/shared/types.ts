// Contrato compartido entre main, preload y renderer.

export type Status = 'next' | 'today' | 'doing' | 'review' | 'done'
export type Priority = 'high' | 'med' | 'low'
export type RecurrenceType = 'none' | 'daily' | 'weekdays' | 'weekly'

export interface Recurrence {
  type: RecurrenceType
  days?: number[] // 0 = domingo
}

export interface TaskLogItem {
  ts: number
  entryId: string
  text: string
  mode: 'ai' | 'local'
}

export interface Task {
  id: string
  title: string
  description: string
  project: string
  client: string
  folder: string
  priority: Priority
  estimateMin: number
  status: Status
  recurrence: Recurrence
  createdAt: number
  doneAt: number | null
  archived?: boolean
  lastGenerated?: string
  fromTemplate?: string
  carried?: number
  workDone?: string
  log?: TaskLogItem[]
  groupIds?: string[]
  notes?: string
  tags?: string[]
  subtasks?: Subtask[]
  /** Proyecto de Redmine donde se imputan las horas de esta tarea (texto tal como aparece en el selector «Project»). */
  rmProject?: string
  /** Tarea de Redmine («#523277 - Estimaciones», o solo el número). */
  rmIssue?: string
  /** Actividad de Redmine; vacío = la de Ajustes. */
  rmActivity?: string
  /** Issue del repositorio (GitHub) vinculada a la tarea. */
  issue?: IssueRef
  /** Rama de trabajo de la tarea y carpeta del repositorio donde vive. */
  branch?: string
  branchDir?: string
  /** Último PR publicado desde la rama de la tarea (lo revisa otra persona). */
  pr?: PrLink
  /** Entorno de la tarea: lo que se abre de un clic (carpeta, navegador, Postman, base de datos…). */
  launch?: LaunchItem[]
  /** Número del PR por el que la tarea ya pasó a «En revisión» (para no volver a moverla si la devuelves a mano). */
  reviewPr?: number
  /** Notas de sesión: lo hecho, lo decidido y lo pendiente al cerrar cada conversación. */
  sessions?: SessionNote[]
}

/** Issue de un repositorio remoto. */
export interface IssueRef {
  number: number
  title: string
  url: string
  state?: 'open' | 'closed'
  labels?: string[]
}

/** Enlace para abrir (o ver) el PR de una rama. */
export interface PrLink {
  url: string
  branch: string
  base: string
  /** true = el PR ya existe; false = es el enlace para crearlo. */
  exists: boolean
  number?: number
  title?: string
  ts: number
}

/** Dónde está el remoto de un repositorio y de qué tipo es. */
export interface RemoteInfo {
  url: string
  kind: 'github' | 'gitlab' | 'azure' | 'other'
  host: string
  owner: string
  repo: string
  /** Dirección web del repositorio (sin .git). */
  web: string
  base: string
}

/** Nota de sesión: resumen estructurado de una conversación, para retomar la tarea días después. */
export interface SessionNote {
  id: string
  ts: number
  convId: string
  title: string
  done: string[]
  decisions: string[]
  pending: string[]
  files: string[]
  branch?: string
}

/** Piezas de contexto que se pueden anexar automáticamente a un mensaje. */
export type ContextKind = 'task' | 'branch' | 'status' | 'diff' | 'base' | 'terminal' | 'notes' | 'ci' | 'web'

/** Plantilla de prompt reutilizable. Admite variables {{tarea}}, {{descripcion}}, {{rama}}, {{issue}} y {{archivos}}; lo que va entre [corchetes] se rellena a mano. */
export interface PromptTemplate {
  id: string
  name: string
  text: string
  /** Se muestra como botón rápido sobre el cuadro de texto. */
  pinned?: boolean
  /** Contexto que se adjunta solo al usar la plantilla. */
  ctx?: ContextKind[]
  /** Se envía de inmediato en lugar de dejarla en el cuadro para editarla. */
  autoSend?: boolean
}

/** Contexto elegido para un mensaje; `terminal` lo aporta la interfaz (la salida vive en el renderer). */
export interface ChatContext {
  kinds: ContextKind[]
  terminal?: string
}

export interface ContextPreview {
  text: string
  labels: string[]
  chars: number
}

/** Resultado de publicar una rama. */
export interface PushResult {
  message: string
  pr?: PrLink
  /** Sin enlace al PR: no hay remoto o no es compatible. */
  note?: string
}

export interface Entry {
  id: string
  taskId: string
  start: number
  end: number | null
  note: string
  /** Momento en que se imputó en Redmine (evita duplicados). */
  rmSent?: number
}

/** Horas de un día agrupadas como se imputan en Redmine: una línea por proyecto + tarea + actividad. */
export interface RedmineLine {
  key: string
  project: string
  issue: string
  activity: string
  hours: number
  comment: string
  entryIds: string[]
  /** Valores calculados solo con los registros del timer (sin lo que el usuario cambió a mano). */
  auto?: { activity: string; hours: number; comment: string }
  /** Cambios guardados a mano para esta línea y ese día. */
  draft?: RedmineDraft
  drafted?: boolean
  /** Línea creada a mano (sin tarea de Nexu): sus horas se editan directamente. */
  manual?: boolean
}

export interface RedmineManualLine {
  id: string
  project: string
  issue: string
  activity: string
  hours: number
  comment: string
}

/** Lo que el usuario corrige en una línea de la previsualización de Redmine; los campos que faltan usan el valor automático. */
export interface RedmineDraft {
  hours?: number
  activity?: string
  comment?: string
}

/** Un día en Redmine: horas imputadas y horas laborables que le corresponden. */
export interface RedmineDay {
  day: string
  spent: number
  max: number
}

export type NotificationKind = 'daily' | 'reminder' | 'done' | 'attention' | 'permission' | 'idle' | 'ci' | 'whatsapp' | 'calendar' | 'news'

export interface AppNotification {
  id: string
  ts: number
  kind: NotificationKind
  title: string
  body: string
  /** A dónde lleva al hacer click: una vista (p. ej. «hours», «daily») o «chat:<conversación>». */
  goto?: string
  read: boolean
}

/** Un check de integración continua (GitHub Actions u otro servicio que reporte a GitHub). */
export interface CiCheck {
  id?: number
  name: string
  state: 'success' | 'failure' | 'pending' | 'skipped'
  url?: string
}

export interface CiPr {
  number: number
  url: string
  state: 'open' | 'closed' | 'merged'
  draft: boolean
  /** Resultado de las revisiones: aprobado, con cambios pedidos o sin veredicto aún. */
  review: 'approved' | 'changes' | 'pending'
  comments: number
  /** GitHub dice que la rama tiene conflictos con la base. */
  conflicts: boolean
}

/** Estado de CI y PR de la rama de una tarea. */
export interface CiStatus {
  taskId: string
  branch: string
  state: 'success' | 'failure' | 'pending' | 'none'
  checks: CiCheck[]
  pr?: CiPr
  ts: number
  error?: string
}

/** Carpeta que se puede explorar en el visor de archivos de una tarea. */
export interface FileRoot {
  name: string
  path: string
}

export interface FileEntry {
  name: string
  dir: boolean
}

export interface FileContent {
  text: string
  size: number
  binary: boolean
  /** El archivo es más grande que el límite del visor y solo se muestra el principio. */
  truncated: boolean
}

export interface RedmineResult {
  sent: number
  failed: Array<{ key: string; error: string }>
  needLogin?: boolean
  /** Avisos, p. ej. horas recortadas por el tope diario. */
  notes?: string[]
}

export interface Hunk {
  old: string | null
  new: string
}

export type ActivityKind = 'edit' | 'read' | 'run' | 'search' | 'other'

export interface Activity {
  id: string
  ts: number
  tool: string
  status: 'running' | 'ok' | 'error'
  kind: ActivityKind
  label: string
  target: string
  hunks?: Hunk[]
  detail?: string
}

/** Archivo o foto adjunto a un mensaje; vive copiado en la carpeta de datos de la app. */
export interface Attachment {
  name: string
  path: string
  image: boolean
  mime: string
  size: number
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system'
  text: string
  ts: number
  action?: 'login' | 'install'
  attachments?: Attachment[]
  /** Contexto automático que se anexó a este mensaje (solo etiquetas, para mostrarlas). */
  context?: string[]
  /** Respuesta de un agente del equipo (en vez del asistente de la conversación). */
  agentId?: string
  agentName?: string
  /** Modo efectivo con el que Nexu trató este mensaje. */
  mode?: 'ask' | 'edit' | 'plan'
  /** Plan que originó este mensaje: su tarjeta va justo debajo. */
  planId?: string
}

/** Consumo de la sesión de Claude de un chat (acumulado desde que se creó o se reinició). */
export interface ChatUsage {
  contextTokens: number // tamaño del contexto en el último turno (entrada + caché)
  contextWindow: number // ventana del modelo
  model?: string
  turns: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreateTokens: number
  costUsd: number // a precio de lista; con suscripción no se cobra aparte
  /** Copilot: solicitudes premium consumidas por esta conversación. */
  premiumRequests?: number
  durationMs: number
  updatedAt: number
}

/** Con qué se ejecuta una conversación: Claude Code, el CLI de GitHub Copilot o el CLI de Gemini (clave de API). */
export type Provider = 'claude' | 'copilot' | 'gemini'

/** Solicitud de permiso de Claude Code para usar una herramienta (p. ej. ejecutar un comando). */
export interface PermissionRequest {
  id: string
  tool: string
  /** Comando o archivo/URL que se quiere usar, recortado. */
  target: string
  /** Descripción que da Claude de lo que hará (si la hay). */
  description?: string
  /** Para comandos: la regla que «Permitir siempre» agregaría a Ajustes (ej. «git checkout»). */
  rule?: string
  ts: number
}

export type PermissionChoice = 'allow' | 'always' | 'deny'

/** Cómo se tratan los comandos de shell que no están en la lista permitida. */
export type CommandPolicy = 'ask' | 'all' | 'list'
export type MiniFormat = 'full' | 'compact' | 'timer' | 'edge'
// plan: solo lectura, propone un plan sin editar (Claude --permission-mode plan)
export type ChatMode = 'agent' | 'ask' | 'plan'

/** Copia del trabajo guardada antes de cada respuesta de la IA, para poder volver atrás. */
export interface Checkpoint {
  id: string
  ts: number
  /** Marca de tiempo del mensaje del usuario que la originó. */
  msgTs: number
  /** Confirmación (commit) de Git que guarda el estado de todos los archivos. */
  sha: string
}

/** Copia aislada del repositorio (git worktree) donde trabaja una conversación, en su propia rama. */
export interface ChatWorktree {
  dir: string
  branch: string
  base: string
  /** Raíz del repositorio original. */
  repo: string
}

/** Forma de trabajar de la IA: modo, modelo e instrucciones guardados con nombre. */
export interface AgentProfile {
  id: string
  name: string
  icon: string
  mode: ChatMode
  /** '' = el modelo predeterminado. */
  model: string
  /** Solo lectura: no puede editar ni crear archivos. */
  readOnly: boolean
  instructions: string
}

/** Tarea tipo: al crear una tarea con ella se rellenan datos y subtareas. */
export interface TaskTemplate {
  id: string
  name: string
  icon: string
  titlePrefix: string
  description: string
  priority: Priority
  estimateMin: number
  tags: string[]
  subtasks: string[]
}

/** Disposición guardada de la ventana (paneles, terminal, modo foco). */
export interface LayoutPreset {
  id: string
  name: string
  sideOpen: boolean
  sideTab: 'session' | 'files' | 'activity'
  sideW: number
  sidebarW: number
  dockOpen: boolean
  dockH: number
  focus: boolean
}

export interface SkillInfo {
  name: string
  description: string
  installed: boolean
  custom?: boolean // instalada por ti, no es del catálogo oficial
  recommended?: boolean // ayuda a Claude a trabajar con esta app
  suggested?: boolean // de otro repo; se instala solo si la pides, no entra en «instalar recomendadas»
}

export interface CheckDef {
  name: string
  cmd: string
}

export interface CheckResult {
  name: string
  cmd: string
  ok: boolean
  code: number | null
  ms: number
  output: string
  truncated: boolean
}

/** Una conversación con Claude. Una tarea puede tener varias, cada una con su propio contexto. */
export interface Chat {
  /** Proveedor de la conversación (por defecto Claude). No se puede cambiar una vez iniciada la sesión. */
  provider?: Provider
  /** Modelo elegido ('' o ausente = el predeterminado del proveedor). */
  model?: string
  /** 'agent' = actúa sin pedir permiso; 'ask' = pregunta antes de editar o ejecutar. Ausente = según la política de Ajustes. */
  mode?: ChatMode
  /** Perfil de agente aplicado (instrucciones y solo lectura vienen de él). */
  profileId?: string
  /** Copia aislada del repositorio donde trabaja esta conversación. */
  worktree?: ChatWorktree
  /** Puntos de restauración, uno por mensaje enviado (los más recientes al final). */
  checkpoints?: Checkpoint[]
  /** Aviso de límite de la cuenta ya mostrado en este chat (para no repetirlo). */
  limitHint?: string
  /** 'design' = conversación de la pestaña Diseño (no aparece entre las conversaciones normales). */
  kind?: 'design' | 'review' | 'diagram'
  taskId: string
  createdAt: number
  title?: string
  closed?: boolean // pestaña cerrada: se conserva y puede reabrirse
  sessionId: string | null
  messages: ChatMessage[]
  activity: Activity[]
  running: boolean
  /** Herramientas que Claude quiere usar y esperan tu aprobación (solo mientras responde). */
  pending?: PermissionRequest[]
  gotResult?: boolean
  cancelled?: boolean
  summarizedCount?: number
  /** Mensajes que ya quedaron cubiertos por una nota de sesión. */
  noteAt?: number
  usage?: ChatUsage
  compactions?: number
}

/** Un turno de Claude, para el panel de consumo. */
export interface UsageRecord {
  ts: number
  taskId: string
  model: string
  input: number
  output: number
  cacheRead: number
  cacheCreate: number
  costUsd: number
  /** Ausente = Claude (registros anteriores a Copilot). */
  provider?: Provider
  /** Copilot: solicitudes premium de este turno. */
  premium?: number
}

export interface LimitWindow {
  utilization: number // 0..1
  resetsAt: number // epoch en segundos
  status?: string
}

/** Límites del plan, tal como los informa Claude Code en cada respuesta. */
export interface RateLimits {
  fiveHour?: LimitWindow
  sevenDay?: LimitWindow
  updatedAt: number
}

export type FolderAccess = 'write' | 'read'

export interface GroupFolder {
  path: string
  access: FolderAccess
}

/** Conjunto de carpetas a las que Claude puede acceder además de la carpeta de la tarea. */
export interface FolderGroup {
  id: string
  name: string
  folders: GroupFolder[]
}

/** Un archivo con cambios en un repositorio (`git status --porcelain`). */
export interface GitFile {
  path: string
  orig?: string // ruta anterior en un renombrado
  index: string // estado en el área de preparación (X)
  work: string // estado en el directorio de trabajo (Y)
  staged: boolean
  unstaged: boolean
  untracked: boolean
  conflicted: boolean
}

export interface GitStatus {
  root: string
  branch: string
  upstream?: string
  ahead: number
  behind: number
  files: GitFile[]
}

export interface GitCommit {
  hash: string
  short: string
  subject: string
  author: string
  date: number
}

export interface GitBranches {
  current: string
  local: string[]
  remote: string[]
}

/** Repositorio candidato de una tarea: su carpeta y las de sus grupos. */
export interface GitRepo {
  dir: string
  name: string
  isRepo: boolean
}

export interface UndoPayload {
  tasks?: Task[]
  entries?: Entry[]
  chats?: Record<string, Chat>
}

/** Mockup HTML generado por Claude en la pestaña Diseño. */
export interface MockupFile {
  name: string
  mtime: number
  size: number
}

/** Guía de estilo del front: se inyecta en toda conversación de la pestaña Diseño para que los mockups sean coherentes. */
export interface DesignStyle {
  /** Descripción libre: personalidad, tono, colores (hex), tipografías, radios, espaciado, componentes, qué evitar. */
  brief: string
  /** Webs de referencia que Claude consulta con WebFetch. */
  links: string[]
  /** Capturas/logos de referencia (copiados a la carpeta de estilo de la app). */
  refs: { name: string; path: string }[]
}

export interface Subtask {
  id: string
  text: string
  done: boolean
}

/** Terminal que se abre desde la app: 'auto' = Windows Terminal si está instalado, si no PowerShell. */
export type TerminalKind = 'auto' | 'wt' | 'powershell' | 'cmd'

/** 'integrated' = panel de terminal dentro de la app (como VS Code); 'external' = ventana aparte. */
export type TerminalMode = 'integrated' | 'external'

export type OpenMode = 'chat' | 'desktop' | 'terminal'
export type SummaryMode = 'ai' | 'local' | 'off'

export interface Settings {
  openMode: OpenMode
  openModeChat?: boolean
  summaryMode: SummaryMode
  claudeCmd: string
  /** Reuniones: ruta del ejecutable de whisper.cpp (whisper-cli) con el que se transcribe la voz en local. */
  whisperCmd: string
  /** Reuniones: ruta del modelo de whisper.cpp (archivo ggml-*.bin). */
  whisperModel: string
  /** Reuniones: idioma hablado («es», «en»…) o «auto» para detectarlo. */
  whisperLang: string
  /** Reuniones: conservar el audio grabado tras transcribirlo (por defecto se borra). */
  meetingKeepAudio: boolean
  /** Reuniones: carpeta donde se guardan grabaciones y transcripciones. Vacío = la carpeta de datos de la app. */
  meetingsDir: string
  /** Reuniones: días que se conserva el audio (con «conservar audio» activo). 0 = indefinidamente. */
  meetingAudioDays: number
  /** Nombres y alias con los que te nombran en las reuniones, separados por comas. Vacío = se usa el de tu correo. */
  myNames: string
  /** Proponer tareas automáticamente al terminar el resumen de una reunión (nunca las crea sin que las confirmes). */
  meetingAutoTasks: boolean
  /** Comando del CLI de GitHub Copilot. */
  copilotCmd: string
  /** Comando del CLI de Gemini. La clave se lee de la variable de entorno GEMINI_API_KEY, no se guarda en la app. */
  geminiCmd: string
  /** Modelos de Copilot que se ofrecen en el selector, uno por línea. */
  copilotModels: string
  /** Comandos de shell que Claude y Copilot pueden ejecutar sin preguntar, uno por línea (ej. «git status», «npm run»). */
  allowedCommands: string
  /** ask = pregunta por los comandos fuera de la lista · all = permite todos (salvo los bloqueados) · list = solo la lista. */
  commandPolicy: CommandPolicy
  /** Solicitudes premium mensuales de tu plan de Copilot (0 = sin definir), para estimar cuántas quedan. */
  copilotQuota: number
  targetHours: number
  reminderTime: string
  idleMinutes: number
  promptTemplate: string
  gitAuthor?: string
  /** Compactación automática de Claude Code a partir de N tokens (0 = la decide Claude Code). */
  autocompactTokens: number
  /** Modelo de Claude de los chats nuevos («haiku», «sonnet», «opus»); vacío = el que use el CLI. */
  defaultChatModel?: string
  /** Proveedor de las conversaciones nuevas (Claude, Copilot o Gemini); las existentes conservan el suyo. */
  defaultProvider?: Provider
  /** Migración única que activó la compactación automática (los chats largos disparaban el consumo). */
  tokenSavingsApplied?: boolean
  /** Umbrales de contexto para las recomendaciones (en tokens). */
  contextWarnTokens: number
  contextCriticalTokens: number
  /** Aviso de escritorio cuando Claude termina y la app no está en primer plano. */
  notifyOnDone: boolean
  terminal: TerminalKind
  terminalMode: TerminalMode
  /** Al cerrar la ventana la app sigue en la bandeja (el timer no se detiene). */
  closeToTray: boolean
  /** Ventana flotante: se muestra al minimizar la principal (por defecto sí). */
  miniEnabled?: boolean
  /** Avisar al acercarse a los límites de la cuenta (por defecto sí). */
  limitAlerts?: boolean
  /** Mover la tarea a «En revisión» al abrirse su PR, y a «Hecha» al fusionarse (por defecto sí). */
  prAutoReview?: boolean
  /** Pasar al modelo más barato desde este % de uso de la cuenta (0 = nunca). */
  cheapAt?: number
  profiles?: AgentProfile[]
  taskTemplates?: TaskTemplate[]
  layouts?: LayoutPreset[]
  /** Formato: completa (chat y timer), compacta (selector y timer) o solo timer. */
  miniFormat?: MiniFormat
  /** Siempre por encima de las demás ventanas (por defecto sí). */
  miniOnTop?: boolean
  /** Ya se avisó de las skills recomendadas (solo se avisa una vez). */
  skillsPrompted?: boolean
  /** Opacidad de la ventana flotante (40–100, por defecto 100). */
  miniOpacity?: number
  /** Última posición de la ventana flotante: se recuerda al moverla. */
  miniPos?: { x: number; y: number }
  launchAtLogin: boolean
  /** Aviso matutino con el daily listo (hora HH:MM; vacío = sin aviso). */
  dailyTime: string
  /** Dirección base de Redmine (para imputar horas desde la app). */
  redmineUrl: string
  /** Actividad por defecto al imputar (texto de la lista «Activity»). */
  redmineActivity: string
  /** Proyectos de Redmine y sus tareas, leídos del formulario «Log time». */
  redmineCatalog?: RedmineCatalog
  /** Bot de Telegram: token de BotFather, activado, chat vinculado y si los avisos llevan detalle (tarea / comando). */
  telegramToken?: string
  telegramOn?: boolean
  telegramChat?: number
  telegramDetails?: boolean
  /** Conversación a la que van los mensajes escritos en Telegram. */
  telegramConv?: string
  /** Spotify: Client ID de la app del usuario, lista de enfoque (URI o enlace) y si el pomodoro la controla solo. */
  spotifyClientId?: string
  /** Calendario de Outlook (Microsoft Graph): Client ID de tu app de Azure, inquilino (common, organizations o un id) y minutos de aviso antes de cada reunión (0 = sin aviso). */
  outlookClientId?: string
  /** Permitir que Claude consulte páginas web (WebFetch y WebSearch) en todos los chats; por defecto sí. */
  claudeWeb?: boolean
  /** Personal AI en el chat: antepone al mensaje los recuerdos confirmados relevantes (datos, no instrucciones). Por defecto desactivado; desactivarlo no borra nada. */
  personalAi?: boolean
  /** Sitios guardados para los paneles «Web». */
  webLinks?: WebLink[]
  outlookTenant?: string
  meetingRemindMin?: number
  spotifyFocusUri?: string
  spotifyAuto?: boolean
  /** Letra en dos líneas bajo el reproductor de la barra superior (activada si no se dice lo contrario). */
  spotifyLyricsBar?: boolean
  /** Dispositivo elegido para reproducir (id y nombre: el id cambia en el reproductor web, el nombre sirve de respaldo). */
  spotifyDeviceId?: string
  spotifyDeviceName?: string
  /** Token de GitHub (opcional): si está vacío se usa el del Administrador de credenciales de Git. */
  githubToken?: string
  /** Plantillas de prompts; ausente = las predeterminadas. */
  promptTemplates?: PromptTemplate[]
  /** Contexto que se anexa por defecto a cada mensaje. */
  defaultContext?: ContextKind[]
  /** Indicaciones propias para la revisión de código (convenciones del equipo, qué vigilar). */
  reviewInstructions?: string
  /** Guardar una nota de sesión sola al cerrar una conversación con actividad. */
  autoSessionNotes?: boolean
  /** Rama base de los PR cuando no se puede detectar. */
  baseBranch?: string
  /** Buscar y descargar versiones nuevas sola (por defecto sí). */
  autoUpdate?: boolean
  /** Token de GitHub de solo lectura para actualizar desde un repositorio privado (si no, se usa GH_TOKEN). */
  updateToken?: string
  /** Copia de la apariencia (temas, tipografía, menú…); la interfaz la valida al leerla. */
  appearance?: Record<string, unknown>
  /** Perfil de uso elegido (qué módulos se muestran), módulos extra activados a mano y si se pregunta al abrir. */
  profile?: { mode?: string; extras?: string[]; ask?: boolean }
}

export interface TelegramStatus {
  running: boolean
  linked: boolean
  bot?: string
  error?: string
}

/** Reunión del calendario (solo lectura). Las fechas son milisegundos. */
export interface CalEvent {
  id: string
  title: string
  start: number
  end: number
  allDay: boolean
  /** Ocupa tu tiempo (no es «libre»). */
  busy: boolean
  tentative?: boolean
  joinUrl?: string
  webLink?: string
  location?: string
  organizer?: string
}
export interface CalendarStatus {
  configured: boolean
  connected: boolean
  error?: string
  syncedAt?: number
}
export interface CalendarSave {
  clientId: string
  tenant: string
  remindMin: number
}
/** Tiempo reservado para trabajar en una tarea. */
export interface FocusBlock {
  id: string
  taskId: string
  start: number
  end: number
  /** Ya se avisó de que llegó la hora. */
  notified?: boolean
}

export interface FintocStatus {
  configured: boolean
  mode?: 'live' | 'test' | 'desconocido'
}
/** `login_required` = el banco rechazó las credenciales y hay que reconectar (Fintoc no expone fecha de vencimiento). */
export type FintocLinkStatus = 'active' | 'inactive' | 'login_required'
export interface FintocLink {
  id: string
  status: FintocLinkStatus
  mode: 'live' | 'test'
  institution: string
  country: string
  username: string
  holderType: string
  /** RUT del titular (sociedad); vacío si Fintoc no lo informa. */
  holderId: string
  createdAt: number
  lastRefreshedAt: number | null
  refreshStatus: string | null
}
export interface FintocLinks {
  links: FintocLink[]
  fetchedAt: number
  /** Ids de links para los que hay un link_token guardado (necesario para refrescar y ver cuentas/movimientos). */
  tokenIds: string[]
  /** Nombre de cada sociedad por RUT (aprendido de las cuentas o puesto a mano). */
  holderNames: Record<string, string>
}
/** Evento de Fintoc que requiere atención: credenciales cambiadas o refresh fallido/rechazado. */
export interface FintocAlert {
  id: string
  type: 'credentials_changed' | 'refresh_failed' | 'refresh_rejected'
  createdAt: number
  linkId: string | null
  accountId: string | null
  /** Motivo (public_error del refresh intent) si Fintoc lo informa. */
  reason: string | null
}
export interface FintocAccount {
  id: string
  name: string
  number: string
  type: string
  currency: string
  holderName: string
  /** Importes en la unidad mínima de la moneda (CLP sin decimales). */
  available: number | null
  current: number | null
  refreshedAt: number | null
  refreshStatus: string | null
}
export interface FintocLinkDetail {
  linkId: string
  hasToken: boolean
  accounts: FintocAccount[]
  events: FintocAlert[]
}
export interface FintocRefreshResult {
  id: string
  status: string
}
export interface FintocMovement {
  id: string
  amount: number
  currency: string
  postDate: number
  transactionDate: number | null
  description: string
  comment: string
  referenceId: string
  type: string
  status: string
  /** Movimiento aún no confirmado por el banco (puede cambiar o desaparecer). */
  pending: boolean
  counterpart: string
  counterpartId: string
  counterpartAccount: string
}
export interface FintocMovementsQuery {
  linkId: string
  accountId: string
  /** yyyy-mm-dd */
  since: string
  until: string
}
export interface FintocMovements {
  movements: FintocMovement[]
  /** true si se alcanzó el tope de páginas y faltan movimientos. */
  truncated: boolean
}

export interface SpotifyStatus {
  configured: boolean
  connected: boolean
  error?: string
}
export interface SpotifyNow {
  playing: boolean
  title: string
  artist: string
  /** Carátula (URL) y progreso en milisegundos. */
  art?: string
  progressMs?: number
  durationMs?: number
  device?: string
  /** Volumen del dispositivo (0-100); no viene si el dispositivo no permite cambiarlo desde la API. */
  volume?: number
}
/** Letra de una canción: sincronizada (tiempo en ms por línea) o, si no existe, texto plano. */
export interface SpotifyLyrics {
  synced?: { t: number; text: string }[]
  plain?: string
}
export type SpotifyAction = 'play' | 'pause' | 'next' | 'prev' | 'focus'
/** Dispositivo en el que puede sonar Spotify (este equipo, el móvil, un altavoz…). */
export interface SpotifyDevice {
  id: string
  name: string
  type: string
  active: boolean
}
/** Canción de un resultado de búsqueda. */
export interface SpotifyTrack {
  uri: string
  title: string
  artist: string
  album: string
  art?: string
  durationMs: number
}
/** Playlist de un resultado de búsqueda o de la biblioteca del usuario. */
export interface SpotifyPlaylist {
  uri: string
  name: string
  owner: string
  art?: string
}
export interface SpotifySearchResult {
  tracks: SpotifyTrack[]
  playlists: SpotifyPlaylist[]
}

/** Proyecto de Redmine (por nombre) con su id y las tareas conocidas. */
/** Avance de la lectura de proyectos y tareas de Redmine (se emite mientras corre y al terminar). */
export interface RedmineProgress {
  running: boolean
  step: string
  done: number
  /** 0 = aún no se sabe cuánto falta */
  total: number
  error?: string
  result?: string
}

export type RedmineCatalog = Record<string, { id: string; issues: Array<{ id: string; label: string }> }>

/** Agente del equipo: un Claude con su propio prompt de sistema, modelo y skills. */
export interface TeamAgent {
  id: string
  name: string
  emoji: string
  color: string
  model: 'haiku' | 'sonnet' | 'opus'
  prompt: string
  skills: string[]
  /** Puede leer y modificar archivos de `workdir` (agente desarrollador). Sin carpeta elegida no se ejecuta. */
  canEdit?: boolean
  workdir?: string
  /** Documentos de referencia fijos (p. ej. una estimación previa para el estimador): se le pasan en cada encargo. */
  refs?: Attachment[]
  /** Apariencia del robot (opcional: los agentes antiguos usan los valores por defecto). */
  look?: RobotLook
}

export interface RobotLook {
  head?: 'redonda' | 'cuadrada' | 'tv' | 'domo'
  eyes?: 'pixel' | 'redondos' | 'visor' | 'felices' | 'enojados' | 'dormidos' | 'estrellas' | 'guino'
  antenna?: 'bola' | 'doble' | 'helice' | 'ninguna'
  acc?: 'ninguno' | 'gorro' | 'sombrero' | 'corona' | 'audifonos' | 'lentes' | 'orejas' | 'halo' | 'cuernos' | 'parche' | 'gafasSol'
  /** Boca bajo la pantalla; 'ninguna' deja solo los ojos. */
  mouth?: 'ninguna' | 'sonrisa' | 'neutral' | 'o' | 'diente'
  cheeks?: 'ninguno' | 'rubor' | 'pecas'
  /** Ropa sobre el cuerpo. */
  outfit?: 'ninguna' | 'corbata' | 'mono' | 'bufanda' | 'capa' | 'delantal' | 'chaleco' | 'hoodie'
}

/** Personaje del usuario: rasgos que el avatar dibuja en capas. Los opcionales se añadieron después. */
export interface TeamCharacter {
  name: string
  role: string
  skin: string
  hair: 'corto' | 'rizado' | 'gorro' | 'largo' | 'mono' | 'rapado' | 'cresta' | 'calvo' | 'raya' | 'ondulado' | 'afro' | 'melena' | 'coleta' | 'trenzas' | 'flequillo' | 'undercut' | 'despeinado'
  /** 'barba' es heredado: ahora va en `facial`. */
  gear: 'ninguno' | 'lentes' | 'sol' | 'audifonos' | 'gorra' | 'aretes' | 'barba' | 'orejas' | 'lazo' | 'halo' | 'corona' | 'bandana' | 'sombrero' | 'cinta' | 'mascarilla' | 'parche' | 'collar' | 'flor' | 'cuernos' | 'monoculo' | 'gorroNavidad' | 'astas'
  outfit: 'sudadera' | 'camisa' | 'bata' | 'polera' | 'chaqueta' | 'traje' | 'capucha' | 'overol' | 'delantal' | 'bufanda' | 'rayas' | 'hawaiana' | 'vestido' | 'kimono' | 'armadura' | 'camiseta' | 'jersey' | 'santa' | 'blusa' | 'top' | 'vestidoLargo' | 'falda'
  /** Cuerpo del personaje; cambia las prendas que se ofrecen primero. Los personajes antiguos no lo traen (= hombre). */
  gender?: 'hombre' | 'mujer'
  /** Color del accesorio (si no, el propio de cada uno). */
  gearColor?: string
  /** Segundo accesorio, con su propio color. */
  gear2?: TeamCharacter['gear']
  gear2Color?: string
  hairColor?: string
  eyeColor?: string
  outfitColor?: string
  mouth?: 'sonrisa' | 'grande' | 'neutral' | 'sorpresa' | 'lengua' | 'enojada'
  face?: 'normal' | 'pecas' | 'rubor' | 'lunar' | 'cicatriz'
  facial?: 'ninguno' | 'barba' | 'bigote' | 'perilla'
  /** Pantalón (largo o corto) y su color. */
  pants?: 'largo' | 'corto'
  pantsColor?: string
  /** Calzado y su color. */
  shoes?: 'zapatillas' | 'botas' | 'formales'
  shoesColor?: string
  /** Cinturón y su color. */
  belt?: 'ninguno' | 'fino' | 'ancho' | 'hebilla'
  beltColor?: string
}

/** Equipo de agentes + personaje + adornos de la sala (ids de adorno, en orden de colocación). */
export interface AgentTeam {
  character: TeamCharacter
  agents: TeamAgent[]
  /** Obsoleto: adornos en emoji. Se migran a `props` al abrir la vista. */
  decor: string[]
  /** Objetos colocados libremente en la sala (x/y en % de la sala, anclados por el centro). */
  props?: TeamProp[]
  /** Chat general del equipo: cada solicitud y la respuesta del agente al que se asignó (últimos 60). */
  chat?: TeamChatMsg[]
  /** Plantillas de estimación que reemplazan a las de por defecto (vacío = usar la de por defecto). */
  estimateTemplates?: { technical?: string; commercial?: string }
  /** Varias conversaciones; si existe, sustituye a `chat` (que se migra a la primera). */
  chats?: TeamConv[]
  activeChat?: string
}

/** Un paso del guion de un video: la acción en la página, lo que se narra y el subtítulo. */
export interface VideoStep {
  action: 'goto' | 'click' | 'fill' | 'press' | 'scroll' | 'wait'
  /** Selector CSS/Playwright (click, fill, press); URL en goto; píxeles en scroll; ms en wait. */
  target?: string
  value?: string
  /** Texto que se narra con la voz del sistema (y se muestra como subtítulo). */
  say: string
  /** Nº de la instrucción del paso a paso a la que responde este paso (0 = intro/cierre). */
  item?: number
  /** Cámara en clic/escritura: auto (según el tamaño del control), off (sin zoom) o in (fuerza el acercamiento). */
  zoom?: 'off' | 'in'
}

/** Credenciales de prueba para entrar a la app antes de grabar. Nunca se guardan en disco. */
export interface VideoLogin {
  user: string
  password: string
  /** Opcional: si la pantalla de entrada no es la URL de la app. */
  loginUrl?: string
  /** Si es true el video empieza sin sesión y el guion incluye los pasos de login (usa {{usuario}} y {{contraseña}}). */
  showLogin?: boolean
}

export interface VideoProject {
  id: string
  title: string
  url: string
  goal: string
  steps: VideoStep[]
  createdAt: number
  /** Nombre del MP4 final dentro de la carpeta del proyecto; vacío hasta que se graba. */
  file: string
  /** Campos del formulario de este video (se guardan para no perderlos). Nunca incluyen credenciales. */
  notes?: string
  model?: string
  useLogin?: boolean
  showLogin?: boolean
  loginUrl?: string
  style?: string
  /** Voz de la narración: dalia, jorge, elvira, alvaro (neuronales, en línea) o sapi (local). */
  voice?: string
  /** Hay una grabación guardada (video sin zoom ni subtítulos + audios): permite reajustar el zoom sin volver a grabar. */
  session?: boolean
  /** Cambia con cada montaje; evita que el reproductor muestre una versión en caché. */
  rev?: number
}

/** Avance de la generación del guion o de la grabación. */
export interface VideoProgress {
  id: string
  text: string
  /** Fotograma JPEG en base64 de lo que se está grabando (vista en vivo); sin texto de avance. */
  frame?: string
}

/** Línea de progreso en vivo de un agente (herramienta que usa o fase del plan). */
export interface TeamProgress {
  agentId: string
  text: string
}

/** Una conversación del chat de equipo. */
export interface TeamConv {
  id: string
  name: string
  msgs: TeamChatMsg[]
  /** Carpeta del proyecto de esta conversación: la usan todos los agentes. */
  workdir?: string
}

export interface TeamChatMsg {
  id: string
  role: 'user' | 'agent' | 'system'
  text: string
  at: number
  /** Agente que respondió (role 'agent') o al que se asignó la solicitud. */
  agentId?: string
  /** Por qué se eligió ese agente (lo explica el enrutador). */
  reason?: string
  /** Archivos adjuntos a la solicitud (role 'user'). */
  attachments?: Attachment[]
}

export interface TeamOrchestration {
  steps: Array<{ agentId: string; instruction: string; output: string }>
  summary: string
}

export interface TeamProp {
  id: string
  /** Clave del asset (planta, gato, sofá…). */
  k: string
  x: number
  y: number
  /** Escala 0.6–2. */
  s: number
  flip?: boolean
}

/** Diseño de arquitectura guiado por Claude: de la aclaración de requisitos a opciones, decisión y ADR. */
export interface ArchDoc {
  id: string
  title: string
  /** Tipo de solución: 'app-web', 'api', 'integracion', 'datos', 'automatizacion', 'otro'… */
  kind: string
  /** Alcance: prototipo/pequeño, mediano o grande/producción. */
  scope: 'small' | 'medium' | 'large'
  /** Carpeta de un proyecto existente (opcional): Claude la lee para proponer algo coherente con lo que ya hay. */
  dir: string
  brief: string
  messages: { role: 'user' | 'assistant'; text: string; at: number }[]
  createdAt: number
  updatedAt: number
}

/** Progreso de una lección de «Aprender»; el temario está en `shared/courses.ts`. */
export interface LessonState {
  /** lección redactada por la IA (se guarda para no volver a pagarla) */
  text?: string
  generatedAt?: number
  done?: boolean
}

/** Tipos de diagrama: los cinco primeros se dibujan con Mermaid (texto); BPMN usa un modelador gráfico (XML). */
export type DiagramType = 'flow' | 'sequence' | 'class' | 'state' | 'er' | 'bpmn'

/** Diagrama guardado. `code` es Mermaid o XML BPMN según `type`; `convId` es la conversación con la IA que lo ayuda a generarlo. */
export interface Diagram {
  id: string
  title: string
  type: DiagramType
  code: string
  taskId?: string
  convId?: string
  createdAt: number
  updatedAt: number
}

export interface DB {
  diagrams?: Diagram[]
  architectures?: ArchDoc[]
  /** Progreso en «Aprender», por id de lección. */
  learning?: Record<string, LessonState>
  designStyle?: DesignStyle
  tasks: Task[]
  entries: Entry[]
  settings: Settings
  lastReminderDay: string
  paused: string | null
  chats: Record<string, Chat>
  groups: FolderGroup[]
  usage: UsageRecord[]
  /** Comandos / disponibles, informados por Claude Code en cada respuesta. */
  commands?: string[]
  /** Cambios a mano en la imputación de Redmine, por día y por línea (se quitan al imputar). */
  rmDrafts?: Record<string, Record<string, RedmineDraft>>
  /** Imputaciones manuales pendientes por día (no vienen del timer). */
  rmManual?: Record<string, RedmineManualLine[]>
  limits?: RateLimits
  heartbeat?: number
  lastDailyDay?: string
  /** Centro de notificaciones: lo que la app avisó (también lo que no llegó a mostrarse como aviso del sistema). */
  notifications?: AppNotification[]
  agentTeam?: AgentTeam
  /** Bloques de tiempo reservados para una tarea (solo locales, no se escriben en el calendario). */
  focusBlocks?: FocusBlock[]
}

/** Tarea nueva o parcial: sin id se crea una nueva. */
export type TaskInput = Partial<Task>
export type EntryPatch = Partial<Entry> & { id: string }

/** Sesión del apartado social (Supabase Auth, independiente del acceso a la app). */
export interface SocialStatus {
  signedIn: boolean
  email?: string
  name?: string
  /** cuenta creada pero sin confirmar: falta el código que llegó al correo */
  pending?: boolean
  id?: string
}
/** Publicación del feed social. */
export interface SocialPost {
  id: string
  userId: string
  author: string
  body: string
  createdAt: string
  mine: boolean
}

/** Mascota que acompaña a una persona en la plaza: `kind` es el emoji del animal. */
export interface SocialPet {
  kind: string
  name: string
  /** sigue = va tras su dueño · libre = pasea sola por la plaza · quieta = se queda donde está (se la llama para que vuelva) */
  mode?: 'sigue' | 'libre' | 'quieta'
  /** Celda de la cama (pieza `q` del mapa) que le has asignado: solo la usa tu cliente, que es quien simula la mascota. */
  bed?: { x: number; y: number }
  /** Sombrero/gorro, ropa del cuerpo y complemento del cuello (ver PET_HATS, PET_WEARS y PET_NECKS). Los ven todos. */
  hat?: string
  wear?: string
  neck?: string
}
/** Prendas de la mascota: id → etiqueta. */
export const PET_HATS: Array<[string, string]> = [['ninguno', 'Sin gorro'], ['santa', '🎅 Gorro de Papá Noel'], ['astas', '🦌 Astas de reno'], ['fiesta', '🎉 Gorro de fiesta'], ['corona', '👑 Corona'], ['copa', '🎩 Sombrero de copa'], ['lazo', '🎀 Lazo'], ['aureola', '😇 Aureola']]
export const PET_WEARS: Array<[string, string]> = [['ninguno', 'Sin ropa'], ['jersey', '🎄 Jersey navideño'], ['capa', '🦸 Capa'], ['chaleco', '🦺 Chaleco'], ['rayas', 'Camiseta de rayas']]
export const PET_NECKS: Array<[string, string]> = [['ninguno', 'Nada'], ['bufanda', '🧣 Bufanda'], ['campana', '🔔 Collar con cascabel'], ['pajarita', '🎀 Pajarita'], ['guirnalda', '✨ Guirnalda']]
/** Conjunto navideño completo de un clic. */
export const PET_XMAS = { hat: 'santa', wear: 'jersey', neck: 'campana' }
export const PET_MODES = ['sigue', 'libre', 'quieta']
/** Qué hace la mascota ahora mismo (se emite con su posición para que los demás la vean igual). */
export const PET_STATES = ['idle', 'sit', 'sleep', 'eat']
/** Animales disponibles para crear una mascota. */
export const PET_KINDS = ['🐱', '🐶', '🐰', '🐥', '🦊', '🐹', '🐭', '🐢', '🐲', '🦜', '⚡']

/** Persona conectada a la plaza social: su personaje y dónde está (x/y en celdas del mapa, ver plazaMap.ts). */
export interface SocialPeer {
  id: string
  name: string
  /** Mascota que la acompaña (opcional). */
  pet?: SocialPet
  /** Habitación (despacho 1–6) de la que se ha adueñado, y cuándo: ante un choque gana quien la reclamó antes. */
  room?: number
  roomAt?: number
  x: number
  y: number
  character: TeamCharacter
  /** Estilo de dibujo elegido en Apariencia (clasico, chibi, plano, pixel, kawaii). */
  style?: string
  /** Cómo está: se muestra junto al nombre. */
  status?: PresenceStatus
  /** Tarea en la que trabaja (solo si decidió compartirla). */
  task?: string
  /** Sentado en un asiento: lo decide quien se sienta, así todos lo ven igual. */
  sit?: boolean
  /** Micro, cámara, pantalla y llamada de la sala: quien lo tiene activo avisa para que se conecte la gente cercana. */
  media?: SocialMedia
}
export interface SocialMedia {
  mic?: boolean
  cam?: boolean
  share?: boolean
  call?: boolean
  /** interruptores que esta persona ha tocado: [clave, 1 encendido | 0 apagado, marca de tiempo]. Clave = "x,y" de una lámpara o "zN" de una sala sin lámparas */
  lights?: [string, number, number][]
  /** ordenadores (celdas "x,y" de escritorio) que esta persona dejó encendidos a mano */
  pcs?: string[]
}
/** Mensaje de señalización WebRTC (oferta, respuesta, candidatos…) de un compañero. */
export interface SocialRtc {
  id: string
  data: unknown
}
/** Mensaje del combate 1vs1 entre dos compañeros (solo lo recibe su destinatario). Ver shared/battle.ts. */
export interface SocialBattle {
  /** Quién lo envía. */
  id: string
  kind: 'invite' | 'accept' | 'start' | 'decline' | 'pick' | 'cancel'
  /** Identificador del combate. */
  bid: string
  /** invite: semilla del azar · accept/invite: animal y nombre de la mascota · pick: turno y acción. */
  data?: unknown
}
export interface ScreenSource {
  id: string
  name: string
  thumb: string
}
export type PresenceStatus = 'disponible' | 'ocupado' | 'reunion' | 'fuera'
/** Diagrama compartido de la llamada: el modelo completo en JSON (quien edita lo reenvía entero). */
export interface SocialBoard {
  id: string
  type: string
  code: string
}
/** Toque de un compañero para llamar tu atención. */
export interface SocialBuzz {
  id: string
}
/** Reacción rápida sobre un personaje. */
export interface SocialEmote {
  id: string
  emoji: string
}
/** Alguien cambió la oficina: llega el diseño completo. */
export interface SocialLayout {
  id: string
  obj: string[]
  floor: string[]
  rot?: string[]
}
/** Oficina con dueño, guardada en el servidor: sigue siendo suya (con su mascota) aunque esté desconectado. */
export interface SocialOffice {
  room: number
  owner: string
  name: string
  pet?: SocialPet
  /** instante de la reclamación (ms) */
  at: number
}
export interface SocialOffices {
  /** false = falta ejecutar supabase/schema.sql: las oficinas funcionan como antes, solo mientras estás conectado */
  ready: boolean
  admin: boolean
  offices: SocialOffice[]
}

/** Imagen o nota de voz adjunta a un mensaje (data URL pequeño: viaja por el canal en tiempo real). */
export interface SocialAttach {
  kind: 'img' | 'voice'
  data: string
  /** duración de la nota de voz, en segundos */
  secs?: number
}
export interface SocialSay {
  id: string
  text: string
  attach?: SocialAttach
  /** Mensaje para toda la oficina; si no, solo lo oye quien está cerca. */
  all?: boolean
  /** Mensaje privado: solo lo ven quien lo envía y este destinatario. */
  to?: string
}
/** Posición de alguien que camina (llega por broadcast, unas 10 veces por segundo). */
export interface SocialMove {
  id: string
  x: number
  y: number
  /** Velocidad en celdas/s: el receptor proyecta la posición entre mensajes. */
  vx?: number
  vy?: number
  sit?: boolean
  /** Solo en las mascotas (id `pet:<dueño>`): idle · sit · sleep · eat. */
  st?: string
}

export interface IpcChannels {
  state: { args: []; ret: DB }
  'task:save': { args: [TaskInput]; ret: void }
  'task:delete': { args: [string]; ret: void }
  'task:prompt': { args: [string]; ret: string }
  'timer:start': { args: [string]; ret: void }
  'timer:stop': { args: []; ret: void }
  'timer:pause': { args: []; ret: void }
  'timer:resume': { args: []; ret: void }
  'chat:worktree': { args: [string, 'create' | 'remove' | 'merge']; ret: string } // aislar la conversación en su propia rama; devuelve un mensaje para mostrar
  'chat:worktreeInfo': { args: [string]; ret: { dir: string; branch: string; base: string; changed: number; ahead: number; exists: boolean } | null }
  'chat:restore': { args: [string, string]; ret: string } // vuelve los archivos al punto de restauración
  'check:list': { args: [string]; ret: CheckDef[] }
  'check:run': { args: [string, string, string | undefined]; ret: CheckResult }
  'skills:list': { args: []; ret: SkillInfo[] }
  'skills:install': { args: [string]; ret: string }
  'skills:remove': { args: [string]; ret: string }
  'skills:installRecommended': { args: []; ret: string }
  'window:skills': { args: []; ret: void } // abre la ventana del catálogo de skills
  'calendar:status': { args: []; ret: CalendarStatus }
  'calendar:save': { args: [CalendarSave]; ret: CalendarStatus }
  'calendar:connect': { args: []; ret: CalendarStatus }
  'calendar:disconnect': { args: []; ret: CalendarStatus }
  'calendar:events': { args: [boolean?]; ret: CalEvent[] } // true = volver a consultar ahora
  'focus:save': { args: [Partial<FocusBlock> & { taskId: string; start: number; end: number }]; ret: FocusBlock }
  'focus:delete': { args: [string]; ret: void }
  'web:attach': { args: [string, number, 'web' | 'wsp']; ret: boolean } // la página <webview> del panel ya está lista: id del panel e id de su WebContents
  'web:active': { args: [string]; ret: void } // esta página es la que se está viendo (la que lee Claude)
  'whatsapp:visible': { args: [boolean]; ret: void }
  'assistant:plan': { args: [string]; ret: AssistantPlan }
  'assistant:read': { args: [string | null, string]; ret: string } // dirección (null = página a la vista) y pregunta
  'launch:run': { args: [string, string?]; ret: string[] } // tarea y, opcionalmente, un elemento; devuelve los errores
  'file:pick': { args: [('app' | 'file')?]; ret: string | null }
  'notes:list': { args: []; ret: Note[] }
  'notes:save': { args: [NoteInput]; ret: Note }
  'notes:delete': { args: [string]; ret: void }
  'notes:image': { args: [string, string, string]; ret: string } // nota, tipo MIME y contenido en base64 -> dirección de la imagen
  'memory:search': { args: [string, number?]; ret: MemoryHit[] } // consulta en lenguaje natural y nº máximo de resultados
  'memory:status': { args: []; ret: MemoryStatus }
  'memory:reindex': { args: [boolean?]; ret: void } // true = desde cero; si no, solo lo que cambió
  'memory:remember': { args: [string, string?]; ret: true } // texto y título: guarda una decisión o dato a recordar (true para distinguir el éxito del error en `ui.run`)
  'memory:roots': { args: [string[]]; ret: void } // carpetas extra a indexar (además de las de las tareas)
  'memory:route': { args: [string]; ret: RouteResult } // una instrucción: decide la intención y recupera el contexto que toca
  'memory:vote': { args: [string, number]; ret: true } // ruta del fragmento y voto (+1 útil, −1 no, 0 quitar)
  'memory:metrics': { args: []; ret: MemoryMetrics }
  'news:state': { args: []; ret: NewsState }
  'news:refresh': { args: [boolean?]; ret: void } // recoge ahora; true = además regenera el resumen de hoy (segundo plano)
  'news:config': { args: [NewsConfig]; ret: void }
  'news:read': { args: [string | null]; ret: void } // marca una novedad (o todas, con null) como leída
  'memory:export': { args: []; ret: string | null } // guarda el conocimiento (recuerdos, chats, notas, docs; sin código) en un archivo; devuelve la ruta o null si se cancela
  'memory:import': { args: []; ret: number | null } // carga un archivo exportado; devuelve cuántos elementos o null si se cancela
  'personal:status': { args: []; ret: PersonalStatus }
  'personal:facts': { args: [FactFilter?]; ret: PersonalFact[] }
  'personal:fact-create': { args: [FactInput]; ret: FactResult } // las inferencias siempre entran como «propuesto»
  'personal:fact-confirm': { args: [number]; ret: PersonalFact } // solo el usuario confirma: propuesto → confirmado
  'personal:fact-update': { args: [number, FactPatch]; ret: PersonalFact } // corrección explícita del usuario
  'personal:fact-invalidate': { args: [number]; ret: PersonalFact } // → obsoleto
  'personal:fact-replace': { args: [number, FactInput]; ret: PersonalFact } // el anterior queda «reemplazado» y enlazado al nuevo
  'personal:fact-delete': { args: [number]; ret: true }
  'personal:fact-provenance': { args: [number]; ret: FactProvenance }
  'personal:episodes': { args: [EpisodeFilter?]; ret: PersonalEpisode[] }
  'personal:episode-create': { args: [EpisodeInput]; ret: PersonalEpisode }
  'personal:episode-delete': { args: [number]; ret: true }
  'personal:observations': { args: [ObservationFilter?]; ret: PersonalObservation[] }
  'personal:observation-create': { args: [ObservationInput]; ret: PersonalObservation }
  'personal:task-events': { args: [TaskEventFilter?]; ret: PersonalTaskEvent[] } // solo lectura
  'personal:exclusions': { args: []; ret: PersonalExclusion[] }
  'personal:exclusion-add': { args: [ExclusionInput]; ret: ExclusionResult } // además elimina/invalida lo ya derivado
  'personal:exclusion-remove': { args: [number]; ret: true } // deja de excluir hacia delante; lo eliminado no se recupera
  'personal:backup': { args: []; ret: PersonalBackup | null } // copia ahora (null si ya hay una de hoy)
  'personal:backups': { args: []; ret: PersonalBackup[] } // diarias e instantáneas
  'personal:restore': { args: [string]; ret: true } // nombre de una copia de la lista; antes guarda una instantánea de lo actual
  'personal:context-preview': { args: [string]; ret: PersonalContextReport } // mensaje -> qué recuerdos se usarían (no escribe nada; respeta el ajuste)
  'personal:context-last': { args: [string]; ret: PersonalContextReport | null } // conversación -> recuerdos usados en su último mensaje
  'personal:pk-active': { args: [string]; ret: number | null } // Hito 2: ámbito (`conv:<id>` | `chat:<id>`) -> proyecto elegido explícitamente
  'personal:pk-select': { args: [string, number | null]; ret: number | null } // elegir/quitar el proyecto activo; solo repos autorizados y analizables
  'personal:pk-inspect': { args: [string, string?]; ret: PersonalPkInspect } // mensaje [+ conversación] -> qué recuperaría (no escribe ni aprende)
  'personal:brain': { args: [BrainFilter?]; ret: BrainView } // refresca (sin IA) y lista conocimiento y recomendaciones con sus relaciones
  'personal:brain-resolve': { args: [number, BrainAction, { text?: string; resolution?: 'replace' | 'keep-both'; reason?: string }?]; ret: true } // decisión explícita del usuario
  'personal:brain-vulns': { args: []; ret: BrainScan } // consulta OSV.dev; salen nombres y versiones de paquetes, solo cuando el usuario lo pide
  'personal:brain-extract': { args: [number]; ret: { added: number } } // pide a Claude (Haiku) las decisiones de la conversación de un conocimiento; quedan pendientes
  'personal:brain-history': { args: [number]; ret: BrainChange[] } // cambios de un conocimiento, del más reciente al más antiguo
  'personal:brain-plan': { args: [number]; ret: { convId: string; planId: string } } // recomendación -> plan supervisado (sin aprobar)
  'personal:pk-proposals': { args: [PersonalPkStatus?]; ret: PersonalPkProposal[] } // propuestas de aprendizaje (por defecto pendientes)
  'personal:pk-resolve': { args: [number, 'confirm' | 'reject', PersonalPkResolveOpts?]; ret: PersonalPkProposal } // decisión explícita del usuario
  'personal:pk-entries': { args: [number, boolean?]; ret: PersonalPkEntry[] } // conocimiento confirmado de un proyecto (true = con reemplazados)
  'personal:pk-history': { args: [number]; ret: PersonalPkHistory[] }
  'personal:pk-brain': { args: [number]; ret: PersonalBrain } // lo que se sabe unido a los archivos que nombra; solo lectura
  'personal:pk-retract': { args: [number, number]; ret: true } // (proyecto, entrada): retira una entrada confirmada
  'personal:pk-overview': { args: [number]; ret: PersonalPkOverview } // Hito 3: resumen arquitectónico acumulado (con vigencia y procedencia) de un proyecto autorizado; solo lectura
  'personal:projects': { args: []; ret: PersonalProject[] } // carpetas autorizadas (techo global)
  'personal:project-add': { args: [PersonalProjectInput]; ret: PersonalProject } // la ruta se canonicaliza en main; por defecto solo lectura
  'personal:project-set-access': { args: [number, PersonalProject['access']]; ret: PersonalProject } // bajarlo recorta al instante a todas las conversaciones
  'personal:project-remove': { args: [number]; ret: true } // no borra nada del disco
  'personal:pi-repos': { args: []; ret: PersonalPiRepo[] } // proyectos registrados para análisis (estado real; también reanuda purgas interrumpidas)
  'personal:pi-register': { args: [number]; ret: PersonalPiRepo } // id de un proyecto YA autorizado; no lee archivos
  'personal:pi-unregister': { args: [number]; ret: true } // borra lo derivado; el proyecto sigue autorizado y el disco no se toca
  'personal:pi-scan': { args: [number, boolean?]; ret: PersonalPiScan } // lanza una pasada de descubrimiento (id de proyecto; `true` = profunda). No acepta rutas
  'personal:pi-scan-cancel': { args: [number]; ret: boolean }
  'personal:pi-scan-status': { args: [number]; ret: PersonalPiScan }
  'personal:pi-analyze': { args: [number]; ret: PersonalPiAnalysis } // lanza una pasada de verificación/análisis del catálogo (solo id de proyecto)
  'personal:pi-analyze-cancel': { args: [number]; ret: boolean }
  'personal:pi-analyze-status': { args: [number]; ret: PersonalPiAnalysis }
  // S3.6: consultas del conocimiento (solo lectura; solo el id del proyecto + filtros acotados; sin rutas ni SQL)
  'personal:pi-files': { args: [number, PersonalPiFilesQuery?]; ret: PersonalPiPage<PersonalPiFileRow> }
  'personal:pi-symbols': { args: [number, PersonalPiSymbolsQuery?]; ret: PersonalPiPage<PersonalPiSymbolRow> }
  'personal:pi-relations': { args: [number, PersonalPiRelationsQuery?]; ret: PersonalPiPage<PersonalPiRelationRow> }
  'personal:pi-item': { args: [number, string]; ret: PersonalPiItemDetail }
  'personal:pi-graph': { args: [number, PersonalPiGraphQuery]; ret: PersonalPiGraph }
  'personal:pi-network': { args: [number]; ret: PersonalPiNetwork }
  'personal:convs': { args: [PersonalConvFilter?]; ret: PersonalConversation[] }
  'personal:conv-create': { args: [PersonalConvInput?]; ret: PersonalConversation }
  'personal:conv-get': { args: [string]; ret: PersonalConvDetail | null }
  'personal:conv-update': { args: [string, PersonalConvPatch]; ret: PersonalConversation }
  'personal:conv-archive': { args: [string, boolean?]; ret: PersonalConversation } // true archiva, false restaura
  'personal:conv-delete': { args: [string]; ret: true }
  'personal:conv-send': { args: [string, string]; ret: PersonalConvMessage } // devuelve el mensaje guardado; la respuesta llega por onPersonalRun
  'personal:conv-cancel': { args: [string]; ret: boolean }
  'personal:conv-running': { args: []; ret: string[] }
  'personal:conv-effective': { args: [string]; ret: PersonalEffective } // permiso efectivo calculado en main
  // Hito 4: planes supervisados. El renderer solo manda ids, la petición y el hash que vio; rutas, permisos y comandos los resuelve main
  'personal:plan-availability': { args: [string]; ret: PersonalPlanAvailability } // convId -> si se puede planificar ahora y por qué no
  // Hito 6: portabilidad del conocimiento. Las rutas se eligen en diálogos de main: el renderer nunca pasa una ruta
  'personal:kx-projects': { args: []; ret: KxProject[] }
  'personal:kx-preview': { args: [KxPreviewRequest]; ret: KxPreview } // arma el paquete en memoria para revisarlo
  'personal:kx-preview-file': { args: [string, string]; ret: string }
  'personal:kx-export': { args: [string, string?]; ret: KxExportResult } // (previewId, contraseña opcional) -> diálogo de guardar
  'personal:kx-open': { args: []; ret: KxOpenResult } // diálogo de abrir + validación; no importa nada
  'personal:kx-unlock': { args: [string, string]; ret: KxOpenResult }
  'personal:kx-import': { args: [string, number]; ret: KxImport } // (token, proyecto asociado o 0)
  'personal:kx-discard': { args: [string]; ret: true }
  'personal:kx-open-path': { args: [string]; ret: KxOpenResult } // arrastrar y soltar: solo paquetes
  'personal:kx-restore-suggest': { args: [string]; ret: KxRestorePlan }
  'personal:kx-cancel': { args: []; ret: true }
  'personal:kx-reveal': { args: ['export' | 'restore', string?]; ret: true } // abre en el explorador algo que main ya conoce
  'personal:kx-restore-pick': { args: [string]; ret: KxRestorePlan } // (token) -> diálogo de carpeta; el destino queda en main
  'personal:kx-restore-diff': { args: [string, string]; ret: { current: string; incoming: string } }
  'personal:kx-restore': { args: [string, { overwrite: string[]; adopt: boolean }]; ret: KxRestoreReport }
  'personal:kx-imports': { args: []; ret: KxImport[] }
  'personal:kx-items': { args: [number]; ret: KxItem[] }
  'personal:kx-link': { args: [number, number]; ret: KxImport }
  'personal:kx-compare': { args: [number]; ret: KxComparison }
  'personal:kx-item-action': { args: [number, KxItemAction, ('replace' | 'keep-both')?]; ret: KxItem } // decisión explícita del usuario
  'personal:kx-revert': { args: [number]; ret: KxImport }
  'personal:kx-log': { args: []; ret: KxLogEntry[] }
  'personal:kx-mail-status': { args: []; ret: KxMailStatus }
  'personal:kx-mail-connect': { args: []; ret: KxMailStatus }
  'personal:kx-mail-disconnect': { args: []; ret: KxMailStatus }
  'personal:kx-mail-send': { args: [string, string, string?]; ret: KxMailResult } // (previewId, destinatario, contraseña): main pide confirmación
  'personal:plan-create': { args: [string, string, number?]; ret: PersonalPlan } // convId, petición, proyecto (opcional si la conversación tiene uno solo)
  'personal:plan-get': { args: [string]; ret: PersonalPlan | null }
  'personal:plan-list': { args: [string?]; ret: PersonalPlan[] } // por conversación
  'personal:plan-events': { args: [string]; ret: PersonalPlanEvent[] }
  'personal:plan-approve': { args: [string, string, string[]?]; ret: PersonalPlan } // planId, hash visto, categorías reconocidas
  'personal:plan-reject': { args: [string]; ret: PersonalPlan }
  'personal:plan-revise': { args: [string, string]; ret: PersonalPlan } // planId, cambios pedidos: genera una revisión nueva y exige aprobar de nuevo
  'personal:plan-execute': { args: [string]; ret: PersonalPlan }
  'personal:plan-cancel': { args: [string]; ret: boolean }
  'personal:plan-diff': { args: [string]; ret: PersonalPlanDiff }
  'personal:plan-apply': { args: [string, string]; ret: PersonalPlan } // planId, diffHash revisado: aplica el diff al proyecto como cambios sin confirmar
  'personal:plan-discard': { args: [string]; ret: PersonalPlan }
  'personal:plan-feedback': { args: [string, boolean, string?]; ret: PersonalPlan } // Hito 12: el usuario confirma o cuestiona un resultado ya aplicado
  'nexu:send': { args: [string, NexuSendInput]; ret: NexuSendResult }
  'apiclient:load': { args: []; ret: ApiStore }
  'apiclient:save': { args: [ApiStore]; ret: void }
  'apiclient:send': { args: [ApiRequest, Record<string, string>]; ret: ApiResponse } // petición y variables del entorno
  'meetings:list': { args: []; ret: Meeting[] }
  'meetings:start': { args: [string, string?]; ret: string } // título y tarea opcional; devuelve el id de la grabación
  'meetings:chunk': { args: [string, ArrayBuffer]; ret: void } // audio PCM 16-bit, 16 kHz, mono
  'meetings:stop': { args: [string, number]; ret: Meeting } // id y duración en ms; cierra el WAV y lanza la transcripción y el resumen
  'meetings:update': { args: [string, MeetingPatch]; ret: Meeting }
  'meetings:summarize': { args: [string]; ret: Meeting } // rehace solo el resumen a partir de la transcripción
  'meetings:retry': { args: [string]; ret: Meeting } // repite la transcripción (si aún está el audio) y el resumen
  'meetings:delete': { args: [string]; ret: void }
  'meetings:modelStatus': { args: []; ret: ModelStatus } // modelo de voz por defecto: si está y cómo va la descarga
  'meetings:downloadModel': { args: []; ret: void } // lanza la descarga; el progreso se consulta con modelStatus
  'meetings:moveTo': { args: [string]; ret: number } // mueve las reuniones a otra carpeta y la fija como destino; devuelve cuántas
  'meetings:extract': { args: [string]; ret: Meeting } // busca tareas en la reunión (las propone, no las crea)
  'meetings:createTasks': { args: [string, MeetingTask[]]; ret: number } // crea las tareas elegidas y las vincula a la reunión; devuelve cuántas
  'badges:get': { args: []; ret: Record<string, number> } // sin leer actuales (para pintar al abrir o recargar la ventana)
  'whatsapp:open': { args: []; ret: void } // lleva a la vista de WhatsApp dentro de la app
  'window:social': { args: ['open' | 'close' | 'pin' | 'unpin' | 'state']; ret: { open: boolean; pinned: boolean } } // plaza en su propia ventana
  'social:status': { args: []; ret: SocialStatus }
  'social:signIn': { args: [string, string]; ret: SocialStatus }
  'social:recover': { args: [string]; ret: void } // envía el código de recuperación al correo
  'social:resetPassword': { args: [string, string, string]; ret: SocialStatus } // correo, código, contraseña nueva
  'social:signOut': { args: []; ret: SocialStatus }
  'social:feed': { args: []; ret: SocialPost[] }
  'social:post': { args: [string]; ret: SocialPost }
  'social:delete': { args: [string]; ret: void }
  'social:join': { args: [string?, { x: number; y: number; sit?: boolean }?]; ret: void } // entra a la plaza: tu personaje aparece para los demás
  'social:leave': { args: []; ret: void }
  'social:petMove': { args: [number, number, number?, number?, string?]; ret: void } // posición y estado (idle/sit/sleep/eat) de tu mascota (la simulas tú y los demás la ven)
  'social:claimRoom': { args: [number | null, number?]; ret: void } // adueñarse de un despacho (1–6) o soltarlo (null); el 2.º es el instante de la reclamación original
  'social:offices': { args: []; ret: SocialOffices }
  'social:officeClaim': { args: [number]; ret: void } // guarda la oficina (1–6) como tuya; suelta la que tuvieras
  'social:officeRelease': { args: [number]; ret: void } // la tuya, o la de cualquiera si eres admin
  'social:refresh': { args: [string?, (SocialPet | null)?]; ret: void } // tu personaje o estilo cambió (Apariencia o la plaza): vuelve a publicarlo a los demás
  'social:move': { args: [number, number, number?, number?, boolean?]; ret: void } // x, y, velocidad y si estás sentado
  'social:say': { args: [string, boolean?, string?, SocialAttach?]; ret: void } // texto, «para todos» (sin límite de distancia) y, opcional, id del destinatario de un mensaje privado
  'social:presence': { args: [PresenceStatus, boolean]; ret: void } // cómo estás y si compartes tu tarea activa
  'social:emote': { args: [string]; ret: void }
  'social:buzz': { args: [string]; ret: void } // toque a un compañero para avisarle de que le hablas
  'social:board': { args: [string, string]; ret: void }
  'social:boardAi': { args: [string, string]; ret: string } // tipo de diagrama, descripción -> JSON del diagrama (una sola llamada a Haiku, solo bajo demanda)
  'social:media': { args: [SocialMedia]; ret: void } // qué medios tienes activos (visible para los demás)
  'social:rtc': { args: [string, unknown]; ret: void } // señalización WebRTC hacia un compañero
  'social:battle': { args: [string, SocialBattle['kind'], string, unknown?]; ret: void } // destinatario, tipo, id del combate, datos (combate Pokémon)
  'social:screenSources': { args: []; ret: ScreenSource[] }
  'social:screenChoose': { args: [string | null]; ret: void } // la próxima captura de pantalla usará esta fuente
  'social:layoutLoad': { args: []; ret: { obj: string[]; floor: string[]; rot?: string[] } | null } // oficina compartida del equipo
  'social:lightsLoad': { args: []; ret: string[] } // interruptores guardados de las zonas comunes ("clave|0/1|marca")
  'social:lightsSave': { args: [string[]]; ret: void }
  'social:layoutSave': { args: [{ obj: string[]; floor: string[]; rot?: string[] }]; ret: void }
  'window:fullscreen': { args: [boolean?]; ret: boolean } // pantalla completa de la ventana actual (sin argumento alterna); devuelve el estado nuevo
  'win:restore': { args: []; ret: void }
  'win:controls': { args: ['minimize' | 'maximize' | 'close' | 'state']; ret: { maximized: boolean } } // botones propios de la ventana sin marco; disponible sin sesión
  'mini:resize': { args: [number, number]; ret: void } // tamaño que necesita la ventana flotante (formato completo)
  'mini:hide': { args: []; ret: void } // oculta la ventana flotante hasta la próxima vez que se minimice la principal
  'claude:login': { args: []; ret: void }
  'claude:install': { args: []; ret: void } // terminal con el instalador oficial de Claude Code
  'copilot:status': { args: []; ret: { installed: boolean; version?: string; loggedIn: boolean | null } } // ¿existe el CLI y hay sesión?
  'copilot:login': { args: []; ret: void } // terminal con `copilot login`
  'claude:open': { args: [string]; ret: void }
  'vscode:open': { args: [string]; ret: void }
  'chat:send': { args: [string, string, Attachment[]?, ChatContext?]; ret: true }
  'chat:context': { args: [string, ContextKind[]]; ret: ContextPreview } // tarea, piezas -> vista previa de lo que se anexaría
  'review:start': { args: [string, string?]; ret: string } // tarea, repo (opcional) -> id de la conversación de revisión
  'session:note': { args: [string]; ret: SessionNote | null } // conversación -> nota guardada en la tarea
  'session:delete': { args: [string, string]; ret: void }
  'session:toSubtask': { args: [string, string]; ret: void } // tarea, texto pendiente
  'update:state': { args: []; ret: UpdateState }
  'update:check': { args: []; ret: UpdateState }
  'update:download': { args: []; ret: void }
  'update:install': { args: []; ret: void }
  'usage:refresh': { args: []; ret: true } // consulta mínima a Claude Code y actualiza los límites de la cuenta (ventana de 5 h y semana)
  'app:quit': { args: []; ret: void } // sale de verdad: detiene el timer y mata los procesos hijos (no queda nada en segundo plano)
  'app:restart': { args: []; ret: void } // cierra la app y la vuelve a abrir para cargar los cambios nuevos
  'window:popout': { args: [string, string | undefined, boolean | undefined]; ret: void } // abre la tarea en una ventana aparte (tarea, conversación, junto al cursor)
  'window:dock': { args: [string, string | undefined]; ret: void } // devuelve la tarea de una ventana suelta a la principal
  'url:open': { args: [string]; ret: void } // abre un enlace http(s) en el navegador
  'git:remote': { args: [string]; ret: RemoteInfo | null }
  'git:push': { args: [string, string?]; ret: PushResult } // repo, tarea -> resultado con enlace al PR
  'git:prText': { args: [string, string?]; ret: { title: string; body: string } }
  'ci:all': { args: []; ret: Record<string, CiStatus> }
  'ci:refresh': { args: [string]; ret: CiStatus | null }
  'ci:failure': { args: [string]; ret: string } // texto con los checks fallidos de la tarea, listo para la IA
  'issue:list': { args: [string]; ret: IssueRef[] }
  'issue:create': { args: [string, string, string, string[]?]; ret: IssueRef }
  'issue:branch': { args: [string, string, number]; ret: { branch: string; issue: IssueRef } } // tarea, repo, nº de issue
  'issue:link': { args: [string, IssueRef | null]; ret: void }
  'task:branch': { args: [string, string, string]; ret: string } // tarea, repo, nombre -> rama creada
  'attach:pick': { args: [string]; ret: Attachment[] } // convId -> archivos elegidos y copiados
  'attach:save': { args: [string, string, Uint8Array]; ret: Attachment } // convId, nombre, bytes (pegar / arrastrar)
  'attach:preview': { args: [string]; ret: string | null } // ruta -> data URL (miniatura)
  'chat:askAgent': { args: [string, string, string]; ret: true } // convId, agente, mensaje: el agente responde dentro del hilo de la tarea (solo lectura)
  'chat:cancel': { args: [string]; ret: void }
  'chat:permit': { args: [string, string, PermissionChoice]; ret: void } // convId, id de la solicitud, decisión
  'chat:config': { args: [string, { provider?: Provider; model?: string; mode?: ChatMode; profileId?: string }]; ret: void } // proveedor y modelo de la conversación
  'chat:reset': { args: [string]; ret: void }
  'chat:summarize': { args: [string]; ret: { text: string; mode: 'ai' | 'local' } }
  'chat:new': { args: [string, 'design'?]; ret: string } // taskId -> id de la conversación creada
  /** Abre una terminal en la carpeta de la tarea; con una sesión, retoma esa conversación con `claude --resume`. */
  'terminal:open': { args: [string, string?]; ret: void }
  /** Terminal integrada: crea un shell (ConPTY) en la carpeta de la tarea; con sesión, retoma esa conversación de Claude. */
  'pty:create': { args: [string, number, number, string?]; ret: { id: string; title: string } }
  'pty:write': { args: [string, string]; ret: void }
  'pty:resize': { args: [string, number, number]; ret: void }
  'pty:kill': { args: [string]; ret: void }
  'data:export': { args: []; ret: string | null }
  'data:import': { args: []; ret: boolean }
  'data:backups': { args: []; ret: void }
  /** Devuelve lo borrado (deshacer). */
  'undo:restore': { args: [UndoPayload]; ret: void }
  'git:repos': { args: [string]; ret: GitRepo[] }
  'git:init': { args: [string]; ret: void }
  'git:status': { args: [string]; ret: GitStatus }
  'git:diff': { args: [string, string, 'staged' | 'work' | 'untracked']; ret: string }
  'git:stage': { args: [string, string[]]; ret: void }
  'git:unstage': { args: [string, string[]]; ret: void }
  'git:discard': { args: [string, string[], string[]]; ret: void } // repo, archivos con seguimiento, archivos sin seguimiento
  'git:commit': { args: [string, string]; ret: string }
  'git:message': { args: [string]; ret: string } // mensaje de commit propuesto por Claude a partir de lo preparado
  'git:branches': { args: [string]; ret: GitBranches }
  'git:checkout': { args: [string, string, boolean]; ret: void } // repo, rama, crear
  'git:sync': { args: [string, 'fetch' | 'pull' | 'push']; ret: string }
  'git:log': { args: [string, number]; ret: GitCommit[] }
  'git:show': { args: [string, string]; ret: string }
  'daily:polish': { args: [string]; ret: string } // Claude redacta el daily a partir del borrador
  'mockup:list': { args: [string]; ret: MockupFile[] }
  'mockup:delete': { args: [string, string]; ret: void }
  'mockup:export': { args: [string, string, 'png' | 'pdf', number]; ret: string | null } // tarea, archivo, formato, ancho
  'design:style-get': { args: []; ret: DesignStyle }
  'design:style-save': { args: [{ brief: string; links: string[] }]; ret: DesignStyle }
  'design:style-add': { args: [string, Uint8Array]; ret: DesignStyle } // nombre, bytes de una imagen de referencia
  'design:style-remove': { args: [string]; ret: DesignStyle }
  'arch:list': { args: []; ret: ArchDoc[] }
  'arch:save': { args: [Pick<ArchDoc, 'title' | 'kind' | 'scope' | 'dir' | 'brief'> & { id?: string }]; ret: ArchDoc }
  'arch:delete': { args: [string]; ret: ArchDoc[] }
  /** step: 'start' | 'options' | 'compare' | 'decide' | 'adr' | 'free'. Devuelve el documento con la respuesta añadida. */
  'arch:ask': { args: [string, string, string?]; ret: ArchDoc }
  'learn:list': { args: []; ret: Record<string, LessonState> }
  'learn:open': { args: [string, boolean?]; ret: LessonState } // la redacta la IA si no está guardada; true = rehacerla
  'learn:done': { args: [string, boolean]; ret: LessonState }
  'diagram:list': { args: []; ret: Diagram[] }
  'diagram:save': { args: [{ id?: string; title: string; type: DiagramType; code: string }]; ret: Diagram }
  'diagram:delete': { args: [string]; ret: Diagram[] }
  'diagram:chat': { args: [string, string]; ret: string } // diagrama, tarea -> id de la conversación con la IA (se crea si hace falta)
  'diagram:export': { args: [string, 'svg' | 'png' | 'mmd' | 'bpmn', string]; ret: string | null } // nombre, formato, contenido (PNG en base64)
  'mockup:reveal': { args: [string]; ret: void }
  'chat:close': { args: [string]; ret: void }
  'chat:reopen': { args: [string]; ret: void }
  'group:save': { args: [FolderGroup]; ret: void }
  'group:delete': { args: [string]; ret: void }
  'redmine:lines': { args: [string]; ret: RedmineLine[] }
  'redmine:aiComment': { args: [string, string]; ret: string } // día y línea -> comentario resumido por Claude
  'redmine:draft': { args: [string, string, RedmineDraft | null]; ret: void } // día, línea y cambios (null = volver a lo automático)
  'files:roots': { args: [string]; ret: FileRoot[] }
  'files:list': { args: [string, string, string]; ret: FileEntry[] }
  'files:read': { args: [string, string, string]; ret: FileContent }
  'files:find': { args: [string, string, string]; ret: string[] }
  'notif:read': { args: [string]; ret: void }
  'notif:clear': { args: []; ret: void }
  'team:get': { args: []; ret: AgentTeam }
  'team:save': { args: [AgentTeam]; ret: void }
  'team:ask': { args: [string, string, Attachment[]?, string?, string?]; ret: string } // id del agente, mensaje y adjuntos -> respuesta
  'team:orchestrate': { args: [string, Attachment[]?, string?, string?]; ret: TeamOrchestration } // el orquestador reparte la solicitud entre los agentes y integra el resultado
  'team:qa': { args: [string?]; ret: string } // el agente QA prueba en la app aislada lo que cambió el último commit/los cambios sin confirmar
  'team:cancel': { args: []; ret: void } // detiene los agentes que se estén ejecutando
  'video:script': { args: [{ url: string; goal: string; login?: VideoLogin; model?: string; notes?: string; id?: string; style?: string }]; ret: VideoProject } // abre la app (con login si hace falta), lee sus controles y pide el guion a Claude
  'video:record': { args: [VideoProject, VideoLogin?]; ret: VideoProject } // ejecuta el guion con Playwright, narra con SAPI y monta el MP4 con FFmpeg
  'video:remux': { args: [VideoProject]; ret: VideoProject } // vuelve a montar el MP4 desde la grabación guardada (solo cambia el zoom; no abre el navegador)
  'video:list': { args: []; ret: VideoProject[] }
  'video:save': { args: [VideoProject]; ret: VideoProject } // guarda cambios del guion
  'video:delete': { args: [string]; ret: void }
  'video:reveal': { args: [string]; ret: void } // muestra el video en el Explorador
  'video:cancel': { args: []; ret: void }
  'team:route': { args: [string, string?]; ret: { agentId: string; reason: string } } // solicitud -> agente que debe atenderla
  'telegram:status': { args: []; ret: TelegramStatus }
  'telegram:save': { args: [{ token: string; on: boolean; details: boolean }]; ret: TelegramStatus }
  'telegram:link': { args: []; ret: string }
  'telegram:unlink': { args: []; ret: TelegramStatus }
  'telegram:test': { args: []; ret: void }
  'fintoc:status': { args: []; ret: FintocStatus }
  /** Guarda (cifrada) la secret key; vacía la borra. Nunca se devuelve al renderer. */
  'fintoc:saveKey': { args: [string]; ret: FintocStatus }
  'fintoc:links': { args: [boolean?]; ret: FintocLinks }
  /** Credenciales cambiadas y refresh fallidos/rechazados de los últimos `days` días (GET /v2/events). */
  'fintoc:alerts': { args: [number?]; ret: FintocAlert[] }
  /** Guarda (cifrado) el link_token de un link; vacío lo borra. Fintoc no lo devuelve al listar links. */
  'fintoc:setLinkToken': { args: [string, string]; ret: string[] }
  /** Pone (o borra, si va vacío) el nombre de la sociedad de un RUT. Devuelve el mapa completo. */
  'fintoc:setHolderName': { args: [string, string]; ret: Record<string, string> }
  'fintoc:syncHolderNames': { args: []; ret: { learned: number; pending: string[] } }
  'fintoc:linkDetail':{ args: [string]; ret: FintocLinkDetail }
  'fintoc:refresh': { args: [string]; ret: FintocRefreshResult }
  'fintoc:movements': { args: [FintocMovementsQuery]; ret: FintocMovements }
  'spotify:status': { args: []; ret: SpotifyStatus }
  'spotify:save': { args: [{ clientId: string; focusUri: string; auto: boolean; lyricsBar?: boolean }]; ret: SpotifyStatus }
  'spotify:connect': { args: []; ret: SpotifyStatus }
  'spotify:disconnect': { args: []; ret: SpotifyStatus }
  'spotify:now': { args: []; ret: SpotifyNow | null }
  /** Letra de la canción (título, artista, duración en ms); null si no se encuentra. */
  'spotify:lyrics': { args: [string, string, number?]; ret: SpotifyLyrics | null }
  'spotify:control': { args: [SpotifyAction]; ret: void }
  'spotify:devices': { args: []; ret: SpotifyDevice[] }
  'spotify:volume': { args: [number]; ret: void } // volumen 0-100 del dispositivo activo
  /** Traspasa la reproducción a ese dispositivo (conserva si estaba sonando) y lo recuerda como el preferido. */
  'spotify:transfer': { args: [string]; ret: void }
  /** Busca canciones y playlists por texto. */
  'spotify:search': { args: [string]; ret: SpotifySearchResult }
  /** Playlists de la biblioteca del usuario (pide el permiso de lectura de playlists). */
  'spotify:playlists': { args: []; ret: SpotifyPlaylist[] }
  /** Reproduce una canción (spotify:track:…) o una lista (spotify:playlist:… / spotify:album:…). */
  'spotify:play': { args: [string]; ret: void }
  /** Añade una canción (spotify:track:…) a la cola. */
  'spotify:queue': { args: [string]; ret: void }
  'redmine:manualAdd': { args: [string, Omit<RedmineManualLine, 'id'>]; ret: void } // día y línea nueva
  'redmine:manualDel': { args: [string, string]; ret: void } // día e id
  'redmine:login': { args: []; ret: void }
  'redmine:days': { args: [string, string]; ret: RedmineDay[] }
  'redmine:send': { args: [string, string[], Record<string, number>, Record<string, string>?]; ret: RedmineResult }
  'redmine:catalog': { args: []; ret: { projects: number; issues: number; openFilter?: string; dump?: string; closed?: number } }
  'entry:update': { args: [EntryPatch]; ret: void }
  'entry:delete': { args: [string]; ret: void }
  'entry:add': { args: [{ taskId: string; start: number; end: number }]; ret: void }
  'settings:save': { args: [Partial<Settings>]; ret: void }
  'folder:pick': { args: []; ret: string | null }
  'git:commits': { args: [string]; ret: Record<string, string[]> }
  'draft:fillNotes': { args: [string]; ret: number }
  'excel:export': { args: [string, string]; ret: string | null }
  'auth:status': { args: []; ret: AuthStatus }
  'auth:signIn': { args: [string, string]; ret: AuthStatus }
  /** Contraseña nueva cuando el administrador creó el usuario con una temporal. */
  'auth:newPassword': { args: [string]; ret: AuthStatus }
  'auth:signOut': { args: []; ret: void }
  'auth:forgot': { args: [string]; ret: void }
  'auth:confirmForgot': { args: [string, string, string]; ret: void } // correo, código, contraseña nueva
}

/** Estado de la sesión (login con AWS Cognito). */
export interface AuthStatus {
  /** Hay un User Pool configurado (resources/auth.config.json o variables SHUTOKI_COGNITO_*). */
  configured: boolean
  signedIn: boolean
  /** El login está desactivado (resources/auth.config.json → enabled: false): la app no pide sesión. */
  disabled?: boolean
  email?: string
  /** Sesión aceptada sin poder validarla en línea (sin internet). */
  offline?: boolean
  /** Falta elegir una contraseña nueva (el usuario entró con la temporal). */
  needsNewPassword?: boolean
  /** Por qué se cerró la sesión: caducó o el administrador revocó/desactivó el acceso. */
  reason?: 'expired' | 'revoked'
}

/** Estado de las actualizaciones automáticas. 'dev' = la app no está instalada (no se actualiza sola). */
export interface UpdateState {
  status: 'dev' | 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  current: string
  version?: string
  /** Notas de la versión nueva (texto plano). */
  notes?: string
  percent?: number
  error?: string
  checkedAt?: number
}

/** Qué se abre: carpeta o archivo (con el programa predeterminado), enlace web, programa (.exe, .lnk, .bat), VS Code o la terminal de la tarea. */
export type LaunchKind = 'folder' | 'url' | 'app' | 'file' | 'vscode' | 'terminal'

/** Una cosa que se abre al lanzar el entorno de la tarea. En `target` y `args`, {folder} se sustituye por la carpeta de la tarea. */
export interface LaunchItem {
  id: string
  kind: LaunchKind
  label?: string
  target: string
  /** Argumentos del programa (solo kind «app»), separados por espacios; admite comillas dobles. */
  args?: string
}

/** Sitio guardado para abrir en un panel «Web». */
export interface WebLink {
  id: string
  name: string
  url: string
}
export interface WebState {
  url: string
  title: string
  canBack: boolean
  canForward: boolean
  loading: boolean
}

/** Lo que el asistente propone hacer. Se valida en el proceso principal y no se ejecuta hasta que el usuario lo confirma. */
export type AssistantAction =
  | { type: 'open_view'; view: string }
  | { type: 'create_task'; title: string; description?: string; priority?: Priority; status?: 'today' | 'next' }
  | { type: 'set_status'; taskId: string; status: Status }
  | { type: 'start_timer'; taskId: string }
  | { type: 'stop_timer' }
  | { type: 'create_note'; title: string; body: string; taskId?: string }
  | { type: 'block_time'; taskId: string; start: number; minutes: number }
  | { type: 'launch_env'; taskId: string }
  | { type: 'open_web'; url: string }
  /** Lee una página (la indicada o, sin url, la del panel Web a la vista) y responde la pregunta. */
  | { type: 'read_page'; url?: string; question: string }
  /** Envía un mensaje a Claude sobre la tarea: en su conversación más reciente o en una nueva (newChat). */
  | { type: 'send_prompt'; taskId: string; prompt: string; newChat?: boolean }
/** Acciones que siguen pidiendo confirmación antes de ejecutarse (el resto se ejecuta directamente). */
export const CONFIRM_ACTIONS: AssistantAction['type'][] = ['launch_env']
export type PlannedAction = AssistantAction & { label: string }
export interface AssistantPlan {
  say: string
  actions: PlannedAction[]
}

/** Nota local en Markdown. */
/** Fragmento recuperado de la memoria del proyecto. `source` = de dónde viene (código, nota, decisión…). */
export interface MemoryHit {
  path: string
  source: 'code' | 'docs' | 'notes' | 'memory' | 'chat' | 'infra'
  text: string
  /** Similitud (0–1, mayor = más parecido). */
  score: number
}

/** Respuesta del router: qué entendió de la instrucción y qué contexto cargó. */
export interface RouteResult {
  intent: string
  /** Nombre legible de la intención. */
  label: string
  /** Por qué se eligió (palabras que coincidieron), para poder fiarse o corregirlo. */
  why: string
  hits: MemoryHit[]
  /** Votos previos del usuario por ruta (+1 / −1). */
  votes: Record<string, number>
  /** Texto listo para pegar en un chat: el contexto recuperado y la instrucción. */
  context: string
}

/** Fuente que vigila el vigía de novedades: un feed RSS/Atom o las releases de un repo de GitHub. */
export interface NewsSource {
  id: string
  kind: 'rss' | 'github'
  name: string
  /** URL del feed, o «propietario/repo» si es de GitHub. */
  url: string
  enabled: boolean
  lastOk?: number
  lastError?: string
}

export interface NewsItem {
  id: string
  sourceId: string
  source: string
  title: string
  url: string
  summary: string
  published: number
  /** Relevancia 0–1 para tus temas y tu stack. */
  score: number
  /** Temas que coincidieron. */
  topics: string[]
  urgent: boolean
  read: boolean
}

export interface NewsDigest {
  /** Día (AAAA-MM-DD) del resumen. */
  day: string
  text: string
  ts: number
  /** true = lo redactó Haiku; false = lista sin IA. */
  ai: boolean
  count: number
}

export interface NewsConfig {
  enabled: boolean
  /** Hora local (0–23) a partir de la cual se genera el resumen diario. */
  hour: number
  /** Una llamada diaria a Haiku para redactar el resumen; si no, se muestra una lista. */
  aiSummary: boolean
  /** Enviar el resumen y las alertas urgentes por Telegram. */
  telegram: boolean
  topics: string[]
  sources: NewsSource[]
}

export interface NewsState {
  config: NewsConfig
  items: NewsItem[]
  digest: NewsDigest | null
  running: boolean
  lastRun: number | null
  /** Lenguajes detectados en tu código indexado (se suman a los temas). */
  stack: string[]
  error?: string
}

/** Métricas del sistema de memoria y del vigía, para el panel. */
export interface MemoryMetrics {
  index: { files: number; chunks: number; bytes: number; bySource: Record<string, number> }
  searches: { total: number; byIntent: Record<string, number>; votesUp: number; votesDown: number }
  news: { runs: number; items: number; unread: number; alerts: number; aiCalls: number; lastRun: number | null; lastDigest: string | null; sources: { name: string; ok: boolean; error?: string; items: number }[] }
}

export interface MemoryStatus {
  roots: string[]
  files: number
  chunks: number
  indexing: boolean
  /** Avance del indexado en curso. */
  progress: { done: number; total: number }
  /** Estado del modelo de embeddings local. */
  model: 'sin-cargar' | 'cargando' | 'listo' | 'error'
  error?: string
}

export interface Note {
  id: string
  title: string
  body: string
  tags: string[]
  /** Tarea a la que está vinculada. */
  taskId?: string
  pinned?: boolean
  createdAt: number
  updatedAt: number
}

/** Datos para crear (sin `id`) o actualizar una nota; lo omitido se conserva. `taskId: null` quita el vínculo. */
export interface NoteInput {
  id?: string
  title?: string
  body?: string
  tags?: string[]
  taskId?: string | null
  pinned?: boolean
}

/** Cliente HTTP integrado (estilo Postman). */
export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'
export interface ApiKV {
  key: string
  value: string
  on: boolean
}
export interface ApiAuth {
  type: 'none' | 'bearer' | 'basic' | 'apikey'
  token?: string
  user?: string
  pass?: string
  name?: string // apikey: nombre de la cabecera o del parámetro
  value?: string
  in?: 'header' | 'query'
}
export interface ApiRequest {
  id: string
  name: string
  method: ApiMethod
  url: string
  params: ApiKV[]
  headers: ApiKV[]
  bodyType: 'none' | 'json' | 'text' | 'form'
  body: string
  form: ApiKV[]
  auth: ApiAuth
}
export interface ApiCollection {
  id: string
  name: string
  requests: ApiRequest[]
}
export interface ApiEnv {
  id: string
  name: string
  vars: ApiKV[]
}
export interface ApiHistoryItem {
  id: string
  at: number
  req: ApiRequest
  status: number
  ms: number
}
export interface ApiStore {
  collections: ApiCollection[]
  envs: ApiEnv[]
  activeEnv: string | null
  history: ApiHistoryItem[]
  /** Pestañas abiertas y su borrador (incluye lo escrito y no guardado): sobreviven a cambiar de vista o reiniciar. */
  tabs?: ApiRequest[]
  activeTab?: string
}
export interface ApiResponse {
  status: number
  statusText: string
  ms: number
  size: number // bytes recibidos
  headers: Array<[string, string]>
  body: string
  truncated: boolean
  error?: string
}

/** Fases de una reunión grabada: grabando → transcribiendo → resumiendo → lista. */
export type MeetingStatus = 'recording' | 'transcribing' | 'summarizing' | 'done' | 'error'

/** Reunión grabada: su audio se transcribe en local y Claude redacta el resumen. */
/** Modelo de voz por defecto de las reuniones (se descarga la primera vez). */
export interface ModelStatus {
  present: boolean
  downloading: boolean
  percent: number
  error?: string
}

export interface Meeting {
  id: string
  title: string
  taskId?: string
  createdAt: number
  durationMs: number
  status: MeetingStatus
  transcript: string
  /** Resumen en Markdown. */
  summary: string
  error?: string
  /** Si el archivo de audio sigue en disco. */
  hasAudio: boolean
  /** Tareas que Claude propone a partir de la reunión (aún sin crear). */
  proposals?: MeetingTask[]
  /** Se está buscando tareas en la reunión. */
  extracting?: boolean
}

/** Tarea propuesta desde una reunión. `mine` indica que el responsable es el usuario (según «Mis nombres» en Ajustes). */
export interface MeetingTask {
  title: string
  description: string
  priority: Priority
  owner: string
  mine: boolean
}

export interface MeetingPatch {
  title?: string
  /** `null` quita el vínculo con la tarea. */
  taskId?: string | null
  summary?: string
  transcript?: string
  /** `null` descarta las tareas propuestas. */
  proposals?: null
}

export type Unsubscribe = () => void

/** API que el preload expone en `window.api`. */
export interface Api {
  call<K extends keyof IpcChannels>(name: K, ...args: IpcChannels[K]['args']): Promise<IpcChannels[K]['ret']>
  onState(cb: (s: DB) => void): Unsubscribe
  onDelta(cb: (d: { convId: string; text: string }) => void): Unsubscribe
  onKxStage(cb: (stage: KxStage) => void): Unsubscribe
  /** Ruta de un archivo soltado sobre la ventana. */
  pathOfDropped(file: unknown): string
  onPersonalRun(cb: (e: PersonalRunEvent) => void): Unsubscribe
  onPtyData(cb: (d: { id: string; data: string }) => void): Unsubscribe
  onPtyExit(cb: (d: { id: string; code: number }) => void): Unsubscribe
  onQuickAdd(cb: () => void): Unsubscribe
  onGoto(cb: (view: string) => void): Unsubscribe
  onRedmineProgress(cb: (p: RedmineProgress) => void): Unsubscribe
  onUpdate(cb: (s: UpdateState) => void): Unsubscribe
  onAuth(cb: (s: AuthStatus) => void): Unsubscribe
  onFullscreen(cb: (on: boolean) => void): Unsubscribe
  /** Mensajes sin leer por servicio de mensajería (id de la vista → número). */
  onBadges(cb: (b: Record<string, number>) => void): Unsubscribe
  /** Qué está haciendo ahora el agente que ejecuta una solicitud del chat de equipo. */
  onTeamProgress(cb: (p: TeamProgress) => void): Unsubscribe
  /** Avance al generar el guion o grabar un video. */
  onVideoProgress(cb: (p: VideoProgress) => void): Unsubscribe
  onSocialRoom(cb: (peers: SocialPeer[]) => void): Unsubscribe
  onSocialSay(cb: (m: SocialSay) => void): Unsubscribe
  onSocialPos(cb: (m: SocialMove) => void): Unsubscribe
  onSocialEmote(cb: (m: SocialEmote) => void): Unsubscribe
  onSocialBuzz(cb: (m: SocialBuzz) => void): Unsubscribe
  onSocialBoard(cb: (m: SocialBoard) => void): Unsubscribe
  onSocialLayout(cb: (m: SocialLayout) => void): Unsubscribe
  onSocialOffice(cb: () => void): Unsubscribe
  onSocialRtc(cb: (m: SocialRtc) => void): Unsubscribe
  onSocialBattle(cb: (m: SocialBattle) => void): Unsubscribe
  onSocialWindow(cb: (open: boolean) => void): Unsubscribe
}

// ── Personal AI: memoria personal (memoria.db) ──
/** Origen de un recuerdo: solo `user` es información explícita; el resto nunca se confirma solo. */
export type PersonalSource = 'user' | 'conversation' | 'inference' | 'statistic'
export type FactCategory = 'profile' | 'procedural'
export type FactStatus = 'proposed' | 'confirmed' | 'outdated' | 'superseded'

export interface PersonalFact {
  id: number
  category: FactCategory
  key: string
  value: string
  confidence: number // 0..1
  status: FactStatus
  sourceType: PersonalSource
  sourceId: string
  supersededBy: number | null
  createdAt: number
  updatedAt: number
}
export interface FactInput {
  category: FactCategory
  key: string
  value: string
  confidence?: number
  sourceType: PersonalSource
  sourceId?: string
}
export interface FactPatch {
  value?: string
  confidence?: number
}
export interface FactFilter {
  category?: FactCategory
  status?: FactStatus
  /** Por defecto solo propuestos y confirmados. */
  includeInactive?: boolean
  limit?: number
}
export interface FactResult {
  fact: PersonalFact
  created: boolean
  /** Ya existía el mismo valor. */
  duplicate: boolean
  /** Existe un recuerdo confirmado con otro valor: no se sobrescribe. `fact` es el existente. */
  conflict: boolean
}
export interface FactChange {
  id: number
  factId: number
  at: number
  action: 'create' | 'refresh' | 'confirm' | 'update' | 'invalidate' | 'replace' | 'superseded'
  oldValue: string | null
  newValue: string | null
  oldStatus: FactStatus | null
  newStatus: FactStatus | null
  sourceType: PersonalSource
  sourceId: string
}
export interface FactProvenance {
  fact: PersonalFact
  history: FactChange[]
}

export type EpisodeType = 'decision' | 'problem_solved' | 'result' | 'milestone' | 'experience' | 'session_summary'
export interface PersonalEpisode {
  id: number
  type: EpisodeType
  title: string
  summary: string
  sourceType: PersonalSource
  sourceId: string
  occurredAt: number
  createdAt: number
}
export interface EpisodeInput {
  type: EpisodeType
  title: string
  summary: string
  sourceType: PersonalSource
  sourceId?: string
  occurredAt?: number
}
export interface EpisodeFilter {
  type?: EpisodeType
  since?: number
  limit?: number
}

export interface PersonalObservation {
  id: number
  metric: string
  description: string
  sampleSize: number
  /** 0..1. Manual: valoración aportada por quien la crea. Derivada: suficiencia de la muestra (no es una probabilidad). No comparables. */
  confidence: number
  periodStart: number
  periodEnd: number
  createdAt: number
}
export interface ObservationInput {
  metric: string
  description: string
  sampleSize: number
  /** 0..1. Manual: valoración aportada por quien la crea. Derivada: suficiencia de la muestra (no es una probabilidad). No comparables. */
  confidence: number
  periodStart: number
  periodEnd: number
}
export interface ObservationFilter {
  metric?: string
  limit?: number
  /** Por defecto solo las vigentes (`active`); `true` incluye `stale` y `superseded` (consulta histórica explícita). */
  includeInactive?: boolean
  /** Por defecto solo las manuales; las derivadas del motor estadístico (F3.1) se piden aquí o con su propia consulta. */
  includeDerived?: boolean
}

/** Transición de una tarea. Sin título ni contenido: solo id, proyecto normalizado y los valores que cambian. */
export type TaskEventType = 'created' | 'completed' | 'reopened' | 'status_changed' | 'priority_changed'
export interface PersonalTaskEvent {
  id: number
  taskId: string
  project: string
  type: TaskEventType
  fromStatus: Status | null
  toStatus: Status | null
  fromPriority: Priority | null
  toPriority: Priority | null
  at: number
}
export interface TaskEventFilter {
  taskId?: string
  type?: TaskEventType
  since?: number
  limit?: number
}
export type ExclusionKind = 'project' | 'folder' | 'task'
export interface PersonalExclusion {
  id: number
  kind: ExclusionKind
  /** Proyecto (minúsculas), ruta absoluta en minúsculas o id de tarea. */
  value: string
  createdAt: number
}
export interface ExclusionInput {
  kind: ExclusionKind
  value: string
}
export interface ExclusionResult {
  exclusion: PersonalExclusion
  /** false = ya existía y no se hizo nada. */
  created: boolean
  eventsDeleted: number
  observationsDeleted: number
  /** Observaciones derivadas globales que pasan a «obsoletas» para recalcularse sin lo excluido. */
  observationsStaled: number
}

export interface PersonalBackup {
  name: string
  bytes: number
  at: number
  kind: 'daily' | 'snapshot' // diaria o instantánea previa a migrar/restaurar
}
/** Un recuerdo que entró en el contexto de un mensaje (sin su contenido: solo qué es, de dónde viene y por qué). */
export interface PersonalContextUse {
  kind: 'fact' | 'episode' | 'observation' | 'document' | 'project' | 'operational' | 'knowledge' | 'news'
  /** Hito 2, solo `project`: proyecto de origen, nivel de evidencia y confianza (0–1). */
  projectId?: number
  evidence?: 'direct' | 'derived' | 'inference' | 'unknown'
  confidence?: number
  /** Id del recuerdo (hecho/episodio/observación) o ruta del fragmento documental. */
  id: string
  /** Categoría y clave, título o métrica. */
  label: string
  /** Solo hechos: `confirmed` o `proposed` (tentativo). */
  status?: FactStatus
  sourceType?: PersonalSource
  sourceId?: string
  reason: string
}
/** Hito 2: proyecto activo de un mensaje (sin contenido) y cuánto costó (`by`: explicit|conversation|cwd|message; `ms`: tiempo total de recuperación). */
// ── Hito 8: cerebro central ──
export type BrainItemKind = 'solution' | 'recommendation' | 'decision' | 'correction' | 'vulnerability'
export type BrainStatus = 'pending' | 'confirmed' | 'rejected' | 'obsolete'
export type BrainOrigin = 'user' | 'model' | 'derived' | 'external'
export type BrainAction = 'confirm' | 'reject' | 'global' | 'obsolete'
export type BrainProvenance = 'verified-code' | 'user-confirmed' | 'derived' | 'inferred' | 'external-source'
export type BrainLinkType = 'belongs_to' | 'derived_from' | 'used_in' | 'resolves' | 'supersedes' | 'contradicts' | 'implemented_in' | 'verified_by' | 'reusable_in' | 'affects' | 'recommends' | 'adopted_in'
export interface BrainLink {
  id: number
  type: BrainLinkType
  src: string
  dst: string
  provenance: BrainProvenance
  evidence: string
  confidence: number
  status: 'active' | 'outdated'
  createdAt: number
  updatedAt: number
}
export type BrainVerification = 'verificado' | 'pruebas' | 'comprobado' | 'ejecutado' | 'fallo' | 'cuestionado' | 'sin-evidencia' | 'no-aplica'
/** Calidad calculada al leer (Hito 10): no se guarda, y lo que no consta se declara. */
export interface BrainQuality {
  nature: 'decisión confirmada' | 'confirmado por ti' | 'dicho por ti, sin confirmar' | 'propuesta' | 'inferencia' | 'recomendación externa' | 'procedencia desconocida'
  provenance: { origin: string; where: string; at: number; complete: boolean }
  verification: BrainVerification
  verificationNote: string
  confidence: 'alta' | 'media' | 'baja' | 'sin determinar'
  reasons: string[]
  missing: { what: string; why: string }[]
  conflicts: { id: number; relation: 'contradicción posible' | 'diferencia entre proyectos' | 'diferencia de versiones' | 'posible cambio en el tiempo' | 'reemplaza a' | 'reemplazado por'; text: string }[]
  freshness: { state: 'vigente' | 'revisar' | 'obsoleto'; why: string }
  reuse: string
}
export interface BrainItem {
  id: number
  kind: BrainItemKind
  title: string
  text: string
  /** Proyecto normalizado ('' = general). */
  project: string
  repoId: number
  taskId: string
  convId: string
  origin: BrainOrigin
  status: BrainStatus
  confidence: number
  evidence: Record<string, unknown>
  terms: string[]
  supersedes: number
  createdAt: number
  updatedAt: number
}
export interface BrainFilter {
  status?: BrainStatus
  kind?: BrainItemKind
  kinds?: BrainItemKind[]
  project?: string
  limit?: number
}
export interface BrainChange {
  at: number
  action: string
  oldText: string
  newText: string
  oldStatus: string
  newStatus: string
}
export interface BrainView {
  items: (BrainItem & { links: BrainLink[]; conflict: string; quality: BrainQuality })[]
  /** Proyectos analizados que se usan para relacionar novedades. */
  projects: string[]
  /** Lo que no se pudo leer del stack de esos proyectos. */
  notes: string[]
}
/** Resultado de consultar vulnerabilidades: «0 encontradas» no significa que el proyecto sea seguro. */
export interface BrainScan {
  checked: number
  found: number
  /** Dependencias directas sin versión exacta: no se consultaron. */
  skipped: number
  truncated: boolean
}
export type PersonalPkStatus = 'pending' | 'confirmed' | 'rejected'
export type PersonalPkKind = 'structural-correction' | 'architectural-decision' | 'project-convention' | 'personal-preference' | 'contextual-observation' | 'episodic' | 'unconfirmed-proposal' | 'skill' | 'goal' | 'restriction' | 'methodology' | 'learning' | 'activity-pattern'
export interface PersonalPkProposal {
  id: number
  /** Conversación de la que salió (para preguntarlo en ese mismo chat). */
  convId: string
  scope: 'project' | 'personal'
  projectId: number
  projectName: string
  kind: PersonalPkKind
  text: string
  origin: 'user' | 'inference'
  confidence: number
  status: PersonalPkStatus
  /** Entrada confirmada con la que choca (0 = sin conflicto). */
  conflictWith: number
  conflictText: string
  createdAt: number
  resolvedAt: number
}
export interface PersonalPkResolveOpts {
  /** Texto corregido por el usuario (confirmar modificando). */
  text?: string
  /** Obligatorio si choca con conocimiento confirmado: reemplazar la entrada o conservar ambas. */
  resolution?: 'replace' | 'keep-both'
}
export interface PersonalPkEntry {
  id: number
  projectId: number
  kind: PersonalPkKind
  text: string
  status: 'active' | 'superseded'
  createdAt: number
  updatedAt: number
}
export interface PersonalBrainNote {
  key: string
  /** Id de la entrada confirmada o de la propuesta, según `pending`. */
  id: number
  pending: boolean
  text: string
  status: 'ok' | 'pend' | 'old'
  conflictWith: number
  conflictText: string
  files: string[]
  /** Archivos que nombra y ya no están en el catálogo. */
  missing: string[]
}
export interface PersonalBrain {
  projectId: number
  found: boolean
  reason: string
  totalFiles: number
  explained: number
  notes: PersonalBrainNote[]
  files: { rel: string; degree: number }[]
}
export type KxMode = 'knowledge' | 'continuity' | 'project'
export type KxBasis = 'verified-code' | 'user-confirmed' | 'derived' | 'inferred' | 'unknown' | 'outdated'
export type KxItemKind = 'fact' | 'decision' | 'proposal' | 'summary' | 'observation' | 'history'
export type KxMatchStatus = 'vigente' | 'modificado' | 'obsoleto' | 'no-encontrado' | 'contradictorio' | 'revision'
export type KxItemAction = 'adopt' | 'propose' | 'dismiss'
export interface KxProject { id: number; name: string; ready: boolean; reason: string }
export interface KxPreviewRequest {
  projectId: number
  mode: KxMode
  include: { proposals: boolean; observations: boolean; history: boolean }
  /** Solo en «proyecto completo»: recorte de los archivos originales. */
  files?: KxFileSelection
}
export type KxFileCategory = 'code' | 'doc' | 'config' | 'manifest' | 'resource'
export interface KxFileSelection {
  /** Carpetas o archivos que se dejan fuera. */
  omit?: string[]
  /** Tipos que viajan (sin indicar = todos). */
  categories?: KxFileCategory[]
  /** Excepciones explícitas a una exclusión que la admita (nunca archivos sensibles por nombre ni .git). */
  allow?: string[]
}
export interface KxFileEntry {
  path: string
  status: 'included' | 'excluded' | 'unreadable'
  reason: string
  overridable: boolean
  size: number
  category: KxFileCategory
  sha256: string
  mtime: number
  binary: boolean
}
export interface KxProjectContent {
  files: KxFileEntry[]
  bytes: number
  /** «a → b»: un archivo incluido importa otro que no viaja. */
  missing: string[]
}
export interface KxRestoreFile { path: string; size: number; state: 'new' | 'same' | 'conflict' | 'blocked' }
export type KxRestorePlan =
  | { canceled: true }
  /** `freeBytes` -1 = no se puede saber; `elsewhere`: carpeta donde este proyecto ya se reconstruyó. */
  | { canceled: false; destination: string; exists: boolean; files: KxRestoreFile[]; neededBytes: number; freeBytes: number; elsewhere?: string }
export interface KxStage { label: string; done?: number; total?: number }
export interface KxRestoreReport {
  destination: string
  projectId: number
  written: string[]
  replaced: string[]
  unchanged: string[]
  /** Conflictos que se conservaron como estaban. */
  kept: string[]
  verified: number
  excluded: number
  unrecoverable: string[]
  knowledge: { imported: number; adopted: number; pending: number; duplicates: number; conflicts: number }
  errors: string[]
  backupDir: string
}
export interface KxPreview {
  previewId: string
  name: string
  mode: KxMode
  fileName: string
  size: number
  files: { path: string; size: number }[]
  counts: Record<string, number>
  /** Posibles secretos o rutas locales que se han tapado antes de empaquetar. */
  findings: string[]
  warnings: string[]
  project?: KxProjectContent
  technologies: string[]
  plans: number
}
export type KxExportResult = { canceled: true } | { canceled: false; path: string; size: number; encrypted: boolean }
export interface KxInspection {
  token: string
  fileName: string
  encrypted: boolean
  name: string
  mode: KxMode
  exportId: string
  createdAt: number
  schemaVersion: number
  counts: Record<string, number>
  warnings: string[]
  /** Importación previa del mismo paquete (0 = ninguna). */
  duplicateOf: number
  /** Proyectos locales que parecen el mismo (identidad o nombre): solo sugerencia. */
  candidates: { projectId: number; name: string; why: string }[]
  technologies: string[]
  dependencies: number
  plans: number
  restoredAt?: string
  /** Archivos que el paquete puede reconstruir (ausente = solo metadatos: no hay contenido que recuperar). */
  project?: KxProjectContent
}
export type KxOpenResult =
  | { status: 'canceled' }
  | { status: 'locked'; token: string; fileName: string; error: string }
  | { status: 'ready'; inspection: KxInspection }
export interface KxImport {
  id: number
  exportId: string
  name: string
  mode: KxMode
  projectId: number
  projectName: string
  exportedAt: number
  importedAt: number
  state: 'active' | 'reverted'
  items: number
  duplicates: number
  conflicts: number
  adopted: number
}
export interface KxItem {
  id: number
  importId: number
  uid: string
  kind: KxItemKind
  text: string
  basis: KxBasis
  confidence: number
  sourceCreatedAt: number
  sourceUpdatedAt: number
  sourceStatus: string
  state: 'imported' | 'adopted' | 'proposed' | 'dismissed' | 'duplicate'
  conflictWith: string
  match: KxMatchStatus | ''
  matchConfidence: number
  evidence: string[]
}
export interface KxComparison {
  importId: number
  projectName: string
  comparedAt: number
  files: {
    unchanged: number
    modified: string[]
    moved: { from: string; to: string; confidence: number; why: string }[]
    removed: string[]
    added: string[]
    ambiguous: { from: string; candidates: string[] }[]
  }
  renamedSymbols: { file: string; from: string; to: string; confidence: number }[]
  dependencies: { added: string[]; removed: string[]; changed: string[] }
  counts: Record<KxMatchStatus, number>
  items: KxItem[]
  notes: string[]
}
export interface KxLogEntry { id: number; at: number; op: string; project: string; result: string; destination: string }
export interface KxMailStatus { provider: 'microsoft'; configured: boolean; connected: boolean; account: string; maxBytes: number; error: string }
export type KxMailResult = { sent: false; reason: string } | { sent: true; recipient: string; size: number }
export interface PersonalPkHistory {
  id: number
  entryId: number
  proposalId: number
  action: string
  oldText: string
  newText: string
  at: number
}
/** Hito 3: estado del conocimiento de un proyecto. `available` solo si el análisis está al día; el resto nunca se presenta como vigente. */
export type PersonalPkAvailability = 'available' | 'stale' | 'partial' | 'not-analyzed' | 'error' | 'unavailable' | 'disabled'
export interface PersonalPkFact {
  topic: string
  text: string
  level: 'direct' | 'derived' | 'inference' | 'unknown'
  confidence: number
  evidence: string[]
}
export interface PersonalPkOverview {
  projectId: number
  name: string
  status: PersonalPkAvailability
  /** Explicación en español de por qué no hay (o por qué es parcial) el conocimiento; vacía si está disponible. */
  reason: string
  analyzedAt: number
  /** Qué parte del catálogo se miró (un proyecto grande se resume sobre una muestra: nunca se presenta como el total). */
  coverage: { files: number; relationsSeen: number; truncated: boolean }
  facts: PersonalPkFact[]
  /** `hit` = reutilizado de la caché por huella de evidencia; `rebuilt` = recalculado. */
  summary: 'hit' | 'rebuilt' | 'none'
}
/** Inspección del contexto de proyecto de un mensaje: qué se recuperaría y de dónde (procedencia), sin contenido de archivos. */
export interface PersonalPkInspect {
  enabled: boolean
  project: PersonalProjectInfo | null
  reason: string
  used: PersonalContextUse[]
  estimatedTokens: number
  stats: { queries: number; retrieved: number; selected: number; dropped: number; graphEdges: number }
  timings: { resolveMs: number; summaryMs: number; selectMs: number; totalMs: number }
}
export interface PersonalProjectInfo {
  id: number
  name: string
  by: string
  intent: string
  summary: string
  freshness: string
  ms: number
}
export interface PersonalContextReport {
  enabled: boolean
  used: PersonalContextUse[]
  estimatedTokens: number
  at: number
  project?: PersonalProjectInfo
}
export interface PersonalStatus {
  schemaVersion: number
  facts: Record<FactStatus, number>
  episodes: number
  observations: number
  lastBackup: PersonalBackup | null
}

// ── Personal AI: conversaciones personales (F3.2; viven en memoria.db, sin tarea) ──
export type PersonalAutonomy = 'analysis' | 'proposal' | 'supervised'
export type PersonalConvState = 'active' | 'archived'
export type PersonalConvAccess = 'read' | 'write'

export interface PersonalConversation {
  id: string
  title: string
  goal: string
  state: PersonalConvState
  autonomy: PersonalAutonomy
  provider: string
  model: string
  createdAt: number
  lastActivityAt: number
  messageCount: number
  /** Proyectos de la conversación con el acceso pedido (el efectivo se calcula en main: nunca supera el global). */
  projects: { projectId: number; access: PersonalConvAccess }[]
}

export interface PersonalConvMessage {
  id: number
  convId: string
  role: 'user' | 'assistant' | 'system'
  text: string
  ts: number
  /** Modo efectivo con el que se trató el mensaje. */
  mode?: 'ask' | 'edit' | 'plan'
  /** Plan que originó este mensaje: su tarjeta va justo debajo. */
  planId?: string
}

export interface PersonalConvEvent {
  id: number
  convId: string
  ts: number
  kind: string
  detail: string
}

export interface PersonalConvInput {
  title?: string
  goal?: string
  autonomy?: PersonalAutonomy
  provider?: string
  model?: string
  projects?: { projectId: number; access: PersonalConvAccess }[]
}

export interface PersonalConvPatch extends PersonalConvInput {
  state?: PersonalConvState
}

export interface PersonalConvFilter {
  state?: PersonalConvState
  search?: string
  limit?: number
}

/** Estados de análisis de un proyecto (Project Intelligence). */
export type PersonalPiState = 'pending' | 'indexing' | 'updated' | 'stale' | 'error' | 'cancelled' | 'no_access'

export interface PersonalPiRepo {
  projectId: number
  name: string
  path: string
  access: 'none' | PersonalConvAccess
  state: PersonalPiState
  /** Resultado de revalidar AHORA el permiso, la ruta y las exclusiones (no el estado guardado). */
  authorized: boolean
  reason: string
  registeredAt: number
  lastAnalysisAt: number
  filesIndexed: number
  purgePending: boolean
  error: string
  /** Archivos del catálogo (indexados + omitidos + con error) y de ellos los omitidos/con error. */
  filesTotal: number
  filesSkipped: number
  /** Hay una pasada viva ahora mismo. */
  scanning: boolean
  /** Inicio de la última pasada (0 si nunca). */
  lastStartedAt: number
}

/** Estado y progreso de una pasada de descubrimiento. Solo recuentos: nunca rutas, nombres ni hashes. */
export interface PersonalPiScan {
  projectId: number
  running: boolean
  outcome: 'complete' | 'incomplete' | 'limit' | 'cancelled' | 'revoked' | 'superseded' | 'error' | ''
  startedAt: number
  finishedAt: number
  eligible: number
  added: number
  modified: number
  unchanged: number
  deleted: number
  skipped: number
  errors: number
}

/** Estado de la pasada de análisis del catálogo. Solo recuentos: nunca rutas, nombres, hashes ni contenido. `state` vacío = sin pasadas (o sin autorización). */
export interface PersonalPiAnalysis {
  projectId: number
  running: boolean
  state: 'running' | 'complete' | 'incomplete' | 'cancelled' | 'revoked' | 'superseded' | 'error' | ''
  startedAt: number
  finishedAt: number
  /** El catálogo estaba completo al empezar; si no, la pasada nunca figura como completa. */
  catalogComplete: boolean
  total: number
  verified: number
  analyzed: number
  stale: number
  missing: number
  skipped: number
  errors: number
}

// ───────── Project Intelligence · consultas del conocimiento (S3.6). Solo lectura sobre el catálogo; nunca abren archivos del repo ─────────
/** Vigencia de un dato: `current` = confirmado por el último análisis; `previous` = se conserva de un análisis anterior sin reconfirmar; `invalid` = retirado (solo con `include: 'all'`). */
export type PersonalPiVigencia = 'current' | 'previous' | 'invalid'
/** Qué se incluye: por defecto solo lo vigente. `withPrevious` añade lo anterior (siempre etiquetado); `all`, también lo inválido. */
export type PersonalPiInclude = 'current' | 'withPrevious' | 'all'
/** Estado de la resolución de una relación: `resolved` (destino en el repo), `external` (paquete), el resto es incertidumbre explícita. */
export type PersonalPiResolution = 'resolved' | 'external' | 'not-found' | 'ambiguous' | 'unsupported' | 'unverifiable' | ''

export interface PersonalPiPage<T> {
  projectId: number
  items: T[]
  /** Hay más resultados que `limit`; usa `nextOffset`. */
  truncated: boolean
  nextOffset: number | null
  /** Vacío si la consulta se resolvió; si no, el motivo (p. ej. archivo fuera del catálogo). Nunca un resultado vacío mudo. */
  reason: string
  /** Estado del catálogo al consultar: durante una exploración los datos pueden estar a medias. */
  repoState: PersonalPiState
}

export interface PersonalPiFilesQuery {
  /** Prefijo de ruta relativa (sin comodines). */
  pathPrefix?: string
  /** Extensión con punto, p. ej. `.ts`. */
  ext?: string
  kind?: 'manifest' | 'doc' | 'code' | 'config' | 'other'
  /** `analyzed` = análisis al día; `stale` = el archivo cambió tras analizarse; `pending` = sin analizar; `outdated` = analizado con una versión anterior; `none` = ningún analizador aplica. */
  analysis?: 'analyzed' | 'stale' | 'pending' | 'outdated' | 'none'
  /** Solo archivos con resultados `previous` (parciales o no reconfirmados). */
  hasPrevious?: boolean
  /** mtime mínimo (ms). */
  modifiedSince?: number
  limit?: number
  offset?: number
}
export interface PersonalPiFileRow {
  rel: string
  ext: string
  kind: string
  size: number
  mtime: number
  state: 'indexed' | 'skipped' | 'error'
  analysis: 'analyzed' | 'stale' | 'pending' | 'outdated' | 'none'
  /** Analizadores con resultados vigentes en el archivo (id y versión). */
  analyzers: { id: string; version: number }[]
  hasPrevious: boolean
}

export interface PersonalPiSymbolsQuery {
  name?: string
  /** `exact` (por defecto), `prefix` o `contains`; sin distinguir mayúsculas solo en `prefix`/`contains`. */
  match?: 'exact' | 'prefix' | 'contains'
  /** function, class, method, interface, type, constant, variable… Sin indicar: solo declaraciones (no imports/exports). */
  type?: string
  /** Limita a un archivo (ruta relativa del catálogo). */
  file?: string
  include?: PersonalPiInclude
  limit?: number
  offset?: number
}
export interface PersonalPiProvenance {
  analyzer: string
  analyzerVersion: number
  origin: 'observed' | 'derived' | 'inferred' | string
  /** Huella de la entrada con la que se produjo el dato. */
  inputHash: string
  vigencia: PersonalPiVigencia
  invalidReason: string
}
export interface PersonalPiSymbolRow {
  /** Identidad estable; el nombre NO es único: hay que distinguir por clave. */
  key: string
  name: string
  type: string
  file: string
  line: number
  /** Nombres con los que el archivo lo exporta (vacío si no se demostró ninguna exportación). */
  exportedAs: string[]
  provenance: PersonalPiProvenance
}

export interface PersonalPiRelationsQuery {
  /** Archivo del catálogo. */
  file?: string
  /** `out` = lo que declara el archivo; `in` = lo que apunta al archivo o al símbolo. Por defecto `out`. */
  direction?: 'out' | 'in'
  kind?: 'imports' | 'exports' | 'reexports'
  /** Entrantes a un símbolo concreto (clave estable). */
  symbolKey?: string
  resolution?: Exclude<PersonalPiResolution, ''>
  /** Solo las que no se pudieron resolver con certeza (no encontrado, ambiguo, no soportado, no verificable). */
  unresolvedOnly?: boolean
  include?: PersonalPiInclude
  limit?: number
  offset?: number
}
export interface PersonalPiRelationRow {
  key: string
  kind: 'imports' | 'exports' | 'reexports'
  from: string
  /** Especificador tal como figura en el código (o nombre exportado). */
  specifier: string
  /** Archivo destino si se demostró; vacío si no. */
  to: string
  resolution: PersonalPiResolution
  /** Motivo concreto de la resolución o de su incertidumbre (sin contenido del repo). */
  detail: string
  symbol: string
  alias: string
  form: string
  typeOnly: boolean
  /** Elemento del catálogo demostrado como destino (vacío = solo se demostró la dependencia entre archivos). */
  targetKey: string
  line: number
  provenance: PersonalPiProvenance
  /** Evidencia observada de la que sale: analizador y versión que la extrajo. */
  evidence: { analyzer: string; version: number } | null
}

export interface PersonalPiItemDetail {
  found: boolean
  /** Si `found` es falso: por qué (no existe en el catálogo del proyecto). */
  reason: string
  symbol: PersonalPiSymbolRow | null
  /** Exportaciones de este elemento (relaciones `exports` cuyo destino es el elemento). */
  exports: PersonalPiRelationRow[]
  /** Quién lo importa o reexporta con correspondencia demostrada. */
  consumers: PersonalPiRelationRow[]
  consumersTruncated: boolean
}

export interface PersonalPiGraphQuery {
  /** Archivo de partida. */
  file: string
  /** `imports` = dependencias; `importedBy` = dependientes. */
  direction?: 'imports' | 'importedBy'
  /** Por defecto 2; máximo 8. */
  depth?: number
  /** Aristas máximas (por defecto 200; máximo 500). */
  limit?: number
  include?: PersonalPiInclude
}
export interface PersonalPiGraphEdge {
  from: string
  to: string
  kind: 'imports' | 'reexports'
  typeOnly: boolean
  /** Distancia desde el archivo de partida (1 = directa). */
  depth: number
  vigencia: PersonalPiVigencia
}
export interface PersonalPiGraph {
  projectId: number
  found: boolean
  reason: string
  file: string
  direction: 'imports' | 'importedBy'
  depth: number
  /** Archivos alcanzados y su distancia mínima (el de partida es 0). */
  nodes: { rel: string; depth: number }[]
  edges: PersonalPiGraphEdge[]
  /** Se cortó por `limit` o por la profundidad: hay más grafo del que se devuelve. */
  truncated: boolean
  /** Dependencias del archivo de partida que no se pudieron resolver (no se omiten: son incertidumbre). */
  unresolved: number
  repoState: PersonalPiState
}

/** Vista global del proyecto (panel «red neuronal»): archivos más conectados y dependencias demostradas entre ellos. */
export interface PersonalPiNetwork {
  projectId: number
  found: boolean
  reason: string
  nodes: { rel: string; in: number; out: number }[]
  edges: { from: string; to: string }[]
  totalFiles: number
  totalEdges: number
  truncated: boolean
  repoState: PersonalPiState
}

export interface PersonalProject {
  id: number
  name: string
  path: string
  /** Máximo global: ninguna conversación puede superarlo. */
  access: 'none' | PersonalConvAccess
  createdAt: number
  updatedAt: number
}

export interface PersonalProjectInput {
  path: string
  name?: string
  access?: PersonalProject['access']
}

export interface PersonalConvDetail {
  conversation: PersonalConversation
  messages: PersonalConvMessage[]
  running: boolean
  /** Resultado del último turno según el registro del motor (solo el estado, nunca texto): sin turnos → null. */
  lastRun: PersonalConvLastRun | null
}

export type PersonalConvLastRun = 'ok' | 'cancelled' | 'error' | 'unsupported' | 'interrupted'

export interface PersonalEffective {
  convId: string
  autonomy: PersonalAutonomy
  folders: { projectId: number; name: string; path: string; access: PersonalConvAccess; globalAccess: PersonalProject['access']; requestedAccess: PersonalConvAccess }[]
  skipped: { projectId: number; name: string; reason: string }[]
  denyFolders: string[]
  /** Siempre false hasta F3.4. */
  writeEnabled: false
}

/** Aviso del motor de conversaciones personales al renderer (sin contenido de tareas). */
export type PersonalRunEvent =
  | { convId: string; type: 'state'; running: boolean }
  | { convId: string; type: 'delta'; text: string }
  | { convId: string; type: 'message'; message: PersonalConvMessage }
  | { convId: string; type: 'activity'; tool: string }
  /** Hito 4: un plan cambió de estado o recibió un evento (solo ids y estado; el contenido se pide con `personal:plan-get`). */
  | { convId: string; type: 'plan'; planId: string; state: PersonalPlanState }

// ── Hito 5: disponibilidad de la planificación (la calcula main; el renderer solo la pinta) ──
export type PersonalPlanReadiness = 'ready' | 'unregistered' | 'pending' | 'exploring' | 'incomplete' | 'error' | 'revoked'
export interface PersonalPlanProject {
  projectId: number
  name: string
  state: PersonalPlanReadiness
  /** Listo, pero los archivos cambiaron desde el último análisis. */
  stale: boolean
  reason: string
}
export interface PersonalPlanAvailability {
  ok: boolean
  reason: string
  projects: PersonalPlanProject[]
}

// ── Hito 4: planes, autorización y ejecución supervisada ──
/** planning → awaiting (esperando autorización) → approved → executing → verifying → done | partial | failed; o rejected | cancelled | superseded. */
export type PersonalPlanState = 'planning' | 'awaiting' | 'approved' | 'executing' | 'verifying' | 'done' | 'partial' | 'failed' | 'cancelled' | 'rejected' | 'superseded'
/** confirmed = existe en disco ahora; new = archivo a crear; inferred = deducido por convención (no comprobado); unknown = sin base. */
export type PersonalPlanEvidence = 'confirmed' | 'new' | 'inferred' | 'unknown'
export interface PersonalPlanFile {
  path: string
  action: 'modify' | 'create' | 'delete'
  reason: string
  evidence: PersonalPlanEvidence
}
export interface PersonalPlanBody {
  objective: string
  problem: string
  files: PersonalPlanFile[]
  components: string[]
  dependencies: string[]
  changes: string[]
  risks: string[]
  tests: string[]
  criteria: string[]
  /** Ids de verificación que la APP sabe ejecutar (typecheck, test, build, lint…). El modelo nunca aporta comandos. */
  checks: string[]
  /** La app instalará las dependencias declaradas (npm ci --ignore-scripts) en la copia aislada para poder verificar. */
  install?: boolean
  /** Lo que el modelo declara no saber, y avisos de validación de main (archivos descartados, etc.). */
  unknowns: string[]
  warnings: string[]
}
export interface PersonalPlanRisk {
  level: 'low' | 'medium' | 'high' | 'forbidden'
  reasons: string[]
  /** Categorías que exigen un reconocimiento específico al aprobar. */
  ack: string[]
  /** Categorías prohibidas: el plan no se puede aprobar mientras existan. */
  blocked: string[]
}
export interface PersonalPlanChange {
  path: string
  status: 'M' | 'A' | 'D' | 'R' | '?'
  planned: boolean
}
export interface PersonalPlanCheck {
  id: string
  label: string
  /** null = no se pudo ejecutar (no es un fallo del código). */
  ok: boolean | null
  ms: number
  output: string
}
export interface PersonalPlanResult {
  /** verified = cambios dentro del plan y comprobaciones superadas; executed = hecho pero sin comprobaciones; partial = hecho con desvíos o fallos; failed = no se completó; unverified = no se pudo comprobar. */
  outcome: 'verified' | 'executed' | 'partial' | 'failed' | 'unverified'
  /** enforced = el CLI confina las herramientas; after-the-fact = solo se comprueba el resultado. */
  assurance: 'enforced' | 'after-the-fact'
  changed: PersonalPlanChange[]
  unexpected: string[]
  checks: PersonalPlanCheck[]
  diffHash: string
  stat: { files: number; additions: number; deletions: number }
  postRisk: PersonalPlanRisk
  summary: string
  /** Lo que el asistente dijo al terminar (recortado y sin secretos). */
  notes?: string
  /** Lo que declaró necesitar y no estaba en el plan: exige un plan nuevo y otra autorización. */
  needs?: string[]
  /** El diff ya se aplicó al proyecto (acción explícita aparte). */
  applied: boolean
  discarded: boolean
  /** Hito 12: comprobaciones que fallaron antes de cada intento de corrección. */
  attempts?: { n: number; failed: string[]; error: string }[]
  /** Hito 12: lo que TÚ dijiste tras probar el resultado; es lo único que cuenta como verificación humana. */
  verdict?: { ok: boolean; note: string; at: number }
}
export interface NexuSendInput {
  text: string
  intent: 'ask' | 'edit' | 'plan'
  files?: Attachment[]
  ctx?: { kinds: ContextKind[]; terminal?: string }
}
export interface NexuSendResult {
  intent: 'ask' | 'edit' | 'plan'
  /** Por qué se trató distinto a lo elegido en el selector. */
  note: string
  planId?: string
  /** Mensaje guardado en una conversación general. */
  message?: PersonalConvMessage
}
export interface PersonalPlan {
  /** «plan» = solo se pidió planificar; «edit» = se pidió editar (planificar primero). */
  intent?: 'edit' | 'plan'
  id: string
  convId: string
  projectId: number
  projectName: string
  request: string
  provider: 'claude' | 'copilot' | 'gemini'
  state: PersonalPlanState
  /** Adjuntos guardados con el plan y si su original sigue igual. */
  attachments?: { name: string; size: number; sha256: string; status: 'leído' | 'recortado' | 'no leído'; reason: string; original: 'igual' | 'cambiado' | 'ausente' | 'desconocido' }[]
  revision: number
  body: PersonalPlanBody
  risk: PersonalPlanRisk
  hash: string
  approved: boolean
  approvedAt: number
  /** ¿Se puede aprobar ahora? (con el motivo si no). */
  approvable: { ok: boolean; reason: string }
  checksAvailable: { id: string; label: string }[]
  error: string
  result: PersonalPlanResult | null
  createdAt: number
  updatedAt: number
}
export interface PersonalPlanEvent {
  id: number
  at: number
  kind: string
  detail: string
}
export interface PersonalPlanDiff {
  planId: string
  /** Diff unificado (recortado si es enorme). */
  text: string
  truncated: boolean
  diffHash: string
  stat: { files: number; additions: number; deletions: number }
}
