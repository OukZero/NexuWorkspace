// Selector de proveedor y modelo (Hito 15): un botón con lo activo y un desplegable para cambiarlo, sin listas siempre visibles.
import * as Popover from '@radix-ui/react-popover'
import { useEffect, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { Provider } from '../../../../shared/types'
import { G } from '../plaza/glyphs'
import type { SelectOption } from '../ui/Select'

const NAMES: Record<Provider, string> = { claude: 'Claude', copilot: 'GitHub Copilot', gemini: 'Gemini' }
const ALL: Provider[] = ['claude', 'copilot', 'gemini']

interface Props {
  provider: Provider
  value: string
  models: SelectOption[]
  onModel: (model: string) => void
  /** Cambiar de proveedor en esta conversación. Sin él, el proveedor es fijo. */
  onProvider?: (p: Provider) => void
  /** Con la conversación iniciada el proveedor no cambia: se ofrece abrir otra. */
  onNewWith?: (p: Provider) => void
  /** Por qué los otros proveedores no se pueden usar aquí. */
  fixedReason?: string
  disabled?: boolean
}

/** Flechas arriba/abajo (e inicio/fin) entre las opciones del desplegable; Tab sigue funcionando. */
function arrows(e: KeyboardEvent<HTMLDivElement>): void {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-opt]:not(:disabled)')]
  if (!all.length) return
  e.preventDefault()
  const at = all.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length
  all[next].focus()
}

export function ModelPicker({ provider, value, models, onModel, onProvider, onNewWith, fixedReason, disabled }: Props): ReactNode {
  const [open, setOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const [copilot, setCopilot] = useState<'?' | 'ok' | 'sin sesión' | 'no instalado'>('?')
  const switchable = !!(onProvider || onNewWith)
  useEffect(() => {
    if (!open || !switchable) return
    let gone = false
    void window.api.call('copilot:status').then(
      (s) => !gone && setCopilot(!s.installed ? 'no instalado' : s.loggedIn === false ? 'sin sesión' : 'ok'),
      () => undefined
    )
    return () => void (gone = true)
  }, [open, switchable])

  const current = models.find((m) => m.value === value)?.label ?? value
  const short = !value ? 'predeterminado' : current.split(' · ')[0].replace(/ \(.*\)$/, '')
  const state = (p: Provider): string => {
    if (p === provider) return 'activo'
    if (!switchable) return 'no disponible aquí'
    if (p === 'copilot') return copilot === '?' ? 'comprobando…' : copilot === 'ok' ? 'listo' : copilot
    return p === 'gemini' ? 'con clave de API' : 'todas las funciones'
  }
  const pickProvider = (p: Provider): void => {
    if (p === provider) return
    if (onProvider) onProvider(p)
    else {
      setOpen(false)
      onNewWith?.(p)
    }
  }
  const pick = (model: string): void => {
    setOpen(false)
    setCustom('')
    if (model !== value) onModel(model)
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className={`sel mini-sel model-pill mp-trigger p-${provider}`} disabled={disabled} aria-label={`Proveedor y modelo: ${NAMES[provider]}, ${short}`} title={`${NAMES[provider]} · ${current || 'modelo predeterminado'}`}>
          <i aria-hidden />
          <span>{provider === 'copilot' ? 'Copilot' : NAMES[provider]} · {short}</span>
          <G n="down" size={11} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="mp-pop" side="top" align="end" sideOffset={8} collisionPadding={12} onKeyDown={arrows} aria-label="Proveedor y modelo">
          <div className="mp-head">Proveedor</div>
          <div className="mp-providers" role="radiogroup" aria-label="Proveedor">
            {ALL.map((p) => (
              <button key={p} type="button" data-opt role="radio" aria-checked={p === provider} className={`mp-prov p-${p}${p === provider ? ' on' : ''}`} disabled={p !== provider && !switchable} onClick={() => pickProvider(p)}>
                <i aria-hidden />
                <b>{NAMES[p]}</b>
                <small>{state(p)}</small>
              </button>
            ))}
          </div>
          {onNewWith && !onProvider && <p className="mp-note">Esta conversación ya empezó con {NAMES[provider]}: elegir otro abre una conversación nueva.</p>}
          {!switchable && fixedReason && <p className="mp-note">{fixedReason}</p>}
          <div className="mp-head">Modelo</div>
          <div className="mp-models" role="radiogroup" aria-label="Modelo">
            {models.map((m) => (
              <button key={m.value} type="button" data-opt role="radio" aria-checked={m.value === value} className={m.value === value ? 'on' : ''} onClick={() => pick(m.value)}>
                <span>{m.label.replace(/^Modelo: predeterminado$/, 'Predeterminado')}</span>
                {m.value === value && <G n="check" size={13} />}
              </button>
            ))}
          </div>
          <form className="mp-custom" onSubmit={(e) => (e.preventDefault(), custom.trim() && pick(custom.trim()))}>
            <input value={custom} maxLength={60} placeholder="Otro modelo (Enter)" aria-label="Otro modelo" onChange={(e) => setCustom(e.target.value)} />
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
