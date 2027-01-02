import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalPkProposal, PersonalPkResolveOpts } from '../../../../shared/types'
import { useUi } from '../../ui'

/** Lo que Nexu podría recordar de ESTA conversación: se decide aquí mismo y nada se guarda sin tu respuesta. */
export function LearnPrompt({ convId, tick, onResolved }: { convId: string; tick: unknown; onResolved?: () => void }): ReactNode {
  const ui = useUi()
  const [list, setList] = useState<PersonalPkProposal[]>([])
  const load = useCallback(async (): Promise<void> => {
    try {
      setList((await window.api.call('personal:pk-proposals', 'pending')).filter((p) => p.convId === convId))
    } catch {
      setList([])
    }
  }, [convId])
  useEffect(() => setList([]), [convId])
  useEffect(() => void load(), [load, tick])

  if (!list.length) return null
  const answer = async (id: number, action: 'confirm' | 'reject', opts?: PersonalPkResolveOpts): Promise<void> => {
    await ui.run('personal:pk-resolve', id, action, opts)
    await load()
    onResolved?.()
  }
  return (
    <section className="learn-ask" aria-label="Aprendizajes pendientes">
      {list.slice(0, 3).map((p) => (
        <div key={p.id} className="learn-item">
          <p>
            <b>¿Quieres que lo recuerde?</b> «{p.text}»
            {p.conflictWith ? <small> Choca con algo que ya confirmaste: «{p.conflictText}».</small> : null}
          </p>
          <div className="learn-actions">
            {p.conflictWith ? (
              <>
                <button className="btn sm primary" onClick={() => void answer(p.id, 'confirm', { resolution: 'replace' })}>Reemplazar</button>
                <button className="btn sm" onClick={() => void answer(p.id, 'confirm', { resolution: 'keep-both' })}>Conservar ambas</button>
              </>
            ) : (
              <button className="btn sm primary" onClick={() => void answer(p.id, 'confirm')}>Recordar</button>
            )}
            <button className="btn sm ghost" onClick={() => void answer(p.id, 'reject')}>No</button>
          </div>
        </div>
      ))}
    </section>
  )
}
