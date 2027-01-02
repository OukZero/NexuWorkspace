import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalPiNetwork, PersonalProject } from '../../../../shared/types'

const KEY = 'asst.orbit' // foco recordado por conversación
type Saved = Record<string, { pid: number; rel: string }>
const saved = (): Saved => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved) ?? {}
  } catch {
    return {}
  }
}
const nameOf = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1)
const short = (s: string): string => (s.length > 24 ? `${s.slice(0, 22)}…` : s)
const MAX_DIRECT = 12, MAX_FAR = 16

interface Props {
  projects: PersonalProject[]
  /** Conversación a la que pertenece el foco. */
  memo: string
  /** Archivo pedido desde el chat; `n` distingue dos pulsaciones del mismo. */
  request: { rel: string; n: number } | null
  /** Nombres citables en el chat: ruta completa y nombre de archivo cuando no se repite. */
  onFiles: (files: Map<string, string>) => void
  /** Lleva una pregunta a la caja de texto; sin conversación abierta no está. */
  onAsk?: (text: string) => void
}

/** Mapa orbital: el archivo en foco al centro, sus dependencias directas en el primer anillo y las siguientes en el segundo. */
export function OrbitMap({ projects, memo, request, onFiles, onAsk }: Props): ReactNode {
  const usable = projects.filter((p) => p.access !== 'none')
  const [pid, setPid] = useState<number | null>(null)
  const [net, setNet] = useState<PersonalPiNetwork | null>(null)
  const [err, setErr] = useState('')
  const [focus, setFocus] = useState('')
  const [find, setFind] = useState('')
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [hover, setHover] = useState('')
  const stage = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const want = saved()[memo]?.pid
    setPid((cur) => (usable.some((p) => p.id === want) ? want! : cur !== null && usable.some((p) => p.id === cur) ? cur : (usable[0]?.id ?? null)))
  }, [memo, usable.map((p) => p.id).join()]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (pid === null) return
    let live = true
    setNet(null); setErr(''); onFiles(new Map())
    void window.api.call('personal:pi-network', pid).then((r) => live && setNet(r), (e: unknown) => live && setErr(e instanceof Error ? e.message.replace(/^.*Error invoking remote method '[^']+': (Error: )?/, '') : 'No disponible'))
    return () => { live = false }
  }, [pid]) // eslint-disable-line react-hooks/exhaustive-deps

  const byRel = useMemo(() => new Map((net?.found ? net.nodes : []).map((n) => [n.rel, n])), [net])
  const top = useMemo(() => [...byRel.values()].sort((a, b) => b.in - a.in)[0]?.rel ?? '', [byRel])
  useEffect(() => {
    const files = new Map<string, string>()
    const names = new Map<string, number>()
    for (const rel of byRel.keys()) names.set(nameOf(rel), (names.get(nameOf(rel)) ?? 0) + 1)
    for (const rel of byRel.keys()) {
      files.set(rel, rel)
      if (names.get(nameOf(rel)) === 1) files.set(nameOf(rel), rel)
    }
    onFiles(files)
  }, [byRel, onFiles])
  useEffect(() => {
    const want = saved()[memo]
    setFocus(want && want.pid === pid && byRel.has(want.rel) ? want.rel : top)
  }, [memo, pid, byRel, top])

  const go = (rel: string): void => {
    setFocus(rel)
    if (pid === null) return
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...saved(), [memo]: { pid, rel } }))
    } catch {
      /* sin storage */
    }
  }
  useEffect(() => {
    if (request && byRel.has(request.rel)) go(request.rel)
  }, [request]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = stage.current
    if (!el) return
    const read = (): void => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const orbit = useMemo(() => {
    if (!net?.found || !byRel.has(focus)) return null
    const links = new Map<string, Set<string>>()
    for (const e of net.edges) {
      for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
        if (!links.get(a)?.add(b)) links.set(a, new Set([b]))
      }
    }
    const rank = (a: string, b: string): number => (byRel.get(b)?.in ?? 0) - (byRel.get(a)?.in ?? 0)
    const direct = [...(links.get(focus) ?? [])].sort(rank).slice(0, MAX_DIRECT)
    const seen = new Set([focus, ...(links.get(focus) ?? [])])
    const far = [...new Set(direct.flatMap((d) => [...(links.get(d) ?? [])]))].filter((f) => !seen.has(f)).sort(rank).slice(0, MAX_FAR)
    const uses = new Set(net.edges.filter((e) => e.from === focus).map((e) => e.to))
    return { direct, far, uses, links, hidden: (links.get(focus)?.size ?? 0) - direct.length }
  }, [net, byRel, focus])

  const { w, h } = size
  // el panel «En foco» ocupa la derecha: las órbitas se centran en lo que queda libre
  const narrow = w <= 620 // la ficha va abajo
  const span = narrow ? w : w - (Math.min(230, w * 0.4) + 20)
  const cx = span / 2, cy = narrow ? h * 0.39 : h / 2
  // la elipse no se deja estirar ni en horizontal ni en vertical, para que no se aplaste
  const ryMax = h * (narrow ? 0.31 : 0.4)
  const rx2 = Math.min(span * (narrow ? 0.4 : 0.43), ryMax * 2.1)
  const ry2 = Math.min(ryMax, rx2 * 1.15), ry1 = ry2 * 0.63, rx1 = rx2 * 0.58
  const k = Math.min(1.6, Math.max(1, h / 500), Math.max(0.85, w / 700))
  const pos = new Map<string, [number, number]>([[focus, [cx, cy]]])
  const place = (list: string[], rx: number, ry: number, from: number): void =>
    list.forEach((rel, i) => {
      const a = from + (i / list.length) * Math.PI * 2
      pos.set(rel, [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry])
    })
  if (orbit) {
    place(orbit.direct, rx1, ry1, -Math.PI / 2 + 0.35)
    place(orbit.far, rx2, ry2, -Math.PI / 2)
  }
  // con nombres repetidos en pantalla (varios `service.ts`) se antepone la carpeta
  const times = new Map<string, number>()
  for (const rel of pos.keys()) times.set(nameOf(rel), (times.get(nameOf(rel)) ?? 0) + 1)
  const label = (rel: string): string => short((times.get(nameOf(rel)) ?? 0) > 1 ? rel.split('/').slice(-2).join('/') : nameOf(rel))
  const curve = (a: string, b: string): string => {
    const [x1, y1] = pos.get(a)!, [x2, y2] = pos.get(b)!
    return `M${x1},${y1} Q${(x1 + x2) / 2 + (y1 - y2) * 0.1},${(y1 + y2) / 2 + (x2 - x1) * 0.1} ${x2},${y2}`
  }
  const node = (rel: string, kind: 'core' | 'uses' | 'used' | 'far'): ReactNode => {
    const [x, y] = pos.get(rel)!
    const r = (kind === 'core' ? 22 : kind === 'far' ? 5 : 9) * k
    const n = byRel.get(rel)!
    return (
      // en el origen y movido por CSS: al cambiar de foco cada nodo viaja hasta su sitio nuevo
      <g key={rel} className={`orb-node ${kind}${hover && (hover === rel || orbit?.links.get(hover)?.has(rel)) ? ' lit' : ''}`} style={{ transform: `translate(${x}px, ${y}px)` }} role="button" tabIndex={0} aria-label={`${rel}: ${n.in} lo importan, importa ${n.out}`}
        onMouseEnter={() => setHover(rel)} onMouseLeave={() => setHover('')}
        onClick={() => { setHover(''); go(rel) }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(rel) } }}>
        <title>{rel}</title>
        {kind === 'core' ? [0, 1].map((n) => <circle key={n} r={r * 2} className="pulse" style={{ animationDelay: `${n * 1.4}s` }} />) : null}
        <circle r={r * 2} className="halo" />
        <circle r={r} className="dot" />
        {kind === 'core' ? <circle r={8 * k} className="core-dot" /> : null}
        <text y={r + 15} textAnchor="middle">{label(rel)}</text>
      </g>
    )
  }

  const info = byRel.get(focus)
  const importers = (net?.found ? net.edges : []).filter((e) => e.to === focus && byRel.has(e.from)).map((e) => e.from)
    .sort((a, b) => (byRel.get(b)?.in ?? 0) - (byRel.get(a)?.in ?? 0)).slice(0, 4)
  const empty = pid === null ? 'Autoriza una carpeta de proyecto para ver su mapa.' : err || (net && !net.found ? net.reason : '')
  return (
    <section className="orb" aria-label="Mapa orbital del proyecto">
      <div className="orb-bar">
        {usable.length > 1 ? (
          <select value={pid ?? ''} aria-label="Proyecto" onChange={(e) => setPid(Number(e.target.value))}>
            {usable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        ) : usable[0] ? <span className="asst-chip">{usable[0].name}</span> : null}
        {net?.found ? <span className="asst-stat"><b>{net.nodes.length}</b> más conectados de {net.totalFiles}</span> : null}
        {byRel.size ? (
          <>
            <input list="orb-files" value={find} placeholder="Ir a un archivo…" aria-label="Ir a un archivo"
              onChange={(e) => { setFind(e.target.value); if (byRel.has(e.target.value)) { go(e.target.value); setFind('') } }} />
            <datalist id="orb-files">{[...byRel.keys()].map((rel) => <option key={rel} value={rel} />)}</datalist>
          </>
        ) : null}
      </div>
      <div className="orb-stage" ref={stage}>
        {empty ? <p className="asst-hint asst-neural-empty">{empty}</p> : !orbit || !w ? <div className="asst-neural-loading" role="status">Cargando mapa…</div> : (
          <svg className={hover ? 'hovering' : ''} width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={`Dependencias alrededor de ${focus}`}>
            <ellipse cx={cx} cy={cy} rx={rx1} ry={ry1} className="orb-ring" />
            <ellipse cx={cx} cy={cy} rx={rx2} ry={ry2} className="orb-ring" />
            {h > 440 ? <text x={cx} y={cy - ry1 - 14} textAnchor="middle" className="orb-ringlbl">DIRECTOS</text> : null}
            {orbit.far.length && h > 440 ? <text x={cx} y={cy - ry2 - 8} textAnchor="middle" className="orb-ringlbl">INDIRECTOS</text> : null}
            <g key={focus} className="orb-links">
            {orbit.far.map((f) => orbit.direct.filter((d) => orbit.links.get(d)?.has(f)).slice(0, 2).map((d) => <path key={`${d}>${f}`} d={curve(d, f)} className={`orb-edge${hover === d || hover === f ? ' lit' : ''}`} />))}
            {orbit.direct.map((d, i) => {
              const uses = orbit.uses.has(d)
              // el trazado va de quien importa a lo importado: los puntos avanzan en ese sentido
              const path = uses ? curve(focus, d) : curve(d, focus)
              return (
                <g key={d} className={`${uses ? 'uses' : 'used'}${hover === d ? ' lit' : ''}`}>
                  <path d={path} className={`orb-edge ${uses ? 'uses' : 'used'}`} />
                  {[0, 1].map((n) => (
                    <circle key={`${n}:${path}`} r={2.6 * k} className="orb-dot">
                      <animateMotion dur="2.6s" begin={`-${(n * 1.3 + (i % 5) * 0.27).toFixed(2)}s`} repeatCount="indefinite" path={path} />
                    </circle>
                  ))}
                </g>
              )
            })}
            </g>
            {/* orden estable: si React moviera los elementos, el viaje de los nodos se cortaría */}
            {[focus, ...orbit.direct, ...orbit.far].sort().map((rel) => node(rel, rel === focus ? 'core' : !orbit.direct.includes(rel) ? 'far' : orbit.uses.has(rel) ? 'uses' : 'used'))}
          </svg>
        )}
        {info && orbit ? (
          <aside className="orb-focus" aria-live="polite">
            <small>En foco</small>
            <h3>{nameOf(focus)}</h3>
            <code>{focus}</code>
            <div className="orb-stats">
              <div><b>{info.in}</b><span>lo importan</span></div>
              <div><b>{info.out}</b><span>importa</span></div>
            </div>
            {importers.length ? (
              <div className="orb-rel">
                <span>Lo importan</span>
                {importers.map((rel) => (
                  <button key={rel} type="button" title={rel} onClick={() => go(rel)}>
                    <b>{nameOf(rel)}</b>
                    <i style={{ width: `${Math.max(8, ((byRel.get(rel)?.in ?? 0) / Math.max(1, byRel.get(importers[0])?.in ?? 0)) * 100)}%` }} />
                  </button>
                ))}
              </div>
            ) : null}
            {onAsk ? (
              <div className="orb-acts">
                <button type="button" onClick={() => onAsk(`Explica qué hace ${focus}`)}>Explicar este archivo</button>
                <button type="button" onClick={() => onAsk(`¿Qué se rompe si cambio ${focus}?`)}>¿Qué se rompe si lo cambio?</button>
                <button type="button" onClick={() => onAsk(`En ${focus}: `)}>Preparar un cambio</button>
              </div>
            ) : <p className="asst-hint">Abre una conversación para preguntar por él.</p>}
          </aside>
        ) : null}
        {orbit ? (
          <ul className="orb-legend" aria-label="Leyenda">
            <li><i className="uses" /> Lo que importa</li>
            <li><i className="used" /> Quién lo importa</li>
            {orbit.hidden > 0 ? <li>{orbit.hidden} directos más sin mostrar</li> : null}
          </ul>
        ) : null}
      </div>
    </section>
  )
}
