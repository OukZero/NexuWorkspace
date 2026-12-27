import { useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { workFolder } from '../../../../shared/util'
import { activeEntry, findTask, msToday, taskMs, useDB, useNow } from '../../store'
import { useUi } from '../../ui'
import { useAppearance } from '../../theme'
import { dayKey, fmtDur, isWorkTask } from '../../utils'
import { G } from '../plaza/glyphs'
import { Select } from '../ui/Select'
import { DayTimeline } from '../hours/DayTimeline'
import { eventsOfDay, useCalendar } from '../../calendar'
import { FOCUS_KEY } from './Panel'

const H = 3600000
const DAY = 86400000
const hh = (ms: number): string => (Math.round((ms / H) * 10) / 10).toString().replace('.', ',')
const hm = (ts: number): string => new Date(ts).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hour12: false })
const mins = (ms: number): string => (ms < H ? `${Math.round(ms / 60000)} min` : `${hh(ms)} h`)

/** Anillo de progreso; se dibuja lleno desde cero una sola vez al montar (animación en CSS). */
function Ring({ size, stroke, p, cls }: { size: number; stroke: number; p: number; cls?: string }): ReactNode {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <svg className={`hv2-ringsvg ${cls ?? ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <defs>
        {/* degradado del acento (lo usa el tema Aurora; el resto de temas siguen con trazo liso) */}
        <linearGradient id="hv2-rg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--accent)' }} />
          <stop offset=".6" style={{ stopColor: 'var(--accent2)' }} />
          <stop offset="1" style={{ stopColor: 'var(--accent3)' }} />
        </linearGradient>
      </defs>
      <circle className="trk" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
      {p > 0.005 && <circle className="val" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - c * Math.min(Math.max(p, 0), 1)} style={{ ['--full' as string]: c }} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
  )
}

/** Medidor semicircular para el uso de la IA (vista mosaico). */
function Gauge({ p, label, warn }: { p: number | null; label: string; warn?: boolean }): ReactNode {
  const v = Math.min(Math.max(p ?? 0, 0), 100)
  return (
    <div className="hv2-gauge">
      <svg viewBox="0 0 120 66" aria-hidden>
        <path className="trk" d="M10 60a50 50 0 0 1 100 0" fill="none" strokeWidth="10" strokeLinecap="round" />
        {v > 0.5 && <path className={`val${warn ? ' warn' : ''}`} d="M10 60a50 50 0 0 1 100 0" fill="none" strokeWidth="10" strokeLinecap="round" strokeDasharray="157" strokeDashoffset={157 - 1.57 * v} style={{ ['--full' as string]: 157 }} />}
      </svg>
      <b>{p == null ? '—' : `${Math.round(v)} %`}</b>
      <span>{label}</span>
    </div>
  )
}

/** Inicio V2 en tres vistas (foco, mosaico, agenda) elegibles en Personalización. Los datos se calculan una vez. */
export function HomeV2(): ReactNode {
  const db = useDB()
  const ui = useUi()
  const { homeLayout: layout, tileColor } = useAppearance()
  const now = useNow(1000)
  const [title, setTitle] = useState('')
  const cal = useCalendar()
  const [pinned, setPinned] = useState<string>(() => {
    try {
      return localStorage.getItem(FOCUS_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const pickFocus = (id: string): void => {
    setPinned(id)
    try {
      if (id) localStorage.setItem(FOCUS_KEY, id)
      else localStorage.removeItem(FOCUS_KEY)
    } catch {
      /* sin almacenamiento: dura lo que la pantalla */
    }
  }

  const work = db.tasks.filter(isWorkTask)
  const run = activeEntry(db)
  const pinnedTask = pinned ? work.find((t) => t.id === pinned && t.status !== 'done') : undefined
  const focus = pinnedTask ?? findTask(db, run?.taskId ?? db.paused) ?? work.find((t) => t.status === 'doing') ?? work.find((t) => t.status === 'today')
  const running = !!run && run.taskId === focus?.id
  const paused = !!focus && db.paused === focus.id
  const todayKey = dayKey(new Date())
  const dayStart = new Date().setHours(0, 0, 0, 0)
  const todays = work.filter((t) => t.status === 'today' || t.status === 'doing' || (t.status === 'done' && t.doneAt && dayKey(new Date(t.doneAt)) === todayKey))
  const nextUp = work.filter((t) => t.status === 'next').slice(0, 5)
  const todayEntries = db.entries.filter((e) => e.start < dayStart + DAY && (e.end ?? now) > dayStart)
  const meetings = eventsOfDay(cal.events, todayKey).timed
  const nextMeeting = meetings.find((m) => m.start > now)
  const focusOptions = [
    { value: '', label: 'Automática' },
    ...work.filter((t) => t.status !== 'done').map((t) => ({ value: t.id, label: workFolder(t, db.groups) ? t.title : `${t.title} · sin carpeta` }))
  ]
  const doneN = todays.filter((t) => t.status === 'done').length
  const pending = todays.length - doneN
  const list = [...todays.filter((t) => t.status !== 'done'), ...todays.filter((t) => t.status === 'done')]

  const targetH = db.settings.targetHours || 8
  const target = targetH * H
  const ms = msToday(db, now)
  const missing = Math.max(target - ms, 0)
  const week = useMemo(() => {
    const monday = new Date()
    monday.setHours(0, 0, 0, 0)
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
    const days = Array.from({ length: 7 }, (_, i) => {
      const s = new Date(monday)
      s.setDate(s.getDate() + i)
      return { start: s.getTime(), key: dayKey(s), ms: 0 }
    })
    for (const e of db.entries) {
      const end = e.end || now
      for (const d of days) {
        const a = Math.max(e.start, d.start)
        const b = Math.min(end, d.start + DAY)
        if (b > a) d.ms += b - a
      }
    }
    return days
  }, [db.entries, now])
  const weekMs = week.reduce((a, d) => a + d.ms, 0)
  // Escala por el día más largo (mínimo 1 h) para que las barras se lean aunque la jornada vaya corta.
  const weekMax = Math.max(H, ...week.map((d) => d.ms))

  // Tiempo del foco: la sesión en curso (o lo de hoy si está parada), no el total histórico de la tarea.
  const focusToday = focus ? todayEntries.filter((e) => e.taskId === focus.id).reduce((a, e) => a + Math.min(e.end ?? now, dayStart + DAY) - Math.max(e.start, dayStart), 0) : 0
  const session = running && run ? now - run.start : 0
  const bigMs = running ? session : focusToday
  const bigLabel = running ? `esta sesión · ${mins(focusToday)} hoy` : focusToday > 0 ? 'hoy en esta tarea' : 'sin tiempo hoy'
  const est = (focus?.estimateMin ?? 0) * 60000
  const total = focus ? taskMs(db, focus.id, now) : 0
  const ringP = est > 0 ? total / est : ms / target
  const ringLabel = est > 0 ? (total > est ? `${mins(total - est)} sobre lo estimado` : `de ${mins(est)} estimadas`) : 'de la jornada'
  const over = est > 0 && total > est
  const segs = Math.min(Math.max(Math.round((est || 2 * H) / (15 * 60000)), 4), 16)
  const segFill = (focusToday / (est || 2 * H)) * segs

  const limits = [
    ['5 horas', db.limits?.fiveHour],
    ['Semana', db.limits?.sevenDay]
  ] as const
  const pct = (w: { utilization?: number } | undefined): number | null => (w ? Math.round((w.utilization ?? 0) * 100) : null)

  const add = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== 'Enter' || !title.trim()) return
    void ui.run('task:save', { title: title.trim(), status: 'today' })
    setTitle('')
  }
  const toggleDone = (id: string, done: boolean): void => void ui.run('task:save', { id, status: done ? 'today' : 'done' })
  const start = (id: string): void => void ui.run('timer:start', id)
  const toggleTimer = (): void => {
    if (!focus) return
    void (running ? ui.run('timer:pause') : paused ? ui.run('timer:resume') : ui.run('timer:start', focus.id))
  }

  /* ---------- Piezas compartidas por las tres vistas ---------- */
  const chip = <span className={`hv2-chip a${running ? ' live' : ''}`}>{running ? 'En foco' : paused ? 'En pausa' : focus ? 'Siguiente' : 'Sin tarea'}</span>
  const pick = <Select className="hv2-pick" value={pinned} options={focusOptions} onChange={pickFocus} ariaLabel="Elegir tarea en foco" title="Elegir la tarea en foco" searchable menuMinWidth={320} />
  const focusName = <h2 className="hv2-fname">{focus ? focus.title : 'Añade una tarea para empezar'}</h2>
  const actions = focus && (
    <div className="hv2-acts">
      <button className="btn primary hv2-cta" onClick={toggleTimer}>
        <G n={running ? 'pause' : 'play'} size={13} /> {running ? 'Pausar' : paused ? 'Reanudar' : 'Iniciar'}
      </button>
      <button className="btn" onClick={() => ui.openChat(focus.id)}>
        <G n="chat" size={14} /> Abrir chat
      </button>
      {workFolder(focus, db.groups) && (
        <button className="btn" title="Abrir la carpeta en VS Code" onClick={() => void ui.run('vscode:open', workFolder(focus, db.groups))}>Código</button>
      )}
      {(running || paused) && (
        <button className="btn" title="Detener el timer" onClick={() => void ui.run('timer:stop')}>Detener</button>
      )}
      <button className="btn" title="Marcar como hecha" onClick={() => toggleDone(focus.id, false)}>Hecha</button>
    </div>
  )

  const tasksCard = (cls = ''): ReactNode => (
    <section className={`hv2-card ${cls}`}>
      <h4>
        Tareas de hoy <span className="hv2-count">{doneN} de {todays.length}</span>
      </h4>
      {list.length === 0 && <p className="hv2-empty">Nada para hoy. Escribe abajo y pulsa Enter.</p>}
      {list.map((t) => {
        const done = t.status === 'done'
        return (
          <div key={t.id} className={`hv2-trow${done ? ' done' : ''}${t.id === focus?.id ? ' cur' : ''}`}>
            <button className="hv2-ck" aria-label={done ? 'Reabrir' : 'Completar'} onClick={() => toggleDone(t.id, done)}>
              {done && <G n="check" size={11} />}
            </button>
            <button className="hv2-tl" onClick={() => ui.openChat(t.id)} title={workFolder(t, db.groups) ? undefined : 'Sin carpeta de proyecto'}>
              {t.title}
            </button>
            <span className="hv2-meta">{[t.project, t.estimateMin > 0 ? mins(t.estimateMin * 60000) : ''].filter(Boolean).join(' · ')}</span>
            {!done && (
              <button className="hv2-play" aria-label="Iniciar" title="Iniciar el timer" onClick={() => start(t.id)}>
                <G n="play" size={11} />
              </button>
            )}
          </div>
        )
      })}
      <label className="hv2-add">
        <G n="plus" size={13} />
        <input value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={add} placeholder="Añade una tarea y pulsa Enter" />
      </label>
    </section>
  )

  const nextCard = (cls = ''): ReactNode =>
    nextUp.length > 0 && (
      <section className={`hv2-card ${cls}`}>
        <h4>Próximas <span className="hv2-count">{nextUp.length}</span></h4>
        {nextUp.map((t) => (
          <div key={t.id} className="hv2-up">
            <button className="hv2-tl" onClick={() => ui.openChat(t.id)}>{t.title}</button>
            <button className="hv2-pill" title="Pasar a hoy" onClick={() => void ui.run('task:save', { id: t.id, status: 'today' })}>A hoy</button>
          </div>
        ))}
      </section>
    )

  const meetCard = (cls = ''): ReactNode =>
    meetings.length > 0 && (
      <section className={`hv2-card ${cls}`}>
        <h4>Reuniones de hoy <span className="hv2-count">{meetings.length}</span></h4>
        {meetings.slice(0, 5).map((m) => (
          <div key={m.id} className={`hv2-meet${m.end < now ? ' past' : ''}`}>
            <span className="hv2-mono">{hm(m.start)}</span>
            <span className="hv2-tl">{m.title}</span>
          </div>
        ))}
      </section>
    )

  const dayCard = (cls = ''): ReactNode => (
    <section className={`hv2-card ${cls}`}>
      <h4>
        Tu día <span className="hv2-count">{todayEntries.length} {todayEntries.length === 1 ? 'sesión' : 'sesiones'}</span>
        <button className="hv2-pill ghost" onClick={() => ui.go('hours')}>Imputar horas</button>
      </h4>
      {todayEntries.length > 0 || meetings.length > 0 ? <DayTimeline day={todayKey} entries={todayEntries} /> : <p className="hv2-empty">Aún no registras tiempo hoy. Inicia el timer en una tarea.</p>}
    </section>
  )

  const weekBars = (
    <div className="hv2-week">
      {week.map((d, i) => (
        <div key={d.key} className={d.key === todayKey ? 'td' : ''} title={`${hh(d.ms)} h`}>
          <span className={`bar${d.ms > 0 ? ' f' : ''}`} style={{ height: `${Math.max((d.ms / weekMax) * 100, 5)}%`, animationDelay: `${i * 50}ms` }} />
          <em>{'LMXJVSD'[i]}</em>
        </div>
      ))}
    </div>
  )
  const weekCard = (cls = ''): ReactNode => (
    <section className={`hv2-card ${cls}`}>
      <h4>Semana <span className="hv2-count">{hh(weekMs)} / {targetH * 5} h</span></h4>
      {weekBars}
    </section>
  )

  const meter = (label: string, value: string, p: number, warm?: boolean): ReactNode => (
    <div className="hv2-stat" key={label}>
      <span>{label}</span>
      <b>{value}</b>
      <div className="hv2-trk"><i className={warm ? 'w' : ''} style={{ width: `${Math.min(Math.max(p, 0), 100)}%` }} /></div>
    </div>
  )
  const iaMeters = limits.map(([l, w]) => meter(`Uso IA · ${l.toLowerCase()}`, pct(w) == null ? '—' : `${pct(w)} %`, pct(w) ?? 0, true))
  const iaCard = (cls = ''): ReactNode => (
    <section className={`hv2-card ${cls}`}>
      <h4>Uso de la IA <button className="hv2-pill ghost" onClick={() => ui.go('usage')}>Detalle</button></h4>
      <div className="hv2-stats">{limits.map(([l, w]) => meter(l, pct(w) == null ? '—' : `${pct(w)} %`, pct(w) ?? 0, true))}</div>
    </section>
  )

  /* ---------- A · Foco protagonista ---------- */
  if (layout === 'foco')
    return (
      <div className="hv2 hv2-A">
        <section className={`hv2-hero${over ? ' over' : ''}`}>
          <div className="hv2-ringbox">
            <Ring size={176} stroke={13} p={ringP} />
            <div className="c">
              <b className="hv2-num">{fmtDur(bigMs)}</b>
              <span>{running ? 'esta sesión' : 'hoy en la tarea'}</span>
            </div>
          </div>
          <div className="hv2-hero-t">
            <div className="hv2-row">{chip}{pick}</div>
            {focusName}
            <p className="hv2-sub">{ringLabel}{running ? ` · ${mins(focusToday)} hoy` : ''}</p>
            {actions}
          </div>
          <div className="hv2-stats hv2-stats-side">
            {meter('Jornada', `${hh(ms)} / ${targetH} h`, (ms / target) * 100)}
            {meter('Hoy en esta tarea', mins(focusToday), (focusToday / (est || 2 * H)) * 100)}
            {iaMeters}
          </div>
        </section>
        {dayCard('hv2-span')}
        <div className="hv2-cols">
          {tasksCard()}
          <div className="hv2-stack">
            {nextCard()}
            {meetCard()}
            {weekCard()}
          </div>
        </div>
      </div>
    )

  /* ---------- B · Mosaico ---------- */
  if (layout === 'bento')
    return (
      <div className="hv2 hv2-B">
        <section className={`hv2-tile hv2-solid${over ? ' over' : ''}`} data-tile={tileColor}>
          <div className="hv2-solid-t">
            <div className="hv2-row">{chip}{pick}</div>
            {focusName}
            <b className="hv2-num xl">{fmtDur(bigMs)}</b>
            <p className="hv2-sub">{bigLabel}</p>
            {actions}
          </div>
          <div className="hv2-ringbox">
            <Ring size={160} stroke={12} p={ringP} cls="on-solid" />
            <div className="c">
              <b className="hv2-num">{Math.round(Math.min(ringP, 9.99) * 100)} %</b>
              <span>{ringLabel}</span>
            </div>
          </div>
        </section>
        <section className="hv2-card hv2-jor">
          <h4>Jornada <button className="hv2-pill ghost" onClick={() => ui.go('hours')}>Ver horas</button></h4>
          <div className="hv2-kpi"><b className="hv2-num">{hh(ms)}</b><small> / {targetH} h</small></div>
          <div className="hv2-trk lg"><i style={{ width: `${Math.min((ms / target) * 100, 100)}%` }} /></div>
          <p className="hv2-sub">{missing > 0 ? `Faltan ${hh(missing)} h · sales a las ${hm(now + missing)}` : 'Jornada cumplida'}</p>
        </section>
        <section className="hv2-card hv2-ia">
          <h4>Uso de la IA <button className="hv2-pill ghost" onClick={() => ui.go('usage')}>Detalle</button></h4>
          <div className="hv2-gauges">
            {limits.map(([l, w]) => <Gauge key={l} p={pct(w)} label={l} warn={(pct(w) ?? 0) > 50} />)}
          </div>
        </section>
        {tasksCard('hv2-tasks')}
        <div className="hv2-stack hv2-right">
          {nextCard()}
          {meetCard()}
          {weekCard()}
        </div>
        {dayCard('hv2-span')}
      </div>
    )

  /* ---------- C · Agenda del día ---------- */
  const firstH = Math.min(8, ...todayEntries.map((e) => new Date(Math.max(e.start, dayStart)).getHours()), ...meetings.map((m) => new Date(m.start).getHours()))
  const lastH = Math.max(20, ...meetings.map((m) => new Date(m.end).getHours() + 1), new Date(now).getHours() + 1)
  const span = (lastH - firstH) * H
  const y0 = dayStart + firstH * H
  const pos = (a: number, b: number): { top: string; height: string } => ({ top: `${((a - y0) / span) * 100}%`, height: `${Math.max(((b - a) / span) * 100, 1.6)}%` })
  const hours: number[] = []
  for (let h = firstH; h <= lastH; h += 2) hours.push(h)
  const summary = [
    `Llevas ${hh(ms)} h de ${targetH}.`,
    pending > 0 ? `Te ${pending === 1 ? 'queda 1 tarea' : `quedan ${pending} tareas`}` : 'No te quedan tareas',
    nextMeeting ? ` y una reunión a las ${hm(nextMeeting.start)}.` : '.'
  ].join(' ').replace(' .', '.').replace('  y', ' y')

  return (
    <div className="hv2 hv2-C">
      <div className="hv2-ctop">
        <div>
          <p className="hv2-lead">{summary}</p>
          <div className="hv2-sum">
            <div><b className="hv2-num">{hh(ms)} h</b>trabajadas</div>
            <div><b className="hv2-num">{hh(missing)} h</b>por cumplir</div>
            <div><b className="hv2-num">{hh(weekMs)} h</b>esta semana</div>
            <div><b className="hv2-num">{pct(db.limits?.fiveHour) == null ? '—' : `${pct(db.limits?.fiveHour)} %`}</b>uso IA (5 h)</div>
          </div>
        </div>
        {weekCard('hv2-mini')}
      </div>
      <div className="hv2-cbody">
        <section className="hv2-card hv2-agenda" aria-label="Agenda de hoy">
          {hours.map((h) => (
            <div key={h} className="hr" style={{ top: `${(((h - firstH) * H) / span) * 100}%` }}>{h}:00</div>
          ))}
          {todayEntries.map((e) => {
            const a = Math.max(e.start, dayStart)
            const b = Math.min(e.end ?? now, dayStart + DAY)
            const t = findTask(db, e.taskId)
            return (
              <button key={e.id} className="ev w" style={pos(a, b)} title={`${t?.title ?? 'Sesión'} · ${hm(a)}–${hm(b)}`} onClick={() => t && ui.openChat(t.id)}>
                {t?.title ?? 'Sesión'}
              </button>
            )
          })}
          {meetings.map((m) => (
            <div key={m.id} className="ev m" style={pos(m.start, m.end)} title={`${m.title} · ${hm(m.start)}–${hm(m.end)}`}>{m.title}</div>
          ))}
          <div className="nw" style={{ top: `${((now - y0) / span) * 100}%` }} />
        </section>
        <div className="hv2-stack">
          <section className={`hv2-card hv2-cfocus${over ? ' over' : ''}`}>
            <div className="hv2-row">{chip}{pick}</div>
            <div className="hv2-cf-row">
              {focusName}
              <div className="hv2-cf-tm">
                <b className="hv2-num">{fmtDur(bigMs)}</b>
                <small>{bigLabel}</small>
              </div>
            </div>
            <div className="hv2-seg" title={`${mins(focusToday)} hoy en bloques de 15 min`}>
              {Array.from({ length: segs }, (_, i) => (
                <i key={i} style={{ ['--f' as string]: Math.min(Math.max(segFill - i, 0), 1) }} />
              ))}
            </div>
            {actions}
          </section>
          {tasksCard()}
        </div>
        <div className="hv2-stack">
          {nextCard()}
          {meetCard()}
          {iaCard()}
        </div>
      </div>
    </div>
  )
}
