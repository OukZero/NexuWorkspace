// Pruebas de F3.3.4 S3.1 (infraestructura de analizadores): contrato, identidad, registro, worker real (plazo, cancelación,
// caída, memoria) y persistencia. Sin Electron, con bases/carpetas temporales y datos sintéticos: `node tools/test-personal-analysis-infra.js`.
// No toca `shutoki.db` ni `memoria.db` reales. Los analizadores son DOBLES de prueba (worker de `tools/fixtures`); no hay concretos.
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
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-inf-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const P = require(path.join(root, 'conversations/permissions.ts'))
const R = require(path.join(root, 'projects/repos.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
const SR = require(path.join(root, 'projects/scan-runner.ts'))
const AR = require(path.join(root, 'projects/analysis/analysis-runner.ts'))
const C = require(path.join(root, 'projects/analysis/contract.ts'))
const RG = require(path.join(root, 'projects/analysis/registry.ts'))
const WP = require(path.join(root, 'projects/analysis/worker-pool.ts'))
const EX = require(path.join(root, 'projects/analysis/executor.ts'))
const FIXTURE = path.join(__dirname, 'fixtures', 'analysis-worker-fixture.js')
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
const open = (file) => { const c = new DatabaseSync(file); c.exec('PRAGMA journal_mode = WAL'); c.exec('PRAGMA busy_timeout = 5000'); return c }
const put = (d, rel, text) => {
  const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text)
  const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old)
}
const count = (c, t, w = '') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get().n)
const file = (c, pid, rel) => c.prepare('SELECT * FROM pai_pi_files WHERE project_id = ? AND rel_path = ?').get(pid, rel)
const reset = () => { for (const k of Object.keys(H)) delete H[k] }
const pools = []
const mkPool = (o = {}) => { const p = WP.createWorkerPool({ workerFile: FIXTURE, size: 1, timeoutMs: 2000, memoryMb: 64, ...o }); pools.push(p); return p }
const inp = (content, rel = 'package.json') => ({ rel, kind: 'manifest', content, hash: 'h' })

async function setup(name, files, { avail = ['tech'], pool = mkPool(), limits, runnerOpts = {} } = {}) {
  const file0 = path.join(fs.mkdtempSync(path.join(out, 'db-')), `m${++n}.db`)
  const c = open(file0); c.exec(BASE); migrate(c, MIGRATIONS)
  const reg = P.createProjectRegistry(c, tick)
  const pi = R.createRepoRegistry(c, tick)
  const d = path.join(out, name + ++n)
  for (const [rel, text] of Object.entries(files)) put(d, rel, text)
  const p = reg.add({ path: d, access: 'read' }); pi.register(p.id)
  const scans = SR.createScanRunner(c, pi)
  scans.start(p.id); const o = await scans.whenIdle(p.id); assert.strictEqual(o.status, 'complete')
  const executor = (a, i, s) => pool.run(a, { rel: i.rel, kind: i.kind, content: i.content, hash: i.hash }, s)
  const mk = (cn = c, pin = pi, extra = {}) => AR.createAnalysisRunner(cn, pin, { now: tick, executor, available: (a) => avail.includes(a), limits, batchSize: 2, hooks: { beforeRead: (r) => H.beforeRead?.(r), beforeFlush: () => H.beforeFlush?.() }, ...runnerOpts, ...extra })
  return { c, reg, pi, d, pid: p.id, scans, mk, run: mk(), pool, file: file0 }
}
const pass = async (t, runner = t.run) => { runner.start(t.pid); return runner.whenIdle(t.pid) }
const rewrite = (t, rel, text) => put(t.d, rel, text)
async function rescan(t) { t.scans.start(t.pid); await t.scans.whenIdle(t.pid) }

const RAW = (o = {}) => ({ origin: 'observed', type: 'function', name: 'f', provenance: 'code', ...o })
const RES = (o = {}) => ({ status: 'ok', items: [RAW()], relations: [], warnings: [], truncated: false, ...o })
const V = (raw, rel = 'src/a.ts', a = 'symbols') => C.validateResult(a, { rel, hash: 'abc' }, raw)

// ───────── Contrato ─────────
test('I1. contrato: ok / partial / unsupported / unparseable', () => {
  assert.strictEqual(V(RES()).status, 'ok')
  assert.strictEqual(V(RES({ status: 'partial' })).status, 'partial')
  const u = V(RES({ status: 'unsupported', items: [RAW()] })); assert.strictEqual(u.status, 'unsupported'); assert.strictEqual(u.items.length, 0)
  const p = V(RES({ status: 'unparseable', items: [RAW()] })); assert.strictEqual(p.status, 'unparseable'); assert.strictEqual(p.items.length, 0)
  const d = V(RES({ items: [RAW(), { nope: 1 }] })); assert.strictEqual(d.status, 'partial'); assert.strictEqual(d.items.length, 1)
})
test('I2. contrato: campos incorrectos, relaciones no admitidas, avisos y exceso de resultados', () => {
  for (const bad of [null, 'x', 5, [], {}, { status: 'ok' }, { status: 'raro', items: [], relations: [] }, { status: 'ok', items: 'a', relations: [] }]) {
    const r = V(bad); assert.strictEqual(r.status, 'unparseable'); assert.strictEqual(r.items.length, 0); assert(r.warnings.some((w) => w.code === 'invalid-result'))
  }
  const r = V(RES({ items: [RAW({ origin: 'x' }), RAW({ type: '' }), RAW({ name: 'a'.repeat(300) }), RAW({ confidence: 2 }), RAW({ line: -1 }), RAW({ name: 'ok1' })] }))
  assert.strictEqual(r.items.length, 1); assert.strictEqual(r.status, 'partial')
  const rel = V(RES({ relations: [{ kind: 'imports', target: './a' }, { kind: 'documents', target: 'b' }, { kind: 'contains', target: 'c' }, { kind: 'exports', target: 'x'.repeat(400) }, { kind: 'reexports', target: './ok' }, null] }))
  assert.deepStrictEqual(rel.relations.map((x) => x.kind), ['imports', 'reexports'])
  for (const w of rel.warnings) { assert(C.WARNING_CODES.includes(w.code)); assert(Number.isInteger(w.count)) }
  const many = V(RES({ items: Array.from({ length: 600 }, (_, i) => RAW({ name: 'n' + i })) }))
  assert.strictEqual(many.truncated, true); assert.strictEqual(many.status, 'partial'); assert(many.warnings.some((w) => w.code === 'per-file-limit'))
  assert(many.items.length <= 600 && many.items.length > 0)
  const f = V(RES({ items: [RAW({ analyzer: 'tech', analyzerVersion: 99, inputHash: 'zzz', filePath: '/etc/x', itemKey: 'tech|k' })] }))
  assert.strictEqual(f.items[0].analyzer, 'symbols'); assert.strictEqual(f.items[0].inputHash, 'abc'); assert.strictEqual(f.items[0].filePath, 'src/a.ts')
  assert(f.items[0].itemKey.startsWith('symbols|'))
  for (const rel of ['/abs/a.ts', 'C:\\x\\a.ts', '../a.ts', 'a/../b.ts', 'a\\b.ts', '']) assert.strictEqual(C.validateResult('symbols', { rel, hash: 'abc' }, RES()).items.length, 0, rel)
  assert.strictEqual(C.validateResult('symbols', { rel: 'a.ts', hash: '' }, RES()).items.length, 0)
})

// ───────── Identidad ─────────
test('I3. identidad: mismo símbolo en dos archivos no se pisa; dos iguales en un archivo se distinguen; clave estable', () => {
  const a = V(RES(), 'src/a.ts').items[0].itemKey, b = V(RES(), 'src/b.ts').items[0].itemKey
  assert.notStrictEqual(a, b)
  assert.strictEqual(V(RES(), 'src/a.ts').items[0].itemKey, a)
  const two = V(RES({ items: [RAW({ line: 1 }), RAW({ line: 9 }), RAW({ line: 9 })] }))
  assert.strictEqual(new Set(two.items.map((i) => i.itemKey)).size, 3); assert.strictEqual(two.items.length, 3)
  const tipo = V(RES({ items: [RAW({ type: 'function' }), RAW({ type: 'class' })] })); assert.strictEqual(new Set(tipo.items.map((i) => i.itemKey)).size, 2)
  const loc = V(RES({ items: [RAW({ name: 'm', local: 'A.m' }), RAW({ name: 'm', local: 'B.m' })] })); assert.strictEqual(new Set(loc.items.map((i) => i.itemKey)).size, 2)
})
test('I4. identidad: sin rutas absolutas y con claves largas acotadas y deterministas', () => {
  const long = 'dir/'.repeat(70) + 'a.ts'
  const k1 = C.fileItemKey('symbols', long, 'function', 'f'), k2 = C.fileItemKey('symbols', long, 'function', 'f')
  assert(k1.length <= 240); assert.strictEqual(k1, k2)
  assert.notStrictEqual(k1, C.fileItemKey('symbols', long, 'function', 'g'))
  assert(!/[A-Za-z]:[\\/]|^\//.test(V(RES(), 'src/a.ts').items[0].itemKey))
  assert(!C.isCanonicalRel('/x') && !C.isCanonicalRel('C:/x') && C.isCanonicalRel('a/b.ts'))
})

// ───────── Registro ─────────
const defs = (over = {}) => ['tech', 'docs', 'structure', 'symbols'].map((id) => ({ id, version: id === 'symbols' ? 2 : 1, kinds: RG.EXPECTED[id].kinds, state: 'pending', module: RG.EXPECTED[id].module, ...over[id] }))
test('I5. registro: registrado, desconocido, duplicado, versión errónea, módulo ajeno, sin implementación e incompatible', () => {
  const r = RG.createAnalyzerRegistry(defs({ tech: { state: 'available' } }))
  assert.strictEqual(r.get('tech').id, 'tech'); assert.strictEqual(r.version('tech'), 1); assert.strictEqual(r.get('nada'), undefined); assert.strictEqual(r.list().length, 4)
  assert.strictEqual(r.isAvailable('tech'), true); assert.strictEqual(r.isAvailable('docs'), false)
  assert.deepStrictEqual(r.compatible('tech', 'manifest'), { ok: true })
  assert.strictEqual(r.compatible('tech', 'doc').ok, false)
  assert.strictEqual(r.compatible('docs', 'doc').ok, false)
  assert.strictEqual(r.compatible('nada', 'doc').ok, false)
  assert.throws(() => RG.createAnalyzerRegistry([...defs(), defs()[0]]))
  assert.throws(() => RG.createAnalyzerRegistry([{ ...defs()[0], id: 'raro' }]))
  assert.throws(() => RG.createAnalyzerRegistry(defs({ tech: { version: 2 } })))
  assert.throws(() => RG.createAnalyzerRegistry(defs({ tech: { module: '../../evil' } })))
  assert.throws(() => RG.createAnalyzerRegistry(defs({ tech: { kinds: ['code'] } })))
  assert.throws(() => RG.createAnalyzerRegistry(defs({ tech: { state: 'ready' } })))
})
test('I6. registro por defecto: los cuatro ids constan; desde S3.4 tech, docs y symbols son operativos', async () => {
  const r = RG.defaultRegistry(); assert.deepStrictEqual(r.list().map((d) => d.id).sort(), ['docs', 'structure', 'symbols', 'tech'])
  // S3.2/S3.3/S3.4 (decisiones aprobadas): tech, docs y symbols pasan a available; structure sigue pending
  for (const d of r.list()) { const on = d.id === 'tech' || d.id === 'docs' || d.id === 'symbols'; assert.strictEqual(d.state, on ? 'available' : 'pending'); assert.strictEqual(r.isAvailable(d.id), on) }
  const ex = EX.createAnalysisExecutor()
  assert.strictEqual(ex.available('tech'), true); assert.strictEqual(ex.available('symbols'), true); assert.strictEqual(ex.available('structure'), false)
  await ex.dispose()
  const t = await setup('reg', { 'package.json': 'OK', 'src/a.ts': 'x' }, { avail: [] })
  await pass(t)
  assert.strictEqual(count(t.c, 'pai_pi_items'), 0)
  assert.throws(() => t.c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target) VALUES (1, 1, 'documents', 'x')").run())
})

// ───────── Worker ─────────
test('I7. worker: ejecución correcta, error del analizador y resultado mal formado', async () => {
  const p = mkPool()
  const r = await p.run('tech', inp('OK')); assert.strictEqual(r.ok, true); assert.strictEqual(r.result.status, 'ok')
  const e = await p.run('tech', inp('THROW')); assert.strictEqual(e.ok, false)
  const b = await p.run('tech', inp('BAD')); assert.strictEqual(b.ok, true); assert.strictEqual(V(b.result).status, 'unparseable')
  assert.strictEqual((await p.run('tech', inp('OK'))).ok, true)
  await p.dispose(); assert.strictEqual(p.size(), 0)
})
test('I8. worker: plazo real (bucle síncrono) con Main sin bloquear, y recuperación', async () => {
  const p = mkPool({ timeoutMs: 400 })
  let maxGap = 0, last = Date.now()
  const iv = setInterval(() => { const t = Date.now(); maxGap = Math.max(maxGap, t - last); last = t }, 10)
  const t0 = Date.now()
  const s = await p.run('tech', inp('SPIN'))
  const el = Date.now() - t0
  clearInterval(iv)
  assert.deepStrictEqual(s, { ok: false, why: 'timeout' }); assert(el >= 380 && el < 3000, 'plazo ' + el + ' ms')
  assert(maxGap < 250, 'Main no se bloqueó (hueco ' + maxGap + ' ms)')
  assert.strictEqual(p.size(), 0)
  assert.deepStrictEqual(await p.run('tech', inp('SLEEP')), { ok: false, why: 'timeout' })
  assert.strictEqual((await p.run('tech', inp('OK'))).ok, true)
  await p.dispose()
})
test('I9. worker: cancelación real (también de bucle síncrono) y señal ya abortada', async () => {
  const p = mkPool({ timeoutMs: 30_000 })
  const ctl = new AbortController(); const t0 = Date.now()
  const pr = p.run('tech', inp('SPIN'), ctl.signal); setTimeout(() => ctl.abort(), 150)
  assert.deepStrictEqual(await pr, { ok: false, why: 'cancelled' }); assert(Date.now() - t0 < 3000)
  assert.strictEqual(p.size(), 0)
  const pre = new AbortController(); pre.abort(); assert.deepStrictEqual(await p.run('tech', inp('OK'), pre.signal), { ok: false, why: 'cancelled' })
  assert.strictEqual((await p.run('tech', inp('OK'))).ok, true)
  await p.dispose()
})
test('I10. worker: terminación inesperada y exceso de memoria se informan sin romper el pool', async () => {
  const p = mkPool({ memoryMb: 48, timeoutMs: 15_000 })
  assert.deepStrictEqual(await p.run('tech', inp('CRASH')), { ok: false, why: 'crash' })
  const m = await p.run('tech', inp('MEM')); assert.strictEqual(m.ok, false); assert(['memory', 'crash'].includes(m.why), m.why)
  assert.strictEqual((await p.run('tech', inp('OK'))).ok, true)
  await p.dispose()
})
test('I11. worker: trabajos en cola no se mezclan y el pool descartado libera recursos', async () => {
  const p = mkPool({ timeoutMs: 30_000 })
  const ctl = new AbortController()
  const pr = p.run('tech', inp('SLEEP'), ctl.signal); setTimeout(() => ctl.abort(), 100)
  assert.strictEqual((await pr).ok, false)
  const [a, b] = await Promise.all([p.run('tech', inp('OK')), p.run('tech', inp('MANY'))])
  assert.strictEqual(a.result.items.length, 1); assert.strictEqual(b.result.items.length, 5)
  const pend = p.run('tech', inp('SLEEP')); await new Promise((r) => setTimeout(r, 100)); await p.dispose()
  assert.strictEqual((await pend).ok, false); assert.strictEqual(p.size(), 0)
  assert.strictEqual((await p.run('tech', inp('OK'))).ok, false)
})
test('I12. el worker no recibe datos sensibles y no tiene vías peligrosas', () => {
  const src = fs.readFileSync(path.join(root, 'projects/analysis/worker-protocol.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  assert(!/conn|DatabaseSync|electron|token|secret|absPath/i.test(src))
  const pool = fs.readFileSync(path.join(root, 'projects/analysis/worker-pool.ts'), 'utf8'); assert(/env: \{\}/.test(pool)); assert(/resourceLimits/.test(pool))
  const ent = fs.readFileSync(path.join(root, 'projects/analysis/worker-entry.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  assert(!/node:fs|node:sqlite|child_process|eval\(|new Function|require\(|import\(/.test(ent))
})

// ───────── Persistencia ─────────
const items = (c, w = '') => c.prepare(`SELECT * FROM pai_pi_items WHERE analyzer <> '' ${w} ORDER BY id`).all()
test('I13. persistencia: ok reemplaza, guarda relaciones y marca el archivo; mismo símbolo en dos archivos convive', async () => {
  const t = await setup('p1', { 'package.json': 'OK', 'sub/package.json': 'OK' })
  const i = await pass(t); assert.strictEqual(i.state, 'complete'); assert.strictEqual(i.analyzed, 2)
  const it = items(t.c); assert.strictEqual(it.length, 2); assert.notStrictEqual(it[0].item_key, it[1].item_key)
  assert(it.every((x) => x.valid === 1 && x.analyzer === 'tech' && x.analyzer_version === 1))
  assert.strictEqual(count(t.c, 'pai_pi_relations', "WHERE valid = 1 AND kind = 'imports'"), 2)
  const f = file(t.c, t.pid, 'package.json'); assert.strictEqual(f.analysis_hash, f.hash)
  rewrite(t, 'package.json', 'MANY'); await rescan(t)
  const i2 = await pass(t); assert.strictEqual(i2.state, 'complete')
  assert.strictEqual(items(t.c, `AND file_id = ${f.id} AND valid = 1`).length, 5)
  assert.strictEqual(count(t.c, 'pai_pi_relations', `WHERE file_id = ${f.id} AND valid = 1`), 0)
})
test('I14. persistencia: dos símbolos de igual nombre en un archivo se guardan ambos', async () => {
  const t = await setup('p2', { 'package.json': 'SAME' })
  await pass(t); const it = items(t.c); assert.strictEqual(it.length, 2); assert.strictEqual(new Set(it.map((x) => x.item_key)).size, 2)
  assert(it.every((x) => !x.item_key.includes(t.d)))
})
test('I15. persistencia: parcial no marca el archivo; unsupported cierra; unparseable no', async () => {
  const t = await setup('p3', { 'package.json': 'OK' })
  await pass(t); assert.strictEqual(items(t.c).length, 1)
  rewrite(t, 'package.json', 'PARTIAL'); await rescan(t)
  const i = await pass(t); assert.strictEqual(i.state, 'incomplete'); assert.strictEqual(i.partial, 1); assert.strictEqual(i.analyzed, 0)
  const f = file(t.c, t.pid, 'package.json'); assert.notStrictEqual(f.analysis_hash, f.hash)
  assert(/partial:1/.test(t.c.prepare('SELECT error FROM pai_pi_analysis WHERE pass_id = ?').get(i.passId).error))
  rewrite(t, 'package.json', 'UNPARSE'); await rescan(t)
  // Cambio semántico aprobado: unparseable no demuestra ausencia, así que lo anterior se conserva como `previous`.
  const iu = await pass(t); assert.strictEqual(iu.state, 'incomplete')
  const kept = items(t.c, 'AND valid = 1'); assert(kept.length >= 1); assert(kept.every((x) => x.invalid_reason === 'previous'))
  rewrite(t, 'package.json', 'UNSUP'); await rescan(t)
  const is = await pass(t); assert.strictEqual(is.state, 'complete'); assert.strictEqual(items(t.c, 'AND valid = 1').length, 0)
})
test('I16. persistencia: un parcial no borra por ausencia elementos del mismo contenido', async () => {
  const t = await setup('p4', { 'package.json': 'MANY' })
  await pass(t); assert.strictEqual(items(t.c).length, 5)
  t.c.prepare("UPDATE pai_pi_files SET analysis_version = 0 WHERE rel_path = 'package.json'").run()
  const partial = { status: 'partial', items: [RAW({ type: 'name', name: 'n0' })], relations: [], warnings: [], truncated: false }
  const r = AR.createAnalysisRunner(t.c, t.pi, { now: tick, executor: async () => ({ ok: true, result: partial }), available: () => true, batchSize: 2 })
  const i = await pass(t, r); assert.strictEqual(i.state, 'incomplete')
  assert.strictEqual(items(t.c, 'AND valid = 1').length, 5)
})
test('I17. persistencia: plazo, caída y fallos no invalidan otra versión; la pasada completa sí', async () => {
  const t = await setup('p5', { 'package.json': 'OK' })
  await pass(t); assert.strictEqual(items(t.c).length, 1)
  t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, analyzer, analyzer_version, valid, origin, item_key, input_hash) VALUES (?, NULL, 'name', 'vieja', 'code', 1, 'tech', 0, 1, 'derived', 'tech|old', 'x')").run(t.pid)
  rewrite(t, 'package.json', 'SPIN'); await rescan(t)
  const tp = mkPool({ timeoutMs: 300 })
  const slow = AR.createAnalysisRunner(t.c, t.pi, { now: tick, executor: (a, i, s) => tp.run(a, { rel: i.rel, kind: i.kind, content: i.content, hash: i.hash }, s), available: () => true, batchSize: 2 })
  const i = await pass(t, slow); assert.strictEqual(i.state, 'incomplete'); assert.strictEqual(i.errors, 1)
  assert(/worker-timeout:1/.test(t.c.prepare('SELECT error FROM pai_pi_analysis WHERE pass_id = ?').get(i.passId).error))
  assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1 AND analyzer_version = 0'), 1)
  rewrite(t, 'package.json', 'CRASH'); await rescan(t)
  const i2 = await pass(t, slow); assert.strictEqual(i2.state, 'incomplete')
  assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1 AND analyzer_version = 0'), 1)
  rewrite(t, 'package.json', 'OK'); await rescan(t)
  const i3 = await pass(t); assert.strictEqual(i3.state, 'complete')
  assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1 AND analyzer_version = 0'), 0)
  assert.strictEqual(t.c.prepare("SELECT invalid_reason AS r FROM pai_pi_items WHERE item_key = 'tech|old'").get().r, 'version')
})
test('I18. persistencia: invalidación por versión por analizador, solo con archivos al día', async () => {
  const t = await setup('p6', { 'package.json': 'OK', 'README.md': 'OK', 'src/a.ts': 'OK' }, { avail: ['tech', 'docs'] })
  const old = (a) => t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, analyzer, analyzer_version, valid, origin, item_key, input_hash) VALUES (?, NULL, 'name', 'v', 'code', 1, ?, 0, 1, 'derived', ?, 'x')").run(t.pid, a, a + '|old')
  old('tech'); old('docs'); old('symbols')
  const i = await pass(t); assert.strictEqual(i.state, 'complete')
  const v = (a) => t.c.prepare('SELECT valid FROM pai_pi_items WHERE item_key = ?').get(a + '|old').valid
  assert.strictEqual(v('tech'), 0); assert.strictEqual(v('docs'), 0); assert.strictEqual(v('symbols'), 1)
  t.c.prepare("UPDATE pai_pi_items SET valid = 1, invalid_reason = '' WHERE item_key = 'tech|old'").run()
  rewrite(t, 'package.json', 'THROW'); await rescan(t)
  const i2 = await pass(t); assert.strictEqual(i2.state, 'incomplete'); assert.strictEqual(v('tech'), 1)
})
test('I19. persistencia: cancelación no persiste el lote ni acepta el resultado tardío', async () => {
  let release
  const gate = new Promise((r) => (release = r))
  const t = await setup('p7', { 'package.json': 'OK', 'sub/package.json': 'OK' })
  const late = AR.createAnalysisRunner(t.c, t.pi, {
    now: tick, available: () => true, batchSize: 2,
    executor: async () => { await gate; return { ok: true, result: RES({ items: [RAW({ type: 'name', name: 'x' })] }) } }
  })
  late.start(t.pid); await new Promise((r) => setTimeout(r, 60)); late.cancel(t.pid); release()
  const i = await late.whenIdle(t.pid); assert.strictEqual(i.state, 'cancelled')
  assert.strictEqual(items(t.c).length, 0); assert.notStrictEqual(file(t.c, t.pid, 'package.json').analysis_hash, file(t.c, t.pid, 'package.json').hash)
  const i2 = await pass(t); assert.strictEqual(i2.state, 'complete')
})
test('I20. persistencia: tope por proyecto (parcial y truncado, sin borrar lo antiguo)', async () => {
  const t = await setup('p8', { 'package.json': 'MANY', 'sub/package.json': 'MANY' }, { limits: { perProject: 7 } })
  const i = await pass(t)
  assert.strictEqual(i.state, 'incomplete'); assert.strictEqual(i.truncated, true)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer <> ''"), 7)
  assert(/project-limit/.test(t.c.prepare('SELECT error FROM pai_pi_analysis WHERE pass_id = ?').get(i.passId).error))
  assert.strictEqual(AR.createAnalysisRunner(t.c, t.pi).status(t.pid).truncated, true)
  const before = items(t.c).map((x) => x.item_key).sort().join()
  const i2 = await pass(t); assert.strictEqual(i2.truncated, true)
  assert.strictEqual(items(t.c).map((x) => x.item_key).sort().join(), before) // mismo conjunto: nada borrado ni añadido
})
test('I21. persistencia: tope real de 200 000 elementos válidos por proyecto', async () => {
  assert.strictEqual(C.ANALYSIS_LIMITS.perProject, 200_000)
  const t = await setup('p9', { 'package.json': 'MANY' })
  t.c.exec('BEGIN')
  t.c.prepare("WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 199998) INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, analyzer, analyzer_version, valid, origin, item_key, input_hash) SELECT ?, NULL, 'name', 'r' || i, 'code', 1, 'symbols', 1, 1, 'derived', 'symbols|r|' || i, 'x' FROM s").run(t.pid)
  t.c.exec('COMMIT')
  const i = await pass(t)
  assert.strictEqual(i.state, 'incomplete'); assert.strictEqual(i.truncated, true)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer <> ''"), 200_000)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE analyzer = 'symbols'"), 199_998)
})
test('I22. persistencia: dos ejecuciones concurrentes no rebasan el tope ni duplican', async () => {
  const t = await setup('p10', { 'package.json': 'MANY', 'sub/package.json': 'MANY', 'x/package.json': 'MANY' }, { limits: { perProject: 6 } })
  const c2 = open(t.file); const pi2 = R.createRepoRegistry(c2, tick)
  const r2 = t.mk(c2, pi2)
  t.run.start(t.pid); r2.start(t.pid)
  await Promise.all([t.run.whenIdle(t.pid), r2.whenIdle(t.pid)])
  const k = count(t.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer <> ''"); assert(k <= 6, 'tope respetado: ' + k)
  assert.strictEqual(t.c.prepare("SELECT COUNT(*) AS n FROM (SELECT item_key FROM pai_pi_items WHERE item_key <> '' GROUP BY project_id, item_key HAVING COUNT(*) > 1)").get().n, 0)
  assert.strictEqual(count(t.c, 'pai_pi_analysis', "WHERE state = 'running'"), 0)
  c2.close()
})
test('I23. persistencia: revocación, exclusión y purga durante el análisis no dejan conocimiento', async () => {
  const t = await setup('p11', { 'package.json': 'OK', 'sub/package.json': 'OK' })
  H.beforeFlush = () => t.reg.setAccess(t.pid, 'none')
  const i = await pass(t); assert.notStrictEqual(i.state, 'complete'); assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1'), 0)
  reset()
  const t2 = await setup('p12', { 'package.json': 'OK', 'priv/package.json': 'OK' })
  H.beforeFlush = () => X.addExclusion(t2.c, { kind: 'folder', value: path.join(t2.d, 'priv') }, [], tick)
  const i2 = await pass(t2); assert.notStrictEqual(i2.state, 'complete')
  assert.strictEqual(count(t2.c, 'pai_pi_items', "WHERE valid = 1 AND file_id IN (SELECT id FROM pai_pi_files WHERE rel_path LIKE 'priv/%')"), 0)
})
test('I24. persistencia: el archivo cambia entre lectura y escritura → resultado descartado', async () => {
  const t = await setup('p14', { 'package.json': 'OK' })
  H.beforeFlush = () => t.c.prepare("UPDATE pai_pi_files SET hash = 'otro' WHERE rel_path = 'package.json'").run()
  await pass(t); assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1'), 0)
})
test('I25. relaciones: solo imports/exports/reexports y se retiran con el contenido anterior', async () => {
  const t = await setup('p15', { 'package.json': 'REL' })
  await pass(t)
  assert.deepStrictEqual(t.c.prepare('SELECT kind FROM pai_pi_relations WHERE valid = 1 ORDER BY id').all().map((r) => r.kind), ['imports'])
  // unparseable conserva la relación anterior (como `previous`); unsupported sí la retira.
  rewrite(t, 'package.json', 'UNPARSE'); await rescan(t); await pass(t)
  assert.strictEqual(count(t.c, 'pai_pi_relations', 'WHERE valid = 1'), 1)
  rewrite(t, 'package.json', 'UNSUP'); await rescan(t); await pass(t)
  assert.strictEqual(count(t.c, 'pai_pi_relations', 'WHERE valid = 1'), 0)
})

;(async () => {
  let passed = 0, failed = 0
  for (const [name, fn] of tests) {
    reset()
    try { await fn(); passed++; console.log('  ok  ' + name) } catch (e) { failed++; console.log('FALLA ' + name + '\n      ' + (e && (e.stack || e.message)).split('\n').slice(0, 4).join('\n      ')) }
  }
  for (const p of pools) await p.dispose().catch(() => undefined)
  console.log(`\n${passed} superadas, ${failed} fallidas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* temporal */ }
  process.exit(failed ? 1 : 0)
})()
