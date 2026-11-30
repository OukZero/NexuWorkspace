import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScreenSource, SocialPeer } from '../../../shared/types'
import { PlazaWalker } from './PlazaWalker'

/** Reproduce la voz de un compañero; el volumen lo marca la distancia (o 1 si están en la llamada). */
export function RemoteAudio({ stream, volume }: { stream: MediaStream; volume: number }): ReactNode {
  const el = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (el.current && el.current.srcObject !== stream) el.current.srcObject = stream
  }, [stream])
  useEffect(() => {
    if (el.current) el.current.volume = Math.max(0, Math.min(1, volume))
  }, [volume])
  return <audio ref={el} autoPlay />
}

/** Vídeo sin sonido (la voz va en RemoteAudio). */
export function VideoEl({ stream, mirror, contain }: { stream: MediaStream; mirror?: boolean; contain?: boolean }): ReactNode {
  const el = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (el.current && el.current.srcObject !== stream) el.current.srcObject = stream
  }, [stream])
  return <video ref={el} autoPlay muted playsInline className={`${mirror ? 'mirror' : ''} ${contain ? 'contain' : ''}`} />
}

export interface CallMember {
  peer: SocialPeer
  me: boolean
  cam: MediaStream | null
  screen: MediaStream | null
}

interface Props {
  members: CallMember[]
  mic: boolean
  cam: boolean
  share: boolean
  onMic: () => void
  onCam: () => void
  onShare: () => void
  onLeave: () => void
  onMinimize: () => void
  /** selector de pantalla abierto */
  sources: ScreenSource[] | null
  onPick: (id: string | null) => void
}

/** Pantalla de llamada de la sala de reuniones, al estilo Teams: escenario con la pantalla compartida (o la cuadrícula) y barra de controles. */
export function PlazaCall({ members, mic, cam, share, onMic, onCam, onShare, onLeave, onMinimize, sources, onPick }: Props): ReactNode {
  const shared = members.find((m) => m.screen)
  const [pin, setPin] = useState<string | null>(null)
  const pinned = members.find((m) => m.peer.id === pin && (m.cam || m.screen))
  const tile = (m: CallMember, big = false): ReactNode => (
    <div key={m.peer.id} className={`call-tile ${big ? 'big' : ''} ${m.peer.media?.mic ? '' : 'muted'}`} onDoubleClick={() => setPin((p) => (p === m.peer.id ? null : m.peer.id))} title="Doble clic para fijar">
      {m.cam ? (
        <VideoEl stream={m.cam} mirror={m.me} />
      ) : (
        <div className="call-avatar">
          <PlazaWalker c={m.peer.character} style={m.peer.style} />
        </div>
      )}
      <span className="call-name">
        {m.peer.media?.mic ? '🎤' : '🔇'} {m.me ? 'Tú' : m.peer.name}
      </span>
    </div>
  )

  return (
    <div className="call">
      <div className={`call-stage ${shared ? 'has-screen' : ''}`}>
        {shared?.screen ? (
          <div className="call-screen">
            <VideoEl stream={shared.screen} contain />
            <span className="call-name">🖥 {shared.me ? 'Compartes tu pantalla' : `${shared.peer.name} comparte pantalla`}</span>
          </div>
        ) : pinned ? (
          <div className="call-screen">{tile(pinned, true)}</div>
        ) : null}
        <div className={`call-grid n${Math.min(members.length, 9)} ${shared || pinned ? 'side' : ''}`}>{members.map((m) => tile(m))}</div>
      </div>
      <div className="call-bar">
        <button className={mic ? 'on' : 'off'} onClick={onMic} title="Micrófono">
          {mic ? '🎤 Micro' : '🔇 Silenciado'}
        </button>
        <button className={cam ? 'on' : ''} onClick={onCam} title="Cámara">
          {cam ? '📷 Cámara' : '📷 Cámara apagada'}
        </button>
        <button className={share ? 'on' : ''} onClick={onShare} title="Compartir pantalla o ventana">
          {share ? '🖥 Dejar de compartir' : '🖥 Compartir pantalla'}
        </button>
        <button onClick={onMinimize} title="Seguir en la llamada y volver a la oficina">
          ⤢ Minimizar
        </button>
        <button className="leave" onClick={onLeave}>
          📞 Salir
        </button>
      </div>
      {sources && (
        <div className="call-pick" role="dialog" aria-label="Elige qué compartir">
          <div className="call-pick-box">
            <b>Elige qué compartir</b>
            <div className="call-pick-grid">
              {sources.map((s) => (
                <button key={s.id} onClick={() => onPick(s.id)}>
                  <img src={s.thumb} alt="" />
                  <span>{s.name}</span>
                </button>
              ))}
              {!sources.length && <p>No hay pantallas disponibles.</p>}
            </div>
            <button onClick={() => onPick(null)}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}
