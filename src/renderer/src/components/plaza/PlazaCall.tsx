import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ScreenSource, SocialPeer } from '../../../../shared/types'
import { PlazaWalker } from './PlazaWalker'

/** Ventanas abiertas, de la más antigua a la más reciente: Escape cierra solo la de encima. */
const escStack: Array<{ current: () => void }> = []
/** Cierra la ventana con Escape (solo si es la superior). `active` permite montarla siempre y activarla según un estado. */
export function useEscape(onClose: () => void, active = true): void {
  const fn = useRef(onClose)
  fn.current = onClose
  useEffect(() => {
    if (!active) return
    const me = fn
    escStack.push(me)
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || escStack[escStack.length - 1] !== me) return
      e.preventDefault()
      me.current()
    }
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('keydown', key)
      const i = escStack.indexOf(me)
      if (i >= 0) escStack.splice(i, 1)
    }
  }, [active])
}

/** Aspa de cierre arriba a la derecha de una ventana. */
export function CloseX({ onClick }: { onClick: () => void }): ReactNode {
  return (
    <button type="button" className="win-x" onClick={onClick} title="Cerrar (Esc)" aria-label="Cerrar">
      ✕
    </button>
  )
}

/** Reproduce la voz de un compañero; el volumen lo marca la distancia (o 1 si están en la llamada). */
export function RemoteAudio({ stream, volume, sink }: { stream: MediaStream; volume: number; sink?: string }): ReactNode {
  const el = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (el.current && el.current.srcObject !== stream) el.current.srcObject = stream
  }, [stream])
  useEffect(() => {
    if (el.current) el.current.volume = Math.max(0, Math.min(1, volume))
  }, [volume])
  // salida de audio elegida (setSinkId no está en los tipos de DOM)
  useEffect(() => {
    const a = el.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null
    void a?.setSinkId?.(sink ?? '').catch(() => undefined)
  }, [sink])
  return <audio ref={el} autoPlay />
}

export interface Devices {
  mic?: string
  cam?: string
  spk?: string
}

/** Elige micrófono, cámara y salida de audio. Las etiquetas solo aparecen si ya se concedió algún permiso. */
export function DeviceDialog({ value, onChange, onClose }: { value: Devices; onChange: (k: keyof Devices, id: string) => void; onClose: () => void }): ReactNode {
  const [list, setList] = useState<MediaDeviceInfo[]>([])
  useEscape(onClose)
  useEffect(() => {
    const load = (): void => void navigator.mediaDevices.enumerateDevices().then(setList).catch(() => undefined)
    load()
    navigator.mediaDevices.addEventListener('devicechange', load)
    return () => navigator.mediaDevices.removeEventListener('devicechange', load)
  }, [])
  const sel = (label: string, kind: MediaDeviceKind, k: keyof Devices): ReactNode => {
    const opts = list.filter((d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications')
    return (
      <label>
        {label}
        <select value={value[k] ?? ''} onChange={(e) => onChange(k, e.target.value)}>
          <option value="">Predeterminado del sistema</option>
          {opts.map((d, i) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `${label} ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <div className="dev-dialog" role="dialog" aria-label="Dispositivos de audio y vídeo">
      <div className="dev-box">
        <CloseX onClick={onClose} />
        <b>Dispositivos</b>
        {sel('Micrófono', 'audioinput', 'mic')}
        {sel('Cámara', 'videoinput', 'cam')}
        {sel('Salida de audio', 'audiooutput', 'spk')}
        <button onClick={onClose}>Listo</button>
      </div>
    </div>
  )
}

/** Registra Escape para una ventana mientras está montada. */
export function EscapeKey({ onClose }: { onClose: () => void }): ReactNode {
  useEscape(onClose)
  return null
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
  onDevices: () => void
  onBoard: () => void
  /** selector de pantalla abierto */
  sources: ScreenSource[] | null
  onPick: (id: string | null) => void
}

/** Pantalla de llamada de la sala de reuniones, al estilo Teams: escenario con la pantalla compartida (o la cuadrícula) y barra de controles. */
export function PlazaCall({ members, mic, cam, share, onMic, onCam, onShare, onLeave, onMinimize, onDevices, onBoard, sources, onPick }: Props): ReactNode {
  const shared = members.find((m) => m.screen)
  const [pin, setPin] = useState<string | null>(null)
  // Escape minimiza la llamada (sin colgar); si hay un selector o diálogo encima, cierra primero ese
  useEscape(onMinimize)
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
        <button onClick={onBoard} title="Crear un diagrama o esquema entre todos">
          🗂 Diagrama
        </button>
        <button onClick={onDevices} title="Elegir micrófono, cámara y altavoces">
          ⚙ Dispositivos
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
          <EscapeKey onClose={() => onPick(null)} />
          <div className="call-pick-box">
            <CloseX onClick={() => onPick(null)} />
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
          </div>
        </div>
      )}
    </div>
  )
}
