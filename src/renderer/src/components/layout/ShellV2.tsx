import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useUi, type View } from '../../ui'
import { NAV_GROUPS } from '../../navDefs'
import { moduleOn, useAppMode } from '../../modes'
import { G, type GlyphName } from '../plaza/glyphs'

/** V2: 7 áreas en lugar de ~25 entradas sueltas. Cada vista pertenece a una sola área. */
export const AREAS: Array<{ id: string; name: string; icon: GlyphName; views: View[] }> = [
  { id: 'hoy', name: 'Hoy', icon: 'panelhome', views: ['today', 'guide', 'modules'] },
  { id: 'tareas', name: 'Tareas', icon: 'board', views: ['board', 'workspace', 'groups'] },
  { id: 'chat', name: 'Chat IA', icon: 'chats', views: ['chat', 'history', 'team', 'videos'] },
  { id: 'tiempo', name: 'Tiempo', icon: 'hours', views: ['hours', 'redmine', 'dashboard', 'usage'] },
  { id: 'saber', name: 'Conocimiento', icon: 'files', views: ['notes', 'meetings', 'arch', 'diagrams', 'learn', 'memory', 'news'] },
  { id: 'dev', name: 'Desarrollo', icon: 'send', views: ['api', 'web'] },
  { id: 'explorar', name: 'Explorar', icon: 'popout', views: ['music', 'whatsapp', 'social', 'fintoc'] }
]

/** Icono y descripción corta de cada vista para el menú del área. */
const MOD: Record<string, [GlyphName, string]> = {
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
  news: ['sparkle', 'Novedades de IA y tu stack'],
  api: ['send', 'Cliente HTTP'],
  web: ['link', 'Navegador con pestañas'],
  music: ['music', 'Spotify'],
  whatsapp: ['chats', 'WhatsApp Web'],
  social: ['desk', 'Plaza del equipo'],
  fintoc: ['lock', 'Links bancarios']
}

export const LABEL =new Map<string, string>([['history', 'Historial'], ...NAV_GROUPS.flatMap((g) => g.items.map(([v, , n]) => [v, n] as [string, string]))])

/** Riel de iconos + menú del área: fijo (chincheta, tecla `[`) o flotante al pasar el ratón por el riel. */
export function ShellV2({ onSearch }: { onSearch: () => void }): ReactNode {
  const ui = useUi()
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem('v2panel') !== '0'
    } catch {
      return true
    }
  })
  const toggle = (): void =>
    setOpen((o) => {
      try {
        localStorage.setItem('v2panel', o ? '0' : '1')
      } catch {
        /* sin storage */
      }
      return !o
    })
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (e.key !== '[' || e.ctrlKey || e.metaKey || e.altKey || t?.closest('input, textarea, select, [contenteditable="true"]')) return
      toggle()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // menú flotante: se abre al pasar por el riel o por el propio menú y se cierra con un pequeño retraso
  const [hov, setHov] = useState<string | null>(null)
  const timer = useRef<number>(0)
  const enter = (id: string | null): void => {
    window.clearTimeout(timer.current)
    if (id) setHov(id)
  }
  const leave = (): void => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setHov(null), 220)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useAppMode() // re-renderiza al activar/desactivar módulos en la página Módulos
  // misma regla que la página Módulos: lo desactivado no sale en el menú (salvo la vista abierta y las de «Hoy»)
  const vis = (a: (typeof AREAS)[number]): View[] => a.views.filter((v) => a.id === 'hoy' || v === ui.view || moduleOn(v))
  const area = AREAS.find((a) => a.views.includes(ui.view)) ?? (ui.view === 'settings' ? null : AREAS[0])
  return (
    <>
      <nav className="v2rail" id="nav" aria-label="Áreas" onMouseLeave={leave}>
        <button className="v2-logo" title="Buscar o ejecutar (Ctrl K)" aria-label="Búsqueda global" onClick={onSearch}>
          N
        </button>
        {AREAS.filter((a) => vis(a).length > 0).map((a) => (
          <button key={a.id} className={`v2-i${area?.id === a.id ? ' on' : ''}`} aria-label={a.name} aria-current={area?.id === a.id ? 'page' : undefined} onMouseEnter={() => enter(a.id)} onFocus={() => enter(a.id)} onClick={() => { setHov(null); ui.go(vis(a)[0]) }}>
            <G n={a.icon} size={18} />
          </button>
        ))}
        <span className="v2-sp" />
        <button className={`v2-i${ui.view === 'settings' ? ' on' : ''}`} onMouseEnter={() => enter(null)} title="Ajustes" aria-label="Ajustes" onClick={() => ui.go('settings')}>
          <G n="settings" size={18} />
        </button>
      </nav>
      {(() => {
        const shown = open ? area : AREAS.find((x) => x.id === hov)
        if (!shown) return null
        const panel = (
          <aside className={`v2panel${open ? '' : ' fly'}`} aria-label={shown.name} onMouseEnter={() => enter(null)} onMouseLeave={open ? undefined : leave}>
            <div className="v2-h">
              <b>{shown.name}</b>
              <button className={`v2-pin${open ? ' on' : ''}`} title={open ? 'Soltar el menú (se mostrará al pasar el ratón) · [' : 'Fijar el menú abierto · ['} aria-label={open ? 'Soltar el menú' : 'Fijar el menú'} aria-pressed={open} onClick={toggle}>
                <G n="pin" size={14} />
              </button>
            </div>
            {vis(shown).map((v) => (
              <button key={v} className={`v2-link${ui.view === v ? ' on' : ''}`} aria-current={ui.view === v ? 'page' : undefined} onClick={() => { setHov(null); ui.go(v) }}>
                <span className="v2-lk-i"><G n={MOD[v]?.[0] ?? 'list'} size={16} /></span>
                <span className="v2-lk-t">
                  <b>{LABEL.get(v) ?? v}</b>
                  <small>{MOD[v]?.[1]}</small>
                </span>
              </button>
            ))}
          </aside>
        )
        return open ? panel : <div className="v2-fly" onMouseEnter={() => enter(hov)}>{panel}</div>
      })()}
    </>
  )
}
