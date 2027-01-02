import type { DatabaseSync } from 'node:sqlite'
import type {
  EpisodeFilter,
  EpisodeInput,
  EpisodeType,
  FactCategory,
  FactChange,
  FactFilter,
  FactInput,
  FactPatch,
  FactProvenance,
  FactResult,
  FactStatus,
  ObservationFilter,
  ObservationInput,
  PersonalEpisode,
  PersonalFact,
  PersonalObservation,
  PersonalSource,
  PersonalStatus
} from '../../../shared/types'
import { redact } from '../memory/redact'
import { LATEST_SCHEMA, schemaVersion } from './schema'

/**
 * Servicio de la memoria personal. Recibe la conexión (no abre nada) para poder probarlo con una base temporal.
 * Reglas de calidad:
 *  - solo lo dicho por el usuario (`user`) entra como confirmado; conversación, inferencia y estadística siempre «propuesto»;
 *  - nada confirmado se sobrescribe en silencio: un valor distinto devuelve `conflict` y hay que corregir o reemplazar a propósito;
 *  - cada cambio deja una fila en `pai_fact_history` (procedencia);
 *  - se rechaza el texto que parezca contener un secreto.
 */
const CATEGORIES: FactCategory[] = ['profile', 'procedural']
const SOURCES: PersonalSource[] = ['user', 'conversation', 'inference', 'statistic']
const EPISODE_TYPES: EpisodeType[] = ['decision', 'problem_solved', 'result', 'milestone', 'experience', 'session_summary']
const ACTIVE = "('proposed','confirmed')"
const DEFAULT_CONFIDENCE: Record<PersonalSource, number> = { user: 1, conversation: 0.6, inference: 0.4, statistic: 0.5 }
const MAX = { key: 120, value: 2000, title: 200, summary: 4000, sourceId: 300, metric: 120, description: 1000 }

interface FactRow {
  id: number
  category: FactCategory
  key: string
  value: string
  confidence: number
  status: FactStatus
  source_type: PersonalSource
  source_id: string
  superseded_by: number | null
  created_at: number
  updated_at: number
}

const toFact = (r: FactRow): PersonalFact => ({
  id: r.id,
  category: r.category,
  key: r.key,
  value: r.value,
  confidence: r.confidence,
  status: r.status,
  sourceType: r.source_type,
  sourceId: r.source_id,
  supersededBy: r.superseded_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at
})

function text(v: unknown, field: string, max: number, required = true): string {
  if (typeof v !== 'string') throw new Error(`«${field}» debe ser texto.`)
  const s = v.trim()
  if (required && !s) throw new Error(`«${field}» no puede estar vacío.`)
  if (s.length > max) throw new Error(`«${field}» es demasiado largo (máximo ${max} caracteres).`)
  // no guardamos credenciales: si la redacción cambia algo, había un secreto
  if (redact(s) !== s) throw new Error(`«${field}» parece contener una credencial o un secreto; no se guarda.`)
  return s
}
const oneOf = <T extends string>(v: unknown, list: T[], field: string): T => {
  if (typeof v !== 'string' || !list.includes(v as T)) throw new Error(`«${field}» no es válido.`)
  return v as T
}
function unit(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new Error(`«${field}» debe estar entre 0 y 1.`)
  return v
}
const id = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new Error('Identificador no válido.')
  return v
}
const normKey = (k: string): string => k.toLowerCase().replace(/\s+/g, ' ')
const lim = (v: number | undefined, def: number): number => Math.min(1000, Math.max(1, Math.floor(v ?? def) || def))

export function createPersonalService(conn: DatabaseSync, now: () => number = Date.now) {
  function tx<T>(fn: () => T): T {
    conn.exec('BEGIN IMMEDIATE')
    try {
      const r = fn()
      conn.exec('COMMIT')
      return r
    } catch (e) {
      conn.exec('ROLLBACK')
      throw e
    }
  }

  const row = (fid: number): FactRow | undefined => conn.prepare('SELECT * FROM pai_facts WHERE id = ?').get(fid) as FactRow | undefined
  const must = (fid: number): FactRow => {
    const r = row(id(fid))
    if (!r) throw new Error('No existe ese recuerdo.')
    return r
  }
  const active = (c: FactCategory, k: string): FactRow | undefined =>
    conn.prepare(`SELECT * FROM pai_facts WHERE category = ? AND key = ? AND status IN ${ACTIVE}`).get(c, k) as FactRow | undefined

  function log(fid: number, action: FactChange['action'], oldV: string | null, newV: string | null, oldS: FactStatus | null, newS: FactStatus | null, src: PersonalSource, srcId = ''): void {
    conn.prepare('INSERT INTO pai_fact_history (fact_id, at, action, old_value, new_value, old_status, new_status, source_type, source_id) VALUES (?,?,?,?,?,?,?,?,?)').run(fid, now(), action, oldV, newV, oldS, newS, src, srcId)
  }

  function parseFact(input: FactInput) {
    const category = oneOf(input?.category, CATEGORIES, 'categoría')
    const sourceType = oneOf(input?.sourceType, SOURCES, 'origen')
    return {
      category,
      sourceType,
      key: normKey(text(input.key, 'clave', MAX.key)),
      value: text(input.value, 'valor', MAX.value),
      confidence: input.confidence === undefined ? DEFAULT_CONFIDENCE[sourceType] : unit(input.confidence, 'confianza'),
      sourceId: text(input.sourceId ?? '', 'origen (id)', MAX.sourceId, false)
    }
  }

  function insertFact(p: ReturnType<typeof parseFact>): FactRow {
    const status: FactStatus = p.sourceType === 'user' ? 'confirmed' : 'proposed'
    const t = now()
    const r = conn.prepare('INSERT INTO pai_facts (category, key, value, confidence, status, source_type, source_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run(p.category, p.key, p.value, p.confidence, status, p.sourceType, p.sourceId, t, t)
    const fid = Number(r.lastInsertRowid)
    log(fid, 'create', null, p.value, null, status, p.sourceType, p.sourceId)
    return row(fid)!
  }

  const svc = {
    createFact(input: FactInput): FactResult {
      const p = parseFact(input)
      return tx(() => {
        const e = active(p.category, p.key)
        if (!e) return { fact: toFact(insertFact(p)), created: true, duplicate: false, conflict: false }
        if (e.value === p.value) {
          // el usuario repite algo que solo estaba propuesto: lo confirma
          if (e.status === 'proposed' && p.sourceType === 'user') {
            conn.prepare("UPDATE pai_facts SET status = 'confirmed', confidence = 1, updated_at = ? WHERE id = ?").run(now(), e.id)
            log(e.id, 'confirm', e.value, e.value, 'proposed', 'confirmed', 'user', p.sourceId)
          }
          return { fact: toFact(row(e.id)!), created: false, duplicate: true, conflict: false }
        }
        if (e.status === 'confirmed') return { fact: toFact(e), created: false, duplicate: false, conflict: true }
        // una propuesta corregida por el usuario (datos antiguos: updateFact ahora la confirma) tampoco la pisa nadie que no sea él
        if (e.source_type === 'user' && p.sourceType !== 'user') return { fact: toFact(e), created: false, duplicate: false, conflict: true }
        // propuesta con otro valor: se refresca (las propuestas son provisionales)
        const status: FactStatus = p.sourceType === 'user' ? 'confirmed' : 'proposed'
        conn.prepare('UPDATE pai_facts SET value = ?, confidence = ?, status = ?, source_type = ?, source_id = ?, updated_at = ? WHERE id = ?').run(p.value, p.confidence, status, p.sourceType, p.sourceId, now(), e.id)
        log(e.id, 'refresh', e.value, p.value, e.status, status, p.sourceType, p.sourceId)
        return { fact: toFact(row(e.id)!), created: false, duplicate: false, conflict: false }
      })
    },

    getFacts(f: FactFilter = {}): PersonalFact[] {
      const where: string[] = []
      const args: (string | number)[] = []
      if (f.category) where.push('category = ?'), args.push(oneOf(f.category, CATEGORIES, 'categoría'))
      if (f.status) where.push('status = ?'), args.push(oneOf(f.status, ['proposed', 'confirmed', 'outdated', 'superseded'] as FactStatus[], 'estado'))
      else if (!f.includeInactive) where.push(`status IN ${ACTIVE}`)
      const sql = `SELECT * FROM pai_facts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY updated_at DESC, id DESC LIMIT ?`
      return (conn.prepare(sql).all(...args, lim(f.limit, 200)) as unknown as FactRow[]).map(toFact)
    },

    /** Propuesto → confirmado. Solo debe llamarlo una acción explícita del usuario. */
    confirmFact(fid: number): PersonalFact {
      return tx(() => {
        const r = must(fid)
        if (r.status === 'confirmed') return toFact(r)
        if (r.status !== 'proposed') throw new Error('Solo se pueden confirmar recuerdos propuestos.')
        conn.prepare("UPDATE pai_facts SET status = 'confirmed', confidence = 1, updated_at = ? WHERE id = ?").run(now(), r.id)
        log(r.id, 'confirm', r.value, r.value, 'proposed', 'confirmed', 'user')
        return toFact(row(r.id)!)
      })
    },

    /** Corrección del usuario: el valor pasa a ser suyo (origen `user`), el anterior queda en el historial. */
    updateFact(fid: number, patch: FactPatch): PersonalFact {
      return tx(() => {
        const r = must(fid)
        if (r.status !== 'proposed' && r.status !== 'confirmed') throw new Error('Solo se corrigen recuerdos vigentes; reemplaza el obsoleto por uno nuevo.')
        const value = patch?.value === undefined ? r.value : text(patch.value, 'valor', MAX.value)
        const confidence = patch?.confidence === undefined ? r.confidence : unit(patch.confidence, 'confianza')
        if (value === r.value && confidence === r.confidence) return toFact(r)
        const changed = value !== r.value
        // corregir el valor de una propuesta es una decisión del usuario: queda confirmada y por tanto protegida (una inferencia posterior da conflicto)
        const status: FactStatus = changed ? 'confirmed' : r.status
        const conf = changed && patch?.confidence === undefined ? 1 : confidence
        conn.prepare('UPDATE pai_facts SET value = ?, confidence = ?, status = ?, source_type = ?, source_id = ?, updated_at = ? WHERE id = ?').run(value, conf, status, changed ? 'user' : r.source_type, changed ? '' : r.source_id, now(), r.id)
        log(r.id, 'update', r.value, value, r.status, status, 'user')
        return toFact(row(r.id)!)
      })
    },

    invalidateFact(fid: number): PersonalFact {
      return tx(() => {
        const r = must(fid)
        if (r.status === 'outdated') return toFact(r)
        if (r.status === 'superseded') throw new Error('Ese recuerdo ya fue reemplazado.')
        conn.prepare("UPDATE pai_facts SET status = 'outdated', updated_at = ? WHERE id = ?").run(now(), r.id)
        log(r.id, 'invalidate', r.value, r.value, r.status, 'outdated', 'user')
        return toFact(row(r.id)!)
      })
    },

    /** El recuerdo anterior pasa a «reemplazado» (enlazado al nuevo) y se crea el nuevo en una sola transacción. */
    replaceFact(fid: number, input: FactInput): PersonalFact {
      const p = parseFact(input)
      return tx(() => {
        const old = must(fid)
        if (old.status === 'superseded') throw new Error('Ese recuerdo ya fue reemplazado.')
        // un recuerdo confirmado solo lo reemplaza el usuario; una inferencia, como mucho, propone sobre uno no confirmado
        if (old.status === 'confirmed' && p.sourceType !== 'user') throw new Error('Solo el usuario puede reemplazar un recuerdo confirmado.')
        conn.prepare("UPDATE pai_facts SET status = 'superseded', updated_at = ? WHERE id = ?").run(now(), old.id)
        const clash = active(p.category, p.key)
        if (clash) throw new Error('Ya hay otro recuerdo vigente con esa categoría y clave.') // revierte todo
        const created = insertFact(p)
        conn.prepare('UPDATE pai_facts SET superseded_by = ? WHERE id = ?').run(created.id, old.id)
        log(old.id, 'superseded', old.value, created.value, old.status, 'superseded', p.sourceType, String(created.id))
        log(created.id, 'replace', old.value, created.value, old.status, created.status, p.sourceType, String(old.id))
        return toFact(row(created.id)!)
      })
    },

    deleteFact(fid: number): true {
      tx(() => {
        const r = must(fid)
        conn.prepare('DELETE FROM pai_fact_history WHERE fact_id = ?').run(r.id)
        conn.prepare('UPDATE pai_facts SET superseded_by = NULL WHERE superseded_by = ?').run(r.id)
        conn.prepare('DELETE FROM pai_facts WHERE id = ?').run(r.id)
      })
      return true
    },

    getProvenance(fid: number): FactProvenance {
      const r = must(fid)
      const h = conn.prepare('SELECT * FROM pai_fact_history WHERE fact_id = ? ORDER BY at, id').all(r.id) as unknown as Record<string, unknown>[]
      const history = h.map((x) => ({
        id: x.id as number,
        factId: x.fact_id as number,
        at: x.at as number,
        action: x.action as FactChange['action'],
        oldValue: x.old_value as string | null,
        newValue: x.new_value as string | null,
        oldStatus: x.old_status as FactStatus | null,
        newStatus: x.new_status as FactStatus | null,
        sourceType: x.source_type as PersonalSource,
        sourceId: x.source_id as string
      }))
      return { fact: toFact(r), history }
    },

    createEpisode(input: EpisodeInput): PersonalEpisode {
      const type = oneOf(input?.type, EPISODE_TYPES, 'tipo')
      const sourceType = oneOf(input?.sourceType, SOURCES, 'origen')
      const title = text(input.title, 'título', MAX.title)
      const summary = text(input.summary, 'resumen', MAX.summary)
      const sourceId = text(input.sourceId ?? '', 'origen (id)', MAX.sourceId, false)
      const occurredAt = input.occurredAt === undefined ? now() : input.occurredAt
      if (!Number.isFinite(occurredAt) || occurredAt < 0) throw new Error('Fecha no válida.')
      return tx(() => {
        // mismo origen y tipo = mismo episodio: no se duplica
        if (sourceId) {
          const e = conn.prepare('SELECT * FROM pai_episodes WHERE source_type = ? AND source_id = ? AND type = ?').get(sourceType, sourceId, type) as Record<string, unknown> | undefined
          if (e) return toEpisode(e)
        }
        const r = conn.prepare('INSERT INTO pai_episodes (type, title, summary, source_type, source_id, occurred_at, created_at) VALUES (?,?,?,?,?,?,?)').run(type, title, summary, sourceType, sourceId, occurredAt, now())
        return toEpisode(conn.prepare('SELECT * FROM pai_episodes WHERE id = ?').get(Number(r.lastInsertRowid)) as Record<string, unknown>)
      })
    },

    getEpisodes(f: EpisodeFilter = {}): PersonalEpisode[] {
      const where: string[] = []
      const args: (string | number)[] = []
      if (f.type) where.push('type = ?'), args.push(oneOf(f.type, EPISODE_TYPES, 'tipo'))
      if (f.since !== undefined) where.push('occurred_at >= ?'), args.push(Number(f.since) || 0)
      const sql = `SELECT * FROM pai_episodes ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY occurred_at DESC, id DESC LIMIT ?`
      return (conn.prepare(sql).all(...args, lim(f.limit, 100)) as Record<string, unknown>[]).map(toEpisode)
    },

    deleteEpisode(eid: number): true {
      conn.prepare('DELETE FROM pai_episodes WHERE id = ?').run(id(eid))
      return true
    },

    /** Solo almacenamiento: el análisis que genera observaciones llegará en otra fase. */
    // `confidence` de una observación manual es una valoración de quien la crea; en las derivadas (motor F3.1) es la suficiencia de la muestra.
    createObservation(input: ObservationInput): PersonalObservation {
      const metric = text(input?.metric, 'métrica', MAX.metric)
      const description = text(input.description, 'descripción', MAX.description)
      const n = input.sampleSize
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) throw new Error('«muestra» debe ser un entero ≥ 0.')
      const confidence = unit(input.confidence, 'confianza')
      const { periodStart: a, periodEnd: b } = input
      if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < a) throw new Error('El periodo no es válido (inicio ≤ fin).')
      const r = conn.prepare('INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at) VALUES (?,?,?,?,?,?,?)').run(metric, description, n, confidence, a, b, now())
      return toObservation(conn.prepare('SELECT * FROM pai_observations WHERE id = ?').get(Number(r.lastInsertRowid)) as Record<string, unknown>)
    },

    getObservations(f: ObservationFilter = {}): PersonalObservation[] {
      // las invalidadas nunca llegan al contexto del chat; las derivadas (motor estadístico, F3.1) tampoco: tienen su propia consulta
      const where = [...(f.metric ? ['metric = ?'] : []), ...(f.includeInactive === true ? [] : ["validity = 'active'"]), ...(f.includeDerived === true ? [] : ["provenance = 'manual'"])]
      const sql = `SELECT * FROM pai_observations ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY period_end DESC, id DESC LIMIT ?`
      const args = f.metric ? [f.metric, lim(f.limit, 100)] : [lim(f.limit, 100)]
      return (conn.prepare(sql).all(...args) as Record<string, unknown>[]).map(toObservation)
    },

    status(): Omit<PersonalStatus, 'lastBackup'> {
      const facts: Record<FactStatus, number> = { proposed: 0, confirmed: 0, outdated: 0, superseded: 0 }
      for (const r of conn.prepare('SELECT status, COUNT(*) AS n FROM pai_facts GROUP BY status').all() as { status: FactStatus; n: number }[]) facts[r.status] = r.n
      const n = (t: string): number => (conn.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
      return { schemaVersion: schemaVersion(conn) || LATEST_SCHEMA, facts, episodes: n('pai_episodes'), observations: n('pai_observations') }
    }
  }
  return svc
}

const toEpisode = (r: Record<string, unknown>): PersonalEpisode => ({
  id: r.id as number,
  type: r.type as EpisodeType,
  title: r.title as string,
  summary: r.summary as string,
  sourceType: r.source_type as PersonalSource,
  sourceId: r.source_id as string,
  occurredAt: r.occurred_at as number,
  createdAt: r.created_at as number
})
const toObservation = (r: Record<string, unknown>): PersonalObservation => ({
  id: r.id as number,
  metric: r.metric as string,
  description: r.description as string,
  sampleSize: r.sample_size as number,
  confidence: r.confidence as number,
  periodStart: r.period_start as number,
  periodEnd: r.period_end as number,
  createdAt: r.created_at as number
})

export type PersonalService = ReturnType<typeof createPersonalService>
