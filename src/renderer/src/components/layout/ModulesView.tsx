import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { NAV_GROUPS } from '../../navDefs'
import { PROFILES, closePicker, getAsk, isExtra, moduleOn, openPicker, setAsk, setMode, toggleExtra, useAppMode, type AppMode } from '../../modes'
import { useUi, type View } from '../../ui'
import { useAppearance } from '../../theme'
import { ModulesListV2 } from './ModulesListV2'

/** Qué hace cada módulo y para qué sirve (se muestra en las tarjetas). */
export const INFO: Partial<Record<View, { what: string; why: string }>> = {
  today: { what: 'Resumen del día: tareas pendientes, temporizador y accesos rápidos.', why: 'Para empezar la jornada sabiendo qué toca.' },
  guide: { what: 'Guía paso a paso de configuración y uso.', why: 'Para resolver dudas sin salir de la app.' },
  board: { what: 'Tablero con columnas donde arrastras las tareas entre estados.', why: 'Para ver y priorizar todo tu trabajo de un vistazo.' },
  workspace: { what: 'Divide la pantalla en paneles (chat, tablero, notas…).', why: 'Para trabajar con varias cosas a la vez.' },
  chat: { what: 'Conversaciones con la IA ligadas a cada tarea, con acceso a tus carpetas.', why: 'Para que la IA te ayude a resolver la tarea con su contexto.' },
  hours: { what: 'Registro del tiempo por día con temporizador; exporta a Excel.', why: 'Para saber cuánto dedicaste a cada tarea y poder imputarlo.' },
  redmine: { what: 'Conecta con Redmine: borradores de horas e imputación.', why: 'Para pasar tus horas a Redmine sin copiar y pegar.' },
  dashboard: { what: 'Gráficas de horas, tareas, foco y consumo.', why: 'Para medir tu productividad.' },
  usage: { what: 'Consumo de la IA y límites de tu plan.', why: 'Para no quedarte sin cupo a mitad de jornada.' },
  notes: { what: 'Notas en Markdown guardadas como archivos en tu equipo.', why: 'Para apuntar ideas y documentación rápida.' },
  meetings: { what: 'Graba reuniones, las transcribe en local y genera resumen y tareas.', why: 'Para no perder acuerdos ni acciones pendientes.' },
  arch: { what: 'Diseña la arquitectura de una tarea con Claude.', why: 'Para comparar opciones antes de programar.' },
  diagrams: { what: 'Diagramas BPMN, flujo, UML y ER, a mano o con IA.', why: 'Para explicar procesos y modelos de datos.' },
  learn: { what: 'Cursos de diseño UI/UX, sistemas y AWS redactados por IA.', why: 'Para formarte con un temario fijo.' },
  memory: { what: 'Memoria semántica local de tu código, docs, chats y decisiones, con exportación.', why: 'Para encontrar y reutilizar lo que ya sabes con una sola instrucción.' },
  news: { what: 'Vigía diario de novedades de IA, frameworks y buenas prácticas filtradas para tu stack.', why: 'Para enterarte de lo importante sin rastrear la web.' },
  groups: { what: 'Conjuntos de carpetas a las que puede acceder la IA.', why: 'Para darle a cada tarea el código y los archivos correctos.' },
  team: { what: 'Agentes especializados con su propio prompt y skills.', why: 'Para delegar tareas repetitivas en asistentes a medida.' },
  videos: { what: 'Graba videos de funcionalidades con guion y voz de IA.', why: 'Para documentar y demostrar tus apps.' },
  web: { what: 'Navegador con pestañas y sitios guardados.', why: 'Para tener tus webs de trabajo dentro de la app.' },
  music: { what: 'Controla Spotify sin salir de la app.', why: 'Para ambientar la jornada.' },
  whatsapp: { what: 'WhatsApp Web integrado.', why: 'Para atender mensajes sin cambiar de ventana.' },
  social: { what: 'Plaza con tu equipo: oficina virtual, chat y novedades.', why: 'Para convivir con tus compañeros a distancia.' },
  fintoc: { what: 'Links bancarios activos y vencidos de tu organización.', why: 'Para revisar los links de pago de un vistazo.' }
}

/** Pantalla de bienvenida a pantalla completa para elegir el perfil de uso. */
export function ModePicker(): ReactNode {
  const { mode, ask } = useAppMode()
  const pick = (m: AppMode): void => {
    setMode(m)
  }
  return (
    <div className="mode-pick" role="dialog" aria-modal="true" aria-label="Elige cómo quieres usar la aplicación">
      <div className="mp-box">
        <h1>¿Cómo quieres usar Nexu?</h1>
        <p className="mp-sub">Puedes cambiarlo cuando quieras desde la pantalla de Módulos.</p>
        <div className="mp-cards">
          {PROFILES.map((p) => (
            <button key={p.id} className={`mp-card${mode === p.id ? ' cur' : ''}`} onClick={() => pick(p.id)}>
              <span className="mp-ic" aria-hidden>{p.icon}</span>
              <strong>{p.title}</strong>
              <span>{p.text}</span>
              <small>{p.items}</small>
              {mode === p.id && <em className="mp-now">Perfil actual</em>}
            </button>
          ))}
        </div>
        <div className="mp-foot">
          <label>
            <input type="checkbox" checked={ask} onChange={(e) => setAsk(e.target.checked)} /> Preguntar siempre al abrir la aplicación
          </label>
          {mode && (
            <button className="btn" onClick={closePicker}>
              Cancelar
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** Pantalla principal: todos los módulos con su explicación, estado y acceso a Configuración. */
export function ModulesView(): ReactNode {
  const dock = useAppearance().dock
  return dock === 'v2' ? <ModulesListV2 /> : <ModulesCards />
}

function ModulesCards(): ReactNode {
  const ui = useUi()
  const { mode } = useAppMode()
  const profile = PROFILES.find((p) => p.id === mode)
  const limited = !!profile && profile.modules !== 'all' // perfil que oculta módulos
  const open = (v: View): void => ui.go(v)
  // Foco que sigue al cursor: guarda la posición relativa en variables CSS de la tarjeta.
  const spot = (e: MouseEvent<HTMLElement>): void => {
    const r = e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty('--mx', `${e.clientX - r.left}px`)
    e.currentTarget.style.setProperty('--my', `${e.clientY - r.top}px`)
  }
  const card = (v: View, icon: string, name: string, hue: string, i: number): ReactNode => {
    const info = INFO[v]
    const on = moduleOn(v)
    const optional = !!profile?.optional?.includes(v)
    const removable = limited && isExtra(v)
    return (
      <div key={v} className={`mod-card${on ? '' : ' off'}`} style={{ '--c': hue, '--i': i } as CSSProperties} onMouseMove={spot}>
        <button className="mod-main" onClick={() => (on ? open(v) : toggleExtra(v))} aria-label={on ? `Abrir ${name}` : `Activar ${name}`}>
          <span className="mod-ic" aria-hidden>{icon}</span>
          <span className="mod-state" aria-hidden>{on ? 'Activo' : 'Apagado'}</span>
          <span className="mod-name">
            {name}
            {optional && !on && <em>opcional</em>}
          </span>
          {info && (
            <>
              <span className="mod-what">{info.what}</span>
              <span className="mod-why">{info.why}</span>
            </>
          )}
        </button>
        <div className="mod-act">
          {on ? (
            <>
              <button className="btn" onClick={() => open(v)}>Abrir</button>
              {removable && <button className="btn sm" onClick={() => toggleExtra(v)}>Quitar</button>}
            </>
          ) : (
            <button className="btn primary" onClick={() => toggleExtra(v)}>Activar</button>
          )}
        </div>
      </div>
    )
  }
  const groups = NAV_GROUPS.map((g) => ({ title: g.title, items: g.items.filter(([v]) => v !== 'modules' && v !== 'guide' && v !== 'today') }))
  const HUES = ['#ff7ab6', '#5eead4', '#fbbf24', '#a78bfa', '#60a5fa', '#fb923c', '#34d399']
  const activeCount = groups.reduce((n, g) => n + g.items.filter(([v]) => moduleOn(v)).length, 0)
  const totalCount = groups.reduce((n, g) => n + g.items.length, 0)
  return (
    <div className="mods">
      <div className="mods-top">
        <div className="mods-hero">
          <h2>{profile ? `${profile.icon} ${profile.title}` : 'Módulos'}</h2>
          <p>{profile?.text ?? 'Elige qué quieres usar.'} {limited && 'Activa cualquier otro módulo si lo necesitas.'}</p>
          <div className="mods-meter" aria-label={`${activeCount} de ${totalCount} módulos activos`}>
            <i style={{ width: `${(activeCount / Math.max(1, totalCount)) * 100}%` }} />
            <span>{activeCount} de {totalCount} módulos activos</span>
          </div>
        </div>
        <div className="mods-switch">
          {PROFILES.map((p) => (
            <button key={p.id} className={`btn sm${mode === p.id ? ' primary' : ''}`} onClick={() => setMode(p.id)} aria-pressed={mode === p.id} title={p.title}>
              {p.icon} {p.id === 'esencial' ? 'Horas' : 'Completo'}
            </button>
          ))}
          <button className="btn sm" onClick={openPicker}>⇄ Cambiar modo</button>
        </div>
      </div>

      <div className="mod-fixed">
        <button className="mod-quick" onMouseMove={spot} onClick={() => open('today')}>⌂ <span><b>Inicio</b> Resumen del día</span></button>
        <button className="mod-quick" onMouseMove={spot} onClick={() => open('settings')}>⚙ <span><b>Configuración</b> Cuentas, apariencia, IA, Redmine y más</span></button>
        <button className="mod-quick" onMouseMove={spot} onClick={() => open('guide')}>❓ <span><b>Guía</b> Cómo configurar y usar la app</span></button>
      </div>

      {groups.map((g, gi) => {
        const items = g.items.filter(([v]) => (limited ? moduleOn(v) : true))
        if (!items.length) return null
        const hue = HUES[gi % HUES.length]
        return (
          <section key={g.title} className="mod-sec" style={{ '--c': hue } as CSSProperties}>
            <h3>{g.title}</h3>
            <div className="mod-grid">{items.map(([v, icon, name], i) => card(v, icon, name, hue, i))}</div>
          </section>
        )
      })}

      {limited && (
        <section className="mod-sec">
          <h3>Más módulos <small>(desactivados en este modo)</small></h3>
          <div className="mod-grid">
            {groups.flatMap((g) => g.items.filter(([v]) => !moduleOn(v))).map(([v, icon, name], i) => card(v, icon, name, '#94a3b8', i))}
          </div>
        </section>
      )}
      <p className="mods-note">{getAsk() ? 'Al abrir la aplicación se te preguntará el modo.' : 'Esta elección se recuerda; el botón «Cambiar modo» te devuelve a la pantalla de inicio.'}</p>
    </div>
  )
}
