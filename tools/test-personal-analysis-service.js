// Pruebas de F3.3.4 S2 (integración del motor de análisis: servicio, IPC, recuperación, concurrencia y cancelación).
// Sin Electron, con carpetas y bases temporales y datos sintéticos: `node tools/test-personal-analysis-service.js`.
// No abre `shutoki.db` ni `memoria.db` reales: se comprueba que un archivo señuelo con ese nombre queda intacto.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const assert = require('assert')
const { DatabaseSync } = require('node:sqlite')

require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const root = path.join(__dirname, '..', 'src', 'main', 'features', 'personal')
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-ans-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const { createConversationStore } = require(path.join(root, 'conversations/store.ts'))
const { createProjectRegistry } = require(path.join(root, 'conversations/permissions.ts'))
const { createPersonalService } = require(path.join(root, 'conversations/service.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: path.join(out, 'fake', 'home'), userData: path.join(out, 'fake', 'userdata') })

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const decoy = path.join(out, 'shutoki.db'); fs.writeFileSync(decoy, 'no-tocar'); const decoyHash = sha(decoy)
const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
let n = 0, clock = 1_000_000
const tick = () => ++clock
const tests = []
const test = (name, fn) => tests.push([name, fn])
const wait = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)) } throw new Error('tiempo agotado') }
const count = (c, t, w = '') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get().n)
const FILES = { 'package.json': '{"name":"demo"}', 'src/a.ts': 'export const a = 1', 'src/b.ts': 'export const b = 2', 'src/c.ts': 'export const c = 3', 'README.md': '# Demo' }

// S3.2: `tech` es operativo, así que los archivos de manifiesto sí se analizan en el worker compilado (hace falta `electron-vite build`)
const WORKER = path.join(__dirname, '..', 'out', 'main', 'analysis-worker.js')
function service(c) {
  const store = createConversationStore(c, tick, () => `conv-${++n}`)
  const reg = createProjectRegistry(c, tick)
  return { reg, svc: createPersonalService({ conn: c, store, projects: reg, engine: { isRunning: () => false, runningIds: () => [] }, analysisWorkerFile: WORKER }) }
}
const openDb = (file) => { const c = new DatabaseSync(file); c.exec('PRAGMA journal_mode = WAL'); return c }
/** Proyecto autorizado, registrado y ya explorado (`updated`). */
async function setup(name, files = FILES) {
  const file = path.join(fs.mkdtempSync(path.join(out, 'db-')), `m${++n}.db`)
  const c = openDb(file); c.exec(BASE); migrate(c, MIGRATIONS)
  const { reg, svc } = service(c)
  const d = path.join(out, name + n); fs.mkdirSync(d, { recursive: true })
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text)
    const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old)
  }
  const p = svc.projectAdd({ path: d }); svc.piRegister(p.id)
  svc.piScan(p.id); await wait(() => !svc.piScanStatus(p.id).running)
  assert.strictEqual(svc.piRepos()[0].state, 'updated')
  const done = async (id = p.id) => { await wait(() => !svc.piAnalyzeStatus(id).running && svc.piAnalyzeStatus(id).state !== ''); return svc.piAnalyzeStatus(id) }
  return { c, file, reg, svc, d, pid: p.id, done }
}

test('C1. iniciar con un proyecto autorizado: termina `complete`, solo recuentos, sin rutas ni hashes', async () => {
  const t = await setup('c1')
  const first = t.svc.piAnalyze(t.pid)
  assert.strictEqual(first.running, true); assert.strictEqual(first.state, 'running')
  const s = await t.done()
  assert.strictEqual(s.state, 'complete'); assert.strictEqual(s.running, false); assert.strictEqual(s.catalogComplete, true)
  assert.strictEqual(s.total, 5); assert.strictEqual(s.verified, 5); assert.strictEqual(s.analyzed, 5) // package.json (S3.2), README.md (S3.3) y los tres src/*.ts (S3.4, decisión aprobada: symbols pasa a operativo)
  const json = JSON.stringify([first, s])
  assert(!json.includes(t.d) && !/hash|path|rel/i.test(Object.keys(s).join()), 'sin rutas ni hashes')
  assert.deepStrictEqual(Object.keys(s).sort(), ['analyzed', 'catalogComplete', 'errors', 'finishedAt', 'missing', 'projectId', 'running', 'skipped', 'stale', 'startedAt', 'state', 'total', 'verified'])
})

test('C2. rechaza ids y parámetros no válidos, proyecto inexistente o sin registrar; el renderer no puede mandar rutas', async () => {
  const t = await setup('c2')
  for (const bad of ['1', -1, 0, 1.5, null, undefined, { path: t.d }, [t.pid], NaN]) {
    assert.throws(() => t.svc.piAnalyze(bad), /identificador/)
    assert.throws(() => t.svc.piAnalyzeCancel(bad), /identificador/)
    assert.throws(() => t.svc.piAnalyzeStatus(bad), /identificador/)
  }
  assert.throws(() => t.svc.piAnalyze(9999))
  const p2 = t.svc.projectAdd({ path: fs.mkdtempSync(path.join(out, 'noreg-')) }) // autorizado pero sin registrar para análisis
  assert.throws(() => t.svc.piAnalyze(p2.id))
  assert.strictEqual(t.svc.piAnalyzeStatus(p2.id).state, '')
  assert.strictEqual(count(t.c, 'pai_pi_analysis', 'WHERE project_id = ' + p2.id), 0)
  const r = t.svc.piAnalyze(t.pid, '/etc', { root: 'C:\\' }) // los argumentos extra no existen
  assert.strictEqual(r.projectId, t.pid)
  await t.done()
})

test('C3. rechaza `access = none`, `purge_pending` y proyecto revocado; sin autorización el estado no revela contadores', async () => {
  const t = await setup('c3')
  await (async () => { t.svc.piAnalyze(t.pid); await t.done() })()
  assert.strictEqual(t.svc.piAnalyzeStatus(t.pid).verified, 5)
  t.c.prepare('UPDATE pai_pi_repos SET purge_pending = 1 WHERE project_id = ?').run(t.pid)
  assert.throws(() => t.svc.piAnalyze(t.pid)); assert.strictEqual(t.svc.piAnalyzeStatus(t.pid).state, ''); assert.strictEqual(t.svc.piAnalyzeStatus(t.pid).verified, 0)
  const t2 = await setup('c3b')
  t2.svc.projectSetAccess(t2.pid, 'none')
  assert.throws(() => t2.svc.piAnalyze(t2.pid)); assert.strictEqual(count(t2.c, 'pai_pi_analysis'), 0)
  const t3 = await setup('c3c')
  t3.svc.projectRemove(t3.pid)
  assert.throws(() => t3.svc.piAnalyze(t3.pid))
})

test('C4. exclusiones: un proyecto excluido no se analiza', async () => {
  const t = await setup('c4')
  X.addExclusion(t.c, { kind: 'folder', value: t.d }, [], tick)
  assert.throws(() => t.svc.piAnalyze(t.pid), /exclu/i)
  assert.strictEqual(count(t.c, 'pai_pi_analysis'), 0)
})

test('C5. una sola pasada viva por proyecto: la segunda solicitud se rechaza y no crea filas', async () => {
  const t = await setup('c5')
  t.svc.piAnalyze(t.pid)
  assert.throws(() => t.svc.piAnalyze(t.pid), /en curso/)
  assert.throws(() => t.svc.piScan(t.pid), /análisis en curso/) // el descubrimiento no pisa el catálogo que se está leyendo
  await t.done()
  assert.strictEqual(count(t.c, 'pai_pi_analysis'), 1)
  t.svc.piAnalyze(t.pid); await t.done()
  assert.strictEqual(count(t.c, 'pai_pi_analysis'), 2) // dos pasadas consecutivas: identificadores distintos y crecientes
  const ids = t.c.prepare('SELECT pass_id FROM pai_pi_analysis ORDER BY pass_id').all().map((r) => r.pass_id)
  assert(ids[1] > ids[0])
})

test('C6. cancelar: la pasada termina `cancelled`, no `complete`, y el estado queda en la base', async () => {
  const t = await setup('c6')
  t.svc.piAnalyze(t.pid)
  assert.strictEqual(t.svc.piAnalyzeCancel(t.pid), true)
  const s = await t.done()
  assert.strictEqual(s.state, 'cancelled'); assert(s.verified < s.total || s.total < 5)
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1').get().state, 'cancelled')
  assert.strictEqual(t.svc.piAnalyzeCancel(t.pid), false) // cancelación tardía: no hay nada vivo
  assert.strictEqual(t.svc.piAnalyzeStatus(t.pid).state, 'cancelled')
})

test('C7. revocación durante la pasada: termina `revoked`, el conocimiento se purga y el estado deja de ser visible', async () => {
  const t = await setup('c7')
  t.svc.piAnalyze(t.pid)
  t.svc.projectSetAccess(t.pid, 'none') // síncrono: la pasada aún no leyó más que el primer archivo
  await wait(() => t.c.prepare("SELECT state FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1").get().state !== 'running')
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1').get().state, 'revoked')
  assert.strictEqual(count(t.c, 'pai_pi_files', 'WHERE project_id = ' + t.pid), 0)
  assert.strictEqual(t.svc.piAnalyzeStatus(t.pid).state, '') // sin autorización: nada
  assert.throws(() => t.svc.piAnalyze(t.pid))
})

test('C8. un descubrimiento externo durante la pasada la deja `superseded` y no se marca como completa', async () => {
  const t = await setup('c8')
  t.svc.piAnalyze(t.pid)
  t.c.prepare("UPDATE pai_pi_repos SET state = 'indexing' WHERE project_id = ?").run(t.pid)
  await wait(() => t.c.prepare("SELECT state FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1").get().state !== 'running')
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1').get().state, 'superseded')
})

test('C9. recuperación: una pasada `running` huérfana se cancela al crear el servicio; idempotente; nunca `complete`; sin duplicados', async () => {
  const t = await setup('c9')
  t.c.prepare("INSERT INTO pai_pi_analysis (pass_id, project_id, state, started_at, verified, total) VALUES (70, ?, 'running', 1, 3, 5)").run(t.pid)
  const again = service(t.c).svc // «reinicio»: servicio nuevo sobre la misma base
  const row = () => t.c.prepare('SELECT * FROM pai_pi_analysis WHERE pass_id = 70').get()
  assert.strictEqual(row().state, 'cancelled'); assert(row().finished_at > 0)
  again.piRepos(); again.piRepos(); again.piRepos() // varias veces: mismo resultado
  assert.strictEqual(row().state, 'cancelled'); assert.strictEqual(count(t.c, 'pai_pi_analysis'), 1)
  assert.strictEqual(again.piAnalyzeStatus(t.pid).state, 'cancelled'); assert.strictEqual(again.piAnalyzeStatus(t.pid).running, false)
  assert.strictEqual(count(t.c, 'pai_pi_items'), 0); assert.strictEqual(count(t.c, 'pai_pi_files', "WHERE analysis_hash <> ''"), 0)
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_repos WHERE project_id = ?').get(t.pid).state, 'updated') // el catálogo no se toca
  again.piAnalyze(t.pid); const s = await (async () => { await wait(() => !again.piAnalyzeStatus(t.pid).running); return again.piAnalyzeStatus(t.pid) })()
  assert.strictEqual(s.state, 'complete'); assert(count(t.c, 'pai_pi_analysis', 'WHERE pass_id > 70') === 1) // el identificador no se reutiliza
})

test('C10. recuperación: pasadas de proyectos que ya no existen se borran; las terminadas no cambian', async () => {
  const t = await setup('c10')
  t.c.prepare("INSERT INTO pai_pi_analysis (pass_id, project_id, state, started_at) VALUES (80, 9999, 'running', 1)").run()
  t.c.prepare("INSERT INTO pai_pi_analysis (pass_id, project_id, state, started_at, finished_at) VALUES (81, ?, 'complete', 1, 2)").run(t.pid)
  service(t.c).svc.piRepos()
  assert.strictEqual(count(t.c, 'pai_pi_analysis', 'WHERE pass_id = 80'), 0)
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis WHERE pass_id = 81').get().state, 'complete')
})

test('C11. error durante la recuperación: el servicio arranca igual, no se asume éxito y no se pierden datos', async () => {
  const t = await setup('c11')
  t.c.prepare("INSERT INTO pai_pi_analysis (pass_id, project_id, state, started_at) VALUES (90, ?, 'running', 1)").run(t.pid)
  t.c.exec('CREATE TRIGGER no_recover BEFORE UPDATE ON pai_pi_analysis BEGIN SELECT RAISE(ABORT, \'bloqueado\'); END')
  const orig = console.error; const logs = []; console.error = (...a) => logs.push(a.join(' '))
  let again
  try { again = service(t.c).svc } finally { console.error = orig }
  assert(logs.some((l) => /recuperación del análisis/.test(l)), 'el fallo se registra en main')
  assert(!logs.join().includes(t.d))
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis WHERE pass_id = 90').get().state, 'running') // queda como estaba: ni completa ni borrada
  assert.strictEqual(again.piAnalyzeStatus(t.pid).state === 'complete', false)
  assert.strictEqual(count(t.c, 'pai_pi_files', 'WHERE project_id = ' + t.pid), 5)
  t.c.exec('DROP TRIGGER no_recover')
  again.piRepos(); assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis WHERE pass_id = 90').get().state, 'cancelled') // y se recupera después
})

test('C12. integridad: archivo modificado tras la exploración → no se analiza, la pasada es `incomplete` y sin duplicados ni huérfanos', async () => {
  const t = await setup('c12')
  fs.writeFileSync(path.join(t.d, 'src', 'a.ts'), 'export const a = 999')
  t.svc.piAnalyze(t.pid); const s = await t.done()
  assert.strictEqual(s.state, 'incomplete'); assert.strictEqual(s.stale, 1); assert.strictEqual(s.verified, 4)
  assert.strictEqual(t.c.prepare("SELECT hash FROM pai_pi_files WHERE rel_path = 'src/a.ts'").get().hash, '') // pendiente de redescubrir
  // S3.2/S3.3: se analizaron package.json (3 elementos de `tech`) y README.md (2 de `docs`: encabezado y resumen); el archivo cambiado no deja nada
  assert.strictEqual(count(t.c, 'pai_pi_items'), 9) // 5 de tech/docs + 2 de b.ts y 2 de c.ts (S3.4: módulo + constante); a.ts, modificado, no aporta
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE file_id = (SELECT id FROM pai_pi_files WHERE rel_path = 'src/a.ts')"), 0); assert.strictEqual(count(t.c, 'pai_pi_relations', "WHERE file_id = (SELECT id FROM pai_pi_files WHERE rel_path = 'src/a.ts')"), 0)
  assert.strictEqual(count(t.c, 'pai_pi_files', "WHERE analysis_hash <> ''"), 4) // package.json, README.md, b.ts y c.ts (S3.4)
  t.svc.piScan(t.pid); await wait(() => !t.svc.piScanStatus(t.pid).running) // el descubrimiento lo relee
  t.svc.piAnalyze(t.pid); assert.strictEqual((await t.done()).state, 'complete')
})

test('C13. dejar de analizar cancela la pasada viva y borra su historial (la purga no conoce esa tabla); volver a registrar parte de cero', async () => {
  const t = await setup('c13')
  t.svc.piAnalyze(t.pid)
  t.svc.piUnregister(t.pid)
  await new Promise((r) => setTimeout(r, 100))
  assert.strictEqual(count(t.c, 'pai_pi_analysis'), 0)
  assert.strictEqual(count(t.c, 'pai_pi_files'), 0)
  t.svc.piRegister(t.pid); assert.strictEqual(t.svc.piAnalyzeStatus(t.pid).state, '')
  assert.strictEqual(count(t.c, 'pai_pi_analysis'), 0)
})

test('C14. restauración: las pasadas vivas se cancelan y las que la copia traía a medias se recuperan', async () => {
  const t = await setup('c14')
  t.svc.piAnalyze(t.pid)
  t.svc.piAfterRestore()
  await wait(() => !t.svc.piAnalyzeStatus(t.pid).running)
  assert.notStrictEqual(t.svc.piAnalyzeStatus(t.pid).state, 'complete')
  assert.strictEqual(count(t.c, 'pai_pi_analysis', "WHERE state = 'running'"), 0)
})

test('C15. cableado: canales registrados en main, tipados y recuperación conectada al arranque; el renderer no importa el motor', () => {
  const ipc = fs.readFileSync(path.join(root, 'ipc.ts'), 'utf8')
  const types = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'types.ts'), 'utf8')
  for (const ch of ['personal:pi-analyze', 'personal:pi-analyze-cancel', 'personal:pi-analyze-status']) {
    assert(ipc.includes(`api('${ch}'`), ch + ' en ipc.ts'); assert(types.includes(`'${ch}':`), ch + ' en IpcChannels')
  }
  assert(/setTimeout\(\(\) => \{\s*try \{\s*personalService\(\)/.test(ipc), 'el servicio (y su recover) se crea al arrancar')
  const ui = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'src', 'components', 'assistant', 'ProjectsDialog.tsx'), 'utf8')
  assert(!/analysis-runner|safe-read/.test(ui))
  assert(/no extrae contenido/i.test(ui), 'la UI no promete más de lo que hace')
})

/** Retiene la primera apertura de un archivo del proyecto: así la lectura está de verdad «en vuelo» cuando se actúa desde el servicio. */
function gateFirstRead(dir) {
  const orig = fs.promises.open
  let hit, reached = new Promise((r) => { hit = r }), open, gate = new Promise((r) => { open = r }), first = true
  fs.promises.open = async function (p, ...rest) {
    if (first && typeof p === 'string' && p.startsWith(dir)) { first = false; hit(p); await gate }
    return orig.call(this, p, ...rest)
  }
  return { reached, release: () => open(), restore: () => { fs.promises.open = orig } }
}

test('C17. cancelar con la lectura en vuelo: termina `cancelled`, no marca nada como analizado y no escribe más', async () => {
  const t = await setup('c17')
  const g = gateFirstRead(t.d)
  try {
    t.svc.piAnalyze(t.pid)
    await g.reached
    assert.strictEqual(t.svc.piAnalyzeStatus(t.pid).running, true)
    assert.strictEqual(t.svc.piAnalyzeCancel(t.pid), true)
    g.release()
    const s = await t.done()
    assert.strictEqual(s.state, 'cancelled'); assert.strictEqual(s.analyzed, 0)
    assert.strictEqual(count(t.c, 'pai_pi_files', 'WHERE project_id = ' + t.pid + " AND (analysis_hash <> '' OR analysis_version > 0)"), 0) // marca del motor (analyzed_at es del descubrimiento)
    assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE project_id = ' + t.pid), 0)
    assert.strictEqual(t.svc.piAnalyzeCancel(t.pid), false)
    assert.strictEqual(count(t.c, 'pai_pi_analysis', "WHERE state = 'running'"), 0)
  } finally { g.release(); g.restore() }
})

test('C18. revocar con la lectura en vuelo: termina `revoked`, el conocimiento se purga y nada del archivo en lectura se persiste', async () => {
  const t = await setup('c18')
  const g = gateFirstRead(t.d)
  try {
    t.svc.piAnalyze(t.pid)
    await g.reached
    t.svc.projectSetAccess(t.pid, 'none')
    g.release()
    await wait(() => t.c.prepare('SELECT state FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1').get().state !== 'running')
    assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1').get().state, 'revoked')
    assert.strictEqual(count(t.c, 'pai_pi_files', 'WHERE project_id = ' + t.pid), 0)
    assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE project_id = ' + t.pid), 0)
    assert.strictEqual(t.svc.piAnalyzeStatus(t.pid).state, '')
  } finally { g.release(); g.restore() }
})

test('C16. los archivos señuelo con el nombre de las bases reales no se tocaron', () => {
  assert.strictEqual(sha(decoy), decoyHash)
})

;(async () => {
  let passed = 0, failed = 0
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log('  ok  ' + name) } catch (e) { failed++; console.log('FALLA ' + name + '\n      ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e)) }
  }
  console.log(`\n${passed} superadas, ${failed} fallidas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* temporal */ }
  process.exit(failed ? 1 : 0)
})()
