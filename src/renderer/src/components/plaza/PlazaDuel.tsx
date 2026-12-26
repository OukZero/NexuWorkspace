import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { SocialBattle, SocialPeer, SocialPet } from '../../../../shared/types'
import { botAct, CATEGORY_LABEL, calcDamage, canFight, canSwitchTo, damageRange, dmgMul, DOUBLE_MAX, foesOf, HP_MULT, LEVEL, matchup, MAX_TEAM, needing, newBattle, newMon, POTION_HEAL, resolveTurn, RULES, SPECIES, statsOf, targetsFoe, TYPE_LABEL, TYPES, typeEff, type Act, type Battle, type BType, type Ev, type Mon, type Move, type Side, type Status } from '../../../../shared/battle'
import { AttackFx } from './duel/AttackFx'
import { BattleSprite, PokemonPicker, PokemonSprite, randomPokemon } from './duel/Pokemon'
import { cry, effect, eventSound, quiet, setSoundEnabled, stopSounds } from './duel/sounds'
import { CloseX, EscapeKey } from './PlazaCall'
import { WINTER_SCENE, WinterBackground, WinterPlatforms, WinterSnow } from './duel/WinterScene'

/** Icono de cada tipo en el menú de ataques. */
const FX: Record<string, string> = { electrico: '⚡', fuego: '🔥', normal: '💥', dragon: '🐉', acero: '⚔️', volador: '🌪️', agua: '💧', planta: '🍃', hielo: '❄️', lucha: '🥊', veneno: '☠️', tierra: '🪨', psiquico: '🔮', bicho: '🐛', roca: '🪨', fantasma: '👻', siniestro: '🌑', hada: '🧚', psn: '☠️', boost: '⬆️', down: '⬇️', par: '💫', brn: '🔥' }
const TYPE_COLOR: Record<BType, string> = {
  normal: '#9aa0a6', fuego: '#ef6a2e', agua: '#4a90e2', electrico: '#f5c518', planta: '#5fbd58', hielo: '#7fd6e0', lucha: '#c03028', veneno: '#a040a0', tierra: '#c8a850',
  volador: '#8fa8f0', psiquico: '#f85888', bicho: '#a8b820', roca: '#b8a038', fantasma: '#705898', dragon: '#6f5bd6', siniestro: '#705848', acero: '#7e94a6', hada: '#ee99ac'
}
const CAT_ICON = { fisico: '💪', especial: '✨', estado: '🌀' } as const
const STATUS_LABEL = { par: 'PAR', brn: 'QUE', psn: 'ENV' } as const
/** Texto del multiplicador de tipo (×4, ×2, ×½…). */
const mulText = (x: number): string => (x === 0 ? '×0' : x === 0.25 ? '×¼' : x === 0.5 ? '×½' : `×${x}`)
const sleep = (ms: number): Promise<void> => new Promise((r) => window.setTimeout(r, ms))
/** Rival de práctica: no es una persona, elige sus acciones al azar. */
const BOT = '__bot__'
const INVITE_MS = 30_000
const GONE_MS = 12_000
const PICK_KEY = 'duel.pokemon'
const TEAM_KEY = 'duel.team'
const SIZE_KEY = 'duel.size'
const MODE_KEY = 'duel.mode'
const MUTE_KEY = 'duel.muted'
/** Puestos de un mensaje: dos equipos de hasta 5 si una persona maneja los dos. */
const TEAM_SLOTS = DOUBLE_MAX * 2 > MAX_TEAM ? DOUBLE_MAX * 2 : MAX_TEAM
const STATUS_VERB: Record<Status, string> = { par: 'paralizar', brn: 'quemar', psn: 'envenenar' }
const STAT_SHORT = { atk: 'Ataque', def: 'Defensa', spa: 'At. Esp.', spe: 'Velocidad' } as const
const boostText = (mv: Move): string => (['atk', 'def', 'spa', 'spe'] as const).filter((k) => mv.boost?.[k]).map((k) => `+${mv.boost?.[k]} ${STAT_SHORT[k]}`).join(', ')
/** Nombre con el que pelea: el de la mascota solo si es ese mismo Pokémon. */
const nickFor = (id: string, pet: SocialPet | null): string => (pet && ((id === '25' && pet.kind === '⚡') || (id === '6' && pet.kind === '🐲')) ? pet.name : '')

/** Lo que viene de otro cliente no es de fiar: solo se admite una acción bien formada. */
function cleanAct(v: unknown): Act | null {
  const a = v as { t?: string; i?: unknown; to?: unknown } | null
  if (!a) return null
  if (a.t === 'potion') return { t: 'potion' }
  if (a.t === 'run') return { t: 'run' }
  const index = (x: unknown, max: number): boolean => Number.isInteger(x) && (x as number) >= 0 && (x as number) < max
  if (a.t === 'move' && index(a.i, 4)) return { t: 'move', i: a.i as number, ...(index(a.to, 4) ? { to: a.to as number } : {}) }
  if (a.t === 'switch' && index(a.i, MAX_TEAM)) return { t: 'switch', i: a.i as number }
  return null
}

interface Squad { team: string[]; nick: string }
/** Lo que se acuerda antes de pelear. `seats[puesto]` es quién lo maneja; los primeros `width` son el bando de quien desafía. */
interface Setup { bid: string; seed: number; width: number; size: number; seats: string[] }
type Squads = Record<number, Squad>

/** Equipo que llega de otro cliente: del tamaño pedido y solo con Pokémon conocidos. */
function cleanSquad(v: unknown, size: number): Squad | null {
  const d = v as { team?: unknown; nick?: unknown } | null
  const team = d?.team
  if (!Array.isArray(team) || team.length !== size || !team.every((k) => typeof k === 'string' && canFight(k))) return null
  return { team: team as string[], nick: String(d?.nick ?? '').slice(0, 20) }
}

/** Los equipos de los puestos indicados, o null si falta alguno o está mal. */
function cleanSquads(v: unknown, slots: number[], size: number): Squads | null {
  const out: Squads = {}
  for (const i of slots) {
    const q = cleanSquad((v as Record<string, unknown> | null)?.[i], size)
    if (!q) return null
    out[i] = q
  }
  return out
}

function cleanSetup(bid: string, v: unknown): Setup | null {
  const d = v as Partial<Setup> | null
  if (!d || typeof d.seed !== 'number' || (d.width !== 1 && d.width !== 2)) return null
  const max = d.width === 2 ? DOUBLE_MAX : MAX_TEAM
  if (!Number.isInteger(d.size) || (d.size as number) < 1 || (d.size as number) > max) return null
  if (!Array.isArray(d.seats) || d.seats.length !== d.width * 2 || !d.seats.every((x) => typeof x === 'string' && x.length < 60)) return null
  return { bid, seed: d.seed >>> 0, width: d.width, size: d.size as number, seats: d.seats }
}

const slotsFor = (seats: string[], id: string): number[] => seats.flatMap((x, i) => (x === id ? [i] : []))
const humans = (seats: string[], except: string): string[] => [...new Set(seats)].filter((x) => x !== BOT && x !== except)
const sideIn = (width: number, slot: number): Side => (slot < width ? 0 : 1)
const newSeed = (): number => (Math.random() * 0xffffffff) >>> 0

/** Completa el equipo con Pokémon al azar hasta el tamaño pedido. */
function fillTeam(team: string[], size: number): string[] {
  const out = team.slice(0, size)
  while (out.length < size) {
    const k = randomPokemon()
    if (!out.includes(k)) out.push(k)
  }
  return out
}

/** Reto que me han hecho: lo que trae quien desafía. */
interface Incoming { from: string; setup: Setup; host: Squads; at: number }
/** Reto que he lanzado: faltan por aceptar los de `pending`. */
interface Inviting { setup: Setup; squads: Squads; pending: string[]; at: number }
interface Match {
  setup: Setup
  /** Quién maneja cada puesto ahora (cambia si alguien se va y le releva su compañero). */
  seats: string[]
  squads: Squads
  me: Side
  battle: Battle
  /** Acciones recibidas o elegidas, por turno y puesto. */
  acts: Map<number, Map<number, Act>>
  /** Lo que llevo elegido este turno y aún no he enviado. */
  draft: Map<number, Act>
  over: boolean
  gone: Set<string>
}
interface View {
  hp: number[]
  par: (Status | null)[]
  text: string
  menu: 'none' | 'main' | 'moves' | 'target' | 'team' | 'over'
  active: number[]
  /** Puesto para el que estoy eligiendo y, al apuntar, con qué ataque. */
  slot: number
  move: number
  by: number | null
  hit: number | null
  heal: number | null
  fx: string | null
  /** quién lanza, sobre quién cae y si es súper eficaz */
  from: number | null
  at: number | null
  strong: boolean
  /** cambia con cada efecto para que la animación se repita */
  n: number
  result: string
}

/** Reto entre compañeros al estilo de los combates Pokémon: individual o dobles, con los 151 de la primera generación. */
export function PlazaDuel({ open, onClose, myId, peers, pet, sound }: { open: boolean; onClose: () => void; myId: string; peers: SocialPeer[]; pet: SocialPet | null; sound: boolean }): ReactNode {
  const [incoming, setIncoming] = useState<Incoming | null>(null)
  const [inviting, setInviting] = useState<Inviting | null>(null)
  /** Ya acepté: espero a que acepten los demás. */
  const [joined, setJoined] = useState<Incoming | null>(null)
  const [note, setNote] = useState('')
  const [view, setView] = useState<View | null>(null)
  const [sure, setSure] = useState(false)
  const [info, setInfo] = useState(false)
  /** Combate minimizado: se oculta la pantalla completa para seguir usando Nexu (el combate sigue en pie). */
  const [mini, setMini] = useState(false)
  const [muted, setMuted] = useState(() => localStorage.getItem(MUTE_KEY) === '1')
  const inMatch = view !== null
  const viewRef = useRef(view)
  viewRef.current = view
  // al salir del combate no deben quedar gritos en cola
  useEffect(() => { if (!inMatch) stopSounds() }, [inMatch])
  useEffect(() => stopSounds, [])
  // manda el sonido de la plaza; el botón del combate solo silencia el combate
  useEffect(() => setSoundEnabled(sound && !muted), [sound, muted])
  const toggleMute = (): void => {
    setMuted(!muted)
    localStorage.setItem(MUTE_KEY, muted ? '0' : '1')
  }
  const [mode, setMode] = useState<1 | 2>(() => (localStorage.getItem(MODE_KEY) === '2' ? 2 : 1))
  const [size, setSize] = useState(() => Math.min(MAX_TEAM, Math.max(1, Number(localStorage.getItem(SIZE_KEY)) || 1)))
  const [team, setTeam] = useState<string[]>(() => {
    const saved = (localStorage.getItem(TEAM_KEY) ?? localStorage.getItem(PICK_KEY) ?? '').split(',').filter((k) => canFight(k))
    return fillTeam(saved.length ? saved : [pet?.kind === '🐲' ? '6' : '25'], TEAM_SLOTS)
  })
  /** Dobles: compañero ('' = yo manejo los dos) y rivales marcados. */
  const [partner, setPartner] = useState('')
  const [foes, setFoes] = useState<string[]>([])
  /** Qué se está eligiendo: un puesto del equipo propio o el rival de práctica. */
  const [choosing, setChoosing] = useState<number | 'foe' | null>(null)
  const teamRef = useRef(team)
  teamRef.current = team
  const match = useRef<Match | null>(null)
  const invitingRef = useRef(inviting)
  const incomingRef = useRef(incoming)
  const joinedRef = useRef(joined)
  const peersRef = useRef(peers)
  const petRef = useRef(pet)
  const alive = useRef(true)
  const playing = useRef(false)
  const lastSeen = useRef(new Map<string, number>())
  /** Elecciones que llegan antes que el aviso de que empieza el combate. */
  const early = useRef<SocialBattle[]>([])
  invitingRef.current = inviting
  incomingRef.current = incoming
  joinedRef.current = joined
  peersRef.current = peers
  petRef.current = pet

  const nameOf = useCallback((id: string): string => id === BOT ? 'Entrenador' : id === myId ? 'Tú' : peersRef.current.find((p) => p.id === id)?.name ?? 'Tu rival', [myId])
  const send = useCallback((to: string, kind: SocialBattle['kind'], bid: string, data?: unknown): void => {
    if (to === BOT || to === myId) return
    void window.api.call('social:battle', to, kind, bid, data).catch(() => undefined)
  }, [myId])
  const sendAll = useCallback((seats: string[], kind: SocialBattle['kind'], bid: string, data?: unknown): void => {
    for (const id of humans(seats, myId)) send(id, kind, bid, data)
  }, [myId, send])

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  /** Mis equipos para los puestos que manejo: con dos puestos, cada uno toma su tramo de la lista. */
  const mySquads = (setup: { size: number; seats: string[] }): Squads =>
    Object.fromEntries(slotsFor(setup.seats, myId).map((slot, k) => {
      const t = teamRef.current.slice(k * setup.size, (k + 1) * setup.size)
      return [slot, { team: t, nick: nickFor(t[0], petRef.current) }]
    }))

  // al empezar el combate se cierra el selector de rivales
  useEffect(() => {
    if (view && open) onClose()
  }, [view, open, onClose])
  useEffect(() => {
    if (!view) setMini(false)
  }, [view])

  const patch = (p: Partial<View>): void => setView((v) => (v ? { ...v, ...p } : v))

  /** Puestos que me toca elegir y aún no tienen acción. */
  const myPending = (m: Match): number[] => {
    const acts = m.acts.get(m.battle.turn)
    return needing(m.battle).filter((i) => m.seats[i] === myId && !acts?.has(i))
  }

  /** Abre el menú del siguiente puesto mío sin elegir. */
  const ask = (m: Match, slot: number): void => {
    const mon = m.battle.mons[slot]
    patch(mon.hp > 0 ? { menu: 'main', slot, text: `¿Qué hará ${mon.nick}?` } : { menu: 'team', slot, text: '¿A quién sacas?' })
  }

  /** Lleva el turno hasta donde se pueda: pide mis elecciones, espera las de otros o lo calcula y lo reproduce. */
  const advance = useCallback((keep = false): void => {
    const m = match.current
    if (!m || playing.current || m.over || m.battle.winner !== null) return
    const need = needing(m.battle)
    const turn = m.battle.turn
    const acts = m.acts.get(turn) ?? new Map<number, Act>()
    m.acts.set(turn, acts)
    for (const i of need) if (m.seats[i] === BOT && !acts.has(i)) acts.set(i, botAct(m.battle, i, m.setup.seed))
    if (need.every((i) => acts.has(i))) {
      const out = resolveTurn(m.battle, m.battle.mons.map((_, i) => acts.get(i) ?? { t: 'wait' }), m.setup.seed)
      m.acts.delete(turn)
      m.draft.clear()
      m.battle = out.battle
      void play(out.events, out.battle, m)
      return
    }
    const mine = myPending(m).filter((i) => !m.draft.has(i))
    // si llega la elección de otro mientras yo elijo ataque, no se me devuelve al menú principal
    const v = viewRef.current
    if (keep && v && v.menu !== 'none' && v.menu !== 'over' && mine.includes(v.slot)) return
    if (mine.length) return ask(m, mine[0])
    const who = [...new Set(need.filter((i) => !acts.has(i)).map((i) => nameOf(m.seats[i])))]
    patch({ menu: 'none', text: `Esperando a ${who.join(' y ')}…` })
  }, [nameOf])

  /** Reproduce la crónica del turno: cada evento es una línea del cuadro de texto con su animación. */
  const play = useCallback(async (events: Ev[], b: Battle, m: Match): Promise<void> => {
    playing.current = true
    for (const e of events) {
      if (!alive.current || match.current !== m || m.over) return
      eventSound(e, (slot) => b.teams[slot][(e.active ?? b.active)[slot]].kind)
      setView((v) => v && { ...v, text: e.text, hp: e.hp, active: e.active ?? v.active, par: e.st ?? v.par, by: e.by ?? null, hit: e.hit ?? null, heal: e.heal ?? null, fx: e.fx ?? (e.heal !== undefined ? 'heal' : null), from: e.from ?? null, at: e.at ?? null, strong: (e.eff ?? 1) > 1, n: v.n + 1, menu: 'none' })
      // los gritos largos no se cortan ni se quedan atrás, con un tope por si el audio falla
      await Promise.all([sleep(e.fx || e.by !== undefined ? 1100 : 900), Promise.race([quiet(), sleep(3000)])])
    }
    if (!alive.current || match.current !== m || m.over) return
    playing.current = false
    const calm = { by: null, hit: null, heal: null, fx: null, from: null, at: null, strong: false }
    patch(calm)
    if (b.winner === null) return advance()
    m.over = true
    effect(b.winner === m.me ? 'win' : 'lose')
    patch({ ...calm, menu: 'over', result: b.winner === m.me ? '¡Ganaste el combate!' : 'Has perdido el combate…' })
  }, [advance])

  const begin = useCallback((setup: Setup, squads: Squads): void => {
    const squad = (q: Squad): Mon[] => q.team.map((k, i) => newMon(k, i === 0 ? q.nick : ''))
    const b = newBattle(setup.seats.map((_, i) => squad(squads[i])))
    const mine = slotsFor(setup.seats, myId)
    const me = sideIn(setup.width, mine[0] ?? 0)
    const m: Match = { setup, seats: [...setup.seats], squads, me, battle: b, acts: new Map(), draft: new Map(), over: false, gone: new Set() }
    match.current = m
    playing.current = false
    lastSeen.current = new Map(humans(setup.seats, myId).map((id) => [id, Date.now()]))
    setInviting(null)
    setIncoming(null)
    setJoined(null)
    setSure(false)
    setNote('')
    setView({ active: b.active, hp: b.mons.map((x) => x.hp), par: b.mons.map(() => null), text: '¡Empieza el combate!', menu: 'none', slot: mine[0] ?? 0, move: 0, by: null, hit: null, heal: null, fx: null, from: null, at: null, strong: false, n: 0, result: '' })
    stopSounds()
    for (const mon of b.mons) cry(mon.kind)
    for (const msg of early.current.filter((x) => x.bid === setup.bid)) takePick(msg)
    early.current = []
    // el menú se abre en el siguiente ciclo, cuando la vista ya existe
    window.setTimeout(advance, 0)
  }, [advance, myId])

  /** Elecciones de otra persona: solo valen para puestos de su bando y no pisan lo ya recibido. */
  const takePick = (msg: SocialBattle): void => {
    const m = match.current
    if (!m || m.setup.bid !== msg.bid) return
    const d = (msg.data ?? {}) as { turn?: number; acts?: unknown }
    const own = slotsFor(m.setup.seats, msg.id)[0]
    if (own === undefined || typeof d.turn !== 'number' || !Array.isArray(d.acts)) return
    const turn = m.acts.get(d.turn) ?? new Map<number, Act>()
    for (const pair of d.acts.slice(0, 4) as [unknown, unknown][]) {
      const slot = pair?.[0] as number
      const act = cleanAct(pair?.[1])
      if (act && Number.isInteger(slot) && slot >= 0 && slot < m.seats.length && sideIn(m.setup.width, slot) === sideIn(m.setup.width, own) && !turn.has(slot)) turn.set(slot, act)
    }
    m.acts.set(d.turn, turn)
  }

  const finish = useCallback((result: string): void => {
    playing.current = false
    if (match.current) match.current.over = true
    setView((v) => v && { ...v, menu: 'over', result, text: result, by: null, hit: null, heal: null, fx: null, from: null, at: null, strong: false })
  }, [])

  /** Alguien del combate se va: su compañero toma sus puestos; si el bando se queda sin nadie, pierde. */
  const dropPlayer = useCallback((id: string): void => {
    const m = match.current
    if (!m || m.gone.has(id) || !m.setup.seats.includes(id)) return
    m.gone.add(id)
    if (m.over) {
      setNote(`${nameOf(id)} salió del combate.`)
      return
    }
    const side = sideIn(m.setup.width, m.setup.seats.indexOf(id))
    const heir = m.seats.find((x, i) => sideIn(m.setup.width, i) === side && x !== id && !m.gone.has(x))
    if (!heir) return finish(side === m.me ? 'Tu bando abandonó el combate.' : `${nameOf(id)} dejó el combate. ¡Ganas por abandono!`)
    m.seats = m.seats.map((x) => (x === id ? heir : x))
    if (heir === myId) setNote(`${nameOf(id)} se fue: ahora manejas también sus Pokémon.`)
    advance(true)
  }, [advance, finish, myId, nameOf])

  const start = useCallback((setup: Setup, squads: Squads): void => {
    sendAll(setup.seats, 'start', setup.bid, { v: RULES, seed: setup.seed, width: setup.width, size: setup.size, seats: setup.seats, squads })
    begin(setup, squads)
  }, [begin, sendAll])

  const acceptInvite = (inc: Incoming): void => {
    const mine = mySquads(inc.setup)
    setChoosing(null)
    setIncoming(null)
    setJoined({ ...inc, at: Date.now() })
    joinedRef.current = { ...inc, at: Date.now() }
    send(inc.from, 'accept', inc.setup.bid, { squads: mine })
  }

  /** Mensajes de los demás. */
  useEffect(() => {
    return window.api.onSocialBattle((msg) => {
      const cur = match.current
      if (msg.kind === 'invite') {
        const d = (msg.data ?? {}) as { v?: number; squads?: unknown }
        // otra versión calcularía el turno de forma distinta
        if (d.v !== RULES) return send(msg.id, 'decline', msg.bid, 'version')
        const setup = cleanSetup(msg.bid, msg.data)
        if (!setup || !setup.seats.includes(myId) || !setup.seats.includes(msg.id)) return
        const host = cleanSquads(d.squads, slotsFor(setup.seats, msg.id), setup.size)
        if (!host) return
        const inc: Incoming = { from: msg.id, setup, host, at: Date.now() }
        const inv = invitingRef.current
        // varios pidieron la revancha a la vez: vale la de quien tiene el id menor y los demás la aceptan
        if (inv && cur?.over && cur.setup.seats.includes(msg.id)) {
          if (myId < msg.id) return
          setInviting(null)
          invitingRef.current = null
          return acceptInvite(inc)
        }
        // ocupado (en combate o con otro reto): se rechaza solo
        if ((cur && !cur.over) || inv || incomingRef.current || joinedRef.current) return send(msg.id, 'decline', msg.bid, 'busy')
        setIncoming(inc)
        return
      }
      if (msg.kind === 'accept') {
        const inv = invitingRef.current
        if (!inv || inv.setup.bid !== msg.bid || !inv.pending.includes(msg.id)) return
        const got = cleanSquads((msg.data as { squads?: unknown } | null)?.squads, slotsFor(inv.setup.seats, msg.id), inv.setup.size)
        if (!got) return
        const next: Inviting = { ...inv, squads: { ...inv.squads, ...got }, pending: inv.pending.filter((x) => x !== msg.id) }
        invitingRef.current = next
        if (next.pending.length) return setInviting(next)
        invitingRef.current = null
        start(next.setup, next.squads)
        return
      }
      if (msg.kind === 'start') {
        const inc = joinedRef.current
        const d = (msg.data ?? {}) as { squads?: unknown }
        if (!inc || inc.setup.bid !== msg.bid || inc.from !== msg.id) return
        const setup = cleanSetup(msg.bid, msg.data)
        if (!setup || setup.seats.join() !== inc.setup.seats.join() || setup.size !== inc.setup.size) return
        const squads = cleanSquads(d.squads, setup.seats.map((_, i) => i), setup.size)
        if (!squads) return
        joinedRef.current = null
        begin(setup, squads)
        return
      }
      if (msg.kind === 'decline' || msg.kind === 'cancel') {
        const inv = invitingRef.current
        if (inv && inv.setup.bid === msg.bid && inv.setup.seats.includes(msg.id)) {
          invitingRef.current = null
          setInviting(null)
          sendAll(inv.setup.seats.filter((x) => x !== msg.id), 'cancel', inv.setup.bid)
          setNote(msg.data === 'busy' ? `${nameOf(msg.id)} está ocupado ahora mismo.` : msg.data === 'version' ? `${nameOf(msg.id)} tiene otra versión de la app: actualizadla todos.` : `${nameOf(msg.id)} rechazó el desafío.`)
        }
        if (incomingRef.current?.setup.bid === msg.bid && incomingRef.current.from === msg.id) setIncoming(null)
        if (joinedRef.current?.setup.bid === msg.bid && joinedRef.current.from === msg.id) {
          setJoined(null)
          setNote('Se canceló el combate.')
        }
        if (cur && msg.kind === 'cancel' && cur.setup.bid === msg.bid) dropPlayer(msg.id)
        return
      }
      if (msg.kind === 'pick') {
        if (!cur || cur.setup.bid !== msg.bid) {
          if (joinedRef.current?.setup.bid === msg.bid) early.current.push(msg)
          return
        }
        lastSeen.current.set(msg.id, Date.now())
        takePick(msg)
        advance(true)
      }
    })
  }, [advance, begin, dropPlayer, myId, nameOf, send, sendAll, start])

  // el reto sin respuesta caduca; quien se va de la oficina en pleno combate lo abandona
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now()
      const inv = invitingRef.current
      if (inv && now - inv.at > INVITE_MS) {
        sendAll(inv.setup.seats, 'cancel', inv.setup.bid)
        setInviting(null)
        setNote('No respondieron al desafío.')
      }
      const inc = incomingRef.current
      if (inc && now - inc.at > INVITE_MS) setIncoming(null)
      const waiting = joinedRef.current
      if (waiting && now - waiting.at > INVITE_MS + 5000) setJoined(null)
      const m = match.current
      if (m && !m.over) {
        for (const id of humans(m.setup.seats, myId)) {
          if (peersRef.current.some((p) => p.id === id)) lastSeen.current.set(id, now)
          else if (now - (lastSeen.current.get(id) ?? now) > GONE_MS) dropPlayer(id)
        }
      }
    }, 1000)
    return () => window.clearInterval(t)
  }, [dropPlayer, myId, sendAll])

  /** Lanza el reto: si no hay nadie más que yo y la máquina, empieza ya. */
  const challenge = (width: number, n: number, seats: string[], botTeam?: string[]): void => {
    const setup: Setup = { bid: `${myId.slice(0, 8)}-${Date.now().toString(36)}`, seed: newSeed(), width, size: n, seats }
    const squads: Squads = mySquads(setup)
    const bots = slotsFor(seats, BOT)
    const rival = botTeam ?? fillTeam([], n * bots.length)
    bots.forEach((slot, k) => { squads[slot] = { team: rival.slice(k * n, (k + 1) * n), nick: '' } })
    const pending = humans(seats, myId)
    setNote('')
    if (!pending.length) return begin(setup, squads)
    const inv: Inviting = { setup, squads, pending, at: Date.now() }
    invitingRef.current = inv
    setInviting(inv)
    sendAll(seats, 'invite', setup.bid, { v: RULES, seed: setup.seed, width, size: n, seats, squads })
  }

  const doubleSize = Math.min(size, DOUBLE_MAX)
  const rematch = (): void => {
    const m = match.current
    if (!m || inviting) return
    const w = m.setup.width
    // quien pide la revancha pasa a ser el bando 0
    const mineFirst = m.me === 0 ? m.setup.seats : [...m.setup.seats.slice(w), ...m.setup.seats.slice(0, w)]
    const seats = [...mineFirst]
    if (w === 2 && seats[1] === myId && seats[0] !== myId) [seats[0], seats[1]] = [seats[1], seats[0]]
    const bots = slotsFor(m.setup.seats, BOT)
    challenge(w, m.setup.size, seats, bots.length ? bots.flatMap((i) => m.squads[i].team) : undefined)
  }

  const choosePokemon = (id: string): void => {
    if (choosing === 'foe') challenge(1, size, [myId, BOT], fillTeam([id], size))
    else if (choosing !== null) {
      stopSounds()
      cry(id)
      // si ya estaba en otro puesto, se intercambian
      const next = [...team]
      const at = next.indexOf(id)
      if (at >= 0) next[at] = next[choosing]
      next[choosing] = id
      teamRef.current = next
      setTeam(next)
      localStorage.setItem(TEAM_KEY, next.join(','))
    }
    setChoosing(null)
  }

  const chooseSize = (n: number): void => {
    setSize(n)
    localStorage.setItem(SIZE_KEY, String(n))
  }
  const chooseMode = (n: 1 | 2): void => {
    setMode(n)
    localStorage.setItem(MODE_KEY, String(n))
  }

  const decline = (): void => {
    const inc = incomingRef.current
    if (inc) send(inc.from, 'decline', inc.setup.bid)
    setIncoming(null)
  }

  /** Guarda lo elegido para un puesto; cuando ya están todos los míos, se envían juntos. */
  const choose = (slot: number, act: Act): void => {
    const m = match.current
    if (!m || playing.current || m.over) return
    m.draft.set(slot, act)
    // rendirse vale para todo el bando
    if (act.t === 'run') for (const i of myPending(m)) m.draft.set(i, act)
    setSure(false)
    const mine = myPending(m)
    const next = mine.find((i) => !m.draft.has(i))
    if (next !== undefined) return ask(m, next)
    const turn = m.battle.turn
    const acts = m.acts.get(turn) ?? new Map<number, Act>()
    for (const i of mine) acts.set(i, m.draft.get(i) as Act)
    m.acts.set(turn, acts)
    sendAll(m.seats, 'pick', m.setup.bid, { turn, acts: mine.map((i) => [i, m.draft.get(i)]) })
    advance()
  }

  /** Vuelve a elegir para el puesto anterior, antes de haber enviado. */
  const undo = (): void => {
    const m = match.current
    if (!m) return
    const last = [...m.draft.keys()].pop()
    if (last === undefined) return
    m.draft.delete(last)
    ask(m, last)
  }

  const pickMove = (slot: number, i: number): void => {
    const m = match.current
    if (!m) return
    const mon = m.battle.mons[slot]
    const mv = SPECIES[mon.kind].moves[i]
    const targets = foesOf(m.battle, slot)
    if (targets.length > 1 && (!mv || targetsFoe(mv))) patch({ menu: 'target', move: i })
    else choose(slot, { t: 'move', i, to: targets[0] })
  }

  const leaveMatch = (): void => {
    const m = match.current
    if (m) {
      sendAll(m.setup.seats, 'cancel', m.setup.bid)
      if (inviting) sendAll(inviting.setup.seats, 'cancel', inviting.setup.bid)
    }
    setInviting(null)
    setIncoming(null)
    setJoined(null)
    setNote('')
    match.current = null
    playing.current = false
    setView(null)
  }

  const m = match.current

  /** Efectos secundarios de un ataque, en texto corto. */
  const effectsOf = (mv: Move): string[] =>
    [mv.status ? `${mv.status.chance} % de ${STATUS_VERB[mv.status.kind]}` : '', mv.flinch ? `${mv.flinch} % de amedrentar` : '', mv.drop ? `${mv.drop.chance} % de bajar la Defensa` : '',
      boostText(mv), mv.drain ? `Recupera el ${mv.drain * 100} % del daño` : '', mv.heal ? `Recupera el ${mv.heal * 100} % de los PS` : ''].filter(Boolean)

  const moveTip = (mv: Move): string =>
    [`${TYPE_LABEL[mv.type]} · ${CATEGORY_LABEL[mv.category]}`, mv.power ? `Potencia ${mv.power}` : 'Sin daño', `Precisión ${mv.acc} %`, mv.prio ? `Prioridad +${mv.prio}` : '', ...effectsOf(mv)].filter(Boolean).join(' · ')

  /** Panel con las estadísticas, la tabla de tipos de cada uno y el cálculo de daño de cada ataque. */
  const infoPanel = (a: Mon, z: Mon): ReactNode => {
    const chip = (t: BType): ReactNode => <i key={t} className="duel-chip" style={{ background: TYPE_COLOR[t] }}>{TYPE_LABEL[t]}</i>
    const card = (mon: Mon, other: Mon, title: string): ReactNode => {
      const sp = SPECIES[mon.kind]
      const s = statsOf(mon.kind)
      const mu = matchup(sp.types)
      const groups: [number, string][] = [[4, `×${dmgMul(4)} Muy débil`], [2, `×${dmgMul(2)} Débil`],[0.5, '×½ Resiste'], [0.25, '×¼ Resiste mucho'], [0, '×0 Inmune']]
      return (
        <section className="duel-card">
          <h4>{title}: {mon.nick} <small>({sp.name})</small></h4>
          <p className="duel-chips">{sp.types.map(chip)}</p>
          <table className="duel-stats"><tbody>
            <tr><th title={`PS ×${HP_MULT} para que los combates duren más`}>PS</th><td>{sp.base.hp}</td><td>{s.hp}</td><th>At.</th><td>{sp.base.atk}</td><td>{s.atk}</td><th>Def.</th><td>{sp.base.def}</td><td>{s.def}</td></tr>
            <tr><th>At.Esp.</th><td>{sp.base.spa}</td><td>{s.spa}</td><th>Def.Esp.</th><td>{sp.base.sdf}</td><td>{s.sdf}</td><th>Vel.</th><td>{sp.base.spe}</td><td>{s.spe}</td></tr>
          </tbody></table>
          <p className="duel-hint">Base → Nv. {LEVEL} (IV 31, EV 0, naturaleza neutra){sp.item ? ` · Objeto: ${sp.item} (×2 Ataque y At.Esp.)` : ''}</p>
          <div className="duel-eff">
            {groups.map(([x, label]) => {
              const ts = TYPES.filter((t) => mu[t] === x)
              return ts.length ? <p key={x}><b>{label}:</b> {ts.map(chip)}</p> : null
            })}
            <p><b>×1 Normal:</b> el resto de tipos.</p>
          </div>
          <table className="duel-moves"><thead><tr><th>Ataque</th><th>Tipo</th><th>Cat.</th><th>Pot.</th><th>Prec.</th><th>vs {other.nick}</th></tr></thead><tbody>
            {sp.moves.map((mv) => {
              const dr = damageRange(mon, other, mv)
              return (
                <tr key={mv.name} title={moveTip(mv)}>
                  <td>{mv.name}</td><td>{chip(mv.type)}</td><td>{CATEGORY_LABEL[mv.category]}</td><td>{mv.power || '—'}</td><td>{mv.acc}%</td>
                  <td>{mv.power ? <>{dr.min}–{dr.max} PS ({Math.round((dr.min / other.maxHp) * 100)}–{Math.round((dr.max / other.maxHp) * 100)} %) <b className={dr.eff > 1 ? 'good' : dr.eff < 1 ? 'bad' : ''}>{mulText(dmgMul(dr.eff))}</b>{dr.stab ? ' STAB' : ''}</> : 'Estado'}</td>
                </tr>
              )
            })}
          </tbody></table>
        </section>
      )
    }
    // ejemplo resuelto con el mejor ataque propio contra el rival
    const best = SPECIES[a.kind].moves.filter((mv) => mv.power > 0).sort((x, y) => damageRange(a, z, y).max - damageRange(a, z, x).max)[0]
    const ex = best ? calcDamage(a, z, best, 100, false) : null
    return (
      <div className="duel-info" role="dialog" aria-label="Información del combate" onClick={() => setInfo(false)}>
        <EscapeKey onClose={() => setInfo(false)} />
        <div className="duel-info-box" onClick={(e) => e.stopPropagation()}>
          <CloseX onClick={() => setInfo(false)} />
          <h3>📖 Información del combate</h3>
          <div className="duel-info-grid">{card(a, z, 'Tú')}{card(z, a, 'Rival')}</div>
          <section className="duel-card">
            <h4>Cálculo de daño</h4>
            <p><code>Daño = ⌊(⌊(⌊2·Nv/5 + 2⌋ · Potencia · Ataque/Defensa) / 50⌋ + 2) × Crítico × Azar × STAB × Tipos × Quemadura⌋</code></p>
            <ul>
              <li><b>Ataque / Defensa:</b> los ataques físicos usan Ataque y Defensa; los especiales, At.Esp. y Def.Esp. Cada etapa (−6…+6) multiplica por (2+n)/2 o 2/(2−n).</li>
              <li><b>Crítico:</b> 1/24 de probabilidad, ×1.5; ignora las bajadas de ataque propias y las subidas de defensa del rival.</li>
              <li><b>Azar:</b> entre 85 % y 100 %.</li>
              <li><b>STAB:</b> ×1.5 si el ataque es del mismo tipo que quien lo usa.</li>
              <li><b>Tipos:</b> se combinan los dos tipos del defensor. Para que los combates no se resuelvan en dos golpes, súper eficaz es ×{dmgMul(2)} (doble debilidad ×{dmgMul(4)}) y los PS van multiplicados por {HP_MULT}.</li>
              <li><b>Quemadura:</b> ×0.5 al daño físico; quita 1/16 de los PS máximos por turno. Los de tipo Fuego no se queman.</li>
              <li><b>Parálisis:</b> velocidad ×0.5 y 25 % de no poder moverse. Los de tipo Eléctrico no se paralizan.</li>
              <li><b>Veneno:</b> quita 1/8 de los PS máximos por turno. Los de tipo Veneno y Acero no se envenenan.</li>
              <li><b>Orden:</b> primero los objetos, luego la prioridad del ataque y después la velocidad (empate al azar).</li>
              <li><b>Superpoción:</b> recupera {POTION_HEAL} PS. <b>Forcejeo</b> (sin PP): 50 de potencia sin tipo y retroceso de 1/4 de los PS máximos.</li>
            </ul>
            {ex && best && <p className="duel-ex"><b>Ejemplo:</b> {a.nick} usa {best.name} contra {z.nick} (azar 100 %, sin crítico): {ex.text}. Con tipos {mulText(dmgMul(typeEff(best.type, SPECIES[z.kind].types)))}.</p>}
          </section>
        </div>
      </div>
    )
  }

  // ── pantalla de combate ──
  const battleUi =
    view && m ? (
      (() => {
        const b = m.battle
        const doubles = b.width === 2
        // durante la reproducción manda quien está en pantalla, no el estado final del turno
        const shown = (i: number): Mon => b.teams[i][view.active[i]]
        const all = b.teams.map((_, i) => i)
        const mySide = all.filter((i) => sideIn(b.width, i) === m.me)
        const foeSide = all.filter((i) => sideIn(b.width, i) !== m.me)
        const slot = view.slot
        const mine = shown(slot)
        const sp = SPECIES[mine.kind]
        const potions = b.potions[slot]
        const forced = mine.hp <= 0
        const choosingNow = view.menu === 'main' || view.menu === 'moves' || view.menu === 'target' || view.menu === 'team'
        const aims = all.filter((i) => sideIn(b.width, i) !== m.me && view.hp[i] > 0)
        const rival = shown(aims[0] ?? foeSide[0])
        const owner = (i: number): string => (m.seats[i] === myId ? 'Tú' : nameOf(m.seats[i]))
        const sideName = (slots: number[]): string => [...new Set(slots.map(owner))].join(' y ')
        const box = (i: number, who: 'me' | 'foe', p: number): ReactNode => {
          const mon = shown(i)
          const hp = view.hp[i]
          const pct = Math.max(0, Math.min(100, (hp / mon.maxHp) * 100))
          return (
            <div key={i} className={`duel-box ${who}${doubles ? ` p${p}` : ''}${choosingNow && slot === i ? ' turn' : ''}`}>
              <b>{mon.nick}</b>
              <span className="duel-lv">Nv. {LEVEL}{view.par[i] && <i className={`duel-st ${view.par[i]}`}>{STATUS_LABEL[view.par[i] as Status]}</i>}</span>
              <span className="duel-types">
                {SPECIES[mon.kind].types.map((t) => <i key={t} style={{ background: TYPE_COLOR[t] }}>{TYPE_LABEL[t]}</i>)}
                {doubles && <em className="duel-owner">{owner(i)}</em>}
              </span>
              {b.teams[i].length > 1 && (
                <span className="duel-balls" aria-label="Equipo">
                  {b.teams[i].map((x, k) => <i key={k} className={k === view.active[i] ? (hp > 0 ? 'on' : 'out') : x.hp > 0 ? '' : 'out'} />)}
                </span>
              )}
              <div className="duel-hp" aria-label={`Vida ${Math.round(pct)} %`}>
                <span>PS</span>
                <div><i style={{ width: `${pct}%`, background: pct > 50 ? '#4ccf6b' : pct > 20 ? '#f0c030' : '#e5484d' }} /></div>
              </div>
              {who === 'me' && <small>{hp} / {mon.maxHp}</small>}
            </div>
          )
        }
        const sprite = (i: number, who: 'me' | 'foe', p: number): ReactNode => {
          const mon = shown(i)
          const cls = ['duel-spot', who, doubles ? `p${p}` : '', view.by === i ? 'atk' : '', view.hit === i ? 'hurt' : '', view.hit === i && view.from !== null ? 'struck' : '', view.hp[i] <= 0 ? 'faint' : ''].filter(Boolean).join(' ')
          return (
            <div key={i} className={cls} data-slot={i}>
              <BattleSprite key={mon.kind} id={mon.kind} back={who === 'me'} />
            </div>
          )
        }
        const struck = view.from !== null && view.hit !== null
        const fxOn = view.at ?? view.hit ?? view.heal ?? view.by
        const undoButton = m.draft.size > 0 && <button className="btn sm duel-back" onClick={undo}>← Rehacer la elección anterior</button>
        return (
          <>
          <div className={`duel${mini ? ' mini' : ''}`} role="dialog" aria-label="Combate" aria-hidden={mini}>
            <div className={`duel-field ${WINTER_SCENE}${doubles ? ' doubles' : ''}${struck ? ' striking' : ''}${struck && view.strong ? ' quake' : ''}`}>
              <WinterBackground />
              <WinterPlatforms />
              <div className="duel-vs"><span>{sideName(foeSide)}</span> <em>vs</em> <span>{sideName(mySide)}</span><b>Turno {b.turn - (playing.current || b.winner !== null ? 1 : 0)}</b></div>
              <button className="duel-min" onClick={() => setMini(true)} aria-label="Minimizar el combate" title="Minimizar: sigue usando Nexu y vuelve cuando quieras">⤓</button>
              <button className="duel-sound" disabled={!sound} onClick={toggleMute} aria-pressed={muted || !sound} aria-label="Silenciar el combate" title={!sound ? 'El sonido de la plaza está apagado' : muted ? 'Activar el sonido' : 'Silenciar'}>{muted || !sound ? '🔇' : '🔊'}</button>
              {foeSide.map((i, p) => box(i, 'foe', p))}
              {foeSide.map((i, p) => sprite(i, 'foe', p))}
              {mySide.map((i, p) => sprite(i, 'me', p))}
              <WinterSnow />
              {view.fx && fxOn !== null && <AttackFx key={view.n} from={struck ? view.from : null} to={fxOn} kind={view.fx} strong={view.strong} />}
              {mySide.map((i, p) => box(i, 'me', p))}
            </div>
            <div className={`duel-bottom${view.menu === 'moves' || view.menu === 'team' || view.menu === 'target' ? ' picking' : ''}${view.menu === 'over' ? ' over' : ''}`}>
              <div className="duel-text" aria-live="polite">
                <span>{view.menu === 'over' ? view.result : view.text}</span>
                {note && view.menu !== 'over' && <small className="duel-note">{note}</small>}
                {choosingNow && <small className="duel-prompt">{view.menu === 'main' ? 'Elige una acción' : view.menu === 'moves' ? 'Elige un movimiento' : view.menu === 'target' ? 'Elige a quién atacar' : 'Elige quién sale'}</small>}
                {view.menu !== 'none' && <i className="duel-more">▼</i>}
              </div>
              {view.menu === 'main' && (
                <div className="duel-menu">
                  <button className="primary" onClick={() => patch({ menu: 'moves' })}><b>⚔️ Luchar</b><small>Usa un movimiento de {mine.nick}</small></button>
                  <button onClick={() => setInfo(true)}><b>📖 Información</b><small>Estado, tipos y daño</small></button>
                  <button disabled={potions <= 0 || mine.hp >= mine.maxHp} onClick={() => choose(slot, { t: 'potion' })}><b>🧪 Superpoción ×{potions}</b><small>{potions <= 0 ? 'No te quedan' : mine.hp >= mine.maxHp ? 'Tienes la vida completa' : `Recupera ${POTION_HEAL} PS`}</small></button>
                  {m.setup.size > 1 && (() => {
                    const relief = b.teams[slot].some((_, i) => canSwitchTo(b, slot, i))
                    return <button disabled={!relief} onClick={() => patch({ menu: 'team' })}><b>🔄 Cambiar</b><small>{relief ? 'Saca a otro Pokémon' : 'No queda ningún relevo'}</small></button>
                  })()}
                  <button className={sure ? 'danger' : 'run'} onClick={() => (sure ? choose(slot, { t: 'run' }) : setSure(true))}><b>{sure ? '¿Seguro?' : '🏃 Rendirse'}</b><small>{sure ? 'Toca otra vez para rendirte' : 'Perderás el combate'}</small></button>
                  {m.draft.size > 0 && <button onClick={undo}><b>← Anterior</b><small>Rehacer la elección</small></button>}
                </div>
              )}
              {view.menu === 'moves' && (
                <div className="duel-moves-wrap">
                  <div className="duel-movegrid">
                    {sp.moves.map((mv, i) => {
                      const left = mine.pp[i]
                      const none = mine.pp.every((p) => p <= 0)
                      const dr = damageRange(mine, rival, mv)
                      const fx = effectsOf(mv)
                      const ppPct = Math.round((left / mv.pp) * 100)
                      const hpPct = (n: number): number => Math.min(100, Math.round((n / rival.maxHp) * 100))
                      return (
                        <button key={mv.name} className="duel-move" disabled={left <= 0 && !(none && i === 0)} onClick={() => pickMove(slot, i)} style={{ ['--tc' as string]: TYPE_COLOR[mv.type] }}>
                          <span className="dm-head">
                            <span className="dm-ico">{FX[mv.type] ?? '✦'}</span>
                            <b>{none && i === 0 ? 'Forcejeo' : mv.name}</b>
                            {mv.power > 0 && aims.length < 2 && dr.eff !== 1 && <em className={`dm-eff ${dr.eff > 1 ? 'good' : dr.eff === 0 ? 'none' : 'bad'}`}>{dr.eff === 0 ? 'Sin efecto' : dr.eff > 1 ? `Súper eficaz ${mulText(dmgMul(dr.eff))}` : `Poco eficaz ${mulText(dr.eff)}`}</em>}
                          </span>
                          <span className="dm-tags">
                            <i className="dm-type">{TYPE_LABEL[mv.type]}</i>
                            <i>{CAT_ICON[mv.category]} {CATEGORY_LABEL[mv.category]}</i>
                            {dr.stab && <i className="dm-stab">STAB</i>}
                            {mv.prio ? <i>Prioridad +{mv.prio}</i> : null}
                          </span>
                          <span className="dm-stats">
                            <span><small>Potencia</small><b>{mv.power || '—'}</b></span>
                            <span><small>Precisión</small><b>{mv.acc}%</b></span>
                            <span><small>PP</small><b>{left}/{mv.pp}</b></span>
                          </span>
                          {mv.power > 0 && aims.length < 2 ? (
                            <span className="dm-dmg" title={`Daño estimado: ${dr.min}–${dr.max} PS`}>
                              <span className="dm-bar"><i className="lo" style={{ width: `${hpPct(dr.min)}%` }} /><i className="hi" style={{ left: `${hpPct(dr.min)}%`, width: `${Math.max(0, hpPct(dr.max) - hpPct(dr.min))}%` }} /></span>
                              <small>{dr.min}–{dr.max} PS · {hpPct(dr.min)}–{hpPct(dr.max)} % de su vida</small>
                            </span>
                          ) : <span className="dm-dmg"><small>{mv.power > 0 ? 'Elige después a quién' : 'Sin daño directo'}</small></span>}
                          <span className="dm-pp"><i style={{ width: `${ppPct}%` }} /></span>
                          {fx.length > 0 && <small className="dm-fx">{fx.join(' · ')}</small>}
                        </button>
                      )
                    })}
                  </div>
                  <button className="btn sm duel-back" onClick={() => patch({ menu: 'main' })}>← Volver</button>
                </div>
              )}
              {view.menu === 'target' && (
                <div className="duel-team-menu">
                  {foesOf(b, slot).map((i) => {
                    const foe = shown(i)
                    const mv = sp.moves[view.move]
                    const dr = damageRange(mine, foe, mv)
                    return (
                      <button key={i} onClick={() => choose(slot, { t: 'move', i: view.move, to: i })}>
                        <PokemonSprite id={foe.kind} />
                        <b>{foe.nick}</b>
                        <small>{mv.power <= 0 ? `${foe.hp} / ${foe.maxHp} PS` : dr.eff === 0 ? 'Sin efecto' : `${dr.min}–${dr.max} PS · ${mulText(dmgMul(dr.eff))}`}</small>
                      </button>
                    )
                  })}
                  <button className="btn sm duel-back" onClick={() => patch({ menu: 'moves' })}>← Volver</button>
                </div>
              )}
              {view.menu === 'team' && (
                <div className="duel-team-menu">
                  <div className="duel-team-grid">
                    {b.teams[slot].map((x, i) => {
                      const pct = Math.max(0, Math.min(100, (x.hp / x.maxHp) * 100))
                      const fighting = i === view.active[slot] && x.hp > 0
                      return (
                        <button key={i} disabled={!canSwitchTo(b, slot, i)} className={x.hp <= 0 ? 'out' : fighting ? 'on' : ''} onClick={() => choose(slot, { t: 'switch', i })}>
                          <span className="duel-team-art"><PokemonSprite id={x.kind} /></span>
                          <b>{x.nick}</b>
                          <span className="duel-types">
                            {SPECIES[x.kind].types.map((t) => <i key={t} style={{ background: TYPE_COLOR[t] }}>{TYPE_LABEL[t]}</i>)}
                          </span>
                          <div className="duel-hp" aria-hidden="true">
                            <span>PS</span>
                            <div><i style={{ width: `${pct}%`, background: pct > 50 ? '#4ccf6b' : pct > 20 ? '#f0c030' : '#e5484d' }} /></div>
                          </div>
                          <small>
                            {x.hp > 0 ? `${x.hp} / ${x.maxHp}` : 'Debilitado'}
                            {x.hp > 0 && x.status && <i className={`duel-st ${x.status}`}>{STATUS_LABEL[x.status]}</i>}
                            {fighting && <em>En combate</em>}
                          </small>
                        </button>
                      )
                    })}
                  </div>
                  {!forced ? <button className="btn sm duel-back" onClick={() => patch({ menu: 'main' })}>← Volver</button> : undoButton}
                </div>
              )}
              {info && infoPanel(shown(slot), rival)}
            </div>
            {view.menu === 'over' && (() => {
              // fin del combate: el mismo diálogo que las confirmaciones de la app
              const asked = incoming && m.setup.seats.includes(incoming.from) ? incoming : null
              const waiting = !asked && Boolean(inviting || joined)
              const others = humans(m.setup.seats, myId)
              const gone = others.some((id) => !peers.some((p) => p.id === id))
              return (
                <div className="modal confirm-modal">
                  <div className="dialog confirm duel-end" role="alertdialog" aria-modal="true" aria-labelledby="duel-end-title">
                    <div className="confirm-icon" aria-hidden>{b.winner === m.me ? '🏆' : '🏳️'}</div>
                    <h2 id="duel-end-title">{view.result}</h2>
                    <p>
                      {asked ? `${nameOf(asked.from)} quiere la revancha.`
                        : waiting ? `Esperando a que ${(inviting ? inviting.pending : [joined!.from]).map(nameOf).join(' y ')} ${inviting && inviting.pending.length > 1 ? 'acepten' : 'confirme'} la revancha…`
                        : note || (gone ? 'Tu rival ya no está en la oficina.' : '¿Quieres jugar otra vez?')}
                    </p>
                    <div className="confirm-actions">
                      <button className="btn" onClick={leaveMatch}>Salir</button>
                      {asked && <button className="btn" onClick={decline}>Rechazar</button>}
                      {asked ? <button className="btn primary" autoFocus onClick={() => acceptInvite(asked)}>Aceptar</button>
                        : !waiting && <button className="btn primary" autoFocus disabled={gone} onClick={rematch}>{others.length ? 'Pedir revancha' : 'Reintentar'}</button>}
                    </div>
                  </div>
                </div>
              )
            })()}
          </div>
          {mini && (
            <button className={`duel-chip${choosingNow ? ' turn' : ''}`} onClick={() => setMini(false)} title="Volver al combate">
              <span>⚔️</span>
              <b>{sideName(foeSide)} vs {sideName(mySide)}</b>
              <small>{view.menu === 'over' ? 'Terminó' : choosingNow ? 'Te toca elegir' : 'Combate en curso'}</small>
              <i>Volver →</i>
            </button>
          )}
          </>
        )
      })()
    ) : null

  // ── candidatos para desafiar ──
  const rivals = peers.filter((p) => p.id !== myId)
  // quien se fue de la oficina deja de estar marcado
  const mate = rivals.some((p) => p.id === partner) ? partner : ''
  const marked = foes.filter((id) => id !== mate && rivals.some((p) => p.id === id))
  const squadRow = (from: number, n: number, change: boolean, label?: string): ReactNode => (
    <div key={from}>
      {label && <p className="duel-label">{label}</p>}
      <div className="duel-squad">
        {team.slice(from, from + n).map((k, i) => (
          <button key={i} type="button" disabled={!change} onClick={() => setChoosing(from + i)} title={change ? 'Cambiar' : SPECIES[k].name}>
            <PokemonSprite id={k} />
            <b>{SPECIES[k].name}</b>
            <small>{SPECIES[k].types.map((t) => <i key={t} className="duel-chip" style={{ background: TYPE_COLOR[t] }}>{TYPE_LABEL[t]}</i>)}</small>
          </button>
        ))}
      </div>
    </div>
  )
  /** Un equipo por cada puesto que me toque manejar. */
  const myRows = (positions: number, n: number, change: boolean): ReactNode =>
    Array.from({ length: positions }, (_, k) => squadRow(k * n, n, change, positions > 1 ? `Pokémon ${k === 0 ? 'A' : 'B'}${n > 1 ? ' y sus relevos' : ''}` : undefined))
  const choice = (label: string, on: boolean, onClick: () => void, key?: string): ReactNode => (
    <button key={key ?? label} type="button" aria-pressed={on} className={on ? 'on' : ''} disabled={!!inviting} onClick={onClick}>{label}</button>
  )
  const n = mode === 2 ? doubleSize : size

  return (
    <>
      {open && !view && (
        <div className="dev-dialog duel-dialog" role="dialog" aria-label="Desafiar a un compañero" onClick={onClose}>
          {!choosing && <EscapeKey onClose={onClose} />}
          <div className="look-box duel-pick" onClick={(e) => e.stopPropagation()}>
            <CloseX onClick={onClose} />
            <b>⚔️ Desafiar a un compañero</b>
            <p className="duel-hint">Combate por turnos con las reglas de los juegos Pokémon (Nv. 50). Toca un Pokémon para cambiarlo; el primero de cada fila sale a pelear.</p>
            <div className="duel-sizes">
              {choice('Individual', mode === 1, () => chooseMode(1))}
              {choice('Dobles (2 en el campo)', mode === 2, () => chooseMode(2))}
            </div>
            <p className="duel-label">{mode === 2 ? 'Pokémon por cada puesto' : 'Pokémon por equipo'}</p>
            <div className="duel-sizes">
              {Array.from({ length: mode === 2 ? DOUBLE_MAX : MAX_TEAM }, (_, i) => choice(String(i + 1), n === i + 1, () => chooseSize(i + 1)))}
            </div>
            {mode === 2 && (
              <>
                <p className="duel-label">Tu compañero</p>
                <div className="duel-sizes wrap">
                  {choice('Yo manejo los dos', !mate, () => setPartner(''))}
                  {rivals.map((p) => choice(p.name, mate === p.id, () => setPartner(p.id), p.id))}
                </div>
              </>
            )}
            {myRows(mode === 2 && !mate ? 2 : 1, n, !inviting)}
            {inviting ? (
              <div className="duel-wait">
                <span>Esperando a {inviting.pending.map(nameOf).join(' y ')}…</span>
                <button className="btn" onClick={() => { sendAll(inviting.setup.seats, 'cancel', inviting.setup.bid); setInviting(null) }}>Cancelar</button>
              </div>
            ) : joined ? (
              <div className="duel-wait"><span>Aceptaste: esperando al resto…</span></div>
            ) : mode === 1 ? (
              <div className="duel-list">
                {rivals.map((p) => (
                  <div key={p.id} className="duel-row">
                    <span className="duel-emo">{p.pet?.kind ?? '🧑'}</span>
                    <span><b>{p.name}</b></span>
                    <button className="btn primary" onClick={() => challenge(1, n, [myId, p.id])}>Desafiar</button>
                  </div>
                ))}
                {!rivals.length && <p className="duel-hint">No hay nadie conectado ahora mismo.</p>}
              </div>
            ) : (
              <>
                <p className="duel-label">Rivales: marca uno (maneja dos) o dos</p>
                <div className="duel-sizes wrap">
                  {rivals.filter((p) => p.id !== mate).map((p) => choice(p.name, marked.includes(p.id), () => setFoes(marked.includes(p.id) ? marked.filter((x) => x !== p.id) : [...marked, p.id].slice(-2)), p.id))}
                  {!rivals.some((p) => p.id !== mate) && <span className="duel-hint">No hay rivales conectados.</span>}
                </div>
                <button className="btn primary" disabled={!marked.length} onClick={() => challenge(2, n, [myId, mate || myId, marked[0], marked[1] ?? marked[0]])}>Desafiar en dobles</button>
              </>
            )}
            {!inviting && !joined && (
              <div className="duel-row">
                <span className="duel-emo">🧪</span>
                <span><b>Práctica</b><small> · {mode === 2 && mate ? `${nameOf(mate)} y tú contra la máquina` : 'el rival ataca al azar'}</small></span>
                {mode === 1 ? (
                  <>
                    <button className="btn" onClick={() => setChoosing('foe')}>Elegir rival</button>
                    <button className="btn" onClick={() => challenge(1, n, [myId, BOT])}>Al azar</button>
                  </>
                ) : (
                  <button className="btn" onClick={() => challenge(2, n, [myId, mate || myId, BOT, BOT])}>Jugar</button>
                )}
              </div>
            )}
            {note && <p className="duel-warn">{note}</p>}
          </div>
        </div>
      )}
      {incoming && !view && (
        <div className="duel-invite" role="alertdialog" aria-label="Te desafían">
          <span>
            <b>{nameOf(incoming.from)}</b>{' '}
            {incoming.setup.width === 1
              ? `te desafía a un ${incoming.setup.size} vs ${incoming.setup.size}`
              : sideIn(2, incoming.setup.seats.indexOf(myId)) === 0 ? 'te pide que pelees en su equipo (dobles)' : 'te desafía a un combate doble'}.
          </span>
          {myRows(slotsFor(incoming.setup.seats, myId).length, incoming.setup.size, true)}
          <button className="btn primary" onClick={() => acceptInvite(incoming)}>Aceptar</button>
          <button className="btn" onClick={decline}>Rechazar</button>
        </div>
      )}
      {choosing !== null && !view && createPortal(<PokemonPicker title={choosing === 'foe' ? 'Elige a tu rival' : 'Elige tu Pokémon'} selected={typeof choosing === 'number' ? team[choosing] : ''} onPick={choosePokemon} onClose={() => setChoosing(null)} />, document.body)}
      {battleUi && createPortal(battleUi, document.body)}
    </>
  )
}
