import type { ReactNode } from 'react'

/**
 * Mascotas de la plaza en SVG, mirando a la derecha (el volteo lo hace el CSS con `data-face`).
 * Hay una base de cuadrúpedo y otra de ave y de tortuga; cada animal cambia color, orejas y cola.
 * Las poses (andar, sentarse, dormir, comer) no se pintan aquí: el bucle de la plaza pone `data-st` / `data-walk`
 * en el contenedor y `extra.css` mueve las piezas (`.pet-leg`, `.pet-head`, `.pet-tail`…), así no se re-renderiza por fotograma.
 */
const OL = '#12142a'
const LN = { stroke: OL, strokeWidth: 1.4, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const }

interface Quad {
  fur: string
  belly: string
  dark: string
  ear: 'point' | 'floppy' | 'long' | 'round'
  tail: 'long' | 'short' | 'puff' | 'bushy' | 'thin' | 'dragon'
  fat?: boolean
  spikes?: boolean
}

const QUADS: Record<string, Quad> = {
  '🐱': { fur: '#e8a05a', belly: '#fff0dc', dark: '#c07a35', ear: 'point', tail: 'long' },
  '🐶': { fur: '#cf9f6c', belly: '#f7e4cb', dark: '#8a5a3a', ear: 'floppy', tail: 'short' },
  '🐰': { fur: '#f3efec', belly: '#ffffff', dark: '#e8b4c0', ear: 'long', tail: 'puff' },
  '🦊': { fur: '#e5702a', belly: '#fff4e6', dark: '#4a2a1a', ear: 'point', tail: 'bushy' },
  '🐹': { fur: '#ebc791', belly: '#fff3de', dark: '#c99b5c', ear: 'round', tail: 'puff', fat: true },
  '🐭': { fur: '#b9bdca', belly: '#e6e8ef', dark: '#f1a9b8', ear: 'round', tail: 'thin' },
  '🐲': { fur: '#3fae6a', belly: '#d7f2b8', dark: '#e0a526', ear: 'point', tail: 'dragon', spikes: true }
}

function Eyes({ x, y }: { x: number; y: number }): ReactNode {
  return (
    <>
      <circle className="pet-eye" cx={x} cy={y} r="1.4" fill={OL} />
      <path className="pet-eye-z" d={`M${x - 1.8} ${y} q1.8 1.8 3.6 0`} fill="none" {...LN} />
    </>
  )
}

function Tail({ q }: { q: Quad }): ReactNode {
  switch (q.tail) {
    case 'long':
      return <path d="M10 25 Q0 24 3 12" fill="none" stroke={OL} strokeWidth="4.6" strokeLinecap="round" />
    case 'short':
      return <path d="M10 23 Q6 19 7 15" fill="none" stroke={OL} strokeWidth="4.6" strokeLinecap="round" />
    case 'thin':
      return <path d="M9 28 Q1 28 3 36" fill="none" stroke={q.dark} strokeWidth="1.8" strokeLinecap="round" />
    case 'puff':
      return <circle cx="9.5" cy="25.5" r="3.6" fill="#fff" {...LN} />
    case 'bushy':
      return (
        <>
          <path d="M11 26 Q-2 24 3 11 Q10 14 13 22Z" fill={q.fur} {...LN} />
          <path d="M3 11 Q-1 14 0.5 18 Q4 17 6 13Z" fill="#fff" {...LN} />
        </>
      )
    case 'dragon':
      return <path d="M11 26 Q0 25 2 14 L6.5 19 Q8 23 12 23Z" fill={q.fur} {...LN} />
  }
}

function TailFill({ q }: { q: Quad }): ReactNode {
  // las colas de trazo (gato, perro) llevan el pelaje encima del contorno
  if (q.tail === 'long') return <path d="M10 25 Q0 24 3 12" fill="none" stroke={q.fur} strokeWidth="2.6" strokeLinecap="round" />
  if (q.tail === 'short') return <path d="M10 23 Q6 19 7 15" fill="none" stroke={q.fur} strokeWidth="2.6" strokeLinecap="round" />
  return null
}

function Ears({ q }: { q: Quad }): ReactNode {
  switch (q.ear) {
    case 'point':
      return (
        <>
          <path d="M30.5 14 L31.5 6.5 L36 12Z" fill={q.fur} {...LN} />
          <path d="M36 12 L40 6.5 L41 14Z" fill={q.fur} {...LN} />
          <path d="M32 11.5 L32.4 9 L34 11Z" fill="#f4a3b5" />
        </>
      )
    case 'floppy':
      return <path d="M31 12.5 Q26.5 15 28.5 22 Q32.5 21.5 33.5 16Z" fill={q.dark} {...LN} />
    case 'long':
      return (
        <>
          <ellipse cx="32.5" cy="6.5" rx="2.4" ry="7" transform="rotate(-12 32.5 6.5)" fill={q.fur} {...LN} />
          <ellipse cx="38" cy="6" rx="2.4" ry="7" transform="rotate(8 38 6)" fill={q.fur} {...LN} />
          <ellipse cx="38" cy="6.5" rx="1" ry="4.8" transform="rotate(8 38 6)" fill={q.dark} />
        </>
      )
    case 'round':
      return (
        <>
          <circle cx="31.5" cy="13" r={q.fat ? 3 : 4} fill={q.fur} {...LN} />
          <circle cx="40" cy="12.5" r={q.fat ? 3 : 4} fill={q.fur} {...LN} />
          <circle cx="40" cy="12.5" r={q.fat ? 1.6 : 2.4} fill={q.dark} />
        </>
      )
  }
}

function Quadruped({ q }: { q: Quad }): ReactNode {
  const body = q.fat ? { rx: 14, ry: 10, cy: 25 } : { rx: 13, ry: 8.5, cy: 26 }
  return (
    <>
      <g className="pet-tail">
        <Tail q={q} />
        <TailFill q={q} />
      </g>
      <rect className="pet-leg a" x="12" y="28" width="4.4" height="8.6" rx="2" fill={q.fur} {...LN} />
      <rect className="pet-leg b" x="18" y="28" width="4.4" height="8.6" rx="2" fill={q.fur} {...LN} />
      {q.spikes &&
        [13, 18, 23, 28].map((x, i) => <path key={x} d={`M${x} ${19 - i * 0.5} l2.6 -5.4 l2.6 5.4Z`} fill={q.dark} {...LN} />)}
      <ellipse cx="22" cy={body.cy} rx={body.rx} ry={body.ry} fill={q.fur} {...LN} />
      <ellipse cx="23" cy={body.cy + 3.4} rx={body.rx - 4} ry={body.ry - 4.4} fill={q.belly} opacity=".85" />
      {q.spikes && <path d="M14 22 Q20 11 27 21 Q21 20 14 22Z" fill={q.dark} opacity=".9" {...LN} />}
      <rect className="pet-leg b" x="28" y="28" width="4.4" height="8.6" rx="2" fill={q.fur} {...LN} />
      <rect className="pet-leg a" x="33.5" y="28" width="4.4" height="8.6" rx="2" fill={q.fur} {...LN} />
      <g className="pet-head">
        <Ears q={q} />
        {q.spikes && (
          <>
            <path d="M33 13.5 L31.5 8 L36 11.5Z" fill={q.dark} {...LN} />
            <path d="M37 12 L40.5 8 L40 13.5Z" fill={q.dark} {...LN} />
          </>
        )}
        <circle cx="36" cy="19" r={q.fat ? 8 : 7} fill={q.fur} {...LN} />
        <ellipse cx={q.fat ? 41 : 40.6} cy="21.4" rx="3.6" ry="2.7" fill={q.belly} {...LN} />
        <circle cx={q.fat ? 43 : 43} cy="20.4" r="1.2" fill={OL} />
        <Eyes x={37.6} y={17.6} />
        <circle cx="35" cy="21.4" r="1.4" fill="#f4a3b5" opacity=".55" />
      </g>
    </>
  )
}

function Chick(): ReactNode {
  return (
    <>
      <path className="pet-tail" d="M11 24 L4 19 L5 27Z" fill="#f2c230" {...LN} />
      <g className="pet-leg a">
        <path d="M19 31 V36 M16.5 36.4 H21.5" fill="none" stroke="#e8801e" strokeWidth="1.8" strokeLinecap="round" />
      </g>
      <g className="pet-leg b">
        <path d="M26 31 V36 M23.5 36.4 H28.5" fill="none" stroke="#e8801e" strokeWidth="1.8" strokeLinecap="round" />
      </g>
      <ellipse cx="22" cy="24" rx="12.5" ry="9.5" fill="#fbd54a" {...LN} />
      <ellipse cx="22" cy="26" rx="5.5" ry="4.2" fill="#f2b92a" {...LN} />
      <g className="pet-head">
        <path d="M31 11.5 q1.5 -4 3 -1 q1.2 -3.4 3 -0.4" fill="none" stroke="#f2c230" strokeWidth="2" strokeLinecap="round" />
        <circle cx="33" cy="17.5" r="7.2" fill="#fbd54a" {...LN} />
        <path d="M39.5 16.5 L45.5 18.6 L39.8 21Z" fill="#f29a2e" {...LN} />
        <Eyes x={35.5} y={16.2} />
        <circle cx="33" cy="20.4" r="1.5" fill="#f4a3b5" opacity=".6" />
      </g>
    </>
  )
}

function Turtle(): ReactNode {
  return (
    <>
      <path className="pet-tail" d="M7 31 L2 33 L7 34Z" fill="#7cc27a" {...LN} />
      <rect className="pet-leg a" x="10.5" y="30" width="5.4" height="6.6" rx="2.4" fill="#7cc27a" {...LN} />
      <rect className="pet-leg b" x="17.5" y="30" width="5.4" height="6.6" rx="2.4" fill="#7cc27a" {...LN} />
      <path d="M6 31 Q6 12 23 12 Q40 12 40 31Z" fill="#3f9a5a" {...LN} />
      <path d="M12 29 Q13 19 23 19 Q33 19 34 29Z" fill="#58b873" opacity=".85" />
      <path d="M23 13 V29 M14 22 H32 M16 29 L18 22 M30 29 L28 22" fill="none" stroke={OL} strokeWidth="1" opacity=".55" />
      <rect className="pet-leg b" x="27" y="30" width="5.4" height="6.6" rx="2.4" fill="#7cc27a" {...LN} />
      <rect className="pet-leg a" x="33" y="30" width="5.4" height="6.6" rx="2.4" fill="#7cc27a" {...LN} />
      <g className="pet-head">
        <ellipse cx="42" cy="26" rx="5.4" ry="4.6" fill="#8fd18a" {...LN} />
        <Eyes x={43.6} y={24.6} />
        <path d="M43 28.4 q1.6 1 3 0" fill="none" stroke={OL} strokeWidth="1" strokeLinecap="round" />
      </g>
    </>
  )
}

/** Dibujo de la mascota (vista de perfil mirando a la derecha); `kind` es el emoji del animal. */
export function PetFigure({ kind }: { kind: string }): ReactNode {
  const q = QUADS[kind]
  return (
    <svg className="plaza-pet-art" viewBox="0 0 48 40" overflow="visible" aria-hidden="true">
      <ellipse className="pet-shadow" cx="24" cy="36.6" rx="15" ry="2.6" fill="rgba(0,0,0,.28)" />
      <g className="pet-all">{kind === '🐥' ? <Chick /> : kind === '🐢' ? <Turtle /> : q ? <Quadruped q={q} /> : null}</g>
    </svg>
  )
}

export const hasPetArt = (kind: string): boolean => kind in QUADS || kind === '🐥' || kind === '🐢'
