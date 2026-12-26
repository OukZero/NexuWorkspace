import { memo, useMemo } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { chairFacing, type ChairFace, deskGet, deskRot, deskSet, PLAZA_COLS, PLAZA_DECOR, PLAZA_ROWS, PLAZA_WALLS } from '../../../../shared/plazaMap'
import type { PlazaLayout } from '../../../../shared/plazaMap'
import xm_tree from '../../assets/xmas/tree.png'
import xm_canes from '../../assets/xmas/canes.png'
import xm_snowman from '../../assets/xmas/snowman.png'
import xm_gifts from '../../assets/xmas/gifts.png'
import xm_mistletoe from '../../assets/xmas/mistletoe.png'
import xm_reindeer from '../../assets/xmas/reindeer.png'
import xm_fireplace from '../../assets/xmas/fireplace.png'
import xm_sleigh from '../../assets/xmas/sleigh.png'
import xm_house from '../../assets/xmas/house.png'
import xm_globe from '../../assets/xmas/globe.png'
import fu_sofa from '../../assets/furni/sofa.png'
import fu_armchair from '../../assets/furni/armchair.png'
import fu_shelf from '../../assets/furni/shelf.png'
import fu_lamp from '../../assets/furni/lamp.png'
import fu_flowers from '../../assets/furni/flowers.png'
import fu_coffee from '../../assets/furni/coffee.png'
import fu_leafy from '../../assets/furni/leafy.png'
import fu_tree from '../../assets/furni/tree.png'
import fu_fern from '../../assets/furni/fern.png'
import fu_stool from '../../assets/furni/stool.png'
import fu_counter from '../../assets/furni/counter.png'
import fu_fridge from '../../assets/furni/fridge.png'
import fu_cooler from '../../assets/furni/cooler.png'
import fu_vending from '../../assets/furni/vending.png'
import fu_board from '../../assets/furni/board.png'
import fu_sink from '../../assets/furni/sink.png'
import fu_stove from '../../assets/furni/stove.png'
import fu_billiard from '../../assets/furni/billiard.png'
import fu_foosball from '../../assets/furni/foosball.png'
import fu_pingpong from '../../assets/furni/pingpong.png'
import fu_recycle from '../../assets/furni/recycle.png'
import fu_dining from '../../assets/furni/dining.png'
import fu_diningr from '../../assets/furni/diningr.png'
import fu_cakecase from '../../assets/furni/cakecase.png'
import fu_winerack from '../../assets/furni/winerack.png'
import fu_easel from '../../assets/furni/easel.png'
import fu_snacks from '../../assets/furni/snacks.png'
import fu_poinsettia from '../../assets/furni/poinsettia.png'

/** Dibujo de la oficina: suelo y paredes en una capa y cada mueble como un sprite SVG con el mismo trazo oscuro que los personajes. */

const T = 40 // unidades del viewBox por celda
// contorno: tinte oscuro del acento en vez de casi negro, para que las piezas no parezcan recortadas (Gather no usa negro puro)
const OL = 'color-mix(in srgb, var(--accent) 14%, #0e0f24)'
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
  face: ChairFace
  /** diseño de la pantalla (p programador, m marketing, g diseño, e correo); vacío = el de serie */
  scr: string
  /** ordenador encendido: hay alguien sentado a su lado */
  on: boolean
  /** accesorios por celda del escritorio (bit 1 teclado, bit 2 alfombrilla) */
  acc: number[]
  /** monitor de cada celda de un escritorio vacío (0 ninguno · 1 monitor · 2 doble · 3 portátil) */
  mons: number[]
  /** tramo de un escritorio vertical: one · top · mid · bot */
  v: string
  /** pieza espejada (girada 180° a mano) */
  flip: boolean
  /** visto de espaldas (escritorios, pantallas, sofás, estantes, mostradores) */
  back: boolean
  /** giro en cuartos de vuelta (0–3); con 1 o 3 la pieza ocupa `n` celdas hacia abajo */
  rot: number  /** lámpara encendida (L, l) */
  lit: boolean
  /** mostrador lateral cuyo extremo inferior toca un mostrador horizontal (unión en L) */
  join?: boolean
}
/** Cuánto sobresale cada mueble por encima de su celda (pantallas, hojas, respaldo, copa), en celdas. */
const RISE: Record<string, number> = { T: 0.85, U: 0.6, W: 0.85, V: 0.8, P: 0.9, F: 0.75, Y: 0.75, A: 1.3, Z: 0.55, p: 1.35, b: 1.1, u: 0.35, m: 0.3, n: 0.25, l: 0.5, i: 0.45, y: 0.1, o: 0.05, q: 0.05, S: 0.4, B: 0.9, M: 0.25, K: 0.6, L: 1, X: 1.3, D: 0.85, I: 0.85, C: 0.5, H: 0.6, J: 0.3, a: 1.6, c: 0.5, e: 1, g: 0.5, h: 0.6, s: 1, d: 0.8, v: 0.6, x: 1, z: 0.7, '1': 1.1, '2': 1.1, '3': 1.2, '4': 1.1, '5': 0.9, '6': 0.9, '7': 1, '8': 0.9, '9': 0.7, '0': 0.9, '%': 1, '&': 1, '=': 0.9, '+': 0.9, '@': 1, '$': 1.1, '^': 0.6 }
/** Los que se unen en un solo sprite cuando hay varias celdas seguidas. */
const MERGE = 'TUWSBMKCHJmD3456789%&=+'
/** Muebles de la hoja nueva (cocina, ocio y comedor) con su ancho recomendado en casillas; el catálogo los pinta con ese ancho. */
export const NEW_FURNI = '1234567890%&=+@$^'
const DEFN: Record<string, number> = { '3': 2, '4': 2, '5': 2, '6': 2, '7': 3, '8': 3, '9': 4, '%': 3, '&': 2, '=': 2, '+': 3 }
const CHAIRS = 'CHJ'
/** Piezas altas y simétricas (plantas, lámparas): solo se espejan, no se tumban a 90°. */
const UPRIGHT = 'PFYAZpbuLXlacegh' + 's' + '1234567890%&=+@$^'
/** Piezas que se alargan: al girar 90° ocupan celdas hacia abajo. */
export const STRETCH = 'SBMKm'

function props(l: PlazaLayout, seated: ReadonlySet<string>, lamps: ReadonlySet<string>): Prop[] {
  const out: Prop[] = []
  const rc = (x: number, y: number): string => l.rot?.[y]?.[x] ?? '.'
  // giro de una pieza no escritorio ni silla: 1 y 3 solo con muebles que se pueden tumbar
  const turn = (c: string, x: number, y: number): number => {
    if ('TUWV'.includes(c)) return deskRot(c, rc(x, y))
    if ('DI'.includes(c) || CHAIRS.includes(c) || PLAZA_WALLS.includes(c)) return 0
    const m = rc(x, y)
    return m === '1' || m === '3' ? (UPRIGHT.includes(c) ? 0 : Number(m)) : m === '2' || m === 'x' ? 2 : 0
  }
  l.obj.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = row[x]!
      if (!RISE[c]) continue
      const face = CHAIRS.includes(c) ? chairFacing(l.obj, x, y, l.rot) : 'd'
      const q = turn(c, x, y)
      let n = 1
      if (q % 2 === 1) {
        // en vertical: la pieza empieza en su celda superior y baja mientras haya la misma pieza con el mismo giro
        if (STRETCH.includes(c) || 'TUWV'.includes(c)) {
          if (l.obj[y - 1]?.[x] === c && turn(c, x, y - 1) === q) continue
          while (l.obj[y + n]?.[x] === c && turn(c, x, y + n) === q) n++
        }
      } else if (MERGE.includes(c)) {
        // las sillas contiguas solo se unen si miran igual
        while (row[x + n] === c && (!CHAIRS.includes(c) || chairFacing(l.obj, x + n, y, l.rot) === face)) n++
      }
      let on = false
      // encendido si hay alguien sentado al lado o si se encendió a mano (la propia celda del escritorio)
      for (let i = 0; i < n && !on; i++) for (const [dx, dy] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0]] as const) on ||= seated.has(q % 2 === 1 ? `${x + dx},${y + i + dy}` : `${x + i + dx},${y + dy}`)
      if (c === 'q') on = seated.has(`b:${x},${y}`)
      const desk = 'TUWVDI'.includes(c)
      const info = (i: number): ReturnType<typeof deskGet> => deskGet(c, q % 2 === 1 ? rc(x, y + i) : rc(x + i, y))
      const scr = desk ? ['', 'p', 'm', 'g', 'e'][info(0).d]! : ''
      const acc = desk ? Array.from({ length: n }, (_, i) => info(i).a & 11) : []
      const mons = desk ? Array.from({ length: n }, (_, i) => info(i).mon) : []
      const v = c === 'I' ? (l.obj[y - 1]?.[x] === c ? (l.obj[y + 1]?.[x] === c ? 'mid' : 'bot') : l.obj[y + 1]?.[x] === c ? 'top' : 'one') : ''
      const backable = 'TUWVD'.includes(c) || 'SBK'.includes(c)
      const back = 'TUWVD'.includes(c) ? q % 2 === 0 && (info(0).a & 4) > 0 : 'SBK'.includes(c) && q === 2
      const flip = !backable && (c === 'I' ? (info(0).a & 4) > 0 : q === 2)
      out.push({ ch: c, x, y, n, floor: l.floor[y]?.[x] ?? '.', face, scr, on, acc, mons, v, flip, back, rot: q % 2 === 1 ? q : 0, lit: lamps.has(`${x},${y}`), join: c === 'K' && q % 2 === 1 && l.obj[y + n]?.[x] === 'K' && turn('K', x, y + n) % 2 === 0 })
      if (q % 2 === 0) x += n - 1
    }
  })
  return out
}

/** Cuerpo común de los escritorios: sombra, patas, frente con cajón, tablero con canto y brillo (luz arriba a la izquierda). */
function DeskBase({ w, R, top, front, edge }: { w: number; R: number; top: string; front: string; edge?: string }): ReactNode {
  return (
    <>
      <rect x="4" y={R + 31} width={w - 4} height="8" rx="4" fill="#000" opacity=".3" />
      <rect x="5" y={R + 20} width={w - 10} height="14" rx="3" fill={front} stroke={OL} strokeWidth="2" />
      <rect x="6" y={R + 28} width={w - 12} height="5" rx="2" fill={SH} />
      <rect x="8" y={R + 24} width={w - 16} height="7" rx="1.5" fill="none" stroke={OL} strokeOpacity=".35" strokeWidth="1" />
      <rect x={w * 0.5 - 7} y={R + 25} width="14" height="3" rx="1.5" fill="#d9a35f" stroke={OL} strokeWidth=".8" />
      <rect x="2" y={R + 6} width={w - 4} height="18" rx="5" fill={top} stroke={OL} strokeWidth="2" />
      <rect x="3.5" y={R + 19} width={w - 7} height="4" rx="2" fill={SH} />
      <path d={"M" + (w - 2) + " " + (R + 10) + "l4 -3v22l-4 3z"} fill="#000" opacity=".32" />
      <rect x="6" y={R + 8} width={w - 14} height="3" rx="1.5" fill="#fff" opacity=".3" />
      <rect x="3" y={R + 8} width="2.5" height="11" rx="1.2" fill={HI} />
      {edge && <rect x="4" y={R + 21} width={w - 8} height="2.5" rx="1.2" fill={edge} />}
    </>
  )
}

/** Taza con asa, café y vapor. */
const Mug = ({ w, R }: { w: number; R: number }): ReactNode => (
  <>
    <rect x={w - 14} y={R + 8} width="7" height="8" rx="2" fill="#f4f6fc" stroke={OL} strokeWidth="1.5" />
    <rect x={w - 13} y={R + 8.5} width="5" height="2" rx="1" fill="#6b4527" />
    <rect x={w - 8.5} y={R + 10} width="1.2" height="5" fill={SH} />
    <path d={"M" + (w - 7) + " " + (R + 10) + "q4 0 0 4"} fill="none" stroke={OL} strokeWidth="1.5" />
    <path d={"M" + (w - 11) + " " + (R + 6) + "q-2 -2 0 -4"} fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="1" strokeLinecap="round" />
  </>
)

/** Teclado con teclas y, opcionalmente, ratón al lado. */
function Keys({ x, y, w, mouse }: { x: number; y: number; w: number; mouse?: boolean }): ReactNode {
  return (
    <>
      <rect x={x} y={y} width={w} height="7" rx="2" fill="#dfe4f2" stroke={OL} strokeWidth="1.5" />
      <rect x={x + 1} y={y + 1} width={w - 2} height="1.5" rx=".7" fill="#fff" opacity=".7" />
      <path d={"M" + (x + 3) + " " + (y + 3.6) + "h" + (w - 6) + "M" + (x + 3) + " " + (y + 5.4) + "h" + (w - 6)} stroke="#8a93b4" strokeWidth="1.2" strokeDasharray="1.6 1.2" />
      {mouse && (
        <>
          <ellipse cx={x + w + 5} cy={y + 4} rx="2.6" ry="3.6" fill="#f4f6fc" stroke={OL} strokeWidth="1.3" />
          <path d={"M" + (x + w + 5) + " " + (y + 1) + "v2"} stroke={OL} strokeWidth=".8" />
        </>
      )}
    </>
  )
}

/** Monitor con marco fino, pie y reflejo; (x, y) es la esquina de la caja y la pantalla va dentro. */
function Monitor({ x, y, w, h, d, on, grad, bezel = '#1a1d33' }: { x: number; y: number; w: number; h: number; d: string; on: boolean; grad: string; bezel?: string }): ReactNode {
  return (
    <>
      <rect x={x + w / 2 - 5} y={y + h} width="10" height="3" fill="#2a2f4a" stroke={OL} strokeWidth="1.2" />
      <rect x={x + w / 2 - 8} y={y + h + 2} width="16" height="3.5" rx="1.7" fill="#3a4160" stroke={OL} strokeWidth="1.3" />
      <rect x={x} y={y} width={w} height={h} rx="2.5" fill={bezel} stroke={OL} strokeWidth="2" />
      <Display x={x + 2} y={y + 2} w={w - 4} h={h - 5} d={d} on={on} grad={grad} />
      <rect x={x + 1.5} y={y + h - 3} width={w - 3} height="1.5" fill={SH} />
      <rect x={x + 1} y={y + 1} width={w - 2} height="1" fill="#fff" opacity=".2" />
    </>
  )
}

/** Contenido de un monitor: apagado es negro; encendido muestra el diseño elegido o el degradado de serie. */
function Display({ x, y, w, h, d, on, grad }: { x: number; y: number; w: number; h: number; d: string; on: boolean; grad: string }): ReactNode {
  if (!on) {
    return (
      <>
        <rect x={x} y={y} width={w} height={h} rx="1.5" fill="#0b0d18" />
        <path d={`M${x + 1} ${y + h - 1}L${x + w * 0.55} ${y + 1}h${w * 0.2}L${x + w * 0.2} ${y + h - 1}z`} fill="#fff" opacity=".07" />
      </>
    )
  }
  const u = (f: number): number => x + w * f
  const v = (f: number): number => y + h * f
  switch (d) {
    case 'p': // programador: editor oscuro con código
      return (
        <>
          <rect x={x} y={y} width={w} height={h} rx="1.5" fill="#12172b" />
          <path d={`M${u(0.1)} ${v(0.2)}h${w * 0.3}`} stroke="#c678dd" strokeWidth="1.6" strokeLinecap="round" />
          <path d={`M${u(0.2)} ${v(0.45)}h${w * 0.5}`} stroke="#61afef" strokeWidth="1.6" strokeLinecap="round" />
          <path d={`M${u(0.2)} ${v(0.7)}h${w * 0.35}`} stroke="#98c379" strokeWidth="1.6" strokeLinecap="round" />
          <path d={`M${u(0.1)} ${v(0.9)}h${w * 0.2}`} stroke="#e5c07b" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )
    case 'm': // marketing: gráfico de barras
      return (
        <>
          <rect x={x} y={y} width={w} height={h} rx="1.5" fill="#fff4ea" />
          {[0.35, 0.6, 0.45, 0.85].map((a, i) => (
            <rect key={i} x={u(0.12 + i * 0.22)} y={v(0.92 - a * 0.8)} width={w * 0.15} height={h * a * 0.8} fill={['#ff8a5c', '#ffb86c', '#43b9a0', '#6a7cf5'][i]} />
          ))}
          <path d={`M${u(0.08)} ${v(0.5)}L${u(0.4)} ${v(0.3)}L${u(0.6)} ${v(0.4)}L${u(0.92)} ${v(0.1)}`} fill="none" stroke="#2a2f4a" strokeWidth="1.2" />
        </>
      )
    case 'g': // diseño: formas sobre lienzo
      return (
        <>
          <rect x={x} y={y} width={w} height={h} rx="1.5" fill="#2b2540" />
          <circle cx={u(0.3)} cy={v(0.42)} r={h * 0.25} fill="#ff6fa8" />
          <rect x={u(0.5)} y={v(0.2)} width={w * 0.3} height={h * 0.4} fill="#6fe0ff" />
          <path d={`M${u(0.2)} ${v(0.9)}l${w * 0.2} -${h * 0.3}l${w * 0.2} ${h * 0.3}z`} fill="#ffd166" />
        </>
      )
    case 'e': // correo: bandeja de entrada
      return (
        <>
          <rect x={x} y={y} width={w} height={h} rx="1.5" fill="#eaf1ff" />
          <rect x={u(0.12)} y={v(0.15)} width={w * 0.76} height={h * 0.3} rx="1" fill="#fff" stroke="#6a7cf5" strokeWidth="1" />
          <path d={`M${u(0.12)} ${v(0.15)}l${w * 0.38} ${h * 0.15}l${w * 0.38} -${h * 0.15}`} fill="none" stroke="#6a7cf5" strokeWidth="1" />
          <path d={`M${u(0.12)} ${v(0.62)}h${w * 0.6}M${u(0.12)} ${v(0.84)}h${w * 0.45}`} stroke="#9aa3c4" strokeWidth="1.6" strokeLinecap="round" />
        </>
      )
    default:
      return <rect x={x} y={y} width={w} height={h} rx="1.5" fill={grad} />
  }
}

/** T: doble pantalla en la oficina; sobre madera, una mesa con papeles. */
function Desk({ n, office, scr, on }: { n: number; office: boolean; scr: string; on: boolean }): ReactNode {
  const w = n * T
  const R = RISE.T! * T
  return (
    <>
      <DeskBase w={w} R={R} top="#8b5e3c" front="#5b3b25" />
      {Array.from({ length: n }, (_, i) => {
        const cx = i * T + T / 2
        return office ? (
          <g key={i}>
            <Monitor x={cx - 19.5} y={R - 21} w={19} h={23} d={scr} on={on} grad="url(#plz-scr0)" />
            <Monitor x={cx + 0.5} y={R - 21} w={19} h={23} d={scr} on={on} grad="url(#plz-scr1)" />
            {on && !scr && <path d={`M${cx - 16} ${R - 13}h9M${cx - 16} ${R - 8}h6M${cx - 16} ${R - 3}h8M${cx + 4} ${R - 13}h10M${cx + 4} ${R - 8}h7M${cx + 4} ${R - 3}h9`} stroke="#fff" strokeOpacity=".6" strokeWidth="1.6" strokeLinecap="round" />}
            <Keys x={cx - 12} y={R + 12} w={20} mouse />
          </g>
        ) : (
          <g key={i}>
            <rect x={cx - 9} y={R + 12} width="20" height="8" rx="1.5" fill="#dfe4f2" stroke={OL} strokeWidth="1.2" />
            <rect x={cx - 11} y={R + 10} width="20" height="9" rx="1.5" fill="#f4f6fc" stroke={OL} strokeWidth="1.5" />
            <path d={`M${cx - 8} ${R + 13}h14M${cx - 8} ${R + 16}h9`} stroke="#9aa3c4" strokeWidth="1" />
            <path d={`M${cx + 6} ${R + 17}l7 -3`} stroke="#ff6fa8" strokeWidth="2" strokeLinecap="round" />
          </g>
        )
      })}
      <Mug w={w} R={R} />
    </>
  )
}

/** U: escritorio claro con portátil. */
function LaptopDesk({ n, scr, on }: { n: number; scr: string; on: boolean }): ReactNode {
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
            {scr || !on ? <Display x={cx - 8} y={R - 4} w={16} h={13} d={scr} on={on} grad="url(#plz-scr2)" /> : <path d={`M${cx - 9.5} ${R + 10}l1.5 -15h16l1.5 15z`} fill="url(#plz-scr2)" />}
            {on && !scr && <circle cx={cx} cy={R + 1} r="2.2" fill="#fff" opacity=".7" />}
            <rect x={cx - 15} y={R + 12} width="30" height="6.5" rx="2" fill="#cfd5ea" stroke={OL} strokeWidth="1.5" />
            <rect x={cx - 14} y={R + 12.8} width="28" height="1.4" rx=".7" fill="#fff" opacity=".7" />
            <path d={`M${cx - 10} ${R + 15}h20`} stroke="#8a93b4" strokeWidth="1.4" strokeDasharray="1.8 1.4" />
            <rect x={cx - 3} y={R + 17} width="6" height="1.2" rx=".6" fill="#8a93b4" />
          </g>
        )
      })}
      <Mug w={w} R={R} />
    </>
  )
}

/** W: escritorio gaming con tira RGB, monitor panorámico, teclado luminoso y torre. */
function GamingDesk({ n, scr, on }: { n: number; scr: string; on: boolean }): ReactNode {
  const w = n * T
  const R = RISE.W! * T
  const tower = n >= 2
  const mx = 8
  const mw = w - 16 - (tower ? 20 : 0)
  return (
    <>
      <DeskBase w={w} R={R} top="#2b2e4a" front="#191b30" edge="url(#plz-rgb)" />
      <rect x={mx + mw / 2 - 3} y={R + 1} width="6" height="8" fill="#14162b" stroke={OL} strokeWidth="1.5" />
      <rect x={mx + mw / 2 - 9} y={R + 5} width="18" height="3.5" rx="1.7" fill="#14162b" stroke={OL} strokeWidth="1.3" />
      <rect x={mx} y={R - 18} width={mw} height="21" rx="3" fill="#10121f" stroke={OL} strokeWidth="2" />
      <rect x={mx + 1} y={R - 17} width={mw - 2} height="1" fill="#fff" opacity=".18" />
      <Display x={mx + 2} y={R - 16} w={mw - 4} h={17} d={scr} on={on} grad="url(#plz-scr2)" />
      {on && !scr && <path d={`M${mx + 6} ${R - 11}h${mw * 0.3}M${mx + 6} ${R - 6}h${mw * 0.2}`} stroke="#fff" strokeOpacity=".5" strokeWidth="2" strokeLinecap="round" />}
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
function Screen({ scr, on }: { scr: string; on: boolean }): ReactNode {
  const R = RISE.V! * T
  return (
    <>
      <ellipse cx="20" cy={R + 36} rx="13" ry="3.8" fill="#000" opacity=".3" />
      <ellipse cx="20" cy={R + 33} rx="11" ry="3" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="18" y="30" width="4" height={R + 4} fill="#8a92aa" stroke={OL} strokeWidth="1" />
      <rect x="18" y="30" width="1.6" height={R + 4} fill={HI} />
      <rect x="2" y="2" width="36" height="30" rx="3" fill="#1a1d33" stroke={OL} strokeWidth="2" />
      <rect x="3" y="3" width="34" height="1.8" rx=".9" fill={HI} />
      <rect x="3" y="29.2" width="34" height="2.2" rx="1" fill={SH} />
      <Display x={5} y={5} w={30} h={24} d={scr} on={on} grad="url(#plz-scr1)" />
      {on && !scr && (
        <>
          <path d="M5 24Q13 16 20 22T35 18V29H5z" fill="#fff" opacity=".22" />
          <circle cx="27" cy="12" r="3" fill="#fff" opacity=".6" />
        </>
      )}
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
          <path d="M0 0C-13 -2 -17 -17 -8 -26C-4 -30 -1 -27 0 -25z" fill="#fff" opacity=".12" />
          <path d="M0 -3V-24M-1 -12L-10 -17M1 -12L10 -17M-1 -7L-8 -9M1 -7L8 -9" stroke="#0e3a22" strokeOpacity=".55" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      ))}
      <path d={`M10 ${R + 14}h20l-3 20h-14z`} fill="#e9dcc6" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <path d={`M10.8 ${R + 20}h18.4l-.8 5h-16.8z`} style={{ fill: mix(70, '#2a1630') }} />
      <path d={`M24 ${R + 17}h6l-3 17h-5z`} fill={SH} />
      <rect x="10" y={R + 12.5} width="8" height="1.6" rx=".8" fill="#fff" opacity=".6" />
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
      <path d={`M24 ${R + 13}h7l-2 20q-3 1 -5 1z`} fill={SH} />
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
      <rect x="21" y="4" width="5" height={R + 16} rx="2.5" fill={SH} />
      <rect x="15" y="6" width="2.5" height={R + 10} rx="1.2" fill="#fff" opacity=".25" />
      <path d={`M20 6V${R + 14}M16.5 8V${R + 12}M23.5 8V${R + 12}`} stroke="#1f6a3a" strokeOpacity=".55" strokeWidth="1.4" />
      <path d={`M16 14h-2M24 20h2M16 ${R - 2}h-2M24 ${R + 6}h2M9 ${R - 2}h-2M30 ${R - 6}h2`} stroke="#fff" strokeOpacity=".8" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="20" cy="4" r="4" fill="#ff7a9c" stroke={OL} strokeWidth="1.5" />
      <circle cx="20" cy="4" r="1.5" fill="#ffd166" />
      <path d={`M11 ${R + 16}h18l-2.5 18h-13z`} fill="#c8643b" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <path d={`M25 ${R + 19}h4l-2 15h-3z`} fill={SH} />
      <rect x="9" y={R + 13} width="22" height="6" rx="2.5" fill="#e07a4d" stroke={OL} strokeWidth="2" />
      <rect x="11" y={R + 14} width="10" height="1.5" rx=".7" fill="#fff" opacity=".4" />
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
          <path d={`M${cx + r * 0.2} ${R + cy + r * 0.95}A${r} ${r} 0 0 0 ${cx + r * 0.95} ${R + cy - r * 0.2}A${r * 0.8} ${r * 0.8} 0 0 1 ${cx + r * 0.2} ${R + cy + r * 0.95}z`} fill={SH} />
          <circle cx={cx - r * 0.3} cy={R + cy - r * 0.3} r={r * 0.4} fill="#fff" opacity=".16" />
        </g>
      ))}
      <path d={`M10 ${R + 24}h20l-2.5 14h-15z`} fill="#3a3f5e" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <rect x="8" y={R + 21} width="24" height="6" rx="2.5" fill="#4a5075" stroke={OL} strokeWidth="2" />
      <rect x="9" y={R + 28} width="22" height="3" style={{ fill: mix(65, '#1b1530') }} />
      <path d={`M25 ${R + 27}h5l-2 11h-4z`} fill={SH} />
      <rect x="11" y={R + 22} width="9" height="1.5" rx=".7" fill="#fff" opacity=".3" />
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
      <path d={`M25 ${R + 19}h4l-2 15h-3z`} fill={SH} />
      <rect x="9" y={R + 14} width="22" height="5" rx="2" style={{ fill: mix(75, '#2a1630') }} stroke={OL} strokeWidth="2" />
      <rect x="11" y={R + 15} width="10" height="1.4" rx=".7" fill="#fff" opacity=".35" />
    </>
  )
}

/** Sombreado fijo (luz arriba a la izquierda): realce claro en tapas y sombra oscura en el lado contrario. */
const HI = 'rgba(255,255,255,.22)'
const SH = 'rgba(0,0,0,.26)'

function Sofa({ n }: { n: number }): ReactNode {
  const w = n * T
  const dark = mix(42, '#120c20')
  const main = mix(68, '#1b1530')
  return (
    <>
      <rect x="3" y="51" width={w - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x="4" y="2" width={w - 8} height="28" rx="9" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="8" y="3.5" width={w - 16} height="4" rx="2" fill={HI} />
      <rect x="6" y="32" width={w - 12} height="17" rx="4" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="6" y="42" width={w - 12} height="7" rx="3" fill={SH} />
      {Array.from({ length: n }, (_, i) => {
        const x = 12 + i * ((w - 24) / n)
        const cw = (w - 24) / n - 1.5
        return (
          <g key={i}>
            <rect x={x} y="23" width={cw} height="22" rx="6" style={{ fill: main }} stroke={OL} strokeWidth="1.5" />
            <rect x={x + 2} y="24.5" width={cw - 4} height="3.5" rx="1.75" fill={HI} />
            <rect x={x + 1} y="38" width={cw - 2} height="6" rx="3" fill={SH} />
          </g>
        )
      })}
      {[1, w - 14].map((x) => (
        <g key={x}>
          <rect x={x} y="13" width="13" height="37" rx="6" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
          <rect x={x + 2.5} y="14.5" width="8" height="9" rx="4" fill={HI} />
          <rect x={x + 1} y="41" width="11" height="8" rx="4" fill={SH} />
        </g>
      ))}
      <rect x="8" y="49" width="4" height="4" rx="1" fill={OL} />
      <rect x={w - 12} y="49" width="4" height="4" rx="1" fill={OL} />
    </>
  )
}

/** Sofá visto desde un lado (giro 90°/270°): respaldo contra una pared, asientos en columna, brazos en los extremos y el frente del brazo bajo la tapa. */
function SofaSide({ n, mirror }: { n: number; mirror: boolean }): ReactNode {
  const L = n * T
  const H = RISE.S! * T
  const dark = mix(42, '#120c20')
  const main = mix(68, '#1b1530')
  return (
    <g transform={mirror ? 'translate(' + T + ' 0) scale(-1 1)' : undefined}>
      <rect x="3" y={L + H - 4} width={T - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x="3" y={L - 6} width={T - 8} height={H + 4} rx="4" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="3" y={L + H * 0.45} width={T - 8} height={H * 0.55 - 3} rx="3" fill={SH} />
      <rect x="2" y="0" width={T - 6} height={L} rx="7" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x={T - 17} y="2" width="13" height={L - 4} rx="5" style={{ fill: dark }} stroke={OL} strokeWidth="1.2" />
      <rect x={T - 15} y="4" width="3" height={L - 8} rx="1.5" fill={HI} />
      {Array.from({ length: n }, (_, i) => (
        <g key={i}>
          <rect x="6" y={i * T + 9} width={T - 24} height={T - 12} rx="5" style={{ fill: main }} stroke={OL} strokeWidth="1.5" />
          <rect x="8" y={i * T + 10.5} width={T - 28} height="3.5" rx="1.75" fill={HI} />
        </g>
      ))}
      <rect x="2" y="0" width={T - 6} height="10" rx="5" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="5" y="1.5" width={T - 12} height="3.5" rx="1.75" fill={HI} />
      <rect x="2" y={L - 11} width={T - 6} height="11" rx="5" style={{ fill: dark }} stroke={OL} strokeWidth="1.5" />
      <rect x="5" y={L - 10} width={T - 12} height="3.5" rx="1.75" fill={HI} />
    </g>
  )
}

const BOOKS = ['#e0557a', '#5b73f0', '#ffd166', '#43b96a', '#8a6cf0', '#ff8a3d', '#6fe0ff']
function Shelf({ n }: { n: number }): ReactNode {
  const w = n * T
  const bases = [30, 48, 64]
  const books: ReactNode[] = []
  bases.forEach((base, k) => {
    for (let x = 6, j = 0; x < w - 8; j++) {
      const bw = 4 + Math.floor(rnd(j * 13 + k * 7) * 4)
      const bh = 9 + Math.floor(rnd(j * 5 + k * 11 + 3) * 7)
      if (rnd(j * 3 + k) > 0.12) {
        const col = BOOKS[Math.floor(rnd(j * 17 + k * 5) * BOOKS.length)]
        books.push(
          <g key={k + '-' + j}>
            <rect x={x} y={base - bh} width={bw} height={bh} rx="1" fill={col} stroke="#1a0f08" strokeWidth=".7" />
            <rect x={x + bw - 1.4} y={base - bh} width="1.4" height={bh} fill={SH} />
            <rect x={x + 0.6} y={base - bh + 0.6} width="0.9" height={bh - 1.2} fill={HI} />
          </g>
        )
      }
      x += bw + 1
    }
  })
  return (
    <>
      <rect x="4" y="69" width={w - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x="2" y="10" width={w - 4} height="62" rx="2" fill="#6b4527" stroke="#2a180c" strokeWidth="1.5" />
      <rect x="5" y="13" width={w - 10} height="54" fill="#2c1d12" />
      <rect x="5" y="13" width={w - 10} height="6" fill="rgba(0,0,0,.4)" />
      {books}
      {bases.map((y) => (
        <g key={y}>
          <rect x="5" y={y} width={w - 10} height="4" fill="#8b5e3c" stroke="#2a180c" strokeWidth=".8" />
          <rect x="5" y={y} width={w - 10} height="1.2" fill="rgba(255,220,170,.35)" />
        </g>
      ))}
      <rect x="2" y="2" width={w - 4} height="9" rx="2" fill="#a77248" stroke="#2a180c" strokeWidth="1.5" />
      <rect x="4" y="3" width={w - 8} height="2.2" rx="1.1" fill="rgba(255,230,190,.45)" />
      <rect x={w - 6} y="11" width="4" height="60" fill={SH} />
      <rect x="2" y="70" width={w - 4} height="4" fill="#4a2f1a" stroke="#2a180c" strokeWidth="1" />
    </>
  )
}

/** Estantería vista desde un lado (giro 90°/270°): como en Gather, solo se ve el costado, una columna estrecha y maciza con la tapa clara y el canto frontal oscuro. */
function ShelfSide({ n, mirror }: { n: number; mirror: boolean }): ReactNode {
  const L = n * T
  const H = RISE.B! * T
  const x0 = 10
  const w = T - 20
  return (
    <g transform={mirror ? 'translate(' + T + ' 0) scale(-1 1)' : undefined}>
      <rect x={x0 - 1} y={L + H - 4} width={w + 2} height="7" rx="3.5" fill="#000" opacity=".3" />
      <rect x={x0} y={L - 2} width={w} height={H + 2} rx="2" fill="#5a3a20" stroke="#2a180c" strokeWidth="1.5" />
      <rect x={x0} y={L - 2} width="3" height={H + 2} fill={HI} />
      <rect x={x0 + w - 4} y={L - 2} width="4" height={H + 2} fill={SH} />
      <rect x={x0} y={L + H - 6} width={w} height="6" fill="#3a2412" />
      <rect x={x0 - 1} y="0" width={w + 2} height={L} rx="3" fill="#a77248" stroke="#2a180c" strokeWidth="1.5" />
      <rect x={x0 + 2} y="2" width="3" height={L - 4} rx="1.5" fill="rgba(255,230,190,.5)" />
      <rect x={x0 + w - 5} y="3" width="3" height={L - 6} rx="1.5" fill={SH} />
      {Array.from({ length: n }, (_, i) => (
        <rect key={i} x={x0 + 4} y={i * T + T - 1.5} width={w - 8} height="2" rx="1" fill="#6b4527" opacity=".7" />
      ))}
    </g>
  )
}

/** Mostrador visto de lado: el tablero claro corre a lo largo con sus objetos y al final se ve el costado del mueble con la puerta y el tirador. */
function CounterSide({ n, mirror, join }: { n: number; mirror: boolean; join?: boolean }): ReactNode {
  const L = n * T
  const H = RISE.K! * T
  // en L sobre un mostrador horizontal: sin frente propio, la tapa baja hasta fundirse con el de abajo
  const TL = join ? L + H : L
  const x0 = 4
  const w = T - 8
  return (
    <g transform={mirror ? 'translate(' + T + ' 0) scale(-1 1)' : undefined}>
      {!join && (
        <>
          <rect x={x0 - 1} y={L + H - 5} width={w + 2} height="8" rx="4" fill="#000" opacity=".3" />
          <rect x={x0 + 1} y={L - 2} width={w - 2} height={H + 2} rx="2" fill="#46506e" stroke={OL} strokeWidth="1.5" />
          <rect x={x0 + 1} y={L - 2} width="3" height={H + 2} fill={HI} />
          <rect x={x0 + w - 5} y={L - 2} width="4" height={H + 2} fill={SH} />
          <rect x={x0 + 6} y={L + 6} width={w - 12} height={H - 12} rx="1.5" fill="none" stroke={OL} strokeOpacity=".5" />
          <rect x={x0 + w / 2 - 1} y={L + 9} width="2" height="7" rx="1" fill="#d9a35f" />
        </>
      )}
      <rect x={x0} y="0" width={w} height={TL} rx="3" fill="#d7dcec" stroke={OL} strokeWidth="1.8" />
      {/* extremos rectos y sin borde: la tapa se prolonga para fundirse con un mostrador horizontal puesto en L */}
      <rect x={x0 + 1} y="-5" width={w - 2} height="14" fill="#d7dcec" />
      <rect x={x0} y="-5" width="1.8" height="14" fill={OL} />
      <rect x={x0 + w - 1.8} y="-5" width="1.8" height="14" fill={OL} />
      <rect x={x0 + 2} y="2" width="3" height={TL - 4} rx="1.5" fill="#fff" opacity=".8" />
      <rect x={x0 + w - 5} y="3" width="3" height={TL - 6} rx="1.5" fill={SH} />
      {Array.from({ length: n }, (_, i) => {
        const cy = i * T + T / 2
        return i % 3 === 0 ? (
          <g key={i}>
            <rect x={x0 + 7} y={cy - 8} width="16" height="16" rx="2" fill="#2a2f4a" stroke={OL} strokeWidth="1.3" />
            <rect x={x0 + 10} y={cy - 5} width="10" height="6" rx="1" fill="#6fe0ff" opacity=".7" />
            <circle cx={x0 + 15} cy={cy + 4} r="1.6" fill="#ff5c7a" />
          </g>
        ) : i % 3 === 1 ? (
          <g key={i}>
            <rect x={x0 + 9} y={cy - 9} width="8" height="7" rx="2" fill="#f4f6fc" stroke={OL} strokeWidth="1.3" />
            <rect x={x0 + 9} y={cy + 2} width="8" height="7" rx="2" fill="#66738f" stroke={OL} strokeWidth="1.3" />
          </g>
        ) : (
          <g key={i}>
            <ellipse cx={x0 + w / 2} cy={cy} rx="9" ry="10" fill="#b9683f" stroke={OL} strokeWidth="1.3" />
            <circle cx={x0 + w / 2 - 3} cy={cy - 3} r="3.6" fill="#ff8a3d" stroke={OL} strokeWidth="1" />
            <circle cx={x0 + w / 2 + 3} cy={cy + 3} r="3.6" fill="#ffd166" stroke={OL} strokeWidth="1" />
          </g>
        )
      })}
    </g>
  )
}

function Table({ n }: { n: number }): ReactNode {
  const w = n * T
  const R = RISE.M! * T
  return (
    <>
      <rect x="5" y={R + 29} width={w - 8} height="8" rx="4" fill="#000" opacity=".3" />
      <rect x="4" y={R + 18} width={w - 8} height="12" rx="2" fill="#4f4a45" stroke={OL} strokeWidth="2" />
      <rect x="1" y={R - 5} width={w - 2} height="28" rx="3" fill="#8f857b" stroke={OL} strokeWidth="2" />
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
      <rect x="2" y={R + 5.5} width={w - 4} height="2" rx="1" fill="#fff" opacity=".75" />
      <rect x="2" y={R + 12.5} width={w - 4} height="1.6" rx=".8" fill={SH} />
      <path d={`M${w} ${R + 7}l4 -3v26l-4 4z`} fill="#000" opacity=".3" />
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

/** Monitor suelto sobre un escritorio vacío: 1 monitor, 2 doble, 3 portátil; sin teclado ni tazas. */
function BareMonitor({ cx, R, mon, scr, on }: { cx: number; R: number; mon: number; scr: string; on: boolean }): ReactNode {
  if (mon === 1)
    return (
      <g>
        <rect x={cx - 3} y={R + 1} width="6" height="8" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
        <rect x={cx - 6} y={R + 8} width="12" height="3" rx="1.5" fill="#2a2f4a" stroke={OL} strokeWidth="1.2" />
        <rect x={cx - 14} y={R - 17} width="28" height="20" rx="2.5" fill="#1a1d33" stroke={OL} strokeWidth="2" />
        <Display x={cx - 12} y={R - 15} w={24} h={16} d={scr} on={on} grad="url(#plz-scr1)" />
      </g>
    )
  if (mon === 2)
    return (
      <g>
        <rect x={cx - 3} y={R + 1} width="6" height="8" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
        <rect x={cx - 19} y={R - 15} width="18" height="17" rx="2.5" fill="#1a1d33" stroke={OL} strokeWidth="2" />
        <Display x={cx - 17} y={R - 13} w={14} h={12} d={scr} on={on} grad="url(#plz-scr0)" />
        <rect x={cx + 1} y={R - 15} width="18" height="17" rx="2.5" fill="#1a1d33" stroke={OL} strokeWidth="2" />
        <Display x={cx + 3} y={R - 13} w={14} h={12} d={scr} on={on} grad="url(#plz-scr1)" />
      </g>
    )
  if (mon === 3)
    return (
      <g>
        <path d={`M${cx - 12} ${R + 12}l2 -19h20l2 19z`} fill="#2b3150" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
        <Display x={cx - 8} y={R - 4} w={16} h={13} d={scr} on={on} grad="url(#plz-scr2)" />
        <rect x={cx - 15} y={R + 12} width="30" height="6" rx="2" fill="#cfd5ea" stroke={OL} strokeWidth="1.5" />
      </g>
    )
  return null
}

/** D: escritorio horizontal vacío; los monitores y accesorios se le añaden aparte. */
function BareDesk({ n, scr, on, mons }: { n: number; scr: string; on: boolean; mons: number[] }): ReactNode {
  const w = n * T
  const R = RISE.D! * T
  return (
    <>
      <DeskBase w={w} R={R} top="#a97c50" front="#6a4630" />
      {mons.map((m, i) => (
        <BareMonitor key={i} cx={i * T + T / 2} R={R} mon={m} scr={scr} on={on} />
      ))}
    </>
  )
}

/** I: tramo de escritorio vertical (visto de lado); un tramo por celda, con el monitor mirando a la izquierda (o a la derecha si se espeja). */
function VDesk({ v, mon, acc, on }: { v: string; mon: number; acc: number; on: boolean }): ReactNode {
  const R = RISE.I! * T
  const top = v === 'top' || v === 'one'
  const bot = v === 'bot' || v === 'one'
  const y0 = top ? R + 4 : R
  const y1 = bot ? R + 34 : R + T
  const m3 = mon === 3
  return (
    <>
      {bot && <rect x="8" y={R + 34} width="26" height="7" rx="3" fill="#000" opacity=".3" />}
      {bot && <rect x="8" y={y1 - 6} width="26" height="12" rx="3" fill="#6a4630" stroke={OL} strokeWidth="2" />}
      <rect x="7" y={y0} width="26" height={y1 - y0} rx={top || bot ? 5 : 0} fill="#a97c50" stroke={top || bot ? OL : 'none'} strokeWidth="2" />
      {!top && !bot && <path d={`M7 ${y0}V${y1}M33 ${y0}V${y1}`} stroke={OL} strokeWidth="2" />}
      {top && !bot && <path d={`M7 ${y0 + 4}V${y1}M33 ${y0 + 4}V${y1}`} stroke={OL} strokeWidth="2" />}
      {bot && !top && <path d={`M7 ${y0}V${y1 - 4}M33 ${y0}V${y1 - 4}`} stroke={OL} strokeWidth="2" />}
      <path d={`M10 ${y0 + 3}V${y1 - 4}`} stroke="#fff" strokeOpacity=".2" strokeWidth="2.5" strokeLinecap="round" />
      {acc & 1 ? (
        <g>
          <rect x="9" y={R + 6} width="8" height="22" rx="2" fill="#e8ecf8" stroke={OL} strokeWidth="1.4" />
          <path d={`M12 ${R + 9}v16M15 ${R + 9}v16`} stroke="#8a93b4" strokeWidth="1.2" strokeDasharray="2 1.5" />
        </g>
      ) : null}
      {acc & 2 ? (
        <g>
          <rect x="21" y={R + 24} width="10" height="12" rx="3" fill="#3b3a7a" stroke={OL} strokeWidth="1.4" />
          <ellipse cx="26" cy={R + 30} rx="2.2" ry="3" fill="#f4f6fc" stroke={OL} strokeWidth="1" />
        </g>
      ) : null}
      {mon > 0 && (
        <g>
          {mon === 2 && <path d={`M17 ${R - 8}L26 ${R - 12}V${R + 3}L17 ${R + 7}z`} fill={on ? 'url(#plz-scr0)' : '#0b0d18'} stroke={OL} strokeWidth="1.6" strokeLinejoin="round" />}
          <rect x="22" y={R + 17} width="3" height="6" fill="#2a2f4a" stroke={OL} strokeWidth="1" />
          <path d={`M14 ${R + (m3 ? 6 : 2)}L26 ${R - (m3 ? 1 : 4)}V${R + (m3 ? 12 : 17)}L14 ${R + (m3 ? 18 : 21)}z`} fill={on ? 'url(#plz-scr1)' : '#0b0d18'} stroke={OL} strokeWidth="1.8" strokeLinejoin="round" />
          <path d={`M26 ${R - (m3 ? 1 : 4)}L30 ${R - (m3 ? 0 : -1)}V${R + (m3 ? 11 : 16)}L26 ${R + (m3 ? 12 : 17)}z`} fill="#1a1d33" stroke={OL} strokeWidth="1.4" strokeLinejoin="round" />
        </g>
      )}
    </>
  )
}

/** X: lámpara de sala (farola alta con pantalla ancha); alumbra toda la sala. */
function Floodlamp({ lit }: { lit: boolean }): ReactNode {
  const R = RISE.X! * T
  return (
    <>
      {lit && <ellipse cx="20" cy={R + 4} rx="34" ry="26" fill="#fff3c4" opacity=".25" />}
      <ellipse cx="20" cy={R + 36} rx="12" ry="4" fill="#000" opacity=".3" />
      <ellipse cx="20" cy={R + 33} rx="9" ry="3.2" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="18.5" y={R + 2} width="3" height="32" fill="#8a92aa" stroke={OL} strokeWidth="1" />
      <path d={`M5 ${R + 4}L13 ${R - 12}H27L35 ${R + 4}z`} fill={lit ? '#fff3c4' : '#6b7088'} stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <ellipse cx="20" cy={R + 4} rx="15" ry="3.5" fill={lit ? '#fffbe6' : '#8a92aa'} stroke={OL} strokeWidth="1.5" />
      <path d={`M27 ${R - 12}L35 ${R + 4}H29z`} fill={SH} />
      <path d={`M13 ${R - 7}h10`} stroke="#fff" strokeOpacity=".55" strokeWidth="2" strokeLinecap="round" />
    </>
  )
}

function Lamp({ lit }: { lit: boolean }): ReactNode {
  const R = RISE.L! * T
  return (
    <>
      {lit && <circle cx="20" cy={R - 24} r="30" fill="#ffd166" opacity=".22" />}
      <ellipse cx="20" cy={R + 36} rx="11" ry="3.5" fill="#000" opacity=".3" />
      <ellipse cx="20" cy={R + 33} rx="8" ry="3" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="19" y={R - 18} width="2.5" height="52" fill="#8a92aa" stroke={OL} strokeWidth="1" />
      <path d={`M8 ${R - 18}L32 ${R - 18}L27 ${R - 36}L13 ${R - 36}z`} fill={lit ? '#ffd166' : '#6b7088'} stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <path d={`M24 ${R - 18}L27 ${R - 36}L30 ${R - 18}z`} fill={SH} />
      <path d={`M14 ${R - 33}h12`} stroke="#fff" strokeOpacity=".5" strokeWidth="2" strokeLinecap="round" />
      <rect x="19.6" y={R - 16} width="1" height="48" fill="#fff" opacity=".35" />
    </>
  )
}

/** Silla vista de perfil: el respaldo queda en el lado opuesto al que mira quien se sienta. */
function SideChair({ face, color, tall }: { face: 'l' | 'r'; color: CSSProperties['fill']; tall?: boolean }): ReactNode {
  const R = RISE.C! * T
  // de perfil la cadera de quien se sienta queda más abajo que el asiento de frente: se baja asiento y respaldo (patas y sombra no se mueven)
  const d = 6
  const top = (tall ? R - 10 : R - 4) + d
  return (
    <g transform={face === 'l' ? 'translate(40 0) scale(-1 1)' : undefined}>
      <ellipse cx="20" cy={R + 36} rx="12" ry="3.5" fill="#000" opacity=".3" />
      <path d={`M20 ${R + 28}l-9 7M20 ${R + 28}l9 7M20 ${R + 28}v8`} stroke={OL} strokeWidth="2" strokeLinecap="round" />
      <rect x="18.5" y={R + 20 + d} width="3" height={10 - d} fill="#2a2f4a" />
      <rect x="2" y={top} width="8" height={R + 22 + d - top} rx="4" style={{ fill: color }} stroke={OL} strokeWidth="2" />
      <rect x="4" y={R + 16 + d} width="28" height="7" rx="3" fill="#3a4064" stroke={OL} strokeWidth="2" />
    </g>
  )
}

/** C: silla de oficina con respaldo del acento. */
function Chair({ face }: { face: ChairFace }): ReactNode {
  const R = RISE.C! * T
  if (face === 'l' || face === 'r') return <SideChair face={face} color={mix(55, '#1b1530')} />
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
        <rect x="9" y={R + 5} width="22" height="19" rx="7" style={{ fill: mix(55, '#1b1530') }} stroke={OL} strokeWidth="2" />
        <rect x="25" y={R + 7} width="5" height="14" rx="2.5" fill={SH} />
        <rect x="12" y={R + 7} width="16" height="3" rx="1.5" fill="#fff" opacity=".25" />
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
      <rect x="11" y={R + 17} width="18" height="2" rx="1" fill={HI} />
      <rect x="10" y={R + 21} width="20" height="2" rx="1" fill={SH} />
    </>
  )
}

/** H: silla gamer de respaldo alto con reposacabezas y laterales. */
function GamerChair({ face }: { face: ChairFace }): ReactNode {
  const R = RISE.H! * T
  if (face === 'l' || face === 'r') return <SideChair face={face} color={mix(80, '#2a1630')} tall />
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

const Pot = ({ y = 26 }: { y?: number }): ReactNode => (
  <>
    <ellipse cx="20" cy={y + 12} rx="11" ry="3.5" fill="#000" opacity=".3" />
    <path d={`M10 ${y}h20l-3 12h-14z`} fill="#b8643c" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
    <path d={`M25 ${y}h5l-3 12h-4z`} fill={SH} />
    <rect x="9" y={y - 2} width="22" height="4" rx="2" fill="#d27a4c" stroke={OL} strokeWidth="1.5" />
    <rect x="11" y={y - 1.4} width="9" height="1.2" rx=".6" fill="#fff" opacity=".4" />
  </>
)

/** Piezas navideñas: sprites de la hoja de Navidad (assets/xmas), apoyados en el suelo de su casilla. El ancho máximo y la altura de la caja (RISE) se ajustan por pieza. */
const XM_SPRITES: Record<string, { src: string; nat: [number, number]; wide: number }> = {
  tree: { src: xm_tree, nat: [117,147], wide: 70 },
  canes: { src: xm_canes, nat: [134,112], wide: 50 },
  snowman: { src: xm_snowman, nat: [124,141], wide: 56 },
  gifts: { src: xm_gifts, nat: [122,121], wide: 52 },
  mistletoe: { src: xm_mistletoe, nat: [90,112], wide: 36 },
  reindeer: { src: xm_reindeer, nat: [113,144], wide: 52 },
  fireplace: { src: xm_fireplace, nat: [145,99], wide: 60 },
  sleigh: { src: xm_sleigh, nat: [132,98], wide: 60 },
  house: { src: xm_house, nat: [137,116], wide: 64 },
  globe: { src: xm_globe, nat: [109,123], wide: 40 }
}
function XmSprite({ k, rise }: { k: string; rise: number }): ReactNode {
  const sp = XM_SPRITES[k]!
  const boxH = T + rise * T
  const sc = Math.min(sp.wide / sp.nat[0], (boxH - 4) / sp.nat[1])
  const w = sp.nat[0] * sc
  const h = sp.nat[1] * sc
  return (
    <>
      <ellipse cx="20" cy={boxH - 3} rx={Math.min(w / 2.4, 17)} ry="3" fill="#000" opacity=".28" />
      <image href={sp.src} x={(T - w) / 2} y={boxH - 3 - h} width={w} height={h} preserveAspectRatio="none" />
    </>
  )
}

/** a: árbol de Navidad. */
export function XmasTree(): ReactNode {
  return <XmSprite k="tree" rise={1.6} />
}
/** c: bastones de caramelo cruzados. */
function CandyCanes(): ReactNode {
  return <XmSprite k="canes" rise={0.5} />
}
/** e: muñeco de nieve. */
function Snowman(): ReactNode {
  return <XmSprite k="snowman" rise={1} />
}
/** g: regalos. */
function Gifts(): ReactNode {
  return <XmSprite k="gifts" rise={0.5} />
}
/** h: muérdago. */
function Mistletoe(): ReactNode {
  return <XmSprite k="mistletoe" rise={0.6} />
}
/** s: reno (sustituye al cascanueces). */
function Nutcracker(): ReactNode {
  return <XmSprite k="reindeer" rise={1} />
}
/** d: chimenea con fuego. */
function Fireplace(): ReactNode {
  return <XmSprite k="fireplace" rise={0.8} />
}
/** v: trineo de Papá Noel. */
function Sleigh(): ReactNode {
  return <XmSprite k="sleigh" rise={0.6} />
}
/** x: casita de jengibre. */
function GingerHouse(): ReactNode {
  return <XmSprite k="house" rise={1} />
}
/** z: globo de nieve. */
function SnowGlobe(): ReactNode {
  return <XmSprite k="globe" rise={0.7} />
}

/** p: palmera alta de hojas arqueadas. */
function Palm(): ReactNode {
  const R = RISE.p! * T
  return (
    <>
      <g transform={`translate(0 ${R - 14})`}>
        <Pot />
      </g>
      <path d={`M20 ${R + 12}Q23 ${R - 14} 20 ${R - 30}`} fill="none" stroke="#7a5230" strokeWidth="4" strokeLinecap="round" />
      {[-62, -30, 0, 30, 62].map((a) => (
        <path key={a} d="M0 0Q14 -6 24 6Q12 0 0 0z" transform={`translate(20 ${R - 30}) rotate(${a - 90}) scale(1.6)`} fill="#2a8f55" stroke={OL} strokeWidth="1.2" />
      ))}
    </>
  )
}

/** b: bambú en maceta, cañas verdes con nudos. */
function Bamboo(): ReactNode {
  const R = RISE.b! * T
  return (
    <>
      <g transform={`translate(0 ${R - 14})`}>
        <Pot />
      </g>
      {[13, 20, 27].map((x, i) => (
        <g key={x}>
          <rect x={x - 2} y={R - 30 + i * 4} width="4" height={36 - i * 4} rx="2" fill="#6fbf5c" stroke={OL} strokeWidth="1.3" />
          <path d={`M${x - 2} ${R - 18 + i * 4}h4M${x - 2} ${R - 6}h4`} stroke={OL} strokeWidth="1" />
          <path d={`M${x} ${R - 24 + i * 4}l7 -4`} stroke="#2a8f55" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      ))}
    </>
  )
}

/** u: suculenta pequeña. */
function Succulent(): ReactNode {
  const R = RISE.u! * T
  return (
    <>
      <g transform={`translate(0 ${R - 16})`}>
        <Pot y={28} />
      </g>
      {[-50, -25, 0, 25, 50].map((a) => (
        <ellipse key={a} cx="20" cy={R + 6} rx="3.4" ry="9" transform={`rotate(${a} 20 ${R + 14})`} fill="#58b88a" stroke={OL} strokeWidth="1.3" />
      ))}
    </>
  )
}

/** m: mesa redonda de reunión. */
function RoundTable({ n }: { n: number }): ReactNode {
  const w = n * T
  const R = RISE.m! * T
  return (
    <>
      <ellipse cx={w / 2} cy={R + 33} rx={w / 2 - 3} ry="5" fill="#000" opacity=".3" />
      <rect x={w / 2 - 3} y={R + 18} width="6" height="15" fill="#5b3b25" stroke={OL} strokeWidth="1.5" />
      <ellipse cx={w / 2} cy={R + 20} rx={w / 2 - 2} ry="13" fill="#6b4527" stroke={OL} strokeWidth="2" />
      <ellipse cx={w / 2} cy={R + 16} rx={w / 2 - 2} ry="13" fill="#a97449" stroke={OL} strokeWidth="2" />
      <path d={`M${w / 2 - 14} ${R + 6}Q${w / 2} ${R + 1} ${w / 2 + 14} ${R + 6}`} fill="none" stroke="#fff" strokeOpacity=".3" strokeWidth="1.6" strokeLinecap="round" />
      <ellipse cx={w / 2} cy={R + 14} rx={w / 2 - 8} ry="8" fill="#fff" opacity=".12" />
    </>
  )
}

/** n: mesita auxiliar con un libro. */
function SideTable(): ReactNode {
  const R = RISE.n! * T
  return (
    <>
      <ellipse cx="20" cy={R + 35} rx="12" ry="3.5" fill="#000" opacity=".3" />
      <rect x="9" y={R + 14} width="3" height="21" fill="#5b3b25" />
      <rect x="28" y={R + 14} width="3" height="21" fill="#5b3b25" />
      <rect x="5" y={R + 8} width="30" height="9" rx="3" fill="#c9a679" stroke={OL} strokeWidth="2" />
      <rect x="6" y={R + 13} width="28" height="3" rx="1.5" fill={SH} />
      <rect x="7" y={R + 9.5} width="18" height="1.6" rx=".8" fill="#fff" opacity=".4" />
      <rect x="12" y={R + 3} width="14" height="5" rx="1" fill="var(--accent)" stroke={OL} strokeWidth="1.3" />
    </>
  )
}

/** l: lámpara de mesa pequeña. */
function DeskLamp({ lit }: { lit: boolean }): ReactNode {
  const R = RISE.l! * T
  return (
    <>
      <ellipse cx="20" cy={R + 35} rx="9" ry="3" fill="#000" opacity=".3" />
      <ellipse cx="20" cy={R + 33} rx="7" ry="2.6" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="19" y={R + 8} width="2.5" height="25" fill="#8a92aa" stroke={OL} strokeWidth="1" />
      <path d={`M10 ${R + 8}L30 ${R + 8}L26 ${R - 8}L14 ${R - 8}z`} fill={lit ? '#ffd166' : '#6b7088'} stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <path d={`M24 ${R + 8}L26 ${R - 8}L28 ${R + 8}z`} fill={SH} />
      {lit && <circle cx="20" cy={R} r="20" fill="#ffd166" opacity=".25" />}
    </>
  )
}

/** i: impresora de oficina con una hoja asomando. */
function Printer(): ReactNode {
  const R = RISE.i! * T
  return (
    <>
      <ellipse cx="20" cy={R + 36} rx="16" ry="3.5" fill="#000" opacity=".3" />
      <rect x="9" y={R - 2} width="22" height="9" fill="#fff" stroke={OL} strokeWidth="1.5" />
      <path d={`M13 ${R + 2}h14M13 ${R + 5}h9`} stroke="#9aa3c4" strokeWidth="1" />
      <rect x="4" y={R + 8} width="32" height="22" rx="4" fill="#dfe4f2" stroke={OL} strokeWidth="2" />
      <rect x="8" y={R + 20} width="24" height="6" rx="2" fill="#8a93b4" stroke={OL} strokeWidth="1.3" />
      <circle cx="30" cy={R + 13} r="1.8" fill="#43e0a0" />
      <rect x="7" y={R + 12} width="10" height="3" rx="1" fill="#2a2f4a" />
    </>
  )
}

/** y: teclado suelto. */
function Keyboard(): ReactNode {
  const R = RISE.y! * T
  return (
    <>
      <rect x="4" y={R + 18} width="32" height="14" rx="3" fill="#2a2f4a" stroke={OL} strokeWidth="2" />
      {[0, 1, 2].map((r) => (
        <path key={r} d={`M${8 + r} ${R + 22 + r * 3.2}h${24 - r * 2}`} stroke="#cfd5ea" strokeWidth="1.7" strokeDasharray="2.5 1.5" />
      ))}
    </>
  )
}

/** q: cama de mascota (no bloquea el paso: la mascota se sube y duerme encima). */
function PetBed(): ReactNode {
  const R = RISE.q! * T
  return (
    // dibujada más arriba en la celda: el punto donde se echa la mascota (y+0,45) cae sobre el cojín
    <g>
      <ellipse cx="20" cy={R + 33} rx="17" ry="4" fill="rgba(0,0,0,.22)" />
      <path d={`M3 ${R + 24}Q3 ${R + 14} 20 ${R + 14}T37 ${R + 24}Q37 ${R + 34} 20 ${R + 34}T3 ${R + 24}Z`} fill="#c98a5b" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
      <ellipse cx="20" cy={R + 24} rx="12" ry="6.5" fill="#f3d9b8" stroke={OL} strokeWidth="1.5" />
      <ellipse cx="20" cy={R + 23} rx="6" ry="2.8" fill="var(--accent)" opacity=".55" />
    </g>
  )
}

/** o: alfombrilla con ratón. */
function Mousepad(): ReactNode {
  const R = RISE.o! * T
  return (
    <>
      <rect x="5" y={R + 12} width="30" height="22" rx="5" fill="#3b3a7a" stroke={OL} strokeWidth="2" />
      <rect x="7" y={R + 14} width="26" height="3" rx="1.5" fill="var(--accent)" opacity=".7" />
      <ellipse cx="22" cy={R + 25} rx="4" ry="5.5" fill="#f4f6fc" stroke={OL} strokeWidth="1.5" />
      <path d={`M22 ${R + 20}v4`} stroke={OL} strokeWidth="1" />
    </>
  )
}

/** Teclado y alfombrilla sueltos sobre cada celda del escritorio. */
function DeskAcc({ p }: { p: Prop }): ReactNode {
  const R = (RISE[p.ch] ?? 0.85) * T
  return (
    <>
      {p.acc.map((a, i) => {
        const cx = i * T + T / 2
        return (
          <g key={i}>
            {a & 8 ? (
              <g>
                <path d={`M${cx + 9} ${R + 4}h10l-1.5 7h-7z`} fill="#c8744a" stroke={OL} strokeWidth="1.2" strokeLinejoin="round" />
                <path d={`M${cx + 16} ${R + 4}h3l-1.5 7h-2z`} fill={SH} />
                <path d={`M${cx + 10} ${R + 5.2}h3`} stroke="#fff" strokeOpacity=".4" strokeWidth="1" strokeLinecap="round" />
                <path d={`M${cx + 14} ${R + 4}q-6 -4 -3 -9M${cx + 14} ${R + 4}q1 -7 4 -8M${cx + 14} ${R + 4}q6 -3 6 -8`} fill="none" stroke="#2f9e5c" strokeWidth="2.4" strokeLinecap="round" />
              </g>
            ) : null}
            {a & 2 ? (
              <g>
                <rect x={cx + 6} y={R + 11} width="14" height="11" rx="3" fill="#3b3a7a" stroke={OL} strokeWidth="1.5" />
                <ellipse cx={cx + 13} cy={R + 16} rx="2.3" ry="3.2" fill="#f4f6fc" stroke={OL} strokeWidth="1.2" />
                <rect x={cx + 6} y={R + 11} width="14" height="2.5" rx="1.2" fill={HI} />
              </g>
            ) : null}
            {a & 1 ? (
              <g>
                <rect x={cx - 17} y={R + 13} width="22" height="8" rx="2" fill="#e8ecf8" stroke={OL} strokeWidth="1.5" />
                <path d={`M${cx - 14} ${R + 16}h16M${cx - 14} ${R + 19}h16`} stroke="#8a93b4" strokeWidth="1.4" strokeDasharray="2 1.5" />
                <rect x={cx - 17} y={R + 13} width="22" height="1.6" rx=".8" fill="#fff" opacity=".7" />
              </g>
            ) : null}
          </g>
        )
      })}
    </>
  )
}

/** Mueble visto de espaldas: se ve el reverso de los monitores y los paneles lisos, sin pantallas ni teclados. */
function BackArt({ p }: { p: Prop }): ReactNode {
  const w = p.n * T
  const R = (RISE[p.ch] ?? 0.85) * T
  if (p.ch === 'V')
    return (
      <>
        <ellipse cx="20" cy={R + 36} rx="13" ry="3.8" fill="#000" opacity=".3" />
        <ellipse cx="20" cy={R + 33} rx="11" ry="3" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
        <rect x="18" y="30" width="4" height={R + 4} fill="#8a92aa" stroke={OL} strokeWidth="1" />
        <rect x="2" y="2" width="36" height="30" rx="3" fill="#232844" stroke={OL} strokeWidth="2" />
        <rect x="14" y="11" width="12" height="9" rx="2" fill="#2f3556" stroke={OL} strokeWidth="1.2" />
        <path d="M5 6h30" stroke="#fff" strokeOpacity=".12" strokeWidth="2" strokeLinecap="round" />
      </>
    )
  if (p.ch === 'S') {
    const dark = mix(42, '#120c20')
    const main = mix(68, '#1b1530')
    return (
      <>
        <rect x="2" y={R + 32} width={w - 4} height="8" rx="4" fill="#000" opacity=".3" />
        <rect x="2" y="3" width={w - 4} height={R + 32} rx="11" style={{ fill: main }} stroke={OL} strokeWidth="2" />
        {Array.from({ length: p.n }, (_, i) => (
          <rect key={i} x={9 + i * ((w - 18) / p.n)} y="9" width={(w - 18) / p.n - 3} height={R + 18} rx="8" style={{ fill: dark }} opacity=".55" />
        ))}
        <rect x="8" y="6" width={w - 16} height="3" rx="1.5" fill="#fff" opacity=".18" />
      </>
    )
  }
  if (p.ch === 'B')
    return (
      <>
        <rect x="4" y={R + 33} width={w - 6} height="7" rx="3.5" fill="#000" opacity=".3" />
        <rect x="2" y="3" width={w - 4} height={R + 31} rx="3" fill="#6b4527" stroke={OL} strokeWidth="2" />
        <rect x="6" y="7" width={w - 12} height={R + 23} fill="#7c5230" stroke={OL} strokeWidth="1" />
        <path d={`M6 ${R / 2 + 6}h${w - 12}M${w / 2} 7v${R + 23}`} stroke={OL} strokeOpacity=".5" strokeWidth="1.5" />
        <rect x="2" y="3" width={w - 4} height="3" rx="1.5" fill="#fff" opacity=".18" />
      </>
    )
  if (p.ch === 'K')
    return (
      <>
        <rect x="3" y={R + 34} width={w - 4} height="6" rx="3" fill="#000" opacity=".3" />
        <rect x="1" y={R + 12} width={w - 2} height="24" rx="3" fill="#3c4560" stroke={OL} strokeWidth="2" />
        <rect x="0" y={R + 4} width={w} height="11" rx="3" fill="#d7dcec" stroke={OL} strokeWidth="2" />
      </>
    )
  // escritorios: tablero y trasera lisa; los monitores se ven por detrás
  const gaming = p.ch === 'W'
  const top = gaming ? '#2b2e4a' : p.ch === 'U' ? '#c9a679' : '#8b5e3c'
  const front = gaming ? '#191b30' : p.ch === 'U' ? '#8a6a48' : '#5b3b25'
  const mons = p.ch === 'D' ? p.mons : Array.from({ length: p.n }, () => (p.ch === 'U' ? 3 : p.ch === 'T' && p.floor !== 'w' ? 2 : p.ch === 'T' ? 0 : 1))
  return (
    <>
      <DeskBase w={w} R={R} top={top} front={front} edge={gaming ? 'url(#plz-rgb)' : undefined} />
      {Array.from({ length: p.n }, (_, i) => {
        const cx = i * T + T / 2
        const m = gaming ? 1 : (mons[i] ?? 0)
        if (m === 0) return null
        if (m === 3) return <path key={i} d={`M${cx - 12} ${R + 8}l2 -13h20l2 13z`} fill="#2b3150" stroke={OL} strokeWidth="2" strokeLinejoin="round" />
        const mw = gaming ? w - 16 : m === 2 ? 38 : 28
        const mx = gaming ? 8 : cx - mw / 2
        return (
          <g key={i}>
            <rect x={cx - 3} y={R + 1} width="6" height="8" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
            <rect x={mx} y={R - 17} width={mw} height="20" rx="3" fill="#232844" stroke={OL} strokeWidth="2" />
            <rect x={mx + mw / 2 - 4} y={R - 11} width="8" height="6" rx="1.5" fill="#2f3556" />
          </g>
        )
      })}
    </>
  )
}

/** Monitor de canto (pantalla hacia la izquierda): panel fino con la cara a la izquierda, carcasa trasera y pie. `a` lo inclina para formar la «V» de las pantallas dobles. */
function SideMon({ x, y, len, a = 0, on, grad }: { x: number; y: number; len: number; a?: number; on: boolean; grad: string }): ReactNode {
  const cy = y + len / 2
  return (
    <g transform={a ? `rotate(${a} ${x + 4} ${cy})` : undefined}>
      <rect x={x + 6} y={cy - 4.5} width="11" height="9" rx="2.5" fill="#2a2f4a" stroke={OL} strokeWidth="1.3" />
      <rect x={x + 6} y={cy - 4.5} width="11" height="2" rx="1" fill={HI} />
      <rect x={x} y={y} width="8" height={len} rx="2.2" fill="#10121f" stroke={OL} strokeWidth="1.8" />
      <rect x={x + 0.9} y={y + 1.8} width="3.6" height={len - 3.6} rx="1" fill={on ? grad : '#1a1d33'} />
      <rect x={x + 5.6} y={y + 2} width="1" height={len - 4} rx=".5" fill="#fff" opacity=".18" />
    </g>
  )
}

/** Teclado de canto sobre la mesa: las filas de teclas corren a lo largo del escritorio. */
function SideKeys({ x, y, len, rgb }: { x: number; y: number; len: number; rgb?: boolean }): ReactNode {
  return (
    <g>
      <rect x={x} y={y} width="12" height={len} rx="2.5" fill={rgb ? '#0f1120' : '#2a2f4a'} stroke={OL} strokeWidth="1.6" />
      {[0, 1, 2].map((c) => (
        <path key={c} d={`M${x + 3 + c * 3} ${y + 3}V${y + len - 3}`} stroke={rgb ? 'url(#plz-rgb)' : '#cfd5ea'} strokeWidth="1.8" strokeDasharray="2.4 1.4" />
      ))}
    </g>
  )
}

function SideMouse({ x, y, rgb }: { x: number; y: number; rgb?: boolean }): ReactNode {
  return (
    <g>
      <ellipse cx={x} cy={y} rx="3.4" ry="4.4" fill={rgb ? '#0f1120' : '#f4f6fc'} stroke={OL} strokeWidth="1.4" />
      <path d={`M${x - 2.6} ${y}h5.2`} stroke={rgb ? '#a06cf0' : OL} strokeWidth="1" />
    </g>
  )
}

/** Portátil de canto: base con teclas a lo largo y la tapa en pie al fondo, con su pantalla mirando a la izquierda. */
function SideLaptop({ y0, on, grad }: { y0: number; on: boolean; grad: string }): ReactNode {
  return (
    <g>
      <rect x="8" y={y0 + 5} width="19" height="27" rx="3" fill="#cfd5ea" stroke={OL} strokeWidth="1.6" />
      <rect x="9" y={y0 + 6} width="2.4" height="25" rx="1.2" fill="#fff" opacity=".7" />
      {[0, 1, 2].map((c) => (
        <path key={c} d={`M${15 + c * 3.2} ${y0 + 8}V${y0 + 29}`} stroke="#8a93b4" strokeWidth="1.5" strokeDasharray="2 1.4" />
      ))}
      <rect x="11" y={y0 + 12} width="3" height="10" rx="1" fill="#aab2cf" />
      <SideMon x={26} y={y0 + 5} len={27} on={on} grad={grad} />
    </g>
  )
}

/** Escritorio girado 90° visto de lado: tablero alargado y, sobre él, cada equipo con su propio perfil
 *  (pantallas dobles en «V», pantalla única, portátil, panorámico curvo con torre, teclado y ratón).
 *  Se dibuja con el frente a la izquierda (giro 1); el giro 3 lo espeja. La huella ocupa la columna 0..T. */
function SideDesk({ p }: { p: Prop }): ReactNode {
  const w = p.n * T
  const gaming = p.ch === 'W'
  const light = p.ch === 'U' || (p.ch === 'T' && p.floor !== 'w')
  const bare = p.ch === 'D'
  const top = gaming ? '#2b2e4a' : bare ? '#a97c50' : light ? '#c9a679' : '#8b5e3c'
  const side = gaming ? '#191b30' : bare ? '#6a4630' : light ? '#8a6a48' : '#5b3b25'
  const g0 = 'url(#plz-scr0)'
  const g1 = p.scr === 'm' || p.scr === 'g' ? 'url(#plz-scr1)' : 'url(#plz-scr0)'
  const tower = gaming && p.n >= 2
  const mlen = w - 10 - (tower ? 30 : 0)
  return (
    <>
      <rect x="1" y="5" width="38" height={w - 2} rx="5" fill="#000" opacity=".28" />
      <rect x="2" y="2" width="36" height={w - 4} rx="5" fill={top} stroke={OL} strokeWidth="2" />
      <rect x="2" y={w - 9} width="36" height="7" rx="3" fill={side} stroke={OL} strokeWidth="1.5" />
      <rect x="3" y="4" width="3" height={w - 14} rx="1.5" fill="#fff" opacity=".2" />
      {gaming && <path d={`M3.5 5v${w - 14}`} stroke="url(#plz-rgb)" strokeWidth="2.2" strokeLinecap="round" />}
      {gaming && (
        <>
          <rect x="22" y={5 + mlen / 2 - 5} width="12" height="10" rx="2.5" fill="#14162b" stroke={OL} strokeWidth="1.3" />
          <path d={`M${27} 5Q${33} ${5 + mlen / 2} 27 ${5 + mlen}`} fill="none" stroke={OL} strokeWidth="10" strokeLinecap="round" />
          <path d={`M${27} 5Q${33} ${5 + mlen / 2} 27 ${5 + mlen}`} fill="none" stroke="#10121f" strokeWidth="7.4" strokeLinecap="round" />
          <path d={`M${25.6} 6.5Q${31.4} ${5 + mlen / 2} 25.6 ${5 + mlen - 1.5}`} fill="none" stroke={p.on ? 'url(#plz-scr2)' : '#1a1d33'} strokeWidth="3.4" strokeLinecap="round" />
          <path d={`M${30} 7Q${35.6} ${5 + mlen / 2} 30 ${5 + mlen - 2}`} fill="none" stroke="#fff" strokeOpacity=".16" strokeWidth="1" />
        </>
      )}
      {tower && (
        <>
          <rect x="16" y={w - 34} width="18" height="26" rx="3" fill="#14162b" stroke={OL} strokeWidth="2" />
          <rect x="18" y={w - 32} width="3" height="22" rx="1.5" fill="url(#plz-rgb)" opacity=".9" />
          <rect x="24" y={w - 31} width="7" height="3" rx="1" fill="#2a2f4a" />
          <circle cx="28" cy={w - 14} r="2" fill="#43e0a0" />
        </>
      )}
      {Array.from({ length: p.n }, (_, i) => {
        const y0 = i * T
        const a = p.acc[i] ?? 0
        const mon = bare ? (p.mons[i] ?? 0) : p.ch === 'T' && !light ? 2 : p.ch === 'T' ? 3 : p.ch === 'U' ? 3 : gaming ? -1 : 1
        const lap = mon === 3
        const kb = !lap && mon !== 0 && !(a & 1)
        return (
          <g key={i}>
            {mon === 2 && (
              <>
                <SideMon x={27} y={y0 + 1.5} len={18} a={-6} on={p.on} grad={g0} />
                <SideMon x={27} y={y0 + 20.5} len={18} a={6} on={p.on} grad={g1} />
              </>
            )}
            {mon === 1 && <SideMon x={27} y={y0 + 6} len={28} on={p.on} grad={g1} />}
            {lap && <SideLaptop y0={y0} on={p.on} grad="url(#plz-scr2)" />}
            {kb && <SideKeys x={9} y={y0 + 5} len={24} />}
            {gaming && i === 0 && <SideKeys x={7} y={6} len={24} rgb />}
            {(kb || (gaming && i === 0)) && !(a & 2) ? <SideMouse x={gaming ? 13 : 15} y={y0 + (gaming ? 34 : 36)} rgb={gaming} /> : null}
            {a & 1 ? (
              <g>
                <rect x="10" y={y0 + 6} width="10" height="22" rx="2" fill="#e8ecf8" stroke={OL} strokeWidth="1.3" />
                <path d={`M13 ${y0 + 9}v16M16 ${y0 + 9}v16`} stroke="#8a93b4" strokeWidth="1.2" strokeDasharray="2 1.5" />
              </g>
            ) : null}
            {a & 2 ? (
              <g>
                <rect x="9" y={y0 + 28} width="11" height="9" rx="3" fill="#3b3a7a" stroke={OL} strokeWidth="1.3" />
                <ellipse cx="14.5" cy={y0 + 32.5} rx="3" ry="2.2" fill="#f4f6fc" stroke={OL} strokeWidth="1" />
              </g>
            ) : null}
            {a & 8 ? (
              <g>
                <circle cx="21" cy={y0 + 30} r="5.5" fill="#2f9e5c" stroke={OL} strokeWidth="1.2" />
                <circle cx="21" cy={y0 + 30} r="2.8" fill="#c8744a" stroke={OL} strokeWidth="1" />
              </g>
            ) : null}
          </g>
        )
      })}
    </>
  )
}

/** V: pantalla de pie de canto: pie ovalado, mástil y panel fino con la cara a la izquierda. */
function SideScreen({ on, scr }: { on: boolean; scr: string }): ReactNode {
  return (
    <>
      <ellipse cx="22" cy="20" rx="10" ry="15" fill="#000" opacity=".28" />
      <ellipse cx="21" cy="20" rx="9" ry="14" fill="#2a2f4a" stroke={OL} strokeWidth="1.5" />
      <rect x="16" y="17" width="10" height="6" rx="2" fill="#8a92aa" stroke={OL} strokeWidth="1" />
      <rect x="9" y="2" width="9" height="36" rx="2.5" fill="#1a1d33" stroke={OL} strokeWidth="2" />
      <rect x="10.2" y="4" width="3.8" height="32" rx="1" fill={on ? (scr ? 'url(#plz-scr1)' : 'url(#plz-scr1)') : '#0b0d18'} />
      <rect x="15.4" y="4" width="1" height="32" fill="#fff" opacity=".18" />
    </>
  )
}

function Art({ p }: { p: Prop }): ReactNode {
  if (p.back)
    return (
      <>
        <BackArt p={p} />
        {p.acc.some((a) => a & 8) && <DeskAcc p={{ ...p, acc: p.acc.map((a) => a & 8) }} />}
      </>
    )
  if (p.ch !== 'I' && p.acc.some((a) => a > 0)) {
    return (
      <>
        <ArtBase p={p} />
        <DeskAcc p={p} />
      </>
    )
  }
  return <ArtBase p={p} />
}

/** Muebles de la hoja de sprites (assets/furni): se apoyan en el suelo de su huella, centrados y sin deformar. */
const FURNI: Record<string, { src: string; nat: [number, number] }> = {
  S: { src: fu_sofa, nat: [179, 83] }, s1: { src: fu_armchair, nat: [74, 83] },
  B: { src: fu_shelf, nat: [95, 109] }, L: { src: fu_lamp, nat: [52, 113] },
  Z: { src: fu_flowers, nat: [54, 75] }, m: { src: fu_coffee, nat: [84, 53] },
  P: { src: fu_leafy, nat: [72, 108] }, A: { src: fu_tree, nat: [78, 132] },
  F: { src: fu_fern, nat: [52, 74] }, J: { src: fu_stool, nat: [58, 76] },
  K: { src: fu_counter, nat: [130, 81] },
  '1': { src: fu_fridge, nat: [75, 129] }, '2': { src: fu_cooler, nat: [54, 129] }, '3': { src: fu_vending, nat: [93, 129] }, '4': { src: fu_board, nat: [98, 126] }, '5': { src: fu_sink, nat: [132, 124] }, '6': { src: fu_stove, nat: [110, 108] }, '7': { src: fu_billiard, nat: [182, 140] }, '8': { src: fu_foosball, nat: [154, 111] }, '9': { src: fu_pingpong, nat: [231, 94] }, '0': { src: fu_recycle, nat: [66, 93] }, '%': { src: fu_dining, nat: [187, 103] }, '&': { src: fu_diningr, nat: [117, 103] }, '=': { src: fu_cakecase, nat: [108, 112] }, '+': { src: fu_winerack, nat: [185, 122] }, '@': { src: fu_easel, nat: [75, 111] }, '$': { src: fu_snacks, nat: [91, 121] }, '^': { src: fu_poinsettia, nat: [72, 80] }
}
function FurniSprite({ k, ch, n, dim, maxH }: { k: string; ch: string; n: number; dim?: boolean; maxH?: number }): ReactNode {
  const sp = FURNI[k]!
  const boxW = n * T
  const boxH = T + RISE[ch]! * T
  const sc = Math.min((boxW - 2) / sp.nat[0], (boxH - 4) / sp.nat[1], maxH ? maxH / sp.nat[1] : 9)
  const w = sp.nat[0] * sc
  const h = sp.nat[1] * sc
  return (
    <>
      <ellipse cx={boxW / 2} cy={boxH - 3} rx={Math.min(w / 2.2, boxW / 2 - 3)} ry="3" fill="#000" opacity=".28" />
      <image href={sp.src} x={(boxW - w) / 2} y={boxH - 3 - h} width={w} height={h} preserveAspectRatio="none" style={{ imageRendering: 'pixelated', filter: dim ? 'brightness(.55) saturate(.6)' : undefined }} />
    </>
  )
}

/** Mostrador de vitrina: el sprite abarca 2 celdas y se repite cada 2, así un tramo largo no se estira ni se duplica; si sobra una celda, se recorta a media vitrina. */
function CounterSprite({ n }: { n: number }): ReactNode {
  const sp = FURNI.K!
  const boxH = T + RISE.K! * T
  const w2 = 2 * T
  const h = Math.min(boxH - 4, (sp.nat[1] * (w2 - 2)) / sp.nat[0])
  const w = (sp.nat[0] * h) / sp.nat[1]
  const segs = Math.ceil(n / 2)
  return (
    <>
      <ellipse cx={(n * T) / 2} cy={boxH - 3} rx={(n * T) / 2 - 3} ry="3" fill="#000" opacity=".28" />
      <defs>
        <clipPath id="plz-cnt-half"><rect x="0" y="0" width={T} height={boxH} /></clipPath>
      </defs>
      {Array.from({ length: segs }, (_, i) => {
        const half = i === segs - 1 && n % 2 === 1
        return (
          <g key={i} transform={`translate(${i * w2} 0)`} clipPath={half ? 'url(#plz-cnt-half)' : undefined}>
            <image href={sp.src} x={(w2 - w) / 2} y={boxH - 3 - h} width={w} height={h} preserveAspectRatio="none" style={{ imageRendering: 'pixelated' }} />
          </g>
        )
      })}
    </>
  )
}

/** Anchura (en casillas) de un módulo de pieza que se repite al juntarla: así un tramo largo no se estira, se enlaza. */
const MODULE: Record<string, number> = { '3': 2, '4': 2, '5': 1, '6': 1, '7': 3, '8': 3, '9': 4, '%': 3, '&': 2, '=': 2, '+': 3 }

/** Pieza modular: repite el sprite cada `mw` casillas (la última se recorta) en vez de agrandarlo. */
function TiledSprite({ k, ch, n }: { k: string; ch: string; n: number }): ReactNode {
  const mw = MODULE[ch]!
  if (n <= mw) return <FurniSprite k={k} ch={ch} n={n} />
  const sp = FURNI[k]!
  const boxH = T + RISE[ch]! * T
  const mW = mw * T
  const sc = Math.min((mW - 2) / sp.nat[0], (boxH - 4) / sp.nat[1])
  const w = sp.nat[0] * sc
  const h = sp.nat[1] * sc
  const segs = Math.ceil(n / mw)
  return (
    <>
      <ellipse cx={(n * T) / 2} cy={boxH - 3} rx={(n * T) / 2 - 3} ry="3" fill="#000" opacity=".28" />
      {Array.from({ length: segs }, (_, i) => {
        const vis = Math.min(mW, n * T - i * mW)
        return (
          <svg key={i} x={i * mW} y="0" width={vis} height={boxH} viewBox={`0 0 ${vis} ${boxH}`} overflow="hidden">
            <image href={sp.src} x={(mW - w) / 2} y={boxH - 3 - h} width={w} height={h} preserveAspectRatio="none" style={{ imageRendering: 'pixelated' }} />
          </svg>
        )
      })}
    </>
  )
}

function ArtBase({ p }: { p: Prop }): ReactNode {
  if (!p.rot) {
    // el sofá suelto (1 casilla) es un sillón; el estante de 1 casilla es muy estrecho para el sprite y conserva el dibujo propio
    if (p.ch === 'S') return <FurniSprite k={p.n === 1 ? 's1' : 'S'} ch="S" n={p.n} />
    if (p.ch === 'B' && p.n > 1) return <FurniSprite k="B" ch="B" n={p.n} />
    if (p.ch === 'L') return (
      <>
        {p.lit && <circle cx="20" cy={RISE.L! * T - 24} r="30" fill="#ffd166" opacity=".22" />}
        <FurniSprite k="L" ch="L" n={1} dim={!p.lit} />
      </>
    )
    if (p.ch === 'K' && !p.back) return <CounterSprite n={p.n} />
    if (MODULE[p.ch]) return <TiledSprite k={p.ch} ch={p.ch} n={p.n} />
    if (NEW_FURNI.includes(p.ch)) return <FurniSprite k={p.ch} ch={p.ch} n={p.n} />
    if ('ZPAFm'.includes(p.ch)) return <FurniSprite k={p.ch} ch={p.ch} n={p.n} />
    if (p.ch === 'J') return <>{Array.from({ length: p.n }, (_, i) => <g key={i} transform={`translate(${i * T} 0)`}><FurniSprite k="J" ch="J" n={1} maxH={30} /></g>)}</>
  }
  switch (p.ch) {
    case 'T':
      return <Desk n={p.n} office={p.floor !== 'w'} scr={p.scr} on={p.on} />
    case 'U':
      return <LaptopDesk n={p.n} scr={p.scr} on={p.on} />
    case 'W':
      return <GamingDesk n={p.n} scr={p.scr} on={p.on} />
    case 'V':
      return <Screen scr={p.scr} on={p.on} />
    case 'D':
      return <BareDesk n={p.n} scr={p.scr} on={p.on} mons={p.mons} />
    case 'I':
      return <VDesk v={p.v} mon={p.mons[0] ?? 0} acc={p.acc[0] ?? 0} on={p.on} />
    case 'a':
      return <XmasTree />
    case 'c':
      return <CandyCanes />
    case 'e':
      return <Snowman />
    case 'g':
      return <Gifts />
    case 'h':
      return <Mistletoe />
    case 's':
      return <Nutcracker />
    case 'd':
      return <Fireplace />
    case 'v':
      return <Sleigh />
    case 'x':
      return <GingerHouse />
    case 'z':
      return <SnowGlobe />
    case 'p':
      return <Palm />
    case 'b':
      return <Bamboo />
    case 'u':
      return <Succulent />
    case 'm':
      return <RoundTable n={p.n} />
    case 'n':
      return <SideTable />
    case 'l':
      return <DeskLamp lit={p.lit} />
    case 'i':
      return <Printer />
    case 'y':
      return <Keyboard />
    case 'o':
      return <Mousepad />
    case 'q':
      // ocupada: la mascota dibuja su propia cama debajo, así no se ven dos
      return p.on ? null : <PetBed />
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
      return <Lamp lit={p.lit} />
    case 'X':
      return <Floodlamp lit={p.lit} />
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

/** Piezas con dibujo propio al girarlas 90° (el resto se tumba rotando el dibujo de frente). */
const SIDE_ART = 'SBK'
/** Dibujo de la pieza ya orientada (el mismo que la escena y las vistas previas de la paleta). */
function SpriteSvg({ p, fit = 'none' }: { p: Prop; fit?: string }): ReactNode {
  const rise = RISE[p.ch]!
  const w = p.n * T
  const h = T + rise * T
  if (p.rot && SIDE_ART.includes(p.ch)) {
    // vista lateral: la caja mide 1 celda de ancho y n + altura de alto (la tapa queda alzada sobre la huella)
    const Side = p.ch === 'S' ? SofaSide : p.ch === 'K' ? CounterSide : ShelfSide
    return (
      <svg viewBox={`0 0 ${T} ${w + rise * T}`} width="100%" height="100%" preserveAspectRatio={fit} aria-hidden="true" style={{ overflow: 'visible' }}>
        <Side n={p.n} mirror={p.rot === 3} join={p.join} />
      </svg>
    )
  }
  if (p.rot) {
    return (
      <svg viewBox={`0 0 ${h} ${w}`} width="100%" height="100%" preserveAspectRatio={fit} aria-hidden="true">
        {'TUWDV'.includes(p.ch) ? (
          <g transform={p.rot === 3 ? `translate(${h} 0) scale(-1 1)` : undefined}>
            <SideDesk p={p} />
          </g>
        ) : (
          <g transform={`translate(${h / 2} ${w / 2}) rotate(${p.rot === 1 ? 90 : -90}) translate(${-w / 2} ${-h / 2})`}>
            <Art p={p} />
          </g>
        )}
      </svg>
    )
  }
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" preserveAspectRatio={fit} aria-hidden="true" style={p.flip ? { transform: 'scaleX(-1)' } : undefined}>
      <Art p={p} />
    </svg>
  )
}

/** Variantes de dirección de cada pieza: código que se guarda en la capa `rot` y nombre. El dibujo de cada una es fijo. */
const FACES = [{ code: 'd', label: 'Frente' }, { code: 'l', label: 'Izquierda' }, { code: 'u', label: 'Espalda' }, { code: 'r', label: 'Derecha' }]
const SIDES = [{ code: '.', label: 'Frente' }, { code: '1', label: 'Izquierda' }, { code: '2', label: 'Espalda' }, { code: '3', label: 'Derecha' }]
export function plazaVariants(ch: string): Array<{ code: string; label: string }> {
  if ('CH'.includes(ch)) return FACES
  if ('SBK'.includes(ch)) return SIDES
  if ('Mm'.includes(ch)) return [{ code: '.', label: 'Horizontal' }, { code: '1', label: 'Vertical' }]
  if ('TUW'.includes(ch)) return [{ code: deskSet(ch, { d: 0, a: 0, r: 0, mon: 0 }), label: 'Frente' }, { code: deskSet(ch, { d: 0, a: 0, r: 1, mon: 0 }), label: 'Izquierda' }, { code: deskSet(ch, { d: 0, a: 4, r: 0, mon: 0 }), label: 'Espalda' }, { code: deskSet(ch, { d: 0, a: 0, r: 3, mon: 0 }), label: 'Derecha' }]
  if (ch === 'V') return [{ code: '.', label: 'Frente' }, { code: deskSet(ch, { d: 0, a: 0, r: 1, mon: 0 }), label: 'Izquierda' }, { code: deskSet(ch, { d: 0, a: 0, r: 3, mon: 0 }), label: 'Derecha' }]
  if (ch === 'O') return [{ code: '.', label: 'Abierta' }, { code: 'c', label: 'Madera cerrada' }, { code: 'g', label: 'Cristal' }, { code: 'm', label: 'Metálica' }, { code: 'b', label: 'Blanca' }]
  return []
}

const PREVIEW_EMPTY = ['...', '...', '...']
/** Miniatura de una pieza con el giro `code`: usa el mismo dibujo que la escena. */
export function PiecePreview({ ch, code }: { ch: string; code: string }): ReactNode {
  const p = useMemo(() => {
    // las piezas anchas se previsualizan con su ancho recomendado
    const k = DEFN[ch] ?? 1
    const blank = '.'.repeat(k + 2)
    const row = (c: string): string => '.' + c.repeat(k) + '.'
    const obj = [blank, row(ch), blank]
    const rot = [blank, '.' + code + '.'.repeat(k), blank]
    const l: PlazaLayout = { obj, floor: [blank, blank, blank], rot }
    return props(l, NONE, NONE)[0]
  }, [ch, code])
  if (!p) return null
  const rise = RISE[p.ch]!
  const ratio = p.rot && SIDE_ART.includes(p.ch) ? 1 / (1 + rise) : p.rot ? 1 + rise : p.n / (1 + rise)
  return (
    <span className="piece-prev" style={{ aspectRatio: String(ratio) }}>
      <SpriteSvg p={p} fit="xMidYMid meet" />
    </span>
  )
}

const WALL_PREV: PlazaLayout = { obj: ['...', '...', '...'], floor: PREVIEW_EMPTY, rot: PREVIEW_EMPTY }
/** Miniatura de una pieza de pared (las paredes no pasan por props()): la cara de una celda con su zócalo, tal como se ve en la oficina. */
export function WallPreview({ ch }: { ch: string }): ReactNode {
  const l = useMemo<PlazaLayout>(() => ({ ...WALL_PREV, obj: [ch.repeat(3), '...', '...'] }), [ch])
  return (
    <svg className="wall-prev" viewBox={`${T} 0 ${T} ${T * 1.45}`} aria-hidden="true">
      <WallTile l={l} x={1} y={0} lamps={NONE} />
      {!'GO'.includes(ch) && <WallBase c={ch} x={1} y={0} />}
      {'GO'.includes(ch) && <WallTall l={l} x={1} y={0} lamps={NONE} />}
    </svg>
  )
}

function Sprite({ p }: { p: Prop }): ReactNode {
  const rise = RISE[p.ch]!
  const w = p.n * T
  const h = T + rise * T
  if (p.rot && SIDE_ART.includes(p.ch)) {
    return (
      <div
        className="plaza-prop"
        style={{ left: `${(p.x / PLAZA_COLS) * 100}%`, top: `${((p.y - rise) / PLAZA_ROWS) * 100}%`, width: `${(1 / PLAZA_COLS) * 100}%`, height: `${((p.n + rise) / PLAZA_ROWS) * 100}%`, zIndex: (p.y + p.n) * 10 }}
      >
        <SpriteSvg p={p} />
      </div>
    )
  }
  if (p.rot) {
    // tumbada 90° (hacia la derecha o la izquierda): ocupa 1 celda de ancho más lo que sobresale, y n celdas de alto
    // la huella en el suelo es la franja inferior del dibujo: al tumbar a la derecha queda a la izquierda de la caja y lo alto sobresale a la derecha (y al revés a la izquierda)
    const gx = p.rot === 1 ? 0 : rise
    return (
      <div
        className="plaza-prop"
        style={{ left: `${((p.x - gx) / PLAZA_COLS) * 100}%`, top: `${(p.y / PLAZA_ROWS) * 100}%`, width: `${((1 + rise) / PLAZA_COLS) * 100}%`, height: `${(p.n / PLAZA_ROWS) * 100}%`, zIndex: (p.y + p.n) * 10 }}
      >
        <svg viewBox={`0 0 ${h} ${w}`} width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
          {'TUWV'.includes(p.ch) && p.ch !== 'V' ? (
            // escritorio de lado: dibujo propio (en el giro 3 se espeja para que el frente mire a la derecha)
            <g transform={p.rot === 3 ? `translate(${h} 0) scale(-1 1)` : undefined}>
              {p.ch === 'V' ? <SideScreen on={p.on} scr={p.scr} /> : <SideDesk p={p} />}
            </g>
          ) : (
          <g transform={`translate(${h / 2} ${w / 2}) rotate(${p.rot === 1 ? 90 : -90}) translate(${-w / 2} ${-h / 2})`}>
            <Art p={p} />
          </g>
          )}
        </svg>
      </div>
    )
  }
  return (
    <div
      className="plaza-prop"
      // las sillas se pisan: quien se sienta mirando al escritorio queda entre el escritorio y el respaldo (se ve su espalda tras la silla)
      style={{ left: `${(p.x / PLAZA_COLS) * 100}%`, top: `${((p.y - rise) / PLAZA_ROWS) * 100}%`, width: `${(p.n / PLAZA_COLS) * 100}%`, height: `${((1 + rise) / PLAZA_ROWS) * 100}%`, zIndex: CHAIRS.includes(p.ch) ? p.y * 10 + 4 : (p.y + 1) * 10, transform: p.flip ? 'scaleX(-1)' : undefined, ...(p.flip ? { "--fx": -1 } : null) } as CSSProperties}
    >
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" height="100%" preserveAspectRatio="none" aria-hidden="true">
        <Art p={p} />
      </svg>
    </div>
  )
}

/** Puerta del tabique (celda con suelo): en paredes horizontales se ve de frente (hoja con cuarterones; abierta, jambas y la hoja girada); en verticales, de canto. Marca c = cerrada. */
function DoorTile({ l, x, y }: { l: PlazaLayout; x: number; y: number }): ReactNode {
  const px = x * T
  const py = y * T
  const code = l.rot?.[y]?.[x] ?? '.'
  const shut = DOOR_SHUT.includes(code)
  const pal = doorPal(doorStyle(code))
  const isO = (dx: number, dy: number): boolean => l.obj[y + dy]?.[x + dx] === 'O'
  const horiz = doorHoriz(l, x, y)
  const wood = pal.wood
  const dark = pal.dark
  if (horiz) {
    const left = isO(-1, 0)
    const right = isO(1, 0)
    const x0 = left ? px : px + 2
    const x1 = right ? px + T : px + T - 2
    const hx = left ? x0 + 5 : x1 - 6
    return (
      <g>
        {shut ? (
          <>
            <rect x={px} y={py + 1} width={T} height={T - 2} fill={dark} />
            <rect x={x0} y={py + 4} width={x1 - x0} height={T - 7} fill={wood} stroke={OL} strokeWidth="1.5" />
            <rect x={x0 + 4} y={py + 8} width={x1 - x0 - 8} height="9" rx="1" fill={pal.inset} stroke={dark} />
            <rect x={x0 + 4} y={py + 21} width={x1 - x0 - 8} height="9" rx="1" fill={pal.inset} stroke={dark} />
            <rect x={x0 + 1} y={py + 5} width="2" height={T - 9} fill="#fff" opacity=".22" />
            <rect x={x1 - 4} y={py + 5} width="3" height={T - 9} fill={SH} />
            <circle cx={hx} cy={py + 21} r="2.2" fill="#f0c860" stroke={OL} strokeWidth="1" />
            <circle cx={hx - 0.6} cy={py + 20.4} r=".8" fill="#fff" opacity=".8" />
            <rect x={px} y={py} width={T} height="5" fill={dark} stroke={OL} strokeWidth="1.5" />
            <rect x={px} y={py} width={T} height="1.5" fill="#fff" opacity=".25" />
          </>
        ) : (
          <>
            <rect x={px} y={py} width={T} height={T} fill="#000" opacity=".12" />
            <rect x={px} y={py} width="5" height={T} fill={dark} />
            <rect x={px + T - 5} y={py} width="5" height={T} fill={dark} />
            <rect x={px + 5} y={py + 4} width="6" height={T - 8} rx="1" fill={wood} stroke={OL} strokeWidth="1.5" />
            <rect x={px + 6} y={py + 5} width="1.6" height={T - 10} fill="#fff" opacity=".25" />
            <rect x={px + 11} y={py + 6} width="5" height={T - 12} fill="#000" opacity=".18" />
            <rect x={px} y={py} width={T} height="5" fill={dark} stroke={OL} strokeWidth="1.5" />
            <rect x={px} y={py} width={T} height="1.5" fill="#fff" opacity=".25" />
          </>
        )}
      </g>
    )
  }
  // en un tabique vertical la hoja se ve de canto: una tira del mismo ancho que la pared, con travesaños, y jambas en los extremos del paso
  const top = !isO(0, -1)
  const bot = !isO(0, 1)
  const sx = px + 9
  const sw = T - 18
  return (
    <g>
      {shut ? (
        <>
          <rect x={sx} y={py} width={sw} height={T} fill={wood} stroke={OL} strokeWidth="1.5" />
          <rect x={sx + 1.5} y={py} width="2" height={T} fill="#fff" opacity=".28" />
          <rect x={sx + sw - 4} y={py} width="3" height={T} fill={SH} />
          <path d={`M${sx} ${py + T / 2}h${sw}`} stroke={dark} strokeWidth="1.2" opacity=".7" />
          {bot && <circle cx={sx + sw - 2.5} cy={py + T - 10} r="2.2" fill="#f0c860" stroke={OL} strokeWidth="1" />}
        </>
      ) : (
        <>
          <rect x={sx} y={py} width={sw} height={T} fill="#000" opacity=".12" />
          {top && <rect x={sx} y={py + 4} width={sw} height="7" rx="1" fill={wood} stroke={OL} strokeWidth="1.5" />}
        </>
      )}
      {top && <rect x={px + 7} y={py} width={T - 14} height="4" rx="1.5" fill={dark} stroke={OL} strokeWidth="1.5" />}
      {bot && <rect x={px + 7} y={py + T - 4} width={T - 14} height="4" rx="1.5" fill={dark} stroke={OL} strokeWidth="1.5" />}
    </g>
  )
}

/** Alfombras de color: u roja · v azul · y verde · o crema (r sigue el acento del tema). */
const RUGS: Record<string, string> = { r: '', u: '#8f2f3c', v: '#2f4c86', y: '#2f7048', o: '#cdbd96' }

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
        <rect x={px} y={py} width={T} height={T} fill={y % 2 ? '#7d7167' : '#766b61'} />
        <path d={`M${px} ${py + T / 2}h${T}M${px + ((y * 17 + 9) % T)} ${py}v${T / 2}M${px + ((y * 11 + 25) % T)} ${py + T / 2}v${T / 2}`} stroke="#000" strokeOpacity=".22" />
      </>
    )
  else if (f === 't')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#6f7886' : '#6a7380'} />
        <rect x={px + 1} y={py + 1} width={T - 2} height={T - 2} fill="none" stroke="#fff" strokeOpacity=".09" />
        <path d={`M${px + 5} ${py + 7}l8 -3`} stroke="#fff" strokeOpacity=".14" strokeWidth="2" strokeLinecap="round" />
      </>
    )
  else if (f === 'g')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#6fbf7e' : '#68b877'} />
        {[0, 1, 2, 3, 4].map((i) => (
          <path key={i} d={`M${px + 4 + rnd(x * 7 + y * 3 + i) * 32} ${py + 8 + rnd(x + y * 5 + i * 2) * 26}l1.5 -5l1.5 5`} fill="none" stroke="#43b96a" strokeOpacity=".6" strokeWidth="1.5" strokeLinecap="round" />
        ))}
      </>
    )
  else if (f === 'c')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#e6eaee' : '#3b4452'} />
        <rect x={px + 1} y={py + 1} width={T - 2} height={T - 2} fill="none" stroke="#000" strokeOpacity=".12" />
        {(x + y) % 2 === 1 && <path d={`M${px + 5} ${py + 8}l9 -3`} stroke="#fff" strokeOpacity=".7" strokeWidth="2" strokeLinecap="round" />}
      </>
    )
  else if (f === 'd')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#6b4428' : '#63402a'} />
        <path d={`M${px} ${py + T / 3}h${T}M${px} ${py + (2 * T) / 3}h${T}M${px + ((x * 13 + y * 7) % 30) + 5} ${py}v${T / 3}M${px + ((x * 5 + y * 11) % 30) + 5} ${py + T / 3}v${T / 3}M${px + ((x * 9 + y * 3) % 30) + 5} ${py + (2 * T) / 3}v${T / 3}`} stroke="#000" strokeOpacity=".3" />
        <rect x={px} y={py} width={T} height="2" fill="#fff" opacity=".06" />
      </>
    )
  else if (f === 's')
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#b8a994' : '#b2a38e'} />
        <path d={`M${px + 6} ${py + 10}h4M${px + 24} ${py + 28}h5M${px + 15} ${py + 19}h3`} stroke="#fff" strokeOpacity=".25" strokeWidth="1.5" strokeLinecap="round" />
      </>
    )
  else if (RUGS[f])
    base = (
      <>
        <rect x={px} y={py} width={T} height={T} style={f === 'r' ? { fill: mix(40, '#2b2f3a') } : { fill: RUGS[f] }} />
        <rect x={px + 6} y={py + 6} width={T - 12} height={T - 12} rx="4" fill="none" stroke={f === 'o' ? '#6a5a3a' : '#fff'} strokeOpacity=".3" strokeDasharray="4 4" />
        {!same(0, -1) && <rect x={px} y={py} width={T} height="3" fill={OL} />}
        {!same(0, 1) && <rect x={px} y={py + T - 3} width={T} height="3" fill={OL} />}
        {!same(-1, 0) && <rect x={px} y={py} width="3" height={T} fill={OL} />}
        {!same(1, 0) && <rect x={px + T - 3} y={py} width="3" height={T} fill={OL} />}
      </>
    )
  else base = <><rect x={px} y={py} width={T} height={T} fill={(x + y) % 2 ? '#857f7a' : '#7f7a75'} /><path d={`M${px} ${py + T - 0.5}h${T}M${px + T - 0.5} ${py}v${T}`} stroke="#000" strokeOpacity=".1" /></>
  return (
    <g>
      {base}
      {ao && <rect x={px} y={py} width={T} height="18" fill="url(#plz-ao)" />}
      {solid(l, x - 1, y) && <path d={`M${px} ${py}h8v${T}h-8z`} fill="#000" opacity=".13" />}
      {solid(l, x - 1, y) && <path d={`M${px} ${py}h3v${T}h-3z`} fill="#000" opacity=".12" />}
      {door && !doorHoriz(l, x, y) && <DoorTile l={l} x={x} y={y} />}
    </g>
  )
}

/** Detalle de la cara frontal (la que se ve cuando hay suelo debajo) de cada tipo de pared. */
/** k: aplique de pared; encendido, un halo cálido. */
function Sconce({ px, py, lit }: { px: number; py: number; lit: boolean }): ReactNode {
  return (
    <g>
      {lit && <circle cx={px + T / 2} cy={py + 16} r="17" fill="#ffd166" opacity=".3" />}
      <rect x={px + 17} y={py + 5} width="6" height="16" rx="2" fill="#8a92aa" stroke={OL} strokeWidth="1.5" />
      <path d={`M${px + 12} ${py + 18}h16l-3 -10h-10z`} fill={lit ? '#ffd166' : '#6b7088'} stroke={OL} strokeWidth="1.8" strokeLinejoin="round" />
    </g>
  )
}

/** Adorno de pared de la celda: el de la capa rot sobre una pared base, o la propia pieza si es un adorno suelto de diseños antiguos. */
function decoOf(l: PlazaLayout, x: number, y: number): string {
  const c = l.obj[y]?.[x] ?? '#'
  if (PLAZA_DECOR.includes(c)) return c
  const q = l.rot?.[y]?.[x] ?? '.'
  return q.length === 1 && q !== '.' && '#Ewt'.includes(c) && PLAZA_DECOR.includes(q) ? q : ''
}

/** Colores de cada tipo de puerta (código guardado en la capa rot): c madera · g cristal · m metálica · b blanca. */
const DOOR_PAL: Record<string, { wood: string; dark: string; frame: string; inset: string }> = {
  c: { wood: '#c9a06a', dark: '#6b4527', frame: '#5a3a20', inset: '#b48a55' },
  g: { wood: '#cfeeff', dark: '#4a5a73', frame: '#3a465c', inset: '#8fd3f4' },
  m: { wood: '#9aa3b5', dark: '#4a5468', frame: '#363e50', inset: '#7f889c' },
  b: { wood: '#f1f3f8', dark: '#a3abc0', frame: '#7d86a0', inset: '#dfe3ee' }
}
const doorPal = (code: string): { wood: string; dark: string; frame: string; inset: string } => DOOR_PAL[code] ?? DOOR_PAL.c!
/** Cerradas: c g m b. Abiertas con su estilo: . (madera) G M B; E las alterna sin perder el diseño. */
const DOOR_SHUT = 'cgmb'
const doorStyle = (code: string): string => (code === '.' ? 'c' : code.toLowerCase())
/** Puerta de tabique horizontal (celda con suelo y paredes a los lados). */
const doorHoriz = (l: PlazaLayout, x: number, y: number): boolean => solid(l, x - 1, y) || solid(l, x + 1, y) || l.obj[y]?.[x - 1] === 'O' || l.obj[y]?.[x + 1] === 'O'
/** La cara de la pared mide una celda más su zócalo (0,42): puertas y cristales se estiran para llegar hasta abajo como la pared de al lado. */
const STRETCH_Y = 1.42
const stretchAt = (py: number): string => `translate(0 ${py}) scale(1 ${STRETCH_Y}) translate(0 ${-py})`

/** Ventana de cristal transparente (N con marca «t»): sin pared detrás, deja ver el suelo y lo que haya al otro lado. Solo en tabiques con suelo debajo. */
const clearWin = (l: PlazaLayout, x: number, y: number): boolean => l.obj[y]?.[x] === 'N' && l.rot?.[y]?.[x] === 't' && !solid(l, x, y + 1)

/** Cara de la pared: el material de la pared y, encima, su adorno (cuadro, reloj, pizarra…) sin sustituirla. */
function WallFace({ l, x, y, lamps }: { l: PlazaLayout; x: number; y: number; lamps: ReadonlySet<string> }): ReactNode {
  const c = l.obj[y]![x]!
  const d = decoOf(l, x, y)
  if ((c === 'O' || c === 'G' || clearWin(l, x, y)) && !solid(l, x, y + 1)) return null // se pinta estirada en una pasada posterior (WallTall)
  if (d && d !== c) return <><WallArt l={l} x={x} y={y} lamps={lamps} ch={c} /><WallArt l={l} x={x} y={y} lamps={lamps} ch={d} /></>
  return <WallArt l={l} x={x} y={y} lamps={lamps} ch={c} />
}

/** Puerta o cristal de pared estirado hasta el zócalo; va después del suelo para que no lo tape la fila de abajo. */
function WallTall({ l, x, y, lamps }: { l: PlazaLayout; x: number; y: number; lamps: ReadonlySet<string> }): ReactNode {
  return (
    <g transform={stretchAt(y * T)}>
      <WallArt l={l} x={x} y={y} lamps={lamps} ch={l.obj[y]![x]!} />
    </g>
  )
}

function WallArt({ l, x, y, lamps, ch: c }: { l: PlazaLayout; x: number; y: number; lamps: ReadonlySet<string>; ch: string }): ReactNode {
  const px = x * T
  const py = y * T
  const at = (dx: number, dy: number): string => l.obj[y + dy]?.[x + dx] ?? '#'
  const same = (dx: number): boolean => decoOf(l, x + dx, y) === c
  switch (c) {
    case 'k':
      return <Sconce px={px} py={py} lit={lamps.has(`${x},${y}`)} />
    case 'N': {
      // variante de la ventana (marca en la capa rot): noche de serie · a amanecer · b atardecer · d día · g persiana
      const w = l.rot?.[y]?.[x] ?? '.'
      if (clearWin(l, x, y)) {
        // «t»: cristal transparente con marco fino; el suelo de detrás queda a la vista
        return (
          <g>
            <rect x={px + 1} y={py + 3} width={T - 2} height={T - 8} rx="2" fill="#bfe8ff" fillOpacity=".14" stroke={OL} strokeWidth="2" />
            <path d={`M${px + T / 2} ${py + 4}v${T - 10}`} stroke="#e6eaf5" strokeWidth="1.6" strokeOpacity=".85" />
            <path d={`M${px + 6} ${py + T - 9}l8 -${T - 18}h5l-8 ${T - 18}zM${px + 22} ${py + T - 9}l6 -${T - 18}h3l-6 ${T - 18}z`} fill="#fff" opacity=".3" />
            <rect x={px} y={py + T - 6} width={T} height="3.5" rx="1.5" fill="#d6dbea" stroke={OL} strokeWidth="1.2" />
          </g>
        )
      }
      const sky = w === 'a' ? 'dawn' : w === 'b' || w === 'v' ? 'dusk' : w === 'd' || w === 'g' ? 'day' : 'night'
      return (
        <g>
          <rect x={px + 4} y={py + 6} width={T - 8} height={T - 20} rx="3" fill={`url(#plz-${sky})`} stroke={OL} strokeWidth="2" />
          {/* «v»: ventana luminosa; el cono de luz sobre el suelo lo dibuja PlazaRoom cuando la sala está encendida */}
          {w === 'v' && <rect x={px + 5} y={py + 7} width={T - 10} height={T - 22} rx="2" fill="#fff3c4" opacity=".55" />}
          {w === 'v' && <path d={`M${px + 6} ${py + T - 14}l9 -${T - 22}h6l-9 ${T - 22}zM${px + 20} ${py + T - 14}l8 -${T - 22}h4l-8 ${T - 22}z`} fill="#fff" opacity=".35" />}
          {sky === 'night' && (x % 2 === 0 ? <circle cx={px + 25} cy={py + 15} r="4" fill="#f4f1d0" opacity=".9" /> : <circle cx={px + 14} cy={py + 13} r="1.2" fill="#fff" />)}
          {sky === 'night' && <circle cx={px + 28} cy={py + 24} r="1" fill="#fff" />}
          {sky === 'day' && <path d={`M${px + 9} ${py + 17}q2 -5 7 -3q3 -4 7 0q4 0 3 3z`} fill="#fff" opacity=".9" />}
          {sky === 'dawn' && <circle cx={px + 14} cy={py + 20} r="5" fill="#ffe9a8" opacity=".9" />}
          {sky === 'dusk' && <circle cx={px + 26} cy={py + 20} r="5" fill="#ffd27a" opacity=".95" />}
          <rect x={px + 4} y={py + 6} width={T - 8} height="3" fill={SH} />
          <path d={`M${px + 8} ${py + T - 12}l7 -17h5l-7 17z`} fill="#fff" opacity=".28" />
          {w === 'g' && [0, 1, 2, 3, 4].map((i) => <rect key={i} x={px + 5} y={py + 7 + i * 3.4} width={T - 10} height="2.2" fill="#e6eaf5" stroke={OL} strokeWidth=".6" />)}
          {w !== 'g' && <path d={`M${px + T / 2} ${py + 7}v${T - 22}M${px + 5} ${py + 17}h${T - 10}`} stroke="#e6eaf5" strokeWidth="2" />}
          {at(-1, 0) !== 'N' && <path d={`M${px + 1} ${py + 4}h9q3 13 -1 24h-8z`} style={{ fill: mix(75, '#2a1630') }} stroke={OL} strokeWidth="1.5" />}
          {at(1, 0) !== 'N' && <path d={`M${px + T - 1} ${py + 4}h-9q-3 13 1 24h8z`} style={{ fill: mix(75, '#2a1630') }} stroke={OL} strokeWidth="1.5" />}
          <rect x={px + 2} y={py + T - 14} width={T - 4} height="4" rx="2" fill="#d6dbea" stroke={OL} strokeWidth="1.5" />
          <rect x={px + 4} y={py + T - 13.5} width={T - 12} height="1.2" rx=".6" fill="#fff" opacity=".7" />
          <rect x={px + 3} y={py + T - 10} width={T - 6} height="2.5" rx="1" fill="#000" opacity=".22" />
        </g>
      )
    }
    case 'Q':
      return (
        <g>
          <rect x={px} y={py + 6} width={T} height={T - 16} fill="#f4f6fc" />
          <rect x={px} y={py + 6} width={T} height="2" fill={OL} />
          <rect x={px} y={py + T - 12} width={T} height="2" fill={OL} />
          {!same(-1) && <rect x={px} y={py + 6} width="2" height={T - 16} fill={OL} />}
          {!same(1) && <rect x={px + T - 2} y={py + 6} width="2" height={T - 16} fill={OL} />}
          <path d={`M${px + 6} ${py + 15}h${10 + rnd(x) * 18}M${px + 6} ${py + 23}h${8 + rnd(x + 3) * 22}`} stroke="#9aa3c4" strokeWidth="2" strokeLinecap="round" />
          {x % 3 === 0 && <path d={`M${px + 22} ${py + 12}l5 8l5 -8`} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
        </g>
      )
    case 'R':
      return (
        <g>
          <rect x={px + 5} y={py + 5} width={T - 10} height={T - 17} rx="2" fill="#e0b85a" stroke={OL} strokeWidth="2" />
          <rect x={px + 8} y={py + 8} width={T - 16} height={T - 23} fill="url(#plz-art)" />
          <rect x={px + 8} y={py + 8} width={T - 16} height="2.5" fill={SH} />
          <rect x={px + 6} y={py + 6} width={T - 12} height="1.4" fill="#fff" opacity=".45" />
          <rect x={px + 6} y={py + T - 14} width={T - 12} height="2" fill={SH} />
          <path d={`M${px + 8} ${py + T - 15}l7 -9l5 5l5 -7l7 11z`} fill="#2a6a52" opacity=".9" />
          <circle cx={px + 27} cy={py + 13} r="2.5" fill="#ffe27a" />
        </g>
      )
    case 'O': {
      // puerta de madera con marco, dos paneles y pomo; abierta se ve el hueco y la hoja girada hacia un lado (marca c = cerrada)
      const code = l.rot?.[y]?.[x] ?? '.'
      const shut = DOOR_SHUT.includes(code) || y === 0
      const pal = doorPal(doorStyle(code))
      return (
        <g>
          <rect x={px + 2} y={py + 1} width={T - 4} height={T - 4} rx="3" fill={pal.dark} stroke={OL} strokeWidth="2" />
          <rect x={px + 2} y={py + 1} width={T - 4} height="4" rx="2" fill="#fff" opacity=".2" />
          <rect x={px + 4} y={py + 3} width={T - 8} height={T - 8} rx="2.5" fill={pal.frame} stroke={OL} strokeWidth="1.5" />
          {shut ? (
            <>
              <rect x={px + 7} y={py + 6} width={T - 14} height={T - 14} rx="1" fill={pal.wood} stroke={OL} strokeWidth="1.5" />
              <rect x={px + 10} y={py + 9} width={T - 20} height="8" rx="1" fill={pal.inset} stroke={pal.frame} strokeWidth="1" />
              <rect x={px + 10} y={py + 20} width={T - 20} height="7" rx="1" fill={pal.inset} stroke={pal.frame} strokeWidth="1" />
              <rect x={px + T - 11} y={py + 6} width="4" height={T - 14} fill={SH} />
              <rect x={px + 8} y={py + 7} width="2" height={T - 16} fill="#fff" opacity=".22" />
              <circle cx={px + T - 12} cy={py + 19} r="2.2" fill="#f0c860" stroke={OL} strokeWidth="1" />
              <circle cx={px + T - 12.6} cy={py + 18.4} r=".8" fill="#fff" opacity=".8" />
            </>
          ) : (
            <>
              <rect x={px + 7} y={py + 6} width={T - 14} height={T - 14} fill="#120c20" />
              <path d={`M${px + 7} ${py + 6}l8 3v${T - 20}l-8 3z`} fill={pal.wood} stroke={OL} strokeWidth="1.5" strokeLinejoin="round" />
              <circle cx={px + 13} cy={py + 20} r="1.4" fill="#f0c860" stroke={OL} strokeWidth=".8" />
            </>
          )}
          <rect x={px + 3} y={py + T - 6} width={T - 6} height="3" rx="1" fill="#d6dbea" />
          <rect x={px + 3} y={py + T - 6} width={T - 6} height="1" fill="#fff" opacity=".7" />
        </g>
      )
    }
    case 'r': // reloj
      return (
        <g>
          <circle cx={px + T / 2 + 2} cy={py + 17} r="12" fill="#000" opacity=".2" />
          <circle cx={px + T / 2} cy={py + 15} r="12" fill="#f4f6fc" stroke={OL} strokeWidth="2.5" />
          <path d={`M${px + T / 2 + 8} ${py + 20}A10 10 0 0 1 ${px + T / 2 - 4} ${py + 24.5}A12 12 0 0 0 ${px + T / 2 + 10} ${py + 14}z`} fill={SH} />
          <circle cx={px + T / 2 - 5} cy={py + 9} r="2.2" fill="#fff" opacity=".7" />
          <path d={`M${px + T / 2} ${py + 15}v-7M${px + T / 2} ${py + 15}l5 3`} stroke={OL} strokeWidth="2" strokeLinecap="round" />
          {[0, 90, 180, 270].map((a) => (
            <circle key={a} cx={px + T / 2 + Math.sin((a * Math.PI) / 180) * 9} cy={py + 15 - Math.cos((a * Math.PI) / 180) * 9} r="1" fill={OL} />
          ))}
        </g>
      )
    case 'j': // póster
      return (
        <g>
          <rect x={px + 10} y={py + 5} width={T - 16} height={T - 14} rx="1.5" fill="#000" opacity=".2" />
          <rect x={px + 8} y={py + 3} width={T - 16} height={T - 14} rx="1.5" fill="#f4f6fc" stroke={OL} strokeWidth="2" />
          <rect x={px + 9.5} y={py + 4.5} width={T - 19} height="1.4" fill="#fff" />
          <rect x={px + T - 14} y={py + 4} width="5" height={T - 16} fill={SH} />
          <rect x={px + 11} y={py + 6} width={T - 22} height="9" fill="url(#plz-art)" />
          <path d={`M${px + 11} ${py + 19}h${T - 22}M${px + 11} ${py + 23}h12`} stroke="#9aa3c4" strokeWidth="1.6" strokeLinecap="round" />
        </g>
      )
    case 'f': // guirnalda de luces
      return (
        <g>
          <path d={`M${px} ${py + 6}Q${px + T / 2} ${py + 22} ${px + T} ${py + 6}`} fill="none" stroke={OL} strokeWidth="1.5" />
          {[0.2, 0.5, 0.8].map((f, i) => (
            <circle key={f} cx={px + T * f} cy={py + 6 + Math.sin(f * Math.PI) * 11} r="3" fill={['#ffd166', '#ff8ab8', '#6fe0ff'][i]} stroke={OL} strokeWidth="1" />
          ))}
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
function WallTile({ l, x, y, lamps }: { l: PlazaLayout; x: number; y: number; lamps: ReadonlySet<string> }): ReactNode {
  const c = l.obj[y]![x]!
  const px = x * T
  const py = y * T
  const wall = (dx: number, dy: number): boolean => solid(l, x + dx, y + dy)
  // esquina: el tramo horizontal arranca sobre un tabique fino hacia abajo; se pinta con cara de pared (como el resto del tramo) recortada al ancho del tabique, en vez de una tapa maciza
  const corner = wall(0, 1) && (wall(-1, 0) || wall(1, 0)) && !wall(-1, 1) && !wall(1, 1) && (y === 0 || !wall(0, -1))
  if (wall(0, 1) && !corner) {
    const cap = c === 'E' ? '#7a5648' : c === 'G' ? '#5f7f99' : c === 'w' ? '#5a3b27' : c === 't' ? '#c9d1d8' : '#3f4350'
    const vertical = wall(0, -1) || wall(0, 1)
    const thin = !wall(-1, 0) && !wall(1, 0)
    return (
      <g>
        {thin && <rect x={px} y={py} width={T} height={T} fill="#857f7a" />}
        <g transform={thin ? `translate(${px + T / 2} 0) scale(.42 1) translate(${-(px + T / 2)} 0)` : undefined}>
        <rect x={px} y={py} width={T} height={T} fill={cap} />
        {c === 'E' && <path d={`M${px} ${py + 10}h${T}M${px} ${py + 20}h${T}M${px} ${py + 30}h${T}`} stroke="#000" strokeOpacity=".22" />}
        {c === 'w' && <path d={`M${px + 10} ${py}v${T}M${px + 20} ${py}v${T}M${px + 30} ${py}v${T}`} stroke="#000" strokeOpacity=".25" />}
        {c === 't' && <path d={`M${px} ${py + 13}h${T}M${px} ${py + 26}h${T}M${px + 13} ${py}v${T}M${px + 26} ${py}v${T}`} stroke="#8f9aa5" strokeOpacity=".7" />}
        {c === 'G' && (vertical ? <rect x={px + 15} y={py} width="10" height={T} fill="#9fdcff" opacity=".35" /> : <rect x={px} y={py + 15} width={T} height="10" fill="#9fdcff" opacity=".35" />)}
        <rect x={px} y={py} width={T} height="2" fill="#fff" opacity=".1" />
        {!wall(0, -1) && <rect x={px} y={py} width={T} height="4" fill="#fff" opacity=".22" />}
        {!wall(-1, 0) && <rect x={px} y={py} width="3" height={T} fill="#fff" opacity=".12" />}
        {!wall(1, 0) && <rect x={px + T - 4} y={py} width="4" height={T} fill="#000" opacity=".25" />}
        </g>
        {decoOf(l, x, y) === 'k' && <circle cx={px + T / 2} cy={py + T / 2} r="7" fill={lamps.has(`${x},${y}`) ? '#ffd166' : '#6b7088'} stroke={OL} strokeWidth="1.8" />}
      </g>
    )
  }
  const cl = corner ? { x0: wall(-1, 0) ? 0 : 0.29 * T, x1: wall(1, 0) ? T : 0.71 * T } : null
  return (
    <g>
      {cl && <rect x={px} y={py} width={T} height={T} fill="#857f7a" />}
      <g clipPath={cl ? `url(#plz-cr-${x}-${y})` : undefined}>
      {cl && <clipPath id={`plz-cr-${x}-${y}`}><rect x={px + cl.x0} y={py} width={cl.x1 - cl.x0} height={T} /></clipPath>}
      {c in WALL_FILL ? <rect x={px} y={py} width={T} height={T} fill={WALL_FILL[c]} /> : <rect x={px} y={py} width={T} height={T} style={{ fill: mix(10, '#727886') }} />}
      <rect x={px} y={py} width={T} height="5" fill="#fff" opacity=".12" />
      {c === 'w' && <path d={`M${px + 10} ${py + 5}v${T}M${px + 20} ${py + 5}v${T}M${px + 30} ${py + 5}v${T}M${px} ${py + 24}h${T}`} stroke="#000" strokeOpacity=".28" />}
      {c === 't' && <path d={`M${px} ${py + 12}h${T}M${px} ${py + 23}h${T}M${px} ${py + 34}h${T}M${px + 13} ${py + 5}v${T}M${px + 26} ${py + 5}v${T}`} stroke="#8f9aa5" strokeOpacity=".8" />}
      {!(c in WALL_FILL) && (
        <>
          <rect x={px} y={py} width={T} height="7" fill="#000" opacity=".16" />
          <rect x={px} y={py + 7} width={T} height="1.6" fill="#fff" opacity=".4" />
          {x % 2 === 0 && <rect x={px} y={py + 9} width={T} height={T - 14} fill="#fff" opacity=".1" />}
          <path d={`M${px + T / 2} ${py + 10}v${T - 14}`} stroke="#fff" strokeOpacity=".16" />
        </>
      )}
      <path d={`M${px} ${py + 5}v${T - 12}`} stroke="#000" strokeOpacity=".16" />
      <WallFace l={l} x={x} y={y} lamps={lamps} />
      </g>
    </g>
  )
}

/** Color de la cara de las paredes con material propio: E ladrillo · w panel de madera · t azulejo. */
const WALL_FILL: Record<string, string> = { E: '#7a4a3c', w: '#8a5a36', t: '#dfe5ea' }

/** Parte baja de la cara de una pared (zócalo y rodapié): cae sobre la fila de suelo de debajo y da la altura de la pared. */
function WallBase({ c, x, y }: { c: string; x: number; y: number }): ReactNode {
  const px = x * T
  const py = (y + 1) * T
  // solo un rodapié: tapa lo mínimo del suelo de debajo (antes llegaba a casi una fila entera)
  const h = T * 0.42
  return (
    <g>
      <rect x={px} y={py} width={T} height={h} fill={WALL_FILL[c]} style={c in WALL_FILL ? undefined : { fill: mix(10, '#727886') }} />
      {!(c in WALL_FILL) && (
        <>
          <rect x={px} y={py + h - 9} width={T} height="9" style={{ fill: mix(12, '#565b68') }} />
          <rect x={px} y={py + h - 10.5} width={T} height="2" fill="#e9dcc8" />
          <rect x={px} y={py + h - 8.5} width={T} height="1" fill="#000" opacity=".22" />
        </>
      )}
      <rect x={px} y={py + h - 4} width={T} height="4" fill="#000" opacity=".28" />
      <rect x={px} y={py + h} width={T} height="3" fill="#000" opacity=".14" />
    </g>
  )
}

const Floor = memo(function Floor({ l, lamps }: { l: PlazaLayout; lamps: ReadonlySet<string> }): ReactNode {
  const tiles: ReactNode[] = []
  for (let y = 0; y < PLAZA_ROWS; y++) {
    for (let x = 0; x < PLAZA_COLS; x++) {
      tiles.push(solid(l, x, y) && !clearWin(l, x, y) ? <WallTile key={`${x},${y}`} l={l} x={x} y={y} lamps={lamps} /> : <FloorTile key={`${x},${y}`} l={l} x={x} y={y} />)
    }
  }
  // la altura de la pared: su zócalo se pinta después del suelo para que lo tape
  for (let y = 0; y < PLAZA_ROWS - 1; y++) {
    for (let x = 0; x < PLAZA_COLS; x++) {
      const c = l.obj[y]![x]!
      if (solid(l, x, y) && !solid(l, x, y + 1) && !'GO'.includes(c) && !clearWin(l, x, y)) tiles.push(<WallBase key={`b${x},${y}`} c={c} x={x} y={y} />)
      else if (solid(l, x, y) && !solid(l, x, y + 1)) tiles.push(<WallTall key={`t${x},${y}`} l={l} x={x} y={y} lamps={lamps} />)
      else if (c === 'O' && !solid(l, x, y) && doorHoriz(l, x, y)) tiles.push(<g key={`d${x},${y}`} transform={stretchAt(y * T)}><DoorTile l={l} x={x} y={y} /></g>)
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
        <linearGradient id="plz-day" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5ab4f0" />
          <stop offset="1" stopColor="#c8ecff" />
        </linearGradient>
        <linearGradient id="plz-dawn" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6e86d8" />
          <stop offset="1" stopColor="#ffc9a0" />
        </linearGradient>
        <linearGradient id="plz-dusk" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a2f7a" />
          <stop offset="1" stopColor="#ff8a5c" />
        </linearGradient>
      </defs>
      {tiles}
    </svg>
  )
})

const NONE: ReadonlySet<string> = new Set()
/** `seated`: celdas "x,y" donde hay alguien sentado; los ordenadores de al lado se encienden. */
/** `lamps`: celdas "x,y" de lámparas encendidas. */
export const PlazaScene = memo(function PlazaScene({ layout, seated = NONE, lamps = NONE }: { layout: PlazaLayout; seated?: ReadonlySet<string>; lamps?: ReadonlySet<string> }): ReactNode {
  const items = useMemo(() => props(layout, seated, lamps), [layout, seated, lamps])
  return (
    <>
      <Floor l={layout} lamps={lamps} />
      {items.map((p) => (
        <Sprite key={`${p.ch}${p.face}${p.scr}${p.acc.join('')}${p.on ? 1 : 0}${p.lit ? 1 : 0}${p.flip ? 1 : 0}${p.back ? 1 : 0}${p.x},${p.y}`} p={p} />
      ))}
    </>
  )
})
