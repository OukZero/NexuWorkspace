import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalAutonomy, PersonalConvAccess, PersonalConversation, PersonalProject } from '../../../../shared/types'
import { useUi } from '../../ui'

export const AUTONOMY_LABEL: Record<PersonalAutonomy, string> = { analysis: 'Análisis', proposal: 'Propuesta', supervised: 'Supervisada' }
const AUTONOMY_HELP: Record<PersonalAutonomy, string> = {
  analysis: 'Lee y explica.',
  proposal: 'Además propone cambios, sin aplicarlos.',
  supervised: 'Pensada para trabajar con planes que tú apruebas.'
}

/** Nueva conversación: título, objetivo, autonomía y carpetas (solo entre las autorizadas, nunca por encima del máximo global). */
export function NewConversationDialog({ projects, onClose, onCreated, onManage }: { projects: PersonalProject[]; onClose(): void; onCreated(c: PersonalConversation): void; onManage(): void }): ReactNode {
  const ui = useUi()
  const [title, setTitle] = useState('')
  const [goal, setGoal] = useState('')
  const [autonomy, setAutonomy] = useState<PersonalAutonomy>('analysis')
  const [picked, setPicked] = useState<Record<number, PersonalConvAccess>>({})
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLInputElement>(null)
  const usable = projects.filter((p) => p.access !== 'none')

  useEffect(() => {
    first.current?.focus()
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  const toggle = (p: PersonalProject, on: boolean): void =>
    setPicked((cur) => {
      const next = { ...cur }
      if (on) next[p.id] = 'read'
      else delete next[p.id]
      return next
    })

  const create = async (): Promise<void> => {
    setBusy(true)
    const c = await ui.run('personal:conv-create', {
      title: title.trim() || undefined,
      goal: goal.trim() || undefined,
      autonomy,
      projects: Object.entries(picked).map(([id, access]) => ({ projectId: Number(id), access }))
    })
    setBusy(false)
    if (c) onCreated(c)
  }

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog asst-dialog" role="dialog" aria-modal="true" aria-labelledby="asst-new-title">
        <h2 id="asst-new-title">Nueva conversación</h2>
        <label className="asst-field">
          <span>Título (opcional)</span>
          <input ref={first} value={title} maxLength={60} placeholder="Se completa con tu primer mensaje" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="asst-field">
          <span>Objetivo (opcional)</span>
          <textarea value={goal} rows={2} maxLength={500} placeholder="¿Qué quieres conseguir?" onChange={(e) => setGoal(e.target.value)} />
        </label>
        <fieldset className="asst-field">
          <legend>Autonomía</legend>
          <div className="asst-seg" role="radiogroup">
            {(Object.keys(AUTONOMY_LABEL) as PersonalAutonomy[]).map((a) => (
              <button key={a} type="button" role="radio" aria-checked={autonomy === a} className={`btn sm ${autonomy === a ? 'primary' : ''}`} onClick={() => setAutonomy(a)}>
                {AUTONOMY_LABEL[a]}
              </button>
            ))}
          </div>
          <small className="asst-hint">{AUTONOMY_HELP[autonomy]} Ningún nivel permite cambiar archivos sin un plan aprobado.</small>
        </fieldset>
        <fieldset className="asst-field">
          <legend>Carpetas que podrá leer</legend>
          {usable.length === 0 ? (
            <p className="asst-hint">
              No hay carpetas autorizadas. Puedes crear la conversación sin carpetas o{' '}
              <button type="button" className="asst-link" onClick={onManage}>autorizar una</button>.
            </p>
          ) : (
            <ul className="asst-pick">
              {usable.map((p) => (
                <li key={p.id}>
                  <label>
                    <input type="checkbox" checked={p.id in picked} onChange={(e) => toggle(p, e.target.checked)} />
                    <span>{p.name}</span>
                    <small title={p.path}>{p.path}</small>
                  </label>
                  {p.id in picked && p.access === 'write' && (
                    <label className="asst-allow">
                      <input type="checkbox" checked={picked[p.id] === 'write'} onChange={(e) => setPicked((cur) => ({ ...cur, [p.id]: e.target.checked ? 'write' : 'read' }))} />
                      <span>Permitir aplicar planes en «{p.name}»</span>
                    </label>
                  )}
                </li>
              ))}
            </ul>
          )}
          <small className="asst-hint">Al chatear solo se lee. Aplicar planes es opcional, está desactivado por defecto y cada plan se aprueba aparte.</small>
        </fieldset>
        <div className="asst-actions">
          <button className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={busy} onClick={() => void create()}>Crear conversación</button>
        </div>
      </div>
    </div>
  )
}
