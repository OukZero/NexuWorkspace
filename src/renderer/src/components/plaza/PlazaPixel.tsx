import type { ReactNode } from 'react'
import { darken } from './CharStyles'
import type { Look, View } from './PlazaWalker'

/**
 * Muñeco pixel art de la plaza. Mismo rig que PlazaWalker (clases leg/arm/hd/eye para el CSS) pero
 * dibujado en una cuadrícula de 32×50 celdas de 2 unidades: pies en la fila 48, cadera en la 33.
 */
const OL = '#12142a'
const U = 2

const R = (x: number, y: number, w: number, h: number, fill: string, op?: number): ReactNode => (
  <rect x={x * U} y={y * U} width={w * U} height={h * U} fill={fill} opacity={op} />
)
/** Bloque con las esquinas cortadas: da el aspecto redondeado del pixel art. */
const B = (x: number, y: number, w: number, h: number, fill: string): ReactNode => (
  <>
    {R(x + 1, y, w - 2, h, fill)}
    {R(x, y + 1, w, h - 2, fill)}
  </>
)
const OB = (x: number, y: number, w: number, h: number, fill: string): ReactNode => (
  <>
    {B(x - 1, y - 1, w + 2, h + 2, OL)}
    {B(x, y, w, h, fill)}
  </>
)

type Band = [number, number, number, number] // [y, alto, x, ancho]
/** Torso femenino en bandas (hombros estrechos, cintura, cadera): primero todos los contornos y luego los rellenos. */
function FemTorso({ bands, fill, id, children }: { bands: Band[]; fill: string; id: string; children?: ReactNode }): ReactNode {
  return (
    <>
      {bands.map(([y, h, x, w]) => <g key={`o${y}`}>{B(x - 1, y - 1, w + 2, h + 2, OL)}</g>)}
      {bands.map(([y, h, x, w]) => <g key={`f${y}`}>{R(x, y, w, h, fill)}</g>)}
      <clipPath id={id}>{bands.map(([y, h, x, w]) => <rect key={y} x={x * U} y={y * U} width={w * U} height={h * U} />)}</clipPath>
      <g clipPath={`url(#${id})`}>{children}</g>
    </>
  )
}
const FEM_PX: Band[] = [[20, 5, 11, 10], [25, 4, 12, 8], [29, 5, 10, 12]]
const FEM_PX_SIDE: Band[] = [[20, 7, 12, 8], [27, 3, 13, 6], [30, 4, 12, 8]]
const FEM_GA: Band[] = [[28, 3, 12, 8], [31, 2, 13, 6], [33, 4, 11, 10]]
const FEM_GA_SIDE: Band[] = [[28, 4, 13, 7], [32, 2, 14, 5], [34, 3, 13, 7]]
const FEM_LASH = (xl: number, xr: number, y: number): ReactNode => <>{R(xl, y, 1, 1, OL)}{R(xr, y, 1, 1, OL)}</>

/** Falda de vestido/falda en píxeles: filas que se ensanchan hasta el bajo; `y0` es la primera fila bajo la cintura. */
const PX_SKIRT_ROWS: Record<string, number> = { vestido: 6, vestidoLargo: 10, falda: 5 }
function PxSkirt({ L, y0, side }: { L: Look; y0: number; side: boolean }): ReactNode {
  const n = PX_SKIRT_ROWS[L.c.outfit]
  if (!n) return null
  const rows: ReactNode[] = []
  for (let i = 0; i < n; i++) {
    const hw = (side ? 4 : 6) + Math.floor(i / (side ? 3 : 2))
    const last = i === n - 1
    const c = last ? L.o2 : L.o1
    rows.push(<g key={i}>{R(16 - hw, y0 + i, hw * 2, 1, c)}{R(16 - hw, y0 + i, 1, 1, OL)}{R(16 + hw - 1, y0 + i, 1, 1, OL)}{last && R(16 - hw, y0 + i, hw * 2, 1, OL, 0.35)}</g>)
    if (!side && i % 2 === 1 && !last) rows.push(<g key={`f${i}`}>{R(16, y0 + i, 1, 1, '#000', 0.14)}</g>)
  }
  return <>{rows}</>
}

function Leg({ x, w = 4, fill, toe = 0, side, L }: { x: number; w?: number; fill: string; toe?: number; side: 'l' | 'r'; L: Look }): ReactNode {
  if (L.f && w === 4) w = 3
  return (
    <g className={`leg ${side}`}>
      {L.short ? (<>{OB(x, 33, w, 13, L.skin)}{OB(x, 33, w, 6, fill)}</>) : OB(x, 33, w, 13, fill)}
      {OB(x - 1, 45, w + 2 + toe, 3, L.shoe)}
    </g>
  )
}

function Arm({ x, side, L, dim }: { x: number; side: 'l' | 'r'; L: Look; dim?: boolean }): ReactNode {
  const w = L.f ? 3 : 4
  return (
    <g className={`arm av-arm ${side}`}>
      {OB(x, 21, w, 12, dim ? L.o2 : L.o1)}
      {R(x, 32, w, 3, L.skin)}
      {R(x, 35, w, 1, OL)}
    </g>
  )
}

/** Detalle de la prenda en el torso frontal (x 10..22, y 20..33). */
function Outfit({ L }: { L: Look }): ReactNode {
  const { o1, o2 } = L
  switch (L.c.outfit) {
    case 'sudadera':
    case 'capucha':
      return (
        <>
          {R(12, 20, 8, 2, o2)}
          {R(14, 22, 1, 4, '#e8ebf4')}
          {R(17, 22, 1, 4, '#e8ebf4')}
          {R(12, 29, 8, 4, o2, 0.35)}
        </>
      )
    case 'camisa':
    case 'bata':
      return (
        <>
          {R(13, 20, 6, 2, '#fff')}
          {R(15, 22, 2, 11, '#8a92aa', 0.5)}
          {L.c.outfit === 'camisa' && R(15, 22, 2, 6, '#4a5a7a')}
        </>
      )
    case 'traje':
      return (
        <>
          {R(13, 20, 6, 8, '#fff')}
          {R(15, 21, 2, 7, '#c0392b')}
          {R(10, 20, 3, 13, o2)}
          {R(19, 20, 3, 13, o2)}
        </>
      )
    case 'overol':
      return (
        <>
          {R(12, 20, 2, 5, '#4a6fa5')}
          {R(18, 20, 2, 5, '#4a6fa5')}
          {R(11, 25, 10, 8, '#4a6fa5')}
          {R(12, 26, 1, 1, '#ffd166')}
          {R(19, 26, 1, 1, '#ffd166')}
        </>
      )
    case 'delantal':
      return R(11, 25, 10, 8, '#e8ebf4')
    case 'bufanda':
      return (
        <>
          {R(10, 20, 12, 3, '#ff7a9c')}
          {R(19, 22, 3, 7, '#e0557a')}
        </>
      )
    case 'rayas':
      return (
        <>
          {R(10, 23, 12, 1, '#5b73f0')}
          {R(10, 27, 12, 1, '#5b73f0')}
          {R(10, 31, 12, 1, '#5b73f0')}
        </>
      )
    case 'hawaiana':
      return (
        <>
          {R(12, 24, 2, 2, '#ffd166')}
          {R(18, 28, 2, 2, '#ffd166')}
          {R(15, 31, 2, 1, '#ff7a9c')}
        </>
      )
    case 'jersey':
      return (
        <>
          {R(12, 20, 8, 1, '#f4f1ea')}
          {R(10, 31, 12, 2, '#f4f1ea')}
          {R(15, 23, 2, 1, '#2a9d5c')}
          {R(14, 24, 4, 1, '#2a9d5c')}
          {R(13, 25, 6, 1, '#2a9d5c')}
          {R(11, 24, 1, 1, '#f4f1ea')}
          {R(20, 27, 1, 1, '#f4f1ea')}
          {R(11, 28, 1, 1, '#f4f1ea')}
        </>
      )
    case 'santa':
      return (
        <>
          {R(12, 20, 8, 1, '#f4f1ea')}
          {R(15, 21, 2, 12, '#f4f1ea')}
          {R(10, 27, 12, 2, '#1d1d28')}
          {R(15, 27, 2, 2, '#ffd166')}
        </>
      )
    // prendas de mujer y otras que antes no se dibujaban en la plaza
    case 'blusa':
      return <>{R(13, 20, 2, 2, '#fff')}{R(17, 20, 2, 2, '#fff')}{R(15, 22, 2, 11, o2, 0.55)}</>
    case 'top':
      return <>{R(11, 28, 10, 5, L.skin)}{R(12, 20, 1, 2, o2)}{R(19, 20, 1, 2, o2)}{R(11, 28, 10, 1, OL)}</>
    case 'vestido':
      return <>{R(10, 26, 12, 1, o2)}{R(12, 28, 1, 5, '#000', 0.15)}{R(15, 28, 1, 5, '#000', 0.15)}{R(19, 28, 1, 5, '#000', 0.15)}</>
    case 'vestidoLargo':
      return <>{R(13, 20, 6, 1, o2)}{R(10, 26, 12, 1, o2)}{R(13, 28, 1, 5, '#000', 0.2)}{R(18, 28, 1, 5, '#000', 0.2)}</>
    case 'falda':
      return <>{R(10, 20, 12, 6, '#fff')}{R(10, 26, 12, 1, o2)}{R(12, 28, 1, 5, '#000', 0.18)}{R(15, 28, 1, 5, '#000', 0.18)}{R(19, 28, 1, 5, '#000', 0.18)}</>
    case 'kimono':
      return <>{R(13, 20, 1, 2, '#fff')}{R(14, 22, 1, 2, '#fff')}{R(15, 24, 2, 2, '#fff')}{R(18, 20, 1, 2, '#fff')}{R(17, 22, 1, 2, '#fff')}{R(10, 26, 12, 2, '#ffd166')}</>
    case 'armadura':
      return <>{R(11, 20, 10, 6, '#9aa3b8')}{R(15, 20, 2, 8, '#5d6577')}{R(11, 26, 10, 1, '#5d6577')}</>
    case 'camiseta':
      return <>{R(14, 20, 4, 1, o2)}{R(15, 21, 2, 1, o2)}</>
    default:
      return R(13, 20, 6, 1, o2)
  }
}

/** Peinado sobre la cabeza (x 8..24, y 4..20). En la espalda cubre todo. */
function Hair({ view, L }: { view: View; L: Look }): ReactNode {
  const { hc, c } = L
  const back = view === 'u'
  const side = view === 's'
  switch (c.hair) {
    case 'calvo':
      return null
    case 'rapado':
      return side || back ? R(8, 4, 16, back ? 16 : 5, hc, 0.55) : R(8, 4, 16, 4, hc, 0.55)
    case 'gorro':
      return (
        <>
          {B(7, 3, 18, 7, L.o2)}
          {R(7, 8, 18, 3, L.o1)}
          {R(15, 1, 3, 2, '#e8ebf4')}
        </>
      )
    default: {
      const top = B(7, 3, 18, 6, hc)
      return (
        <>
          {c.hair === 'cresta' && R(14, 0, 4, 4, hc)}
          {c.hair === 'mono' && B(13, 0, 6, 4, hc)}
          {c.hair === 'rizado' && (
            <>
              {R(6, 5, 2, 6, hc)}
              {R(24, 5, 2, 6, hc)}
            </>
          )}
          {back ? B(7, 3, 18, 17, hc) : top}
          {!back && !side && (
            <>
              {R(8, 9, 3, 4, hc)}
              {R(21, 9, 3, 4, hc)}
            </>
          )}
          {side && R(8, 9, 6, 8, hc)}
          {c.hair === 'largo' && R(back ? 7 : 6, 12, 3, 12, hc)}
          {c.hair === 'largo' && !side && R(23, 12, 3, 12, hc)}
        </>
      )
    }
  }
}

function Gear({ kind, color, view, L }: { kind?: string; color?: string; view: View; L: Look }): ReactNode {
  const g = color
  const dk = (d: string): string => darken(g ?? d, 0.7)
  const front = view === 'd'
  switch (kind) {
    case 'halo':
      return R(11, 0, 10, 1, g ?? '#ffd166')
    case 'corona':
      return (
        <>
          {R(10, 2, 12, 2, g ?? '#ffd166')}
          {R(10, 0, 2, 2, g ?? '#ffd166')}
          {R(15, 0, 2, 2, g ?? '#ffd166')}
          {R(20, 0, 2, 2, g ?? '#ffd166')}
        </>
      )
    case 'gorroNavidad':
      return (
        <>
          {B(8, 0, 16, 6, g ?? '#d6343b')}
          {R(23, 3, 3, 3, g ?? '#d6343b')}
          {R(7, 6, 18, 2, '#f4f1ea')}
          {R(25, 4, 3, 3, '#f4f1ea')}
        </>
      )
    case 'astas':
      return (
        <>
          {R(9, 0, 1, 5, g ?? '#8a5a3c')}
          {R(7, 1, 2, 1, g ?? '#8a5a3c')}
          {R(22, 0, 1, 5, g ?? '#8a5a3c')}
          {R(23, 1, 2, 1, g ?? '#8a5a3c')}
        </>
      )
    case 'gorra':
      return (
        <>
          {B(7, 2, 18, 6, g ?? '#c0392b')}
          {front && R(8, 8, 16, 1, dk('#c0392b'))}
          {view === 's' && R(21, 7, 6, 2, dk('#c0392b'))}
        </>
      )
    case 'audifonos':
      return (
        <>
          {R(8, 3, 16, 1, g ?? '#8a92aa')}
          {view === 's' ? R(12, 10, 3, 5, g ?? '#2b3150') : (<>{R(6, 9, 3, 6, g ?? '#2b3150')}{R(23, 9, 3, 6, g ?? '#2b3150')}</>)}
        </>
      )
    case 'lentes':
    case 'sol': {
      if (view === 'u') return null
      const lens = kind === 'sol' ? OL : 'rgba(255,255,255,.35)'
      return view === 's' ? (
        <>
          {R(19, 11, 5, 3, lens)}
          {R(14, 12, 5, 1, OL)}
        </>
      ) : (
        <>
          {R(10, 11, 5, 3, lens)}
          {R(17, 11, 5, 3, lens)}
          {R(15, 12, 2, 1, OL)}
        </>
      )
    }
    case 'orejas':
      return (
        <>
          {R(8, 1, 3, 4, L.hc)}
          {R(21, 1, 3, 4, L.hc)}
          {R(9, 2, 1, 2, '#ff7a9c')}
          {R(22, 2, 1, 2, '#ff7a9c')}
        </>
      )
    case 'lazo':
      return (
        <>
          {R(20, 2, 2, 4, g ?? '#ff7a9c')}
          {R(24, 2, 2, 4, g ?? '#ff7a9c')}
          {R(22, 3, 2, 2, dk('#ff7a9c'))}
        </>
      )
    case 'cinta':
      return R(8, 6, 16, 1, g ?? '#ff7a9c')
    default:
      return null
  }
}

function Head({ view, L }: { view: View; L: Look }): ReactNode {
  const { skin, eye, c } = L
  const gear = (
    <>
      <Gear kind={c.gear} color={c.gearColor} view={view} L={L} />
      <Gear kind={c.gear2} color={c.gear2Color} view={view} L={L} />
    </>
  )
  if (view === 's')
    return (
      <g className="hd">
        {OB(9, 4, 15, 16, skin)}
        {R(14, 11, 2, 3, darken(skin, 0.85))}
        <g className="eye av-eyes">
          {R(19, 12, 2, 3, eye)}
          {R(19, 12, 1, 1, '#fff')}
        </g>
        {R(21, 15, 2, 1, '#ff7a9c', 0.5)}
        {R(21, 17, 3, 1, OL)}
        <Hair view="s" L={L} />
        {gear}
      </g>
    )
  return (
    <g className="hd">
      {view === 'd' && (
        <>
          {R(6, 11, 2, 3, skin)}
          {R(24, 11, 2, 3, skin)}
        </>
      )}
      {OB(8, 4, 16, 16, skin)}
      {view === 'd' && (
        <>
          <g className="eye av-eyes">{R(12, 12, 2, 3, eye)}{R(12, 12, 1, 1, '#fff')}</g>
          <g className="eye av-eyes">{R(18, 12, 2, 3, eye)}{R(18, 12, 1, 1, '#fff')}</g>
          {L.f && FEM_LASH(11, 20, 12)}
          {R(10, 15, 2, 1, '#ff7a9c', 0.5)}
          {R(20, 15, 2, 1, '#ff7a9c', 0.5)}
          {c.mouth === 'neutral' ? R(14, 17, 4, 1, OL) : c.mouth === 'sorpresa' ? R(15, 16, 2, 2, OL) : (<>{R(14, 17, 4, 1, OL)}{R(13, 16, 1, 1, OL)}{R(18, 16, 1, 1, OL)}</>)}
        </>
      )}
      <Hair view={view} L={L} />
      {gear}
    </g>
  )
}

/**
 * Estilo «gather»: sprite propio, dibujado celda a celda con la anatomía de los avatares nativos de Gather:
 * cabeza enorme y redonda (más de la mitad del alto), ojos pequeños y bajos, cuerpo diminuto, piernas muy cortas.
 * Mismas clases que el resto (hd/arm/leg/eye) para que el CSS siga animándolo. Pies en la fila 48.
 */
/** Aclara un #rrggbb mezclándolo con blanco (reflejos del pelo y del calzado). */
const lighten = (hex: string, f = 0.35): string => {
  const n = parseInt(hex.slice(1), 16)
  if (Number.isNaN(n) || hex.length !== 7) return hex
  const ch = (s: number): string => Math.round(((n >> s) & 255) + (255 - ((n >> s) & 255)) * f).toString(16).padStart(2, '0')
  return `#${ch(16)}${ch(8)}${ch(0)}`
}

/** Calzado: zapatillas (suela clara y puntera), botas (caña alta) o formales (brillo). */
function GShoe({ x, w, toe, L }: { x: number; w: number; toe: number; L: Look }): ReactNode {
  const ww = w + 2 + toe
  const sh = L.shoe
  if (L.shoeKind === 'botas')
    return (
      <>
        {OB(x - 1, 41, ww, 7, sh)}
        {R(x - 1, 41, ww, 1, darken(sh, 0.7))}
        {R(x - 1, 47, ww, 1, darken(sh, 0.6))}
      </>
    )
  if (L.shoeKind === 'formales')
    return (
      <>
        {OB(x - 1, 44, ww, 4, sh)}
        {R(x + toe, 45, 1, 1, lighten(sh, 0.6))}
        {R(x - 1, 47, ww, 1, darken(sh, 0.6))}
      </>
    )
  return (
    <>
      {OB(x - 1, 44, ww, 4, sh)}
      {R(x - 1, 47, ww, 1, '#f4f1ea')}
      {R(x - 1 + ww - 2, 45, 1, 2, lighten(sh, 0.5))}
      {R(x, 44, 2, 1, lighten(sh, 0.6))}
    </>
  )
}

function GLeg({ x, w = 4, fill, toe = 0, side, L }: { x: number; w?: number; fill: string; toe?: number; side: 'l' | 'r'; L: Look }): ReactNode {
  if (L.f && w === 4) w = 3
  return (
    <g className={`leg ${side}`}>
      {L.short ? (
        <>
          {OB(x, 36, w, 9, L.skin)}
          {OB(x, 36, w, 5, fill)}
        </>
      ) : OB(x, 36, w, 9, fill)}
      <GShoe x={x} w={w} toe={toe} L={L} />
    </g>
  )
}

function GArm({ x, side, L, dim }: { x: number; side: 'l' | 'r'; L: Look; dim?: boolean }): ReactNode {
  return (
    <g className={`arm av-arm ${side}`}>
      {OB(x, 29, L.f ? 2 : 3, 7, dim ? L.o2 : L.o1)}
      {R(x, 35, L.f ? 2 : 3, 2, L.skin)}
      {R(x, 37, L.f ? 2 : 3, 1, OL)}
    </g>
  )
}

/** Prenda en el torso frontal (x 11..21, y 28..37). */
function GOutfit({ L }: { L: Look }): ReactNode {
  const { o1, o2 } = L
  switch (L.c.outfit) {
    case 'sudadera':
    case 'capucha':
      return (
        <>
          {R(13, 28, 6, 2, o2)}
          {R(14, 30, 1, 3, '#e8ebf4')}
          {R(17, 30, 1, 3, '#e8ebf4')}
          {R(13, 34, 6, 2, o2, 0.35)}
        </>
      )
    case 'camisa':
    case 'bata':
      return (
        <>
          {R(14, 28, 4, 2, '#fff')}
          {R(15, 30, 2, 7, '#8a92aa', 0.5)}
          {L.c.outfit === 'camisa' && R(15, 30, 2, 4, '#4a5a7a')}
        </>
      )
    case 'traje':
      return (
        <>
          {R(13, 28, 6, 5, '#fff')}
          {R(15, 29, 2, 5, '#7a4a4a')}
          {R(11, 28, 2, 9, o2)}
          {R(19, 28, 2, 9, o2)}
        </>
      )
    case 'overol':
      return (
        <>
          {R(13, 28, 1, 3, '#4a5a74')}
          {R(18, 28, 1, 3, '#4a5a74')}
          {R(12, 31, 8, 6, '#4a5a74')}
          {R(13, 32, 1, 1, '#ffd166')}
          {R(18, 32, 1, 1, '#ffd166')}
        </>
      )
    case 'delantal':
      return R(12, 31, 8, 6, '#e8ebf4')
    case 'bufanda':
      return (
        <>
          {R(11, 28, 10, 2, '#7a4a4a')}
          {R(18, 30, 2, 4, '#5e3838')}
        </>
      )
    case 'jersey':
      return (
        <>
          {R(12, 28, 8, 1, '#f4f1ea')}
          {R(11, 36, 10, 1, '#f4f1ea')}
          {R(15, 30, 2, 1, '#2a9d5c')}
          {R(14, 31, 4, 1, '#2a9d5c')}
          {R(13, 32, 6, 1, '#2a9d5c')}
          {R(12, 31, 1, 1, '#f4f1ea')}
          {R(20, 33, 1, 1, '#f4f1ea')}
        </>
      )
    case 'santa':
      return (
        <>
          {R(12, 28, 8, 1, '#f4f1ea')}
          {R(15, 29, 2, 8, '#f4f1ea')}
          {R(11, 33, 10, 2, '#1d1d28')}
          {R(15, 33, 2, 2, '#ffd166')}
        </>
      )
    case 'rayas':
      return (
        <>
          {R(11, 30, 10, 1, '#d9d4c9')}
          {R(11, 33, 10, 1, '#d9d4c9')}
          {R(11, 36, 10, 1, '#d9d4c9')}
        </>
      )
    case 'hawaiana':
      return (
        <>
          {R(13, 31, 2, 1, '#ffd166')}
          {R(17, 34, 2, 1, '#ffd166')}
        </>
      )
    case 'blusa':
      return <>{R(13, 28, 2, 2, '#fff')}{R(17, 28, 2, 2, '#fff')}{R(15, 30, 2, 7, o2, 0.55)}</>
    case 'top':
      return <>{R(12, 34, 8, 3, L.skin)}{R(12, 28, 1, 2, o2)}{R(19, 28, 1, 2, o2)}{R(12, 34, 8, 1, OL)}</>
    case 'vestido':
      return <>{R(11, 33, 10, 1, o2)}{R(13, 34, 1, 3, '#000', 0.15)}{R(16, 34, 1, 3, '#000', 0.15)}{R(19, 34, 1, 3, '#000', 0.15)}</>
    case 'vestidoLargo':
      return <>{R(14, 28, 4, 1, o2)}{R(11, 33, 10, 1, o2)}{R(14, 34, 1, 3, '#000', 0.2)}{R(18, 34, 1, 3, '#000', 0.2)}</>
    case 'falda':
      return <>{R(11, 28, 10, 5, '#fff')}{R(11, 33, 10, 1, o2)}{R(13, 34, 1, 3, '#000', 0.18)}{R(16, 34, 1, 3, '#000', 0.18)}{R(19, 34, 1, 3, '#000', 0.18)}</>
    case 'kimono':
      return <>{R(13, 28, 1, 2, '#fff')}{R(14, 30, 1, 2, '#fff')}{R(15, 32, 2, 1, '#fff')}{R(18, 28, 1, 2, '#fff')}{R(17, 30, 1, 2, '#fff')}{R(11, 33, 10, 2, '#ffd166')}</>
    case 'armadura':
      return <>{R(12, 28, 8, 5, '#9aa3b8')}{R(15, 28, 2, 7, '#5d6577')}{R(12, 33, 8, 1, '#5d6577')}</>
    case 'camiseta':
      return <>{R(14, 28, 4, 1, o2)}{R(15, 29, 2, 1, o2)}</>
    default:
      return R(14, 28, 4, 1, o2)
  }
}

/** Peinado de la cabeza gather (cabeza x 6..26, y 9..28). */
function GHair({ view, L }: { view: View; L: Look }): ReactNode {
  const { hc, c } = L
  const back = view === 'u'
  const side = view === 's'
  const hi = lighten(hc, 0.3)
  const dk = darken(hc, 0.72)
  switch (c.hair) {
    case 'calvo':
      return null
    case 'rapado':
      return side || back ? R(7, 9, 18, back ? 18 : 5, hc, 0.55) : R(7, 9, 18, 4, hc, 0.55)
    case 'gorro':
      return (
        <>
          {B(4, 7, 24, 9, OL)}
          {B(5, 7, 22, 8, L.o2)}
          {R(5, 13, 22, 3, L.o1)}
          {R(15, 4, 3, 3, '#e8ebf4')}
        </>
      )
    default:
      return (
        <>
          {c.hair === 'cresta' && <>{R(14, 4, 4, 4, hc)}{R(15, 4, 1, 4, hi)}</>}
          {c.hair === 'afro' && <>{B(2, 3, 28, 14, OL)}{B(3, 4, 26, 12, hc)}{R(2, 10, 4, 12, OL)}{R(3, 10, 3, 11, hc)}{R(26, 10, 4, 12, OL)}{R(26, 10, 3, 11, hc)}{R(7, 5, 5, 1, hi)}{R(13, 4, 3, 1, hi)}{R(21, 6, 4, 1, hi)}</>}
          {c.hair === 'despeinado' && <>{R(8, 4, 3, 4, hc)}{R(13, 3, 3, 5, hc)}{R(18, 4, 3, 4, hc)}{R(22, 5, 3, 3, hc)}</>}
          {c.hair === 'coleta' && (back ? <>{R(14, 24, 4, 9, OL)}{R(15, 24, 2, 8, hc)}{R(14, 22, 4, 2, dk)}</> : side ? <>{R(2, 13, 4, 11, OL)}{R(3, 13, 2, 10, hc)}{R(5, 12, 2, 2, dk)}</> : R(24, 5, 4, 3, hc))}
          {c.hair === 'mono' && B(13, 4, 6, 4, hc)}
          {c.hair === 'rizado' && (
            <>
              {R(3, 10, 3, 6, hc)}
              {R(26, 10, 3, 6, hc)}
            </>
          )}
          {back ? (
            <>
              {B(4, 7, 24, 23, OL)}
              {B(5, 8, 22, 21, hc)}
              {R(9, 10, 6, 1, hi)}{R(7, 27, 18, 1, dk)}
            </>
          ) : (
            <>
              {B(4, 7, side ? 23 : 24, 10, OL)}
              {B(5, 8, side ? 21 : 22, 8, hc)}
              {R(8, 9, 7, 1, hi)}{R(8, 10, 3, 1, hi)}
              {side ? R(5, 14, 9, 10, hc) : (<>{R(6, 15, 20, 1, dk)}{R(9, 16, 6, 1, hc)}{R(19, 16, 5, 1, hc)}{R(5, 15, 2, 7, hc)}{R(25, 15, 2, 7, hc)}</>)}
            </>
          )}
          {c.hair === 'largo' && (back ? R(7, 27, 18, 5, hc) : R(5, 15, 3, 13, hc))}
          {c.hair === 'largo' && !side && !back && R(24, 15, 3, 13, hc)}
          {c.hair === 'melena' && (back ? <>{R(6, 27, 20, 7, hc)}{R(6, 33, 20, 1, dk)}</> : side ? R(4, 15, 6, 17, hc) : <>{R(4, 15, 4, 17, hc)}{R(24, 15, 4, 17, hc)}{R(4, 31, 4, 1, dk)}{R(24, 31, 4, 1, dk)}</>)}
          {c.hair === 'trenzas' && (side ? <>{R(4, 15, 3, 16, hc)}{[17, 21, 25, 29].map((y) => R(4, y, 3, 1, dk))}</> : <>{R(4, 15, 3, 16, hc)}{R(25, 15, 3, 16, hc)}{[17, 21, 25, 29].map((y) => <g key={y}>{R(4, y, 3, 1, dk)}{R(25, y, 3, 1, dk)}</g>)}</>)}
          {c.hair === 'raya' && !back && (side ? R(13, 9, 1, 5, dk) : <>{R(13, 9, 1, 7, dk)}{R(6, 16, 7, 2, hc)}{R(14, 16, 1, 1, hi)}</>)}
          {c.hair === 'ondulado' && !back && !side && <>{R(5, 15, 3, 3, hc)}{R(4, 18, 3, 3, hc)}{R(5, 21, 3, 3, hc)}{R(24, 15, 3, 3, hc)}{R(25, 18, 3, 3, hc)}{R(24, 21, 3, 3, hc)}{R(9, 16, 2, 1, hi)}{R(17, 16, 2, 1, hi)}</>}
          {c.hair === 'flequillo' && !back && (side ? R(15, 14, 11, 2, hc) : <>{R(6, 15, 20, 3, hc)}{R(8, 16, 4, 1, hi)}{R(6, 18, 2, 1, dk)}{R(24, 18, 2, 1, dk)}</>)}
          {c.hair === 'undercut' && !back && <>{R(5, 15, 2, 6, hc, 0.45)}{R(25, 15, 2, 6, hc, 0.45)}{R(8, 5, 16, 2, hi)}</>}
        </>
      )
  }
}

function GGear({ kind, color, view, L }: { kind?: string; color?: string; view: View; L: Look }): ReactNode {
  const g = color
  const dk = (d: string): string => darken(g ?? d, 0.7)
  const front = view === 'd'
  const side = view === 's'
  switch (kind) {
    case 'halo':
      return R(10, 3, 12, 1, g ?? '#ffd166')
    case 'corona':
      return (
        <>
          {R(9, 5, 14, 3, g ?? '#ffd166')}
          {R(9, 3, 3, 2, g ?? '#ffd166')}
          {R(15, 3, 3, 2, g ?? '#ffd166')}
          {R(20, 3, 3, 2, g ?? '#ffd166')}
        </>
      )
    case 'gorroNavidad':
      return (
        <>
          {B(6, 2, 20, 9, OL)}
          {B(7, 3, 18, 7, g ?? '#d6343b')}
          {R(24, 6, 4, 4, g ?? '#d6343b')}
          {R(5, 10, 22, 3, '#f4f1ea')}
          {R(26, 8, 4, 4, '#f4f1ea')}
        </>
      )
    case 'astas':
      return (
        <>
          {R(8, 2, 2, 7, g ?? '#8a5a3c')}
          {R(6, 3, 2, 2, g ?? '#8a5a3c')}
          {R(22, 2, 2, 7, g ?? '#8a5a3c')}
          {R(24, 3, 2, 2, g ?? '#8a5a3c')}
        </>
      )
    case 'gorra':
      return (
        <>
          {B(4, 6, side ? 22 : 24, 9, OL)}
          {B(5, 6, side ? 20 : 22, 8, g ?? '#c0392b')}
          {front && R(5, 14, 22, 1, dk('#c0392b'))}
          {side && R(24, 13, 6, 2, dk('#c0392b'))}
        </>
      )
    case 'audifonos':
      return (
        <>
          {R(5, 8, 22, 1, g ?? '#8a92aa')}
          {side ? R(12, 17, 4, 7, g ?? '#2b3150') : (<>{R(3, 17, 3, 7, g ?? '#2b3150')}{R(26, 17, 3, 7, g ?? '#2b3150')}</>)}
        </>
      )
    case 'lentes':
    case 'sol': {
      if (view === 'u') return null
      const lens = kind === 'sol' ? OL : 'rgba(255,255,255,.35)'
      return side ? (
        <>
          {R(19, 18, 6, 4, lens)}
          {R(13, 19, 6, 1, OL)}
        </>
      ) : (
        <>
          {R(9, 18, 6, 4, lens)}
          {R(17, 18, 6, 4, lens)}
          {R(15, 19, 2, 1, OL)}
        </>
      )
    }
    case 'orejas':
      return (
        <>
          {R(7, 4, 4, 5, L.hc)}
          {R(21, 4, 4, 5, L.hc)}
          {R(8, 5, 2, 3, '#ff7a9c')}
          {R(22, 5, 2, 3, '#ff7a9c')}
        </>
      )
    case 'lazo':
      return (
        <>
          {R(20, 5, 3, 4, g ?? '#ff7a9c')}
          {R(25, 5, 3, 4, g ?? '#ff7a9c')}
          {R(23, 6, 2, 2, dk('#ff7a9c'))}
        </>
      )
    case 'cinta':
      return R(5, 12, 22, 1, g ?? '#ff7a9c')
    default:
      return null
  }
}

function GHead({ view, L }: { view: View; L: Look }): ReactNode {
  const { skin, eye, c } = L
  const gear = (
    <>
      <GGear kind={c.gear} color={c.gearColor} view={view} L={L} />
      <GGear kind={c.gear2} color={c.gear2Color} view={view} L={L} />
    </>
  )
  if (view === 's')
    return (
      <g className="hd">
        {c.hair === 'largo' && R(6, 12, 12, 16, L.hc)}
        {OB(7, 9, 19, 19, skin)}
        {R(13, 20, 2, 3, darken(skin, 0.85))}
        <g className="eye av-eyes">
          {R(20, 19, 2, 3, eye)}
          {R(20, 19, 1, 1, '#fff')}
        </g>
        {R(22, 22, 2, 1, '#e8a0a8', 0.55)}
        {R(23, 24, 2, 1, OL)}
        <GHair view="s" L={L} />
        {gear}
      </g>
    )
  return (
    <g className="hd">
      {c.hair === 'largo' && view === 'd' && R(5, 12, 22, 16, L.hc)}
      {OB(6, 9, 20, 19, skin)}
      {view === 'd' && (
        <>
          <g className="eye av-eyes">{R(11, 19, 2, 3, eye)}{R(11, 19, 1, 1, '#fff')}</g>
          <g className="eye av-eyes">{R(19, 19, 2, 3, eye)}{R(19, 19, 1, 1, '#fff')}</g>
          {L.f && FEM_LASH(10, 21, 19)}
          {R(8, 22, 2, 1, '#e8a0a8', 0.55)}
          {R(22, 22, 2, 1, '#e8a0a8', 0.55)}
          {c.mouth === 'sorpresa' ? R(15, 24, 2, 2, OL) : c.mouth === 'neutral' ? R(15, 24, 2, 1, OL) : (<>{R(15, 24, 2, 1, OL)}{R(14, 23, 1, 1, OL)}{R(17, 23, 1, 1, OL)}</>)}
        </>
      )}
      <GHair view={view} L={L} />
      {gear}
    </g>
  )
}

export function GatherBody({ view, L }: { view: View; L: Look }): ReactNode {
  const side = view === 's'
  return (
    <g className={`v v-${view}`}>
      {side && <GArm x={14} side="l" L={L} dim />}
      {side ? (
        <>
          <GLeg x={13} w={5} fill={L.pants2} toe={2} side="l" L={L} />
          <GLeg x={13} w={5} fill={L.pants} toe={2} side="r" L={L} />
        </>
      ) : (
        <>
          <GLeg x={L.f ? 12 : 11} fill={L.pants} side="l" L={L} />
          <GLeg x={17} fill={L.pants} side="r" L={L} />
        </>
      )}
      {L.f ? (
        <FemTorso bands={side ? FEM_GA_SIDE : FEM_GA} fill={L.o1} id={`fg-${side ? 's' : 'f'}`}>{view === 'd' && <GOutfit L={L} />}</FemTorso>
      ) : (
        <>
          {side ? OB(12, 28, 8, 9, L.o1) : OB(11, 28, 10, 9, L.o1)}
          {view === 'd' && <GOutfit L={L} />}
        </>
      )}
      <PxSkirt L={L} y0={36} side={side} />
      {L.belt && (
        <>
          {R(side ? 12 : 11, L.beltKind === 'ancho' ? 34 : 35, side ? 8 : 10, L.beltKind === 'ancho' ? 2 : 1, L.belt)}
          {R(side ? 12 : 11, 36, side ? 8 : 10, 1, darken(L.belt, 0.7))}
          {view !== 'u' && L.beltKind !== 'fino' && R(side ? 16 : 15, L.beltKind === 'ancho' ? 34 : 35, 2, L.beltKind === 'ancho' ? 2 : 1, '#e0c878')}
        </>
      )}
      {side ? <GArm x={14} side="r" L={L} /> : (<><GArm x={L.f ? 9 : 8} side="l" L={L} /><GArm x={L.f ? 20 : 21} side="r" L={L} /></>)}
      <GHead view={view} L={L} />
    </g>
  )
}

/** Una de las tres vistas (d frente, u espalda, s perfil mirando a la derecha). */
export function PixelBody({ view, L }: { view: View; L: Look }): ReactNode {
  const side = view === 's'
  return (
    <g className={`v v-${view}`}>
      {L.c.hair === 'largo' && R(8, 14, 16, 12, L.hc)}
      {side && <Arm x={14} side="l" L={L} dim />}
      {side ? (
        <>
          <Leg x={13} w={5} fill={L.pants2} toe={2} side="l" L={L} />
          <Leg x={13} w={5} fill={L.pants} toe={2} side="r" L={L} />
        </>
      ) : (
        <>
          <Leg x={L.f ? 12 : 11} fill={L.pants} side="l" L={L} />
          <Leg x={17} fill={L.pants} side="r" L={L} />
        </>
      )}
      {L.f ? (
        <FemTorso bands={side ? FEM_PX_SIDE : FEM_PX} fill={L.o1} id={`fp-${side ? 's' : 'f'}`}>{view === 'd' && <Outfit L={L} />}</FemTorso>
      ) : (
        <>
          {side ? OB(12, 20, 8, 14, L.o1) : OB(10, 20, 12, 14, L.o1)}
          {view === 'd' && <Outfit L={L} />}
        </>
      )}
      <PxSkirt L={L} y0={33} side={side} />
      {L.belt && (<>{R(side ? 12 : 10, 31, side ? 8 : 12, L.beltKind === 'ancho' ? 3 : 2, L.belt)}{view !== 'u' && L.beltKind !== 'fino' && R(15, 31, 2, L.beltKind === 'ancho' ? 3 : 2, '#e0c878')}</>)}
      {side ? <Arm x={14} side="r" L={L} /> : (<><Arm x={L.f ? 8 : 6} side="l" L={L} /><Arm x={L.f ? 21 : 22} side="r" L={L} /></>)}
      <Head view={view} L={L} />
    </g>
  )
}
