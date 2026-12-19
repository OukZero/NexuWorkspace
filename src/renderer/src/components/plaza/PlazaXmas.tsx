import { useMemo } from 'react'
import type { ReactNode } from 'react'
import { PLAZA_COLS, PLAZA_OUTSIDE_X, PLAZA_ROWS } from '../../../../shared/plazaMap'
import type { PlazaLayout } from '../../../../shared/plazaMap'
import { XmasTree } from './PlazaScene'

/** Adornos de Navidad: capa solo visual (no bloquea el paso ni viaja por la red) en coordenadas de celda.
 *  Solo lleva las luces, un árbol en la esquina del jardín y nieve sobre el césped; el resto (muérdago, bastones,
 *  cascanueces, muñeco de nieve, regalos) son piezas del catálogo del editor para colocarlas donde se quiera. */

const COLORS = ['#ff5a5f', '#ffd166', '#4fd8a6', '#6ea8ff', '#ff9ff3']

/** Pseudo-aleatorio estable, para que la nieve no cambie en cada render. */
const rnd = (i: number, k: number): number => {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453
  return v - Math.floor(v)
}

/** Guirnalda de luces: arcos entre puntos de anclaje con bombillas que parpadean por turnos. */
function Lights({ x0, x1, y, step = 2, sag = 0.28 }: { x0: number; x1: number; y: number; step?: number; sag?: number }): ReactNode {
  const arcs: ReactNode[] = []
  let b = 0
  for (let a = x0; a < x1; a += step) {
    const e = Math.min(a + step, x1)
    const mid = (a + e) / 2
    arcs.push(<path key={`p${a}`} d={`M${a} ${y} Q${mid} ${y + sag * 2} ${e} ${y}`} fill="none" stroke="#1d3326" strokeWidth={0.035} />)
    const nb = Math.max(2, Math.round((e - a) * 2))
    for (let k = 1; k < nb; k++) {
      const t = k / nb
      const px = a + (e - a) * t
      // punto de una curva cuadrática con el control en y + 2·sag (cae sag a mitad del arco)
      const py = y + 2 * sag * 2 * t * (1 - t)
      arcs.push(<circle key={`b${a}-${k}`} cx={px} cy={py} r={0.07} fill={COLORS[b % COLORS.length]} className="xm-blink" style={{ animationDelay: `${(b % 5) * 0.28}s` }} />)
      b++
    }
  }
  return <g>{arcs}</g>
}

export function PlazaXmas({ layout }: { layout: PlazaLayout }): ReactNode {
  // celdas de césped: la nieve solo cuaja ahí (dentro de la oficina no nieva)
  const grass = useMemo(() => {
    const out: Array<[number, number]> = []
    layout.floor.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) if (row[x] === 'g') out.push([x, y])
    })
    return out
  }, [layout])
  const patches = useMemo(
    () =>
      grass.flatMap(([x, y], i) => {
        // una de cada dos celdas lleva una capa de nieve irregular
        if (rnd(i, 7) < 0.45) return []
        return [{ x: x + 0.2 + rnd(i, 1) * 0.6, y: y + 0.25 + rnd(i, 2) * 0.55, rx: 0.2 + rnd(i, 3) * 0.2, ry: 0.07 + rnd(i, 4) * 0.06 }]
      }),
    [grass]
  )
  const flakes = useMemo(() => {
    if (!grass.length) return []
    return Array.from({ length: 26 }, (_, i) => {
      const [gx] = grass[Math.floor(rnd(i, 9) * grass.length)]!
      return { x: gx + rnd(i, 1), r: 0.03 + rnd(i, 2) * 0.04, d: 4 + rnd(i, 3) * 5, delay: -rnd(i, 4) * 9 }
    })
  }, [grass])
  // el árbol, en la esquina del jardín (fuera del centro); si el diseño la ocupa, se omite
  const TX = PLAZA_COLS - 2
  const TY = PLAZA_ROWS - 4
  const treeFree = layout.obj[TY]?.[TX] === '.' && layout.floor[TY]?.[TX] === 'g'
  return (
    <svg className="plaza-xmas" viewBox={`0 0 ${PLAZA_COLS} ${PLAZA_ROWS}`} preserveAspectRatio="none" aria-hidden="true">
      <Lights x0={0.5} x1={PLAZA_OUTSIDE_X - 0.5} y={0.9} />
      <Lights x0={PLAZA_OUTSIDE_X + 1} x1={PLAZA_COLS - 0.5} y={1.1} step={1.5} sag={0.2} />
      {patches.map((p, i) => (
        <g key={i}>
          <ellipse cx={p.x} cy={p.y} rx={p.rx} ry={p.ry} fill="#f4f8ff" opacity={0.92} />
          <ellipse cx={p.x - p.rx * 0.25} cy={p.y - p.ry * 0.3} rx={p.rx * 0.55} ry={p.ry * 0.5} fill="#fff" />
        </g>
      ))}
      {treeFree && (
        <svg x={TX} y={TY + 1 - 2.6} width={1} height={2.6} viewBox="0 0 40 104" preserveAspectRatio="xMidYMax meet" overflow="visible">
          <XmasTree />
        </svg>
      )}
      {flakes.map((f, i) => (
        <circle key={i} cx={f.x} cy={0} r={f.r} fill="#fff" opacity={0.85} className="xm-flake" style={{ animationDuration: `${f.d}s`, animationDelay: `${f.delay}s` }} />
      ))}
    </svg>
  )
}
