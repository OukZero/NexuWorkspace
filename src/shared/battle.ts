/**
 * Motor del combate individual o doble, con equipos, de la plaza, con las reglas de los juegos Pokémon (generación 9, nivel 50, IV 31, EV 0, naturaleza neutra).
 * Es puro y determinista: los dos clientes reciben las mismas elecciones de turno y la misma semilla, así que calculan
 * exactamente el mismo resultado sin servidor. El lado 0 es quien desafía y el 1 el rival.
 *
 * Un «puesto» es cada Pokémon en el campo, con su propio equipo y sus pociones: en individual hay dos puestos (0 y 1)
 * y en dobles cuatro (0 y 1 del lado 0; 2 y 3 del lado 1). Quién maneja cada puesto lo decide la pantalla, no el motor.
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
export const MAX_TEAM = 5
/** En dobles cada puesto lleva su propio equipo, así que son más cortos. */
export const DOUBLE_MAX = 3
/** Versión de las reglas: los dos clientes calculan el turno por su cuenta y deben usar la misma. */
export const RULES = 3
/** Los combates duran más que en los juegos: más PS y súper eficaz más suave (con ×2 se resolvían en uno o dos golpes). */
export const HP_MULT = 1.7
export const dmgMul = (eff: number): number => (eff >= 4 ? 2.25 : eff >= 2 ? 1.5 : eff)

/** Estadística a nivel 50 con IV 31, EV 0 y naturaleza neutra. */
const calcStat = (b: number, hp = false): number => Math.floor((2 * b + 31) * LEVEL / 100) + (hp ? LEVEL + 10 : 5)

export const statsOf = (kind: string): Stats => {
  const b = (SPECIES[kind] ?? SPECIES[FALLBACK]).base
  return { hp: Math.floor(calcStat(b.hp, true) * HP_MULT), atk: calcStat(b.atk), def: calcStat(b.def), spa: calcStat(b.spa), sdf: calcStat(b.sdf), spe: calcStat(b.spe) }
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

/** `to`: puesto rival al que apunta (en dobles). `wait`: puesto que este turno no hace nada. */
export type Act = { t: 'move'; i: number; to?: number } | { t: 'switch'; i: number } | { t: 'potion' } | { t: 'run' } | { t: 'wait' }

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
}

export type Side = 0 | 1

export interface Battle {
  /** Pokémon en el campo por bando: 1 individual, 2 dobles. */
  width: number
  /** Equipo de cada puesto. */
  teams: Mon[][]
  /** Posición, en su equipo, del que está peleando en cada puesto. */
  active: number[]
  /** Los que están peleando (las mismas referencias que en `teams`). */
  mons: Mon[]
  /** Superpociones que le quedan a cada puesto. */
  potions: number[]
  turn: number
  /** null mientras se combate; 0/1 = qué bando ganó. */
  winner: Side | null
}

/** Superpoción: recupera 100 PS. */
export const POTION_HEAL = 100
export const POTIONS = 2

export function newMon(kind: string, nick: string): Mon {
  const s = SPECIES[kind] ?? SPECIES[FALLBACK]
  const hp = statsOf(s.kind).hp
  return { kind: s.kind, nick: nick.trim().slice(0, 20) || s.name, maxHp: hp, hp, pp: s.moves.map((m) => m.pp), status: null, st: { atk: 0, def: 0, spa: 0, spe: 0 } }
}

/** `squads`: un equipo por puesto, primero los del lado 0. */
export const newBattle = (squads: Mon[][]): Battle => ({ width: squads.length / 2, teams: squads, active: squads.map(() => 0), mons: squads.map((t) => t[0]), potions: squads.map(() => POTIONS), turn: 1, winner: null })

export const sideOf = (b: Battle, slot: number): Side => (slot < b.width ? 0 : 1)
export const slotsOf = (b: Battle, side: Side): number[] => Array.from({ length: b.width }, (_, i) => side * b.width + i)
/** Rivales en pie de un puesto. */
export const foesOf = (b: Battle, slot: number): number[] => slotsOf(b, sideOf(b, slot) === 0 ? 1 : 0).filter((i) => b.mons[i].hp > 0)
/** Los movimientos que solo suben o curan al propio no necesitan objetivo. */
export const targetsFoe = (mv: Move): boolean => mv.power > 0 || !!mv.status || !!mv.drop

/** Puestos que tienen que sacar relevo (su Pokémon cayó y les quedan) antes del siguiente turno. */
export const mustSwitch = (b: Battle): boolean[] => b.mons.map((m, i) => b.winner === null && m.hp <= 0 && b.teams[i].some((x) => x.hp > 0))
/** Puestos que tienen que elegir algo ahora. */
export function needing(b: Battle): number[] {
  if (b.winner !== null) return []
  const due = mustSwitch(b)
  const all = b.mons.map((_, i) => i)
  return due.some(Boolean) ? all.filter((i) => due[i]) : all.filter((i) => b.mons[i].hp > 0)
}
/** Se puede cambiar a un compañero vivo que no esté ya peleando. */
export const canSwitchTo = (b: Battle, slot: number, i: number): boolean => i !== b.active[slot] && (b.teams[slot][i]?.hp ?? 0) > 0

/** Evento de la crónica de un turno: lo que se escribe en el cuadro de texto y cómo queda la vida. */
export interface Ev {
  text: string
  /** Vida del que pelea en cada puesto tras este evento. */
  hp: number[]
  /** Puesto que ataca / que recibe el golpe / que se cura (para las animaciones). */
  by?: number
  hit?: number
  heal?: number
  fx?: BType | 'boost' | Status | 'down'
  /** Quién está peleando de cada equipo tras este evento. */
  active?: number[]
  /** Estado alterado de cada puesto tras este evento. */
  st?: (Status | null)[]
  /** Desglose del cálculo de daño, para enseñarlo en pantalla. */
  calc?: string
  /** Solo para el sonido: puesto que acaba de salir, si es un desmayo y la eficacia del golpe. */
  cry?: number
  ko?: boolean
  eff?: number
  /** Solo para la animación: quién lanza el golpe y sobre quién cae un efecto que no hace daño. */
  from?: number
  at?: number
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

function clone(b: Battle): Battle {
  const teams = b.teams.map((t) => t.map((m) => ({ ...m, pp: [...m.pp], st: { ...m.st } })))
  return { ...b, teams, active: [...b.active], potions: [...b.potions], mons: teams.map((t, i) => t[b.active[i]]) }
}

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
  const mul = dmgMul(eff)
  const stab = !typeless && a.types.includes(mv.type)
  const lvTerm = Math.floor((2 * LEVEL) / 5) + 2
  const base = Math.floor(Math.floor((lvTerm * mv.power * Math.floor(A)) / Math.floor(D)) / 50) + 2
  let dmg = base
  const steps: string[] = [`Base = ⌊(${lvTerm}×${mv.power}×${Math.floor(A)}/${Math.floor(D)})/50⌋+2 = ${base}`]
  if (crit) { dmg = Math.floor(dmg * 1.5); steps.push('crítico ×1.5') }
  dmg = Math.floor((dmg * roll) / 100)
  steps.push(`azar ×${(roll / 100).toFixed(2)}`)
  if (stab) { dmg = Math.floor(dmg * 1.5); steps.push('STAB ×1.5') }
  if (mul !== 1) { dmg = Math.floor(dmg * mul); steps.push(`tipo ×${mul}`) }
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
export function resolveTurn(battle: Battle, acts: Act[], seed: number): { battle: Battle; events: Ev[] } {
  const b = clone(battle)
  const rand = rng(seed ^ Math.imul(b.turn, 0x9e3779b1))
  const events: Ev[] = []
  const slots = b.mons.map((_, i) => i)
  const hpNow = (): number[] => b.mons.map((m) => m.hp)
  const stNow = (): (Status | null)[] => b.mons.map((m) => m.status)
  const say = (text: string, extra: Partial<Ev> = {}): void => { events.push({ text, hp: hpNow(), st: stNow(), active: [...b.active], ...extra }) }
  const name = (i: number): string => b.mons[i].nick

  // 1) quien se rinde pierde en el acto
  for (const i of slots) {
    if (acts[i].t === 'run') {
      say(`¡${name(i)} huyó del combate!`)
      b.winner = sideOf(b, i) === 0 ? 1 : 0
      return { battle: b, events }
    }
  }

  /** Saca a otro del equipo; al salir se pierden los cambios de estadística. */
  const swap = (i: number, to: number): void => {
    if (!canSwitchTo(b, i, to)) return
    const out = b.mons[i]
    out.st = { atk: 0, def: 0, spa: 0, spe: 0 }
    if (out.hp > 0) say(`¡Vuelve, ${out.nick}!`)
    b.active[i] = to
    b.mons[i] = b.teams[i][to]
    say(`¡Adelante, ${b.mons[i].nick}!`, { cry: i })
  }

  // turno de relevo: solo entran los sustitutos de los caídos
  const due = mustSwitch(b)
  if (due.some(Boolean)) {
    for (const i of slots) {
      const a = acts[i]
      if (due[i]) swap(i, a.t === 'switch' && canSwitchTo(b, i, a.i) ? a.i : b.teams[i].findIndex((m) => m.hp > 0))
    }
    b.turn++
    return { battle: b, events }
  }

  // 2) orden: cambios, luego pociones, luego prioridad del movimiento y velocidad (empate al azar)
  const picked = slots.filter((i) => b.mons[i].hp > 0 && acts[i].t !== 'wait').map((i) => {
    const a = acts[i]
    const base = { i, tie: rand(), spd: 0, move: null as Move | null, idx: -1, to: -1, target: -1 }
    if (a.t === 'switch') return { ...base, order: 200, to: a.i }
    if (a.t === 'potion') return { ...base, order: 100 }
    const idx = a.t === 'move' ? usable(b.mons[i], a.i) : -1
    const move = idx >= 0 ? spOf(b.mons[i]).moves[idx] : STRUGGLE
    return { ...base, order: move.prio ?? 0, spd: speedOf(b.mons[i]), move, idx, target: a.t === 'move' ? a.to ?? -1 : -1 }
  })
  picked.sort((x, y) => y.order - x.order || y.spd - x.spd || x.tie - y.tie)

  const moved = new Set<number>()
  const flinched = new Set<number>()
  const down = new Set<Mon>()

  /** Anuncia a los que cayeron; gana el bando que deja al otro sin nadie en pie. */
  const checkFaint = (): void => {
    for (const i of slots) {
      const m = b.mons[i]
      if (m.hp > 0 || down.has(m)) continue
      down.add(m)
      say(`¡${name(i)} se debilitó!`, { hit: i, ko: true })
      const side = sideOf(b, i)
      if (b.winner === null && slotsOf(b, side).every((s) => b.teams[s].every((x) => x.hp <= 0))) b.winner = side === 0 ? 1 : 0
    }
  }

  /** Aplica un cambio de etapa y lo cuenta; devuelve false si ya no puede cambiar. */
  const stage = (i: number, k: keyof Stages, d: number): boolean => {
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
    if (b.winner !== null) break
    if (p.to >= 0) {
      swap(me, p.to)
      continue
    }
    const m = b.mons[me]
    if (m.hp <= 0) continue

    if (!p.move) {
      if (b.potions[me] <= 0 || m.hp >= m.maxHp) {
        say(b.potions[me] <= 0 ? `¡${name(me)} no tiene más pociones!` : `¡${name(me)} ya tiene toda la vida!`)
        continue
      }
      const heal = Math.min(POTION_HEAL, m.maxHp - m.hp)
      b.potions[me]--
      m.hp += heal
      say(`${name(me)} usó una Superpoción y recuperó ${heal} PS.`, { heal: me })
      continue
    }

    const mv = p.move
    const alive = foesOf(b, me)
    const foe = alive.includes(p.target) ? p.target : alive[0] ?? slotsOf(b, sideOf(b, me) === 0 ? 1 : 0)[0]
    const f = b.mons[foe]
    moved.add(me)
    if (flinched.has(me)) {
      say(`¡${name(me)} se amedrentó y no pudo moverse!`)
      continue
    }
    // parálisis: 25 % de no poder moverse
    if (m.status === 'par' && rand() < 0.25) {
      say(`¡${name(me)} está paralizado! ¡No se puede mover!`, { fx: 'par', at: me })
      continue
    }
    if (p.idx >= 0) m.pp[p.idx]--
    say(`¡${name(me)} usó ${mv.name}!`, { by: me })

    if (f.hp <= 0 && targetsFoe(mv)) {
      say('¡No hay a quién atacar!')
      continue
    }
    const foeTypes = spOf(f).types
    if (rand() * 100 >= mv.acc) {
      say(`¡${name(me)} falló el ataque!`)
      continue
    }
    if (mv !== STRUGGLE && targetsFoe(mv) && typeEff(mv.type, foeTypes) === 0) {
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
      say(`${name(foe)} recibió ${info.dmg} de daño.`, { hit: foe, from: me, fx: mv.type, eff: info.eff, calc: info.text })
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
        say(`¡${name(foe)} ${STATUS_TEXT[mv.status.kind]}!`, { fx: mv.status.kind, at: foe })
      } else if (mv.power === 0) {
        say('¡Pero no funcionó!')
      }
    }
    if (mv.drop && f.hp > 0 && rand() * 100 < mv.drop.chance && mv.drop.def && stage(foe, 'def', mv.drop.def)) {
      say(`¡La Defensa de ${name(foe)} bajó!`, { fx: 'down', hit: foe })
    }
    if (mv.flinch && f.hp > 0 && !moved.has(foe) && rand() * 100 < mv.flinch) flinched.add(foe)

    checkFaint()
  }

  // 3) daño residual de la quemadura y el veneno
  if (b.winner === null) {
    for (const i of slots) {
      const m = b.mons[i]
      const r = m.status ? RESIDUAL[m.status] : undefined
      if (r && m.hp > 0) {
        m.hp = Math.max(0, m.hp - Math.max(1, Math.floor(m.maxHp / r.part)))
        say(`${name(i)} sufre por ${r.text}.`, { hit: i, fx: m.status as Status })
        checkFaint()
      }
    }
  }

  b.turn++
  return { battle: b, events }
}

/** Lo que hace la máquina en un puesto. Sale de la semilla: con dos personas contra ella, ambas deben calcular lo mismo. */
export function botAct(b: Battle, slot: number, seed: number): Act {
  const rand = rng(seed ^ Math.imul(b.turn * 8 + slot + 1, 0x85ebca6b))
  const m = b.mons[slot]
  if (m.hp <= 0) return { t: 'switch', i: b.teams[slot].findIndex((x) => x.hp > 0) }
  if (b.potions[slot] > 0 && m.hp < m.maxHp / 2 && rand() < 0.15) return { t: 'potion' }
  const foes = foesOf(b, slot)
  return { t: 'move', i: Math.floor(rand() * spOf(m).moves.length), to: foes[Math.floor(rand() * foes.length)] }
}
