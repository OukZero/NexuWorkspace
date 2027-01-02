import type { AnalyzerId } from './contract'

/** Mensajes tipados Main ↔ worker. Nada de rutas absolutas, permisos, conexiones, objetos de Electron ni credenciales. */
export interface WorkerInput {
  rel: string
  kind: string
  content: string
  hash: string
}
export type ToWorker = { t: 'run'; job: number; analyzer: AnalyzerId; input: WorkerInput }
export type FromWorker = { t: 'ready' } | { t: 'result'; job: number; result: unknown } | { t: 'fail'; job: number; code: 'no-impl' | 'analyzer-error' }
