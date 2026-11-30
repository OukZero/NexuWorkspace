import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, FormEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { applyPlazaLayout, chairFacing, DEFAULT_PLAZA_LAYOUT, PLAZA_COLS, PLAZA_FLOOR, PLAZA_HEARING, PLAZA_MAP, PLAZA_BLOCKERS, PLAZA_ROWS, PLAZA_SPAWN, PLAZA_WALLS, PLAZA_ZONES, plazaBlocked, plazaTile } from '../../../shared/plazaMap'
import type { PlazaLayout } from '../../../shared/plazaMap'
import type { PresenceStatus, SocialPeer } from '../../../shared/types'
import { PlazaScene } from './PlazaScene'
import { PlazaWalker } from './PlazaWalker'
import { useAppearance } from '../theme'

interface LogLine {
  key: number
  name: string
  text: string
  mine?: boolean
  all?: boolean
  /** mensaje privado */
  priv?: boolean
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

const STATUS_LABEL: Record<PresenceStatus, string> = { disponible: 'Disponible', ocupado: 'Ocupado', reunion: 'En reunión', fuera: 'Fuera' }
const EMOTES = ['👋', '👏', '😂', '❤️', '🎉', '☕']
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

/** Asientos: silla (C) y sofá (S). Quien se queda quieto sobre uno se ve sentado; los demás lo deducen igual, sin protocolo nuevo. */
const SEATS = 'CHJS'
const seatAt = (x: number, y: number): boolean => SEATS.includes(plazaTile(x, y))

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

/** Hacia dónde mira quien está sentado: al escritorio o la mesa que tiene delante, o de frente en un sofá. */
function seatFacing(x: number, y: number): 'u' | 'd' {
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
const LAYOUT_KEY = 'plaza-layout-v3'
interface Tool {
  /** capa que modifica: objetos o suelo */
  layer: 'obj' | 'floor' | 'move'
  ch: string
  label: string
}
/** Paleta del editor por grupos. La fila de entrada no admite piezas que bloqueen el paso. */
const PALETTE: Array<{ group: string; tools: Tool[] }> = [
  { group: 'Edición', tools: [{ layer: 'move', ch: '', label: '✋ Mover pieza' }] },
  {
    group: 'Paredes y puertas',
    tools: [
      { layer: 'obj', ch: '#', label: 'Pared' },
      { layer: 'obj', ch: 'E', label: 'Ladrillo' },
      { layer: 'obj', ch: 'G', label: 'Cristal' },
      { layer: 'obj', ch: 'N', label: 'Ventana' },
      { layer: 'obj', ch: 'Q', label: 'Pizarra' },
      { layer: 'obj', ch: 'R', label: 'Cuadro' },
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
      { layer: 'obj', ch: 'S', label: 'Sofá' },
      { layer: 'obj', ch: 'B', label: 'Estantería' },
      { layer: 'obj', ch: 'K', label: 'Mostrador' }
    ]
  },
  {
    group: 'Plantas',
    tools: [
      { layer: 'obj', ch: 'P', label: 'Monstera' },
      { layer: 'obj', ch: 'F', label: 'Helecho' },
      { layer: 'obj', ch: 'Y', label: 'Cactus' },
      { layer: 'obj', ch: 'A', label: 'Ficus' },
      { layer: 'obj', ch: 'Z', label: 'Flores' }
    ]
  },
  {
    group: 'Decoración',
    tools: [
      { layer: 'obj', ch: 'L', label: 'Lámpara' }
    ]
  },
  {
    group: 'Suelo',
    tools: [
      { layer: 'floor', ch: '.', label: 'Moqueta' },
      { layer: 'floor', ch: 'w', label: 'Madera' },
      { layer: 'floor', ch: 't', label: 'Baldosa' },
      { layer: 'floor', ch: 'g', label: 'Césped' },
      { layer: 'floor', ch: 'r', label: 'Alfombra' }
    ]
  }
]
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

const current = (): PlazaLayout => ({ obj: [...PLAZA_MAP], floor: [...PLAZA_FLOOR] })
const sameLayout = (a: PlazaLayout, b: PlazaLayout): boolean => a.obj.join() === b.obj.join() && a.floor.join() === b.floor.join()

function loadLayout(): PlazaLayout {
  try {
    return applyPlazaLayout(JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? 'null')) ?? current()
  } catch {
    return current()
  }
}

/** Oficina compartida: caminas con WASD o las flechas y solo oyes a quien tienes cerca. */
export function PlazaRoom({ myId }: { myId: string }): ReactNode {
  const { charStyle } = useAppearance()
  const [layout, setLayout] = useState<PlazaLayout>(loadLayout)
  const [editing, setEditing] = useState(false)
  const [tool, setTool] = useState<Tool>({ layer: 'obj', ch: 'T', label: 'Escritorio' })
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
  const [error, setError] = useState('')
  // el historial se conserva entre sesiones (solo en este equipo)
  const [log, setLog] = useState<LogLine[]>(loadLog)
  // destino del chat: cerca, toda la oficina o el id de una persona (privado)
  const [dest, setDest] = useState('near')
  const [prefs, setPrefs] = useState(loadPrefs)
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
  const timers = useRef<Record<string, number>>({})
  const spots = useRef(new Map<string, Spot>())
  const els = useRef(new Map<string, HTMLDivElement>())
  const roomEl = useRef<HTMLDivElement>(null)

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
    const offPos = window.api.onSocialPos(({ id, x, y, vx = 0, vy = 0, sit = false }) => {
      const s = spot.get(id) ?? mk(x, y)
      Object.assign(s, { tx: x, ty: y, vx, vy, sit, at: performance.now() })
      spot.set(id, s)
    })
    const offSay = window.api.onSocialSay(({ id, text: t, all: global, to }) => {
      const me = spot.get(myId)
      const s = spot.get(id)
      // privado: sin límite de distancia y sin burbuja sobre el personaje
      if (to) {
        const who = id === myId ? `Tú → ${names.current.get(to) ?? 'Alguien'}` : (names.current.get(id) ?? 'Alguien')
        pushRef.current({ name: who, text: t, mine: id === myId, priv: true })
        if (id !== myId && prefsRef.current.sound) beep([880, 1175])
        return
      }
      // el mensaje solo llega a quien está dentro del radio de audición, salvo los dirigidos a todos
      if (!global && id !== myId && me && s && Math.hypot(me.x - s.x, me.y - s.y) > PLAZA_HEARING) return
      pushRef.current({ name: id === myId ? 'Tú' : (names.current.get(id) ?? 'Alguien'), text: t, mine: id === myId, all: !!global })
      setBubbles((b) => ({ ...b, [id]: t }))
      window.clearTimeout(timers.current[id])
      timers.current[id] = window.setTimeout(() => setBubbles((b) => Object.fromEntries(Object.entries(b).filter(([k]) => k !== id))), 6000)
    })
    // la oficina es de todo el equipo: llega el diseño guardado y los cambios de los demás
    const applyRemote = (l: { obj: string[]; floor: string[] }): boolean => {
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
      setEmotes((m) => ({ ...m, [id]: emoji }))
      window.clearTimeout(timers.current[`e${id}`])
      timers.current[`e${id}`] = window.setTimeout(() => setEmotes((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== id))), 2800)
    })
    window.api
      .call('social:join', charStyle)
      .then(async () => {
        await window.api.call('social:presence', prefsRef.current.status, prefsRef.current.shareTask)
        try {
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
    // E: sentarse en el asiento más cercano o, si ya lo estás, levantarse
    const toggleSit = (): void => {
      const me = spot.get(myId)
      if (!me) return
      // si solo pisas la silla caminando, E te sienta; ya sentado, te levanta
      if (snappedSeat(me.x, me.y)) standUp(me)
      else {
        const seat = nearSeat(me.x, me.y)
        if (!seat) return
        Object.assign(me, { x: seat.x, y: seat.y, vx: 0, vy: 0 })
      }
      dirty = true
    }
    const down = (e: KeyboardEvent): void => {
      if (e.code === 'KeyE' && !e.repeat && !typing(e.target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        toggleSit()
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
        }
      }
      const w = roomEl.current?.clientWidth ?? 0
      const h = roomEl.current?.clientHeight ?? 0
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
        el.dataset['walk'] = walking ? '1' : '0'
        if (Math.abs(vx) > 0.1) el.style.setProperty('--face', vx < 0 ? '-1' : '1')
        // perfil al ir de lado, espalda al subir, frente al bajar; al parar conserva la última orientación
        if (Math.hypot(vx, vy) > 0.3) el.dataset['dir'] = Math.abs(vx) > Math.abs(vy) ? 's' : vy < 0 ? 'u' : 'd'
        // se inclina hacia donde avanza, en proporción a la velocidad
        el.style.setProperty('--lean', `${((vx / SPEED) * 6).toFixed(2)}deg`)
        // profundidad: lo que está más abajo (más cerca de la cámara) se ve algo mayor
        const depth = 0.92 + 0.16 * (s.y / PLAZA_ROWS)
        // transform en vez de left/top: no fuerza layout en cada fotograma
        el.style.transform = `translate3d(${(s.x / PLAZA_COLS) * w}px, ${(s.y / PLAZA_ROWS) * h}px, 0) scale(${depth.toFixed(3)})`
        // sentado: quieto sobre un asiento; el escritorio o la mesa de delante tapa las piernas
        const still = Math.hypot(s.vx, s.vy) < 0.1 && (id === myId || Math.hypot(s.tx - s.x, s.ty - s.y) < 0.1)
        const seated = still && s.sit && seatAt(s.x, s.y)
        el.dataset['sit'] = seated ? '1' : '0'
        let z = Math.round(s.y * 10)
        if (seated) {
          const cx = Math.floor(s.x)
          const cy = Math.floor(s.y)
          const face = seatFacing(cx, cy)
          el.dataset['dir'] = face
          if (plazaTile(cx, cy) === 'S') z = (cy + 1) * 10 + 1
          else if (face === 'u') z = cy * 10 + 3 // sobre el escritorio (cy*10) y tras el respaldo de la silla (cy*10+4)
        }
        el.style.zIndex = String(z)
        // quien queda fuera de tu radio se atenúa: no lo oyes
        el.style.opacity = id === myId || !me || Math.hypot(me.x - s.x, me.y - s.y) <= PLAZA_HEARING ? '1' : '.5'
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', clear)
      offRoom()
      offPos()
      offSay()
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
  const cellAt = (e: ReactPointerEvent): { x: number; y: number } | null => {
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
    if (!c || tool.layer === 'move') return
    const { x, y } = c
    const { layer, ch } = tool
    if (layer === 'obj' && !cellAllowed(y, ch)) return
    const put = ch === '.' && layer === 'obj' && y === 0 ? '#' : ch
    const src = layer === 'obj' ? PLAZA_MAP : PLAZA_FLOOR
    if (src[y]?.[x] === put) return
    const edit = (rows: string[]): string[] => rows.map((row, j) => (j === y ? row.slice(0, x) + put + row.slice(x + 1) : row))
    const before = current()
    const saved = applyPlazaLayout(layer === 'obj' ? { obj: edit(PLAZA_MAP), floor: PLAZA_FLOOR } : { obj: PLAZA_MAP, floor: edit(PLAZA_FLOOR) })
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
  const onDown = (e: ReactPointerEvent): void => {
    const c = cellAt(e)
    if (!c) return
    e.currentTarget.setPointerCapture(e.pointerId)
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
    painting.current = true
    stroke.current = false
    paint(e)
  }
  const onMove = (e: ReactPointerEvent): void => {
    const d = drag.current
    if (d) {
      const c = cellAt(e)
      if (c) setGhost({ x: c.x - d.off, y: c.y, n: d.n, ok: canDrop(d, c.x - d.off, c.y) })
    } else if (painting.current) paint(e)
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
  const setPref = (patch: Partial<typeof prefs>): void => {
    const next = { ...prefs, ...patch }
    setPrefs(next)
    localStorage.setItem(PREFS_KEY, JSON.stringify(next))
    if (patch.status || patch.shareTask !== undefined) void window.api.call('social:presence', next.status, next.shareTask).catch((e: Error) => setError(e.message))
  }
  const emote = (emoji: string): void => {
    void window.api.call('social:emote', emoji).catch(() => undefined)
  }
  useEffect(() => {
    localStorage.setItem(LOG_KEY, JSON.stringify(log.slice(-60)))
  }, [log])

  useEffect(() => {
    const el = logEl.current
    if (el) el.scrollTop = el.scrollHeight
  }, [log])

  return (
    <div className="plaza">
      <div className="plaza-stage">
      {error && <div className="soc-msg">⚠ {error}</div>}
      <div className="plaza-room" ref={roomEl} style={{ aspectRatio: `${PLAZA_COLS} / ${PLAZA_ROWS}`, '--cols': PLAZA_COLS, '--rows': PLAZA_ROWS } as CSSProperties} role="application" aria-label="Oficina: muévete con WASD o las flechas; E para sentarte o levantarte">
        <PlazaScene layout={layout} />
        {sameLayout(layout, DEFAULT_PLAZA_LAYOUT) && PLAZA_ZONES.map((z) => (
          <span key={z.name} className="plaza-zone" style={{ left: `${(z.x / PLAZA_COLS) * 100}%`, top: `${(z.y / PLAZA_ROWS) * 100}%` }}>
            {z.name}
          </span>
        ))}
        {peers.map((p) => (
          <div
            key={p.id}
            ref={(el) => {
              if (el) els.current.set(p.id, el)
              else els.current.delete(p.id)
            }}
            className={`plaza-peer ${p.id === myId ? 'me' : ''}`}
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
        ))}
        {editing && (
          <div className="plaza-grid" style={tool.layer === 'move' ? { cursor: ghost ? 'grabbing' : 'grab' } : undefined} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={cancelPointer} />
        )}
        {editing && ghost && (
          <div
            className={`plaza-ghost ${ghost.ok ? '' : 'bad'}`}
            style={{ left: `${(ghost.x / PLAZA_COLS) * 100}%`, top: `${(ghost.y / PLAZA_ROWS) * 100}%`, width: `${(ghost.n / PLAZA_COLS) * 100}%`, height: `${100 / PLAZA_ROWS}%` }}
          />
        )}
        <div className="plaza-edit">
          {editing && (
            <>
              {PALETTE.map((g) => (
                <div key={g.group} className="plaza-edit-group">
                  <span>{g.group}</span>
                  {g.tools.map((t) => (
                    <button key={t.layer + t.ch} className={tool.layer === t.layer && tool.ch === t.ch ? 'on' : ''} onClick={() => setTool(t)}>
                      {t.label}
                    </button>
                  ))}
                </div>
              ))}
              <button onClick={undo} disabled={!undoCount} title="Deshacer el último cambio (Ctrl+Z)">
                ↶ Deshacer
              </button>
              <button onClick={restore} title="Volver a la oficina original (se puede deshacer)">
                Restaurar
              </button>
            </>
          )}
          <button className={editing ? 'on' : ''} onClick={() => setEditing((v) => !v)}>
            {editing ? 'Listo' : '✎ Editar oficina'}
          </button>
        </div>
        <div className="plaza-hint">WASD / flechas: moverte · E: sentarte o levantarte junto a una silla o sofá</div>
        {!peers.length && !error &&<div className="plaza-empty">Entrando a la oficina…</div>}
      </div>
      </div>
      <aside className="plaza-chat">
        <header>
          <b>Chat de la oficina</b>
          <small>
            {peers.length} {peers.length === 1 ? 'persona' : 'personas'}
          </small>
        </header>
        <div className="plaza-me">
          <select value={prefs.status} onChange={(e) => setPref({ status: e.target.value as PresenceStatus })} aria-label="Tu estado">
            {(Object.keys(STATUS_LABEL) as PresenceStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          <label title="Los demás ven el título de la tarea que tienes en marcha">
            <input type="checkbox" checked={prefs.shareTask} onChange={(e) => setPref({ shareTask: e.target.checked })} /> Mostrar mi tarea
          </label>
          <button className={prefs.sound ? 'on' : ''} onClick={() => setPref({ sound: !prefs.sound })} title="Avisos sonoros al entrar alguien o recibir un privado">
            {prefs.sound ? '🔔' : '🔕'}
          </button>
        </div>
        <div className="plaza-emotes">
          {EMOTES.map((e) => (
            <button key={e} onClick={() => emote(e)} aria-label={`Reaccionar con ${e}`}>
              {e}
            </button>
          ))}
        </div>
        <div className="plaza-log" ref={logEl}>
          {!log.length && <p className="plaza-log-empty">Nadie ha hablado aún. Lo que escribas lo oirá quien esté cerca; con «Para todos», toda la oficina.</p>}
          {log.map((l) =>
            l.system ? (
              <div key={l.key} className="plaza-line sys">
                {l.text}
              </div>
            ) : (
              <div key={l.key} className={`plaza-line ${l.mine ? 'mine' : ''} ${l.priv ? 'priv' : ''}`}>
                <b>{l.name}</b>
                {l.all && <em>a todos</em>}
                {l.priv && <em>privado</em>}
                <span>{l.text}</span>
              </div>
            )
          )}
        </div>
        <form className="plaza-say" onSubmit={say}>
          <input placeholder={dest === 'all' ? 'Mensaje para toda la oficina' : dest === 'near' ? 'Di algo: lo oirán quienes estén cerca' : 'Mensaje privado'} value={text} maxLength={240} onChange={(e) => setText(e.target.value)} />
          <button className="btn primary" disabled={!text.trim()}>
            Enviar
          </button>
        </form>
        <label className="plaza-all">
          Para
          <select value={dest} onChange={(e) => setDest(e.target.value)}>
            <option value="near">Quien esté cerca</option>
            <option value="all">Toda la oficina</option>
            {peers
              .filter((p) => p.id !== myId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (privado)
                </option>
              ))}
          </select>
        </label>
        <small className="soc-hint">WASD o flechas para moverte · lo que se ve atenuado está fuera de tu alcance</small>
      </aside>
    </div>
  )
}
