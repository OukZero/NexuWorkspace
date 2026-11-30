import { useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { chairFacing, PLAZA_COLS, PLAZA_ROWS, PLAZA_WALLS } from '../../../shared/plazaMap'
import type { PlazaLayout } from '../../../shared/plazaMap'

/** Dibujo de la oficina: suelo y paredes en una capa y cada mueble como un sprite SVG con el mismo trazo oscuro que los personajes. */

const T = 40 // unidades del viewBox por celda
const OL = '#12142a'
const W = PLAZA_COLS * T
const H = PLAZA_ROWS * T

/** Pared que cierra el paso. La puerta O solo es pared en la fila 0: en el tabique es un hueco que se cruza. */
const solid = (l: PlazaLayout, x: number, y: number): boolean => {
  const c = l.obj[y]?.[x] ?? '#'
  return PLAZA_WALLS.includes(c) && !(c === 'O' && y > 0)
}

// colores que siguen el acento del tema
const mix = (pct: number, base: string): CSSProperties['fill'] => `color-mix(in srgb, var(--accent) ${pct}%, ${base})`
const rnd = (n: number): number => ((n * 9301 + 49297) % 233280) / 233280

interface Prop {
  ch: string
  x: number
  y: number
  n: number
  /** suelo bajo el mueble: los escritorios sobre madera se dibujan como mesas de reunión */
  floor: string
  /** orientación de las sillas: 'u' de espaldas (mira al escritorio de arriba), 'd' de frente */
  face: 'u' | 'd'
}
/** Cuánto sobresale cada mueble por encima de su celda (pantallas, hojas, respaldo, copa), en celdas. */
const RISE: Record<string, number> = { T: 0.85, U: 0.6, W: 0.85, V: 0.8, P: 0.9, F: 0.75, Y: 0.75, A: 1.3, Z: 0.55, S: 0.4, B: 0.9, M: 0.25, K: 0.6, L: 1, C: 0.5, H: 0.6, J: 0.3 }
/** Los que se unen en un solo sprite cuando hay varias celdas seguidas. */
const MERGE = 'TUWSBMKCHJ'
const CHAIRS = 'CHJ'

function props(l: PlazaLayout): Prop[] {
  const out: Prop[] = []
  l.obj.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = row[x]!
      if (!RISE[c]) continue
      const face = CHAIRS.includes(c) ? chairFacing(l.obj, x, y) : 'd'
      let n = 1
      // las sillas contiguas solo se unen si miran igual
      if (MERGE.includes(c)) while (row[x + n] === c && (!CHAIRS.includes(c) || chairFacing(l.obj, x + n, y) === face)) n++
      out.push({ ch: c, x, y, n, floor: l.floor[y]?.[x] ?? '.', face })
      x += n - 1
    }
  })
  return out
}

/** Cuerpo común de los escritorios: sombra, frente, tablero y brillo. */
function DeskBase({ w, R, top, front, edge }: { w: number; R: number; top: string; front: string; edge?: string }): ReactNode {
  return (
    <>
      <rect x="4" y={R + 31} width={w - 4} height="8" rx="4" fill="#000" opacity=".3" />
      <rect x="5" y={R + 20} width={w - 10} height="14" rx="3" fill={front} stroke={OL} strokeWidth="2" />
      <rect x={w * 0.5 - 7} y={R + 24} width="14" height="3" rx="1.5" fill="#d9a35f" />
      <rect x="2" y={R + 6} width={w - 4} height="18" rx="5" fill={top} stroke={OL} strokeWidth="2" />
      <rect x="7" y={R + 9} width={w - 14} height="3" rx="1.5" fill="#fff" opacity=".2" />
      {edge && <rect x="4" y={R + 21} width={w - 8} height="2.5" rx="1.2" fill={edge} />}
    </>
  )
}

const Mug = ({ w, R }: { w: number; R: number }): ReactNode => (
  <>
    <rect x={w - 14} y={R + 8} width="7" height="8" rx="2" fill="#f4f6fc" stroke={OL} strokeWidth="1.5" />
    <path d={`M${w - 7} ${R + 10}q4 0 0 4`} fill="none" stroke={OL} strokeWidth="1.5" />
  </>
)

/** T: doble pantalla en la oficina; sobre madera, una mesa con papeles. */
function Desk({ n, office }: { n: number; office: boolean }): ReactNode {
  const w = n * T
  const R = RISE.T! * T
  return (
    <>
      <DeskBase w={w} R={R} top="#8b5e3c" front="#5b3b25" />
      {Array.from({ length: n }, (_, i) => {
        const cx = i * T + T / 2
        return office ? (
          <g key={i}>
            <rect x={cx - 3} y={R + 1} width="6" height="8" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
            <rect x={cx - 19} y={R - 15} width="18" height="17" rx="2.5" fill="#1a1d33" stroke={OL} strokeWidth="2" />
            <rect x={cx - 17} y={R - 13} width="14" height="12" rx="1.5" fill="url(#plz-scr0)" />
            <rect x={cx + 1} y={R - 15} width="18" height="17" rx="2.5" fill="#1a1d33" stroke={OL} strokeWidth="2" />
            <rect x={cx + 3} y={R - 13} width="14" height="12" rx="1.5" fill="url(#plz-scr1)" />
            <path d={`M${cx - 15} ${R - 9}h8M${cx - 15} ${R - 5}h5M${cx + 5} ${R - 9}h9M${cx + 5} ${R - 5}h6`} stroke="#fff" strokeOpacity=".6" strokeWidth="1.6" strokeLinecap="round" />
            <rect x={cx - 11} y={R + 13} width="22" height="6" rx="2" fill="#cfd5ea" stroke={OL} strokeWidth="1.5" />
          </g>
        ) : (
          <g key={i}>
            <rect x={cx - 10} y={R + 11} width="20" height="9" rx="1.5" fill="#f4f6fc" stroke={OL} strokeWidth="1.5" />
            <path d={`M${cx - 7} ${R + 14}h14M${cx - 7} ${R + 17}h9`} stroke="#9aa3c4" strokeWidth="1" />
          </g>
        )
      })}
      <Mug w={w} R={R} />
    </>
  )
}

/** U: escritorio claro con portátil. */
function LaptopDesk({ n }: { n: number }): ReactNode {
  const w = n * T
  const R = RISE.U! * T
  return (
    <>
      <DeskBase w={w} R={R} top="#c9a679" front="#8a6a48" />
      {Array.from({ length: n }, (_, i) => {
        const cx = i * T + T / 2
        return (
          <g key={i}>
            <path d={`M${cx - 12} ${R + 12}l2 -19h20l2 19z`} fill="#2b3150" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
            <path d={`M${cx - 9.5} ${R + 10}l1.5 -15h16l1.5 15z`} fill="url(#plz-scr2)" />
            <circle cx={cx} cy={R + 1} r="2.2" fill="#fff" opacity=".7" />
            <rect x={cx - 15} y={R + 12} width="30" height="6" rx="2" fill="#cfd5ea" stroke={OL} strokeWidth="1.5" />
            <path d={`M${cx - 9} ${R + 15}h18`} stroke="#8a93b4" strokeWidth="1.5" strokeDasharray="2 2" />
          </g>
        )
      })}
      <Mug w={w} R={R} />
    </>
  )
}

/** W: escritorio gaming con tira RGB, monitor panorámico, teclado luminoso y torre. */
function GamingDesk({ n }: { n: number }): ReactNode {
  const w = n * T
  const R = RISE.W! * T
  const tower = n >= 2
  const mx = 8
  const mw = w - 16 - (tower ? 20 : 0)
  return (
    <>
      <DeskBase w={w} R={R} top="#2b2e4a" front="#191b30" edge="url(#plz-rgb)" />
      <rect x={mx + mw / 2 - 3} y={R + 1} width="6" height="8" fill="#14162b" stroke={OL} strokeWidth="1.5" />
      <rect x={mx} y={R - 18} width={mw} height="21" rx="3" fill="#10121f" stroke={OL} strokeWidth="2" />
      <rect x={mx + 2} y={R - 16} width={mw - 4} height="17" rx="2" fill="url(#plz-scr2)" />
      <path d={`M${mx + 6} ${R - 11}h${mw * 0.3}M${mx + 6} ${R - 6}h${mw * 0.2}`} stroke="#fff" strokeOpacity=".5" strokeWidth="2" strokeLinecap="round" />
      <rect x={mx + 2} y={R - 2} width={mw - 4} height="2" fill="url(#plz-rgb)" />
      <rect x={mx + mw / 2 - 12} y={R + 12} width="24" height="6" rx="2" fill="#0f1120" stroke={OL} strokeWidth="1.5" />
      <rect x={mx + mw / 2 - 9} y={R + 14} width="18" height="2" fill="url(#plz-rgb)" />
      <ellipse cx={mx + mw / 2 + 19} cy={R + 15} rx="3" ry="4" fill="#0f1120" stroke={OL} strokeWidth="1.5" />
      {tower && (
        <>
          <rect x={w - 22} y={R - 10} width="16" height="32" rx="3" fill="#14162b" stroke={OL} strokeWidth="2" />
          <rect x={w - 19} y={R - 6} width="10" height="14" rx="1.5" fill="url(#plz-rgb)" opacity=".85" />
          <circle cx={w - 14} cy={R + 15} r="2" fill="#43e0a0" />
        </>
      )}
    </>
  )
}

/** V: pantalla de pie (para presentaciones). */
function Screen(): ReactNode {
  const R = RISE.V! * T
  return (
    <>
      <ellipse cx="20" cy={R + 36} rx="13" ry="3.8" fill="#000" opacity=".3" />
      <ellipse cx="20" cy={R + 33} rx="11" ry="3" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="18" y="30" width="4" height={R + 4} fill="#8a92aa" stroke={OL} strokeWidth="1" />
      <rect x="2" y="2" width="36" height="30" rx="3" fill="#1a1d33" stroke={OL} strokeWidth="2" />
      <rect x="5" y="5" width="30" height="24" rx="2" fill="url(#plz-scr1)" />
      <path d="M5 24Q13 16 20 22T35 18V29H5z" fill="#fff" opacity=".22" />
      <circle cx="27" cy="12" r="3" fill="#fff" opacity=".6" />
    </>
  )
}

/** P: monstera de hojas grandes con cortes, en maceta de cerámica con banda del acento. */
function Monstera(): ReactNode {
  const R = RISE.P! * T
  const leaves: Array<[number, number, string]> = [[-68, 0.8, '#1f7a46'], [68, 0.8, '#1f7a46'], [-34, 1, '#2a8f55'], [34, 1, '#2a8f55'], [0, 1.15, '#38a863']]
  return (
    <>
      <ellipse cx="20" cy={R + 36} rx="15" ry="4.5" fill="#000" opacity=".3" />
      {leaves.map(([a, s, f]) => (
        <g key={a} transform={`translate(20 ${R + 14}) rotate(${a}) scale(${s})`}>
          <path d="M0 0C-13 -2 -17 -17 -8 -26C-4 -30 -1 -27 0 -25C1 -27 4 -30 8 -26C17 -17 13 -2 0 0z" fill={f} stroke={OL} strokeWidth="2" strokeLinejoin="round" />
          <path d="M0 -3V-24M-1 -12L-10 -17M1 -12L10 -17M-1 -7L-8 -9M1 -7L8 -9" stroke="#0e3a22" strokeOpacity=".55" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      ))}
      <path d={`M10 ${R + 14}h20l-3 20h-14z`} fill="#e9dcc6" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <path d={`M10.8 ${R + 20}h18.4l-.8 5h-16.8z`} style={{ fill: mix(70, '#2a1630') }} />
      <rect x="8" y={R + 11} width="24" height="6" rx="2.5" fill="#f4ead6" stroke={OL} strokeWidth="2" />
    </>
  )
}

/** F: helecho de frondas arqueadas en cesto trenzado. */
function Fern(): ReactNode {
  const R = RISE.F! * T
  const fronds = ['M20 0Q6 -8 2 8', 'M20 0Q34 -8 38 8', 'M20 0Q10 -18 8 -6', 'M20 0Q30 -18 32 -6', 'M20 0Q20 -20 20 -14']
  return (
    <>
      <ellipse cx="20" cy={R + 36} rx="14" ry="4.2" fill="#000" opacity=".3" />
      <g transform={`translate(0 ${R + 12})`}>
        {fronds.map((d, i) => (
          <g key={i} fill="none" strokeLinecap="round">
            <path d={d} stroke={OL} strokeWidth="8.5" />
            <path d={d} stroke={i % 2 ? '#2f9e57' : '#3fb86a'} strokeWidth="5.5" />
            <path d={d} stroke="#a8f0b8" strokeOpacity=".7" strokeWidth="2" strokeDasharray="2.5 3" />
          </g>
        ))}
      </g>
      <path d={`M9 ${R + 13}h22l-2 20q-9 3 -18 0z`} fill="#c79a5a" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <path d={`M12 ${R + 15}l2 17M17 ${R + 15}l1 18M22 ${R + 15}l-1 18M27 ${R + 15}l-2 17M10.5 ${R + 20}h19M11 ${R + 26}h18`} stroke="#7a5128" strokeOpacity=".7" strokeWidth="1.3" />
    </>
  )
}

/** Y: cactus con brazos y flor. */
function Cactus(): ReactNode {
  const R = RISE.Y! * T
  const g = '#3fa86a'
  return (
    <>
      <ellipse cx="20" cy={R + 36} rx="12" ry="3.8" fill="#000" opacity=".3" />
      <rect x="5" y={R - 8} width="9" height="16" rx="4.5" fill={g} stroke={OL} strokeWidth="2" />
      <rect x="5" y={R + 3} width="14" height="7" rx="3.5" fill={g} stroke={OL} strokeWidth="2" />
      <rect x="26" y={R - 14} width="9" height="18" rx="4.5" fill={g} stroke={OL} strokeWidth="2" />
      <rect x="21" y={R - 1} width="13" height="7" rx="3.5" fill={g} stroke={OL} strokeWidth="2" />
      <rect x="13" y="3" width="14" height={R + 18} rx="7" fill="#46b873" stroke={OL} strokeWidth="2" />
      <path d={`M20 6V${R + 14}M16.5 8V${R + 12}M23.5 8V${R + 12}`} stroke="#1f6a3a" strokeOpacity=".55" strokeWidth="1.4" />
      <path d={`M16 14h-2M24 20h2M16 ${R - 2}h-2M24 ${R + 6}h2M9 ${R - 2}h-2M30 ${R - 6}h2`} stroke="#fff" strokeOpacity=".8" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="20" cy="4" r="4" fill="#ff7a9c" stroke={OL} strokeWidth="1.5" />
      <circle cx="20" cy="4" r="1.5" fill="#ffd166" />
      <path d={`M11 ${R + 16}h18l-2.5 18h-13z`} fill="#c8643b" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <rect x="9" y={R + 13} width="22" height="6" rx="2.5" fill="#e07a4d" stroke={OL} strokeWidth="2" />
    </>
  )
}

/** A: ficus alto de tronco y copa frondosa. */
function Ficus(): ReactNode {
  const R = RISE.A! * T
  const crown: Array<[number, number, number, string]> = [[20, -14, 13, '#2a8f55'], [10, -6, 10, '#237a49'], [30, -6, 10, '#237a49'], [14, -24, 10, '#2f9e5c'], [26, -24, 10, '#2f9e5c'], [20, -33, 9, '#3cb06a'], [8, -17, 8, '#237a49'], [32, -17, 8, '#237a49']]
  return (
    <>
      <ellipse cx="20" cy={R + 36} rx="13" ry="4" fill="#000" opacity=".3" />
      <path d={`M18 ${R + 26}L19 ${R + 2}L14 ${R - 12}M22 ${R + 26}L21 ${R + 2}L27 ${R - 12}M20 ${R + 4}V${R - 20}`} stroke={OL} strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d={`M18 ${R + 26}L19 ${R + 2}L14 ${R - 12}M22 ${R + 26}L21 ${R + 2}L27 ${R - 12}M20 ${R + 4}V${R - 20}`} stroke="#8b5e3c" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      {crown.map(([cx, cy, r, f], i) => (
        <g key={i}>
          <circle cx={cx} cy={R + cy} r={r} fill={f} stroke={OL} strokeWidth="2" />
          <circle cx={cx - r * 0.3} cy={R + cy - r * 0.3} r={r * 0.4} fill="#fff" opacity=".13" />
        </g>
      ))}
      <path d={`M10 ${R + 24}h20l-2.5 14h-15z`} fill="#3a3f5e" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <rect x="8" y={R + 21} width="24" height="6" rx="2.5" fill="#4a5075" stroke={OL} strokeWidth="2" />
      <rect x="9" y={R + 28} width="22" height="3" style={{ fill: mix(65, '#1b1530') }} />
    </>
  )
}

/** Z: maceta de flores de colores. */
function Flowers(): ReactNode {
  const R = RISE.Z! * T
  const fl: Array<[number, number, string]> = [[10, -6, '#ff7a9c'], [20, -12, '#ffd166'], [30, -6, '#f4f6fc'], [15, 2, '#c08aff'], [26, 3, '#ff8a3d']]
  return (
    <>
      <ellipse cx="20" cy={R + 36} rx="12" ry="3.8" fill="#000" opacity=".3" />
      <path d={`M20 ${R + 18}V${R - 10}M20 ${R + 18}L10 ${R - 6}M20 ${R + 18}L30 ${R - 6}M20 ${R + 18}L15 ${R + 2}M20 ${R + 18}L26 ${R + 3}`} stroke="#2a8f55" strokeWidth="2.5" strokeLinecap="round" fill="none" />
      <path d={`M20 ${R + 14}q-9 -2 -10 -9q9 0 10 9zM20 ${R + 14}q9 -2 10 -9q-9 0 -10 9z`} fill="#38a863" stroke={OL} strokeWidth="1.5" />
      {fl.map(([cx, cy, c], i) => (
        <g key={i}>
          <circle cx={cx} cy={R + cy} r="5.5" fill={c} stroke={OL} strokeWidth="1.8" />
          <circle cx={cx} cy={R + cy} r="1.8" fill="#ffb02e" />
        </g>
      ))}
      <path d={`M11 ${R + 17}h18l-2 17h-14z`} style={{ fill: mix(60, '#2a1630') }} stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <rect x="9" y={R + 14} width="22" height="5" rx="2" style={{ fill: mix(75, '#2a1630') }} stroke={OL} strokeWidth="2" />
    </>
  )
}

function Sofa({ n }: { n: number }): ReactNode {
  const w = n * T
  const R = RISE.S! * T
  const dark = mix(42, '#120c20')
  const main = mix(68, '#1b1530')
  return (
    <>
      <rect x="2" y={R + 32} width={w - 4} height="8" rx="4" fill="#000" opacity=".3" />
      <rect x="4" y="3" width={w - 8} height="32" rx="11" style={{ fill: dark }} stroke={OL} strokeWidth="2" />
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={10 + i * ((w - 20) / n)} y={R + 4} width={(w - 20) / n - 2} height="22" rx="8" style={{ fill: main }} stroke={OL} strokeWidth="2" />
      ))}
      <rect x="1" y={R - 4} width="13" height="34" rx="6" style={{ fill: dark }} stroke={OL} strokeWidth="2" />
      <rect x={w - 14} y={R - 4} width="13" height="34" rx="6" style={{ fill: dark }} stroke={OL} strokeWidth="2" />
      <rect x="14" y={R + 6} width={w - 28} height="3" rx="1.5" fill="#fff" opacity=".18" />
    </>
  )
}

function Shelf({ n }: { n: number }): ReactNode {
  const w = n * T
  const R = RISE.B! * T
  const cols = ['#e0557a', '#5b73f0', '#ffd166', '#43b96a', '#8a6cf0', '#ff8a3d', '#6fe0ff']
  const books: ReactNode[] = []
  ;[26, 46, 66].forEach((base, k) => {
    for (let x = 6, j = 0; x < w - 8; j++) {
      const bw = 4 + Math.floor(rnd(j * 13 + k * 7) * 4)
      const bh = 10 + Math.floor(rnd(j * 5 + k * 11 + 3) * 7)
      if (rnd(j * 3 + k) > 0.12) books.push(<rect key={`${k}-${j}`} x={x} y={base - bh} width={bw} height={bh} rx="1" fill={cols[Math.floor(rnd(j * 17 + k * 5) * cols.length)]} stroke={OL} strokeWidth="1" />)
      x += bw + 1
    }
  })
  return (
    <>
      <rect x="4" y={R + 33} width={w - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x="2" y="3" width={w - 4} height={R + 31} rx="3" fill="#6b4527" stroke={OL} strokeWidth="2" />
      <rect x="5" y="6" width={w - 10} height={R + 25} fill="#2c1d12" />
      {books}
      {[26, 46, 66].map((y) => (
        <rect key={y} x="5" y={y} width={w - 10} height="4" fill="#8b5e3c" stroke={OL} strokeWidth="1" />
      ))}
      <rect x="2" y="3" width={w - 4} height="3" rx="1.5" fill="#fff" opacity=".18" />
    </>
  )
}

function Table({ n }: { n: number }): ReactNode {
  const w = n * T
  const R = RISE.M! * T
  return (
    <>
      <rect x="5" y={R + 29} width={w - 8} height="8" rx="4" fill="#000" opacity=".3" />
      <rect x="4" y={R + 18} width={w - 8} height="12" rx="3" fill="#7a4f2f" stroke={OL} strokeWidth="2" />
      <rect x="1" y={R - 5} width={w - 2} height="28" rx="10" fill="#b07a4d" stroke={OL} strokeWidth="2" />
      <rect x="8" y={R - 2} width={w - 16} height="4" rx="2" fill="#fff" opacity=".22" />
      {Array.from({ length: n }, (_, i) => (
        <g key={i}>
          <rect x={i * T + 9} y={R + 5} width="14" height="9" rx="1.5" fill="#f4f6fc" stroke={OL} strokeWidth="1.5" />
          <rect x={i * T + 27} y={R + 6} width="6" height="7" rx="2" fill="#ff7a9c" stroke={OL} strokeWidth="1.5" />
        </g>
      ))}
    </>
  )
}

function Counter({ n }: { n: number }): ReactNode {
  const w = n * T
  const R = RISE.K! * T
  return (
    <>
      <rect x="3" y={R + 34} width={w - 4} height="6" rx="3" fill="#000" opacity=".3" />
      <rect x="1" y={R + 12} width={w - 2} height="24" rx="3" fill="#46506e" stroke={OL} strokeWidth="2" />
      {Array.from({ length: n }, (_, i) => (
        <g key={i}>
          <path d={`M${i * T + 20} ${R + 17}v16`} stroke={OL} strokeWidth="1.5" />
          <rect x={i * T + 16} y={R + 22} width="2" height="6" rx="1" fill="#d9a35f" />
          <rect x={i * T + 22} y={R + 22} width="2" height="6" rx="1" fill="#d9a35f" />
        </g>
      ))}
      <rect x="0" y={R + 4} width={w} height="11" rx="3" fill="#d7dcec" stroke={OL} strokeWidth="2" />
      {Array.from({ length: n }, (_, i) => {
        const cx = i * T + T / 2
        if (i % 3 === 0)
          return (
            <g key={i}>
              <rect x={cx - 8} y={R - 15} width="16" height="20" rx="2" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
              <rect x={cx - 5} y={R - 11} width="10" height="5" rx="1" fill="#6fe0ff" opacity=".7" />
              <circle cx={cx} cy={R - 2} r="2" fill="#ff5c7a" />
            </g>
          )
        if (i % 3 === 1)
          return (
            <g key={i}>
              <rect x={cx - 10} y={R - 3} width="7" height="8" rx="2" fill="#f4f6fc" stroke={OL} strokeWidth="1.5" />
              <rect x={cx + 3} y={R - 3} width="7" height="8" rx="2" fill="#ff7a9c" stroke={OL} strokeWidth="1.5" />
            </g>
          )
        return (
          <g key={i}>
            <ellipse cx={cx} cy={R + 2} rx="10" ry="4" fill="#b9683f" stroke={OL} strokeWidth="1.5" />
            <circle cx={cx - 4} cy={R - 2} r="4" fill="#ff8a3d" stroke={OL} strokeWidth="1.2" />
            <circle cx={cx + 3} cy={R - 3} r="4" fill="#ffd166" stroke={OL} strokeWidth="1.2" />
          </g>
        )
      })}
    </>
  )
}

function Lamp(): ReactNode {
  const R = RISE.L! * T
  return (
    <>
      <circle cx="20" cy={R - 24} r="26" fill="#ffd166" opacity=".1" />
      <ellipse cx="20" cy={R + 36} rx="11" ry="3.5" fill="#000" opacity=".3" />
      <ellipse cx="20" cy={R + 33} rx="8" ry="3" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="19" y={R - 18} width="2.5" height="52" fill="#8a92aa" stroke={OL} strokeWidth="1" />
      <path d={`M8 ${R - 18}L32 ${R - 18}L27 ${R - 36}L13 ${R - 36}z`} fill="#ffd166" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <path d={`M14 ${R - 33}h12`} stroke="#fff" strokeOpacity=".5" strokeWidth="2" strokeLinecap="round" />
    </>
  )
}

/** C: silla de oficina con respaldo del acento. */
function Chair({ face }: { face: 'u' | 'd' }): ReactNode {
  const R = RISE.C! * T
  const base = (
    <>
      <ellipse cx="20" cy={R + 36} rx="12" ry="3.5" fill="#000" opacity=".3" />
      <path d={`M20 ${R + 28}l-9 7M20 ${R + 28}l9 7M20 ${R + 28}v8`} stroke={OL} strokeWidth="2" strokeLinecap="round" />
      <rect x="18.5" y={R + 20} width="3" height="10" fill="#2a2f4a" />
    </>
  )
  // de espaldas (mira al escritorio de arriba): el respaldo queda delante y tapa el torso de quien se sienta
  if (face === 'u')
    return (
      <>
        {base}
        <rect x="9" y={R + 16} width="22" height="7" rx="3" fill="#2a2f4a" stroke={OL} strokeWidth="2" />
        <rect x="8" y={R - 7} width="24" height="31" rx="8" style={{ fill: mix(55, '#1b1530') }} stroke={OL} strokeWidth="2" />
        <path d={`M20 ${R - 3}V${R + 18}`} stroke={OL} strokeOpacity=".4" strokeWidth="1.5" />
        <rect x="12" y={R - 4} width="16" height="3" rx="1.5" fill="#fff" opacity=".25" />
      </>
    )
  // de frente: el respaldo queda detrás (asoma por arriba) y se ve el asiento delante
  return (
    <>
      {base}
      <rect x="10" y={R - 4} width="20" height="22" rx="7" style={{ fill: mix(55, '#1b1530') }} stroke={OL} strokeWidth="2" />
      <rect x="14" y={R - 1} width="12" height="3" rx="1.5" fill="#fff" opacity=".25" />
      <rect x="7" y={R + 10} width="4" height="9" rx="2" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="29" y={R + 10} width="4" height="9" rx="2" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="9" y={R + 16} width="22" height="7" rx="3" fill="#3a4064" stroke={OL} strokeWidth="2" />
    </>
  )
}

/** H: silla gamer de respaldo alto con reposacabezas y laterales. */
function GamerChair({ face }: { face: 'u' | 'd' }): ReactNode {
  const R = RISE.H! * T
  const acc = { fill: mix(80, '#2a1630') }
  const base = (
    <>
      <ellipse cx="20" cy={R + 36} rx="13" ry="3.6" fill="#000" opacity=".3" />
      <path d={`M20 ${R + 28}l-10 7M20 ${R + 28}l10 7M20 ${R + 28}v8`} stroke={OL} strokeWidth="2.2" strokeLinecap="round" />
      <rect x="18.5" y={R + 20} width="3" height="10" fill="#2a2f4a" />
    </>
  )
  const back = (
    <>
      <rect x="9" y="3" width="22" height={R + 16} rx="8" fill="#1d2036" stroke={OL} strokeWidth="2" />
      <path d={`M9.5 16Q9 ${R + 6} 12 ${R + 15}H9.5zM30.5 16Q31 ${R + 6} 28 ${R + 15}H30.5z`} style={acc} />
      <rect x="18" y="14" width="4" height={R - 3} rx="2" style={acc} />
      <rect x="13" y="0" width="14" height="9" rx="4" style={acc} stroke={OL} strokeWidth="1.8" />
      <rect x="15" y="2" width="10" height="2" rx="1" fill="#fff" opacity=".3" />
    </>
  )
  const arms = (
    <>
      <rect x="4" y={R + 10} width="4" height="10" rx="2" fill="#1d2036" stroke={OL} strokeWidth="1.5" />
      <rect x="32" y={R + 10} width="4" height="10" rx="2" fill="#1d2036" stroke={OL} strokeWidth="1.5" />
    </>
  )
  // de espaldas: respaldo alto delante (cubre más cuerpo); de frente: respaldo detrás y asiento con reposabrazos delante
  if (face === 'u')
    return (
      <>
        {base}
        {arms}
        <rect x="8" y={R + 15} width="24" height="8" rx="3.5" fill="#1d2036" stroke={OL} strokeWidth="2" />
        <g transform={`translate(0 ${Math.round(R * 0.4)}) scale(1 .95)`}>{back}</g>
      </>
    )
  return (
    <>
      {base}
      {back}
      {arms}
      <rect x="8" y={R + 15} width="24" height="8" rx="3.5" fill="#2a2f4a" stroke={OL} strokeWidth="2" />
      <rect x="10" y={R + 17} width="20" height="2" rx="1" style={acc} />
    </>
  )
}

/** J: taburete redondo. */
function Stool(): ReactNode {
  const R = RISE.J! * T
  return (
    <>
      <ellipse cx="20" cy={R + 37} rx="11" ry="3" fill="#000" opacity=".3" />
      <path d={`M14 ${R + 24}l-3 12M26 ${R + 24}l3 12M20 ${R + 25}v11`} stroke={OL} strokeWidth="2.4" strokeLinecap="round" />
      <path d={`M14 ${R + 24}l-3 12M26 ${R + 24}l3 12`} stroke="#8a92aa" strokeWidth="1" strokeLinecap="round" />
      <ellipse cx="20" cy={R + 31} rx="9" ry="2.6" fill="none" stroke={OL} strokeWidth="1.8" />
      <rect x="8" y={R + 17} width="24" height="7" rx="3.5" style={{ fill: mix(42, '#120c20') }} stroke={OL} strokeWidth="2" />
      <ellipse cx="20" cy={R + 17} rx="12" ry="5.5" style={{ fill: mix(68, '#1b1530') }} stroke={OL} strokeWidth="2" />
      <ellipse cx="17" cy={R + 15.5} rx="5" ry="1.8" fill="#fff" opacity=".25" />
    </>
  )
}

function Art({ p }: { p: Prop }): ReactNode {
  switch (p.ch) {
    case 'T':
      return <Desk n={p.n} office={p.floor !== 'w'} />
    case 'U':
      return <LaptopDesk n={p.n} />
    case 'W':
      return <GamingDesk n={p.n} />
    case 'V':
      return <Screen />
    case 'P':
      return <Monstera />
    case 'F':
      return <Fern />
    case 'Y':
      return <Cactus />
    case 'A':
      return <Ficus />
    case 'Z':
      return <Flowers />
    case 'S':
      return <Sofa n={p.n} />
    case 'B':
      return <Shelf n={p.n} />
    case 'M':
      return <Table n={p.n} />
    case 'K':
      return <Counter n={p.n} />
    case 'L':
      return <Lamp />
    default:
      return (
        <>
          {Array.from({ length: p.n }, (_, i) => (
            <g key={i} transform={`translate(${i * T} 0)`}>
              {p.ch === 'H' ? <GamerChair face={p.face} /> : p.ch === 'J' ? <Stool /> : <Chair face={p.face} />}
            </g>
          ))}
        </>
      )
  }
}

function Sprite({ p }: { p: Prop }): ReactNode {
  const rise = RISE[p.ch]!
  const w = p.n * T
  const h = T + rise * T
  return (
    <div
      className="plaza-prop"
      // las sillas se pisan: quien se sienta mirando al escritorio queda entre el escritorio y el respaldo (se ve su espalda tras la silla)
      style={{ left: `${(p.x / PLAZA_COLS) * 100}%`, top: `${((p.y - rise) / PLAZA_ROWS) * 100}%`, width: `${(p.n / PLAZA_COLS) * 100}%`, height: `${((1 + rise) / PLAZA_ROWS) * 100}%`, zIndex: CHAIRS.includes(p.ch) ? p.y * 10 + 4 : (p.y + 1) * 10 }}
    >
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
        <Art p={p} />
      </svg>
    </div>
  )
}

/** Un tramo de suelo: cada tipo tiene su textura y la alfombra marca borde solo hacia fuera. La puerta del tabique es un umbral de madera. */
function FloorTile({ l, x, y }: { l: PlazaLayout; x: number; y: number }): ReactNode {
  const f = l.floor[y]?.[x] ?? '.'
  const px = x * T
  const py = y * T
  const same = (dx: number, dy: number): boolean => (l.floor[y + dy]?.[x + dx] ?? 'x') === f
  const ao = solid(l, x, y - 1)
  const door = l.obj[y]?.[x] === 'O'
  let base: ReactNode
  if (f === 'w')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} fill={y % 2 ? '#5c4130' : '#54392a'} />
        <path d={`M${px} ${py + T / 2}h${T}M${px + ((y * 17 + 9) % T)} ${py}v${T / 2}M${px + ((y * 11 + 25) % T)} ${py + T / 2}v${T / 2}`} stroke="#000" strokeOpacity=".22" />
      </>
    )
  else if (f === 't')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#39405a' : '#343b54'} />
        <rect x={px + 1} y={py + 1} width={T - 2} height={T - 2} fill="none" stroke="#fff" strokeOpacity=".09" />
        <path d={`M${px + 5} ${py + 7}l8 -3`} stroke="#fff" strokeOpacity=".14" strokeWidth="2" strokeLinecap="round" />
      </>
    )
  else if (f === 'g')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#25583a' : '#22513a'} />
        {[0, 1, 2, 3, 4].map((i) => (
          <path key={i} d={`M${px + 4 + rnd(x * 7 + y * 3 + i) * 32} ${py + 8 + rnd(x + y * 5 + i * 2) * 26}l1.5 -5l1.5 5`} fill="none" stroke="#43b96a" strokeOpacity=".6" strokeWidth="1.5" strokeLinecap="round" />
        ))}
      </>
    )
  else if (f === 'r')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} style={{ fill: mix(58, '#2a1630') }} />
        <rect x={px + 6} y={py + 6} width={T - 12} height={T - 12} rx="4" fill="none" stroke="#fff" strokeOpacity=".22" strokeDasharray="4 4" />
        {!same(0, -1) && <rect x={px} y={py} width={T} height="3" fill={OL} />}
        {!same(0, 1) && <rect x={px} y={py + T - 3} width={T} height="3" fill={OL} />}
        {!same(-1, 0) && <rect x={px} y={py} width="3" height={T} fill={OL} />}
        {!same(1, 0) && <rect x={px + T - 3} y={py} width="3" height={T} fill={OL} />}
      </>
    )
  else base = <rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#222640' : '#1e2238'} />
  return (
    <g>
      {base}
      {ao && <rect x={px} y={py} width={T} height="18" fill="url(#plz-ao)" />}
      {door && (
        <g>
          <rect x={px + 6} y={py} width={T - 12} height={T} fill="#8b5e3c" />
          <path d={`M${px + 6} ${py}v${T}M${px + T - 6} ${py}v${T}`} stroke={OL} strokeWidth="2" />
          <path d={`M${px + 10} ${py}v${T}M${px + T - 10} ${py}v${T}`} stroke="#000" strokeOpacity=".2" />
          <rect x={px + T / 2 - 1} y={py} width="2" height={T} fill="#e0b85a" />
          {l.obj[y - 1]?.[x] !== 'O' && <rect x={px + 2} y={py} width={T - 4} height="5" rx="1.5" fill="#6b4527" stroke={OL} strokeWidth="1.5" />}
          {l.obj[y + 1]?.[x] !== 'O' && <rect x={px + 2} y={py + T - 5} width={T - 4} height="5" rx="1.5" fill="#6b4527" stroke={OL} strokeWidth="1.5" />}
        </g>
      )}
    </g>
  )
}

/** Detalle de la cara frontal (la que se ve cuando hay suelo debajo) de cada tipo de pared. */
function WallFace({ l, x, y }: { l: PlazaLayout; x: number; y: number }): ReactNode {
  const c = l.obj[y]![x]!
  const px = x * T
  const py = y * T
  const at = (dx: number, dy: number): string => l.obj[y + dy]?.[x + dx] ?? '#'
  switch (c) {
    case 'N':
      return (
        <g>
          <rect x={px + 4} y={py + 6} width={T - 8} height={T - 20} rx="3" fill="url(#plz-night)" stroke={OL} strokeWidth="2" />
          {x % 2 === 0 ? <circle cx={px + 25} cy={py + 15} r="4" fill="#f4f1d0" opacity=".9" /> : <circle cx={px + 14} cy={py + 13} r="1.2" fill="#fff" />}
          <circle cx={px + 28} cy={py + 24} r="1" fill="#fff" />
          <path d={`M${px + T / 2} ${py + 7}v${T - 22}M${px + 5} ${py + 17}h${T - 10}`} stroke="#e6eaf5" strokeWidth="2" />
          {at(-1, 0) !== 'N' && <path d={`M${px + 1} ${py + 4}h9q3 13 -1 24h-8z`} style={{ fill: mix(75, '#2a1630') }} stroke={OL} strokeWidth="1.5" />}
          {at(1, 0) !== 'N' && <path d={`M${px + T - 1} ${py + 4}h-9q-3 13 1 24h8z`} style={{ fill: mix(75, '#2a1630') }} stroke={OL} strokeWidth="1.5" />}
          <rect x={px + 2} y={py + T - 14} width={T - 4} height="4" rx="2" fill="#d6dbea" stroke={OL} strokeWidth="1.5" />
        </g>
      )
    case 'Q':
      return (
        <g>
          <rect x={px} y={py + 6} width={T} height={T - 16} fill="#f4f6fc" />
          <rect x={px} y={py + 6} width={T} height="2" fill={OL} />
          <rect x={px} y={py + T - 12} width={T} height="2" fill={OL} />
          {at(-1, 0) !== 'Q' && <rect x={px} y={py + 6} width="2" height={T - 16} fill={OL} />}
          {at(1, 0) !== 'Q' && <rect x={px + T - 2} y={py + 6} width="2" height={T - 16} fill={OL} />}
          <path d={`M${px + 6} ${py + 15}h${10 + rnd(x) * 18}M${px + 6} ${py + 23}h${8 + rnd(x + 3) * 22}`} stroke="#9aa3c4" strokeWidth="2" strokeLinecap="round" />
          {x % 3 === 0 && <path d={`M${px + 22} ${py + 12}l5 8l5 -8`} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
        </g>
      )
    case 'R':
      return (
        <g>
          <rect x={px + 5} y={py + 5} width={T - 10} height={T - 17} rx="2" fill="#e0b85a" stroke={OL} strokeWidth="2" />
          <rect x={px + 8} y={py + 8} width={T - 16} height={T - 23} fill="url(#plz-art)" />
          <path d={`M${px + 8} ${py + T - 15}l7 -9l5 5l5 -7l7 11z`} fill="#2a6a52" opacity=".9" />
          <circle cx={px + 27} cy={py + 13} r="2.5" fill="#ffe27a" />
        </g>
      )
    case 'O':
      return (
        <g>
          <rect x={px + 5} y={py + 4} width={T - 10} height={T - 11} rx="2" fill="#6b4527" stroke={OL} strokeWidth="2" />
          <rect x={px + 8} y={py + 7} width={T - 16} height={T - 14} fill="#120c20" />
          <rect x={px + 9} y={py + 8} width={T - 20} height={T - 15} rx="1" fill="#a56a3b" stroke={OL} strokeWidth="1.5" />
          <rect x={px + 12} y={py + 11} width={T - 26} height="7" rx="1" fill="#8b5e3c" />
          <rect x={px + 12} y={py + 20} width={T - 26} height="6" rx="1" fill="#8b5e3c" />
          <circle cx={px + T - 14} cy={py + 21} r="1.8" fill="#e0b85a" stroke={OL} strokeWidth="1" />
          <rect x={px + 3} y={py + T - 9} width={T - 6} height="3" rx="1" fill="#d6dbea" />
        </g>
      )
    case 'E':
      return (
        <g>
          {[0, 1, 2, 3].map((r) => (
            <path key={r} d={`M${px} ${py + 8 + r * 8}h${T}M${px + ((r % 2) * 10 + 10)} ${py + r * 8}v8M${px + ((r % 2) * 10 + 30)} ${py + r * 8}v8`} stroke="#2a1512" strokeOpacity=".5" strokeWidth="1.2" />
          ))}
        </g>
      )
    case 'G':
      return (
        <g>
          <rect x={px + 3} y={py + 5} width={T - 6} height={T - 12} rx="2" fill="#9fdcff" fillOpacity=".28" stroke={OL} strokeWidth="2" />
          <path d={`M${px + 9} ${py + T - 10}l9 -22M${px + 20} ${py + T - 10}l9 -22`} stroke="#fff" strokeOpacity=".4" strokeWidth="2.5" strokeLinecap="round" />
          <rect x={px + 3} y={py + T - 12} width={T - 6} height="3" fill="#8a92aa" stroke={OL} strokeWidth="1" />
        </g>
      )
    default:
      return null
  }
}

/** Pared con volumen: cara frontal (zócalo y detalle del material) donde hay suelo debajo y tapa más clara donde continúa. */
function WallTile({ l, x, y }: { l: PlazaLayout; x: number; y: number }): ReactNode {
  const c = l.obj[y]![x]!
  const px = x * T
  const py = y * T
  const wall = (dx: number, dy: number): boolean => solid(l, x + dx, y + dy)
  if (wall(0, 1)) {
    const cap = c === 'E' ? '#4b2a2a' : c === 'G' ? '#2a4560' : '#2d2347'
    const vertical = wall(0, -1) || wall(0, 1)
    return (
      <g>
        <rect x={px} y={py} width={T} height={T} fill={cap} />
        {c === 'E' && <path d={`M${px} ${py + 10}h${T}M${px} ${py + 20}h${T}M${px} ${py + 30}h${T}`} stroke="#000" strokeOpacity=".22" />}
        {c === 'G' && (vertical ? <rect x={px + 15} y={py} width="10" height={T} fill="#9fdcff" opacity=".35" /> : <rect x={px} y={py + 15} width={T} height="10" fill="#9fdcff" opacity=".35" />)}
        <rect x={px} y={py} width={T} height="2" fill="#fff" opacity=".1" />
        {!wall(0, -1) && <rect x={px} y={py} width={T} height="4" fill="#fff" opacity=".22" />}
        {!wall(-1, 0) && <rect x={px} y={py} width="3" height={T} fill="#fff" opacity=".12" />}
        {!wall(1, 0) && <rect x={px + T - 4} y={py} width="4" height={T} fill="#000" opacity=".25" />}
      </g>
    )
  }
  return (
    <g>
      {c === 'E' ? <rect x={px} y={py} width={T} height={T} fill="#7a4a3c" /> : <rect x={px} y={py} width={T} height={T} style={{ fill: mix(30, '#1a1328') }} />}
      <rect x={px} y={py} width={T} height="5" fill="#fff" opacity=".12" />
      <rect x={px} y={py + T * 0.62} width={T} height={T * 0.38 - 7} fill="#000" opacity=".14" />
      <rect x={px} y={py + T * 0.62} width={T} height="2" fill="#fff" opacity=".08" />
      <rect x={px} y={py + T - 7} width={T} height="7" fill="#000" opacity=".3" />
      <path d={`M${px} ${py + 5}v${T - 12}`} stroke="#000" strokeOpacity=".16" />
      <WallFace l={l} x={x} y={y} />
    </g>
  )
}

function Floor({ l }: { l: PlazaLayout }): ReactNode {
  const tiles: ReactNode[] = []
  for (let y = 0; y < PLAZA_ROWS; y++) {
    for (let x = 0; x < PLAZA_COLS; x++) {
      tiles.push(solid(l, x, y) ? <WallTile key={`${x},${y}`} l={l} x={x} y={y} /> : <FloorTile key={`${x},${y}`} l={l} x={x} y={y} />)
    }
  }
  return (
    <svg className="plaza-floor" viewBox={`0 0 ${W} ${H}`} width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="plz-ao" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#000" stopOpacity=".5" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="plz-scr0" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6fe0ff" />
          <stop offset="1" stopColor="#6a7cf5" />
        </linearGradient>
        <linearGradient id="plz-scr1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff8ab8" />
          <stop offset="1" stopColor="#8a6cf0" />
        </linearGradient>
        <linearGradient id="plz-scr2" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1f3a5a" />
          <stop offset=".55" stopColor="#2a6a8a" />
          <stop offset="1" stopColor="#43b9a0" />
        </linearGradient>
        <linearGradient id="plz-rgb" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ff4d6d" />
          <stop offset=".25" stopColor="#ffd166" />
          <stop offset=".5" stopColor="#43e0a0" />
          <stop offset=".75" stopColor="#6fe0ff" />
          <stop offset="1" stopColor="#a06cf0" />
        </linearGradient>
        <linearGradient id="plz-art" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffb27a" />
          <stop offset="1" stopColor="#6a7cf5" />
        </linearGradient>
        <linearGradient id="plz-night" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#141a42" />
          <stop offset="1" stopColor="#3b3a7a" />
        </linearGradient>
      </defs>
      {tiles}
    </svg>
  )
}

export function PlazaScene({ layout }: { layout: PlazaLayout }): ReactNode {
  const items = useMemo(() => props(layout), [layout])
  return (
    <>
      <Floor l={layout} />
      {items.map((p) => (
        <Sprite key={`${p.ch}${p.face}${p.x},${p.y}`} p={p} />
      ))}
    </>
  )
}
