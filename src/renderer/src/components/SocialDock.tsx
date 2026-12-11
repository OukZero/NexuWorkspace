import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { SocialView } from './SocialView'

/** Social dentro de la app, salvo mientras está en su propia ventana (solo puede haber una plaza conectada). */
export function SocialDock(): ReactNode {
  const [out, setOut] = useState<boolean | null>(null)

  useEffect(() => {
    void window.api.call('window:social', 'state').then((s) => setOut(s.open))
    return window.api.onSocialWindow((open) => {
      if (open) return setOut(true)
      // la ventana se cerró sin despedirse de la plaza: se sale antes de volver a entrar desde aquí
      void window.api.call('social:leave').finally(() => setOut(false))
    })
  }, [])

  if (out === null) return null
  if (!out) return <SocialView />
  return (
    <div className="empty soc-away">
      <p>La plaza está en su propia ventana.</p>
      <button className="btn primary" onClick={() => void window.api.call('window:social', 'open')}>Mostrar</button>
      <button className="btn" onClick={() => void window.api.call('window:social', 'close')}>Traer aquí</button>
    </div>
  )
}
