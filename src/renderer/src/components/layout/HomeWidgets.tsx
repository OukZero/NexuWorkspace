import { useCallback, useEffect, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import type { NewsState, PersonalBrain, PersonalPiRepo, PersonalPlan } from '../../../../shared/types'
import { useDB } from '../../store'
import { useUi } from '../../ui'
import { G } from '../plaza/glyphs'

/* Widgets del Inicio V2.1: cada recuadro enseña lo que hace su módulo (tabla, gráfico o vista previa). */

const H = 3_600_000
const hh = (ms: number): string => (Math.round((ms / H) * 10) / 10).toString().replace('.', ',')
const mins = (ms: number): string => (ms < H ? `${Math.round(ms / 60000)} min` : `${hh(ms)} h`)
const age = (ts: number): string => {
  const h = Math.max(0, Math.round((Date.now() - ts) / H))
  return h < 24 ? `hace ${h || 1} h` : `hace ${Math.round(h / 24)} d`
}

const TONES = ['var(--t-base)', 'var(--t-cyan)', 'var(--t-violet)', 'var(--t-amber)', 'var(--t-green)', 'var(--t-pink)']
const assigned = new Map<string, string>()
/** Cada nombre toma el siguiente color libre y lo conserva: así dos proyectos seguidos no se confunden. */
export const projectTone = (name: string): string => {
  let t = assigned.get(name)
  if (!t) assigned.set(name, (t = TONES[assigned.size % TONES.length]))
  return t
}
const tone = (t: string): Record<string, string> => ({ '--tone': t })

/** Reparto de tiempo (o de tareas) por proyecto: barra apilada con su leyenda. */
export function ProjectSplit({ parts, format }: { parts: [string, number][]; format: (v: number) => string }): ReactNode {
  const total = parts.reduce((a, [, v]) => a + v, 0)
  if (!total) return null
  return (
    <div className="nw-split">
      <div className="nw-stack" aria-hidden="true">
        {parts.map(([p, v]) => <i key={p} style={{ width: `${(v / total) * 100}%`, background: projectTone(p) }} />)}
      </div>
      <ul>
        {parts.slice(0, 5).map(([p, v]) => (
          <li key={p}><i style={{ background: projectTone(p) }} /><span>{p}</span><b>{format(v)}</b></li>
        ))}
      </ul>
    </div>
  )
}

export interface TaskRow { id: string; title: string; project: string; done: boolean; ms: number; est: number; running: boolean }

export function TasksBoard({ rows, next, onToggle, onStart, onOpen, onToday, draft, onDraft, onAdd }: {
  rows: TaskRow[]
  next: { id: string; title: string; project: string }[]
  onToggle: (id: string, done: boolean) => void
  onStart: (id: string) => void
  onOpen: (id: string) => void
  onToday: (id: string) => void
  draft: string
  onDraft: (v: string) => void
  onAdd: (e: KeyboardEvent<HTMLInputElement>) => void
}): ReactNode {
  const done = rows.filter((r) => r.done).length
  const pct = rows.length ? Math.round((done / rows.length) * 100) : 0
  const spent = rows.reduce((a, r) => a + r.ms, 0)
  const byProject = new Map<string, number>()
  for (const r of rows) byProject.set(r.project || 'Sin proyecto', (byProject.get(r.project || 'Sin proyecto') ?? 0) + 1)
  const top = Math.max(1, ...rows.map((r) => r.ms))
  return (
    <section className="hv2-card nx-fill nw-tasks">
      <header className="nw-head">
        <span className="nw-donut" style={{ ['--v' as string]: pct }} role="img" aria-label={`${done} de ${rows.length} hechas`}><b>{done}/{rows.length}</b></span>
        <div>
          <h4>Tareas de hoy</h4>
          <small>{spent ? `${mins(spent)} registradas` : 'Aún sin tiempo registrado'} · {rows.length - done} pendientes</small>
        </div>
      </header>
      <ProjectSplit parts={[...byProject].sort((a, b) => b[1] - a[1])} format={(v) => String(v)} />
      {rows.length === 0 ? (
        <p className="hv2-empty">Nada para hoy. Escribe abajo y pulsa Enter.</p>
      ) : (
        <table className="nw-table">
          <thead><tr><th aria-label="Hecha" /><th>Tarea</th><th>Hoy</th><th>Avance</th><th aria-label="Iniciar" /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={`${r.done ? 'done' : ''}${r.running ? ' run' : ''}`} style={tone(projectTone(r.project || 'Sin proyecto'))}>
                <td><button className="hv2-ck" aria-label={r.done ? 'Reabrir' : 'Completar'} onClick={() => onToggle(r.id, r.done)}>{r.done && <G n="check" size={11} />}</button></td>
                <td className="nw-name">
                  <button className="hv2-tl" onClick={() => onOpen(r.id)}>{r.title}</button>
                  {r.project && <span className="nw-tag">{r.project}</span>}
                </td>
                <td className="nw-num">{r.ms ? mins(r.ms) : '—'}</td>
                <td>
                  <span className="nw-bar" title={r.est ? `${mins(r.ms)} de ${mins(r.est)} estimadas` : 'Sin estimación'}>
                    <i style={{ width: `${Math.min(100, (r.ms / (r.est || top)) * 100)}%` }} />
                  </span>
                </td>
                <td>{!r.done && <button className="nw-play" aria-label={`Iniciar ${r.title}`} title="Iniciar el timer" disabled={r.running} onClick={() => onStart(r.id)}><G n="play" size={11} /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <label className="hv2-add">
        <span aria-hidden="true">+</span>
        <input value={draft} onChange={(e) => onDraft(e.target.value)} onKeyDown={onAdd} placeholder="Añade una tarea y pulsa Enter" aria-label="Nueva tarea para hoy" />
      </label>
      {next.length > 0 && (
        <div className="nw-next">
          <h5>Próximas</h5>
          {next.map((t) => (
            <div key={t.id} style={tone(projectTone(t.project || 'Sin proyecto'))}>
              <i />
              <button className="hv2-tl" onClick={() => onOpen(t.id)}>{t.title}</button>
              <button className="hv2-pill" onClick={() => onToday(t.id)}>A hoy</button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

export function WeekPanel({ days, targetH, now, projects }: { days: { start: number; ms: number }[]; targetH: number; now: number; projects: [string, number][] }): ReactNode {
  const total = days.reduce((a, d) => a + d.ms, 0)
  const worked = days.filter((d) => d.ms > 0).length
  const max = Math.max(targetH * H, ...days.map((d) => d.ms))
  const left = Math.max(0, targetH * 5 * H - total)
  return (
    <section className="hv2-card nw-week">
      <h4>Semana <span className="hv2-count">{hh(total)} / {targetH * 5} h</span></h4>
      <div className="nw-chart">
        <span className="nw-goal" style={{ bottom: `calc(18px + (100% - 36px) * ${(targetH * H) / max})` }}><small>{targetH} h</small></span>
        {days.map((d, i) => {
          const today = now >= d.start && now < d.start + 24 * H
          return (
            <div key={d.start} className={today ? 'today' : ''}>
              <b>{d.ms >= H / 20 ? hh(d.ms) : ''}</b>
              <span><i style={{ height: `${(d.ms / max) * 100}%` }} /></span>
              <small>{'LMXJVSD'[i]}</small>
            </div>
          )
        })}
      </div>
      <dl className="nw-kpis">
        <div><dt>Media por día</dt><dd>{worked ? `${hh(total / worked)} h` : '—'}</dd></div>
        <div><dt>Falta para la meta</dt><dd>{left ? `${hh(left)} h` : 'Cumplida'}</dd></div>
      </dl>
      <ProjectSplit parts={projects} format={mins} />
    </section>
  )
}

export function NewsPanel(): ReactNode {
  const ui = useUi()
  const [st, setSt] = useState<NewsState | null>(null)
  const load = useCallback(async () => {
    try {
      setSt(await window.api.call('news:state'))
    } catch {
      setSt(null)
    }
  }, [])
  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 60_000)
    return () => clearInterval(t)
  }, [load])

  const rel = (st?.items ?? []).filter((i) => i.score >= 0.4).sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.score - a.score)
  const [first, ...rest] = rel
  const open = (id: string, url: string): void => {
    void window.api.call('news:read', id)
    void window.api.call('url:open', url)
    setSt((s) => (s ? { ...s, items: s.items.map((i) => (i.id === id ? { ...i, read: true } : i)) } : s))
  }
  return (
    <section className="hv2-card nx-fill nw-news">
      <h4>Novedades importantes <button className="hv2-pill ghost" onClick={() => ui.go('news')}>Ver todas</button></h4>
      <div className="nw-chips">
        <span><b>{rel.length}</b> relevantes</span>
        <span><b>{rel.filter((i) => !i.read).length}</b> sin leer</span>
        <span className="hot"><b>{rel.filter((i) => i.urgent && !i.read).length}</b> urgentes</span>
      </div>
      {!first ? (
        <p className="hv2-empty">{st ? 'Nada relevante por ahora.' : 'Cargando…'}</p>
      ) : (
        <>
          <button className={`nw-feature${first.urgent ? ' urgent' : ''}`} onClick={() => open(first.id, first.url)}>
            <small>{first.urgent ? 'Urgente · ' : 'Destacada · '}{first.source} · {age(first.published)}</small>
            <b>{first.title}</b>
            {first.summary && <span>{first.summary}</span>}
            <em>{first.topics.slice(0, 3).map((t) => <i key={t}>{t}</i>)}<u>{Math.round(first.score * 100)} %</u></em>
          </button>
          <ul>
            {rest.slice(0, 7).map((n) => (
              <li key={n.id} className={n.read ? 'read' : ''} style={tone(projectTone(n.source))}>
                <button onClick={() => open(n.id, n.url)} title={n.summary || n.title}>
                  <span className="nw-score" style={{ ['--v' as string]: Math.round(n.score * 100) }}>{Math.round(n.score * 100)}</span>
                  <span><b>{n.title}</b><small>{n.source} · {age(n.published)}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

interface Intel { repo: PersonalPiRepo | null; brain: PersonalBrain | null; plans: PersonalPlan[] }
let intelCache: { at: number; data: Intel } | null = null

/** Datos para las vistas previas: se piden como mucho cada 5 minutos (recorrer el catálogo cuesta). */
function useIntel(enabled: boolean): Intel {
  const [data, setData] = useState<Intel>(intelCache?.data ?? { repo: null, brain: null, plans: [] })
  useEffect(() => {
    if (!enabled || (intelCache && Date.now() - intelCache.at < 300_000)) return
    let off = false
    const safe = <T,>(p: Promise<T>, fallback: T): Promise<T> => p.catch(() => fallback)
    void (async () => {
      const projects = await safe(window.api.call('personal:projects'), [])
      const p = projects.find((x) => x.access !== 'none')
      const [repos, plans, brain] = await Promise.all([
        safe(window.api.call('personal:pi-repos'), [] as PersonalPiRepo[]),
        safe(window.api.call('personal:plan-list'), [] as PersonalPlan[]),
        p ? safe<PersonalBrain | null>(window.api.call('personal:pk-brain', p.id), null) : Promise.resolve(null)
      ])
      const next = { repo: repos.find((r) => r.projectId === p?.id) ?? repos[0] ?? null, brain, plans }
      intelCache = { at: Date.now(), data: next }
      if (!off) setData(next)
    })()
    return () => { off = true }
  }, [enabled])
  return data
}

/** Los archivos con más conexiones alrededor del proyecto: una miniatura del mapa real. */
function MiniMap({ files }: { files: { rel: string; degree: number }[] }): ReactNode {
  const nodes = files.slice(0, 9)
  const top = Math.max(1, ...nodes.map((f) => f.degree))
  return (
    <svg className="nw-map" viewBox="0 0 200 64" aria-hidden="true">
      {nodes.map((f, i) => {
        const a = (i / nodes.length) * Math.PI * 2 - Math.PI / 2
        const x = 100 + Math.cos(a) * 82
        const y = 32 + Math.sin(a) * 25
        return (
          <g key={f.rel}>
            <line x1="100" y1="32" x2={x} y2={y} />
            <circle cx={x} cy={y} r={2 + (f.degree / top) * 3.5} />
          </g>
        )
      })}
      <circle className="core" cx="100" cy="32" r="7" />
    </svg>
  )
}

const OPEN_PLANS = ['planning', 'awaiting', 'approved', 'executing', 'verifying']

export function IntelTiles({ week, today, targetH }: { week: { start: number; ms: number }[]; today: number; targetH: number }): ReactNode {
  const ui = useUi()
  const enabled = useDB().settings.personalAi === true
  const { repo, brain, plans } = useIntel(enabled)
  const notes = brain?.notes ?? []
  const count = (s: 'ok' | 'pend' | 'old'): number => notes.filter((n) => n.status === s).length
  const explained = brain?.totalFiles ? Math.round((brain.explained / brain.totalFiles) * 100) : 0
  const max = Math.max(targetH * H, ...week.map((d) => d.ms))
  const last = plans[0]
  return (
    <div className="nx-mods nw-tiles">
      {enabled && (
        <>
          <button type="button" className="hv2-card nx-mod" style={tone('var(--t-cyan)')} onClick={() => ui.go('pi')}>
            <span className="nw-title"><b>Project Intelligence</b><em>Explorar →</em></span>
            {brain?.files.length ? <MiniMap files={brain.files} /> : <span className="nw-none">Registra un proyecto para ver su mapa.</span>}
            <span className="nw-foot">{repo ? <><b>{repo.name}</b> · {repo.filesIndexed} archivos analizados</> : 'Sin proyectos registrados'}</span>
          </button>
          <button type="button" className="hv2-card nx-mod" style={tone('var(--t-violet)')} onClick={() => ui.go('brain')}>
            <span className="nw-title"><b>Memoria personal</b><em>Ver memoria →</em></span>
            <span className="nw-row">
              <span className="nw-donut sm" style={{ ['--v' as string]: explained }}><b>{explained}%</b></span>
              <span className="nw-legend">
                <span><i className="ok" />{count('ok')} confirmadas</span>
                <span><i className="pend" />{count('pend')} por confirmar</span>
                <span><i className="old" />{count('old')} desactualizadas</span>
              </span>
            </span>
            <span className="nw-foot">{brain?.found ? `${brain.explained} de ${brain.totalFiles} archivos explicados` : 'Aún no hay conocimiento guardado'}</span>
          </button>
          <button type="button" className="hv2-card nx-mod" style={tone('var(--t-green)')} onClick={() => ui.go('plans')}>
            <span className="nw-title"><b>Autonomía supervisada</b><em>Gestionar →</em></span>
            <span className="nw-nums">
              <span><b>{plans.filter((p) => p.state === 'awaiting').length}</b>por aprobar</span>
              <span><b>{plans.filter((p) => OPEN_PLANS.includes(p.state)).length}</b>en curso</span>
              <span><b>{plans.filter((p) => p.state === 'done').length}</b>aplicados</span>
            </span>
            <span className="nw-foot">{last ? last.request : 'Nada se aplica sin tu aprobación'}</span>
          </button>
        </>
      )}
      <button type="button" className="hv2-card nx-mod" style={tone('var(--t-amber)')} onClick={() => ui.go('hours')}>
        <span className="nw-title"><b>Imputación de horas</b><em>Imputar →</em></span>
        <span className="nw-mini" aria-hidden="true">
          {week.map((d) => <i key={d.start} style={{ height: `${Math.max(6, (d.ms / max) * 100)}%` }} />)}
        </span>
        <span className="nw-foot"><b>{hh(today)} h</b> hoy · {today >= targetH * H ? 'jornada completa' : `faltan ${hh(targetH * H - today)} h`}</span>
      </button>
    </div>
  )
}
