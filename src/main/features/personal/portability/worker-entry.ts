// Punto de entrada del hilo de portabilidad (se empaqueta como `portability-worker.js`, junto al bundle principal).
import { parentPort, workerData } from 'node:worker_threads'
import { CANCELLED, OPS, revive, type Op, type Tick, type WorkerReply } from './heavy'
import { PackageError } from './container'

const { op, args, flag } = workerData as { op: Op; args: unknown; flag: Int32Array }
const post = (m: WorkerReply): void => parentPort!.postMessage(m)
let last = 0
const tick: Tick = (done, total) => {
  if (Atomics.load(flag, 0)) throw new Error(CANCELLED)
  if (Date.now() - last > 120 || done === total) {
    last = Date.now()
    post({ progress: [done, total] })
  }
}
try {
  post({ result: (OPS[op] as (a: unknown, t: Tick) => unknown)(revive(args), tick) })
} catch (e) {
  post({ error: (e as Error).message, isPackage: e instanceof PackageError })
}
