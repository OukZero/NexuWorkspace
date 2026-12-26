import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react'

type Look = 'stream' | 'bolt' | 'slash' | 'rings'

/** Cómo viaja cada tipo hasta el rival; los que no salen aquí son una ráfaga de partículas. */
const LOOK: Record<string, Look> = { normal: 'slash', lucha: 'slash', acero: 'slash', siniestro: 'slash', electrico: 'bolt', psiquico: 'rings' }
/** Zigzag del rayo, en % de su caja (a lo largo del recorrido). */
const BOLT = '0,50 14,20 26,68 40,30 54,76 68,28 82,66 100,50'

const parts = (n: number, style: (i: number) => Record<string, string | number> = () => ({})): ReactNode =>
  Array.from({ length: n }, (_, i) => <i key={i} style={{ '--i': i, ...style(i) } as CSSProperties} />)

/**
 * Efecto de un evento del combate, dibujado sobre el campo.
 * Con `from` es un ataque que va de un puesto a otro; sin él, un aura sobre `to` (mejora, cura, estado…).
 */
export function AttackFx({ from, to, kind, strong }: { from: number | null; to: number; kind: string; strong: boolean }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<Record<string, string> | null>(null)

  // los sprites cambian de sitio según la ventana: se miden en el momento
  useLayoutEffect(() => {
    const field = ref.current?.parentElement
    if (!field) return
    const base = field.getBoundingClientRect()
    const center = (slot: number): { x: number; y: number; w: number } | null => {
      const r = field.querySelector(`[data-slot="${slot}"] .duel-mon`)?.getBoundingClientRect()
      return r ? { x: r.left - base.left + r.width / 2, y: r.top - base.top + r.height * 0.55, w: r.width } : null
    }
    const b = center(to)
    if (!b) return
    const a = (from === null ? null : center(from)) ?? b
    const dx = b.x - a.x
    const dy = b.y - a.y
    setPos({ '--x0': `${a.x}px`, '--y0': `${a.y}px`, '--x1': `${b.x}px`, '--y1': `${b.y}px`, '--len': `${Math.hypot(dx, dy)}px`, '--ang': `${Math.atan2(dy, dx)}rad`, '--w': `${b.w}px` })
  }, [from, to])

  const attack = from !== null
  const look = LOOK[kind] ?? 'stream'

  return (
    <div ref={ref} className={`duel-atk t-${kind}${strong ? ' strong' : ''}`} style={(pos ?? { visibility: 'hidden' }) as CSSProperties} aria-hidden="true">
      {pos && attack && (
        <>
          {look === 'stream' && <div className="atk-stream">{parts(9, (i) => ({ '--off': `${((i * 37) % 11 - 5) * 5}px` }))}</div>}
          {look === 'rings' && <div className="atk-rings">{parts(4)}</div>}
          {look === 'bolt' && (
            <svg className="atk-bolt" viewBox="0 0 100 100" preserveAspectRatio="none">
              <polyline points={BOLT} />
              <polyline className="core" points={BOLT} />
            </svg>
          )}
          <div className="atk-impact">
            {look === 'slash' && <div className="atk-slash">{parts(3)}</div>}
            <b />
            {parts(10)}
          </div>
        </>
      )}
      {pos && !attack && <div className={`atk-aura ${kind}`}>{parts(8, (i) => ({ '--off': `${((i * 53) % 17 - 8) / 20}` }))}</div>}
    </div>
  )
}
