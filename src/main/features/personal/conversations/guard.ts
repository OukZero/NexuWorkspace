import os from 'node:os'
import path from 'node:path'
import { normFolder, within } from '../activity/exclusions'

/**
 * Ubicaciones y archivos sensibles de Personal AI (F3.2.2). Un único módulo, solo en main: lo usan el registro de carpetas
 * (no se pueden autorizar), el permiso efectivo (se revalida en cada turno) y el CLI (reglas de denegación). La futura capa
 * MCP/F3.3 debe reutilizarlo en vez de crear otra lista.
 */
export interface GuardEnv {
  home: string
  /** `userData` de la app (bases de datos, tokens, sesiones de WhatsApp/Spotify…). */
  userData: string
  /** Carpeta de trabajo propia del asistente (vacía, fuera de `userData`). */
  workDir?: string
  appData?: string
  localAppData?: string
  programData?: string
  programFiles?: string[]
  windir?: string
  /** Rutas adicionales a vetar (pruebas / ajustes futuros). */
  extra?: string[]
}

/** Entorno real del equipo. `userData` y `workDir` los aporta quien llama (viven en Electron). */
export function realGuardEnv(userData: string, workDir?: string): GuardEnv {
  const e = process.env
  const home = os.homedir()
  return {
    home,
    userData,
    workDir,
    appData: e.APPDATA || path.join(home, 'AppData', 'Roaming'),
    localAppData: e.LOCALAPPDATA || path.join(home, 'AppData', 'Local'),
    programData: e.ProgramData,
    programFiles: [e.ProgramFiles, e['ProgramFiles(x86)'], e.ProgramW6432].filter((x): x is string => !!x),
    windir: e.SystemRoot || e.windir
  }
}

/** Subcarpetas del perfil con credenciales: nunca autorizables (ni nada dentro de ellas). */
const HOME_SECRET_DIRS = ['.claude', '.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker', '.config', '.gcloud', '.npm', '.nuget', '.vscode', 'AppData']

export interface Forbidden {
  path: string
  /** `tree`: nada dentro. `exact`: solo esa carpeta (y cualquier ancestro suyo, que la contendría). */
  kind: 'tree' | 'exact'
  why: string
}

export function forbiddenLocations(env: GuardEnv): Forbidden[] {
  const out: Forbidden[] = []
  const add = (p: string | undefined, kind: Forbidden['kind'], why: string): void => {
    if (p && p.trim()) out.push({ path: path.resolve(p), kind, why })
  }
  add(env.userData, 'tree', 'datos de la aplicación (bases de datos y sesiones)')
  add(env.workDir, 'tree', 'carpeta de trabajo interna del asistente')
  for (const d of HOME_SECRET_DIRS) add(path.join(env.home, d), 'tree', `carpeta de credenciales o configuración (${d})`)
  add(env.appData, 'tree', 'datos de aplicaciones del usuario (AppData)')
  add(env.localAppData, 'tree', 'datos de aplicaciones del usuario (AppData)')
  add(env.home, 'exact', 'tu carpeta de usuario completa')
  add(path.dirname(env.home), 'exact', 'la carpeta de usuarios del sistema')
  add(env.windir, 'tree', 'carpeta del sistema')
  for (const p of env.programFiles ?? []) add(p, 'tree', 'programas instalados')
  add(env.programData, 'tree', 'datos del sistema (ProgramData)')
  for (const p of env.extra ?? []) add(p, 'tree', 'ubicación vetada')
  return out
}

/**
 * Lanza si `real` (ya canónica) no puede autorizarse: es una ubicación sensible, está dentro de una, o la CONTIENE
 * (autorizar un ancestro de `~/.ssh` o de `userData` también las expondría). Una subcarpeta normal de Documentos o un
 * proyecto en `C:\dev` pasan.
 */
export function assertAuthorizable(real: string, env: GuardEnv): void {
  const n = normFolder(real)
  if (!n) throw new Error('La ruta no es válida.')
  if (path.parse(path.resolve(real)).root.toLowerCase().replace(/[\\/]+$/, '') === n) throw new Error('No se puede autorizar la raíz de una unidad.')
  for (const f of forbiddenLocations(env)) {
    const fn = normFolder(f.path)
    if (!fn) continue
    if (n === fn) throw new Error(`No se puede autorizar esta carpeta: ${f.why}.`)
    if (f.kind === 'tree' && within(n, fn)) throw new Error(`No se puede autorizar esta carpeta: está dentro de ${f.why}.`)
    if (within(fn, n)) throw new Error(`No se puede autorizar esta carpeta: contiene ${f.why}. Elige una subcarpeta concreta.`)
  }
}

/** ¿Se puede autorizar? Variante sin excepción para el permiso efectivo (devuelve el motivo). */
export function whyForbidden(real: string, env: GuardEnv): string | null {
  try {
    assertAuthorizable(real, env)
    return null
  } catch (e) {
    return (e as Error).message
  }
}

/**
 * Archivos sensibles que se deniegan SIEMPRE dentro de cualquier carpeta autorizada (sintaxis de permisos de Claude Code,
 * relativa a cada ruta con `**`). Se suma a las exclusiones del usuario, que van aparte y mandan sobre cualquier permiso.
 * Es una red de seguridad por nombre: no sustituye elegir bien las carpetas.
 */
export const SENSITIVE_FILE_GLOBS = [
  '**/.env',
  '**/.env.*',
  '**/*.pem',
  '**/*.key',
  '**/*.pfx',
  '**/*.p12',
  '**/*.kdbx',
  '**/id_rsa*',
  '**/id_dsa*',
  '**/id_ecdsa*',
  '**/id_ed25519*',
  '**/.git/config',
  '**/.git-credentials',
  '**/.netrc',
  '**/.npmrc',
  '**/.pypirc',
  '**/.aws/**',
  '**/.ssh/**',
  '**/credentials',
  '**/credentials.*',
  '**/secrets.*',
  '**/*secret*.json',
  '**/*token*.json',
  '**/service-account*.json'
]
export const sensitiveFileDeny = (): string[] => SENSITIVE_FILE_GLOBS.map((g) => `Read(${g})`)

/** Nombre de archivo (no ruta) que coincide con la lista de sensibles: para el validador propio (MCP futuro) y las pruebas. */
export function isSensitiveFile(filePath: string): boolean {
  const p = filePath.replace(/\\/g, '/')
  const base = p.split('/').pop() ?? ''
  const re = (g: string): RegExp => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$', 'i')
  const b = base.toLowerCase()
  if (/\/\.git\/config$/i.test(p) || /\/\.(aws|ssh)\//i.test(p)) return true
  return SENSITIVE_FILE_GLOBS.filter((g) => !g.includes('/**') && !g.includes('.git/')).some((g) => re(g.replace(/^\*\*\//, '')).test(b))
}

let configured: GuardEnv | null = null
/** La app lo fija al arrancar las conversaciones; las pruebas fijan el suyo. */
export const configureGuard = (env: GuardEnv | null): void => void (configured = env)
/** Sin configurar NO hay valor por defecto: no se autoriza ni se usa ninguna carpeta (falla cerrado). */
export function getGuardEnv(): GuardEnv {
  if (!configured) throw new Error('La protección de ubicaciones sensibles no está configurada; no se puede autorizar ninguna carpeta.')
  return configured
}
