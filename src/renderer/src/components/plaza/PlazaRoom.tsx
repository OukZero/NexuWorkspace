import { Fragment, memo, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { UiContext } from '../../ui'
import type { CSSProperties, FormEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { applyPlazaLayout, chairFacing, deskGet, deskRot, deskSet, isDeskChar, PLAZA_LAMP_RADIUS, PLAZA_DECOR, PLAZA_LAMPS, PLAZA_LIGHT_ZONES, plazaLightHoles, PLAZA_LIGHT_OFFICE, plazaLightDefault, plazaLightRect, plazaDarkRect, plazaLightZone, plazaEff, plazaOfficeRect, PLAZA_OFFICE_COUNT, type ChairFace, DEFAULT_PLAZA_LAYOUT, PLAZA_COLS, PLAZA_DESK_ROOMS, PLAZA_FLOOR, PLAZA_HEARING, PLAZA_MAP, PLAZA_BLOCKERS, PLAZA_ROOMS_Y, PLAZA_ROT, PLAZA_ROWS, PLAZA_SPAWN, PLAZA_WALLS, PLAZA_ZONES, plazaBlocked, plazaTile } from '../../../../shared/plazaMap'
import type { PlazaLayout } from '../../../../shared/plazaMap'
import { PET_HATS, PET_KINDS, PET_NECKS, PET_WEARS, PET_XMAS } from '../../../../shared/types'
import type { PresenceStatus, ScreenSource, SocialAttach, SocialMedia, SocialOffices, SocialPeer, SocialPet } from '../../../../shared/types'
import { PlazaBoard } from './PlazaBoard'
import { hasPetArt, hasPetWardrobe, PetFigure } from './PlazaPet'
import { IconChat, IconBell, IconBellOff, IconBulb, IconSliders, IconCam, IconCamOff, IconChevron, IconCheck, IconPencil, IconUndo, IconUser, IconDockBottom, IconDockSide, IconFit, IconGear, IconHelp, IconImage, IconMic, IconMicOff, IconMinus, IconPlus, IconSend, IconSmile, IconStop, IconX } from '../ui/icons'
import { CloseX, DeviceDialog, EscapeKey, PlazaCall, RemoteAudio, useEscape, VideoEl } from './PlazaCall'
import type { CallMember, Devices } from './PlazaCall'
import { PlazaRtc } from '../../plazaRtc'
import { PiecePreview, PlazaScene, plazaVariants, STRETCH, WallPreview } from './PlazaScene'
import { PlazaWalker } from './PlazaWalker'
import { useAppearance } from '../../theme'
import { CharStylePicker, MyCharacterEditor } from '../chat/Companion'
import { PlazaXmas } from './PlazaXmas'
import { PlazaDuel } from './PlazaDuel'
import { imageToDataUrl, recordVoice } from '../../plazaMedia'
import type { Recording } from '../../plazaMedia'

interface LogLine {
  key: number
  name: string
  text: string
  /** imagen o nota de voz; no se guarda en el historial local (pesa demasiado) */
  attach?: SocialAttach
  mine?: boolean
  all?: boolean
  /** mensaje privado */
  priv?: boolean
  /** con quién es el privado (el otro, sea quien lo envía o quien lo recibe): sirve para responder con un clic */
  peer?: string
  system?: boolean
}

interface Spot {
  x: number
  y: number
  tx: number
  ty: number
  vx: number
  vy: number
  /** instante (ms) del último mensaje de posición: la proyección por velocidad parte de ahí */
  at: number
  /** sentado, según avisa quien se sienta (así todos lo ven igual) */
  sit: boolean
}

const mk = (x: number, y: number, sit = false): Spot => ({ x, y, tx: x, ty: y, vx: 0, vy: 0, at: performance.now(), sit })

/** Mascota: la de otra persona se suaviza hacia lo que ella emite; la propia la simulamos aquí (tx/ty = destino, wait = descanso hasta). */
interface PetSpot {
  x: number
  y: number
  tx: number
  ty: number
  vx: number
  vy: number
  at: number
  wait: number
  has: boolean
  walking: boolean
  /** vuela (solo la cotorra la dibuja): se activa al ir deprisa y se suelta al frenar, con histéresis */
  fly?: boolean
  sent: number
  /** idle · sit · sleep · eat (la propia lo decide aquí; la ajena lo recibe) */
  st: string
  /** estado emitido por última vez, para avisar al cambiar */
  stSent: string
  /** desde cuándo está parada (para sentarse y dormirse) */
  rest: number
  /** hacia dónde mira: r = derecha */
  face: 'l' | 'r'
  /** lado del dueño en el que va (-1 izquierda, 1 derecha) */
  side: number
  /** desde cuándo está bloqueada contra una pared */
  stuck: number
}
const mkPet = (x: number, y: number): PetSpot => ({ x, y, tx: x, ty: y, vx: 0, vy: 0, at: performance.now(), wait: 0, has: false, walking: false, sent: 0, st: 'idle', stSent: 'idle', rest: performance.now(), face: 'r', side: -1, stuck: 0 })

/** Orden puntual a tu mascota: ir a su cama a dormir (con `until` es una siesta) o comer un premio. */
type PetAct = { k: 'bed'; until?: number } | { k: 'eat'; until: number } | { k: 'sleep' } | { k: 'fetch'; x: number; y: number; got: boolean; until: number }

/** Sentado = clavado en el centro de un asiento; pisar la silla caminando no cuenta. */
const snappedSeat = (x: number, y: number): boolean => seatAt(x, y) && Math.abs(x - (Math.floor(x) + 0.5)) < 0.05 && Math.abs(y - (Math.floor(y) + 0.6)) < 0.05

/** Aviso sonoro breve (sin archivos: dos notas con WebAudio). */
let audio: AudioContext | null = null
function beep(freqs: number[]): void {
  try {
    audio ??= new AudioContext()
    const a = audio
    const t0 = a.currentTime
    freqs.forEach((f, i) => {
      const o = a.createOscillator()
      const g = a.createGain()
      const t = t0 + i * 0.11
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(0.08, t + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2)
      o.connect(g).connect(a.destination)
      o.start(t)
      o.stop(t + 0.22)
    })
  } catch {
    /* sin audio disponible */
  }
}

/** La sala de reuniones es el recinto de la izquierda (hasta el tabique): ahí se hacen las llamadas. */
/** Cada sala (despacho, reuniones, oficina) es estanca: dentro de una, el alcance de la voz y del chat acaba en sus paredes. */
const sealedBetween = (ax: number, ay: number, bx: number, by: number): boolean => plazaLightZone(ax, ay) !== plazaLightZone(bx, by)
const inMeetingRoom =(x: number, y: number): boolean => x < 9 && y >= 1 && y < PLAZA_ROOMS_Y
/** Para empezar a oírse hay que estar a PLAZA_HEARING; para dejar de oírse, un poco más (así no parpadea en el borde). */
const HEAR_OUT = PLAZA_HEARING + 1.5

/** Sonido de la mascota al pincharla, según el animal (WebAudio, sin archivos). */
function petSound(kind: string): void {
  try {
    audio ??= new AudioContext()
    const a = audio
    const t0 = a.currentTime + 0.01
    // nota con envolvente; `to` desliza la frecuencia
    const note = (f: number, at: number, dur: number, type: OscillatorType, vol: number, to?: number): void => {
      const o = a.createOscillator()
      const g = a.createGain()
      const t = t0 + at
      o.type = type
      o.frequency.setValueAtTime(f, t)
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(vol, t + 0.015)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      o.connect(g).connect(a.destination)
      o.start(t)
      o.stop(t + dur + 0.02)
    }
    switch (kind) {
      case '🐱': note(700, 0, 0.35, 'triangle', 0.12, 1000); note(1000, 0.3, 0.3, 'triangle', 0.1, 500); break // miau
      case '🐶': note(300, 0, 0.1, 'sawtooth', 0.1, 180); note(320, 0.16, 0.12, 'sawtooth', 0.1, 190); break // guau guau
      case '🐰': note(1200, 0, 0.05, 'square', 0.05); note(1300, 0.08, 0.05, 'square', 0.05); break
      case '🐥': note(1800, 0, 0.07, 'sine', 0.1, 2400); note(2200, 0.1, 0.07, 'sine', 0.1, 2800); note(2000, 0.2, 0.07, 'sine', 0.1, 2600); break // pío
      case '🦊': note(500, 0, 0.12, 'sawtooth', 0.08, 1400); note(1400, 0.12, 0.2, 'sawtooth', 0.07, 700); break
      case '🐹': note(1500, 0, 0.05, 'square', 0.05); note(1700, 0.07, 0.05, 'square', 0.05); note(1900, 0.14, 0.05, 'square', 0.05); break
      case '🐭': note(2400, 0, 0.08, 'sine', 0.07, 3200); note(2700, 0.12, 0.1, 'sine', 0.07, 2100); break // iii iii
      case '🐢': note(160, 0, 0.3, 'sine', 0.14, 120); break
      case '🦜': note(1500, 0, 0.08, 'square', 0.06, 2100); note(1900, 0.1, 0.08, 'square', 0.06, 1400); note(1700, 0.22, 0.1, 'square', 0.05, 2300); break // ¡cra cra!
      case '⚡': note(1900, 0, 0.07, 'square', 0.06, 2600); note(2300, 0.09, 0.09, 'square', 0.06, 1700); break // ¡pika!
      case '🐲': note(120, 0, 0.5, 'sawtooth', 0.12, 70); note(90, 0.05, 0.5, 'square', 0.06, 60); break
      default: note(880, 0, 0.1, 'sine', 0.1); note(1175, 0.1, 0.14, 'sine', 0.1)
    }
  } catch {
    /* sin audio disponible */
  }
}

/** Sonido propio de cada emote, sintetizado con WebAudio (sin archivos). */
function emoteSound(emoji: string): void {
  try {
    audio ??= new AudioContext()
    const a = audio
    const t0 = a.currentTime + 0.01
    const out = a.createGain()
    out.gain.value = 0.9
    out.connect(a.destination)
    // nota con envolvente; `to` desliza la frecuencia
    const note = (f: number, at: number, dur: number, type: OscillatorType, vol: number, to?: number): void => {
      const o = a.createOscillator()
      const g = a.createGain()
      const t = t0 + at
      o.type = type
      o.frequency.setValueAtTime(f, t)
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(vol, t + 0.015)
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
      o.connect(g).connect(out)
      o.start(t)
      o.stop(t + dur + 0.02)
    }
    // ráfaga de ruido filtrado (palmas, confeti)
    const burst = (at: number, dur: number, freq: number, vol: number): void => {
      const n = Math.floor(a.sampleRate * dur)
      const buf = a.createBuffer(1, n, a.sampleRate)
      const d = buf.getChannelData(0)
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2
      const s = a.createBufferSource()
      const f = a.createBiquadFilter()
      const g = a.createGain()
      s.buffer = buf
      f.type = 'bandpass'
      f.frequency.value = freq
      f.Q.value = 0.9
      g.gain.value = vol
      s.connect(f).connect(g).connect(out)
      s.start(t0 + at)
    }
    switch (emoji) {
      case '👋': // «hola»: dos notas que suben
        note(520, 0, 0.16, 'sine', 0.2, 700)
        note(700, 0.17, 0.26, 'sine', 0.22, 940)
        break
      case '👏': // aplauso: palmadas con ritmo
        for (let i = 0; i < 6; i++) burst(i * 0.11 + (i % 2) * 0.02, 0.07, 1800 + (i % 3) * 400, 1.1)
        break
      case '😂': // risa: «ja ja ja» que baja
        for (let i = 0; i < 5; i++) note(520 - i * 28, i * 0.12, 0.09, 'square', 0.07, 400 - i * 28)
        break
      case '❤️': // campanita suave
        note(659, 0, 0.5, 'sine', 0.2)
        note(988, 0.12, 0.7, 'sine', 0.14)
        note(1319, 0.12, 0.7, 'sine', 0.06)
        break
      case '🎉': // fanfarria con confeti
        ;[523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.07, 0.28, 'triangle', 0.18))
        burst(0.28, 0.35, 5200, 0.7)
        break
      case '☕': // sorbo: burbujeo grave
        for (let i = 0; i < 4; i++) note(180 + i * 40, i * 0.09, 0.12, 'sine', 0.2, 360 + i * 60)
        break
      default:
        note(880, 0, 0.15, 'sine', 0.15)
    }
  } catch {
    /* sin audio disponible */
  }
}

const DEV_KEY = 'plaza-devices'
function loadDevices(): Devices {
  try {
    return JSON.parse(localStorage.getItem(DEV_KEY) ?? '{}') as Devices
  } catch {
    return {}
  }
}

const POS_KEY = 'plaza-pos'
const ROOM_KEY = 'plaza-room'
const PET_KEY = 'plaza-pet'
function loadPet(): SocialPet | null {
  try {
    const p = JSON.parse(localStorage.getItem(PET_KEY) ?? 'null') as SocialPet | null
    return p && PET_KINDS.includes(p.kind) ? { ...p, mode: p.mode ?? 'sigue' } : null
  } catch {
    return null
  }
}

const PET_MODE_LABEL: Record<NonNullable<SocialPet['mode']>, string> = { sigue: '🚶 Me sigue', libre: '🐾 Libre', quieta: '🛑 Quieta' }

/** Armario de la mascota: vista previa y miniaturas de gorro, ropa y cuello, más el conjunto navideño de un clic. */
function PetWardrobe({ pet, onChange }: { pet: SocialPet; onChange: (p: SocialPet) => void }): ReactNode {
  const groups: Array<{ key: 'hat' | 'wear' | 'neck'; title: string; list: Array<[string, string]> }> = [
    { key: 'hat', title: 'Gorro y adornos', list: PET_HATS },
    { key: 'wear', title: 'Ropa', list: PET_WEARS },
    { key: 'neck', title: 'Cuello', list: PET_NECKS }
  ]
  const xmas = pet.hat === PET_XMAS.hat && pet.wear === PET_XMAS.wear && pet.neck === PET_XMAS.neck
  return (
    <div className="pet-wardrobe">
      <div className="pw-top">
        <span className="pw-stage"><PetFigure kind={pet.kind} look={pet} /></span>
        <div className="pw-acts">
          <button type="button" className={`pw-xmas ${xmas ? 'on' : ''}`} aria-pressed={xmas} onClick={() => onChange(xmas ? { ...pet, hat: undefined, wear: undefined, neck: undefined } : { ...pet, ...PET_XMAS })}>
            🎄 Conjunto navideño
          </button>
          <button type="button" className="btn sm" onClick={() => onChange({ ...pet, hat: undefined, wear: undefined, neck: undefined })}>Quitar todo</button>
        </div>
      </div>
      {groups.map((g) => (
        <div key={g.key} className="pw-group">
          <span className="pw-lbl">{g.title}</span>
          <div className="tm-thumbs pw-thumbs" role="listbox">
            {g.list.map(([id, label]) => {
              const cur = pet[g.key] ?? 'ninguno'
              return (
                <button key={id} type="button" role="option" aria-selected={cur === id} className={`tm-thumb ${cur === id ? 'on' : ''}`} title={label} onClick={() => onChange({ ...pet, [g.key]: id === 'ninguno' ? undefined : id })}>
                  <span className="tm-th-art pw-art"><PetFigure kind={pet.kind} look={{ [g.key]: id }} /></span>
                  <span className="tm-th-name">{label}</span>
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

/** Crear o quitar tu mascota: animal, nombre y qué hace (seguirte, andar libre o quedarse quieta); «Llamar» la trae a tu lado. */
function PetEditor({ pet, onChange, onCall }: { pet: SocialPet | null; onChange: (p: SocialPet | null) => void; onCall: () => void }): ReactNode {
  return (
    <div className="pet-edit">
      <h4>Mi mascota</h4>
      <div className="pet-kinds">
        {PET_KINDS.map((k) => (
          <button key={k} type="button" className={pet?.kind === k ? 'on' : ''} aria-pressed={pet?.kind === k} onClick={() => onChange({ ...pet, kind: k, name: pet?.name ?? '' })}>
            {k}
          </button>
        ))}
      </div>
      {pet && (
        <div className="pet-kinds">
          {(Object.keys(PET_MODE_LABEL) as Array<keyof typeof PET_MODE_LABEL>).map((m) => (
            <button key={m} type="button" className={(pet.mode ?? 'sigue') === m ? 'on' : ''} aria-pressed={(pet.mode ?? 'sigue') === m} style={{ fontSize: 13 }} onClick={() => onChange({ ...pet, mode: m })}>
              {PET_MODE_LABEL[m]}
            </button>
          ))}
          <button type="button" style={{ fontSize: 13 }} onClick={onCall} title="La mascota viene a tu lado y te sigue (tecla C)">
            📣 Llamar
          </button>
        </div>
      )}
      {pet && hasPetWardrobe(pet.kind) && <PetWardrobe pet={pet} onChange={onChange} />}
      {pet && (
        <div className="pet-row">
          <input placeholder="Nombre de tu mascota" value={pet.name} maxLength={20} onChange={(e) => onChange({ ...pet, name: e.target.value })} />
          <button type="button" className="btn" onClick={() => onChange(null)}>
            Quitar mascota
          </button>
        </div>
      )}
    </div>
  )
}
// solo se escribe en el DOM si el valor cambia: tocar atributos/variables CSS cada fotograma invalida estilos de todo el SVG del personaje
const setData = (el: HTMLElement, k: string, v: string): void => {
  if (el.dataset[k] !== v) el.dataset[k] = v
}
const setVar = (el: HTMLElement, k: string, v: string): void => {
  if (el.style.getPropertyValue(k) !== v) el.style.setProperty(k, v)
}
const setStyle = (el: HTMLElement, k: 'zIndex' | 'opacity', v: string): void => {
  if (el.style[k] !== v) el.style[k] = v
}
/** Última posición guardada, si sigue siendo un sitio libre en la oficina actual. */
function lastPos(): { x: number; y: number; sit?: boolean } | undefined {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null') as { x: number; y: number; sit?: boolean } | null
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) && !plazaBlocked(p.x, p.y) ? p : undefined
  } catch {
    return undefined
  }
}

const STATUS_LABEL: Record<PresenceStatus, string> = { disponible: 'Disponible', ocupado: 'Ocupado', reunion: 'En reunión', fuera: 'Fuera' }
const EMOTES = ['👋', '👏', '🕺', '🎉', '🤷', '🤔', '😂', '❤️', '☕']
/** Emotes que además animan al personaje (clase data-gest en el CSS) y cuánto dura cada gesto. */
const GESTURE: Record<string, { name: string; ms: number }> = {
  '👋': { name: 'wave', ms: 2800 }, '🕺': { name: 'dance', ms: 4200 }, '👏': { name: 'clap', ms: 2400 },
  '🎉': { name: 'cheer', ms: 2800 }, '🤷': { name: 'shrug', ms: 1700 }, '🤔': { name: 'think', ms: 2800 },
}
const LOG_KEY = 'plaza-chat-log'
const PREFS_KEY = 'plaza-prefs'

function loadLog(): LogLine[] {
  try {
    return (JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]') as LogLine[]).slice(-60)
  } catch {
    return []
  }
}
function loadPrefs(): { status: PresenceStatus; shareTask: boolean; sound: boolean } {
  try {
    return { status: 'disponible', shareTask: false, sound: true, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as object) }
  } catch {
    return { status: 'disponible', shareTask: false, sound: true }
  }
}

const SPEED = 5 // celdas por segundo
const ACCEL = 28 // celdas/s²: arranque y frenado en ~0,18 s en vez de en seco
const DIRS: Record<string, 'l' | 'r' | 'u' | 'd'> = { ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r', ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd' }

/** Los pies ocupan una caja pequeña: se puede pasar pegado a una mesa sin quedarse trabado. */
const free = (x: number, y: number): boolean => !(plazaBlocked(x - 0.3, y - 0.2) || plazaBlocked(x + 0.3, y - 0.2) || plazaBlocked(x - 0.3, y + 0.2) || plazaBlocked(x + 0.3, y + 0.2))

/** Ruta por celdas libres (BFS en 4 direcciones) para que la mascota rodee muebles y paredes; devuelve centros de celda, sin la de salida. */
const petPath = (fx: number, fy: number, tx: number, ty: number): Array<{ x: number; y: number }> | null => {
  const sx = Math.min(PLAZA_COLS - 1, Math.max(0, Math.floor(fx)))
  const sy = Math.min(PLAZA_ROWS - 1, Math.max(0, Math.floor(fy)))
  const ex = Math.min(PLAZA_COLS - 1, Math.max(0, Math.floor(tx)))
  const ey = Math.min(PLAZA_ROWS - 1, Math.max(0, Math.floor(ty)))
  const prev = new Int32Array(PLAZA_COLS * PLAZA_ROWS).fill(-2)
  const q = [sy * PLAZA_COLS + sx]
  prev[q[0]] = -1
  for (let i = 0; i < q.length; i++) {
    const c = q[i]
    const cx = c % PLAZA_COLS
    const cy = Math.floor(c / PLAZA_COLS)
    if (cx === ex && cy === ey) {
      const out: Array<{ x: number; y: number }> = []
      for (let k = c; prev[k] !== -1; k = prev[k]) out.push({ x: (k % PLAZA_COLS) + 0.5, y: Math.floor(k / PLAZA_COLS) + 0.5 })
      return out.reverse()
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || ny < 0 || nx >= PLAZA_COLS || ny >= PLAZA_ROWS) continue
      const n = ny * PLAZA_COLS + nx
      if (prev[n] !== -2 || !free(nx + 0.5, ny + 0.5)) continue
      prev[n] = c
      q.push(n)
    }
  }
  return null
}

/** Ruta de la mascota en curso: se reutiliza hasta que cambie la celda de destino o pasen 0,6 s (tú y los destinos os movéis). */
interface PetNav { path: Array<{ x: number; y: number }>; to: { x: number; y: number } | null; repath: number; blocked: boolean }

/** Siguiente punto del camino más corto hacia (tx, ty). Sin camino posible se queda donde está: nunca intenta cruzar una pared. */
function petNext(nav: PetNav, fx: number, fy: number, tx: number, ty: number, now: number): { x: number; y: number } {
  const newCell = !nav.to || Math.floor(nav.to.x) !== Math.floor(tx) || Math.floor(nav.to.y) !== Math.floor(ty)
  if (newCell || now > nav.repath) {
    const p = petPath(fx, fy, tx, ty)
    nav.path = p ?? []
    nav.blocked = p === null
    nav.to = { x: tx, y: ty }
    nav.repath = now + 600
  }
  while (nav.path.length && Math.hypot(nav.path[0].x - fx, nav.path[0].y - fy) < 0.3) nav.path.shift()
  if (nav.blocked) return { x: fx, y: fy }
  return nav.path[0] ?? { x: tx, y: ty }
}

/** Asientos: silla (C) y sofá (S). Quien se queda quieto sobre uno se ve sentado; los demás lo deducen igual, sin protocolo nuevo. */
const SEATS = 'CHJS'
const seatAt = (x: number, y: number): boolean => SEATS.includes(plazaTile(x, y))

/** Dónde descansa la mascota de quien no está: en su cama si está dentro de su oficina; si no, junto al centro. */
function petRest(room: number, pet: SocialPet): { x: number; y: number } | null {
  const b = pet.bed
  if (b && plazaTile(b.x + 0.5, b.y + 0.5) === 'q' && plazaLightZone(b.x + 0.5, b.y + 0.5) === room) return { x: b.x + 0.5, y: b.y + 0.85 }
  const rc = plazaOfficeRect(room)
  const cx = (rc.x0 + rc.x1) / 2
  const cy = (rc.y0 + rc.y1) / 2
  let best: { x: number; y: number } | null = null
  for (let y = rc.y0 + 0.5; y < rc.y1; y++)
    for (let x = rc.x0 + 0.5; x < rc.x1; x++) {
      if (!free(x, y) || seatAt(x, y) || plazaLightZone(x, y) !== room) continue
      if (!best || Math.hypot(x - cx, y - cy) < Math.hypot(best.x - cx, best.y - cy)) best = { x, y }
    }
  return best
}

/** Aviso de tecla sobre algo con lo que puedes interactuar desde donde estás. */
interface Hint { k: string; key: string; x: number; y: number }
function calcHints(px: number, py: number): Hint[] {
  const out: Hint[] = []
  const cx = Math.floor(px)
  const cy = Math.floor(py)
  const near = (test: (x: number, y: number) => boolean, r: number, max: number): { x: number; y: number } | null => {
    let best: { x: number; y: number } | null = null
    let bd = max
    for (let y = Math.max(0, cy - r); y <= Math.min(PLAZA_ROWS - 1, cy + r); y++)
      for (let x = Math.max(0, cx - r); x <= Math.min(PLAZA_COLS - 1, cx + r); x++) {
        if (!test(x, y)) continue
        const d = Math.hypot(x + 0.5 - px, y + 0.5 - py)
        if (d < bd) { bd = d; best = { x, y } }
      }
    return best
  }
  if (snappedSeat(px, py)) return out
  const seat = nearSeat(px, py)
  if (seat) out.push({ k: 'seat', key: 'E', x: seat.x, y: Math.floor(seat.y) - 0.35 })
  else {
    // mismas reglas que toggleDoor (E): la puerta más cercana a menos de 2,2 celdas
    const d = near((x, y) => y > 0 && PLAZA_MAP[y]?.[x] === 'O', 2, 2.2)
    if (d) {
      // el aviso va sobre la hoja más alta del paso
      let top = d.y
      while (PLAZA_MAP[top - 1]?.[d.x] === 'O') top--
      // y centrado sobre todo el paso si es una puerta doble (hojas contiguas en la fila)
      // (mismas reglas que toggleDoor: cerca del centro se abren las dos hojas, cerca de una sola, esa)
      let hx = d.x + 0.5
      for (const dx of [-1, 1])
        if (PLAZA_MAP[d.y]?.[d.x + dx] === 'O' && Math.abs(px - (dx < 0 ? d.x : d.x + 1)) < 0.6) hx = d.x + (dx < 0 ? 0 : 1)
      out.push({ k: 'door', key: 'E', x: hx, y: top - 0.45 })
    }
  }
  const lamp = near((x, y) => PLAZA_LAMPS.includes(plazaEff(x, y)) && plazaLightZone(x, y) !== 0, 3, 2.8)
  if (lamp) out.push({ k: 'lamp', key: 'L', x: lamp.x + 0.5, y: lamp.y - 0.7 })
  const pc = near((x, y) => isDeskChar(PLAZA_MAP[y]?.[x] ?? '.'), 2, 2.2)
  if (pc) out.push({ k: 'pc', key: 'P', x: pc.x + 0.5, y: pc.y - 0.5 })
  return out
}

/** El asiento más cercano al alcance (centro de la celda a menos de 1,4). */
function nearSeat(x: number, y: number): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null
  let bd = 1.4
  for (let cy = Math.floor(y) - 2; cy <= Math.floor(y) + 2; cy++)
    for (let cx = Math.floor(x) - 2; cx <= Math.floor(x) + 2; cx++) {
      if (!seatAt(cx, cy)) continue
      const d = Math.hypot(cx + 0.5 - x, cy + 0.5 - y)
      if (d < bd) {
        bd = d
        best = { x: cx + 0.5, y: cy + 0.6 }
      }
    }
  return best
}

/** Contorno de una zona de luz con las estancias propias de dentro recortadas (evenodd). */
function zonePath(z: number): string {
  const rc = (r: { x0: number; y0: number; x1: number; y1: number }): string => `M${r.x0} ${r.y0}H${r.x1}V${r.y1}H${r.x0}Z`
  return rc(plazaDarkRect(z)) + plazaLightHoles(z).map(rc).join('')
}

/** Hacia dónde mira quien está sentado: al escritorio o la mesa que tiene delante, o de frente en un sofá. */
function seatFacing(x: number, y: number): ChairFace {
  return chairFacing(PLAZA_MAP, x, y)
}

/** Al levantarse: la celda libre más cercana que no sea otro asiento. */
function standUp(s: Spot): void {
  const cx = Math.floor(s.x)
  const cy = Math.floor(s.y)
  for (const [dx, dy] of [[0, 1], [0, -1], [-1, 0], [1, 0], [0, 2], [-1, 1], [1, 1]] as const) {
    const nx = cx + dx + 0.5
    const ny = cy + dy + 0.6
    if (free(nx, ny) && !seatAt(nx, ny)) {
      Object.assign(s, { x: nx, y: ny, vx: 0, vy: 0 })
      return
    }
  }
}

// v3: nuevos materiales y muebles; los diseños guardados antes vuelven al de serie
const LAYOUT_KEY = 'plaza-layout-v5'
interface Tool {
  /** capa que modifica: objetos o suelo */
  layer: 'obj' | 'floor' | 'move' | 'rot' | 'del' | 'scr' | 'acc' | 'mon'
  ch: string
  label: string
}
/** Paleta del editor por grupos. La fila de entrada no admite piezas que bloqueen el paso. */
const PALETTE: Array<{ group: string; tools: Tool[] }> = [
  { group: 'Edición', tools: [{ layer: 'del', ch: '', label: '🧽 Borrador' }, { layer: 'move', ch: '', label: '✋ Mover pieza' }, { layer: 'rot', ch: '', label: '↻ Girar (frente/espalda/90°) · ventana y puerta' },{ layer: 'scr', ch: '', label: '🖥 Diseño de pantalla' }, { layer: 'acc', ch: '1', label: '⌨ Teclado en escritorio' }, { layer: 'acc', ch: '2', label: '🖱 Alfombrilla en escritorio' }, { layer: 'acc', ch: '8', label: '🪴 Planta sobre el escritorio' },{ layer: 'mon', ch: '1', label: '🖥 Monitor en escritorio vacío' }, { layer: 'mon', ch: '2', label: '🖥🖥 Monitor doble en escritorio vacío' }, { layer: 'mon', ch: '3', label: '💻 Portátil en escritorio vacío' }] },
  {
    group: 'Paredes y puertas',
    tools: [
      { layer: 'obj', ch: '#', label: 'Pared' },
      { layer: 'obj', ch: 'E', label: 'Ladrillo' },
      { layer: 'obj', ch: 'w', label: 'Panel de madera (comedor)' },
      { layer: 'obj', ch: 't', label: 'Azulejo (cocina)' },
      { layer: 'obj', ch: 'G', label: 'Cristal' },
      { layer: 'obj', ch: 'N', label: 'Ventana' },
      { layer: 'obj', ch: 'Q', label: 'Pizarra' },
      { layer: 'obj', ch: 'R', label: 'Cuadro' },
      { layer: 'obj', ch: 'r', label: 'Reloj' },
      { layer: 'obj', ch: 'j', label: 'Póster' },
      { layer: 'obj', ch: 'f', label: 'Guirnalda' },
      { layer: 'obj', ch: 'k', label: 'Aplique de pared' },
      { layer: 'obj', ch: 'O', label: 'Puerta' },
      { layer: 'obj', ch: '.', label: 'Borrar' }
    ]
  },
  {
    group: 'Escritorios y pantallas',
    tools: [
      { layer: 'obj', ch: 'T', label: 'Doble pantalla' },
      { layer: 'obj', ch: 'U', label: 'Portátil' },
      { layer: 'obj', ch: 'W', label: 'Gaming' },
      { layer: 'obj', ch: 'D', label: 'Escritorio vacío (horizontal)' },
      { layer: 'obj', ch: 'I', label: 'Escritorio vacío (vertical)' },
      { layer: 'obj', ch: 'V', label: 'Pantalla de pie' }
    ]
  },
  {
    group: 'Sillas y mesas',
    tools: [
      { layer: 'obj', ch: 'C', label: 'Silla oficina' },
      { layer: 'obj', ch: 'H', label: 'Silla gamer' },
      { layer: 'obj', ch: 'J', label: 'Taburete' },
      { layer: 'obj', ch: 'M', label: 'Mesa' },
      { layer: 'obj', ch: 'm', label: 'Mesa redonda' },
      { layer: 'obj', ch: 'n', label: 'Mesita' },
      { layer: 'obj', ch: 'S', label: 'Sofá' },
      { layer: 'obj', ch: 'B', label: 'Estantería' },
      { layer: 'obj', ch: 'K', label: 'Mostrador' }
    ]
  },
  {
    group: 'Cocina y ocio',
    tools: [
      { layer: 'obj', ch: '1', label: 'Nevera' },
      { layer: 'obj', ch: '5', label: 'Fregadero (2 casillas)' },
      { layer: 'obj', ch: '6', label: 'Cocina (2 casillas)' },
      { layer: 'obj', ch: '2', label: 'Dispensador de agua' },
      { layer: 'obj', ch: '3', label: 'Máquina expendedora (2 casillas)' },
      { layer: 'obj', ch: '$', label: 'Expositor de snacks' },
      { layer: 'obj', ch: '=', label: 'Vitrina de pasteles (2 casillas)' },
      { layer: 'obj', ch: '+', label: 'Botellero (3 casillas)' },
      { layer: 'obj', ch: '%', label: 'Mesa de comedor con sillas (3 casillas)' },
      { layer: 'obj', ch: '&', label: 'Mesa redonda con silla (2 casillas)' },
      { layer: 'obj', ch: '7', label: 'Billar (3 casillas)' },
      { layer: 'obj', ch: '8', label: 'Futbolín (3 casillas)' },
      { layer: 'obj', ch: '9', label: 'Ping-pong (4 casillas)' },
      { layer: 'obj', ch: '4', label: 'Pizarra móvil (2 casillas)' },
      { layer: 'obj', ch: '@', label: 'Pizarra de caballete' },
      { layer: 'obj', ch: '0', label: 'Papelera de reciclaje' }
    ]
  },
  {
    group: 'Plantas',
    tools: [
      { layer: 'obj', ch: 'P', label: 'Monstera' },
      { layer: 'obj', ch: 'F', label: 'Helecho' },
      { layer: 'obj', ch: 'Y', label: 'Cactus' },
      { layer: 'obj', ch: 'A', label: 'Ficus' },
      { layer: 'obj', ch: 'Z', label: 'Flores' },
      { layer: 'obj', ch: 'p', label: 'Palmera' },
      { layer: 'obj', ch: 'b', label: 'Bambú' },
      { layer: 'obj', ch: 'u', label: 'Suculenta' }
    ]
  },
  {
    group: 'Decoración',
    tools: [
      { layer: 'obj', ch: 'X', label: 'Lámpara de sala (alumbra toda la sala)' },
      { layer: 'obj', ch: 'L', label: 'Lámpara de pie' },
      { layer: 'obj', ch: 'l', label: 'Lámpara de mesa' },
      { layer: 'obj', ch: 'i', label: 'Impresora' },
      { layer: 'obj', ch: 'y', label: 'Teclado' },
      { layer: 'obj', ch: 'o', label: 'Alfombrilla' },
      { layer: 'obj', ch: 'q', label: 'Cama de mascota' }
    ]
  },
  {
    group: 'Navidad',
    tools: [
      { layer: 'obj', ch: 'a', label: 'Árbol de Navidad' },
      { layer: 'obj', ch: 'e', label: 'Muñeco de nieve' },
      { layer: 'obj', ch: 's', label: 'Reno' },
      { layer: 'obj', ch: 'c', label: 'Bastones de caramelo' },
      { layer: 'obj', ch: 'g', label: 'Regalos' },
      { layer: 'obj', ch: 'h', label: 'Muérdago' },
      { layer: 'obj', ch: 'd', label: 'Chimenea' },
      { layer: 'obj', ch: 'v', label: 'Trineo' },
      { layer: 'obj', ch: 'x', label: 'Casita de jengibre' },
      { layer: 'obj', ch: 'z', label: 'Globo de nieve' },
      { layer: 'obj', ch: '^', label: 'Flor de Pascua' }
    ]
  },
  {
    group: 'Suelo',
    tools: [
      { layer: 'floor', ch: '.', label: 'Moqueta' },
      { layer: 'floor', ch: 'w', label: 'Madera' },
      { layer: 'floor', ch: 't', label: 'Baldosa' },
      { layer: 'floor', ch: 'g', label: 'Césped' },
      { layer: 'floor', ch: 'c', label: 'Cocina (damero)' },
      { layer: 'floor', ch: 'd', label: 'Comedor (parqué)' },
      { layer: 'floor', ch: 's', label: 'Sala común (moqueta clara)' },
      { layer: 'floor', ch: 'r', label: 'Alfombra violeta' },
      { layer: 'floor', ch: 'u', label: 'Alfombra roja' },
      { layer: 'floor', ch: 'v', label: 'Alfombra azul' },
      { layer: 'floor', ch: 'y', label: 'Alfombra verde' },
      { layer: 'floor', ch: 'o', label: 'Alfombra crema' }
    ]
  }
]
/** Color de muestra de cada suelo en el catálogo. */
const FLOOR_SWATCH: Record<string, string> = { '.': '#3b3550', w: '#a9764a', t: '#8d93a3', g: '#4a9a52', r: '#5a4f8a', c: '#e4e8ec', d: '#6b4428', s: '#b8a994', u: '#a83a46', v: '#3a5a9a', y: '#3f8a58', o: '#d9c9a3' }
const PASSAGE_ROW = Math.floor(PLAZA_SPAWN.y)
const BLOCKING = PLAZA_BLOCKERS

/** Pieza de varias celdas seguidas (escritorio, sofá…) que se mueve entera; `off` es la celda agarrada. */
interface Drag {
  ch: string
  x0: number
  y: number
  n: number
  off: number
}
interface Ghost {
  x: number
  y: number
  n: number
  ok: boolean
}
const MAX_UNDO = 60
/** Piezas que se dibujan como un solo mueble cuando hay varias celdas seguidas (igual que en la escena). */
const MERGEABLE = 'TUWSBMKCHJmD'
/** Puntero de goma de borrar (SVG en línea); el punto activo es la esquina inferior izquierda. */
const ERASER_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'><g transform='rotate(-35 16 17)'><rect x='3' y='10' width='26' height='14' rx='3' fill='#ff8ab8' stroke='#12142a' stroke-width='2'/><rect x='3' y='10' width='10' height='14' rx='3' fill='#f4f6fc' stroke='#12142a' stroke-width='2'/></g></svg>"
const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(ERASER_SVG)}") 5 27, crosshair`
/** Cuánto sigue encendida la luz de un despacho tras quedarse sin nadie dentro. */

const current = (): PlazaLayout => ({ obj: [...PLAZA_MAP], floor: [...PLAZA_FLOOR], rot: [...PLAZA_ROT] })
const sameLayout = (a: PlazaLayout, b: PlazaLayout): boolean => a.obj.join() === b.obj.join() && a.floor.join() === b.floor.join() && (a.rot ?? []).join() === (b.rot ?? []).join()

function loadLayout(): PlazaLayout {
  try {
    return applyPlazaLayout(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null')) ?? current()
  } catch {
    return current()
  }
}

/** Mapa de colocación del modo edición: verde = se puede, ámbar = sustituye lo que hay, rojo = no se puede. Depende de la herramienta elegida. */
const PlacementMap = memo(function PlacementMap({ layout, layer, ch }: { layout: PlazaLayout; layer: Tool['layer']; ch: string }): ReactNode {
  const cells: ReactNode[] = []
  for (let y = 0; y < PLAZA_ROWS; y++) {
    for (let x = 0; x < PLAZA_COLS; x++) {
      const o = layout.obj[y]?.[x] ?? '.'
      const isWall = PLAZA_WALLS.includes(o) && o !== 'O'
      let k: 'ok' | 'swap' | 'no' | null = null
      if (layer === 'obj') {
        const blocked = (y === PASSAGE_ROW && BLOCKING.includes(ch)) || (y === 0 && ch !== '.' && !PLAZA_WALLS.includes(ch))
        k = blocked ? 'no' : o !== '.' && o !== ch && !(y === 0 && o === '#') ? 'swap' : o === ch ? null : 'ok'
        // una pared o pieza que no sea de pared tampoco se coloca sobre el pasillo central
      } else if (layer === 'floor') k = isWall ? 'no' : 'ok'
      else if (layer === 'move') k = o !== '.' && !(y === 0 && o === '#') ? 'ok' : null
      else if (layer === 'rot') k = o !== '.' && !PLAZA_WALLS.includes(o) ? 'ok' : null
      else if (layer === 'scr' || layer === 'acc') k = isDeskChar(o) ? 'ok' : null
      else if (layer === 'mon') k = 'DI'.includes(o) && o !== '.' ? 'ok' : null
      else if (layer === 'del') k = (o !== '.' && !(y === 0 && o === '#')) || (layout.floor[y]?.[x] ?? '.') !== '.' ? 'swap' : null
      if (k) cells.push(<rect key={`${x},${y}`} x={x} y={y} width="1" height="1" className={`pv-${k}`} />)
    }
  }
  return (
    <svg className="plaza-valid" viewBox={`0 0 ${PLAZA_COLS} ${PLAZA_ROWS}`} preserveAspectRatio="none" aria-hidden="true">
      {cells}
    </svg>
  )
})

/** Oficina compartida: caminas con WASD o las flechas y solo oyes a quien tienes cerca. */
export interface PlazaStats { online: number; focus: number; msgs: number; tasks: number; mention: { who: string; text: string; peer?: string } | null }

/** Petición externa (desde la cabecera de Social) para responder en privado a alguien. `n` cambia en cada clic. */
export interface PlazaReplyReq { peer: string; n: number }

export function PlazaRoom({ myId, onStats, replyReq }: { myId: string; onStats?: (s: PlazaStats) => void; replyReq?: PlazaReplyReq | null }): ReactNode {
  const { charStyle } = useAppearance()
  const [layout, setLayout] = useState<PlazaLayout>(loadLayout)
  const [editing, setEditing] = useState(false)
  useEscape(() => setEditing(false), editing)
  // el estilo de dibujo se elige en Apariencia (o desde el botón «Personaje»): se publica a los demás al cambiar
  const [pet, setPet] = useState<SocialPet | null>(loadPet)
  useEffect(() => {
    void window.api.call('social:refresh', charStyle, pet).catch(() => undefined)
  }, [charStyle, pet])
  // orden puntual (ir a la cama, comer); cambiar de modo o llamarla la cancela
  const petAct = useRef<PetAct | null>(null)
  const petNav = useRef<PetNav>({ path: [], to: null, repath: 0, blocked: false })
  const changePet = (p: SocialPet | null): void => {
    if (!p || p.mode !== petRef.current?.mode) petAct.current = null
    setPet(p)
    if (p) localStorage.setItem(PET_KEY, JSON.stringify(p))
    else localStorage.removeItem(PET_KEY)
  }
  // la mascota se simula en el bucle de la plaza, que lee estas referencias
  const petRef = useRef(pet)
  petRef.current = pet
  const callPet = (): void => {
    petAct.current = null
    if (pet) changePet({ ...pet, mode: 'sigue' })
  }
  // elegir cama: se pulsa una pieza «cama de mascota» del mapa y queda asignada a tu mascota
  const [bedPick, setBedPick] = useState(false)
  useEffect(() => {
    if (!bedPick) return
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setBedPick(false)
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [bedPick])
  const petBeds = (): Array<{ x: number; y: number }> => {
    const out: Array<{ x: number; y: number }> = []
    PLAZA_MAP.forEach((row, y) => [...row].forEach((c, x) => c === 'q' && out.push({ x, y })))
    return out
  }
  /** Acciones del menú de tu mascota: dormir (en su cama si la tiene; si no, donde esté), premio y cama. */
  const petSleep = (): void => {
    if (!pet) return
    const bc = pet.bed
    const hasBed = !!bc && plazaTile(bc.x + 0.5, bc.y + 0.5) === 'q'
    // quieta: no te sigue mientras duerme (llamarla o cambiarle el modo la despierta)
    changePet({ ...pet, mode: 'quieta' })
    petAct.current = hasBed ? { k: 'bed' } : { k: 'sleep' }
  }
  // pelota: se pulsa una celda libre, la mascota corre a por ella y te la trae (la pelota solo la ves tú)
  const [ballPick, setBallPick] = useState(false)
  const [ball, setBall] = useState<{ x: number; y: number } | null>(null)
  const ballSet = useRef(setBall)
  ballSet.current = setBall
  useEffect(() => {
    if (!ballPick) return
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setBallPick(false)
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [ballPick])
  const petTreat = (): void => {
    petAct.current = { k: 'eat', until: performance.now() + 2600 }
  }
  const callRef = useRef(callPet)
  callRef.current = callPet
  const petEls = useRef(new Map<string, HTMLDivElement>())
  // clic en una mascota: suena y suelta un emoji; si es la tuya, abre el menú de acciones
  const [petMenu, setPetMenu] = useState(false)
  const [petFx, setPetFx] = useState<Record<string, string>>({})
  const petFxTimers = useRef(new Map<string, number>())
  const petReact = (id: string, kind: string, emoji: string): void => {
    if (prefsRef.current.sound) petSound(kind)
    setPetFx((f) => ({ ...f, [id]: emoji }))
    window.clearTimeout(petFxTimers.current.get(id))
    petFxTimers.current.set(id, window.setTimeout(() => setPetFx(({ [id]: _gone, ...rest }) => rest), 1400))
  }
  useEffect(() => {
    if (!petMenu) return
    const close = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest?.('.plaza-petmenu, .plaza-pet-body')) setPetMenu(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [petMenu])
  useEffect(() => {
    if (!pet) setPetMenu(false)
  }, [pet])
  // habitaciones: te adueñas de un despacho (1–6) y quedas como su dueño ante todos; ante un choque gana quien la reclamó antes
  const [claim, setClaim] = useState<{ room: number; at: number } | null>(() => {
    try {
      const j = JSON.parse(localStorage.getItem(ROOM_KEY) ?? 'null') as { room?: number; at?: number } | null
      return j && Number.isInteger(j.room) && j.room! >= 1 && j.room! <= PLAZA_OFFICE_COUNT ? { room: j.room!, at: Number(j.at) || Date.now() } : null
    } catch {
      return null
    }
  })
  const [roomsOpen, setRoomsOpen] = useState(false)
  const gotoRef = useRef<(r: number) => void>(() => undefined)
  // la simulación de la mascota vive en un bucle: lee tu habitación desde un ref
  const claimRef = useRef(claim)
  claimRef.current = claim
  useEffect(() => {
    void window.api.call('social:claimRoom', claim?.room ?? null, claim?.at).catch(() => undefined)
  }, [claim])
  // oficinas guardadas en el servidor: son la fuente de verdad (también las de quien no está)
  const [offices, setOffices] = useState<SocialOffices | null>(null)
  const loadOffices = async (): Promise<void> => {
    try {
      let res = await window.api.call('social:offices')
      if (!res.ready) return setOffices(res)
      // la reclamación antigua (solo en este equipo) se sube una vez y se borra: si un admin la quita, no revive
      const old = JSON.parse(localStorage.getItem(ROOM_KEY) ?? 'null') as { room?: number } | null
      if (old?.room) {
        if (!res.offices.some((o) => o.owner === myId) && !res.offices.some((o) => o.room === old.room)) {
          await window.api.call('social:officeClaim', old.room)
          res = await window.api.call('social:offices')
        }
        localStorage.removeItem(ROOM_KEY)
      }
      setOffices(res)
      const own = res.offices.find((o) => o.owner === myId)
      setClaim((c) => (!own ? null : c?.room === own.room && c.at === own.at ? c : { room: own.room, at: own.at }))
    } catch {
      // sin conexión: se conserva lo último que se sabía
    }
  }
  const loadOfficesRef = useRef(loadOffices)
  loadOfficesRef.current = loadOffices
  useEffect(() => window.api.onSocialOffice(() => void loadOfficesRef.current()), [])
  const [tool, setToolRaw] = useState<Tool>({ layer: 'obj', ch: 'T', label: 'Escritorio' })
  /** Dirección elegida para la pieza activa (código de `rot`); null = la automática de siempre. */
  const [variant, setVariant] = useState<string | null>(null)
  const setTool = (t: Tool): void => {
    setToolRaw(t)
    setVariant(null)
  }
  const painting = useRef(false)
  // historial para deshacer: cada trazo o movimiento guarda el diseño anterior
  const history = useRef<PlazaLayout[]>([])
  const [undoCount, setUndoCount] = useState(0)
  const stroke = useRef(false)
  const drag = useRef<Drag | null>(null)
  const [ghost, setGhost] = useState<Ghost | null>(null)
  const [peers, setPeers] = useState<SocialPeer[]>([])
  const [bubbles, setBubbles] = useState<Record<string, string>>({})
  const [text, setText] = useState('')
  const fileEl = useRef<HTMLInputElement>(null)
  const [zoom, setZoom] = useState<string | null>(null)
  // chat plegable (se recuerda) y ayuda fuera del mapa
  const [chatOpen, setChatOpen] = useState(() => localStorage.getItem('plaza-chat-open') !== '0')
  // el chat se acopla al costado o abajo: la plaza es lo principal, el chat se adapta
  const [dock, setDock] = useState<'side' | 'bottom'>(() => (localStorage.getItem('plaza-chat-dock') === 'bottom' ? 'bottom' : 'side'))
  const [helpOpen, setHelpOpen] = useState(false)
  const [hudOpen, setHudOpen] = useState(false)
  const [duelOpen, setDuelOpen] = useState(false)
  const [palTab, setPalTab] = useState('Escritorios y pantallas')
  const [statusOpen, setStatusOpen] = useState(false)
  const [emoOpen, setEmoOpen] = useState(false)
  const [privOpen, setPrivOpen] = useState(false)
  // zoom del mapa: escala y desplazamiento (px sin escalar), origen arriba a la izquierda
  const [vw, setVw] = useState({ z: 1, x: 0, y: 0 })
  const vwRef = useRef(vw)
  vwRef.current = vw
  const stageEl = useRef<HTMLDivElement>(null)
  const panning = useRef<{ px: number; py: number; x: number; y: number } | null>(null)
  const [error, setError] = useState('')
  // el historial se conserva entre sesiones (solo en este equipo)
  const [log, setLog] = useState<LogLine[]>(loadLog)
  // destino del chat: cerca, toda la oficina o el id de una persona (privado)
  const [dest, setDest] = useState('near')
  const sayInput = useRef<HTMLInputElement>(null)
  // menú «Responder privado» que sale al pulsar un mensaje privado
  const [replyMenu, setReplyMenu] = useState<{ peer: string; name: string; x: number; y: number } | null>(null)
  // aviso de que alguien te habla (toque o mensaje privado) y lista para dar un toque
  const [alertMsg, setAlertMsg] = useState<{ id: string; name: string; text?: string; at: number } | null>(null)
  const [buzzOpen, setBuzzOpen] = useState(false)
  const ui = useContext(UiContext) // en la ventana social no hay: ahí no hace falta cambiar de vista
  useEffect(() => {
    if (!alertMsg) return
    const t = window.setTimeout(() => setAlertMsg(null), 10000)
    return () => window.clearTimeout(t)
  }, [alertMsg])
  const [prefs, setPrefs] = useState(loadPrefs)
  // adornos: de serie solo en temporada (1 dic – 6 ene); si el usuario eligió, manda su elección
  const [xmas, setXmas] = useState(() => {
    const v = localStorage.getItem('plaza-xmas')
    if (v) return v === '1'
    const d = new Date()
    return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6)
  })
  const [emotes, setEmotes] = useState<Record<string, string>>({})
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const saveTimer = useRef<number>(0)
  const layoutNote = useRef(0)
  const names = useRef(new Map<string, string>())
  const known = useRef<Set<string> | null>(null)
  const logEl = useRef<HTMLDivElement>(null)
  const seq = useRef(log.reduce((m, l) => Math.max(m, l.key), 0))
  const push = (l: Omit<LogLine, 'key'>): void => setLog((cur) => [...cur.slice(-99), { ...l, key: ++seq.current }])
  const pushRef = useRef(push)
  pushRef.current = push
  // alguien entra o se va: su oficina o su mascota pueden haber cambiado
  const peerKey = peers.map((p) => p.id).sort().join()
  useEffect(() => {
    void loadOfficesRef.current()
  }, [peerKey])
  const saved = offices?.ready ? offices.offices : []
  const roomOwners = ((): Map<number, { id: string; name: string }> => {
    const m = new Map<number, { id: string; name: string }>()
    for (const o of saved) m.set(o.room, { id: o.owner, name: o.owner === myId ? 'Tú' : o.name })
    // versiones antiguas (o sin la tabla) solo anuncian su habitación mientras están conectadas
    const cands = peers
      .filter((p) => p.id !== myId && p.room && !saved.some((o) => o.owner === p.id))
      .map((p) => ({ id: p.id, name: p.name, room: p.room!, at: p.roomAt ?? Infinity }))
    if (claim && !offices?.ready) cands.push({ id: myId, name: 'Tú', room: claim.room, at: claim.at })
    cands.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
    for (const c of cands) if (!m.has(c.room)) m.set(c.room, { id: c.id, name: c.name })
    return m
  })()
  /** Cambia una oficina en el servidor y vuelve a leerlas; el motivo de un rechazo sale en el chat. */
  const officeCall = async (channel: 'social:officeClaim' | 'social:officeRelease', r: number): Promise<void> => {
    try {
      await window.api.call(channel, r)
    } catch (e) {
      pushRef.current({ name: '', text: (e as Error).message, system: true })
    }
    await loadOffices()
  }
  const claimRoom = (r: number): void => {
    const o = roomOwners.get(r)
    if (o && o.id !== myId) return
    if (offices?.ready) return void officeCall('social:officeClaim', r)
    const c = { room: r, at: Date.now() }
    setClaim(c)
    localStorage.setItem(ROOM_KEY, JSON.stringify(c))
  }
  const dropRoom = (): void => {
    if (offices?.ready && claim) return void officeCall('social:officeRelease', claim.room)
    setClaim(null)
    localStorage.removeItem(ROOM_KEY)
  }
  // sin servidor de oficinas: si alguien la había reclamado antes que tú, la pierdes y se avisa
  useEffect(() => {
    if (!claim || offices?.ready) return
    const o = roomOwners.get(claim.room)
    if (o && o.id !== myId) {
      dropRoom()
      pushRef.current({ name: '', text: `${o.name} ya era dueño de la habitación ${claim.room}`, system: true })
    }
  }, [peers, claim])
  const timers = useRef<Record<string, number>>({})
  const spots = useRef(new Map<string, Spot>())
  const els = useRef(new Map<string, HTMLDivElement>())
  const roomEl = useRef<HTMLDivElement>(null)
  const glowEl = useRef<HTMLDivElement>(null)
  const [hints, setHints] = useState<Hint[]>([])
  const hintSig = useRef({ at: 0, sig: '' })

  // voz, cámara y llamada de la sala (WebRTC entre compañeros)
  const [media, setMediaState] = useState<SocialMedia>({})
  const mediaRef = useRef<SocialMedia>({})
  const [callOpen, setCallOpen] = useState(false)
  const [devs, setDevs] = useState<Devices>(loadDevices)
  const devsRef = useRef(devs)
  devsRef.current = devs
  const [devOpen, setDevOpen] = useState(false)
  const [lookOpen, setLookOpen] = useState(false)
  const [lookTab, setLookTab] = useState<'personaje' | 'estilo' | 'mascota'>('personaje')
  useEscape(() => setLookOpen(false), lookOpen)
  // pizarra de diagramas compartida: se abre sola si otra persona de la llamada empieza a dibujar
  const [boardOpen, setBoardOpen] = useState(false)
  const [boardRemote, setBoardRemote] = useState<{ type: string; code: string; rev: number } | null>(null)
  useEffect(
    () =>
      window.api.onSocialBoard((b) => {
        if (!mediaRef.current.call) return
        setBoardRemote((p) => ({ type: b.type, code: b.code, rev: (p?.rev ?? 0) + 1 }))
        setBoardOpen(true)
      }),
    []
  )
  const [inRoom, setInRoom] = useState(false)
  // luces de los despachos y ordenadores encendidos (hay alguien sentado a su lado)
  const [zoneLit, setZoneLit] = useState<boolean[]>(() => Array.from({ length: PLAZA_LIGHT_ZONES }, (_, i) => plazaLightDefault(i + 1)))
  /** Zonas con la sala entera iluminada (plafón encendido); si no, solo alumbran las lámparas locales a su alrededor. */
  const [roomLit, setRoomLit] = useState<boolean[]>(() => Array.from({ length: PLAZA_LIGHT_ZONES }, (_, i) => plazaLightDefault(i + 1)))
  const [litLamps, setLitLamps] = useState<ReadonlySet<string>>(() => new Set())
  // ventanas luminosas (variante «v»): proyectan un cono de luz al suelo cuando su sala está encendida
  const coneWindows: { x: number; y: number; z: number }[] = []
  PLAZA_MAP.forEach((row, y) => [...row].forEach((c, x) => { if (c === 'N' && PLAZA_ROT[y]?.[x] === 'v') { const z = plazaLightZone(x, y + 1); if (z > 0) coneWindows.push({ x, y, z }) } }))
  const litRef = useRef<ReadonlySet<string>>(new Set())
  /** Interruptores guardados de las zonas comunes (clave → [valor, marca]); respaldo cuando nadie conectado los ha tocado. */
  const savedLights = useRef<Map<string, [number, number]>>(new Map())
  const [lightsOpen, setLightsOpen] = useState(false)
  const [lampHover, setLampHover] = useState<string | null>(null)
  const [seated, setSeated] = useState<ReadonlySet<string>>(() => new Set())
  const sleepBeds = useRef(new Map<string, string>())
  const [myRoom, setMyRoom] = useState(0)
  // por zona: hasta cuándo se ignoran los interruptores antiguos (el despacho se apagó solo) y desde cuándo está vacía
  const [sources, setSources] = useState<ScreenSource[] | null>(null)
  const [vol, setVol] = useState<Record<string, number>>({})
  const [, bump] = useState(0)
  const rtc = useRef<PlazaRtc | null>(null)
  const peersRef = useRef<SocialPeer[]>([])
  peersRef.current = peers
  const leaveRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    const r = new PlazaRtc(
      myId,
      (to, data) => void window.api.call('social:rtc', to, data).catch(() => undefined),
      () => bump((n) => n + 1)
    )
    rtc.current = r
    const off = window.api.onSocialRtc(({ id, data }) => void r.signal(id, data as Parameters<PlazaRtc['signal']>[1]))
    const inRange = new Set<string>()
    const tick = (): void => {
      const me = spots.current.get(myId)
      if (!me) return
      const my = mediaRef.current
      const list = peersRef.current
      r.prune(new Set(list.map((p) => p.id)))
      const room = inMeetingRoom(me.x, me.y)
      setInRoom(room)
      // salir de la sala cuelga la llamada
      if (my.call && !room) leaveRef.current()
      const wanted = new Map<string, { call: boolean }>()
      const vols: Record<string, number> = {}
      for (const p of list) {
        if (p.id === myId) continue
        const s = spots.current.get(p.id)
        const d = s ? Math.hypot(me.x - s.x, me.y - s.y) : Infinity
        // las salas privadas son estancas: ni se oye hacia fuera ni hacia dentro
        const sealed = !!s && sealedBetween(me.x, me.y, s.x, s.y)
        const near = !sealed && d <= (inRange.has(p.id) ? HEAR_OUT : PLAZA_HEARING)
        if (near) inRange.add(p.id)
        else inRange.delete(p.id)
        const call = !!my.call && !!p.media?.call
        const any = !!(my.mic || my.cam || my.share || p.media?.mic || p.media?.cam || p.media?.share)
        if (call || (near && any)) wanted.set(p.id, { call })
        vols[p.id] = call ? 1 : near ? Math.round(Math.max(0, 1 - d / (PLAZA_HEARING + 1)) * 20) / 20 : 0
      }
      r.sync(wanted)
      setVol((prev) => (JSON.stringify(prev) === JSON.stringify(vols) ? prev : vols))
    }
    const timer = window.setInterval(tick, 500)
    return () => {
      off()
      window.clearInterval(timer)
      r.closeAll()
      rtc.current = null
      void window.api.call('social:media', {}).catch(() => undefined)
    }
  }, [myId])

  useEffect(() => {
    const spot = spots.current
    const offRoom = window.api.onSocialRoom((list) => {
      for (const p of list) if (!spot.has(p.id)) spot.set(p.id, mk(p.x, p.y, !!p.sit))
      for (const id of [...spot.keys()]) if (!list.some((p) => p.id === id)) spot.delete(id)
      // avisos de entrada/salida: la primera sincronización solo fija quién estaba ya
      const ids = new Set(list.map((p) => p.id))
      for (const p of list) names.current.set(p.id, p.name)
      if (known.current) {
        for (const p of list)
          if (!known.current.has(p.id) && p.id !== myId) {
            pushRef.current({ name: '', text: `${p.name} entró a la oficina`, system: true })
            if (prefsRef.current.sound) beep([660, 880])
          }
        for (const id of known.current) if (!ids.has(id)) pushRef.current({ name: '', text: `${names.current.get(id) ?? 'Alguien'} salió`, system: true })
      }
      known.current = ids
      setPeers(list)
    })
    const petSpots = new Map<string, PetSpot>()
    const offPos = window.api.onSocialPos(({ id, x, y, vx = 0, vy = 0, sit = false, st }) => {
      // posición de la mascota de otra persona (id `pet:<dueño>`)
      if (id.startsWith('pet:')) {
        const owner = id.slice(4)
        if (owner === myId) return
        const p = petSpots.get(owner) ?? mkPet(x, y)
        Object.assign(p, { tx: x, ty: y, vx, vy, at: performance.now(), st: st ?? 'idle' })
        petSpots.set(owner, p)
        return
      }
      const s = spot.get(id) ?? mk(x, y)
      Object.assign(s, { tx: x, ty: y, vx, vy, sit, at: performance.now() })
      spot.set(id, s)
    })
    const offSay = window.api.onSocialSay(({ id, text: t, all: global, to, attach }) => {
      const me = spot.get(myId)
      const s = spot.get(id)
      // privado: sin límite de distancia y sin burbuja sobre el personaje
      if (to) {
        const who = id === myId ? `Tú → ${names.current.get(to) ?? 'Alguien'}` : (names.current.get(id) ?? 'Alguien')
        pushRef.current({ name: who, text: t, attach, mine: id === myId, priv: true, peer: id === myId ? to : id })
        if (id !== myId) {
          if (prefsRef.current.sound) beep([880, 1175])
          setAlertMsg({ id, name: who, text: t || (attach?.kind === 'voice' ? '🎤 nota de voz' : '🖼 imagen'), at: Date.now() })
        }
        return
      }
      // el mensaje solo llega a quien está dentro del radio de audición, salvo los dirigidos a todos
      if (!global && id !== myId && me && s && Math.hypot(me.x - s.x, me.y - s.y) > PLAZA_HEARING) return
      // las salas privadas son estancas también para el chat (salvo los mensajes a todos)
      if (!global && id !== myId && me && s && sealedBetween(me.x, me.y, s.x, s.y)) return
      pushRef.current({ name: id === myId ? 'Tú' : (names.current.get(id) ?? 'Alguien'), text: t, attach, mine: id === myId, all: !!global })
      setBubbles((b) => ({ ...b, [id]: t || (attach?.kind === 'voice' ? '🎤 nota de voz' : '🖼 imagen') }))
      window.clearTimeout(timers.current[id])
      timers.current[id] = window.setTimeout(() => setBubbles((b) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== id))), 6000)
    })
    const offBuzz = window.api.onSocialBuzz(({ id }) => {
      const name = names.current.get(id) ?? 'Alguien'
      pushRef.current({ name, text: '👋 te dio un toque', priv: true, peer: id })
      if (prefsRef.current.sound) beep([740, 988, 740, 988])
      setAlertMsg({ id, name, at: Date.now() })
    })
    // la oficina es de todo el equipo: llega el diseño guardado y los cambios de los demás
    const applyRemote = (l: { obj: string[]; floor: string[]; rot?: string[] | null }): boolean => {
      const saved = applyPlazaLayout(l)
      if (!saved) return false
      setLayout(saved)
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(saved))
      const me = spot.get(myId)
      if (me && plazaBlocked(me.x, me.y)) {
        Object.assign(me, { x: PLAZA_SPAWN.x, y: PLAZA_SPAWN.y, vx: 0, vy: 0 })
        dirty = true
      }
      return true
    }
    const offLayout = window.api.onSocialLayout((l) => {
      if (!applyRemote(l)) return
      // un aviso por ráfaga de cambios, no uno por cada celda
      if (Date.now() - layoutNote.current > 15000) pushRef.current({ name: '', text: `${names.current.get(l.id) ?? 'Alguien'} cambió la oficina`, system: true })
      layoutNote.current = Date.now()
    })
    const offEmote = window.api.onSocialEmote(({ id, emoji }) => {
      // suena para ti y para quien lo oiga cerca; solo si tienes los sonidos activados
      const me = spot.get(myId)
      const from = spot.get(id)
      if (prefsRef.current.sound && (id === myId || (me && from && Math.hypot(me.x - from.x, me.y - from.y) <= PLAZA_HEARING && !sealedBetween(me.x, me.y, from.x, from.y)))) emoteSound(emoji)
      setEmotes((m) => ({ ...m, [id]: emoji }))
      window.clearTimeout(timers.current[`e${id}`])
      timers.current[`e${id}`] = window.setTimeout(() => setEmotes((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== id))), GESTURE[emoji]?.ms ?? 2800)
    })
    window.api
      .call('social:join', charStyle, lastPos())
      .then(async () => {
        await window.api.call('social:presence', prefsRef.current.status, prefsRef.current.shareTask)
        try {
          void window.api.call('social:lightsLoad').then((l) => {
            for (const e of l) {
              const [k, v, ts] = e.split('|')
              if (k) savedLights.current.set(k, [Number(v), Number(ts)])
            }
          }).catch(() => undefined)
          const remote = await window.api.call('social:layoutLoad')
          if (remote) applyRemote(remote)
          // primera vez en el equipo: tu diseño pasa a ser el de todos
          else if (!sameLayout(current(), DEFAULT_PLAZA_LAYOUT)) await window.api.call('social:layoutSave', current())
        } catch (e) {
          pushRef.current({ name: '', text: `Oficina compartida no disponible: ${(e as Error).message}`, system: true })
        }
      })
      .catch((e: Error) => setError(e.message))

    // teclado: se ignora mientras se escribe en el campo de texto
    const held = new Set<'l' | 'r' | 'u' | 'd'>()
    const typing = (t: EventTarget | null): boolean => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
    // E: sentarse en el asiento más cercano o, si ya lo estás, levantarse; sin asiento cerca, abre/cierra puertas
    const toggleSit = (): void => {
      const me = spot.get(myId)
      if (!me) return
      // si solo pisas la silla caminando, E te sienta; ya sentado, te levanta
      if (snappedSeat(me.x, me.y)) standUp(me)
      else {
        const seat = nearSeat(me.x, me.y)
        // sin asiento cerca, E abre o cierra la puerta más cercana
        if (!seat) { toggleDoor(); return }
        Object.assign(me, { x: seat.x, y: seat.y, vx: 0, vy: 0 })
      }
      dirty = true
    }
    // lleva a tu personaje (y a su mascota, si te sigue) al punto libre más céntrico de la habitación
    gotoRef.current = (r: number): void => {
      const me = spot.get(myId)
      if (!me || r < 1 || r > PLAZA_OFFICE_COUNT) return
      const rc = plazaOfficeRect(r)
      const cx = (rc.x0 + rc.x1) / 2
      const cy = (rc.y0 + rc.y1) / 2
      let best: [number, number] | null = null
      let bd = Infinity
      for (let y = rc.y0; y < rc.y1; y++)
        for (let x = rc.x0; x < rc.x1; x++) {
          if (!free(x + 0.5, y + 0.5) || seatAt(x + 0.5, y + 0.5)) continue
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy)
          if (d < bd) { bd = d; best = [x + 0.5, y + 0.5] }
        }
      if (!best) return
      Object.assign(me, { x: best[0], y: best[1], vx: 0, vy: 0 })
      const ps = petSpots.get(myId)
      // con cama o habitación propia la mascota no te sigue: se queda en casa
      if (ps && (petRef.current?.mode ?? 'sigue') === 'sigue' && !petRef.current?.bed && !claimRef.current) Object.assign(ps, { x: best[0] - (free(best[0] - 0.7, best[1]) ? 0.7 : 0), y: best[1], vx: 0, vy: 0, walking: false })
      dirty = true
    }
    // enciende o apaga a mano el ordenador más cercano (hasta 2 celdas); queda marcado en tu presencia
    const togglePc = (): void => {
      const me = spot.get(myId)
      if (!me) return
      let best: string | null = null
      let bd = 2.2
      for (let y = Math.max(0, Math.floor(me.y) - 2); y <= Math.min(PLAZA_ROWS - 1, Math.floor(me.y) + 2); y++)
        for (let x = Math.max(0, Math.floor(me.x) - 2); x <= Math.min(PLAZA_COLS - 1, Math.floor(me.x) + 2); x++) {
          if (!isDeskChar(PLAZA_MAP[y]?.[x] ?? '.')) continue
          const d = Math.hypot(x + 0.5 - me.x, y + 0.5 - me.y)
          if (d < bd) { bd = d; best = `${x},${y}` }
        }
      if (!best) return
      const cur = mediaRef.current.pcs ?? []
      setMedia({ pcs: cur.includes(best) ? cur.filter((k) => k !== best) : [...cur, best] })
    }
    // enciende o apaga la lámpara más cercana (hasta 2,8 celdas): la sala se ilumina si queda alguna encendida
    const toggleLamp = (): void => {
      const me = spot.get(myId)
      if (!me) return
      let best: string | null = null
      let bd = 2.8
      for (let y = Math.max(0, Math.floor(me.y) - 3); y <= Math.min(PLAZA_ROWS - 1, Math.floor(me.y) + 3); y++)
        for (let x = Math.max(0, Math.floor(me.x) - 3); x <= Math.min(PLAZA_COLS - 1, Math.floor(me.x) + 3); x++) {
          if (!PLAZA_LAMPS.includes(plazaEff(x, y)) || plazaLightZone(x, y) === 0) continue
          const d = Math.hypot(x + 0.5 - me.x, y + 0.5 - me.y)
          if (d < bd) { bd = d; best = `${x},${y}` }
        }
      if (best) setLights([best], !litRef.current.has(best))
    }
    // abre o cierra la puerta más cercana (hasta 2 celdas, las dos hojas del paso a la vez); se comparte como el resto del diseño
    const toggleDoor = (): void => {
      const me = spot.get(myId)
      if (!me) return
      let best: { x: number; y: number } | null = null
      let bd = 2.2
      for (let y = Math.max(1, Math.floor(me.y) - 2); y <= Math.min(PLAZA_ROWS - 1, Math.floor(me.y) + 2); y++)
        for (let x = Math.max(0, Math.floor(me.x) - 2); x <= Math.min(PLAZA_COLS - 1, Math.floor(me.x) + 2); x++) {
          if (PLAZA_MAP[y]?.[x] !== 'O') continue
          const d = Math.hypot(x + 0.5 - me.x, y + 0.5 - me.y)
          if (d < bd) { bd = d; best = { x, y } }
        }
      if (!best) return
      const cur = PLAZA_ROT[best.y]?.[best.x] ?? '.'
      const close = !'cgmb'.includes(cur)
      // hojas que se mueven: la más cercana y, si estás cerca del centro de una puerta doble, la vecina de la fila
      const leaves = [best]
      for (const dx of [-1, 1]) {
        if (PLAZA_MAP[best.y]?.[best.x + dx] !== 'O') continue
        const edge = dx < 0 ? best.x : best.x + 1
        if (Math.abs(me.x - edge) < 0.6) leaves.push({ x: best.x + dx, y: best.y })
      }
      // y cada hoja con las celdas de su columna (tabiques de varias filas, pasos verticales): cambian juntas
      const cells: { x: number; y: number }[] = []
      for (const lf of leaves) {
        let y0 = lf.y
        while (PLAZA_MAP[y0 - 1]?.[lf.x] === 'O') y0--
        for (let y = y0; PLAZA_MAP[y]?.[lf.x] === 'O'; y++) cells.push({ x: lf.x, y })
      }
      // no se cierra con alguien dentro del hueco
      if (close && [...spot.values()].some((s) => cells.some((c) => Math.floor(s.x) === c.x && Math.floor(s.y) === c.y))) return
      const set = new Set(cells.map((c) => `${c.x},${c.y}`))
      const rot = PLAZA_ROT.map((r, j) => [...r].map((ch, i) => (set.has(`${i},${j}`) ? (close ? (ch === '.' ? 'c' : ch.toLowerCase()) : ch === 'c' ? '.' : ch.toUpperCase()) : ch)).join(''))
      const before = current()
      const saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR, rot })
      if (!saved) return
      pushHistory(before)
      commit(saved)
    }
    const visible = (): boolean => !!roomEl.current && roomEl.current.getClientRects().length > 0
    const down = (e: KeyboardEvent): void => {
      if (!visible()) return
      if (e.code === 'KeyO' && !e.repeat && !typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        toggleDoor()
        return
      }
      if (e.code === 'KeyE' && !e.repeat && !typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        toggleSit()
        return
      }
      if (e.code === 'KeyL' && !e.repeat && !typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        toggleLamp()
        return
      }
      if (e.code === 'KeyC' && !e.repeat && !typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        callRef.current() // llamar a la mascota
        return
      }
      if (e.code === 'KeyP' && !e.repeat && !typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        togglePc()
        return
      }
      const d = DIRS[e.code]
      if (!d || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return
      e.preventDefault()
      held.add(d)
    }
    const up = (e: KeyboardEvent): void => {
      const d = DIRS[e.code]
      if (d) held.delete(d)
    }
    const clear = (): void => held.clear()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', clear)

    // medidas en caché: leer clientWidth/Height en cada fotograma, tras escribir estilos, fuerza un layout síncrono
    const size = { w: roomEl.current?.clientWidth ?? 0, h: roomEl.current?.clientHeight ?? 0 }
    const ro = new ResizeObserver(() => {
      size.w = roomEl.current?.clientWidth ?? 0
      size.h = roomEl.current?.clientHeight ?? 0
    })
    if (roomEl.current) ro.observe(roomEl.current)
    let raf = 0
    let last = performance.now()
    let sentAt = 0
    let dirty = false
    const loop = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const me = spot.get(myId)
      let meMoving = false
      if (me) {
        let dx = (held.has('r') ? 1 : 0) - (held.has('l') ? 1 : 0)
        let dy = (held.has('d') ? 1 : 0) - (held.has('u') ? 1 : 0)
        if (dx && dy) {
          dx *= Math.SQRT1_2
          dy *= Math.SQRT1_2
        }
        // al echar a andar desde un sofá (celda bloqueada) te levantas hacia la celda libre más cercana
        if ((dx || dy) && !free(me.x, me.y)) standUp(me)
        // la velocidad se acerca a la deseada con aceleración limitada (arranque y frenado suaves)
        const a = ACCEL * dt
        me.vx += Math.max(-a, Math.min(a, dx * SPEED - me.vx))
        me.vy += Math.max(-a, Math.min(a, dy * SPEED - me.vy))
        // cada eje por separado: al chocar con una pared se desliza a lo largo de ella
        if (me.vx) {
          if (free(me.x + me.vx * dt, me.y)) me.x += me.vx * dt
          else me.vx = 0
        }
        if (me.vy) {
          if (free(me.x, me.y + me.vy * dt)) me.y += me.vy * dt
          else me.vy = 0
        }
        meMoving = me.vx !== 0 || me.vy !== 0
        if (meMoving) dirty = true
        // el aviso de sentado/de pie va con la posición para que todos lo vean igual
        const sat = !meMoving && snappedSeat(me.x, me.y)
        if (sat !== me.sit) {
          me.sit = sat
          dirty = true
        }
        // mientras se mueve, ~12 mensajes/s; al parar, uno final con velocidad 0 para que los demás frenen en su sitio
        if (dirty && (now - sentAt > 80 || !meMoving)) {
          dirty = false
          sentAt = now
          void window.api.call('social:move', me.x, me.y, me.vx, me.vy, me.sit).catch(() => undefined)
          if (!meMoving) localStorage.setItem(POS_KEY, JSON.stringify({ x: me.x, y: me.y, sit: me.sit }))
        }
      }
      const w = size.w
      const h = size.h
      // mascotas: la propia se simula aquí; las ajenas se suavizan hacia lo que emiten sus dueños
      for (const id of [...petSpots.keys()]) if (!peersRef.current.some((p) => p.id === id && p.pet)) petSpots.delete(id)
      for (const p of peersRef.current) {
        if (!p.pet) continue
        const owner = spot.get(p.id)
        let ps = petSpots.get(p.id)
        if (!ps) {
          if (!owner) continue
          ps = mkPet(owner.x - 0.9, owner.y)
          petSpots.set(p.id, ps)
        }
        if (p.id === myId && me) {
          const mode = petRef.current?.mode ?? 'sigue'
          // la cama asignada solo vale mientras siga habiendo una pieza `q` en esa celda
          const bc = petRef.current?.bed
          const bed = bc && plazaTile(bc.x + 0.5, bc.y + 0.5) === 'q' ? { x: bc.x + 0.5, y: bc.y + 0.85 } : null
          let act = petAct.current
          if (act && 'until' in act && act.until && now > act.until) act = petAct.current = null
          if (act?.k === 'bed' && !bed) act = petAct.current = null
          // hogar: su cama asignada o, si no tiene, tu habitación; solo sale de ahí para ir a por la pelota. Solo en modo libre: «sigue» te sigue siempre y «quieta» la deja donde está
          const rcl = claimRef.current ? plazaOfficeRect(claimRef.current.room) : null
          const roam = !bed && mode === 'libre' ? rcl : null
          if (bed && mode === 'libre' && !act) act = petAct.current = { k: 'bed' }
          let gx = ps.x
          let gy = ps.y
          let sp = 0
          if (act?.k === 'eat' || act?.k === 'sleep') {
            // se queda quieta comiendo o durmiendo donde está
          } else if (act?.k === 'fetch') {
            // va a por la pelota y, cuando la tiene, vuelve contigo
            sp = 5.5
            let tx = act.x
            let ty = act.y
            if (act.got) {
              tx = me.x + ps.side * 1.8
              ty = me.y + 0.1
              if (!free(tx, ty)) {
                tx = me.x
                ty = me.y
              }
            }
            const left = Math.hypot(tx - ps.x, ty - ps.y)
            if (left < (act.got ? 0.5 : 0.4)) {
              if (act.got) {
                petAct.current = act = null
                ps.rest = now
              } else {
                act.got = true
                ballSet.current(null)
              }
            } else {
              gx = tx
              gy = ty
            }
          } else if (act?.k === 'bed' && bed) {
            gx = bed.x
            gy = bed.y
            sp = 2.8
          } else if (mode === 'sigue' && !roam) {
            const d = Math.hypot(me.x - ps.x, me.y - ps.y)
            // va al lado hacia el que mira el dueño (detrás si camina): no se le pega encima
            if (me.vx > 0.5) ps.side = -1
            else if (me.vx < -0.5) ps.side = 1
            if (!ps.has && d > 3.2) ps.has = true
            if (ps.has) {
              // guarda su distancia: se queda a ~2 celdas; si el sitio está ocupado prueba más cerca
              gx = me.x + ps.side * 2.2
              gy = me.y + 0.2
              if (!free(gx, gy)) {
                gx = me.x + ps.side * 1.5
                gy = me.y + 0.1
              }
              if (!free(gx, gy)) {
                gx = me.x
                gy = me.y
              }
              if (Math.hypot(gx - ps.x, gy - ps.y) < 0.3) ps.has = false
              // cuanto más lejos, más rápido corre (sin teletransportarse)
              sp = d > 4 ? Math.min(4.2 + (d - 4) * 0.4, 8) : 3.6
            }
          } else if (mode === 'libre' || roam) {
            if (now >= ps.wait) {
              if (!ps.has) {
                // tras descansar, a veces se va a echar una siesta a su cama
                if (bed && Math.random() < 0.3) {
                  petAct.current = { k: 'bed', until: now + 20000 + Math.random() * 20000 }
                  ps.wait = now + 500
                } else {
                  for (let i = 0; i < 10 && !ps.has; i++) {
                    const cx = roam ? roam.x0 + 0.5 + Math.random() * (roam.x1 - roam.x0 - 1) : 1 + Math.random() * (PLAZA_COLS - 2)
                    const cy = roam ? roam.y0 + 0.5 + Math.random() * (roam.y1 - roam.y0 - 1) : 1 + Math.random() * (PLAZA_ROWS - 2)
                    // solo destinos alcanzables por el camino: si no, se quedaría parada ante una pared
                    if (free(cx, cy) && !seatAt(cx, cy) && petPath(ps.x, ps.y, cx, cy)) Object.assign(ps, { tx: cx, ty: cy, has: true })
                  }
                  if (!ps.has) ps.wait = now + 800
                }
              }
              if (ps.has) {
                gx = ps.tx
                gy = ps.ty
                sp = 2
                if (Math.hypot(gx - ps.x, gy - ps.y) < 0.2) Object.assign(ps, { has: false, wait: now + 1500 + Math.random() * 3500 })
              }
            }
          }
          // cualquier desplazamiento sigue el camino más corto por celdas libres (grafo: cada celda es un nodo y las paredes no lo son)
          if (sp) {
            const wp = petNext(petNav.current, ps.x, ps.y, gx, gy, now)
            gx = wp.x
            gy = wp.y
          }
          // aceleración suave: la velocidad se acerca a la deseada (se frena al llegar) en vez de saltar
          const dist = Math.hypot(gx - ps.x, gy - ps.y)
          const want = sp && dist > 0.06 ? Math.min(sp, dist * 6 + 0.4) : 0
          const ux = dist > 0 ? (gx - ps.x) / dist : 0
          const uy = dist > 0 ? (gy - ps.y) / dist : 0
          const kv = 1 - Math.exp(-dt * 4)
          ps.vx += (ux * want - ps.vx) * kv
          ps.vy += (uy * want - ps.vy) * kv
          if (!want && Math.hypot(ps.vx, ps.vy) < 0.15) {
            ps.vx = 0
            ps.vy = 0
          }
          const ox = ps.x
          const oy = ps.y
          // por ejes: roza las paredes en vez de atascarse
          const nx = ps.x + ps.vx * dt
          const ny = ps.y + ps.vy * dt
          if (free(nx, ps.y)) ps.x = nx
          else ps.vx = 0
          if (free(ps.x, ny)) ps.y = ny
          else ps.vy = 0
          // si ya está en la cama, se queda clavada en su centro
          if (act?.k === 'bed' && bed && dist < 0.1) Object.assign(ps, { x: bed.x, y: bed.y, vx: 0, vy: 0 })
          const moved = Math.hypot(ps.vx, ps.vy) > 0.3 && Math.hypot(ps.x - ox, ps.y - oy) > 0.0005
          if (want > 0.5 && Math.hypot(ps.x - ox, ps.y - oy) < 0.001) {
            if ((mode === 'libre' || roam) && !act) Object.assign(ps, { has: false, wait: now + 500 }) // atascada: elige otro destino
            // de vuelta a casa (cama o habitación) y bloqueada tras una pared: aparece en su sitio
            if (act?.k === 'bed' && bed && !act.until) {
              if (!ps.stuck) ps.stuck = now + 3500
              else if (now > ps.stuck) Object.assign(ps, { x: bed.x, y: bed.y, vx: 0, vy: 0, stuck: 0 })
            }
            if (roam && !act && (ps.x < roam.x0 || ps.x > roam.x1 || ps.y < roam.y0 || ps.y > roam.y1)) {
              if (!ps.stuck) ps.stuck = now + 3500
              else if (now > ps.stuck) {
                const hx = (roam.x0 + roam.x1) / 2
                const hy = (roam.y0 + roam.y1) / 2
                Object.assign(ps, free(hx, hy) ? { x: hx, y: hy } : {}, { vx: 0, vy: 0, stuck: 0, has: false })
              }
            }
            // sigue y lleva más de 1,5 s bloqueada tras una pared (no hay rutas): se reúne a tu lado
            if (mode === 'sigue' && !act) {
              if (!ps.stuck) ps.stuck = now + 3500
              else if (now > ps.stuck) {
                Object.assign(ps, free(me.x - 0.9, me.y) ? { x: me.x - 0.9, y: me.y } : { x: me.x, y: me.y }, { stuck: 0, has: false })
              }
            }
          } else ps.stuck = 0
          if (Math.abs(ps.vx) > 0.4) ps.face = ps.vx > 0 ? 'r' : 'l'
          // reposo: a los 8 s se sienta y a los 30 s se duerme (en la cama, si la tiene asignada y está en ella)
          if (moved) {
            ps.rest = now
            ps.st = 'idle'
          } else if (act?.k === 'eat') ps.st = 'eat'
          else if (act?.k === 'sleep' || (act?.k === 'bed' && bed && dist < 0.15)) ps.st = 'sleep'
          else ps.st = now - ps.rest > 30000 ? 'sleep' : now - ps.rest > 8000 ? 'sit' : 'idle'
          // se emite a ~8 mensajes/s al moverse, al cambiar de estado, al parar y cada 4 s en reposo (para quien entre después)
          if ((moved && now - ps.sent > 120) || (!moved && ps.walking) || ps.st !== ps.stSent || now - ps.sent > 4000) {
            ps.sent = now
            ps.stSent = ps.st
            void window.api.call('social:petMove', ps.x, ps.y, ps.vx, ps.vy, ps.st).catch(() => undefined)
          }
          ps.walking = moved
        } else if (p.id !== myId) {
          const ahead = Math.min(0.25, (now - ps.at) / 1000)
          const k = 1 - Math.exp(-dt * 12)
          ps.x += (ps.tx + ps.vx * ahead - ps.x) * k
          ps.y += (ps.ty + ps.vy * ahead - ps.y) * k
          ps.walking = Math.hypot(ps.vx, ps.vy) > 0.1 || Math.hypot(ps.tx - ps.x, ps.ty - ps.y) > 0.08
          const dx = Math.abs(ps.vx) > 0.3 ? ps.vx : ps.tx - ps.x
          if (Math.abs(dx) > 0.1) ps.face = dx > 0 ? 'r' : 'l'
        }
        const pel = petEls.current.get(p.id)
        if (!pel) continue
        setData(pel, 'walk', ps.walking ? '1' : '0')
        setData(pel, 'st', ps.walking ? 'idle' : ps.st)
        // la cama del mapa se oculta mientras la mascota duerme encima (la cama asignada solo existe en el dueño; el resto usa la celda bajo ella)
        const sleepKey = !ps.walking && ps.st === 'sleep' && plazaTile(ps.x, ps.y - 0.35) === 'q' ? `b:${Math.floor(ps.x)},${Math.floor(ps.y - 0.35)}` : ''
        if ((sleepBeds.current.get(p.id) ?? '') !== sleepKey) {
          if (sleepKey) sleepBeds.current.set(p.id, sleepKey)
          else sleepBeds.current.delete(p.id)
          const keys = new Set(sleepBeds.current.values())
          setSeated((prev) => new Set([...[...prev].filter((k) => !k.startsWith('b:')), ...keys]))
        }
        setData(pel, 'face', ps.face)
        // cotorra: vuela al ir deprisa (histéresis para que no parpadee)
        const spd = Math.hypot(ps.vx, ps.vy)
        ps.fly = ps.walking && (ps.fly ? spd > 2.6 : spd > 3.6)
        setData(pel, 'fly', ps.fly ? '1' : '0')
        // dirección para la hoja de sprites del perro: d = hacia abajo, u = hacia arriba, s = de lado
        if (ps.walking) setData(pel, 'dir', Math.abs(ps.vy) > Math.abs(ps.vx) * 1.3 && Math.abs(ps.vy) > 0.3 ? (ps.vy > 0 ? 'd' : 'u') : 's')
        pel.style.transform = `translate3d(${(ps.x / PLAZA_COLS) * w}px, ${(ps.y / PLAZA_ROWS) * h}px, 0) scale(${(0.92 + 0.16 * (ps.y / PLAZA_ROWS)).toFixed(3)})`
        setStyle(pel, 'zIndex', String(Math.round(ps.y * 10)))
        setStyle(pel, 'opacity', '1')
      }
      for (const [id, s] of spot) {
        let walking = id === myId && meMoving
        const vx = s.vx
        const vy = s.vy
        if (id !== myId) {
          // se proyecta el último destino con su velocidad (máx. 0,25 s) y se suaviza hacia él
          const ahead = Math.min(0.25, (now - s.at) / 1000)
          const k = 1 - Math.exp(-dt * 14)
          s.x += (s.tx + s.vx * ahead - s.x) * k
          s.y += (s.ty + s.vy * ahead - s.y) * k
          walking = Math.hypot(s.vx, s.vy) > 0.1 || Math.hypot(s.tx - s.x, s.ty - s.y) > 0.08
        }
        const el = els.current.get(id)
        if (!el) continue
        setData(el, 'walk', walking ? '1' : '0')
        if (Math.abs(vx) > 0.1) setVar(el, '--face', vx < 0 ? '-1' : '1')
        // perfil al ir de lado, espalda al subir, frente al bajar; al parar conserva la última orientación
        if (Math.hypot(vx, vy) > 0.3) setData(el, 'dir', Math.abs(vx) > Math.abs(vy) ? 's' : vy < 0 ? 'u' : 'd')
        // se inclina hacia donde avanza, en proporción a la velocidad
        setVar(el, '--lean', `${Math.round((vx / SPEED) * 6)}deg`)
        // profundidad: lo que está más abajo (más cerca de la cámara) se ve algo mayor
        const depth = 0.92 + 0.16 * (s.y / PLAZA_ROWS)
        // transform en vez de left/top: no fuerza layout en cada fotograma
        el.style.transform = `translate3d(${(s.x / PLAZA_COLS) * w}px, ${(s.y / PLAZA_ROWS) * h}px, 0) scale(${depth.toFixed(3)})`
        // la luz cálida acompaña a tu personaje (en pasos del 1 % para no repintar sin necesidad)
        // la luz cálida acompaña a tu personaje: un elemento propio que solo se traslada (capa de compositor, sin repintar)
        if (id === myId) {
          // avisos de tecla: se recalculan unas 8 veces por segundo y solo se pinta si cambian
          const nowH = performance.now()
          if (nowH - hintSig.current.at > 120) {
            hintSig.current.at = nowH
            const hs = Math.hypot(s.vx, s.vy) < 0.6 ? calcHints(s.x, s.y) : []
            const sig = hs.map((h) => h.k + h.x + h.y).join('|')
            if (sig !== hintSig.current.sig) { hintSig.current.sig = sig; setHints(hs) }
          }
        }
        if (id === myId && glowEl.current) glowEl.current.style.transform = `translate3d(${(s.x / PLAZA_COLS) * w}px, ${(s.y / PLAZA_ROWS) * h}px, 0)`
        // sentado: quieto sobre un asiento; el escritorio o la mesa de delante tapa las piernas
        const still = Math.hypot(s.vx, s.vy) < 0.1 && (id === myId || Math.hypot(s.tx - s.x, s.ty - s.y) < 0.1)
        const seated = still && s.sit && seatAt(s.x, s.y)
        setData(el, 'sit', seated ? '1' : '0')
        // escribiendo: sentado con un escritorio justo delante (las manos teclean y sale un indicador)
        let typing = false
        if (seated) {
          const f = seatFacing(Math.floor(s.x), Math.floor(s.y))
          const dx = f === 'l' ? -1 : f === 'r' ? 1 : 0
          const dy = f === 'u' ? -1 : f === 'd' ? 1 : 0
          typing = (dx !== 0 || dy !== 0) && isDeskChar(PLAZA_MAP[Math.floor(s.y) + dy]?.[Math.floor(s.x) + dx] ?? '.')
        }
        setData(el, 'typing', typing ? '1' : '0')
        let z = Math.round(s.y * 10)
        if (seated) {
          const cx = Math.floor(s.x)
          const cy = Math.floor(s.y)
          const face = seatFacing(cx, cy)
          // de lado: vista de perfil, volteada hacia la mesa
          if (face === 'l' || face === 'r') {
            setData(el, 'dir', 's')
            setVar(el, '--face', face === 'l' ? '-1' : '1')
          } else setData(el, 'dir', face)
          // sofá de espaldas: el respaldo tapa a quien se sienta (solo asoma la cabeza)
          let ox = 0
          let oy = 0
          let sofa = false
          if (plazaTile(cx, cy) === 'S') {
            z = face === 'u' ? (cy + 1) * 10 - 1 : (cy + 1) * 10 + 1
            if (face === 'l' || face === 'r') {
              // sofá de lado: se sienta en el cojín (más hacia el frente que el respaldo) y por delante de todo el sofá
              // --oy va en alturas de avatar (~2,8 celdas), no en celdas: -0,08 baja la cadera al cojín (cy+0,2)
              ox = face === 'l' ? -0.15 : 0.15
              oy = -0.08
              sofa = true
              const m = PLAZA_ROT[cy]?.[cx]
              let e = cy
              while (plazaTile(cx, e + 1) === 'S' && PLAZA_ROT[e + 1]?.[cx] === m) e++
              z = (e + 1) * 10 + 1
            }
          } else if (face === 'l' || face === 'r') {
            // silla de lado: la silla se dibuja por delante (respaldo tras la espalda, asiento bajo los muslos) para que se vea que te sientas en ella
            z = cy * 10 + 3
            // la silla de perfil ya va fija; se sube al personaje y se adelanta un poco para que el respaldo quede justo en su espalda
            // --oy/--ox van en alturas/anchos de avatar (alto ≈ 2 celdas, ancho ≈ 1,3): -0.10 sube ~0,2 celda, 0.04 adelanta ~0,05 celda
            oy = -0.1
            ox = face === 'l' ? -0.04 : 0.04
          } else if (face === 'u') z = cy * 10 + 3 // sobre el escritorio (cy*10) y tras el respaldo de la silla (cy*10+4)
          // taburete: el asiento es bajo (~0,25 celda), así que la cadera sube para quedar sobre él y no hundida
          if (plazaTile(cx, cy) === 'J') {
            oy = -0.16
            // el personaje va por delante del taburete (que queda tras él, bajo sus muslos)
            z = cy * 10 + 6
          }
          setVar(el, '--ox', String(ox))
          setVar(el, '--oy', String(oy))
          setData(el, 'sofa', sofa ? '1' : '0')
        }
        setStyle(el, 'zIndex', String(z))
        if (id === myId) {
          // el aura de voz se recorta a la sala donde estás (fuera de salas, círculo completo)
          const zn = plazaLightZone(s.x, s.y)
          let clip = 'none'
          if (zn > 0) {
            const r = plazaLightRect(zn)
            const pc = (d: number): string => `${(Math.max(0, d) / (PLAZA_HEARING * 2)) * 100}%`
            clip = `inset(${pc(PLAZA_HEARING - (s.y - r.y0))} ${pc(PLAZA_HEARING - (r.x1 - s.x))} ${pc(PLAZA_HEARING - (r.y1 - s.y))} ${pc(PLAZA_HEARING - (s.x - r.x0))})`
          }
          setVar(el, '--aura-clip', clip)
        }
        // quien queda fuera de tu radio se atenúa: no lo oyes
        setStyle(el, 'opacity', id === myId || !me || (Math.hypot(me.x - s.x, me.y - s.y) <= PLAZA_HEARING && !sealedBetween(me.x, me.y, s.x, s.y)) ? '1' : '.5')
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
      offRoom()
      offPos()
      offSay()
      offBuzz()
      offLayout()
      offEmote()
      Object.values(timers.current).forEach((t) => window.clearTimeout(t))
      spot.clear()
      void window.api.call('social:leave').catch(() => undefined)
    }
  }, [myId])

  const pushHistory = (before: PlazaLayout): void => {
    history.current.push(before)
    if (history.current.length > MAX_UNDO) history.current.shift()
    setUndoCount(history.current.length)
  }
  /** Muestra el diseño ya validado, lo guarda en este equipo y, si te dejan dentro de un mueble, vuelves a la entrada. */
  const commit = (saved: PlazaLayout): void => {
    setLayout(saved)
    if (sameLayout(saved, DEFAULT_PLAZA_LAYOUT)) localStorage.removeItem(LAYOUT_KEY)
    else localStorage.setItem(LAYOUT_KEY, JSON.stringify(saved))
    // se comparte con el equipo cuando dejas de editar un instante (un trazo largo son muchos cambios)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => void window.api.call('social:layoutSave', saved).catch((e: Error) => setError(e.message)), 400)
    const me = spots.current.get(myId)
    if (me && plazaBlocked(me.x, me.y)) {
      Object.assign(me, { x: PLAZA_SPAWN.x, y: PLAZA_SPAWN.y, vx: 0, vy: 0 })
      void window.api.call('social:move', me.x, me.y, 0, 0).catch(() => undefined)
    }
  }
  const clampView = (z: number, x: number, y: number) => {
    const w = roomEl.current?.offsetWidth ?? 0
    const h = roomEl.current?.offsetHeight ?? 0
    if (z <= 1.001) return { z: 1, x: 0, y: 0 }
    return { z, x: Math.min(0, Math.max(w * (1 - z), x)), y: Math.min(0, Math.max(h * (1 - z), y)) }
  }
  /** Cambia el zoom manteniendo fijo el punto (clientX, clientY); sin punto, el centro. */
  const zoomTo = (z2: number, cx?: number, cy?: number) => {
    const box = roomEl.current?.getBoundingClientRect()
    if (!box) return
    const { z, x, y } = vwRef.current
    const nz = Math.min(3, Math.max(1, z2))
    const mx = (cx ?? box.left + box.width / 2) - box.left
    const my = (cy ?? box.top + box.height / 2) - box.top
    setVw(clampView(nz, x + (mx / z) * (z - nz), y + (my / z) * (z - nz)))
  }
  useEffect(() => {
    const el = stageEl.current
    if (!el) return
    // listener no pasivo para poder impedir el scroll de la página
    const onWheel = (e: WheelEvent) => {
      // los diálogos (Mi personaje, tablón…) viven dentro del escenario: la rueda tiene que desplazarlos, no hacer zoom al mapa
      if ((e.target as Element | null)?.closest?.('[role="dialog"], .hud-menu, .plaza-chat')) return
      e.preventDefault()
      zoomTo(vwRef.current.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const cellAt = (e: { clientX: number; clientY: number }): { x: number; y: number } | null => {
    const box = roomEl.current?.getBoundingClientRect()
    if (!box) return null
    const x = Math.floor(((e.clientX - box.left) / box.width) * PLAZA_COLS)
    const y = Math.floor(((e.clientY - box.top) / box.height) * PLAZA_ROWS)
    return x < 0 || y < 0 || x >= PLAZA_COLS || y >= PLAZA_ROWS ? null : { x, y }
  }
  /** La fila de entrada se queda libre y la del fondo solo admite pared. */
  const cellAllowed = (y: number, ch: string): boolean => !(y === PASSAGE_ROW && BLOCKING.includes(ch)) && !(y === 0 && ch !== '.' && !PLAZA_WALLS.includes(ch))

  /** Cambia la celda bajo el puntero; borrar en la fila del fondo la deja como pared lisa. */
  const paint = (e: ReactPointerEvent): void => {
    const c = cellAt(e)
    if (!c || (tool.layer !== 'obj' && tool.layer !== 'floor')) return
    const { x, y } = c
    const { layer, ch } = tool
    if (layer === 'obj' && !cellAllowed(y, ch)) return
    // los adornos de pared (cuadro, reloj, pizarra…) solo se cuelgan sobre una pared base y no la sustituyen
    if (layer === 'obj' && PLAZA_DECOR.includes(ch)) {
      if (!'#Ewt'.includes(PLAZA_MAP[y]?.[x] ?? '.') || PLAZA_ROT[y]?.[x] === ch) return
      const before = current()
      const saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR, rot: PLAZA_ROT.map((row, j) => (j === y ? row.slice(0, x) + ch + row.slice(x + 1) : row)) })
      if (!saved) return
      if (!stroke.current) {
        stroke.current = true
        pushHistory(before)
      }
      commit(saved)
      return
    }
    const put = ch === '.' && layer === 'obj' && y === 0 ? '#' : ch
    const src = layer === 'obj' ? PLAZA_MAP : PLAZA_FLOOR
    // con una dirección elegida se guarda su giro junto a la pieza (si es la misma pieza, solo cambia el giro)
    const dir = layer === 'obj' && variant && plazaVariants(ch).some((v) => v.code === variant) ? variant : null
    if (src[y]?.[x] === put && (!dir || PLAZA_ROT[y]?.[x] === dir)) return
    const edit = (rows: string[], c: string = put): string[] => rows.map((row, j) => (j === y ? row.slice(0, x) + c + row.slice(x + 1) : row))
    const before = current()
    // cambiar el material de una pared conserva su adorno
    const keepDeco = '#Ewt'.includes(put) && '#Ewt'.includes(PLAZA_MAP[y]?.[x] ?? '.')
    const saved = applyPlazaLayout(layer === 'obj' ? { obj: edit(PLAZA_MAP), floor: PLAZA_FLOOR, rot: keepDeco ? PLAZA_ROT : edit(PLAZA_ROT, dir ?? '.') } : { obj: PLAZA_MAP, floor: edit(PLAZA_FLOOR) })
    if (!saved) return
    // un trazo entero cuenta como un solo paso del historial
    if (!stroke.current) {
      stroke.current = true
      pushHistory(before)
    }
    commit(saved)
  }

  /** ¿Cabe la pieza con su primera celda en (tx, ty)? Solo sobre celdas vacías o las suyas. */
  const canDrop = (d: Drag, tx: number, ty: number): boolean => {
    if (tx < 0 || ty < 0 || tx + d.n > PLAZA_COLS || ty >= PLAZA_ROWS || !cellAllowed(ty, d.ch)) return false
    for (let i = 0; i < d.n; i++) {
      const c = PLAZA_MAP[ty]![tx + i]!
      const own = ty === d.y && tx + i >= d.x0 && tx + i < d.x0 + d.n
      if (c !== '.' && !own && !(ty === 0 && PLAZA_WALLS.includes(c))) return false
    }
    return true
  }
  /** Borrador: quita la pieza entera bajo el puntero (una pared, celda a celda); si no hay objeto, devuelve el suelo a moqueta. Un trazo = un paso del historial. */
  const eraseAt = (x: number, y: number): void => {
    const row = PLAZA_MAP[y]
    const ch = row?.[x]
    if (!row || !ch) return
    const before = current()
    let saved: PlazaLayout | null = null
    const isBlankWall = y === 0 && ch === '#'
    const decoCh = PLAZA_ROT[y]?.[x] ?? '.'
    if ('#Ewt'.includes(ch) && PLAZA_DECOR.includes(decoCh) && decoCh !== '.') {
      // primero se quita el adorno; la pared se queda
      saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR, rot: PLAZA_ROT.map((rw, j) => (j === y ? rw.slice(0, x) + '.' + rw.slice(x + 1) : rw)) })
    } else if (ch !== '.' && !isBlankWall) {
      let x0 = x
      let x1 = x
      if (!PLAZA_WALLS.includes(ch)) {
        while (row[x0 - 1] === ch) x0--
        while (row[x1 + 1] === ch) x1++
      }
      const fill = (y === 0 ? '#' : '.').repeat(x1 - x0 + 1)
      saved = applyPlazaLayout({ obj: PLAZA_MAP.map((r, j) => (j === y ? r.slice(0, x0) + fill + r.slice(x1 + 1) : r)), floor: PLAZA_FLOOR })
    } else if (PLAZA_FLOOR[y]![x] !== '.') {
      saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR.map((r, j) => (j === y ? r.slice(0, x) + '.' + r.slice(x + 1) : r)) })
    }
    if (!saved) return
    if (!stroke.current) {
      stroke.current = true
      pushHistory(before)
    }
    commit(saved)
  }
  const deleteAt = (x: number, y: number): void => {
    stroke.current = false
    eraseAt(x, y)
    stroke.current = false
  }
  const onDown = (e: ReactPointerEvent): void => {
    const c = cellAt(e)
    if (!c) return
    if (e.button === 2) return
    e.currentTarget.setPointerCapture(e.pointerId)
    if (tool.layer === 'del') {
      painting.current = true
      stroke.current = false
      return eraseAt(c.x, c.y)
    }
    if (tool.layer === 'scr') {
      // el diseño se guarda en la primera celda del escritorio: de serie → programador → marketing → diseño → correo
      const ch = PLAZA_MAP[c.y]?.[c.x] ?? '.'
      if (!isDeskChar(ch)) return
      const row = PLAZA_MAP[c.y]!
      let x0 = c.x
      if (ch !== 'V' && ch !== 'I') while (row[x0 - 1] === ch) x0--
      const cur = deskGet(ch, PLAZA_ROT[c.y]?.[x0] ?? '.')
      const next = deskSet(ch, { ...cur, d: (cur.d + 1) % 5 })
      const before = current()
      const saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR, rot: PLAZA_ROT.map((r, j) => (j === c.y ? r.slice(0, x0) + next + r.slice(x0 + 1) : r)) })
      if (!saved) return
      pushHistory(before)
      commit(saved)
      return
    }
    if (tool.layer === 'acc') {
      // teclado (1) o alfombrilla (2) sobre la celda de escritorio pulsada; volver a pulsar lo quita
      const dch = PLAZA_MAP[c.y]?.[c.x] ?? '.'
      if (!isDeskChar(dch)) return
      const cur = deskGet(dch, PLAZA_ROT[c.y]?.[c.x] ?? '.')
      const next = deskSet(dch, { ...cur, a: cur.a ^ Number(tool.ch) })
      const before = current()
      const saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR, rot: PLAZA_ROT.map((r, j) => (j === c.y ? r.slice(0, c.x) + next + r.slice(c.x + 1) : r)) })
      if (!saved) return
      pushHistory(before)
      commit(saved)
      return
    }
    if (tool.layer === 'mon') {
      // monitor / doble / portátil sobre un escritorio vacío (D o I); volver a pulsar el mismo lo quita
      const dch = PLAZA_MAP[c.y]?.[c.x] ?? '.'
      if (!'DI'.includes(dch) || dch === '.') return
      const cur = deskGet(dch, PLAZA_ROT[c.y]?.[c.x] ?? '.')
      const m = Number(tool.ch)
      const next = deskSet(dch, { ...cur, mon: cur.mon === m ? 0 : m })
      const before = current()
      const saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR, rot: PLAZA_ROT.map((r, j) => (j === c.y ? r.slice(0, c.x) + next + r.slice(c.x + 1) : r)) })
      if (!saved) return
      pushHistory(before)
      commit(saved)
      return
    }
    if (tool.layer === 'move') {
      const ch = PLAZA_MAP[c.y]?.[c.x]
      if (!ch || ch === '.') return
      const row = PLAZA_MAP[c.y]!
      let x0 = c.x
      let x1 = c.x
      while (row[x0 - 1] === ch) x0--
      while (row[x1 + 1] === ch) x1++
      drag.current = { ch, x0, y: c.y, n: x1 - x0 + 1, off: c.x - x0 }
      setGhost({ x: x0, y: c.y, n: x1 - x0 + 1, ok: true })
      return
    }
    if (tool.layer === 'rot') {
      const ch = PLAZA_MAP[c.y]?.[c.x] ?? '.'
      if (ch === 'N' || ch === 'O') {
        // ventana: cambia el paisaje de todo el tramo (noche → día → amanecer → atardecer → persiana → luminosa con cono de luz); puerta: abierta ↔ cerrada
        const row = PLAZA_MAP[c.y]!
        let a = c.x
        let b = c.x
        if (ch === 'N') {
          while (row[a - 1] === 'N') a--
          while (row[b + 1] === 'N') b++
        }
        const cyc = ch === 'N' ? '.dabgvt' : '.cgmb'
        const next = cyc[(cyc.indexOf(PLAZA_ROT[c.y]?.[c.x] ?? '.') + 1) % cyc.length]!
        if (ch === 'O' && c.y === 0) return
        const before = current()
        const saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR, rot: PLAZA_ROT.map((r, j) => (j === c.y ? r.slice(0, a) + next.repeat(b - a + 1) + r.slice(b + 1) : r)) })
        if (!saved) return
        pushHistory(before)
        commit(saved)
        return
      }
      if (ch === '.' || PLAZA_WALLS.includes(ch)) return
      const row = PLAZA_MAP[c.y]!
      let x0 = c.x
      let cell: string
      const isDesk4 = 'TUWV'.includes(ch)
      if (STRETCH.includes(ch) || isDesk4) {
        // mesas, sofás, estanterías, mostradores y escritorios giran de verdad: 0° horizontal → 90° vertical → 180° (de espaldas) → 270°; la pieza entera cambia de celdas
        let r = 0
        let ax = c.x
        let ay = c.y
        const m0 = PLAZA_ROT[c.y]?.[c.x] ?? '.'
        // misma pieza y mismo giro: en escritorios el giro va dentro del código de cada celda
        const same = (yy: number, xx: number): boolean => PLAZA_MAP[yy]?.[xx] === ch && (isDesk4 ? deskRot(ch, PLAZA_ROT[yy]?.[xx] ?? '.') === deskRot(ch, m0) : PLAZA_ROT[yy]?.[xx] === m0)
        const vertical = isDesk4 ? deskRot(ch, m0) % 2 === 1 : m0 === '1' || m0 === '3'
        if (vertical) {
          while (same(ay - 1, ax)) ay--
          r = isDesk4 ? deskRot(ch, m0) : Number(m0)
        } else {
          while (row[ax - 1] === ch) ax--
          const m1 = PLAZA_ROT[ay]?.[ax] ?? '.'
          r = isDesk4 ? (deskGet(ch, m1).a & 4 ? 2 : 0) : m1 === '2' || m1 === 'x' ? 2 : 0
        }
        let n = 1
        if (vertical) while (same(ay + n, ax)) n++
        else while (row[ax + n] === ch) n++
        const nr = (r + 1) % 4
        const nv = nr % 2 === 1
        const own = new Set(Array.from({ length: n }, (_, i) => (vertical ? `${ax},${ay + i}` : `${ax + i},${ay}`)))
        const target = Array.from({ length: n }, (_, i) => ({ x: nv ? ax : ax + i, y: nv ? ay + i : ay }))
        const fits = target.every((t) => t.x < PLAZA_COLS && t.y < PLAZA_ROWS && (own.has(`${t.x},${t.y}`) || ((PLAZA_MAP[t.y]?.[t.x] ?? '#') === '.' && cellAllowed(t.y, ch))))
        if (!fits) {
          setError('No hay sitio libre para girar esa pieza')
          return
        }
        const grid = PLAZA_MAP.map((r2) => [...r2])
        const rg = PLAZA_ROT.map((r2) => [...r2])
        // códigos de escritorio de cada celda, para conservar pantalla y accesorios al moverla
        const old = [...own].map((k) => {
          const [kx, ky] = k.split(',').map(Number) as [number, number]
          return PLAZA_ROT[ky]?.[kx] ?? '.'
        })
        for (const k of own) {
          const [kx, ky] = k.split(',').map(Number) as [number, number]
          grid[ky]![kx] = '.'
          rg[ky]![kx] = '.'
        }
        target.forEach((t, i) => {
          grid[t.y]![t.x] = ch
          if (isDesk4) {
            const d = deskGet(ch, old[i] ?? '.')
            rg[t.y]![t.x] = deskSet(ch, { ...d, a: nr === 2 ? d.a | 4 : d.a & ~4, r: nr % 2 === 1 ? nr : 0 })
          } else rg[t.y]![t.x] = nr === 0 ? '.' : String(nr)
        })
        const before = current()
        const saved = applyPlazaLayout({ obj: grid.map((r2) => r2.join('')), floor: PLAZA_FLOOR, rot: rg.map((r2) => r2.join('')) })
        if (!saved) return
        pushHistory(before)
        commit(saved)
        return
      }
      if ('CH'.includes(ch)) {
        // sillas: automática → de frente → izquierda → espalda → derecha → automática
        const cycle = '.dlur'
        cell = cycle[(cycle.indexOf(PLAZA_ROT[c.y]?.[c.x] ?? '.') + 1) % cycle.length]!
      } else {
        // escritorios y pantallas: de frente ↔ de espaldas (se ve el reverso de los monitores); la marca va en la primera celda de la pieza
        if (MERGEABLE.includes(ch)) while (row[x0 - 1] === ch) x0--
        const cur = PLAZA_ROT[c.y]?.[x0] ?? '.'
        if (isDeskChar(ch)) {
          const d = deskGet(ch, cur)
          cell = deskSet(ch, { ...d, a: d.a ^ 4 })
        } else {
          // plantas y lámparas solo se espejan; el resto da cuartos de vuelta (. → 90° → 180° → 270°)
          const cyc = 'PFYAZpbuLXl'.includes(ch) ? '.2' : '.123'
          cell = cyc[(Math.max(0, cyc.indexOf(cur === 'x' ? '2' : cur)) + 1) % cyc.length]!
        }
      }
      const before = current()
      const saved = applyPlazaLayout({ obj: PLAZA_MAP, floor: PLAZA_FLOOR, rot: PLAZA_ROT.map((r, j) => (j === c.y ? r.slice(0, x0) + cell + r.slice(x0 + 1) : r)) })
      if (!saved) return
      pushHistory(before)
      commit(saved)
      return
    }
    painting.current = true
    stroke.current = false
    paint(e)
  }
  const onMove = (e: ReactPointerEvent): void => {
    const d = drag.current
    if (d) {
      const c = cellAt(e)
      if (c) setGhost({ x: c.x - d.off, y: c.y, n: d.n, ok: canDrop(d, c.x - d.off, c.y) })
    } else if (painting.current) {
      if (tool.layer === 'del') {
        const c = cellAt(e)
        if (c) eraseAt(c.x, c.y)
      } else paint(e)
    }
  }
  const onUp = (): void => {
    painting.current = false
    const d = drag.current
    drag.current = null
    const g = ghost
    setGhost(null)
    if (!d || !g || !g.ok || (g.x === d.x0 && g.y === d.y)) return
    const before = current()
    const obj = PLAZA_MAP.map((r) => r.split(''))
    for (let i = 0; i < d.n; i++) obj[d.y]![d.x0 + i] = d.y === 0 ? '#' : '.'
    for (let i = 0; i < d.n; i++) obj[g.y]![g.x + i] = d.ch
    const saved = applyPlazaLayout({ obj: obj.map((r) => r.join('')), floor: PLAZA_FLOOR })
    if (!saved) return
    pushHistory(before)
    commit(saved)
  }
  const cancelPointer = (): void => {
    painting.current = false
    drag.current = null
    setGhost(null)
  }
  const undo = (): void => {
    const prev = history.current.pop()
    setUndoCount(history.current.length)
    const saved = prev && applyPlazaLayout(prev)
    if (saved) commit(saved)
  }
  const undoRef = useRef(undo)
  undoRef.current = undo
  // Ctrl+Z mientras editas
  useEffect(() => {
    if (!editing) return
    const key = (e: KeyboardEvent): void => {
      const t = e.target
      if (e.code !== 'KeyZ' || !(e.ctrlKey || e.metaKey) || (t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA'))) return
      e.preventDefault()
      undoRef.current()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [editing])

  const restore = (): void => {
    const before = current()
    if (sameLayout(before, DEFAULT_PLAZA_LAYOUT)) return
    const saved = applyPlazaLayout(DEFAULT_PLAZA_LAYOUT)
    if (!saved) return
    pushHistory(before)
    commit(saved)
  }

  const say = (e: FormEvent): void => {
    e.preventDefault()
    const t = text.trim()
    if (!t) return
    setText('')
    const priv = dest !== 'near' && dest !== 'all' && peers.some((p) => p.id === dest)
    void window.api.call('social:say', t, dest === 'all', priv ? dest : undefined).catch((err: Error) => setError(err.message))
  }
  // imágenes y notas de voz: van al mismo destino que el texto
  const sendAttach = (attach: SocialAttach): void => {
    const priv = dest !== 'near' && dest !== 'all' && peers.some((p) => p.id === dest)
    void window.api.call('social:say', '', dest === 'all', priv ? dest : undefined, attach).catch((err: Error) => setError(err.message))
  }
  const sendImage = (f: Blob | undefined | null): void => {
    if (!f || !f.type.startsWith('image/')) return
    void imageToDataUrl(f).then((data) => sendAttach({ kind: 'img', data }), (err: Error) => setError(err.message))
  }
  const [recSecs, setRecSecs] = useState<number | null>(null)
  const recRef = useRef<Recording | null>(null)
  const recTick = useRef(0)
  const toggleVoice = async (cancel = false): Promise<void> => {
    if (recRef.current) {
      recRef.current.stop(!cancel)
      return
    }
    try {
      recRef.current = await recordVoice(devsRef.current.mic, (r) => {
        recRef.current = null
        window.clearInterval(recTick.current)
        setRecSecs(null)
        if (r) sendAttach({ kind: 'voice', data: r.data, secs: r.secs })
      })
      setRecSecs(0)
      recTick.current = window.setInterval(() => setRecSecs((s) => (s ?? 0) + 1), 1000)
    } catch (err) {
      setError(`No se pudo grabar: ${(err as Error).message}`)
    }
  }
  const setPref = (patch: Partial<typeof prefs>): void => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    localStorage.setItem(PREFS_KEY, JSON.stringify(next))
    if (patch.status || patch.shareTask !== undefined) void window.api.call('social:presence', next.status, next.shareTask).catch((e: Error) => setError(e.message))
  }
  const emote = (emoji: string): void => {
    void window.api.call('social:emote', emoji).catch(() => undefined)
  }
  const buzz = (id: string): void => {
    const name = peers.find((p) => p.id === id)?.name ?? 'tu compañero'
    void window.api.call('social:buzz', id).then(
      () => push({ name: '', text: `👋 Le diste un toque a ${name}`, system: true }),
      (e: Error) => push({ name: '', text: e.message, system: true })
    )
  }
  const answer = (id: string): void => {
    setAlertMsg(null)
    ui?.go('social')
    setDest(id)
    setChatOpen(true)
    window.setTimeout(() => sayInput.current?.focus(), 50)
  }
  /** Lámparas de una zona con un nombre legible para el selector. */
  const lampList = (z: number): { key: string; name: string }[] => {
    const names: Record<string, string> = { L: 'Lámpara de pie', l: 'Lámpara de mesa', k: 'Aplique de pared', X: 'Lámpara de sala' }
    const count: Record<string, number> = {}
    const out: { key: string; name: string }[] = []
    PLAZA_MAP.forEach((row, y) =>
      [...row].forEach((c0, x) => {
        const c = plazaEff(x, y)
        if (!PLAZA_LAMPS.includes(c) || plazaLightZone(x, y) !== z) return
        count[c] = (count[c] ?? 0) + 1
        out.push({ key: `${x},${y}`, name: `${names[c]} ${count[c]}` })
      })
    )
    return out
  }
  /** Claves de las lámparas de una zona (o el interruptor de la zona si no hay ninguna). */
  const zoneKeys = (z: number): string[] => {
    const keys = lampList(z).map((l) => l.key)
    return keys.length ? keys : [`z${z}`]
  }
  /** Interruptor de varias lámparas: lo guarda en tu presencia y recalcula al instante, sin esperar al reloj. */
  const setLights = (keys: string[], on: boolean): void => {
    const ts = Date.now()
    const rest = (mediaRef.current.lights ?? []).filter((e) => !keys.includes(e[0]))
    setMedia({ lights: [...rest, ...keys.map((k) => [k, on ? 1 : 0, ts] as [string, number, number])].slice(-40) })
    // todas se guardan en el servidor (también las de los despachos) para que no se apaguen al salir su autor
    const common = keys
    if (common.length) {
      for (const k of common) savedLights.current.set(k, [on ? 1 : 0, ts])
      void window.api.call('social:lightsSave', [...savedLights.current].map(([k, [v, t]]) => `${k}|${v}|${t}`)).catch(() => undefined)
    }
    recalcLights()
  }
  const toggleLight = (): void => {
    if (myRoom > 0) setLights(zoneKeys(myRoom), !zoneLit[myRoom - 1])
  }
  /** Quién enciende qué: gana el último interruptor de cada clave entre todos; los despachos vacíos vuelven a apagarse. */
  const recalcLights = (): void => {
    const seatedNow = new Set<string>()
    const entries: [string, number, number, number][] = []
    for (const p of peersRef.current) {
      const sp = spots.current.get(p.id)
      const md = p.id === myId ? mediaRef.current : p.media
      if (sp) {
        if (sp.sit) seatedNow.add(`${Math.floor(sp.x)},${Math.floor(sp.y)}`)
      }
      for (const k of md?.pcs ?? []) seatedNow.add(k)
      // cama ocupada por una mascota dormida (se oculta la del mapa; ver PlazaScene)
      const sb = sleepBeds.current.get(p.id)
      if (sb) seatedNow.add(sb)
      // la posición de presencia es la misma para todos (la de `spots` va suavizada y difiere por equipo)
      const at = plazaLightZone(p.x, p.y)
      for (const e of md?.lights ?? []) entries.push([e[0], e[1], e[2], at])
    }
    const zoneOf = (k: string): number => {
      if (k[0] === 'z') return Number(k.slice(1))
      const [x, y] = k.split(',').map(Number)
      return plazaLightZone(x!, y!)
    }
    // Todo sale de datos compartidos (presencia), nunca de relojes locales, para que todos vean lo mismo:
    // gana el último interruptor de cada lámpara; todos (también los de los despachos) se guardan en el servidor y no se apagan al salir.
    const latest = new Map<string, [number, number]>()
    for (const [k, v] of savedLights.current) latest.set(k, v)
    for (const [k, v, ts] of entries) {
      const z = zoneOf(k)
      if (z < 1 || z > PLAZA_LIGHT_ZONES) continue
      const c = latest.get(k)
      if (!c || ts > c[1]) latest.set(k, [v, ts])
    }
    const on = new Set<string>()
    const hasLamp = Array.from({ length: PLAZA_LIGHT_ZONES + 1 }, () => false)
    const hasCeil = Array.from({ length: PLAZA_LIGHT_ZONES + 1 }, () => false)
    const ceilOn = Array.from({ length: PLAZA_LIGHT_ZONES + 1 }, () => false)
    const anyOn = Array.from({ length: PLAZA_LIGHT_ZONES + 1 }, () => false)
    PLAZA_MAP.forEach((row, y) =>
      [...row].forEach((c0, x) => {
        if (!PLAZA_LAMPS.includes(plazaEff(x, y))) return
        const z = plazaLightZone(x, y)
        const key = `${x},${y}`
        const lit = z === 0 || (latest.get(key)?.[0] ?? (plazaLightDefault(z) ? 1 : 0)) === 1
        if (lit) on.add(key)
        if (z > 0) {
          hasLamp[z] = true
          if (lit) anyOn[z] = true
          if (plazaEff(x, y) === 'X' && z !== PLAZA_LIGHT_OFFICE) {
            hasCeil[z] = true
            if (lit) ceilOn[z] = true
          }
        }
      })
    )
    const next = Array.from({ length: PLAZA_LIGHT_ZONES }, (_, i) => (hasLamp[i + 1] ? anyOn[i + 1]! : (latest.get(`z${i + 1}`)?.[0] ?? 0) === 1)) // sin lámparas no hay fuente de luz: apagada salvo que alguien accione el interruptor de la zona
    const nextRoom = Array.from({ length: PLAZA_LIGHT_ZONES }, (_, i) => (hasCeil[i + 1] ? ceilOn[i + 1]! : hasLamp[i + 1] ? false : next[i]!))
    setRoomLit((p) => (p.every((v, i) => v === nextRoom[i]) ? p : nextRoom))
    const me = spots.current.get(myId)
    setMyRoom(me ? plazaLightZone(me.x, me.y) : 0)
    setZoneLit((p) => (p.every((v, i) => v === next[i]) ? p : next))
    if (on.size !== litRef.current.size || [...on].some((k) => !litRef.current.has(k))) {
      litRef.current = on
      setLitLamps(on)
    }
    setSeated((p) => (p.size === seatedNow.size && [...seatedNow].every((k) => p.has(k)) ? p : seatedNow))
  }
  const setMedia = (patch: SocialMedia): void => {
    const next = { ...mediaRef.current, ...patch }
    mediaRef.current = next
    setMediaState(next)
    void window.api.call('social:media', next).catch(() => undefined)
  }
  // `force`: reabrir el dispositivo aunque ya esté activo (al cambiar de micro o cámara)
  const device = async (kind: 'mic' | 'cam', force = false): Promise<boolean> => {
    const r = rtc.current
    if (!r) return false
    if (mediaRef.current[kind] && !force) {
      r.setTrack(kind, null)
      setMedia({ [kind]: false })
      return false
    }
    try {
      const id = devsRef.current[kind]
      const pick = id ? { deviceId: { exact: id } } : {}
      const ask = (use: boolean): Promise<MediaStream> =>
        navigator.mediaDevices.getUserMedia(kind === 'mic' ? { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(use ? pick : {}) } } : { video: { width: 640, height: 360, ...(use ? pick : {}) } })
      // si el dispositivo guardado ya no está conectado, se usa el predeterminado
      const st = await ask(true).catch((e: Error) => (id && e.name === 'OverconstrainedError' ? ask(false) : Promise.reject(e)))
      const t = (kind === 'mic' ? st.getAudioTracks() : st.getVideoTracks())[0]!
      // si el dispositivo se desconecta o se corta, se refleja en el estado
      t.onended = () => {
        if (mediaRef.current[kind]) {
          rtc.current?.setTrack(kind, null)
          setMedia({ [kind]: false })
        }
      }
      r.setTrack(kind, t)
      setMedia({ [kind]: true })
      return true
    } catch (e) {
      setError(`No se pudo usar ${kind === 'mic' ? 'el micrófono' : 'la cámara'}: ${(e as Error).message}`)
      return false
    }
  }
  const changeDevice = (k: keyof Devices, id: string): void => {
    const next = { ...devsRef.current, [k]: id || undefined }
    devsRef.current = next
    setDevs(next)
    localStorage.setItem(DEV_KEY, JSON.stringify(next))
    if (k !== 'spk' && mediaRef.current[k]) void device(k, true)
  }
  const stopShare = (): void => {
    rtc.current?.setScreen(null)
    setSources(null)
    if (mediaRef.current.share) setMedia({ share: false })
  }
  const toggleShare = async (): Promise<void> => {
    if (mediaRef.current.share) return stopShare()
    try {
      setSources(await window.api.call('social:screenSources'))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const pickScreen = async (id: string | null): Promise<void> => {
    setSources(null)
    if (!id) return
    try {
      await window.api.call('social:screenChoose', id)
      const st = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      st.getVideoTracks()[0]!.onended = stopShare
      rtc.current?.setScreen(st)
      setMedia({ share: true })
    } catch (e) {
      setError(`No se pudo compartir la pantalla: ${(e as Error).message}`)
    }
  }
  const joinCall = async (): Promise<void> => {
    setMedia({ call: true })
    setCallOpen(true)
    if (!mediaRef.current.mic) await device('mic')
  }
  const leaveCall = (): void => {
    if (mediaRef.current.share) stopShare()
    if (mediaRef.current.cam) void device('cam')
    setMedia({ call: false })
    setCallOpen(false)
  }
  leaveRef.current = leaveCall
  const members: CallMember[] = peers
    .filter((p) => (p.id === myId ? media.call : media.call && p.media?.call))
    .map((p) => {
      const me = p.id === myId
      const rm = me ? null : rtc.current?.remote(p.id)
      return { peer: p, me, cam: me ? (media.cam ? (rtc.current?.camLocal ?? null) : null) : rm?.hasVideo ? rm.main : null, screen: me ? (media.share ? (rtc.current?.screenLocal ?? null) : null) : (rm?.screen ?? null) }
    })
  // cámaras de quien está cerca (fuera de la llamada): miniaturas en una esquina de la oficina
  const nearCams = peers.filter((p) => p.id !== myId && (vol[p.id] ?? 0) > 0 && !(media.call && p.media?.call) && rtc.current?.remote(p.id)?.hasVideo)

  useEffect(() => {
    localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-60).map(({ attach, ...l }) => (attach ? { ...l, text: l.text || (attach.kind === 'voice' ? '🎤 nota de voz' : '🖼 imagen') } : l))))
  }, [log])

  // resumen para la cabecera de Social (en línea, en foco, mensajes y último privado recibido)
  useEffect(() => {
    if (!onStats) return
    const talk = log.filter((l) => !l.system)
    const lastPriv = [...talk].reverse().find((l) => l.priv && !l.mine)
    onStats({
      online: peers.length,
      focus: peers.filter((p) => p.status === 'ocupado' || p.status === 'reunion').length,
      msgs: talk.length,
      tasks: peers.filter((p) => !!p.task).length,
      mention: lastPriv ? { who: lastPriv.name, text: lastPriv.text || 'Adjunto', peer: lastPriv.peer } : null
    })
  }, [peers, log, onStats])

  // «Responder» desde la cabecera: deja el destino en esa persona y enfoca el chat
  useEffect(() => {
    if (!replyReq) return
    if (peers.some((p) => p.id === replyReq.peer)) {
      setDest(replyReq.peer)
      window.setTimeout(() => sayInput.current?.focus(), 0)
    } else {
      setError('Esa persona ya no está en la oficina')
    }
    // solo al pedir una respuesta nueva; los cambios de «peers» no deben repetirla
  }, [replyReq])

  // luces y ordenadores en uso: cada medio segundo y al instante cuando tú los tocas o cambia la oficina
  useEffect(() => {
    recalcLights()
    const id = window.setInterval(recalcLights, 500)
    return () => window.clearInterval(id)
  }, [myId, layout])

  useEffect(() => {
    const el = logEl.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log])

  return (
    <div className={`plaza dock-${dock} ${editing ? 'editing' : ''}`}>
      <div
        className="plaza-stage"
        ref={stageEl}
        onPointerDown={(e) => {
          // arrastrar para moverse por el mapa ampliado (no en edición: ahí el arrastre es de la rejilla)
          if (editing || vwRef.current.z <= 1 || e.button !== 0 || (e.target as HTMLElement).closest('button,select,input,label,a,.plaza-call,.plaza-board,.plaza-pet-body,.plaza-petmenu,.plaza-bedpick,.plaza-bedhint')) return
          panning.current = { px: e.clientX, py: e.clientY, x: vwRef.current.x, y: vwRef.current.y }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const p = panning.current
          if (p) setVw(clampView(vwRef.current.z, p.x + e.clientX - p.px, p.y + e.clientY - p.py))
        }}
        onPointerUp={() => { panning.current = null }}
        onPointerCancel={() => { panning.current = null }}
      >
      {error && <div className="soc-msg">⚠ {error}</div>}
      <div className="plaza-room" ref={roomEl} style={{ aspectRatio: `${PLAZA_COLS} / ${PLAZA_ROWS}`, '--cols': PLAZA_COLS, '--rows': PLAZA_ROWS, transform: vw.z > 1 ? `translate(${vw.x}px, ${vw.y}px) scale(${vw.z})` : undefined, transformOrigin: '0 0' } as CSSProperties} role="application" aria-label="Oficina: muévete con WASD o las flechas; E para sentarte o levantarte">
        <PlazaScene layout={layout} seated={seated} lamps={litLamps} />
        {xmas && <PlazaXmas layout={layout} />}
        <div className="plaza-glow" ref={glowEl} aria-hidden="true" />
        {hints.map((h) => (
          <kbd key={h.k} className="plaza-hint" style={{ left: `${(h.x / PLAZA_COLS) * 100}%`, top: `${(h.y / PLAZA_ROWS) * 100}%` }} aria-hidden="true">{h.key}</kbd>
        ))}
        <svg className="plaza-cones" viewBox={`0 0 ${PLAZA_COLS} ${PLAZA_ROWS}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="plaza-cone" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ffe9a8" stopOpacity=".55" />
              <stop offset="1" stopColor="#ffe9a8" stopOpacity="0" />
            </linearGradient>
          </defs>
          {coneWindows.map(({ x, y, z }) => (
            <g key={`${x},${y}`} clipPath={`url(#plaza-zc${z - 1})`} className="plaza-cone" style={{ opacity: roomLit[z - 1] || zoneLit[z - 1] ? 1 : 0 }}>
              <polygon points={`${x + 0.12},${y + 1.1} ${x + 0.88},${y + 1.1} ${x + 1.9},${y + 4.4} ${x - 0.9},${y + 4.4}`} fill="url(#plaza-cone)" />
            </g>
          ))}
        </svg>
        <svg className="plaza-darkmap" viewBox={`0 0 ${PLAZA_COLS} ${PLAZA_ROWS}`} preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <radialGradient id="plaza-hole">
              <stop offset="0" stopColor="#000" stopOpacity="1" />
              <stop offset=".55" stopColor="#000" stopOpacity=".85" />
              <stop offset="1" stopColor="#000" stopOpacity="0" />
            </radialGradient>
            {Array.from({ length: PLAZA_LIGHT_ZONES }, (_, i) => {
              return (
                <clipPath key={i} id={`plaza-zc${i}`}>
                  <path clipRule="evenodd" d={zonePath(i + 1)} />
                </clipPath>
              )
            })}
            <mask id="plaza-dm" maskUnits="userSpaceOnUse" x="0" y="0" width={PLAZA_COLS} height={PLAZA_ROWS}>
              {Array.from({ length: PLAZA_LIGHT_ZONES }, (_, i) => {
                return <path key={i} fillRule="evenodd" d={zonePath(i + 1)} fill="#fff" className="plaza-dm-zone" style={{ opacity: roomLit[i] ? 0 : zoneLit[i] ? (myRoom === i + 1 ? 0.5 : 0.3) : 1 }} />
              })}
              {[...litLamps].map((k) => {
                const [x, y] = k.split(',').map(Number)
                const r = PLAZA_LAMP_RADIUS[PLAZA_MAP[y!]?.[x!] ?? '']
                const zi = plazaLightZone(x!, y!) - 1
                if (!r || zi < 0 || roomLit[zi]) return null
                return (
                  <g key={k} clipPath={`url(#plaza-zc${zi})`}>
                    <circle cx={x! + 0.5} cy={y! + 0.5} r={r * 1.35} fill="url(#plaza-hole)" />
                  </g>
                )
              })}
            </mask>
          </defs>
          <rect width={PLAZA_COLS} height={PLAZA_ROWS} fill="rgba(8,10,34,.46)" mask="url(#plaza-dm)" />
        </svg>
        {sameLayout(layout, DEFAULT_PLAZA_LAYOUT) && PLAZA_ZONES.map((z) => (
          <span key={z.name} className="plaza-zone" style={{ left: `${(z.x / PLAZA_COLS) * 100}%`, top: `${(z.y / PLAZA_ROWS) * 100}%` }}>
            {z.name}
          </span>
        ))}
        {[...roomOwners].map(([r, o]) => {
          const rc = plazaOfficeRect(r)
          return (
            <span key={`rt${r}`} className="plaza-roomtag" style={{ left: `${(((rc.x0 + rc.x1) / 2) / PLAZA_COLS) * 100}%`, top: `${(rc.y0 / PLAZA_ROWS) * 100}%` }}>
              🏠 {o.id === myId ? 'Tu habitación' : o.name}
            </span>
          )
        })}
        {/* mascotas de quien no está: se quedan durmiendo en su oficina (sin lista de presentes aún no se sabe quién falta) */}
        {peers.length > 0 && saved.map((o) => {
          if (!o.pet || o.owner === myId || peers.some((p) => p.id === o.owner)) return null
          const at = petRest(o.room, o.pet)
          if (!at) return null
          const label = o.pet.name ? `${o.pet.name} (mascota de ${o.name}, desconectado)` : `Mascota de ${o.name} (desconectado)`
          return (
            <div key={`off${o.owner}`} className="plaza-petwrap" data-kind={o.pet.kind} data-st="sleep" data-walk="0" style={{ left: `${(at.x / PLAZA_COLS) * 100}%`, top: `${(at.y / PLAZA_ROWS) * 100}%`, zIndex: Math.round(at.y * 10) }}>
              <span className="plaza-pet" title={label}>
                <span className="plaza-pet-body" style={{ cursor: 'default' }}>{hasPetArt(o.pet.kind) ? <PetFigure kind={o.pet.kind} look={o.pet} /> : o.pet.kind}</span>
                {o.pet.name && <small>{o.pet.name}</small>}
              </span>
            </div>
          )
        })}
        {peers.map((p) => (
          <Fragment key={p.id}>
          <div
            ref={(el) => {
              if (el) els.current.set(p.id, el)
              else els.current.delete(p.id)
            }}
            className={`plaza-peer ${p.id === myId ? 'me' : ''}`}
            data-gest={GESTURE[emotes[p.id]]?.name}
            style={{ opacity: 0 }}
          >
            {p.id === myId && <span className="plaza-aura" style={{ width: `${((PLAZA_HEARING * 2) / PLAZA_COLS) * 100}cqw` }} />}
            <div className="plaza-av">
              <PlazaWalker c={p.character} style={p.style} />
              {bubbles[p.id] && <div className="plaza-bubble">{bubbles[p.id]}</div>}
              {emotes[p.id] && <div className="plaza-emote">{emotes[p.id]}</div>}
            </div>
            <span className="plaza-name" title={[STATUS_LABEL[p.status ?? 'disponible'], p.task].filter(Boolean).join(' · ')}>
              <i className={`plaza-dot ${p.status ?? 'disponible'}`} />
              {p.id === myId ? `${p.name} (tú)` : p.name}
              {p.task && <small className="plaza-task">{p.task}</small>}
            </span>
          </div>
          {p.pet && (
            <div
              ref={(el) => {
                if (el) petEls.current.set(p.id, el)
                else petEls.current.delete(p.id)
              }}
              className="plaza-petwrap"
              data-kind={p.pet.kind}
              style={{ opacity: 0 }}
            >
              <span className="plaza-pet" title={p.pet.name ? `${p.pet.name} (mascota de ${p.name})` : `Mascota de ${p.name}`}>
                {petFx[p.id] && <span className="plaza-pet-fx">{petFx[p.id]}</span>}
                <span
                  className="plaza-pet-body"
                  onClick={() => {
                    if (!p.pet) return
                    petReact(p.id, p.pet.kind, '💖')
                    if (p.id === myId) setPetMenu((v) => !v)
                  }}
                >
                  {hasPetArt(p.pet.kind) ? <PetFigure kind={p.pet.kind} look={p.pet} /> : p.pet.kind}
                </span>
                {p.pet.name && <small>{p.pet.name}</small>}
              </span>
              {p.id === myId && petMenu && pet && (
                <div className="plaza-petmenu" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => { callPet(); petReact(p.id, pet.kind, '📣'); setPetMenu(false) }}>📣 Ven aquí</button>
                  {(Object.keys(PET_MODE_LABEL) as Array<keyof typeof PET_MODE_LABEL>).map((m) => (
                    <button key={m} className={(pet.mode ?? 'sigue') === m ? 'on' : ''} onClick={() => { changePet({ ...pet, mode: m }); setPetMenu(false) }}>
                      {PET_MODE_LABEL[m]}
                    </button>
                  ))}
                  <button onClick={() => { petTreat(); petReact(p.id, pet.kind, '🍖'); setPetMenu(false) }}>🍖 Dar premio</button>
                  <button onClick={() => { setBallPick(true); setPetMenu(false) }}>🎾 Tirar pelota</button>
                  <button onClick={() => { petSleep(); petReact(p.id, pet.kind, '💤'); setPetMenu(false) }} title={pet.bed ? 'Va a su cama y se duerme' : 'Sin cama asignada: se duerme donde está'}>💤 A dormir{pet.bed ? ' en su cama' : ''}</button>
                  <button onClick={() => { setBedPick(true); setPetMenu(false) }}>🛏 {pet.bed ? 'Cambiar cama' : 'Asignar cama'}</button>
                  {pet.bed && <button onClick={() => { changePet({ ...pet, bed: undefined }); setPetMenu(false) }}>✖ Quitar cama</button>}
                </div>
              )}
            </div>
          )}
          </Fragment>
        ))}
        {bedPick && !editing && pet && (
          <>
            <div className="plaza-bedhint" onPointerDown={(e) => e.stopPropagation()}>
              {petBeds().length ? `Pulsa una cama del mapa para ${pet.name || 'tu mascota'}` : 'No hay camas: colócalas en ✏ Editar → Decoración → Cama de mascota'}
              <button onClick={() => setBedPick(false)}>Cancelar</button>
            </div>
            {petBeds().map((b) => (
              <div key={`${b.x},${b.y}`} className="plaza-bedmark" style={{ left: `${(b.x / PLAZA_COLS) * 100}%`, top: `${(b.y / PLAZA_ROWS) * 100}%`, width: `${100 / PLAZA_COLS}%`, height: `${100 / PLAZA_ROWS}%`, outlineOffset: 0, ...(pet.bed?.x === b.x && pet.bed?.y === b.y ? { background: 'rgba(80, 200, 120, .4)', borderColor: '#50c878' } : null) }} />
            ))}
            <div
              className="plaza-bedpick"
              onClick={(e) => {
                const c = cellAt(e)
                if (!c || plazaTile(c.x + 0.5, c.y + 0.5) !== 'q') return
                changePet({ ...pet, bed: c })
                petReact(myId, pet.kind, '🛏')
                setBedPick(false)
              }}
            />
          </>
        )}
        {ball && (
          <div className="plaza-ball" style={{ left: `${(ball.x / PLAZA_COLS) * 100}%`, top: `${(ball.y / PLAZA_ROWS) * 100}%` }}>🎾</div>
        )}
        {ballPick && !editing && pet && (
          <>
            <div className="plaza-bedhint" onPointerDown={(e) => e.stopPropagation()}>
              Pulsa dónde quieres tirar la pelota
              <button onClick={() => setBallPick(false)}>Cancelar</button>
            </div>
            <div
              className="plaza-bedpick"
              onClick={(e) => {
                const c = cellAt(e)
                if (!c) return
                // si la celda pulsada está ocupada (mueble, pared), se usa la libre más cercana en vez de ignorar el clic
                let x = c.x + 0.5
                let y = c.y + 0.5
                if (!free(x, y)) {
                  let best: { x: number; y: number } | null = null
                  for (let r = 1; r <= 3 && !best; r++)
                    for (let dy = -r; dy <= r; dy++)
                      for (let dx = -r; dx <= r; dx++) {
                        const nx = x + dx
                        const ny = y + dy
                        if (nx < 0 || ny < 1 || nx > PLAZA_COLS || ny > PLAZA_ROWS || !free(nx, ny)) continue
                        if (!best || Math.hypot(dx, dy) < Math.hypot(best.x - x, best.y - y)) best = { x: nx, y: ny }
                      }
                  if (!best) {
                    petReact(myId, pet.kind, '❓')
                    return
                  }
                  x = best.x
                  y = best.y
                }
                // en modo libre o quieta también obedece: la orden manda hasta que acabe o pasen 15 s
                petAct.current = { k: 'fetch', x, y, got: false, until: performance.now() + 15000 }
                petReact(myId, pet.kind, '🎾')
                setBall({ x, y })
                window.setTimeout(() => setBall((b) => (b && b.x === x && b.y === y ? null : b)), 15000)
                setBallPick(false)
              }}
            />
          </>
        )}
        {editing && (
          <div className="plaza-grid" style={tool.layer === 'move' ? { cursor: ghost ? 'grabbing' : 'grab' } : tool.layer === 'del' ? { cursor: ERASER_CURSOR } : undefined} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={cancelPointer} onContextMenu={(e) => { e.preventDefault(); const c = cellAt(e); if (c) deleteAt(c.x, c.y) }} />
        )}
        {editing && <PlacementMap layout={layout} layer={tool.layer} ch={tool.ch} />}
        {editing && ghost && (
          <div
            className={`plaza-ghost ${ghost.ok ? '' : 'bad'}`}
            style={{ left: `${(ghost.x / PLAZA_COLS) * 100}%`, top: `${(ghost.y / PLAZA_ROWS) * 100}%`, width: `${(ghost.n / PLAZA_COLS) * 100}%`, height: `${100 / PLAZA_ROWS}%` }}
          />
        )}
        {lampHover && (
          <div className="plaza-lampring" style={{ left: `${(Number(lampHover.split(',')[0]) / PLAZA_COLS) * 100}%`, top: `${(Number(lampHover.split(',')[1]) / PLAZA_ROWS) * 100}%`, width: `${100 / PLAZA_COLS}%`, height: `${100 / PLAZA_ROWS}%` }} />
        )}
        {inRoom && !media.call && (
          <button className="plaza-callbtn" onClick={() => void joinCall()}>
            📞 Unirse a la llamada de la sala{peers.some((p) => p.media?.call) ? ` (${peers.filter((p) => p.media?.call).length})` : ''}
          </button>
        )}
        {media.call && !callOpen && (
          <button className="plaza-callbtn live" onClick={() => setCallOpen(true)}>
            📞 En llamada · abrir
          </button>
        )}
        {!peers.length && !error &&<div className="plaza-empty">Entrando a la oficina…</div>}
        {nearCams.length > 0 && (
          <div className="plaza-prox">
            {nearCams.map((p) => (
              <div key={p.id} className="call-tile small">
                <VideoEl stream={rtc.current!.remote(p.id)!.main!} />
                <span className="call-name">{p.name}</span>
              </div>
            ))}
          </div>
        )}
        {peers.map((p) => {
          const m = p.id === myId ? null : rtc.current?.remote(p.id)?.main
          return m && m.getAudioTracks().length ? <RemoteAudio key={p.id} stream={m} volume={vol[p.id] ?? 0} sink={devs.spk} /> : null
        })}
        {media.call && callOpen && (
          <PlazaCall
            members={members}
            mic={!!media.mic}
            cam={!!media.cam}
            share={!!media.share}
            onMic={() => void device('mic')}
            onCam={() => void device('cam')}
            onShare={() => void toggleShare()}
            onLeave={leaveCall}
            onMinimize={() => setCallOpen(false)}
            onDevices={() => setDevOpen(true)}
            onBoard={() => setBoardOpen(true)}
            sources={sources}
            onPick={(id) => void pickScreen(id)}
          />
        )}
        {zoom && (
          <div className="dev-dialog" onClick={() => setZoom(null)} role="dialog" aria-label="Imagen ampliada">
            <EscapeKey onClose={() => setZoom(null)} />
            <span onClick={(e) => e.stopPropagation()}>
              <CloseX onClick={() => setZoom(null)} />
            </span>
            <img src={zoom} alt="Imagen ampliada" style={{ maxWidth: '92%', maxHeight: '92%', borderRadius: 8 }} />
          </div>
        )}
        {helpOpen && (
          <div className="dev-dialog" onClick={() => setHelpOpen(false)} role="dialog" aria-label="Ayuda de la oficina">
            <EscapeKey onClose={() => setHelpOpen(false)} />
            <div className="look-box" onClick={(e) => e.stopPropagation()}>
              <CloseX onClick={() => setHelpOpen(false)} />
              <b>Ayuda de la oficina</b>
              <ul className="plaza-help">
                <li><kbd>WASD</kbd> / flechas: moverte</li>
                <li><kbd>E</kbd>: sentarte, levantarte o abrir puertas</li>
                <li><kbd>P</kbd>: ordenador de al lado</li>
                <li><kbd>L</kbd>: encender o apagar la lámpara cercana</li>
                <li><kbd>C</kbd>: llamar a tu mascota; pulsa sobre ella para ver sus acciones</li>
                <li>Barra bajo el mapa: voz, cámara y «Dar un toque» para avisar a alguien de que le hablas</li>
                <li>Rueda del ratón: zoom en el mapa; arrastra para moverte por él</li>
                <li>Solo oyes y lees a quien tienes cerca; lo atenuado está fuera de tu alcance</li>
                <li>«Para» en el chat elige: quien esté cerca, toda la oficina o un privado</li>
              </ul>
            </div>
          </div>
        )}
        {boardOpen && <PlazaBoard remote={boardRemote} onClose={() => setBoardOpen(false)} />}
        {lookOpen && (
          <div className="dev-dialog" role="dialog" aria-label="Mi personaje" onClick={() => setLookOpen(false)}>
            <EscapeKey onClose={() => setLookOpen(false)} />
            <div className="look-box lk" onClick={(e) => e.stopPropagation()}>
              <header className="lk-head">
                <span className="lk-ico"><IconUser /></span>
                <div><b>Mi personaje</b><small>Así te ven tus compañeros en la oficina y el equipo</small></div>
                <CloseX onClick={() => setLookOpen(false)} />
              </header>
              <nav className="lk-tabs" role="tablist" aria-label="Secciones">
                {([['personaje', '🧑 Personaje', 'Cara, pelo, ropa y extras'], ['estilo', '🎨 Estilo de dibujo', 'Cómo se dibuja tu personaje'], ['mascota', '🐾 Mascota', 'Tu compañero en la oficina']] as const).map(([k, l, d]) => (
                  <button key={k} role="tab" aria-selected={lookTab === k} className={lookTab === k ? 'on' : ''} onClick={() => setLookTab(k)} title={d}>{l}</button>
                ))}
              </nav>
              {lookTab === 'estilo' && (
                <section className="lk-sec">
                  <h4>Estilo de dibujo</h4>
                  <CharStylePicker />
                </section>
              )}
              {lookTab === 'mascota' && (
                <section className="lk-sec">
                  <PetEditor pet={pet} onChange={changePet} onCall={callPet} />
                </section>
              )}
              {lookTab === 'personaje' && (
                <section className="lk-sec">
                  <MyCharacterEditor wide />
                </section>
              )}
            </div>
          </div>
        )}
        <div className={`plaza-hud ${hudOpen ? 'open' : ''}`}>
          {hudOpen && <div className="hud-bg" onClick={() => { setHudOpen(false); setLightsOpen(false); setRoomsOpen(false) }} />}
          {hudOpen && (
            <div className="hud-menu" role="menu">
              {myRoom > 0 && !editing && (
                <>
                  <button role="menuitem" className={zoneLit[myRoom - 1] ? 'lit' : ''} onClick={toggleLight} title="La luz de techo alumbra toda la sala; las demás lámparas, solo a su alrededor. L enciende o apaga la más cercana.">
                    <IconBulb /> {zoneLit[myRoom - 1] ? 'Apagar luz' : 'Encender luz'}
                  </button>
                  {lampList(myRoom).length > 1 && (
                    <>
                      <button role="menuitem" className={lightsOpen ? 'on' : ''} onClick={() => setLightsOpen((v) => !v)} title="Elegir qué lámparas quedan encendidas">
                        <IconBulb /> Lámparas <i className="hud-sp" /> <IconChevron />
                      </button>
                      {lightsOpen && (
                        <div className="hud-lamps">
                          {lampList(myRoom).map((l) => (
                            <label key={l.key} onMouseEnter={() => setLampHover(l.key)} onMouseLeave={() => setLampHover(null)}>
                              <input type="checkbox" checked={litLamps.has(l.key)} onChange={() => setLights([l.key], !litLamps.has(l.key))} />
                              {l.name}
                            </label>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  <hr />
                </>
              )}
              {!editing && (
                <button role="menuitem" onClick={() => { setLookOpen(true); setHudOpen(false) }} title="Cambia tu ropa, peinado y estilo de dibujo">
                  <IconUser /> Personaje
                </button>
              )}
              {!editing && claim && (
                <button role="menuitem" onClick={() => { gotoRef.current(claim.room); setHudOpen(false) }} title={`Te lleva a tu habitación (${claim.room})`}>
                  <span className="hud-emo">🚪</span> Ir a mi habitación
                </button>
              )}
              {!editing && (
                <button role="menuitem" className={roomsOpen ? 'on' : ''} aria-expanded={roomsOpen} onClick={() => setRoomsOpen((v) => !v)} title="Adueñarte de una habitación o ir a ella">
                  <span className="hud-emo">🏠</span> Habitaciones <i className="hud-sp" /> <IconChevron />
                </button>
              )}
              {!editing && roomsOpen && (
                <div className="plaza-roommenu">
                  {Array.from({ length: PLAZA_OFFICE_COUNT }, (_, i) => {
                    const r = i + 1
                    const o = roomOwners.get(r)
                    const mine = o?.id === myId
                    const go = (): void => { gotoRef.current(r); setRoomsOpen(false); setHudOpen(false) }
                    return (
                      <div key={r} className="plaza-roomrow">
                        <span>Habitación {r} · {o ? (mine ? 'tuya' : o.name) : 'libre'}</span>
                        {mine ? (
                          <span>
                            <button onClick={go}>Ir</button> <button onClick={dropRoom}>Soltar</button>
                          </span>
                        ) : o ? (
                          <span>
                            <button onClick={go}>Visitar</button>
                            {offices?.admin && saved.some((s) => s.room === r) && <> <button onClick={() => { if (window.confirm(`¿Quitar la habitación ${r} a ${o.name}?`)) void officeCall('social:officeRelease', r) }} title="Eres admin: dejas la habitación libre">Quitar</button></>}
                          </span>
                        ) : (
                          <button onClick={() => claimRoom(r)}>Adueñarme</button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
              {!editing && pet && (
                <>
                  <button role="menuitem" onClick={() => { callRef.current(); setHudOpen(false) }} title="La mascota viene a tu lado y te sigue (tecla C)">
                    <span className="hud-emo">📣</span> Llamar a mi mascota
                  </button>
                  <button role="menuitem" onClick={() => changePet({ ...pet, mode: pet.mode === 'sigue' ? 'libre' : pet.mode === 'libre' ? 'quieta' : 'sigue' })} title="Cambia cómo se comporta la mascota">
                    <span className="hud-emo">{pet.kind}</span> Mascota: {PET_MODE_LABEL[pet.mode ?? 'sigue']}
                  </button>
                </>
              )}
              {!editing && (
                <button role="menuitem" onClick={() => { setDuelOpen(true); setHudOpen(false) }} title="Combates por turnos, individuales o dobles, con los 151 Pokémon de la primera generación">
                  <span className="hud-emo">⚔️</span> Desafiar a un compañero
                </button>
              )}
              <button role="menuitem" className={editing ? 'accent' : ''} onClick={() => { setEditing((v) => !v); setHudOpen(false) }}>
                {editing ? <><IconCheck /> Terminar edición</> : <><IconPencil /> Editar oficina</>}
              </button>
              <button role="menuitem" className={xmas ? 'accent' : ''} onClick={() => { const v = !xmas; setXmas(v); localStorage.setItem('plaza-xmas', v ? '1' : '0') }} title="Luces, árboles y nieve en la terraza (solo los ves tú)">
                <span className="hud-emo">🎄</span> Adornos de Navidad: {xmas ? 'sí' : 'no'}
              </button>
              <button role="menuitem" onClick={() => { setHelpOpen(true); setHudOpen(false) }}>
                <IconHelp /> Controles y ayuda
              </button>
              <hr />
              <div className="hud-zoom" aria-label="Zoom del mapa">
                <button onClick={() => zoomTo(vw.z / 1.25)} disabled={vw.z <= 1} title="Alejar" aria-label="Alejar"><IconMinus /></button>
                <span>{Math.round(vw.z * 100)}%</span>
                <button onClick={() => zoomTo(vw.z * 1.25)} disabled={vw.z >= 3} title="Acercar (o rueda del ratón sobre el mapa)" aria-label="Acercar"><IconPlus /></button>
                <button onClick={() => setVw({ z: 1, x: 0, y: 0 })} disabled={vw.z <= 1} title="Restablecer el zoom" aria-label="Restablecer el zoom"><IconFit /></button>
              </div>
            </div>
          )}
          <button className={`hud-fab ${editing ? 'accent' : ''}`} onClick={() => setHudOpen((v) => !v)} aria-haspopup="menu" aria-expanded={hudOpen} title="Opciones del mapa" aria-label="Opciones del mapa">
            {hudOpen ? <IconX /> : <IconSliders />}
          </button>
        </div>
        {devOpen && <DeviceDialog value={devs} onChange={changeDevice} onClose={() => setDevOpen(false)} />}
      </div>
      {/* tus controles, a la vista bajo el mapa (también con el chat oculto) */}
      <div className="plaza-dockbar" role="toolbar" aria-label="Voz, cámara y avisos">
        <button type="button" className={`btn sm pd-btn ${media.mic ? 'live' : ''}`} aria-pressed={!!media.mic} onClick={() => void device('mic')} title="Voz de proximidad: te oyen quienes estén cerca">
          {media.mic ? <IconMic /> : <IconMicOff />}
          <span>{media.mic ? 'Voz activa' : 'Activar voz'}</span>
        </button>
        <button type="button" className={`btn sm pd-btn ${media.cam ? 'live' : ''}`} aria-pressed={!!media.cam} onClick={() => void device('cam')} title="Cámara: la ven quienes estén cerca">
          {media.cam ? <IconCam /> : <IconCamOff />}
          <span>{media.cam ? 'Cámara activa' : 'Activar cámara'}</span>
        </button>
        <button type="button" className="btn sm pd-btn icon" onClick={() => setDevOpen(true)} title="Elegir micrófono, cámara y salida de audio" aria-label="Dispositivos">
          <IconGear />
        </button>
        <i className="pd-sep" />
        <span className="pd-buzz">
          <button type="button" className="btn sm pd-btn" aria-haspopup="menu" aria-expanded={buzzOpen} onClick={() => setBuzzOpen((v) => !v)} title="Avisa a alguien de que quieres hablarle">
            <span className="pd-emo" aria-hidden="true">👋</span>
            <span>Dar un toque</span>
          </button>
          {buzzOpen && (
            <>
              <div className="pc-pop-bg" onClick={() => setBuzzOpen(false)} />
              <div className="pc-pop pc-up pd-pop" role="menu">
                {peers.filter((p) => p.id !== myId).length === 0 && <small className="pc-empty">No hay nadie más en la oficina</small>}
                {peers
                  .filter((p) => p.id !== myId)
                  .map((p) => (
                    <button key={p.id} type="button" role="menuitem" onClick={() => { buzz(p.id); setBuzzOpen(false) }}>
                      <i className={`st-${p.status ?? 'disponible'}`} />
                      {p.name}
                    </button>
                  ))}
              </div>
            </>
          )}
        </span>
      </div>
      </div>
      {alertMsg &&
        createPortal(
          // en el body: se ve aunque estés en otra pantalla de la app; `key` repite la sacudida en cada aviso
          <div key={alertMsg.at} className={`buzz-alert ${alertMsg.text ? '' : 'shake'}`} role="alert">
            <span className="ba-ico" aria-hidden="true">{alertMsg.text ? '💬' : '👋'}</span>
            <div>
              <b>{alertMsg.text ? alertMsg.name : `${alertMsg.name} te dio un toque`}</b>
              <small>{alertMsg.text ?? 'Quiere hablar contigo'}</small>
            </div>
            <button type="button" className="btn primary" onClick={() => answer(alertMsg.id)}>Responder</button>
            <button type="button" className="ba-x" onClick={() => setAlertMsg(null)} aria-label="Cerrar aviso"><IconX /></button>
          </div>,
          document.body
        )}
      {editing && (
        <aside className="plaza-palette" aria-label="Objetos de la oficina">
          <div className="pp-top">
            <b>Editar oficina</b>
            <span className="pp-acts">
              <button onClick={undo} disabled={!undoCount} title="Deshacer el último cambio (Ctrl+Z)"><IconUndo /> Deshacer</button>
              <button onClick={restore} title="Volver a la oficina original (se puede deshacer)">Restaurar</button>
            </span>
          </div>
          <div className="pp-tabs" role="tablist">
            {PALETTE.map((g) => (
              <button key={g.group} role="tab" aria-selected={palTab === g.group} className={palTab === g.group ? 'on' : ''} onClick={() => setPalTab(g.group)}>{g.group}</button>
            ))}
          </div>
          <div className="pp-body">
            {PALETTE.filter((g) => g.group === palTab).map((g) => (
              <div key={g.group} className={`pp-grid ${g.group === 'Edición' ? 'rows' : g.group === 'Paredes y puertas' ? 'walls' : ''}`}>
                {g.tools.map((t) => {
                  const on = tool.layer === t.layer && tool.ch === t.ch
                  const vs = t.layer === 'obj' ? plazaVariants(t.ch) : []
                  const sw = t.layer === 'floor' ? FLOOR_SWATCH[t.ch] : undefined
                  return (
                    <div key={t.layer + t.ch} className={`pp-card ${on ? 'on' : ''}`}>
                      <button type="button" className="pp-main" onClick={() => { setTool(t); if (vs.length) setVariant(null) }} title={t.label}>
                        {g.group !== 'Edición' && (
                          <span className="pp-art">
                            {t.layer === 'obj' ? (PLAZA_WALLS.includes(t.ch) ? <WallPreview ch={t.ch} /> : <PiecePreview ch={t.ch} code={vs[0]?.code ?? '.'} />) : sw ? <i style={{ background: sw }} /> : null}
                          </span>
                        )}
                        <span className="pp-name">{t.label}</span>
                      </button>
                      {vs.length > 0 && (
                        <div className="pp-vars" role="group" aria-label="Orientaciones de la pieza">
                          {vs.map((v) => (
                            <button key={v.code} type="button" className={on && variant === v.code ? 'on' : ''} title={`${v.label}${on && variant === v.code ? ' (clic otra vez: automático)' : ''}`} onClick={() => { if (!on) setTool(t); setVariant(on && variant === v.code ? null : v.code) }}>
                              <PiecePreview ch={t.ch} code={v.code} />
                              <small>{v.label}</small>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
          <div className="pp-foot">
            <div className="plaza-legend">
              <span><i className="pv-ok" /> se puede</span>
              <span><i className="pv-swap" /> sustituye</span>
              <span><i className="pv-no" /> no se puede</span>
            </div>
            <small>Clic derecho también borra. Con el borrador puedes arrastrar.</small>
          </div>
        </aside>
      )}
      <aside className={`plaza-chat ${chatOpen ? '' : 'collapsed'}`}>
        <header>
          <span className="pc-live" />
          <b>Chat de la oficina</b>
          <small>
            {peers.length} {peers.length === 1 ? 'persona' : 'personas'}
          </small>
          <span className="pc-hbtns">
            <button className="ib sm plaza-tool" onClick={() => { const v = dock === 'side' ? 'bottom' : 'side'; setDock(v); localStorage.setItem('plaza-chat-dock', v) }} title={dock === 'side' ? 'Acoplar el chat abajo' : 'Acoplar el chat al costado'} aria-label="Cambiar posición del chat">
              {dock === 'side' ? <IconDockBottom /> : <IconDockSide />}
            </button>
            <button className="ib sm plaza-tool" onClick={() => { const v = !chatOpen; setChatOpen(v); localStorage.setItem('plaza-chat-open', v ? '1' : '0') }} title={chatOpen ? 'Ocultar el chat' : 'Mostrar el chat'} aria-label={chatOpen ? 'Ocultar el chat' : 'Mostrar el chat'}>
              {chatOpen ? <IconX /> : <IconChat />}
            </button>
          </span>
        </header>
        <div className="plaza-me">
          <div className="pc-status">
            <button type="button" className="pc-status-btn" aria-haspopup="listbox" aria-expanded={statusOpen} onClick={() => setStatusOpen((v) => !v)}>
              <i className={`st-${prefs.status}`} />
              {STATUS_LABEL[prefs.status]}
              <IconChevron />
            </button>
            {statusOpen && (
              <>
                <div className="pc-pop-bg" onClick={() => setStatusOpen(false)} />
                <div className="pc-pop" role="listbox">
                  {(Object.keys(STATUS_LABEL) as PresenceStatus[]).map((s) => (
                    <button key={s} type="button" role="option" aria-selected={prefs.status === s} className={prefs.status === s ? 'on' : ''} onClick={() => { setPref({ status: s }); setStatusOpen(false) }}>
                      <i className={`st-${s}`} />
                      {STATUS_LABEL[s]}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="pc-icons">
            <button className={prefs.sound ? 'on' : ''} onClick={() => setPref({ sound: !prefs.sound })} title="Avisos sonoros al entrar alguien o recibir un privado o un toque" aria-label="Sonidos">
              {prefs.sound ? <IconBell /> : <IconBellOff />}
            </button>
          </div>
          <label className="plaza-sw" title="Los demás ven el título de la tarea que tienes en marcha">
            <input type="checkbox" checked={prefs.shareTask} onChange={(e) => setPref({ shareTask: e.target.checked })} />
            <i /> Mostrar mi tarea
          </label>
        </div>
        <div className="plaza-log" ref={logEl}>
          {!log.length && <p className="plaza-log-empty">Nadie ha hablado aún. Lo que escribas lo oirá quien esté cerca; con «Para todos», toda la oficina.</p>}
          {log.map((l) =>
            l.system ? (
              <div key={l.key} className="plaza-line sys">
                {l.text}
              </div>
            ) : (
              <div
                key={l.key}
                className={`plaza-line ${l.mine ? 'mine' : ''} ${l.priv ? 'priv' : ''}`}
                style={l.priv && l.peer ? { cursor: 'pointer' } : undefined}
                title={l.priv && l.peer ? 'Pulsa para responder en privado' : undefined}
                onClick={l.priv && l.peer ? (e) => { const peer = l.peer!; setReplyMenu({ peer, name: names.current.get(peer) ?? 'Alguien', x: e.clientX, y: e.clientY }) } : undefined}
              >
                <b>{l.name}</b>
                {l.all && <em>a todos</em>}
                {l.priv && <em>privado</em>}
                {l.text && <span>{l.text}</span>}
                {l.attach?.kind === 'img' && <img className="plaza-img" src={l.attach.data} alt="Imagen enviada" onClick={() => setZoom(l.attach!.data)} />}
                {l.attach?.kind === 'voice' && (
                  <div className="plaza-voice">
                    <audio controls preload="metadata" src={l.attach.data} />
                    <small>{l.attach.secs}s</small>
                  </div>
                )}
              </div>
            )
          )}
        </div>
        <div className="pc-dest" role="group" aria-label="Destinatario">
          <button type="button" className={dest === 'near' ? 'on' : ''} onClick={() => setDest('near')}>Quien esté cerca</button>
          <button type="button" className={dest === 'all' ? 'on' : ''} onClick={() => setDest('all')}>Toda la oficina</button>
          <span className="pc-priv">
            <button type="button" className={dest !== 'near' && dest !== 'all' ? 'on' : ''} aria-haspopup="listbox" aria-expanded={privOpen} onClick={() => setPrivOpen((v) => !v)}>
              {dest !== 'near' && dest !== 'all' ? `🔒 ${peers.find((p) => p.id === dest)?.name ?? 'Privado'}` : 'Privado'}
              <IconChevron />
            </button>
            {privOpen && (
              <>
                <div className="pc-pop-bg" onClick={() => setPrivOpen(false)} />
                <div className="pc-pop pc-up" role="listbox">
                  {peers.filter((p) => p.id !== myId).length === 0 && <small className="pc-empty">No hay nadie más en la oficina</small>}
                  {peers
                    .filter((p) => p.id !== myId)
                    .map((p) => (
                      <button key={p.id} type="button" role="option" aria-selected={dest === p.id} className={dest === p.id ? 'on' : ''} onClick={() => { setDest(p.id); setPrivOpen(false) }}>
                        <i className={`st-${p.status ?? 'disponible'}`} />
                        {p.name}
                      </button>
                    ))}
                </div>
              </>
            )}
          </span>
        </div>
        <form className="plaza-say" onSubmit={say}>
          <div className="plaza-compose">
            <input ref={sayInput} placeholder={dest === 'all' ? 'Mensaje para toda la oficina' : dest === 'near' ? 'Escribe a quienes están cerca…' : 'Mensaje privado'} value={text} maxLength={240} onChange={(e) => setText(e.target.value)} onPaste={(e) => {
              const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'))
              if (f) {
                e.preventDefault()
                sendImage(f)
              }
            }} />
            <input ref={fileEl} type="file" accept="image/*" hidden onChange={(e) => { sendImage(e.target.files?.[0]); e.target.value = '' }} />
            <span className="pc-emo">
              <button type="button" className="plaza-ico" title="Reacciones" aria-label="Reacciones" onClick={() => setEmoOpen((v) => !v)}>
                <IconSmile />
              </button>
              {emoOpen && (
                <>
                  <div className="pc-pop-bg" onClick={() => setEmoOpen(false)} />
                  <div className="pc-pop pc-emotes">
                    {EMOTES.map((e) => (
                      <button key={e} type="button" onClick={() => { emote(e); setEmoOpen(false) }} aria-label={`Reaccionar con ${e}`}>
                        {e}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </span>
            <button type="button" className="plaza-ico" title="Enviar una imagen (también puedes pegarla)" aria-label="Enviar imagen" onClick={() => fileEl.current?.click()}>
              <IconImage />
            </button>
            <button type="button" className={`plaza-ico ${recSecs !== null ? 'rec' : ''}`} title={recSecs !== null ? 'Enviar la nota de voz' : 'Grabar una nota de voz (máx. 30 s)'} aria-label="Nota de voz" onClick={() => void toggleVoice()}>
              {recSecs !== null ? <><IconStop />{recSecs}s</> : <IconMic />}
            </button>
            {recSecs !== null && (
              <button type="button" className="plaza-ico" title="Descartar la grabación" aria-label="Descartar" onClick={() => void toggleVoice(true)}>
                <IconX />
              </button>
            )}
          </div>
          <button className="plaza-send" disabled={!text.trim()} aria-label="Enviar" title="Enviar (Enter)">
            <IconSend />
          </button>
        </form>
        {replyMenu && (
          <>
            <div style={{ position: 'fixed', inset: 0, zIndex: 999 }} onClick={() => setReplyMenu(null)} onContextMenu={(e) => { e.preventDefault(); setReplyMenu(null) }} />
            <div className="plaza-replymenu" style={{ position: 'fixed', left: Math.min(replyMenu.x, window.innerWidth - 190), top: Math.min(replyMenu.y, window.innerHeight - 130), zIndex: 1000, background: 'var(--panel, #1c1a33)', border: '1px solid var(--ln, #3a3660)', borderRadius: 10, padding: 6, boxShadow: '0 8px 24px #0008', display: 'grid', gap: 4 }}>
              <small style={{ color: 'var(--muted)', padding: '2px 8px' }}>Privado de {replyMenu.name}</small>
              <button className="btn primary" disabled={!peers.some((p) => p.id === replyMenu.peer)} title={peers.some((p) => p.id === replyMenu.peer) ? undefined : 'Ya no está en la oficina'} onClick={() => { setDest(replyMenu.peer); setReplyMenu(null); window.setTimeout(() => sayInput.current?.focus(), 0) }}>
                Responder privado
              </button>
              <button className="btn" disabled={!peers.some((p) => p.id === replyMenu.peer)} onClick={() => { buzz(replyMenu.peer); setReplyMenu(null) }}>
                👋 Dar un toque
              </button>
            </div>
          </>
        )}
      </aside>
      <PlazaDuel open={duelOpen} onClose={() => setDuelOpen(false)} myId={myId} peers={peers} pet={pet} sound={prefs.sound} />
    </div>
  )
}
