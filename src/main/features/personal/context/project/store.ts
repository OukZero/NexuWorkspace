// Persistencia del conocimiento de proyecto aprendido y del proyecto activo (tablas `pai_pk_*`, esquema v11).
// Solo SQL: la autorización de lectura la hace quien llama con el registro de repos. Nada de lo que hay aquí sale sin pasar por esa puerta.
import type { DatabaseSync } from 'node:sqlite'
import { type Candidate, type CandidateKind, type Scope, topicSimilarity, topicTokens } from './learning'

export interface Proposal {
  id: number
  scope: Scope
  projectId: number
  kind: CandidateKind
  text: string
  origin: 'user' | 'inference'
  confidence: number
  status: 'pending' | 'confirmed' | 'rejected'
  /** Entrada vigente con la que choca (0 = sin conflicto). */
  conflictWith: number
  sourceConv: string
  createdAt: number
  resolvedAt: number
}
export interface Entry {
  id: number
  projectId: number
  kind: CandidateKind
  text: string
  status: 'active' | 'superseded'
  proposalId: number
  createdAt: number
  updatedAt: number
}
export interface HistoryRow {
  id: number
  entryId: number
  proposalId: number
  projectId: number
  action: string
  oldText: string
  newText: string
  at: number
}

type Row = Record<string, string | number>
const toProposal = (r: Row): Proposal => ({
  id: Number(r.id), scope: r.scope as Scope, projectId: Number(r.project_id), kind: r.kind as CandidateKind, text: String(r.text),
  origin: r.origin as 'user' | 'inference', confidence: Number(r.confidence), status: r.status as Proposal['status'],
  conflictWith: Number(r.conflict_with), sourceConv: String(r.source_conv), createdAt: Number(r.created_at), resolvedAt: Number(r.resolved_at)
})
const toEntry = (r: Row): Entry => ({
  id: Number(r.id), projectId: Number(r.project_id), kind: r.kind as CandidateKind, text: String(r.text), status: r.status as Entry['status'],
  proposalId: Number(r.proposal_id), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at)
})
const toHistory = (r: Row): HistoryRow => ({
  id: Number(r.id), entryId: Number(r.entry_id), proposalId: Number(r.proposal_id), projectId: Number(r.project_id), action: String(r.action),
  oldText: String(r.old_text), newText: String(r.new_text), at: Number(r.at)
})

/** Máximo de propuestas pendientes por ámbito (evita que un hilo largo llene la bandeja). */
export const MAX_PENDING = 30
/** Dos textos del mismo proyecto «hablan de lo mismo» a partir de esta similitud de tema. */
export const SAME_TOPIC = 0.5

/** `nested`: el llamador ya abrió la transacción (portabilidad adopta en una sola), así que aquí no se abre otra. */
export function createPkStore(conn: DatabaseSync, now: () => number = Date.now, nested = false) {
  const tx = <T>(fn: () => T): T => {
    if (nested) return fn()
    conn.exec('BEGIN IMMEDIATE')
    try {
      const r = fn()
      conn.exec('COMMIT')
      return r
    } catch (e) {
      try {
        conn.exec('ROLLBACK')
      } catch {
        /* ya cerrada */
      }
      throw e
    }
  }
  const hist = (entryId: number, proposalId: number, projectId: number, action: string, oldText: string, newText: string): void =>
    void conn.prepare('INSERT INTO pai_pk_history (entry_id, proposal_id, project_id, action, old_text, new_text, at) VALUES (?,?,?,?,?,?,?)').run(entryId, proposalId, projectId, action, oldText, newText, now())

  const s = {
    // ── proyecto activo por ámbito (`conv:<id>` o `chat`) ──
    setActive(scope: string, projectId: number | null): void {
      if (projectId == null) conn.prepare('DELETE FROM pai_pk_active WHERE scope = ?').run(scope)
      else conn.prepare('INSERT INTO pai_pk_active (scope, project_id, updated_at) VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET project_id = excluded.project_id, updated_at = excluded.updated_at').run(scope, projectId, now())
    },
    getActive: (scope: string): number | null => {
      const r = conn.prepare('SELECT project_id FROM pai_pk_active WHERE scope = ?').get(scope) as { project_id: number } | undefined
      return r ? r.project_id : null
    },

    // ── entradas vigentes (conocimiento confirmado) ──
    entries(projectId: number, includeSuperseded = false): Entry[] {
      return (conn.prepare(`SELECT * FROM pai_pk_entries WHERE project_id = ? ${includeSuperseded ? '' : "AND status = 'active'"} ORDER BY updated_at DESC, id DESC LIMIT 200`).all(projectId) as Row[]).map(toEntry)
    },
    history(projectId: number, entryId?: number): HistoryRow[] {
      const rows = entryId
        ? conn.prepare('SELECT * FROM pai_pk_history WHERE project_id = ? AND entry_id = ? ORDER BY id DESC LIMIT 200').all(projectId, entryId)
        : conn.prepare('SELECT * FROM pai_pk_history WHERE project_id = ? ORDER BY id DESC LIMIT 200').all(projectId)
      return (rows as Row[]).map(toHistory)
    },
    /** Entrada vigente del mismo proyecto que habla del mismo tema y dice otra cosa: es el conflicto a resolver. */
    findConflict(projectId: number, text: string): Entry | null {
      for (const e of s.entries(projectId)) {
        if (e.text === text) continue
        if (topicSimilarity(e.text, text) >= SAME_TOPIC) return e
      }
      return null
    },
    /** Mismo contenido ya conocido (vigente) en ese proyecto. */
    known(projectId: number, dedupe: string): boolean {
      return s.entries(projectId).some((e) => topicSimilarity(e.text, dedupe) >= 0.85)
    },

    // ── propuestas ──
    proposals(f: { status?: Proposal['status']; projectId?: number; scope?: Scope } = {}): Proposal[] {
      const w: string[] = []
      const a: (string | number)[] = []
      if (f.status) w.push('status = ?'), a.push(f.status)
      if (f.projectId != null) w.push('project_id = ?'), a.push(f.projectId)
      if (f.scope) w.push('scope = ?'), a.push(f.scope)
      return (conn.prepare(`SELECT * FROM pai_pk_proposals ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT 200`).all(...a) as Row[]).map(toProposal)
    },
    proposal(id: number): Proposal | null {
      const r = conn.prepare('SELECT * FROM pai_pk_proposals WHERE id = ?').get(id) as Row | undefined
      return r ? toProposal(r) : null
    },
    /**
     * Crea una propuesta pendiente de un candidato. No crea nada si: ya existe la misma (aunque se rechazara: lo rechazado no se vuelve a
     * proponer), el proyecto ya lo sabe, o la bandeja está llena. Devuelve la propuesta nueva o null.
     */
    propose(c: Candidate, projectId: number, convId: string): Proposal | null {
      const pid = c.scope === 'project' ? projectId : 0
      return tx(() => {
        if (conn.prepare('SELECT 1 FROM pai_pk_proposals WHERE scope = ? AND project_id = ? AND dedupe = ?').get(c.scope, pid, c.dedupe)) return null
        if (c.scope === 'project' && s.known(pid, c.text)) return null
        const pending = Number((conn.prepare("SELECT COUNT(*) AS n FROM pai_pk_proposals WHERE status = 'pending' AND scope = ? AND project_id = ?").get(c.scope, pid) as { n: number }).n)
        if (pending >= MAX_PENDING) return null
        const conflict = c.scope === 'project' ? s.findConflict(pid, c.text) : null
        const r = conn
          .prepare('INSERT INTO pai_pk_proposals (scope, project_id, kind, text, dedupe, origin, confidence, conflict_with, source_conv, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(c.scope, pid, c.kind, c.text, c.dedupe, c.origin, c.confidence, conflict?.id ?? 0, convId, now())
        const id = Number(r.lastInsertRowid)
        hist(conflict?.id ?? 0, id, pid, 'propose', conflict?.text ?? '', c.text)
        return s.proposal(id)
      })
    },
    /** Propuestas derivadas de la actividad: lo pendiente sigue a los datos; lo confirmado o rechazado no se toca. */
    syncActivity(patterns: { dedupe: string; text: string; confidence: number }[]): void {
      tx(() => {
        const rows = conn.prepare("SELECT id, dedupe, status FROM pai_pk_proposals WHERE scope = 'personal' AND project_id = 0 AND kind = 'activity-pattern'").all() as { id: number; dedupe: string; status: string }[]
        const want = new Map(patterns.map((p) => [p.dedupe, p]))
        for (const r of rows) {
          const p = want.get(r.dedupe)
          if (r.status === 'pending') {
            if (p) conn.prepare('UPDATE pai_pk_proposals SET text = ?, confidence = ? WHERE id = ?').run(p.text, p.confidence, r.id)
            else conn.prepare('DELETE FROM pai_pk_proposals WHERE id = ?').run(r.id) // ya no hay evidencia
          }
          want.delete(r.dedupe)
        }
        for (const p of want.values())
          conn.prepare("INSERT OR IGNORE INTO pai_pk_proposals (scope, project_id, kind, text, dedupe, origin, confidence, conflict_with, source_conv, created_at) VALUES ('personal',0,'activity-pattern',?,?,'inference',?,0,'activity',?)").run(p.text, p.dedupe, p.confidence, now())
      })
    },
    /** Si la conversación de la que salió una propuesta pendiente ya no existe, la propuesta tampoco. */
    dropOrphans(alive: Set<string>): number {
      const rows = conn.prepare("SELECT id, source_conv FROM pai_pk_proposals WHERE status = 'pending' AND source_conv NOT IN ('', 'activity')").all() as { id: number; source_conv: string }[]
      const gone = rows.filter((r) => !alive.has(r.source_conv))
      for (const r of gone) conn.prepare('DELETE FROM pai_pk_proposals WHERE id = ?').run(r.id)
      return gone.length
    },
    reject(id: number): Proposal {
      return tx(() => {
        const p = s.proposal(id)
        if (!p) throw new Error('Propuesta no encontrada.')
        if (p.status !== 'pending') throw new Error('La propuesta ya está resuelta.')
        conn.prepare("UPDATE pai_pk_proposals SET status = 'rejected', resolved_at = ? WHERE id = ?").run(now(), id)
        hist(0, id, p.projectId, 'reject', p.text, '')
        return s.proposal(id)!
      })
    },
    /**
     * Confirma una propuesta de PROYECTO como entrada. Con conflicto exige una resolución explícita del usuario:
     * `replace` (la entrada anterior queda «superseded» con su historial) o `keep-both`. Sin ella no se toca nada.
     */
    confirmProject(id: number, text: string | undefined, resolution?: 'replace' | 'keep-both'): { proposal: Proposal; entry: Entry } {
      return tx(() => {
        const p = s.proposal(id)
        if (!p || p.scope !== 'project') throw new Error('Propuesta de proyecto no encontrada.')
        if (p.status !== 'pending') throw new Error('La propuesta ya está resuelta.')
        const final = (text ?? p.text).trim()
        if (!final) throw new Error('El texto no puede estar vacío.')
        const old = p.conflictWith ? s.entries(p.projectId).find((e) => e.id === p.conflictWith) : undefined
        if (old && !resolution) throw new Error('Choca con conocimiento confirmado: elige reemplazarlo o conservar ambos.')
        const t = now()
        const r = conn
          .prepare('INSERT INTO pai_pk_entries (project_id, kind, text, topic, proposal_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?)')
          .run(p.projectId, p.kind, final, topicTokens(final).slice(0, 8).join(' '), id, t, t)
        const eid = Number(r.lastInsertRowid)
        if (old && resolution === 'replace') {
          conn.prepare("UPDATE pai_pk_entries SET status = 'superseded', updated_at = ? WHERE id = ?").run(t, old.id)
          hist(old.id, id, p.projectId, 'supersede', old.text, final)
        }
        conn.prepare("UPDATE pai_pk_proposals SET status = 'confirmed', resolved_at = ? WHERE id = ?").run(t, id)
        hist(eid, id, p.projectId, text !== undefined && text.trim() !== p.text ? 'confirm-modified' : 'confirm', '', final)
        return { proposal: s.proposal(id)!, entry: toEntry(conn.prepare('SELECT * FROM pai_pk_entries WHERE id = ?').get(eid) as Row) }
      })
    },
    /** Marca como confirmada una propuesta personal (el hecho lo crea quien llama en la memoria personal, con la confirmación del usuario). */
    markPersonalConfirmed(id: number, text: string): Proposal {
      return tx(() => {
        const p = s.proposal(id)
        if (!p || p.scope !== 'personal') throw new Error('Propuesta personal no encontrada.')
        if (p.status !== 'pending') throw new Error('La propuesta ya está resuelta.')
        conn.prepare("UPDATE pai_pk_proposals SET status = 'confirmed', resolved_at = ? WHERE id = ?").run(now(), id)
        hist(0, id, 0, 'confirm-personal', '', text)
        return s.proposal(id)!
      })
    },
    /** Retira una entrada confirmada (decisión del usuario); queda en el historial. */
    retract(entryId: number): void {
      tx(() => {
        const e = conn.prepare('SELECT * FROM pai_pk_entries WHERE id = ?').get(entryId) as Row | undefined
        if (!e || e.status !== 'active') throw new Error('Entrada no encontrada.')
        conn.prepare("UPDATE pai_pk_entries SET status = 'superseded', updated_at = ? WHERE id = ?").run(now(), entryId)
        hist(entryId, 0, Number(e.project_id), 'retract', String(e.text), '')
      })
    },

    // ── resúmenes acumulados ──
    getSummary(projectId: number, kind: string): { content: string; evidenceHash: string; confidence: number; analyzedAt: number; createdAt: number } | null {
      const r = conn.prepare('SELECT * FROM pai_pk_summaries WHERE project_id = ? AND kind = ?').get(projectId, kind) as Row | undefined
      return r ? { content: String(r.content), evidenceHash: String(r.evidence_hash), confidence: Number(r.confidence), analyzedAt: Number(r.analyzed_at), createdAt: Number(r.created_at) } : null
    },
    putSummary(projectId: number, kind: string, content: string, evidenceHash: string, confidence: number, analyzedAt: number): void {
      conn.prepare('INSERT INTO pai_pk_summaries (project_id, kind, content, evidence_hash, confidence, analyzed_at, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(project_id, kind) DO UPDATE SET content = excluded.content, evidence_hash = excluded.evidence_hash, confidence = excluded.confidence, analyzed_at = excluded.analyzed_at, created_at = excluded.created_at').run(projectId, kind, content, evidenceHash, confidence, analyzedAt, now())
    },
    dropSummaries(projectId: number): void {
      conn.prepare('DELETE FROM pai_pk_summaries WHERE project_id = ?').run(projectId)
    },
    /** Resúmenes de proyectos que ya no existen o cuyo repo ya no está servible. */
    summaryProjects: (): number[] => (conn.prepare('SELECT DISTINCT project_id FROM pai_pk_summaries').all() as { project_id: number }[]).map((r) => r.project_id),
    /** Borra TODO lo de un proyecto que ya no existe en `pai_projects`. */
    dropProject(projectId: number): void {
      tx(() => {
        for (const t of ['pai_pk_summaries', 'pai_pk_entries', 'pai_pk_history']) conn.prepare(`DELETE FROM ${t} WHERE project_id = ?`).run(projectId)
        conn.prepare("DELETE FROM pai_pk_proposals WHERE scope = 'project' AND project_id = ?").run(projectId)
        conn.prepare('DELETE FROM pai_pk_active WHERE project_id = ?').run(projectId)
      })
    },
    projectIds: (): number[] =>
      (conn.prepare('SELECT project_id AS p FROM pai_pk_entries UNION SELECT project_id FROM pai_pk_summaries UNION SELECT project_id FROM pai_pk_proposals WHERE scope = \'project\' UNION SELECT project_id FROM pai_pk_active').all() as { p: number }[]).map((r) => r.p),
    projectExists: (id: number): boolean => !!conn.prepare('SELECT 1 FROM pai_projects WHERE id = ?').get(id)
  }
  return s
}
export type PkStore = ReturnType<typeof createPkStore>
