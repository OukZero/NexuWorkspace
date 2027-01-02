import type { View } from './ui'

/** Secciones que dependen de Claude Code (agentes con edición, guion de vídeo): bloqueadas con Copilot. */
export const CLAUDE_ONLY_VIEWS: View[] = ['team', 'videos']

/** Secciones del menú lateral: [vista, icono, nombre]. Su orden y visibilidad se configuran en Apariencia. */
export const NAV_GROUPS: Array<{ title: string; items: Array<[View, string, string]> }> = [
  {
    title: 'Hoy',
    items: [
      ['modules', '▣', 'Módulos'],
      ['today', '⌂', 'Inicio'],
      ['guide', '❓', 'Guía'],
      ['board', '▦', 'Tablero'],
      ['workspace', '▥', 'Espacio'],
      ['chat', '💬', 'Chats'],
      ['assistant', '✦', 'Asistente'],
      ['pi', '◇', 'Proyectos'],
      ['brain', '✺', 'Memoria viva'],
      ['plans', '☑', 'Planes'],
      ['news', '📰', 'Novedades']
    ]
  },
  {
    title: 'Tiempo',
    items: [
      ['hours', '⏱', 'Imputación de horas'],
      ['redmine', '✓', 'Calendario Redmine'],
      ['dashboard', '▤', 'Productividad'],
      ['usage', '◔', 'Consumo IA']
    ]
  },
  {
    title: 'Trabajo',
    items: [
      ['notes', '✎', 'Notas'],
      ['meetings', '●', 'Reuniones'],
      ['arch', '🏛', 'Arquitectura'],
      ['diagrams', '⬡', 'Diagramas'],
      ['learn', '🎓', 'Aprender'],
      ['memory', '🧠', 'Memoria'],
      ['groups', '🗂', 'Carpetas']
    ]
  },
  {
    title: 'Agentes y vídeo',
    items: [
      ['team', '🧑‍💻', 'Equipo'],
      ['videos', '🎬', 'Videos']
    ]
  },
  {
    title: 'Extras',
    items: [
      ['web', '🌐', 'Navegador'],
      ['api', '⇄', 'API'],
      ['music', '♫', 'Música'],
      ['whatsapp', '💬', 'WhatsApp'],
      ['social', '👥', 'Social'],
      ['fintoc', '🏦', 'Fintoc']
    ]
  }
]
