import type { ReactNode } from 'react'
import { PROFILES, closePicker, setAsk, setMode, useAppMode, type AppMode } from '../../modes'
import type { View } from '../../ui'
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
  assistant: { what: 'Conversaciones independientes con tu asistente personal, con permisos por carpeta.', why: 'Para trabajar un tema a fondo sin mezclarlo con otros y sin dar más acceso del necesario.' },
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

/** Pantalla principal: los módulos agrupados por área. */
export function ModulesView(): ReactNode {
  return <ModulesListV2 />
}
