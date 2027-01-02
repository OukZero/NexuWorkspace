import { api } from '../../api'
import { commit, getDb } from '../../db'
import { enforceDocScope } from '../memory/indexer'
import { dropCache, memDb } from '../memory/store'
import { createRepoRegistry } from './projects/repos'
import { backupNow, listBackups, listSnapshots, restoreBackup } from './backup'
import { excludeItem, exclusions, reapplyExclusions, taskEvents, unexclude } from './activity'
import { analyticsRecompute, startAnalyticsSchedule } from './analytics'
import { toReport } from './context'
import { personalConversations, personalPlans, personalService, prepareTaskFolders, taskPlans } from './conversations'
import { sendTaskMessage } from '../ai/ipc'
import { nexuSend, planContext } from './nexu'
import { MODE_NOTE } from './conversations/directEdit'
import { readAttachments } from './plans/attachments'
import { sourceOf, trusted } from '../ai/attachments'
import { lastReport, personalEnabled, personalForChat } from './context/runtime'
import { activityPatterns, aliveConversations } from './operational/runtime'
import { brainStore, brainView, centralBrain, osvFetch } from './brain/runtime'
import { backupDir, dailyBackup, personal } from './index'
import { registerPortabilityIpc } from './portability/ipc'

/** Canales de la memoria personal. El renderer nunca toca SQLite: todo pasa por el servicio, que valida. */
export function registerPersonalIpc(): void {
  registerPortabilityIpc((id) => {
    const s = personalService()
    s.piScan(id, false)
    // explorar solo cataloga: sin el análisis no habría estructura, dependencias ni comandos que recuperar
    const analyze = setInterval(() => {
      try {
        if (personalService().piScanStatus(id).running) return
        clearInterval(analyze)
        personalService().piAnalyze(id)
      } catch {
        clearInterval(analyze) // permiso revocado o memoria desactivada mientras tanto
      }
    }, 500)
  })
  api('personal:status', () => ({ ...personal().status(), lastBackup: listBackups(backupDir())[0] ?? null }))
  api('personal:facts', (f) => personal().getFacts(f))
  api('personal:fact-create', (i) => personal().createFact(i))
  api('personal:fact-confirm', (fid) => personal().confirmFact(fid))
  api('personal:fact-update', (fid, patch) => personal().updateFact(fid, patch))
  api('personal:fact-invalidate', (fid) => personal().invalidateFact(fid))
  api('personal:fact-replace', (fid, i) => personal().replaceFact(fid, i))
  api('personal:fact-delete', (fid) => personal().deleteFact(fid))
  api('personal:fact-provenance', (fid) => personal().getProvenance(fid))
  api('personal:episodes', (f) => personal().getEpisodes(f))
  api('personal:episode-create', (i) => personal().createEpisode(i))
  api('personal:episode-delete', (eid) => personal().deleteEpisode(eid))
  api('personal:observations', (f) => personal().getObservations(f))
  api('personal:observation-create', (i) => personal().createObservation(i))
  api('personal:task-events', (f) => taskEvents(f))
  api('personal:exclusions', () => exclusions())
  api('personal:exclusion-add', (i) => {
    const r = excludeItem(i)
    if (r.created) analyticsRecompute() // acción explícita del usuario: las observaciones invalidadas se recalculan sin lo excluido (no lanza)
    return r
  })
  api('personal:exclusion-remove', (id) => unexclude(id))
  api('personal:backup', () => backupNow(memDb(), backupDir()))
  api('personal:backups', () => [...listBackups(backupDir()), ...listSnapshots(backupDir())])
  api('personal:restore', (name) => {
    // una copia antigua no puede devolver lo excluido ni lo revocado: se reaplica DENTRO de la transacción (actividad y memoria documental)
    restoreBackup(memDb(), backupDir(), name, {
      onFinish: dropCache, // la caché se invalida aunque falle a medias
      afterRestore: (c) => {
        reapplyExclusions(c)
        enforceDocScope()
      }
    })
    // Project Intelligence abre transacciones propias, así que va tras el COMMIT; hasta entonces `authorize` ya lo bloquea al leer
    const pi = createRepoRegistry(memDb())
    pi.recover()
    pi.enforceExclusions()
    personalService().piAfterRestore() // las pasadas vivas o a medias de antes de la restauración se cancelan
    analyticsRecompute()
    return true as const
  })

  // procedencia: qué recuerdos entrarían (o entraron) en un mensaje. Solo lectura; el informe no incluye el contenido
  api('personal:context-preview', async (message) => {
    const c = await personalForChat(String(message ?? ''))
    return toReport(c)
  })
  // Hito 2: conocimiento de proyecto. Con Personal AI apagado nada se lee ni se escribe; los ámbitos se validan aquí
  const scopeOf = (v: unknown): string => {
    if (typeof v !== 'string' || !/^(conv|chat):[\w-]{1,80}$/.test(v)) throw new Error('El ámbito no es válido.')
    return v
  }
  const idOf = (v: unknown): number => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v <= 0) throw new Error('El identificador no es válido.')
    return v
  }
  const needOn = (): void => {
    if (!personalEnabled()) throw new Error('La memoria personal está desactivada.')
  }
  api('personal:pk-active', (scope) => (personalEnabled() ? personalService().pk.active(scopeOf(scope)) : null))
  api('personal:pk-select', (scope, id) => {
    needOn()
    return personalService().pk.select(scopeOf(scope), id === null ? null : idOf(id))
  })
  api('personal:pk-inspect', (message, convId) => {
    if (!personalEnabled()) return { enabled: false, project: null, reason: 'desactivado', used: [], estimatedTokens: 0, stats: { queries: 0, retrieved: 0, selected: 0, dropped: 0, graphEdges: 0 }, timings: { resolveMs: 0, summaryMs: 0, selectMs: 0, totalMs: 0 } }
    const id = typeof convId === 'string' && convId ? convId : ''
    const conv = id ? personalConversations().store.get(id) : null
    return personalService().pk.inspect({ message: String(message ?? ''), scope: id ? `conv:${id}` : undefined, convProjectIds: id ? (conv?.projects.map((x) => x.projectId) ?? []) : undefined })
  })
  api('personal:brain', (filter) => (personalEnabled() ? brainView(filter) : { items: [], projects: [], notes: [] }))
  api('personal:brain-vulns', () => {
    needOn()
    return centralBrain().scanVulnerabilities(osvFetch)
  })
  api('personal:brain-extract', (id) => {
    needOn()
    // import dinámico: el resumen con IA arrastra dependencias de la app que las pruebas de IPC no cargan
    return centralBrain().extract(idOf(id), async (prompt) => (await import('../ai/summary')).askClaude(prompt, getDb().settings.claudeCmd, 90_000))
  })
  api('personal:brain-resolve', (id, action, o) => {
    needOn()
    if (!['confirm', 'reject', 'global', 'obsolete'].includes(action)) throw new Error('La acción no es válida.')
    const resolution = o?.resolution === 'replace' || o?.resolution === 'keep-both' ? o.resolution : undefined
    const text = typeof o?.text === 'string' ? o.text.slice(0, 1200) : undefined
    const reason = typeof o?.reason === 'string' ? o.reason.slice(0, 300) : undefined
    brainStore().resolve(idOf(id), action, { text, resolution, reason })
    return true
  })
  api('personal:brain-history', (id) => (personalEnabled() ? brainStore().history(idOf(id)) : []))
  api('personal:brain-plan', (id) => {
    needOn()
    const r = centralBrain().planRequest(idOf(id))
    // mismo sistema de planes del Hito 4: la conversación nace de solo lectura y nada se ejecuta sin aprobar
    const svc = personalService()
    const conv = svc.convCreate({ title: r.title, projects: [{ projectId: r.repoId, access: 'read' }] })
    try {
      const plan = personalPlans().create(conv.id, r.request, r.repoId)
      brainStore().link({ type: 'derived_from', src: `plan:${plan.id}`, dst: `knowledge:${idOf(id)}`, provenance: 'user-confirmed', evidence: 'plan pedido desde la recomendación (sin aprobar)', confidence: 1 })
      return { convId: conv.id, planId: plan.id }
    } catch (e) {
      svc.convDelete(conv.id)
      throw e
    }
  })
  api('personal:pk-proposals', (status) => {
    if (!personalEnabled()) return []
    // se recalcula al abrir la bandeja (determinista y sin IA): no hay proceso periódico
    try {
      personalService().pk.refreshDerived(activityPatterns(), aliveConversations())
    } catch (e) {
      console.error('[personal] propuestas de actividad:', (e as Error).message)
    }
    return personalService().pk.proposalViews(status === 'confirmed' || status === 'rejected' ? status : 'pending')
  })
  api('personal:pk-resolve', (id, action, o) => {
    needOn()
    if (action !== 'confirm' && action !== 'reject') throw new Error('La acción no es válida.')
    const res = o?.resolution === 'replace' || o?.resolution === 'keep-both' ? o.resolution : undefined
    const text = typeof o?.text === 'string' && o.text.trim() ? o.text.slice(0, 600) : undefined
    const pk = personalService().pk
    pk.resolve_proposal(idOf(id), action, { text, resolution: res })
    return pk.proposalViews('pending').concat(pk.proposalViews('confirmed'), pk.proposalViews('rejected')).find((p) => p.id === id)!
  })
  api('personal:pk-entries', (pid, all) => (personalEnabled() ? personalService().pk.entries(idOf(pid), all === true) : []))
  api('personal:pk-brain', (pid) => {
    const id = idOf(pid)
    return personalEnabled() ? personalService().pkBrain(id) : { projectId: id, found: false, reason: 'La memoria personal está desactivada.', totalFiles: 0, explained: 0, notes: [], files: [] }
  })
  api('personal:pk-history', (pid) => (personalEnabled() ? personalService().pk.history(idOf(pid)) : []))
  api('personal:pk-retract', (pid, eid) => {
    needOn()
    personalService().pk.retract(idOf(pid), idOf(eid))
    return true as const
  })
  api('personal:pk-overview', (pid) => {
    const id = idOf(pid)
    if (!personalEnabled()) return { projectId: id, name: '', status: 'disabled', reason: 'La memoria personal está desactivada.', analyzedAt: 0, coverage: { files: 0, relationsSeen: 0, truncated: false }, facts: [], summary: 'none' }
    return personalService().pk.overview(id)
  })
  api('personal:context-last', (convId) => lastReport(String(convId)))
  // conversaciones y proyectos: el renderer solo manda ids/textos; la validación y los permisos efectivos viven en main
  api('personal:projects', () => personalService().projects())
  api('personal:project-add', (input) => personalService().projectAdd(input))
  api('personal:project-set-access', (id, access) => personalService().projectSetAccess(id, access))
  api('personal:project-remove', (id) => personalService().projectRemove(id))
  api('personal:pi-repos', () => personalService().piRepos())
  api('personal:pi-register', (id) => personalService().piRegister(id))
  api('personal:pi-unregister', (id) => personalService().piUnregister(id))
  api('personal:pi-scan', (id, deep) => personalService().piScan(id, deep))
  api('personal:pi-scan-cancel', (id) => personalService().piScanCancel(id))
  api('personal:pi-scan-status', (id) => personalService().piScanStatus(id))
  api('personal:pi-analyze', (id) => personalService().piAnalyze(id))
  api('personal:pi-analyze-cancel', (id) => personalService().piAnalyzeCancel(id))
  api('personal:pi-analyze-status', (id) => personalService().piAnalyzeStatus(id))
  api('personal:pi-files', (id, q) => personalService().piFiles(id, q))
  api('personal:pi-symbols', (id, q) => personalService().piSymbols(id, q))
  api('personal:pi-relations', (id, q) => personalService().piRelations(id, q))
  api('personal:pi-item', (id, key) => personalService().piItem(id, key))
  api('personal:pi-graph', (id, q) => personalService().piGraph(id, q))
  api('personal:pi-network', (id) => personalService().piNetwork(id))
  api('personal:convs', (filter) => personalService().convs(filter))
  api('personal:conv-create', (input) => personalService().convCreate(input))
  api('personal:conv-get', (id) => personalService().convGet(id))
  api('personal:conv-update', (id, patch) => personalService().convUpdate(id, patch))
  api('personal:conv-archive', (id, archived) => personalService().convArchive(id, archived))
  api('personal:conv-delete', (id) => personalService().convDelete(id))
  api('personal:conv-send', (id, text) => personalService().convSend(id, text))
  api('personal:conv-cancel', (id) => personalService().convCancel(id))
  api('personal:conv-running', () => personalService().convRunning())
  api('personal:conv-effective', (id) => personalService().convEffective(id))
  // Hito 4: planes. Toda la validación (ids, hash visto, reconocimientos, permisos) ocurre en el servicio de main.
  // Con Personal AI apagado no se crea ni se ejecuta nada; consultar o descartar lo existente sigue permitido.
  // Hito 11: entrada única. No aprueba ni ejecuta: eso sigue siendo solo de los canales personal:plan-*
  api('nexu:send', (convId, input) =>
    nexuSend(
      {
        enabled: personalEnabled,
        isTask: (id) => !!getDb().chats[id],
        askTask: (id, text, i) => sendTaskMessage(id, text, i.files, i.ctx, { readOnly: true, mode: 'ask', note: [MODE_NOTE.ask, personalEnabled() ? planContext(taskPlans(id)) : ''].filter(Boolean).join('\n\n') }),
        editTask: (id, text, i) => sendTaskMessage(id, text, i.files, i.ctx, { edit: true, mode: 'edit', note: [MODE_NOTE.edit, planContext(taskPlans(id))].filter(Boolean).join('\n\n') }),
        askGeneral: (id, text) => personalService().convSend(id, text, 'ask'),
        editGeneral: (id, text) => personalService().convSend(id, text, 'edit'),
        createPlan: (id, text, intent, files) => {
          prepareTaskFolders(id)
          // solo adjuntos que guardó la propia app; se leen como contexto y no autorizan nada
          const plan = personalPlans().create(id, text, undefined, readAttachments(trusted(files), sourceOf))
          personalPlans().store.event(plan.id, 'intent', intent)
          return { ...plan, intent }
        },
        record: (id, text, plan) => {
          const chat = getDb().chats[id]
          if (!chat) return personalConversations().store.addMessage(id, 'user', text, JSON.stringify({ mode: 'plan', planId: plan.id }))
          chat.messages.push({ role: 'user', text, ts: plan.createdAt, mode: 'plan', planId: plan.id })
          commit()
          return undefined
        }
      },
      convId,
      input
    )
  )

  api('personal:plan-availability', (cid) => (personalEnabled() ? (prepareTaskFolders(String(cid)), personalPlans().availability(cid)) : { ok: false, reason: 'La memoria personal está desactivada.', projects: [] }))
  api('personal:plan-create', (cid, request, pid) => (needOn(), personalPlans().create(cid, request, pid)))
  api('personal:plan-get', (id) => personalPlans().get(id))
  api('personal:plan-list', (cid) => personalPlans().list(cid))
  api('personal:plan-events', (id) => personalPlans().events(id))
  api('personal:plan-approve', (id, hash, ack) => (needOn(), personalPlans().approve(id, hash, ack)))
  api('personal:plan-reject', (id) => personalPlans().reject(id))
  api('personal:plan-revise', (id, note) => (needOn(), personalPlans().revise(id, note)))
  api('personal:plan-execute', (id) => (needOn(), personalPlans().execute(id)))
  api('personal:plan-cancel', (id) => personalPlans().cancel(id))
  api('personal:plan-diff', (id) => personalPlans().diff(id))
  api('personal:plan-apply', (id, hash) => (needOn(), personalPlans().apply(id, hash)))
  api('personal:plan-discard', (id) => personalPlans().discard(id))
  api('personal:plan-feedback', (id, ok, note) => (needOn(), personalPlans().feedback(id, ok, note)))

  // copia diaria: una poco después de arrancar y una comprobación cada 6 h por si la app queda abierta días
  setTimeout(dailyBackup, 3 * 60_000).unref()
  setInterval(dailyBackup, 6 * 3_600_000).unref()
  startAnalyticsSchedule()
  // el servicio es perezoso: se crea poco después de arrancar para que `recover()` (purgas, descubrimiento y análisis a medias) corra
  // aunque nadie abra el diálogo. Fuera del camino de arranque y sin que un fallo lo tumbe.
  setTimeout(() => {
    try {
      personalService()
    } catch (e) {
      console.error('[personal] recuperación al arrancar:', e instanceof Error ? e.message : e)
    }
  }, 1500).unref()
}
