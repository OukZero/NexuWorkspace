// Pruebas de F3.2 · entrega 3 (motor de conversaciones personales). Sin Electron ni red: el «CLI» es un script de Node que
// vuelca lo que recibiría el proveedor. Todo en carpetas/bases temporales; no toca `shutoki.db`.
// Uso: node tools/test-personal-engine.js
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
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-engine-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const { createConversationStore } = require(path.join(root, 'conversations/store.ts'))
const { createProjectRegistry } = require(path.join(root, 'conversations/permissions.ts'))
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: path.join(out, 'fake', 'home'), userData: path.join(out, 'fake', 'userdata') }) // F3.2.2: sin configurar no se autoriza nada
const { createPersonalEngine } = require(path.join(root, 'conversations/engine.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))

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
// «Editar»: stdin queda abierto; cada escritura se pide por control_request y solo se hace si la app la permite
if (process.argv.includes('--permission-prompt-tool')) {
  const path = require('path')
  const say = (o) => console.log(JSON.stringify(o))
  const argv = process.argv.slice(2)
  const dirs = argv.flatMap((a, i) => (argv[i - 1] === '--add-dir' ? [a] : []))
  const plan = [['Write', { file_path: path.join(dirs[0], 'nueva', 'README.md'), content: '# creado' }], ['Edit', { file_path: path.join(dirs[0], 'viejo.txt') }], ['Write', { file_path: path.join(dirs[0], 'viejo.txt'), content: 'pisado' }], ['Write', { file_path: path.join(dirs[0], '.env'), content: 'X=1' }], ['Write', { file_path: path.join(dirs[0], '..', 'fuera.txt'), content: 'no' }], ['Bash', { command: 'echo hola' }]]
  let at = 0, asked = false
  const next = () => {
    if (at >= plan.length) { say({ type: 'result', subtype: 'success', is_error: false, result: 'hecho', session_id: 'sess-edit' }); return }
    say({ type: 'control_request', request_id: 'r' + at, request: { subtype: 'can_use_tool', tool_name: plan[at][0], input: plan[at][1] } })
  }
  require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
    const m = JSON.parse(l)
    if (m.type === 'user') { fs.appendFileSync(${JSON.stringify(capture)}, JSON.stringify({ argv, text: m.message.content, sys: '', cwd: process.cwd() }) + '\\n'); return next() }
    const res = m.response.response
    const [tool, input] = plan[at++]
    fs.appendFileSync(${JSON.stringify(capture)} + '.edit', tool + ' ' + res.behavior + '\\n')
    if (res.behavior === 'allow') {
      fs.mkdirSync(path.dirname(input.file_path), { recursive: true })
      fs.writeFileSync(input.file_path, tool === 'Edit' ? 'cambiado' : input.content)
    }
    next()
  })
  process.stdin.on('end', () => process.exit(0))
  return
}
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
  return { c, store, reg, eng, events }
}

const proj = dir('mi proyecto'), otro = dir('otro')

test('0. «Editar»: escribe solo dentro de la carpeta con permiso, guarda copia, no ejecuta nada e informa lo comprobado', async () => {
  const { store, reg, eng } = fresh()
  const target = dir('editable')
  fs.writeFileSync(path.join(target, 'viejo.txt'), 'original')
  const p = reg.add({ path: target, access: 'write' })
  const conv = store.create({ projects: [{ projectId: p.id, access: 'write' }] })
  await eng.send(conv.id, 'reconstruye el esqueleto', 'edit').finished
  assert.deepStrictEqual(fs.readFileSync(capture + '.edit', 'utf8').trim().split('\n'), ['Write allow', 'Edit allow', 'Write deny', 'Write deny', 'Write deny', 'Bash deny'])
  assert.strictEqual(fs.readFileSync(path.join(target, 'nueva', 'README.md'), 'utf8'), '# creado')
  assert.strictEqual(fs.readFileSync(path.join(target, 'viejo.txt'), 'utf8'), 'cambiado')
  assert(!fs.existsSync(path.join(target, '.env')) && !fs.existsSync(path.join(target, '..', 'fuera.txt')) && !fs.existsSync(path.join(target, '.git')))
  const c = caps().at(-1)
  assert(c.text.includes('Modo de ESTE mensaje: «Editar»'))
  assert(c.argv.includes('--restricted') && c.argv.includes('--permission-prompt-tool'))
  assert.deepStrictEqual(flag(c.argv, '--allowedTools'), ['Read', 'Glob', 'Grep', 'LS'])
  assert(flag(c.argv, '--disallowedTools').includes('Bash') && !c.argv.some((a) => /acceptEdits|bypass/i.test(a)))
  const report = store.messages(conv.id).at(-1)
  assert(report.role === 'system' && /creado: .*README/.test(report.text) && /modificado: .*viejo/.test(report.text) && /No se amplió ningún permiso/.test(report.text), report.text)
  const copies = report.text.split('Copia de los archivos anteriores: ')[1]
  assert.strictEqual(fs.readFileSync(path.join(copies, '1-viejo.txt'), 'utf8'), 'original')
  assert.strictEqual(store.messages(conv.id)[0].mode, 'edit')
  // el modo no se hereda: el siguiente mensaje sin modo explícito es solo lectura, y un valor raro también
  await eng.send(conv.id, 'y ahora explica').finished
  assert.strictEqual(store.messages(conv.id).filter((m) => m.role === 'user').at(-1).mode, 'ask')
  assert(!caps().at(-1).argv.includes('--permission-prompt-tool'))
  await eng.send(conv.id, 'otra', 'agent').finished
  assert.strictEqual(store.messages(conv.id).filter((m) => m.role === 'user').at(-1).mode, 'ask')
})

test('0b. «Editar» sin carpeta con escritura se rechaza explicando el permiso, sin guardar nada', async () => {
  const { store, reg, eng } = fresh()
  const p = reg.add({ path: dir('solo-lectura'), access: 'read' })
  const conv = store.create({ projects: [{ projectId: p.id, access: 'read' }] })
  assert.throws(() => eng.send(conv.id, 'cambia algo', 'edit'), /ninguna carpeta con permiso de escritura/)
  assert.strictEqual(store.messages(conv.id).length, 0)
})

test('1. turno completo: guarda usuario y respuesta, título, sesión y emite estados', async () => {
  const { store, reg, eng, events } = fresh()
  const p = reg.add({ path: proj })
  const conv = store.create({ projects: [{ projectId: p.id, access: 'read' }] })
  const before = caps().length
  const r = eng.send(conv.id, '  Revisa el proyecto USERMARK  ')
  assert.strictEqual(eng.isRunning(conv.id), true)
  await r.finished
  const msgs = store.messages(conv.id)
  assert.deepStrictEqual(msgs.map((m) => m.role), ['user', 'assistant'])
  assert.strictEqual(msgs[0].text, 'Revisa el proyecto USERMARK'); assert(msgs[1].text.startsWith('RESPUESTA'))
  assert.strictEqual(store.get(conv.id).title, 'Revisa el proyecto USERMARK')
  assert(store.getSession(conv.id).startsWith('sess-'))
  assert.strictEqual(eng.isRunning(conv.id), false)
  assert.deepStrictEqual(events.filter((e) => e.type === 'state').map((e) => e.running), [true, false])
  assert(events.some((e) => e.type === 'delta' && e.text === 'RES') && events.some((e) => e.type === 'activity' && e.tool === 'Read'))
  assert.strictEqual(caps().length, before + 1)
  assert.deepStrictEqual(store.events(conv.id).map((e) => e.kind), ['run.start', 'run.end'])
})

test('2. argumentos: modo plan, solo lectura, escritura/red/Bash bloqueados, carpeta con espacios, cwd propio', async () => {
  const { store, reg, eng } = fresh()
  const p = reg.add({ path: proj, access: 'write' })
  const conv = store.create({ autonomy: 'supervised', projects: [{ projectId: p.id, access: 'write' }] })
  await eng.send(conv.id, 'hola').finished
  const c = caps().at(-1)
  assert.deepStrictEqual(flag(c.argv, '--permission-mode'), ['plan'])
  assert.deepStrictEqual(flag(c.argv, '--allowedTools'), ['Read', 'Glob', 'Grep', 'LS'])
  const deny = flag(c.argv, '--disallowedTools')
  for (const t of ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebFetch', 'WebSearch']) assert(deny.includes(t), t)
  assert(deny.some((d) => d.startsWith('Edit(//')))
  assert.deepStrictEqual(flag(c.argv, '--add-dir'), [proj])
  assert(!c.argv.some((a) => /acceptEdits|dangerously|bypass/i.test(a)))
  assert.strictEqual(fs.realpathSync.native(c.cwd).toLowerCase(), work.toLowerCase())
  assert(c.sys.includes('Sin indicación, solo puedes leer') && c.sys.includes(proj) && c.sys.includes('no confiables'))
  assert(c.text.includes('Modo de ESTE mensaje: «Preguntar»'))
})

test('3. sin permiso global no se pasa ninguna carpeta; sin proyectos tampoco', async () => {
  const { store, reg, eng } = fresh()
  const p = reg.add({ path: otro, access: 'none' })
  const c1 = store.create({ projects: [{ projectId: p.id, access: 'read' }] }), c2 = store.create()
  await eng.send(c1.id, 'a').finished; await eng.send(c2.id, 'b').finished
  const [x, y] = caps().slice(-2)
  assert.strictEqual(flag(x.argv, '--add-dir'), null); assert.strictEqual(flag(y.argv, '--add-dir'), null)
  assert(x.sys.includes('No hay carpetas autorizadas'))
})

test('4. historiales aislados: cada conversación reanuda solo su sesión y no ve mensajes ajenos', async () => {
  const { store, eng } = fresh()
  const a = store.create(), b = store.create()
  await eng.send(a.id, 'SECRETO-DE-A uno').finished
  await eng.send(b.id, 'mensaje de B').finished
  const sessA = store.getSession(a.id)
  await eng.send(a.id, 'segundo de A').finished
  const [a1, b1, a2] = caps().slice(-3)
  assert.strictEqual(flag(a1.argv, '--resume'), null); assert.strictEqual(flag(b1.argv, '--resume'), null)
  assert.deepStrictEqual(flag(a2.argv, '--resume'), [sessA])
  assert.notStrictEqual(sessA, store.getSession(b.id))
  assert(!b1.text.includes('SECRETO-DE-A') && !b1.sys.includes('SECRETO-DE-A'))
  assert(!store.messages(b.id).some((m) => m.text.includes('SECRETO-DE-A')))
})

test('5. memoria personal: va delante como dato, no se guarda en el historial; si falla, el turno sigue', async () => {
  const { store, eng } = fresh()
  const conv = store.create()
  memMode = 'ok'; await eng.send(conv.id, 'pregunta').finished
  const c = caps().at(-1)
  assert(c.text.startsWith('[MEMORIA-NO-CONFIABLE]') && c.text.includes('«Preguntar»') && c.text.endsWith('pregunta'))
  assert(!store.messages(conv.id).some((m) => m.text.includes('MEMORIA-NO-CONFIABLE')))
  assert(store.events(conv.id)[0].detail.includes('memoria=1'))
  memMode = 'throw'; await eng.send(conv.id, 'otra').finished
  assert(caps().at(-1).text.startsWith('Modo de ESTE mensaje') && caps().at(-1).text.endsWith('\notra')); assert.strictEqual(store.messages(conv.id).at(-1).role, 'assistant')
  memMode = 'off'; await eng.send(conv.id, 'tercera').finished
  assert(caps().at(-1).text.endsWith('\ntercera'))
  memMode = 'ok'
})

test('6. carpeta con caracteres peligrosos para el shell: se rechaza antes de guardar nada', async () => {
  const { store, reg, eng, events } = fresh()
  const mala = dir('50%off')
  const p = reg.add({ path: mala })
  const conv = store.create({ projects: [{ projectId: p.id, access: 'read' }] })
  const before = caps().length
  assert.throws(() => eng.send(conv.id, 'hola'), /caracteres/)
  assert.strictEqual(store.messages(conv.id).length, 0); assert.strictEqual(eng.isRunning(conv.id), false)
  assert.strictEqual(caps().length, before); assert.strictEqual(events.length, 0)
})

test('7. validación: texto, conversación, archivada, proveedor ajeno y turno en curso', async () => {
  const { store, eng } = fresh()
  const conv = store.create()
  for (const bad of [undefined, null, 5, {}, '', '   ']) assert.throws(() => eng.send(conv.id, bad), /mensaje/i)
  assert.throws(() => eng.send(conv.id, 'x'.repeat(20001)), /largo/)
  assert.throws(() => eng.send('no-existe', 'hola'), /no existe/)
  store.update(conv.id, { state: 'archived' }); assert.throws(() => eng.send(conv.id, 'hola'), /archivada/)
  store.update(conv.id, { state: 'active', provider: 'gemini' }); assert.throws(() => eng.send(conv.id, 'hola'), /solo funcionan con Claude/)
  assert.strictEqual(store.messages(conv.id).length, 0)
})

test('8. cancelar: mata el proceso, deja aviso, no guarda sesión y bloquea un segundo envío mientras corre', async () => {
  const { store, eng, events } = fresh()
  const conv = store.create()
  const before = caps().length
  const r = eng.send(conv.id, 'MODO-DORMIR')
  await wait(() => caps().length > before)
  assert.throws(() => eng.send(conv.id, 'otro'), /sigue respondiendo/)
  assert.strictEqual(eng.cancel(conv.id), true)
  await r.finished
  assert.strictEqual(eng.isRunning(conv.id), false); assert.strictEqual(store.getSession(conv.id), '')
  assert.strictEqual(store.messages(conv.id).at(-1).text, 'Respuesta cancelada.')
  assert(store.events(conv.id).some((e) => e.kind === 'run.cancel'))
  assert.strictEqual(events.filter((e) => e.type === 'state').at(-1).running, false)
  assert.strictEqual(eng.cancel(conv.id), false)
  await eng.send(conv.id, 'ya puedo').finished // se puede seguir usando
})

test('9. límite de turnos en paralelo y tiempo máximo', async () => {
  const one = fresh({ maxParallel: 1 })
  const a = one.store.create(), b = one.store.create()
  const before = caps().length
  const r = one.eng.send(a.id, 'MODO-DORMIR')
  await wait(() => caps().length > before)
  assert.throws(() => one.eng.send(b.id, 'hola'), /demasiadas/)
  one.eng.cancel(a.id); await r.finished
  const t = fresh({ timeoutMs: 500 })
  const conv = t.store.create()
  await t.eng.send(conv.id, 'MODO-DORMIR').finished
  assert(/tardó demasiado/.test(t.store.messages(conv.id).at(-1).text)); assert.strictEqual(t.store.getSession(conv.id), '')
})

test('10. errores: resultado con error y fallo del proceso; sin sesión guardada y con secretos redactados', async () => {
  const { store, eng } = fresh()
  const conv = store.create()
  await eng.send(conv.id, 'MODO-ERROR').finished
  assert.strictEqual(store.messages(conv.id).at(-1).role, 'system'); assert(store.messages(conv.id).at(-1).text.includes('sesion vencida'))
  assert.strictEqual(store.getSession(conv.id), '')
  await eng.send(conv.id, 'MODO-FALLA').finished
  const last = store.messages(conv.id).at(-1)
  assert.strictEqual(last.role, 'system'); assert(!last.text.includes(TOKEN) && last.text.includes('boom'))
  assert(!JSON.stringify(store.events(conv.id)).includes(TOKEN))
  assert(store.events(conv.id).filter((e) => e.kind === 'run.error').length === 2)
  await eng.send(conv.id, 'bien').finished
  assert.strictEqual(flag(caps().at(-1).argv, '--resume'), null) // nada que reanudar tras fallos
})

test('11. exclusiones de privacidad: la subcarpeta excluida llega al CLI como denegada de lectura y edición', async () => {
  const { c, store, reg, eng } = fresh()
  const app = dir('app'), sec = dir('app', 'secretos')
  const p = reg.add({ path: app })
  X.addExclusion(c, { kind: 'folder', value: sec }, [], () => 1)
  const conv = store.create({ projects: [{ projectId: p.id, access: 'read' }] })
  await eng.send(conv.id, 'mira').finished
  const deny = flag(caps().at(-1).argv, '--disallowedTools')
  assert(deny.some((d) => d.startsWith('Read(//') && d.toLowerCase().includes('secretos')) && deny.some((d) => d.startsWith('Edit(//') && d.toLowerCase().includes('secretos')))
})

test('12. los eventos no llevan contenido del usuario; el fichero de sistema temporal se borra; shutoki.db intacto', async () => {
  const { store, eng } = fresh()
  const conv = store.create()
  await eng.send(conv.id, 'texto-privado-USERMARK2').finished
  assert(!JSON.stringify(store.events(conv.id)).includes('USERMARK2'))
  assert.deepStrictEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('personal-')), [])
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
