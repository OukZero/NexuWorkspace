// Sprites animados y selector de Pokémon del combate: solo interfaz, sin lógica de turnos.
import { useEffect, useRef, useState } from 'react'
import { SPECIES, TYPE_LABEL, TYPES, type BType } from '../../../../../shared/battle'
import { DEX } from '../../../../../shared/pokedex'
import { CloseX, EscapeKey } from '../PlazaCall'

const GIFS = import.meta.glob('../../assets/pokemon/*.gif', { eager: true, import: 'default', query: '?inline' }) as Record<string, string>
const gifOf = (id: string): string => GIFS[`../../assets/pokemon/${id}.gif`]

export const randomPokemon = (): string => String(1 + Math.floor(Math.random() * DEX.length))

/** Compensa el margen transparente bajo el dibujo, para que apoye los pies en la plataforma. */
const footStyle = (id: string): { marginBottom: string } => ({ marginBottom: `calc(var(--mon, 96px) * ${-(DEX[Number(id) - 1]?.[4] ?? 0) / 96})` })

/** Los GIF miran a la izquierda; el del jugador (`back`) se voltea para mirar al rival. */
export function PokemonSprite({ id, back }: { id: string; back?: boolean }) {
  return <img className={back ? 'duel-mon back' : 'duel-mon'} src={gifOf(id)} alt={SPECIES[id]?.name ?? ''} style={footStyle(id)} draggable={false} />
}

/** En combate el GIF no puede ir en bucle (un <img> no se detiene), así que se dibuja cuadro a cuadro con pausa. */
const REST_MS = 5000

export function BattleSprite({ id, back }: { id: string; back?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let alive = true
    let timer = 0
    // los GIF van embebidos como data: para leer sus cuadros sin pedirlos por red (la CSP no lo permite)
    const data = Uint8Array.from(atob(gifOf(id).split(',')[1]), (c) => c.charCodeAt(0))
    const decoder = new ImageDecoder({ data, type: 'image/gif' })
    const run = async (): Promise<void> => {
      await decoder.completed
      await decoder.tracks.ready
      const count = decoder.tracks.selectedTrack?.frameCount ?? 1
      const draw = async (i: number): Promise<void> => {
        const { image } = await decoder.decode({ frameIndex: i % count })
        const ctx = ref.current?.getContext('2d')
        if (alive && ctx) {
          ctx.clearRect(0, 0, 96, 96)
          ctx.drawImage(image, 0, 0)
        }
        const ms = (image.duration ?? 100_000) / 1000
        image.close()
        // al completar la vuelta (i === count) se queda quieto en el primer cuadro un rato
        const end = i >= count
        if (alive) timer = window.setTimeout(() => void draw(end ? 1 : i + 1).catch(() => {}), end ? REST_MS : ms)
      }
      await draw(0)
    }
    run().catch(() => {})
    return () => {
      alive = false
      window.clearTimeout(timer)
      decoder.close()
    }
  }, [id])
  return <canvas ref={ref} width={96} height={96} className={back ? 'duel-mon back' : 'duel-mon'} role="img" aria-label={SPECIES[id]?.name} style={footStyle(id)} />
}

export function PokemonPicker({ title, selected, onPick, onClose }: { title: string; selected: string; onPick: (id: string) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [type, setType] = useState<BType | ''>('')
  const q = text.trim().toLowerCase()
  const list = Object.values(SPECIES)
    .sort((a, b) => Number(a.kind) - Number(b.kind))
    .filter((s) => (!type || s.types.includes(type)) && (!q || s.name.toLowerCase().includes(q) || s.kind === q))
  return (
    <div className="dev-dialog duel-dialog duel-dex-dialog" role="dialog" aria-label={title} onClick={onClose}>
      <EscapeKey onClose={onClose} />
      <div className="look-box duel-dex" onClick={(e) => e.stopPropagation()}>
        <CloseX onClick={onClose} />
        <b>{title}</b>
        <div className="duel-dex-filters">
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Buscar por nombre o número…" aria-label="Buscar Pokémon" />
          <select value={type} onChange={(e) => setType(e.target.value as BType | '')} aria-label="Filtrar por tipo">
            <option value="">Todos los tipos</option>
            {TYPES.filter((t) => DEX.some((d) => d[1].includes(t))).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </select>
        </div>
        <div className="duel-dex-grid">
          {list.map((s) => (
            <button key={s.kind} className={s.kind === selected ? 'on' : ''} onClick={() => onPick(s.kind)} title={`${s.types.map((t) => TYPE_LABEL[t]).join(' / ')} · ${s.moves.map((m) => m.name).join(', ')}`}>
              <img src={gifOf(s.kind)} alt="" loading="lazy" draggable={false} />
              <small>#{s.kind.padStart(3, '0')}</small>
              <span>{s.name}</span>
            </button>
          ))}
          {!list.length && <p className="duel-hint">Ningún Pokémon coincide.</p>}
        </div>
      </div>
    </div>
  )
}
