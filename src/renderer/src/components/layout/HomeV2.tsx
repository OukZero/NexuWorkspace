import { useMemo, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { workFolder } from '../../../../shared/util'
import { activeEntry, findTask, msToday, taskMs, useDB, useNow } from '../../store'
import { useUi } from '../../ui'
import { dayKey, fmtDur, isWorkTask } from '../../utils'
import { G } from '../plaza/glyphs'
import { Select } from '../ui/Select'
import { DayTimeline } from '../hours/DayTimeline'
import { eventsOfDay, useCalendar } from '../../calendar'
import { FOCUS_KEY } from './Panel'
import { HomeAssistant } from './HomeAssistant'
import { NexuPortability } from './HomeNexu'
import { IntelTiles, NewsPanel, ProjectSplit, TasksBoard, WeekPanel } from './HomeWidgets'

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

/** Inicio: el asistente manda y cada recuadro resume su módulo. */
export function HomeV2(): ReactNode {
  const db = useDB()
  const ui = useUi()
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
  const focusOptions = [
    { value: '', label: 'Automática' },
    ...work.filter((t) => t.status !== 'done').map((t) => ({ value: t.id, label: workFolder(t, db.groups) ? t.title : `${t.title} · sin carpeta` }))
  ]
  const list = [...todays.filter((t) => t.status !== 'done'), ...todays.filter((t) => t.status === 'done')]

  const targetH = db.settings.targetHours || 8
  const target = targetH * H
  const ms = msToday(db, now)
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
  // Tiempo del foco: la sesión en curso (o lo de hoy si está parada), no el total histórico de la tarea.
  const focusToday = focus ? todayEntries.filter((e) => e.taskId === focus.id).reduce((a, e) => a + Math.min(e.end ?? now, dayStart + DAY) - Math.max(e.start, dayStart), 0) : 0
  const session = running && run ? now - run.start : 0
  const bigMs = running ? session : focusToday
  const est = (focus?.estimateMin ?? 0) * 60000
  const total = focus ? taskMs(db, focus.id, now) : 0
  const ringP = est > 0 ? total / est : ms / target
  const ringLabel = est > 0 ? (total > est ? `${mins(total - est)} sobre lo estimado` : `de ${mins(est)} estimadas`) : 'de la jornada'
  const over = est > 0 && total > est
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

  /* ---------- Piezas ---------- */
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

  const meter = (label: string, value: string, p: number, warm?: boolean): ReactNode => (
    <div className="hv2-stat" key={label}>
      <span>{label}</span>
      <b>{value}</b>
      <div className="hv2-trk"><i className={warm ? 'w' : ''} style={{ width: `${Math.min(Math.max(p, 0), 100)}%` }} /></div>
    </div>
  )
  const iaMeters = limits.map(([l, w]) => meter(`Uso IA · ${l.toLowerCase()}`, pct(w) == null ? '—' : `${pct(w)} %`, pct(w) ?? 0, true))
  const focusHero = (
    <section className={`hv2-hero${over ? ' over' : ''}`}>
      <div className="hv2-ringbox">
        <Ring size={140} stroke={11} p={ringP} />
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
  )

  /** Tiempo registrado por proyecto dentro de un intervalo, de mayor a menor. */
  const byProject = (from: number, to: number): [string, number][] => {
    const acc = new Map<string, number>()
    for (const e of db.entries) {
      const span = Math.min(e.end ?? now, to) - Math.max(e.start, from)
      if (span <= 0) continue
      const p = db.tasks.find((t) => t.id === e.taskId)?.project || 'Sin proyecto'
      acc.set(p, (acc.get(p) ?? 0) + span)
    }
    return [...acc].sort((x, y) => y[1] - x[1])
  }

    return (
      <div className="hv2 hv2-A nx-home">
        {/* tablero a todo el ancho: se ajusta al alto de la ventana y solo hace scroll cuando ya no cabe */}
        <div className="nx-dash">
          <HomeAssistant hero />
          {/* el cronómetro y su línea de tiempo van juntos, a la altura del asistente */}
          <div className="nx-col nx-d-top">
            {focusHero}
            <section className="hv2-card">
              <h4>
                Tu día <span className="hv2-count">{todayEntries.length} {todayEntries.length === 1 ? 'sesión' : 'sesiones'}</span>
                <button className="hv2-pill ghost" onClick={() => ui.go('hours')}>Imputar horas</button>
              </h4>
              {todayEntries.length > 0 || meetings.length > 0 ? <DayTimeline day={todayKey} entries={todayEntries} /> : <p className="hv2-empty">Aún no registras tiempo hoy. Inicia el timer en una tarea.</p>}
              <ProjectSplit parts={byProject(dayStart, dayStart + DAY)} format={mins} />
            </section>
          </div>
          <IntelTiles week={week} today={ms} targetH={targetH} />
          <div className="nx-col nx-d-tasks">
            <TasksBoard
              rows={list.map((t) => ({ id: t.id, title: t.title, project: t.project, done: t.status === 'done', est: (t.estimateMin || 0) * 60000, running: run?.taskId === t.id, ms: todayEntries.filter((e) => e.taskId === t.id).reduce((acc, e) => acc + Math.min(e.end ?? now, dayStart + DAY) - Math.max(e.start, dayStart), 0) }))}
              next={nextUp}
              onToggle={toggleDone}
              onStart={start}
              onOpen={(id) => void ui.openChat(id)}
              onToday={(id) => void ui.run('task:save', { id, status: 'today' })}
              draft={title}
              onDraft={setTitle}
              onAdd={add}
            />
          </div>
          <div className="nx-col nx-d-mid">
            <NewsPanel />
          </div>
          <div className="nx-col nx-d-side">
            <WeekPanel days={week} targetH={targetH} now={now} projects={byProject(week[0].start, week[0].start + 7 * DAY)} />
            {meetCard()}
            <NexuPortability />
          </div>
        </div>
      </div>
    )
}
