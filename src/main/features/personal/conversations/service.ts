import { buildBrain } from '../context/project/brain'
import type { PersonalConvDetail, PersonalConvLastRun, PersonalConvFilter, PersonalConvInput, PersonalConvPatch, PersonalConvMessage, PersonalConversation, PersonalEffective, PersonalPiAnalysis, PersonalBrain, PersonalPiRepo, PersonalPiScan, PersonalProject } from '../../../../shared/types'
import { createAnalysisRunner } from '../projects/analysis/analysis-runner'
import { createRelationRunner } from '../projects/analysis/relations/relation-runner'
import { createKnowledgeQuery } from '../projects/query/knowledge-query'
import { createAnalysisExecutor } from '../projects/analysis/executor'
import { createRepoRegistry } from '../projects/repos'
import { createScanRunner } from '../projects/scan-runner'
import type { PersonalEngine } from './engine'
import { type ProjectRegistry, effectivePermissions } from './permissions'
import type { ConversationStore } from './store'
import type { DatabaseSync } from 'node:sqlite'
import { createProjectIntelligence, type PkDeps } from '../context/project/service'

/**
 * Capa que atiende los canales IPC `personal:conv-*` y `personal:project-*`. Sin Electron, para poder probarla.
 * El renderer solo manda ids, textos y niveles pedidos; rutas y permisos efectivos se resuelven aquí (main).
 */
export interface ServiceDeps {
  conn: DatabaseSync
  store: ConversationStore
  projects: ProjectRegistry
  engine: PersonalEngine
  /** Solo pruebas: ruta del worker compilado (en producción es `out/main/analysis-worker.js`, fijada por código). */
  analysisWorkerFile?: string
  /** Memoria personal: solo para volcar una preferencia PERSONAL que el usuario confirma en una propuesta. */
  facts?: PkDeps['facts']
  /** Hito 4: planes de la conversación (perezoso). Impide borrar una conversación con un plan en curso o con cambios sin resolver. */
  plans?: () => { hasActive(convId: string): boolean; pendingWorktrees(convId: string): number; removeByConv(convId: string): void }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const idOf = (v: unknown): string => {
  if (typeof v !== 'string' || !v || v.length > 80) throw new Error('El identificador no es válido.')
  return v
}
const numId = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) throw new Error('El identificador no es válido.')
  return v
}
/** Solo pasan los campos conocidos: `state` no entra en la creación y cualquier otra clave se descarta. */
const pick = (v: unknown, keys: string[]): Record<string, unknown> => {
  if (v === undefined || v === null) return {}
  if (!isObj(v)) throw new Error('Los datos no son válidos.')
  const out: Record<string, unknown> = {}
  for (const k of keys) if (v[k] !== undefined) out[k] = v[k]
  return out
}

export function createPersonalService(d: ServiceDeps) {
  const notRunning = (id: string, what: string): void => {
    if (d.engine.isRunning(id)) throw new Error(`Detén la respuesta en curso antes de ${what}.`)
  }
  const pi = createRepoRegistry(d.conn)
  pi.recover() // purgas que quedaron a medias en una ejecución anterior
  pi.enforceExclusions() // y exclusiones que una restauración interrumpida no llegó a aplicar al conocimiento derivado
  const scans = createScanRunner(d.conn, pi)
  void scans.reconcile(scans.recover()) // una pasada que quedó viva al cerrar se cancela (nunca se reanuda sola)
  // S3.1/S3.2: el análisis corre en un worker terminable y perezoso (solo arranca si hay un archivo con analizador operativo)
  const exec = createAnalysisExecutor(undefined, d.analysisWorkerFile)
  // S3.5: las relaciones (derivadas) se resuelven al terminar cada pasada, en Main y por lotes cooperativos
  const relations = createRelationRunner(d.conn, pi)
  const knowledge = createKnowledgeQuery(d.conn, pi)
  // Hito 2: conocimiento de proyecto para el motor de contexto (mismas consultas y mismo portón que PI; sin base nueva)
  const pk = createProjectIntelligence({ conn: d.conn, pi, knowledge, facts: d.facts })
  pk.sweep() // descarta lo acumulado de proyectos revocados o que ya no existen
  const analysis = createAnalysisRunner(d.conn, pi, {
    executor: exec.executor,
    available: exec.available,
    afterPass: async (i, s) => {
      await relations.resolve(i.projectId, s)
    }
  })
  /** Una pasada `running` sin proceso vivo se marca cancelada (nunca se reanuda). Si falla no se asume nada: la siguiente `start` la deja `superseded`. */
  const recoverAnalysis = (): void => {
    try {
      analysis.recover()
    } catch (e) {
      console.error('[personal] recuperación del análisis:', e instanceof Error ? e.message : e)
    }
  }
  recoverAnalysis()
  /** Solo recuentos y estado. Sin autorización vigente no se devuelve nada (ni siquiera contadores de una pasada anterior). */
  const analysisInfo = (id: number): PersonalPiAnalysis => {
    const empty: PersonalPiAnalysis = { projectId: id, running: false, state: '', startedAt: 0, finishedAt: 0, catalogComplete: false, total: 0, verified: 0, analyzed: 0, stale: 0, missing: 0, skipped: 0, errors: 0 }
    if (!pi.check(id).ok) return empty
    const s = analysis.status(id)
    if (!s) return empty
    return { projectId: id, running: s.running, state: s.state, startedAt: s.startedAt, finishedAt: s.finishedAt, catalogComplete: s.catalogComplete, total: s.total, verified: s.verified, analyzed: s.analyzed, stale: s.stale, missing: s.missing, skipped: s.skipped, errors: s.errors }
  }
  const scanInfo = (id: number): PersonalPiScan => {
    const s = scans.status(id)
    const p = s.progress
    return { projectId: id, running: s.running, outcome: s.outcome, startedAt: s.startedAt, finishedAt: s.finishedAt, eligible: p?.eligible ?? 0, added: p?.added ?? 0, modified: p?.modified ?? 0, unchanged: p?.unchanged ?? 0, deleted: p?.deleted ?? 0, skipped: p?.skipped ?? 0, errors: p?.errors ?? 0 }
  }
  const project = (p: PersonalProject): PersonalProject => ({ id: p.id, name: p.name, path: p.path, access: p.access, createdAt: p.createdAt, updatedAt: p.updatedAt })

  return {
    pk,
    /** Cierre: termina el worker de análisis (si existe) y descarta lo pendiente. Idempotente. */
    dispose: (): Promise<void> => exec.dispose(),

    projects: (): PersonalProject[] => d.projects.list().map(project),

    projectAdd(input: unknown): PersonalProject {
      const o = pick(input, ['path', 'name', 'access'])
      return project(d.projects.add({ path: o.path, name: o.name, access: o.access }))
    },

    projectSetAccess(id: unknown, access: unknown): PersonalProject {
      return project(d.projects.setAccess(numId(id), access))
    },

    projectRemove(id: unknown): true {
      const n = numId(id)
      d.projects.remove(n)
      return true
    },

    piRepos(): PersonalPiRepo[] {
      scans.recover()
      pi.recover()
      pi.enforceExclusions()
      recoverAnalysis() // tras pi.recover: borra el historial de proyectos que ya no existen
      return pi.list()
    },
    piRegister: (projectId: unknown): PersonalPiRepo => pi.register(numId(projectId)),
    piUnregister(projectId: unknown): true {
      const n = numId(projectId)
      scans.cancel(n)
      analysis.cancel(n)
      const r = pi.unregister(n)
      analysis.forget(n) // la purga del conocimiento no borra el historial de pasadas
      return r
    },
    /** El renderer solo manda el id del proyecto: la ruta, los permisos y las exclusiones salen de Main. */
    piScan(projectId: unknown, deep?: unknown): PersonalPiScan {
      const n = numId(projectId)
      // el descubrimiento reescribe el catálogo que el análisis está leyendo: una sola cosa a la vez
      if (analysis.isLive(n)) throw new Error('Hay un análisis en curso: cancélalo antes de explorar de nuevo.')
      scans.start(n, { deep: deep === true })
      return scanInfo(n)
    },
    /** Solo el id del proyecto; rutas, permisos y exclusiones los resuelve el runner con el registro de repos. Una sola pasada viva por proyecto. */
    piAnalyze(projectId: unknown): PersonalPiAnalysis {
      const n = numId(projectId)
      if (analysis.isLive(n)) throw new Error('Ya hay un análisis en curso para este proyecto.')
      analysis.start(n)
      return analysisInfo(n)
    },
    piAnalyzeCancel: (projectId: unknown): boolean => analysis.cancel(numId(projectId)),
    piAnalyzeStatus: (projectId: unknown): PersonalPiAnalysis => analysisInfo(numId(projectId)),
    // S3.6: consultas de solo lectura; cada una valida argumentos y reautoriza el repo en el momento (una revocación corta la siguiente)
    piFiles: (projectId: unknown, q?: unknown) => knowledge.files(projectId, q as never),
    piSymbols: (projectId: unknown, q?: unknown) => knowledge.symbols(projectId, q as never),
    piRelations: (projectId: unknown, q?: unknown) => knowledge.relations(projectId, q as never),
    piItem: (projectId: unknown, key: unknown) => knowledge.item(projectId, key),
    piGraph: (projectId: unknown, q: unknown) => knowledge.graph(projectId, q),
    piNetwork: (projectId: unknown) => knowledge.network(projectId),
    pkBrain(projectId: unknown): PersonalBrain {
      const id = numId(projectId)
      // mismo portón que PI: sin autorización vigente no sale ni un nombre de archivo
      if (!pi.check(id).ok) return { projectId: id, found: false, reason: 'No se puede usar este proyecto.', totalFiles: 0, explained: 0, notes: [], files: [] }
      return buildBrain({ conn: d.conn, projectId: id, entries: pk.entries(id), proposals: pk.proposalViews('pending'), network: knowledge.network(id) })
    },
    piScanCancel: (projectId: unknown): boolean => scans.cancel(numId(projectId)),
    piScanStatus: (projectId: unknown): PersonalPiScan => scanInfo(numId(projectId)),
    /** Tras restaurar una copia: se cancelan las pasadas vivas y las que la copia traía a medias. */
    piAfterRestore(): void {
      scans.cancelAll()
      analysis.cancelAll()
      void scans.reconcile(scans.recover())
      recoverAnalysis()
    },

    convs: (filter?: unknown): PersonalConversation[] => d.store.list(pick(filter, ['state', 'search', 'limit']) as PersonalConvFilter),

    convCreate: (input?: unknown): PersonalConversation => d.store.create(pick(input, ['title', 'goal', 'autonomy', 'provider', 'model', 'projects']) as PersonalConvInput),

    convGet(id: unknown): PersonalConvDetail | null {
      const conv = d.store.get(idOf(id))
      if (!conv) return null
      const running = d.engine.isRunning(conv.id)
      // el último evento de turno decide el estado; `run.start` sin cierre y sin turno vivo = turno interrumpido (p. ej. cierre de la app)
      const last = d.store.events(conv.id, 30).reverse().find((e) => e.kind.startsWith('run.'))
      const lastRun: PersonalConvLastRun | null = !last ? null : last.kind === 'run.end' ? 'ok' : last.kind === 'run.cancel' ? 'cancelled' : last.kind === 'run.error' ? (last.detail === 'restricted-unsupported' ? 'unsupported' : 'error') : running ? null : 'interrupted'
      return { conversation: conv, messages: d.store.messages(conv.id, { limit: 500 }), running, lastRun }
    },

    convUpdate(id: unknown, patch: unknown): PersonalConversation {
      return d.store.update(idOf(id), pick(patch, ['title', 'goal', 'autonomy', 'provider', 'model', 'projects', 'state']) as PersonalConvPatch)
    },

    convArchive(id: unknown, archived: unknown = true): PersonalConversation {
      const cid = idOf(id)
      if (typeof archived !== 'boolean') throw new Error('El valor no es válido.')
      if (archived) notRunning(cid, 'archivar')
      return d.store.update(cid, { state: archived ? 'archived' : 'active' })
    },

    convDelete(id: unknown): true {
      const cid = idOf(id)
      notRunning(cid, 'eliminar')
      const plans = d.plans?.()
      if (plans) {
        if (plans.hasActive(cid)) throw new Error('Cancela el plan en curso antes de eliminar la conversación.')
        if (plans.pendingWorktrees(cid)) throw new Error('Aplica o descarta los cambios pendientes de un plan antes de eliminar la conversación.')
        plans.removeByConv(cid)
      }
      d.store.remove(cid)
      return true
    },

    convSend(id: unknown, text: unknown, mode: 'ask' | 'edit' = 'ask'): PersonalConvMessage {
      const { message, finished } = d.engine.send(idOf(id), text, mode)
      finished.catch(() => undefined) // los fallos del turno ya quedan como mensaje de sistema; no deben tumbar main
      return message
    },

    convCancel: (id: unknown): boolean => d.engine.cancel(idOf(id)),

    convRunning: (): string[] => d.engine.runningIds(),

    convEffective(id: unknown): PersonalEffective {
      const e = effectivePermissions(d.conn, idOf(id))
      return { convId: e.convId, autonomy: e.autonomy, folders: e.folders, skipped: e.skipped, denyFolders: e.denyFolders, writeEnabled: e.writeEnabled }
    }
  }
}

export type PersonalService = ReturnType<typeof createPersonalService>
