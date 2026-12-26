import type { CSSProperties, ReactNode } from 'react'
import catSheet from '../../assets/pets/cat.png'
import dogSheet from '../../assets/pets/dog.png'
import dragonSheet from '../../assets/pets/dragon.png'
import pikachuSheet from '../../assets/pets/pikachu.png'
import parrotSheet from '../../assets/pets/parrot.png'

/** Prendas de la mascota (ids de PET_HATS/PET_WEARS/PET_NECKS). */
export interface PetLook { hat?: string; wear?: string; neck?: string }

/**
 * Mascotas de la plaza en pixel art (rejilla de 48 × 40, un píxel = 1 unidad del viewBox), mirando a la derecha;
 * el volteo lo hace el CSS con `data-face`. Cada pieza (cola, patas, torso, cabeza, orejas, alas) es su propio grupo
 * con el pivote ya puesto en la articulación: `extra.css` las mueve según `data-st` / `data-walk` sin re-renderizar.
 * Los dibujos se generan una vez por animal (lienzo `Cv` con contorno automático) y se reutilizan.
 */
const OL = '#12142a'

/* ───────────── Lienzo de píxeles ───────────── */
type Fn = (dx: number, dy: number) => string

class Cv {
  g: string[][]
  constructor(public x0: number, public y0: number, public w: number, public h: number) {
    this.g = Array.from({ length: h }, () => Array<string>(w).fill(' '))
  }
  at(x: number, y: number): string {
    const i = Math.floor(x) - this.x0, j = Math.floor(y) - this.y0
    return i >= 0 && j >= 0 && i < this.w && j < this.h ? this.g[j][i] : ' '
  }
  /** `only`: pinta solo donde ya hay algo (marcas del pelaje, sombras). */
  p(x: number, y: number, c: string, only = false): this {
    const i = Math.floor(x) - this.x0, j = Math.floor(y) - this.y0
    if (i >= 0 && j >= 0 && i < this.w && j < this.h && (!only || this.g[j][i] !== ' ')) this.g[j][i] = c
    return this
  }
  r(x: number, y: number, w: number, h: number, c: string, only = false): this {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.p(x + i, y + j, c, only)
    return this
  }
  e(cx: number, cy: number, rx: number, ry: number, c: string | Fn, only = false): this {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry
        if (dx * dx + dy * dy <= 1) {
          const k = typeof c === 'string' ? c : c(dx, dy)
          if (k !== ' ') this.p(x, y, k, only)
        }
      }
    }
    return this
  }
  /** Línea con pincel cuadrado de `t` píxeles. */
  l(x0: number, y0: number, x1: number, y1: number, t: number, c: string): this {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1)
    for (let i = 0; i <= n; i++) this.r(Math.round(x0 + ((x1 - x0) * i) / n - (t - 1) / 2), Math.round(y0 + ((y1 - y0) * i) / n - (t - 1) / 2), t, t, c)
    return this
  }
  /** Filas centradas en `cx` (orejas, picos, conos): `widths[i]` es el ancho de la fila i desde `top`. */
  t(cx: number, top: number, widths: number[], c: string): this {
    widths.forEach((w, i) => this.r(cx - Math.floor(w / 2), top + i, w, 1, c))
    return this
  }
  /** Contorno oscuro de un píxel alrededor de todo lo dibujado. */
  out(): this {
    const n = this.g.map((row) => row.slice())
    for (let j = 0; j < this.h; j++) {
      for (let i = 0; i < this.w; i++) {
        if (this.g[j][i] !== ' ') continue
        if ((j > 0 && this.g[j - 1][i] !== ' ') || (j < this.h - 1 && this.g[j + 1][i] !== ' ') || (i > 0 && this.g[j][i - 1] !== ' ') || (i < this.w - 1 && this.g[j][i + 1] !== ' ')) n[j][i] = 'o'
      }
    }
    this.g = n
    return this
  }
  mask(): { set: Set<string>; box: Box } {
    const set = new Set<string>()
    let x1 = 1e9, y1 = 1e9, x2 = -1, y2 = -1
    this.g.forEach((row, j) => row.forEach((ch, i) => {
      if (ch === ' ') return
      const x = this.x0 + i, y = this.y0 + j
      set.add(`${x},${y}`)
      x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y)
    }))
    return { set, box: { x: x1, y: y1, w: x2 - x1 + 1, h: y2 - y1 + 1 } }
  }
  node(pal: Record<string, string>): ReactNode {
    const out: ReactNode[] = []
    this.g.forEach((row, j) => {
      let i = 0
      while (i < this.w) {
        const c = row[i]
        if (c === ' ') { i++; continue }
        let k = i
        while (k < this.w && row[k] === c) k++
        const fill = c === 'o' ? OL : pal[c]
        if (fill) out.push(<rect key={`${j}-${i}`} x={this.x0 + i} y={this.y0 + j} width={k - i} height={1} fill={fill} />)
        i = k
      }
    })
    return <g>{out}</g>
  }
}

interface Box { x: number; y: number; w: number; h: number }
/** Dónde van las prendas: `h` = cabeza (centro, parte alta y radio), `n` = cuello, `box` = caja del torso. */
interface Anchor { h: { x: number; top: number; r: number }; n: { x: number; y: number }; box: Box }

const mixHex = (hex: string, to: number, t: number): string => {
  const n = parseInt(hex.slice(1), 16)
  if (Number.isNaN(n) || hex.length !== 7) return hex
  const ch = (sh: number): string => Math.round(((n >> sh) & 255) * (1 - t) + to * t).toString(16).padStart(2, '0')
  return `#${ch(16)}${ch(8)}${ch(0)}`
}
const shade = (hex: string, t = 0.22): string => mixHex(hex, 0, t)
const light = (hex: string, t = 0.28): string => mixHex(hex, 255, t)
/** Pivote de una pieza articulada (en coordenadas del viewBox). */
const piv = (x: number, y: number): CSSProperties => ({ transformBox: 'view-box', transformOrigin: `${x}px ${y}px` })
const known = (v?: string): v is string => !!v && v !== 'ninguno'

/* ───────────── Especies ───────────── */
type Kind = 'cat' | 'dog' | 'rabbit' | 'fox' | 'hamster' | 'mouse' | 'dragon'
interface Q { kind: Kind; fur: string; belly: string; dark: string; paw: string }

const QUADS: Record<string, Q> = {
  '🐱': { kind: 'cat', fur: '#e8a05a', belly: '#fff0dc', dark: '#b8692a', paw: '#fff0dc' },
  '🐶': { kind: 'dog', fur: '#cf9f6c', belly: '#f7e4cb', dark: '#7a4a2e', paw: '#f7e4cb' },
  '🐰': { kind: 'rabbit', fur: '#f3efec', belly: '#ffffff', dark: '#e8b4c0', paw: '#ffffff' },
  '🦊': { kind: 'fox', fur: '#e5702a', belly: '#fff4e6', dark: '#3a2216', paw: '#3a2216' },
  '🐹': { kind: 'hamster', fur: '#ebc791', belly: '#fff3de', dark: '#c48a4a', paw: '#fff3de' },
  '🐭': { kind: 'mouse', fur: '#b9bdca', belly: '#e6e8ef', dark: '#f1a9b8', paw: '#f1a9b8' },
  '🐲': { kind: 'dragon', fur: '#3fae6a', belly: '#d7f2b8', dark: '#e0a526', paw: '#e0a526' }
}

interface Geo {
  b: { cx: number; cy: number; rx: number; ry: number }
  legs: [number, number, number, number] // trasera cercana, trasera lejana, delantera cercana, delantera lejana
  H: { hx: number; hy: number; rx: number; ry: number; m: { x: number; y: number; rx: number; ry: number }; eye: [number, number]; nose: [number, number, number, number, string] }
  tail: [number, number]
  neck: [number, number]
}
const GEO: Record<Kind, Geo> = {
  cat: { b: { cx: 19, cy: 22, rx: 12, ry: 7 }, legs: [9, 14, 26, 29], H: { hx: 35, hy: 19, rx: 6.5, ry: 5.5, m: { x: 39.5, y: 21, rx: 3, ry: 2.2 }, eye: [37, 17], nose: [41, 19, 2, 1, 'p'] }, tail: [8, 23], neck: [33, 24] },
  dog: { b: { cx: 19, cy: 22, rx: 12.5, ry: 7.5 }, legs: [9, 14, 26, 29], H: { hx: 35, hy: 18.5, rx: 6.5, ry: 6, m: { x: 40.5, y: 21, rx: 4.2, ry: 3 }, eye: [37, 16], nose: [43, 19, 2, 2, 'k'] }, tail: [8, 21], neck: [33, 24] },
  rabbit: { b: { cx: 19, cy: 23, rx: 11, ry: 7.5 }, legs: [10, 15, 25, 28], H: { hx: 35, hy: 19.5, rx: 6, ry: 5.5, m: { x: 39.5, y: 22, rx: 3, ry: 2.3 }, eye: [37, 17], nose: [41, 20, 2, 1, 'p'] }, tail: [8, 25], neck: [33, 25] },
  fox: { b: { cx: 19, cy: 22, rx: 12, ry: 6.5 }, legs: [9, 14, 26, 29], H: { hx: 35, hy: 19, rx: 6, ry: 5, m: { x: 41, y: 21.5, rx: 4.6, ry: 2.3 }, eye: [37, 17], nose: [44, 21, 2, 2, 'k'] }, tail: [8, 23], neck: [33, 24] },
  hamster: { b: { cx: 20, cy: 24, rx: 12.5, ry: 8 }, legs: [11, 16, 26, 29], H: { hx: 34, hy: 20.5, rx: 7.5, ry: 7, m: { x: 39.5, y: 23, rx: 3, ry: 2.4 }, eye: [37, 18], nose: [41, 21, 2, 1, 'p'] }, tail: [8, 26], neck: [32, 27] },
  mouse: { b: { cx: 19, cy: 25, rx: 10, ry: 5.5 }, legs: [10, 14, 24, 27], H: { hx: 34, hy: 22.5, rx: 5, ry: 4.5, m: { x: 39, y: 24, rx: 3.6, ry: 2 }, eye: [36, 21], nose: [41, 23, 2, 1, 'p'] }, tail: [9, 28], neck: [32, 26] },
  dragon: { b: { cx: 19.5, cy: 22, rx: 13, ry: 7 }, legs: [10, 15, 27, 30], H: { hx: 35, hy: 18, rx: 6.5, ry: 5.5, m: { x: 40.5, y: 20.5, rx: 4.5, ry: 3 }, eye: [37, 15], nose: [43, 19, 1, 1, 'D'] }, tail: [8, 24], neck: [33, 23] }
}

type Pal = Record<string, string>
const palOf = (q: Q): Pal => ({
  f: q.fur, h: light(q.fur), s: shade(q.fur, 0.2), b: q.belly, B: shade(q.belly, 0.12), d: q.dark, D: shade(q.dark, 0.35),
  p: '#f4a3b5', w: '#ffffff', y: '#ffd166', P: q.paw, t: shade(q.paw, 0.3), k: OL
})
const farPal = (p: Pal): Pal => ({ ...p, f: p.s, h: p.s, s: shade(p.s, 0.18), b: p.B, P: shade(p.P, 0.2), t: shade(p.P, 0.4) })

const bodyFn: Fn = (dx, dy) => (dy > 0.62 && Math.abs(dx) < 0.8 ? 'b' : dy > 0.45 ? 's' : dy < -0.5 ? 'h' : 'f')
const headFn: Fn = (dx, dy) => (dy < -0.55 ? 'h' : dy > 0.6 ? 's' : 'f')

/** Pata: 4 de ancho, pie con un dedo marcado; sale del cuerpo y llega al suelo (y = 35). */
const legCv = (x: number, top: number): Cv => {
  const c = new Cv(x - 1, top - 1, 8, 35 - top + 2)
  c.r(x, top, 4, 35 - top, 'f').r(x + 3, top, 1, 35 - top, 's').r(x, top, 1, Math.max(0, 35 - top - 2), 'h')
  c.r(x, 33, 5, 2, 'P').p(x + 3, 34, 't')
  return c.out()
}

interface Built { under: ReactNode; torso: ReactNode; front: ReactNode; near: ReactNode; head: ReactNode; mask: Set<string>; a: Anchor; hp: [number, number]; tp: [number, number] }

const cache = new Map<string, unknown>()
const memo = <T,>(k: string, f: () => T): T => {
  if (!cache.has(k)) cache.set(k, f())
  return cache.get(k) as T
}

/* ── Cola ── */
function tailOf(k: Kind, P: Pal): ReactNode {
  const c = new Cv(0, 4, 16, 36)
  switch (k) {
    case 'cat':
      c.l(8, 23, 4, 21, 2, 'f').l(4, 21, 3, 14, 2, 'f').l(3, 14, 5, 9, 2, 'f')
      c.r(3, 12, 3, 1, 'd', true).r(3, 10, 3, 1, 'd', true).p(5, 9, 'd', true).p(5, 10, 'd', true)
      break
    case 'dog':
      c.l(8, 21, 4, 16, 3, 'f').l(4, 16, 4, 13, 2, 'f').p(4, 13, 'b').p(5, 13, 'b')
      break
    case 'rabbit':
      c.e(6.5, 25, 3.5, 3.5, (dx, dy) => (dy < -0.3 ? 'w' : 'B'))
      break
    case 'fox':
      c.e(5, 20, 4.6, 6.5, (dx, dy) => (dy < -0.5 ? 'b' : dy > 0.55 ? 'd' : dx > 0.3 ? 's' : 'f'))
      break
    case 'hamster':
      c.e(7, 26, 2.5, 2.5, 'f')
      break
    case 'mouse':
      c.l(9, 28, 5, 30, 1, 'p').l(5, 30, 3, 33, 1, 'p').l(3, 33, 5, 35, 1, 'p')
      break
    case 'dragon':
      c.l(8, 24, 4, 26, 4, 'f').l(4, 26, 2, 22, 3, 'f').e(2, 19.5, 2.6, 2.8, 'd')
      c.r(5, 25, 1, 3, 's', true)
      break
  }
  return c.out().node(P)
}

/* ── Cabeza: orejas, cráneo, hocico, cara ── */
function ear(c: Cv, cx: number, top: number, widths: number[], fill: string, inner?: [number, number, number]): Cv {
  c.t(cx, top, widths, fill)
  if (inner) for (let i = 0; i < inner[2]; i++) c.p(cx, inner[1] + i, inner[0] === 0 ? 'p' : 'D')
  return c
}
const headCv = (): Cv => new Cv(24, 2, 26, 30)

function headOf(k: Kind, P: Pal, g: Geo): ReactNode {
  const { hx, hy, rx, ry, m, eye, nose } = g.H
  const earG = (c: Cv, px: number, py: number, cls = 'pet-ear'): ReactNode => <g className={cls} style={piv(px, py)}>{c.out().node(P)}</g>
  const behind: ReactNode[] = []
  const frontEars: ReactNode[] = []
  switch (k) {
    case 'cat':
      behind.push(earG(ear(headCv(), 31, 10, [1, 3, 3, 5, 5, 5], 'f', [0, 12, 3]), 31, 15))
      behind.push(earG(ear(headCv(), 38, 10, [1, 3, 3, 5, 5, 5], 'f', [0, 12, 3]), 38, 15))
      break
    case 'fox':
      behind.push(earG(ear(headCv(), 31, 8, [1, 2, 3, 4, 5, 5, 5, 5], 'f', [1, 11, 4]).r(30, 8, 2, 3, 'D'), 31, 15))
      behind.push(earG(ear(headCv(), 38, 8, [1, 2, 3, 4, 5, 5, 5, 5], 'f', [1, 11, 4]).r(37, 8, 2, 3, 'D'), 38, 15))
      break
    case 'rabbit': {
      const c1 = headCv().e(32.5, 8.5, 2.4, 7, 'f').e(32.5, 9, 1, 5, 'p')
      const c2 = headCv().e(37.5, 8.5, 2.4, 7, 'f').e(37.5, 9, 1, 5, 'p')
      behind.push(earG(c1, 32.5, 14), earG(c2, 37.5, 14))
      break
    }
    case 'hamster':
      behind.push(earG(headCv().e(29.5, 14.5, 2.8, 2.8, 'd').e(29.5, 14.8, 1.4, 1.4, 'p'), 30, 16), earG(headCv().e(37.5, 14.5, 2.8, 2.8, 'd').e(37.5, 14.8, 1.4, 1.4, 'p'), 37, 16))
      break
    case 'mouse':
      behind.push(earG(headCv().e(30.5, 17.5, 3.6, 3.6, 'f').e(30.5, 17.8, 2.2, 2.2, 'p'), 31, 20), earG(headCv().e(37.5, 17.5, 3.6, 3.6, 'f').e(37.5, 17.8, 2.2, 2.2, 'p'), 37, 20))
      break
    case 'dragon':
      behind.push(earG(headCv().t(30, 9, [1, 2, 2, 3, 3], 'd').r(29, 13, 3, 2, 'd'), 30, 15, 'pet-ear'))
      behind.push(earG(headCv().t(36, 9, [1, 2, 2, 3, 3], 'd').r(35, 13, 3, 2, 'd'), 36, 15, 'pet-ear'))
      break
    case 'dog':
      frontEars.push(earG(headCv().e(31.5, 20, 2.9, 5, (dx, dy) => (dy < -0.5 ? 'd' : 'D')), 31.5, 15, 'pet-ear flop'))
      break
  }
  const skull = headCv().e(hx, hy, rx, ry, headFn)
  // hocico
  skull.e(m.x, m.y, m.rx, m.ry, (dx, dy) => (dy > 0.5 ? 'B' : 'b'))
  if (k === 'fox') { skull.e(hx + 1, hy + 3, 4.5, 2.3, 'b', true).r(30, 18, 3, 3, 'b', true) }
  if (k === 'cat') { skull.r(33, 14, 1, 2, 'd', true).r(35, 14, 1, 2, 'd', true).r(37, 14, 1, 2, 'd', true) }
  if (k === 'dog') { skull.e(36.5, 15.5, 3, 3, 'd', true) }
  if (k === 'hamster') { skull.e(hx - 1, hy - 3, 5, 2, 'd', true) }
  if (k === 'rabbit') { skull.p(hx - 2, hy + 3, 'p'); skull.p(hx - 3, hy + 3, 'p') }
  skull.out()
  // nariz, boca, mejilla y bigotes: encima del contorno
  skull.r(nose[0], nose[1], nose[2], nose[3], nose[4])
  skull.r(Math.round(m.x) - 1, Math.round(m.y + m.ry - 1), 3, 1, 'o')
  skull.p(Math.round(hx - 1), Math.round(hy + ry - 2), 'p', true)
  if (k === 'cat' || k === 'rabbit' || k === 'hamster') { skull.r(Math.round(m.x + m.rx), Math.round(m.y), 3, 1, 'w').r(Math.round(m.x + m.rx), Math.round(m.y + 2), 3, 1, 'w') }
  if (k === 'dragon') { skull.p(Math.round(m.x + 2), Math.round(m.y + m.ry - 2), 'w'); skull.p(Math.round(m.x), Math.round(m.y + m.ry - 2), 'w') }
  const [ex, ey] = eye
  return (
    <>
      {behind.map((n, i) => <g key={i}>{n}</g>)}
      {skull.node(P)}
      <g className="pet-eye" style={piv(ex + 1, ey + 1)}><rect x={ex} y={ey} width={2} height={2} fill={OL} /><rect x={ex} y={ey} width={1} height={1} fill="#fff" /></g>
      <g className="pet-eye-z"><rect x={ex - 1} y={ey + 1} width={4} height={1} fill={OL} /></g>
      {frontEars.map((n, i) => <g key={i}>{n}</g>)}
    </>
  )
}

/* ── Cuerpo (con marcas del pelaje y la ancha de las traseras) ── */
function bodyOf(k: Kind, P: Pal, g: Geo): { node: ReactNode; mask: Set<string>; box: Box } {
  const { cx, cy, rx, ry } = g.b
  const c = new Cv(3, 4, 36, 32)
  if (k === 'dragon') {
    for (const x of [10, 14, 18, 22, 26]) {
      const surf = cy - ry * Math.sqrt(Math.max(0, 1 - ((x + 0.5 - cx) / rx) ** 2))
      c.t(x, Math.floor(surf) - 3, [1, 3, 3, 3], 'd')
    }
  }
  c.e(cx, cy, rx, ry, bodyFn)
  // cadera: arco de sombra sobre la pata trasera
  c.e(g.legs[0] + 2, cy + 1, 4.8, 5.2, (dx, dy) => (dx * dx + dy * dy > 0.58 ? 's' : ' '), true)
  const top = Math.floor(cy - ry)
  if (k === 'cat') for (const x of [11, 15, 19, 23, 27]) c.r(x, top - 1, 1, 5, 'd', true)
  if (k === 'dog') { c.e(16, cy - 2, 4.8, 3.4, 'd', true); c.e(26, cy + 1, 2, 1.6, 'd', true) }
  if (k === 'fox') c.e(cx + 10, cy + 3, 3, 4, 'b', true)
  if (k === 'hamster') c.e(cx, cy - 6, 8, 3, 'd', true)
  if (k === 'dragon') for (let y = Math.floor(cy + 1); y < cy + ry; y += 2) c.r(Math.floor(cx - rx), y, Math.ceil(rx * 2), 1, 'B', true)
  const { set, box } = c.mask()
  return { node: c.out().node(P), mask: set, box }
}

/* ── Alas del dragón ── */
function wingOf(P: Pal): ReactNode {
  const c = new Cv(6, 4, 24, 20)
  c.t(17, 7, [2, 4, 6, 8, 10, 12, 13, 11, 9, 6], 's')
  c.l(17, 18, 10, 8, 1, 'd').l(17, 18, 17, 9, 1, 'd').l(17, 18, 24, 10, 1, 'd')
  c.t(17, 17, [3, 1], 'f')
  return c.out().node(P)
}

function buildQuad(q: Q): Built {
  const g = GEO[q.kind], P = palOf(q), F = farPal(P)
  const { cy, ry } = g.b
  const top = Math.floor(cy + ry) - 3
  const [hn, hf, fn, ff] = g.legs
  const leg = (x: number, cls: string, pal: Pal): ReactNode => <g className={`pet-leg ${cls}`} style={piv(x + 2, top + 1)}>{legCv(x, top).node(pal)}</g>
  const body = bodyOf(q.kind, P, g)
  const tailNode = <g className="pet-tail" style={piv(g.tail[0], g.tail[1])}>{tailOf(q.kind, P)}</g>
  const under = <>{tailNode}{leg(hf, 'b', F)}{leg(ff, 'a', F)}{q.kind === 'dragon' && <g className="pet-wing" style={piv(17, 17)}>{wingOf(P)}</g>}</>
  return {
    under,
    torso: body.node,
    front: null,
    near: <>{leg(hn, 'a', P)}{leg(fn, 'b', P)}</>,
    head: headOf(q.kind, P, g),
    mask: body.mask,
    a: { h: { x: g.H.hx, top: Math.round(g.H.hy - g.H.ry), r: g.H.rx }, n: { x: g.neck[0], y: g.neck[1] }, box: body.box },
    hp: g.neck,
    tp: [g.b.cx, Math.floor(g.b.cy + g.b.ry)]
  }
}

/* ── Pollito ── */
function buildChick(): Built {
  const P: Pal = { f: '#fbd54a', h: '#fff0a0', s: '#e3a92a', b: '#fff0a0', d: '#f2b92a', p: '#f4a3b5', w: '#fff', L: '#e8801e', K: '#f29a2e', Q: '#d9781a', k: OL }
  const fn: Fn = (dx, dy) => (dy < -0.55 ? 'h' : dy > 0.55 ? 's' : 'f')
  const body = new Cv(6, 8, 30, 28)
  body.e(21, 25, 11, 8.5, fn).e(23, 28, 7, 4, 'b', true)
  const { set, box } = body.mask()
  body.out()
  const wing = new Cv(10, 18, 18, 14).e(19, 25, 5.5, 3.6, (dx, dy) => (dy > 0.3 ? 'd' : 'f')).r(15, 26, 8, 1, 's', true).out()
  const tail = new Cv(6, 14, 12, 16).l(11, 25, 6, 20, 3, 'd').l(11, 27, 6, 25, 2, 'd').l(12, 22, 8, 17, 2, 'd').out()
  const leg = (x: number, cls: string): ReactNode => {
    const c = new Cv(x - 2, 30, 6, 7).r(x, 31, 1, 5, 'L').r(x - 1, 35, 4, 1, 'L')
    return <g className={`pet-leg ${cls}`} style={piv(x, 31)}>{c.node(P)}</g>
  }
  const head = new Cv(24, 4, 20, 22)
  head.r(30, 8, 1, 3, 'd').r(32, 7, 1, 4, 'd').r(34, 9, 1, 2, 'd')
  head.e(31, 16, 6.5, 6, fn)
  head.r(37, 15, 4, 2, 'K').r(37, 17, 3, 1, 'Q')
  head.out()
  head.r(33, 18, 2, 1, 'p')
  return {
    under: <>{<g className="pet-tail" style={piv(11, 25)}>{tail.node(P)}</g>}{leg(17, 'b')}{leg(24, 'a')}</>,
    torso: body.node(P),
    front: <g className="pet-wing" style={piv(21, 22)}>{wing.node(P)}</g>,
    near: null,
    head: (
      <>
        {head.node(P)}
        <g className="pet-eye" style={piv(35, 14)}><rect x={34} y={13} width={2} height={2} fill={OL} /><rect x={34} y={13} width={1} height={1} fill="#fff" /></g>
        <g className="pet-eye-z"><rect x={33} y={14} width={4} height={1} fill={OL} /></g>
      </>
    ),
    mask: set,
    a: { h: { x: 31, top: 10, r: 6.5 }, n: { x: 28, y: 21 }, box },
    hp: [28, 22],
    tp: [21, 33]
  }
}

/* ── Tortuga ── */
function buildTurtle(): Built {
  const P: Pal = { f: '#7cc27a', h: '#9bd98f', s: '#5fa75d', P: '#6aae68', t: '#4d8f4b', p: '#f4a3b5', F: '#3f9a5a', H: '#58b873', S: '#2f7a47', D: '#256a3c', C: '#e9d9a0', k: OL }
  const shell = new Cv(3, 12, 36, 24)
  shell.e(21, 28, 15, 11.5, (dx, dy) => (dy < -0.6 ? 'H' : dy > 0.45 ? 'S' : 'F'))
  shell.r(3, 31, 36, 6, ' ')
  // escudos del caparazón
  for (const x of [13, 21, 29]) { shell.r(x, 18, 1, 5, 'D', true); shell.r(x, 27, 1, 4, 'D', true) }
  for (const x of [17, 25]) shell.r(x, 23, 1, 4, 'D', true)
  shell.r(5, 23, 32, 1, 'D', true).r(5, 27, 32, 1, 'D', true)
  shell.r(5, 30, 32, 1, 'S', true).r(5, 31, 32, 1, 'C', true)
  const { set, box } = shell.mask()
  shell.out()
  const top = 30
  const leg = (x: number, cls: string, far: boolean): ReactNode => {
    const pal = far ? { ...P, f: P.s, h: P.s, s: P.t, P: P.t, t: shade(P.t, 0.2) } : P
    return <g className={`pet-leg ${cls}`} style={piv(x + 2, top + 1)}>{legCv(x, top).node(pal)}</g>
  }
  const tail = new Cv(2, 28, 8, 8).l(8, 32, 4, 33, 2, 'f').out()
  const head = new Cv(32, 18, 18, 18)
  head.r(34, 25, 6, 6, 'f', false).e(41, 27, 4.8, 4, headFnT)
  head.r(39, 29, 6, 1, 's', true)
  head.out()
  head.r(41, 30, 3, 1, 'o').r(40, 29, 1, 1, 'p')
  return {
    under: <>{<g className="pet-tail" style={piv(8, 32)}>{tail.node(P)}</g>}{leg(14, 'b', true)}{leg(29, 'a', true)}</>,
    torso: shell.node(P),
    front: null,
    near: <>{leg(9, 'a', false)}{leg(25, 'b', false)}</>,
    head: (
      <>
        {head.node(P)}
        <g className="pet-eye" style={piv(43, 25)}><rect x={42} y={24} width={2} height={2} fill={OL} /><rect x={42} y={24} width={1} height={1} fill="#fff" /></g>
        <g className="pet-eye-z"><rect x={41} y={25} width={4} height={1} fill={OL} /></g>
      </>
    ),
    mask: set,
    a: { h: { x: 41, top: 23, r: 4.8 }, n: { x: 37, y: 29 }, box },
    hp: [35, 29],
    tp: [21, 31]
  }
}
const headFnT: Fn = (dx, dy) => (dy < -0.5 ? 'h' : dy > 0.5 ? 's' : 'f')

const builtOf = (kind: string): Built | null =>
  memo(`b:${kind}`, () => (kind === '🐥' ? buildChick() : kind === '🐢' ? buildTurtle() : QUADS[kind] ? buildQuad(QUADS[kind]) : null))

/* ───────────── Prendas ───────────── */
const HAT_PAL: Pal = { r: '#d6343b', R: '#a8262d', w: '#ffffff', y: '#ffd166', Y: '#c9962a', a: '#8a5a35', v: '#8a5ad8', V: '#5a3aa8', k: '#262633', K: '#40405a', n: '#ff7a9c', N: '#e0527a', g: '#2fbf8a', G: '#1f8f66', c: '#c0392b', C: '#9d2b20' }

function hatNode(id: string, h: { x: number; top: number; r: number }): ReactNode {
  const { x, top: t } = h
  const c = new Cv(x - 14, t - 16, 28, 24)
  switch (id) {
    case 'santa':
      c.t(x - 1, t - 5, [7, 8, 9, 9, 9], 'r')
      c.r(x - 6, t - 5, 3, 1, 'r').r(x - 8, t - 5, 2, 1, 'r')
      c.r(x - 5, t + 0, 11, 2, 'w').r(x + 3, t - 4, 2, 4, 'R', true)
      c.e(x - 9, t - 4, 2, 2, 'w')
      return c.out().node(HAT_PAL)
    case 'astas':
      for (const s of [-1, 1]) {
        const bx = x + s * 3
        c.l(bx, t + 1, bx + s, t - 6, 1, 'a').l(bx + s * 0, t - 3, bx + s * 3, t - 5, 1, 'a').l(bx + s, t - 6, bx + s * 3, t - 9, 1, 'a').l(bx + s, t - 6, bx, t - 9, 1, 'a')
      }
      return c.out().node(HAT_PAL)
    case 'fiesta':
      [7, 7, 5, 5, 3, 3, 1].forEach((w, i) => c.r(x - Math.floor(w / 2) - 1, t - 5 + i, w, 1, i % 2 ? 'y' : 'v'))
      c.r(x - 5, t + 2, 9, 1, 'V').r(x - 1, t - 7, 2, 2, 'n')
      return c.out().node(HAT_PAL)
    case 'corona':
      c.r(x - 4, t - 2, 9, 3, 'y').r(x - 4, t - 5, 1, 3, 'y').r(x - 2, t - 4, 1, 2, 'y').r(x, t - 5, 1, 3, 'y').r(x + 2, t - 4, 1, 2, 'y').r(x + 4, t - 5, 1, 3, 'y')
      c.r(x - 4, t, 9, 1, 'Y').p(x, t - 1, 'r').p(x - 3, t - 1, 'g').p(x + 3, t - 1, 'g')
      return c.out().node(HAT_PAL)
    case 'copa':
      c.r(x - 6, t + 1, 12, 1, 'k').r(x - 4, t - 6, 8, 7, 'k').r(x - 4, t - 2, 8, 1, 'r').r(x - 3, t - 5, 1, 4, 'K')
      return c.out().node(HAT_PAL)
    case 'lazo':
      c.e(x - 4, t + 1, 3, 3, 'n').e(x + 3, t + 1, 3, 3, 'n').r(x - 1, t - 1, 3, 4, 'N').r(x - 5, t + 1, 1, 1, 'N', true).r(x + 5, t + 1, 1, 1, 'N', true)
      return c.out().node(HAT_PAL)
    case 'aureola':
      c.e(x, t - 5, 6, 2.4, (dx, dy) => (dx * dx + dy * dy > 0.5 ? 'y' : ' '))
      return c.node(HAT_PAL)
    default:
      return null
  }
}

function wearNode(id: string, mask: Set<string>, box: Box): ReactNode {
  const c = new Cv(box.x - 6, box.y - 3, box.w + 12, box.h + 9)
  if (id === 'capa') {
    for (let r = 0; r < box.h; r++) {
      const y = box.y + 1 + r
      const x1 = box.x - 3 + Math.floor(r * 0.55), x2 = box.x + box.w - 7 - Math.floor(r * 0.1)
      for (let x = x1; x <= x2; x++) c.p(x, y, r > box.h - 3 ? 'C' : r % 5 === 4 ? 'C' : 'c')
    }
    c.p(box.x + box.w - 7, box.y + 1, 'y').p(box.x + box.w - 7, box.y + 2, 'y')
    return c.out().node(HAT_PAL)
  }
  for (const key of mask) {
    const [x, y] = key.split(',').map(Number)
    const rx = x - box.x, ry = y - box.y
    const bottom = !mask.has(`${x},${y + 1}`)
    let col: string
    switch (id) {
      case 'jersey':
        col = ry >= Math.floor(box.h * 0.42) && ry < Math.floor(box.h * 0.42) + 2 ? 'w' : ry >= box.h - 3 && (rx + (ry % 2) * 2) % 4 < 2 ? 'g' : ry === 2 && rx % 4 === 1 ? 'y' : bottom ? 'R' : 'r'
        break
      case 'rayas':
        col = (ry >> 1) % 2 ? 'v' : 'w'
        break
      case 'chaleco':
        col = ry < 2 ? 'y' : ry === Math.floor(box.h * 0.55) && rx % 5 === 2 ? 'y' : bottom ? 'V' : 'v'
        break
      default:
        return null
    }
    c.p(x, y, col)
  }
  const pal = id === 'rayas' ? { ...HAT_PAL, v: '#4f6fd8', w: '#e8ebf4' } : id === 'chaleco' ? { ...HAT_PAL, v: '#3f6fd8', V: '#2e55b0' } : HAT_PAL
  return c.node(pal)
}

function neckNode(id: string, n: { x: number; y: number }): ReactNode {
  const { x, y } = n
  const c = new Cv(x - 10, y - 8, 22, 22)
  switch (id) {
    case 'bufanda':
      c.r(x - 4, y - 2, 8, 4, 'g').r(x - 4, y, 8, 1, 'w').r(x - 6, y + 2, 3, 7, 'r').r(x - 6, y + 4, 3, 1, 'w').r(x - 6, y + 8, 1, 2, 'R').r(x - 4, y + 8, 1, 2, 'R')
      return c.out().node(HAT_PAL)
    case 'campana':
      c.r(x - 4, y - 1, 8, 2, 'r').e(x + 1, y + 3, 2.2, 2.2, 'y').p(x + 1, y + 4, 'Y').p(x, y + 2, 'w')
      return c.out().node(HAT_PAL)
    case 'pajarita':
      c.e(x - 3, y, 2.8, 2.8, 'v').e(x + 3, y, 2.8, 2.8, 'v').r(x - 1, y - 1, 3, 3, 'V')
      return c.out().node(HAT_PAL)
    case 'guirnalda':
      for (let i = -4; i <= 4; i++) { const o = Math.floor((i * i) / 5); c.p(x + i, y + o, 'g').p(x + i, y + o + 1, 'G') }
      c.p(x - 3, y + 2, 'y').p(x, y + 3, 'n').p(x + 3, y + 2, 'y').p(x - 1, y + 3, 'w', false)
      return c.out().node(HAT_PAL)
    default:
      return null
  }
}

/** Hojas de sprites: columnas × filas y qué fila usa cada acción (d abajo, r derecha, u arriba, l izquierda, sit sentado, eat comiendo; fl = -1 voltea las poses fijas al mirar a la izquierda). */
interface Sheet { src: string; nc: number; nr: number; d: number; r: number; u: number; l: number; sit: [number, number]; eat: number; fl: 1 | -1 }
const SHEETS: Record<string, Sheet> = {
  '🐶': { src: dogSheet, nc: 4, nr: 9, d: 0, r: 1, u: 2, l: 3, sit: [5, 3], eat: 8, fl: -1 },
  '🐱': { src: catSheet, nc: 4, nr: 6, d: 0, r: 1, u: 2, l: 3, sit: [4, 3], eat: 5, fl: 1 },
  '🐲': { src: dragonSheet, nc: 4, nr: 4, d: 0, r: 2, u: 3, l: 1, sit: [0, 0], eat: 0, fl: 1 }
}

/** Dibujo de la mascota (vista de perfil mirando a la derecha); `kind` es el emoji del animal. */
export function PetFigure({ kind, look = {} }: { kind: string; look?: PetLook }): ReactNode {
  // El perro usa una hoja de sprites real: solo cambia `background-position` por CSS (sin SVG ni JS por fotograma).
  // La cotorra tiene su propia hoja (16 columnas = 4 direcciones × 4 fotogramas, 11 filas de acciones); todo se resuelve en CSS.
  if (kind === '🦜') return <span className="plaza-pet-bird" style={{ backgroundImage: `url(${parrotSheet})` }} aria-hidden="true" />
  // Pikachu: hoja 5×4 (reposo, caminar, correr, dormir); el CSS elige fila y ciclo
  if (kind === '⚡') return <span className="plaza-pet-pika" style={{ backgroundImage: `url(${pikachuSheet})` }} aria-hidden="true" />
  const sh = SHEETS[kind]
  if (sh) {
    const v = { backgroundImage: `url(${sh.src})`, '--nc': sh.nc, '--nr': sh.nr, '--rd': sh.d, '--rr': sh.r, '--ru': sh.u, '--rl': sh.l, '--rs': sh.sit[0], '--cs': sh.sit[1], '--re': sh.eat, '--fl': sh.fl } as CSSProperties
    return <span className="plaza-pet-sprite" style={v} aria-hidden="true" />
  }
  const B = builtOf(kind)
  if (!B) return null
  const hat = known(look.hat) ? memo(`h:${kind}:${look.hat}`, () => hatNode(look.hat as string, B.a.h)) : null
  const wear = known(look.wear) ? memo(`w:${kind}:${look.wear}`, () => wearNode(look.wear as string, B.mask, B.a.box)) : null
  const neck = known(look.neck) ? memo(`n:${kind}:${look.neck}`, () => neckNode(look.neck as string, B.a.n)) : null
  return (
    <svg className="plaza-pet-art" viewBox="0 0 48 40" overflow="visible" shapeRendering="crispEdges" aria-hidden="true">
      <g className="pet-shadow"><rect x={9} y={36} width={30} height={1} fill="rgba(0,0,0,.22)" /><rect x={12} y={37} width={24} height={1} fill="rgba(0,0,0,.3)" /></g>
      <g className="pet-all">
        {B.under}
        <g className="pet-torso" style={piv(B.tp[0], B.tp[1])}>{B.torso}{wear}</g>
        {B.front}
        {B.near}
        <g className="pet-head" style={piv(B.hp[0], B.hp[1])}>{B.head}{hat}</g>
        {neck}
      </g>
    </svg>
  )
}

export const hasPetArt = (kind: string): boolean => kind in QUADS || kind in SHEETS || kind === '🦜' || kind === '⚡' || kind === '🐥' || kind === '🐢'
/** El armario solo sirve para las mascotas dibujadas en SVG; las de hoja de sprites (perro, gato, dragón, cotorra) no se personalizan. */
export const hasPetWardrobe = (kind: string): boolean => hasPetArt(kind) && !(kind in SHEETS) && kind !== '🦜' && kind !== '⚡'
