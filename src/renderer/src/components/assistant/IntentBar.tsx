// Piezas comunes del compositor de Nexu (Hito 11): el selector de intención y lo que esa intención puede hacer AHORA.
import { useCallback, useEffect, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { PersonalPlanAvailability } from '../../../../shared/types'
import { type Intent, resolveIntent } from '../../../../shared/intent'
import { G } from '../plaza/glyphs'

export const INTENTS: { id: Intent; label: string; can: string; placeholder: string }[] = [
  { id: 'ask', label: 'Preguntar', can: 'Solo lectura: explica, analiza y recomienda', placeholder: 'Pregunta lo que necesites…' },
  { id: 'edit', label: 'Editar', can: 'Crea y modifica archivos de tus carpetas con escritura; no ejecuta código', placeholder: 'Describe el cambio que quieres…' },
  { id: 'plan', label: 'Planificar', can: 'Prepara un plan; solo se ejecuta si lo apruebas', placeholder: 'Describe lo que quieres planificar…' }
]
const ICON: Record<Intent, string> = { ask: 'search', edit: 'sparkle', plan: 'bullets' }

export function IntentBar({ value, onChange, disabled, text }: { value: Intent; onChange: (v: Intent) => void; disabled?: boolean; text: string }): ReactNode {
  const res = resolveIntent(value, text.trim())
  const info = INTENTS.find((i) => i.id === res.intent)!
  // teclado de un grupo de opciones: una sola parada de tabulación y flechas para cambiar
  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step || disabled) return
    e.preventDefault()
    const next = (INTENTS.findIndex((i) => i.id === value) + step + INTENTS.length) % INTENTS.length
    onChange(INTENTS[next].id)
    e.currentTarget.querySelectorAll('button')[next]?.focus()
  }
  return (
    <div className="nx-intent">
      <div className="nx-seg" role="radiogroup" aria-label="Modo" onKeyDown={onKey}>
        {INTENTS.map((i) => (
          <button key={i.id} type="button" role="radio" aria-checked={value === i.id} className={`${i.id}${value === i.id ? ' on' : ''}`} title={i.can} tabIndex={value === i.id ? 0 : -1} disabled={disabled} onClick={() => onChange(i.id)}>
            <G n={ICON[i.id]} size={12} /> {i.label}
          </button>
        ))}
      </div>
      {/* modo EFECTIVO: si el texto restringe lo elegido, aquí se ve antes de enviar */}
      <span className={`nx-can ${res.intent}${res.note ? ' changed' : ''}`} role="status">
        <G n={ICON[res.intent]} size={12} /> {res.note ? `Se enviará como «${info.label}». ${res.note}` : info.can}
      </span>
    </div>
  )
}

/** ¿Se puede planificar en esta conversación? La regla vive en main; aquí solo se pinta. */
export function usePlanAvailability(convId: string, active: boolean, tick: unknown): { canPlan: boolean; reason: string; avail: PersonalPlanAvailability | null; reload: () => void } {
  const [avail, setAvail] = useState<PersonalPlanAvailability | 'error' | null>(null)
  const load = useCallback(async (): Promise<void> => {
    if (!active) return
    try {
      setAvail(await window.api.call('personal:plan-availability', convId))
    } catch {
      setAvail('error')
    }
  }, [convId, active])
  useEffect(() => setAvail(null), [convId])
  useEffect(() => void load(), [load, tick])
  const info = avail === 'error' ? null : avail
  // una exploración en curso termina sola: se vuelve a consultar hasta que cambie de estado
  const exploring = !!info?.projects.some((p) => p.state === 'exploring')
  useEffect(() => {
    if (!exploring) return
    const t = setInterval(() => void load(), 1500)
    return () => clearInterval(t)
  }, [exploring, load])
  const reason = avail === 'error' ? 'No se pudo comprobar si se puede planificar.' : !info ? 'Comprobando si se puede planificar…' : info.reason
  return { canPlan: info?.ok === true, reason, avail: info, reload: () => void load() }
}
