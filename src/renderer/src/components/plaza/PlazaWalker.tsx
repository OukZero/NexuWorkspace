import type { ReactNode } from 'react'
import type { TeamCharacter } from '../../../../shared/types'
import { OUTFIT_COLOR, darken } from './CharStyles'
import { GatherBody, PixelBody } from './PlazaPixel'

/**
 * Personaje de la plaza: muñeco chibi de cuerpo entero dibujado por piezas (cabeza, torso, brazos, piernas)
 * en tres vistas (frente, espalda, perfil) para que el CSS anime cada pieza por separado.
 * El perfil mira a la derecha; para ir a la izquierda el contenedor se voltea con --face.
 * Lienzo 64×100, pies en y=96, cadera en y=66, hombros en y=49.
 */
const OL = '#12142a'
/** Estilos de dibujo de Apariencia: cada uno tiene su propio muñeco (el pixel art está en PlazaPixel.tsx). */
export type PlazaStyle = 'clasico' | 'chibi' | 'plano' | 'pixel' | 'kawaii' | 'gather'
const STYLES: string[] = ['clasico', 'chibi', 'plano', 'pixel', 'kawaii', 'gather']
const LINE = { stroke: OL, strokeWidth: 1.4, strokeLinejoin: 'round' as const }
const LINE_CHIBI = { stroke: OL, strokeWidth: 2, strokeLinejoin: 'round' as const }

export interface Look {
  s: PlazaStyle
  st: Record<string, string | number>
  skin: string
  hc: string
  eye: string
  o1: string
  o2: string
  pants: string
  pants2: string
  short: boolean
  shoe: string
  shoeKind: 'zapatillas' | 'botas' | 'formales'
  belt: string | null
  beltKind: 'fino' | 'ancho' | 'hebilla'
  c: TeamCharacter
  /** esqueleto femenino: hombros más estrechos, cintura marcada, cadera y brazos finos, pestañas */
  f: boolean
}

export type View = 'd' | 'u' | 's'

/** Apaga un color saturado hacia un gris (look de oficina): los colores neón de un avatar guardado quedan sobrios. */
function muted(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1]!, 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const g = ch[0]! * 0.3 + ch[1]! * 0.59 + ch[2]! * 0.11
  return '#' + ch.map((v) => Math.round(v * 0.55 + g * 0.45).toString(16).padStart(2, '0')).join('')
}

export function look(c: TeamCharacter, s: PlazaStyle): Look {
  const o1 = muted(c.outfitColor ?? OUTFIT_COLOR[c.outfit] ?? '#4f5d7a')
  // con vestido o falda las piernas van al aire (el pantalón elegido no se aplica)
  const skirted = c.outfit === 'vestido' || c.outfit === 'vestidoLargo' || c.outfit === 'falda'
  const pants = skirted ? c.skin : c.pantsColor ?? (c.outfit === 'traje' ? '#262a35' : c.outfit === 'overol' ? '#4a5a74' : '#33384a')
  const shoeKind = c.shoes ?? 'zapatillas'
  const shoe = c.shoesColor ?? (shoeKind === 'zapatillas' ? '#d9d4c9' : '#3a332e')
  const belt = c.belt && c.belt !== 'ninguno' ? (c.beltColor ?? '#2b2f3a') : null
  return { s, st: s === 'chibi' ? LINE_CHIBI : s === 'clasico' ? LINE : {}, skin: c.skin, hc: c.hairColor ?? '#2b2f4a', eye: c.eyeColor ?? '#1a1c28', o1, o2: darken(o1), pants, pants2: darken(pants, 0.8), short: !skirted && c.pants === 'corto', shoe, shoeKind, belt, beltKind: c.belt && c.belt !== 'ninguno' ? c.belt : 'fino', c, f: c.gender === 'mujer' }
}

/* ───────── piezas ───────── */

function Shoe({ x, w = 14, toe = 0, L }: { x: number; w?: number; toe?: number; L: Look }): ReactNode {
  return (
    <>
      <rect x={x} y="86" width={w + toe} height="10" rx="4.6" fill={L.shoe} {...L.st} />
      <path d={`M${x + 1.5} 93 h${w + toe - 3}`} stroke={L.shoeKind === 'zapatillas' ? '#fff' : '#c9bfb2'} strokeWidth="1.2" strokeLinecap="round" opacity=".5" />
    </>
  )
}

/** Pierna del muñeco clásico: con pantalón corto se ve la piel desde la rodilla. */
function LegRect({ x, fill, L }: { x: number; fill: string; L: Look }): ReactNode {
  return (
    <>
      {L.short && <rect x={x} y="66" width={L.f ? 8 : 9} height="22" rx="4" fill={L.skin} {...L.st} />}
      <rect x={x} y="66" width={L.f ? 8 : 9} height={L.short ? 11 : 22} rx="4" fill={fill} {...L.st} />
    </>
  )
}

/** Pierna de perfil articulada: muslo + espinilla con pivote en la rodilla (sentado, el muslo va hacia delante y la espinilla cae). */
function SideLeg({ side, fill, L }: { side: 'l' | 'r'; fill: string; L: Look }): ReactNode {
  const x = 27.5
  const thigh = <rect x={x} y="66" width="9" height="13" rx="4" fill={fill} {...L.st} />
  const shin = (
    <g className="shin" style={{ transformBox: 'view-box', transformOrigin: `${x + 4.5}px 77px` }}>
      <rect x={x} y="74" width="9" height="14" rx="4" fill={L.short ? L.skin : fill} {...L.st} />
      {!L.short && <rect x={x + 1} y="75" width="7" height="6" fill={fill} />}
      <Shoe x={26} w={12} toe={5} L={L} />
    </g>
  )
  return (
    <g className={`leg ${side}`}>
      {L.short ? <>{shin}{thigh}</> : <>{thigh}{shin}</>}
    </g>
  )
}

function Legs({ view, L }: { view: View; L: Look }): ReactNode {
  if (view === 's')
    return (
      <>
        <SideLeg side="l" fill={L.pants2} L={L} />
        <SideLeg side="r" fill={L.pants} L={L} />
      </>
    )
  return (
    <>
      <g className="leg l">
        <LegRect x={L.f ? 23 : 22} fill={L.pants} L={L} />
        <Shoe x={L.f ? 21 : 19} w={L.f ? 12 : 14} L={L} />
      </g>
      <g className="leg r">
        <LegRect x={L.f ? 33 : 33} fill={L.pants} L={L} />
        <Shoe x={L.f ? 31 : 31} w={L.f ? 12 : 14} L={L} />
      </g>
    </>
  )
}

function Arm({ x, side, L, dim }: { x: number; side: 'l' | 'r'; L: Look; dim?: boolean }): ReactNode {
  const sleeve = dim ? L.o2 : L.o1
  // brazo femenino: más fino, centrado en el mismo eje
  const aw = L.f ? 6.5 : 8
  const ox = (8 - aw) / 2
  x += ox
  return (
    <g className={`arm av-arm ${side}`}>
      <rect x={x} y="48" width={aw} height="13" rx={aw / 2} fill={sleeve} {...L.st} />
      {/* antebrazo con su propio pivote en el codo: sentado se dobla hacia el teclado o el regazo */}
      <g className="fore" style={{ transformBox: 'view-box', transformOrigin: `${x + aw / 2}px 57px` }}>
        <rect x={x} y="53" width={aw} height="14" rx={aw / 2} fill={sleeve} {...L.st} />
        <rect x={x + 1} y="54" width={aw - 2} height="8" fill={sleeve} />
        <circle cx={x + aw / 2} cy="69" r={L.f ? 3.4 : 4} fill={L.skin} {...L.st} />
      </g>
    </g>
  )
}

/** Detalle de cada prenda sobre el torso (solo vista frontal; el resto de vistas usa el color base). */
function OutfitFront({ L }: { L: Look }): ReactNode {
  const { o1, o2 } = L
  switch (L.c.outfit) {
    case 'sudadera':
      return (
        <>
          <path d="M25 43 q7 8 14 0" stroke={o2} strokeWidth="3" fill="none" strokeLinecap="round" />
          <path d="M29 50 v7 M35 50 v7" stroke="#e8ebf4" strokeWidth="1.4" strokeLinecap="round" />
          <path d="M23 60 h18 q2 0 2 3 v5 h-22 v-5 q0 -3 2 -3z" fill={o2} opacity=".35" />
        </>
      )
    case 'polera':
      return <path d="M25 44 q7 6 14 0" stroke={o2} strokeWidth="4" fill="none" strokeLinecap="round" />
    case 'camisa':
    case 'bata':
      return (
        <>
          <path d="M32 51 v17" stroke="#8a92aa" strokeWidth="1" />
          <path d="M26 43 l6 8 l6 -8 l-3 -1 l-3 4 l-3 -4z" fill="#fff" stroke={OL} strokeWidth=".9" strokeLinejoin="round" />
          {L.c.outfit === 'bata' && <path d="M36 58 h6 v6 h-6z" fill="none" stroke="#b6bdd0" strokeWidth="1" />}
          {L.c.outfit === 'camisa' && <path d="M32 52 l-2.2 3 l2.2 9 l2.2 -9z" fill="#4a5a7a" />}
        </>
      )
    case 'chaqueta':
      return (
        <>
          <path d="M27 43 l5 25 l5 -25z" fill="#e8ebf4" />
          <path d="M27 43 l5 25 M37 43 l-5 25" stroke={o2} strokeWidth="1.6" />
        </>
      )
    case 'traje':
      return (
        <>
          <path d="M27 43 l5 14 l5 -14z" fill="#fff" />
          <path d="M32 46 l-2 3 l2 11 l2 -11z" fill="#c0392b" />
          <path d="M26 43 l6 14 l-4.5 -3.5z M38 43 l-6 14 l4.5 -3.5z" fill={o2} />
        </>
      )
    case 'capucha':
      return (
        <>
          <path d="M21 44 q11 8 22 0 v5 q-11 8 -22 0z" fill={o2} stroke={OL} strokeWidth=".9" strokeLinejoin="round" />
          <path d="M29 53 v7 M35 53 v7" stroke="#e8ebf4" strokeWidth="1.4" strokeLinecap="round" />
        </>
      )
    case 'overol':
      return (
        <>
          <path d="M26 43 v11 M38 43 v11" stroke="#4a6fa5" strokeWidth="3" />
          <rect x="25" y="54" width="14" height="14" rx="2" fill="#4a6fa5" stroke={OL} strokeWidth=".9" />
          <circle cx="26" cy="55" r="1.2" fill="#ffd166" />
          <circle cx="38" cy="55" r="1.2" fill="#ffd166" />
        </>
      )
    case 'delantal':
      return (
        <>
          <path d="M26 44 l-2 8 M38 44 l2 8" stroke="#e8ebf4" strokeWidth="2" strokeLinecap="round" />
          <rect x="24" y="52" width="16" height="16" rx="3" fill="#e8ebf4" stroke={OL} strokeWidth=".9" />
        </>
      )
    case 'bufanda':
      return (
        <>
          <rect x="20" y="42" width="24" height="6" rx="3" fill="#7a4a4a" {...L.st} />
          <rect x="37" y="46" width="6" height="14" rx="2" fill="#5e3838" {...L.st} />
        </>
      )
    // prendas de mujer y otras que antes no se dibujaban en la plaza (solo en la ficha del editor)
    case 'blusa':
      return (
        <>
          <path d="M26 43 l6 9 l6 -9 l-3 -1 l-3 4 l-3 -4z" fill="#fff" stroke={OL} strokeWidth=".9" strokeLinejoin="round" />
          <path d="M32 52 v16" stroke={o2} strokeWidth="1.2" />
          <circle cx="32" cy="56" r=".9" fill="#fff" /><circle cx="32" cy="61" r=".9" fill="#fff" />
        </>
      )
    case 'top':
      return (
        <>
          <path d="M22 43 v-3 M42 43 v-3" stroke={o2} strokeWidth="2" />
          <path d="M21 58 h22 v12 h-22z" fill={L.skin} />
          <path d="M22 58 q10 4 20 0" stroke={OL} strokeWidth=".9" fill="none" />
          <path d="M24 45 q8 5 16 0" stroke="#fff" strokeWidth="1.6" fill="none" opacity=".7" />
        </>
      )
    case 'vestido':
      return (
        <>
          <path d="M25 44 q7 6 14 0" stroke={o2} strokeWidth="3" fill="none" strokeLinecap="round" />
          <path d="M20 57 h24" stroke={o2} strokeWidth="2.6" />
          <path d="M26 59 l-3 12 M32 59 v12 M38 59 l3 12" stroke="#000" strokeOpacity=".14" strokeWidth="1.4" />
        </>
      )
    case 'vestidoLargo':
      return (
        <>
          <path d="M24 44 q8 8 16 0" stroke={o2} strokeWidth="3.2" fill="none" strokeLinecap="round" />
          <path d="M22 58 h20" stroke={o2} strokeWidth="2.2" />
          <path d="M26 60 l-2 12 M32 60 v13 M38 60 l2 12" stroke="#000" strokeOpacity=".18" strokeWidth="1.4" />
          <path d="M26 46 l3 10 M38 46 l-3 10" stroke="#fff" strokeOpacity=".25" strokeWidth="1.2" />
        </>
      )
    case 'falda':
      return (
        <>
          <path d="M20 43 h24 v14 h-24z" fill="#fff" />
          <path d="M26 43 l6 8 l6 -8" stroke={OL} strokeWidth=".9" fill="none" strokeLinejoin="round" />
          <path d="M32 51 v6" stroke="#8a92aa" strokeWidth="1" />
          <path d="M20 57 h24 v2 h-24z" fill={o2} />
          <path d="M24 60 v11 M28 60 v11 M32 60 v12 M36 60 v11 M40 60 v11" stroke="#000" strokeOpacity=".16" strokeWidth="1.2" />
        </>
      )
    case 'kimono':
      return (
        <>
          <path d="M26 43 l12 16 M38 43 l-12 16" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
          <rect x="21" y="58" width="22" height="6" rx="1.5" fill="#ffd166" stroke={OL} strokeWidth=".8" />
        </>
      )
    case 'hawaiana':
      return (
        <>
          <path d="M25 43 l7 8 l7 -8" stroke="#fff" strokeWidth="2" fill="none" strokeLinejoin="round" />
          <g fill="#ffd166"><circle cx="26" cy="54" r="1.8" /><circle cx="37" cy="58" r="1.8" /><circle cx="29" cy="64" r="1.8" /></g>
          <g fill="#ff7a9c"><circle cx="38" cy="50" r="1.5" /><circle cx="24" cy="61" r="1.5" /><circle cx="34" cy="66" r="1.5" /></g>
        </>
      )
    case 'armadura':
      return (
        <>
          <path d="M22 44 h20 v10 q-10 5 -20 0z" fill="#9aa3b8" stroke={OL} strokeWidth=".9" strokeLinejoin="round" />
          <path d="M32 44 v14 M22 58 h20" stroke="#5d6577" strokeWidth="1.2" />
          <circle cx="32" cy="50" r="1.6" fill="#ffd166" />
        </>
      )
    case 'camiseta':
      return <path d="M26 43 q6 7 12 0" stroke={o2} strokeWidth="2.6" fill="none" strokeLinecap="round" />
    case 'rayas':
      return <path d="M21 50 h22 M21 56 h22 M21 62 h22" stroke="#5b73f0" strokeWidth="2.4" />
    case 'jersey':
      return (
        <>
          <path d="M25 43 q7 6 14 0" stroke="#f4f1ea" strokeWidth="3.5" fill="none" strokeLinecap="round" />
          <rect x="20" y="62" width="24" height="5" rx="2" fill="#f4f1ea" />
          <path d="M32 47 l-4 6 h8z M32 51 l-5 7 h10z" fill="#2a9d5c" stroke={OL} strokeWidth=".7" strokeLinejoin="round" />
          <circle cx="32" cy="46.5" r="1" fill="#ffd166" />
          <g fill="#f4f1ea"><circle cx="24" cy="51" r="1" /><circle cx="40" cy="54" r="1" /><circle cx="23" cy="57" r="1" /><circle cx="41" cy="48" r="1" /></g>
        </>
      )
    case 'santa':
      return (
        <>
          <path d="M25 43 q7 6 14 0" stroke="#f4f1ea" strokeWidth="4" fill="none" strokeLinecap="round" />
          <rect x="30" y="46" width="4" height="22" rx="1.5" fill="#f4f1ea" />
          <rect x="20" y="55" width="24" height="5" fill="#1d1d28" />
          <rect x="28.5" y="54" width="7" height="7" rx="1" fill="#ffd166" stroke={OL} strokeWidth=".7" />
        </>
      )
    default:
      return null
  }
}

/** Prendas de una pieza (vestido/falda): largo del bajo y arranque; el resto de prendas no llevan falda. */
const SKIRTS: Record<string, { top: number; hem: number }> = {
  vestido: { top: 60, hem: 79 },
  vestidoLargo: { top: 60, hem: 91 },
  falda: { top: 57, hem: 76 }
}

/** Falda acampanada que cubre las piernas: sin ella el vestido parecía solo una camiseta larga. */
function Skirt({ view, L }: { view: View; L: Look }): ReactNode {
  const sk = SKIRTS[L.c.outfit]
  if (!sk) return null
  const d = sk.hem - sk.top
  const t = view === 's' ? 7 : 10 // semiancho en la cintura
  const h = view === 's' ? 10 : 16 // semiancho en el bajo
  const long = L.c.outfit === 'vestidoLargo'
  const path = `M${32 - t} ${sk.top} h${2 * t} q${(h - t) * 0.5 + 2} ${d / 2} ${h - t} ${d} q-${h} 3 -${2 * h} 0 q${(h - t) * 0.5 - 2} -${d / 2} ${h - t} -${d}z`
  return (
    <g>
      <path d={path} fill={L.o1} {...L.st} />
      {view !== 's' && <path d={`M${32 - h * 0.55} ${sk.top + 3} l-${h * 0.2} ${d - 4} M32 ${sk.top + 3} v${d - 2} M${32 + h * 0.55} ${sk.top + 3} l${h * 0.2} ${d - 4}`} stroke="#000" strokeOpacity=".14" strokeWidth="1.3" fill="none" />}
      <path d={`M${32 - h + 1} ${sk.hem - 1} q${h - 1} 4 ${2 * h - 2} 0`} stroke={L.o2} strokeWidth={long ? 2 : 1.6} fill="none" strokeLinecap="round" />
    </g>
  )
}

function Torso({ view, L }: { view: View; L: Look }): ReactNode {
  const w = view === 's' ? 16 : 26
  const x = 32 - w / 2
  const hooded = L.c.outfit === 'sudadera' || L.c.outfit === 'capucha'
  // silueta de mujer: hombros estrechos, cintura marcada y cadera ancha (reloj de arena)
  const fd = L.f
    ? L.s === 'kawaii'
      ? view === 's' ? 'M25 73 q-1 -9 3 -15 q-4 -14 5 -15 q9 1 6 14 q4 6 3 16z' : 'M20 73 q-1 -10 5 -16 q-5 -13 7 -14 q12 1 7 14 q6 6 5 16z'
      : view === 's' ? 'M26 43 h12 q3 0 3 4 q0 5 -2 9 q2 5 1 12 h-16 q-1 -7 1 -12 q-2 -4 -2 -9 q0 -4 3 -4z' : 'M24 43 h16 q4 0 4 4 q0 6 -3 9 q-1 2 0 4 q3 3 4 8 h-26 q1 -4 4 -8 q1 -2 0 -4 q-3 -3 -3 -9 q0 -4 4 -4z'
    : null
  return (
    <g>
      {fd ? (
        <path d={fd} fill={L.o1} {...(L.s === 'kawaii' ? {} : L.st)} />
      ) : L.s === 'kawaii' ? (
        <path d={view === 's' ? 'M24 73 q-2 -29 8 -30 q10 1 8 30z' : 'M20 73 q-3 -29 12 -30 q15 1 12 30z'} fill={L.o1} />
      ) : (
        <rect x={x} y="43" width={w} height="25" rx="8" fill={L.o1} {...L.st} />
      )}
      {fd && (
        <clipPath id={`fT-${view}-${L.s}`}>
          <path d={fd} />
        </clipPath>
      )}
      <g clipPath={fd ? `url(#fT-${view}-${L.s})` : undefined}>
      <rect x={x + 1} y="58" width={w - 2} height="9" rx="4" fill="#000" opacity=".1" />
      {L.s === 'plano' && view !== 's' && <path d="M32 43 h5 q8 0 8 8 v10 q0 7 -8 7 h-5z" fill="#000" opacity=".14" />}
      {view === 'd' && <OutfitFront L={L} />}
      {L.belt && (
        <>
          <rect x={x + 0.5} y={L.beltKind === 'ancho' ? 61.5 : 63} width={w - 1} height={L.beltKind === 'ancho' ? 5 : 2.6} fill={L.belt} />
          {view === 'd' && L.beltKind !== 'fino' && <rect x="29.5" y={L.beltKind === 'ancho' ? 61.8 : 62.6} width="5" height={L.beltKind === 'ancho' ? 4.4 : 3.4} rx="1" fill="#d9c27a" stroke={OL} strokeWidth=".7" />}
        </>
      )}
      </g>
      {view === 'u' && hooded && <path d="M22 44 q10 9 20 0 v6 q-10 8 -20 0z" fill={L.o2} stroke={OL} strokeWidth=".9" strokeLinejoin="round" />}
      {view === 's' && hooded && <path d="M26 44 q4 9 9 4 v4 q-5 7 -9 0z" fill={L.o2} />}
    </g>
  )
}

/* ───────── pelo ───────── */

/** Mechón que cae por detrás de los hombros (va antes del torso). */
function HairBack({ view, L }: { view: View; L: Look }): ReactNode {
  if (L.c.hair !== 'largo') return null
  const d = view === 's' ? 'M14 26 q-3 26 3 34 h18 q4 -10 -2 -34z' : 'M12 26 q-3 26 3 34 h34 q6 -8 3 -34z'
  return <path d={d} fill={L.hc} {...L.st} />
}

/** Peinado visto de frente (flequillo sobre la cara) o de espaldas (cubre toda la cabeza). */
function Hair({ view, L }: { view: 'd' | 'u'; L: Look }): ReactNode {
  const { hc, c } = L
  const fringe = <path d="M13.5 27 q-1.5 -19 18.5 -19 q20 0 18.5 19 q-3 -9 -11 -11 q-8 3.5 -15 1.5 q-8 1 -11 9.5z" fill={hc} {...L.st} />
  const full = <ellipse cx="32" cy="27" rx="19" ry="18" fill={hc} {...L.st} />
  const cover = view === 'u' ? full : fringe
  const shine = view === 'u' ? null : <path d="M22 14 q8 -5 17 -2" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" fill="none" opacity=".22" />
  switch (c.hair) {
    case 'afro':
      return <>{[[14, 22], [18, 12], [27, 7], [37, 7], [46, 12], [50, 22], [32, 5]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="8" fill={hc} {...L.st} />)}{cover}{shine}</>
    case 'melena':
      return <>{cover}{shine}<path d="M13 24 q-3 18 2 30 h5 q-4 -14 -2 -30z M51 24 q3 18 -2 30 h-5 q4 -14 2 -30z" fill={hc} {...L.st} /></>
    case 'coleta':
      return <>{cover}{shine}<path d="M46 20 q12 4 8 22 q-5 -8 -10 -10z" fill={hc} {...L.st} /></>
    case 'trenzas':
      return <>{cover}{shine}<path d="M14 26 q-4 14 0 28 q4 -12 4 -28z M50 26 q4 14 0 28 q-4 -12 -4 -28z" fill={hc} {...L.st} /></>
    case 'undercut':
      return view === 'u' ? <ellipse cx="32" cy="26" rx="19" ry="17" fill={hc} {...L.st} /> : <><path d="M14 24 q-1 -16 18 -16 q19 0 18 16 q-4 -6 -9 -6 h-18 q-5 0 -9 6z" fill={hc} opacity=".5" /><path d="M18 14 q14 -10 30 -2 q-2 6 -10 6 h-14z" fill={hc} {...L.st} />{shine}</>
    case 'despeinado':
      return <>{cover}{shine}<path d="M18 13 l-3 -8 l8 5 l3 -8 l5 8 l6 -7 l2 8 l8 -3 l-4 8z" fill={hc} {...L.st} /></>
    case 'raya':
    case 'ondulado':
    case 'flequillo':
      return <>{cover}{shine}</>
    case 'calvo':
      return null
    case 'rapado':
      return view === 'u' ? <ellipse cx="32" cy="27" rx="19" ry="18" fill={hc} opacity=".6" /> : <path d="M13.5 27 q-1.5 -19 18.5 -19 q20 0 18.5 19 q-4 -9 -9 -11 q-9 3 -19 0 q-6 3 -9 11z" fill={hc} opacity=".55" />
    case 'rizado':
      return (
        <>
          {[[17, 15], [25, 10], [32, 8], [39, 10], [47, 15], [13, 24], [51, 24]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="6.5" fill={hc} {...L.st} />
          ))}
          {cover}
        </>
      )
    case 'mono':
      return (
        <>
          <circle cx="32" cy="5" r="6" fill={hc} {...L.st} />
          {cover}
        </>
      )
    case 'cresta':
      return (
        <>
          <path d="M26 15 l2 -12 l4 6 l4 -6 l2 12z" fill={hc} {...L.st} />
          {view === 'u' ? <ellipse cx="32" cy="27" rx="19" ry="18" fill={hc} opacity=".55" /> : <path d="M13.5 27 q-1.5 -19 18.5 -19 q20 0 18.5 19 q-4 -9 -9 -11 q-9 3 -19 0 q-6 3 -9 11z" fill={hc} opacity=".5" />}
        </>
      )
    case 'gorro':
      return (
        <>
          <path d="M13 24 q0 -18 19 -18 q19 0 19 18z" fill={L.o2} {...L.st} />
          <rect x="12" y="22" width="40" height="7" rx="3.5" fill={L.o1} {...L.st} />
          <circle cx="32" cy="5" r="4" fill="#e8ebf4" {...L.st} />
        </>
      )
    default:
      return cover
  }
}

function HairSide({ L }: { L: Look }): ReactNode {
  const { hc, c } = L
  const cap = <path d="M15 28 q-2 -20 18 -20 q16 0 17 16 q-7 -7 -14 -6 q-8 2 -9 12 q-1 6 -4 8 q-6 -2 -8 -10z" fill={hc} {...L.st} />
  switch (c.hair) {
    case 'afro':
      return <>{[[18, 18], [24, 9], [34, 7], [44, 12], [14, 26]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="8" fill={hc} {...L.st} />)}{cap}</>
    case 'melena':
    case 'trenzas':
      return <>{cap}<path d="M16 26 q-4 18 2 30 h8 q-4 -14 -2 -30z" fill={hc} {...L.st} /></>
    case 'coleta':
      return <>{cap}<path d="M16 24 q-10 6 -6 20 q6 -8 8 -14z" fill={hc} {...L.st} /></>
    case 'despeinado':
      return <>{cap}<path d="M20 12 l-2 -8 l7 5 l4 -7 l3 8 l7 -5 l-2 9z" fill={hc} {...L.st} /></>
    case 'calvo':
      return null
    case 'rapado':
      return <path d="M15 28 q-2 -20 18 -20 q16 0 17 16 q-6 -6 -12 -6 q-9 1 -12 10z" fill={hc} opacity=".55" />
    case 'rizado':
      return (
        <>
          {[[20, 14], [28, 9], [36, 9], [44, 13], [15, 24]].map(([x, y]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r="6.5" fill={hc} {...L.st} />
          ))}
          {cap}
        </>
      )
    case 'mono':
      return (
        <>
          <circle cx="24" cy="7" r="6" fill={hc} {...L.st} />
          {cap}
        </>
      )
    case 'cresta':
      return <path d="M24 13 l2 -11 l4 6 l4 -6 l2 11z" fill={hc} {...L.st} />
    case 'gorro':
      return (
        <>
          <path d="M14 24 q0 -18 19 -18 q17 0 17 18z" fill={L.o2} {...L.st} />
          <rect x="13" y="22" width="38" height="7" rx="3.5" fill={L.o1} {...L.st} />
          <circle cx="26" cy="5" r="4" fill="#e8ebf4" {...L.st} />
        </>
      )
    default:
      return cap
  }
}

/* ───────── accesorios ───────── */

function Gear({ kind, color, view, L }: { kind: string | undefined; color?: string; view: View; L: Look }): ReactNode {
  switch (kind) {
    case 'halo':
      return <ellipse cx="32" cy="3.5" rx="11" ry="3" fill="none" stroke={color ?? '#ffd166'} strokeWidth="2.2" />
    case 'gorroNavidad': {
      const g = color ?? '#d6343b'
      return (
        <>
          <path d="M15 22 Q14 5 31 5 Q44 5 49 17 L51 22z" fill={g} {...L.st} />
          <rect x="12.5" y="19.5" width="39" height="6.5" rx="3.2" fill="#f4f1ea" {...L.st} />
          <circle cx="50" cy="19" r="4.2" fill="#f4f1ea" {...L.st} />
        </>
      )
    }
    case 'astas': {
      const g = color ?? '#8a5a3c'
      return (
        <g fill="none" stroke={g} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12 q-4 -6 -2 -12 M19 6 q-4 -1 -6 -4" />
          <path d="M44 12 q4 -6 2 -12 M45 6 q4 -1 6 -4" />
        </g>
      )
    }
    case 'corona':
      return <path d="M22 12 l2 -9 l4.5 4.5 l3.5 -7 l3.5 7 l4.5 -4.5 l2 9z" fill={color ?? '#ffd166'} {...L.st} />
    case 'gorra': {
      const g = color ?? '#c0392b'
      return (
        <>
          <path d="M13.5 22 q0 -16 18.5 -16 q18.5 0 18.5 16z" fill={g} {...L.st} />
          {view === 's' ? <path d="M40 20 h17 q2 0 1 3 h-18z" fill={darken(g)} {...L.st} /> : view === 'd' ? <ellipse cx="32" cy="22.5" rx="16" ry="3" fill={darken(g)} {...L.st} /> : null}
        </>
      )
    }
    case 'audifonos':
      return (
        <>
          <path d="M14 28 q0 -22 18 -22 q18 0 18 22" stroke={OL} strokeWidth="3.6" fill="none" />
          <path d="M14 28 q0 -22 18 -22 q18 0 18 22" stroke={color ?? '#8a92aa'} strokeWidth="1.8" fill="none" />
          {view === 's' ? <circle cx="29" cy="29" r="4.8" fill={color ?? '#2b3150'} {...L.st} /> : (<><circle cx="13.5" cy="29" r="4.6" fill={color ?? '#2b3150'} {...L.st} /><circle cx="50.5" cy="29" r="4.6" fill={color ?? '#2b3150'} {...L.st} /></>)}
        </>
      )
    case 'lentes':
      if (view === 'u') return null
      return view === 's' ? (
        <>
          <circle cx="41" cy="29" r="5" fill="rgba(255,255,255,.2)" stroke={OL} strokeWidth="1.4" />
          <path d="M36 28 l-8 -1" stroke={OL} strokeWidth="1.4" />
        </>
      ) : (
        <>
          <circle cx="25.5" cy="29" r="5.2" fill="rgba(255,255,255,.2)" stroke={OL} strokeWidth="1.4" />
          <circle cx="38.5" cy="29" r="5.2" fill="rgba(255,255,255,.2)" stroke={OL} strokeWidth="1.4" />
          <path d="M30.7 28.5 h2.6" stroke={OL} strokeWidth="1.4" />
        </>
      )
    case 'sol':
      if (view === 'u') return null
      return view === 's' ? (
        <>
          <rect x="35.5" y="25" width="13" height="8" rx="3" fill={OL} />
          <path d="M36 27 l-8 -1" stroke={OL} strokeWidth="1.6" />
        </>
      ) : (
        <>
          <rect x="19" y="25" width="12.5" height="8" rx="3" fill={OL} />
          <rect x="32.5" y="25" width="12.5" height="8" rx="3" fill={OL} />
          <path d="M31 27 h2" stroke={OL} strokeWidth="1.6" />
        </>
      )
    case 'orejas':
      return (
        <>
          <path d="M16 17 l-1 -14 l11 7z M48 17 l1 -14 l-11 7z" fill={L.hc} {...L.st} />
          <path d="M17 13 l-.5 -6 l5 3z M47 13 l.5 -6 l-5 3z" fill="#ff7a9c" />
        </>
      )
    case 'lazo':
      return (
        <>
          <path d="M44 13 l9 -6 v12z M44 13 l-3 -6 v12z" fill={color ?? '#ff7a9c'} {...L.st} />
          <circle cx="44" cy="13" r="2.6" fill={darken(color ?? '#ff7a9c')} {...L.st} />
        </>
      )
    case 'cinta':
      return <path d="M13.5 21 q18.5 -9 37 0 v4 q-18.5 -9 -37 0z" fill={color ?? '#ff7a9c'} {...L.st} />
    default:
      return null
  }
}

/* ───────── cabeza ───────── */

function Face({ L }: { L: Look }): ReactNode {
  const m = L.c.mouth
  if (L.s === 'chibi' || L.s === 'kawaii' || L.s === 'plano') return <FaceStyled L={L} />
  return (
    <>
      <g className="eye av-eyes">
        <ellipse cx="25.5" cy="29" rx="2.7" ry="3.7" fill={L.eye} />
        <circle cx="26.4" cy="27.6" r="1" fill="#fff" />
      </g>
      <g className="eye av-eyes">
        <ellipse cx="38.5" cy="29" rx="2.7" ry="3.7" fill={L.eye} />
        <circle cx="39.4" cy="27.6" r="1" fill="#fff" />
      </g>
      {L.f && <path d="M22.2 26.6 l-2 -1.6 M41.8 26.6 l2 -1.6 M22.6 28.6 l-2.4 -0.4 M41.4 28.6 l2.4 -0.4" stroke={OL} strokeWidth="1.1" strokeLinecap="round" />}
      <circle cx="20.5" cy="35" r="2.8" fill="#ff7a9c" opacity=".35" />
      <circle cx="43.5" cy="35" r="2.8" fill="#ff7a9c" opacity=".35" />
      {m === 'neutral' ? (
        <path d="M29 37.5 h6" stroke={OL} strokeWidth="1.5" strokeLinecap="round" />
      ) : m === 'sorpresa' ? (
        <ellipse cx="32" cy="38" rx="2" ry="2.6" fill={OL} />
      ) : m === 'grande' ? (
        <path d="M27.5 36 q4.5 6.5 9 0z" fill={OL} stroke={OL} strokeWidth="1.2" strokeLinejoin="round" />
      ) : (
        <path d="M28.5 36.8 q3.5 3.4 7 0" stroke={OL} strokeWidth="1.5" strokeLinecap="round" fill="none" />
      )}
    </>
  )
}

/** Ojos y boca propios de chibi (ojos grandes con brillo), plano (círculos lisos) y kawaii (óvalos con dos brillos y mejillas grandes). */
function FaceStyled({ L }: { L: Look }): ReactNode {
  const m = L.c.mouth
  const k = L.s === 'kawaii'
  const ex = k ? 7.3 : 6.5
  const eyes = (cx: number): ReactNode => (
    <g className="eye av-eyes">
      {L.s === 'chibi' && (
        <>
          <ellipse cx={cx} cy="29" rx="4.2" ry="5" fill="#fff" stroke={OL} strokeWidth="1.3" />
          <circle cx={cx + 0.4} cy="30" r="3.2" fill={L.eye} />
          <circle cx={cx + 0.4} cy="30" r="1.6" fill="#0b0c14" />
          <circle cx={cx + 1.6} cy="28.4" r="1.2" fill="#fff" />
        </>
      )}
      {L.s === 'plano' && (
        <>
          <circle cx={cx} cy="29" r="2.8" fill={L.eye} />
          <circle cx={cx + 0.9} cy="28" r="0.9" fill="#fff" />
        </>
      )}
      {k && (
        <>
          <ellipse cx={cx} cy="30" rx="2.6" ry="3.4" fill={L.eye} />
          <circle cx={cx + 0.9} cy="28.6" r="1.1" fill="#fff" />
          <circle cx={cx - 0.9} cy="31.4" r="0.6" fill="#fff" />
        </>
      )}
    </g>
  )
  const mc = '#1a1c28'
  return (
    <>
      {eyes(32 - ex)}
      {eyes(32 + ex)}
      {L.f && <path d={`M${32 - ex - 3.2} 27 l-2 -1.8 M${32 + ex + 3.2} 27 l2 -1.8`} stroke={OL} strokeWidth="1.1" strokeLinecap="round" />}
      <ellipse cx={k ? 19.5 : 20.5} cy="35.5" rx={k ? 4 : 2.8} ry={k ? 2.5 : 2} fill="#ff7a9c" opacity={k ? 0.5 : 0.32} />
      <ellipse cx={k ? 44.5 : 43.5} cy="35.5" rx={k ? 4 : 2.8} ry={k ? 2.5 : 2} fill="#ff7a9c" opacity={k ? 0.5 : 0.32} />
      {m === 'neutral' ? (
        <path d="M29.5 38 h5" stroke={mc} strokeWidth="1.4" strokeLinecap="round" />
      ) : m === 'sorpresa' ? (
        <ellipse cx="32" cy="38.4" rx="1.8" ry="2.3" fill="#7a2a3a" />
      ) : m === 'grande' ? (
        <path d="M28 36.4 q4 6 8 0z" fill="#7a2a3a" stroke="#7a2a3a" strokeWidth="1" strokeLinejoin="round" />
      ) : k ? (
        <path d="M29.2 37.4 q1.4 2 2.8 0 q1.4 2 2.8 0" stroke={mc} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      ) : (
        <path d="M28.5 36.8 q3.5 3.4 7 0" stroke={mc} strokeWidth="1.5" strokeLinecap="round" fill="none" />
      )}
    </>
  )
}

function Head({ view, L }: { view: View; L: Look }): ReactNode {
  const { c, skin } = L
  const g = (
    <>
      <Gear kind={c.gear} color={c.gearColor} view={view} L={L} />
      <Gear kind={c.gear2} color={c.gear2Color} view={view} L={L} />
    </>
  )
  if (view === 's')
    return (
      <g className="hd">
        <circle cx="50" cy="32" r="2.2" fill={skin} {...L.st} />
        <ellipse cx="33" cy="27" rx="17.5" ry="18" fill={skin} {...L.st} />
        <ellipse cx="33" cy="42" rx="12" ry="3" fill="#000" opacity=".07" />
        <HairSide L={L} />
        <circle cx="28" cy="29" r="3.4" fill={skin} {...L.st} />
        <g className="eye av-eyes">
          <ellipse cx="41" cy="29" rx="2.5" ry="3.7" fill={L.eye} />
          <circle cx="41.8" cy="27.6" r="1" fill="#fff" />
        </g>
        <circle cx="44" cy="35" r="2.6" fill="#ff7a9c" opacity=".35" />
        <path d="M43 37.5 q2.5 2 5 .5" stroke={OL} strokeWidth="1.5" strokeLinecap="round" fill="none" />
        {g}
      </g>
    )
  return (
    <g className="hd">
      <circle cx="13" cy="29" r="3.6" fill={skin} {...L.st} />
      <circle cx="51" cy="29" r="3.6" fill={skin} {...L.st} />
      <ellipse cx="32" cy="27" rx="19" ry="18" fill={skin} {...L.st} />
      <ellipse cx="32" cy="42" rx="13" ry="3" fill="#000" opacity=".07" />
      {view === 'd' && <Face L={L} />}
      <Hair view={view} L={L} />
      {g}
    </g>
  )
}

/* ───────── ensamblaje ───────── */

/** Cabeza más grande en chibi y kawaii (escala desde la barbilla). */
const HEAD_SCALE: Record<PlazaStyle, string | undefined> = {
  clasico: undefined,
  plano: undefined,
  pixel: undefined,
  gather: undefined,
  chibi: 'translate(32 44) scale(1.1) translate(-32 -44)',
  kawaii: 'translate(32 44) scale(1.18) translate(-32 -44)'
}

function ViewBody({ view, L }: { view: View; L: Look }): ReactNode {
  return (
    <g className={`v v-${view}`}>
      <HairBack view={view} L={L} />
      {view === 's' && <Arm x={28} side="l" L={L} dim />}
      {L.s === 'kawaii' ? <g transform="translate(0 96) scale(1 .78) translate(0 -96)"><Legs view={view} L={L} /></g> : <Legs view={view} L={L} />}
      <Torso view={view} L={L} />
      <Skirt view={view} L={L} />
      {view === 's' ? <Arm x={28} side="r" L={L} /> : (
        <>
          <Arm x={L.f ? 15.5 : 13.5} side="l" L={L} />
          <Arm x={L.f ? 40.5 : 42.5} side="r" L={L} />
        </>
      )}
      <g transform={HEAD_SCALE[L.s]}>
        <Head view={view} L={L} />
      </g>
    </g>
  )
}

/** Cuál de las tres vistas se ve lo decide el CSS con `data-dir` del contenedor (d = frente, u = espalda, s = perfil). */
export function PlazaWalker({ c, style }: { c: TeamCharacter; style?: string }): ReactNode {
  const st = (STYLES.includes(style ?? '') ? style : 'clasico') as PlazaStyle
  const L = look(c, st)
  const Body = st === 'gather' ? GatherBody : st === 'pixel' ? PixelBody : ViewBody
  return (
    <div className="walker">
      <div className="walker-top">
        <svg viewBox="0 0 64 100" shapeRendering={st === 'pixel' || st === 'gather' ? 'crispEdges' : undefined} role="img" aria-label={`Personaje ${c.name}`}>
          <Body view="d" L={L} />
          <Body view="u" L={L} />
          <Body view="s" L={L} />
        </svg>
      </div>
    </div>
  )
}

/** Muñeco de frente para el equipo y el acompañante: respira, parpadea y teclea con las clases av-* de equipo.css. */
/** El sprite gather de la plaza, de frente y quieto: es lo que se ve en las vistas previas de Apariencia y Equipo. */
export function GatherFigure({ c, size = 150, live }: { c: TeamCharacter; size?: number; live?: 'idle' | 'work' | 'type' }): ReactNode {
  const h = size * 1.13
  return (
    <svg className={`av cf ${live ? `av-${live}` : ''}`} width={h * 0.64} height={h} viewBox="0 0 64 100" overflow="visible" shapeRendering="crispEdges" role="img" aria-label={`Personaje ${c.name}`}>
      <g className="av-body">
        <GatherBody view="d" L={look(c, 'gather')} />
      </g>
    </svg>
  )
}

export function CharFigure({ c, size = 150, live }: { c: TeamCharacter; size?: number; live?: 'idle' | 'work' | 'type' }): ReactNode {
  const h = size * 1.13
  return (
    <svg className={`av cf ${live ? `av-${live}` : ''}`} width={h * 0.64} height={h} viewBox="0 0 64 100" overflow="visible" role="img" aria-label={`Personaje ${c.name}`}>
      <g className="av-body">
        <ViewBody view="d" L={look(c, 'clasico')} />
      </g>
    </svg>
  )
}
