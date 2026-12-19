import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { spotifyAct, useSpotify } from '../../spotify'
import { useUi } from '../../ui'
import { DevicePicker } from '../plaza/DevicePicker'
import { VolumeControl } from '../ui/VolumeControl'
import { G } from '../plaza/glyphs'
import { useProgress } from './MusicView'
import { lineAt, useLyrics } from './SpotifyLyrics'
import { useDB } from '../../store'
import { useAppMode } from '../../modes'

/** Reproductor discreto de la barra superior: aparece en cualquier vista si Spotify está conectado. */
export function MiniPlayer(): ReactNode {
  const sp = useSpotify()
  const ui = useUi()
  const { pos, dur } = useProgress()
  const db = useDB()
  const picker = useAppMode().picker
  const showLyr = db.settings.spotifyLyricsBar !== false
  const n0 = sp.now
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  // la tira va en un portal con posición fija: la barra superior recorta (overflow) todo lo que sobresale
  useLayoutEffect(() => {
    const upd = (): void => { const r = box.current?.getBoundingClientRect(); if (r) setAt((o) => (o && o.left === r.left && o.top === r.bottom + 6 ? o : { left: r.left, top: r.bottom + 6 })) }
    upd(); window.addEventListener('resize', upd)
    return () => window.removeEventListener('resize', upd)
  })
  const lyr = useLyrics(n0?.title, n0?.artist, n0?.durationMs, showLyr && !!sp.status?.connected && !!n0?.playing && ui.view !== 'music')
  if (!sp.status?.connected || ui.view === 'music') return null
  const n = sp.now
  const setLyr = (on: boolean): void => void ui.run('spotify:save', { clientId: db.settings.spotifyClientId ?? '', focusUri: db.settings.spotifyFocusUri ?? '', auto: !!db.settings.spotifyAuto, lyricsBar: on })
  const act = (a: Parameters<typeof spotifyAct>[0]): void => void spotifyAct(a).then((m) => m && ui.toast(m, true))
  return (
    <div ref={box} className={`miniplayer ${n?.playing ? 'on' : ''}`} role="group" aria-label="Spotify">
      <button className="mp-main" title={n ? `${n.title} · ${n.artist} — abrir Música` : 'Abrir Música'} aria-label="Abrir Música" onClick={() => ui.go('music')}>
        <span className="mp-art" style={n?.art ? { backgroundImage: `url("${n.art}")` } : undefined}>
          {!n?.art && <G n="music" size={14} />}
        </span>
        <span className="mp-t">{n ? `${n.title} · ${n.artist}` : 'Spotify'}</span>
      </button>
      <button className="ib mp-b" title="Anterior" aria-label="Anterior" onClick={() => act('prev')}>
        <G n="skipprev" size={14} />
      </button>
      <button className="ib mp-b" title={n?.playing ? 'Pausar' : 'Reproducir'} aria-label={n?.playing ? 'Pausar' : 'Reproducir'} onClick={() => act(n?.playing ? 'pause' : n ? 'play' : 'focus')}>
        <G n={n?.playing ? 'pause' : 'play'} size={14} />
      </button>
      <button className="ib mp-b" title="Siguiente" aria-label="Siguiente" onClick={() => act('next')}>
        <G n="skipnext" size={14} />
      </button>
      <button
        className={`ib mp-b mp-lyr-t${showLyr ? ' on' : ''}`}
        title={showLyr ? 'Letra bajo el reproductor: activada (click para ocultarla)' : 'Letra bajo el reproductor: desactivada (click para mostrarla)'}
        aria-label="Mostrar u ocultar la letra"
        aria-pressed={showLyr}
        onClick={() => setLyr(!showLyr)}
      >
        <b aria-hidden>Aa</b>
      </button>
      <VolumeControl variant="mini" />
      <DevicePicker variant="mini" />
      {showLyr && !picker && n?.playing && at && createPortal((() => {
        const synced = lyr?.synced
        const i = synced ? lineAt(synced, pos) : -1
        const a = synced?.[Math.max(i, 0)]
        const b = synced?.[Math.max(i, 0) + 1]
        // sin letra sincronizada se avisa en vez de no mostrar nada (si no, parece que la función no funciona)
        const msg = lyr === undefined ? 'Buscando la letra…' : lyr === null ? 'No hay letra para esta canción' : !synced ? 'Esta canción solo tiene letra sin sincronizar (míral en Música)' : ''
        return (
          <div className="mp-lyr" aria-live="off" style={{ left: at.left, top: at.top }}>
            <div className="mp-ly-lines" key={msg ? 'm' : i}>
              {msg ? <span className="nxt">{msg}</span> : <><span className="cur">{i < 0 ? '♪' : a?.text || '♪'}</span><span className="nxt">{(i < 0 ? a : b)?.text || ''}</span></>}
            </div>
            <button className="ib mp-ly-x" title="Ocultar la letra (vuelve a activarla con el botón «Aa» del reproductor)" aria-label="Ocultar la letra" onClick={() => setLyr(false)}>
              ✕
            </button>
          </div>
        )
      })(), document.body)}
      {n && dur > 0 && <i className="mp-bar" aria-hidden><b style={{ width: `${(pos / dur) * 100}%` }} /></i>}
    </div>
  )
}
