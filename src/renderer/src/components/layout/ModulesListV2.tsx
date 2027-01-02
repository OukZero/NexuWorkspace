import type { ReactNode } from 'react'
import { PROFILES, isExtra, moduleOn, setMode, toggleExtra, useAppMode } from '../../modes'
import { useUi, type View } from '../../ui'
import { AREAS, LABEL } from './navAreas'
import { INFO } from './ModulesView'

/** V2: módulos como filas con interruptor, agrupadas por área (en lugar de 21 tarjetas). */
export function ModulesListV2(): ReactNode {
  const ui = useUi()
  const { mode } = useAppMode()
  const profile = PROFILES.find((p) => p.id === mode)
  const limited = !!profile && profile.modules !== 'all'
  const list = (v: View): boolean => v !== 'modules' && v !== 'guide' && v !== 'today'
  const all = AREAS.flatMap((a) => a.views.filter(list))
  const active = all.filter(moduleOn).length
  return (
    <div className="mv2">
      <div className="mv2-head">
        <div>
          <h2>Módulos</h2>
          <p>Oculta lo que no uses: desaparece del menú pero sigue en la paleta (Ctrl K). {active} de {all.length} activos.</p>
        </div>
        <div className="mv2-modes">
          {PROFILES.map((p) => (
            <button key={p.id} className={`btn sm${mode === p.id ? ' primary' : ''}`} aria-pressed={mode === p.id} onClick={() => setMode(p.id)}>
              {p.id === 'esencial' ? 'Solo horas' : 'Completo'}
            </button>
          ))}
        </div>
      </div>
      {AREAS.map((a) => {
        const views = a.views.filter(list)
        if (!views.length) return null
        return (
          <section key={a.id} className="mv2-area">
            <h3>{a.name}</h3>
            {views.map((v) => {
              const on = moduleOn(v)
              const locked = !limited || (on && !isExtra(v)) // Completo muestra todo; el perfil limitado fija los suyos
              return (
                <div key={v} className={`mv2-row${on ? '' : ' off'}`}>
                  <button className="mv2-main" onClick={() => on && ui.go(v)} disabled={!on} title={on ? `Abrir ${LABEL.get(v)}` : 'Actívalo para abrirlo'}>
                    <b>{LABEL.get(v) ?? v}</b>
                    <span>{INFO[v]?.what}</span>
                  </button>
                  <button
                    role="switch"
                    aria-checked={on}
                    aria-label={`${on ? 'Desactivar' : 'Activar'} ${LABEL.get(v)}`}
                    className={`mv2-tg${on ? ' on' : ''}`}
                    disabled={locked}
                    title={locked ? (limited ? 'Incluido en tu perfil de uso' : 'El perfil Completo muestra todos los módulos') : undefined}
                    onClick={() => toggleExtra(v)}
                  />
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
