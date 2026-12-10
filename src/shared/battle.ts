/**
 * Motor del combate 1vs1 de la plaza, con las reglas de los juegos Pokémon (generación 9, nivel 50, IV 31, EV 0, naturaleza neutra).
 * Es puro y determinista: los dos clientes reciben las mismas elecciones de turno y la misma semilla, así que calculan
 * exactamente el mismo resultado sin servidor. El lado 0 es quien desafía y el 1 quien acepta.
 *
 * Los 151 de la primera generación (ver pokedex.ts) con la tabla de tipos oficial.
 */
import { DEX, MOVES } from './pokedex'

export type BType =
  | 'normal' | 'fuego' | 'agua' | 'electrico' | 'planta' | 'hielo' | 'lucha' | 'veneno' | 'tierra'
  | 'volador' | 'psiquico' | 'bicho' | 'roca' | 'fantasma' | 'dragon' | 'siniestro' | 'acero' | 'hada'

export const TYPES: BType[] = ['normal', 'fuego', 'agua', 'electrico', 'planta', 'hielo', 'lucha', 'veneno', 'tierra', 'volador', 'psiquico', 'bicho', 'roca', 'fantasma', 'dragon', 'siniestro', 'acero', 'hada']

export const TYPE_LABEL: Record<BType, string> = {
  normal: 'Normal', fuego: 'Fuego', agua: 'Agua', electrico: 'Eléctrico', planta: 'Planta', hielo: 'Hielo', lucha: 'Lucha', veneno: 'Veneno', tierra: 'Tierra',
  volador: 'Volador', psiquico: 'Psíquico', bicho: 'Bicho', roca: 'Roca', fantasma: 'Fantasma', dragon: 'Dragón', siniestro: 'Siniestro', acero: 'Acero', hada: 'Hada'
}

/** Tabla de tipos oficial (generaciones 6+): efectividad del tipo atacante contra el defensor; lo que no aparece es ×1. */
const CHART: Record<BType, Partial<Record<BType, number>>> = {
  normal: { roca: 0.5, acero: 0.5, fantasma: 0 },
  fuego: { fuego: 0.5, agua: 0.5, planta: 2, hielo: 2, bicho: 2, roca: 0.5, dragon: 0.5, acero: 2 },
  agua: { fuego: 2, agua: 0.5, planta: 0.5, tierra: 2, roca: 2, dragon: 0.5 },
  electrico: { agua: 2, electrico: 0.5, planta: 0.5, tierra: 0, volador: 2, dragon: 0.5 },
  planta: { fuego: 0.5, agua: 2, planta: 0.5, veneno: 0.5, tierra: 2, volador: 0.5, bicho: 0.5, roca: 2, dragon: 0.5, acero: 0.5 },
  hielo: { fuego: 0.5, agua: 0.5, planta: 2, hielo: 0.5, tierra: 2, volador: 2, dragon: 2, acero: 0.5 },
  lucha: { normal: 2, hielo: 2, veneno: 0.5, volador: 0.5, psiquico: 0.5, bicho: 0.5, roca: 2, fantasma: 0, siniestro: 2, acero: 2, hada: 0.5 },
  veneno: { planta: 2, veneno: 0.5, tierra: 0.5, roca: 0.5, fantasma: 0.5, acero: 0, hada: 2 },
  tierra: { fuego: 2, electrico: 2, planta: 0.5, veneno: 2, volador: 0, bicho: 0.5, roca: 2, acero: 2 },
  volador: { electrico: 0.5, planta: 2, lucha: 2, bicho: 2, roca: 0.5, acero: 0.5 },
  psiquico: { lucha: 2, veneno: 2, psiquico: 0.5, siniestro: 0, acero: 0.5 },
  bicho: { fuego: 0.5, planta: 2, lucha: 0.5, veneno: 0.5, volador: 0.5, psiquico: 2, fantasma: 0.5, siniestro: 2, acero: 0.5, hada: 0.5 },
  roca: { fuego: 2, hielo: 2, lucha: 0.5, tierra: 0.5, volador: 2, bicho: 2, acero: 0.5 },
  fantasma: { normal: 0, psiquico: 2, fantasma: 2, siniestro: 0.5 },
  dragon: { dragon: 2, acero: 0.5, hada: 0 },
  siniestro: { lucha: 0.5, psiquico: 2, fantasma: 2, siniestro: 0.5, hada: 0.5 },
  acero: { fuego: 0.5, agua: 0.5, electrico: 0.5, hielo: 2, roca: 2, acero: 0.5, hada: 2 },
  hada: { fuego: 0.5, lucha: 2, veneno: 0.5, dragon: 2, siniestro: 2, acero: 0.5 }
}

/** Multiplicador de un tipo atacante contra un Pokémon de uno o dos tipos (se multiplican). */
export const typeEff = (atk: BType, def: BType[]): number => def.reduce((m, t) => m * (CHART[atk][t] ?? 1), 1)

/** Cómo le afecta cada tipo atacante a un defensor (para la tabla de debilidades y resistencias). */
export const matchup = (def: BType[]): Record<BType, number> => Object.fromEntries(TYPES.map((t) => [t, typeEff(t, def)])) as Record<BType, number>

export type Category = 'fisico' | 'especial' | 'estado'
export type Status = 'par' | 'brn' | 'psn'
export const CATEGORY_LABEL: Record<Category, string> = { fisico: 'Físico', especial: 'Especial', estado: 'Estado' }

export interface Move {
  name: string
  type: BType
  category: Category
  /** 0 = movimiento de estado (no hace daño). */
  power: number
  acc: number
  pp: number
  prio?: number
  /** Probabilidad (%) de causar un estado al rival. */
  status?: { kind: Status; chance: number }
  /** Probabilidad (%) de amedrentar al rival si aún no se ha movido. */
  flinch?: number
  /** Cambios de etapa propios (como Danza Dragón). */
  boost?: { atk?: number; def?: number; spa?: number; spe?: number }
  /** Bajada de etapa del rival, con probabilidad (%). */
  drop?: { def?: number; chance: number }
  /** Fracción del daño que recupera quien ataca. */
  drain?: number
  /** Fracción de los PS máximos que recupera (como Recuperación). */
  heal?: number
}

export interface Stats { hp: number; atk: number; def: number; spa: number; sdf: number; spe: number }

export interface Species {
  kind: string
  name: string
  types: BType[]
  /** Estadísticas base oficiales. */
  base: Stats
  /** Objeto equipado (solo Pikachu: Bola Luminosa duplica Ataque y Ataque Especial). */
  item?: string
  moves: Move[]
}

export const LEVEL = 50

/** Estadística a nivel 50 con IV 31, EV 0 y naturaleza neutra. */
const calcStat = (b: number, hp = false): number => Math.floor((2 * b + 31) * LEVEL / 100) + (hp ? LEVEL + 10 : 5)

export const statsOf = (kind: string): Stats => {
  const b = (SPECIES[kind] ?? SPECIES[FALLBACK]).base
  return { hp: calcStat(b.hp, true), atk: calcStat(b.atk), def: calcStat(b.def), spa: calcStat(b.spa), sdf: calcStat(b.sdf), spe: calcStat(b.spe) }
}

/** Pokémon por número de Pokédex ('1'…'151'), que es lo que viaja entre clientes. */
export const SPECIES: Record<string, Species> = Object.fromEntries(DEX.map(([name, types, [hp, atk, def, spa, sdf, spe], moves], i) => {
  const kind = String(i + 1)
  return [kind, { kind, name, types, base: { hp, atk, def, spa, sdf, spe }, moves: moves.map((k) => MOVES[k]), ...(name === 'Pikachu' ? { item: 'Bola Luminosa' } : {}) }]
}))
/** Se usa si llega un número desconocido. */
const FALLBACK = '25'

export const canFight = (kind: string | undefined): boolean => !!kind && Object.prototype.hasOwnProperty.call(SPECIES, kind)

/** Estado que no puede sufrir cada tipo. */
const IMMUNE: Record<Status, BType[]> = { par: ['electrico'], brn: ['fuego'], psn: ['veneno', 'acero'] }
const STATUS_TEXT: Record<Status, string> = { par: 'está paralizado! Quizá no pueda moverse', brn: 'se quemó', psn: 'se envenenó' }
/** Parte de los PS máximos que se pierde al final de cada turno. */
const RESIDUAL: Partial<Record<Status, { part: number; text: string }>> = { brn: { part: 16, text: 'la quemadura' }, psn: { part: 8, text: 'el veneno' } }

export type Act = { t: 'move'; i: number } | { t: 'potion' } | { t: 'run' }

/** Etapas de estadística (−6…+6). */
export interface Stages { atk: number; def: number; spa: number; spe: number }

export interface Mon {
  kind: string
  nick: string
  maxHp: number
  hp: number
  pp: number[]
  status: Status | null
  st: Stages
  potions: number
}

export interface Battle {
  mons: [Mon, Mon]
  turn: number
  /** null mientras se combate; 0/1 = quién ganó. */
  winner: 0 | 1 | null
}

/** Superpoción: recupera 60 PS. */
export const POTION_HEAL = 60
export const POTIONS = 2

export function newMon(kind: string, nick: string): Mon {
  const s = SPECIES[kind] ?? SPECIES[FALLBACK]
  const hp = statsOf(s.kind).hp
  return { kind: s.kind, nick: nick.trim().slice(0, 20) || s.name, maxHp: hp, hp, pp: s.moves.map((m) => m.pp), status: null, st: { atk: 0, def: 0, spa: 0, spe: 0 }, potions: POTIONS }
}

export const newBattle = (a: Mon, b: Mon): Battle => ({ mons: [a, b], turn: 1, winner: null })

/** Evento de la crónica de un turno: lo que se escribe en el cuadro de texto y cómo queda la vida. */
export interface Ev {
  text: string
  /** Vida de [lado 0, lado 1] tras este evento. */
  hp: [number, number]
  /** Quién ataca / quién recibe el golpe / quién se cura (para las animaciones). */
  by?: 0 | 1
  hit?: 0 | 1
  heal?: 0 | 1
  fx?: BType | 'boost' | Status | 'down'
  /** Estado alterado de [lado 0, lado 1] tras este evento. */
  st?: [Status | null, Status | null]
  /** Desglose del cálculo de daño, para enseñarlo en pantalla. */
  calc?: string
}

/** Generador de números pseudoaleatorios con semilla (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Multiplicador por etapa: (2+n)/2 si sube, 2/(2−n) si baja. */
export const stageMul = (s: number): number => (s >= 0 ? (2 + s) / 2 : 2 / (2 - s))

const clone = (b: Battle): Battle => ({ ...b, mons: [{ ...b.mons[0], pp: [...b.mons[0].pp], st: { ...b.mons[0].st } }, { ...b.mons[1], pp: [...b.mons[1].pp], st: { ...b.mons[1].st } }] })

/** Movimiento que se usará de verdad: si el elegido no tiene PP se cambia por uno con PP; sin ninguno, Forcejeo. */
export function usable(m: Mon, i: number): number {
  if (m.pp[i] > 0) return i
  return m.pp.findIndex((p) => p > 0)
}

/** Forcejeo: 50 de potencia sin tipo y con retroceso de 1/4 de los PS máximos. */
export const STRUGGLE: Move = { name: 'Forcejeo', type: 'normal', category: 'fisico', power: 50, acc: 100, pp: 1 }

const spOf = (m: Mon): Species => SPECIES[m.kind] ?? SPECIES[FALLBACK]

export interface DamageInfo {
  dmg: number
  eff: number
  stab: boolean
  /** Ataque y Defensa efectivos usados en la fórmula. */
  A: number
  D: number
  base: number
  roll: number
  crit: boolean
  /** Texto con la cuenta completa. */
  text: string
}

/**
 * Fórmula de daño de los juegos (gen. 5+), con redondeo hacia abajo en cada paso:
 * base = ⌊(⌊(⌊2·Nv/5 + 2⌋ · Potencia · A/D)/50⌋ + 2); luego crítico ×1.5, azar 85–100 %, STAB ×1.5, tipos y quemadura ×0.5 (físicos).
 */
export function calcDamage(att: Mon, def: Mon, mv: Move, roll: number, crit: boolean): DamageInfo {
  const a = spOf(att)
  const d = spOf(def)
  const sa = statsOf(att.kind)
  const sd = statsOf(def.kind)
  const phys = mv.category === 'fisico'
  // un crítico ignora las bajadas de ataque propias y las subidas de defensa del rival
  const atkStage = phys ? att.st.atk : att.st.spa
  const defStage = phys ? def.st.def : 0
  let A = (phys ? sa.atk : sa.spa) * stageMul(crit ? Math.max(0, atkStage) : atkStage)
  if (a.item === 'Bola Luminosa') A *= 2
  const D = (phys ? sd.def : sd.sdf) * stageMul(crit ? Math.min(0, defStage) : defStage)
  const typeless = mv === STRUGGLE
  const eff = typeless ? 1 : typeEff(mv.type, d.types)
  const stab = !typeless && a.types.includes(mv.type)
  const lvTerm = Math.floor((2 * LEVEL) / 5) + 2
  const base = Math.floor(Math.floor((lvTerm * mv.power * Math.floor(A)) / Math.floor(D)) / 50) + 2
  let dmg = base
  const steps: string[] = [`Base = ⌊(${lvTerm}×${mv.power}×${Math.floor(A)}/${Math.floor(D)})/50⌋+2 = ${base}`]
  if (crit) { dmg = Math.floor(dmg * 1.5); steps.push('crítico ×1.5') }
  dmg = Math.floor((dmg * roll) / 100)
  steps.push(`azar ×${(roll / 100).toFixed(2)}`)
  if (stab) { dmg = Math.floor(dmg * 1.5); steps.push('STAB ×1.5') }
  if (eff !== 1) { dmg = Math.floor(dmg * eff); steps.push(`tipo ×${eff}`) }
  if (phys && att.status === 'brn') { dmg = Math.floor(dmg / 2); steps.push('quemado ×0.5') }
  if (eff > 0) dmg = Math.max(1, dmg)
  return { dmg, eff, stab, A: Math.floor(A), D: Math.floor(D), base, roll, crit, text: `${steps.join(' · ')} = ${dmg} PS` }
}

/** Rango de daño sin crítico (azar 85–100 %) para enseñarlo en el menú de ataques. */
export function damageRange(att: Mon, def: Mon, mv: Move): { min: number; max: number; eff: number; stab: boolean } {
  if (mv.power <= 0) return { min: 0, max: 0, eff: typeEff(mv.type, spOf(def).types), stab: false }
  const lo = calcDamage(att, def, mv, 85, false)
  const hi = calcDamage(att, def, mv, 100, false)
  return { min: lo.dmg, max: hi.dmg, eff: hi.eff, stab: hi.stab }
}

/** Velocidad efectiva: etapas y parálisis (×0.5). */
export const speedOf = (m: Mon): number => statsOf(m.kind).spe * stageMul(m.st.spe) * (m.status === 'par' ? 0.5 : 1)

const STAT_NAME = { atk: 'Ataque', def: 'Defensa', spa: 'Ataque Especial', spe: 'Velocidad' } as const

/** Calcula un turno. Devuelve el combate nuevo y la crónica; `battle` no se modifica. */
export function resolveTurn(battle: Battle, acts: [Act, Act], seed: number): { battle: Battle; events: Ev[] } {
  const b = clone(battle)
  const rand = rng(seed ^ Math.imul(b.turn, 0x9e3779b1))
  const events: Ev[] = []
  const hpNow = (): [number, number] => [b.mons[0].hp, b.mons[1].hp]
  const stNow = (): [Status | null, Status | null] => [b.mons[0].status, b.mons[1].status]
  const say = (text: string, extra: Partial<Ev> = {}): void => { events.push({ text, hp: hpNow(), st: stNow(), ...extra }) }
  const name = (i: 0 | 1): string => b.mons[i].nick

  // 1) quien se rinde pierde en el acto
  for (const i of [0, 1] as const) {
    if (acts[i].t === 'run') {
      say(`¡${name(i)} huyó del combate!`)
      b.winner = i === 0 ? 1 : 0
      return { battle: b, events }
    }
  }

  // 2) orden: pociones primero, luego prioridad del movimiento y velocidad (empate al azar)
  const picked = ([0, 1] as const).map((i) => {
    const a = acts[i]
    if (a.t === 'potion') return { i, order: 100, spd: 0, move: null as Move | null, idx: -1 }
    const idx = a.t === 'move' ? usable(b.mons[i], a.i) : -1
    const move = idx >= 0 ? spOf(b.mons[i]).moves[idx] : STRUGGLE
    return { i, order: move.prio ?? 0, spd: speedOf(b.mons[i]), move, idx }
  })
  const tie = rand() < 0.5
  picked.sort((x, y) => y.order - x.order || y.spd - x.spd || (tie ? x.i - y.i : y.i - x.i))

  const moved = new Set<number>()
  const flinched = new Set<number>()

  /** Aplica un cambio de etapa y lo cuenta; devuelve false si ya no puede cambiar. */
  const stage = (i: 0 | 1, k: keyof Stages, d: number): boolean => {
    const m = b.mons[i]
    const to = Math.max(-6, Math.min(6, m.st[k] + d))
    if (to === m.st[k]) {
      say(`¡${STAT_NAME[k]} de ${name(i)} no puede ${d > 0 ? 'subir' : 'bajar'} más!`)
      return false
    }
    m.st[k] = to
    return true
  }

  for (const p of picked) {
    const me = p.i
    const foe: 0 | 1 = me === 0 ? 1 : 0
    const m = b.mons[me]
    const f = b.mons[foe]
    if (b.winner !== null || m.hp <= 0) break

    if (!p.move) {
      if (m.potions <= 0 || m.hp >= m.maxHp) {
        say(m.potions <= 0 ? `¡${name(me)} no tiene más pociones!` : `¡${name(me)} ya tiene toda la vida!`)
        continue
      }
      const heal = Math.min(POTION_HEAL, m.maxHp - m.hp)
      m.potions--
      m.hp += heal
      say(`${name(me)} usó una Superpoción y recuperó ${heal} PS.`, { heal: me })
      continue
    }

    const mv = p.move
    moved.add(me)
    if (flinched.has(me)) {
      say(`¡${name(me)} se amedrentó y no pudo moverse!`)
      continue
    }
    // parálisis: 25 % de no poder moverse
    if (m.status === 'par' && rand() < 0.25) {
      say(`¡${name(me)} está paralizado! ¡No se puede mover!`, { fx: 'par' })
      continue
    }
    if (p.idx >= 0) m.pp[p.idx]--
    say(`¡${name(me)} usó ${mv.name}!`, { by: me })

    const foeTypes = spOf(f).types
    if (rand() * 100 >= mv.acc) {
      say(`¡${name(me)} falló el ataque!`)
      continue
    }
    if (mv !== STRUGGLE && typeEff(mv.type, foeTypes) === 0) {
      say(`No afecta a ${name(foe)}…`)
      continue
    }

    if (mv.boost) {
      const up: string[] = []
      for (const k of ['atk', 'def', 'spa', 'spe'] as const) if (mv.boost[k] && stage(me, k, mv.boost[k] as number)) up.push(STAT_NAME[k])
      if (up.length) say(`¡${up.join(' y ')} de ${name(me)} ${up.length > 1 ? 'subieron' : 'subió'}!`, { fx: 'boost', by: me })
    }
    if (mv.heal) {
      const got = Math.min(Math.floor(m.maxHp * mv.heal), m.maxHp - m.hp)
      m.hp += got
      say(got ? `${name(me)} recuperó ${got} PS.` : `¡${name(me)} ya tiene toda la vida!`, got ? { heal: me } : {})
    }
    if (!mv.power && !mv.boost && !mv.heal && !mv.status) say('¡Pero no pasó nada!')

    if (mv.power > 0) {
      const crit = rand() < 1 / 24
      const roll = 85 + Math.floor(rand() * 16)
      const info = calcDamage(m, f, mv, roll, crit)
      const dealt = Math.min(info.dmg, f.hp)
      f.hp = Math.max(0, f.hp - info.dmg)
      say(`${name(foe)} recibió ${info.dmg} de daño.`, { hit: foe, fx: mv.type, calc: info.text })
      if (crit) say('¡Un golpe crítico!')
      if (info.eff > 1) say('¡Es súper eficaz!')
      else if (info.eff < 1) say('No es muy eficaz…')
      if (mv.drain && m.hp < m.maxHp) {
        const got = Math.min(Math.max(1, Math.floor(dealt * mv.drain)), m.maxHp - m.hp)
        m.hp += got
        say(`${name(me)} absorbió ${got} PS.`, { heal: me })
      }
      if (mv === STRUGGLE) {
        const rec = Math.max(1, Math.floor(m.maxHp / 4))
        m.hp = Math.max(0, m.hp - rec)
        say(`¡${name(me)} se hirió con el retroceso!`, { hit: me })
      }
    }

    // efectos secundarios y de estado, salvo en los tipos inmunes a ese estado
    if (mv.status && f.hp > 0) {
      const immune = IMMUNE[mv.status.kind].some((t) => foeTypes.includes(t))
      if (f.status || immune) {
        if (mv.power === 0) say('¡Pero no funcionó!')
      } else if (rand() * 100 < mv.status.chance) {
        f.status = mv.status.kind
        say(`¡${name(foe)} ${STATUS_TEXT[mv.status.kind]}!`, { fx: mv.status.kind })
      } else if (mv.power === 0) {
        say('¡Pero no funcionó!')
      }
    }
    if (mv.drop && f.hp > 0 && rand() * 100 < mv.drop.chance && mv.drop.def && stage(foe, 'def', mv.drop.def)) {
      say(`¡La Defensa de ${name(foe)} bajó!`, { fx: 'down', hit: foe })
    }
    if (mv.flinch && f.hp > 0 && !moved.has(foe) && rand() * 100 < mv.flinch) flinched.add(foe)

    for (const i of [0, 1] as const) {
      if (b.mons[i].hp <= 0 && b.winner === null) {
        say(`¡${name(i)} se debilitó!`, { hit: i })
        b.winner = i === 0 ? 1 : 0
      }
    }
  }

  // 3) daño residual de la quemadura y el veneno
  if (b.winner === null) {
    for (const i of [0, 1] as const) {
      const m = b.mons[i]
      const r = m.status ? RESIDUAL[m.status] : undefined
      if (r && m.hp > 0) {
        m.hp = Math.max(0, m.hp - Math.max(1, Math.floor(m.maxHp / r.part)))
        say(`${name(i)} sufre por ${r.text}.`, { hit: i, fx: m.status as Status })
        if (m.hp <= 0 && b.winner === null) {
          say(`¡${name(i)} se debilitó!`, { hit: i })
          b.winner = i === 0 ? 1 : 0
        }
      }
    }
  }

  b.turn++
  return { battle: b, events }
}
