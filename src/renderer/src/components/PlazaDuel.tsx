import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { SocialBattle, SocialPeer, SocialPet } from '../../../shared/types'
import { CATEGORY_LABEL, calcDamage, canFight, damageRange, LEVEL, matchup, newBattle, newMon, POTION_HEAL, resolveTurn, SPECIES, statsOf, TYPE_LABEL, TYPES, typeEff, type Act, type Battle, type BType, type Ev, type Mon, type Move, type Status } from '../../../shared/battle'
import { BattleSprite, PokemonPicker, PokemonSprite, randomPokemon } from './duel/Pokemon'
import { CloseX, EscapeKey } from './PlazaCall'
import { WINTER_SCENE, WinterBackground, WinterPlatforms, WinterSnow } from './duel/WinterScene'

/** Efecto que se ve sobre quien recibe el golpe, según el tipo del movimiento. */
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
const STATUS_VERB: Record<Status, string> = { par: 'paralizar', brn: 'quemar', psn: 'envenenar' }
const STAT_SHORT = { atk: 'Ataque', def: 'Defensa', spa: 'At. Esp.', spe: 'Velocidad' } as const
const boostText = (mv: Move): string => (['atk', 'def', 'spa', 'spe'] as const).filter((k) => mv.boost?.[k]).map((k) => `+${mv.boost?.[k]} ${STAT_SHORT[k]}`).join(', ')
/** Nombre con el que pelea: el de la mascota solo si es ese mismo Pokémon. */
const nickFor = (id: string, pet: SocialPet | null): string => (pet && ((id === '25' && pet.kind === '⚡') || (id === '6' && pet.kind === '🐲')) ? pet.name : '')

/** Lo que viene de otro cliente no es de fiar: solo se admite una acción bien formada. */
function cleanAct(v: unknown): Act | null {
  const a = v as { t?: string; i?: unknown } | null
  if (!a) return null
  if (a.t === 'potion') return { t: 'potion' }
  if (a.t === 'run') return { t: 'run' }
  if (a.t === 'move' && Number.isInteger(a.i) && (a.i as number) >= 0 && (a.i as number) < 4) return { t: 'move', i: a.i as number }
  return null
}

interface Incoming { from: string; bid: string; seed: number; kind: string; nick: string; at: number }
interface Match { bid: string; foe: string; me: 0 | 1; seed: number; battle: Battle; mine: Act | null; theirs: Map<number, Act> }
interface View {
  hp: [number, number]
  par: [Status | null, Status | null]
  text: string
  menu: 'none' | 'main' | 'moves' | 'over'
  by: 0 | 1 | null
  hit: 0 | 1 | null
  heal: 0 | 1 | null
  fx: string | null
  /** cambia con cada efecto para que la animación se repita */
  n: number
  faint: 0 | 1 | null
  result: string
}

/** Reto 1vs1 entre compañeros al estilo de los combates Pokémon, cada uno con el Pokémon de primera generación que elija. */
export function PlazaDuel({ open, onClose, myId, peers, pet }: { open: boolean; onClose: () => void; myId: string; peers: SocialPeer[]; pet: SocialPet | null }): ReactNode {
  const [incoming, setIncoming] = useState<Incoming | null>(null)
  const [inviting, setInviting] = useState<{ to: string; bid: string; seedN: number; at: number; kind: string } | null>(null)
  const [note, setNote] = useState('')
  const [view, setView] = useState<View | null>(null)
  const [sure, setSure] = useState(false)
  const [info, setInfo] = useState(false)
  const [picked, setPicked] = useState(() => {
    const saved = localStorage.getItem(PICK_KEY) ?? undefined
    return canFight(saved) ? (saved as string) : pet?.kind === '🐲' ? '6' : '25'
  })
  const [choosing, setChoosing] = useState<'mine' | 'foe' | null>(null)
  const pickedRef = useRef(picked)
  pickedRef.current = picked
  const match = useRef<Match | null>(null)
  const invitingRef = useRef(inviting)
  const incomingRef = useRef(incoming)
  const peersRef = useRef(peers)
  const petRef = useRef(pet)
  const alive = useRef(true)
  const playing = useRef(false)
  const lastSeen = useRef(Date.now())
  invitingRef.current = inviting
  incomingRef.current = incoming
  peersRef.current = peers
  petRef.current = pet

  const nameOf = useCallback((id: string): string => id === BOT ? 'Entrenador' : peersRef.current.find((p) => p.id === id)?.name ?? 'Tu rival', [])
  const send = useCallback((to: string, kind: SocialBattle['kind'], bid: string, data?: unknown): void => {
    if (to === BOT) return
    void window.api.call('social:battle', to, kind, bid, data).catch(() => undefined)
  }, [])

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  // al empezar el combate se cierra el selector de rivales
  useEffect(() => {
    if (view && open) onClose()
  }, [view, open, onClose])

  const patch = (p: Partial<View>): void => setView((v) => (v ? { ...v, ...p } : v))

  /** Reproduce la crónica del turno: cada evento es una línea del cuadro de texto con su animación. */
  const play = useCallback(async (events: Ev[], b: Battle, m: Match): Promise<void> => {
    playing.current = true
    for (const e of events) {
      if (!alive.current || match.current !== m) return
      setView((v) => v && { ...v, text: e.text, hp: e.hp, par: e.st ?? v.par, by: e.by ?? null, hit: e.hit ?? null, heal: e.heal ?? null, fx: e.fx ? (FX[e.fx] ?? null) : e.heal !== undefined ? '💚' : null, n: v.n + 1, menu: 'none' })
      await sleep(e.fx || e.by !== undefined ? 1100 : 900)
    }
    if (!alive.current || match.current !== m) return
    playing.current = false
    const won = b.winner === null ? null : b.winner === m.me
    if (won === null) {
      patch({ menu: 'main', text: `¿Qué hará ${b.mons[m.me].nick}?`, by: null, hit: null, heal: null, fx: null })
      return
    }
    patch({ menu: 'over', by: null, hit: null, heal: null, fx: null, faint: won ? (m.me === 0 ? 1 : 0) : m.me, result: won ? '¡Ganaste el combate!' : 'Has perdido el combate…' })
  }, [])

  /** Si ya están las dos elecciones del turno, lo calcula (los dos clientes llegan al mismo resultado) y lo reproduce. */
  const tryResolve = useCallback((): void => {
    const m = match.current
    if (!m || playing.current || m.battle.winner !== null) return
    const theirs = m.theirs.get(m.battle.turn)
    if (!m.mine || !theirs) return
    const acts: [Act, Act] = m.me === 0 ? [m.mine, theirs] : [theirs, m.mine]
    m.theirs.delete(m.battle.turn)
    m.mine = null
    const out = resolveTurn(m.battle, acts, m.seed)
    m.battle = out.battle
    void play(out.events, out.battle, m)
  }, [play])

  const begin = useCallback((bid: string, foe: string, me: 0 | 1, seed: number, mons: [{ kind: string; nick: string }, { kind: string; nick: string }]): void => {
    const b = newBattle(newMon(mons[0].kind, mons[0].nick), newMon(mons[1].kind, mons[1].nick))
    match.current = { bid, foe, me, seed, battle: b, mine: null, theirs: new Map() }
    playing.current = false
    lastSeen.current = Date.now()
    setInviting(null)
    setIncoming(null)
    setSure(false)
    setView({ hp: [b.mons[0].hp, b.mons[1].hp], par: [null, null], text: `¡${nameOf(foe)} te desafía! ¿Qué hará ${b.mons[me].nick}?`, menu: 'main', by: null, hit: null, heal: null, fx: null, n: 0, faint: null, result: '' })
  }, [nameOf])

  const finish = useCallback((result: string): void => {
    playing.current = false
    setView((v) => v && { ...v, menu: 'over', result, text: result, by: null, hit: null, heal: null, fx: null })
  }, [])

  /** Mensajes del rival. */
  useEffect(() => {
    return window.api.onSocialBattle((m) => {
      const cur = match.current
      if (m.kind === 'invite') {
        const d = (m.data ?? {}) as { seed?: number; kind?: string; nick?: string }
        if (!canFight(d.kind) || typeof d.seed !== 'number') return
        // ocupado (en combate o con otro reto): se rechaza solo
        if ((cur && cur.battle.winner === null) || invitingRef.current || incomingRef.current) return send(m.id, 'decline', m.bid, 'busy')
        setIncoming({ from: m.id, bid: m.bid, seed: d.seed >>> 0, kind: d.kind as string, nick: String(d.nick ?? '').slice(0, 20), at: Date.now() })
        return
      }
      if (m.kind === 'accept') {
        const inv = invitingRef.current
        const d = (m.data ?? {}) as { kind?: string; nick?: string }
        if (!inv || inv.bid !== m.bid || inv.to !== m.id || !canFight(d.kind)) return
        begin(m.bid, m.id, 0, inv.seedN, [{ kind: inv.kind, nick: nickFor(inv.kind, petRef.current) }, { kind: d.kind as string, nick: String(d.nick ?? '').slice(0, 20) }])
        return
      }
      if (m.kind === 'decline' || m.kind === 'cancel') {
        const inv = invitingRef.current
        if (inv && inv.bid === m.bid) {
          setInviting(null)
          setNote(m.data === 'busy' ? `${nameOf(m.id)} está ocupado ahora mismo.` : `${nameOf(m.id)} rechazó el desafío.`)
        }
        if (incomingRef.current?.bid === m.bid) setIncoming(null)
        if (cur && cur.bid === m.bid && m.kind === 'cancel' && cur.battle.winner === null) finish(`${nameOf(m.id)} dejó el combate. ¡Ganas por abandono!`)
        return
      }
      if (m.kind === 'pick' && cur && cur.bid === m.bid && cur.foe === m.id) {
        const d = (m.data ?? {}) as { turn?: number; act?: unknown }
        const act = cleanAct(d.act)
        if (!act || typeof d.turn !== 'number') return
        lastSeen.current = Date.now()
        cur.theirs.set(d.turn, act)
        tryResolve()
      }
    })
  }, [begin, finish, nameOf, send, tryResolve])

  // el reto sin respuesta caduca; si el rival se va de la oficina en pleno combate, se acaba
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now()
      const inv = invitingRef.current
      if (inv && now - inv.at > INVITE_MS) {
        send(inv.to, 'cancel', inv.bid)
        setInviting(null)
        setNote('No respondió al desafío.')
      }
      const inc = incomingRef.current
      if (inc && now - inc.at > INVITE_MS) setIncoming(null)
      const m = match.current
      if (m && m.battle.winner === null) {
        if (m.foe === BOT || peersRef.current.some((p) => p.id === m.foe)) lastSeen.current = now
        else if (now - lastSeen.current > GONE_MS) finish('Tu rival se desconectó. ¡Ganas por abandono!')
      }
    }, 1000)
    return () => window.clearInterval(t)
  }, [finish, send])

  const challenge = (p: SocialPeer): void => {
    const bid = `${myId.slice(0, 8)}-${Date.now().toString(36)}`
    const seed = (Math.random() * 0xffffffff) >>> 0
    setNote('')
    setInviting({ to: p.id, bid, seedN: seed, at: Date.now(), kind: picked })
    send(p.id, 'invite', bid, { seed, kind: picked, nick: nickFor(picked, petRef.current) })
  }

  /** Combate de prueba contra un rival que ataca al azar (para ver cómo queda). */
  const practice = (foeKind: string): void => {
    begin(`practice-${Date.now()}`, BOT, 0, (Math.random() * 0xffffffff) >>> 0, [{ kind: picked, nick: nickFor(picked, petRef.current) }, { kind: foeKind, nick: '' }])
  }

  const accept = (): void => {
    const inc = incomingRef.current
    if (!inc) return
    const mine = { kind: pickedRef.current, nick: nickFor(pickedRef.current, petRef.current) }
    setChoosing(null)
    send(inc.from, 'accept', inc.bid, mine)
    begin(inc.bid, inc.from, 1, inc.seed, [{ kind: inc.kind, nick: inc.nick }, mine])
  }

  const choosePokemon = (id: string): void => {
    if (choosing === 'foe') practice(id)
    else {
      setPicked(id)
      localStorage.setItem(PICK_KEY, id)
    }
    setChoosing(null)
  }

  const decline = (): void => {
    const inc = incomingRef.current
    if (inc) send(inc.from, 'decline', inc.bid)
    setIncoming(null)
  }

  const choose = (act: Act): void => {
    const m = match.current
    if (!m || playing.current || m.mine || m.battle.winner !== null) return
    m.mine = act
    if (m.foe === BOT) {
      const bot = m.battle.mons[m.me === 0 ? 1 : 0]
      m.theirs.set(m.battle.turn, bot.potions > 0 && bot.hp < bot.maxHp && Math.random() < 0.12 ? { t: 'potion' } : { t: 'move', i: Math.floor(Math.random() * SPECIES[bot.kind].moves.length) })
    }
    setSure(false)
    send(m.foe, 'pick', m.bid, { turn: m.battle.turn, act })
    patch({ menu: 'none', text: m.theirs.has(m.battle.turn) ? '…' : `Esperando a ${nameOf(m.foe)}…` })
    tryResolve()
  }

  const leaveMatch = (): void => {
    const m = match.current
    if (m && m.battle.winner === null && view?.menu !== 'over') send(m.foe, 'cancel', m.bid)
    match.current = null
    playing.current = false
    setView(null)
  }

  const m = match.current
  const mons = m?.battle.mons
  const foe = m ? ((m.me === 0 ? 1 : 0) as 0 | 1) : 1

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
      const groups: [number, string][] = [[4, '×4 Muy débil'], [2, '×2 Débil'], [0.5, '×½ Resiste'], [0.25, '×¼ Resiste mucho'], [0, '×0 Inmune']]
      return (
        <section className="duel-card">
          <h4>{title}: {mon.nick} <small>({sp.name})</small></h4>
          <p className="duel-chips">{sp.types.map(chip)}</p>
          <table className="duel-stats"><tbody>
            <tr><th>PS</th><td>{sp.base.hp}</td><td>{s.hp}</td><th>At.</th><td>{sp.base.atk}</td><td>{s.atk}</td><th>Def.</th><td>{sp.base.def}</td><td>{s.def}</td></tr>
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
                  <td>{mv.power ? <>{dr.min}–{dr.max} PS ({Math.round((dr.min / other.maxHp) * 100)}–{Math.round((dr.max / other.maxHp) * 100)} %) <b className={dr.eff > 1 ? 'good' : dr.eff < 1 ? 'bad' : ''}>{mulText(dr.eff)}</b>{dr.stab ? ' STAB' : ''}</> : 'Estado'}</td>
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
              <li><b>Tipos:</b> se multiplican los dos tipos del defensor (×4, ×2, ×1, ×½, ×¼, ×0).</li>
              <li><b>Quemadura:</b> ×0.5 al daño físico; quita 1/16 de los PS máximos por turno. Los de tipo Fuego no se queman.</li>
              <li><b>Parálisis:</b> velocidad ×0.5 y 25 % de no poder moverse. Los de tipo Eléctrico no se paralizan.</li>
              <li><b>Veneno:</b> quita 1/8 de los PS máximos por turno. Los de tipo Veneno y Acero no se envenenan.</li>
              <li><b>Orden:</b> primero los objetos, luego la prioridad del ataque y después la velocidad (empate al azar).</li>
              <li><b>Superpoción:</b> recupera {POTION_HEAL} PS. <b>Forcejeo</b> (sin PP): 50 de potencia sin tipo y retroceso de 1/4 de los PS máximos.</li>
            </ul>
            {ex && best && <p className="duel-ex"><b>Ejemplo:</b> {a.nick} usa {best.name} contra {z.nick} (azar 100 %, sin crítico): {ex.text}. Con tipos {typeEff(best.type, SPECIES[z.kind].types) !== 1 ? mulText(typeEff(best.type, SPECIES[z.kind].types)) : '×1'}.</p>}
          </section>
        </div>
      </div>
    )
  }

  // ── pantalla de combate ──
  const battleUi =
    view && m && mons ? (
      (() => {
        const me = m.me
        const mine = mons[me]
        const sp = SPECIES[mine.kind]
        const box = (side: 0 | 1, who: 'me' | 'foe'): ReactNode => {
          const mon = mons[side]
          const hp = view.hp[side]
          const pct = Math.max(0, Math.min(100, (hp / mon.maxHp) * 100))
          return (
            <div className={`duel-box ${who}`}>
              <b>{mon.nick}</b>
              <span className="duel-lv">Nv. {LEVEL}{view.par[side] && <i className={`duel-st ${view.par[side]}`}>{STATUS_LABEL[view.par[side] as Status]}</i>}</span>
              <span className="duel-types">{SPECIES[mon.kind].types.map((t) => <i key={t} style={{ background: TYPE_COLOR[t] }}>{TYPE_LABEL[t]}</i>)}</span>
              <div className="duel-hp" aria-label={`Vida ${Math.round(pct)} %`}>
                <span>PS</span>
                <div><i style={{ width: `${pct}%`, background: pct > 50 ? '#4ccf6b' : pct > 20 ? '#f0c030' : '#e5484d' }} /></div>
              </div>
              {who === 'me' && <small>{hp} / {mon.maxHp}</small>}
            </div>
          )
        }
        const sprite = (side: 0 | 1, who: 'me' | 'foe'): ReactNode => {
          const mon = mons[side]
          const cls = ['duel-spot', who, view.by === side ? 'atk' : '', view.hit === side ? 'hurt' : '', view.faint === side || view.hp[side] <= 0 ? 'faint' : ''].filter(Boolean).join(' ')
          return (
            <div className={cls}>
              <BattleSprite id={mon.kind} back={who === 'me'} />
              {view.hit === side && view.fx && <span key={view.n} className="duel-fx">{view.fx}</span>}
              {view.heal === side && <span key={`h${view.n}`} className="duel-fx heal">💚</span>}
              {view.by === side && view.fx && !view.hit && <span key={`b${view.n}`} className="duel-fx self">{view.fx}</span>}
            </div>
          )
        }
        return (
          <div className="duel" role="dialog" aria-label="Combate">
            <div className={`duel-field ${WINTER_SCENE}`}>
              <WinterBackground />
              <WinterPlatforms />
              <div className="duel-vs"><span>{nameOf(m.foe)}</span> <em>vs</em> <span>Tú</span></div>
              {box(foe, 'foe')}
              {sprite(foe, 'foe')}
              {sprite(me, 'me')}
              <WinterSnow />
              {box(me, 'me')}
            </div>
            <div className={`duel-bottom${view.menu === 'moves' ? ' picking' : ''}`}>
              <div className="duel-text" aria-live="polite">
                <span>{view.menu === 'over' ? view.result : view.text}</span>
                {view.menu !== 'none' && <i className="duel-more">▼</i>}
              </div>
              {view.menu === 'main' && (
                <div className="duel-menu">
                  <button className="primary fight" onClick={() => patch({ menu: 'moves' })}>⚔️ Luchar</button>
                  <button disabled={mine.potions <= 0 || mine.hp >= mine.maxHp} onClick={() => choose({ t: 'potion' })} title={`Recupera ${POTION_HEAL} PS`}>🧪 Superpoción ×{mine.potions}</button>
                  <button onClick={() => setInfo(true)}>📖 Información</button>
                  <button className={sure ? 'danger' : ''} onClick={() => (sure ? choose({ t: 'run' }) : setSure(true))}>{sure ? '¿Seguro? Pierdes' : '🏃 Rendirse'}</button>
                </div>
              )}
              {view.menu === 'moves' && (
                <div className="duel-moves-wrap">
                  <div className="duel-movegrid">
                    {sp.moves.map((mv, i) => {
                      const left = mine.pp[i]
                      const none = mine.pp.every((p) => p <= 0)
                      const dr = damageRange(mine, mons[foe], mv)
                      const fx = effectsOf(mv)
                      const ppPct = Math.round((left / mv.pp) * 100)
                      const hpPct = (n: number): number => Math.min(100, Math.round((n / mons[foe].maxHp) * 100))
                      return (
                        <button key={mv.name} className="duel-move" disabled={left <= 0 && !(none && i === 0)} onClick={() => choose({ t: 'move', i })} style={{ ['--tc' as string]: TYPE_COLOR[mv.type] }}>
                          <span className="dm-head">
                            <span className="dm-ico">{FX[mv.type] ?? '✦'}</span>
                            <b>{none && i === 0 ? 'Forcejeo' : mv.name}</b>
                            {mv.power > 0 && dr.eff !== 1 && <em className={`dm-eff ${dr.eff > 1 ? 'good' : dr.eff === 0 ? 'none' : 'bad'}`}>{dr.eff === 0 ? 'Sin efecto' : dr.eff > 1 ? `Súper eficaz ${mulText(dr.eff)}` : `Poco eficaz ${mulText(dr.eff)}`}</em>}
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
                          {mv.power > 0 ? (
                            <span className="dm-dmg" title={`Daño estimado: ${dr.min}–${dr.max} PS`}>
                              <span className="dm-bar"><i className="lo" style={{ width: `${hpPct(dr.min)}%` }} /><i className="hi" style={{ left: `${hpPct(dr.min)}%`, width: `${Math.max(0, hpPct(dr.max) - hpPct(dr.min))}%` }} /></span>
                              <small>{dr.min}–{dr.max} PS · {hpPct(dr.min)}–{hpPct(dr.max)} % de su vida</small>
                            </span>
                          ) : <span className="dm-dmg"><small>Sin daño directo</small></span>}
                          <span className="dm-pp"><i style={{ width: `${ppPct}%` }} /></span>
                          {fx.length > 0 && <small className="dm-fx">{fx.join(' · ')}</small>}
                        </button>
                      )
                    })}
                  </div>
                  <button className="duel-back" onClick={() => patch({ menu: 'main' })}>← Volver</button>
                </div>
              )}
              {info && infoPanel(mons[me], mons[foe])}
              {view.menu === 'over' && (
                <div className="duel-menu">
                  <button className="primary" onClick={leaveMatch}>Salir del combate</button>
                </div>
              )}
            </div>
          </div>
        )
      })()
    ) : null

  // ── candidatos para desafiar ──
  const rivals = peers.filter((p) => p.id !== myId)
  const waiting = inviting ? nameOf(inviting.to) : ''
  const chosen = (change: boolean): ReactNode => (
    <div className="duel-row duel-chosen">
      <PokemonSprite id={picked} />
      <span><b>{SPECIES[picked].name}</b><small>{SPECIES[picked].types.map((t) => <i key={t} className="duel-chip" style={{ background: TYPE_COLOR[t] }}>{TYPE_LABEL[t]}</i>)}</small></span>
      {change && <button className="btn" onClick={() => setChoosing('mine')}>Cambiar</button>}
    </div>
  )

  return (
    <>
      {open && !view && (
        <div className="dev-dialog duel-dialog" role="dialog" aria-label="Desafiar a un compañero" onClick={onClose}>
          {!choosing && <EscapeKey onClose={onClose} />}
          <div className="look-box duel-pick" onClick={(e) => e.stopPropagation()}>
            <CloseX onClick={onClose} />
            <b>⚔️ Desafiar a un compañero</b>
            <p className="duel-hint">Combate 1vs1 por turnos con las reglas de los juegos Pokémon (Nv. 50). Elige entre los 151 de la primera generación.</p>
            {chosen(!inviting)}
            {inviting ? (
              <div className="duel-wait">
                <span>Esperando a {waiting}…</span>
                <button className="btn" onClick={() => { send(inviting.to, 'cancel', inviting.bid); setInviting(null) }}>Cancelar</button>
              </div>
            ) : (
              <div className="duel-list">
                {rivals.map((p) => (
                  <div key={p.id} className="duel-row">
                    <span className="duel-emo">{p.pet?.kind ?? '🧑'}</span>
                    <span><b>{p.name}</b></span>
                    <button className="btn primary" onClick={() => challenge(p)}>Desafiar</button>
                  </div>
                ))}
                {!rivals.length && <p className="duel-hint">No hay nadie conectado ahora mismo.</p>}
              </div>
            )}
            <div className="duel-row">
              <span className="duel-emo">🧪</span>
              <span><b>Práctica</b><small> · el rival ataca al azar</small></span>
              <button className="btn" onClick={() => setChoosing('foe')}>Elegir rival</button>
              <button className="btn" onClick={() => practice(randomPokemon())}>Al azar</button>
            </div>
            {note && <p className="duel-warn">{note}</p>}
          </div>
        </div>
      )}
      {incoming && !view && (
        <div className="duel-invite" role="alertdialog" aria-label="Te desafían">
          <span><b>{nameOf(incoming.from)}</b> te desafía con {incoming.nick || SPECIES[incoming.kind]?.name}.</span>
          {chosen(true)}
          <button className="btn primary" onClick={accept}>Aceptar</button>
          <button className="btn" onClick={decline}>Rechazar</button>
        </div>
      )}
      {choosing && !view && <PokemonPicker title={choosing === 'foe' ? 'Elige a tu rival' : 'Elige tu Pokémon'} selected={choosing === 'mine' ? picked : ''} onPick={choosePokemon} onClose={() => setChoosing(null)} />}
      {battleUi && createPortal(battleUi, document.body)}
    </>
  )
}
