// Cerebro central (Hito 8): conocimiento de trabajo, relaciones tipadas e historial en `memoria.db` (migración v12).
// Las entidades que ya viven en otro sitio (tareas, proyectos, hechos, entradas de proyecto…) no se copian: se referencian como `tipo:id`.
import type { DatabaseSync } from 'node:sqlite'
import type { BrainAction, BrainFilter, BrainItem, BrainItemKind, BrainLink, BrainLinkType, BrainOrigin, BrainProvenance, BrainStatus } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { topicSimilarity } from '../context/project/learning'
import { claimOf } from './quality'

export interface Draft {
  kind: BrainItemKind
  title: string
  text: string
  /** Proyecto normalizado ('' = global). */
  project: string
  repoId?: number
  taskId?: string
  convId?: string
  origin: BrainOrigin
  confidence: number
  evidence: Record<string, unknown>
  terms: string[]
  /** Identidad estable: lo rechazado no vuelve y lo pendiente se actualiza. */
  dedupe: string
}
export interface LinkDraft {
  type: BrainLinkType
  src: string
  dst: string
  provenance: BrainProvenance
  evidence: string
  confidence: number
}

export const LINK_TYPES: BrainLinkType[] = ['belongs_to', 'derived_from', 'used_in', 'resolves', 'supersedes', 'contradicts', 'implemented_in', 'verified_by', 'reusable_in', 'affects', 'recommends', 'adopted_in']
const SAME_TOPIC = 0.45
const MAX_LIST = 200

type Row = Record<string, unknown>
const json = <T>(s: unknown, d: T): T => {
  try {
    return JSON.parse(String(s)) as T
  } catch {
    return d
  }
}
const toItem = (r: Row): BrainItem => ({
  id: Number(r.id), kind: r.kind as BrainItemKind, title: String(r.title), text: String(r.text), project: String(r.project), repoId: Number(r.repo_id),
  taskId: String(r.task_id), convId: String(r.conv_id), origin: r.origin as BrainOrigin, status: r.status as BrainStatus, confidence: Number(r.confidence),
  evidence: json<Record<string, unknown>>(r.evidence, {}), terms: json<string[]>(r.terms, []), supersedes: Number(r.supersedes),
  createdAt: Number(r.created_at), updatedAt: Number(r.updated_at)
})
const toLink = (r: Row): BrainLink => ({
  id: Number(r.id), type: r.type as BrainLinkType, src: String(r.src), dst: String(r.dst), provenance: r.provenance as BrainProvenance,
  evidence: String(r.evidence), confidence: Number(r.confidence), status: r.status as BrainLink['status'], createdAt: Number(r.created_at), updatedAt: Number(r.updated_at)
})
const safe = (s: string): boolean => redact(s) === s

export function createBrainStore(conn: DatabaseSync, now: () => number = Date.now) {
  const tx = <T>(fn: () => T): T => {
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
  const hist = (id: number, action: string, oldText: string, newText: string, oldStatus: string, newStatus: string): void =>
    void conn.prepare('INSERT INTO pai_knowledge_history (knowledge_id, at, action, old_text, new_text, old_status, new_status) VALUES (?,?,?,?,?,?,?)').run(id, now(), action, oldText, newText, oldStatus, newStatus)

  const s = {
    get(id: number): BrainItem | null {
      const r = conn.prepare('SELECT * FROM pai_knowledge WHERE id = ?').get(id) as Row | undefined
      return r ? toItem(r) : null
    },
    list(f: BrainFilter = {}): BrainItem[] {
      const w: string[] = []
      const a: (string | number)[] = []
      if (f.status) w.push('status = ?'), a.push(f.status)
      if (f.kind) w.push('kind = ?'), a.push(f.kind)
      if (f.kinds?.length) w.push(`kind IN (${f.kinds.map(() => '?').join(',')})`), a.push(...f.kinds)
      if (f.project !== undefined) w.push('project = ?'), a.push(f.project)
      const limit = Math.min(MAX_LIST, Math.max(1, Math.floor(f.limit ?? MAX_LIST) || MAX_LIST))
      return (conn.prepare(`SELECT * FROM pai_knowledge ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY updated_at DESC, id DESC LIMIT ?`).all(...a, limit) as Row[]).map(toItem)
    },
    history: (id: number): { at: number; action: string; oldText: string; newText: string; oldStatus: string; newStatus: string }[] =>
      (conn.prepare('SELECT * FROM pai_knowledge_history WHERE knowledge_id = ? ORDER BY id DESC LIMIT 100').all(id) as Row[]).map((r) => ({ at: Number(r.at), action: String(r.action), oldText: String(r.old_text), newText: String(r.new_text), oldStatus: String(r.old_status), newStatus: String(r.new_status) })),

    /** Confirmado vigente del mismo proyecto que habla del mismo tema y dice otra cosa. */
    conflictOf(item: BrainItem): BrainItem | null {
      if (item.kind === 'recommendation' || item.kind === 'vulnerability') return null
      for (const other of s.list({ status: 'confirmed', project: item.project })) {
        // se compara la afirmación, no el envoltorio que nombra la tarea
        if (other.id === item.id || other.kind !== item.kind || claimOf(other) === claimOf(item)) continue
        if (topicSimilarity(claimOf(other), claimOf(item)) >= SAME_TOPIC) return other
      }
      return null
    },

    /**
     * Pone lo derivado al día con sus fuentes. Lo pendiente se actualiza; lo que dejó de sostenerse pasa a «obsoleto»;
     * lo confirmado o rechazado por el usuario no se toca nunca. `kinds` limita qué se gestiona en esta pasada.
     */
    sync(drafts: Draft[], kinds: BrainItemKind[]): { added: number; obsoleted: number } {
      return tx(() => {
        let added = 0
        let obsoleted = 0
        const want = new Map(drafts.filter((d) => safe(`${d.title} ${d.text} ${JSON.stringify(d.evidence)}`)).map((d) => [d.dedupe, d]))
        const marks = kinds.map(() => '?').join(',')
        for (const r of conn.prepare(`SELECT * FROM pai_knowledge WHERE kind IN (${marks})`).all(...kinds) as Row[]) {
          const cur = toItem(r)
          // lo extraído bajo demanda no sale de esta pasada: que no aparezca no significa que su fuente se haya ido
          // lo importado de otra instalación tampoco tiene aquí una fuente que lo sostenga o lo retire
          if (/^(ai|kx):/.test(String(r.dedupe))) continue
          const d = want.get(String(r.dedupe))
          want.delete(String(r.dedupe))
          if (cur.status === 'pending') {
            if (!d) {
              conn.prepare("UPDATE pai_knowledge SET status = 'obsolete', updated_at = ? WHERE id = ?").run(now(), cur.id)
              hist(cur.id, 'source-gone', cur.text, cur.text, 'pending', 'obsolete')
              obsoleted++
            } else if (d.text !== cur.text) {
              conn.prepare('UPDATE pai_knowledge SET title = ?, text = ?, confidence = ?, evidence = ?, terms = ?, updated_at = ? WHERE id = ?').run(d.title, d.text, d.confidence, JSON.stringify(d.evidence), JSON.stringify(d.terms), now(), cur.id)
              hist(cur.id, 'refresh', cur.text, d.text, 'pending', 'pending')
            }
          } else if (cur.status === 'obsolete' && d && r.dedupe === d.dedupe && s.history(cur.id)[0]?.action === 'source-gone') {
            conn.prepare("UPDATE pai_knowledge SET status = 'pending', text = ?, updated_at = ? WHERE id = ?").run(d.text, now(), cur.id)
            hist(cur.id, 'source-back', cur.text, d.text, 'obsolete', 'pending')
          }
        }
        for (const d of want.values()) {
          if (s.insert(d)) added++
        }
        return { added, obsoleted }
      })
    },

    /** Alta de una propuesta (pendiente). Lo ya conocido, también lo rechazado, no vuelve a entrar. */
    propose(drafts: Draft[]): number {
      return tx(() => drafts.filter((d) => safe(`${d.title} ${d.text} ${JSON.stringify(d.evidence)}`) && s.insert(d)).length)
    },
    insert(d: Draft): boolean {
          const t = now()
          const res = conn
            .prepare('INSERT OR IGNORE INTO pai_knowledge (kind, title, text, project, repo_id, task_id, conv_id, origin, status, confidence, evidence, terms, dedupe, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,\'pending\',?,?,?,?,?,?)')
            .run(d.kind, d.title, d.text, d.project, d.repoId ?? 0, d.taskId ?? '', d.convId ?? '', d.origin, d.confidence, JSON.stringify(d.evidence), JSON.stringify(d.terms), d.dedupe, t, t)
          if (!res.changes) return false
          const id = Number(res.lastInsertRowid)
          hist(id, 'propose', '', d.text, '', 'pending')
          const item = s.get(id)!
          if (d.project) s.link({ type: 'belongs_to', src: `knowledge:${id}`, dst: `project:${d.project}`, provenance: 'derived', evidence: 'proyecto registrado en la fuente', confidence: 1 })
          if (d.taskId) s.link({ type: 'derived_from', src: `knowledge:${id}`, dst: `task:${d.taskId}`, provenance: 'derived', evidence: 'sale de la tarea', confidence: 1 })
          if (d.convId) s.link({ type: 'derived_from', src: `knowledge:${id}`, dst: `conv:${d.convId}`, provenance: 'derived', evidence: 'sale de la conversación', confidence: 1 })
          const old = s.conflictOf(item)
          if (old) s.link({ type: 'contradicts', src: `knowledge:${id}`, dst: `knowledge:${old.id}`, provenance: 'inferred', evidence: 'mismo tema y texto distinto', confidence: 0.5 })
          return true
    },
    /** Lo pendiente que ya no aplica (p. ej. la versión vulnerable dejó de usarse). */
    obsoletePending(match: (i: BrainItem) => boolean, action: string): number {
      return tx(() => {
        const gone = (conn.prepare("SELECT * FROM pai_knowledge WHERE status = 'pending'").all() as Row[]).map(toItem).filter(match)
        for (const i of gone) {
          conn.prepare("UPDATE pai_knowledge SET status = 'obsolete', updated_at = ? WHERE id = ?").run(now(), i.id)
          hist(i.id, action, i.text, i.text, 'pending', 'obsolete')
        }
        return gone.length
      })
    },

    /** Única vía para confirmar: una acción explícita del usuario. */
    resolve(id: number, action: BrainAction, o: { text?: string; resolution?: 'replace' | 'keep-both'; reason?: string } = {}): BrainItem {
      return tx(() => {
        const cur = s.get(id)
        if (!cur) throw new Error('No existe ese conocimiento.')
        const text = o.text?.trim() || cur.text
        if (!safe(text) || (o.reason && !safe(o.reason))) throw new Error('El texto parece contener una credencial; no se guarda.')
        const set = (status: BrainStatus, extra: { text?: string; project?: string; origin?: BrainOrigin; supersedes?: number; evidence?: Record<string, unknown> } = {}): void => {
          conn
            .prepare('UPDATE pai_knowledge SET status = ?, text = ?, project = ?, origin = ?, supersedes = ?, evidence = ?, updated_at = ? WHERE id = ?')
            .run(status, extra.text ?? cur.text, extra.project ?? cur.project, extra.origin ?? cur.origin, extra.supersedes ?? cur.supersedes, JSON.stringify(extra.evidence ?? cur.evidence), now(), id)
          hist(id, action, cur.text, extra.text ?? cur.text, cur.status, status)
        }
        const decided = { ...cur.evidence, ...(o.reason ? { userReason: o.reason.slice(0, 300) } : {}), decidedAt: now() }
        if (action === 'reject') {
          if (cur.status !== 'pending') throw new Error('Solo se rechaza lo que está pendiente.')
          set('rejected', { evidence: decided })
        } else if (action === 'obsolete') {
          if (cur.status !== 'confirmed') throw new Error('Solo se marca como obsoleto lo confirmado.')
          set('obsolete', { evidence: decided })
        } else if (action === 'confirm') {
          if (cur.status !== 'pending' && cur.status !== 'confirmed') throw new Error('Ese conocimiento ya no está vigente.')
          const old = cur.status === 'pending' ? s.conflictOf({ ...cur, text }) : null
          if (old && !o.resolution) throw new Error('Contradice algo ya confirmado: elige reemplazarlo o conservar ambos.')
          set('confirmed', { text, origin: 'user', supersedes: old && o.resolution === 'replace' ? old.id : cur.supersedes, evidence: decided })
          if (old && o.resolution === 'replace') {
            conn.prepare("UPDATE pai_knowledge SET status = 'obsolete', updated_at = ? WHERE id = ?").run(now(), old.id)
            hist(old.id, 'superseded', old.text, old.text, 'confirmed', 'obsolete')
            s.link({ type: 'supersedes', src: `knowledge:${id}`, dst: `knowledge:${old.id}`, provenance: 'user-confirmed', evidence: 'reemplazo elegido por el usuario', confidence: 1 })
          }
          // confirmar el aprendizaje de una tarea es lo que permite decir que la resuelve
          if (cur.kind === 'solution' && cur.taskId) s.link({ type: 'resolves', src: `knowledge:${id}`, dst: `task:${cur.taskId}`, provenance: 'user-confirmed', evidence: 'solución confirmada por el usuario', confidence: 1 })
          s.link({ type: cur.kind === 'recommendation' || cur.kind === 'vulnerability' ? 'adopted_in' : 'belongs_to', src: `knowledge:${id}`, dst: cur.project ? `project:${cur.project}` : 'user:me', provenance: 'user-confirmed', evidence: 'confirmado por el usuario', confidence: 1 })
        } else if (action === 'global') {
          if (cur.kind === 'recommendation' || cur.kind === 'vulnerability') throw new Error('Una recomendación se decide por proyecto.')
          if (cur.status !== 'confirmed') throw new Error('Confírmalo antes de convertirlo en regla general.')
          set('confirmed', { text, project: '', evidence: { ...decided, fromProject: cur.project } })
          s.link({ type: 'belongs_to', src: `knowledge:${id}`, dst: 'user:me', provenance: 'user-confirmed', evidence: 'regla general elegida por el usuario', confidence: 1 })
        } else throw new Error('La acción no es válida.')
        return s.get(id)!
      })
    },

    /** Relación idempotente: la confirmación del usuario nunca se degrada a algo derivado o inferido. */
    link(l: LinkDraft): void {
      if (!LINK_TYPES.includes(l.type) || !l.src || !l.dst || !safe(l.evidence)) return
      const t = now()
      conn
        .prepare(
          `INSERT INTO pai_links (type, src, dst, provenance, evidence, confidence, status, created_at, updated_at) VALUES (?,?,?,?,?,?,'active',?,?)
           ON CONFLICT(type, src, dst) DO UPDATE SET evidence = excluded.evidence, confidence = excluded.confidence, status = 'active', updated_at = excluded.updated_at,
             provenance = CASE WHEN pai_links.provenance = 'user-confirmed' THEN pai_links.provenance ELSE excluded.provenance END`
        )
        .run(l.type, l.src, l.dst, l.provenance, l.evidence.slice(0, 300), l.confidence, t, t)
    },
    linkMany(links: LinkDraft[]): void {
      tx(() => links.forEach((l) => s.link(l)))
    },
    /** Sustituye las relaciones que la app deriva de un tipo: las que ya no se sostienen quedan «outdated». */
    syncLinks(type: BrainLinkType, links: LinkDraft[]): void {
      tx(() => {
        conn.prepare("UPDATE pai_links SET status = 'outdated', updated_at = ? WHERE type = ? AND status = 'active' AND provenance IN ('verified-code','inferred','external-source')").run(now(), type)
        for (const l of links) s.link(l)
      })
    },
    linksOf(ref: string, limit = 50): BrainLink[] {
      return (conn.prepare("SELECT * FROM pai_links WHERE (src = ? OR dst = ?) AND status = 'active' ORDER BY updated_at DESC LIMIT ?").all(ref, ref, Math.min(200, limit)) as Row[]).map(toLink)
    },

    /** Comprobaciones posteriores que contradicen algo: se relacionan, sin cambiar lo guardado. */
    syncQuestioned(links: LinkDraft[]): void {
      tx(() => {
        conn.prepare("UPDATE pai_links SET status = 'outdated', updated_at = ? WHERE type = 'contradicts' AND provenance = 'derived' AND status = 'active' AND dst LIKE 'conv:%'").run(now())
        for (const l of links) s.link(l)
      })
    },

    /**
     * Conocimiento de otra instalación: entra SIEMPRE pendiente (allí se confirmó, aquí no). Repetir la importación no duplica,
     * lo que ya exista con la misma afirmación no se toca y lo que contradiga algo confirmado queda enlazado, sin reemplazarlo.
     */
    importItems(drafts: (Draft & { history?: { at: number; action: string; newText: string }[]; status?: 'rejected' | 'obsolete' })[]): { added: number; duplicates: number; conflicts: number; ids: (number | 0)[] } {
      return tx(() => {
        let added = 0
        let duplicates = 0
        let conflicts = 0
        const known = (conn.prepare('SELECT * FROM pai_knowledge').all() as Row[]).map(toItem)
        const ids = drafts.map((d) => {
          const same = known.find((k) => k.kind === d.kind && k.project === d.project && claimOf(k) === claimOf(d))
          if (same) return duplicates++, same.id
          if (!safe(`${d.title} ${d.text} ${JSON.stringify(d.evidence)}`) || !s.insert(d)) return duplicates++, 0
          const id = Number((conn.prepare('SELECT id FROM pai_knowledge WHERE dedupe = ?').get(d.dedupe) as Row).id)
          for (const h of d.history ?? []) if (safe(h.newText)) conn.prepare('INSERT INTO pai_knowledge_history (knowledge_id, at, action, old_text, new_text, old_status, new_status) VALUES (?,?,?,?,?,?,?)').run(id, h.at, `origen: ${h.action}`, '', h.newText, '', '')
          added++
          if (d.status) conn.prepare('UPDATE pai_knowledge SET status = ? WHERE id = ?').run(d.status, id)
          if (s.linksOf(`knowledge:${id}`).some((l) => l.type === 'contradicts')) conflicts++
          return id
        })
        return { added, duplicates, conflicts, ids }
      })
    },

    /** Exclusiones: lo derivado de lo excluido se elimina (conocimiento, historial y relaciones). */
    purge(match: (i: BrainItem) => boolean, projects: string[]): number {
      return tx(() => {
        const gone = (conn.prepare('SELECT * FROM pai_knowledge').all() as Row[]).map(toItem).filter(match)
        for (const i of gone) {
          conn.prepare('DELETE FROM pai_knowledge WHERE id = ?').run(i.id)
          conn.prepare('DELETE FROM pai_knowledge_history WHERE knowledge_id = ?').run(i.id)
          conn.prepare('DELETE FROM pai_links WHERE src = ? OR dst = ?').run(`knowledge:${i.id}`, `knowledge:${i.id}`)
        }
        for (const p of projects) conn.prepare('DELETE FROM pai_links WHERE src = ? OR dst = ?').run(`project:${p}`, `project:${p}`)
        return gone.length
      })
    }
  }
  return s
}

export type BrainStore = ReturnType<typeof createBrainStore>
