import { parentPort } from 'node:worker_threads'
import type { AnalyzerId } from './contract'
import { analyzeTech } from './analyzers/tech'
import { analyzeMarkdown } from './analyzers/docs'
import { analyzeSymbols } from './analyzers/symbols'
import type { ToWorker, FromWorker } from './worker-protocol'

/**
 * Entrada del worker de análisis (se empaqueta como `out/main/analysis-worker.js`). Solo recibe contenido ya leído y verificado:
 * no abre archivos ni bases de datos y no importa módulos del repo analizado. Los analizadores se resuelven en una tabla
 * ESTÁTICA por id (nunca por ruta, `eval` ni `Function`). Implementados: `tech` (S3.2), `docs` (S3.3) y `symbols` (S3.4, TS/JS).
 */
type Impl = (input: { rel: string; kind: string; content: string; hash: string }) => unknown
export const IMPLS: Partial<Record<AnalyzerId, Impl>> = { tech: analyzeTech, docs: analyzeMarkdown, symbols: analyzeSymbols }

const port = parentPort
if (port) {
  const send = (m: FromWorker): void => port.postMessage(m)
  port.on('message', (m: ToWorker) => {
    if (!m || m.t !== 'run') return
    const fn = IMPLS[m.analyzer]
    if (!fn) return send({ t: 'fail', job: m.job, code: 'no-impl' })
    try {
      send({ t: 'result', job: m.job, result: fn(m.input) })
    } catch {
      // el mensaje de la excepción puede contener contenido del archivo: solo viaja un código fijo
      send({ t: 'fail', job: m.job, code: 'analyzer-error' })
    }
  })
  send({ t: 'ready' })
}
