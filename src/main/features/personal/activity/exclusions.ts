import path from 'path'
import type { DatabaseSync } from 'node:sqlite'
import type { ExclusionInput, ExclusionKind, ExclusionResult, PersonalExclusion } from '../../../../shared/types'

/**
 * Exclusiones de privacidad (proyecto, carpeta o tarea). Viven en `memoria.db`: `shutoki.db` y `Settings` no cambian.
 * Una exclusión hace dos cosas: (1) lo excluido no se registra ni se usa en adelante y (2) lo ya derivado de ello se
 * elimina (eventos, observaciones del ámbito) o se invalida (observaciones globales derivadas), todo en una transacción.
 * Retirarla solo deja de excluir hacia delante: lo eliminado no se recupera.
 */
export interface TaskRef {
  id: string
  project: string
  /** Carpeta propia (compatibilidad). */
  folder?: string
  /** TODAS las carpetas candidatas: la propia y las de sus grupos, sea cual sea su acceso y exista o no ahora mismo. */
  folders?: string[]
}

const KINDS: ExclusionKind[] = ['project', 'folder', 'task']
/** Texto neutro de una observación invalidada: no repite ningún dato derivado. */
export const SCRUBBED = 'Invalidada: se recalculará sin los datos excluidos.'
const MAX_VALUE = 500

export const normProject = (p: string | undefined): string => (p ?? '').trim().toLowerCase()
/** Misma convención que `dev/git.ts`: ruta absoluta en minúsculas y sin separador final. */
export function normFolder(p: string | undefined): string {
  const s = (p ?? '').trim()
  if (!s) return ''
  return path.resolve(s).toLowerCase().replace(/[\\/]+$/, '')
}
const normValue = (kind: ExclusionKind, v: string): string => (kind === 'project' ? normProject(v) : kind === 'folder' ? normFolder(v) : v.trim())

const toExclusion = (r: Record<string, unknown>): PersonalExclusion => ({ id: r.id as number, kind: r.kind as ExclusionKind, value: r.value as string, createdAt: r.created_at as number })

export function listExclusions(conn: DatabaseSync): PersonalExclusion[] {
  return (conn.prepare('SELECT * FROM pai_exclusions ORDER BY created_at DESC, id DESC').all() as Record<string, unknown>[]).map(toExclusion)
}

/** Carpetas candidatas de una tarea, normalizadas y sin repetir. */
export const folderCandidates = (t: Pick<TaskRef, 'folder' | 'folders'>): string[] => [...new Set([t.folder, ...(t.folders ?? [])].map(normFolder).filter(Boolean))]
/** ¿`folder` es `root` o está dentro de ella? Con límite de directorio: «c:\proyecto» no contiene «c:\proyecto-otro». */
export const within = (folder: string, root: string): boolean => !!folder && !!root && (folder === root || folder.startsWith(root.endsWith(path.sep) ? root : root + path.sep))

/** ¿La tarea cae dentro de alguna exclusión? Basta con que UNA de sus carpetas candidatas coincida (las carpetas excluyen sus subcarpetas). */
export function isExcluded(list: Pick<PersonalExclusion, 'kind' | 'value'>[], t: TaskRef): boolean {
  const proj = normProject(t.project)
  const folders = folderCandidates(t)
  for (const e of list) {
    if (e.kind === 'task' && e.value === t.id) return true
    if (e.kind === 'project' && proj && proj === e.value) return true
    if (e.kind === 'folder' && folders.some((f) => within(f, e.value))) return true
  }
  return false
}

/** Ids de las tareas dadas que cumplen una exclusión concreta. */
const matching = (e: Pick<PersonalExclusion, 'kind' | 'value'>, tasks: TaskRef[]): string[] => tasks.filter((t) => isExcluded([e], t)).map((t) => t.id)

function chunks<T>(a: T[], n = 400): T[][] {
  const out: T[][] = []
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n))
  return out
}
function deleteWhereIn(conn: DatabaseSync, table: string, col: string, ids: string[], extra = ''): number {
  let n = 0
  for (const part of chunks(ids)) n += Number(conn.prepare(`DELETE FROM ${table} WHERE ${col} IN (${part.map(() => '?').join(',')}) ${extra}`).run(...part).changes)
  return n
}

/**
 * Elimina lo ya derivado de una exclusión (sin abrir transacción: la abre quien llama).
 *  - eventos: de las tareas que coinciden y, si es de proyecto, todos los de ese proyecto (aunque la tarea ya no exista);
 *  - observaciones con ese ámbito (y las de ámbito `task` de las tareas que coinciden);
 *  - observaciones derivadas globales vigentes: no se pueden atribuir, pasan a `stale` para que se recalculen sin lo excluido.
 */
export function purgeFor(conn: DatabaseSync, e: Pick<PersonalExclusion, 'kind' | 'value'>, tasks: TaskRef[], now: number): { events: number; observations: number; staled: number } {
  const ids = matching(e, tasks)
  // Proyectos HISTÓRICOS de esas tareas (el evento conserva el proyecto de su registro; la tarea pudo cambiar de proyecto después).
  // Se leen ANTES de borrar los eventos: las filas por proyecto de esos proyectos pudieron mezclar datos de estas tareas.
  const histProjects = new Set<string>()
  const histIds = e.kind === 'task' ? [...ids, e.value] : ids
  for (const part of chunks(histIds))
    for (const r of conn.prepare(`SELECT DISTINCT project FROM pai_task_events WHERE task_id IN (${part.map(() => '?').join(',')})`).all(...part) as { project: string }[]) {
      const p = normProject(r.project)
      if (p) histProjects.add(p)
    }
  let events = deleteWhereIn(conn, 'pai_task_events', 'task_id', ids)
  if (e.kind === 'project') events += Number(conn.prepare('DELETE FROM pai_task_events WHERE project = ?').run(e.value).changes)
  if (e.kind === 'task') events += Number(conn.prepare('DELETE FROM pai_task_events WHERE task_id = ?').run(e.value).changes) // la tarea puede no estar en `tasks`
  let observations = Number(conn.prepare('DELETE FROM pai_observations WHERE scope_kind = ? AND scope_value = ?').run(e.kind, e.value).changes)
  observations += deleteWhereIn(conn, 'pai_observations', 'scope_value', ids, "AND scope_kind = 'task'")

  // Ámbitos con carpetas o proyectos: se evalúan fila a fila. Borrar = atribuible con seguridad al ámbito excluido;
  // invalidar (solo derivadas vigentes) = pudo usar datos excluidos pero no se puede separar. Nunca se reactiva nada.
  const ex = new Set(ids)
  const hit = tasks.filter((t) => ex.has(t.id))
  // actual (tasks) + histórico (eventos): sin lo segundo, una tarea movida de A a B dejaba intactas las estadísticas de A (B1)
  const projects = new Set([...hit.map((t) => normProject(t.project)).filter(Boolean), ...histProjects])
  const folders = hit.flatMap(folderCandidates)
  const del: number[] = []
  const stale: number[] = []
  const rows = conn.prepare("SELECT id, scope_kind, scope_value, provenance, validity FROM pai_observations WHERE scope_kind IN ('folder','project')").all() as { id: number; scope_kind: string; scope_value: string; provenance: string; validity: string }[]
  for (const r of rows) {
    const derivedActive = r.provenance === 'derived' && r.validity !== 'stale' // vigente o superseded: ambas pueden contener datos excluidos
    if (r.scope_kind === 'folder') {
      const f = normFolder(r.scope_value)
      if (e.kind === 'folder' && within(f, e.value)) del.push(r.id) // la carpeta excluida o una subcarpeta suya
      else if (derivedActive && ((e.kind === 'folder' && within(e.value, f)) || folders.some((x) => within(x, f)))) stale.push(r.id) // carpeta contenedora: mezcla datos excluidos
    } else if (r.scope_kind === 'project') {
      const p = normProject(r.scope_value)
      if (e.kind === 'project' && p === e.value) del.push(r.id)
      else if (derivedActive && projects.has(p)) stale.push(r.id) // proyecto con tareas excluidas
    }
  }
  for (const part of chunks(del)) observations += Number(conn.prepare(`DELETE FROM pai_observations WHERE id IN (${part.map(() => '?').join(',')})`).run(...part).changes)
  // Invalidar también VACÍA el resultado (payload, muestra, hash): una fila `stale` no debe conservar datos derivados de lo excluido.
  const scrub = "validity = CASE WHEN validity = 'active' THEN 'stale' ELSE validity END, payload = '', input_hash = '', sample_size = 0, confidence = 0, description = ?, updated_at = ?"
  let staled = Number(conn.prepare(`UPDATE pai_observations SET ${scrub} WHERE scope_kind = 'global' AND provenance = 'derived' AND validity = 'active'`).run(SCRUBBED, now).changes)
  // las `superseded` (versiones anteriores del algoritmo) no se reactivan, pero tampoco guardan datos de lo excluido
  conn.prepare(`UPDATE pai_observations SET ${scrub} WHERE scope_kind = 'global' AND provenance = 'derived' AND validity = 'superseded' AND payload <> ''`).run(SCRUBBED, now)
  for (const part of chunks(stale)) {
    const r = conn.prepare(`UPDATE pai_observations SET ${scrub} WHERE provenance = 'derived' AND validity IN ('active','superseded') AND id IN (${part.map(() => '?').join(',')})`).run(SCRUBBED, now, ...part)
    staled += Number(r.changes)
  }
  return { events, observations, staled }
}

/** Elimina los eventos de tareas que ya no existen (copias restauradas, importaciones). Sin transacción propia. */
export function purgeOrphanEvents(conn: DatabaseSync, liveIds: Iterable<string>): number {
  const live = new Set(liveIds)
  const orphans = (conn.prepare('SELECT DISTINCT task_id FROM pai_task_events').all() as { task_id: string }[]).map((r) => r.task_id).filter((id) => !live.has(id))
  return deleteWhereIn(conn, 'pai_task_events', 'task_id', orphans)
}

/** Reaplica todas las exclusiones vigentes (tras restaurar una copia o importar datos). Sin transacción propia. */
export function purgeAll(conn: DatabaseSync, tasks: TaskRef[], now: number): { events: number; observations: number; staled: number } {
  const total = { events: 0, observations: 0, staled: 0 }
  for (const e of listExclusions(conn)) {
    const r = purgeFor(conn, e, tasks, now)
    total.events += r.events
    total.observations += r.observations
    total.staled += r.staled
  }
  return total
}

const log = (conn: DatabaseSync, exclusionId: number, action: 'add' | 'remove', e: { kind: string; value: string }, at: number, r = { events: 0, observations: 0, staled: 0 }): void => {
  conn.prepare('INSERT INTO pai_exclusion_log (exclusion_id, action, kind, value, at, events_deleted, observations_deleted, observations_staled) VALUES (?,?,?,?,?,?,?,?)').run(exclusionId, action, e.kind, e.value, at, r.events, r.observations, r.staled)
}

function tx<T>(conn: DatabaseSync, fn: () => T): T {
  conn.exec('BEGIN IMMEDIATE')
  try {
    const r = fn()
    conn.exec('COMMIT')
    return r
  } catch (err) {
    conn.exec('ROLLBACK')
    throw err
  }
}

export function addExclusion(conn: DatabaseSync, input: ExclusionInput, tasks: TaskRef[], now: () => number = Date.now): ExclusionResult {
  const kind = input?.kind
  if (!KINDS.includes(kind)) throw new Error('El tipo de exclusión no es válido.')
  if (typeof input.value !== 'string') throw new Error('El valor de la exclusión debe ser texto.')
  const value = normValue(kind, input.value)
  if (!value) throw new Error('La exclusión no puede estar vacía.')
  if (value.length > MAX_VALUE) throw new Error(`La exclusión es demasiado larga (máximo ${MAX_VALUE} caracteres).`)
  return tx(conn, () => {
    const existing = conn.prepare('SELECT * FROM pai_exclusions WHERE kind = ? AND value = ?').get(kind, value) as Record<string, unknown> | undefined
    if (existing) return { exclusion: toExclusion(existing), created: false, eventsDeleted: 0, observationsDeleted: 0, observationsStaled: 0 }
    const t = now()
    const id = Number(conn.prepare('INSERT INTO pai_exclusions (kind, value, created_at) VALUES (?,?,?)').run(kind, value, t).lastInsertRowid)
    const r = purgeFor(conn, { kind, value }, tasks, t)
    log(conn, id, 'add', { kind, value }, t, r)
    return { exclusion: { id, kind, value, createdAt: t }, created: true, eventsDeleted: r.events, observationsDeleted: r.observations, observationsStaled: r.staled }
  })
}

export function removeExclusion(conn: DatabaseSync, id: number, now: () => number = Date.now): true {
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) throw new Error('Identificador no válido.')
  tx(conn, () => {
    const e = conn.prepare('SELECT * FROM pai_exclusions WHERE id = ?').get(id) as Record<string, unknown> | undefined
    if (!e) throw new Error('No existe esa exclusión.')
    conn.prepare('DELETE FROM pai_exclusions WHERE id = ?').run(id)
    log(conn, id, 'remove', { kind: e.kind as string, value: e.value as string }, now())
  })
  return true
}
