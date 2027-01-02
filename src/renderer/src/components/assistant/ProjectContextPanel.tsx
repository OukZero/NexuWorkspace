import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalContextReport, PersonalEffective, PersonalPkInspect, PersonalPkProposal } from '../../../../shared/types'
import { useUi } from '../../ui'
import { KnowledgeDialog } from './KnowledgeDialog'
import { contextReason } from './piStatus'

const KIND: Record<string, string> = {
  'structural-correction': 'Corrección',
  'architectural-decision': 'Decisión',
  'project-convention': 'Convención',
  'personal-preference': 'Preferencia personal',
  'contextual-observation': 'Observación',
  episodic: 'Episodio',
  'unconfirmed-proposal': 'Propuesta sin confirmar',
  skill: 'Habilidad',
  goal: 'Objetivo',
  restriction: 'Restricción',
  methodology: 'Forma de trabajo',
  learning: 'Aprendizaje',
  'activity-pattern': 'Patrón de actividad'
}
const BY: Record<string, string> = { explicit: 'elegido por ti', conversation: 'de la conversación', cwd: 'por la carpeta de trabajo', message: 'citado en el mensaje' }
// por qué existe cada tipo de propuesta (texto fijo: no se genera nada con el modelo)
const WHY: Record<string, string> = {
  'structural-correction': 'Corregiste algo sobre la estructura del proyecto y puede evitar repetir el error.',
  'architectural-decision': 'Mencionaste una decisión de arquitectura que merece recordarse.',
  'project-convention': 'Describiste una convención del proyecto.',
  'personal-preference': 'Expresaste una preferencia tuya, no del proyecto.',
  'contextual-observation': 'Observación del contexto; solo se guarda si la confirmas.',
  episodic: 'Algo ocurrido en la conversación que podría servir más adelante.',
  'unconfirmed-proposal': 'Propuesta sin confirmar.',
  skill: 'Dijiste que sabes hacer algo.',
  goal: 'Mencionaste un objetivo tuyo.',
  restriction: 'Mencionaste una restricción que conviene respetar.',
  methodology: 'Describiste cómo trabajas.',
  learning: 'Contaste algo que aprendiste.',
  'activity-pattern': 'Sale de un recuento de tus tareas y registros de tiempo; es una inferencia.'
}
// origen de cada elemento del último contexto (solo recuentos por tipo: el contenido personal no se muestra aquí)
const USED: Record<string, string> = { fact: 'Memoria personal', episode: 'Episodios', observation: 'Observaciones', document: 'Documentación', project: 'Conocimiento del proyecto', operational: 'Consultas de datos' }
const LEVEL: Record<string, string> = { direct: 'evidencia directa', derived: 'derivado', inference: 'inferencia', unknown: 'desconocido' }

/**
 * Proyecto activo, contexto recuperado y propuestas de aprendizaje de una conversación. Reutiliza las carpetas ya autorizadas
 * (no duplica ProjectsDialog ni KnowledgeDialog). Nada se guarda sin pulsar «Confirmar».
 */
export function ProjectContextPanel({ convId, eff, draft, busy, onSelected }: { convId: string; eff: PersonalEffective | null; draft: string; busy: boolean; onSelected(): void }): ReactNode {
  const ui = useUi()
  const scope = `conv:${convId}`
  const [active, setActive] = useState<number | null>(null)
  const [info, setInfo] = useState<PersonalPkInspect | null>(null)
  const [props, setProps] = useState<PersonalPkProposal[]>([])
  const [edit, setEdit] = useState<{ id: number; text: string } | null>(null)
  const [last, setLast] = useState<PersonalContextReport | null>(null)
  const [know, setKnow] = useState(false)

  const load = useCallback(async (): Promise<void> => {
    const [a, p] = await Promise.all([ui.run('personal:pk-active', scope), ui.run('personal:pk-proposals', 'pending')])
    setActive(a ?? null)
    setProps(p ?? [])
  }, [scope, ui])
  // al cambiar de conversación (o terminar un turno) se recarga; nada se arrastra de la anterior
  useEffect(() => { setInfo(null); setEdit(null); setKnow(false); void load() }, [load, busy])
  // lo realmente enviado en el último mensaje (no candidatos): se pide al terminar un turno
  useEffect(() => { if (!busy) void ui.run('personal:context-last', convId).then((r) => setLast(r ?? null)); else setLast(null) }, [convId, busy, ui])

  async function pick(v: string): Promise<void> {
    const r = await ui.run('personal:pk-select', scope, v ? Number(v) : null)
    if (r !== undefined) { setActive(r); setInfo(null); onSelected() }
  }
  async function inspect(): Promise<void> {
    if (!draft.trim()) return ui.toast('Escribe un mensaje en la caja de entrada para ver qué contexto recuperaría.', true)
    setInfo((await ui.run('personal:pk-inspect', draft, convId)) ?? null)
  }
  async function decide(p: PersonalPkProposal, action: 'confirm' | 'reject', resolution?: 'replace' | 'keep-both'): Promise<void> {
    const text = edit?.id === p.id && edit.text.trim() && edit.text.trim() !== p.text ? edit.text.trim() : undefined
    if (await ui.run('personal:pk-resolve', p.id, action, { text, resolution })) { setEdit(null); await load() }
  }

  const folders = eff?.folders ?? []
  return (
    <section className="asst-pk" aria-label="Contexto de proyecto">
      <h3>Proyecto activo</h3>
      <select value={active ?? ''} aria-label="Proyecto activo" onChange={(e) => void pick(e.target.value)}>
        <option value="">Automático (solo con evidencia)</option>
        {folders.map((f) => <option key={f.projectId} value={f.projectId}>{f.name}</option>)}
      </select>
      <button className="btn sm" onClick={() => void inspect()} title="Muestra de dónde saldría el contexto del mensaje que estás escribiendo; no guarda ni aprende nada">Ver contexto</button>
      {active ? <button className="btn sm" onClick={() => setKnow(true)} title="Explora lo que el asistente sabe de este proyecto (solo lectura)">Ver conocimiento</button> : null}
      {know && active ? <KnowledgeDialog project={{ id: active, name: folders.find((f) => f.projectId === active)?.name ?? 'proyecto' }} onClose={() => setKnow(false)} /> : null}
      {last && last.used.length ? (
        <div className="asst-pk-last" data-testid="pk-last">
          <small>Último mensaje: {Object.entries(last.used.reduce<Record<string, number>>((m, u) => ((m[u.kind] = (m[u.kind] ?? 0) + 1), m), {})).map(([k, n]) => `${USED[k] ?? k} ${n}`).join(' · ')}{last.project ? ` · proyecto «${last.project.name}»` : ''}</small>
        </div>
      ) : null}
      {info && (
        <div className="asst-pk-info" role="status">
          {!info.enabled ? <p>La memoria personal está desactivada.</p> : !info.project ? <p>Sin proyecto: {contextReason(info.reason)} El chat sigue sin contexto de proyecto.</p> : (
            <>
              <p><b>{info.project.name}</b> · {BY[info.project.by] ?? info.project.by} · intención «{info.project.intent}»{info.project.freshness === 'stale' ? ' · posiblemente desactualizado' : ''}</p>
              {info.used.length === 0 ? <p>{contextReason(info.reason || 'nada-relevante')}</p> : (
                <ul className="asst-kn-list">
                  {info.used.filter((u) => u.kind === 'project').map((u, i) => (
                    <li key={i} className={u.evidence === 'inference' || u.evidence === 'unknown' ? 'asst-kn-weak' : undefined}>
                      {u.label} <small>· {LEVEL[u.evidence ?? ''] ?? '—'}{u.confidence != null ? ` · ${Math.round(u.confidence * 100)} %` : ''} · {u.id}</small>
                    </li>
                  ))}
                </ul>
              )}
              <small>≈ {info.estimatedTokens} tokens · se incorporan {info.stats.selected} de {info.stats.retrieved} recuperados{info.stats.dropped ? ` (${info.stats.dropped} quedaron fuera por el presupuesto y no se envían)` : ''}{info.stats.graphEdges ? ` · ${info.stats.graphEdges} relaciones` : ''} · {info.timings.totalMs.toFixed(1)} ms</small>
            </>
          )}
        </div>
      )}

      <h3>Propuestas de aprendizaje</h3>
      {props.length === 0 ? <p className="asst-hint">Nada pendiente. Solo se proponen cosas que tú dices; nada se guarda sin confirmar.</p> : (
        <ul className="asst-pk-props">
          {props.map((p) => (
            <li key={p.id}>
              <small>{KIND[p.kind] ?? p.kind} · {p.scope === 'project' ? `proyecto «${p.projectName}»` : 'personal'} · {p.origin === 'user' ? 'lo dijiste tú' : 'inferencia'} · confianza {Math.round(p.confidence * 100)} % · {new Date(p.createdAt).toLocaleString()}</small>
              <small className="asst-hint">{WHY[p.kind] ?? ''} Nada se guarda hasta que confirmes.</small>
              {edit?.id === p.id ? (
                <textarea value={edit.text} rows={3} maxLength={600} aria-label="Texto de la propuesta" onChange={(e) => setEdit({ id: p.id, text: e.target.value })} />
              ) : <p>{p.text}</p>}
              {p.conflictWith > 0 && <p className="asst-pk-conflict" role="alert">Choca con lo ya confirmado: «{p.conflictText}»</p>}
              <div className="asst-actions">
                {p.conflictWith > 0 ? (
                  <>
                    <button className="btn sm primary" onClick={() => void decide(p, 'confirm', 'replace')}>Reemplazar</button>
                    <button className="btn sm" onClick={() => void decide(p, 'confirm', 'keep-both')}>Conservar ambas</button>
                  </>
                ) : <button className="btn sm primary" onClick={() => void decide(p, 'confirm')}>Confirmar</button>}
                <button className="btn sm" onClick={() => setEdit(edit?.id === p.id ? null : { id: p.id, text: p.text })}>{edit?.id === p.id ? 'Cancelar edición' : 'Modificar'}</button>
                <button className="btn sm danger" onClick={() => void decide(p, 'reject')}>Rechazar</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
