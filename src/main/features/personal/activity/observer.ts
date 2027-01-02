import type { DatabaseSync } from 'node:sqlite'
import type { Priority, Status, Task } from '../../../../shared/types'
import { type TaskRef, isExcluded, listExclusions, normProject } from './exclusions'

/**
 * Observador de transiciones de tareas. Se engancha al punto central de persistencia (`db.ts: save()`), así que ve
 * TODA escritura (task:save, timer, scheduler, reuniones, CI, deshacer, borrar…) sin depender de ninguna ruta concreta.
 * Compara cada commit con la firma del anterior (solo 6 campos por tarea) y escribe en `memoria.db`:
 *  - nunca guarda título, descripción ni contenido: solo id, proyecto normalizado y los valores que cambian;
 *  - el arranque, la importación y la restauración fijan una línea base y no generan eventos;
 *  - varios cambios entre dos commits se ven como uno (decisión aprobada);
 *  - un fallo aquí se registra y se ignora: jamás rompe ni retrasa el guardado de `shutoki.db`.
 */
export const RETENTION_MS = 365 * 24 * 3_600_000
const PRUNE_EVERY_MS = 24 * 3_600_000
/** Una tarea «nueva» con `createdAt` más antiguo que esto reaparece (deshacer un borrado…): no es una creación. */
const FRESH_MS = 60_000
const LOG_EVERY_MS = 60_000
/** Cuánto se recuerda en memoria una tarea eliminada: si su id reaparece en ese plazo es un «Deshacer», no un alta. */
const REMOVED_TTL_MS = 10 * 60_000
const REMOVED_MAX = 2000

interface Sig {
  status: Status
  priority: Priority
  carried: number
  project: string
}
const sigOf = (t: Task): Sig => ({ status: t.status, priority: t.priority, carried: t.carried ?? 0, project: normProject(t.project) })

export interface ObserverDeps {
  /** Conexión a `memoria.db` con el esquema ya migrado. Puede lanzar (memoria no disponible). */
  conn: () => DatabaseSync
  /** ¿Está activado Personal AI? Desactivado: se sigue la línea base pero no se escribe nada. */
  enabled: () => boolean
  /** Carpetas candidatas de la tarea: la propia y TODAS las de sus grupos (sin depender de que existan ni de su acceso). */
  folderOf: (t: Task) => string | string[]
  /** ¿Existe ya el almacén de memoria? La retención solo lo abre si existe (no lo crea para quien nunca usó Personal AI). Por defecto, sí. */
  hasStore?: () => boolean
  now?: () => number
  onError?: (e: Error) => void
}

export function createTaskObserver(deps: ObserverDeps) {
  const now = deps.now ?? Date.now
  let prev: Map<string, Sig> | null = null
  let lastPrune = 0
  let lastLog = 0
  /** Ids de tareas eliminadas hace poco (solo en memoria). Sus eventos ya se borraron y no se recuperan al deshacer. */
  const removed = new Map<string, number>()

  const fail = (e: unknown): void => {
    const t = now()
    if (t - lastLog < LOG_EVERY_MS) return
    lastLog = t
    const err = e instanceof Error ? e : new Error(String(e))
    if (deps.onError) deps.onError(err)
    else console.error('[personal] actividad:', err.message)
  }
  const refOf = (t: Task): TaskRef => {
    const f = deps.folderOf(t)
    return { id: t.id, project: t.project, folders: Array.isArray(f) ? f : [f] }
  }
  const snapshot = (tasks: Task[]): Map<string, Sig> => new Map(tasks.map((t) => [t.id, sigOf(t)]))

  /**
   * Retención: solo borra eventos con más de 12 meses (jamás hechos, episodios ni observaciones). Va en su PROPIA transacción,
   * se ejecuta aunque Personal AI esté desactivado y solo da el plazo por cumplido si tuvo éxito (si falla, se reintenta en el siguiente guardado).
   */
  function retain(): void {
    const t = now()
    if (t - lastPrune < PRUNE_EVERY_MS) return
    if (deps.hasStore && !deps.hasStore()) return
    let ok = false
    run((conn) => {
      conn.prepare('DELETE FROM pai_task_events WHERE at < ?').run(t - RETENTION_MS)
      ok = true
    })
    if (ok) lastPrune = t
  }

  const run = (fn: (conn: DatabaseSync) => void): boolean => {
    try {
      const conn = deps.conn()
      conn.exec('BEGIN IMMEDIATE')
      try {
        fn(conn)
        conn.exec('COMMIT')
      } catch (e) {
        conn.exec('ROLLBACK')
        throw e
      }
      return true
    } catch (e) {
      fail(e)
      return false
    }
  }

  /** Línea base: estado actual sin eventos. Además elimina los eventos de tareas que ya no existen (importación, copia restaurada…). */
  function baseline(tasks: Task[]): void {
    prev = snapshot(tasks)
    removed.clear()
    try {
      if (deps.enabled()) {
        run((conn) => {
          const live = new Set(tasks.map((t) => t.id))
          const ids = (conn.prepare('SELECT DISTINCT task_id FROM pai_task_events').all() as { task_id: string }[]).map((r) => r.task_id).filter((id) => !live.has(id))
          const del = conn.prepare('DELETE FROM pai_task_events WHERE task_id = ?')
          for (const id of ids) del.run(id)
        })
      }
      retain()
    } catch (e) {
      fail(e)
    }
  }

  /** Recuerda las tareas eliminadas (con tope y caducidad) para reconocer su reaparición como restauración. */
  function remember(gone: string[], t: number): void {
    for (const [id, at] of removed) if (t - at > REMOVED_TTL_MS) removed.delete(id)
    for (const id of gone) removed.set(id, t)
    while (removed.size > REMOVED_MAX) removed.delete(removed.keys().next().value as string)
  }

  /** Compara con el commit anterior y registra las transiciones. Llamar tras cada guardado correcto. */
  function observe(tasks: Task[]): void {
    try {
      if (!prev) return baseline(tasks)
      const before = prev
      const cur = snapshot(tasks)
      prev = cur // siempre se avanza, también desactivado o si la escritura falla: nunca se reintenta con eventos viejos
      const t = now()
      const gone = [...before.keys()].filter((id) => !cur.has(id))
      remember(gone, t)
      if (!deps.enabled()) return retain()

      const events: { task: Task; type: string; fs: Status | null; ts: Status | null; fp: Priority | null; tp: Priority | null }[] = []
      for (const task of tasks) {
        const b = before.get(task.id)
        const c = cur.get(task.id)!
        if (!b) {
          // un id eliminado hace un momento que reaparece es un «Deshacer»: se adopta en silencio (sus eventos ya se borraron al eliminarla)
          if (removed.delete(task.id)) continue
          // alta real: reciente y no generada por una plantilla recurrente (esas son automáticas, no una acción del usuario)
          if (t - (task.createdAt ?? 0) <= FRESH_MS && !task.fromTemplate) events.push({ task, type: 'created', fs: null, ts: c.status, fp: null, tp: c.priority })
          continue
        }
        if (b.status !== c.status) {
          const automatic = c.carried > b.carried && c.status === 'today' // el scheduler reabre la copia pendiente de una recurrente
          if (!automatic) events.push({ task, type: c.status === 'done' ? 'completed' : b.status === 'done' ? 'reopened' : 'status_changed', fs: b.status, ts: c.status, fp: null, tp: null })
        }
        if (b.priority !== c.priority) events.push({ task, type: 'priority_changed', fs: null, ts: null, fp: b.priority, tp: c.priority })
      }
      if (!events.length && !gone.length) return retain()

      run((conn) => {
        const ex = listExclusions(conn)
        const ins = conn.prepare('INSERT OR IGNORE INTO pai_task_events (task_id, project, type, from_status, to_status, from_priority, to_priority, at) VALUES (?,?,?,?,?,?,?,?)')
        for (const e of events) {
          if (isExcluded(ex, refOf(e.task))) continue
          ins.run(e.task.id, normProject(e.task.project), e.type, e.fs, e.ts, e.fp, e.tp, t)
        }
        // decisión aprobada: al borrar una tarea se borran sus eventos
        const del = conn.prepare('DELETE FROM pai_task_events WHERE task_id = ?')
        for (const id of gone) del.run(id)
      })
      retain() // transacción aparte: si falla, los eventos de arriba ya están guardados
    } catch (e) {
      fail(e)
    }
  }

  return { baseline, observe }
}

export type TaskObserver = ReturnType<typeof createTaskObserver>
