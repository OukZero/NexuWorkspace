import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalPlan, PersonalProject } from '../../../../shared/types'
import { useDB } from '../../store'
import { useUi } from '../../ui'
import { BrainMap } from './BrainMap'
import { OrbitMap } from './OrbitMap'
import { ProjectsDialog } from './ProjectsDialog'

const noFiles = (): void => {}

/** Carpetas autorizadas y puerta común de los apartados: sin asistente activado no hay nada que enseñar. */
function Section({ action, children }: { action?: ReactNode; children: ReactNode }): ReactNode {
  const ui = useUi()
  const enabled = useDB().settings.personalAi === true
  return (
    <div className="nx-page">
      {enabled && action ? <header>{action}</header> : null}
      {enabled ? (
        children
      ) : (
        <div className="nx-off">
          <p>El asistente personal está desactivado.</p>
          <button type="button" className="btn primary" onClick={() => ui.go('settings')}>Abrir ajustes</button>
        </div>
      )}
    </div>
  )
}

function useProjects(): { projects: PersonalProject[]; rev: number; reload: () => void } {
  const enabled = useDB().settings.personalAi === true
  const [projects, setProjects] = useState<PersonalProject[]>([])
  const [rev, setRev] = useState(0)
  useEffect(() => {
    if (enabled) void window.api.call('personal:projects').then(setProjects, () => setProjects([]))
  }, [enabled, rev])
  return { projects, rev, reload: useCallback(() => setRev((n) => n + 1), []) }
}

/** Lleva una pregunta a la caja de texto del asistente. */
function useAsk(): (text: string) => void {
  const ui = useUi()
  return (text) => {
    sessionStorage.setItem('asst.ask', text)
    ui.go('assistant')
  }
}

function MapSection({ kind }: { kind: 'orbit' | 'brain' }): ReactNode {
  const { projects, rev, reload } = useProjects()
  const [folders, setFolders] = useState(false)
  const ask = useAsk()
  return (
    <Section
      action={<button type="button" className="btn" onClick={() => setFolders(true)}>Carpetas autorizadas</button>}
    >
      <div className="nx-map">
        {kind === 'orbit' ? (
          <OrbitMap key={rev} projects={projects} memo="" request={null} onFiles={noFiles} onAsk={ask} />
        ) : (
          <BrainMap projects={projects} onAsk={ask} rev={rev} />
        )}
      </div>
      {folders ? <ProjectsDialog onClose={() => setFolders(false)} onChanged={reload} /> : null}
    </Section>
  )
}
export const ProjectsView = (): ReactNode => <MapSection kind="orbit" />
export const BrainView = (): ReactNode => <MapSection kind="brain" />

const STATE: Record<string, string> = {
  draft: 'Borrador', proposed: 'Esperando tu aprobación', pending: 'Esperando tu aprobación', approved: 'Aprobado', running: 'En ejecución', review: 'Por revisar',
  applied: 'Aplicado', done: 'Terminado', failed: 'Con error', rejected: 'Rechazado', cancelled: 'Cancelado', discarded: 'Descartado', interrupted: 'Interrumpido'
}

/** Todos los planes supervisados; cada uno se revisa en su conversación. */
export function PlansView(): ReactNode {
  const ui = useUi()
  const enabled = useDB().settings.personalAi === true
  const [plans, setPlans] = useState<PersonalPlan[] | null>(null)
  useEffect(() => {
    if (enabled) void window.api.call('personal:plan-list').then(setPlans, () => setPlans([]))
  }, [enabled])
  const open = (convId?: string): void => {
    if (convId) sessionStorage.setItem('asst.conv', convId)
    ui.go('assistant')
  }
  return (
    <Section
      action={<button type="button" className="btn primary" onClick={() => open()}>Pedir un plan</button>}
    >
      {plans && !plans.length ? (
        <div className="nx-off">
          <p>Todavía no hay planes. Abre una conversación y pide un cambio en un proyecto autorizado.</p>
        </div>
      ) : (
        <ul className="nx-plans">
          {(plans ?? []).map((p) => (
            <li key={p.id} className="nx-plan">
              <div>
                <small>{p.projectName} · revisión {p.revision}</small>
                <b>{p.request}</b>
                {p.error ? <span className="nx-err">{p.error}</span> : null}
              </div>
              <em data-state={p.state}>{STATE[p.state] ?? p.state}</em>
              <button type="button" className="btn" onClick={() => open(p.convId)}>Abrir</button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
