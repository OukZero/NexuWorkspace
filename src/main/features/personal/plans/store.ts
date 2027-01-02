// Almacén de planes e historial (Hito 4). Tablas propias `pai_plan*`, creadas de forma idempotente (sin tocar la cadena de migraciones).
// No se guardan credenciales: la petición, el plan estructurado, rutas, resultados resumidos y, de los adjuntos que tú
// añadiste, el extracto que se usó como contexto (recortado y sin secretos). Se borra al rechazar el plan o la conversación.
import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { PersonalPlanBody, PersonalPlanEvent, PersonalPlanResult, PersonalPlanState } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import type { StoredAttachment } from './attachments'

export function ensurePlanSchema(conn: DatabaseSync): void {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS pai_plans (
      id TEXT PRIMARY KEY,
      conv_id TEXT NOT NULL,
      project_id INTEGER NOT NULL,
      request TEXT NOT NULL,
      provider TEXT NOT NULL,
      state TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      body TEXT NOT NULL DEFAULT '{}',
      hash TEXT NOT NULL DEFAULT '',
      approved_hash TEXT NOT NULL DEFAULT '',
      approved_at INTEGER NOT NULL DEFAULT 0,
      ack TEXT NOT NULL DEFAULT '[]',
      error TEXT NOT NULL DEFAULT '',
      result TEXT NOT NULL DEFAULT '',
      work TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pai_plans_conv ON pai_plans(conv_id, created_at);
    CREATE TABLE IF NOT EXISTS pai_plan_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS pai_plan_events_plan ON pai_plan_events(plan_id, id);
    CREATE TABLE IF NOT EXISTS pai_plan_attachments (
      plan_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      name TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '',
      size INTEGER NOT NULL DEFAULT 0,
      mime TEXT NOT NULL DEFAULT '',
      sha256 TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (plan_id, seq)
    );
  `)
}

/** Huella del contenido que el usuario aprueba: cambiar archivos, riesgo, proveedor, proyecto o comprobaciones la invalida. */
export function planHash(o: { projectId: number; provider: string; body: PersonalPlanBody }): string {
  const b = o.body
  const canon = {
    p: o.projectId, v: o.provider,
    f: b.files.map((f) => [f.path, f.action]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    c: [...b.checks].sort(), o: b.objective, ch: b.changes,
    ...(b.install ? { i: true } : {})
  }
  return createHash('sha256').update(JSON.stringify(canon)).digest('hex').slice(0, 32)
}

export interface PlanRow {
  id: string
  convId: string
  projectId: number
  request: string
  provider: 'claude' | 'copilot' | 'gemini'
  state: PersonalPlanState
  revision: number
  body: PersonalPlanBody
  hash: string
  approvedHash: string
  approvedAt: number
  ack: string[]
  error: string
  result: PersonalPlanResult | null
  work: { dir: string; branch: string; base: string; repo: string; baseSha: string; plain?: string } | null
  createdAt: number
  updatedAt: number
}
type R = Record<string, unknown>
const EMPTY_BODY: PersonalPlanBody = { objective: '', problem: '', files: [], components: [], dependencies: [], changes: [], risks: [], tests: [], criteria: [], checks: [], unknowns: [], warnings: [] }
const parse = <T>(s: unknown, d: T): T => {
  try {
    return s ? (JSON.parse(String(s)) as T) : d
  } catch {
    return d
  }
}
const toRow = (r: R): PlanRow => ({
  id: String(r.id), convId: String(r.conv_id), projectId: Number(r.project_id), request: String(r.request), provider: r.provider as PlanRow['provider'],
  state: r.state as PersonalPlanState, revision: Number(r.revision), body: { ...EMPTY_BODY, ...parse(r.body, EMPTY_BODY) }, hash: String(r.hash),
  approvedHash: String(r.approved_hash), approvedAt: Number(r.approved_at), ack: parse<string[]>(r.ack, []), error: String(r.error),
  result: parse<PersonalPlanResult | null>(r.result, null), work: parse<PlanRow['work']>(r.work, null), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at)
})
const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)

export function createPlanStore(conn: DatabaseSync, now: () => number = Date.now) {
  ensurePlanSchema(conn)
  const get = (id: string): PlanRow | null => {
    const r = conn.prepare('SELECT * FROM pai_plans WHERE id = ?').get(String(id)) as R | undefined
    return r ? toRow(r) : null
  }
  const event = (planId: string, kind: string, detail = ''): void =>
    void conn.prepare('INSERT INTO pai_plan_events (plan_id, at, kind, detail) VALUES (?,?,?,?)').run(planId, now(), kind, clip(redact(detail), 400))
  return {
    get,
    event,
    create(i: { convId: string; projectId: number; request: string; provider: PlanRow['provider'] }): PlanRow {
      const id = randomUUID()
      const t = now()
      conn.prepare("INSERT INTO pai_plans (id, conv_id, project_id, request, provider, state, created_at, updated_at) VALUES (?,?,?,?,?,'planning',?,?)").run(id, i.convId, i.projectId, clip(redact(i.request), 4000), i.provider, t, t)
      event(id, 'created', `proveedor=${i.provider}`)
      return get(id)!
    },
    list(convId?: string): PlanRow[] {
      const rows = (convId ? conn.prepare('SELECT * FROM pai_plans WHERE conv_id = ? ORDER BY created_at DESC LIMIT 100').all(convId) : conn.prepare('SELECT * FROM pai_plans ORDER BY created_at DESC LIMIT 100').all()) as R[]
      return rows.map(toRow)
    },
    events: (planId: string): PersonalPlanEvent[] =>
      (conn.prepare('SELECT id, at, kind, detail FROM pai_plan_events WHERE plan_id = ? ORDER BY id LIMIT 500').all(String(planId)) as R[]).map((r) => ({ id: Number(r.id), at: Number(r.at), kind: String(r.kind), detail: String(r.detail) })),
    /** Actualiza solo los campos dados. El estado se valida en el servicio, no aquí. */
    patch(id: string, p: Partial<Pick<PlanRow, 'state' | 'revision' | 'body' | 'hash' | 'approvedHash' | 'approvedAt' | 'ack' | 'error' | 'result' | 'work' | 'request'>>): PlanRow {
      const sets: string[] = ['updated_at = ?']
      const a: (string | number)[] = [now()]
      const put = (col: string, v: string | number): void => void (sets.push(`${col} = ?`), a.push(v))
      if (p.state !== undefined) put('state', p.state)
      if (p.revision !== undefined) put('revision', p.revision)
      if (p.body !== undefined) put('body', JSON.stringify(p.body))
      if (p.hash !== undefined) put('hash', p.hash)
      if (p.approvedHash !== undefined) put('approved_hash', p.approvedHash)
      if (p.approvedAt !== undefined) put('approved_at', p.approvedAt)
      if (p.ack !== undefined) put('ack', JSON.stringify(p.ack))
      if (p.error !== undefined) put('error', clip(redact(p.error), 400))
      if (p.result !== undefined) put('result', p.result ? JSON.stringify(p.result) : '')
      if (p.work !== undefined) put('work', p.work ? JSON.stringify(p.work) : '')
      if (p.request !== undefined) put('request', clip(redact(p.request), 4000))
      conn.prepare(`UPDATE pai_plans SET ${sets.join(', ')} WHERE id = ?`).run(...a, id)
      return get(id)!
    },
    /** Planes de la conversación que aún tienen una copia aislada sin aplicar ni descartar (impiden borrarla). */
    pendingWorktrees: (convId: string): number =>
      Number((conn.prepare("SELECT COUNT(*) AS n FROM pai_plans WHERE conv_id = ? AND work != ''").get(String(convId)) as R).n),
    addAttachments(planId: string, files: StoredAttachment[]): void {
      const put = conn.prepare('INSERT INTO pai_plan_attachments (plan_id, seq, name, source, size, mime, sha256, status, reason, content) VALUES (?,?,?,?,?,?,?,?,?,?)')
      files.forEach((f, k) => put.run(planId, k, clip(f.name, 200), f.source, f.size, f.mime, f.sha256, f.status, f.reason, f.content))
    },
    attachments: (planId: string): StoredAttachment[] =>
      (conn.prepare('SELECT name, source, size, mime, sha256, status, reason, content FROM pai_plan_attachments WHERE plan_id = ? ORDER BY seq').all(String(planId)) as unknown as StoredAttachment[]).map((r) => ({ ...r, size: Number(r.size) })),
    /** Un plan rechazado ya no se va a continuar: se olvida el contenido, queda qué se adjuntó. */
    forgetContent(planId: string): void {
      conn.prepare("UPDATE pai_plan_attachments SET content = '', source = '', status = 'no leído', reason = 'contenido eliminado: vuelve a adjuntarlo' WHERE plan_id = ?").run(String(planId))
    },
    /** Borra los planes (y su historial) de una conversación que se elimina. */
    removeByConv(convId: string): void {
      conn.prepare('DELETE FROM pai_plan_attachments WHERE plan_id IN (SELECT id FROM pai_plans WHERE conv_id = ?)').run(String(convId))
      conn.prepare('DELETE FROM pai_plan_events WHERE plan_id IN (SELECT id FROM pai_plans WHERE conv_id = ?)').run(String(convId))
      conn.prepare('DELETE FROM pai_plans WHERE conv_id = ?').run(String(convId))
    },
    /** Al arrancar: lo que quedó `executing/verifying/planning` sin proceso vivo se marca como interrumpido (nunca se reanuda solo). */
    recover(): number {
      const rows = conn.prepare("SELECT id FROM pai_plans WHERE state IN ('planning','executing','verifying')").all() as R[]
      for (const r of rows) {
        conn.prepare("UPDATE pai_plans SET state = 'failed', error = 'Interrumpido: la aplicación se cerró durante la ejecución.', updated_at = ? WHERE id = ?").run(now(), String(r.id))
        event(String(r.id), 'recovered', 'interrumpido')
      }
      return rows.length
    }
  }
}
export type PlanStore = ReturnType<typeof createPlanStore>
