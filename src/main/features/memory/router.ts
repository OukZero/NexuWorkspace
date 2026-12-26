import type { MemoryHit, RouteResult } from '../../../shared/types'
import { query } from './indexer'
import { bump, getVotes } from './store'

type Source = MemoryHit['source']

interface Intent {
  id: string
  label: string
  /** Palabras (ya sin tildes ni mayúsculas) que delatan esta intención. */
  re: RegExp
  /** Cuánto se favorece cada fuente: lo que suele contener la respuesta a este tipo de pregunta. */
  boost: Partial<Record<Source, number>>
}

// Sin IA: el router corre en cada consulta y la regla es instantánea, gratis y explicable.
const INTENTS: Intent[] = [
  { id: 'despliegue', label: 'Despliegue e infraestructura', re: /desplieg|deploy|aws|lambda|\becs\b|\bec2\b|\bs3\b|cloudformation|terraform|cdk|pipeline|ci\/cd|docker|buildspec|infra|produccion|release|publicar/g, boost: { infra: 1.5, docs: 1.15, memory: 1.2, chat: 1.1 } },
  { id: 'arquitectura', label: 'Arquitectura y composición', re: /arquitect|diseno|capas|patron|composicion|estructura|monolit|microserv|como esta (hecho|montado|organizado)|modulos?/g, boost: { memory: 1.4, docs: 1.3, code: 1.05 } },
  { id: 'decision', label: 'Decisión o criterio anterior', re: /por que|decid|decision|elegimos|acordamos|convencion|criterio|regla|quedamos/g, boost: { memory: 1.5, chat: 1.3, docs: 1.15 } },
  { id: 'chat', label: 'Conversaciones anteriores', re: /conversa|\bchat\b|hablamos|dijimos|dijiste|me dijo|pedi|ayer|la otra vez|sesion|comentamos/g, boost: { chat: 1.6, memory: 1.2 } },
  { id: 'codigo', label: 'Código y funcionamiento', re: /donde|funcion|clase|archivo|implement|bug|error|canal|endpoint|componente|como funciona|que hace|como se (registra|usa|llama)/g, boost: { code: 1.3, docs: 1.05 } }
]

const norm = (t: string): string => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Elige la intención con más coincidencias; sin ninguna, es una búsqueda general sin sesgo. */
export function classify(text: string): { intent: Intent | null; why: string[] } {
  const t = norm(text)
  let best: Intent | null = null
  let bestWords: string[] = []
  for (const i of INTENTS) {
    const words = [...new Set(t.match(i.re) ?? [])]
    if (words.length > bestWords.length) {
      best = i
      bestWords = words
    }
  }
  return { intent: best, why: bestWords }
}

const VOTE_WEIGHT = 0.25
const CONTEXT_CHARS = 6000

export async function route(instruction: string): Promise<RouteResult> {
  const text = instruction.trim()
  const { intent, why } = classify(text)
  // se pide de más para poder reordenar: el sesgo y los votos mueven resultados que de otro modo no entrarían
  const raw = await query(text, 30)
  bump('search_total')
  bump(`intent_${intent?.id ?? 'general'}`)
  const votes = getVotes()
  const hits = raw
    .map((h) => {
      const v = votes.get(h.path) ?? 0
      const s = h.score * (intent?.boost[h.source] ?? 1) * (1 + v * VOTE_WEIGHT)
      return { ...h, score: Math.round(Math.min(Math.max(s, 0), 1) * 1000) / 1000 }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)

  let used = 0
  const blocks: string[] = []
  for (const h of hits) {
    const block = `[${h.source} · ${h.path.startsWith('memoria://') || h.path.startsWith('chat://') ? 'memoria' : h.path}]\n${h.text}`
    if (used + block.length > CONTEXT_CHARS) break
    used += block.length
    blocks.push(block)
  }
  const context = blocks.length ? `Contexto de mi memoria (intención: ${intent?.label ?? 'general'}):\n\n${blocks.join('\n\n---\n\n')}\n\n---\n\nInstrucción: ${text}` : text
  return {
    intent: intent?.id ?? 'general',
    label: intent?.label ?? 'Búsqueda general',
    why: why.length ? `Coincide con: ${why.join(', ')}` : 'Sin palabras clave claras: se busca sin sesgo.',
    hits,
    votes: Object.fromEntries(hits.flatMap((h) => (votes.has(h.path) ? [[h.path, votes.get(h.path)!]] : []))),
    context
  }
}
