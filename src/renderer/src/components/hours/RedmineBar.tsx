import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { RedmineProgress } from '../../../../shared/types'

/** Avance de la lectura de Redmine, siempre al día (llega por evento desde el proceso principal). */
export function useRedmineProgress(): RedmineProgress | null {
  const [p, setP] = useState<RedmineProgress | null>(null)
  useEffect(() => window.api.onRedmineProgress(setP), [])
  return p
}

/** Barra flotante abajo: muestra que Redmine se está leyendo, cuánto falta y cuándo termina. */
export function RedmineBar(): ReactNode {
  const p = useRedmineProgress()
  const [shown, setShown] = useState<RedmineProgress | null>(null)
  const hide = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    clearTimeout(hide.current)
    setShown(p)
    // al terminar bien se despide sola; un error se queda hasta cerrarlo
    if (p && !p.running && !p.error) hide.current = setTimeout(() => setShown(null), 4000)
    return () => clearTimeout(hide.current)
  }, [p])
  if (!shown) return null
  const pct = shown.total > 0 ? Math.min(100, Math.round((shown.done / shown.total) * 100)) : null
  const state = shown.running ? 'run' : shown.error ? 'err' : 'ok'
  return (
    <div className={`rm-bar ${state}`} role="status" aria-live="polite">
      <div className="rm-bar-t">
        <b>Redmine</b>
        <span className="rm-bar-s" title={shown.error ?? shown.step}>
          {shown.running ? shown.step : shown.error ? shown.error : `Listo: ${shown.result ?? 'proyectos y tareas al día'}`}
        </span>
        {pct !== null && shown.running && <span className="rm-bar-p">{pct}%</span>}
        {!shown.running && (
          <button className="rm-bar-x" aria-label="Cerrar" onClick={() => setShown(null)}>
            ✕
          </button>
        )}
      </div>
      <div className={`rm-bar-track ${pct === null && shown.running ? 'ind' : ''}`}>
        <div className="rm-bar-fill" style={{ width: shown.running ? (pct === null ? '35%' : `${pct}%`) : shown.error ? '0%' : '100%' }} />
      </div>
    </div>
  )
}
