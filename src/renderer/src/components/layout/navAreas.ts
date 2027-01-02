import type { View } from '../../ui'
import { NAV_GROUPS } from '../../navDefs'
import type { GlyphName } from '../plaza/glyphs'

/** Siete áreas en lugar de ~25 entradas sueltas. Cada vista pertenece a una sola área. */
export const AREAS: Array<{ id: string; name: string; icon: GlyphName; views: View[] }> = [
  { id: 'hoy', name: 'Hoy', icon: 'panelhome', views: ['today', 'news', 'guide', 'modules'] },
  { id: 'tareas', name: 'Tareas', icon: 'board', views: ['board', 'workspace', 'groups'] },
  { id: 'chat', name: 'Chat IA', icon: 'chats', views: ['chat', 'assistant', 'pi', 'brain', 'plans', 'history', 'team', 'videos'] },
  { id: 'tiempo', name: 'Tiempo', icon: 'hours', views: ['hours', 'redmine', 'dashboard', 'usage'] },
  { id: 'saber', name: 'Conocimiento', icon: 'files', views: ['notes', 'meetings', 'arch', 'diagrams', 'learn', 'memory'] },
  { id: 'dev', name: 'Desarrollo', icon: 'send', views: ['api', 'web'] },
  { id: 'explorar', name: 'Explorar', icon: 'popout', views: ['music', 'whatsapp', 'social', 'fintoc'] }
]

/** Icono y descripción corta de cada vista para el menú del área. */
export const MOD: Record<string, [GlyphName, string]> = {
  pi: ['design', 'Mapa de tus proyectos'],
  brain: ['sparkle', 'Lo que sabe y dónde se apoya'],
  plans: ['check', 'Cambios con tu aprobación'],
  today: ['today', 'Resumen del día'],
  guide: ['info', 'Guía de uso'],
  modules: ['list', 'Activa o oculta módulos'],
  board: ['board', 'Tareas por estado'],
  workspace: ['workspace', 'Varios paneles a la vez'],
  groups: ['folders', 'Carpetas para la IA'],
  chat: ['chat', 'Conversaciones con la IA'],
  history: ['history', 'Chats anteriores'],
  team: ['sparkle', 'Agentes a medida'],
  videos: ['play', 'Videos de funcionalidades'],
  hours: ['hours', 'Tiempo por día'],
  redmine: ['redmine', 'Imputación de horas'],
  dashboard: ['panel', 'Gráficas y foco'],
  usage: ['usage', 'Consumo y límites'],
  notes: ['edit', 'Notas en Markdown'],
  meetings: ['volume', 'Graba y resume'],
  arch: ['design', 'Arquitectura con IA'],
  diagrams: ['splitright', 'BPMN, UML y ER'],
  learn: ['files', 'Cursos redactados por IA'],
  memory: ['sparkle', 'Búsqueda semántica local'],
  assistant: ['chats', 'Conversaciones con tu asistente personal'],
  news: ['sparkle', 'Novedades de IA y tu stack'],
  api: ['send', 'Cliente HTTP'],
  web: ['link', 'Navegador con pestañas'],
  music: ['music', 'Spotify'],
  whatsapp: ['chats', 'WhatsApp Web'],
  social: ['desk', 'Plaza del equipo'],
  fintoc: ['lock', 'Links bancarios']
}

export const LABEL =new Map<string, string>([['history', 'Historial'], ...NAV_GROUPS.flatMap((g) => g.items.map(([v, , n]) => [v, n] as [string, string]))])
