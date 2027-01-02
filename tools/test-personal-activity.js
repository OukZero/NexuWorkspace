// Pruebas de F3.0-B (eventos de tareas, exclusiones, migración v2). Sin Electron y sobre bases temporales:
// `node tools/test-personal-activity.js`. No toca datos reales.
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
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-act-'))
const { MIGRATIONS, migrate, schemaVersion, LATEST_SCHEMA } = require(path.join(root, 'schema.ts'))
const { createPersonalService } = require(path.join(root, 'service.ts'))
const { snapshot, restoreBackup } = require(path.join(root, 'backup.ts'))
const { createTaskObserver, RETENTION_MS } = require(path.join(root, 'activity/observer.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))

const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const OLD = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);`
let n = 0
const fresh = (upTo = LATEST_SCHEMA) => {
  const c = new DatabaseSync(path.join(out, `m${++n}.db`))
  c.exec('PRAGMA journal_mode = WAL')
  c.exec(OLD)
  migrate(c, MIGRATIONS.filter((m) => m.version <= upTo))
  return c
}
const results = []
const test = (name, fn) => { try { fn(); results.push([name, true]) } catch (e) { results.push([name, false, String(e.stack).split('\n').slice(0, 3).join(' | ')]) } }
const tables = (c) => c.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
const indexes = (c) => c.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name)
const count = (c, t, w = '1=1') => c.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`).get().n

const shutoki = path.join(out, 'shutoki.db')
fs.writeFileSync(shutoki, 'no-tocar')
const shutokiHash = hash(shutoki)

// tareas de mentira
let clock = 1_000_000_000_000
const T = (id, o = {}) => ({ id, title: 'SECRETO-' + id, description: 'SECRETO', status: 'next', priority: 'med', project: 'Proj', createdAt: clock, carried: 0, ...o })
const mkObs = (c, o = {}) => {
  let on = true
  const obs = createTaskObserver({ conn: () => c, enabled: () => on, folderOf: (t) => t.folder || '', now: () => clock, onError: () => {}, ...o })
  return { obs, off: () => (on = false), on: () => (on = true) }
}
const events = (c) => c.prepare('SELECT * FROM pai_task_events ORDER BY id').all()

// ---------- migración ----------
test('M1. v1 → v2 conserva datos, añade tablas, índices y columnas', () => {
  const c = fresh(1)
  assert.strictEqual(schemaVersion(c), 1)
  const s = createPersonalService(c, () => 5)
  s.createObservation({ metric: 'm', description: 'd', sampleSize: 3, confidence: 0.5, periodStart: 1, periodEnd: 2 })
  assert.strictEqual(migrate(c), LATEST_SCHEMA)
  assert(LATEST_SCHEMA >= 2)
  for (const t of ['pai_task_events', 'pai_exclusions', 'pai_exclusion_log']) assert(tables(c).includes(t), t)
  for (const i of ['pai_task_events_task', 'pai_task_events_at', 'pai_task_events_project', 'pai_task_events_once', 'pai_observations_identity', 'pai_observations_scope']) assert(indexes(c).includes(i), i)
  const cols = c.prepare('PRAGMA table_info(pai_observations)').all().map((r) => r.name)
  for (const k of ['identity', 'scope_kind', 'scope_value', 'provenance', 'input_hash', 'algo_version', 'validity', 'updated_at']) assert(cols.includes(k), k)
  const o = c.prepare('SELECT * FROM pai_observations').get()
  assert.strictEqual(o.metric, 'm'); assert.strictEqual(o.updated_at, o.created_at); assert.strictEqual(o.validity, 'active')
  assert.strictEqual(c.prepare('SELECT COUNT(*) n FROM files').get().n, 0)
})
test('M2. idempotente', () => {
  const c = fresh()
  const before = JSON.stringify(c.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all())
  migrate(c); migrate(c)
  assert.strictEqual(JSON.stringify(c.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all()), before)
  assert.strictEqual(schemaVersion(c), LATEST_SCHEMA)
})
test('M3. duplicados: el más reciente conserva la identidad, el resto «superseded», sin perder filas', () => {
  const c = fresh(1)
  const ins = c.prepare('INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at) VALUES (?,?,?,?,?,?,?)')
  ins.run('m', 'viejo', 1, 0.1, 1, 2, 10)
  ins.run('m', 'nuevo', 1, 0.1, 1, 2, 20)
  ins.run('otra', 'x', 1, 0.1, 1, 2, 30)
  migrate(c)
  assert.strictEqual(count(c, 'pai_observations'), 3)
  const rows = c.prepare('SELECT description, validity, identity FROM pai_observations ORDER BY id').all()
  assert.strictEqual(rows[1].validity, 'active'); assert.strictEqual(rows[0].validity, 'superseded')
  assert(rows[0].identity.includes('#dup')); assert.notStrictEqual(rows[0].identity, rows[1].identity)
  assert.strictEqual(c.prepare("SELECT value FROM pai_meta WHERE key = 'observations_duplicates_v2'").get().value, '1')
  assert.throws(() => c.prepare("UPDATE pai_observations SET identity = ? WHERE description = 'viejo'").run(rows[1].identity), /UNIQUE/)
})
test('M4. si falla una migración se revierte todo (versión, tablas y columnas)', () => {
  const c = fresh(1)
  const bad = MIGRATIONS.map((m) => (m.version === 2 ? { ...m, apply: (cc) => { m.apply?.(cc); throw new Error('boom') } } : m))
  assert.throws(() => migrate(c, bad), /boom/)
  assert.strictEqual(schemaVersion(c), 1)
  assert(!tables(c).includes('pai_task_events'))
  assert(!c.prepare('PRAGMA table_info(pai_observations)').all().some((r) => r.name === 'identity'))
  assert.strictEqual(migrate(c), LATEST_SCHEMA) // y se puede reintentar
})
test('M5. compatibilidad con la fase 1: el servicio sigue funcionando', () => {
  const c = fresh()
  const s = createPersonalService(c, () => ++clock)
  const o = s.createObservation({ metric: 'm', description: 'd', sampleSize: 1, confidence: 1, periodStart: 1, periodEnd: 2 })
  assert.strictEqual(s.getObservations().length, 1); assert(o.id)
})

// ---------- observador ----------
test('O1. creación, completar, reabrir, estado y prioridad; sin título ni descripción', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('a')])
  obs.observe([T('a'), T('b', { createdAt: clock })]) // alta reciente
  obs.observe([T('a', { status: 'doing' }), T('b')])
  obs.observe([T('a', { status: 'done' }), T('b')])
  obs.observe([T('a', { status: 'next' }), T('b')])
  obs.observe([T('a', { status: 'next', priority: 'high' }), T('b')])
  assert.deepStrictEqual(events(c).map((e) => e.type), ['created', 'status_changed', 'completed', 'reopened', 'priority_changed'])
  const flat = JSON.stringify(c.prepare('SELECT * FROM pai_task_events').all()) + JSON.stringify(c.prepare('PRAGMA table_info(pai_task_events)').all())
  assert(!flat.includes('SECRETO')); assert(!/title|description|origin/i.test(flat.replace(/"type"/g, '')))
  assert.strictEqual(events(c)[0].project, 'proj') // normalizado
})
test('O2. editar título/descripción no genera eventos; observar dos veces lo mismo tampoco', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('a')])
  obs.observe([T('a', { title: 'otro', description: 'otra' })]); obs.observe([T('a', { title: 'otro' })])
  assert.strictEqual(count(c, 'pai_task_events'), 0)
})
test('O3. borrar una tarea borra sus eventos', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('a'), T('b')])
  obs.observe([T('a', { status: 'doing' }), T('b', { status: 'doing' })])
  obs.observe([T('b', { status: 'doing' })])
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['b'])
})
test('O4. sin falsos eventos: arranque, importación (baseline), deshacer y copia recurrente', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('a', { status: 'done' }), T('b')])
  obs.observe([T('a', { status: 'done' }), T('b')])
  obs.baseline([T('z', { status: 'doing' })]) // replaceDb
  obs.observe([T('z', { status: 'doing' })])
  assert.strictEqual(count(c, 'pai_task_events'), 0)
  obs.observe([T('z', { status: 'doing' }), T('u', { createdAt: clock - 3_600_000 })]) // undo: createdAt antiguo
  obs.observe([T('z', { status: 'doing' }), T('u', { createdAt: clock - 3_600_000 }), T('r', { fromTemplate: 'tpl' })])
  assert.strictEqual(count(c, 'pai_task_events'), 0)
})
test('O5. baseline elimina eventos de tareas que ya no existen (importación/restauración)', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('a')]); obs.observe([T('a', { status: 'done' })])
  assert.strictEqual(count(c, 'pai_task_events'), 1)
  obs.baseline([T('otra')])
  assert.strictEqual(count(c, 'pai_task_events'), 0)
})
test('O6. desactivado no escribe, pero al activarlo no hay eventos atrasados', () => {
  const c = fresh(); const m = mkObs(c)
  m.obs.baseline([T('a')]); m.off()
  m.obs.observe([T('a', { status: 'done' })])
  m.on()
  m.obs.observe([T('a', { status: 'done' })])
  assert.strictEqual(count(c, 'pai_task_events'), 0)
})
test('O7. un fallo de memoria no lanza ni rompe el commit, y no reintenta con eventos viejos', () => {
  const c = fresh(); let fail = true; let errs = 0
  const { obs } = mkObs(c, { conn: () => { if (fail) throw new Error('sin memoria'); return c }, onError: () => errs++ })
  obs.baseline([T('a')])
  assert.doesNotThrow(() => obs.observe([T('a', { status: 'done' })]))
  fail = false
  obs.observe([T('a', { status: 'done' })])
  assert.strictEqual(count(c, 'pai_task_events'), 0); assert(errs >= 1)
})
test('O8. el planificador (today + carried) no cuenta como acción', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('a')]); obs.observe([T('a', { status: 'today', carried: 1 })])
  assert.strictEqual(count(c, 'pai_task_events'), 0)
})
test('O9. retención de 12 meses', () => {
  const c = fresh(); const { obs } = mkObs(c)
  c.prepare("INSERT INTO pai_task_events (task_id, project, type, to_status, at) VALUES ('old','p','created','next',?)").run(clock - RETENTION_MS - 1000)
  c.prepare("INSERT INTO pai_task_events (task_id, project, type, to_status, at) VALUES ('new','p','created','next',?)").run(clock - 1000)
  obs.baseline([T('new'), T('old')])
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['new'])
})
test('O10. sin duplicados: el mismo evento no se inserta dos veces', () => {
  const c = fresh()
  const ins = () => c.prepare("INSERT OR IGNORE INTO pai_task_events (task_id, project, type, from_status, to_status, at) VALUES ('a','p','completed','doing','done',5)").run()
  ins(); ins()
  assert.strictEqual(count(c, 'pai_task_events'), 1)
})

// ---------- exclusiones ----------
const refs = [
  { id: 'a', project: 'alfa', folder: path.resolve('/w/alfa') },
  { id: 'b', project: 'beta', folder: path.resolve('/w/alfa/sub') },
  { id: 'c', project: 'beta', folder: path.resolve('/w/otro') }
]
const seed = (c) => {
  const ins = c.prepare("INSERT INTO pai_task_events (task_id, project, type, to_status, at) VALUES (?,?,'created','next',?)")
  ins.run('a', 'alfa', 1); ins.run('b', 'beta', 2); ins.run('c', 'beta', 3)
  const o = c.prepare("INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at, scope_kind, scope_value, provenance) VALUES (?,?,?,?,?,?,?,?,?,?)")
  o.run('m1', 'd', 1, 0.5, 1, 2, 1, 'project', 'beta', 'derived')
  o.run('m2', 'd', 1, 0.5, 1, 2, 1, 'task', 'a', 'derived')
  o.run('m3', 'd', 1, 0.5, 1, 2, 1, 'global', '', 'derived')
  o.run('m4', 'd', 1, 0.5, 1, 2, 1, 'global', '', 'manual')
}
test('X1. proyecto: purga eventos y observaciones del proyecto; las globales derivadas quedan «stale»', () => {
  const c = fresh(); seed(c)
  const r = X.addExclusion(c, { kind: 'project', value: ' Beta ' }, refs, () => 99)
  assert(r.created); assert.strictEqual(r.eventsDeleted, 2); assert.strictEqual(r.observationsDeleted, 1); assert.strictEqual(r.observationsStaled, 1)
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['a'])
  assert.strictEqual(c.prepare("SELECT validity FROM pai_observations WHERE metric='m3'").get().validity, 'stale')
  assert.strictEqual(c.prepare("SELECT validity FROM pai_observations WHERE metric='m4'").get().validity, 'active') // manual: no se toca
  assert.strictEqual(count(c, 'pai_exclusion_log'), 1)
})
test('X2. carpeta: incluye subcarpetas, no hermanas', () => {
  const c = fresh(); seed(c)
  X.addExclusion(c, { kind: 'folder', value: path.resolve('/w/alfa') }, refs)
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['c'])
})
test('X3. tarea: borra sus eventos y observaciones de ámbito tarea', () => {
  const c = fresh(); seed(c)
  X.addExclusion(c, { kind: 'task', value: 'a' }, refs)
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['b', 'c'])
  assert.strictEqual(count(c, 'pai_observations', "metric = 'm2'"), 0)
})
test('X4. idempotente, validada y reversible hacia delante; el observador respeta lo excluido', () => {
  const c = fresh(); seed(c)
  const r1 = X.addExclusion(c, { kind: 'task', value: 'a' }, refs); const r2 = X.addExclusion(c, { kind: 'task', value: 'a' }, refs)
  assert(r1.created && !r2.created); assert.strictEqual(count(c, 'pai_exclusions'), 1)
  assert.throws(() => X.addExclusion(c, { kind: 'xx', value: 'a' }, refs)); assert.throws(() => X.addExclusion(c, { kind: 'project', value: '  ' }, refs))
  const { obs } = mkObs(c)
  obs.baseline([T('a'), T('d')]); obs.observe([T('a', { status: 'done' }), T('d', { status: 'done' })])
  assert.deepStrictEqual(events(c).filter((e) => e.type === 'completed').map((e) => e.task_id), ['d'])
  assert.strictEqual(X.removeExclusion(c, r1.exclusion.id), true)
  assert.strictEqual(count(c, 'pai_exclusions'), 0); assert.strictEqual(count(c, 'pai_exclusion_log', "action='remove'"), 1)
  assert.strictEqual(count(c, 'pai_task_events', "task_id='a'"), 0) // lo purgado no vuelve
})
test('X5. la purga es transaccional: si falla, no cambia nada', () => {
  const c = fresh(); seed(c)
  c.exec('DROP TABLE pai_exclusion_log')
  assert.throws(() => X.addExclusion(c, { kind: 'project', value: 'beta' }, refs))
  assert.strictEqual(count(c, 'pai_task_events'), 3); assert.strictEqual(count(c, 'pai_exclusions'), 0)
})

// ---------- copias ----------
test('B1. copia v2: conserva exclusiones vivas, reaplica la purga y deja tablas, índices y versión correctos', () => {
  const c = fresh(); seed(c)
  const dir = path.join(out, 'bk1'); fs.mkdirSync(dir)
  const b = snapshot(c, dir) // copia con eventos de «beta» y sin exclusiones
  X.addExclusion(c, { kind: 'project', value: 'beta' }, refs)
  assert.strictEqual(count(c, 'pai_task_events', "project='beta'"), 0)
  restoreBackup(c, dir, b.name, { afterRestore: (cc) => X.purgeAll(cc, refs, 5) })
  assert.strictEqual(count(c, 'pai_exclusions'), 1) // la exclusión viva sobrevive
  assert.strictEqual(count(c, 'pai_task_events', "project='beta'"), 0) // y los eventos de la copia se vuelven a purgar
  assert.strictEqual(count(c, 'pai_task_events', "project='alfa'"), 1)
  assert.strictEqual(schemaVersion(c), LATEST_SCHEMA)
  for (const t of ['pai_task_events', 'pai_exclusions', 'pai_exclusion_log']) assert(tables(c).includes(t))
  for (const i of ['pai_task_events_once', 'pai_observations_identity']) assert(indexes(c).includes(i))
  assert.strictEqual(c.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})
test('B2. copia v1 sobre una base v2: migra dentro de la transacción y conserva exclusiones', () => {
  const old = fresh(1)
  createPersonalService(old, () => 1).createObservation({ metric: 'm', description: 'd', sampleSize: 1, confidence: 1, periodStart: 1, periodEnd: 2 })
  const dir = path.join(out, 'bk2'); fs.mkdirSync(dir)
  const b = snapshot(old, dir)
  const c = fresh(); seed(c); X.addExclusion(c, { kind: 'task', value: 'a' }, refs)
  restoreBackup(c, dir, b.name, { afterRestore: (cc) => X.purgeAll(cc, refs, 5) })
  assert.strictEqual(schemaVersion(c), LATEST_SCHEMA)
  assert.strictEqual(count(c, 'pai_exclusions'), 1)
  assert.strictEqual(count(c, 'pai_observations'), 1)
  assert(c.prepare('PRAGMA table_info(pai_observations)').all().some((r) => r.name === 'identity'))
  assert.strictEqual(c.prepare('SELECT identity FROM pai_observations').get().identity.startsWith('m|'), true)
})
test('B3. si afterRestore falla, la restauración se revierte', () => {
  const c = fresh(); seed(c)
  const dir = path.join(out, 'bk3'); fs.mkdirSync(dir)
  const b = snapshot(c, dir)
  c.exec('DELETE FROM pai_task_events')
  assert.throws(() => restoreBackup(c, dir, b.name, { afterRestore: () => { throw new Error('fallo') } }), /fallo/)
  assert.strictEqual(count(c, 'pai_task_events'), 0)
})

// =====================================================================================
// F3.0-C: vigencia, carpetas, purga de observaciones, deshacer, restauración y retención
// =====================================================================================
const { retrieve } = require(path.join(root, 'context/retriever.ts'))
const { DEFAULT_OPTIONS } = require(path.join(root, 'context/types.ts'))
const asyncTests = []
const atest = (name, fn) => asyncTests.push([name, fn])
const obsRow = (c, metric, o = {}) =>
  c.prepare('INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at, scope_kind, scope_value, provenance, validity) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(metric, o.desc ?? `${metric} factura pagos`, 5, 0.9, 1, 2, 1, o.kind ?? 'global', o.value ?? '', o.prov ?? 'derived', o.validity ?? 'active')
const validity = (c, metric) => c.prepare('SELECT validity FROM pai_observations WHERE metric = ?').get(metric)?.validity
const W = (...p) => path.resolve('/w', ...p)

// ---------- C1. vigencia ----------
test('V1. getObservations: solo «active» por defecto; el histórico es explícito', () => {
  const c = fresh(); const s = createPersonalService(c, () => ++clock)
  obsRow(c, 'a1', { prov: 'manual' }); obsRow(c, 'st', { prov: 'manual', validity: 'stale' }); obsRow(c, 'su', { prov: 'manual', validity: 'superseded' })
  assert.deepStrictEqual(s.getObservations().map((o) => o.metric), ['a1'])
  assert.deepStrictEqual(s.getObservations({ metric: 'st' }), [])
  assert.strictEqual(s.getObservations({ includeInactive: true }).length, 3)
  assert.strictEqual(s.getObservations({ metric: 'su', includeInactive: true }).length, 1)
})
test('V2. migración: los duplicados «superseded» no salen por defecto, pero siguen en el histórico', () => {
  const c = fresh(1)
  const ins = c.prepare('INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at) VALUES (?,?,?,?,?,?,?)')
  ins.run('m', 'viejo', 1, 0.1, 1, 2, 10); ins.run('m', 'nuevo', 1, 0.1, 1, 2, 20)
  migrate(c)
  const s = createPersonalService(c, () => 1)
  assert.deepStrictEqual(s.getObservations().map((o) => o.description), ['nuevo'])
  assert.strictEqual(s.getObservations({ includeInactive: true }).length, 2)
})
atest('V3. contexto del chat: sin «stale» ni «superseded»; las activas se recuperan', async () => {
  const c = fresh(); const s = createPersonalService(c, () => ++clock)
  obsRow(c, 'facturas_activa', { prov: 'manual', desc: 'facturas pagos activa' }); obsRow(c, 'facturas_stale', { prov: 'manual', desc: 'facturas pagos stale', validity: 'stale' }); obsRow(c, 'facturas_super', { prov: 'manual', desc: 'facturas pagos superseded', validity: 'superseded' })
  const r = await retrieve(s, 'facturas pagos', [], { ...DEFAULT_OPTIONS, now: clock, minRelevance: 0.01 })
  assert.deepStrictEqual(r.observations.map((x) => x.item.metric), ['facturas_activa'])
})

// ---------- C2. carpetas ----------
const ref = (id, folders, project = 'p') => ({ id, project, folders })
const exF = (v) => [{ kind: 'folder', value: X.normFolder(v) }]
test('F1. carpeta propia', () => assert(X.isExcluded(exF(W('a')), ref('t', [W('a')]))))
test('F2. carpeta de grupo secundaria (la propia no coincide, la 2.ª sí)', () => assert(X.isExcluded(exF(W('g2')), ref('t', [W('own'), W('g1'), W('g2')]))))
test('F3. carpeta de solo lectura: se evalúa igual (no depende del acceso)', () => assert(X.isExcluded(exF(W('ro')), ref('t', [W('ro')]))))
test('F4. carpeta inaccesible o inexistente: se excluye igual (sin fs.existsSync)', () => {
  const ghost = 'Z:\\unidad\\desmontada\\proyecto'
  assert(!fs.existsSync(ghost)); assert(X.isExcluded(exF(ghost), ref('t', [ghost])))
})
test('F5. subcarpetas sí, prefijos parecidos no, mayúsculas y separador final normalizados', () => {
  const ex = exF(W('proyecto') + path.sep)
  assert(X.isExcluded(ex, ref('t', [W('proyecto')]))); assert(X.isExcluded(ex, ref('t', [W('Proyecto', 'sub', 'x')])))
  assert(!X.isExcluded(ex, ref('t', [W('proyecto-otro')]))); assert(!X.isExcluded(ex, ref('t', [W('proyectos')]))); assert(!X.isExcluded(ex, ref('t', [W('otro', 'proyecto')])))
  assert(!X.isExcluded(ex, ref('t', []))); assert(!X.isExcluded(ex, { id: 't', project: 'p' })) // sin carpeta nunca coincide
})
test('F6. el observador no registra eventos de una tarea con CUALQUIER carpeta candidata excluida', () => {
  const c = fresh(); X.addExclusion(c, { kind: 'folder', value: W('g2') }, [])
  const { obs } = mkObs(c, { folderOf: (t) => (t.id === 'x' ? [W('own'), W('g1'), W('g2')] : [W('libre')]) })
  obs.baseline([T('x'), T('y')]); obs.observe([T('x', { status: 'done' }), T('y', { status: 'done' })])
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['y'])
})
test('F7. cambio de carpeta: al salir de la excluida se vuelve a registrar; al entrar, deja de hacerlo', () => {
  const c = fresh(); X.addExclusion(c, { kind: 'folder', value: W('priv') }, [])
  let where = { a: W('priv'), b: W('pub') }
  const { obs } = mkObs(c, { folderOf: (t) => where[t.id] })
  obs.baseline([T('a'), T('b')])
  obs.observe([T('a', { status: 'doing' }), T('b', { status: 'doing' })])
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['b'])
  where = { a: W('pub'), b: W('priv') } // se intercambian
  obs.observe([T('a', { status: 'done' }), T('b', { status: 'done' })])
  assert.deepStrictEqual(events(c).map((e) => `${e.task_id}:${e.type}`), ['b:status_changed', 'a:completed'])
})

// ---------- C3. purga de observaciones ----------
const refsP = [
  { id: 'a', project: 'alfa', folders: [W('alfa')] },
  { id: 'b', project: 'beta', folders: [W('alfa', 'sub'), W('lectura')] },
  { id: 'c', project: 'beta', folders: [W('otro')] }
]
const seedObs = (c) => {
  obsRow(c, 'f_exacta', { kind: 'folder', value: X.normFolder(W('alfa')) }); obsRow(c, 'f_sub', { kind: 'folder', value: X.normFolder(W('alfa', 'sub', 'deep')) })
  obsRow(c, 'f_hermana', { kind: 'folder', value: X.normFolder(W('alfa-otro')) }); obsRow(c, 'f_otra', { kind: 'folder', value: X.normFolder(W('otro')) })
  obsRow(c, 'f_padre', { kind: 'folder', value: X.normFolder(W('')) }); obsRow(c, 'f_padre_manual', { kind: 'folder', value: X.normFolder(W('')), prov: 'manual' })
  obsRow(c, 'p_alfa', { kind: 'project', value: 'alfa' }); obsRow(c, 'p_beta', { kind: 'project', value: 'beta' }); obsRow(c, 'p_gamma', { kind: 'project', value: 'gamma' })
  obsRow(c, 'g', { kind: 'global' }); obsRow(c, 'g_manual', { kind: 'global', prov: 'manual' })
}
test('P1. exclusión de carpeta: borra la carpeta y sus subcarpetas, no las hermanas', () => {
  const c = fresh(); seedObs(c)
  X.addExclusion(c, { kind: 'folder', value: W('alfa') }, refsP)
  for (const m of ['f_exacta', 'f_sub']) assert.strictEqual(validity(c, m), undefined, m)
  for (const m of ['f_hermana', 'f_otra']) assert.strictEqual(validity(c, m), 'active', m)
})
test('P2. carpeta: la contenedora y las de proyecto con tareas afectadas pasan a «stale»; las ajenas y manuales no', () => {
  const c = fresh(); seedObs(c)
  X.addExclusion(c, { kind: 'folder', value: W('alfa') }, refsP)
  assert.strictEqual(validity(c, 'f_padre'), 'stale'); assert.strictEqual(validity(c, 'g'), 'stale')
  assert.strictEqual(validity(c, 'p_alfa'), 'stale'); assert.strictEqual(validity(c, 'p_beta'), 'stale') // tarea b (beta) está en alfa\sub
  assert.strictEqual(validity(c, 'p_gamma'), 'active'); assert.strictEqual(validity(c, 'f_padre_manual'), 'active'); assert.strictEqual(validity(c, 'g_manual'), 'active')
})
test('P3. exclusión de proyecto: borra su ámbito; carpetas con sus tareas y global → «stale»', () => {
  const c = fresh(); seedObs(c)
  X.addExclusion(c, { kind: 'project', value: 'beta' }, refsP)
  assert.strictEqual(validity(c, 'p_beta'), undefined); assert.strictEqual(validity(c, 'p_alfa'), 'active'); assert.strictEqual(validity(c, 'p_gamma'), 'active')
  assert.strictEqual(validity(c, 'f_padre'), 'stale'); assert.strictEqual(validity(c, 'f_otra'), 'stale'); assert.strictEqual(validity(c, 'g'), 'stale')
  assert.strictEqual(validity(c, 'f_hermana'), 'active')
})
test('P4. subcarpeta excluida: la observación de la carpeta padre se invalida (mezcla datos excluidos)', () => {
  const c = fresh(); seedObs(c)
  X.addExclusion(c, { kind: 'folder', value: W('alfa', 'sub') }, refsP)
  assert.strictEqual(validity(c, 'f_exacta'), 'stale'); assert.strictEqual(validity(c, 'f_sub'), undefined); assert.strictEqual(validity(c, 'f_hermana'), 'active')
})
test('P5. nada se reactiva: quitar la exclusión, repetir la purga o restaurar no devuelven «active»', () => {
  const c = fresh(); seedObs(c)
  const r = X.addExclusion(c, { kind: 'folder', value: W('alfa') }, refsP)
  X.removeExclusion(c, r.exclusion.id); X.purgeAll(c, refsP, 9); X.addExclusion(c, { kind: 'project', value: 'zzz' }, refsP)
  assert.strictEqual(validity(c, 'f_padre'), 'stale'); assert.strictEqual(validity(c, 'g'), 'stale')
  assert.strictEqual(count(c, 'pai_observations', "validity = 'active' AND metric IN ('f_padre','g')"), 0)
})

// ---------- C4. alta, borrado y deshacer ----------
test('U1. alta → borrar → deshacer en <60 s: sin «created» falso, y los eventos borrados no vuelven', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('base')])
  obs.observe([T('base'), T('n', { createdAt: clock })]) // alta real
  assert.deepStrictEqual(events(c).map((e) => e.type), ['created'])
  obs.observe([T('base'), T('n', { createdAt: clock, status: 'doing' })])
  obs.observe([T('base')]) // borrar: sus eventos desaparecen
  assert.strictEqual(count(c, 'pai_task_events'), 0)
  clock += 5_000
  obs.observe([T('base'), T('n', { createdAt: clock - 5_000, status: 'doing' })]) // deshacer (mismo createdAt, <60 s)
  assert.strictEqual(count(c, 'pai_task_events'), 0)
  obs.observe([T('base'), T('n', { createdAt: clock - 5_000, status: 'done' })])
  assert.deepStrictEqual(events(c).map((e) => e.type), ['completed']) // y sigue observándose con normalidad
})
test('U2. una tarea nueva con otro id sigue contando; la memoria de borradas se vacía con una línea base', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('a')]); obs.observe([]) ; obs.baseline([]) // a borrada y luego importación
  obs.observe([T('a', { createdAt: clock })]) // tras la importación ya no se recuerda: es un alta
  obs.observe([T('a', { createdAt: clock }), T('nueva', { createdAt: clock })])
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['a', 'nueva'])
})
test('U3. la memoria de borradas caduca (10 min)', () => {
  const c = fresh(); const { obs } = mkObs(c)
  obs.baseline([T('a'), T('z')]); obs.observe([T('z')])
  clock += 11 * 60_000
  obs.observe([T('z')]) // dispara la caducidad
  obs.observe([T('z'), T('a', { createdAt: clock })])
  assert.deepStrictEqual(events(c).map((e) => e.type), ['created'])
})

// ---------- C5. restauración ----------
const reapply = (live) => (cc) => { X.purgeOrphanEvents(cc, live.map((t) => t.id)); X.purgeAll(cc, live, 5) }
test('R1. restaurar con eventos huérfanos: se limpian dentro de la transacción; hechos y episodios intactos; exclusiones vigentes', () => {
  const c = fresh(); seed(c)
  const s = createPersonalService(c, () => ++clock)
  s.createFact({ category: 'profile', key: 'k', value: 'v', sourceType: 'user' }); s.createEpisode({ type: 'decision', title: 't', summary: 's', sourceType: 'user' })
  const dir = path.join(out, 'bk4'); fs.mkdirSync(dir)
  const b = snapshot(c, dir) // copia con eventos de a, b, c
  c.exec('DELETE FROM pai_task_events'); X.addExclusion(c, { kind: 'project', value: 'alfa' }, refs)
  const live = [{ id: 'a', project: 'alfa', folders: [] }, { id: 'c', project: 'beta', folders: [] }] // «b» ya no existe
  const facts = count(c, 'pai_facts'), eps = count(c, 'pai_episodes')
  restoreBackup(c, dir, b.name, { afterRestore: reapply(live) })
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['c']) // b huérfano fuera; a excluido por proyecto
  assert.strictEqual(count(c, 'pai_exclusions'), 1); assert.strictEqual(count(c, 'pai_facts'), facts); assert.strictEqual(count(c, 'pai_episodes'), eps)
})
test('R2. si la limpieza de huérfanos falla a mitad, la restauración entera se revierte', () => {
  const c = fresh(); seed(c)
  const dir = path.join(out, 'bk5'); fs.mkdirSync(dir)
  const b = snapshot(c, dir)
  c.exec("DELETE FROM pai_task_events WHERE task_id <> 'a'")
  assert.throws(() => restoreBackup(c, dir, b.name, { afterRestore: (cc) => { X.purgeOrphanEvents(cc, ['a']); throw new Error('fallo tras limpiar') } }), /fallo tras limpiar/)
  assert.deepStrictEqual(events(c).map((e) => e.task_id), ['a']) // estado previo, sin lo restaurado
})

// ---------- C6. retención ----------
const oldEv = (c, id, age) => c.prepare("INSERT INTO pai_task_events (task_id, project, type, to_status, at) VALUES (?,'p','created','next',?)").run(id, clock - age)
test('RT1. la retención se ejecuta con Personal AI desactivado y solo borra eventos con más de 12 meses', () => {
  const c = fresh(); const m = mkObs(c)
  const s = createPersonalService(c, () => ++clock); s.createFact({ category: 'profile', key: 'k', value: 'v', sourceType: 'user' }); obsRow(c, 'o1')
  m.off(); m.obs.baseline([T('viejo'), T('justo'), T('nuevo')])
  oldEv(c, 'viejo', RETENTION_MS + 1000); oldEv(c, 'justo', RETENTION_MS - 30 * 3_600_000); oldEv(c, 'nuevo', 1000)
  clock += 25 * 3_600_000
  m.obs.observe([T('viejo'), T('justo'), T('nuevo')]) // sin cambios y desactivado
  assert.deepStrictEqual(events(c).map((e) => e.task_id).sort(), ['justo', 'nuevo'].sort())
  assert.strictEqual(count(c, 'pai_facts'), 1); assert.strictEqual(count(c, 'pai_observations'), 1)
})
test('RT2. idempotente: repetir no cambia nada', () => {
  const c = fresh(); const m = mkObs(c)
  m.obs.baseline([T('viejo'), T('nuevo')])
  oldEv(c, 'viejo', RETENTION_MS + 1000); oldEv(c, 'nuevo', 1000)
  const a = JSON.stringify(events(c))
  clock += 25 * 3_600_000; m.obs.observe([T('viejo'), T('nuevo')]); const b = JSON.stringify(events(c))
  clock += 25 * 3_600_000; m.obs.observe([T('viejo'), T('nuevo')])
  assert.strictEqual(JSON.stringify(events(c)), b); assert.notStrictEqual(a, b)
})
test('RT3. si falla la limpieza, los eventos nuevos se conservan y se reintenta en el siguiente guardado', () => {
  const c = fresh(); let errs = 0
  // un proxy hace fallar solo el DELETE de retención
  let breakPrune = true
  const proxy = { exec: (q) => c.exec(q), prepare: (q) => { if (breakPrune && /DELETE FROM pai_task_events WHERE at </.test(q)) throw new Error('disco lleno'); return c.prepare(q) } }
  const { obs } = mkObs(c, { conn: () => proxy, onError: () => errs++ })
  oldEv(c, 'viejo', RETENTION_MS + 1000)
  obs.baseline([T('viejo'), T('a')]) // la limpieza falla
  clock += 61_000
  obs.observe([T('viejo'), T('a', { status: 'done' })])
  assert.strictEqual(count(c, 'pai_task_events', "type = 'completed'"), 1) // el evento nuevo sobrevive
  assert.strictEqual(count(c, 'pai_task_events', "task_id = 'viejo'"), 1) // el viejo sigue ahí
  assert(errs >= 1)
  breakPrune = false
  clock += 61_000
  obs.observe([T('viejo'), T('a', { status: 'doing' })]) // sin esperar 24 h: el fallo no consumió el plazo
  assert.strictEqual(count(c, 'pai_task_events', "task_id = 'viejo'"), 0)
  assert.strictEqual(count(c, 'pai_task_events', "type = 'completed'"), 1)
})
test('RT4. sin almacén de memoria no se abre ni se crea nada (hasStore = false)', () => {
  const c = fresh(); let opened = 0
  const { obs, off } = mkObs(c, { conn: () => { opened++; return c }, hasStore: () => false }); off()
  obs.baseline([T('a')]); clock += 25 * 3_600_000; obs.observe([T('a')])
  assert.strictEqual(opened, 0)
})
test('RT5. rollback: un fallo a mitad de la transacción de captura no deja eventos parciales', () => {
  const c = fresh(); let n = 0
  const proxy = { exec: (q) => c.exec(q), prepare: (q) => { const st = c.prepare(q); if (/INSERT OR IGNORE INTO pai_task_events/.test(q)) return { run: (...a) => { if (++n === 2) throw new Error('boom'); return st.run(...a) } }; return st } }
  const { obs } = mkObs(c, { conn: () => proxy })
  obs.baseline([T('a'), T('b'), T('c')])
  obs.observe([T('a', { status: 'done' }), T('b', { status: 'done' }), T('c', { status: 'done' })])
  assert.strictEqual(count(c, 'pai_task_events'), 0) // el primero también se revirtió
  assert.strictEqual(c.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

// ---------- shutoki.db intacto ----------
test('S1. shutoki.db no cambió', () => assert.strictEqual(hash(shutoki), shutokiHash))

;(async () => {
  for (const [name, fn] of asyncTests) { try { await fn(); results.push([name, true]) } catch (e) { results.push([name, false, String(e.stack).split('\n').slice(0, 3).join(' | ')]) } }
  let bad = 0
  for (const [name, ok, msg] of results) { if (!ok) bad++; console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${ok ? '' : '\n      ' + msg}`) }
  console.log(`\n${results.length - bad}/${results.length} correctas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* conexiones WAL abiertas en Windows: queda en %TEMP% */ }
  process.exit(bad ? 1 : 0)

})()
