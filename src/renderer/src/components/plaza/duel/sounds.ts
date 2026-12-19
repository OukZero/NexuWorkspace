import type { Ev } from '../../../../../shared/battle'

/** Gritos clásicos: assets/cries/{nº de Pokédex}.ogg. Si faltan, el combate suena solo con los efectos. */
const CRIES = Object.fromEntries(
  Object.entries(import.meta.glob('../../assets/cries/*.ogg', { eager: true, import: 'default', query: '?inline' })).map(([path, data]) => [path.replace(/^.*\/|\.ogg$/g, ''), data as string])
)

const VOLUME = 0.25
/** Con más gritos en espera, el sonido iría muy por detrás de lo que se ve. */
const MAX_QUEUE = 4

let enabled = true
let audio: AudioContext | null = null
let queue: { id: string; rate: number }[] = []
let current: HTMLAudioElement | null = null

let waiting: (() => void)[] = []

function idle(): void {
  current = null
  waiting.forEach((done) => done())
  waiting = []
}

/** Se cumple cuando no queda ningún grito por sonar: la crónica espera para ir a la par. */
export const quiet = (): Promise<void> => (current ? new Promise((done) => waiting.push(done)) : Promise.resolve())

export function stopSounds(): void {
  queue = []
  current?.pause()
  idle()
}

export function setSoundEnabled(on: boolean): void {
  enabled = on
  if (!on) stopSounds()
}

/** Los gritos suenan de uno en uno: en dobles se pisarían. */
function nextCry(): void {
  const item = queue.shift()
  if (!item) return idle()
  const el = new Audio(CRIES[item.id])
  current = el
  el.volume = VOLUME
  // sin conservar el tono, ir más lento lo hace más grave, como al debilitarse en los juegos
  el.preservesPitch = false
  el.playbackRate = item.rate
  const done = (): void => {
    if (current === el) nextCry()
  }
  el.onended = done
  el.play().catch(done)
}

export function cry(id: string, rate = 1): void {
  if (!enabled || !CRIES[id] || queue.length >= MAX_QUEUE) return
  queue.push({ id, rate })
  if (!current) nextCry()
}

/** Una nota sintetizada que puede deslizarse hasta otra frecuencia. */
function tone(from: number, to: number, at: number, len: number, type: OscillatorType = 'square', vol = 0.06): void {
  audio ??= new AudioContext()
  const t = audio.currentTime + at
  const osc = audio.createOscillator()
  const gain = audio.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(from, t)
  osc.frequency.exponentialRampToValueAtTime(to, t + len)
  gain.gain.setValueAtTime(vol, t)
  gain.gain.exponentialRampToValueAtTime(0.001, t + len)
  osc.connect(gain).connect(audio.destination)
  osc.start(t)
  osc.stop(t + len)
}

const notes = (freqs: number[], step: number, type: OscillatorType = 'square'): void => freqs.forEach((f, i) => tone(f, f, i * step, step * 1.6, type))

const EFFECTS = {
  hit: () => tone(220, 60, 0, 0.16, 'sawtooth', 0.12),
  strong: () => { tone(340, 50, 0, 0.2, 'sawtooth', 0.14); tone(160, 40, 0.1, 0.22, 'square', 0.1) },
  weak: () => tone(150, 90, 0, 0.1, 'triangle', 0.12),
  heal: () => notes([523, 659, 784, 1047], 0.08, 'triangle'),
  status: () => notes([311, 233, 311, 233], 0.07),
  up: () => tone(300, 900, 0, 0.35),
  down: () => tone(600, 150, 0, 0.35),
  faint: () => tone(400, 40, 0, 0.6, 'triangle', 0.14),
  win: () => { notes([523, 523, 523, 659, 784], 0.12); tone(1047, 1047, 0.62, 0.5) },
  lose: () => notes([392, 330, 262, 196], 0.22, 'triangle')
}

export function effect(name: keyof typeof EFFECTS): void {
  if (enabled) EFFECTS[name]()
}

/** Lo que se oye con cada línea de la crónica; kindOf dice qué Pokémon ocupa un puesto en ese momento. */
export function eventSound(e: Ev, kindOf: (slot: number) => string): void {
  if (e.cry !== undefined) cry(kindOf(e.cry))
  else if (e.ko && e.hit !== undefined) {
    cry(kindOf(e.hit), 0.65)
    effect('faint')
  } else if (e.heal !== undefined) effect('heal')
  else if (e.fx === 'boost') effect('up')
  else if (e.fx === 'down') effect('down')
  else if (e.fx === 'par' || e.fx === 'brn' || e.fx === 'psn') effect('status')
  else if (e.by !== undefined) cry(kindOf(e.by))
  else if (e.hit !== undefined) {
    const name = (e.eff ?? 1) > 1 ? 'strong' : (e.eff ?? 1) < 1 ? 'weak' : 'hit'
    // si el ataque viaja, el golpe suena cuando llega
    if (e.from === undefined) effect(name)
    else setTimeout(() => effect(name), 380)
  }
}
