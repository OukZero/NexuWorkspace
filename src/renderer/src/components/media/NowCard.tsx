import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import { spotifyAct, useSpotify } from '../../spotify'
import { useUi } from '../../ui'
import { useDB } from '../../store'
import { DevicePicker } from '../plaza/DevicePicker'
import { VolumeControl } from '../ui/VolumeControl'
import { G } from '../plaza/glyphs'
import { useProgress } from './MusicView'
import { lineAt, useLyrics } from './SpotifyLyrics'

/** V2: burbuja de Spotify junto al buscador; al pulsarla se despliega una ventanita hacia abajo con letra y controles. */
export function NowCard(): ReactNode {
  const sp = useSpotify()
  const ui = useUi()
  const db = useDB()
  const { pos, dur } = useProgress()
  const [open, setOpen] = useState(false)
  const [left, setLeft] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null)
  // la tira de letra va en un portal fijo (como en la V1): la barra superior recorta lo que sobresale
  useLayoutEffect(() => {
    const upd = (): void => { const r = root.current?.getBoundingClientRect(); if (r) setAnchor((o) => (o && o.left === r.left && o.top === r.bottom + 6 ? o : { left: r.left, top: r.bottom + 6 })) }
    upd(); window.addEventListener('resize', upd)
    return () => window.removeEventListener('resize', upd)
  })
  const n = sp.now
  const connected = !!sp.status?.connected
  const showLyr = db.settings.spotifyLyricsBar !== false
  const lyr = useLyrics(n?.title, n?.artist, n?.durationMs, showLyr && connected && !!n?.playing && ui.view !== 'music')
  useEffect(() => {
    if (!open) return
    // los menús de volumen/dispositivo van en un portal: no cuentan como «fuera»
    const out = (e: PointerEvent): void => {
      const t = e.target as HTMLElement
      if (!root.current?.contains(t) && !t.closest('.pmenu, [data-radix-popper-content-wrapper]')) setOpen(false)
    }
    const esc = (e: KeyboardEvent): void => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', out)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', esc) }
  }, [open])
  useEffect(() => setOpen(false), [ui.view])
  if (!connected || ui.view === 'music') return null

  const toggle = (): void => {
    // si no cabe hacia la izquierda, la ventanita se abre hacia la derecha
    const r = root.current?.getBoundingClientRect()
    setLeft(!!r && r.right < 320)
    setOpen((o) => !o)
  }
  const act = (a: Parameters<typeof spotifyAct>[0]): void => void spotifyAct(a).then((m) => m && ui.toast(m, true))
  const setLyr = (on: boolean): void => void ui.run('spotify:save', { clientId: db.settings.spotifyClientId ?? '', focusUri: db.settings.spotifyFocusUri ?? '', auto: !!db.settings.spotifyAuto, lyricsBar: on })
  const synced = lyr?.synced
  const i = synced ? lineAt(synced, pos) : -1
  const at = (k: number): string => (synced && k >= 0 && k < synced.length ? synced[k].text || '♪' : '')
  const compact = n ? `${n.title} · ${n.artist}` : 'Spotify'
  const art = n?.art ? { backgroundImage: `url("${n.art}")` } : undefined

  return (
    <div ref={root} className={`v2-now${n?.playing ? ' on' : ''}${open ? ' open' : ''}`}>
      <button className="vn-pill" title={n ? `${n.title} · ${n.artist}` : 'Spotify'} aria-label="Reproductor de Spotify" aria-expanded={open} onClick={toggle}>
        <span className="vn-bub" style={art}>{!n?.art && <G n="music" size={16} />}</span>
        <span className="vn-mini">{compact}</span>
      </button>
      {showLyr && n?.playing && anchor && !open && createPortal((() => {
        const a = synced?.[Math.max(i, 0)]
        const b = synced?.[Math.max(i, 0) + 1]
        // sin letra sincronizada se avisa en vez de no mostrar nada
        const msg = lyr === undefined ? 'Buscando la letra…' : lyr === null ? 'No hay letra para esta canción' : !synced ? 'Esta canción solo tiene letra sin sincronizar (míral en Música)' : ''
        return (
          <div className="mp-lyr v2-lyr" aria-live="off" style={{ left: anchor.left, top: anchor.top }}>
            <div className="mp-ly-lines" key={msg ? 'm' : i}>
              {msg ? <span className="nxt">{msg}</span> : <><span className="cur">{i < 0 ? '♪' : a?.text || '♪'}</span><span className="nxt">{(i < 0 ? a : b)?.text || ''}</span></>}
            </div>
            <button className="ib mp-ly-x" title="Ocultar la letra (vuelve a activarla con «Aa» en el reproductor)" aria-label="Ocultar la letra" onClick={() => setLyr(false)}>✕</button>
          </div>
        )
      })(), document.body)}
      {open && (        <div className={`vn-pop${left ? ' l' : ''}`} role="dialog" aria-label="Ahora suena">
          <div className="vn-head">
            <span className="vn-art" style={art}>{!n?.art && <G n="music" size={18} />}</span>
            <button className="vn-t" title="Abrir Música" onClick={() => { setOpen(false); ui.go('music') }}><b>{n?.title ?? 'Spotify'}</b><small>{n?.artist ?? 'Nada sonando'}</small></button>
          </div>
          {showLyr && n?.playing && (
            <div className="vn-lyrics" aria-live="off">
              {lyr === undefined ? <p className="vn-msg">Buscando la letra…</p>
                : lyr === null ? <p className="vn-msg">No hay letra para esta canción</p>
                : !synced ? <p className="vn-msg">Esta canción solo tiene letra sin sincronizar (míral en Música)</p>
                : <><p className="vn-l1" key={i}>{i < 0 ? '♪' : at(i)}</p><p className="vn-l2">{at(i < 0 ? 0 : i + 1)}</p></>}
            </div>
          )}
          {n && dur > 0 && <i className="vn-bar" aria-hidden><b style={{ width: `${(pos / dur) * 100}%` }} /></i>}
          <div className="vn-ctl">
            <button className={`ib mp-b mp-lyr-t${showLyr ? ' on' : ''}`} title={showLyr ? 'Ocultar la letra' : 'Mostrar la letra'} aria-label="Mostrar u ocultar la letra" aria-pressed={showLyr} onClick={() => setLyr(!showLyr)}><b aria-hidden>Aa</b></button>
            <button className="ib mp-b" title="Anterior" aria-label="Anterior" onClick={() => act('prev')}><G n="skipprev" size={15} /></button>
            <button className="ib mp-b vn-play" title={n?.playing ? 'Pausar' : 'Reproducir'} aria-label={n?.playing ? 'Pausar' : 'Reproducir'} onClick={() => act(n?.playing ? 'pause' : n ? 'play' : 'focus')}><G n={n?.playing ? 'pause' : 'play'} size={16} /></button>
            <button className="ib mp-b" title="Siguiente" aria-label="Siguiente" onClick={() => act('next')}><G n="skipnext" size={15} /></button>
            <VolumeControl variant="mini" />
            <DevicePicker variant="mini" />
          </div>
        </div>
      )}
    </div>
  )
}
