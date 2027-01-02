import { useSyncExternalStore } from 'react'

/** Id de un perfil de uso. Se guarda tal cual en localStorage y en `Settings.profile`, así que no se renombra. */
export type AppMode = 'esencial' | 'completo'

/** Un perfil es solo datos: qué módulos habilita. Añadir otro no requiere tocar la lógica. */
export interface Profile {
  id: AppMode
  icon: string
  title: string
  text: string
  items: string
  /** Módulos habilitados ('all' = todos). Los de CORE_VIEWS están siempre. */
  modules: 'all' | readonly string[]
  /** Se ofrecen como opción dentro del perfil (el resto también se puede activar a mano desde Módulos). */
  optional?: readonly string[]
}

/** Siempre disponibles, sea cual sea el perfil. */
export const CORE_VIEWS: readonly string[] = ['modules', 'today', 'guide', 'settings', 'history']

export const PROFILES: readonly Profile[] = [
  {
    id: 'esencial',
    icon: '🎯',
    title: 'Tareas e imputación de horas',
    text: 'Lo justo para trabajar en tus tareas y registrar tus horas, sin ruido.',
    items: 'Tablero · Chats · Redmine · Horas · Carpetas · Música · Social (opcional)',
    modules: ['board', 'chat', 'redmine', 'hours', 'groups', 'music'],
    optional: ['social']
  },
  {
    id: 'completo',
    icon: '🚀',
    title: 'Completo',
    text: 'Todos los módulos: notas, reuniones, agentes, diagramas, cursos, videos, navegador…',
    items: 'Todo lo anterior y mucho más',
    modules: 'all'
  }
]

const byId = (id: AppMode | null): Profile | undefined => PROFILES.find((p) => p.id === id)
export const getProfile = (): Profile | undefined => byId(mode)

const K_MODE = 'appMode'
const K_EXTRA = 'appModeExtra'
const K_ASK = 'appModeAsk'

const get = (k: string): string | null => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const put = (k: string, v: string | null): void => {
  try {
    if (v === null) localStorage.removeItem(k)
    else localStorage.setItem(k, v)
  } catch {
    /* sin storage */
  }
}

const asMode = (m: unknown): AppMode | null => (PROFILES.some((p) => p.id === m) ? (m as AppMode) : null)
const asList = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : [])
const readExtra = (): string[] => {
  try {
    return asList(JSON.parse(get(K_EXTRA) ?? '[]'))
  } catch {
    return []
  }
}

let mode = asMode(get(K_MODE))
let extra = readExtra()
let ask = get(K_ASK) === '1'
// el selector sale al abrir si aún no se eligió perfil o si se pidió que pregunte siempre
let picker = mode === null || ask
let ver = 0
const subs = new Set<() => void>()
const emit = (): void => {
  ver++
  subs.forEach((f) => f())
}

addEventListener('storage', (e) => {
  if (e.key === K_MODE || e.key === K_EXTRA || e.key === K_ASK || e.key === null) {
    mode = asMode(get(K_MODE))
    extra = readExtra()
    ask = get(K_ASK) === '1'
    emit()
  }
})

/** Copia la elección a los ajustes de la cuenta (localStorage queda como caché para arrancar sin esperar a la base de datos). */
function persist(): void {
  put(K_MODE, mode)
  put(K_EXTRA, JSON.stringify(extra))
  put(K_ASK, ask ? '1' : '0')
  void window.api?.call('settings:save', { profile: { mode: mode ?? undefined, extras: extra, ask } }).catch(() => undefined)
}

/** Al arrancar: si hay perfil guardado en los ajustes, manda sobre el de este navegador. */
export function hydrateProfile(fromDb: { mode?: string; extras?: string[]; ask?: boolean } | undefined): void {
  const m = asMode(fromDb?.mode)
  if (!m) return
  mode = m
  extra = asList(fromDb?.extras)
  ask = fromDb?.ask === true
  picker = ask
  put(K_MODE, mode)
  put(K_EXTRA, JSON.stringify(extra))
  put(K_ASK, ask ? '1' : '0')
  emit()
}

export const getMode = (): AppMode | null => mode
export const getAsk = (): boolean => ask

/** ¿Está habilitado este módulo en el perfil actual? Sin perfil elegido se muestra todo. */
export function moduleOn(v: string): boolean {
  // los apartados del asistente siguen al módulo «Asistente»
  if (v === 'pi' || v === 'brain' || v === 'plans') v = 'assistant'
  const p = byId(mode)
  if (!p || p.modules === 'all') return true
  return CORE_VIEWS.includes(v) || p.modules.includes(v) || extra.includes(v)
}
/** ¿Se puede quitar? Los básicos del perfil no; los activados a mano sí. */
export const isExtra = (v: string): boolean => extra.includes(v)

export function setMode(m: AppMode): void {
  mode = m
  picker = false
  persist()
  emit()
}
export function setAsk(on: boolean): void {
  ask = on
  persist()
  emit()
}
export function openPicker(): void {
  picker = true
  emit()
}
export function closePicker(): void {
  picker = false
  emit()
}
export function toggleExtra(v: string): void {
  extra = extra.includes(v) ? extra.filter((x) => x !== v) : [...extra, v]
  persist()
  emit()
}

/** Se suscribe al perfil: re-renderiza al cambiarlo. */
export function useAppMode(): { mode: AppMode | null; picker: boolean; ask: boolean } {
  useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => ver
  )
  return { mode, picker, ask }
}
