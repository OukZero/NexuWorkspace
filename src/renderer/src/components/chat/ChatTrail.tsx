import { useState } from 'react'
import type { ReactNode } from 'react'
import type { Activity } from '../../../../shared/types'
import { useUi } from '../../ui'
import { G } from '../plaza/glyphs'

const ICON: Record<Activity['kind'], string> = { read: 'eye', search: 'search', edit: 'edit', run: 'terminal', other: 'more' }
const DOING: Record<Activity['kind'], string> = { read: 'Leyendo', search: 'Buscando', edit: 'Editando', run: 'Ejecutando', other: 'Trabajando en' }
const MAX_NODES = 7

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/**
 * Rastro de lo que hizo la IA antes de una respuesta (V2): nodos unidos por una línea
 * (leer, editar, ejecutar) y un resumen; al desplegarlo se ve cada paso y se abre el diff.
 */
export function ChatTrail({ items }: { items: Activity[] }): ReactNode {
  const ui = useUi()
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  const read = items.filter((a) => a.kind === 'read' || a.kind === 'search').length
  const edited = new Set(items.filter((a) => a.kind === 'edit' && a.status !== 'error').map((a) => a.target)).size
  const ran = items.filter((a) => a.kind === 'run').length
  const errors = items.filter((a) => a.status === 'error').length
  const current = [...items].reverse().find((a) => a.status === 'running')
  const busy = !!current
  const parts = [read && `Leyó ${read}`, edited && <>editó <b>{plural(edited, 'archivo', 'archivos')}</b></>, ran && `ejecutó ${ran}`].filter(Boolean) as ReactNode[]
  // con muchos pasos se muestran los últimos: el final es lo que más importa
  const nodes = items.length > MAX_NODES ? items.slice(-MAX_NODES) : items

  return (
    <div className={`ctrail${open ? ' open' : ''}`}>
      <button type="button" className="ct-row" aria-expanded={open} onClick={() => setOpen(!open)} title={open ? 'Ocultar los pasos' : 'Ver cada paso'}>
        <span className="ct-nodes" aria-hidden="true">
          {items.length > MAX_NODES && <i className="ct-more">+{items.length - MAX_NODES}</i>}
          {nodes.map((a, i) => (
            <i key={a.id} className={`ct-n k-${a.kind} ${a.status}`} style={{ animationDelay: `${i * 50}ms` }}>
              <G n={a.status === 'error' ? 'x' : ICON[a.kind]} size={11} stroke={2.2} />
            </i>
          ))}
          {/* mientras trabaja, los pasos que aún no ocurren se insinúan apagados (editar → listo) */}
          {busy && (
            <>
              <i className="ct-n ghost" aria-hidden="true"><G n="edit" size={11} stroke={2.2} /></i>
              <i className="ct-n ghost" aria-hidden="true"><G n="check" size={11} stroke={2.4} /></i>
            </>
          )}
          {!busy && (
            <i className={`ct-n end ${errors ? 'error' : 'ok'}`} style={{ animationDelay: `${nodes.length * 50}ms` }}>
              <G n={errors ? 'info' : 'check'} size={11} stroke={2.4} />
            </i>
          )}
        </span>
        <span className="ct-sum">
          {current ? (
            current.kind === 'run' ? (
              <>{DOING.run}…</>
            ) : (
              <>
                {DOING[current.kind]} <b>{current.target.split(/[\\/]/).pop()}</b>…
              </>
            )
          ) : (
            <>
              {parts.map((p, i) => (
                <span key={i}>
                  {i > 0 && ', '}
                  {p}
                </span>
              ))}
              {errors > 0 && <span className="bad">{`, ${plural(errors, 'fallo', 'fallos')}`}</span>}
            </>
          )}
        </span>
        <G n="chevron" size={13} />
      </button>
      {/* un comando largo va en su propia línea (una sola, con puntos suspensivos), no dentro del resumen */}
      {current?.kind === 'run' && (
        <div className="ct-cmd" title={current.target}>
          <span aria-hidden="true">$</span>
          <code>{current.target.replace(/\s+/g, ' ').trim()}</code>
          <i aria-hidden="true" />
        </div>
      )}
      {open && (
        <ul className="ct-list">
          {items.map((a) => (
            <li key={a.id} className={`k-${a.kind} ${a.status}`} title={a.detail || a.target}>
              <i aria-hidden="true">
                <G n={ICON[a.kind]} size={11} />
              </i>
              <span>{a.label}</span>
              {a.kind === 'edit' ? (
                <button type="button" className="ct-file" onClick={() => ui.showDiff(a.target)} title="Ver qué cambió">
                  {a.target.split(/[\\/]/).pop()}
                </button>
              ) : (
                <code>{a.target}</code>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
