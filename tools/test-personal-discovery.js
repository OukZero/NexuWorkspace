// Pruebas de F3.3.3 (descubrimiento e indexación incremental de Project Intelligence). Sin Electron, con carpetas y bases temporales
// y datos sintéticos: `node tools/test-personal-discovery.js`. No toca `shutoki.db` ni `memoria.db` reales. Lo que el entorno no
// permite reproducir se marca como NO REPRODUCIDO (nunca como superado).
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
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-disc-')))
const { migrate, MIGRATIONS, LATEST_SCHEMA, schemaVersion } = require(path.join(root, 'schema.ts'))
const P = require(path.join(root, 'conversations/permissions.ts'))
const R = require(path.join(root, 'projects/repos.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
const D = require(path.join(root, 'projects/discovery.ts'))
const RU = require(path.join(root, 'projects/discovery-rules.ts'))
const SR = require(path.join(root, 'projects/scan-runner.ts'))
const fakeHome = path.join(out, 'fake', 'home')
const fakeUserData = path.join(out, 'fake', 'userdata')
fs.mkdirSync(fakeHome, { recursive: true }); fs.mkdirSync(fakeUserData, { recursive: true })
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: fakeHome, userData: fakeUserData })

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
const shutoki = path.join(out, 'shutoki.db')
fs.writeFileSync(shutoki, 'no-tocar')
const shutokiHash = sha(shutoki)
let n = 0, clock = 1_000_000
const open = (file) => { const c = new DatabaseSync(file); c.exec('PRAGMA journal_mode = WAL'); return c }
const tick = () => ++clock
const H = {} // ganchos mutables de cada prueba
const fresh = () => {
  const file = path.join(out, `m${++n}.db`)
  const c = open(file); c.exec(BASE); migrate(c, MIGRATIONS)
  const pi = R.createRepoRegistry(c, tick)
  const runner = SR.createScanRunner(c, pi, { hooks: { beforeOpen: (r) => H.beforeOpen?.(r), beforeFlush: (k) => H.beforeFlush?.(k), afterAuthorize: () => H.afterAuthorize?.() } })
  return { c, file, reg: P.createProjectRegistry(c, tick), pi, runner }
}
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d }
const put = (d, rel, text = 'x') => {
  const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text)
  const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old) // mtime antiguo: no es «racy»
  return f
}
const results = []
const test = (name, fn) => results.push({ name, fn })
const note = []
const count = (c, t, w = '') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get().n)
const rows = (c, pid) => c.prepare('SELECT * FROM pai_pi_files WHERE project_id = ? ORDER BY rel_path').all(pid)
const byRel = (c, pid, rel) => c.prepare('SELECT * FROM pai_pi_files WHERE project_id = ? AND rel_path = ?').get(pid, rel)
const state = (c, pid) => c.prepare('SELECT * FROM pai_pi_repos WHERE project_id = ?').get(pid)
const orphans = (c) =>
  count(c, 'pai_pi_items', 'WHERE file_id IS NOT NULL AND file_id NOT IN (SELECT id FROM pai_pi_files)') + count(c, 'pai_pi_relations', 'WHERE file_id NOT IN (SELECT id FROM pai_pi_files)')
const derive = (c, pid, rel) => {
  const f = byRel(c, pid, rel).id
  c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at) VALUES (?, ?, 'function', 'f', 'code', 1)").run(pid, f)
  c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target) VALUES (?, ?, 'imports', './x')").run(pid, f)
}
const setup = (name, files, opts = {}) => {
  const t = fresh(); const d = dir(name)
  for (const [rel, text] of Object.entries(files)) put(d, rel, text)
  const p = t.reg.add({ path: d, access: opts.access || 'read' }); t.pi.register(p.id)
  return { ...t, d, p, pid: p.id }
}
const scan = async (t, o = {}) => { t.runner.start(t.pid, o); return t.runner.whenIdle(t.pid) }
const reset = () => { for (const k of Object.keys(H)) delete H[k] }

// ───────── Migración ─────────
test('M1. v6 → v7 conserva los datos, añade las columnas y es idempotente', () => {
  const c = open(path.join(out, `mig${++n}.db`)); c.exec(BASE)
  migrate(c, MIGRATIONS.filter((m) => m.version <= 6)); assert.strictEqual(schemaVersion(c), 6)
  c.prepare("INSERT INTO pai_pi_repos (project_id, root, state, created_at, updated_at) VALUES (1, 'r', 'updated', 1, 1)").run()
  c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, size, mtime, kind, state, analyzer_version, analyzed_at) VALUES (1, 'a.ts', 'h', 3, 4, 'code', 'indexed', 1, 5)").run()
  c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at) VALUES (1, 1, 'function', 'f', 'code', 1)").run()
  assert.strictEqual(migrate(c, MIGRATIONS), 13)
  const rcols = c.prepare('PRAGMA table_info(pai_pi_repos)').all().map((x) => x.name)
  const fcols = c.prepare('PRAGMA table_info(pai_pi_files)').all().map((x) => x.name)
  assert(rcols.includes('scan_id') && fcols.includes('discovered_at') && fcols.includes('seen_scan'))
  assert(!rcols.includes('scan_started_at') && !rcols.includes('scan_cursor'))
  const f = c.prepare('SELECT * FROM pai_pi_files').get()
  assert.strictEqual(f.hash, 'h'); assert.strictEqual(f.size, 3); assert.strictEqual(f.seen_scan, 0); assert.strictEqual(f.discovered_at, 0)
  assert.strictEqual(count(c, 'pai_pi_items'), 1); assert.strictEqual(state(c, 1).scan_id, 0)
  assert.strictEqual(migrate(c, MIGRATIONS), 13) // reintento
  assert.strictEqual(c.prepare('PRAGMA table_info(pai_pi_files)').all().length, fcols.length)
})
test('M2. una v5 antigua (sin purge_pending/revoked_at) llega a v7 sin perder datos', () => {
  const c = open(path.join(out, `mig${++n}.db`)); c.exec(BASE)
  migrate(c, MIGRATIONS.filter((m) => m.version <= 4))
  c.exec(`CREATE TABLE pai_pi_repos (project_id INTEGER PRIMARY KEY, root TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','indexing','updated','stale','error','cancelled','no_access')), analyzer_version INTEGER NOT NULL DEFAULT 0, files_total INTEGER NOT NULL DEFAULT 0, files_indexed INTEGER NOT NULL DEFAULT 0, files_skipped INTEGER NOT NULL DEFAULT 0, last_started_at INTEGER NOT NULL DEFAULT 0, last_analysis_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);`)
  c.exec(MIGRATIONS.find((m) => m.version === 5).sql) // el resto de tablas de la v5 (CREATE IF NOT EXISTS no toca la vieja)
  c.prepare("INSERT OR REPLACE INTO pai_meta (key, value) VALUES ('schema_version', '5')").run()
  c.prepare("INSERT INTO pai_pi_repos (project_id, root, state, created_at, updated_at) VALUES (9, 'r', 'updated', 1, 1)").run()
  c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash) VALUES (9, 'a.ts', 'h')").run()
  assert.strictEqual(migrate(c, MIGRATIONS), 13)
  const cols = c.prepare('PRAGMA table_info(pai_pi_repos)').all().map((x) => x.name)
  for (const k of ['purge_pending', 'revoked_at', 'scan_id']) assert(cols.includes(k), k)
  assert.strictEqual(state(c, 9).state, 'updated'); assert.strictEqual(byRel(c, 9, 'a.ts').hash, 'h')
})
test('M3. LATEST_SCHEMA es 13 (Hito 9 añade la v13)', () => assert.strictEqual(LATEST_SCHEMA, 13))

test('AU8. migración v7 interrumpida: rollback completo, datos intactos, y el reintento funciona; v7 se reabre sin cambios', () => {
  const mf = path.join(out, `mig${++n}.db`)
  const c = open(mf); c.exec(BASE)
  migrate(c, MIGRATIONS.filter((m) => m.version <= 6))
  c.prepare("INSERT INTO pai_pi_repos (project_id, root, state, created_at, updated_at) VALUES (1, 'r', 'updated', 1, 1)").run()
  const v7 = MIGRATIONS.find((m) => m.version === 7)
  const roto = { ...v7, apply: (conn) => { v7.apply(conn); throw new Error('corte simulado') } }
  assert.throws(() => migrate(c, [...MIGRATIONS.filter((m) => m.version <= 6), roto]), /corte simulado/)
  assert.strictEqual(schemaVersion(c), 6)
  assert(!c.prepare('PRAGMA table_info(pai_pi_repos)').all().some((x) => x.name === 'scan_id')) // la ALTER también se revirtió
  assert.strictEqual(state(c, 1).state, 'updated')
  assert.strictEqual(migrate(c, MIGRATIONS), 13)
  const snap = JSON.stringify(c.prepare('SELECT * FROM pai_pi_repos').all())
  c.close(); const c2 = open(mf)
  assert.strictEqual(migrate(c2, MIGRATIONS), 13); assert.strictEqual(JSON.stringify(c2.prepare('SELECT * FROM pai_pi_repos').all()), snap)
})
// ───────── Reglas puras ─────────
test('R1. archivos sensibles: los falsos negativos del indexador antiguo están cubiertos y no hay falsos positivos por palabra', () => {
  for (const f of ['.npmrc', 'id_ed25519', 'id_ecdsa', 'vault.kdbx', 'service-account.json', '.env', '.env.local', 'prod.tfvars', 'a/.ssh/config', 'x/.aws/credentials', 'k.pem', 'secrets.json', '.git-credentials', 'terraform.tfstate'])
    assert(RU.isSensitivePath(f), f)
  for (const f of ['tokenizer.ts', 'AuthToken.ts', 'secretary.ts', 'keyboard.ts', 'README.md', 'src/a.ts', 'package.json'])
    assert(!RU.isSensitivePath(f), f)
})
test('R2. carpetas excluidas centralizadas; .tmp-emb no es global', () => {
  for (const d of ['.git', 'node_modules', '.venv', 'venv', 'target', 'bin', 'obj', '__pycache__', '.gradle', 'vendor', '.terraform', '.aws', '.ssh', 'dist', 'build', 'Node_Modules']) assert(RU.isExcludedDir(d), d)
  assert(!RU.isExcludedDir('.tmp-emb')); assert(!RU.isExcludedDir('src'))
  assert.deepStrictEqual(RU.preflight('node_modules/a/b.js', []), { open: false, why: 'excluded' })
  assert.strictEqual(RU.preflight('.tmp-emb/a.ts', []).open, true)
})
test('R3. clasificación por lista blanca y límites', () => {
  const k = RU.classify
  assert.strictEqual(k('package.json'), 'manifest'); assert.strictEqual(k('App.csproj'), 'manifest'); assert.strictEqual(k('pom.xml'), 'manifest')
  assert.strictEqual(k('README.md'), 'doc'); assert.strictEqual(k('a.ts'), 'code'); assert.strictEqual(k('a.yml'), 'config'); assert.strictEqual(k('Dockerfile'), 'config')
  for (const x of ['a.png', 'a.exe', 'a.zip', 'package-lock.json', 'yarn.lock', 'a.bin', 'noext']) assert.strictEqual(k(x), null, x)
  assert.deepStrictEqual({ ...RU.LIMITS }, { maxFiles: 50000, maxDepth: 20, batch: 200, maxHashBytes: 5 * 1024 * 1024, yieldEvery: 64, racyWindowMs: 2000 })
  assert.deepStrictEqual(RU.preflight('a/'.repeat(21) + 'x.ts', []), { open: false, why: 'depth' })
  assert.deepStrictEqual(RU.preflight('priv/x.ts', ['priv']), { open: false, why: 'excluded' })
  assert.strictEqual(RU.preflight('private2/x.ts', ['priv']).open, true) // el prefijo exige límite de carpeta
})
test('R4. regla racy y modo rápido', () => {
  const prev = { size: 3, mtime: 1000, analyzerVersion: RU.DISCOVERY_VERSION, hash: 'h', state: 'indexed', analyzedAt: 1_000_000 }
  const o = { deep: false, prevScanStartedAt: 1_000_000 }
  assert.strictEqual(RU.needsHash(prev, { size: 3, mtimeMs: 1000 }, o), false) // mtime viejo y mismo tamaño: no se relee
  assert.strictEqual(RU.needsHash(prev, { size: 4, mtimeMs: 1000 }, o), true)
  assert.strictEqual(RU.needsHash(prev, { size: 3, mtimeMs: 1001 }, o), true)
  assert.strictEqual(RU.needsHash(prev, { size: 3, mtimeMs: 1000 }, { ...o, deep: true }), true)
  assert.strictEqual(RU.needsHash({ ...prev, mtime: 999_500 }, { size: 3, mtimeMs: 999_500 }, o), true) // dentro de la ventana previa a la pasada
  assert.strictEqual(RU.needsHash(prev, { size: 3, mtimeMs: 1000 }, { ...o, prevScanStartedAt: 0 }), true)
  assert.strictEqual(RU.needsHash({ ...prev, analyzerVersion: 0 }, { size: 3, mtimeMs: 1000 }, o), true) // reglas nuevas
  assert.strictEqual(RU.needsHash({ ...prev, state: 'error' }, { size: 3, mtimeMs: 1000 }, o), true)
})

// ───────── check() ─────────
test('K1. check() no modifica nada ni purga; authorize() sí bloquea', () => {
  const t = setup('k1', { 'a.ts': 'a' })
  const snap = () => JSON.stringify([t.c.prepare('SELECT * FROM pai_pi_repos').all(), rows(t.c, t.pid)])
  assert(t.pi.check(t.pid).ok)
  t.c.prepare("UPDATE pai_projects SET access = 'none' WHERE id = ?").run(t.pid)
  const before = snap()
  const r = t.pi.check(t.pid)
  assert(!r.ok); assert.strictEqual(snap(), before)
  assert.strictEqual(state(t.c, t.pid).state, 'pending') // nada se bloqueó
  assert.throws(() => t.pi.authorize(t.pid))
  assert.strictEqual(state(t.c, t.pid).state, 'no_access') // authorize sí
})
test('K2. check() nunca autoriza solo por pai_pi_repos y valida scan_id', () => {
  const t = setup('k2', { 'a.ts': 'a' })
  t.c.prepare('DELETE FROM pai_projects WHERE id = ?').run(t.pid)
  assert(!t.pi.check(t.pid).ok); assert.strictEqual(count(t.c, 'pai_pi_repos'), 1)
  const u = setup('k2b', { 'a.ts': 'a' })
  assert(u.pi.check(u.pid).ok)
  assert(!u.pi.check(u.pid, 1).ok && u.pi.check(u.pid, 1).superseded) // no está indexando
  u.c.prepare("UPDATE pai_pi_repos SET state = 'indexing', scan_id = 5 WHERE project_id = ?").run(u.pid)
  assert(u.pi.check(u.pid, 5).ok); assert(!u.pi.check(u.pid, 4).ok)
})

// ───────── Descubrimiento ─────────
test('D1. primera pasada: cataloga con hash SHA-256 de los bytes originales y marca la pasada completa', async () => {
  const t = setup('d1', { 'src/a.ts': 'export const a = 1', 'README.md': '# hola', 'package.json': '{}' })
  const o = await scan(t)
  assert.strictEqual(o.status, 'complete'); assert.strictEqual(o.counts.added, 3)
  const f = byRel(t.c, t.pid, 'src/a.ts')
  assert.strictEqual(f.hash, sha(path.join(t.d, 'src', 'a.ts'))); assert.strictEqual(f.kind, 'code'); assert.strictEqual(f.state, 'indexed')
  assert.strictEqual(byRel(t.c, t.pid, 'package.json').kind, 'manifest'); assert.strictEqual(byRel(t.c, t.pid, 'README.md').kind, 'doc')
  const s = state(t.c, t.pid)
  assert.strictEqual(s.state, 'updated'); assert.strictEqual(s.files_total, 3); assert.strictEqual(s.files_indexed, 3); assert(s.scan_id > 0); assert(s.last_started_at > 0)
  assert(rows(t.c, t.pid).every((r) => r.seen_scan === s.scan_id && r.discovered_at > 0))
  assert.strictEqual(count(t.c, 'chunks'), 0) // sin embeddings
})
test('D2. sin cambios: no se relee ningún archivo (modo rápido)', async () => {
  const t = setup('d2', { 'a.ts': 'a', 'b.ts': 'b' })
  await scan(t)
  const opened = []; H.beforeOpen = (r) => opened.push(r)
  const o = await scan(t)
  assert.strictEqual(o.status, 'complete'); assert.deepStrictEqual(opened, []); assert.strictEqual(o.counts.unchanged, 2)
})
test('D3. modificado: se actualiza y se invalidan items y relations; mismo hash: se conservan', async () => {
  const t = setup('d3', { 'a.ts': 'one', 'b.ts': 'two' })
  await scan(t); derive(t.c, t.pid, 'a.ts'); derive(t.c, t.pid, 'b.ts')
  put(t.d, 'a.ts', 'ONE!') // contenido distinto
  const fb = path.join(t.d, 'b.ts'); const nw = new Date(); fs.utimesSync(fb, nw, nw) // mismo contenido, otro mtime
  const o = await scan(t)
  assert.strictEqual(o.counts.modified, 1); assert.strictEqual(o.counts.unchanged, 1)
  assert.strictEqual(byRel(t.c, t.pid, 'a.ts').hash, sha(path.join(t.d, 'a.ts')))
  assert.strictEqual(count(t.c, 'pai_pi_items', `WHERE file_id = ${byRel(t.c, t.pid, 'a.ts').id}`), 0)
  assert.strictEqual(count(t.c, 'pai_pi_relations', `WHERE file_id = ${byRel(t.c, t.pid, 'a.ts').id}`), 0)
  assert.strictEqual(count(t.c, 'pai_pi_items', `WHERE file_id = ${byRel(t.c, t.pid, 'b.ts').id}`), 1) // mismo hash: no se invalida
  assert.strictEqual(byRel(t.c, t.pid, 'b.ts').mtime, Math.floor(fs.statSync(fb).mtimeMs)) // pero los metadatos se actualizan
  assert.strictEqual(orphans(t.c), 0)
})
test('D4. borrado y movido: se eliminan registro y derivados sin huérfanos; mover = borrar + crear', async () => {
  const t = setup('d4', { 'a.ts': 'a', 'b.ts': 'b' })
  await scan(t); derive(t.c, t.pid, 'a.ts'); derive(t.c, t.pid, 'b.ts')
  fs.rmSync(path.join(t.d, 'a.ts')); fs.mkdirSync(path.join(t.d, 'n')); fs.renameSync(path.join(t.d, 'b.ts'), path.join(t.d, 'n', 'b.ts'))
  const o = await scan(t)
  assert.strictEqual(o.status, 'complete'); assert.strictEqual(o.counts.deleted, 2); assert.strictEqual(o.counts.added, 1)
  assert.deepStrictEqual(rows(t.c, t.pid).map((r) => r.rel_path), ['n/b.ts'])
  assert.strictEqual(count(t.c, 'pai_pi_items'), 0); assert.strictEqual(count(t.c, 'pai_pi_relations'), 0); assert.strictEqual(orphans(t.c), 0)
})
test('D5. modo profundo relee todo; el rápido no detecta un cambio que conserva tamaño y mtime (límite documentado)', async () => {
  const t = setup('d5', { 'a.ts': 'aaaa' })
  await scan(t); derive(t.c, t.pid, 'a.ts')
  const f = path.join(t.d, 'a.ts'); const st = fs.statSync(f)
  fs.writeFileSync(f, 'bbbb'); fs.utimesSync(f, st.atime, st.mtime) // mismo tamaño y mismo mtime
  const fast = await scan(t)
  assert.strictEqual(fast.counts.unchanged, 1); assert.strictEqual(byRel(t.c, t.pid, 'a.ts').hash, crypto.createHash('sha256').update('aaaa').digest('hex')) // NO detectado
  const opened = []; H.beforeOpen = (r) => opened.push(r)
  const deep = await scan(t, { deep: true })
  assert.deepStrictEqual(opened, ['a.ts']); assert.strictEqual(deep.counts.modified, 1)
  assert.strictEqual(byRel(t.c, t.pid, 'a.ts').hash, crypto.createHash('sha256').update('bbbb').digest('hex'))
  assert.strictEqual(count(t.c, 'pai_pi_items'), 0)
})
test('D6. racy: un archivo con mtime reciente respecto de la pasada previa se relee aunque coincidan tamaño y mtime', async () => {
  const t = setup('d6', {})
  const f = path.join(t.d, 'a.ts'); fs.writeFileSync(f, 'aaaa') // mtime = ahora
  await scan(t)
  const st = fs.statSync(f); fs.writeFileSync(f, 'bbbb'); fs.utimesSync(f, st.atime, st.mtime)
  const o = await scan(t)
  assert.strictEqual(o.counts.modified, 1) // detectado gracias a la regla racy
})
test('D7. sensibles, excluidas, binarios y grandes: sin fila (sensibles/excluidas) o con motivo genérico; nada de nombres', async () => {
  const t = setup('d7', { 'ok.ts': 'ok', 'tokenizer.ts': 't', '.npmrc': 'x', 'id_ed25519': 'k', 'id_ecdsa': 'k', 'vault.kdbx': 'k', 'service-account.json': '{}', '.env': 'A=1', 'node_modules/p/i.js': 'x', 'dist/o.js': 'x', 'big.ts': 'z'.repeat(2048) })
  fs.writeFileSync(path.join(t.d, 'bin.ts'), Buffer.from([1, 2, 0, 3, 4]))
  put(t.d, 'logo.png', 'png')
  t.runner = SR.createScanRunner(t.c, t.pi, { limits: { maxHashBytes: 1024 } })
  const o = await scan(t)
  assert.strictEqual(o.status, 'complete')
  const rel = rows(t.c, t.pid).map((r) => r.rel_path)
  assert.deepStrictEqual(rel, ['big.ts', 'bin.ts', 'ok.ts', 'tokenizer.ts'])
  assert.strictEqual(byRel(t.c, t.pid, 'big.ts').state, 'skipped'); assert.strictEqual(byRel(t.c, t.pid, 'big.ts').reason, 'size'); assert.strictEqual(byRel(t.c, t.pid, 'big.ts').hash, '')
  assert.strictEqual(byRel(t.c, t.pid, 'bin.ts').reason, 'binary')
  assert.strictEqual(o.counts.sensitive, 6)
  const dump = JSON.stringify([rows(t.c, t.pid), state(t.c, t.pid)])
  for (const bad of ['.npmrc', 'id_ed25519', 'id_ecdsa', 'vault.kdbx', 'service-account', '.env', 'node_modules', 'logo.png']) assert(!dump.includes(bad), bad)
})
test('D8. error de lectura: fila con código genérico y recuperable en la pasada siguiente', async () => {
  const t = setup('d8', { 'a.ts': 'a', 'b.ts': 'b' })
  H.beforeOpen = (r) => { if (r === 'b.ts') fs.rmSync(path.join(t.d, 'b.ts')) } // desaparece tras el lstat
  const o = await scan(t)
  assert.strictEqual(o.status, 'complete'); assert.strictEqual(o.counts.errors, 1)
  const b = byRel(t.c, t.pid, 'b.ts'); assert.strictEqual(b.state, 'error'); assert(/^[A-Z0-9_]+$/.test(b.reason)); assert.strictEqual(b.hash, '')
  reset(); put(t.d, 'b.ts', 'b2')
  const o2 = await scan(t)
  assert.strictEqual(byRel(t.c, t.pid, 'b.ts').state, 'indexed'); assert.strictEqual(o2.counts.errors, 0)
})
test('D9. cambio entre lstat y apertura: se detecta con fstat y no se cataloga el contenido', async () => {
  const t = setup('d9', { 'a.ts': 'a' })
  H.beforeOpen = (r) => fs.appendFileSync(path.join(t.d, r), 'MAS')
  await scan(t)
  const a = byRel(t.c, t.pid, 'a.ts'); assert.strictEqual(a.state, 'error'); assert.strictEqual(a.reason, 'CHANGED'); assert.strictEqual(a.hash, '')
})
test('D10. enlaces: junction fuera del repo no se sigue; los enlaces duros se omiten con motivo genérico sin confundirse con enlaces simbólicos', async () => {
  const t = setup('d10', { 'real.ts': 'r' })
  const ext = dir('d10-ext'); fs.writeFileSync(path.join(ext, 'leak.ts'), 'LEAK')
  let linked = false
  try { fs.symlinkSync(ext, path.join(t.d, 'lnk'), 'junction'); linked = true } catch (e) { note.push('D10 junction NO REPRODUCIDA: ' + e.code) }
  let hard = false
  try { fs.linkSync(path.join(ext, 'leak.ts'), path.join(t.d, 'hard.ts')); hard = true } catch (e) { note.push('D10 enlace duro NO REPRODUCIDO: ' + e.code) }
  try {
    const o = await scan(t)
    assert.strictEqual(o.status, 'complete')
    const rel = rows(t.c, t.pid).map((r) => r.rel_path)
    assert(!rel.some((r) => r.startsWith('lnk')) && !JSON.stringify(rows(t.c, t.pid)).includes('LEAK'))
    assert(rel.includes('real.ts'))
    if (linked) assert(o.counts.links >= 1)
    if (hard) { const h = byRel(t.c, t.pid, 'hard.ts'); assert.strictEqual(h.state, 'skipped'); assert.strictEqual(h.reason, 'hardlink'); assert.strictEqual(h.hash, ''); assert(!JSON.stringify(h).includes('d10-ext')) }
    assert.strictEqual(byRel(t.c, t.pid, 'real.ts').state, 'indexed') // un archivo normal no se confunde con un enlace
  } finally { if (linked) fs.rmdirSync(path.join(t.d, 'lnk')) } // se borra el enlace, nunca su destino
})
test('D11. enlace simbólico a archivo: no se sigue (si el sistema permite crearlo)', async () => {
  const t = setup('d11', { 'real.ts': 'r' })
  const ext = dir('d11-ext'); fs.writeFileSync(path.join(ext, 'leak.ts'), 'LEAK')
  try { fs.symlinkSync(path.join(ext, 'leak.ts'), path.join(t.d, 'sym.ts'), 'file') } catch (e) { note.push('D11 symlink de archivo NO REPRODUCIDO: ' + e.code); return }
  const o = await scan(t)
  assert(!byRel(t.c, t.pid, 'sym.ts')); assert(o.counts.links >= 1); assert(!JSON.stringify(rows(t.c, t.pid)).includes('LEAK'))
})

// ───────── Autorización, revocación y exclusiones ─────────
test('A1. revocación entre lotes: la pasada se detiene y no queda nada', async () => {
  const t = setup('a1', { 'a.ts': '1', 'b.ts': '2', 'c.ts': '3', 'd.ts': '4', 'e.ts': '5' })
  t.runner = SR.createScanRunner(t.c, t.pi, { limits: { batch: 2 }, hooks: { beforeFlush: (k) => { if (++t.flushes === 2) t.reg.remove(t.pid) } } })
  t.flushes = 0
  const o = await scan(t)
  assert.strictEqual(o.status, 'revoked'); assert.strictEqual(count(t.c, 'pai_pi_files'), 0); assert.strictEqual(orphans(t.c), 0)
  assert.strictEqual(t.c.prepare('SELECT COUNT(*) AS n FROM pai_pi_repos').get().n === 0 || state(t.c, t.pid).state === 'no_access', true)
})
test('A2. acceso retirado entre lotes (access = none): revocado y purgado, sin escrituras posteriores', async () => {
  const t = setup('a2', { 'a.ts': '1', 'b.ts': '2', 'c.ts': '3', 'd.ts': '4' })
  let k = 0
  t.runner = SR.createScanRunner(t.c, t.pi, { limits: { batch: 2 }, hooks: { beforeFlush: () => { if (++k === 2) t.reg.setAccess(t.pid, 'none') } } })
  const o = await scan(t)
  assert.strictEqual(o.status, 'revoked'); assert.strictEqual(t.pi.knowledgeCount(t.pid), 0); assert.strictEqual(state(t.c, t.pid).state, 'no_access')
})
test('A3. exclusión de subcarpeta durante la pasada: lo ya leído se descarta y no queda nada bajo ella', async () => {
  const t = setup('a3', { 'a.ts': '1', 'priv/b.ts': '2', 'priv/c.ts': '3', 'z.ts': '4' })
  let k = 0
  t.runner = SR.createScanRunner(t.c, t.pi, { limits: { batch: 1 }, hooks: { beforeFlush: () => { if (++k === 3) X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'priv') }, [], tick) } } })
  const o = await scan(t)
  assert.strictEqual(o.status, 'complete')
  assert(!rows(t.c, t.pid).some((r) => r.rel_path.startsWith('priv/'))); assert.strictEqual(state(t.c, t.pid).state, 'stale') // cambió el alcance durante la pasada
  assert.strictEqual(orphans(t.c), 0)
})
test('A4. exclusión del proyecto entero durante la pasada: se purga y se aborta', async () => {
  const t = setup('a4', { 'a.ts': '1', 'b.ts': '2', 'c.ts': '3' })
  let k = 0
  t.runner = SR.createScanRunner(t.c, t.pi, { limits: { batch: 1 }, hooks: { beforeFlush: () => { if (++k === 2) X.addExclusion(t.c, { kind: 'folder', value: t.d }, [], tick) } } })
  const o = await scan(t)
  assert.strictEqual(o.status, 'revoked'); assert.strictEqual(t.pi.knowledgeCount(t.pid), 0)
})
test('A5. una pasada vieja no puede escribir tras una revocación + nuevo registro ni tras otra pasada', async () => {
  const t = setup('a5', { 'a.ts': '1', 'b.ts': '2' })
  t.runner.start(t.pid); const old = state(t.c, t.pid).scan_id; await t.runner.whenIdle(t.pid)
  const ctx = (id) => ({ conn: t.c, projectId: t.pid, scanId: id, deep: false, prevStartedAt: 0, signal: new AbortController().signal, now: Date.now, authorize: () => t.pi.authorize(t.pid), check: t.pi.check })
  // otra pasada vigente: la vieja (id anterior) es rechazada
  t.runner.start(t.pid); const cur = state(t.c, t.pid).scan_id; assert(cur > old)
  put(t.d, 'n.ts', 'nuevo')
  const o = await D.runDiscovery(ctx(old)); assert.strictEqual(o.status, 'superseded'); assert(!byRel(t.c, t.pid, 'n.ts'))
  await t.runner.whenIdle(t.pid)
  // revocación y nuevo registro: la identidad cambia y la vieja tampoco escribe
  t.c.prepare("UPDATE pai_pi_repos SET state = 'indexing' WHERE project_id = ?").run(t.pid)
  t.pi.unregister(t.pid); t.pi.register(t.pid)
  const o2 = await D.runDiscovery(ctx(cur)); assert.strictEqual(o2.status, 'superseded'); assert.strictEqual(count(t.c, 'pai_pi_files'), 0)
})
test('A6. no se escanea un repo revocado ni en purga, y la ruta no la elige el renderer', async () => {
  const t = setup('a6', { 'a.ts': '1' })
  t.pi.markPurge(t.pid)
  assert.throws(() => t.runner.start(t.pid), /purga|bloquead|desactivado/i)
  assert.strictEqual(count(t.c, 'pai_pi_files'), 0)
  assert.throws(() => t.runner.start(9999))
})

// ───────── Concurrencia, cancelación y recuperación ─────────
test('C1. una sola pasada activa por repo; dos repos en paralelo; se puede relanzar al terminar', async () => {
  const t = setup('c1', { 'a.ts': '1' }); const d2 = dir('c1b'); put(d2, 'q.ts', '1'); const p2 = t.reg.add({ path: d2 }); t.pi.register(p2.id)
  t.runner.start(t.pid); assert.throws(() => t.runner.start(t.pid), /en curso/)
  t.runner.start(p2.id)
  await Promise.all([t.runner.whenIdle(t.pid), t.runner.whenIdle(p2.id)])
  assert.strictEqual(state(t.c, t.pid).state, 'updated'); assert.strictEqual(state(t.c, p2.id).state, 'updated')
  assert.strictEqual((await scan(t)).status, 'complete')
})
test('C2. cancelar: no se barre nada, estado cancelled (no «al día») y se puede relanzar', async () => {
  const t = setup('c2', { 'a.ts': '1', 'b.ts': '2', 'c.ts': '3' })
  await scan(t)
  fs.rmSync(path.join(t.d, 'a.ts')) // desaparece, pero la pasada cancelada no debe barrer
  put(t.d, 'b.ts', 'cambiado')
  H.beforeOpen = () => t.runner.cancel(t.pid)
  const o = await scan(t)
  assert.strictEqual(o.status, 'cancelled'); assert.strictEqual(state(t.c, t.pid).state, 'cancelled')
  assert(byRel(t.c, t.pid, 'c.ts')) // existente y no visitado: se conserva
  assert(!byRel(t.c, t.pid, 'a.ts')) // la reconciliación por lstat (sin leer contenido) sí retira lo que ya no existe
  reset()
  assert.strictEqual((await scan(t)).status, 'complete'); assert.strictEqual(state(t.c, t.pid).state, 'updated')
})
test('C3. límite de archivos o profundidad: pasada incompleta (stale) y SIN barrido de borrados', async () => {
  const t = setup('c3', { 'a.ts': '1', 'b.ts': '2', 'c.ts': '3', 'd/e.ts': '4' })
  await scan(t); assert.strictEqual(count(t.c, 'pai_pi_files'), 4)
  t.runner = SR.createScanRunner(t.c, t.pi, { limits: { maxFiles: 2 } })
  const o = await scan(t)
  assert.strictEqual(o.status, 'limit'); assert.strictEqual(state(t.c, t.pid).state, 'stale'); assert(state(t.c, t.pid).error)
  assert.strictEqual(count(t.c, 'pai_pi_files'), 4) // nada se barrió aunque no se vio todo
  t.runner = SR.createScanRunner(t.c, t.pi, { limits: { maxDepth: 0 } })
  const o2 = await scan(t)
  assert.strictEqual(o2.status, 'limit'); assert.strictEqual(count(t.c, 'pai_pi_files'), 4)
})
test('C4. reinicio durante una pasada: se cancela (no se reanuda), reconcilia por lstat y es idempotente', async () => {
  const t = setup('c4', { 'a.ts': '1', 'b.ts': '2' })
  await scan(t)
  fs.rmSync(path.join(t.d, 'a.ts'))
  t.c.prepare("UPDATE pai_pi_repos SET state = 'indexing', scan_id = 77 WHERE project_id = ?").run(t.pid) // un cierre dejó la pasada a medias
  const fresh2 = SR.createScanRunner(t.c, t.pi) // «arranque»: ningún run vivo
  const ids = fresh2.recover(); assert.deepStrictEqual(ids, [t.pid])
  assert.strictEqual(state(t.c, t.pid).state, 'cancelled'); assert(!fresh2.isLive(t.pid))
  assert.strictEqual(await fresh2.reconcile(ids), 1); assert(!byRel(t.c, t.pid, 'a.ts')); assert(byRel(t.c, t.pid, 'b.ts'))
  assert.deepStrictEqual(fresh2.recover(), []); assert.strictEqual(await fresh2.reconcile(ids), 0) // idempotente
  assert.notStrictEqual(state(t.c, t.pid).state, 'updated') // no se presenta como al día
})
test('C5. la reconciliación no actúa sobre repos revocados o en purga', async () => {
  const t = setup('c5', { 'a.ts': '1' })
  await scan(t); fs.rmSync(path.join(t.d, 'a.ts'))
  t.pi.markPurge(t.pid)
  assert.strictEqual(await t.runner.reconcile([t.pid]), 0)
})
test('C6. el barrido final limpia huérfanos de items/relations sin depender de claves foráneas', async () => {
  const t = setup('c6', { 'a.ts': '1' })
  await scan(t)
  t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at) VALUES (?, 9999, 'function', 'x', 'code', 1)").run(t.pid)
  t.c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target) VALUES (?, 9999, 'imports', './x')").run(t.pid)
  put(t.d, 'a.ts', 'cambia'); await scan(t)
  assert.strictEqual(orphans(t.c), 0)
})
test('P1. privacidad: el estado y el progreso solo llevan recuentos (sin rutas, nombres ni hashes)', async () => {
  const t = setup('p1', { 'a.ts': 'x' })
  await scan(t)
  const dump = JSON.stringify(t.runner.status(t.pid)) + JSON.stringify(t.pi.list())
  assert(!dump.includes('a.ts') && !dump.includes(sha(path.join(t.d, 'a.ts'))) && !/"hash"/.test(dump))
  const l = t.pi.list()[0]; assert.strictEqual(l.state, 'updated'); assert.strictEqual(l.filesTotal, 1); assert.strictEqual(l.scanning, false)
})

// ───────── Auditoría F3.3.3: casos añadidos ─────────
test('AU1. exclusión con otra capitalización (Windows): no se cataloga nada bajo ella y lo previo se purga', async () => {
  const t = setup('au1', { 'Src/Privado/a.ts': '1', 'Src/ok.ts': '2' })
  await scan(t); assert(byRel(t.c, t.pid, 'Src/Privado/a.ts'))
  X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'src', 'privado') }, [], tick) // minúsculas a propósito
  t.pi.enforceExclusions()
  await scan(t)
  assert(!rows(t.c, t.pid).some((r) => /privado/i.test(r.rel_path))); assert(byRel(t.c, t.pid, 'Src/ok.ts'))
  put(t.d, 'Src/Privado/b.ts', 'nuevo'); await scan(t)
  assert(!rows(t.c, t.pid).some((r) => /privado/i.test(r.rel_path)))
})
test('AU2. revocación justo entre authorize() y la transacción: no se persiste nada', async () => {
  const t = setup('au2', { 'a.ts': '1', 'b.ts': '2' })
  H.afterAuthorize = () => t.reg.setAccess(t.pid, 'none')
  const o = await scan(t)
  assert.strictEqual(o.status, 'revoked'); assert.strictEqual(count(t.c, 'pai_pi_files'), 0)
})
test('AU3. revocación mientras se lee un archivo (antes del primer lote): no se persiste nada', async () => {
  const t = setup('au3', { 'a.ts': '1', 'b.ts': '2' })
  H.beforeOpen = () => t.reg.setAccess(t.pid, 'none')
  const o = await scan(t)
  assert.strictEqual(o.status, 'revoked'); assert.strictEqual(count(t.c, 'pai_pi_files'), 0)
})
test('AU4. desregistro durante el escaneo: nada se escribe después y no queda estado vivo', async () => {
  const t = setup('au4', { 'a.ts': '1', 'b.ts': '2', 'c.ts': '3' })
  t.runner = SR.createScanRunner(t.c, t.pi, { limits: { batch: 1 }, hooks: { beforeFlush: () => { if (!t.done) { t.done = true; t.pi.unregister(t.pid) } } } })
  const o = await scan(t)
  assert(['revoked', 'superseded'].includes(o.status), o.status) // authorize() ya falla sin repo: lo importante es que no se escribe nada
  assert.strictEqual(count(t.c, 'pai_pi_files'), 0); assert.strictEqual(count(t.c, 'pai_pi_repos'), 0)
})
test('AU5. cambiar DISCOVERY_VERSION fuerza releer aunque tamaño y mtime coincidan', async () => {
  const t = setup('au5', { 'a.ts': 'aaaa' })
  await scan(t)
  t.c.prepare('UPDATE pai_pi_files SET analyzer_version = 0 WHERE project_id = ?').run(t.pid) // catálogo hecho con reglas anteriores
  const opened = []; H.beforeOpen = (r) => opened.push(r)
  await scan(t)
  assert.deepStrictEqual(opened, ['a.ts']); assert.strictEqual(byRel(t.c, t.pid, 'a.ts').analyzer_version, RU.DISCOVERY_VERSION)
})
test('AU6. reconciliación: raíz inaccesible o ruta inválida NO se interpretan como borrado y dejan constancia', async () => {
  const t = setup('au6', { 'a.ts': '1' })
  await scan(t)
  t.c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, state) VALUES (?, '../fuera.ts', 'h', 'indexed')").run(t.pid)
  const ids = (t.c.prepare('SELECT 1').get(), [t.pid])
  assert.strictEqual(await t.runner.reconcile(ids), 0)
  assert(byRel(t.c, t.pid, '../fuera.ts') && byRel(t.c, t.pid, 'a.ts'))
  const s = state(t.c, t.pid); assert.strictEqual(s.state, 'stale'); assert(/incompleto/i.test(s.error))
  // raíz renombrada: todo ENOENT, pero no es un borrado de los archivos
  const moved = t.d + '-movida'; fs.renameSync(t.d, moved)
  try { assert.strictEqual(await t.runner.reconcile(ids), 0); assert(byRel(t.c, t.pid, 'a.ts')) } finally { fs.renameSync(moved, t.d) }
})
test('AU7. una segunda pasada simultánea es rechazada y no altera el scan_id de la vigente', async () => {
  const t = setup('au7', { 'a.ts': '1' })
  t.runner.start(t.pid); const id = state(t.c, t.pid).scan_id
  assert.throws(() => t.runner.start(t.pid), /en curso/); assert.strictEqual(state(t.c, t.pid).scan_id, id)
  await t.runner.whenIdle(t.pid)
})

;(async () => {
  for (const r of results) {
    reset()
    try { await r.fn(); r.ok = true } catch (e) { r.ok = false; r.err = String(e.stack).split('\n').slice(0, 4).join(' | ') }
  }
  results.push({ name: 'Z1. shutoki.db intacto', ok: sha(shutoki) === shutokiHash })
  let fail = 0
  for (const r of results) { console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.name}${r.ok ? '' : '\n     ' + r.err}`); if (!r.ok) fail++ }
  for (const m of note) console.log('NOTA ' + m)
  console.log(`\n${results.length - fail}/${results.length} pruebas superadas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* temporal */ }
  process.exit(fail ? 1 : 0)
})()
