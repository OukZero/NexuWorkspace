import { Worker } from 'node:worker_threads'
import type { AnalyzerId } from './contract'
import type { FromWorker, ToWorker, WorkerInput } from './worker-protocol'

/**
 * Pool de workers de análisis (F3.3.4, S3.1). `worker_threads` frente a proceso hijo: arranca en milisegundos, comparte
 * el binario de Electron (sin empaquetar otro runtime ni `fork` bajo ASAR), permite `resourceLimits` (techo de memoria) y
 * `terminate()` mata el hilo aunque esté en un bucle síncrono. Un hilo reutilizable evita el coste de uno por archivo; tras
 * un timeout, cancelación, caída o exceso de memoria el hilo se descarta y el siguiente trabajo arranca uno limpio.
 * El worker no recibe nada más que el contenido ya verificado: ni rutas absolutas ni bases de datos ni permisos.
 */
export type ExecFail = 'timeout' | 'cancelled' | 'crash' | 'memory' | 'error'
export type ExecOutcome = { ok: true; result: unknown } | { ok: false; why: ExecFail }

export interface PoolOpts {
  /** Archivo del worker. Lo fija el código (nunca el Renderer ni el usuario); los tests pasan uno de prueba. */
  workerFile: string
  size?: number
  timeoutMs: number
  memoryMb: number
}

interface Slot {
  w: Worker
  ready: boolean
  busy: boolean
}

export function createWorkerPool(o: PoolOpts) {
  const size = Math.max(1, o.size ?? 1)
  const slots = new Set<Slot>()
  let disposed = false
  const waiters: (() => void)[] = []

  const spawn = (): Slot => {
    const w = new Worker(o.workerFile, {
      resourceLimits: { maxOldGenerationSizeMb: o.memoryMb, maxYoungGenerationSizeMb: 32 },
      env: {}, // sin variables de entorno (credenciales) en el hilo
      argv: [],
      execArgv: []
    })
    const s: Slot = { w, ready: false, busy: false }
    w.on('message', (m: FromWorker) => {
      if (m && m.t === 'ready') s.ready = true
    })
    w.on('error', () => undefined) // el trabajo en curso lo gestiona su propio listener
    slots.add(s)
    return s
  }
  const drop = (s: Slot): void => {
    slots.delete(s)
    void s.w.terminate().catch(() => undefined)
    waiters.shift()?.()
  }
  const acquire = async (signal: AbortSignal | undefined): Promise<Slot | null> => {
    for (;;) {
      if (disposed || signal?.aborted) return null
      for (const s of slots) if (!s.busy) return (s.busy = true), s
      if (slots.size < size) {
        const s = spawn()
        s.busy = true
        return s
      }
      await new Promise<void>((res) => {
        waiters.push(res)
        signal?.addEventListener('abort', () => res(), { once: true })
      })
    }
  }
  let seq = 0

  return {
    /** Ejecuta un análisis. Siempre resuelve (nunca lanza); un resultado tardío tras un fallo se descarta por identidad de trabajo. */
    async run(analyzer: AnalyzerId, input: WorkerInput, signal?: AbortSignal): Promise<ExecOutcome> {
      const s = await acquire(signal)
      if (!s) return { ok: false, why: 'cancelled' }
      const job = ++seq
      return new Promise<ExecOutcome>((resolve) => {
        let settled = false
        const w = s.w
        const finish = (out: ExecOutcome, keep: boolean): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          w.off('message', onMsg)
          w.off('error', onErr)
          w.off('exit', onExit)
          if (keep && !disposed) {
            s.busy = false
            waiters.shift()?.()
          } else drop(s)
          resolve(out)
        }
        const onMsg = (m: FromWorker): void => {
          if (!m || m.t === 'ready') return
          if (m.job !== job) return // resultado de otro trabajo: se ignora
          if (m.t === 'result') finish({ ok: true, result: m.result }, true)
          else finish({ ok: false, why: 'error' }, true)
        }
        const onErr = (e: Error & { code?: string }): void => finish({ ok: false, why: e?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'memory' : 'crash' }, false)
        const onExit = (): void => finish({ ok: false, why: 'crash' }, false)
        const onAbort = (): void => finish({ ok: false, why: 'cancelled' }, false)
        // El plazo se hace cumplir terminando el hilo: un bucle síncrono no puede ignorarlo.
        const timer = setTimeout(() => finish({ ok: false, why: 'timeout' }, false), o.timeoutMs)
        w.on('message', onMsg)
        w.on('error', onErr)
        w.on('exit', onExit)
        if (signal?.aborted) return onAbort()
        signal?.addEventListener('abort', onAbort, { once: true })
        const msg: ToWorker = { t: 'run', job, analyzer, input }
        w.postMessage(msg)
      })
    },
    /** Hilos vivos (para pruebas y diagnóstico). */
    size: (): number => slots.size,
    async dispose(): Promise<void> {
      disposed = true
      const all = [...slots]
      slots.clear()
      await Promise.all(all.map((s) => s.w.terminate().catch(() => 0)))
      while (waiters.length) waiters.shift()?.()
    }
  }
}
export type WorkerPool = ReturnType<typeof createWorkerPool>
