import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalPlan, PersonalPlanDiff, PersonalPlanEvent, PersonalPlanState } from '../../../../shared/types'
import { useUi } from '../../ui'

// Estados visibles del flujo (§12). «Petición recibida» y «análisis» son el mismo tramo (planning) hasta que el plan llega.
const STATE: Record<PersonalPlanState, { tone: string; text: string }> = {
  planning: { tone: 'run', text: 'Analizando el contexto y generando el plan…' },
  awaiting: { tone: 'warn', text: 'Esperando tu autorización' },
  approved: { tone: 'ok', text: 'Aprobado: listo para ejecutar' },
  executing: { tone: 'run', text: 'Ejecutando en una copia aislada…' },
  verifying: { tone: 'run', text: 'Verificando el resultado…' },
  done: { tone: 'ok', text: 'Terminado' },
  partial: { tone: 'warn', text: 'Terminado con desvíos o fallos' },
  failed: { tone: 'bad', text: 'Falló' },
  cancelled: { tone: 'warn', text: 'Cancelado' },
  rejected: { tone: 'warn', text: 'Rechazado' },
  superseded: { tone: 'warn', text: 'Reemplazado' }
}
const OUTCOME: Record<string, string> = {
  verified: 'Verificado: comprobaciones superadas',
  executed: 'Ejecutado, sin comprobaciones declaradas en el proyecto',
  unverified: 'Sin verificar: las comprobaciones no pudieron ejecutarse',
  partial: 'Parcial: hay desvíos o comprobaciones fallidas',
  failed: 'No se completó'
}
const EVIDENCE: Record<string, string> = { confirmed: 'existe', new: 'nuevo', inferred: 'inferido', unknown: 'sin base' }
const ACK: Record<string, string> = {
  dependencies: 'Toca dependencias del proyecto',
  migration: 'Toca migraciones de base de datos',
  infra: 'Toca infraestructura / despliegue',
  scripts: 'Toca scripts ejecutables',
  multi: 'Cambia muchos archivos a la vez',
  delete: 'Borra archivos del proyecto'
}
const BLOCK: Record<string, string> = {
  delete: 'borrar archivos', outside: 'rutas fuera del proyecto', sensitive: 'archivos sensibles (claves, .env…)',
  vcs: 'datos internos de Git', 'deps-dir': 'carpetas de dependencias', excluded: 'zonas excluidas por el usuario'
}
const LEVEL: Record<string, string> = { low: 'Riesgo bajo', medium: 'Riesgo medio', high: 'Riesgo alto', forbidden: 'Contiene acciones prohibidas' }
const PHASES = ['Plan', 'Aprobación', 'Ejecución', 'Revisión', 'Aplicado']
/** En qué fase está: se deduce del estado real, sin porcentajes inventados. */
const phaseOf = (p: PersonalPlan): number =>
  p.result?.applied ? 5 : p.result ? 3 : p.state === 'planning' ? 0 : p.state === 'awaiting' ? 1 : p.state === 'approved' || p.state === 'executing' || p.state === 'verifying' ? 2 : p.body.files.length ? 1 : 0
const ACTIVE = new Set<PersonalPlanState>(['planning', 'executing', 'verifying'])
const when = (ts: number): string => new Date(ts).toLocaleString('es', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

function List({ title, items }: { title: string; items: string[] }): ReactNode {
  if (!items.length) return null
  return (
    <div className="plan-sec">
      <h4>{title}</h4>
      <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  )
}

function PlanCard({ plan, onChange, open: startOpen }: { plan: PersonalPlan; onChange: () => void; open: boolean }): ReactNode {
  const ui = useUi()
  const [open, setOpen] = useState(startOpen)
  const [note, setNote] = useState('')
  const [said, setSaid] = useState('')
  const [asking, setAsking] = useState(false)
  const [diff, setDiff] = useState<PersonalPlanDiff | null>(null)
  const [events, setEvents] = useState<PersonalPlanEvent[] | null>(null)
  const [busy, setBusy] = useState(false)
  const b = plan.body
  const st = STATE[plan.state]
  const r = plan.result

  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    try { await fn() } finally { setBusy(false); onChange() }
  }
  const needAck = plan.risk.ack
  const running = plan.state === 'executing' || plan.state === 'verifying'
  const steps = (events ?? []).filter((e) => e.kind === 'step')
  // el avance sale del historial del plan: cada cambio de estado o paso refresca la tarjeta
  useEffect(() => {
    if (running || plan.state === 'done' || plan.state === 'partial') void window.api.call('personal:plan-events', plan.id).then(setEvents, () => {})
  }, [plan, running])
  const done = phaseOf(plan)
  const broken = plan.state === 'failed' || plan.state === 'cancelled' || plan.state === 'rejected'

  const loadDiff = async (): Promise<void> => {
    const d = await ui.run('personal:plan-diff', plan.id)
    if (d) setDiff(d)
  }
  const loadEvents = async (): Promise<void> => {
    const e = await ui.run('personal:plan-events', plan.id)
    if (e) setEvents(e)
  }

  return (
    <article className={`plan-card ${plan.state}`} aria-label={`Plan: ${b.objective || plan.request}`}>
      <header>
        <span className="plan-kind">{plan.intent === 'plan' ? 'Plan propuesto' : 'Plan antes de editar'}</span>
        <button className="plan-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <strong>{b.objective || plan.request.slice(0, 80)}</strong>
        </button>
        <span className={`asst-badge ${st.tone}`} role="status">{st.text}</span>
      </header>
      <small className="plan-meta">{plan.projectName} · {plan.provider} · revisión {plan.revision} · {when(plan.createdAt)}</small>
      <ol className={`plan-steps${broken ? ' broken' : ''}`} aria-label="Fases del plan">
        {PHASES.map((ph, i) => <li key={ph} className={i < done ? 'nx-done' : i === done ? 'nx-now' : ''} aria-current={i === done ? 'step' : undefined}>{ph}</li>)}
      </ol>
      {running && (
        <ul className="plan-live" aria-live="polite" aria-label="Progreso de la ejecución">
          {steps.slice(-6).map((e, i, all) => <li key={e.id} className={i === all.length - 1 ? 'nx-now' : 'nx-done'}>{e.detail}</li>)}
        </ul>
      )}
      {open && (
        <div className="plan-body">
          {plan.error && <p className="asst-error" role="alert">{plan.error}</p>}
          {plan.state === 'planning' && <p className="asst-hint">El asistente solo lee el proyecto en esta fase; no modifica nada.</p>}
          {b.objective && (
            <>
              <p className="plan-obj"><b>Objetivo:</b> {b.objective}</p>
              {b.problem && <p><b>Problema:</b> {b.problem}</p>}
              <div className="plan-sec">
                <h4>Archivos afectados ({b.files.length})</h4>
                <ul className="plan-files">
                  {b.files.map((f) => (
                    <li key={f.path} title={f.reason}>
                      <code>{f.path}</code> <em>{f.action === 'modify' ? 'modificar' : f.action === 'create' ? 'crear' : 'borrar'}</em>
                      <span className={`plan-ev ${f.evidence}`}>{EVIDENCE[f.evidence]}</span>
                      {f.reason && <small> — {f.reason}</small>}
                    </li>
                  ))}
                </ul>
              </div>
              <List title="Cambios" items={b.changes} />
              <List title="Componentes" items={b.components} />
              <List title="Dependencias" items={b.dependencies} />
              <List title="Riesgos señalados por el modelo" items={b.risks} />
              <List title="Pruebas previstas" items={b.tests} />
              <List title="Criterios de finalización" items={b.criteria} />
              <List title="Lo que no se sabe" items={b.unknowns} />
              <List title="Avisos de validación" items={b.warnings} />
              <List title="Adjuntos guardados con el plan" items={(plan.attachments ?? []).map((a) => `${a.name} · ${a.status === 'no leído' ? `no leído: ${a.reason}` : `${a.status} · ${a.sha256.slice(0, 8)}`}${a.original === 'cambiado' ? ' · el original cambió' : a.original === 'ausente' ? ' · el original ya no está' : ''}`)} />
              <div className="plan-sec">
                <h4>Verificación que ejecutará la app</h4>
                <p>{plan.checksAvailable.length ? plan.checksAvailable.map((c) => c.label).join(' · ') : 'El proyecto no declara comprobaciones: el resultado quedará «ejecutado», no «verificado».'}</p>
              </div>
              <div className={`plan-risk ${plan.risk.level}`}>
                <h4>{LEVEL[plan.risk.level]} <small>(calculado por la app a partir de las acciones, no por el modelo)</small></h4>
                <ul>
                  {plan.risk.reasons.map((t, i) => <li key={i}>{t}</li>)}
                  {plan.risk.blocked.map((k) => <li key={k} className="bad">Prohibido: {BLOCK[k] ?? k}</li>)}
                </ul>
              </div>
            </>
          )}

          {plan.state === 'awaiting' && (
            <div className="plan-approve">
              {needAck.length > 0 && (
                <div className="plan-needs" role="note">
                  <b>Al aprobar autorizas también:</b>
                  <ul>{needAck.map((a) => <li key={a}>{ACK[a] ?? a}{a === 'delete' ? `: ${b.files.filter((f) => f.action === 'delete').map((f) => f.path).join(', ')}` : ''}</li>)}</ul>
                </div>
              )}
              {!plan.approvable.ok && <p className="asst-hint" role="note">No se puede aprobar: {plan.approvable.reason}</p>}
              <p className="asst-hint">Aprobar autoriza solo este plan (revisión {plan.revision}): Nexu lo ejecuta completo en una copia aislada, sin volver a preguntar archivo por archivo y ejecuta los scripts de comprobación del proyecto en un entorno aislado, sin red ni acceso a tus carpetas (no instala nada). Si las comprobaciones pasan, los cambios se aplican solos a tu proyecto (sin commit); si algo falla, no se pudo comprobar o se sale del plan, los revisas antes de tocar nada.</p>
              {asking ? (
                <div className="plan-revise">
                  <textarea rows={2} value={note} maxLength={2000} placeholder="¿Qué cambiarías del plan?" aria-label="Cambios solicitados" onChange={(e) => setNote(e.target.value)} />
                  <button className="btn sm primary" disabled={busy || !note.trim()} onClick={() => void act(async () => { if (await ui.run('personal:plan-revise', plan.id, note.trim())) { setNote(''); setAsking(false) } })}>Enviar</button>
                  <button className="btn sm ghost" onClick={() => setAsking(false)}>Volver</button>
                </div>
              ) : (
                <div className="asst-actions">
                  <button className="btn primary" disabled={busy || !plan.approvable.ok} onClick={() => void act(async () => { if (await ui.run('personal:plan-approve', plan.id, plan.hash, needAck)) await ui.run('personal:plan-execute', plan.id) })}>Aprobar y aplicar cambios</button>
                  <button className="btn" disabled={busy} onClick={() => setAsking(true)}>Pedir cambios</button>
                  <button className="btn danger" disabled={busy} onClick={() => void act(async () => { await ui.run('personal:plan-reject', plan.id) })}>Rechazar</button>
                </div>
              )}
            </div>
          )}

          {plan.state === 'approved' && (
            <div className="asst-actions">
              <button className="btn primary" disabled={busy} onClick={() => void act(async () => { await ui.run('personal:plan-execute', plan.id) })}>Ejecutar</button>
              <button className="btn danger" disabled={busy} onClick={() => void act(async () => { await ui.run('personal:plan-reject', plan.id) })}>Anular</button>
            </div>
          )}

          {ACTIVE.has(plan.state) && (
            <div className="asst-actions">
              <button className="btn danger" onClick={() => void ui.run('personal:plan-cancel', plan.id)}>Cancelar</button>
            </div>
          )}

          {r && (
            <div className={`plan-result ${r.outcome}`}>
              <h4>Informe final: {OUTCOME[r.outcome]}</h4>
              <p>{r.summary}</p>
              {steps.some((e) => e.detail.startsWith('Corrigiendo')) && <p className="asst-hint">Hubo fallos y Nexu intentó corregirlos dentro del plan.</p>}
              {r.notes && <details><summary>Lo que explicó el asistente</summary><pre>{r.notes}</pre></details>}
              {!!r.needs?.length && (
                <div className="plan-needs" role="alert">
                  <b>Quedó fuera del plan y no se hizo:</b>
                  <ul>{r.needs.map((n) => <li key={n}>{n}</li>)}</ul>
                  <button className="btn sm" disabled={busy} onClick={() => void act(async () => { await ui.run('nexu:send', plan.convId, { intent: 'plan', text: `Amplía el plan anterior («${b.objective}») para cubrir además: ${r.needs!.join('; ')}`.slice(0, 4000) }) })}>Preparar ampliación del plan</button>
                </div>
              )}
              <p className="asst-hint">
                {r.assurance === 'enforced' ? 'El CLI confinó sus herramientas (--restricted; no es un sandbox del sistema).' : 'Este proveedor no puede confinarse: el resultado se verificó después comparando el diff real.'}
              </p>
              <ul className="plan-files">
                {r.changed.map((c) => (
                  <li key={c.path}><code>{c.path}</code> <em>{c.status}</em>{!c.planned && <span className="plan-ev unknown">fuera del plan</span>}</li>
                ))}
              </ul>
              {r.unexpected.length > 0 && <p className="bad">Archivos no previstos: {r.unexpected.join(', ')}</p>}
              {r.postRisk.blocked.length > 0 && <p className="bad">Acciones prohibidas detectadas: {r.postRisk.blocked.map((k) => BLOCK[k] ?? k).join(', ')}</p>}
              {r.checks.length > 0 && (
                <ul className="plan-checks">
                  {r.checks.map((c) => (
                    <li key={c.id} className={c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'warn'}>
                      <b>{c.label}</b>: {c.ok === true ? 'superada' : c.ok === false ? 'fallida' : 'no se pudo ejecutar'} · {c.ms} ms
                      {c.output && <details><summary>Salida</summary><pre>{c.output}</pre></details>}
                    </li>
                  ))}
                </ul>
              )}
              <p><small>{r.stat.files} archivo(s) · +{r.stat.additions} −{r.stat.deletions}</small></p>
              {(plan.state === 'done' || plan.state === 'partial') && !r.applied && !r.discarded && (
                <div className="asst-actions">
                  <button className="btn" onClick={() => void loadDiff()}>Ver diff</button>
                  <button className="btn primary" disabled={busy || plan.state === 'partial' || (diff === null)} title={diff === null ? 'Revisa el diff primero' : ''} onClick={() => void act(async () => { if (diff) await ui.run('personal:plan-apply', plan.id, diff.diffHash) })}>Aplicar al proyecto</button>
                  <button className="btn danger" disabled={busy} onClick={() => void act(async () => { await ui.run('personal:plan-discard', plan.id) })}>Descartar</button>
                </div>
              )}
              {r.applied && <p className="asst-hint">Aplicado como cambios sin confirmar en tu proyecto. No se hizo commit ni se tocó el índice de Git.</p>}
              {r.discarded && <p className="asst-hint">Descartado: la copia aislada se eliminó.</p>}
              {r.applied && (r.verdict ? (
                <p className={r.verdict.ok ? 'asst-hint' : 'bad'} role="status">
                  {r.verdict.ok ? 'Dijiste que funciona.' : 'Dijiste que no funciona.'}{r.verdict.note ? ` «${r.verdict.note}»` : ''}{' '}
                  <button className="btn sm ghost" disabled={busy} onClick={() => void act(async () => { await ui.run('personal:plan-feedback', plan.id, !r.verdict!.ok) })}>{r.verdict.ok ? 'Ahora falla' : 'Ya funciona'}</button>
                </p>
              ) : (
                <div className="plan-verdict">
                  <b>¿Lo probaste? Que pasen las comprobaciones no significa que funcione.</b>
                  <input value={said} maxLength={500} placeholder="Qué viste (opcional)" aria-label="Qué viste al probarlo" onChange={(e) => setSaid(e.target.value)} />
                  <button className="btn sm" disabled={busy} onClick={() => void act(async () => { await ui.run('personal:plan-feedback', plan.id, true, said) })}>Funciona</button>
                  <button className="btn sm danger" disabled={busy} onClick={() => void act(async () => { await ui.run('personal:plan-feedback', plan.id, false, said) })}>No funciona</button>
                </div>
              ))}
              {diff && <pre className="plan-diff" aria-label="Diff">{diff.text}{diff.truncated ? '\n… (recortado)' : ''}</pre>}
            </div>
          )}

          <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !events) void loadEvents() }}>
            <summary>Historial del plan</summary>
            {events && <ul className="plan-events">{events.map((e) => <li key={e.id}><small>{when(e.at)}</small> {e.kind}{e.detail ? ` — ${e.detail}` : ''}</li>)}</ul>}
          </details>
        </div>
      )}
    </article>
  )
}

/** Planes supervisados de la conversación: se ven en el hilo, con aprobación, ejecución aislada, diff y resultado verificado. */
export function PlanPanel({ convId, tick }: { convId: string; tick: number }): ReactNode {
  const [plans, setPlans] = useState<PersonalPlan[]>([])
  const load = useCallback(async (): Promise<void> => {
    try { setPlans(await window.api.call('personal:plan-list', convId)) } catch { /* sin planes que mostrar */ }
  }, [convId])

  // solo al cambiar de conversación se vacía: un refresco no debe cerrar tarjetas ni perder el diff revisado
  useEffect(() => { setPlans([]) }, [convId])
  useEffect(() => { void load() }, [load, tick])
  useEffect(() => window.api.onPersonalRun((e) => { if (e.convId === convId && e.type === 'plan') void load() }), [convId, load])

  // el plan nuevo, o uno que acaba de cambiar de fase, se trae a la vista
  const latest = plans.reduce<PersonalPlan | null>((a, p) => (!a || p.createdAt > a.createdAt ? p : a), null)
  const mark = latest ? `${latest.id}:${latest.state}` : ''
  const list = useRef<HTMLElement>(null)
  useEffect(() => {
    if (mark) list.current?.lastElementChild?.scrollIntoView({ block: 'start' })
  }, [mark])

  if (!plans.length) return null
  const sorted = [...plans].sort((a, b) => a.createdAt - b.createdAt)
  return (
    <section ref={list} className="plan-list" aria-label="Planes de cambio">
      {sorted.map((p, i) => <PlanCard key={p.id} plan={p} open={i === sorted.length - 1 || ACTIVE.has(p.state) || p.state === 'awaiting'} onChange={() => void load()} />)}
    </section>
  )
}
