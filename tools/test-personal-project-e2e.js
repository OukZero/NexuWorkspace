// Hito 2 de extremo a extremo: proyecto analizado + `chat:send` REAL con Claude, Copilot y Gemini simulados.
// (base: M2 de extremo a extremo, Fase 3.1): el handler REAL `chat:send` → personalForChat → personalContext (retrieve + buildContext)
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
// el worker de análisis resuelve @babel/@lezer desde node_modules: su carpeta debe colgar del repo
const bdir = path.join(repo, 'test-results', 'pk-bundle-' + process.pid)
fs.mkdirSync(bdir, { recursive: true })
const workDir = path.join(repo, 'test-results', 'pk-e2e-' + process.pid) // fuera de %TEMP%/AppData: la guardia de proyectos lo exige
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
const FILES = {
  'package.json': JSON.stringify({ name: 'demo', dependencies: { express: '^4.0.0' }, devDependencies: { typescript: '^5.0.0' } }),
  'src/auth/login.ts': "export function loginUnico(u: string) { return u }\nexport class AuthService { check() { return loginUnico('a') } }\n"
}
const MARK = 'Conocimiento del proyecto'
async function run() {
  const bundle = path.join(bdir, 'bundle.cjs')
  const entry = path.join(tmp, 'entry.ts')
  const rel = (p) => JSON.stringify(path.join(main, p).split(path.sep).join('/'))
  fs.writeFileSync(entry, [
    `export * as dbm from ${rel('db.ts')}`,
    `export * as personalIdx from ${rel('features/personal/index.ts')}`,
    `export * as convs from ${rel('features/personal/conversations/index.ts')}`,
    `export { memDb } from ${rel('features/memory/store.ts')}`,
    `export { registerAiIpc } from ${rel('features/ai/ipc.ts')}`,
    `export { callApi } from ${rel('apiRegistry.ts')}`,
    `export * as chat from ${rel('features/ai/chat.ts')}`
  ].join('\n'))
  const { rolldown } = await import('rolldown')
  const b = await rolldown({ input: entry, platform: 'node', cwd: repo, external: [/^node:/, ...require('module').builtinModules.map((m) => new RegExp('^' + m.replace('/', '\/') + '$'))], resolve: { alias: { electron: [stub] } }, logLevel: 'silent' })
  await b.write({ file: bundle, format: 'cjs', codeSplitting: false })
  const worker = path.join(repo, 'out', 'main', 'analysis-worker.js')
  assert(fs.existsSync(worker), 'falta out/main/analysis-worker.js (npx electron-vite build)')
  // el bundle busca el worker (y sus chunks) junto a sí mismo
  fs.copyFileSync(worker, path.join(bdir, 'analysis-worker.js'))
  fs.cpSync(path.join(repo, 'out', 'main', 'chunks'), path.join(bdir, 'chunks'), { recursive: true })
  const { dbm, personalIdx, convs, memDb, registerAiIpc, callApi, chat } = require(bundle)

  dbm.initDb(); registerAiIpc()
  const db = dbm.getDb()
  // Copilot cita el comando como un único ejecutable (PowerShell): necesita un envoltorio .ps1 (cmd.exe truncaría el prompt multilínea)
  const fakeCopilot = path.join(tmp, 'fake-copilot.ps1')
  fs.writeFileSync(fakeCopilot, `& node '${fake}' @args
exit $LASTEXITCODE
`)
  const cmd = `node "${fake.replace(/\\/g, '/')}"`
  Object.assign(db.settings, { claudeCmd: cmd, copilotCmd: fakeCopilot, geminiCmd: cmd, defaultProvider: 'claude', commandPolicy: 'acceptEdits', personalAi: true })
  for (const [rel, text] of Object.entries(FILES)) { const f = path.join(workDir, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text) }
  const mkTask = (id, folder) => { const t = { id, title: 'Tarea ' + id, description: '', project: '', client: '', folder, priority: 'media', estimateMin: 0, status: 'todo', recurrence: 'none', createdAt: Date.now(), doneAt: null }; db.tasks.push(t); return t }
  const inProject = mkTask('t-in', workDir)
  const outside = mkTask('t-out', path.join(tmp, 'otra')); fs.mkdirSync(outside.folder, { recursive: true })

  const psvc = convs.personalService()
  const p = psvc.projectAdd({ path: workDir }); psvc.piRegister(p.id)
  const waitFor = async (fn) => { for (let i = 0; i < 600 && !fn(); i++) await new Promise((r) => setTimeout(r, 25)); assert(fn(), 'tiempo agotado') }
  psvc.piScan(p.id); await waitFor(() => !psvc.piScanStatus(p.id).running)
  psvc.piAnalyze(p.id); await waitFor(() => !psvc.piAnalyzeStatus(p.id).running && psvc.piAnalyzeStatus(p.id).state !== '')
  assert.strictEqual(psvc.piAnalyzeStatus(p.id).state, 'complete')

  const conn = memDb()
  const readCap = () => (fs.existsSync(capture) ? fs.readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  const idle = async (convId) => { for (let i = 0; i < 300 && db.chats[convId]?.running; i++) await new Promise((r) => setTimeout(r, 50)); assert(!db.chats[convId].running, 'el chat no terminó') }
  const send = async (task, text) => {
    const convId = chat.createConversation(task.id)
    const before = readCap().length
    await callApi('chat:send', convId, text, [], undefined)
    await idle(convId)
    const caps = readCap()
    assert.strictEqual(caps.length, before + 1, 'el proveedor simulado debe recibir exactamente un mensaje')
    const last = caps[caps.length - 1]
    return { convId, all: last.stdin + '\n' + last.argv.join(' '), msg: db.chats[convId].messages.find((x) => x.role === 'user') }
  }
  const proposals = () => Number(conn.prepare('SELECT COUNT(*) n FROM pai_pk_proposals').get().n)
  const Q = '¿Dónde está implementada la función loginUnico? ¿Qué tecnologías usa el proyecto?'

  for (const prov of ['claude', 'copilot', 'gemini']) {
    test(`1.${prov}. el bloque de proyecto llega al proveedor (identificado por la carpeta de trabajo), con preámbulo no confiable y etiqueta`, async () => {
      db.settings.defaultProvider = prov
      const r = await send(inProject, Q)
      assert(r.all.includes(MARK), 'sin bloque de proyecto en ' + prov)
      assert(/NO CONFIABLE/.test(r.all) && /loginUnico/.test(r.all), 'bloque incompleto en '+prov+': '+JSON.stringify(r.all.slice(0,600)))
      assert(r.msg.context?.some((l) => /Proyecto: /.test(l)), JSON.stringify(r.msg.context))
      db.settings.defaultProvider = 'claude'
    })
  }
  test('2. sin evidencia de proyecto (carpeta ajena, sin mención) el chat va normal y sin bloque', async () => {
    const r = await send(outside, Q)
    assert(!r.all.includes(MARK))
  })
  test('3. con Personal AI desactivada: sin bloque, sin propuestas nuevas, el chat funciona', async () => {
    db.settings.personalAi = false
    const n = proposals()
    const r = await send(inProject, 'Decidimos usar PostgreSQL para la persistencia. ' + Q)
    assert(!r.all.includes(MARK) && !r.all.includes('Memoria personal'))
    assert.strictEqual(proposals(), n)
    db.settings.personalAi = true
  })
  test('4. aprendizaje: una decisión del usuario crea solo una propuesta PENDIENTE; la respuesta del modelo no aprende nada', async () => {
    const n = proposals()
    await send(inProject, 'Decidimos usar PostgreSQL para la persistencia de facturas.')
    assert.strictEqual(proposals(), n + 1)
    const row = conn.prepare('SELECT status, origin FROM pai_pk_proposals ORDER BY id DESC LIMIT 1').get()
    assert.strictEqual(row.status, 'pending'); assert.strictEqual(row.origin, 'user')
    assert.strictEqual(Number(conn.prepare('SELECT COUNT(*) n FROM pai_pk_entries').get().n), 0, 'nada confirmado solo')
  })
  test('5. un fallo del conocimiento de proyecto no interrumpe el chat', async () => {
    conn.exec('ALTER TABLE pai_pk_summaries RENAME TO pai_pk_summaries_x')
    try { const r = await send(inProject, Q); assert(!r.all.includes(MARK)) } finally { conn.exec('ALTER TABLE pai_pk_summaries_x RENAME TO pai_pk_summaries') }
  })
  test('6. revocar el proyecto corta el contexto en el siguiente mensaje', async () => {
    const r1 = await send(inProject, Q); assert(r1.all.includes(MARK))
    conn.prepare('UPDATE pai_pi_repos SET purge_pending = 1 WHERE project_id = ?').run(p.id)
    try { const r2 = await send(inProject, Q); assert(!r2.all.includes(MARK)) } finally { conn.prepare('UPDATE pai_pi_repos SET purge_pending = 0 WHERE project_id = ?').run(p.id) }
  })
  test('7. un comando / no recibe contexto ni aprende', async () => {
    const n = proposals()
    const r = await send(inProject, '/help decidimos usar redis')
    assert(!r.all.includes(MARK)); assert.strictEqual(proposals(), n)
  })

  const out = []
  for (const [name, fn] of results) { try { await fn(); out.push([name, true]) } catch (e) { out.push([name, false, e.message]) } }
  return out
}

run().then((out) => {
  let bad = 0
  for (const [name, ok, msg] of out) {
    if (!ok) bad++
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : '\n     ' + msg}`)
  }
  console.log(`\n${out.length - bad}/${out.length} pruebas correctas`)
  try { fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(workDir, { recursive: true, force: true }); fs.rmSync(bdir, { recursive: true, force: true }) } catch {}
  process.exit(bad ? 1 : 0)
}, (e) => { console.error('Error de preparación:', e); process.exit(2) })
