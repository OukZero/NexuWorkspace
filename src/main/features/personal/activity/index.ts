import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import type { DatabaseSync } from 'node:sqlite'
import type { Task } from '../../../../shared/types'
import type { ExclusionInput, ExclusionResult, PersonalExclusion, PersonalTaskEvent, TaskEventFilter } from '../../../../shared/types'
import { getDb, setSaveObserver } from '../../../db'
import { enforceDocScope } from '../../memory/indexer'
import { memDb } from '../../memory/store'
import { personal } from '../index'
import { createRepoRegistry } from '../projects/repos'
import { type TaskRef, addExclusion, listExclusions, purgeAll, purgeOrphanEvents, removeExclusion } from './exclusions'
import { type TaskObserver, createTaskObserver } from './observer'

/** Conexión a `memoria.db` con el esquema al día (si la migración falla, lanza: el observador lo registra y sigue). */
const conn = (): DatabaseSync => {
  personal()
  return memDb()
}
/**
 * Carpetas candidatas de una tarea: la propia y TODAS las de sus grupos, de lectura o escritura, existan o no en este momento
 * (un disco desmontado no debe dejar pasar lo que el usuario excluyó). Determinista: no consulta el sistema de archivos.
 */
export function foldersOf(t: Task): string[] {
  const groups = getDb().groups
  const out: string[] = []
  if ((t.folder ?? '').trim()) out.push(t.folder!.trim())
  for (const id of t.groupIds ?? []) for (const f of groups.find((g) => g.id === id)?.folders ?? []) if (f.path?.trim()) out.push(f.path.trim())
  return out
}
const refs = (): TaskRef[] => getDb().tasks.map((t) => ({ id: t.id, project: t.project, folders: foldersOf(t) }))
const storeExists = (): boolean => fs.existsSync(path.join(app.getPath('userData'), 'memoria.db'))

let observer: TaskObserver | null = null

/** Engancha el observador al guardado. Llamar una vez, justo tras `initDb()`: la línea base es el estado cargado. */
export function startActivityObserver(): void {
  if (observer) return
  observer = createTaskObserver({
    conn,
    enabled: () => getDb().settings.personalAi === true,
    folderOf: foldersOf,
    hasStore: storeExists
  })
  observer.baseline(getDb().tasks)
  setSaveObserver((kind) => (kind === 'baseline' ? observer!.baseline(getDb().tasks) : observer!.observe(getDb().tasks)))
}

const EVENT_TYPES = ['created', 'completed', 'reopened', 'status_changed', 'priority_changed']

export function taskEvents(f: TaskEventFilter = {}): PersonalTaskEvent[] {
  const where: string[] = []
  const args: (string | number)[] = []
  if (f.taskId) where.push('task_id = ?'), args.push(String(f.taskId))
  if (f.type) {
    if (!EVENT_TYPES.includes(f.type)) throw new Error('Tipo de evento no válido.')
    where.push('type = ?'), args.push(f.type)
  }
  if (f.since !== undefined) where.push('at >= ?'), args.push(Number(f.since) || 0)
  const limit = Math.min(1000, Math.max(1, Math.floor(f.limit ?? 200) || 200))
  personal()
  const rows = memDb().prepare(`SELECT * FROM pai_task_events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY at DESC, id DESC LIMIT ?`).all(...args, limit) as Record<string, unknown>[]
  return rows.map((r) => ({
    id: r.id as number,
    taskId: r.task_id as string,
    project: r.project as string,
    type: r.type as PersonalTaskEvent['type'],
    fromStatus: (r.from_status as PersonalTaskEvent['fromStatus']) ?? null,
    toStatus: (r.to_status as PersonalTaskEvent['toStatus']) ?? null,
    fromPriority: (r.from_priority as PersonalTaskEvent['fromPriority']) ?? null,
    toPriority: (r.to_priority as PersonalTaskEvent['toPriority']) ?? null,
    at: r.at as number
  }))
}

export const exclusions = (): PersonalExclusion[] => (personal(), listExclusions(memDb()))
export function excludeItem(input: ExclusionInput): ExclusionResult {
  personal()
  const r = addExclusion(memDb(), input, refs())
  // retroactivo: también se borra lo que Project Intelligence derivó de lo excluido (además de bloquearse al leer)
  createRepoRegistry(memDb()).enforceExclusions()
  enforceDocScope() // y los fragmentos de la memoria documental (se bloquean además al leer)
  return r
}
export const unexclude = (id: number): true => (personal(), removeExclusion(memDb(), id))

/**
 * Tras restaurar una copia (dentro de su transacción; si algo lanza, se revierte todo): elimina los eventos de tareas que ya
 * no existen y reaplica las exclusiones vigentes. No toca hechos ni episodios.
 */
export const reapplyExclusions = (c: DatabaseSync): void => {
  const r = refs()
  purgeOrphanEvents(c, r.map((t) => t.id))
  purgeAll(c, r, Date.now())
}
