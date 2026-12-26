import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { DiagramType } from '../../../../shared/types'
import { useDB } from '../../store'
import { isVisual, normalizeModel, starterModel } from '../../diagramModel'
import type { VisualType } from '../../diagramModel'
import { DiagramCanvas } from '../design/DiagramCanvas'
import { useEscape } from './PlazaCall'

const TYPES: { id: VisualType; name: string }[] = [
  { id: 'flow', name: 'Flujo' },
  { id: 'sequence', name: 'Secuencia' },
  { id: 'class', name: 'Clases' },
  { id: 'state', name: 'Estados' },
  { id: 'er', name: 'Entidad-relación' }
]

/** Trazo de la pizarra libre: color, grosor y puntos en un lienzo de 1000×600. */
interface Stroke { c: string; w: number; p: [number, number][] }
const INKS = ['#1f2937', '#e5484d', '#2f9e44', '#1c7ed6', '#f59f00']
const parseStrokes = (code: string): Stroke[] => {
  try {
    const a = JSON.parse(code) as unknown
    return Array.isArray(a) ? (a as Stroke[]).filter((s) => s && Array.isArray(s.p) && typeof s.c === 'string').slice(-300) : []
  } catch {
    return []
  }
}

interface Props {
  /** último estado recibido de otro participante (cada cambio trae un `rev` nuevo) */
  remote: { type: string; code: string; rev: number } | null
  onClose: () => void
}

/** Pizarra de diagramas de la llamada: el mismo editor del módulo Diagramas, sincronizado en directo entre quienes están en la sala. */
export function PlazaBoard({ remote, onClose }: Props): ReactNode {
  const db = useDB()
  // el diagrama por texto lo genera Claude (una llamada bajo demanda): con Copilot queda bloqueado
  const [type, setType] = useState<VisualType>('flow')
  const [code, setCode] = useState(() => starterModel('flow'))
  const [rev, setRev] = useState(0)
  const [msg, setMsg] = useState('')
  const [mode, setMode] = useState<'diagram' | 'draw'>('diagram')
  const [strokes, setStrokes] = useState<Stroke[]>([])
  const [ink, setInk] = useState(INKS[0]!)
  const [live, setLive] = useState<Stroke | null>(null)
  const [ask, setAsk] = useState('')
  const [busy, setBusy] = useState(false)
  const svg = useRef<SVGSVGElement | null>(null)
  const api = useRef<{ svg: () => Promise<string> } | null>(null)
  const timer = useRef(0)
  const latest = useRef({ type, code })
  latest.current = { type, code }

  // cambios de los demás: reemplazan el contenido y remontan el editor
  useEffect(() => {
    if (!remote) return
    if (remote.type === 'draw') {
      setMode('draw')
      setStrokes(parseStrokes(remote.code))
      return
    }
    if (!isVisual(remote.type as DiagramType)) return
    setMode('diagram')
    setType(remote.type as VisualType)
    setCode(remote.code)
    setRev((r) => r + 1)
  }, [remote])

  const send = (t: string, c: string): void => {
    window.clearTimeout(timer.current)
    // se agrupan los cambios seguidos (arrastrar un nodo emite muchos)
    timer.current = window.setTimeout(() => void window.api.call('social:board', t, c).catch((e: Error) => setMsg(e.message)), 350)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const sendDraw = (s: Stroke[]): void => {
    const code = JSON.stringify(s)
    if (code.length > 100_000) return setMsg('La pizarra está muy llena: borra algo para seguir compartiendo.')
    void window.api.call('social:board', 'draw', code).catch((e: Error) => setMsg(e.message))
  }
  const pt = (e: React.PointerEvent): [number, number] => {
    const r = svg.current!.getBoundingClientRect()
    return [Math.round(((e.clientX - r.left) / r.width) * 1000), Math.round(((e.clientY - r.top) / r.height) * 600)]
  }
  const down = (e: React.PointerEvent): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    setLive({ c: ink, w: ink === 'erase' ? 18 : 3, p: [pt(e)] })
  }
  const move = (e: React.PointerEvent): void => {
    if (!live) return
    const [x, y] = pt(e)
    const last = live.p[live.p.length - 1]!
    if (Math.abs(x - last[0]) + Math.abs(y - last[1]) < 3) return
    setLive({ ...live, p: [...live.p, [x, y]] })
  }
  const up = (): void => {
    if (!live) return
    const next = [...strokes, live].slice(-300)
    setLive(null)
    setStrokes(next)
    sendDraw(next)
  }

  const generate = async (): Promise<void> => {
    if (!ask.trim() || busy) return
    setBusy(true)
    setMsg('Generando diagrama…')
    try {
      const raw = await window.api.call('social:boardAi', type, ask)
      const model = normalizeModel(JSON.parse(raw), type, true)
      if (!model) throw new Error('La IA no devolvió un diagrama válido.')
      const c = JSON.stringify(model)
      setCode(c)
      setRev((r) => r + 1)
      send(type, c)
      setAsk('')
      setMsg('Diagrama generado; ya lo ven todos.')
    } catch (e) {
      setMsg((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const pickType = (t: VisualType): void => {
    const c = starterModel(t)
    setType(t)
    setCode(c)
    setRev((r) => r + 1)
    send(t, c)
  }

  const save = async (): Promise<void> => {
    try {
      await window.api.call('diagram:save', { title: `Llamada ${new Date().toLocaleString('es')}`, type: latest.current.type, code: latest.current.code })
      setMsg('Guardado en Diagramas.')
    } catch (e) {
      setMsg((e as Error).message)
    }
  }

  useEscape(onClose)
  return (
    <div className="plaza-board" role="dialog" aria-label="Diagrama compartido">
      <div className="plaza-board-bar">
        <b>Diagrama compartido</b>
        <button className={`btn ${mode === 'diagram' ? 'on' : ''}`} onClick={() => setMode('diagram')}>
          Diagrama
        </button>
        <button className={`btn ${mode === 'draw' ? 'on' : ''}`} onClick={() => setMode('draw')}>
          Dibujo libre
        </button>
        {mode === 'diagram' && <select value={type} onChange={(e) => pickType(e.target.value as VisualType)} aria-label="Tipo de diagrama">
          {TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>}
        <span className="meta">{msg || 'Lo que cambies lo ven todos en la llamada.'}</span>
        {mode === 'diagram' && (
          <button className="btn" onClick={() => void save()}>
            Guardar en Diagramas
          </button>
        )}
        <button className="btn" onClick={onClose}>
          Cerrar
        </button>
      </div>
      {mode === 'diagram' && (
        <div className="plaza-board-bar">
          <input
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void generate()}
            placeholder="Describe el diagrama y la IA lo dibuja (p. ej. «flujo de alta de un cliente»)"
            style={{ flex: 1 }}
            maxLength={1200}
          />
          <button className="btn" disabled={busy || !ask.trim()} onClick={() => void generate()}>
            {busy ? 'Generando…' : '✨ Generar con IA'}
          </button>
        </div>
      )}
      {mode === 'draw' && (
        <div className="plaza-board-bar">
          {INKS.map((c) => (
            <button key={c} className="btn" aria-label={`Color ${c}`} onClick={() => setInk(c)} style={{ background: c, width: 26, minWidth: 26, outline: ink === c ? '2px solid var(--accent)' : 'none' }} />
          ))}
          <button className={`btn ${ink === 'erase' ? 'on' : ''}`} onClick={() => setInk('erase')}>
            Goma
          </button>
          <button
            className="btn"
            disabled={!strokes.length}
            onClick={() => {
              const n = strokes.slice(0, -1)
              setStrokes(n)
              sendDraw(n)
            }}
          >
            Deshacer
          </button>
          <button
            className="btn"
            disabled={!strokes.length}
            onClick={() => {
              setStrokes([])
              sendDraw([])
            }}
          >
            Limpiar todo
          </button>
        </div>
      )}
      <div className="plaza-board-body">
        {mode === 'draw' ? (
          <svg ref={svg} viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid meet" style={{ width: '100%', height: '100%', background: '#fff', touchAction: 'none', cursor: 'crosshair' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
            {[...strokes, ...(live ? [live] : [])].map((s, i) => (
              <polyline key={i} points={s.p.map((q) => q.join(',')).join(' ')} fill="none" stroke={s.c === 'erase' ? '#fff' : s.c} strokeWidth={s.w} strokeLinecap="round" strokeLinejoin="round" />
            ))}
          </svg>
        ) : (
        <DiagramCanvas
          key={rev}
          type={type}
          code={code}
          api={api}
          onChange={(c) => {
            setCode(c)
            send(latest.current.type, c)
          }}
        />
        )}
      </div>
    </div>
  )
}
