// Pruebas de F3.3.4 S1 (motor independiente de análisis). Sin Electron, con carpetas y bases temporales y datos sintéticos:
// `node tools/test-personal-analysis-runner.js`. No toca `shutoki.db` ni `memoria.db` reales. Sin analizadores reales: los que se
// usan aquí son dobles de prueba que devuelven resultados sintéticos.
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')
const { DatabaseSync } = require('node:sqlite')

require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const root = path.join(__dirname, '..', 'src', 'main', 'features', 'personal')
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-anr-')))
const { migrate, MIGRATIONS, LATEST_SCHEMA, schemaVersion } = require(path.join(root, 'schema.ts'))
const P = require(path.join(root, 'conversations/permissions.ts'))
const R = require(path.join(root, 'projects/repos.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
const SR = require(path.join(root, 'projects/scan-runner.ts'))
const AR = require(path.join(root, 'projects/analysis/analysis-runner.ts'))
const C = require(path.join(root, 'projects/analysis/contract.ts'))
const fakeHome = path.join(out, 'fake', 'home')
const fakeUserData = path.join(out, 'fake', 'userdata')
fs.mkdirSync(fakeHome, { recursive: true }); fs.mkdirSync(fakeUserData, { recursive: true })
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: fakeHome, userData: fakeUserData })

const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
let n = 0, clock = 1_000_000
const tick = () => ++clock
const H = {}
const tests = []
const test = (name, fn) => tests.push([name, fn])
const open = (file) => { const c = new DatabaseSync(file); c.exec('PRAGMA journal_mode = WAL'); return c }
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d }
const put = (d, rel, text = 'x') => {
  const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text)
  const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old)
  return f
}
const count = (c, t, w = '') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get().n)
const file = (c, pid, rel) => c.prepare('SELECT * FROM pai_pi_files WHERE project_id = ? AND rel_path = ?').get(pid, rel)
const FILES = { 'package.json': '{"name":"demo"}', 'src/a.ts': 'export const a = 1', 'README.md': '# Demo' }
const goodItem = (rel, hash, o = {}) => ({
  origin: 'observed', analyzer: 'tech', analyzerVersion: 1, itemKey: C.itemKey('tech', 'name', rel, 'demo'), type: 'name', name: 'demo', description: '',
  line: 1, provenance: 'code', confidence: 1, version: '', filePath: rel, inputHash: hash, valid: true, invalidReason: '', ...o
})

/** Proyecto autorizado, ya descubierto (`state = 'updated'`). Cada runner de análisis comparte la base. */
async function setup(name, files = FILES, analyzers = undefined) {
  const file = path.join(fs.mkdtempSync(path.join(out, 'db-')), `m${++n}.db`)
  const c = open(file); c.exec(BASE); migrate(c, MIGRATIONS)
  const reg = P.createProjectRegistry(c, tick)
  const pi = R.createRepoRegistry(c, tick)
  const d = dir(name + n)
  for (const [rel, text] of Object.entries(files)) put(d, rel, text)
  const p = reg.add({ path: d, access: 'read' }); pi.register(p.id)
  const scans = SR.createScanRunner(c, pi)
  scans.start(p.id); const o = await scans.whenIdle(p.id); assert.strictEqual(o.status, 'complete')
  const mk = (an) => AR.createAnalysisRunner(c, pi, { now: tick, analyzers: an, batchSize: 2, hooks: { beforeRead: (r) => H.beforeRead?.(r), beforeFlush: () => H.beforeFlush?.() } })
  return { c, reg, pi, d, pid: p.id, scans, mk, run: mk(analyzers) }
}
const pass = async (t, runner = t.run) => { runner.start(t.pid); return runner.whenIdle(t.pid) }
const reset = () => { for (const k of Object.keys(H)) delete H[k] }

test('B1. v9 desde v5, v6, v7 y v8: conserva datos, relaciones previas inferred/inválidas, idempotente y con corte simulado', () => {
  for (const from of [5, 6, 7, 8]) {
    const c = open(path.join(out, `mig${++n}.db`)); c.exec(BASE)
    migrate(c, MIGRATIONS.filter((m) => m.version <= from)); assert.strictEqual(schemaVersion(c), from)
    c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, kind, state) VALUES (1, 'a.ts', 'h', 'code', 'indexed')").run()
    c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target) VALUES (1, 1, 'imports', './x')").run()
    assert.strictEqual(migrate(c, MIGRATIONS), 13)
    assert.strictEqual(migrate(c, MIGRATIONS), 13)
    const r = c.prepare('SELECT * FROM pai_pi_relations').get()
    assert.strictEqual(r.target, './x'); assert.strictEqual(r.origin, 'inferred'); assert.strictEqual(r.valid, 0); assert.strictEqual(r.analyzer, ''); assert.strictEqual(r.analyzer_version, 0)
    assert(!('provenance' in r)) // la relación nunca tuvo provenance y no se inventa
    assert.strictEqual(count(c, 'pai_pi_analysis'), 0)
  }
  const c = open(path.join(out, `mig${++n}.db`)); c.exec(BASE); migrate(c, MIGRATIONS.filter((m) => m.version <= 8))
  const v9 = MIGRATIONS.find((m) => m.version === 9)
  const roto = { ...v9, apply: (conn) => { v9.apply(conn); throw new Error('corte') } }
  assert.throws(() => migrate(c, [...MIGRATIONS.filter((m) => m.version <= 8), roto]), /corte/)
  assert.strictEqual(schemaVersion(c), 8)
  assert.strictEqual(migrate(c, MIGRATIONS), 13); v9.apply(c); v9.apply(c)
  assert.strictEqual(LATEST_SCHEMA, 13) // S3.5 añade la v10 (relaciones)
  const d = open(path.join(out, `mig${++n}.db`)); d.exec(BASE); migrate(d, MIGRATIONS.filter((m) => m.version <= 8)); d.exec('DROP TABLE pai_pi_relations')
  assert.strictEqual(migrate(d, MIGRATIONS), 13) // base manipulada: no recrea tablas ajenas
})

test('B2. una pasada sin analizadores verifica los archivos y no genera nada; no los marca como analizados', async () => {
  const t = await setup('b2')
  const i = await pass(t)
  assert.strictEqual(i.state, 'complete'); assert.strictEqual(i.catalogComplete, true)
  assert.strictEqual(i.total, 3); assert.strictEqual(i.verified, 3); assert.strictEqual(i.analyzed, 0)
  assert(i.startedAt > 0 && i.finishedAt >= i.startedAt)
  assert.strictEqual(count(t.c, 'pai_pi_items'), 0); assert.strictEqual(count(t.c, 'pai_pi_relations'), 0)
  assert.strictEqual(file(t.c, t.pid, 'src/a.ts').analysis_hash, '') // sin resultado válido no hay «analizado»
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis').get().state, 'complete')
  assert.strictEqual(t.run.status(t.pid).state, 'complete')
})

test('B3. catálogo incompleto: la pasada termina `incomplete`, nunca `complete`', async () => {
  const t = await setup('b3')
  t.c.prepare("UPDATE pai_pi_repos SET state = 'stale' WHERE project_id = ?").run(t.pid)
  const i = await pass(t)
  assert.strictEqual(i.catalogComplete, false); assert.strictEqual(i.state, 'incomplete'); assert.strictEqual(i.verified, 3)
})

test('B4. cancelación: termina `cancelled` sin escribir resultados', async () => {
  reset()
  const seen = []
  const t = await setup('b4', FILES, { tech: (x) => (seen.push(x.rel), [goodItem(x.rel, x.hash)]) })
  H.beforeRead = (rel) => { if (rel === 'package.json') t.run.cancel(t.pid) }
  const i = await pass(t)
  assert.strictEqual(i.state, 'cancelled'); assert.strictEqual(count(t.c, 'pai_pi_items'), 0); assert.deepStrictEqual(seen, [])
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis').get().state, 'cancelled')
  reset()
})

test('B5. recuperación tras reinicio: una pasada `running` sin proceso vivo se cancela y NO se reanuda; se limpian huérfanas', async () => {
  const t = await setup('b5')
  t.c.prepare("INSERT INTO pai_pi_analysis (pass_id, project_id, state, started_at) VALUES (50, ?, 'running', 1)").run(t.pid)
  t.c.prepare("INSERT INTO pai_pi_analysis (pass_id, project_id, state, started_at) VALUES (51, 9999, 'complete', 1)").run()
  const r2 = t.mk() // «reinicio»: runner nuevo sin pasadas vivas
  assert.deepStrictEqual(r2.recover(), [t.pid])
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis WHERE pass_id = 50').get().state, 'cancelled')
  assert.strictEqual(count(t.c, 'pai_pi_analysis', 'WHERE pass_id = 51'), 0)
  assert.strictEqual(r2.isLive(t.pid), false)
  const i = await pass(t, r2); assert(i.passId > 51 - 1 && i.passId > 50); assert.strictEqual(i.state, 'complete') // los identificadores no se reutilizan
})

test('B6. dos pasadas concurrentes: la antigua queda `superseded` y NO escribe después de la nueva', async () => {
  reset()
  const t = await setup('b6', FILES, undefined)
  const A = t.mk({ tech: (x) => [goodItem(x.rel, x.hash, { name: 'antigua', itemKey: C.itemKey('tech', 'name', x.rel, 'antigua') })] })
  const B = t.mk({ tech: (x) => [goodItem(x.rel, x.hash, { name: 'nueva', itemKey: C.itemKey('tech', 'name', x.rel, 'nueva') })] })
  let release
  const gate = new Promise((r) => (release = r))
  let first = true
  H.beforeFlush = async () => { if (first) { first = false; await gate } }
  const ia = A.start(t.pid)
  await new Promise((r) => setTimeout(r, 30)) // A queda detenida con su lote ya leído
  B.start(t.pid); H.beforeFlush = undefined
  const ib = await B.whenIdle(t.pid)
  release()
  const oa = await A.whenIdle(t.pid)
  assert.strictEqual(ib.state, 'complete'); assert.strictEqual(oa.state, 'superseded'); assert(ib.passId > ia.passId)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE name = 'antigua'"), 0)
  assert(count(t.c, 'pai_pi_items', "WHERE name = 'nueva'") >= 1)
  assert.strictEqual(t.c.prepare('SELECT state FROM pai_pi_analysis WHERE pass_id = ?').get(ia.passId).state, 'superseded')
  reset()
})

test('B7. revocación durante una lectura: no se lee ni se escribe nada más y el conocimiento se purga', async () => {
  reset()
  const seen = []
  const t = await setup('b7', FILES, { tech: (x) => (seen.push(x.rel), [goodItem(x.rel, x.hash)]) })
  t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at) VALUES (?, 1, 'function', 'f', 'code', 1)").run(t.pid)
  H.beforeRead = () => t.reg.setAccess(t.pid, 'none')
  const i = await pass(t)
  assert.strictEqual(i.state, 'revoked'); assert.deepStrictEqual(seen, [])
  assert.strictEqual(t.pi.knowledgeCount(t.pid), 0)
  assert.strictEqual(count(t.c, 'pai_pi_items'), 0)
  reset()
})

test('B8. exclusión durante la pasada: lo excluido no se lee ni se persiste', async () => {
  reset()
  const seen = []
  const t = await setup('b8', { 'package.json': '{}', 'priv/package.json': '{"x":1}', 'priv/b.ts': 'export const b = 1' }, { tech: (x) => (seen.push(x.rel), [goodItem(x.rel, x.hash)]), symbols: (x) => (seen.push(x.rel), []) })
  H.beforeRead = (rel) => { if (rel === 'package.json') X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'priv') }, [], tick) }
  const i = await pass(t)
  assert(!seen.some((r) => r.startsWith('priv/')), 'no se analiza nada bajo la carpeta excluida')
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE file_id IN (SELECT id FROM pai_pi_files WHERE rel_path LIKE 'priv/%')"), 0)
  assert.notStrictEqual(i.state, 'complete')
  reset()
})

test('B9. archivo modificado entre el descubrimiento y el análisis: no se analiza, queda pendiente de redescubrir y sus resultados se invalidan', async () => {
  reset()
  const seen = []
  const t = await setup('b9', FILES, { tech: (x) => (seen.push(x.rel), [goodItem(x.rel, x.hash)]) })
  const id = file(t.c, t.pid, 'package.json').id
  t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, analyzer, analyzer_version, valid, origin) VALUES (?, ?, 'name', 'viejo', 'code', 1, 'tech', 1, 1, 'observed')").run(t.pid, id)
  t.c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, analyzer, analyzer_version, valid, origin) VALUES (?, ?, 'imports', './y', 'symbols', 1, 1, 'observed')").run(t.pid, id)
  put(t.d, 'package.json', '{"name":"cambiado y mas largo"}')
  const i = await pass(t)
  assert(!seen.includes('package.json')); assert.strictEqual(i.stale, 1); assert.strictEqual(i.state, 'incomplete')
  const f = file(t.c, t.pid, 'package.json')
  assert.strictEqual(f.hash, ''); assert.strictEqual(f.reason, 'stale'); assert.strictEqual(f.analysis_hash, '')
  const it = t.c.prepare("SELECT valid, invalid_reason FROM pai_pi_items WHERE name = 'viejo'").get()
  assert.strictEqual(it.valid, 0); assert.strictEqual(it.invalid_reason, 'stale')
  const rl = t.c.prepare("SELECT valid, invalid_reason FROM pai_pi_relations WHERE target = './y'").get()
  assert.strictEqual(rl.valid, 0); assert.strictEqual(rl.invalid_reason, 'stale')
  // el descubrimiento lo recupera y la siguiente pasada ya lo verifica
  t.scans.start(t.pid, {}); await t.scans.whenIdle(t.pid)
  assert.notStrictEqual(file(t.c, t.pid, 'package.json').hash, '')
  const j = await pass(t); assert.strictEqual(j.state, 'complete'); assert(seen.includes('package.json'))
  reset()
})

test('B10. hash del catálogo equivocado: el contenido leído se descarta sin analizarse', async () => {
  const seen = []
  const t = await setup('b10', FILES, { tech: (x) => (seen.push(x.rel), []), symbols: (x) => (seen.push(x.rel), []), docs: (x) => (seen.push(x.rel), []) })
  t.c.prepare("UPDATE pai_pi_files SET hash = 'deadbeef' WHERE rel_path = 'src/a.ts'").run()
  const i = await pass(t)
  assert(!seen.includes('src/a.ts')); assert.strictEqual(i.stale, 1); assert.strictEqual(i.state, 'incomplete')
  assert.strictEqual(file(t.c, t.pid, 'src/a.ts').hash, '')
})

test('B11. archivo borrado: `missing`, pendiente de redescubrir; el descubrimiento lo barre', async () => {
  const t = await setup('b11')
  fs.rmSync(path.join(t.d, 'src', 'a.ts'))
  const i = await pass(t)
  assert.strictEqual(i.missing, 1); assert.strictEqual(i.state, 'incomplete'); assert.strictEqual(file(t.c, t.pid, 'src/a.ts').reason, 'missing')
  t.scans.start(t.pid, {}); await t.scans.whenIdle(t.pid)
  assert.strictEqual(file(t.c, t.pid, 'src/a.ts'), undefined)
})

// S3.1 (decisión 3.3): la validación es POR ELEMENTO. Antes un elemento inválido descartaba el archivo entero; ahora se guardan los válidos,
// se descarta el inválido y el archivo queda `partial`: no se marca como analizado y la pasada no es `complete`.
test('B12. resultado válido: se persiste con su procedencia y el archivo queda analizado; un elemento inválido se descarta y el archivo queda parcial', async () => {
  const t = await setup('b12', FILES, {
    tech: (x) => [goodItem(x.rel, x.hash)],
    symbols: (x) => [goodItem(x.rel, x.hash, { analyzer: 'symbols', analyzerVersion: 2, itemKey: C.itemKey('symbols', 'name', x.rel, 'demo') }), goodItem(x.rel, x.hash, { analyzer: 'symbols', analyzerVersion: 2, origin: 'observed', confidence: 0.5 })]
  })
  const i = await pass(t)
  assert.strictEqual(i.analyzed, 1); assert.strictEqual(i.errors, 1); assert.strictEqual(i.state, 'incomplete')
  const pj = file(t.c, t.pid, 'package.json')
  assert.strictEqual(pj.analysis_hash, pj.hash); assert.strictEqual(pj.analysis_version, 1)
  const it = t.c.prepare("SELECT * FROM pai_pi_items WHERE analyzer = 'tech'").get()
  assert.strictEqual(it.origin, 'observed'); assert.strictEqual(it.provenance, 'code'); assert.strictEqual(it.valid, 1); assert.strictEqual(it.input_hash, pj.hash)
  assert.strictEqual(file(t.c, t.pid, 'src/a.ts').analysis_hash, '') // parcial: no se marca como analizado
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE analyzer = 'symbols' AND valid = 1"), 1) // solo el elemento válido
  assert.strictEqual(i.partial, 1)
  // segunda pasada: lo ya analizado no se relee
  const seen = []
  const r2 = t.mk({ tech: (x) => (seen.push(x.rel), []) })
  await pass(t, r2); assert(!seen.includes('package.json'))
})

test('B13. invalidación de relaciones por versión de analizador y por cambios del archivo', () => {
  const c = open(path.join(out, `inv${++n}.db`)); c.exec(BASE); migrate(c, MIGRATIONS)
  c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, kind, state) VALUES (1, 'a.ts', 'h', 'code', 'indexed')").run()
  c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, analyzer, analyzer_version, valid, origin) VALUES (1, 1, 'imports', './a', 'symbols', 0, 1, 'observed'), (1, 1, 'imports', './b', 'symbols', 2, 1, 'observed')").run()
  AR.invalidateOutdated(c, 1)
  const v = Object.fromEntries(c.prepare('SELECT target, valid, invalid_reason FROM pai_pi_relations').all().map((r) => [r.target, r]))
  assert.strictEqual(v['./a'].valid, 0); assert.strictEqual(v['./a'].invalid_reason, 'version'); assert.strictEqual(v['./b'].valid, 1)
  AR.invalidateFile(c, 1, 'changed')
  assert.strictEqual(count(c, 'pai_pi_relations', 'WHERE valid = 1'), 0)
  assert.strictEqual(count(c, 'pai_pi_relations'), 2) // se invalida, no se borra
})

test('B14. no arranca si el descubrimiento está en curso, ni sin autorización', async () => {
  const t = await setup('b14')
  t.c.prepare("UPDATE pai_pi_repos SET state = 'indexing' WHERE project_id = ?").run(t.pid)
  assert.throws(() => t.run.start(t.pid), /descubrimiento/)
  t.c.prepare("UPDATE pai_pi_repos SET state = 'updated' WHERE project_id = ?").run(t.pid)
  t.reg.setAccess(t.pid, 'none')
  assert.throws(() => t.run.start(t.pid))
  assert.strictEqual(count(t.c, 'pai_pi_analysis'), 0)
})

test('B15. un descubrimiento que empieza durante el análisis lo deja cediendo (`superseded`)', async () => {
  reset()
  const t = await setup('b15')
  H.beforeRead = (rel) => { if (rel === 'package.json') t.c.prepare("UPDATE pai_pi_repos SET state = 'indexing' WHERE project_id = ?").run(t.pid) }
  const i = await pass(t); assert.strictEqual(i.state, 'superseded')
  reset()
})

test('B16. los analizadores y parsers declarados cargan; nada del análisis importa Electron ni ejecuta código del repo', () => {
  for (const d of ['@babel/parser', 'smol-toml', 'js-yaml', '@lezer/markdown']) require(d)
  for (const f of ['analysis-runner.ts', 'safe-read.ts', 'contract.ts']) {
    const s = fs.readFileSync(path.join(root, 'projects/analysis', f), 'utf8')
    assert(!/from 'electron'|child_process|require\(|eval\(|new Function/.test(s), f)
  }
})

;(async () => {
  let passed = 0, failed = 0
  for (const [name, fn] of tests) {
    reset()
    try { await fn(); passed++; console.log('  ok  ' + name) } catch (e) { failed++; console.log('FALLA ' + name + '\n      ' + (e && e.message)) }
  }
  console.log(`\n${passed} superadas, ${failed} fallidas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* temporal */ }
  process.exit(failed ? 1 : 0)
})()
