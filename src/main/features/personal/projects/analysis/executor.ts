import { join } from 'node:path'
import { ANALYSIS_LIMITS } from './contract'
import { defaultRegistry, type AnalyzerRegistry } from './registry'
import type { Executor } from './analysis-runner'
import { createWorkerPool, type WorkerPool } from './worker-pool'

/**
 * Ejecutor de producción: registro (metadatos) + pool de workers perezoso. El pool no se crea hasta que haya algo que
 * ejecutar (en S3.1 ningún analizador está operativo, así que nunca arranca un hilo). Se descarta al cancelar/cerrar.
 */
export function createAnalysisExecutor(registry: AnalyzerRegistry = defaultRegistry(), workerFile?: string) {
  let pool: WorkerPool | null = null
  const executor: Executor = async (analyzer, input, signal) => {
    if (!registry.isAvailable(analyzer)) return { ok: false, why: 'error' }
    pool ??= createWorkerPool({ workerFile: workerFile ?? defaultWorkerFile(), size: 1, timeoutMs: ANALYSIS_LIMITS.timeoutMs, memoryMb: ANALYSIS_LIMITS.workerMemoryMb })
    return pool.run(analyzer, input, signal)
  }
  return {
    registry,
    executor,
    available: (a: string): boolean => registry.isAvailable(a),
    async dispose(): Promise<void> {
      const p = pool
      pool = null
      await p?.dispose()
    }
  }
}

/** El worker se empaqueta junto al bundle principal (`out/main/analysis-worker.js`). Ruta fija por código, nunca externa. */
export function defaultWorkerFile(): string {
  return join(__dirname, 'analysis-worker.js')
}
