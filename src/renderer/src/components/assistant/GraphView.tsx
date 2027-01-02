import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalPiGraph } from '../../../../shared/types'
import { useUi } from '../../ui'
import { Skeleton } from '../ui/EmptyState'

/** Tope de nodos dibujados por lado: un grafo mayor se resume con «+N más» (el listado accesible conserva todo lo devuelto). */
export const MAX_SIDE = 24
const EDGE_LIMIT = 80
const W = 720, ROW = 26, COL_L = 150, COL_C = 360, COL_R = 570

interface Props { pid: number; file: string; include: 'current' | 'withPrevious'; onOpen(rel: string): void; onDenied(): void }

const short = (rel: string): string => (rel.length > 30 ? '…' + rel.slice(-29) : rel)

/**
 * Vecindad de dependencias de un archivo. Reutiliza `personal:pi-graph` (no hay otro motor de resolución) en las dos direcciones.
 * Solo se dibujan aristas demostradas (resueltas); lo externo o sin resolver se cuenta aparte y nunca se pinta como relación interna.
 */
export function GraphView({ pid, file, include, onOpen, onDenied }: Props): ReactNode {
  const ui = useUi()
  const [depth, setDepth] = useState(1)
  const [imp, setImp] = useState<PersonalPiGraph | null>(null)
  const [by, setBy] = useState<PersonalPiGraph | null>(null)
  const cache = useRef(new Map<string, [PersonalPiGraph, PersonalPiGraph]>())
  const key = `${pid}|${file}|${include}|${depth}`

  // la caché es solo de esta vista: se descarta al cambiar de proyecto o al perder la autorización (nunca sirve datos de otro proyecto)
  useEffect(() => () => cache.current.clear(), [pid])
  useEffect(() => {
    let alive = true
    const hit = cache.current.get(key)
    if (hit) { setImp(hit[0]); setBy(hit[1]); return }
    setImp(null); setBy(null)
    void (async () => {
      const q = { file, depth, limit: EDGE_LIMIT, include }
      const [a, b] = await Promise.all([ui.run('personal:pi-graph', pid, { ...q, direction: 'imports' }), ui.run('personal:pi-graph', pid, { ...q, direction: 'importedBy' })])
      if (!alive) return
      if (!a || !b) { cache.current.clear(); onDenied(); return }
      cache.current.set(key, [a, b]); setImp(a); setBy(b)
    })()
    return () => { alive = false }
  }, [key, ui, pid, file, depth, include, onDenied])

  const view = useMemo(() => {
    if (!imp || !by) return null
    const side = (g: PersonalPiGraph): { shown: { rel: string; depth: number }[]; more: number } => {
      const all = g.nodes.filter((n) => n.rel !== file).sort((x, y) => x.depth - y.depth || x.rel.localeCompare(y.rel))
      return { shown: all.slice(0, MAX_SIDE), more: Math.max(0, all.length - MAX_SIDE) }
    }
    return { out: side(imp), inn: side(by) }
  }, [imp, by, file])

  if (!imp || !by || !view) return <Skeleton label="Cargando grafo" rows={3} />
  if (!imp.found && !by.found) return <p className="asst-hint">{imp.reason || 'Ese archivo no está en el catálogo vigente.'}</p>

  const rows = Math.max(view.out.shown.length, view.inn.shown.length, 1) + 1
  const H = rows * ROW + 20
  const y = (i: number): number => 22 + i * ROW
  const cy = H / 2
  const truncated = imp.truncated || by.truncated
  const unresolved = imp.unresolved + by.unresolved
  const edgeOf = (g: PersonalPiGraph, rel: string): PersonalPiGraph['edges'][number] | undefined => g.edges.find((e) => e.from === rel || e.to === rel)
  const weak = (g: PersonalPiGraph, rel: string): boolean => { const e = edgeOf(g, rel); return !!e && e.vigencia !== 'current' }

  return (
    <div className="asst-graph" data-testid="kn-graph">
      <div className="asst-actions">
        <b>{file}</b>
        <button className="btn sm" disabled={depth >= 2} onClick={() => setDepth(2)} title="Incluye también las dependencias de sus dependencias">Profundizar (2 niveles)</button>
        {depth > 1 ? <button className="btn sm" onClick={() => setDepth(1)}>Solo directas</button> : null}
      </div>
      <svg role="img" aria-label={`Dependencias de ${file}: ${by.nodes.length - 1} lo importan, ${imp.nodes.length - 1} importa`} viewBox={`0 0 ${W} ${H}`} className="asst-graph-svg">
        <defs><marker id="asst-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="currentColor" /></marker></defs>
        <text x={COL_L} y={12} textAnchor="middle" className="asst-graph-h">Lo importan</text>
        <text x={COL_R} y={12} textAnchor="middle" className="asst-graph-h">Importa</text>
        {view.inn.shown.map((n, i) => (
          <g key={'i' + n.rel}>
            <line x1={COL_L + 70} y1={y(i)} x2={COL_C - 70} y2={cy} className={weak(by, n.rel) ? 'asst-edge weak' : 'asst-edge'} markerEnd="url(#asst-arr)" />
            <text x={COL_L} y={y(i) + 4} textAnchor="middle" className="asst-node" onClick={() => onOpen(n.rel)}><title>{n.rel} · nivel {n.depth}</title>{short(n.rel)}</text>
          </g>
        ))}
        {view.out.shown.map((n, i) => (
          <g key={'o' + n.rel}>
            <line x1={COL_C + 70} y1={cy} x2={COL_R - 70} y2={y(i)} className={weak(imp, n.rel) ? 'asst-edge weak' : 'asst-edge'} markerEnd="url(#asst-arr)" />
            <text x={COL_R} y={y(i) + 4} textAnchor="middle" className="asst-node" onClick={() => onOpen(n.rel)}><title>{n.rel} · nivel {n.depth}</title>{short(n.rel)}</text>
          </g>
        ))}
        <text x={COL_C} y={cy + 4} textAnchor="middle" className="asst-node sel"><title>{file}</title>{short(file)}</text>
      </svg>
      <p className="asst-hint">
        Flecha: «A → B» significa que A importa a B. Línea discontinua: relación previa o no vigente. El archivo seleccionado está en el centro.
        {view.inn.more || view.out.more ? ` Se dibujan hasta ${MAX_SIDE} por lado (+${view.inn.more} / +${view.out.more} más: usa la lista).` : ''}
        {truncated ? ' Resultado acotado: hay más grafo del que se muestra.' : ''}
        {unresolved ? ` ${unresolved} dependencia(s) externas o sin resolver no se dibujan: no están demostradas como internas.` : ''}
      </p>
      <details>
        <summary>Lista accesible de relaciones ({imp.edges.length + by.edges.length})</summary>
        <ul className="asst-kn-list">
          {[...by.edges, ...imp.edges].map((e) => (
            <li key={`${e.from}|${e.to}|${e.kind}`} className={e.vigencia !== 'current' ? 'asst-kn-weak' : undefined}>
              <button className="btn sm" onClick={() => onOpen(e.from === file ? e.to : e.from)}>{e.from} → {e.to}</button>
              <small> · nivel {e.depth} · {e.kind}{e.typeOnly ? ' · solo tipos' : ''}{e.vigencia !== 'current' ? ` · ${e.vigencia === 'previous' ? 'previo' : 'inválido'}` : ''}</small>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}
