// Piezas comunes del compositor de Nexu (Hito 11): el selector de intención y lo que esa intención puede hacer AHORA.
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalPlanAvailability } from '../../../../shared/types'
import { type Intent, resolveIntent } from '../../../../shared/intent'
import { G } from '../plaza/glyphs'

export const INTENTS: { id: Intent; label: string; can: string; placeholder: string }[] = [
  { id: 'ask', label: 'Preguntar', can: 'Solo lectura: explica, analiza y recomienda', placeholder: 'Pregunta lo que necesites…' },
  { id: 'edit', label: 'Editar', can: 'Prepara un plan; tú lo apruebas y Nexu lo ejecuta en una copia aislada', placeholder: 'Describe el cambio que quieres…' },
  { id: 'plan', label: 'Planificar', can: 'Solo el plan: no ejecuta nada', placeholder: 'Describe lo que quieres planificar…' }
]

export function IntentBar({ value, onChange, disabled, text }: { value: Intent; onChange: (v: Intent) => void; disabled?: boolean; text: string }): ReactNode {
  const res = resolveIntent(value, text.trim())
  const info = INTENTS.find((i) => i.id === res.intent)!
  return (
    <div className="nx-intent">
      <div className="nx-seg" role="radiogroup" aria-label="Intención">
        {INTENTS.map((i) => (
          <button key={i.id} type="button" role="radio" aria-checked={value === i.id} className={`${i.id}${value === i.id ? ' on' : ''}`} title={i.can} disabled={disabled} onClick={() => onChange(i.id)}>
            {i.label}
          </button>
        ))}
      </div>
      <span className={`nx-can ${res.intent}`} role="status">
        <G n={res.intent === 'ask' ? 'search' : res.intent === 'edit' ? 'sparkle' : 'bullets'} size={12} /> {res.note || info.can}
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
