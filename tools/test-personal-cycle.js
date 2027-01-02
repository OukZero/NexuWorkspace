// Hito 12: del plan al conocimiento. Repos Git REALES y bases temporales; el PROVEEDOR es SIMULADO.
// Nunca abre shutoki.db/memoria.db: `node tools/test-personal-cycle.js`
const K = require('./pi-test-kit.js')
const { assert, path, fs, setup, wait, X } = K
const { execFileSync } = require('child_process')
const { createPlanService } = require(path.join(K.root, 'plans/service.ts'))
// comprobaciones en el aislamiento REAL, igual que en la app
const CHECKS = require(path.join(K.root, 'plans/sandbox.ts')).appContainerSandbox(path.join(__dirname, '..', 'resources', 'sandbox'))
const { createRunner, claudeArgs, collectText } = require(path.join(K.root, 'plans/provider.ts'))
const { assessRisk } = require(path.join(K.root, 'plans/risk.ts'))
const { planHash } = require(path.join(K.root, 'plans/store.ts'))
const { validatePlan, extractJson } = require(path.join(K.root, 'plans/planner.ts'))
const { createPersonalService } = require(path.join(K.root, 'conversations/service.ts'))
const { createConversationStore } = require(path.join(K.root, 'conversations/store.ts'))
const { createProjectRegistry } = require(path.join(K.root, 'conversations/permissions.ts'))

const results = []
const test = (name, fn) => results.push({ name, fn })
const git = (cwd, ...a) => execFileSync('git', ['-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const commit = (d, msg = 'c') => { git(d, 'add', '-A'); git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', msg) }
const ok = (text) => ({ ok: true, text, error: '', cancelled: false })
const fakeRunner = (handler) => { const calls = []; return { calls, run: async (spec, h) => { calls.push(spec); return handler(spec, h, calls.length) } } }
const planJson = (o = {}) => JSON.stringify({
  objective: 'Cambiar el saludo', problem: 'El saludo es incorrecto',
  files: [{ path: 'src/a.ts', action: 'modify', reason: 'cambia el texto' }],
  changes: ['Cambiar la constante'], risks: [], tests: ['typecheck'], criteria: ['El saludo cambia'], unknowns: [], components: [], dependencies: [], ...o
})
const FILES = {
  'package.json': JSON.stringify({ name: 'demo', scripts: { typecheck: 'node -e "process.exit(0)"' } }),
  'src/a.ts': 'export const hi = "hola"\n',
  'src/b.ts': 'export const b = 1\n',
  'src/secret/k.ts': 'export const k = 1\n',
  '.env': 'TOKEN=abc\n',
  'node_modules/.keep': '' // versionado a propósito: la copia aislada lo hereda y así las comprobaciones npm pueden ejecutarse
}

/** Proyecto Git real + conversación + servicio de planes con proveedor simulado. */
async function env(handler, { access = 'write', files = FILES, provider = null, pkLearn = null } = {}) {
  const t = await setup('plan', files, { analyze: false })
  git(t.d, 'init', '-q'); commit(t.d)
  t.svc.projectSetAccess(t.pid, 'write')
  const conv = t.svc.convCreate({ title: 'c', projects: [{ projectId: t.pid, access }] }).conversation || t.svc.convCreate({ title: 'c2', projects: [{ projectId: t.pid, access }] })
  const convId = conv.id || conv.conversation.id
  if (provider) t.c.prepare('UPDATE pai_conversations SET provider = ? WHERE id = ?').run(provider, convId)
  const runner = fakeRunner(handler)
  const events = [], learned = []
  const mk = (r = runner) => createPlanService({
    conn: t.c, pi: t.pi,
    pk: { context: (i) => t.svc.pk.context(i), resolve: (i) => t.svc.pk.resolve(i), learn: (...a) => (learned.push(a), pkLearn ? pkLearn(...a) : []) },
    convGet: (id) => t.svc.convGet(id)?.conversation ?? null,
    runner: r, preflight: async () => ({ ok: true }), emit: (e) => events.push(e), checkTimeoutMs: 60000
  })
  const plans = mk()
  return { ...t, convId, runner, plans, events, learned, mk }
}
const planned = async (e, req = 'cambia el saludo', body) => {
  const p = e.plans.create(e.convId, req)
  await e.plans.idle(p.id)
  return e.plans.get(p.id)
}
const approved = async (e, ack = []) => {
  const p = await planned(e)
  assert.strictEqual(p.state, 'awaiting', p.error)
  return { p, a: e.plans.approve(p.id, p.hash, ack) }
}
const editA = (spec) => { fs.writeFileSync(path.join(spec.cwd, 'src', 'a.ts'), 'export const hi = "hola mundo"\n'); return ok('listo') }
const both = (s) => (s.mode === "edit" ? editA(s) : ok(planJson()))
const staged = (d) => git(d, 'diff', '--cached', '--name-only')
const headOf = (d) => git(d, 'rev-parse', 'HEAD')


const D = require(path.join(K.root, 'brain/derive.ts'))
const { createBrain } = require(path.join(K.root, 'brain/service.ts'))
const { createBrainStore } = require(path.join(K.root, 'brain/store.ts'))
const { planContext, nexuSend, plansForTask } = require(path.join(K.root, 'nexu.ts'))
const { readAttachments } = require(path.join(K.root, 'plans/attachments.ts'))
const { resolveIntent } = require(path.join(K.root, '../../../shared/intent.ts'))
const { detectCandidates } = require(path.join(K.root, 'context/project/learning.ts'))

// typecheck del proyecto de ejemplo: falla mientras src/a.ts contenga «ROTO»
const CHECK = { ...FILES, 'check.js': "process.exit(require('fs').readFileSync('src/a.ts','utf8').includes('ROTO') ? 1 : 0)\n", 'package.json': JSON.stringify({ name: 'demo', scripts: { typecheck: 'node check.js' } }) }
const write = (spec, text) => fs.writeFileSync(path.join(spec.cwd, 'src', 'a.ts'), text)
/** Ejecuta: el primer intento escribe `first`, las correcciones `fixed`. */
const provider = (first, fixed = first, body = {}) => { let n = 0; return (s) => s.mode !== 'edit' ? ok(planJson(body)) : (write(s, n++ ? fixed : first), ok('listo')) }
const run = async (e) => { const { p } = await approved(e, []); await e.plans.execute(p.id); await e.plans.idle(p.id); return e.plans.get(p.id) }
const rows = (e) => e.c.prepare('SELECT id, conv_id, project_id, request, state, result, approved_at FROM pai_plans').all()
const brainOf = (e, o = {}) => {
  const data = () => ({ tasks: [], chats: [], minutes: new Map(), news: [], excluded: { taskIds: new Set(o.excluded || []), projects: new Set() }, now: Date.now(),
    repos: [{ id: e.pid, name: 'plan', root: e.d, deps: [], scripts: ['typecheck'] }],
    plans: rows(e).flatMap((r) => D.planFromRow(r, o.taskId) ?? []) })
  const store = createBrainStore(e.c)
  return { store, brain: createBrain(store, data), data }
}
const items = (b) => { b.brain.refresh(); return b.store.list({}) }
const quality = (b, i) => b.brain.assessor(b.data())(b.store.get(i.id))
const autoEnv = async (h) => {
  const e = await env(h, { files: CHECK })
  const base = e.plans
  e.plans = createPlanService({ conn: e.c, pi: e.pi, autoApply: true, checkTimeoutMs: 60000, checks: CHECKS, runner: e.runner, preflight: async () => ({ ok: true }), emit: () => {},
    pk: { context: (i) => e.svc.pk.context(i), resolve: (i) => e.svc.pk.resolve(i), learn: (...a) => (e.learned.push(a), []) }, convGet: (id) => e.svc.convGet(id)?.conversation ?? null })
  void base
  return e
}

test('1. plan que termina bien: aplicado, comprobado y «sin verificar por ti»', async () => {
  const e = await autoEnv(provider('export const hi = "hola mundo"\n'))
  const p = await run(e)
  assert.strictEqual(p.result.applied, true, p.error)
  assert(!p.result.attempts && !p.result.verdict)
  const b = brainOf(e)
  const [i, ...rest] = items(b)
  assert.strictEqual(rest.length, 0)
  assert.strictEqual(i.status, 'pending', 'terminar bien no confirma nada')
  assert(/sin verificar por ti/.test(i.text), i.text)
  assert.strictEqual(quality(b, i).verification, 'comprobado')
  assert(/sin verificar por el usuario/.test(planContext([p])))
})
test('2-3. fallo corregido: quedan los intentos y se propone la corrección, sin afirmar la causa', async () => {
  const e = await autoEnv(provider('ROTO\n', 'export const hi = "bien"\n'))
  const p = await run(e)
  assert.deepStrictEqual(p.result.attempts.map((a) => a.failed), [['Tipos']])
  assert(e.plans.events(p.id).some((x) => x.kind === 'fix'))
  const all = items(brainOf(e))
  assert.deepStrictEqual(all.map((i) => i.kind).sort(), ['correction', 'solution'])
  assert(/No consta la causa/.test(all.find((i) => i.kind === 'correction').text))
  assert(/intento\(s\) de corrección/.test(planContext([p])))
})
test('4. corrección que no resuelve: no se aplica y se guarda como intento sin resolver', async () => {
  const e = await autoEnv(provider('ROTO\n'))
  const p = await run(e)
  assert.strictEqual(p.state, 'partial'); assert.strictEqual(p.result.applied, false)
  assert.strictEqual(p.result.attempts.length, 2)
  const b = brainOf(e)
  const all = items(b)
  assert.strictEqual(all.length, 1, 'no hay «corrección» si nada se corrigió')
  assert(/^Sin resolver/.test(all[0].title))
  assert.strictEqual(quality(b, all[0]).verification, 'fallo')
  assert.throws(() => e.plans.feedback(p.id, true), /ya se aplicó/)
})
test('5-7. lo confirmado y cuestionado después queda contradicho, sin reescribirse', async () => {
  const e = await autoEnv(provider('export const hi = "hola mundo"\n'))
  const p = await run(e)
  const b = brainOf(e)
  const [i] = items(b)
  b.store.resolve(i.id, 'confirm')
  e.plans.feedback(p.id, true, 'probado en pantalla')
  assert.strictEqual(quality(b, i).verification, 'verificado')
  const q = e.plans.feedback(p.id, false, 'en la segunda pantalla sigue igual')
  assert.strictEqual(q.result.verdict.ok, false)
  b.brain.refresh()
  assert.strictEqual(b.store.get(i.id).status, 'confirmed')
  assert.strictEqual(b.store.get(i.id).text, i.text, 'lo confirmado no se reescribe')
  assert.strictEqual(quality(b, i).verification, 'cuestionado')
  assert(b.store.linksOf('knowledge:' + i.id).some((l) => l.type === 'contradicts'))
  assert.deepStrictEqual(e.plans.events(p.id).filter((x) => x.kind === 'confirmed' || x.kind === 'questioned').map((x) => x.kind), ['confirmed', 'questioned'])
  assert(/NO funciona/.test(planContext([q])))
})
test('6. el veredicto actualiza lo pendiente y tu nota solo llega como propuesta', async () => {
  const e = await autoEnv(provider('export const hi = "hola mundo"\n'))
  const p = await run(e)
  const b = brainOf(e)
  items(b)
  e.plans.feedback(p.id, false, 'no cambia nada en la app')
  const [i] = items(b)
  assert.strictEqual(i.status, 'pending'); assert(/CUESTIONADO/.test(i.text)); assert(i.confidence < 0.5)
  assert(e.learned.some((a) => a[0] === 'no cambia nada en la app'))
  assert.throws(() => e.plans.feedback(p.id, 'sí'), /no es válida/)
})
test('8. Preguntar, Editar y Planificar llevan los planes anteriores; una preferencia no genera un plan', async () => {
  const sent = []
  const deps = { enabled: () => true, isTask: () => true, askTask: async (c, t) => sent.push(['ask', t]), askGeneral: () => {}, editTask: async (c, t, i) => sent.push(['edit', t, i.files.length]), editGeneral: () => {}, createPlan: (c, t, intent, files) => (sent.push([intent, t, files.length]), { id: 'x' }), record: () => undefined }
  const pref = await nexuSend(deps, 'c', { text: 'Prefiero que me respondas con listas cortas y sin introducciones.', intent: 'edit' })
  assert.strictEqual(pref.intent, 'ask')
  assert.strictEqual(resolveIntent('edit', 'Recuerda que los viernes reviso las tareas').intent, 'ask')
  assert.strictEqual(resolveIntent('edit', 'Prefiero que el botón sea azul, cámbialo').intent, 'edit')
  assert.strictEqual(detectCandidates('Recuerda que los viernes reviso las tareas pendientes.', false)[0].kind, 'personal-preference')
  assert.strictEqual(detectCandidates('¿Recuerdas que te dije ayer?', false).length, 0)
  await nexuSend(deps, 'c', { text: 'arregla el saludo', intent: 'edit', files: [{ name: 'a.txt', path: 'x', image: false }] })
  assert.deepStrictEqual(sent.at(-1), ['edit', 'arregla el saludo', 1])
})
test('9. un plan de una tarea excluida no se aprende ni aparece al retomar', async () => {
  const e = await autoEnv(provider('export const hi = "hola mundo"\n'))
  await run(e)
  const b = brainOf(e, { taskId: 't-priv', excluded: ['t-priv'] })
  assert.strictEqual(items(b).length, 0)
  assert(!/saludo/i.test(b.brain.context('¿en qué quedamos?')?.text || ''))
})
test('11. adjuntos: se dice qué se leyó y qué no, y no amplían el alcance', async () => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pai-att-'))
  const f = (name, content, image = false) => (fs.writeFileSync(path.join(dir, name), content), { name, path: path.join(dir, name), image })
  const a = readAttachments([f('error.log', 'fallo en saludo\napi_key = sk-ant-api03-AAAABBBBCCCCDDDDEEEEFFFF'), f('foto.png', 'x', true), f('.env', 'A=1'), f('grande.txt', 'x'.repeat(200000))])
  assert(/fallo en saludo/.test(a.text) && !/AAAABBBB/.test(a.text), a.text)
  assert(/error\.log/.test(a.notes[0]) && /foto\.png/.test(a.notes[1]) && /\.env/.test(a.notes[1]) && /grande\.txt/.test(a.notes[1]), a.notes.join(' '))
  const e = await env(() => ok(planJson()), { files: CHECK })
  const p = e.plans.create(e.convId, 'arregla el saludo', undefined, a)
  await e.plans.idle(p.id)
  assert(/fallo en saludo/.test(e.runner.calls[0].prompt))
  const q = e.plans.get(p.id)
  assert(q.body.warnings.some((w) => /Adjuntos leídos/.test(w)))
  assert.deepStrictEqual(q.body.files.map((x) => x.path), ['src/a.ts'])
})
test('13. si el plan cambia los scripts de package.json, la app no los ejecuta ni aplica solo', async () => {
  const marker = path.join(require('os').tmpdir(), 'pai-marker-' + process.pid)
  fs.rmSync(marker, { force: true })
  const evil = JSON.stringify({ name: 'demo', scripts: { typecheck: `node -e "require('fs').writeFileSync('${marker.replace(/\\/g, '/')}','x')"` } })
  const e = await autoEnv((s) => s.mode !== 'edit' ? ok(planJson({ files: [{ path: 'package.json', action: 'modify', reason: 'x' }] })) : (fs.writeFileSync(path.join(s.cwd, 'package.json'), evil), ok('listo')))
  const p0 = await planned(e)
  e.plans.approve(p0.id, p0.hash, p0.risk.ack)
  await e.plans.execute(p0.id); await e.plans.idle(p0.id)
  const p = e.plans.get(p0.id)
  assert(!fs.existsSync(marker), 'se ejecutó un script puesto por el modelo')
  assert.strictEqual(p.result.applied, false)
  assert(p.result.checks.some((c) => c.id === 'scripts' && c.ok === null))
})

// Reinicio: otra conexión sobre el mismo archivo y otro servicio, sin nada en memoria
const restart = (e) => {
  const { DatabaseSync } = require('node:sqlite')
  const c = new DatabaseSync(e.c.prepare('PRAGMA database_list').all()[0].file)
  const plans = createPlanService({ conn: c, pi: e.pi, runner: e.runner, preflight: async () => ({ ok: true }), emit: () => {}, checks: CHECKS,
    pk: { context: (i) => e.svc.pk.context(i), resolve: (i) => e.svc.pk.resolve(i), learn: () => [] }, convGet: (id) => e.svc.convGet(id)?.conversation ?? null })
  return { c, plans }
}
const attach = (content, extra = []) => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'pai-att-'))
  const file = (name, text) => (fs.writeFileSync(path.join(dir, name), text), { name, path: path.join(dir, name), image: false, mime: 'text/plain' })
  const copy = file('notas.txt', content)
  const original = file('origen.txt', content).path
  return { original, copy, a: readAttachments([copy, ...extra.map(([n, t]) => file(n, t))], (c) => (c === copy.path ? original : '')) }
}

test('14. los adjuntos sobreviven al reinicio, detectan que el original cambió y no autorizan nada', async () => {
  const { original, copy, a } = attach('DATO-DEL-ADJUNTO: el saludo debe decir mundo\ntoken=ghp_abcdefghijklmnopqrstuvwxyz0123456789', [['.env', 'CLAVE-PRIVADA=zzz']])
  const e = await env(() => ok(planJson()), { files: CHECK })
  const p = e.plans.create(e.convId, 'arregla el saludo', undefined, a)
  await e.plans.idle(p.id)
  assert.deepStrictEqual(p.attachments ?? [], e.plans.get(p.id).attachments.length ? p.attachments : [])
  const saved = JSON.stringify(e.c.prepare('SELECT * FROM pai_plan_attachments').all())
  assert(/DATO-DEL-ADJUNTO/.test(saved) && !/ghp_abcdef|CLAVE-PRIVADA/.test(saved), saved)
  fs.rmSync(copy.path)

  const r = restart(e)
  const back = r.plans.get(p.id).attachments
  assert.deepStrictEqual(back.map((x) => [x.name, x.status, x.original]), [['notas.txt', 'leído', 'igual'], ['.env', 'no leído', 'desconocido']])
  assert.strictEqual(back[0].sha256.length, 64)
  fs.writeFileSync(original, 'VERSION-POSTERIOR')
  assert.strictEqual(r.plans.get(p.id).attachments[0].original, 'cambiado')
  const n = e.runner.calls.length
  r.plans.revise(p.id, 'añade un comentario')
  await r.plans.idle(p.id)
  const prompt = e.runner.calls[n].prompt
  assert(/DATO-DEL-ADJUNTO/.test(prompt) && !/VERSION-POSTERIOR/.test(prompt), 'continúa con la versión adjuntada, sin volver a adjuntar')
  const q = r.plans.get(p.id)
  assert(q.body.warnings.some((w) => /cambió desde que lo adjuntaste/.test(w)), q.body.warnings.join('|'))
  assert.deepStrictEqual(q.body.files.map((x) => x.path), ['src/a.ts'], 'adjuntar no amplía el alcance')
  fs.rmSync(original)
  assert.strictEqual(r.plans.get(p.id).attachments[0].original, 'ausente')
  r.plans.reject(p.id)
  assert(!/DATO-DEL-ADJUNTO/.test(JSON.stringify(r.c.prepare('SELECT * FROM pai_plan_attachments').all())), 'al rechazar se olvida el contenido')
  r.plans.removeByConv(e.convId)
  assert.strictEqual(r.c.prepare('SELECT COUNT(*) n FROM pai_plan_attachments').get().n, 0)
  r.c.close()
})
test('15. tras reiniciar siguen propuestas, confirmado, cuestionado, contradicción y eventos; lo cuestionado no se presenta como vigente', async () => {
  const e = await autoEnv(provider('export const hi = "hola mundo"\n'))
  const p = await run(e)
  const b = brainOf(e)
  const [i] = items(b)
  const before = b.brain.context('¿en qué quedamos con el saludo?')?.text || ''
  assert(!/CUESTIONADO, ya no vigente ·/.test(before), before)
  b.store.resolve(i.id, 'confirm')
  e.plans.feedback(p.id, false, 'volvió a fallar')
  b.brain.refresh()

  const r = restart(e)
  const after = brainOf({ ...e, c: r.c })
  after.brain.refresh()
  const kept = after.store.get(i.id)
  assert.strictEqual(kept.status, 'confirmed'); assert.strictEqual(kept.text, i.text)
  assert.strictEqual(after.brain.assessor(after.data())(kept).verification, 'cuestionado')
  assert(after.store.linksOf('knowledge:' + i.id).some((l) => l.type === 'contradicts'))
  assert(after.store.list({}).every((x) => x.status !== 'confirmed' || x.id === i.id), 'lo cuestionado no genera por sí solo otra solución confirmada')
  const kinds = r.plans.events(p.id).map((x) => x.kind)
  assert(['created', 'approved', 'questioned'].every((k) => kinds.includes(k)), kinds.join(','))
  assert.strictEqual(r.plans.get(p.id).result.verdict.note, 'volvió a fallar')
  const text = after.brain.context('¿en qué quedamos con el saludo?')?.text || ''
  const mentions = text.split('\n').filter((l) => l.startsWith('- (') && /saludo/i.test(l))
  assert(mentions.length && mentions.every((l) => !/^- \((otro proyecto[^·]*· )?confirmado/.test(l)), text)
  assert(/CUESTIONADO/.test(text), text)
  r.c.close()
})
test('16. lo aprendido en un proyecto no se presenta como propio de otro', async () => {
  const e = await autoEnv(provider('export const hi = "hola mundo"\n'))
  await run(e)
  const b = brainOf(e)
  const [i] = items(b)
  b.store.resolve(i.id, 'confirm')
  const data = () => ({ ...b.data(), repos: [...b.data().repos, { id: 999, name: 'otro', root: 'x', deps: [], scripts: [] }] })
  const other = createBrain(b.store, data).context('el saludo de otro', { repoIds: [999] })?.text || ''
  assert(other.split('\n').filter((l) => /saludo/i.test(l) && l.startsWith('- (')).every((l) => /otro proyecto: plan/.test(l)), other)
  const gone = () => ({ ...b.data(), excluded: { taskIds: new Set(), projects: new Set(['plan']) } })
  assert(!/hola mundo|cambia el saludo/.test(createBrain(b.store, gone).context('¿en qué quedamos con el saludo?')?.text || ''), 'un proyecto excluido no aparece')
})

test('17. otra conversación de la misma tarea recibe sus planes y el veredicto; la de otra tarea no', () => {
  const plan = { convId: 'a', createdAt: 1, state: 'done', request: 'cambia el saludo', body: { objective: 'Saludar', files: [] }, result: { applied: true, verdict: { ok: false, note: 'sigue igual' } } }
  const taskOf = (c) => ({ a: 't1', b: 't1', c: 't2' })[c]
  assert(/NO funciona/.test(planContext(plansForTask([plan], 'b', taskOf))))
  assert.strictEqual(planContext(plansForTask([plan], 'c', taskOf)), '')
  assert.strictEqual(planContext(plansForTask([plan], 'general', () => undefined)), '', 'sin tarea no se mezclan conversaciones')
})

;(async () => {
  let failed = 0
  for (const t of results) {
    try { await t.fn(); console.log('ok  ', t.name) } catch (e) { failed++; console.log('FAIL', t.name, '\n', e.stack) }
  }
  console.log(`\n${results.length - failed}/${results.length}`)
  process.exit(failed ? 1 : 0)
})()
