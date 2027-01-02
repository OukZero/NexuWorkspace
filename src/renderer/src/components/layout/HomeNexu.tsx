import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useDB } from '../../store'
import { useUi } from '../../ui'
import { G } from '../plaza/glyphs'

// perfil lateral de un cerebro (frente a la izquierda); los nodos rellenan el contorno con volumen
const PROFILE = [[-1.45, 0.05], [-1.38, -0.4], [-1.05, -0.72], [-0.55, -0.93], [0.05, -0.98], [0.65, -0.88], [1.15, -0.6], [1.45, -0.15], [1.4, 0.25], [1.05, 0.45], [0.75, 0.42], [0.95, 0.62], [0.7, 0.82], [0.35, 0.7], [0.22, 0.55], [0.3, 1.12], [0.05, 1.15], [-0.08, 0.55], [-0.45, 0.62], [-0.95, 0.52], [-1.3, 0.34]]
type Vec = [number, number, number]

function mesh(): { pts: Vec[]; edges: [number, number][] } {
  const inside = (x: number, y: number): boolean => PROFILE.reduce((r, [x1, y1], i) => {
    const [x2, y2] = PROFILE[(i + 1) % PROFILE.length]
    return y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !r : r
  }, false)
  const pts: Vec[] = []
  PROFILE.forEach(([x1, y1], i) => {
    const [x2, y2] = PROFILE[(i + 1) % PROFILE.length], n = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 0.16)
    for (let k = 0; k < n; k++) pts.push([x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n, 0])
  })
  for (let i = 1; pts.length < 260 && i < 4000; i++) {
    const x = -1.45 + 2.9 * ((i * 0.754877) % 1), y = -0.98 + 2.13 * ((i * 0.56984) % 1)
    if (!inside(x, y)) continue
    const depth = y > 0.6 ? 0.12 : 0.75 * Math.sqrt(Math.max(0.06, 1 - (x / 1.55) ** 2 - ((y + 0.15) / 1.05) ** 2))
    pts.push([x, y, (i % 2 ? 1 : -1) * depth * (i % 5 ? 1 : 0.5)])
  }
  const edges: [number, number][] = []
  pts.forEach((a, i) => pts.map((b, j) => [j, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])]).sort((p, q) => p[1] - q[1]).slice(1, 5).forEach(([j]) => { if (j > i) edges.push([i, j]) }))
  return { pts, edges }
}
let MESH: ReturnType<typeof mesh> | null = null

/** Red en forma de cerebro con los colores del tema. Se queda quieta sin foco o con las animaciones apagadas. */
export function NetBrain(): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current, g = cv?.getContext('2d')
    if (!cv || !g) return
    const { pts, edges } = (MESH ??= mesh())
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    let frame = 0, last = 0, drawn = ''
    const tick = (t: number): void => {
      frame = requestAnimationFrame(tick)
      if (document.hidden || t - last < 50) return
      last = t
      const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(1.5, devicePixelRatio || 1)
      const css = getComputedStyle(cv)
      const a1 = css.getPropertyValue('--accent').trim() || '#2f86ff', a3 = css.getPropertyValue('--accent3').trim() || '#8b5cf6'
      const moving = !reduced && document.documentElement.dataset.motion !== 'off' && document.hasFocus()
      const key = `${W}x${H}${a1}${a3}`
      if (!moving && key === drawn) return
      drawn = key
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr) }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, W, H)
      const a = moving ? Math.sin(t / 3600) * 0.55 : 0.25, s = Math.min(W / 3.5, H / 2.5)
      const P = pts.map(([x, y, z]) => {
        const x1 = x * Math.cos(a) + z * Math.sin(a), z1 = -x * Math.sin(a) + z * Math.cos(a)
        return [W / 2 + x1 * s, H / 2 + y * s, Math.max(0, Math.min(1, (z1 + 1.1) / 2.2))]
      })
      const hue = (x: number): string => (x < W * 0.58 ? a1 : a3)
      g.lineWidth = 0.8
      for (const [i, j] of edges) {
        const p = P[i], q = P[j]
        g.globalAlpha = 0.08 + 0.5 * p[2] * q[2]
        g.strokeStyle = hue((p[0] + q[0]) / 2)
        g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke()
      }
      P.forEach(([x, y, z], i) => {
        g.globalAlpha = 0.3 + z * 0.7
        g.fillStyle = i % 11 ? hue(x) : css.color
        g.beginPath(); g.arc(x, y, 0.8 + z * 1.6, 0, 7); g.fill()
      })
      g.globalAlpha = 0.35
      g.lineWidth = 1
      g.strokeStyle = a1
      for (const tilt of [-0.18, 0.2]) { g.beginPath(); g.ellipse(W / 2, H / 2, s * 1.62, s * 0.42, tilt, 0, 7); g.stroke() }
      g.globalAlpha = 1
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])
  return <canvas ref={ref} aria-hidden="true" />
}

// el resumen recorre el proyecto entero: se pide una vez y se reutiliza unos minutos
let cache: { at: number; text: string } | null = null

/** Cabecera «Nexu AI»: qué sabe del primer proyecto autorizado y acceso al chat. */
export function useBrainInfo(enabled: boolean): string {
  const [info, setInfo] = useState(cache?.text ?? '')
  useEffect(() => {
    if (!enabled || (cache && Date.now() - cache.at < 300_000)) return
    let off = false
    void (async () => {
      try {
        const p = (await window.api.call('personal:projects')).find((x) => x.access !== 'none')
        if (!p) return
        const b = await window.api.call('personal:pk-brain', p.id)
        const pending = b.notes.filter((n) => n.pending).length
        const text = b.found ? `${p.name} · ${b.explained} de ${b.totalFiles} archivos explicados${pending ? ` · ${pending} por confirmar` : ''}` : `${p.name} · sin explorar todavía`
        cache = { at: Date.now(), text }
        if (!off) setInfo(text)
      } catch { /* sin resumen: la tarjeta funciona igual */ }
    })()
    return () => { off = true }
  }, [enabled])
  return enabled ? info : ''
}

export function NexuPortability(): ReactNode {
  const ui = useUi()
  if (useDB().settings.personalAi !== true) return null
  return (
    <section className="hv2-card nx-port">
      <G n="download" size={30} />
      <div>
        <b>Portabilidad del conocimiento</b>
        <span>Exporta e importa lo que Nexu sabe para continuar en cualquier equipo.</span>
      </div>
      <button
        type="button"
        className="btn"
        onClick={() => {
          sessionStorage.setItem('asst.open', 'portability')
          ui.go('assistant')
        }}
      >
        Gestionar →
      </button>
    </section>
  )
}
