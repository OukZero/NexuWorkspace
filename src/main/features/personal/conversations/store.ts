import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  PersonalAutonomy,
  PersonalConvAccess,
  PersonalConvEvent,
  PersonalConvFilter,
  PersonalConvInput,
  PersonalConvMessage,
  PersonalConvPatch,
  PersonalConversation
} from '../../../../shared/types'
import { redact } from '../../memory/redact'

/**
 * Conversaciones personales (F3.2): entidad propia en `memoria.db`, sin tarea y con historial independiente.
 * Una conversación nunca lee mensajes de otra; solo comparte la memoria personal (que filtra el Context Engine).
 * Este módulo solo persiste y valida formas: quién puede tocar qué carpeta lo decide la capa de permisos en main.
 */
const AUTONOMY: PersonalAutonomy[] = ['analysis', 'proposal', 'supervised']
const ACCESS: PersonalConvAccess[] = ['read', 'write']
export const DEFAULT_TITLE = 'Nueva conversación'
/** Modo y plan de un mensaje (columna meta, ya existente). Lo ilegible se ignora. */
function parseMeta(meta: string): Pick<PersonalConvMessage, 'mode' | 'planId'> {
  try {
    const m = JSON.parse(meta || '{}') as { mode?: unknown; planId?: unknown }
    return { ...(m.mode === 'ask' || m.mode === 'edit' || m.mode === 'plan' ? { mode: m.mode } : {}), ...(typeof m.planId === 'string' ? { planId: m.planId } : {}) }
  } catch {
    return {}
  }
}

const MAX = { title: 120, goal: 1000, provider: 40, model: 80, message: 100_000, event: 300, meta: 2000, projects: 50 }
const KIND = /^[a-z][a-z0-9_.]{0,39}$/

interface ConvRow {
  id: string
  title: string
  goal: string
  state: 'active' | 'archived'
  autonomy: PersonalAutonomy
  provider: string
  model: string
  created_at: number
  last_activity_at: number
}

const clean = (v: unknown, max: number, what: string): string => {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') throw new Error(`${what} no es válido.`)
  const s = v.replace(/\s+/g, ' ').trim()
  if (s.length > max) throw new Error(`${what} es demasiado largo (máx. ${max}).`)
  return s
}

export function createConversationStore(conn: DatabaseSync, now: () => number = Date.now, newId: () => string = randomUUID) {
  const tx = <T>(fn: () => T): T => {
    conn.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      conn.exec('COMMIT')
      return out
    } catch (e) {
      try {
        conn.exec('ROLLBACK')
      } catch {
        /* ya revertida */
      }
      throw e
    }
  }

  const projectsOf = (id: string) =>
    (conn.prepare('SELECT project_id, access FROM pai_conv_projects WHERE conv_id = ? ORDER BY project_id').all(id) as { project_id: number; access: PersonalConvAccess }[]).map((p) => ({
      projectId: p.project_id,
      access: p.access
    }))

  const toConv = (r: ConvRow): PersonalConversation => ({
    id: r.id,
    title: r.title,
    goal: r.goal,
    state: r.state,
    autonomy: r.autonomy,
    provider: r.provider,
    model: r.model,
    createdAt: r.created_at,
    lastActivityAt: r.last_activity_at,
    messageCount: (conn.prepare('SELECT COUNT(*) AS n FROM pai_conv_messages WHERE conv_id = ?').get(r.id) as { n: number }).n,
    projects: projectsOf(r.id)
  })

  const row = (id: string): ConvRow | undefined => conn.prepare('SELECT * FROM pai_conversations WHERE id = ?').get(String(id)) as ConvRow | undefined
  const must = (id: string): ConvRow => {
    const r = row(id)
    if (!r) throw new Error('La conversación no existe.')
    return r
  }

  /** Valida y normaliza la lista de proyectos: deben existir en el registro, sin repetidos y con acceso conocido. */
  const checkProjects = (list: unknown): { projectId: number; access: PersonalConvAccess }[] => {
    if (!Array.isArray(list)) throw new Error('Los proyectos no son válidos.')
    if (list.length > MAX.projects) throw new Error('Demasiados proyectos en una conversación.')
    const seen = new Map<number, PersonalConvAccess>()
    for (const p of list) {
      const projectId = Number((p as { projectId?: unknown })?.projectId)
      const access = (p as { access?: unknown })?.access as PersonalConvAccess
      if (!Number.isInteger(projectId) || !ACCESS.includes(access)) throw new Error('Un proyecto de la conversación no es válido.')
      if (!conn.prepare('SELECT 1 FROM pai_projects WHERE id = ?').get(projectId)) throw new Error('Un proyecto de la conversación no está registrado.')
      seen.set(projectId, access)
    }
    return [...seen].map(([projectId, access]) => ({ projectId, access }))
  }

  const writeProjects = (id: string, list: { projectId: number; access: PersonalConvAccess }[]): void => {
    conn.prepare('DELETE FROM pai_conv_projects WHERE conv_id = ?').run(id)
    const ins = conn.prepare('INSERT INTO pai_conv_projects (conv_id, project_id, access) VALUES (?, ?, ?)')
    for (const p of list) ins.run(id, p.projectId, p.access)
  }

  const fields = (input: PersonalConvInput | PersonalConvPatch) => {
    const out: Partial<Pick<ConvRow, 'title' | 'goal' | 'autonomy' | 'provider' | 'model'>> = {}
    if (input.title !== undefined) out.title = clean(input.title, MAX.title, 'El título') || DEFAULT_TITLE
    if (input.goal !== undefined) out.goal = clean(input.goal, MAX.goal, 'El objetivo')
    if (input.provider !== undefined) out.provider = clean(input.provider, MAX.provider, 'El proveedor')
    if (input.model !== undefined) out.model = clean(input.model, MAX.model, 'El modelo')
    if (input.autonomy !== undefined) {
      if (!AUTONOMY.includes(input.autonomy)) throw new Error('El nivel de autonomía no es válido.')
      out.autonomy = input.autonomy
    }
    return out
  }

  return {
    create(input: PersonalConvInput = {}): PersonalConversation {
      const f = fields(input)
      const projects = input.projects === undefined ? [] : checkProjects(input.projects)
      const id = newId()
      const t = now()
      tx(() => {
        conn
          .prepare('INSERT INTO pai_conversations (id, title, goal, state, autonomy, provider, model, session_id, created_at, last_activity_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, f.title ?? DEFAULT_TITLE, f.goal ?? '', 'active', f.autonomy ?? 'analysis', f.provider ?? '', f.model ?? '', '', t, t)
        writeProjects(id, projects)
      })
      return toConv(must(id))
    },

    get(id: string): PersonalConversation | null {
      const r = row(id)
      return r ? toConv(r) : null
    },

    list(filter: PersonalConvFilter = {}): PersonalConversation[] {
      const where: string[] = []
      const args: (string | number)[] = []
      if (filter.state) {
        if (filter.state !== 'active' && filter.state !== 'archived') throw new Error('El estado no es válido.')
        where.push('state = ?')
        args.push(filter.state)
      }
      const q = clean(filter.search, 100, 'La búsqueda')
      if (q) {
        // % y _ del usuario se escapan: la búsqueda es literal
        const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
        where.push("(title LIKE ? ESCAPE '\\' OR goal LIKE ? ESCAPE '\\')")
        args.push(like, like)
      }
      const limit = Math.min(Math.max(Math.trunc(Number(filter.limit)) || 200, 1), 500)
      const rows = conn.prepare(`SELECT * FROM pai_conversations ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY last_activity_at DESC, created_at DESC LIMIT ${limit}`).all(...args) as unknown as ConvRow[]
      return rows.map(toConv)
    },

    update(id: string, patch: PersonalConvPatch): PersonalConversation {
      must(id)
      const f = fields(patch)
      const projects = patch.projects === undefined ? null : checkProjects(patch.projects)
      if (patch.state !== undefined && patch.state !== 'active' && patch.state !== 'archived') throw new Error('El estado no es válido.')
      tx(() => {
        const sets = Object.entries(f)
        if (patch.state !== undefined) sets.push(['state', patch.state])
        if (sets.length) conn.prepare(`UPDATE pai_conversations SET ${sets.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...sets.map(([, v]) => v as string), id)
        if (projects) writeProjects(id, projects)
      })
      return toConv(must(id))
    },

    /** Borra la conversación y todo lo suyo en una transacción (no hay claves foráneas que lo hagan solas). */
    remove(id: string): void {
      must(id)
      tx(() => {
        for (const t of ['pai_conv_messages', 'pai_conv_events', 'pai_conv_projects']) conn.prepare(`DELETE FROM ${t} WHERE conv_id = ?`).run(id)
        conn.prepare('DELETE FROM pai_conversations WHERE id = ?').run(id)
      })
    },

    addMessage(convId: string, role: 'user' | 'assistant' | 'system', text: string, meta = ''): PersonalConvMessage {
      must(convId)
      if (!['user', 'assistant', 'system'].includes(role)) throw new Error('El rol no es válido.')
      if (typeof text !== 'string' || !text.trim()) throw new Error('El mensaje está vacío.')
      if (text.length > MAX.message) throw new Error('El mensaje es demasiado largo.')
      if (typeof meta !== 'string' || meta.length > MAX.meta) throw new Error('Los metadatos no son válidos.')
      const t = now()
      const id = tx(() => {
        const r = conn.prepare('INSERT INTO pai_conv_messages (conv_id, role, text, ts, meta) VALUES (?, ?, ?, ?, ?)').run(convId, role, text, t, meta)
        conn.prepare('UPDATE pai_conversations SET last_activity_at = ? WHERE id = ?').run(t, convId)
        return Number(r.lastInsertRowid)
      })
      return { id, convId, role, text, ts: t, ...parseMeta(meta) }
    },

    /** Mensajes de UNA conversación, del más antiguo al más reciente. `beforeId` pagina hacia atrás. */
    messages(convId: string, opts: { limit?: number; beforeId?: number } = {}): PersonalConvMessage[] {
      must(convId)
      const limit = Math.min(Math.max(Math.trunc(Number(opts.limit)) || 200, 1), 1000)
      const before = Number.isInteger(opts.beforeId) ? (opts.beforeId as number) : Number.MAX_SAFE_INTEGER
      const rows = conn.prepare('SELECT id, conv_id, role, text, ts, meta FROM pai_conv_messages WHERE conv_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(convId, before, limit) as {
        id: number
        conv_id: string
        role: PersonalConvMessage['role']
        text: string
        ts: number
        meta: string
      }[]
      return rows.reverse().map((m) => ({ id: m.id, convId: m.conv_id, role: m.role, text: m.text, ts: m.ts, ...parseMeta(m.meta) }))
    },

    getSession(convId: string): string {
      must(convId)
      return (conn.prepare('SELECT session_id FROM pai_conversations WHERE id = ?').get(convId) as { session_id: string }).session_id
    },

    setSession(convId: string, sessionId: string): void {
      must(convId)
      conn.prepare('UPDATE pai_conversations SET session_id = ? WHERE id = ?').run(clean(sessionId, 200, 'La sesión'), convId)
    },

    /** Registro de actividad: el detalle se redacta (sin credenciales) y se acota; jamás lleva datos de tareas. */
    logEvent(convId: string, kind: string, detail = ''): PersonalConvEvent {
      must(convId)
      if (!KIND.test(kind)) throw new Error('El tipo de evento no es válido.')
      const d = redact(clean(detail, 5000, 'El detalle')).slice(0, MAX.event)
      const t = now()
      const r = conn.prepare('INSERT INTO pai_conv_events (conv_id, ts, kind, detail) VALUES (?, ?, ?, ?)').run(convId, t, kind, d)
      return { id: Number(r.lastInsertRowid), convId, ts: t, kind, detail: d }
    },

    events(convId: string, limit = 100): PersonalConvEvent[] {
      must(convId)
      const n = Math.min(Math.max(Math.trunc(Number(limit)) || 100, 1), 500)
      return (conn.prepare('SELECT id, conv_id, ts, kind, detail FROM pai_conv_events WHERE conv_id = ? ORDER BY id DESC LIMIT ?').all(convId, n) as { id: number; conv_id: string; ts: number; kind: string; detail: string }[])
        .reverse()
        .map((e) => ({ id: e.id, convId: e.conv_id, ts: e.ts, kind: e.kind, detail: e.detail }))
    }
  }
}

export type ConversationStore = ReturnType<typeof createConversationStore>
