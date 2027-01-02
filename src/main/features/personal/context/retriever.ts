// Recuperación de recuerdos relevantes para un mensaje. Solo lee: nunca crea, confirma ni modifica nada.
// Los datos personales no tienen embeddings (son pocos y cortos): se puntúan por coincidencia de términos con
// raíz tolerante (plurales), peso extra de la clave/título, hints de la tarea y referencias del tipo «mi app».
import type { PersonalEpisode, PersonalFact, PersonalObservation } from './deps'
import { type Candidates, type ContextOptions, type DocHit, type DocSearch, type PersonalReader, type Scored } from './types'

const STOP = new Set([
  'de', 'del', 'la', 'las', 'el', 'los', 'en', 'un', 'una', 'unos', 'unas', 'que', 'se', 'por', 'con', 'para', 'como', 'donde', 'cual', 'cuales',
  'the', 'and', 'for', 'how', 'where', 'what', 'son', 'es', 'al', 'lo', 'y', 'o', 'a', 'mi', 'mis', 'tu', 'su', 'me', 'te', 'le', 'no', 'si',
  'hay', 'ser', 'hacer', 'quiero', 'puedes', 'favor', 'esto', 'eso', 'esta', 'este', 'ese', 'esa', 'ya', 'mas', 'muy', 'pero', 'sobre', 'sin', 'cuando'
])

export const norm = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Términos útiles: minúsculas, sin tildes, sin palabras vacías. Conserva «c#», «.net» y «node.js» como tokens propios. */
export function terms(text: string): string[] {
  const n = norm(text)
  const special = (n.match(/\bc#|\bf#|\.net\b|\bnode\.js\b|\bnext\.js\b|\bci\/cd\b/g) ?? []).map((s) => s.replace(/^\./, ''))
  const words = n.split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w))
  return [...new Set([...special, ...words])]
}

/** Dos palabras coinciden si son iguales o una es prefijo de la otra (≥ 4 letras): «proyectos» ↔ «proyecto». */
const same = (a: string, b: string): boolean => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)))

/** Referencias que no nombran nada («mi aplicación», «lo que decidimos»): se amplían a términos de los recuerdos. */
const REFERENCES: { re: RegExp; add: string[]; episode?: 'decision' }[] = [
  { re: /\bmi (app|aplicacion|proyecto|sistema|producto)\b|\b(proyecto|aplicacion|app) anterior\b|\bel otro proyecto\b/, add: ['proyecto', 'aplicacion', 'app', 'stack', 'project'] },
  { re: /\b(arquitectura|diseno)\b.*\b(definimos|acordamos|elegimos|decidimos)\b|\blo que (decidimos|definimos|acordamos|elegimos)\b|\b(decidimos|definimos|acordamos)\b/, add: ['arquitectura', 'decision', 'diseno'], episode: 'decision' },
  { re: /\bcomo (siempre|suelo|acostumbro)\b|\bmi (forma|manera|estilo|flujo)\b|\bmis (preferencias|costumbres)\b/, add: ['preferencia', 'estilo', 'flujo', 'convencion'] }
]

export interface Query {
  /** Término → peso (1 para el mensaje, menos para ampliaciones y pistas de la tarea). */
  weights: Map<string, number>
  wantDecisions: boolean
}

export function buildQuery(message: string, hints: string[] = []): Query {
  const weights = new Map<string, number>()
  for (const t of terms(message)) weights.set(t, 1)
  const n = norm(message)
  let wantDecisions = false
  for (const r of REFERENCES) {
    if (!r.re.test(n)) continue
    for (const t of r.add) if (!weights.has(t)) weights.set(t, 0.5)
    if (r.episode) wantDecisions = true
  }
  // proyecto/tarea del chat: ayuda a resolver «mi aplicación», pero pesa menos que lo que el usuario escribe
  for (const h of hints) for (const t of terms(h)) if (!weights.has(t)) weights.set(t, 0.35)
  return { weights, wantDecisions }
}

/** Coincidencia ponderada (0–1) de la consulta contra los campos; `strong` pesa doble (clave, título). */
function match(q: Query, strong: string, weak: string): { score: number; hits: string[] } {
  if (!q.weights.size) return { score: 0, hits: [] }
  const s = terms(strong)
  const w = terms(weak)
  let got = 0
  const hits: string[] = []
  for (const [t, wt] of q.weights) {
    const inStrong = s.some((x) => same(x, t))
    const inWeak = !inStrong && w.some((x) => same(x, t))
    if (!inStrong && !inWeak) continue
    got += wt * (inStrong ? 1.5 : 1)
    hits.push(t)
  }
  // un mensaje largo (verbos de relleno incluidos) no debe exigir coincidir con todo: el denominador se limita a 2 términos de peso 1
  const total = [...q.weights.values()].reduce((a, b) => a + b, 0)
  const denom = Math.min(total, 2) * 1.25
  return { score: Math.min(got / denom, 1), hits }
}

const DAY = 86_400_000
/** Recencia 0–1 (1 = hoy, 0 = más de un año): solo ordena entre recuerdos ya relevantes. */
const recency = (ts: number, now: number): number => Math.max(0, 1 - Math.max(0, now - ts) / (365 * DAY))

const finish = <T>(item: T, relevance: number, tie: number, reason: string): Scored<T> => ({ item, score: relevance + tie * 0.05, reason })

export function scoreFacts(facts: PersonalFact[], q: Query, o: ContextOptions): Scored<PersonalFact>[] {
  const out: Scored<PersonalFact>[] = []
  const forced: Scored<PersonalFact>[] = []
  for (const f of facts) {
    const { score, hits } = match(q, `${f.category} ${f.key}`, f.value)
    const tie = f.confidence * 0.5 + recency(f.updatedAt, o.now) * 0.5
    if (score >= o.minRelevance) {
      out.push(finish(f, score, tie, `coincide con: ${hits.slice(0, 4).join(', ')}`))
    } else if (f.category === 'procedural' && f.status === 'confirmed') {
      // preferencia de estilo confirmada: entra siempre (con tope), aunque el mensaje no tenga relación
      forced.push(finish(f, Math.max(score, o.minRelevance), tie, 'preferencia de estilo confirmada'))
    }
  }
  forced.sort((a, b) => b.score - a.score)
  out.push(...forced.slice(0, Math.max(0, o.maxProcedural)))
  return out
}

export function scoreEpisodes(eps: PersonalEpisode[], q: Query, o: ContextOptions): Scored<PersonalEpisode>[] {
  const out: Scored<PersonalEpisode>[] = []
  for (const e of eps) {
    const m = match(q, `${e.title} ${e.type}`, e.summary)
    // «lo que decidimos» sin nombrar nada: las decisiones pasan por tipo, pero solo si algo más coincide (proyecto, tema)
    const bonus = q.wantDecisions && e.type === 'decision' && m.score > 0 ? 0.15 : 0
    const score = Math.min(m.score + bonus, 1)
    if (score < o.minRelevance) continue
    out.push(finish(e, score, recency(e.occurredAt, o.now), `coincide con: ${m.hits.slice(0, 4).join(', ') || 'decisión'}`))
  }
  return out
}

export function scoreObservations(obs: PersonalObservation[], q: Query, o: ContextOptions): Scored<PersonalObservation>[] {
  const out: Scored<PersonalObservation>[] = []
  for (const x of obs) {
    if (x.sampleSize <= 0) continue
    const m = match(q, x.metric, x.description)
    if (m.score < o.minRelevance) continue
    out.push(finish(x, m.score, x.confidence, `coincide con: ${m.hits.slice(0, 4).join(', ')}`))
  }
  return out
}

const DOC_MIN = 0.4

/**
 * Candidatos de la memoria personal y, si se da, de la documental. La documental es opcional y tolerante a fallos:
 * si tarda o falla, el chat sigue con lo personal.
 */
export async function retrieve(reader: PersonalReader, message: string, hints: string[], o: ContextOptions, docs?: DocSearch): Promise<Candidates> {
  const q = buildQuery(message, hints)
  const facts = scoreFacts(reader.getFacts({ status: 'confirmed', limit: 500 }), q, o)
  // propuestas: solo con una coincidencia clara (no basta rozar un término) y siempre marcadas como tentativas
  if (o.includeProposed) facts.push(...scoreFacts(reader.getFacts({ status: 'proposed', limit: 500 }), q, { ...o, minRelevance: Math.max(o.minRelevance, 0.7) }))
  const episodes = scoreEpisodes(reader.getEpisodes({ limit: 500 }), q, o)
  const observations = scoreObservations(reader.getObservations({ limit: 200 }), q, o)
  let docHits: Scored<DocHit>[] = []
  if (docs && message.trim()) {
    try {
      const hits = await docs(message, 6)
      docHits = hits.filter((h) => h.source === 'memory' && h.score >= DOC_MIN).map((h) => ({ item: h, score: h.score, reason: 'fragmento guardado en la memoria documental' }))
    } catch {
      /* sin modelo de embeddings o sin índice: se sigue sin documentos */
    }
  }
  const byScore = <T>(a: Scored<T>, b: Scored<T>): number => b.score - a.score
  return { facts: facts.sort(byScore), episodes: episodes.sort(byScore), observations: observations.sort(byScore), docs: docHits.sort(byScore) }
}
