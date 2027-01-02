// Trabajo pesado de la portabilidad (Hito 17): leer archivos, comprimir, validar y escribir. La app lo hace en un hilo aparte para no
// congelar la ventana; las pruebas, en el mismo hilo. Es la MISMA lógica en los dos casos: aquí solo se decide dónde corre.
import { Worker } from 'node:worker_threads'
import type { KxFileSelection } from '../../../../shared/types'
import { buildPackage, type Built, type Model, parsePackage, type Parsed } from './bundle'
import { configureGuard, type GuardEnv, getGuardEnv } from '../conversations/guard'
import { PackageError } from './container'
import { type Collected, collectFiles } from './files'
import { type Applied, applyRestore, type RestoreArgs } from './restore'

/** Avance real (hechos/total; total 0 si aún no se conoce). Lanzar desde aquí cancela la operación. */
export type Tick = (done: number, total: number) => void

export const OPS = {
  collect: (a: { root: string; excludedRel: string[]; selection?: KxFileSelection }, tick: Tick): Collected => collectFiles(a.root, a.excludedRel, a.selection, tick),
  build: (a: { model: Model }, tick: Tick): Built => buildPackage(a.model, tick),
  parse: (a: { zip: Buffer }, tick: Tick): Parsed => parsePackage(a.zip, tick),
  restore: (a: RestoreArgs & { guard?: GuardEnv }, tick: Tick): Applied => {
    if (a.guard) configureGuard(a.guard) // el hilo no comparte memoria con main: la protección de ubicaciones se le pasa
    return applyRestore({ ...a, tick })
  }
}
export type Op = keyof typeof OPS

export const CANCELLED = 'Operación cancelada.'

export interface Heavy {
  run<K extends Op>(op: K, args: Parameters<(typeof OPS)[K]>[0], onProgress?: Tick): Promise<ReturnType<(typeof OPS)[K]>>
  cancel(): void
}

export const inlineHeavy = (): Heavy => ({
  async run(op, args, onProgress) {
    return (OPS[op] as (a: unknown, t: Tick) => never)(args, onProgress ?? (() => undefined))
  },
  cancel: () => undefined
})

/** Tras cruzar de hilo, los `Buffer` llegan como `Uint8Array`: se recuperan sin copiar. */
export function revive(v: unknown): unknown {
  if (v instanceof Uint8Array) return Buffer.isBuffer(v) ? v : Buffer.from(v.buffer, v.byteOffset, v.byteLength)
  if (v instanceof Map) for (const [k, x] of v) v.set(k, revive(x))
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (v as Record<string, unknown>)[k] = revive(x)
  return v
}

export type WorkerReply = { progress: [number, number] } | { result: unknown } | { error: string; isPackage: boolean }

/** Un hilo por operación: sin estado entre ellas. La cancelación es una bandera que el hilo mira entre archivo y archivo. */
export function workerHeavy(file: string): Heavy {
  const running = new Set<Int32Array>()
  return {
    run(op, args, onProgress) {
      const flag = new Int32Array(new SharedArrayBuffer(4))
      running.add(flag)
      const guard = op === 'restore' ? { guard: getGuardEnv() } : {}
      return new Promise((resolve, reject) => {
        const w = new Worker(file, { workerData: { op, args: { ...args, ...guard }, flag } })
        let settled = false
        const end = (fn: () => void): void => {
          if (settled) return
          settled = true
          running.delete(flag)
          fn()
        }
        w.on('message', (m: WorkerReply) => {
          if ('progress' in m) return onProgress?.(...m.progress)
          end(() => ('error' in m ? reject(m.isPackage ? new PackageError(m.error) : new Error(m.error)) : resolve(revive(m.result) as never)))
        })
        w.on('error', (e) => end(() => reject(e)))
        w.on('exit', () => end(() => reject(new Error('La operación se interrumpió.'))))
      })
    },
    cancel: () => {
      for (const f of running) Atomics.store(f, 0, 1)
    }
  }
}
