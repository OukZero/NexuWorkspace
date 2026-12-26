import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'

const GROUPS: Array<{ icon: string; title: string; items: string[] }> = [
  {
    icon: '🚶',
    title: 'La plaza',
    items: ['Muévete con WASD o las flechas; E para sentarte o abrir puertas', 'Aduéñate de una habitación y decide qué luces quedan encendidas', 'Cambia tu personaje y edita la oficina desde «Opciones del mapa»']
  },
  {
    icon: '💬',
    title: 'Conversar',
    items: ['Chat con quien esté cerca, con toda la oficina o en privado', 'Envía imágenes, notas de voz y reacciones', 'Muestra a los demás la tarea que tienes en marcha']
  },
  {
    icon: '🎥',
    title: 'Llamadas',
    items: ['Micrófono y cámara por cercanía: te oyen quienes estén al lado', 'Comparte tu pantalla o una ventana', 'Dibujen juntos en la pizarra de diagramas']
  },
  {
    icon: '🐾',
    title: 'Mascota',
    items: ['Elige una mascota que te siga, ande libre o se quede quieta', 'Llámala con la tecla C y pulsa sobre ella para ver sus acciones']
  },
  {
    icon: '⚔️',
    title: 'Combates Pokémon',
    items: ['«Desafiar a un compañero»: equipos de 1 a 5, con cambios a mitad de pelea', 'Combates dobles, en equipo o manejando tú dos a la vez', 'Revancha desde el mismo combate']
  },
  {
    icon: '📰',
    title: 'Publicaciones y ventana',
    items: ['Comparte novedades cortas en la pestaña «Publicaciones»', '«Ventana aparte» deja Social siempre a la vista, y puedes fijarla encima']
  }
]

/** Resumen de todo lo que se puede hacer en Social: sale la primera vez y se reabre con su botón. */
export function SocialHelp({ onClose }: { onClose: () => void }): ReactNode {
  // al <body>: dentro de la vista quedaría por debajo del menú lateral
  return createPortal(
    <div className="soc-help" role="dialog" aria-modal="true" aria-label="Qué puedes hacer en Social" onKeyDown={(e) => e.key === 'Escape' && onClose()} onClick={onClose}>
      <div className="soc-help-box" onClick={(e) => e.stopPropagation()}>
        <h2>Todo lo que puedes hacer en Social</h2>
        <div className="soc-help-grid">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3>
                <span aria-hidden="true">{g.icon}</span> {g.title}
              </h3>
              <ul>
                {g.items.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="soc-help-foot">
          <small>Puedes volver a abrirlo con «¿Qué puedo hacer?».</small>
          <button className="btn primary" autoFocus onClick={onClose}>
            Entendido
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
