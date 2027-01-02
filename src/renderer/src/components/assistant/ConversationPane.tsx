import { createPortal } from 'react-dom'
import { Markdown } from '../ui/Markdown'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { PersonalConvLastRun, PersonalConvMessage, PersonalConversation, PersonalEffective, PersonalPlanAvailability } from '../../../../shared/types'
import { useUi } from '../../ui'
import { Skeleton } from '../ui/EmptyState'
import { G } from '../plaza/glyphs'
import { AUTONOMY_LABEL } from './NewConversationDialog'
import { ACCESS_LABEL } from './ProjectsDialog'
import { ProjectContextPanel } from './ProjectContextPanel'
import { usePlans } from './PlanPanel'
import { ModelPicker } from './ModelPicker'
import { timeline } from '../../../../shared/timeline'
import { LearnPrompt } from './LearnPrompt'
import { MessageRow } from '../chat/MessageRow'
import { IntentBar, INTENTS } from './IntentBar'
import { Select } from '../ui/Select'
import { type Intent, resolveIntent } from '../../../../shared/intent'

const MAX_INPUT = 20000
const MODELS = [{ value: '', label: 'Modelo: predeterminado' }, { value: 'opus', label: 'Opus' }, { value: 'sonnet', label: 'Sonnet' }, { value: 'haiku', label: 'Haiku' }]
const intentKey = (id: string): string => `nexu.intent.${id}`
const STARTERS = ['Explícame cómo está organizado el proyecto', '¿Cuáles son los archivos más delicados y por qué?', 'Propón mejoras pequeñas que valgan la pena']

interface Props {
  conv: PersonalConversation
  eff: PersonalEffective | null
  onArchive: () => void
  onRemove: () => void
  /** Avisa a la lista de que cambió el contador/actividad de la conversación. */
  onChanged: () => void
  /** Cambia cuando pueden haber cambiado permisos o análisis (diálogo de carpetas, foco de la ventana). */
  rev: number
  onOpenProjects: () => void
  /** Archivos del mapa que, citados en una respuesta, se pueden pulsar. */
  files?: Map<string, string>
  onFile?: (rel: string) => void
  /** Pregunta preparada desde el mapa; `n` distingue dos pulsaciones iguales. */
  prefill?: { text: string; n: number } | null
}

const hhmm = (ts: number): string => new Date(ts).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })

/** Historial, caja de entrada y panel lateral plegable de una conversación personal. Todo el texto se pinta como texto plano. */
// Insignias del último turno: salen del registro real del motor, no de suposiciones. «Restringida» = se lanzó con `--restricted` (lo aplica el CLI; no es un sandbox del sistema).
const RUN_BADGE: Record<PersonalConvLastRun, { tone: string; text: string; hint: string }> = {
  ok: { tone: 'ok', text: 'Restringida', hint: 'El último turno se ejecutó con el modo restringido del CLI (no es un sandbox del sistema operativo).' },
  cancelled: { tone: 'warn', text: 'Cancelada', hint: 'El último turno se canceló.' },
  error: { tone: 'bad', text: 'Error en el último turno', hint: 'El último turno terminó con un error.' },
  unsupported: { tone: 'bad', text: 'Bloqueada', hint: 'El CLI instalado no admite el modo restringido: no se lanzó nada.' },
  interrupted: { tone: 'warn', text: 'Interrumpida', hint: 'El último turno no llegó a terminar (p. ej. se cerró la app).' }
}

export function ConversationPane({ conv, eff, onArchive, onRemove, onChanged, rev, onOpenProjects, files, onFile, prefill }: Props): ReactNode {
  const ui = useUi()
  const [msgs, setMsgs] = useState<PersonalConvMessage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [running, setRunning] = useState(false)
  const [lastRun, setLastRun] = useState<PersonalConvLastRun | null>(null)
  const [stream, setStream] = useState('')
  const [activity, setActivity] = useState('')
  const [draft, setDraft] = useState('')
  const [shown, setShown] = useState(60) // solo los últimos en pantalla: cada tecla redibuja esta lista
  const [side, setSide] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!prefill) return
    setDraft(prefill.text)
    box.current?.focus()
  }, [prefill])
  const [planTick, setPlanTick] = useState(0)
  // null = comprobando; 'error' = no se pudo saber (nunca se presenta como disponible)
  const [avail, setAvail] = useState<PersonalPlanAvailability | 'error' | null>(null)
  const [availTick, setAvailTick] = useState(0)
  const endRef = useRef<HTMLDivElement>(null)
  const archived = conv.state === 'archived'

  const add = useCallback((m: PersonalConvMessage) => setMsgs((cur) => (cur && !cur.some((x) => x.id === m.id) ? [...cur, m] : cur)), [])

  const load = useCallback(async (): Promise<void> => {
    try {
      const d = await window.api.call('personal:conv-get', conv.id)
      setMsgs(d?.messages ?? [])
      setRunning(d?.running === true)
      setLastRun(d?.lastRun ?? null)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [conv.id])

  const loadAvail = useCallback(async (): Promise<void> => {
    try {
      setAvail(await window.api.call('personal:plan-availability', conv.id))
    } catch {
      setAvail('error')
    }
  }, [conv.id])
  useEffect(() => {
    void loadAvail()
  }, [loadAvail, rev, availTick])
  // una exploración en curso termina sola: se vuelve a consultar hasta que cambie de estado
  const exploring = avail !== null && avail !== 'error' && avail.projects.some((p) => p.state === 'exploring')
  useEffect(() => {
    if (!exploring) return
    const t = setInterval(() => void loadAvail(), 1500)
    return () => clearInterval(t)
  }, [exploring, loadAvail])

  // al cambiar de conversación no se arrastra nada de la anterior
  useEffect(() => {
    setMsgs(null)
    setStream('')
    setActivity('')
    // el borrador no se vacía aquí: el panel se monta de nuevo por conversación y borraría el texto preparado
    setRunning(false)
    setLastRun(null)
    void load()
  }, [load])

  useEffect(() => {
    return window.api.onPersonalRun((e) => {
      if (e.convId !== conv.id) return
      if (e.type === 'state') {
        setRunning(e.running)
        if (!e.running) {
          setStream('')
          setActivity('')
          void load() // el motor ya registró cómo terminó el turno
          onChanged()
        }
      } else if (e.type === 'delta') setStream((s) => s + e.text)
      else if (e.type === 'activity') setActivity(e.tool)
      else if (e.type === 'message') {
        add(e.message)
        if (e.message.role === 'assistant') setStream('')
      }
    })
  }, [conv.id, add, onChanged, load])

  const { plans, card } = usePlans(conv.id, planTick + rev)
  // baja al final cuando llega algo nuevo; aprobar o ejecutar un plan no mueve la vista
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [msgs?.length, stream, plans.length])

  // lo que una respuesta nombra entre comillas invertidas y está en el mapa se puede pulsar
  useEffect(() => {
    for (const code of log.current?.querySelectorAll<HTMLElement>('.asst-msg.assistant code') ?? []) {
      const rel = files?.get(code.textContent ?? '')
      code.classList.toggle('asst-cite', !!rel)
      if (rel) Object.assign(code, { tabIndex: 0, title: `Ver ${rel} en el mapa` })
      else code.removeAttribute('tabindex')
    }
  }, [files, msgs, shown])
  const follow = (target: EventTarget): void => {
    const el = target as HTMLElement
    const rel = el.classList.contains('asst-cite') ? files?.get(el.textContent ?? '') : undefined
    if (rel) onFile?.(rel)
  }
  useEffect(() => {
    if (!side) return
    const esc = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') setSide(false)
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [side])

  // un valor ausente o desconocido es «Preguntar»: nunca «Editar»
  const [intent, setIntentState] = useState<Intent>(() => INTENTS.find((i) => i.id === localStorage.getItem(intentKey(conv.id)))?.id ?? 'ask')
  const setIntent = (v: Intent): void => {
    localStorage.setItem(intentKey(conv.id), v)
    setIntentState(v)
  }
  const resolved = resolveIntent(intent, draft.trim()).intent
  // La disponibilidad se decide en main (que la vuelve a validar al crear el plan); aquí solo se pinta.
  const info = avail !== 'error' ? avail : null
  const canPlan = info?.ok === true
  const planReason = avail === 'error' ? 'No se pudo comprobar si se puede planificar.' : avail === null ? 'Comprobando si se puede planificar…' : avail.reason
  const stale = !!info?.ok && info.projects.some((p) => p.state === 'ready' && p.stale)
  const writable = (eff?.folders ?? []).some((f) => f.access === 'write')
  const setWrite = async (projectId: number, on: boolean): Promise<void> => {
    const projects = conv.projects.map((p) => (p.projectId === projectId ? { ...p, access: on ? ('write' as const) : ('read' as const) } : p))
    if (await ui.run('personal:conv-update', conv.id, { projects })) {
      onChanged()
      setPlanTick((n) => n + 1) // «se puede aprobar» depende del permiso recién cambiado
    }
  }
  const blocked = resolved === 'plan' ? !canPlan : resolved === 'edit' && !!eff && !writable
  const send = async (): Promise<void> => {
    const text = draft.trim()
    if (!text || running || archived || blocked) return
    const r = await ui.run('nexu:send', conv.id, { text, intent })
    if (!r) return setAvailTick((n) => n + 1) // main lo rechazó: el estado que se veía ya no valía
    setDraft('')
    if (r.message) add(r.message)
    if (r.planId) setPlanTick((n) => n + 1)
    else setRunning(true)
    onChanged()
  }
  const cancel = (): void => void ui.run('personal:conv-cancel', conv.id)
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  // de qué datos salió la última respuesta y cuántas propuestas esperan revisión
  const [sources, setSources] = useState<string[]>([])
  const [pending, setPending] = useState(0)
  useEffect(() => {
    if (running) {
      setSources([])
      return
    }
    void ui.run('personal:context-last', conv.id).then((r) => setSources((r?.used ?? []).filter((u) => u.kind === 'operational').map((u) => u.label)))
    void ui.run('personal:pk-proposals', 'pending').then((p) => setPending(p?.length ?? 0))
  }, [conv.id, running, side, ui])
  const folderNames = eff?.folders.length ? eff.folders.map((f) => f.name).join(', ') : 'Sin carpetas'
  const [copied, setCopied] = useState<PersonalConvMessage['id'] | null>(null)
  const copy = async (id: PersonalConvMessage['id'], text: string): Promise<void> => {
    await navigator.clipboard.writeText(text)
    setCopied(id)
    setTimeout(() => setCopied(null), 1500)
  }
  const badge = running ? { tone: 'run', text: 'Turno en curso', hint: 'Se lanzó con el modo restringido del CLI.' } : lastRun ? RUN_BADGE[lastRun] : null

  return (
    <section className="asst-conv" aria-label={conv.title}>
      <div className="asst-thread chatpane">
        <header className="chat-head">
          <span className="ch-av ai" aria-hidden><G n="sparkle" size={15} /></span>
          <div className="ch-title">
            <h2 title={conv.title}>{conv.title}</h2>
            <small className="ch-sub">{folderNames} · {msgs?.length ?? conv.messageCount} mensajes</small>
          </div>
          {badge && <span className={`asst-badge ${badge.tone}`} role="status" title={badge.hint}>{badge.text}</span>}
          <button className="ch-sum" aria-haspopup="dialog" onClick={() => setSide(true)}><G n="bullets" size={13} /> Detalles{pending ? <span className="asst-count" title="Propuestas de aprendizaje por revisar" aria-hidden> {pending}</span> : null}</button>
        </header>

        <div className="asst-msgs msgs" role="log" aria-live="polite" aria-label="Mensajes" ref={log} onClick={(e) => follow(e.target)} onKeyDown={(e) => e.key === 'Enter' && follow(e.target)}>
          {failed ? (
            <div className="asst-error" role="alert">
              <p>No se pudo cargar el historial.</p>
              <button className="btn sm" onClick={() => void load()}>Reintentar</button>
            </div>
          ) : !msgs ? (
            <Skeleton label="Cargando mensajes" rows={3} />
          ) : msgs.length === 0 && !plans.length && !running ? (
            <div className="asst-welcome">
              <span className="asst-orb" aria-hidden="true" />
              <h3>Aún no hay mensajes</h3>
              <p className="asst-hint">«Preguntar» solo lee. «Editar» cambia archivos de las carpetas con escritura, sin ejecutar código. «Planificar» prepara un plan que tú apruebas.</p>
              {!archived && STARTERS.map((s) => (
                <button key={s} type="button" onClick={() => { setDraft(s); box.current?.focus() }}>{s}</button>
              ))}
            </div>
          ) : (
            [
              msgs.length > shown && (
                <button key="mas" className="btn sm ghost" onClick={() => setShown((n) => n + 60)}>
                  Mostrar anteriores ({msgs.length - shown})
                </button>
              ),
              ...timeline(msgs, plans, Math.max(0, msgs.length - shown)).map((item) => {
                if (item.type === 'plan') return card(item.plan)
                const m = item.message
                return (
                  <MessageRow key={m.id} role={m.role} who={m.role === 'user' ? 'Tú' : m.role === 'assistant' ? 'Asistente' : 'Sistema'} ts={m.ts} mode={m.mode} className="asst-msg" copy={m.text}>
                    {m.role === 'assistant' ? <Markdown text={m.text} /> : <p>{m.text}</p>}
                  </MessageRow>
                )
              })
            ]
          )}
          {running && (
            <MessageRow role="assistant" who="Asistente" status={activity ? `usando ${activity}…` : stream ? 'escribiendo…' : 'pensando…'} className="asst-msg" live>
              {stream ? <Markdown text={stream} /> : <span className="asst-typing" aria-hidden="true"><i /><i /><i /></span>}
            </MessageRow>
          )}
          {sources.length ? (
          <p className="asst-sources" role="note"><b>Datos consultados:</b> {sources.join(' · ')}</p>
        ) : null}
          <div ref={endRef} />
        </div>

        <footer className="asst-foot">
          <LearnPrompt convId={conv.id} tick={`${msgs?.length} ${running} ${side}`} onResolved={() => void ui.run('personal:pk-proposals', 'pending').then((x) => setPending(x?.length ?? 0))} />
          {archived ? (
            <p className="asst-hint">Conversación archivada: restáurala para seguir escribiendo.</p>
          ) : (
            <>
              <div className={`composer cbox asst-composer${running ? ' working' : ''}`}>
                <IntentBar value={intent} onChange={setIntent} disabled={running} text={draft} />
                <div className="cmain">
                  <textarea
                    ref={box}
                    value={draft}
                    rows={1}
                    maxLength={MAX_INPUT}
                    placeholder={INTENTS.find((i) => i.id === intent)!.placeholder}
                    aria-label="Mensaje"
                    disabled={running}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onKey}
                  />
                </div>
                <div className="cmeta cmeta-v2">
                  <span className="cmeta-k"><kbd>↵</kbd> Enter para enviar</span>
                  <div className="asst-send">
                    <ModelPicker provider="claude" disabled={running} value={conv.model} onModel={(v) => void ui.run('personal:conv-update', conv.id, { model: v }).then(onChanged)} models={MODELS.some((m) => m.value === conv.model) ? MODELS : [...MODELS, { value: conv.model, label: conv.model }]} fixedReason="Las conversaciones del asistente funcionan con Claude. Para Copilot o Gemini usa el chat de una tarea." />
                    <button type="button" className={`btn primary send${running ? ' stop' : ''}`} disabled={!running && (!draft.trim() || blocked)} aria-describedby={blocked ? 'asst-plan-why' : undefined} onClick={() => (running ? cancel() : void send())}>
                      {running ? 'Detener' : <><G n="send" size={14} stroke={2.2} /> Enviar</>}
                    </button>
                  </div>
                </div>
              </div>
              {!running && blocked && (
                <p className="asst-plan-why" id="asst-plan-why" role="status">
                  <span>{resolved === 'edit' ? 'Editar no está disponible: falta permiso de escritura sobre una carpeta (no es el modo). Actívalo en Detalles.' : `Planificar no está disponible. ${planReason}`}</span>
                  {resolved === 'edit' ? (
                    <button className="btn sm" onClick={() => setSide(true)}>Abrir Detalles</button>
                  ) : avail === 'error' ? (
                    <button className="btn sm" onClick={() => void loadAvail()}>Reintentar</button>
                  ) : info && info.projects.length > 0 && !info.projects.every((p) => p.state === 'exploring') ? (
                    <button className="btn sm" onClick={onOpenProjects}>Abrir carpetas autorizadas</button>
                  ) : null}
                </p>
              )}
              {!running && resolved === 'plan' && stale && <p className="asst-plan-why">Los archivos cambiaron desde el último análisis: conviene actualizarlo antes de planificar.</p>}
            </>
          )}
        </footer>
      </div>

      {side && createPortal(
        <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && setSide(false)}>
        <div className="dialog asst-dialog" role="dialog" aria-modal="true" aria-label="Detalles de la conversación">
        <h2>Detalles</h2>
        <p className="asst-hint">{conv.title}</p>
        <aside className="asst-side" aria-label="Detalles de la conversación">
          {conv.goal && <p className="asst-goal">{conv.goal}</p>}
          <dl className="asst-facts">
            <dt>Autonomía</dt>
            <dd>{AUTONOMY_LABEL[conv.autonomy]}</dd>
            <dt>Mensajes</dt>
            <dd>{msgs?.length ?? conv.messageCount}</dd>
            <dt>Carpetas</dt>
            <dd>
              {!eff ? (
                'Calculando…'
              ) : eff.folders.length === 0 && eff.skipped.length === 0 ? (
                'Sin carpetas: solo conversación.'
              ) : (
                <ul className="asst-eff">
                  {eff.folders.map((f) => (
                    <li key={f.projectId} title={f.path}>
                      {f.name} <em>{ACCESS_LABEL[f.access]}</em>
                      {f.globalAccess === 'write' ? (
                        <label className="asst-allow">
                          <input type="checkbox" checked={f.requestedAccess === 'write'} disabled={archived || running} onChange={(e) => void setWrite(f.projectId, e.target.checked)} />
                          <span>Permitir aplicar planes</span>
                        </label>
                      ) : (
                        <small className="asst-allow-no">No admite cambios (se configura en «Carpetas autorizadas»).</small>
                      )}
                    </li>
                  ))}
                  {eff.skipped.map((s) => (
                    <li key={s.projectId} className="skipped">
                      {s.name} <em>omitida: {s.reason}</em>
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </dl>
          <section className="asst-can" aria-label="Qué puede hacer aquí">
            <h3>Qué puede hacer aquí</h3>
            <dl>
              <dt>Leer y comprender</dt>
              <dd>{eff && eff.folders.length === 0 ? 'Sin carpetas: solo conversación.' : 'Consulta los archivos autorizados y el conocimiento del proyecto. Al chatear no modifica nada.'}</dd>
              <dt>Planificar cambios</dt>
              <dd>{canPlan ? 'Disponible: propone cambios, archivos afectados, riesgos y verificaciones.' : `No disponible ahora: ${planReason}`}</dd>
              <dt>Ejecutar con tu autorización</dt>
              <dd>{writable ? 'Permitido: cada plan que apruebes se ejecuta en una copia aislada; revisas las diferencias y tú decides si aplicarlas. Sin commits ni staging.' : 'No permitido en esta conversación: ningún plan puede aprobarse.'}</dd>
            </dl>
          </section>
          <ProjectContextPanel convId={conv.id} eff={eff} draft={draft} busy={running} onSelected={() => setAvailTick((n) => n + 1)} />
          <div className="asst-actions">
            <button className="btn sm" onClick={() => { setSide(false); onArchive() }}>{archived ? 'Restaurar' : 'Archivar'}</button>
            <button className="btn sm danger" onClick={() => { setSide(false); onRemove() }}>Eliminar</button>
          </div>
        </aside>
        </div>
        </div>,
        document.body
      )}
    </section>
  )
}
