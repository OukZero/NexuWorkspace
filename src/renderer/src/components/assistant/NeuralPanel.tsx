import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalPiNetwork, PersonalProject } from '../../../../shared/types'
import { Skeleton } from '../ui/EmptyState'

interface Props {
  projects: PersonalProject[]
  /** Acción principal del panel vacío (p. ej. «Nueva conversación»). */
  action?: ReactNode
  onManage(): void
}

interface N { rel: string; label: string; in: number; out: number; deg: number; r: number; x: number; y: number; vx: number; vy: number; hot: boolean }

const baseName = (rel: string): string => rel.split('/').pop() || rel
const HOT_SHARE = 0.18

/** Posiciones iniciales en espiral (determinista: el mismo grafo se coloca siempre igual) y relajación por fuerzas. */
function layout(net: PersonalPiNetwork): { nodes: N[]; links: [number, number][] } {
  const sorted = [...net.nodes].sort((a, b) => b.in + b.out - (a.in + a.out))
  const hotN = Math.max(3, Math.round(sorted.length * HOT_SHARE))
  const maxDeg = Math.max(1, ...sorted.map((n) => n.in + n.out))
  const dup = new Map<string, number>()
  for (const n of sorted) dup.set(baseName(n.rel), (dup.get(baseName(n.rel)) ?? 0) + 1)
  const nodes: N[] = sorted.map((n, i) => {
    const deg = n.in + n.out
    const a = i * 2.399963, d = 18 * Math.sqrt(i + 1)
    const parts = n.rel.split('/')
    const label = (dup.get(baseName(n.rel)) ?? 0) > 1 && parts.length > 1 ? parts.slice(-2).join('/') : baseName(n.rel)
    return { rel: n.rel, label, in: n.in, out: n.out, deg, r: 3.2 + 7.5 * Math.sqrt(deg / maxDeg), x: Math.cos(a) * d, y: Math.sin(a) * d, vx: 0, vy: 0, hot: i < hotN && deg > 1 }
  })
  const idx = new Map(nodes.map((n, i) => [n.rel, i]))
  const links: [number, number][] = []
  for (const e of net.edges) {
    const a = idx.get(e.from), b = idx.get(e.to)
    if (a !== undefined && b !== undefined && a !== b) links.push([a, b])
  }
  return { nodes, links }
}

function step(nodes: N[], links: [number, number][], alpha: number): void {
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i]
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j]
      let dx = a.x - b.x, dy = a.y - b.y
      let d2 = dx * dx + dy * dy
      if (d2 < 1) { dx = (i - j) * 0.5; dy = 0.5; d2 = 1 }
      const f = (1400 * alpha) / d2, d = Math.sqrt(d2)
      dx = (dx / d) * f; dy = (dy / d) * f
      a.vx += dx; a.vy += dy; b.vx -= dx; b.vy -= dy
    }
    a.vx -= a.x * 0.012 * alpha; a.vy -= a.y * 0.012 * alpha // gravedad al centro
  }
  for (const [i, j] of links) {
    const a = nodes[i], b = nodes[j]
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1
    const f = ((d - 52) * 0.035 * alpha) / d
    a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f
  }
  for (const n of nodes) { n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy }
}

/**
 * Panel «red neuronal» del Asistente: los archivos más conectados del proyecto y las dependencias demostradas entre ellos.
 * Reutiliza `personal:pi-network` (misma fuente que el grafo de dependencias; no hay otro motor). Los colores salen de las variables del tema.
 */
export function NeuralPanel({ projects, action, onManage }: Props): ReactNode {
  const [tries, setTry] = useState(0)
  const usable = useMemo(() => projects.filter((p) => p.access !== 'none'), [projects])
  const [pid, setPid] = useState<number | null>(null)
  const [net, setNet] = useState<PersonalPiNetwork | null>(null)
  const [failed, setFailed] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [hover, setHover] = useState<{ rel: string; x: number; y: number } | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const state = useRef<{ nodes: N[]; links: [number, number][]; sel: string | null; hover: string | null; alpha: number; t0: number }>({ nodes: [], links: [], sel: null, hover: null, alpha: 1, t0: 0 })

  useEffect(() => { if (pid === null || !usable.some((p) => p.id === pid)) setPid(usable[0]?.id ?? null) }, [usable, pid])

  useEffect(() => {
    if (pid === null) { setNet(null); return }
    let live = true
    setNet(null); setFailed(false); setSel(null)
    window.api.call('personal:pi-network', pid).then((r) => live && setNet(r), () => live && setFailed(true))
    return () => { live = false }
  }, [pid, tries])

  // el grafo se coloca al llegar los datos y se relaja unos pasos antes del primer dibujo
  useEffect(() => {
    const s = state.current
    if (!net?.found) { s.nodes = []; s.links = []; return }
    const l = layout(net)
    for (let i = 0; i < 260; i++) step(l.nodes, l.links, Math.max(0.05, 1 - i / 260))
    s.nodes = l.nodes; s.links = l.links; s.alpha = 0.25
  }, [net])
  useEffect(() => { state.current.sel = sel }, [sel])
  useEffect(() => { state.current.hover = hover?.rel ?? null }, [hover])

  useEffect(() => {
    const c = cv.current, box = wrap.current
    if (!c || !box || !net?.found) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0, w = 0, h = 0
    const resize = (): void => {
      const dpr = window.devicePixelRatio || 1
      w = box.clientWidth; h = box.clientHeight
      c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr))
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const ro = new ResizeObserver(() => { resize(); if (reduce) draw(0) })
    ro.observe(box); resize()

    const css = getComputedStyle(c)
    const col = (v: string, f: string): string => css.getPropertyValue(v).trim() || f
    const accent = col('--accent', '#2dd4bf'), muted = col('--muted', '#8892a6'), fg = col('--fg', '#e6e9ef'), panel = col('--panel', '#0b1220')
    const mix = (c1: string, p: number, c2: string): string => `color-mix(in srgb, ${c1} ${p}%, ${c2})`

    /** Transformación global: encuadra el grafo en el lienzo con margen para las etiquetas. */
    const fit = (): { k: number; ox: number; oy: number } => {
      const ns = state.current.nodes
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
      for (const n of ns) { x0 = Math.min(x0, n.x); x1 = Math.max(x1, n.x); y0 = Math.min(y0, n.y); y1 = Math.max(y1, n.y) }
      const gw = Math.max(1, x1 - x0), gh = Math.max(1, y1 - y0)
      const k = Math.min((w - 70) / gw, (h - 60) / gh, 2.2)
      return { k, ox: w / 2 - ((x0 + x1) / 2) * k, oy: h / 2 - ((y0 + y1) / 2) * k }
    }
    let tf = { k: 1, ox: 0, oy: 0 }
    ;(c as unknown as { __tf: () => typeof tf }).__tf = () => tf

    function draw(now: number): void {
      const s = state.current
      if (s.alpha > 0.02) { step(s.nodes, s.links, s.alpha); s.alpha *= 0.985 }
      tf = fit()
      ctx!.clearRect(0, 0, w, h)
      const focus = s.hover ?? s.sel
      const near = new Set<string>()
      if (focus) { near.add(focus); for (const [i, j] of s.links) { if (s.nodes[i].rel === focus) near.add(s.nodes[j].rel); if (s.nodes[j].rel === focus) near.add(s.nodes[i].rel) } }
      const P = (n: N): [number, number] => [n.x * tf.k + tf.ox, n.y * tf.k + tf.oy]
      // aristas
      for (const [i, j] of s.links) {
        const a = s.nodes[i], b = s.nodes[j]
        const lit = !!focus && (a.rel === focus || b.rel === focus)
        const [ax, ay] = P(a), [bx, by] = P(b)
        ctx!.beginPath(); ctx!.moveTo(ax, ay); ctx!.lineTo(bx, by)
        ctx!.strokeStyle = lit ? mix(accent, 80, 'transparent') : focus ? mix(muted, 8, 'transparent') : mix(muted, 26, 'transparent')
        ctx!.lineWidth = lit ? 1.4 : 0.8
        ctx!.stroke()
        // impulso que viaja del importador al importado: solo en las aristas resaltadas o, sin foco, en unas pocas
        if (!reduce && (lit || (!focus && (i + j) % 7 === 0))) {
          const t = ((now / 1900 + (i * 13 + j * 7) * 0.137) % 1)
          ctx!.beginPath(); ctx!.arc(ax + (bx - ax) * t, ay + (by - ay) * t, lit ? 2 : 1.6, 0, 6.283)
          ctx!.fillStyle = mix(accent, 90, 'transparent'); ctx!.fill()
        }
      }
      // nodos
      for (const n of s.nodes) {
        const [x, y] = P(n)
        const dim = !!focus && !near.has(n.rel)
        const base = n.hot ? accent : mix(muted, 70, accent)
        const pulse = !reduce && n.hot ? 1 + 0.12 * Math.sin(now / 700 + n.x) : 1
        const r = n.r * Math.min(1.4, Math.max(0.8, tf.k * 0.6)) * pulse
        if (n.hot && !dim) {
          const g = ctx!.createRadialGradient(x, y, r * 0.4, x, y, r * 3)
          g.addColorStop(0, mix(accent, 35, 'transparent')); g.addColorStop(1, mix(accent, 0, 'transparent'))
          ctx!.fillStyle = g; ctx!.beginPath(); ctx!.arc(x, y, r * 3, 0, 6.283); ctx!.fill()
        }
        ctx!.beginPath(); ctx!.arc(x, y, r, 0, 6.283)
        ctx!.fillStyle = dim ? mix(base, 25, 'transparent') : base; ctx!.fill()
        if (n.rel === s.sel) { ctx!.lineWidth = 2; ctx!.strokeStyle = fg; ctx!.stroke() }
      }
      // etiquetas: calientes, enfocados y vecinos; se omiten las que pisarían a otra
      ctx!.font = '11px var(--font, system-ui, sans-serif)'; ctx!.textAlign = 'center'
      const boxes: [number, number, number, number][] = []
      const order = [...s.nodes].sort((a, b) => Number(b.rel === focus) - Number(a.rel === focus) || b.deg - a.deg)
      for (const n of order) {
        const show = n.rel === focus || (focus ? near.has(n.rel) : n.hot)
        if (!show) continue
        const [x, y] = P(n)
        const tw = ctx!.measureText(n.label).width, ty = y + n.r + 13
        const bb: [number, number, number, number] = [x - tw / 2 - 2, ty - 10, x + tw / 2 + 2, ty + 3]
        if (n.rel !== focus && boxes.some((o) => bb[0] < o[2] && bb[2] > o[0] && bb[1] < o[3] && bb[3] > o[1])) continue
        boxes.push(bb)
        ctx!.fillStyle = mix(panel, 70, 'transparent'); ctx!.fillRect(bb[0], bb[1], bb[2] - bb[0], bb[3] - bb[1])
        ctx!.fillStyle = n.rel === focus ? fg : mix(fg, 80, muted); ctx!.fillText(n.label, x, ty)
      }
    }
    const loop = (now: number): void => { if (!document.hidden) draw(now); raf = requestAnimationFrame(loop) }
    if (reduce) { for (let i = 0; i < 40; i++) step(state.current.nodes, state.current.links, 0.1); draw(0) } else raf = requestAnimationFrame(loop)
    return () => { cancelAnimationFrame(raf); ro.disconnect() }
  }, [net])

  const pick = (e: React.MouseEvent<HTMLCanvasElement>): { n: N; x: number; y: number } | null => {
    const c = cv.current
    const tf = (c as unknown as { __tf?: () => { k: number; ox: number; oy: number } } | null)?.__tf?.()
    if (!c || !tf) return null
    const b = c.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top
    let best: { n: N; x: number; y: number; d: number } | null = null
    for (const n of state.current.nodes) {
      const x = n.x * tf.k + tf.ox, y = n.y * tf.k + tf.oy, d = Math.hypot(mx - x, my - y)
      if (d <= Math.max(9, n.r + 4) && (!best || d < best.d)) best = { n, x, y, d }
    }
    return best
  }

  const proj = usable.find((p) => p.id === pid)
  const sn = sel ? net?.nodes.find((n) => n.rel === sel) : null
  const hot = net?.found ? Math.max(3, Math.round(net.nodes.length * HOT_SHARE)) : 0

  return (
    <section className="asst-neural" aria-label="Red de conocimiento del proyecto">
      <header className="asst-neural-head">
        <div>
          <h2>Red de conocimiento</h2>
          <p>{proj ? <>Archivos más conectados de <b>{proj.name}</b> y cómo se apoyan entre sí.</> : 'Autoriza una carpeta para ver cómo se conecta tu proyecto.'}</p>
        </div>
        <div className="asst-neural-tools">
          {usable.length > 1 ? (
            <select value={pid ?? ''} aria-label="Proyecto" onChange={(e) => setPid(Number(e.target.value))}>
              {usable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          ) : null}
          {action}
        </div>
      </header>

      <div className="asst-neural-stage" ref={wrap}>
        {usable.length === 0 ? (
          <div className="asst-neural-msg">
            <p>Todavía no hay carpetas autorizadas.</p>
            <button className="btn sm" onClick={onManage}>Autorizar una carpeta</button>
          </div>
        ) : failed ? (
          <div className="asst-neural-msg" role="alert">
            <p>No se pudo cargar la red del proyecto.</p>
            <button className="btn sm" onClick={() => setTry((n) => n + 1)}>Reintentar</button>
          </div>
        ) : !net ? (
          <Skeleton label="Cargando la red" rows={3} />
        ) : !net.found ? (
          <div className="asst-neural-msg">
            <p>{net.reason || 'Sin datos para dibujar.'}</p>
            <button className="btn sm" onClick={onManage}>Preparar el proyecto para análisis</button>
          </div>
        ) : (
          <>
            <canvas
              ref={cv}
              className="asst-neural-cv"
              role="img"
              aria-label={`Red de ${net.nodes.length} archivos con ${net.edges.length} dependencias. Los archivos más importados aparecen resaltados.`}
              onMouseMove={(e) => { const p = pick(e); setHover(p ? { rel: p.n.rel, x: p.x, y: p.y } : null) }}
              onMouseLeave={() => setHover(null)}
              onClick={(e) => { const p = pick(e); setSel(p && p.n.rel !== sel ? p.n.rel : null) }}
              style={{ cursor: hover ? 'pointer' : 'default' }}
            />
            {hover ? <div className="asst-neural-tip" style={{ left: hover.x, top: hover.y }}>{hover.rel}</div> : null}
            <ul className="asst-neural-stats" aria-label="Resumen">
              <li><b>{net.totalFiles}</b> archivos de código</li>
              <li><b>{net.totalEdges}</b> dependencias</li>
              <li><b>{net.nodes.length}</b> en el mapa</li>
            </ul>
            <div className="asst-neural-legend" aria-hidden="true">
              <span><i className="hot" /> Muy conectado ({hot})</span>
              <span><i /> Archivo</span>
              <span><i className="ln" /> Depende de</span>
            </div>
            {sn ? (
              <div className="asst-neural-sel" role="status">
                <b>{sn.rel}</b>
                <small>{sn.in} lo importan · importa {sn.out}</small>
              </div>
            ) : null}
          </>
        )}
      </div>
      {net?.found ? <p className="asst-hint">Pasa el cursor para ver las conexiones de un archivo; haz clic para fijarlo. {net.truncated ? 'Se muestran solo los más conectados. ' : ''}Solo cuentan dependencias demostradas entre archivos del proyecto.</p> : null}
    </section>
  )
}
