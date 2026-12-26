import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { Activity, Provider, SkillInfo } from '../../../../shared/types'
import { findTask, taskMs, useDB } from '../../store'
import { useUi } from '../../ui'
import { fmtDur } from '../../utils'
import { setLayout } from '../../layout'
import { showSettingsTab } from '../settings/SettingsView'
import { G } from '../plaza/glyphs'

const PROVIDERS: Array<{ id: Provider; label: string }> = [
  { id: 'claude', label: 'Claude' },
  { id: 'copilot', label: 'Copilot' },
  { id: 'gemini', label: 'Gemini' }
]
const SEGS = 5

const lines = (s: string | null): number => (s ? s.split('\n').length : 0)
const k = (n: number): string => (n >= 1000 ? `${Math.round(n / 1000)} k` : String(n))
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** Semicírculo de 0 a 100 con el valor dentro: acento, ámbar desde 70 y rojo desde 90. */
function Half({ label, pct, sub, tone }: { label: string; pct: number | null; sub: string; tone?: 'warm' }): ReactNode {
  const v = pct == null ? 0 : Math.max(0, Math.min(100, pct))
  const lvl = v >= 90 ? ' bad' : v >= 70 || tone === 'warm' ? ' warn' : ''
  return (
    <div className={`cs2-gauge${lvl}`} role="progressbar" aria-label={label} aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      <span className="lbl">{label}</span>
      <div className="arc">
        <svg viewBox="0 0 100 56" aria-hidden="true">
          <path d="M8 50 A42 42 0 0 1 92 50" pathLength={100} className="tr" />
          {pct != null && v > 0.5 && <path d="M8 50 A42 42 0 0 1 92 50" pathLength={100} className="fl" style={{ strokeDasharray: `${v} 100` }} />}
        </svg>
        <b>{pct == null ? '—' : <>{Math.round(v)}<small> %</small></>}</b>
      </div>
      <small className="sub">{sub}</small>
    </div>
  )
}

/** Barra segmentada del diff: cuadros verdes (añadido), rojos (quitado) y vacíos según el tamaño relativo. */
function Segs({ add, del, max }: { add: number; del: number; max: number }): ReactNode {
  const filled = Math.max(1, Math.ceil((SEGS * (add + del)) / max))
  const green = add + del ? Math.round((filled * add) / (add + del)) : 0
  return (
    <span className="segs" aria-hidden="true">
      {Array.from({ length: SEGS }, (_, i) => (
        <i key={i} className={i < green ? 'a' : i < filled ? 'd' : ''} />
      ))}
    </span>
  )
}

/**
 * Columna fija del chat en la V2 (bento): agente y su estado, contexto y ventana de 5 h,
 * archivos tocados, la tarea y las skills. Los pasos de cada respuesta van en el propio chat.
 */
export function ChatSideV2({ convId, onPrompt }: { convId: string; onPrompt: (text: string) => void }): ReactNode {
  const db = useDB()
  const ui = useUi()
  const [skills, setSkills] = useState<SkillInfo[] | null>(null)
  const chat = db.chats[convId]
  const taskId = chat?.taskId ?? ''
  const task = findTask(db, taskId)
  const activity: Activity[] = chat?.activity ?? []
  const provider: Provider = chat?.provider ?? 'claude'
  const running = !!chat?.running
  const now = useMemo(() => activity.find((a) => a.status === 'running'), [activity])

  // la lista de skills instaladas no cambia durante la conversación: se pide una vez
  useEffect(() => {
    let alive = true
    window.api
      .call('skills:list')
      .then((l) => alive && setSkills(l.filter((s) => s.installed)))
      .catch(() => alive && setSkills([]))
    return () => {
      alive = false
    }
  }, [])

  // por archivo: líneas añadidas/quitadas según los fragmentos que reporta la herramienta de edición
  const files = useMemo(() => {
    const m = new Map<string, { add: number; del: number }>()
    for (const a of activity) {
      if (a.kind !== 'edit' || a.status === 'error') continue
      const f = m.get(a.target) ?? { add: 0, del: 0 }
      for (const h of a.hunks ?? []) {
        f.add += lines(h.new)
        f.del += lines(h.old)
      }
      m.set(a.target, f)
    }
    return [...m.entries()]
  }, [activity])
  const max = Math.max(1, ...files.map(([, f]) => f.add + f.del))
  const tot = files.reduce((a, [, f]) => ({ add: a.add + f.add, del: a.del + f.del }), { add: 0, del: 0 })

  // cuánto tardó la última respuesta: del último mensaje tuyo a la respuesta que le siguió
  const msgs = chat?.messages ?? []
  let took = 0
  for (let i = msgs.length - 1; i > 0; i--) {
    if (msgs[i].role !== 'assistant') continue
    const q = msgs.slice(0, i).reverse().find((m) => m.role === 'user')
    if (q && q.ts && msgs[i].ts) took = msgs[i].ts - q.ts
    break
  }

  const u = chat?.usage
  const ctx = u?.contextWindow ? (u.contextTokens / u.contextWindow) * 100 : null
  const fh = db.limits?.fiveHour
  const resets = fh ? new Date(fh.resetsAt * 1000) : null
  const fhSub = !fh || !resets ? 'sin datos' : resets.getTime() <= Date.now() ? 'ya se renovó' : `se renueva a las ${resets.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`
  const model = cap((u?.model || chat?.model || '').replace(/^claude-/, '').replace(/-\d.*$/, '')) || 'Modelo por defecto'
  const ask = chat?.mode ? chat.mode === 'ask' : db.settings.commandPolicy !== 'all'
  const modeLabel = chat?.mode === 'plan' ? 'planificar' : ask ? 'preguntar' : 'editar'
  const locked = running || !!chat?.sessionId || chat?.kind === 'design'
  const provLabel = PROVIDERS.find((p) => p.id === provider)?.label ?? 'Claude'
  const est = task?.estimateMin ? fmtDur(task.estimateMin * 60000) : ''
  const rm = task?.rmIssue ? (task.rmIssue.match(/\d+/) ?? [task.rmIssue])[0] : ''

  return (
    <aside className="cs2" aria-label="Agente, consumo y archivos">
      <section className={`cs2-agent${running ? ' on' : ''}`}>
        <div className="who">
          <span className="av" aria-hidden="true">
            {provLabel.charAt(0)}
          </span>
          <div className="grow">
            <b>{provLabel}</b>
            <small title={`${model} · modo ${modeLabel}`}>
              {model} · modo {modeLabel}
            </small>
          </div>
          {!locked && (
            <div className="swap" role="radiogroup" aria-label="Proveedor" title="Con qué se ejecuta esta conversación">
              {PROVIDERS.map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={provider === p.id} className={provider === p.id ? 'on' : ''} onClick={() => provider !== p.id && void ui.run('chat:config', convId, { provider: p.id })}>
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="state" aria-live="polite">
          <b>{running ? 'Trabajando' : 'Listo'}</b>
          <small>
            {running ? (now ? `${now.label} ${now.target.split(/[\\/]/).pop()}` : 'pensando…') : took > 0 ? `Respondió en ${took < 60000 ? `${Math.max(1, Math.round(took / 1000))} s` : fmtDur(took)}` : 'Esperando tu mensaje'}
          </small>
        </div>
        <div className="foot">
          {/* respondiendo: barras de ecualizador, «Detener» y «Ver terminal» con texto; en reposo, puntos y solo el icono */}
          {running ? (
            <span className="eq" aria-hidden="true">
              <i /><i /><i /><i /><i /><i />
            </span>
          ) : (
            <span className="dots" aria-hidden="true">
              <i /><i /><i /><i /><i /><i />
            </span>
          )}
          <span className="grow" />
          {running && (
            <button type="button" className="tb stop" onClick={() => void ui.run('chat:cancel', convId)} title="Detener la respuesta">
              <G n="stop" size={12} /> Detener
            </button>
          )}
          <button type="button" className="tb" disabled={!taskId} onClick={() => taskId && ui.openTerminal(taskId, chat?.sessionId ?? undefined)} title="Ver la conversación en una terminal" aria-label="Ver terminal">
            <G n="terminal" size={14} />
            {running && ' Ver terminal'}
          </button>
        </div>
      </section>

      <div className="cs2-pair">
        <section className="cs2-card">
          <Half label="Contexto" pct={ctx} sub={u?.contextWindow ? `quedan ${k(Math.max(0, u.contextWindow - u.contextTokens))} tokens` : 'tras la primera respuesta'} />
        </section>
        <section className="cs2-card">
          <Half label="Ventana 5 h" pct={fh ? fh.utilization * 100 : null} sub={fhSub} tone="warm" />
        </section>
      </div>

      <section className="cs2-card cs2-files">
        <header>
          <b>Archivos tocados</b>
          {files.length > 0 && (
            <button type="button" className="link" onClick={() => ui.showDiff(files[files.length - 1][0])}>
              Ver diff
            </button>
          )}
        </header>
        {files.length ? (
          <>
            <ul>
              {files.map(([f, s]) => (
                <li key={f} title={`${f}\n+${s.add} −${s.del} · clic para ver qué cambió`} onClick={() => ui.showDiff(f)}>
                  <code className="grow">{f.split(/[\\/]/).slice(-3).join('/')}</code>
                  <button
                    type="button"
                    className="icon"
                    title="Ver el archivo completo"
                    aria-label="Ver el archivo completo"
                    onClick={(e) => {
                      e.stopPropagation()
                      ui.openFile(f)
                    }}
                  >
                    <G n="code" size={12} />
                  </button>
                  <Segs add={s.add} del={s.del} max={max} />
                </li>
              ))}
            </ul>
            <footer>
              <span>
                <em className="a">+{tot.add}</em> <em className="d">−{tot.del}</em> · {files.length} {files.length === 1 ? 'archivo' : 'archivos'}
              </span>
              <button type="button" className="btn sm primary" disabled={running} onClick={() => onPrompt('Escribe un mensaje de commit (convencional, en español) para los cambios de esta conversación.')}>
                Escribir commit
              </button>
            </footer>
          </>
        ) : (
          <p className="meta">Nada modificado todavía.</p>
        )}
      </section>

      {task && (
        <section className="cs2-card cs2-task">
          <header>
            <b>Tarea</b>
            <button type="button" className="link" onClick={() => ui.viewTask(task.id)}>
              Ver
            </button>
          </header>
          <p className="row">
            <G n="hours" size={13} />
            <b>{fmtDur(taskMs(db, task.id, Date.now()))}</b>
            <span>en esta tarea</span>
          </p>
          {(rm || est) && (
            <p className="row">
              <G n="redmine" size={13} />
              {rm ? (
                <>
                  <span>Redmine</span> <b>#{rm}</b>
                </>
              ) : (
                <span>Sin Redmine</span>
              )}
              {est && <span>· estimada {est}</span>}
            </p>
          )}
        </section>
      )}

      <section className="cs2-card cs2-skills">
        <header>
          <b>Skills</b>
          <button type="button" className="link" onClick={() => (showSettingsTab('skills'), ui.go('settings'))}>
            Todas
          </button>
        </header>
        {skills == null ? (
          <p className="meta">Cargando…</p>
        ) : skills.length ? (
          <div className="chips">
            {skills.slice(0, 6).map((s, i) => (
              <button key={s.name} type="button" className={`chip c${i % 4}`} title={s.description} disabled={running} onClick={() => onPrompt(`/${s.name} `)}>
                <i aria-hidden="true" />
                {s.name}
              </button>
            ))}
          </div>
        ) : (
          <p className="meta">Ninguna instalada. Escribe / en el chat o instálalas desde «Todas».</p>
        )}
      </section>

      <div className="cs2-links">
        <button type="button" className="link" onClick={() => setLayout({ sideOpen: false })}>
          Ocultar columna
        </button>
        <button type="button" className="link" onClick={() => ui.go('usage')}>
          Consumo detallado
        </button>
      </div>
    </aside>
  )
}
