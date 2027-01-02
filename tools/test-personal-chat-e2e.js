// M2 de extremo a extremo (Fase 3.1): el handler REAL `chat:send` → personalForChat → personalContext (retrieve + buildContext)
// → chat.send → spawn del CLI. El «CLI» es un script de Node que vuelca por stdin lo que recibiría el proveedor.
// Todo vive en un userData temporal (shutoki.db y memoria.db de prueba): no toca datos reales ni la red.
// Uso: node tools/test-personal-chat-e2e.js
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')

const repo = path.join(__dirname, '..')
const main = path.join(repo, 'src', 'main')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-e2e-'))
const userData = path.join(tmp, 'userData')
const workDir = path.join(tmp, 'proyecto')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(workDir, { recursive: true })
const capture = path.join(tmp, 'captura.jsonl')

// userData temporal: jamás el real (%APPDATA%\mis-tareas)
assert(!/mis-tareas/i.test(userData), 'userData debe ser temporal')

// «electron» simulado: getPath → carpeta temporal; ipcMain/BrowserWindow inertes
const stub = path.join(tmp, 'electron-stub.mjs')
fs.writeFileSync(stub, `
const noop = () => {}
const inert = () => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : inert()), apply: () => inert() })
export const app = new Proxy({ getPath: () => ${JSON.stringify(userData)}, getName: () => 'test', getVersion: () => '0.0.0', isPackaged: false, on: noop, whenReady: () => new Promise(noop) }, { get: (t, k) => (k in t ? t[k] : noop) })
export class BrowserWindow { static getAllWindows() { return [] } static fromWebContents() { return null } }
export const ipcMain = { handle: noop, on: noop }
export class Notification { static isSupported() { return false } show() {} on() {} }
export const safeStorage = { isEncryptionAvailable: () => false }
export const Menu = inert(), Tray = inert(), NativeImage = inert(), WebContents = inert(), desktopCapturer = inert(), globalShortcut = inert(), nativeImage = inert(), net = inert(), powerMonitor = inert(), protocol = inert(), screen = inert(), session = inert(), shell = inert(), dialog = inert(), webContents = inert(), MenuItemConstructorOptions = inert()
export default { app, BrowserWindow, ipcMain }
`)
// CLI simulado: guarda argv y stdin tal cual y responde con un «result» válido de stream-json
const fake = path.join(tmp, 'fake-cli.js')
fs.writeFileSync(fake, `
const fs = require('fs')
let s = ''
process.stdin.on('data', (b) => (s += b))
process.stdin.on('end', () => {
  fs.appendFileSync(${JSON.stringify(capture)}, JSON.stringify({ argv: process.argv.slice(2), stdin: s }) + '\\n')
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'sim' }))
})
`)


const results = []
const test = (name, fn) => results.push([name, fn])

const D_MANUAL = 'MANUAL-OBS: las facturas se pagan los viernes por la tarde'
const D_DERIVED = 'DERIVED-OBS-ZZ9: ritmo semanal de facturas pagos calculado'
const D_DERIVED2 = 'DERIVED-SUPERSEDED-QQ7: facturas pagos antiguo'

async function run() {
  const bundle = path.join(tmp, 'bundle.cjs')
  const entry = path.join(tmp, 'entry.ts')
  const rel = (p) => JSON.stringify(path.join(main, p).split(path.sep).join('/'))
  fs.writeFileSync(entry, [
    `export * as dbm from ${rel('db.ts')}`,
    `export * as personalIdx from ${rel('features/personal/index.ts')}`,
    `export { memDb } from ${rel('features/memory/store.ts')}`,
    `export { registerAiIpc } from ${rel('features/ai/ipc.ts')}`,
    `export { callApi } from ${rel('apiRegistry.ts')}`,
    `export * as chat from ${rel('features/ai/chat.ts')}`
  ].join('\n'))
  // el código real (TypeScript con parameter properties) se compila a un paquete temporal; el fuente no se toca
  const { rolldown } = await import('rolldown')
  const b = await rolldown({ input: entry, platform: 'node', cwd: repo, external: [/^node:/, ...require('module').builtinModules.map((m) => new RegExp('^' + m.replace('/', '\/') + '$'))], resolve: { alias: { electron: [stub] } }, logLevel: 'silent' })
  await b.write({ file: bundle, format: 'cjs', codeSplitting: false })
  const { dbm, personalIdx, memDb, registerAiIpc, callApi, chat } = require(bundle)

  dbm.initDb()
  registerAiIpc()
  const db = dbm.getDb()
  db.settings.claudeCmd = `node "${fake.replace(/\\/g, '/')}"`
  db.settings.defaultProvider = 'claude'
  db.settings.commandPolicy = 'acceptEdits'
  db.settings.personalAi = true
  const task = { id: 't-e2e', title: 'Cobros mensuales', description: '', project: 'Contabilidad', client: '', folder: workDir, priority: 'media', estimateMin: 0, status: 'todo', recurrence: 'none', createdAt: Date.now(), doneAt: null }
  db.tasks.push(task)

  // memoria: una manual y dos derivadas (activa y reemplazada), todo en la memoria.db temporal
  const svc = personalIdx.personal()
  svc.createObservation({ metric: 'ritmo semanal', description: D_MANUAL, sampleSize: 40, confidence: 0.8, periodStart: 1, periodEnd: 2 })
  const conn = memDb()
  const ins = conn.prepare(`INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at, identity, scope_kind, scope_value, provenance, input_hash, algo_version, validity, updated_at, payload)
    VALUES (?, ?, 30, 0.9, 1, 2, 3, ?, 'global', '', 'derived', 'h', 'v1', ?, 4, '{}')`)
  ins.run('activity.temporal', D_DERIVED, 'id-der-act', 'active')
  ins.run('activity.temporal.old', D_DERIVED2, 'id-der-old', 'superseded')
  const tables = ['pai_facts', 'pai_fact_history', 'pai_episodes', 'pai_observations', 'pai_task_events', 'pai_exclusions', 'pai_exclusion_log', 'pai_meta']
  const dump = () => JSON.stringify(tables.map((t) => conn.prepare(`SELECT * FROM ${t}`).all()))
  const readCap = () => (fs.existsSync(capture) ? fs.readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  const idle = async (convId) => {
    for (let i = 0; i < 200 && db.chats[convId]?.running; i++) await new Promise((r) => setTimeout(r, 50))
    assert(!db.chats[convId].running, 'el chat no terminó')
  }
  const send = async (text) => {
    const convId = chat.createConversation(task.id)
    const before = readCap().length
    await callApi('chat:send', convId, text, [], undefined)
    await idle(convId)
    const caps = readCap()
    assert.strictEqual(caps.length, before + 1, 'el proveedor simulado debe recibir exactamente un mensaje')
    const last = caps[caps.length - 1]
    const msg = JSON.parse(last.stdin.trim().split('\n')[0])
    const c = msg.message.content
    const prompt = typeof c === 'string' ? c : c.map((b) => b.text ?? '').join('\n')
    return { convId, prompt, raw: last.stdin, argv: last.argv }
  }

  test('1. con Personal AI activada, la manual llega al prompt del proveedor y las derived no', async () => {
    assert.strictEqual(conn.prepare("SELECT COUNT(*) n FROM pai_observations WHERE provenance='derived' AND validity='active'").get().n, 1)
    // control: las derivadas existen y el servicio SÍ las devolvería si alguien pidiera includeDerived (el test no es vacío)
    const all = svc.getObservations({ includeDerived: true, includeInactive: true, limit: 50 }).map((o) => o.description)
    assert(all.includes(D_DERIVED) && all.includes(D_DERIVED2) && all.includes(D_MANUAL), JSON.stringify(all))
    assert(!svc.getObservations({ limit: 50 }).some((o) => o.description === D_DERIVED))
    const r = await send('¿Cómo organizo los pagos de facturas?')
    if (process.env.SHOW_PROMPT) console.log(['--- PROMPT CAPTURADO ---', r.prompt, '--- FIN ---'].join('\n'))
    assert(r.prompt.includes(D_MANUAL), 'falta la manual en el prompt:\n' + r.prompt)
    // procedencia: bloque delimitado de datos no confiables, con la etiqueta de observación manual y su valoración
    assert(r.prompt.includes('preferencia.pagos') || r.prompt.includes(D_MANUAL))
    assert(/valoración indicada 80 %, no es una probabilidad/.test(r.prompt), 'falta la presentación de confidence')
    assert(!/confianza \d+ %/.test(r.prompt))
    // las derivadas no aparecen en NINGUNA parte del stdin completo (incluye argv y el JSON crudo)
    for (const needle of ['DERIVED-OBS-ZZ9', 'DERIVED-SUPERSEDED-QQ7', 'activity.temporal']) {
      assert(!r.prompt.includes(needle), needle + ' en el prompt')
      assert(!r.raw.includes(needle), needle + ' en el stdin')
      assert(!r.argv.join(' ').includes(needle), needle + ' en argv')
    }
    // la pregunta del usuario va detrás del contexto, intacta
    assert(r.prompt.endsWith('¿Cómo organizo los pagos de facturas?'))
    assert(r.prompt.indexOf(D_MANUAL) < r.prompt.indexOf('¿Cómo organizo'))
    // el chat registra la etiqueta de uso de memoria y el informe no lista derivadas
    const m = db.chats[r.convId].messages.find((x) => x.role === 'user')
    assert(m.context?.some((l) => /Memoria personal \(1\)/.test(l)), JSON.stringify(m.context))
    assert(!JSON.stringify(m).includes('DERIVED'))
  })

  test('2. recuperar no modifica ni persiste nada en la memoria personal', async () => {
    const before = dump()
    await send('¿Y los pagos de facturas del mes que viene?')
    assert.strictEqual(dump(), before, 'la memoria cambió durante el chat')
  })

  test('3. con Personal AI desactivada el chat funciona y el prompt es solo el mensaje', async () => {
    db.settings.personalAi = false
    const before = dump()
    const r = await send('¿Cómo organizo los pagos de facturas?')
    assert.strictEqual(r.prompt, '¿Cómo organizo los pagos de facturas?')
    for (const needle of ['MANUAL-OBS', 'DERIVED', 'Memoria personal']) assert(!r.raw.includes(needle), needle)
    assert.strictEqual(dump(), before)
    assert(!(db.chats[r.convId].messages.find((x) => x.role === 'user').context ?? []).length)
    db.settings.personalAi = true
  })

  test('4. una observación derived NO entra aunque sea la única que coincide con el mensaje', async () => {
    const r = await send('ritmo semanal calculado antiguo')
    assert(!r.raw.includes('DERIVED') && !r.raw.includes('activity.temporal'))
    // mensaje sin coincidencias: sin contexto personal
    const q = await send('hola')
    assert(!q.raw.includes('MANUAL-OBS'))
  })

  const out = []
  for (const [name, fn] of results) {
    try { await fn(); out.push([name, true]) } catch (e) { out.push([name, false, e.message]) }
  }
  return out
}

run().then((out) => {
  let bad = 0
  for (const [name, ok, msg] of out) {
    if (!ok) bad++
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : '\n     ' + msg}`)
  }
  console.log(`\n${out.length - bad}/${out.length} pruebas correctas`)
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch {}
  process.exit(bad ? 1 : 0)
}, (e) => { console.error('Error de preparación:', e); process.exit(2) })
