// Interfaz pública del contexto personal para el chat. Independiente del proveedor: devuelve texto y procedencia.
import type { PersonalContextReport } from '../../../../shared/types'
import { buildContext } from './context-builder'
import { retrieve } from './retriever'
import { type ContextOptions, DEFAULT_OPTIONS, type DocSearch, type PersonalContext, type PersonalReader } from './types'

export { buildContext, retrieve }
export type { ContextOptions, DocSearch, PersonalContext, PersonalReader }

export interface ContextDeps {
  /** Ajuste `personalAi`. Si es false no se abre ni se lee nada. */
  enabled: boolean
  /** Perezoso: no se llama si está desactivado. */
  reader: () => PersonalReader
  docs?: DocSearch
  options?: Partial<ContextOptions>
}

const OFF: PersonalContext = { enabled: false, text: '', used: [], estimatedTokens: 0 }
/** Tiempo máximo para la búsqueda documental (el modelo de embeddings puede tardar): pasado esto se sigue sin ella. */
const DOCS_TIMEOUT_MS = 1500

const withTimeout = (docs: DocSearch): DocSearch => (q, n) =>
  Promise.race([docs(q, n), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), DOCS_TIMEOUT_MS).unref())])

/**
 * Contexto personal de un mensaje. Nunca lanza: ante cualquier fallo el chat sigue sin memoria personal.
 * `hints`: proyecto/título de la tarea, para resolver «mi aplicación».
 */
export async function personalContext(message: string, hints: string[], deps: ContextDeps): Promise<PersonalContext> {
  if (!deps.enabled || !message.trim()) return deps.enabled ? { ...OFF, enabled: true } : OFF
  try {
    const now = Date.now()
    const cands = await retrieve(deps.reader(), message, hints, { ...buildOptions(deps.options), now }, deps.docs && withTimeout(deps.docs))
    return buildContext(cands, { ...deps.options, now })
  } catch (e) {
    // sin detalle del contenido en el log: solo el motivo
    console.error('[personal] contexto no disponible:', (e as Error).message)
    return { ...OFF, enabled: true }
  }
}

const buildOptions = (o: Partial<ContextOptions> = {}): Omit<ContextOptions, 'now'> => ({ ...DEFAULT_OPTIONS, ...o })

export const toReport = (c: PersonalContext): PersonalContextReport => ({ enabled: c.enabled, used: c.used, estimatedTokens: c.estimatedTokens, at: Date.now(), ...(c.project ? { project: c.project } : {}) })
