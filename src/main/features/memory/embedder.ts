import path from 'path'
import { app } from 'electron'

/**
 * Embeddings locales (sin red tras la primera descarga del modelo, ~120 MB en «<datos>/models»).
 * El modelo e5 pide prefijos distintos para consulta y documento.
 */
export const MODEL = 'Xenova/multilingual-e5-small'
export const DIMS = 384

type Extractor = (input: string[], opts: { pooling: 'mean'; normalize: boolean }) => Promise<{ data: Float32Array; dims: number[] }>

let extractor: Promise<Extractor> | null = null
let state: 'sin-cargar' | 'cargando' | 'listo' | 'error' = 'sin-cargar'
let lastError: string | undefined

export const modelState = (): { model: typeof state; error?: string } => ({ model: state, error: lastError })

function load(): Promise<Extractor> {
  if (!extractor) {
    state = 'cargando'
    extractor = (async () => {
      // import dinámico: la librería es pesada y solo se necesita cuando se usa la memoria
      const { pipeline, env } = await import('@huggingface/transformers')
      env.cacheDir = path.join(app.getPath('userData'), 'models')
      const ex = await pipeline('feature-extraction', MODEL, { dtype: 'q8' })
      state = 'listo'
      lastError = undefined
      return ex as unknown as Extractor
    })().catch((err) => {
      state = 'error'
      lastError = (err as Error).message
      extractor = null // permite reintentar
      throw err
    })
  }
  return extractor
}

/** Vectoriza textos (ya normalizados: el producto escalar equivale al coseno). */
export async function embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]> {
  if (texts.length === 0) return []
  const ex = await load()
  const out = await ex(
    texts.map((t) => `${kind}: ${t}`),
    { pooling: 'mean', normalize: true }
  )
  return texts.map((_, i) => out.data.slice(i * DIMS, (i + 1) * DIMS))
}
