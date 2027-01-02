import { useState } from 'react'
import type { ReactNode } from 'react'
import { G } from '../plaza/glyphs'
import { hhmm } from '../../utils'

/** Una fila de conversación, igual en Chat IA y en el Asistente: avatar, cabecera, contenido y «Copiar». */
const MODE = { ask: 'Preguntar', edit: 'Editar', plan: 'Planificar' }

export function MessageRow({ role, who, ts, mode, status, provider, cont, live, className, copy, children }: {
  role: 'user' | 'assistant' | 'system'
  who: string
  ts?: number
  /** Modo efectivo con el que se trató el mensaje. */
  mode?: keyof typeof MODE
  /** Texto junto al nombre mientras responde («escribiendo…»). */
  status?: string
  provider?: string
  cont?: boolean
  live?: boolean
  className?: string
  /** Texto que copia el botón; sin él no hay botón. */
  copy?: string
  children: ReactNode
}): ReactNode {
  const [copied, setCopied] = useState(false)
  const doCopy = async (): Promise<void> => {
    await navigator.clipboard.writeText(copy ?? '')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className={`mrow ${role}${cont ? ' cont' : ''}`}>
      {role === 'assistant' && <span className="ch-av ai" aria-hidden><G n="sparkle" size={14} /></span>}
      <article className={`msg ${role}${live ? ' live' : ''}${className ? ` ${className}` : ''}`} data-ai={role === 'assistant' ? provider : undefined} aria-busy={live || undefined}>
        <div className="mhead">
          <b className="mwho">{who}</b>
          {mode && <span className={`mmode ${mode}`}>{MODE[mode]}</span>}
          {status ? <span className="time">{status}</span> : ts ? <span className="time">{hhmm(ts)}</span> : null}
        </div>
        {children}
        {!live && copy?.trim() ? (
          <div className="mtools">
            <button className="mcopy" title="Copiar el mensaje (Markdown)" onClick={() => void doCopy()}>
              <G n={copied ? 'check' : 'copy'} size={13} /> {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        ) : null}
      </article>
      {role === 'user' && <span className="ch-av me" aria-hidden>TU</span>}
    </div>
  )
}
