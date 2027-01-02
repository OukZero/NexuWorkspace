// Pruebas de F3.2 · entrega 4 (capa de servicio de los canales IPC personal:conv-* / personal:project-*). Sin Electron ni red: el «CLI» es un script de Node que
// vuelca lo que recibiría el proveedor. Todo en carpetas/bases temporales; no toca `shutoki.db`.
// Uso: node tools/test-personal-ipc.js
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const assert = require('assert')
const { spawn } = require('child_process')
const { DatabaseSync } = require('node:sqlite')

require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const root = path.join(__dirname, '..', 'src', 'main', 'features', 'personal')
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-ipc-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const { createConversationStore } = require(path.join(root, 'conversations/store.ts'))
const { createProjectRegistry } = require(path.join(root, 'conversations/permissions.ts'))
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: path.join(out, 'fake', 'home'), userData: path.join(out, 'fake', 'userdata') }) // F3.2.2: sin configurar no se autoriza nada
const { createPersonalEngine } = require(path.join(root, 'conversations/engine.ts'))
const { createPersonalService } = require(path.join(root, 'conversations/service.ts'))

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
const shutoki = path.join(out, 'shutoki.db')
fs.writeFileSync(shutoki, 'no-tocar')
const shutokiHash = sha(shutoki)

const capture = path.join(out, 'captura.jsonl')
const fake = path.join(out, 'fake-cli.js')
const TOKEN = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
fs.writeFileSync(fake, `
const fs = require('fs')
let s = ''
process.stdin.on('data', (b) => (s += b))
process.stdin.on('end', () => {
  const argv = process.argv.slice(2)
  const sys = fs.readFileSync(argv[argv.indexOf('--append-system-prompt-file') + 1], 'utf8')
  const text = JSON.parse(s).message.content
  fs.appendFileSync(${JSON.stringify(capture)}, JSON.stringify({ argv, text, sys, cwd: process.cwd() }) + '\\n')
  const sid = 'sess-' + Math.random().toString(36).slice(2)
  if (text.includes('MODO-DORMIR')) return setInterval(() => {}, 1000)
  if (text.includes('MODO-FALLA')) { console.error('boom ${TOKEN}'); process.exit(1) }
  const p = (o) => console.log(JSON.stringify(o))
  p({ type: 'stream_event', session_id: sid, event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'RES' } } })
  p({ type: 'assistant', session_id: sid, message: { content: [{ type: 'tool_use', name: 'Read', id: 't1' }, { type: 'text', text: 'RESPUESTA para: ' + text.slice(-30) }] } })
  if (text.includes('MODO-ERROR')) return p({ type: 'result', is_error: true, result: 'sesion vencida', session_id: sid })
  p({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: sid })
})
`)

let n = 0, ids = 0, memMode = 'ok'
const results = []
const test = (name, fn) => results.push([name, fn])
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d }
const caps = () => (fs.existsSync(capture) ? fs.readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const flag = (argv, name) => { const i = argv.indexOf(name); if (i < 0) return null; const v = []; for (let j = i + 1; j < argv.length && !argv[j].startsWith('--'); j++) v.push(argv[j]); return v }
const wait = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 40)) } throw new Error('tiempo agotado esperando') }
const killTree = (c) => { if (c.pid) spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true }) }

const work = dir('work'), tmp = dir('tmp')
function fresh(opts = {}) {
  const c = new DatabaseSync(path.join(out, `m${++n}.db`))
  c.exec('PRAGMA journal_mode = WAL'); c.exec(BASE); migrate(c, MIGRATIONS)
  let clock = 1_000_000
  const store = createConversationStore(c, () => ++clock, () => `conv-${++ids}`)
  const reg = createProjectRegistry(c, () => ++clock)
  const events = []
  const eng = createPersonalEngine({
    conn: c, store,
    spawn: (cmd, cwd) => spawn(cmd, { shell: true, cwd, windowsHide: true }),
    kill: killTree,
    claudeCmd: () => `node "${fake}"`,
    preflight: async () => ({ ok: true }),
    workDir: () => work, tmpDir: () => tmp,
    memory: async () => { if (memMode === 'throw') throw new Error('memoria rota'); return memMode === 'ok' ? { text: '[MEMORIA-NO-CONFIABLE] dato util', used: 1 } : { text: '', used: 0 } },
    emit: (e) => events.push(e),
    ...opts
  })
  const svc = createPersonalService({ conn: c, store, projects: reg, engine: eng })
  return { c, store, reg, eng, events, svc }
}

const proj = dir('mi proyecto'), otro = dir('otro')
const rej = (fn, re) => assert.throws(fn, re || Error)

test('1. proyectos: alta canónica en solo lectura, repetido rechazado, cambio de nivel y baja', () => {
  const { svc } = fresh()
  const p = svc.projectAdd({ path: proj + path.sep + '.' })
  assert.strictEqual(p.access, 'read'); assert.strictEqual(p.path, proj)
  rej(() => svc.projectAdd({ path: proj }), /ya está registrada/)
  assert.strictEqual(svc.projectSetAccess(p.id, 'write').access, 'write')
  assert.strictEqual(svc.projectSetAccess(p.id, 'none').access, 'none')
  assert.strictEqual(svc.projects().length, 1)
  assert.strictEqual(svc.projectRemove(p.id), true)
  assert.strictEqual(svc.projects().length, 0)
  assert(fs.existsSync(proj))
})

test('2. proyectos: argumentos mal formados, rutas peligrosas e ids inválidos se rechazan', () => {
  const { svc } = fresh()
  for (const bad of [null, 'x', 5, [], {}, { path: 5 }, { path: '..\\x' }, { path: 'relativa' }, { path: '\\\\srv\\share' }, { path: path.join(out, 'no-existe') }]) rej(() => svc.projectAdd(bad))
  rej(() => svc.projectAdd({ path: proj, access: 'admin' }))
  const p = svc.projectAdd({ path: proj })
  for (const id of ['1', 1.5, -1, 0, null, {}, NaN]) rej(() => svc.projectSetAccess(id, 'read'))
  rej(() => svc.projectSetAccess(p.id, 'root')); rej(() => svc.projectSetAccess(999, 'read')); rej(() => svc.projectRemove('x'))
})

test('3. conversaciones: crear/leer/listar/actualizar; claves ajenas (state, id, session_id) se descartan al crear', () => {
  const { svc } = fresh()
  const c = svc.convCreate({ title: 'A', state: 'archived', id: 'hack', session_id: 'x', messageCount: 99 })
  assert.strictEqual(c.state, 'active'); assert.notStrictEqual(c.id, 'hack'); assert.strictEqual(c.messageCount, 0)
  const d = svc.convGet(c.id)
  assert.strictEqual(d.conversation.title, 'A'); assert.deepStrictEqual(d.messages, []); assert.strictEqual(d.running, false)
  assert.strictEqual(svc.convGet('no-existe'), null)
  assert.strictEqual(svc.convUpdate(c.id, { title: 'B', goal: 'g', autonomy: 'proposal' }).autonomy, 'proposal')
  assert.strictEqual(svc.convs({ search: 'B' }).length, 1); assert.strictEqual(svc.convs().length, 1)
  for (const bad of ['x', 5, [], true]) { rej(() => svc.convCreate(bad)); rej(() => svc.convs(bad)); rej(() => svc.convUpdate(c.id, bad)) }
  rej(() => svc.convUpdate(c.id, { autonomy: 'total' })); rej(() => svc.convUpdate(c.id, { state: 'otro' }))
})

test('4. identificadores de conversación inválidos se rechazan en todos los canales', () => {
  const { svc } = fresh()
  for (const id of [undefined, null, 5, {}, '', 'x'.repeat(200)]) {
    rej(() => svc.convGet(id), /identificador/); rej(() => svc.convUpdate(id, {}), /identificador/); rej(() => svc.convDelete(id), /identificador/)
    rej(() => svc.convArchive(id), /identificador/); rej(() => svc.convCancel(id), /identificador/); rej(() => svc.convEffective(id), /identificador/)
    rej(() => svc.convSend(id, 'hola'), /identificador/)
  }
  rej(() => svc.convDelete('no-existe'), /no existe/)
})

test('5. el renderer no puede ampliar permisos: efectivo = mínimo(global, pedido) y sin escritura', () => {
  const { svc } = fresh()
  const p = svc.projectAdd({ path: proj }) // global: lectura
  const c = svc.convCreate({ projects: [{ projectId: p.id, access: 'write' }] })
  let e = svc.convEffective(c.id)
  assert.strictEqual(e.folders[0].access, 'read'); assert.strictEqual(e.folders[0].requestedAccess, 'write'); assert.strictEqual(e.writeEnabled, false)
  svc.projectSetAccess(p.id, 'write')
  e = svc.convEffective(c.id); assert.strictEqual(e.folders[0].access, 'write'); assert.strictEqual(e.writeEnabled, false)
  svc.projectSetAccess(p.id, 'none')
  e = svc.convEffective(c.id); assert.strictEqual(e.folders.length, 0); assert.strictEqual(e.skipped.length, 1)
  rej(() => svc.convUpdate(c.id, { projects: [{ projectId: 777, access: 'read' }] }))
  rej(() => svc.convUpdate(c.id, { projects: [{ projectId: p.id, access: 'root' }] }))
  rej(() => svc.convCreate({ projects: [{ path: 'C:\\Windows', access: 'write' }] }))
  assert(!('cli' in e), 'no se exponen los argumentos del proveedor')
})

test('6. enviar: devuelve el mensaje guardado y la respuesta llega por eventos; texto inválido se rechaza', async () => {
  const { svc, store, events } = fresh()
  const c = svc.convCreate()
  for (const t of [undefined, null, 5, {}, '', '   ']) rej(() => svc.convSend(c.id, t))
  rej(() => svc.convSend(c.id, 'x'.repeat(20001)), /demasiado largo/)
  assert.strictEqual(store.messages(c.id).length, 0, 'un envío rechazado no guarda nada')
  const m = svc.convSend(c.id, 'hola IPC')
  assert.strictEqual(m.role, 'user'); assert.deepStrictEqual(svc.convRunning(), [c.id])
  await wait(() => events.some((e) => e.type === 'message' && e.message.role === 'assistant'))
  await wait(() => svc.convRunning().length === 0)
  assert.deepStrictEqual(svc.convGet(c.id).messages.map((x) => x.role), ['user', 'assistant'])
})

test('7. no se elimina ni archiva una conversación en curso; cancelar la libera', async () => {
  const { svc, store, events } = fresh()
  const c = svc.convCreate()
  svc.convSend(c.id, 'MODO-DORMIR')
  await wait(() => caps().some((x) => x.text.includes('MODO-DORMIR')))
  rej(() => svc.convDelete(c.id), /Detén la respuesta/); rej(() => svc.convArchive(c.id), /Detén la respuesta/)
  rej(() => svc.convSend(c.id, 'otra'), /sigue respondiendo/)
  assert.strictEqual(svc.convCancel(c.id), true)
  await wait(() => svc.convRunning().length === 0)
  assert(store.messages(c.id).some((m) => m.role === 'system' && m.text.includes('cancelada')))
  assert.strictEqual(svc.convArchive(c.id).state, 'archived')
  rej(() => svc.convSend(c.id, 'hola'), /archivad/i)
  assert.strictEqual(svc.convArchive(c.id, false).state, 'active')
  rej(() => svc.convArchive(c.id, 'si'))
  assert.strictEqual(svc.convCancel(c.id), false)
  assert.strictEqual(svc.convDelete(c.id), true); assert.strictEqual(svc.convGet(c.id), null)
})

test('8. fallo del turno: no tumba al llamador, queda mensaje de sistema redactado', async () => {
  const { svc, store } = fresh()
  const c = svc.convCreate()
  svc.convSend(c.id, 'MODO-FALLA')
  await wait(() => svc.convRunning().length === 0)
  const sys = store.messages(c.id).filter((m) => m.role === 'system')
  assert(sys.length >= 1); assert(!JSON.stringify(sys).includes(TOKEN))
})

test('9. contextos independientes: una conversación no ve los mensajes de otra', async () => {
  const { svc } = fresh()
  const a = svc.convCreate(), b = svc.convCreate()
  svc.convSend(a.id, 'SECRETO-A-XYZ'); await wait(() => svc.convRunning().length === 0)
  const before = caps().length
  svc.convSend(b.id, 'pregunta B'); await wait(() => svc.convRunning().length === 0)
  assert(!JSON.stringify(caps().slice(before)).includes('SECRETO-A-XYZ'))
  assert(!JSON.stringify(svc.convGet(b.id).messages).includes('SECRETO-A-XYZ'))
})

test('10. shutoki.db intacto', () => {
  assert.strictEqual(sha(shutoki), shutokiHash)
})

;(async () => {
  for (const [name, fn] of results.slice()) {
    try { await fn(); console.log('OK   ' + name) } catch (e) { results.find((r) => r[0] === name).failed = true; console.log('FALLA ' + name + '\n      ' + String(e.stack).split('\n').slice(0, 3).join(' | ')) }
  }
  const bad = results.filter((r) => r.failed).length
  console.log(`\n${results.length - bad}/${results.length} correctas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* WAL abierto en Windows: queda en %TEMP% */ }
  process.exit(bad ? 1 : 0)
})()
