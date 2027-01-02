import type { DatabaseSync } from 'node:sqlite'
import { ANALYZER_VERSION } from '../contract'
import type { CatalogFile, DesiredRel } from './types'

/**
 * Persistencia e invalidación de relaciones derivadas (F3.3.4 S3.5). Es lo ÚNICO del motor que escribe en `memoria.db`, y siempre se
 * invoca dentro de una transacción (`inTx`) abierta por el ejecutor, después de revalidar autorización y huellas.
 *
 * Política de datos (explícita): una relación derivada es reconstruible a partir de la observada, así que
 *  - nunca se toca una fila de otro origen o analizador (todo filtro lleva `origin='derived' AND analyzer='structure'`);
 *  - lo que deja de estar respaldado se INVALIDA (`valid=0`, causa `source-*`), no se borra; se compacta (borra) solo cuando ya estaba
 *    invalidado por una resolución anterior (`compact`);
 *  - la ausencia de evidencia invalida solo si el archivo origen está analizado y vigente (`sourceComplete`);
 *  - la evidencia más débil nunca sustituye a una relación más fuerte: la deja como `previous`.
 */

const A = 'structure'

export interface ExistingRel {
  id: number
  fileId: number
  key: string
  valid: boolean
  invalidReason: string
  resolverHash: string
  targetKey: string
  status: string
  analyzerVersion: number
}

export interface ApplyStats {
  inserted: number
  updated: number
  unchanged: number
  previous: number
  invalidated: number
  skipped: number
}
export const zeroStats = (): ApplyStats => ({ inserted: 0, updated: 0, unchanged: 0, previous: 0, invalidated: 0, skipped: 0 })
export const addStats = (a: ApplyStats, b: ApplyStats): void => {
  for (const k of Object.keys(a) as (keyof ApplyStats)[]) a[k] += b[k]
}

export function createRelationStore(conn: DatabaseSync) {
  const ins = conn.prepare(
    `INSERT INTO pai_pi_relations (project_id, file_id, kind, target, resolved, line, origin, analyzer, analyzer_version, input_hash, valid, invalid_reason,
       relation_key, status, symbol, alias, detail, form, type_only, target_key, resolver_hash)
     VALUES (?, ?, ?, ?, ?, ?, 'derived', '${A}', ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const upd = conn.prepare(
    `UPDATE pai_pi_relations SET kind = ?, target = ?, resolved = ?, line = ?, analyzer_version = ?, input_hash = ?, valid = 1, invalid_reason = ?,
       status = ?, symbol = ?, alias = ?, detail = ?, form = ?, type_only = ?, target_key = ?, resolver_hash = ?
     WHERE id = ? AND origin = 'derived' AND analyzer = '${A}'`
  )
  const mark = conn.prepare(`UPDATE pai_pi_relations SET invalid_reason = 'previous' WHERE id = ? AND origin = 'derived' AND analyzer = '${A}' AND valid = 1`)
  const kill = conn.prepare(`UPDATE pai_pi_relations SET valid = 0, invalid_reason = ? WHERE id = ? AND origin = 'derived' AND analyzer = '${A}' AND valid = 1`)
  const byFile = conn.prepare(
    `SELECT id, file_id, relation_key, valid, invalid_reason, resolver_hash, target_key, status, analyzer_version FROM pai_pi_relations
     WHERE file_id = ? AND origin = 'derived' AND analyzer = '${A}'`
  )
  const compactStmt = conn.prepare(`DELETE FROM pai_pi_relations WHERE project_id = ? AND origin = 'derived' AND analyzer = '${A}' AND valid = 0 AND invalid_reason LIKE 'source-%'`)
  const validCount = conn.prepare('SELECT COUNT(*) AS n FROM pai_pi_relations WHERE project_id = ? AND valid = 1 AND analyzer <> \'\'')

  const rows = (fileId: number): ExistingRel[] =>
    (byFile.all(fileId) as Record<string, unknown>[]).map((r) => ({
      id: Number(r.id),
      fileId: Number(r.file_id),
      key: String(r.relation_key),
      valid: Number(r.valid) === 1,
      invalidReason: String(r.invalid_reason),
      resolverHash: String(r.resolver_hash),
      targetKey: String(r.target_key),
      status: String(r.status),
      analyzerVersion: Number(r.analyzer_version)
    }))

  return {
    existing: rows,
    /** Filas válidas del proyecto que cuentan para el tope de relaciones. */
    count: (pid: number): number => Number((validCount.get(pid) as { n: number }).n),
    /** Borra las derivadas ya invalidadas por una resolución anterior (causas `source-*`). Reconstruibles; nunca toca otros orígenes. */
    compact: (pid: number): number => Number(compactStmt.run(pid).changes),

    /**
     * Reconcilia las relaciones derivadas de UN archivo origen con las deseadas. Debe llamarse dentro de una transacción.
     * `room` = cuántas filas nuevas caben todavía en el proyecto; se descuenta aquí.
     */
    applyFile(pid: number, src: CatalogFile, desired: DesiredRel[], o: { sourceComplete: boolean; room: { n: number } }): ApplyStats {
      const st = zeroStats()
      const have = new Map<string, ExistingRel>()
      for (const e of rows(src.id)) have.set(e.key, e)
      const seen = new Set<string>()
      for (const d of desired) {
        if (seen.has(d.relationKey)) continue // defensa: una clave solo se aplica una vez por pasada
        seen.add(d.relationKey)
        const e = have.get(d.relationKey)
        if (d.invalidReason) {
          // la observada dejó de ser válida: se invalida la derivada (si existía); no se crea nada nuevo
          if (e && e.valid) {
            kill.run(d.invalidReason, e.id)
            st.invalidated++
          } else st.unchanged++
          continue
        }
        if (d.previous) {
          // la observada es `previous` (contenido anterior conservado y no confirmado): la derivada se conserva con la misma marca
          if (!e) {
            if (o.room.n <= 0) {
              st.skipped++
              continue
            }
            o.room.n--
            ins.run(pid, d.fileId, d.kind, d.target, d.resolved, d.line, ANALYZER_VERSION.structure, src.hash, 'previous', d.relationKey, d.status, d.symbol, d.alias, d.detail, d.form, d.typeOnly ? 1 : 0, d.targetKey, d.resolverHash)
            st.inserted++
          } else if (e.valid && e.invalidReason !== 'previous') {
            mark.run(e.id)
            st.previous++
          } else st.unchanged++
          continue
        }
        if (!e) {
          if (o.room.n <= 0) {
            st.skipped++
            continue
          }
          o.room.n--
          ins.run(pid, d.fileId, d.kind, d.target, d.resolved, d.line, ANALYZER_VERSION.structure, src.hash, '', d.relationKey, d.status, d.symbol, d.alias, d.detail, d.form, d.typeOnly ? 1 : 0, d.targetKey, d.resolverHash)
          st.inserted++
          continue
        }
        const current = e.valid && e.invalidReason === '' && e.analyzerVersion === ANALYZER_VERSION.structure
        if (current && e.resolverHash === d.resolverHash) {
          st.unchanged++ // idempotencia: misma evidencia, misma fila, ninguna escritura
          continue
        }
        // evidencia más débil que la persistida (p. ej. destino aún sin analizar): no la sustituye; la deja como `previous`
        const weaker = d.weak && e.valid && (e.status !== 'unverifiable' && (d.status === 'unverifiable' || (e.targetKey !== '' && d.targetKey === '')))
        if (weaker) {
          if (e.invalidReason !== 'previous') {
            mark.run(e.id)
            st.previous++
          } else st.unchanged++
          continue
        }
        upd.run(d.kind, d.target, d.resolved, d.line, ANALYZER_VERSION.structure, src.hash, '', d.status, d.symbol, d.alias, d.detail, d.form, d.typeOnly ? 1 : 0, d.targetKey, d.resolverHash, e.id)
        st.updated++
      }
      // lo que ya no tiene observada: se invalida solo si el origen está analizado y vigente (ausencia demostrada); si no, se conserva
      for (const e of have.values()) {
        if (seen.has(e.key) || !e.valid) continue
        if (o.sourceComplete) {
          kill.run('source-removed', e.id)
          st.invalidated++
        }
      }
      return st
    }
  }
}
export type RelationStore = ReturnType<typeof createRelationStore>
