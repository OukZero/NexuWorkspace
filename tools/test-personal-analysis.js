// Pruebas de F3.3.4 S0 (modelo y contrato del análisis). Sin Electron, con bases temporales y datos sintéticos:
// `node tools/test-personal-analysis.js`. No toca `shutoki.db` ni `memoria.db` reales ni lee ningún repositorio.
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
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-anl-')))
const { migrate, MIGRATIONS, LATEST_SCHEMA, schemaVersion } = require(path.join(root, 'schema.ts'))
const C = require(path.join(root, 'projects/analysis/contract.ts'))

let n = 0, passed = 0, failed = 0
const tests = []
const test = (name, fn) => tests.push([name, fn])
const open = () => new DatabaseSync(path.join(out, `a${++n}.db`))
const BASE = 'CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);'
const cols = (c, t) => c.prepare(`PRAGMA table_info(${t})`).all().map((x) => x.name)
const insItem = (c, extra = '') => c.prepare(`INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at${extra ? ', ' + extra.split('=')[0] : ''}) VALUES (1, 1, 'function', 'f', 'code', 1${extra ? ', ' + extra.split('=')[1] : ''})`).run()

const item = (o = {}) => ({
  origin: 'observed', analyzer: 'tech', analyzerVersion: 1, itemKey: C.itemKey('tech', 'dependency', 'package.json', 'react'),
  type: 'dependency', name: 'react', description: '', line: 3, provenance: 'code', confidence: 1, version: '^19.0.0',
  filePath: 'package.json', inputHash: 'abc', valid: true, invalidReason: '', ...o
})

test('A1. v7 → v8 conserva datos; filas previas quedan inferred, inválidas y sin analizador', () => {
  const c = open(); c.exec(BASE)
  migrate(c, MIGRATIONS.filter((m) => m.version <= 7)); assert.strictEqual(schemaVersion(c), 7)
  c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, kind, state) VALUES (1, 'a.ts', 'h1', 'code', 'indexed')").run()
  insItem(c)
  assert.strictEqual(migrate(c, MIGRATIONS), 13)
  const it = c.prepare('SELECT * FROM pai_pi_items').get()
  assert.strictEqual(it.name, 'f'); assert.strictEqual(it.provenance, 'code') // provenance intacta
  assert.strictEqual(it.origin, 'inferred'); assert.notStrictEqual(it.origin, 'observed')
  assert.strictEqual(it.valid, 0); assert.strictEqual(it.analyzer, ''); assert.strictEqual(it.analyzer_version, 0)
  assert.strictEqual(it.input_hash, ''); assert.strictEqual(it.item_key, ''); assert.strictEqual(it.invalid_reason, '')
  const f = c.prepare('SELECT * FROM pai_pi_files').get()
  assert.strictEqual(f.hash, 'h1'); assert.strictEqual(f.analysis_hash, ''); assert.strictEqual(f.analysis_version, 0)
  assert(cols(c, 'pai_pi_items').includes('origin') && cols(c, 'pai_pi_files').includes('analysis_hash'))
})

test('A2. idempotente y reintentable tras un corte simulado', () => {
  const c = open(); c.exec(BASE)
  migrate(c, MIGRATIONS.filter((m) => m.version <= 7))
  const v8 = MIGRATIONS.find((m) => m.version === 8)
  const roto = { ...v8, apply: (conn) => { v8.apply(conn); throw new Error('corte simulado') } }
  assert.throws(() => migrate(c, [...MIGRATIONS.filter((m) => m.version <= 7), roto]), /corte simulado/)
  assert.strictEqual(schemaVersion(c), 7) // la transacción se deshizo
  assert.strictEqual(migrate(c, MIGRATIONS), 13)
  assert.strictEqual(migrate(c, MIGRATIONS), 13)
  // re-ejecutar apply sobre una base ya migrada no falla ni duplica nada
  v8.apply(c); v8.apply(c)
  assert.strictEqual(cols(c, 'pai_pi_items').filter((x) => x === 'origin').length, 1)
})

test('A3. base nueva y base manipulada sin tablas PI', () => {
  const c = open(); c.exec(BASE); assert.strictEqual(migrate(c, MIGRATIONS), LATEST_SCHEMA)
  assert(cols(c, 'pai_pi_items').includes('item_key') && cols(c, 'pai_pi_files').includes('analysis_version'))
  const d = open(); d.exec(BASE); migrate(d, MIGRATIONS.filter((m) => m.version <= 7))
  d.exec('DROP TABLE pai_pi_items'); d.exec('DROP TABLE pai_pi_files')
  assert.strictEqual(migrate(d, MIGRATIONS), 13) // no recrea tablas ajenas
  assert.strictEqual(cols(d, 'pai_pi_items').length, 0)
})

test('A4. restricciones: origen, validez y clave única por proyecto', () => {
  const c = open(); c.exec(BASE); migrate(c, MIGRATIONS)
  assert.throws(() => insItem(c, "origin='confirmed'"), /CHECK/)
  assert.throws(() => insItem(c, 'valid=2'), /CHECK/)
  insItem(c, "item_key='k1'")
  assert.throws(() => insItem(c, "item_key='k1'"), /UNIQUE/) // misma clave, mismo proyecto
  c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, item_key) VALUES (2, 1, 'function', 'f', 'code', 1, 'k1')").run() // otro proyecto: permitido
  insItem(c); insItem(c) // sin clave (legado): sin conflicto
  assert.throws(() => c.prepare("INSERT INTO pai_pi_items (project_id, type, name, provenance, detected_at) VALUES (1, 'a', 'b', 'confirmed_x', 1)").run(), /CHECK/) // provenance conserva su CHECK
})

test('A5. pendiente de análisis: nuevo, cambiado o con versión distinta', () => {
  const f = { kind: 'manifest', state: 'indexed', hash: 'h', analysisHash: '', analysisVersion: 0 }
  assert.strictEqual(C.needsAnalysis(f), true) // nunca analizado
  const ok = { ...f, analysisHash: 'h', analysisVersion: C.ANALYZER_VERSION.tech }
  assert.strictEqual(C.needsAnalysis(ok), false)
  assert.strictEqual(C.needsAnalysis({ ...ok, hash: 'h2' }), true) // contenido cambiado
  assert.strictEqual(C.needsAnalysis({ ...ok, analysisVersion: C.ANALYZER_VERSION.tech + 1 }), true) // analizador nuevo
  assert.strictEqual(C.needsAnalysis({ ...f, kind: 'other' }), false) // nada que analizar
  assert.strictEqual(C.needsAnalysis({ ...f, state: 'skipped' }), false)
  assert.strictEqual(C.needsAnalysis({ ...f, hash: '' }), false)
})

test('A6. contrato: observado, derivado e inferido válidos', () => {
  assert.strictEqual(C.validateItem(item()), null)
  assert.strictEqual(C.validateItem(item({ origin: 'derived', confidence: 0.9, filePath: null, inputHash: 'x' })), null)
  assert.strictEqual(C.validateItem(item({ origin: 'inferred', provenance: 'inferred', confidence: 0.6 })), null)
  assert.strictEqual(C.validateItem(item({ valid: false, invalidReason: 'archivo-modificado' })), null)
})

test('A7. contrato: una inferencia nunca se registra como observada', () => {
  assert.strictEqual(C.validateItem(item({ origin: 'inferred', provenance: 'code', confidence: 0.5 })), 'inferred-provenance')
  assert.strictEqual(C.validateItem(item({ origin: 'observed', provenance: 'inferred' })), 'observed-as-inferred')
  assert.strictEqual(C.validateItem(item({ origin: 'derived', provenance: 'inferred', confidence: 0.5 })), 'observed-as-inferred')
  assert.strictEqual(C.validateItem(item({ origin: 'inferred', provenance: 'inferred', confidence: 1 })), 'inferred-confidence')
  assert.strictEqual(C.validateItem(item({ confidence: 0.8 })), 'observed-evidence') // observado = certeza plena
  assert.strictEqual(C.validateItem(item({ filePath: null })), 'observed-evidence') // sin archivo de origen
  assert.strictEqual(C.validateItem(item({ provenance: 'confirmed' })), 'provenance')
  assert.strictEqual(C.validateItem(item({ provenance: 'proposal' })), 'provenance')
  assert.strictEqual(C.validateItem(item({ origin: 'desconocido' })), 'origin')
})

test('A8. contrato: identidad, validez, rutas y secretos', () => {
  assert.strictEqual(C.validateItem(item({ itemKey: '' })), 'item-key')
  assert.strictEqual(C.validateItem(item({ itemKey: 'symbols|x|y|z' })), 'item-key-analyzer') // clave de otro analizador
  assert.strictEqual(C.validateItem(item({ itemKey: 'tech|a\nb' })), 'item-key')
  assert.strictEqual(C.validateItem(item({ inputHash: '' })), 'input-hash')
  assert.strictEqual(C.validateItem(item({ analyzerVersion: 0 })), 'analyzer-version')
  assert.strictEqual(C.validateItem(item({ valid: false, invalidReason: '' })), 'invalid-reason')
  assert.strictEqual(C.validateItem(item({ valid: true, invalidReason: 'x' })), 'valid-with-reason')
  assert.strictEqual(C.validateItem(item({ filePath: '../fuera.txt' })), 'file-path')
  assert.strictEqual(C.validateItem(item({ filePath: '/abs/x' })), 'file-path')
  assert.strictEqual(C.validateItem(item({ name: 'x'.repeat(201) })), 'name')
  assert.strictEqual(C.validateItem(item({ description: 'password = "hunter2hunter2hunter2"' })), 'sensitive')
  assert.strictEqual(C.validateItem(item({ version: 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8' })), 'sensitive')
  const k = C.itemKey('tech', 'dep|x', 'a\u0000b', ' n ')
  assert(!/[\u0000-\u001f]/.test(k) && k.startsWith('tech|'))
  assert.strictEqual(C.itemKey('tech', 'dep', 'p', 'n'), C.itemKey('tech', 'dep', 'p', 'n')) // estable
})

test('A9. dependencias directas declaradas y resolubles', () => {
  const pkg = require(path.join(__dirname, '..', 'package.json'))
  for (const d of ['@babel/parser', 'smol-toml', 'js-yaml', '@lezer/markdown', '@lezer/python']) {
    assert(pkg.dependencies[d], `${d} debe estar en dependencies`)
    require.resolve(d)
  }
  assert(!pkg.devDependencies['@babel/parser'])
  // parsean cadenas en memoria; no se leen repositorios
  assert.strictEqual(require('smol-toml').parse('a = 1').a, 1)
  assert.strictEqual(require('js-yaml').load('a: 1').a, 1)
  assert.strictEqual(require('@babel/parser').parse('export const a = 1', { sourceType: 'module', plugins: ['typescript'] }).program.body.length, 1)
})

;(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log('  ok  ' + name) } catch (e) { failed++; console.log('FALLA ' + name + '\n      ' + (e && e.message)) }
  }
  console.log(`\n${passed} superadas, ${failed} fallidas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* temporal */ }
  process.exit(failed ? 1 : 0)
})()
