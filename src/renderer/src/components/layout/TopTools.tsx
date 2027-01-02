import type { ReactNode } from 'react'
import { useDB } from '../../store'
import { useUi } from '../../ui'
import { UpdateChip } from '../ui/UpdateCard'
import { TimerBar } from '../tasks/TimerBar'
import { NotificationBell } from '../ui/NotificationBell'
import { NowCard } from '../media/NowCard'
import { G } from '../plaza/glyphs'

/** Utilidades de la barra superior: búsqueda, reproductor, timer, nueva tarea, avisos y salir. */
export function TopTools({ onSearch }: { onSearch: () => void }): ReactNode {
  const ui = useUi()
  const db = useDB()
  /** Pide confirmación antes de salir de verdad; avisa de lo que quedará detenido. */
  const closeApp = async (): Promise<void> => {
    const running = ui.chatAlerts.running
    const notes: string[] = []
    if (db.entries.some((e) => !e.end)) notes.push('el timer en marcha se detendrá')
    if (running) notes.push(`${running} respuesta${running > 1 ? 's' : ''} de IA en curso se cancelará${running > 1 ? 'n' : ''}`)
    const text = 'Se cierra Nexu por completo: no quedará nada en segundo plano (ni en la bandeja).' + (notes.length ? ` Además: ${notes.join(' y ')}.` : '')
    if (!(await ui.confirm(text, { title: 'Cerrar Nexu', confirmLabel: 'Cerrar la aplicación', danger: true }))) return
    void ui.run('app:quit')
  }
  return (
    <div className="tb-tools tb-v2">
      <button className="tb-search" title="Buscar o ejecutar (Ctrl K)" aria-label="Búsqueda global" onClick={onSearch}>
        <G n="search" size={15} />
        <span>Buscar o ejecutar…</span>
        <kbd>Ctrl K</kbd>
      </button>
      <NowCard />
      <TimerBar />
      <button className="btn primary tb-cta" onClick={ui.openNewTab}>
        <G n="plus" size={14} /> Nueva tarea
      </button>
      <NotificationBell variant="top" />
      <UpdateChip />
      <button className="ib tn-quit" title="Cerrar Nexu por completo" aria-label="Cerrar la aplicación" onClick={() => void closeApp()}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M12 3v9M6.3 7.3a8 8 0 1 0 11.4 0" />
        </svg>
      </button>
    </div>
  )
}
