import { useState } from 'react'
import type { ReactNode } from 'react'
import { useUi } from '../../ui'
import { moduleOn, useAppMode } from '../../modes'
import { G } from '../plaza/glyphs'
import { AREAS, LABEL, MOD } from './navAreas'

/** V2.1: barra lateral única con todos los módulos agrupados por área; se puede plegar a iconos. */
export function NexuNav({ onSearch }: { onSearch: () => void }): ReactNode {
  const ui = useUi()
  useAppMode() // se actualiza al activar o desactivar módulos
  const [slim, setSlim] = useState(() => localStorage.getItem('nx.nav') === 'slim')
  const toggle = (): void => {
    localStorage.setItem('nx.nav', slim ? 'full' : 'slim')
    setSlim(!slim)
  }
  return (
    <nav className={`nxnav${slim ? ' slim' : ''}`} id="nav" aria-label="Principal">
      <span className="nav-art" aria-hidden="true" />
      <button type="button" className="nxnav-brand" title="Buscar o ejecutar (Ctrl K)" aria-label="Búsqueda global" onClick={onSearch}>
        <img src="./icon.png" alt="" />
        <span><b>Nexu</b><small>Personal Intelligence Workspace</small></span>
      </button>
      <div className="nxnav-scroll">
        {AREAS.map((a) => {
          const views = a.views.filter((v) => a.id === 'hoy' || v === ui.view || moduleOn(v))
          if (!views.length) return null
          return (
            <div key={a.id} className="nxnav-group" role="group" aria-label={a.name}>
              <h2>{a.name}</h2>
              {views.map((v) => (
                <button key={v} type="button" className={ui.view === v ? 'on' : ''} aria-current={ui.view === v ? 'page' : undefined} title={MOD[v]?.[1]} aria-label={LABEL.get(v) ?? v} onClick={() => ui.go(v)}>
                  <G n={MOD[v]?.[0] ?? 'list'} size={16} />
                  <span>{LABEL.get(v) ?? v}</span>
                </button>
              ))}
            </div>
          )
        })}
      </div>
      <div className="nxnav-foot">
        <button type="button" className={ui.view === 'settings' ? 'on' : ''} aria-label="Ajustes" title="Ajustes" onClick={() => ui.go('settings')}>
          <G n="settings" size={16} />
          <span>Ajustes</span>
        </button>
        <button type="button" aria-label={slim ? 'Desplegar menú' : 'Plegar menú'} title={slim ? 'Desplegar menú' : 'Plegar menú'} aria-expanded={!slim} onClick={toggle}>
          <G n="chevron" size={16} />
          <span>Plegar menú</span>
        </button>
      </div>
    </nav>
  )
}
