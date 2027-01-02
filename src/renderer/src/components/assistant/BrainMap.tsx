import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalBrain, PersonalBrainNote, PersonalProject } from '../../../../shared/types'
import { useUi } from '../../ui'

type Vec = [number, number, number]
type Status = 'ok' | 'pend' | 'old' | 'code' | 'dark'
interface Node { key: string; label: string; at: Vec; st: Status; r: number }

const NAMES: Record<Status, string> = { ok: 'Confirmado por ti', pend: 'Propuesto, sin confirmar', old: 'Ya no coincide', code: 'Archivo con conocimiento', dark: 'Sin explicar' }
const COL_DARK: Record<Status, string> = { ok: '#4ff2d8', pend: '#ffb454', old: '#ff6b81', code: '#9d8cff', dark: '#4a5578' }
// sobre fondo claro los neones no se ven: mismos tonos, más oscuros
const COL_LIGHT: Record<Status, string> = { ok: '#0b9a87', pend: '#c97a0a', old: '#d62a4a', code: '#5b3fd9', dark: '#7a84a3' }
const pal = (): Record<Status, string> => (document.documentElement.dataset.theme === 'light' ? COL_LIGHT : COL_DARK)
const nameOf = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1)
const short = (s: string, n = 24): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

// corteza: nube de puntos sobre dos elipsoides con pliegues; la cara interior es plana, como la cisura
const surface = (side: number, u: number, v: number): Vec => {
  const r = 1 + 0.085 * Math.sin(9 * u + 3 * Math.sin(4 * v)) * Math.sin(7 * v + 2 * Math.sin(3 * u))
  const x = side * 0.92 + Math.sin(v) * Math.cos(u) * 1.08 * r
  return [side < 0 ? Math.min(x, -0.07) : Math.max(x, 0.07), -Math.cos(v) * 1.18 * r * (Math.cos(v) < -0.3 ? 0.9 : 1), Math.sin(v) * Math.sin(u) * 1.6 * r]
}
const CLOUD: [number, Vec][] = []
const WIRES: [number, Vec[]][] = []
for (const side of [-1, 1]) {
  for (let i = 0; i < 900; i++) CLOUD.push([side, surface(side, i * 2.39996, Math.acos(1 - (2 * (i + 0.5)) / 900))])
  for (let w = 1; w < 10; w++) WIRES.push([side, Array.from({ length: 61 }, (_, i) => surface(side, (i / 60) * Math.PI * 2, (w / 10) * Math.PI + 0.09 * Math.sin((i / 60) * Math.PI * 14 + w)))])
}
/** Posición estable dentro de un hemisferio: espiral áurea en capas, sin azar. */
const place = (side: number, i: number, n: number): Vec => {
  const t = (i + 0.5) / n, y = 1 - 2 * t, ring = Math.sqrt(1 - y * y), a = i * 2.39996, depth = 0.55 + 0.3 * ((i % 3) / 2)
  return [side * 0.95 + Math.cos(a) * ring * 0.85 * depth, y * 0.95 * depth, Math.sin(a) * ring * 1.35 * depth]
}

interface Props {
  projects: PersonalProject[]
  /** Lleva una pregunta a la caja de texto; sin conversación abierta no está. */
  onAsk?: (text: string) => void
  /** Cambia cuando pueden haber cambiado permisos, análisis o conocimiento. */
  rev: number
}

/** Cerebro 3D: a la izquierda lo que Nexu sabe del proyecto, a la derecha los archivos, y las conexiones demostrables entre ambos. */
export function BrainMap({ projects, onAsk, rev }: Props): ReactNode {
  const ui = useUi()
  const usable = projects.filter((p) => p.access !== 'none')
  const [pid, setPid] = useState<number | null>(null)
  const [data, setData] = useState<PersonalBrain | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState('')
  const [filter, setFilter] = useState<Status | null>(null)
  const [spin, setSpin] = useState(true)
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef({ yaw: -0.35, pitch: 0.18, zoom: 1, dirty: true })
  const hits = useRef<{ key: string; x: number; y: number; r: number }[]>([])
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null)

  useEffect(() => {
    setPid((cur) => (cur !== null && usable.some((p) => p.id === cur) ? cur : (usable[0]?.id ?? null)))
  }, [usable.map((p) => p.id).join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(async (): Promise<void> => {
    if (pid === null) return
    try {
      setData(await window.api.call('personal:pk-brain', pid))
      setErr('')
    } catch {
      setErr('No se pudo cargar el conocimiento.')
    }
  }, [pid])
  useEffect(() => { setData(null); setSel('') }, [pid])
  useEffect(() => { void load() }, [load, rev])

  const nodes = useMemo((): Node[] => {
    if (!data) return []
    const uses = new Map<string, number>()
    for (const n of data.notes) for (const f of n.files) uses.set(f, (uses.get(f) ?? 0) + 1)
    const old = new Set(data.notes.filter((n) => n.status === 'old').flatMap((n) => n.files))
    return [
      ...data.notes.map((n, i): Node => ({ key: n.key, label: short(n.text), at: place(-1, i, data.notes.length), st: n.status, r: 9 })),
      ...data.files.map((f, i): Node => ({ key: f.rel, label: nameOf(f.rel), at: place(1, i, data.files.length), st: old.has(f.rel) ? 'old' : uses.has(f.rel) ? 'code' : 'dark', r: 4.5 + Math.min(4, uses.get(f.rel) ?? 0) * 2 }))
    ]
  }, [data])
  useEffect(() => {
    if (nodes.length && !nodes.some((n) => n.key === sel)) setSel(nodes[0].key)
  }, [nodes, sel])

  useEffect(() => {
    const cv = canvas.current, g = cv?.getContext('2d')
    if (!cv || !g) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const byKey = new Map(nodes.map((n) => [n.key, n]))
    const links = (data?.notes ?? []).flatMap((n) => n.files.map((f) => [byKey.get(n.key), byKey.get(f)] as const)).filter((l): l is readonly [Node, Node] => !!l[0] && !!l[1])
    const lit = new Set([sel])
    for (const [a, b] of links) { if (a.key === sel) lit.add(b.key); if (b.key === sel) lit.add(a.key) }
    let frame = 0, last = 0, W = 0, H = 0, free = 0, ink = '#e8f1ff', back = '#05070f'
    const project = ([x, y, z]: Vec): { x: number; y: number; z: number; k: number } => {
      const { yaw, pitch, zoom } = view.current
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
      const x1 = x * cy + z * sy, z1 = -x * sy + z * cy
      const y1 = y * cp - z1 * sp, z2 = y * sp + z1 * cp
      const k = 6 / (6 - z2), u = Math.min(free / 5.4, H / 3.3) * zoom
      return { x: free / 2 + x1 * u * k, y: H / 2 + y1 * u * k, z: z2, k: k * Math.min(1.2, zoom) }
    }
    const near = (z: number): number => Math.max(0, Math.min(1, (z + 1.9) / 3.8))
    const bez = (a: Vec, b: Vec, t: number): Vec => {
      const c: Vec = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 0.75, (a[2] + b[2]) / 2 + 0.35]
      return [0, 1, 2].map((i) => (1 - t) * (1 - t) * a[i] + 2 * (1 - t) * t * c[i] + t * t * b[i]) as Vec
    }
    const draw = (time: number, moving: boolean): void => {
      const dpr = Math.min(1.5, devicePixelRatio || 1)
      W = cv.clientWidth; H = cv.clientHeight
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
      // el panel flota a la derecha: el cerebro se centra en lo que queda a la vista
      const panel = cv.parentElement?.querySelector<HTMLElement>('.orb-focus')?.offsetWidth ?? 0
      free = Math.max(Math.min(W, 260), W - panel)
      const css = getComputedStyle(cv)
      ink = css.color || ink
      back = css.getPropertyValue('--panel').trim() || back
      // tema claro: el texto es oscuro; los neones se oscurecen y los trazos finos ganan opacidad
      const light = document.documentElement.dataset.theme === 'light'
      if (light) ink = '#1d2340'
      const COL = light ? COL_LIGHT : COL_DARK
      const boost = light ? 4 : 1
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, W, H)
      const tint = (side: number): string => (light ? (side < 0 ? '0,140,125' : '95,65,215') : side < 0 ? '79,242,216' : '157,140,255')
      for (const [side, line] of WIRES) {
        const pts = line.map(project)
        g.strokeStyle = `rgba(${tint(side)},${0.1 * boost})`
        g.lineWidth = light ? 1.2 : 0.8
        g.beginPath()
        pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)))
        g.stroke()
      }
      for (const [side, pt] of CLOUD) {
        const p = project(pt), d = near(p.z)
        g.fillStyle = `rgba(${tint(side)},${Math.min(1, (0.12 + d * d * 0.6) * (light ? 1.6 : 1))})`
        const sz = (0.7 + d * 1.5) * (light ? 1.4 : 1)
        g.fillRect(p.x, p.y, sz, sz)
      }
      links.forEach(([a, b], j) => {
        const on = filter ? a.st === filter : a.key === sel || b.key === sel
        g.strokeStyle = on ? COL[a.st] : light ? 'rgba(70,85,150,.35)' : 'rgba(160,185,255,.18)'
        g.lineWidth = on ? 2 : 1
        g.beginPath()
        for (let i = 0; i <= 20; i++) { const p = project(bez(a.at, b.at, i / 20)); if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y) }
        g.stroke()
        if (on && moving) {
          for (const off of [0, 0.5]) {
            const p = project(bez(a.at, b.at, (time / 2600 + off + j * 0.13) % 1))
            g.fillStyle = light ? COL[a.st] : '#fff'; g.beginPath(); g.arc(p.x, p.y, 2.4 * p.k, 0, 7); g.fill()
          }
        }
      })
      hits.current = []
      for (const { n, p } of nodes.map((n) => ({ n, p: project(n.at) })).sort((a, b) => a.p.z - b.p.z)) {
        const r = n.r * p.k, d = near(p.z), c = COL[n.st]
        const off = filter ? n.st !== filter : !lit.has(n.key)
        g.globalAlpha = (off ? 0.55 : 1) * (0.55 + 0.45 * d)
        const glow = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.8)
        glow.addColorStop(0, c + (n.st === 'dark' ? '22' : '66')); glow.addColorStop(1, c + '00')
        g.fillStyle = glow; g.beginPath(); g.arc(p.x, p.y, r * 2.8, 0, 7); g.fill()
        const ball = g.createRadialGradient(p.x - r * 0.35, p.y - r * 0.4, r * 0.1, p.x, p.y, r)
        ball.addColorStop(0, '#fff'); ball.addColorStop(0.35, c); ball.addColorStop(1, '#0a0f22')
        g.fillStyle = n.st === 'pend' ? '#0a0f22' : ball
        g.beginPath(); g.arc(p.x, p.y, r, 0, 7); g.fill()
        if (n.st === 'pend') { g.setLineDash([3, 3]); g.strokeStyle = c; g.lineWidth = 2; g.stroke(); g.setLineDash([]) }
        if (n.key === sel && !filter) { g.strokeStyle = ink; g.lineWidth = 1.5; g.beginPath(); g.arc(p.x, p.y, r + 4, 0, 7); g.stroke() }
        // con muchos nodos solo se rotula lo relacionado con la selección y lo que queda delante
        if (!off || (d > 0.78 && nodes.length < 40)) {
          g.font = `${n.key === sel ? '700 ' : ''}${Math.max(10, 11.5 * p.k)}px "Segoe UI",sans-serif`
          g.textAlign = 'center'; g.lineWidth = 4; g.strokeStyle = back; g.strokeText(n.label, p.x, p.y + r + 15)
          g.fillStyle = ink; g.fillText(n.label, p.x, p.y + r + 15)
        }
        g.globalAlpha = 1
        hits.current.push({ key: n.key, x: p.x, y: p.y, r: r + 6 })
      }
      for (const [text, at, c] of [['LO QUE SABE', [-1.2, -1.55, 0], COL.ok], ['LO QUE TIENE', [1.2, -1.55, 0], COL.code]] as [string, Vec, string][]) {
        const p = project(at)
        g.font = '11px ui-monospace,Consolas,monospace'; g.textAlign = 'center'; g.fillStyle = c; g.fillText(text, p.x, p.y)
      }
    }
    // a 30 fotogramas como mucho, y quieto cuando no se mira (otra ventana, animaciones desactivadas): no gasta GPU de balde
    const tick = (time: number): void => {
      frame = requestAnimationFrame(tick)
      if (document.hidden || time - last < 33) return
      const moving = !reduced && document.documentElement.dataset.motion !== 'off' && document.hasFocus()
      if (!moving && !view.current.dirty) return
      if (moving && spin && !drag.current) view.current.yaw += Math.min(60, time - last) * 0.00012
      last = time
      view.current.dirty = false
      draw(time, moving)
    }
    view.current.dirty = true
    frame = requestAnimationFrame(tick)
    const redraw = (): void => { view.current.dirty = true }
    const ro = new ResizeObserver(redraw)
    ro.observe(cv)
    const wheel = (e: WheelEvent): void => {
      e.preventDefault()
      view.current.zoom = Math.max(0.65, Math.min(1.7, view.current.zoom * (e.deltaY > 0 ? 0.92 : 1.08)))
      redraw()
    }
    cv.addEventListener('wheel', wheel, { passive: false })
    return () => { cancelAnimationFrame(frame); ro.disconnect(); cv.removeEventListener('wheel', wheel) }
  }, [nodes, data, sel, filter, spin])

  const under = (e: React.PointerEvent): string | undefined => {
    const b = canvas.current!.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top
    return [...hits.current].reverse().find((h) => Math.hypot(h.x - x, h.y - y) <= h.r)?.key
  }
  const turn = (yaw: number, pitch: number): void => {
    view.current.yaw += yaw
    view.current.pitch = Math.max(-1.1, Math.min(1.1, view.current.pitch + pitch))
    view.current.dirty = true
  }

  const note = data?.notes.find((n) => n.key === sel)
  const file = data?.files.find((f) => f.rel === sel)
  const about = file ? data!.notes.filter((n) => n.files.includes(file.rel)) : []
  const resolve = async (n: PersonalBrainNote, action: 'confirm' | 'reject', resolution?: 'replace' | 'keep-both'): Promise<void> => {
    await ui.run('personal:pk-resolve', n.id, action, resolution ? { resolution } : undefined)
    await load()
  }
  const retract = async (n: PersonalBrainNote): Promise<void> => {
    if (!(await ui.confirm(`Se retirará «${short(n.text, 80)}» de lo que Nexu sabe. El historial se conserva.`, { title: 'Retirar conocimiento', confirmLabel: 'Retirar', danger: true }))) return
    await ui.run('personal:pk-retract', pid!, n.id)
    await load()
  }
  const count = (st: Status): number => nodes.filter((n) => n.st === st).length
  const empty = pid === null ? 'Autoriza una carpeta de proyecto para ver su cerebro.' : err || (data && !data.found ? data.reason : '')

  return (
    <section className="orb brain" aria-label="Cerebro del proyecto">
      <div className="orb-bar">
        {usable.length > 1 ? (
          <select value={pid ?? ''} aria-label="Proyecto" onChange={(e) => setPid(Number(e.target.value))}>
            {usable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        ) : usable[0] ? <span className="asst-chip">{usable[0].name}</span> : null}
        {data?.found ? <span className="asst-stat"><b>{data.explained}</b> de {data.totalFiles} archivos explicados</span> : null}
        {(['pend', 'old', 'dark'] as const).map((st) => (
          <button key={st} type="button" className="brain-chip" aria-pressed={filter === st} style={{ color: pal()[st] }} onClick={() => setFilter((f) => (f === st ? null : st))}>
            <i aria-hidden="true" />
            <span>{st === 'pend' ? 'Por confirmar' : st === 'old' ? 'Desactualizado' : 'Zonas a oscuras'} · {count(st)}</span>
          </button>
        ))}
        {nodes.length ? (
          <select className="brain-go" aria-label="Ir a un elemento" value={sel} onChange={(e) => { setFilter(null); setSel(e.target.value) }}>
            <optgroup label="Lo que sabe">{data!.notes.map((n) => <option key={n.key} value={n.key}>{short(n.text, 60)}</option>)}</optgroup>
            <optgroup label="Archivos">{data!.files.map((f) => <option key={f.rel} value={f.rel}>{f.rel}</option>)}</optgroup>
          </select>
        ) : null}
      </div>
      <div className="orb-stage">
        <canvas
          ref={canvas}
          tabIndex={0}
          role="img"
          aria-label="Cerebro en 3D: arrastra o usa las flechas para girarlo"
          onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: 0 }; e.currentTarget.setPointerCapture(e.pointerId) }}
          onPointerMove={(e) => {
            const d = drag.current
            if (!d) { e.currentTarget.style.cursor = under(e) ? 'pointer' : 'grab'; return }
            const dx = e.clientX - d.x, dy = e.clientY - d.y
            drag.current = { x: e.clientX, y: e.clientY, moved: d.moved + Math.abs(dx) + Math.abs(dy) }
            turn(dx * 0.007, dy * 0.006)
          }}
          onPointerUp={(e) => {
            const click = !!drag.current && drag.current.moved < 5
            drag.current = null
            if (!click) return
            // un clic detiene el giro para leer; otro en el vacío lo reanuda. Pasar el cursor no lo frena
            const key = under(e)
            if (key) { setFilter(null); setSel(key); setSpin(false) } else setSpin((s) => !s)
          }}
          onKeyDown={(e) => {
            const step = ({ ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0], ArrowUp: [0, -0.12], ArrowDown: [0, 0.12] } as Record<string, [number, number]>)[e.key]
            if (step) { e.preventDefault(); turn(...step) }
          }}
        />
        {empty ? <p className="asst-hint asst-neural-empty">{empty}</p> : !data ? <div className="asst-neural-loading" role="status">Cargando…</div> : null}
        {note ? (
          <aside className="orb-focus" aria-live="polite">
            <small style={{ color: pal()[note.status] }}>{NAMES[note.status]}</small>
            <p className="brain-text">{note.text}</p>
            <small>{note.files.length ? 'Se apoya en' : 'No nombra ningún archivo'}</small>
            <div className="orb-acts">
              {note.files.map((f) => <button key={f} type="button" title={f} onClick={() => setSel(f)}>{nameOf(f)}</button>)}
            </div>
            {note.missing.length ? <p className="asst-hint">Ya no está en el proyecto: {note.missing.join(', ')}</p> : null}
            {note.pending ? (
              <>
                {note.conflictWith ? <p className="asst-hint">Choca con: «{note.conflictText}»</p> : null}
                <div className="orb-acts">
                  {note.conflictWith ? (
                    <>
                      <button type="button" onClick={() => void resolve(note, 'confirm', 'replace')}>Reemplazar lo actual</button>
                      <button type="button" onClick={() => void resolve(note, 'confirm', 'keep-both')}>Conservar ambos</button>
                    </>
                  ) : <button type="button" onClick={() => void resolve(note, 'confirm')}>Sí, recordarlo</button>}
                  <button type="button" onClick={() => void resolve(note, 'reject')}>No</button>
                </div>
              </>
            ) : (
              <div className="orb-acts"><button type="button" onClick={() => void retract(note)}>Retirar</button></div>
            )}
          </aside>
        ) : file ? (
          <aside className="orb-focus" aria-live="polite">
            <small>{about.length ? 'Archivo con conocimiento' : 'Sin explicar'}</small>
            <h3>{nameOf(file.rel)}</h3>
            <code>{file.rel}</code>
            <p className="asst-hint">{about.length ? 'Lo que se sabe de él:' : 'Nadie ha explicado este archivo.'}</p>
            <div className="orb-acts">
              {about.map((n) => <button key={n.key} type="button" onClick={() => setSel(n.key)}>{short(n.text, 60)}</button>)}
              {onAsk ? <button type="button" onClick={() => onAsk(`Explica qué hace ${file.rel}`)}>Preguntar por este archivo</button> : null}
            </div>
          </aside>
        ) : null}
        <div className="brain-foot">
          <button type="button" className="asst-chip" aria-pressed={!spin} onClick={() => setSpin((s) => !s)}>{spin ? 'Pausar giro' : 'Girar'}</button>
          {data?.found && !data.notes.length ? <span>Aún no hay nada confirmado: lo que confirmes aparecerá a la izquierda.</span> : null}
        </div>
      </div>
    </section>
  )
}
