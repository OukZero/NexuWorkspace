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

function Leg({ x, w = 4, fill, toe = 0, side }: { x: number; w?: number; fill: string; toe?: number; side: 'l' | 'r' }): ReactNode {
  return (
    <g className={`leg ${side}`}>
      {OB(x, 33, w, 13, fill)}
      {OB(x - 1, 45, w + 2 + toe, 3, '#eceff8')}
    </g>
  )
}

function Arm({ x, side, L, dim }: { x: number; side: 'l' | 'r'; L: Look; dim?: boolean }): ReactNode {
  return (
    <g className={`arm av-arm ${side}`}>
      {OB(x, 21, 4, 12, dim ? L.o2 : L.o1)}
      {R(x, 32, 4, 3, L.skin)}
      {R(x, 35, 4, 1, OL)}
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
          {L.c.outfit === 'camisa' && R(15, 22, 2, 6, '#ff7a9c')}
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

/** Una de las tres vistas (d frente, u espalda, s perfil mirando a la derecha). */
export function PixelBody({ view, L }: { view: View; L: Look }): ReactNode {
  const side = view === 's'
  return (
    <g className={`v v-${view}`}>
      {L.c.hair === 'largo' && R(8, 14, 16, 12, L.hc)}
      {side && <Arm x={14} side="l" L={L} dim />}
      {side ? (
        <>
          <Leg x={13} w={5} fill={L.pants2} toe={2} side="l" />
          <Leg x={13} w={5} fill={L.pants} toe={2} side="r" />
        </>
      ) : (
        <>
          <Leg x={11} fill={L.pants} side="l" />
          <Leg x={17} fill={L.pants} side="r" />
        </>
      )}
      {side ? OB(12, 20, 8, 14, L.o1) : OB(10, 20, 12, 14, L.o1)}
      {view === 'd' && <Outfit L={L} />}
      {side ? <Arm x={14} side="r" L={L} /> : (<><Arm x={6} side="l" L={L} /><Arm x={22} side="r" L={L} /></>)}
      <Head view={view} L={L} />
    </g>
  )
}
