// Inteligencia de proyecto integrada con el motor de contexto (Hito 2). Une: proyecto activo → intención → resumen acumulado (con
// invalidación) → selección con presupuesto → bloque con procedencia; y el aprendizaje supervisado de lo que el usuario escribe.
// Toda lectura pasa por `pi.check` (el mismo portón que las consultas de PI): revocación, purga pendiente y exclusiones cortan al instante.
// Nunca lanza hacia el chat: `context()` devuelve un resultado vacío ante cualquier fallo.
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { PersonalContextUse, PersonalFact, FactInput, PersonalPkEntry, PersonalPkHistory, PersonalPkInspect, PersonalPkOverview, PersonalPkProposal } from '../../../../../shared/types'
import { analysisUsable } from '../../projects/repos'
import { type ArchSummary, type KnowledgePort, buildSummary } from './architecture'
import { type Intent, type IntentResult, classifyIntent } from './intent'
import { type Candidate, detectCandidates } from './learning'
import { type RepoRef, type Resolution, resolveProject } from './resolver'
import { selectContext } from './selector'
import { type PkStore, type Proposal, createPkStore } from './store'

type Gate = { ok: true; auth: { projectId: number; name: string; root: string; excludedRel: string[] } } | { ok: false; reason: string }
export interface PkDeps {
  conn: DatabaseSync
  /** Portón de autorización de repos (`createRepoRegistry(conn).check`). */
  pi: { check(projectId: number): Gate }
  knowledge: KnowledgePort
  /** Memoria personal: solo para volcar a ella una preferencia PERSONAL que el usuario confirmó. */
  facts?: { createFact(input: FactInput): { fact: PersonalFact } }
  now?: () => number
}
export interface ContextInput {
  message: string
  /** Ámbito de la selección explícita: `conv:<id>` o `chat`. */
  scope?: string
  /** Proyectos de la conversación personal (limita los candidatos a ellos). */
  convProjectIds?: number[]
  cwd?: string
  taskProject?: string
  /** Presupuesto en tokens estimados. */
  maxTokens?: number
}
export interface ProjectContext {
  text: string
  used: PersonalContextUse[]
  estimatedTokens: number
  project: { id: number; name: string; by: Resolution['by']; reason: string } | null
  intent: Intent
  /** Pasada de resumen: `hit` = reutilizado, `rebuilt` = recalculado, `none` = no se usó. */
  summary: 'hit' | 'rebuilt' | 'none'
  freshness: 'current' | 'stale' | 'none'
  timings: { resolveMs: number; summaryMs: number; selectMs: number; totalMs: number }
  stats: { queries: number; retrieved: number; selected: number; dropped: number; graphEdges: number }
  /** Motivo de que no haya contexto (diagnóstico, sin contenido). */
  reason: string
}

const EMPTY = (reason: string, over: Partial<ProjectContext> = {}): ProjectContext => ({
  text: '', used: [], estimatedTokens: 0, project: null, intent: 'none', summary: 'none', freshness: 'none',
  timings: { resolveMs: 0, summaryMs: 0, selectMs: 0, totalMs: 0 }, stats: { queries: 0, retrieved: 0, selected: 0, dropped: 0, graphEdges: 0 }, reason, ...over
})
const SUMMARY_KIND = 'architecture'
/** Subir al cambiar el formato o las reglas del resumen: invalida todos los guardados. */
const SUMMARY_VERSION = 1

export function createProjectIntelligence(d: PkDeps) {
  const { conn } = d
  const now = d.now ?? Date.now
  const store: PkStore = createPkStore(conn, now)
  /** Consultas memoizadas por proyecto + huella de evidencia: al cambiar la huella (o revocarse) se descartan. */
  const memos = new Map<number, { hash: string; m: Map<string, unknown> }>()
  const memoFor = (pid: number, hash: string) => {
    let e = memos.get(pid)
    if (!e || e.hash !== hash) memos.set(pid, (e = { hash, m: new Map() }))
    return <T>(key: string, fn: () => T): T => {
      if (e!.m.has(key)) return e!.m.get(key) as T
      const v = fn()
      if (e!.m.size >= 80) e!.m.clear()
      e!.m.set(key, v)
      return v
    }
  }

  /** Repos servibles AHORA: registrados, sin purga pendiente y que pasan el portón (permiso, ruta, guardia). */
  function eligible(): { ref: RepoRef; excludedRel: string[] }[] {
    const rows = conn.prepare("SELECT project_id FROM pai_pi_repos WHERE purge_pending = 0 AND state <> 'no_access'").all() as { project_id: number }[]
    const out: { ref: RepoRef; excludedRel: string[] }[] = []
    for (const r of rows) {
      const g = d.pi.check(r.project_id)
      if (g.ok) out.push({ ref: { projectId: g.auth.projectId, name: g.auth.name, root: g.auth.root }, excludedRel: g.auth.excludedRel })
    }
    return out
  }

  /** Huella de la evidencia: cambia si cambia el análisis, el catálogo, las exclusiones o las reglas del resumen. */
  function evidenceHash(pid: number, excludedRel: string[]): { hash: string; analyzedAt: number; state: string } | null {
    const r = conn.prepare('SELECT state, analyzer_version, files_indexed, last_analysis_at FROM pai_pi_repos WHERE project_id = ?').get(pid) as
      | { state: string; analyzer_version: number; files_indexed: number; last_analysis_at: number }
      | undefined
    if (!r) return null
    const items = Number((conn.prepare('SELECT COUNT(*) AS n FROM pai_pi_items WHERE project_id = ? AND valid = 1').get(pid) as { n: number }).n)
    const rels = Number((conn.prepare('SELECT COUNT(*) AS n FROM pai_pi_relations WHERE project_id = ? AND valid = 1').get(pid) as { n: number }).n)
    const raw = [SUMMARY_VERSION, r.analyzer_version, r.files_indexed, r.last_analysis_at, items, rels, [...excludedRel].sort().join('|')].join(':')
    return { hash: createHash('sha1').update(raw).digest('hex').slice(0, 16), analyzedAt: r.last_analysis_at, state: r.state }
  }

  /** Resumen acumulado: se reutiliza solo si la huella coincide; si no, se recalcula y se guarda. */
  function summary(pid: number, excludedRel: string[]): { s: ArchSummary; freshness: 'current' | 'stale'; analyzedAt: number; hash: string; how: 'hit' | 'rebuilt' } | null {
    const ev = evidenceHash(pid, excludedRel)
    // sin análisis completo (explorando, error, pendiente…) no hay base fiable: no se usa nada y no se presenta nada como vigente
    if (!ev || !analysisUsable(ev.state, ev.analyzedAt)) return null
    const freshness = ev.state === 'updated' ? 'current' : 'stale'
    const hit = store.getSummary(pid, SUMMARY_KIND)
    if (hit && hit.evidenceHash === ev.hash) {
      try {
        return { s: JSON.parse(hit.content) as ArchSummary, freshness, analyzedAt: ev.analyzedAt, hash: ev.hash, how: 'hit' }
      } catch {
        /* guardado corrupto: se recalcula */
      }
    }
    const s = buildSummary(d.knowledge, pid)
    store.putSummary(pid, SUMMARY_KIND, JSON.stringify(s), ev.hash, s.coverage.truncated ? 0.7 : 1, ev.analyzedAt)
    return { s, freshness, analyzedAt: ev.analyzedAt, hash: ev.hash, how: 'rebuilt' }
  }

  const api = {
    store,

    /** Proyecto activo del mensaje según las reglas del Hito 2 (sin elegir nunca por su cuenta ante la duda). */
    resolve(i: ContextInput): Resolution & { excludedRel: string[] } {
      const el = eligible()
      const explicitId = i.scope ? store.getActive(i.scope) : null
      const r = resolveProject({ repos: el.map((e) => e.ref), explicitId, convProjectIds: i.convProjectIds, cwd: i.cwd, taskProject: i.taskProject, message: i.message })
      return { ...r, excludedRel: el.find((e) => e.ref.projectId === r.projectId)?.excludedRel ?? [] }
    },

    /** Contexto de proyecto para un mensaje. Nunca lanza. */
    context(i: ContextInput): ProjectContext {
      const t0 = performance.now()
      try {
        const intent: IntentResult = classifyIntent(i.message)
        const r = api.resolve(i)
        const t1 = performance.now()
        if (r.projectId == null) return EMPTY(r.reason, { intent: intent.intent, timings: { resolveMs: t1 - t0, summaryMs: 0, selectMs: 0, totalMs: t1 - t0 } })
        const project = { id: r.projectId, name: r.name, by: r.by, reason: r.reason }
        // con intención sin fuentes (personal/none) solo se informa del proyecto activo: nada se recupera
        if (!intent.sources.length) return EMPTY('sin-recuperacion-extra', { project, intent: intent.intent, timings: { resolveMs: t1 - t0, summaryMs: 0, selectMs: 0, totalMs: t1 - t0 } })
        const sm = summary(r.projectId, r.excludedRel)
        const t2 = performance.now()
        const entries = store.entries(r.projectId)
        if (!sm && !entries.length) return EMPTY('analisis-no-disponible', { project, intent: intent.intent, timings: { resolveMs: t1 - t0, summaryMs: t2 - t1, selectMs: 0, totalMs: t2 - t0 } })
        const empty: ArchSummary = { version: 1, coverage: { files: 0, filesSeen: 0, relationsSeen: 0, truncated: false }, facts: [] }
        const sel = selectContext({
          projectId: r.projectId, projectName: r.name, message: i.message, intent, k: sm ? d.knowledge : NO_K, summary: sm?.s ?? empty,
          freshness: sm?.freshness ?? 'current', analyzedAt: sm?.analyzedAt ?? 0, entries, maxTokens: i.maxTokens, memo: sm ? memoFor(r.projectId, sm.hash) : undefined
        })
        const t3 = performance.now()
        return {
          text: sel.text, used: sel.used, estimatedTokens: sel.estimatedTokens, project, intent: intent.intent, summary: sm?.how ?? 'none',
          freshness: sm?.freshness ?? 'none', timings: { resolveMs: t1 - t0, summaryMs: t2 - t1, selectMs: t3 - t2, totalMs: t3 - t0 }, stats: sel.stats, reason: sel.text ? '' : 'nada-relevante'
        }
      } catch (e) {
        // la denegación del portón (revocación en pleno turno) llega aquí: se sigue sin contexto de proyecto
        console.error('[personal] conocimiento de proyecto no disponible:', (e as Error).message)
        return EMPTY('error')
      }
    },

    /** Inspección sin efectos: qué proyecto se elegiría y qué se recuperaría (procedencia, no contenido). No aprende ni escribe. */
    inspect(i: ContextInput): PersonalPkInspect {
      const c = api.context(i)
      return {
        enabled: true,
        project: c.project ? { id: c.project.id, name: c.project.name, by: c.project.by, intent: c.intent, summary: c.summary, freshness: c.freshness, ms: Math.round(c.timings.totalMs * 10) / 10 } : null,
        reason: c.reason, used: c.used, estimatedTokens: c.estimatedTokens, stats: c.stats, timings: c.timings
      }
    },

    /**
     * Hito 3: conocimiento acumulado de un proyecto para la interfaz. Reutiliza el resumen cacheado por huella (no hay otra capa de consultas)
     * y reautoriza en cada llamada. Un análisis parcial, obsoleto o con error se declara como tal; nunca se devuelve como vigente.
     */
    overview(projectId: number): PersonalPkOverview {
      const base: PersonalPkOverview = { projectId, name: '', status: 'unavailable', reason: '', analyzedAt: 0, coverage: { files: 0, relationsSeen: 0, truncated: false }, facts: [], summary: 'none' }
      const g = d.pi.check(projectId)
      if (!g.ok) return { ...base, reason: 'El proyecto no está disponible para consultas (acceso retirado, revocado o con purga pendiente).' }
      const ev = evidenceHash(projectId, g.auth.excludedRel)
      const head = { ...base, name: g.auth.name }
      if (!ev) return { ...head, status: 'not-analyzed', reason: 'El proyecto no está preparado para análisis.' }
      if (ev.state === 'pending') return { ...head, status: 'not-analyzed', reason: 'Todavía no se ha explorado: no hay nada analizado.' }
      if (ev.state === 'indexing' || ev.state === 'cancelled' || !ev.analyzedAt) return { ...head, status: 'partial', reason: ev.state === 'indexing' ? 'La exploración sigue en curso: el conocimiento puede estar incompleto.' : 'El análisis no llegó a terminar: no hay un resumen fiable.' }
      if (ev.state === 'error') return { ...head, status: 'error', reason: 'El último análisis terminó con error: no se muestra un resumen.' }
      try {
        const sm = summary(projectId, g.auth.excludedRel)
        if (!sm) return { ...head, status: 'partial', reason: 'No hay un análisis utilizable.' }
        return {
          ...head, status: sm.freshness === 'current' ? 'available' : 'stale', analyzedAt: sm.analyzedAt, summary: sm.how,
          reason: sm.freshness === 'current' ? '' : 'El catálogo cambió desde el último análisis completo: el resumen puede estar desactualizado.',
          coverage: { files: sm.s.coverage.files, relationsSeen: sm.s.coverage.relationsSeen, truncated: sm.s.coverage.truncated }, facts: sm.s.facts
        }
      } catch (e) {
        // la revocación en pleno cálculo llega aquí: se responde como no disponible, sin datos parciales
        return { ...base, name: '', reason: 'El proyecto dejó de estar disponible mientras se consultaba.' }
      }
    },

    // ── selección explícita ──
    select(scope: string, projectId: number | null): number | null {
      if (projectId != null) {
        const g = d.pi.check(projectId)
        if (!g.ok) throw new Error('Ese proyecto no está disponible para análisis: no se puede elegir.')
      }
      store.setActive(scope, projectId)
      return projectId
    },
    active: (scope: string): number | null => store.getActive(scope),

    // ── aprendizaje supervisado ──
    /**
     * Detecta candidatos en el mensaje del USUARIO y crea propuestas pendientes (nada se confirma solo). Sin proyecto resuelto no se crean
     * candidatos de proyecto. Devuelve las propuestas nuevas. Nunca lanza.
     */
    learn(message: string, projectId: number | null, convId = ''): Proposal[] {
      try {
        if (projectId != null && !d.pi.check(projectId).ok) projectId = null
        const out: Proposal[] = []
        for (const c of detectCandidates(message, projectId != null)) {
          const p = store.propose(c as Candidate, projectId ?? 0, convId)
          if (p) out.push(p)
        }
        return out
      } catch (e) {
        console.error('[personal] aprendizaje no disponible:', (e as Error).message)
        return []
      }
    },
    /** Pone la bandeja al día con las fuentes: patrones de actividad vigentes y conversaciones que siguen existiendo. */
    refreshDerived(patterns: { dedupe: string; text: string; confidence: number }[], alive: Set<string>): void {
      store.syncActivity(patterns)
      store.dropOrphans(alive)
    },
    /** Propuestas (las de proyecto solo si el repo sigue autorizado). */
    proposals(f: { status?: Proposal['status']; projectId?: number } = {}): Proposal[] {
      return store.proposals(f).filter((p) => p.scope === 'personal' || d.pi.check(p.projectId).ok)
    },
    /** Propuestas listas para la interfaz: con el nombre del proyecto y el texto de la entrada con la que chocan. */
    proposalViews(status: Proposal['status'] = 'pending'): PersonalPkProposal[] {
      const name = (id: number): string => ((conn.prepare('SELECT name FROM pai_projects WHERE id = ?').get(id) as { name: string } | undefined)?.name ?? '')
      const all = store.entries
      return api.proposals({ status }).map((p) => ({
        id: p.id, convId: p.sourceConv, scope: p.scope, projectId: p.projectId, projectName: p.scope === 'project' ? name(p.projectId) : '', kind: p.kind, text: p.text,
        origin: p.origin, confidence: p.confidence, status: p.status, conflictWith: p.conflictWith,
        conflictText: p.conflictWith ? (all(p.projectId, true).find((e) => e.id === p.conflictWith)?.text ?? '') : '', createdAt: p.createdAt, resolvedAt: p.resolvedAt
      }))
    },
    /** Confirmar (con texto modificado y/o resolución del conflicto) o rechazar. Solo una acción explícita del usuario llega aquí. */
    resolve_proposal(id: number, action: 'confirm' | 'reject', o: { text?: string; resolution?: 'replace' | 'keep-both' } = {}): Proposal {
      const p = store.proposal(id)
      if (!p) throw new Error('Propuesta no encontrada.')
      if (action === 'reject') return store.reject(id)
      if (p.scope === 'project') {
        if (!d.pi.check(p.projectId).ok) throw new Error('El proyecto ya no está autorizado: no se puede confirmar.')
        return store.confirmProject(id, o.text, o.resolution).proposal
      }
      // personal: pasa a la memoria personal como hecho CONFIRMADO por el usuario (su decisión explícita); si choca con uno confirmado, no pisa
      if (!d.facts) throw new Error('La memoria personal no está disponible.')
      const text = (o.text ?? p.text).trim()
      const res = d.facts.createFact({ category: ['contextual-observation', 'skill', 'goal', 'activity-pattern'].includes(p.kind) ? 'profile' : 'procedural', key: `pk-${p.id}`, value: text, sourceType: 'user', sourceId: `pk-proposal:${p.id}` })
      void res
      return store.markPersonalConfirmed(id, text)
    },
    entries: (projectId: number, all = false): PersonalPkEntry[] => (d.pi.check(projectId).ok ? store.entries(projectId, all).map(({ proposalId: _p, ...e }) => e) : []),
    history: (projectId: number): PersonalPkHistory[] => (d.pi.check(projectId).ok ? store.history(projectId).map(({ projectId: _p, ...h }) => h) : []),
    /** Retira una entrada confirmada del proyecto indicado (la entrada debe pertenecerle). */
    retract(projectId: number, entryId: number): void {
      if (!d.pi.check(projectId).ok) throw new Error('El proyecto ya no está autorizado.')
      if (!store.entries(projectId, true).some((e) => e.id === entryId)) throw new Error('Esa entrada no pertenece al proyecto.')
      store.retract(entryId)
    },

    /**
     * Mantenimiento: descarta resúmenes de proyectos que ya no se pueden servir (revocados, purga pendiente, sin repo) y todo lo de los
     * proyectos que ya no existen. Barato: se llama al listar repos. (`purge.ts` no conoce estas tablas; la lectura ya está gateada.)
     */
    sweep(): { dropped: number } {
      let dropped = 0
      for (const pid of store.projectIds()) {
        if (!store.projectExists(pid)) {
          store.dropProject(pid)
          memos.delete(pid)
          dropped++
        } else if (!d.pi.check(pid).ok) {
          store.dropSummaries(pid)
          memos.delete(pid)
          dropped++
        }
      }
      return { dropped }
    }
  }
  return api
}
export type ProjectIntelligence = ReturnType<typeof createProjectIntelligence>

/** Sin análisis utilizable no se consulta PI: cualquier uso falla y `context()` lo trata como «sin contexto». */
const NO_K: KnowledgePort = {
  files: () => { throw new Error('sin análisis') },
  symbols: () => { throw new Error('sin análisis') },
  manifest: () => { throw new Error('sin análisis') },
  relations: () => { throw new Error('sin análisis') },
  graph: () => { throw new Error('sin análisis') }
}
