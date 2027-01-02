// Cerebro central: lo que Nexu propone recordar y las novedades que afectan a tus proyectos. Nada se confirma solo.
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { BrainAction, BrainChange, BrainFilter, BrainItem, BrainLink, BrainQuality, BrainStatus, BrainVerification, BrainView } from '../../../../shared/types'
import { useUi } from '../../ui'

type Tab = 'solution' | 'recommendation' | 'confirmed' | 'closed' | 'obsolete'
const LEARNED: BrainItem['kind'][] = ['solution', 'decision', 'correction']
const TECH: BrainItem['kind'][] = ['recommendation', 'vulnerability']
const KIND: Record<BrainItem['kind'], string> = { solution: 'Solución', decision: 'Decisión', correction: 'Corrección', recommendation: 'Recomendación', vulnerability: 'Vulnerabilidad' }
const VERIFICATION: Record<BrainVerification, string> = {
  verificado: 'Verificada', pruebas: 'Pruebas superadas', comprobado: 'Comprobada, sin pruebas', ejecutado: 'Ejecutada, sin comprobar',
  fallo: 'Última comprobación con fallos', cuestionado: 'Cuestionada', 'sin-evidencia': 'Sin evidencia suficiente', 'no-aplica': 'Sin comprobar en tu proyecto'
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
const TABS: [Tab, string][] = [['solution', 'Por revisar'], ['recommendation', 'Recomendaciones'], ['confirmed', 'Confirmado'], ['closed', 'Descartado'], ['obsolete', 'Obsoleto']]
const FILTER: Record<Tab, BrainFilter> = { solution: { status: 'pending', kinds: LEARNED }, recommendation: { status: 'pending', kinds: TECH }, confirmed: { status: 'confirmed' }, closed: { status: 'rejected' }, obsolete: { status: 'obsolete' } }
const STATUS: Record<BrainStatus, string> = { pending: 'Pendiente', confirmed: 'Confirmado', rejected: 'Rechazado', obsolete: 'Obsoleto' }
const PROVENANCE: Record<BrainLink['provenance'], string> = { 'verified-code': 'verificado en el código', 'user-confirmed': 'confirmado por ti', derived: 'derivado', inferred: 'inferido', 'external-source': 'fuente externa' }
const LINK: Record<BrainLink['type'], string> = {
  belongs_to: 'Pertenece a', derived_from: 'Sale de', used_in: 'Se usa en', resolves: 'Resuelve', supersedes: 'Reemplaza a', contradicts: 'Contradice',
  implemented_in: 'Implementado en', verified_by: 'Verificado por', reusable_in: 'Podría servir en', affects: 'Afecta a', recommends: 'Recomendado para', adopted_in: 'Adoptado en'
}
const target = (ref: string): string => {
  const [kind, ...rest] = ref.split(':')
  const name = rest.join(':')
  return kind === 'project' ? `el proyecto ${name}` : kind === 'task' ? 'una tarea' : kind === 'conv' ? 'una conversación' : kind === 'knowledge' ? `el conocimiento nº ${name}` : kind === 'user' ? 'tu conocimiento general' : name
}
const ACTION: Record<string, string> = { propose: 'Propuesto', refresh: 'Actualizado desde la fuente', 'source-gone': 'La fuente ya no lo sostiene', 'source-back': 'La fuente vuelve a sostenerlo', confirm: 'Confirmado', reject: 'Rechazado', global: 'Convertido en regla general', obsolete: 'Marcado obsoleto', superseded: 'Reemplazado' }

function History({ id }: { id: number }): ReactNode {
  const [rows, setRows] = useState<BrainChange[] | null>(null)
  return (
    <details onToggle={(e) => e.currentTarget.open && void window.api.call('personal:brain-history', id).then(setRows, () => setRows([]))}>
      <summary>Historial de cambios</summary>
      <ul>
        {(rows ?? []).map((r, n) => (
          <li key={n}>
            {new Date(r.at).toLocaleString('es')} · {ACTION[r.action] ?? r.action}
            {r.oldText && r.oldText !== r.newText ? ` · antes: «${r.oldText}»` : ''}
          </li>
        ))}
      </ul>
    </details>
  )
}
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** Solo lo que hay registrado: un campo sin datos no aparece. */
function Evidence({ e }: { e: Record<string, unknown> }): ReactNode {
  const checks = Array.isArray(e.checks) ? (e.checks as { label: string; ok: boolean | null }[]) : []
  const rows: [string, string][] = [
    ['Problema', typeof e.problem === 'string' ? e.problem : ''],
    ['Cita', typeof e.quote === 'string' ? `«${e.quote}»` : ''],
    ['Cómo se detectó', typeof e.detection === 'string' ? e.detection : ''],
    ['Motivo', typeof e.reason === 'string' ? e.reason : ''],
    ['Decisiones tuyas', strings(e.userDecisions).join(' · ')],
    ['Alternativas descartadas', strings(e.discarded).join(' · ')],
    ['Tecnologías', strings(e.technologies).join(', ')],
    ['Archivos', strings(e.files).slice(0, 12).join(', ')],
    ['Comprobaciones', checks.map((c) => `${c.label}: ${c.ok === null ? 'sin ejecutar' : c.ok ? 'correcta' : 'con fallos'}`).join(' · ')],
    ['Fallo previo', typeof e.error === 'string' ? e.error : ''],
    ['Limitaciones y pendientes', strings(e.limitations).join(' · ')],
    ['Falta saber', strings(e.missing).join(', ')]
  ]
  const shown = rows.filter(([, v]) => v)
  if (!shown.length) return null
  return (
    <details>
      <summary>Evidencia</summary>
      <ul>
        {shown.map(([k, v]) => (
          <li key={k}><strong>{k}:</strong> {v}</li>
        ))}
      </ul>
    </details>
  )
}

/** Lo esencial va arriba como etiquetas; la trazabilidad completa, aquí. */
function Quality({ q }: { q: BrainQuality }): ReactNode {
  return (
    <details>
      <summary>Procedencia y calidad{q.missing.length ? ` · faltan ${q.missing.length} datos` : ''}</summary>
      <ul>
        <li><strong>De dónde sale:</strong> {cap(q.provenance.origin)} · {q.provenance.where} · registrado el {new Date(q.provenance.at).toLocaleDateString('es')}</li>
        <li><strong>Qué lo respalda:</strong> {q.verificationNote}</li>
        <li><strong>Confianza {q.confidence}:</strong> {q.reasons.join(', ')}</li>
        <li><strong>Vigencia:</strong> {q.freshness.state === 'vigente' ? 'sin señales de que esté desactualizado' : q.freshness.why}</li>
        <li><strong>Reutilización:</strong> {q.reuse}</li>
        {q.missing.map((m) => <li key={m.what}><strong>Falta {m.what.toLowerCase()}:</strong> {m.why}</li>)}
        {q.conflicts.map((c) => <li key={c.id}><strong>{cap(c.relation)}</strong> con el nº {c.id}: «{c.text}»</li>)}
      </ul>
    </details>
  )
}

interface Source { name: string; url: string; title: string; type: string; published: number }

export function BrainDialog({ onClose, onPlan }: { onClose(): void; onPlan(convId: string): void }): ReactNode {
  const ui = useUi()
  const [tab, setTab] = useState<Tab>('solution')
  const [view, setView] = useState<BrainView | null>(null)
  const [failed, setFailed] = useState('')
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState<{ id: number; text: string } | null>(null)
  const [note, setNote] = useState('')
  const [asking, setAsking] = useState(false)

  const load = useCallback(async () => {
    try {
      setView(await window.api.call('personal:brain', FILTER[tab]))
      setFailed('')
    } catch (e) {
      setFailed((e as Error).message)
    }
  }, [tab])
  useEffect(() => {
    setView(null)
    setNote('')
    setAsking(false)
    void load()
  }, [load])

  const resolve = async (i: BrainItem, action: BrainAction, o: { text?: string; resolution?: 'replace' | 'keep-both' } = {}): Promise<void> => {
    setBusy(true)
    if (await ui.run('personal:brain-resolve', i.id, action, o)) {
      setEdit(null)
      await load()
    }
    setBusy(false)
  }
  const plan = async (i: BrainItem): Promise<void> => {
    setBusy(true)
    const r = await ui.run('personal:brain-plan', i.id)
    setBusy(false)
    if (r) onPlan(r.convId)
  }

  const scan = async (): Promise<void> => {
    setAsking(false)
    setBusy(true)
    setNote('Consultando OSV.dev…')
    const r = await ui.run('personal:brain-vulns')
    setNote(
      r
        ? `${r.checked} versiones consultadas, ${r.found} avisos${r.skipped ? `, ${r.skipped} dependencias sin versión exacta no consultadas` : ''}${r.truncated ? ', consulta recortada' : ''}. Que no haya avisos no significa que el proyecto sea seguro.`
        : ''
    )
    if (r) await load()
    setBusy(false)
  }
  const extract = async (i: BrainItem): Promise<void> => {
    setBusy(true)
    setNote('Buscando decisiones en la conversación…')
    const r = await ui.run('personal:brain-extract', i.id)
    setNote(r ? (r.added ? `${r.added} decisiones propuestas: revísalas antes de confirmarlas.` : 'No se encontraron decisiones nuevas con cita comprobable.') : '')
    if (r) await load()
    setBusy(false)
  }

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog asst-dialog asst-kx asst-brain" role="dialog" aria-modal="true" aria-labelledby="brain-title">
        <h2 id="brain-title">Cerebro central</h2>
        <p className="asst-hint">
          Nexu propone lo que ha visto en tus tareas y planes, y cruza Novedades con las dependencias de tus proyectos autorizados
          {view && view.projects.length ? ` (${view.projects.join(', ')})` : ''}. Solo queda como conocimiento lo que tú confirmes.
        </p>
        <div className="asst-kx-tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} className={`btn sm ${tab === id ? 'primary' : 'ghost'}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        {tab === 'recommendation' && (
          <div className="asst-kx-row">
            {asking ? (
              <>
                <span className="asst-hint">Se enviarán a api.osv.dev los nombres y versiones de las dependencias de tus proyectos. Nada más.</span>
                <button className="btn sm primary" disabled={busy} onClick={() => void scan()}>Enviar y consultar</button>
                <button className="btn sm ghost" onClick={() => setAsking(false)}>Cancelar</button>
              </>
            ) : (
              <button className="btn sm" disabled={busy || !view?.projects.length} onClick={() => setAsking(true)}>Buscar vulnerabilidades</button>
            )}
          </div>
        )}
        {note && <p className="asst-hint" role="status">{note}</p>}
        {tab === 'recommendation' && !!view?.notes.length && (
          <details className="asst-hint">
            <summary>Lo que no se pudo leer del stack ({view.notes.length})</summary>
            <ul>{view.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </details>
        )}
        <div className="asst-kx-body">
          {failed ? (
            <p role="alert">No se pudo leer: {failed}</p>
          ) : !view ? (
            <p className="asst-hint">Cargando…</p>
          ) : !view.items.length ? (
            <p className="asst-hint">
              {tab === 'recommendation'
                ? view.projects.length ? 'No hay novedades que afecten a las dependencias de tus proyectos.' : 'Autoriza y analiza una carpeta de proyecto para relacionar Novedades con sus dependencias.'
                : tab === 'solution' ? 'No hay nada por revisar. Aparecerá al terminar tareas con trabajo registrado o al aplicar planes.'
                : 'No hay nada aquí todavía.'}
            </p>
          ) : (
            view.items.map((i) => {
              const src = i.evidence.source as Source | undefined
              const editing = edit?.id === i.id
              return (
                <article key={i.id} className="brain-item" data-kind={i.kind}>
                  <h3>{i.title}</h3>
                  <p className="brain-meta">
                    <span>{KIND[i.kind]}</span>
                    <span>{STATUS[i.status]}</span>
                    <span>{cap(i.quality.nature)}</span>
                    <span className="brain-flag" data-tone={i.quality.verification === 'verificado' || i.quality.verification === 'pruebas' ? 'ok' : i.quality.verification === 'fallo' || i.quality.verification === 'cuestionado' ? 'bad' : undefined}>{VERIFICATION[i.quality.verification]}</span>
                    {i.quality.conflicts.some((c) => c.relation === 'contradicción posible') && <span className="brain-flag" data-tone="bad">Contradictorio</span>}
                    {i.quality.freshness.state === 'revisar' && <span className="brain-flag" data-tone="warn">Revisar vigencia</span>}
                    {i.quality.missing.length > 0 && <span className="brain-flag" data-tone="warn">Incompleto</span>}
                    <span>{i.project || 'General'}</span>
                    <span>confianza {i.quality.confidence}</span>
                  </p>
                  {editing ? (
                    <textarea aria-label="Texto del conocimiento" rows={5} maxLength={1200} value={edit.text} onChange={(e) => setEdit({ id: i.id, text: e.target.value })} />
                  ) : (
                    <p>{i.text}</p>
                  )}
                  {src && (
                    <p className="brain-src">
                      {src.type} · {new Date(src.published).toLocaleDateString('es')} ·{' '}
                      <a href={src.url} onClick={(e) => { e.preventDefault(); void ui.run('url:open', src.url) }}>{src.name}: {src.title}</a>
                    </p>
                  )}
                  {i.conflict && <p className="brain-conflict" role="note">Contradice algo ya confirmado: «{i.conflict}»</p>}
                  {i.links.length > 0 && (
                    <details>
                      <summary>Por qué aparece y con qué se relaciona ({i.links.length})</summary>
                      <ul>
                        {i.links.map((l) => (
                          <li key={l.id}>
                            {LINK[l.type]} {target(l.src === `knowledge:${i.id}` ? l.dst : l.src)} — {PROVENANCE[l.provenance]}
                            {l.evidence ? `: ${l.evidence}` : ''}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <Quality q={i.quality} />
                  <Evidence e={i.evidence} />
                  <History id={i.id} />
                  <div className="asst-kx-row">
                    {i.status === 'pending' && (i.conflict ? (
                      <>
                        <button className="btn sm primary" disabled={busy} onClick={() => void resolve(i, 'confirm', { text: edit?.text, resolution: 'replace' })}>Reemplazar lo anterior</button>
                        <button className="btn sm" disabled={busy} onClick={() => void resolve(i, 'confirm', { text: edit?.text, resolution: 'keep-both' })}>Conservar ambos</button>
                      </>
                    ) : (
                      <button className="btn sm primary" disabled={busy} onClick={() => void resolve(i, 'confirm', { text: editing ? edit.text : undefined })}>
                        {TECH.includes(i.kind) ? 'Aceptar' : 'Confirmar'}
                      </button>
                    ))}
                    {TECH.includes(i.kind) && (i.status === 'pending' || i.status === 'confirmed') && (
                      <button className="btn sm" disabled={busy} onClick={() => void plan(i)}>Preparar plan supervisado</button>
                    )}
                    {i.status === 'pending' && LEARNED.includes(i.kind) && (
                      <button className="btn sm ghost" disabled={busy} onClick={() => setEdit(editing ? null : { id: i.id, text: i.text })}>{editing ? 'Cancelar edición' : 'Modificar'}</button>
                    )}
                    {i.status === 'pending' && <button className="btn sm ghost" disabled={busy} onClick={() => void resolve(i, 'reject')}>Rechazar</button>}
                    {LEARNED.includes(i.kind) && i.taskId && (i.status === 'pending' || i.status === 'confirmed') && i.kind === 'solution' && (
                      <button className="btn sm ghost" disabled={busy} title="Envía la conversación de la tarea a Claude (Haiku)" onClick={() => void extract(i)}>Buscar decisiones con IA</button>
                    )}
                    {i.status === 'confirmed' && LEARNED.includes(i.kind) && i.project && (
                      <button className="btn sm" disabled={busy} onClick={() => void resolve(i, 'global')}>Usar como regla general</button>
                    )}
                    {i.status === 'confirmed' && <button className="btn sm ghost" disabled={busy} onClick={() => void resolve(i, 'obsolete')}>Marcar obsoleto</button>}
                  </div>
                </article>
              )
            })
          )}
        </div>
        <div className="asst-kx-row">
          <button className="btn" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  )
}
