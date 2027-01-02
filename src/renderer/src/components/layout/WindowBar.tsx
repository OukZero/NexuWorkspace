import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { toggleFullscreen, useFullscreen } from '../../fullscreen'

const svg = (d: string): ReactNode => (
  <svg viewBox="0 0 12 12" aria-hidden="true">
    <path d={d} />
  </svg>
)

/** Barra de título propia de la ventana principal (sin marco de Windows): arrastrar, minimizar, maximizar, pantalla completa y cerrar. */
export function WindowBar(): ReactNode {
  const full = useFullscreen()
  const [max, setMax] = useState(false)
  const control = async (action: 'minimize' | 'maximize' | 'close' | 'state'): Promise<void> => setMax((await window.api.call('win:controls', action)).maximized)
  useEffect(() => {
    // maximizar desde Windows (Win+flechas, doble clic en la barra) también cambia el icono
    const sync = (): void => void control('state')
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])
  return (
    <div className="winbar">
      <div className="winbar-btns">
        <button title="Minimizar" aria-label="Minimizar" onClick={() => void control('minimize')}>
          {svg('M2 6h8')}
        </button>
        <button title={max ? 'Restaurar' : 'Maximizar'} aria-label={max ? 'Restaurar' : 'Maximizar'} onClick={() => void control('maximize')}>
          {svg(max ? 'M2 4h6v6H2zM4 4V2h6v6H8' : 'M2 2h8v8H2z')}
        </button>
        <button title={full ? 'Salir de pantalla completa (F11)' : 'Pantalla completa (F11)'} aria-label="Pantalla completa" aria-pressed={full} onClick={() => void toggleFullscreen()}>
          {svg(full ? 'M5 2v3H2M7 10V7h3' : 'M2 5V2h3M10 7v3H7')}
        </button>
        <button className="close" title="Cerrar" aria-label="Cerrar" onClick={() => void control('close')}>
          {svg('M2.5 2.5l7 7M9.5 2.5l-7 7')}
        </button>
      </div>
    </div>
  )
}
