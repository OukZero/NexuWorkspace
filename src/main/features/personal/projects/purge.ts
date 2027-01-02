import type { DatabaseSync } from 'node:sqlite'

/**
 * Purga del conocimiento de Project Intelligence. Solo SQL (sin importar permisos) para que `permissions.ts` pueda usarla
 * sin ciclos. Dos pasos para ser fail-closed: 1) `markPurge` bloquea el repo de inmediato (`purge_pending`), 2) `purgeKnowledge`
 * borra. Si el paso 2 falla queda `purge_pending = 1`: nada se puede recuperar y `recover()` lo reintenta.
 */
export interface PurgeCounts {
  files: number
  items: number
  relations: number
}

/** Ejecuta `fn` en una transacción propia (BEGIN IMMEDIATE); la deshace entera si lanza. */
export function inTx<T>(conn: DatabaseSync, fn: () => T): T {
  conn.exec('BEGIN IMMEDIATE')
  try {
    const r = fn()
    conn.exec('COMMIT')
    return r
  } catch (e) {
    try {
      conn.exec('ROLLBACK')
    } catch {
      /* la transacción ya no existe */
    }
    throw e
  }
}

/** Paso 1: bloquea el repo. Si no hay registro técnico no hay nada que bloquear. */
export function markPurge(conn: DatabaseSync, projectId: number, now: number): void {
  conn.prepare("UPDATE pai_pi_repos SET state = 'no_access', purge_pending = 1, revoked_at = ?, updated_at = ?, error = '' WHERE project_id = ?").run(now, now, Number(projectId))
}

/** Borra archivos, elementos y relaciones del proyecto (sin transacción propia: la abre el llamador). */
export function deleteKnowledge(conn: DatabaseSync, projectId: number): PurgeCounts {
  const id = Number(projectId)
  const relations = Number(conn.prepare('DELETE FROM pai_pi_relations WHERE project_id = ?').run(id).changes)
  const items = Number(conn.prepare('DELETE FROM pai_pi_items WHERE project_id = ?').run(id).changes)
  const files = Number(conn.prepare('DELETE FROM pai_pi_files WHERE project_id = ?').run(id).changes)
  return { files, items, relations }
}

/** Paso 2: purga y deja el repo como `no_access` sin contenido ni trabajo pendiente. */
export function purgeKnowledge(conn: DatabaseSync, projectId: number, now: number): PurgeCounts {
  return inTx(conn, () => {
    const c = deleteKnowledge(conn, projectId)
    conn
      .prepare("UPDATE pai_pi_repos SET files_total = 0, files_indexed = 0, files_skipped = 0, purge_pending = 0, state = 'no_access', updated_at = ? WHERE project_id = ?")
      .run(now, Number(projectId))
    return c
  })
}

/** Bloquea y purga de una vez (revocación). Un fallo en la purga deja el bloqueo puesto y relanza el error. */
export function revokeKnowledge(conn: DatabaseSync, projectId: number, now: number): PurgeCounts {
  inTx(conn, () => markPurge(conn, projectId, now))
  return purgeKnowledge(conn, projectId, now)
}

/** Purga solo los archivos bajo `prefix` (ruta relativa con «/»): una exclusión de subcarpeta dentro del repo. */
export function purgePrefix(conn: DatabaseSync, projectId: number, prefix: string, now: number): number {
  const like = prefix.replace(/[\\%_]/g, (c) => '\\' + c) + '/%'
  return inTx(conn, () => {
    const ids = (conn.prepare("SELECT id FROM pai_pi_files WHERE project_id = ? AND (rel_path = ? OR rel_path LIKE ? ESCAPE '\\')").all(Number(projectId), prefix, like) as { id: number }[]).map((r) => r.id)
    for (const id of ids) {
      conn.prepare('DELETE FROM pai_pi_relations WHERE file_id = ?').run(id)
      conn.prepare('DELETE FROM pai_pi_items WHERE file_id = ?').run(id)
      conn.prepare('DELETE FROM pai_pi_files WHERE id = ?').run(id)
    }
    // el índice ya no refleja el repo entero: se marca para reanalizar
    if (ids.length) conn.prepare("UPDATE pai_pi_repos SET state = CASE WHEN state = 'updated' THEN 'stale' ELSE state END, updated_at = ? WHERE project_id = ?").run(now, Number(projectId))
    return ids.length
  })
}
