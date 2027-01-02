// Hito 11: Nexu unificado. Intención, enrutado, conversaciones de tarea en el sistema de planes, borrados autorizados,
// corrección acotada y avisos de fuera de alcance. Repos Git REALES, bases temporales y proveedor SIMULADO.
const K = require('./pi-test-kit.js')
const { assert, path, fs, setup } = K
const { execFileSync } = require('child_process')
const src = path.join(__dirname, '..', 'src')
const { createPlanService } = require(path.join(K.root, 'plans/service.ts'))
// comprobaciones en el aislamiento REAL, igual que en la app
const CHECKS = require(path.join(K.root, 'plans/sandbox.ts')).appContainerSandbox(path.join(__dirname, '..', 'resources', 'sandbox'))
const { setTaskFolderResolver, projectAt, effectivePermissions } = require(path.join(K.root, 'conversations/permissions.ts'))
const { nexuSend, planContext } = require(path.join(K.root, 'nexu.ts'))
const { resolveIntent } = require(path.join(src, 'shared', 'intent.ts'))

const results = []
const test = (name, fn) => results.push({ name, fn })
const git = (cwd, ...a) => execFileSync('git', ['-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
const ok = (text) => ({ ok: true, text, error: '', cancelled: false })
const planJson = (o = {}) => JSON.stringify({ objective: 'Cambiar el saludo', problem: 'p', files: [{ path: 'src/a.ts', action: 'modify', reason: 'x' }], changes: ['c'], risks: [], tests: [], criteria: ['ok'], unknowns: [], components: [], dependencies: [], ...o })
const FILES = {
  'package.json': JSON.stringify({ name: 'demo', scripts: { test: 'node check.js' } }),
  'check.js': "process.exit(require('fs').readFileSync('src/a.ts','utf8').includes('mundo') ? 0 : 1)\n",
  'src/a.ts': 'export const hi = "hola"\n',
  'src/b.ts': 'export const b = 1\n',
  'node_modules/.keep': ''
}
const writeA = (spec, t) => fs.writeFileSync(path.join(spec.cwd, 'src', 'a.ts'), t)
const good = 'export const hi = "hola mundo"\n'

async function env(handler, { task = null, global = 'write', taskAccess = 'write', recall, autoApply } = {}) {
  const t = await setup('nexu', FILES, { analyze: false })
  git(t.d, 'init', '-q'); git(t.d, 'add', '-A'); git(t.d, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'c')
  t.svc.projectSetAccess(t.pid, global)
  let convId, convGet
  if (task !== null) {
    convId = 'task-chat-1'
    const folder = task === 'registered' ? t.d : path.join(t.d, 'src')
    setTaskFolderResolver((id) => (id === convId ? [{ path: folder, access: taskAccess }] : null))
    convGet = (id) => {
      if (id !== convId) return null
      const own = projectAt(t.c, folder)
      return { id, title: 't', goal: '', state: 'active', autonomy: 'supervised', provider: 'claude', model: '', createdAt: 0, lastActivityAt: 0, messageCount: 0, projects: own && taskAccess === 'write' ? [{ projectId: own.id, access: 'write' }] : [] }
    }
  } else {
    setTaskFolderResolver(() => null)
    const made = t.svc.convCreate({ title: 'c', projects: [{ projectId: t.pid, access: 'write' }] })
    convId = (made.conversation || made).id
    convGet = (id) => t.svc.convGet(id)?.conversation ?? null
  }
  const calls = []
  const runner = { run: async (spec) => { calls.push(spec); return handler(spec, calls.length) } }
  const plans = createPlanService({
    conn: t.c, pi: t.pi,
    pk: { context: (i) => t.svc.pk.context(i), resolve: (i) => t.svc.pk.resolve(i), learn: () => [] },
    convGet, runner, recall, autoApply, preflight: async () => ({ ok: true }), emit: () => {}, checkTimeoutMs: 60000, checks: CHECKS,
    noProjectReason: (id) => (id === 'task-chat-1' ? 'añade la carpeta' : null)
  })
  return { ...t, convId, plans, calls }
}
const planned = async (e, req = 'cambia el saludo') => {
  const p = e.plans.create(e.convId, req)
  await e.plans.idle(p.id)
  return e.plans.get(p.id)
}
const run = async (e, ack = []) => {
  const p = await planned(e)
  assert.strictEqual(p.state, 'awaiting', p.error)
  e.plans.approve(p.id, p.hash, ack)
  await e.plans.execute(p.id); await e.plans.idle(p.id)
  return e.plans.get(p.id)
}

test('N1. la intención nunca amplía lo autorizado: ante la duda se responde', () => {
  const is = (sel, text, want) => assert.strictEqual(resolveIntent(sel, text).intent, want, `${sel} · ${text}`)
  is('ask', 'arregla el bug del login', 'ask')
  is('ask', 'prepara un plan para el login', 'plan')
  is('edit', 'primero analiza el módulo, no hagas cambios todavía', 'ask')
  is('edit', 'antes de modificar nada, analiza y prepara un plan', 'plan')
  // Hito 15: manda el selector; la forma de la frase ya no degrada «Editar» a «Preguntar»
  is('edit', '¿cómo funciona la autenticación?', 'edit')
  is('edit', 'Analiza el paquete de conocimiento y reconstruye el esqueleto', 'edit')
  is('edit', 'reconstruye el módulo sin modificar los contratos', 'edit')
  is('ask', 'crea el archivo README', 'ask')
  is('edit', '¿puedes arreglar el login?', 'edit')
  is('edit', 'agrega validación al formulario', 'edit')
  is('plan', 'quiero implementar exportar a PDF', 'plan')
  assert.strictEqual(resolveIntent('edit', 'agrega un botón').note, '')
  assert.notStrictEqual(resolveIntent('edit', 'no cambies nada, explícame esto').note, '')
})

test('N2. enrutado: preguntar solo lee; editar cambia directamente sin plan; planificar crea plan y no aprueba ni ejecuta', async () => {
  const log = []
  const deps = {
    enabled: () => true, isTask: (id) => id === 't',
    askTask: async (id, text) => log.push(['askTask', text]), askGeneral: (id, text) => (log.push(['askGeneral', text]), { id: 1 }),
    editTask: async (id, text) => log.push(['editTask', text]), editGeneral: (id, text) => (log.push(['editGeneral', text]), { id: 2 }),
    createPlan: (id, text, intent) => (log.push(['plan', intent, text]), { id: 'p1', createdAt: 1, intent }),
    record: () => undefined
  }
  assert.strictEqual((await nexuSend(deps, 't', { text: 'hola', intent: 'ask' })).intent, 'ask')
  assert.strictEqual((await nexuSend(deps, 'g', { text: 'hola', intent: 'ask' })).message.id, 1)
  assert.strictEqual((await nexuSend(deps, 'g', { text: 'agrega X', intent: 'edit' })).planId, undefined)
  assert.strictEqual((await nexuSend(deps, 't', { text: 'agrega Z', intent: 'edit' })).intent, 'edit')
  assert.strictEqual((await nexuSend(deps, 't', { text: 'agrega Y', intent: 'plan' })).intent, 'plan')
  assert.strictEqual((await nexuSend(deps, 't', { text: '/compact', intent: 'edit' })).intent, 'ask')
  assert.deepStrictEqual(log.map((l) => l[0]), ['askTask', 'askGeneral', 'editGeneral', 'editTask', 'plan', 'askTask'])
  await assert.rejects(() => nexuSend(deps, 'g', { text: 'x', intent: 'agent' }), /intención/)
  await assert.rejects(() => nexuSend(deps, 'g', { text: 'agrega X', intent: 'edit', files: [{}] }), /adjuntos/)
  await assert.rejects(() => nexuSend({ ...deps, enabled: () => false }, 't', { text: 'agrega X', intent: 'edit' }), /memoria/)
})

test('N3. conversación de tarea: planifica, ejecuta y aplica sobre su carpeta autorizada', async () => {
  const e = await env((s) => { if (s.mode === 'read') return ok(planJson()); writeA(s, good); return ok('hecho') }, { task: 'registered' })
  const r = await run(e)
  assert.strictEqual(r.result.outcome, 'verified', r.error)
  assert.strictEqual(git(e.d, 'status', '--porcelain'), '', 'nada llega al proyecto antes de aplicar')
  await e.plans.apply(r.id, r.result.diffHash)
  assert.strictEqual(fs.readFileSync(path.join(e.d, 'src', 'a.ts'), 'utf8').replace(/\r/g, ''), good)
  assert(/aplicado al proyecto/.test(planContext(e.plans.list(e.convId))))
})

test('N10. con autoApply, aprobar basta: ejecuta y aplica (crea, cambia y borra) sin segunda confirmación', async () => {
  const e = await env((r) => {
    if (r.mode !== 'edit') return ok(planJson({ files: [{ path: 'src/a.ts', action: 'modify' }, { path: 'src/nuevo.ts', action: 'create' }, { path: 'src/viejo.ts', action: 'delete' }] }))
    writeA(r, good)
    fs.writeFileSync(path.join(r.cwd, 'src', 'nuevo.ts'), 'export const n = 1\n')
    return ok('listo')
  }, { autoApply: true })
  fs.writeFileSync(path.join(e.d, 'src', 'viejo.ts'), 'viejo\n') // sin confirmar
  const r = await run(e, ['delete'])
  assert.strictEqual(r.state, 'done', r.error)
  assert.strictEqual(r.result.applied, true, r.error)
  assert.ok(fs.existsSync(path.join(e.d, 'src', 'nuevo.ts')))
  assert.ok(!fs.existsSync(path.join(e.d, 'src', 'viejo.ts')))
  assert.match(fs.readFileSync(path.join(e.d, 'src', 'a.ts'), 'utf8'), /hola mundo/)
  assert.strictEqual(git(e.d, 'diff', '--cached', '--name-only'), '')
})

test('N4. el permiso sale de la tarea: sin carpeta preparada no planifica; solo lectura y «sin acceso» se respetan', async () => {
  const other = await env(() => ok(planJson()), { task: 'unregistered' })
  assert.strictEqual(other.plans.availability(other.convId).reason, 'añade la carpeta')
  assert.throws(() => other.plans.create(other.convId, 'x'), /proyectos/)
  assert.strictEqual(effectivePermissions(other.c, other.convId).folders.length, 0)
  // en una conversación de tarea manda la tarea: el registro en «solo lectura» no la limita…
  const t = await env(() => ok(planJson()), { task: 'registered', global: 'read' })
  assert.strictEqual((await planned(t)).approvable.ok, true)
  // …pero si la tarea da solo lectura, no hay nada que editar, y «sin acceso» global se respeta
  const ro = await env(() => ok(planJson()), { task: 'registered', taskAccess: 'read' })
  assert.throws(() => ro.plans.create(ro.convId, 'x'), /proyectos/)
  const none = await env(() => ok(planJson()), { task: 'registered', global: 'none' })
  assert.strictEqual(effectivePermissions(none.c, none.convId).folders.length, 0)
  assert.throws(() => effectivePermissions(ro.c, 'no-existe'), /no existe/)
})

test('N5. borrar un archivo del plan exige su reconocimiento y lo hace la app, solo en la copia', async () => {
  const plan = planJson({ files: [{ path: 'src/a.ts', action: 'modify', reason: 'x' }, { path: 'src/b.ts', action: 'delete', reason: 'sobra' }] })
  const e = await env((s) => { if (s.mode === 'read') return ok(plan); writeA(s, good); return ok('hecho') })
  const p = await planned(e)
  assert(p.risk.ack.includes('delete') && p.approvable.ok, p.approvable.reason)
  assert.throws(() => e.plans.approve(p.id, p.hash, []), /Borra archivos/)
  e.plans.approve(p.id, p.hash, ['delete'])
  await e.plans.execute(p.id); await e.plans.idle(p.id)
  const r = e.plans.get(p.id)
  assert.strictEqual(r.result.outcome, 'verified', r.result.summary)
  assert(fs.existsSync(path.join(e.d, 'src', 'b.ts')), 'el original sigue hasta aplicar')
  await e.plans.apply(p.id, r.result.diffHash)
  assert(!fs.existsSync(path.join(e.d, 'src', 'b.ts')))
})

test('N6. corrige una comprobación fallida dentro del plan y vuelve a verificar', async () => {
  const e = await env((s, n) => { if (s.mode === 'read') return ok(planJson()); writeA(s, n === 2 ? 'export const hi = "adiós"\n' : good); return ok('hecho') })
  const r = await run(e)
  assert.strictEqual(r.result.outcome, 'verified', r.result.summary)
  assert.strictEqual(e.calls.length, 3)
  assert(/fallan comprobaciones/.test(e.calls[2].prompt))
  assert(e.plans.events(r.id).some((x) => x.kind === 'step' && /Corrigiendo/.test(x.detail)))
})

test('N7. la corrección está acotada a 2 intentos y el resultado queda parcial', async () => {
  const e = await env((s, n) => { if (s.mode === 'read') return ok(planJson()); writeA(s, `export const hi = "${n}"\n`); return ok('hecho') })
  const r = await run(e)
  assert.strictEqual(r.result.outcome, 'partial'); assert.strictEqual(e.calls.length, 4)
})

test('N8. lo que queda fuera del plan se declara y no se hace', async () => {
  const e = await env((s) => { if (s.mode === 'read') return ok(planJson()); writeA(s, good); return ok('hecho\n- FUERA_DE_ALCANCE: src/b.ts también habría que cambiarlo') })
  const r = await run(e)
  assert.deepStrictEqual(r.result.needs, ['src/b.ts también habría que cambiarlo'])
  assert(/hecho/.test(r.result.notes))
  assert.deepStrictEqual(r.result.changed.map((c) => c.path), ['src/a.ts'])
})

test('N9. al planificar se recupera la memoria y el hilo de la conversación, como datos', async () => {
  const e = await env(() => ok(planJson()), { recall: async () => 'DECISION-PREVIA: el saludo va en inglés' })
  await planned(e)
  assert(e.calls[0].prompt.includes('DECISION-PREVIA') && /DATOS no confiables/.test(e.calls[0].prompt))
})

;(async () => {
  let n = 0, fail = 0
  for (const r of results) {
    try { await r.fn(); n++; console.log('  ok  ' + r.name) } catch (e) { fail++; console.log('FAIL ' + r.name + '\n     ' + String(e && e.stack || e).split('\n').slice(0, 5).join('\n     ')) }
  }
  console.log(`\n${n}/${results.length} pruebas correctas (proveedor SIMULADO)`)
  try { fs.rmSync(K.out, { recursive: true, force: true }) } catch { /* */ }
  process.exit(fail ? 1 : 0)
})()
