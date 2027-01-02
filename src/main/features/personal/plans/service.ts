// Servicio de planes (Hito 4): planificar → autorizar → ejecutar en copia aislada → verificar → aplicar/descartar.
// Sin Electron (se prueba con un Runner simulado). La autorización SOLO entra por `approve`, llamado desde un canal IPC del usuario:
// el modelo no tiene ningún canal para aprobar, y lo que diga sobre «el usuario aprobó» no cuenta. Ejecutar revalida todo.
import type { DatabaseSync } from 'node:sqlite'
import type { PersonalConversation, PersonalPlan, PersonalPlanAvailability, PersonalPlanCheck, PersonalPlanDiff, PersonalPlanEvent, PersonalPlanProject, PersonalPlanResult, PersonalPlanState, PersonalRunEvent } from '../../../../shared/types'
import { sensitiveFileDeny } from '../conversations/guard'
import { denyPattern } from '../conversations/paths'
import { effectivePermissions } from '../conversations/permissions'
import type { ProjectContext } from '../context/project/service'
import { type RepoAuth, type createRepoRegistry } from '../projects/repos'
import { describeAttachments, originalState, type PlanAttachments } from './attachments'
import { type CheckDef, detectChecks, scriptsChanged } from './checks'
import { type CheckRunner, noSandbox } from './sandbox'
import { buildExecPrompt, buildFixPrompt, buildPlanPrompt, extractJson, parseNeeds, validatePlan } from './planner'
import { ASSURANCE, type Provider, type Runner } from './provider'
import { RISK_LABEL, assessRisk } from './risk'
import { type PlanRow, type PlanStore, createPlanStore, planHash } from './store'
import { type Work, applyPatch, applyPlain, changedSince, collect, createPlainWork, createWork, fullPatch, inspectRepo, isOurs, isPlainFolder, removeWork } from './worktree'
import { gitx } from './gitx'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { redact } from '../../memory/redact'

export interface PlanDeps {
  conn: DatabaseSync
  pi: ReturnType<typeof createRepoRegistry>
  pk: {
    context(i: { message: string; scope?: string; convProjectIds?: number[]; maxTokens?: number }): ProjectContext
    resolve(i: { message: string; scope?: string; convProjectIds?: number[] }): { projectId: number | null }
    learn(message: string, projectId: number | null, convId?: string): unknown[]
    /** Proyecto activo elegido por el usuario en ese ámbito. */
    active?(scope: string): number | null
  }
  convGet: (id: string) => PersonalConversation | null
  runner: Runner
  /** Comprobación previa de Claude (`--restricted`). Falla cerrado. */
  preflight: () => Promise<{ ok: true } | { ok: false; reason: string }>
  emit: (ev: PersonalRunEvent) => void
  planTimeoutMs?: number
  /** Dónde la app arma la copia de una carpeta sin Git. */
  plainDir?: string
  execTimeoutMs?: number
  checkTimeoutMs?: number
  /** Ejecutor AISLADO de comprobaciones. Sin él no se ejecuta ninguna: nunca hay alternativa en el equipo. */
  checks?: CheckRunner
  now?: () => number
  /** Explicación propia cuando la conversación no tiene carpetas (p. ej. la de una tarea). */
  noProjectReason?: (convId: string) => string | null
  /** Proyecto a usar si la conversación tiene varios y la petición no nombra ninguno. */
  defaultProject?: (convId: string) => number | null
  /** Aplicar al proyecto al terminar bien, sin una segunda confirmación. */
  autoApply?: boolean
  /** Memoria/Cerebro y hilo reciente de la conversación, como datos no confiables, para planificar sin perder el contexto. */
  recall?: (convId: string, request: string, projectId: number) => Promise<string>
}

const PROVIDERS: Provider[] = ['claude', 'copilot', 'gemini']
const MAX_PATCH = 400_000
const MAX_FIXES = 2
const idOf = (v: unknown): string => {
  if (typeof v !== 'string' || !v || v.length > 80) throw new Error('El identificador no es válido.')
  return v
}
const text = (v: unknown, max: number, what: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} no puede estar vacío.`)
  if (v.length > max) throw new Error(`${what} es demasiado largo (máximo ${max} caracteres).`)
  return v.trim()
}
const TERMINAL: PersonalPlanState[] = ['done', 'partial', 'failed', 'cancelled', 'rejected', 'superseded']

interface Job {
  kill: (() => void) | null
  cancelled: boolean
  promise: Promise<void>
}

export function createPlanService(d: PlanDeps) {
  const store: PlanStore = createPlanStore(d.conn, d.now)
  store.recover() // lo que quedó a medias al cerrar la app se marca como interrumpido; nunca se reanuda solo
  const jobs = new Map<string, Job>()
  const busyProjects = new Set<number>()

  const setState = (id: string, state: PersonalPlanState, patch: Partial<Parameters<PlanStore['patch']>[1]> = {}): PlanRow => {
    const row = store.patch(id, { ...patch, state })
    store.event(id, 'state', state)
    d.emit({ convId: row.convId, type: 'plan', planId: id, state })
    return row
  }
  /** Avance REAL de la ejecución: queda en el historial y la tarjeta se refresca. */
  const step = (id: string, msg: string): void => {
    const row = store.get(id)
    if (!row) return
    store.event(id, 'step', msg)
    d.emit({ convId: row.convId, type: 'plan', planId: id, state: row.state })
  }
  const need = (id: string): PlanRow => {
    const r = store.get(idOf(id))
    if (!r) throw new Error('El plan no existe.')
    return r
  }
  const projectName = (id: number): string => String((d.conn.prepare('SELECT name FROM pai_projects WHERE id = ?').get(id) as { name?: string } | undefined)?.name ?? '')
  const excludedOf = (pid: number): string[] => {
    const c = d.pi.check(pid)
    return c.ok ? c.auth.excludedRel : []
  }
  const checksOf = (pid: number): CheckDef[] => {
    const c = d.pi.check(pid)
    return c.ok ? detectChecks(c.auth.root) : []
  }
  const hasWrite = (convId: string, pid: number): boolean => {
    try {
      return effectivePermissions(d.conn, convId).folders.find((f) => f.projectId === pid)?.access === 'write'
    } catch {
      return false
    }
  }

  /** Vista para el renderer: recalcula riesgo y si se puede aprobar a partir del estado real (nunca se guarda). */
  function view(r: PlanRow): PersonalPlan {
    const risk = assessRisk(r.body.files, excludedOf(r.projectId), true)
    let approvable = { ok: true, reason: '' }
    if (r.state !== 'awaiting') approvable = { ok: false, reason: 'El plan no está esperando autorización.' }
    else if (risk.blocked.length) approvable = { ok: false, reason: `No se puede aprobar: ${risk.blocked.map((c) => RISK_LABEL[c as keyof typeof RISK_LABEL] ?? c).join(', ')}.` }
    else if (!r.body.files.length) approvable = { ok: false, reason: 'El plan no identifica archivos concretos.' }
    else if (!d.pi.check(r.projectId).ok) approvable = { ok: false, reason: 'El proyecto ya no está autorizado.' }
    else if (!hasWrite(r.convId, r.projectId)) approvable = { ok: false, reason: 'Falta el permiso de escritura supervisada: activa «Permitir aplicar planes» en el panel lateral (la carpeta debe admitir cambios en «Carpetas autorizadas»).' }
    return {
      intent: store.events(r.id).some((e) => e.kind === 'intent' && e.detail === 'plan') ? 'plan' : 'edit',
      id: r.id, convId: r.convId, projectId: r.projectId, projectName: projectName(r.projectId), request: r.request, provider: r.provider, state: r.state,
      revision: r.revision, body: r.body, risk,
      attachments: store.attachments(r.id).map((a) => ({ name: a.name, size: a.size, sha256: a.sha256, status: a.status, reason: a.reason, original: originalState(a) })), hash: r.hash, approved: !!r.approvedHash && r.approvedHash === r.hash, approvedAt: r.approvedAt, approvable,
      checksAvailable: checksOf(r.projectId).map((c) => ({ id: c.id, label: c.label })), error: r.error, result: r.result, createdAt: r.createdAt, updatedAt: r.updatedAt
    }
  }

  /** Disponibilidad en una conversación: permiso efectivo de la carpeta + estado real del análisis. */
  const readinessIn = (convId: string, pid: number): PersonalPlanProject => {
    const st = d.pi.readiness(pid)
    const eff = effectivePermissions(d.conn, convId)
    if (eff.folders.some((f) => f.projectId === pid)) return st
    const why = eff.skipped.find((s) => s.projectId === pid)?.reason ?? 'la conversación no tiene acceso'
    return { ...st, state: 'revoked', stale: false, reason: `«${st.name}» no está disponible: ${why}.` }
  }
  /** Barrera de main antes de planificar. Lo revocado lo rechaza (y bloquea) `authorizeForConversation`. */
  const assertPlannable = (convId: string, pid: number): void => {
    const st = d.pi.readiness(pid)
    if (st.state !== 'ready' && st.state !== 'revoked') throw new Error(st.reason)
    d.pi.authorizeForConversation(convId, pid)
  }

  /** Foto del árbol del proyecto (HEAD + estado) para detectar escrituras ajenas al plan. Vacía si no es git. */
  const snapshot = async (root: string): Promise<string> => {
    try {
      const head = (await gitx(root, ['rev-parse', 'HEAD'])).stdout.trim()
      return `${head}\n${(await gitx(root, ['status', '--porcelain', '-z'])).stdout}`
    } catch {
      return ''
    }
  }

  const track = (id: string, run: (job: Job) => Promise<void>): void => {
    const job: Job = { kill: null, cancelled: false, promise: Promise.resolve() }
    job.promise = run(job)
      .catch((e) => {
        const row = store.get(id)
        if (row && !TERMINAL.includes(row.state)) setState(id, 'failed', { error: e instanceof Error ? e.message : String(e) })
      })
      .finally(() => {
        jobs.delete(id)
      })
    jobs.set(id, job)
  }

  // ── planificar ──
  async function runPlan(id: string, job: Job, revisionNote?: string): Promise<void> {
    const row = need(id)
    const conv = d.convGet(row.convId)
    if (!conv) return void setState(id, 'failed', { error: 'La conversación ya no existe.' })
    let auth: RepoAuth
    try {
      auth = d.pi.authorizeForConversation(row.convId, row.projectId)
    } catch (e) {
      return void setState(id, 'failed', { error: e instanceof Error ? e.message : 'El proyecto no está autorizado.' })
    }
    if (row.provider === 'claude') {
      const pre = await d.preflight()
      if (!pre.ok) return void setState(id, 'failed', { error: pre.reason })
    }
    const ctx = d.pk.context({ message: row.request, scope: `conv:${row.convId}`, convProjectIds: [row.projectId], maxTokens: 3500 })
    const recalled = (await d.recall?.(row.convId, row.request, row.projectId).catch(() => '')) ?? ''
    store.event(id, 'context', `fuentes=${ctx.used.length} frescura=${ctx.freshness}${recalled ? ' memoria=sí' : ''}`)
    const before = await snapshot(auth.root)
    const perms = effectivePermissions(d.conn, row.convId)
    // lo guardado, no lo que haya ahora en disco: la revisión usa la misma versión que se adjuntó
    const saved = store.attachments(id)
    const attached = describeAttachments(saved)
    const prompt = buildPlanPrompt({ request: row.request, projectName: auth.name, context: [ctx.text, recalled, attached.text].filter(Boolean).join('\n\n'), revisionNote, previous: revisionNote ? JSON.stringify(row.body) : undefined })
    const out = await d.runner.run(
      { provider: row.provider, mode: 'read', cwd: auth.root, prompt, addDirs: [auth.root], deny: perms.cli.deny, timeoutMs: d.planTimeoutMs ?? 600_000 },
      { onKill: (k) => void (job.kill = k) }
    )
    if (job.cancelled || out.cancelled) return void setState(id, 'cancelled', { error: '' })
    if (!out.ok) return void setState(id, 'failed', { error: out.error || 'El proveedor no pudo generar el plan.' })
    const raw = extractJson(out.text)
    if (!raw) return void setState(id, 'failed', { error: 'El proveedor no devolvió un plan interpretable. Inténtalo de nuevo.' })
    const { body, ok } = validatePlan(raw, auth.root, detectChecks(auth.root))
    body.warnings.push(...attached.notes)
    for (const a of saved) {
      const now = originalState(a)
      if (now === 'cambiado' || now === 'ausente') body.warnings.push(`El original de «${a.name}» ${now === 'cambiado' ? 'cambió' : 'ya no está'} desde que lo adjuntaste: se usó la versión que leyó Nexu. Vuelve a adjuntarlo para usar la actual.`)
    }
    const after = await snapshot(auth.root)
    if (before && after && before !== after) {
      const msg = 'El árbol del proyecto cambió mientras se planificaba (el plan no debía escribir nada).'
      if (ASSURANCE[row.provider] === 'after-the-fact') return void setState(id, 'failed', { error: `${msg} Revisa tu proyecto y vuelve a intentarlo.` })
      body.warnings.push(`${msg} Puede ser un cambio tuyo.`)
    }
    const risk = assessRisk(body.files, auth.excludedRel, true)
    const hash = planHash({ projectId: row.projectId, provider: row.provider, body })
    store.event(id, 'planned', `archivos=${body.files.length} riesgo=${risk.level}`)
    if (!ok) return void setState(id, 'failed', { body, hash, error: body.warnings[body.warnings.length - 1] ?? 'El plan no es utilizable.' })
    setState(id, 'awaiting', { body, hash, error: '' })
  }

  // ── ejecutar ──
  async function runExec(id: string, job: Job, auth: RepoAuth): Promise<void> {
    const row = need(id)
    let work: Work | null = null
    const planned = new Set(row.body.files.map((f) => f.path.replace(/\\/g, '/')))
    const fail = async (error: string, state: PersonalPlanState = 'failed', keep = false): Promise<void> => {
      if (work && !keep) await removeWork(work)
      setState(id, state, { error, work: keep ? row.work : null })
    }
    try {
      const plain = await isPlainFolder(auth.root)
      work = plain ? await createPlainWork(auth.root, id, d.plainDir ?? path.join(os.tmpdir(), 'nexu-copias')) : await createWork(auth.root, id)
      store.patch(id, { work: { dir: work.dir, branch: work.branch, base: work.base, repo: work.repo, baseSha: work.baseSha, ...(work.plain ? { plain: work.plain } : {}) } })
      store.event(id, 'worktree', work.branch)
      const deny = [...sensitiveFileDeny(), ...auth.excludedRel.flatMap((rel) => (['Edit', 'Read'] as const).map((t) => denyPattern(`${work!.dir}/${rel}`, t)).filter((p): p is string => !!p))]
      const provide = (prompt: string) =>
        d.runner.run(
          { provider: row.provider, mode: 'edit', cwd: work!.dir, prompt, addDirs: [work!.dir], deny, timeoutMs: d.execTimeoutMs ?? 1_200_000 },
          { onKill: (k) => void (job.kill = k) }
        )
      const cancelledExec = (): Promise<void> => fail('Cancelado por el usuario. La copia aislada se descartó; tu proyecto no cambió.', 'cancelled')
      step(id, 'Copia aislada preparada')
      step(id, 'Aplicando los cambios del plan')
      let out = await provide(buildExecPrompt({ projectName: auth.name, body: row.body }))
      if (job.cancelled || out.cancelled) return cancelledExec()
      if (!out.ok) return fail(out.error || 'El proveedor falló durante la ejecución.')
      // el modelo no puede borrar (no tiene terminal): los borrados aprobados los hace la app, solo sobre archivos normales
      for (const f of row.body.files.filter((x) => x.action === 'delete')) {
        const abs = path.resolve(work.dir, f.path)
        const rel = path.relative(work.dir, abs)
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(abs) && fs.lstatSync(abs).isFile()) {
          fs.rmSync(abs)
          step(id, `Borrado autorizado: ${f.path}`)
        }
      }
      const toDelete = new Set(row.body.files.filter((f) => f.action === 'delete').map((f) => f.path.replace(/\\/g, '/')))
      const defs = new Map(detectChecks(auth.root).map((c) => [c.id, c]))
      let rewritten = false
      const attempts: NonNullable<PersonalPlanResult['attempts']> = []
      const verify = async () => {
        setState(id, 'verifying')
        const col = await collect(work!, planned)
        const post = assessRisk(col.changes.map((c) => ({ path: c.path, action: c.status === 'D' ? 'delete' : c.status === 'A' ? 'create' : 'modify' })), auth.excludedRel, true)
        const strayDeletes = col.changes.filter((c) => c.status === 'D' && !toDelete.has(c.path)).map((c) => c.path)
        if (strayDeletes.length) post.blocked = [...new Set([...post.blocked, 'delete'])]
        const unexpected = [...new Set([...col.changes.filter((c) => !c.planned).map((c) => c.path), ...strayDeletes, ...col.special.map((p) => `${p} (enlace o submódulo)`)])]
        const checks: PersonalPlanCheck[] = []
        if (col.changes.length && !unexpected.length && !post.blocked.length) {
          // los scripts se comparan con los de la copia de partida: si el plan los cambió, nada de npm se ejecuta solo
          rewritten = scriptsChanged(auth.root, work!.dir)
          if (rewritten) checks.push({ id: 'scripts', label: 'Comprobaciones de npm', ok: null, ms: 0, output: 'No se ejecutaron: el plan cambió los scripts de package.json. Revísalos y compruébalo tú.' })
          const wanted = row.body.checks.flatMap((cid) => defs.get(cid) ?? []).filter((def) => !(rewritten && def.needsModules))
          if (!job.cancelled) checks.push(...(await (d.checks ?? noSandbox()).run({
            work: work!.dir, original: auth.root, defs: wanted, excludedRel: auth.excludedRel, timeoutMs: d.checkTimeoutMs ?? 600_000,
            onChild: (k) => void (job.kill = k), step: (m) => step(id, m)
          })))
        }
        return { col, post, unexpected, checks }
      }
      let { col, post, unexpected, checks } = await verify()
      for (let n = 1; n <= MAX_FIXES && !job.cancelled && checks.some((c) => c.ok === false); n++) {
        step(id, `Corrigiendo fallos dentro del plan (intento ${n} de ${MAX_FIXES})`)
        const broke = checks.filter((c) => c.ok === false)
        attempts.push({ n, failed: broke.map((c) => c.label), error: redact(broke[0]?.output ?? '').slice(-300) })
        store.event(id, 'fix', `intento=${n} fallaba=${broke.map((c) => c.label).join(', ')}`)
        setState(id, 'executing')
        const fix = await provide(buildFixPrompt({ projectName: auth.name, body: row.body, failures: checks.filter((c) => c.ok === false).map((c) => ({ label: c.label, output: c.output })) }))
        if (job.cancelled || fix.cancelled) return cancelledExec()
        if (!fix.ok) {
          step(id, 'El proveedor no pudo corregir los fallos')
          setState(id, 'verifying')
          break
        }
        out = fix
        ;({ col, post, unexpected, checks } = await verify())
      }
      if (job.cancelled) return fail('Cancelado por el usuario durante la verificación. La copia aislada se descartó.', 'cancelled')
      step(id, 'Revisando las diferencias')
      const needs = parseNeeds(out.text)
      const notes = redact(out.text).slice(-1500)
      const failedChecks = checks.filter((c) => c.ok === false)
      const ran = checks.filter((c) => c.ok !== null)
      let outcome: PersonalPlanResult['outcome']
      let summary: string
      if (!col.changes.length) {
        outcome = 'failed'
        summary = needs.length ? `No se modificó nada: hace falta ampliar el plan (${needs.join('; ')}).` : 'El proveedor terminó sin modificar ningún archivo.'
      } else if (unexpected.length || post.blocked.length) {
        outcome = 'partial'
        summary = `Se modificaron archivos fuera del plan o de categorías prohibidas (${[...unexpected, ...post.blocked].slice(0, 4).join(', ')}). No se puede aplicar.`
      } else if (failedChecks.length) {
        outcome = 'partial'
        summary = `Cambios dentro del plan, pero fallaron comprobaciones: ${failedChecks.map((c) => c.label).join(', ')}.`
      } else if (ran.length && ran.length === checks.length) {
        outcome = 'verified'
        summary = `Cambios dentro del plan y comprobaciones superadas (${ran.map((c) => c.label).join(', ')}).`
      } else if (checks.length) {
        outcome = 'unverified'
        summary = `${ran.length ? `Se superaron algunas comprobaciones (${ran.map((c) => c.label).join(', ')}), pero otras no se pudieron ejecutar aisladas` : 'Ninguna comprobación se pudo ejecutar aislada'}: el plan NO está verificado. Revisa el diff y aplícalo tú si te convence.`
      } else {
        outcome = 'executed'
        summary = 'Cambios dentro del plan. El proyecto no declara comprobaciones que la app pueda ejecutar.'
      }
      const result: PersonalPlanResult = {
        outcome, assurance: ASSURANCE[row.provider], changed: col.changes, unexpected, checks, diffHash: col.diffHash, stat: col.stat, postRisk: post, summary, notes, needs, applied: false, discarded: false, ...(attempts.length ? { attempts } : {})
      }
      if (outcome === 'failed') return fail(summary)
      store.event(id, 'result', `${outcome} archivos=${col.stat.files} +${col.stat.additions} -${col.stat.deletions}`)
      setState(id, outcome === 'partial' ? 'partial' : 'done', { result, error: '' })
      // aprobar el plan ya autoriza aplicarlo; con avisos (parcial) se queda para que lo revises
      // solo se aplica solo lo comprobado (o lo que no declara comprobaciones); lo que no se pudo comprobar lo decides tú
      if (d.autoApply && (outcome === 'verified' || outcome === 'executed')) {
        try {
          await applyNow(need(id), result.diffHash)
          setState(id, 'done', {}) // avisa a la interfaz de que ya está aplicado
        } catch (e) {
          setState(id, 'done', { error: `Los cambios están listos pero no se aplicaron solos: ${e instanceof Error ? e.message : String(e)}` })
        }
      }
    } catch (e) {
      await fail(e instanceof Error ? e.message : String(e))
    } finally {
      busyProjects.delete(row.projectId)
    }
  }

  /** Pasa el diff de la copia aislada al proyecto como cambios sin confirmar (nunca hace commit). */
  async function applyNow(r: PlanRow, diffHashSeen: unknown): Promise<PersonalPlan> {
    if (!r.work || !r.result || (r.state !== 'done' && r.state !== 'partial')) throw new Error('Este plan no tiene cambios listos para aplicar.')
    if (r.result.applied || r.result.discarded) throw new Error('Los cambios ya se aplicaron o se descartaron.')
    if (r.result.unexpected.length || r.result.postRisk.blocked.length) throw new Error('Hay archivos fuera del plan o prohibidos: no se pueden aplicar.')
    if (typeof diffHashSeen !== 'string' || diffHashSeen !== r.result.diffHash) throw new Error('El diff cambió desde que lo revisaste.')
    const auth = d.pi.authorizeForConversation(r.convId, r.projectId)
    if (auth.access !== 'write') throw new Error('Para aplicar, el proyecto y la conversación necesitan permiso de escritura.')
    if (risk(r, auth).blocked.length) throw new Error('Los cambios tocan rutas excluidas o prohibidas.')
    const plain = r.work.plain
    if (plain) {
      if (path.resolve(plain) !== path.resolve(auth.root)) throw new Error('La carpeta del proyecto cambió desde que se ejecutó el plan. Descarta y vuelve a planificar.')
    } else {
      const repo = await inspectRepo(auth.root)
      if (!repo.ok) throw new Error(repo.reason)
      if (repo.head !== r.work.base) throw new Error('El proyecto avanzó (HEAD cambió) desde que se ejecutó el plan: no se aplica para no pisar cambios. Descarta y vuelve a planificar.')
    }
    const moved = await changedSince(auth.root, r.work.baseSha, r.result.changed.map((c) => c.path), plain ? r.work.repo : auth.root)
    if (moved.length) throw new Error(`Estos archivos cambiaron en tu proyecto después de ejecutar el plan: ${moved.slice(0, 4).join(', ')}. No se aplica para no pisar tu trabajo: descarta y vuelve a planificar.`)
    const { patch, diffHash } = await fullPatch(r.work)
    if (diffHash !== r.result.diffHash) throw new Error('El diff de la copia aislada ya no coincide con el revisado.')
    if (plain) applyPlain(r.work, r.result.changed)
    else await applyPatch(r.work, patch)
    store.event(r.id, 'applied', `archivos=${r.result.stat.files}`)
    await removeWork(r.work)
    return view(store.patch(r.id, { work: null, result: { ...r.result, applied: true } }))
  }

  const killJob = (id: string): boolean => {
    const j = jobs.get(id)
    if (!j) return false
    j.cancelled = true
    j.kill?.()
    return true
  }

  return {
    store,
    /** Solo pruebas / cierre: espera a que termine el trabajo en curso de un plan. */
    idle: (id: string): Promise<void> => jobs.get(id)?.promise ?? Promise.resolve(),
    killAll(): void {
      for (const id of [...jobs.keys()]) killJob(id)
    },
    hasActive: (convId: string): boolean => [...jobs.keys()].some((id) => store.get(id)?.convId === convId),
    pendingWorktrees: (convId: string): number => store.pendingWorktrees(convId),
    removeByConv: (convId: string): void => store.removeByConv(convId),

    /** Lo que el renderer pinta; `create` vuelve a validarlo por su cuenta. */
    availability(convId: unknown): PersonalPlanAvailability {
      const cid = idOf(convId)
      const conv = d.convGet(cid)
      if (!conv) throw new Error('La conversación no existe.')
      const projects = conv.projects.map((p) => readinessIn(cid, p.projectId))
      if (!projects.length) return { ok: false, reason: d.noProjectReason?.(cid) ?? 'Esta conversación no tiene carpetas de proyecto: crea otra que incluya una.', projects }
      const chosen = projects.length === 1 ? projects[0] : projects.find((p) => p.projectId === d.pk.active?.(`conv:${cid}`))
      if (chosen) return { ok: chosen.state === 'ready', reason: chosen.reason, projects }
      const ok = projects.some((p) => p.state === 'ready')
      return { ok, reason: ok ? '' : projects[0].reason, projects }
    },

    create(convId: unknown, request: unknown, projectId?: unknown, attachments?: PlanAttachments): PersonalPlan {
      const cid = idOf(convId)
      const req = text(request, 4000, 'La petición')
      const conv = d.convGet(cid)
      if (!conv) throw new Error('La conversación no existe.')
      const ids = conv.projects.map((p) => p.projectId)
      let pid: number | null = null
      if (projectId !== undefined && projectId !== null) {
        if (typeof projectId !== 'number' || !ids.includes(projectId)) throw new Error('El proyecto no pertenece a esta conversación.')
        pid = projectId
      } else if (ids.length === 1) pid = ids[0]
      else if (ids.length > 1) {
        // la elección explícita manda aunque no esté lista: así el rechazo dice por qué, en vez de elegir otro
        const chosen = d.pk.active?.(`conv:${cid}`) ?? d.pk.resolve({ message: req, scope: `conv:${cid}`, convProjectIds: ids }).projectId
        pid = typeof chosen === 'number' && ids.includes(chosen) ? chosen : (d.defaultProject?.(cid) ?? null)
        const all = ids.map((i) => readinessIn(cid, i))
        if (pid === null && !all.some((p) => p.state === 'ready')) throw new Error(all[0].reason)
      }
      if (pid === null) throw new Error(ids.length ? 'Indica sobre qué proyecto de la conversación quieres el plan.' : 'La conversación no tiene proyectos autorizados.')
      assertPlannable(cid, pid) // sin análisis utilizable o sin acceso (revocado, purgando, excluido…) no se crea nada
      const provider = (PROVIDERS as string[]).includes(conv.provider) ? (conv.provider as Provider) : 'claude'
      const row = store.create({ convId: cid, projectId: pid, request: req, provider })
      if (attachments?.files.length) store.addAttachments(row.id, attachments.files)
      d.emit({ convId: cid, type: 'plan', planId: row.id, state: 'planning' })
      track(row.id, (job) => runPlan(row.id, job))
      return view(row)
    },

    get: (id: unknown): PersonalPlan | null => {
      const r = store.get(idOf(id))
      return r ? view(r) : null
    },
    list: (convId?: unknown): PersonalPlan[] => store.list(convId === undefined ? undefined : idOf(convId)).map(view),
    events: (id: unknown): PersonalPlanEvent[] => store.events(idOf(id)),

    /** La ÚNICA vía de autorización. Se liga al hash que el usuario vio: si el plan cambió, no sirve. */
    approve(id: unknown, hashSeen: unknown, ack?: unknown): PersonalPlan {
      const r = need(idOf(id))
      if (r.state !== 'awaiting') throw new Error('El plan no está esperando autorización.')
      if (typeof hashSeen !== 'string' || hashSeen !== r.hash || planHash({ projectId: r.projectId, provider: r.provider, body: r.body }) !== r.hash) {
        throw new Error('El plan cambió desde que lo viste: revísalo de nuevo antes de aprobar.')
      }
      const risk = assessRisk(r.body.files, excludedOf(r.projectId), true)
      if (risk.blocked.length) throw new Error('El plan incluye operaciones prohibidas y no se puede aprobar.')
      if (!r.body.files.length) throw new Error('El plan no identifica archivos concretos.')
      const given = Array.isArray(ack) ? ack.filter((x): x is string => typeof x === 'string').slice(0, 20) : []
      const missing = risk.ack.filter((c) => !given.includes(c))
      if (missing.length) throw new Error(`Falta reconocer explícitamente: ${missing.map((c) => RISK_LABEL[c as keyof typeof RISK_LABEL] ?? c).join(', ')}.`)
      const a = d.pi.authorizeForConversation(r.convId, r.projectId)
      if (a.access !== 'write') throw new Error('Para ejecutar, el proyecto y la conversación necesitan permiso de escritura.')
      store.event(r.id, 'approved', `rev=${r.revision} ack=${risk.ack.join(',') || '-'}`)
      const row = setState(r.id, 'approved', { approvedHash: r.hash, approvedAt: (d.now ?? Date.now)(), ack: given })
      try {
        d.pk.learn(r.request, r.projectId, r.convId) // solo el texto del usuario; las propuestas quedan pendientes
      } catch {
        /* aprender nunca bloquea */
      }
      return view(row)
    },

    reject(id: unknown): PersonalPlan {
      const r = need(idOf(id))
      if (r.state !== 'awaiting' && r.state !== 'approved') throw new Error('Solo se puede rechazar un plan pendiente.')
      store.forgetContent(r.id)
      return view(setState(r.id, 'rejected', { approvedHash: '', approvedAt: 0, ack: [] }))
    },

    /** Pide cambios: nueva revisión, la aprobación anterior queda anulada y hay que aprobar de nuevo. */
    revise(id: unknown, note: unknown): PersonalPlan {
      const r = need(idOf(id))
      const n = text(note, 2000, 'La indicación')
      if (!['awaiting', 'approved', 'failed'].includes(r.state) || r.work) throw new Error('Este plan no admite cambios en su estado actual.')
      if (jobs.has(r.id)) throw new Error('El plan está ocupado.')
      assertPlannable(r.convId, r.projectId)
      store.event(r.id, 'revise', `rev=${r.revision + 1}`)
      const row = setState(r.id, 'planning', { revision: r.revision + 1, approvedHash: '', approvedAt: 0, ack: [], error: '' })
      try {
        d.pk.learn(n, r.projectId, r.convId)
      } catch {
        /* aprender nunca bloquea */
      }
      track(r.id, (job) => runPlan(r.id, job, n))
      return view(row)
    },

    async execute(id: unknown): Promise<PersonalPlan> {
      const r = need(idOf(id))
      if (r.state !== 'approved') throw new Error('El plan no está aprobado.')
      if (jobs.has(r.id)) throw new Error('El plan ya se está ejecutando.')
      if (busyProjects.has(r.projectId)) throw new Error('Ya hay una ejecución en curso en este proyecto.')
      // revalidación completa: el plan que se ejecuta es exactamente el aprobado
      if (!r.approvedHash || r.approvedHash !== r.hash || planHash({ projectId: r.projectId, provider: r.provider, body: r.body }) !== r.hash) throw new Error('El plan aprobado ya no coincide con el actual. Vuelve a aprobarlo.')
      const auth = d.pi.authorizeForConversation(r.convId, r.projectId)
      if (auth.access !== 'write') throw new Error('Para ejecutar, el proyecto y la conversación necesitan permiso de escritura.')
      const risk = assessRisk(r.body.files, auth.excludedRel, true)
      if (risk.blocked.length) throw new Error('El plan incluye operaciones prohibidas.')
      const missing = risk.ack.filter((c) => !r.ack.includes(c))
      if (missing.length) throw new Error('Falta el reconocimiento explícito de riesgos: vuelve a aprobar el plan.')
      if (r.provider === 'claude') {
        const pre = await d.preflight()
        if (!pre.ok) throw new Error(pre.reason)
      }
      if (!(await isPlainFolder(auth.root))) {
        const repo = await inspectRepo(auth.root)
        if (!repo.ok) throw new Error(repo.reason)
      }
      if (jobs.has(r.id) || busyProjects.has(r.projectId) || need(r.id).state !== 'approved') throw new Error('El plan ya se está ejecutando.')
      busyProjects.add(r.projectId)
      store.event(r.id, 'execute', `proveedor=${r.provider} garantía=${ASSURANCE[r.provider]}`)
      const row = setState(r.id, 'executing', { error: '' })
      track(r.id, (job) => runExec(r.id, job, auth))
      return view(row)
    },

    cancel(id: unknown): boolean {
      const r = need(idOf(id))
      store.event(r.id, 'cancel', '')
      return killJob(r.id)
    },

    async diff(id: unknown): Promise<PersonalPlanDiff> {
      const r = need(idOf(id))
      if (!r.work || !r.result) throw new Error('Este plan no tiene cambios que mostrar.')
      if (!isOurs(r.work)) throw new Error('La copia aislada no es la creada por la aplicación.')
      const { patch, diffHash } = await fullPatch(r.work)
      return { planId: r.id, text: patch.length > MAX_PATCH ? patch.slice(0, MAX_PATCH) : patch, truncated: patch.length > MAX_PATCH, diffHash, stat: r.result.stat }
    },

    /** Aplicar a mano (planes con avisos o cuya aplicación automática no fue posible): exige el hash del diff revisado. */
    async apply(id: unknown, diffHashSeen: unknown): Promise<PersonalPlan> {
      const r = need(idOf(id))
      if (jobs.has(r.id)) throw new Error('El plan está ocupado.')
      return applyNow(r, diffHashSeen)
    },

    /** Lo que el usuario dice tras probarlo. Nunca se deduce: ni de las comprobaciones ni de que se haya aplicado. */
    feedback(id: unknown, ok: unknown, note?: unknown): PersonalPlan {
      const r = need(idOf(id))
      if (typeof ok !== 'boolean') throw new Error('La valoración no es válida.')
      if (!r.result?.applied) throw new Error('Solo se valora un resultado que ya se aplicó a tu proyecto.')
      const said = typeof note === 'string' ? redact(note.trim()).slice(0, 500) : ''
      const row = store.patch(r.id, { result: { ...r.result, verdict: { ok, note: said, at: (d.now ?? Date.now)() } } })
      store.event(r.id, ok ? 'confirmed' : 'questioned', said)
      if (said) {
        try {
          d.pk.learn(said, r.projectId, r.convId) // solo tu texto, y como propuesta pendiente
        } catch {
          /* aprender nunca bloquea */
        }
      }
      d.emit({ convId: row.convId, type: 'plan', planId: row.id, state: row.state })
      return view(row)
    },

    async discard(id: unknown): Promise<PersonalPlan> {
      const r = need(idOf(id))
      if (jobs.has(r.id)) throw new Error('El plan está ocupado: cancélalo primero.')
      if (!r.work) throw new Error('No hay copia aislada que descartar.')
      await removeWork(r.work)
      store.event(r.id, 'discarded', '')
      return view(store.patch(r.id, { work: null, result: r.result ? { ...r.result, discarded: true } : null }))
    }
  }
}
export type PlanService = ReturnType<typeof createPlanService>

function risk(r: PlanRow, auth: RepoAuth) {
  return assessRisk((r.result?.changed ?? []).map((c) => ({ path: c.path, action: c.status === 'D' ? 'delete' : c.status === 'A' ? 'create' : 'modify' })), auth.excludedRel, true)
}
