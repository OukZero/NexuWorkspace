// Pruebas de F3.3.4 S3.5 / Hito 1 (resolución de módulos, correspondencia de símbolos, persistencia e invalidación de relaciones).
// Sin Electron, con carpetas y bases temporales y datos sintéticos: `node tools/test-personal-analysis-relations.js`.
// Requiere `electron-vite build` (usa el worker compilado). No abre `shutoki.db` ni `memoria.db` reales.
const K = require('./pi-test-kit.js')
const setup = K.setup
const { assert, path, fs, root, out, count, wait, migrate, MIGRATIONS, openDb, BASE, X } = K
const { createRelationRunner } = require(path.join(root, 'projects/analysis/relations/relation-runner.ts'))

const tests = []
const test = (name, fn) => tests.push([name, fn])
const FILES = {
  'package.json': '{"name":"demo"}',
  'src/a.ts': "import { b, B } from './b'\nimport def from './d'\nimport * as ns from './b'\nimport React from 'react'\nimport { x } from './nada'\nimport type { T } from './t'\nimport { l } from './lib'\nimport { b as b2 } from './b.js'\nimport { m } from './m'\nexport const a = 1\nexport { b as bb } from './b'\n",
  'src/b.ts': 'export const b = 2\nexport class B {}\n',
  'src/d.ts': 'export default function d() {}\n',
  'src/t.ts': 'export interface T { x: number }\n',
  'src/lib/index.ts': 'export const l = 1\n',
  'src/m.ts': 'export const m = 1\n', 'src/m.tsx': 'export const m = 2\n',
  'src/index.ts': "export * from './a'\n"
}
const D = (t, where = '') => t.c.prepare(`SELECT r.kind, f.rel_path AS file, r.target, r.resolved, r.status, r.detail, r.symbol, r.form, r.type_only, r.target_key, r.valid, r.invalid_reason, r.relation_key FROM pai_pi_relations r JOIN pai_pi_files f ON f.id = r.file_id WHERE r.origin = 'derived' ${where} ORDER BY f.rel_path, r.line, r.id`).all()
const find = (rows, file, target, symbol) => rows.find((r) => r.file === file && r.target === target && (symbol === undefined || r.symbol === symbol))
const snap = (t) => JSON.stringify(t.c.prepare("SELECT relation_key, status, resolved, target_key, valid, invalid_reason, resolver_hash FROM pai_pi_relations WHERE origin='derived' ORDER BY relation_key").all())
const runner = (t, o) => createRelationRunner(t.c, t.pi, o)

test('R1. resolución de módulos: relativa, con y sin extensión, `.js`→`.ts`, directorio con `index`, externo, no encontrado y ambiguo', async () => {
  const t = await setup1()
  const r = D(t)
  assert.strictEqual(find(r, 'src/a.ts', './b', 'b').resolved, 'src/b.ts')
  assert.strictEqual(find(r, 'src/a.ts', './b.js', 'b').resolved, 'src/b.ts')
  assert.strictEqual(find(r, 'src/a.ts', './lib', 'l').resolved, 'src/lib/index.ts')
  const ext = find(r, 'src/a.ts', 'react'); assert.strictEqual(ext.status, 'external'); assert.strictEqual(ext.resolved, '')
  const nf = find(r, 'src/a.ts', './nada'); assert.strictEqual(nf.status, 'not-found'); assert.strictEqual(nf.resolved, '')
  const am = find(r, 'src/a.ts', './m'); assert.strictEqual(am.status, 'ambiguous'); assert.strictEqual(am.resolved, ''); assert.strictEqual(am.target_key, '')
})
test('R2. correspondencia de símbolos: nombrado, por defecto, tipo, reexport y exports; el espacio de nombres solo prueba archivo', async () => {
  const t = await setup1()
  const r = D(t)
  assert.strictEqual(find(r, 'src/a.ts', './b', 'b').target_key, 'symbols|constant|src/b.ts|b')
  assert.strictEqual(find(r, 'src/a.ts', './b', 'B').target_key, 'symbols|class|src/b.ts|B')
  assert.strictEqual(find(r, 'src/a.ts', './d', 'default').target_key, 'symbols|function|src/d.ts|d')
  assert.strictEqual(find(r, 'src/a.ts', './t', 'T').target_key, 'symbols|interface|src/t.ts|T')
  const ns = r.find((x) => x.file === 'src/a.ts' && x.form === 'namespace'); assert.strictEqual(ns.status, 'resolved'); assert.strictEqual(ns.target_key, '')
  const rx = r.find((x) => x.kind === 'reexports' && x.file === 'src/a.ts'); assert.strictEqual(rx.target_key, 'symbols|constant|src/b.ts|b')
  assert.strictEqual(r.find((x) => x.kind === 'exports' && x.file === 'src/b.ts' && x.target === 'B').target_key, 'symbols|class|src/b.ts|B')
  const all = r.find((x) => x.file === 'src/index.ts'); assert.strictEqual(all.resolved, 'src/a.ts'); assert.strictEqual(all.target_key, '')
})
test('R3. nunca se inventa un destino: todo `resolved` y `target_key` existen en el catálogo; los demás estados no llevan destino', async () => {
  const t = await setup1()
  for (const r of D(t)) {
    if (r.status === 'resolved' && r.kind !== 'exports') assert(count(t.c, 'pai_pi_files', `WHERE project_id = ${t.pid} AND rel_path = '${r.resolved}'`) === 1, r.resolved)
    if (r.target_key) assert(count(t.c, 'pai_pi_items', `WHERE item_key = '${r.target_key.replace(/'/g, "''")}' AND valid = 1`) === 1, r.target_key)
    if (['external', 'not-found', 'ambiguous', 'unsupported', 'unverifiable'].includes(r.status)) assert(r.resolved === '' && r.target_key === '', `${r.status} sin destino`)
  }
})
test('R4. identidad estable, sin duplicados e idempotencia: recalcular sin cambios no escribe nada', async () => {
  const t = await setup1()
  const before = snap(t), n0 = count(t.c, 'pai_pi_relations')
  const res = await runner(t).resolve(t.pid)
  assert.strictEqual(res.state, 'complete')
  assert.strictEqual(res.stats.inserted, 0); assert.strictEqual(res.stats.updated, 0); assert.strictEqual(res.stats.invalidated, 0)
  assert.strictEqual(snap(t), before); assert.strictEqual(count(t.c, 'pai_pi_relations'), n0)
  assert.strictEqual(t.c.prepare("SELECT COUNT(*) n FROM (SELECT relation_key FROM pai_pi_relations WHERE relation_key <> '' GROUP BY project_id, relation_key HAVING COUNT(*) > 1)").get().n, 0)
  assert.throws(() => t.c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, relation_key) SELECT project_id, file_id, kind, target, relation_key FROM pai_pi_relations WHERE origin='derived' LIMIT 1").run(), /UNIQUE/i)
})
test('R5. proveniencia de lo derivado: analizador `structure`, versión, huella y origen `derived`', async () => {
  const t = await setup1()
  for (const r of t.c.prepare("SELECT origin, analyzer, analyzer_version, input_hash, relation_key FROM pai_pi_relations WHERE origin='derived'").all()) {
    assert.strictEqual(r.analyzer, 'structure'); assert.strictEqual(r.analyzer_version, 1); assert(r.input_hash.length >= 8); assert(r.relation_key.startsWith('structure|'))
  }
  assert(count(t.c, 'pai_pi_relations', "WHERE origin='observed' AND analyzer='symbols' AND analyzer_version=2") > 0)
})
test('R6. un símbolo que deja de exportarse: la relación deja de apuntar a él y nada vigente lo afirma', async () => {
  const t = await setup1()
  K.write(t.d, 'src/b.ts', 'export const b = 2\n'); await t.rescan(); t.svc.piAnalyze(t.pid); await t.done()
  const cur = D(t, "AND r.valid = 1 AND r.invalid_reason = ''")
  assert(!cur.some((r) => r.target_key === 'symbols|class|src/b.ts|B'))
  assert.strictEqual(find(cur, 'src/a.ts', './b', 'B').target_key, '')
  assert.strictEqual(find(cur, 'src/a.ts', './b', 'b').target_key, 'symbols|constant|src/b.ts|b')
})
test('R7. un archivo eliminado: lo que lo importaba pasa a `not-found` con catálogo completo; nada vigente lo señala', async () => {
  const t = await setup1()
  fs.rmSync(path.join(t.d, 'src', 't.ts')); await t.rescan(); t.svc.piAnalyze(t.pid); await t.done()
  const cur = D(t, "AND r.valid = 1 AND r.invalid_reason = ''")
  assert.strictEqual(find(cur, 'src/a.ts', './t', 'T').status, 'not-found')
  assert(!cur.some((r) => r.resolved === 'src/t.ts'))
})
test('R8. `unparseable`: lo anterior queda `previous` (no vigente), no se añade nada y el archivo no queda como analizado', async () => {
  const t = await setup1()
  K.write(t.d, 'src/b.ts', 'export const b = = = {{{\n'); await t.rescan(); t.svc.piAnalyze(t.pid); await t.done()
  const fb = t.c.prepare("SELECT hash, analysis_hash FROM pai_pi_files WHERE rel_path = 'src/b.ts'").get()
  assert.notStrictEqual(fb.analysis_hash, fb.hash)
  assert.strictEqual(count(t.c, 'pai_pi_relations', "WHERE origin='observed' AND file_id = (SELECT id FROM pai_pi_files WHERE rel_path='src/b.ts') AND valid = 1 AND invalid_reason = ''"), 0)
  const cur = D(t, "AND r.valid = 1 AND r.invalid_reason = ''")
  assert(!cur.some((r) => r.file === 'src/b.ts'), 'los exports de b.ts no se presentan como vigentes')
  assert(!cur.some((r) => r.target_key.includes('src/b.ts')), 'ningún símbolo de b.ts se afirma como vigente')
})
test('R9. revocación (`purge_pending`) antes de aplicar: ninguna escritura', async () => {
  const t = await setup1()
  const before = snap(t)
  const res = await runner(t, { hooks: { beforeApply: () => t.c.prepare('UPDATE pai_pi_repos SET purge_pending = 1 WHERE project_id = ?').run(t.pid) } }).resolve(t.pid)
  assert.strictEqual(res.state, 'revoked'); assert.strictEqual(res.stats.inserted + res.stats.updated, 0)
  assert.strictEqual(snap(t), before)
})
test('R10. cancelación y plazo agotado: sin escrituras inconsistentes y convergencia al reintentar', async () => {
  const t = await setup1()
  t.c.prepare("DELETE FROM pai_pi_relations WHERE origin='derived'").run()
  const ctl = new AbortController(); ctl.abort()
  const c1 = await runner(t).resolve(t.pid, ctl.signal)
  assert.strictEqual(c1.state, 'cancelled'); assert.strictEqual(count(t.c, 'pai_pi_relations', "WHERE origin='derived'"), 0)
  const c2 = await runner(t, { deadlineMs: 0 }).resolve(t.pid)
  assert(['timeout', 'incomplete'].includes(c2.state), c2.state)
  const c3 = await runner(t).resolve(t.pid); assert.strictEqual(c3.state, 'complete')
  const s = snap(t)
  const c4 = await runner(t).resolve(t.pid); assert.strictEqual(c4.stats.inserted + c4.stats.updated, 0); assert.strictEqual(snap(t), s)
})
test('R11. fallo en mitad del lote: la transacción se revierte entera y el siguiente recálculo converge', async () => {
  const t = await setup1()
  t.c.prepare("DELETE FROM pai_pi_relations WHERE origin='derived'").run()
  t.c.exec("CREATE TRIGGER boom BEFORE INSERT ON pai_pi_relations WHEN NEW.origin = 'derived' AND NEW.target = './d' BEGIN SELECT RAISE(ABORT, 'boom'); END")
  const bad = await runner(t, { batchFiles: 100 }).resolve(t.pid)
  assert.strictEqual(bad.state, 'error')
  assert.strictEqual(count(t.c, 'pai_pi_relations', "WHERE origin='derived' AND file_id = (SELECT id FROM pai_pi_files WHERE rel_path='src/a.ts')"), 0, 'el lote fallido no deja filas a medias')
  t.c.exec('DROP TRIGGER boom')
  const ok = await runner(t).resolve(t.pid); assert.strictEqual(ok.state, 'complete')
  assert(count(t.c, 'pai_pi_relations', "WHERE origin='derived'") > 10)
})
test('R12. datos que cambian durante el cálculo: el lote obsoleto no se aplica (sello)', async () => {
  const t = await setup1()
  t.c.prepare("DELETE FROM pai_pi_relations WHERE origin='derived'").run()
  const res = await runner(t, { hooks: { beforeApply: () => t.c.prepare("UPDATE pai_pi_files SET hash = 'cambiado' WHERE rel_path = 'src/b.ts'").run() } }).resolve(t.pid)
  assert(res.warnings['stale-batch'] >= 1, JSON.stringify(res.warnings))
  assert(!D(t).some((r) => r.target_key.includes('src/b.ts') && r.file === 'src/a.ts'), 'nada se afirma contra un archivo que cambió')
})
test('R13. exclusiones: tras excluir una carpeta y recalcular, nada vigente la señala como destino', async () => {
  const t = await setup1()
  X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'src', 'lib') }, [])
  await t.rescan(); t.svc.piAnalyze(t.pid); await t.done()
  const cur = D(t, "AND r.valid = 1 AND r.invalid_reason = ''")
  const l = find(cur, 'src/a.ts', './lib', 'l')
  assert(!l || (l.resolved === '' && l.status !== 'resolved'), JSON.stringify(l))
  assert(!cur.some((r) => r.resolved.startsWith('src/lib/') || r.target_key.includes('src/lib/')))
})
test('R14. aislamiento entre repos: un especificador nunca se resuelve contra archivos de otro proyecto', async () => {
  const t1 = await setup1()
  const t2 = await K.setup('iso', { 'package.json': '{"name":"otro"}', 'x/uso.ts': "import { b } from '../src/b'\nexport const u = b\n", 'x/b2.ts': 'export const b = 1\n' }, { share: t1 })
  const rows = t1.c.prepare("SELECT r.status, r.resolved, f.project_id fp FROM pai_pi_relations r JOIN pai_pi_files f ON f.id = r.file_id WHERE r.origin='derived' AND r.project_id = ?").all(t2.pid)
  for (const r of rows) assert.strictEqual(r.fp, t2.pid)
  const u = t1.c.prepare("SELECT r.status, r.resolved FROM pai_pi_relations r JOIN pai_pi_files f ON f.id = r.file_id WHERE f.project_id = ? AND f.rel_path = 'x/uso.ts' AND r.kind = 'imports'").get(t2.pid)
  assert.strictEqual(u.resolved, ''); assert.notStrictEqual(u.status, 'resolved')
})
test('R15. migración v10: aditiva e idempotente; las relaciones previas se conservan con clave vacía', async () => {
  const file = path.join(fs.mkdtempSync(path.join(out, 'mig-')), 'm.db'); const c = openDb(file); c.exec(BASE)
  migrate(c, MIGRATIONS.filter((m) => m.version <= 9))
  c.prepare("INSERT INTO pai_pi_repos (project_id, root, state, created_at, updated_at) VALUES (1, 'x', 'updated', 1, 1)").run()
  c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash) VALUES (1, 'a.ts', 'h')").run()
  c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, resolved, line) VALUES (1, 1, 'imports', './b', 'b.ts', 3)").run()
  const before = c.prepare('SELECT * FROM pai_pi_relations').all()
  assert.strictEqual(migrate(c, MIGRATIONS), 13); assert.strictEqual(migrate(c, MIGRATIONS), 13)
  const row = c.prepare('SELECT * FROM pai_pi_relations').get()
  for (const k of Object.keys(before[0])) assert.strictEqual(row[k], before[0][k], k)
  assert.strictEqual(row.relation_key, ''); assert.strictEqual(row.status, ''); assert.strictEqual(row.target_key, '')
  c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, relation_key) VALUES (1, 1, 'imports', './c', 'k1')").run()
  assert.throws(() => c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, relation_key) VALUES (1, 1, 'imports', './c', 'k1')").run(), /UNIQUE/i)
  c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target) VALUES (1, 1, 'imports', './z')").run() // las claves vacías no chocan
})
test('R16. el worker compilado analiza (no el hilo principal) y la resolución no depende de él', async () => {
  const t = await setup1()
  assert(fs.existsSync(K.WORKER)); assert(count(t.c, 'pai_pi_items', "WHERE analyzer='symbols'") > 5)
  const gaps = []; let last = Date.now(); const iv = setInterval(() => { const n = Date.now(); gaps.push(n - last); last = n }, 5)
  for (let i = 0; i < 5; i++) await runner(t).resolve(t.pid)
  clearInterval(iv); assert(Math.max(...gaps, 0) < 250, `bucle de eventos bloqueado ${Math.max(...gaps)} ms`)
})

let shared = null
async function setup1() { return K.setup('rel', FILES) }
;(async () => {
  let ok = 0, fail = 0
  for (const [name, fn] of tests) {
    try { await fn(); ok++; console.log('  ✓ ' + name) } catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n      ')) }
  }
  console.log(`\n${ok} superadas, ${fail} fallidas`)
  process.exit(fail ? 1 : 0)
})()
