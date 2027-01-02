import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalConvMessage } from '../../../../shared/types'
import { useDB } from '../../store'
import { useUi } from '../../ui'
import { Markdown } from '../ui/Markdown'
import { NetBrain, useBrainInfo } from './HomeNexu'

const QUICK = 'Chat rápido'
const SUGGEST = ['Resume mi día', '¿Qué tareas priorizo?', 'Novedades que me afectan']

/** Chat directo con el asistente desde el Inicio. Reutiliza una conversación «Chat rápido»; el trabajo pesado sigue en la vista del asistente. */
export function HomeAssistant({ cls = '', hero = false }: { cls?: string; hero?: boolean }): ReactNode {
  const ui = useUi()
  const enabled = useDB().settings.personalAi === true
  const [convId, setConvId] = useState<string | null>(null)
  const [msgs, setMsgs] = useState<PersonalConvMessage[]>([])
  const [stream, setStream] = useState('')
  const [running, setRunning] = useState(false)
  const [draft, setDraft] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const info = useBrainInfo(hero && enabled)

  // recupera la conversación rápida si ya existe (sin crearla hasta el primer mensaje)
  useEffect(() => {
    if (!enabled) return
    let off = false
    void (async () => {
      try {
        const list = await window.api.call('personal:convs', { state: 'active' })
        const c = list.find((x) => x.title === QUICK)
        if (!c || off) return
        const d = await window.api.call('personal:conv-get', c.id)
        if (!d || off) return
        setConvId(c.id)
        setMsgs(d.messages.slice(-12))
        setRunning(d.running)
      } catch { /* sin historial: se empieza de cero */ }
    })()
    return () => { off = true }
  }, [enabled])

  useEffect(() => {
    if (!convId) return
    return window.api.onPersonalRun((e) => {
      if (e.convId !== convId) return
      if (e.type === 'state') {
        setRunning(e.running)
        if (!e.running) setStream('')
      } else if (e.type === 'delta') setStream((s) => s + e.text)
      else if (e.type === 'message') {
        setMsgs((m) => (m.some((x) => x.id === e.message.id) ? m : [...m, e.message].slice(-12)))
        if (e.message.role === 'assistant') setStream('')
      }
    })
  }, [convId])

  // solo se desplaza el propio registro: nunca la página de Inicio
  useEffect(() => {
    const log = endRef.current?.parentElement
    if (log) log.scrollTop = log.scrollHeight
  }, [msgs.length, stream])

  const send = useCallback(async (given?: string): Promise<void> => {
    const text = (given ?? draft).trim()
    if (!text || running) return
    let id = convId
    if (!id) {
      const c = await ui.run('personal:conv-create', { title: QUICK })
      if (!c) return
      id = c.id
      setConvId(id)
    }
    const saved = await ui.run('personal:conv-send', id, text)
    if (saved) {
      setDraft('')
      setMsgs((m) => [...m, saved].slice(-12))
      setRunning(true)
    }
  }, [draft, running, convId, ui])

  if (!enabled && !hero)
    return (
      <section className={`hv2-card hv2-asst ${cls}`}>
        <header className="hv2-ahead">
          <span className="hv2-orb" aria-hidden="true"><i /></span>
          <div className="hv2-atitle"><b>Asistente</b><small>Desactivado</small></div>
        </header>
        <p className="hv2-empty">El asistente personal está desactivado.</p>
        <button className="hv2-pill" onClick={() => ui.go('settings')}>Abrir ajustes</button>
      </section>
    )

  const shown = msgs.filter((m) => m.role !== 'system')
  if (hero) {
    return (
      <section className={`hv2-card nx-ask${shown.length || stream || running ? ' has-log' : ''}`} aria-label="Asistente">
        <NetBrain />
        <div className="nx-ask-main">
          <div className="nx-ask-top">
            <span className={`nx-pill${enabled ? '' : ' off'}`}>{!enabled ? 'Desactivado' : running ? 'Pensando…' : 'Nexu AI disponible'}</span>
            {info ? <span>{info}</span> : null}
            {enabled ? <button type="button" className="hv2-pill ghost" onClick={() => ui.go('assistant')}>Abrir completo</button> : null}
          </div>
          <h2>¿En qué trabajamos hoy?</h2>
          {!enabled ? (
            <button type="button" className="btn primary" style={{ justifySelf: 'start' }} onClick={() => ui.go('settings')}>Activar el asistente →</button>
          ) : (
            <>
              {shown.length || stream || running ? (
                <div className="hv2-alog" role="log" aria-live="polite">
                  {shown.map((m) => (
                    <div key={m.id} className={`hv2-am ${m.role}`}>{m.role === 'assistant' ? <Markdown text={m.text} /> : m.text}</div>
                  ))}
                  {stream && <div className="hv2-am assistant"><Markdown text={stream} /></div>}
                  {running && !stream && <div className="hv2-am assistant hv2-dots" aria-label="Pensando"><i /><i /><i /></div>}
                  <div ref={endRef} />
                </div>
              ) : null}
              <form className="hv2-ain" onSubmit={(e) => { e.preventDefault(); void send() }}>
                <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Pregunta, pide un resumen o una tarea…" aria-label="Mensaje para el asistente" />
                <button className="hv2-send" type="submit" disabled={running || !draft.trim()} aria-label="Enviar">➤</button>
              </form>
              <div className="hv2-chips">
                {SUGGEST.map((q) => (
                  <button key={q} type="button" onClick={() => void send(q)} disabled={running}>{q}</button>
                ))}
              </div>
            </>
          )}
        </div>
      </section>
    )
  }
  return (
    <section className={`hv2-card hv2-asst ${cls}`}>
      <header className="hv2-ahead">
        <span className={`hv2-orb${running ? ' busy' : ''}`} aria-hidden="true"><i /></span>
        <div className="hv2-atitle">
          <b>Asistente</b>
          <small>{running ? 'Pensando…' : 'Listo para ayudarte'}</small>
        </div>
        <button className="hv2-pill ghost" onClick={() => ui.go('assistant')}>Abrir completo</button>
      </header>
      <div className="hv2-alog" role="log" aria-live="polite">
        {shown.length === 0 && !stream && (
          <div className="hv2-awelcome">
            <p>¿En qué trabajamos hoy?</p>
            <div className="hv2-chips">
              {SUGGEST.map((q) => (
                <button key={q} type="button" onClick={() => void send(q)} disabled={running}>{q}</button>
              ))}
            </div>
          </div>
        )}
        {shown.map((m) => (
          <div key={m.id} className={`hv2-am ${m.role}`}>
            {m.role === 'assistant' ? <Markdown text={m.text} /> : m.text}
          </div>
        ))}
        {stream && <div className="hv2-am assistant"><Markdown text={stream} /></div>}
        {running && !stream && <div className="hv2-am assistant hv2-dots" aria-label="Pensando"><i /><i /><i /></div>}
        <div ref={endRef} />
      </div>
      <form className="hv2-ain" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Pregunta, pide un resumen o una tarea…"
          aria-label="Mensaje para el asistente"
        />
        <button className="hv2-send" type="submit" disabled={running || !draft.trim()} aria-label="Enviar">➤</button>
      </form>
    </section>
  )
}
