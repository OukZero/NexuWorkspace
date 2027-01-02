// Pruebas de F3.1 (motor determinista de observaciones personales). Sin Electron y sobre bases temporales:
// `node tools/test-personal-analytics.js`. No toca datos reales ni `shutoki.db`.
process.env.TZ = 'UTC' // las semanas y franjas son de hora LOCAL: se fija la zona para que el resultado no dependa de la máquina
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
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-ana-'))
const { MIGRATIONS, migrate, schemaVersion, LATEST_SCHEMA } = require(path.join(root, 'schema.ts'))
const { createPersonalService } = require(path.join(root, 'service.ts'))
const { snapshot, restoreBackup } = require(path.join(root, 'backup.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
const M = require(path.join(root, 'analytics/metrics.ts'))
const { createAnalytics } = require(path.join(root, 'analytics/engine.ts'))

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const OLD = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);`
const shutoki = path.join(out, 'shutoki.db')
fs.writeFileSync(shutoki, 'no-tocar')
const shutokiHash = sha(shutoki)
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
const count = (c, t, w = '1=1') => c.prepare(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`).get().n
const changes = (c) => c.prepare('SELECT total_changes() AS n').get().n

// 2026-01-05 es lunes. «Ahora» = miércoles 28 de enero: las semanas cerradas son las anteriores al lunes 26.
const U = (d, h = 0, m = 0) => Date.UTC(2026, 0, d, h, m)
const NOW = U(28, 12)
const W1 = U(5), W2 = U(12), W3 = U(19)
const SUB = path.join(os.tmpdir(), 'pai-ana-ws', 'proyecto', 'sub')
const ROOTF = path.join(os.tmpdir(), 'pai-ana-ws', 'proyecto')
const refs = [
  { id: 'SECRETO-1', project: 'alfa', folders: [] },
  { id: 'SECRETO-2', project: 'alfa', folders: [] },
  { id: 'SECRETO-3', project: 'beta', folders: [] },
  { id: 'SECRETO-4', project: '', folders: [] },
  { id: 'SECRETO-5', project: 'gamma', folders: [SUB] }
]
const E = (c, task, project, type, at, f = {}) =>
  c.prepare('INSERT OR IGNORE INTO pai_task_events (task_id, project, type, from_status, to_status, from_priority, to_priority, at) VALUES (?,?,?,?,?,?,?,?)').run(task, project, type, f.fs ?? null, f.ts ?? null, f.fp ?? null, f.tp ?? null, at)
const mk = (c, over = {}) => createAnalytics({ conn: () => c, enabled: () => true, tasks: () => refs, now: () => NOW, tz: () => 'UTC', onError: () => {}, ...over })
const get = (a, metric, extra = {}) => a.query({ metric, scopeKind: 'global', ...extra })

// Semana 1 con eventos conocidos (6 ≥ umbral de 5): alfa 4, beta 2.
function seedKnown(c) {
  E(c, 'SECRETO-1', 'alfa', 'created', U(5, 9), { ts: 'next', tp: 'med' }) // lun mañana
  E(c, 'SECRETO-1', 'alfa', 'completed', U(5, 15), { fs: 'doing', ts: 'done' }) // lun tarde
  E(c, 'SECRETO-2', 'alfa', 'completed', U(6, 22), { fs: 'doing', ts: 'done' }) // mar noche(18-23)
  E(c, 'SECRETO-2', 'alfa', 'reopened', U(7, 2), { fs: 'done', ts: 'today' }) // mié madrugada
  E(c, 'SECRETO-3', 'beta', 'status_changed', U(7, 10), { fs: 'today', ts: 'doing' }) // mié mañana
  E(c, 'SECRETO-3', 'beta', 'priority_changed', U(11, 23, 30), { fp: 'med', tp: 'high' }) // dom noche
}
// n eventos «priority_changed» alternados en una semana (para umbrales y semanas sintéticas)
function fill(c, weekStart, k, task = 'SECRETO-3', project = 'beta') {
  for (let i = 0; i < k; i++) E(c, task, project, 'priority_changed', weekStart + 3_600_000 * (i + 1), i % 2 ? { fp: 'high', tp: 'med' } : { fp: 'med', tp: 'high' })
}

// ---------- semanas y franjas ----------
test('W1. la semana es lunes–domingo local: domingo 23:59:59.999 es de la anterior y el lunes 00:00 inicia la siguiente', () => {
  assert.strictEqual(M.weekStart(U(11, 23, 59) + 59_999), W1)
  assert.strictEqual(M.weekStart(U(12)), W2)
  assert.strictEqual(M.nextWeek(W1), W2)
  assert.strictEqual(M.bandOf(5), 'night'); assert.strictEqual(M.bandOf(6), 'morning'); assert.strictEqual(M.bandOf(12), 'afternoon'); assert.strictEqual(M.bandOf(18), 'evening'); assert.strictEqual(M.bandOf(23), 'evening')
})

// ---------- cálculo con eventos conocidos ----------
test('C1. distribución temporal: por día de la semana y franja, con los eventos conocidos', () => {
  const c = fresh(); seedKnown(c); const a = mk(c)
  const r = a.refresh()
  assert.strictEqual(r.status, 'ok')
  const o = get(a, 'activity.temporal')
  assert.strictEqual(o.length, 1)
  assert.strictEqual(o[0].periodStart, W1); assert.strictEqual(o[0].periodEnd, W2); assert.strictEqual(o[0].sampleSize, 6)
  assert.deepStrictEqual(o[0].payload.temporal.byWeekday, [2, 1, 2, 0, 0, 0, 1])
  assert.deepStrictEqual(o[0].payload.temporal.byBand, { night: 1, morning: 2, afternoon: 1, evening: 2 })
  assert.strictEqual(o[0].payload.temporal.events, 6)
})
test('C2. tareas finalizadas: eventos de cierre frente a tareas únicas', () => {
  const c = fresh(); seedKnown(c)
  E(c, 'SECRETO-1', 'alfa', 'completed', U(8, 9), { fs: 'doing', ts: 'done' }) // SECRETO-1 se cierra una 2.ª vez la misma semana
  const a = mk(c); a.refresh()
  const p = get(a, 'tasks.completed')[0].payload.completed
  assert.deepStrictEqual(p, { completionEvents: 3, uniqueTasks: 2, repeatedCompletions: 1, reopenedEvents: 1 })
})
test('C3. reparto por proyecto: proporciones y proyecto sin identificar aparte', () => {
  const c = fresh(); seedKnown(c)
  E(c, 'SECRETO-4', '', 'status_changed', U(8, 10), { fs: 'next', ts: 'today' })
  E(c, 'SECRETO-4', '', 'status_changed', U(8, 11), { fs: 'today', ts: 'doing' })
  const a = mk(c); a.refresh()
  const d = get(a, 'projects.distribution')[0].payload.distribution
  assert.strictEqual(d.events, 8)
  assert.deepStrictEqual(d.projects.map((x) => [x.project, x.events, x.share]), [['alfa', 4, 0.5], ['beta', 2, 0.25]])
  assert.deepStrictEqual(d.unidentified, { events: 2, share: 0.25 })
  assert(!d.projects.some((x) => x.project === ''))
})
test('C4. flujo de tareas: altas, cierres, reaperturas, cambios y prioridades', () => {
  const c = fresh(); seedKnown(c); const a = mk(c); a.refresh()
  assert.deepStrictEqual(get(a, 'tasks.flow')[0].payload.flow, { events: 6, created: 1, completed: 2, reopened: 1, statusChanged: 1, priorityChanged: 1, priorityRaised: 1, priorityLowered: 0, toStatus: { doing: 1 } })
})
test('C5. evolución semanal: una observación por semana, en orden, sin inventar semanas vacías', () => {
  const c = fresh(); fill(c, W1, 6); fill(c, W3, 7); const a = mk(c); a.refresh()
  const s = get(a, 'tasks.flow')
  assert.deepStrictEqual(s.map((x) => x.periodStart), [W1, W3]) // la semana 2 no tiene eventos: no hay fila (no es «0»)
  assert.deepStrictEqual(s.map((x) => x.sampleSize), [6, 7])
})
test('C6. solo semanas cerradas: los eventos de la semana en curso no se calculan', () => {
  const c = fresh(); fill(c, U(26), 8); const a = mk(c)
  assert.strictEqual(a.refresh().created, 0); assert.strictEqual(count(c, 'pai_observations'), 0)
})
test('C7b. por proyecto con muestra suficiente', () => {
  const c = fresh(); fill(c, W1, 6, 'SECRETO-3', 'beta'); fill(c, W1 + 86_400_000, 2, 'SECRETO-1', 'alfa'); const a = mk(c); a.refresh()
  const pr = a.query({ scopeKind: 'project' })
  assert.deepStrictEqual([...new Set(pr.map((x) => x.scopeValue))], ['beta'])
  assert.deepStrictEqual(pr.map((x) => x.metric).sort(), ['activity.temporal', 'tasks.completed', 'tasks.flow'])
  assert(!a.query({ metric: 'projects.distribution', scopeKind: 'project' }).length)
})

// ---------- vacío, insuficiente, duplicados ----------
test('V1. sin eventos o con muestra insuficiente no se guarda nada', () => {
  const c = fresh(); const a = mk(c)
  assert.strictEqual(a.refresh().created, 0)
  fill(c, W1, 4) // 4 < 5
  const before = changes(c); const r = a.refresh()
  assert.strictEqual(r.created, 0); assert.strictEqual(changes(c), before); assert.strictEqual(a.query().length, 0)
})
test('V2. eventos duplicados no cuentan dos veces', () => {
  const c = fresh(); c.exec('DROP INDEX pai_task_events_once') // sin la red de seguridad del índice
  seedKnown(c)
  E(c, 'SECRETO-1', 'alfa', 'completed', U(5, 15), { fs: 'doing', ts: 'done' }) // misma fila otra vez
  c.prepare("INSERT INTO pai_task_events (task_id, project, type, from_status, to_status, at) VALUES ('SECRETO-1','alfa','completed','doing','done',?)").run(U(5, 15))
  const a = mk(c); const r = a.refresh()
  assert(r.dropped.duplicates >= 1)
  assert.strictEqual(get(a, 'activity.temporal')[0].sampleSize, 6)
  assert.strictEqual(get(a, 'tasks.completed')[0].payload.completed.completionEvents, 2)
})
test('V3. eventos de tareas desconocidas (sin procedencia verificable) no se usan', () => {
  const c = fresh(); seedKnown(c); fill(c, W1, 10, 'FANTASMA', 'zeta')
  const a = mk(c); const r = a.refresh()
  assert.strictEqual(r.dropped.unverified, 10); assert.strictEqual(get(a, 'activity.temporal')[0].sampleSize, 6)
})

// ---------- idempotencia, hash y versión ----------
test('I1. recalcular con las mismas entradas es idempotente y NO escribe', () => {
  const c = fresh(); seedKnown(c); const a = mk(c)
  const r1 = a.refresh(); assert(r1.created >= 4)
  const rows = c.prepare('SELECT * FROM pai_observations ORDER BY id').all(); const before = changes(c)
  const r2 = a.refresh()
  assert.strictEqual(r2.created + r2.updated + r2.reactivated + r2.invalidated + r2.superseded, 0); assert.strictEqual(r2.unchanged, r1.created)
  assert.strictEqual(changes(c), before) // ninguna escritura
  assert.deepStrictEqual(c.prepare('SELECT * FROM pai_observations ORDER BY id').all(), rows) // ni siquiera updated_at
  assert.strictEqual(count(c, 'pai_observations'), r1.created) // sin duplicados
})
test('I2. el cálculo es reproducible: dos bases con los mismos eventos dan el mismo hash y el mismo resultado', () => {
  const c1 = fresh(), c2 = fresh(); seedKnown(c1); seedKnown(c2)
  const a1 = mk(c1), a2 = mk(c2, { now: () => NOW + 5000 }); a1.refresh(); a2.refresh()
  const strip = (l) => l.map((x) => ({ ...x, id: 0, createdAt: 0, updatedAt: 0 }))
  assert.deepStrictEqual(strip(a1.query()), strip(a2.query()))
})
test('I3. si cambian las entradas se recalcula esa observación (y solo esa semana)', () => {
  const c = fresh(); fill(c, W1, 6); fill(c, W2, 6); const a = mk(c); a.refresh()
  const h1 = get(a, 'tasks.flow').map((x) => x.inputHash)
  E(c, 'SECRETO-3', 'beta', 'priority_changed', W2 + 7_200_000 * 5, { fp: 'low', tp: 'high' })
  const t0 = NOW
  const a2 = mk(c, { now: () => t0 + 1000 }); const r = a2.refresh()
  assert.strictEqual(r.updated, 7); assert.strictEqual(r.unchanged, 7) // 4 globales + 3 de proyecto (beta) de la semana 2; la semana 1 intacta
  const s = get(a2, 'tasks.flow'); assert.strictEqual(s[0].inputHash, h1[0]); assert.notStrictEqual(s[1].inputHash, h1[1]); assert.strictEqual(s[1].sampleSize, 7)
  assert.strictEqual(s[0].updatedAt, NOW); assert.strictEqual(s[1].updatedAt, t0 + 1000)
})
test('I4. cambiar la zona horaria cambia el hash (la distribución depende de ella)', () => {
  const c = fresh(); seedKnown(c); mk(c).refresh()
  const r = mk(c, { tz: () => 'Europe/Madrid' }).refresh()
  assert.strictEqual(r.updated, 4)
})
test('A1. una versión nueva del algoritmo NO pisa lo anterior: la fila vieja queda `superseded` y conserva su resultado', () => {
  const c = fresh(); seedKnown(c)
  const id = M.identityOf('tasks.flow', 'global', '', W1, W2, M.ALGO_VERSION - 1)
  c.prepare("INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at, identity, scope_kind, scope_value, provenance, input_hash, algo_version, validity, updated_at, payload) VALUES ('tasks.flow','viejo',6,0.2,?,?,1,?,'global','','derived','h0',?,'active',1,'{\"old\":true}')").run(W1, W2, id, M.ALGO_VERSION - 1)
  const a = mk(c); const r = a.refresh()
  assert.strictEqual(r.superseded, 1)
  const old = c.prepare('SELECT * FROM pai_observations WHERE identity = ?').get(id)
  assert.strictEqual(old.validity, 'superseded'); assert.strictEqual(old.payload, '{"old":true}'); assert.strictEqual(old.input_hash, 'h0')
  assert.strictEqual(get(a, 'tasks.flow').length, 1) // lo vigente es solo la versión actual
  assert.strictEqual(a.query({ metric: 'tasks.flow', scopeKind: 'global', history: true }).length, 2) // el histórico, solo si se pide
  a.recompute(); assert.strictEqual(c.prepare('SELECT validity FROM pai_observations WHERE identity = ?').get(id).validity, 'superseded') // ni siquiera un recálculo la reactiva
})
test('A2. una versión MÁS NUEVA (app antigua tras actualizar) no se toca', () => {
  const c = fresh(); seedKnown(c)
  const id = M.identityOf('tasks.flow', 'global', '', W1, W2, M.ALGO_VERSION + 1)
  c.prepare("INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at, identity, scope_kind, scope_value, provenance, input_hash, algo_version, validity, updated_at, payload) VALUES ('tasks.flow','nuevo',6,0.2,?,?,1,?,'global','','derived','h9',?,'active',1,'{}')").run(W1, W2, id, M.ALGO_VERSION + 1)
  mk(c).refresh()
  assert.strictEqual(c.prepare('SELECT validity FROM pai_observations WHERE identity = ?').get(id).validity, 'active')
})

// ---------- exclusiones ----------
test('X1. exclusión de proyecto: sus eventos no entran y los demás sí', () => {
  const c = fresh(); seedKnown(c); fill(c, W1, 5, 'SECRETO-1', 'alfa')
  X.addExclusion(c, { kind: 'project', value: 'alfa' }, refs)
  const a = mk(c); a.refresh()
  const d = get(a, 'projects.distribution')
  assert(!JSON.stringify(c.prepare('SELECT * FROM pai_observations').all()).includes('alfa'))
  assert.strictEqual(d.length, 0) // beta solo tiene 2 eventos ⇒ muestra insuficiente
})
test('X2. exclusión de carpeta con subcarpetas: el evento se descarta aunque exista en la tabla', () => {
  const c = fresh(); seedKnown(c); fill(c, W1, 6, 'SECRETO-5', 'gamma') // la tarea vive en proyecto\sub
  c.prepare("INSERT INTO pai_exclusions (kind, value, created_at) VALUES ('folder', ?, 1)").run(X.normFolder(ROOTF)) // se excluye la carpeta padre
  const a = mk(c); const r = a.refresh()
  assert.strictEqual(r.dropped.excluded, 6)
  assert.strictEqual(get(a, 'activity.temporal')[0].sampleSize, 6) // solo la semilla
  assert(!JSON.stringify(a.query()).includes('gamma'))
  assert.strictEqual(a.query({ scopeKind: 'project', scopeValue: 'gamma' }).length, 0)
})
test('X3. carpeta con nombre parecido NO se excluye (límite de directorio)', () => {
  const c = fresh(); seedKnown(c); fill(c, W1, 6, 'SECRETO-5', 'gamma')
  c.prepare("INSERT INTO pai_exclusions (kind, value, created_at) VALUES ('folder', ?, 1)").run(X.normFolder(ROOTF + '-otro'))
  const r = mk(c).refresh(); assert.strictEqual(r.dropped.excluded, 0)
})
test('X4. exclusión de tarea', () => {
  const c = fresh(); seedKnown(c); fill(c, W1, 5, 'SECRETO-4', '')
  c.prepare("INSERT INTO pai_exclusions (kind, value, created_at) VALUES ('task', 'SECRETO-4', 1)").run()
  const a = mk(c); const r = a.refresh(); assert.strictEqual(r.dropped.excluded, 5); assert.strictEqual(get(a, 'activity.temporal')[0].sampleSize, 6)
})
test('X5. exclusión retroactiva: lo derivado se invalida y VACÍA; refresh no lo reactiva; recompute sí, ya sin lo excluido', () => {
  const c = fresh(); seedKnown(c); fill(c, W1, 6, 'SECRETO-1', 'alfa'); fill(c, W1, 3, 'SECRETO-2', 'alfa')
  const a = mk(c); a.refresh()
  const before = get(a, 'activity.temporal')[0]; assert.strictEqual(before.sampleSize, 15)
  const res = X.addExclusion(c, { kind: 'task', value: 'SECRETO-1' }, refs, () => NOW)
  assert(res.observationsStaled >= 4)
  const stale = c.prepare("SELECT * FROM pai_observations WHERE scope_kind = 'global'").all()
  assert(stale.every((r) => r.validity === 'stale' && r.payload === '' && r.input_hash === '' && r.sample_size === 0 && r.description === X.SCRUBBED))
  assert.strictEqual(a.query().length, 0) // nada vigente
  const r1 = a.refresh()
  assert.strictEqual(r1.reactivated, 0); assert(r1.skippedStale >= 4); assert.strictEqual(count(c, 'pai_observations', "validity = 'active' AND scope_kind = 'global'"), 0) // el automático no reactiva
  const r2 = a.recompute()
  assert(r2.reactivated >= 4)
  const after = get(a, 'activity.temporal')[0]
  assert.strictEqual(after.validity, 'active'); assert.strictEqual(after.sampleSize, 7) // solo lo que queda tras la exclusión
  assert(!JSON.stringify(a.query()).includes('SECRETO'))
})
test('X6. una exclusión retira también las observaciones por proyecto de ese proyecto', () => {
  const c = fresh(); fill(c, W1, 6, 'SECRETO-3', 'beta'); const a = mk(c); a.refresh()
  assert(a.query({ scopeKind: 'project', scopeValue: 'beta' }).length > 0)
  X.addExclusion(c, { kind: 'project', value: 'beta' }, refs, () => NOW)
  assert.strictEqual(count(c, 'pai_observations', "scope_kind = 'project'"), 0)
})
test('X7. las `superseded` derivadas también se vacían al excluir (no guardan datos excluidos)', () => {
  const c = fresh(); seedKnown(c)
  c.prepare("INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at, identity, scope_kind, scope_value, provenance, input_hash, algo_version, validity, updated_at, payload) VALUES ('tasks.flow','viejo',6,0.2,?,?,1,'derived:old|v0','global','','derived','h0',0,'superseded',1,'{\"secreto\":1}')").run(W1, W2)
  X.addExclusion(c, { kind: 'project', value: 'beta' }, refs, () => NOW)
  const r = c.prepare("SELECT * FROM pai_observations WHERE identity = 'derived:old|v0'").get()
  assert.strictEqual(r.validity, 'superseded'); assert.strictEqual(r.payload, ''); assert.strictEqual(r.input_hash, '')
})
test('X8. una `stale` con exclusión vigente que sigue sin datos suficientes no se reactiva ni siquiera con recompute', () => {
  const c = fresh(); seedKnown(c); const a = mk(c); a.refresh()
  X.addExclusion(c, { kind: 'project', value: 'alfa' }, refs, () => NOW) // quedan 2 eventos de beta: insuficiente
  const r = a.recompute()
  assert.strictEqual(r.reactivated, 0); assert.strictEqual(a.query().length, 0)
})

// ---------- copias ----------
test('B1. restaurar una copia con observaciones derivadas: se reaplican las exclusiones y se pueden recalcular', () => {
  const c = fresh(); seedKnown(c); const a = mk(c); a.refresh()
  const dir = path.join(out, 'bk1'); fs.mkdirSync(dir)
  const b = snapshot(c, dir) // la copia lleva observaciones derivadas vigentes y eventos de «beta»
  c.prepare("INSERT INTO pai_exclusions (kind, value, created_at) VALUES ('project', 'beta', 1)").run() // exclusión viva, posterior a la copia
  restoreBackup(c, dir, b.name, { afterRestore: (cc) => { X.purgeOrphanEvents(cc, refs.map((r) => r.id)); X.purgeAll(cc, refs, NOW) } })
  assert.strictEqual(count(c, 'pai_exclusions'), 1)
  assert.strictEqual(count(c, 'pai_task_events', "project = 'beta'"), 0)
  assert.strictEqual(count(c, 'pai_observations', "scope_kind = 'global' AND validity = 'active'"), 0) // las derivadas globales de la copia quedan invalidadas
  assert.strictEqual(schemaVersion(c), LATEST_SCHEMA)
  a.recompute() // beta ya no está: quedan 4 eventos de alfa (< umbral)
  assert.strictEqual(a.query().length, 0)
  assert.strictEqual(c.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})
test('B2. una copia v2 (sin columna payload) se migra al restaurar y el motor funciona después', () => {
  const old = fresh(2); const dir = path.join(out, 'bk2'); fs.mkdirSync(dir)
  const b = snapshot(old, dir)
  const c = fresh(); seedKnown(c)
  restoreBackup(c, dir, b.name, { afterRestore: () => {} })
  assert.strictEqual(schemaVersion(c), LATEST_SCHEMA)
  assert(c.prepare('PRAGMA table_info(pai_observations)').all().some((r) => r.name === 'payload'))
  fill(c, W1, 6); assert.strictEqual(mk(c).refresh().status, 'ok')
})
test('B3. migración v3: añade `payload`, conserva filas y es idempotente', () => {
  const c = fresh(2)
  createPersonalService(c, () => 1).createObservation({ metric: 'm', description: 'd', sampleSize: 1, confidence: 1, periodStart: 1, periodEnd: 2 })
  assert(!c.prepare('PRAGMA table_info(pai_observations)').all().some((r) => r.name === 'payload'))
  assert.strictEqual(migrate(c), LATEST_SCHEMA); assert.strictEqual(migrate(c), LATEST_SCHEMA)
  assert(c.prepare('PRAGMA table_info(pai_observations)').all().some((r) => r.name === 'payload'))
  assert.strictEqual(count(c, 'pai_observations'), 1); assert.strictEqual(c.prepare('SELECT payload FROM pai_observations').get().payload, '')
})

// ---------- fallos ----------
test('F1. fallo de escritura a mitad: se revierte TODO y la siguiente ejecución completa el trabajo', () => {
  const c = fresh(); seedKnown(c)
  let k = 0
  const proxy = { exec: (q) => c.exec(q), prepare: (q) => { const st = c.prepare(q); if (/INSERT INTO pai_observations/.test(q)) return { run: (...a) => { if (++k === 3) throw new Error('disco lleno'); return st.run(...a) } }; return st } }
  const a = mk(c, { conn: () => proxy })
  const r = a.refresh()
  assert.strictEqual(r.status, 'error'); assert(/disco lleno/.test(r.error)); assert.strictEqual(count(c, 'pai_observations'), 0)
  const r2 = mk(c).refresh(); assert.strictEqual(r2.status, 'ok'); assert(r2.created >= 4)
})
test('F2. si no se pueden obtener las tareas no se calcula ni se escribe nada', () => {
  const c = fresh(); seedKnown(c); const before = changes(c)
  const r = mk(c, { tasks: () => { throw new Error('sin tareas') } }).refresh()
  assert.strictEqual(r.status, 'error'); assert.strictEqual(changes(c), before); assert.strictEqual(count(c, 'pai_observations'), 0)
})
test('F3. una base sin esquema o inaccesible devuelve error, nunca lanza', () => {
  const r = mk(null, { conn: () => { throw new Error('memoria no disponible') } }).refresh()
  assert.strictEqual(r.status, 'error')
})

// ---------- desactivado, privacidad, aislamiento ----------
test('D1. con Personal AI desactivado no se lee ni se escribe nada', () => {
  const c = fresh(); seedKnown(c); mk(c).refresh(); const before = changes(c)
  const a = mk(c, { enabled: () => false, conn: () => { throw new Error('no debe abrirse') } })
  assert.strictEqual(a.refresh().status, 'disabled'); assert.strictEqual(a.recompute().status, 'disabled'); assert.strictEqual(changes(c), before)
})
test('P1. ningún resultado contiene ids, títulos ni contenido de tareas; las descripciones tampoco nombran proyectos', () => {
  const c = fresh(); seedKnown(c); fill(c, W1, 6, 'SECRETO-1', 'alfa'); mk(c).refresh()
  const all = c.prepare('SELECT * FROM pai_observations').all()
  const txt = JSON.stringify(all)
  assert(!txt.includes('SECRETO')); assert(all.length > 0)
  for (const r of all) { assert(!/alfa|beta|gamma/.test(r.description)); assert.strictEqual(r.provenance, 'derived'); assert(!('title' in r)) }
  const p = JSON.parse(all[0].payload); assert.deepStrictEqual(p.source.tables, ['pai_task_events']); assert.strictEqual(p.source.exclusionsApplied, true)
})
test('P2. las observaciones derivadas NO llegan al Context Engine (getObservations las excluye por defecto)', () => {
  const c = fresh(); seedKnown(c); mk(c).refresh()
  const s = createPersonalService(c, () => NOW)
  s.createObservation({ metric: 'manual', description: 'x', sampleSize: 1, confidence: 1, periodStart: 1, periodEnd: 2 })
  assert.deepStrictEqual(s.getObservations().map((o) => o.metric), ['manual'])
  assert(s.getObservations({ includeDerived: true }).length > 1)
})
test('P3. el motor no crea hechos ni episodios', () => {
  const c = fresh(); seedKnown(c); mk(c).refresh()
  assert.strictEqual(count(c, 'pai_facts'), 0); assert.strictEqual(count(c, 'pai_episodes'), 0)
})
test('P4. el motor no usa red ni IA: ningún módulo de red importado', () => {
  for (const f of ['analytics/metrics.ts', 'analytics/engine.ts']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8')
    assert(!/from '(http|https|net|child_process)'|fetch\(|askClaude|anthropic/i.test(src), f)
  }
})

// ---------- preparación para fases posteriores ----------
test('R1. umbrales: 4 semanas con muestra suficiente y 30 eventos; ajustables', () => {
  const c = fresh(); for (const w of [W1, W2, W3]) fill(c, w, 10)
  const a = mk(c); const r = a.readiness()
  assert.strictEqual(r.sufficientWeeks, 3); assert.strictEqual(r.sufficient, false)
  fill(c, U(1, 0) - 7 * 86_400_000 * 0 + 0, 0)
  const loose = mk(c, { thresholds: { minWeeks: 3, minTotalEvents: 30 } }).readiness(); assert.strictEqual(loose.sufficient, true)
  fill(c, U(29 - 28 * 1, 0), 0) // (sin efecto)
  E(c, 'SECRETO-3', 'beta', 'priority_changed', 0 + U(1) - 7 * 86_400_000, { fp: 'low', tp: 'high' })
  for (let i = 0; i < 9; i++) E(c, 'SECRETO-3', 'beta', 'priority_changed', U(1) - 7 * 86_400_000 + 3_600_000 * (i + 1), { fp: 'med', tp: 'low' })
  assert.strictEqual(a.readiness().sufficientWeeks, 4); assert.strictEqual(a.readiness().sufficient, true)
})

// ---------- F3.1-B: tarea que cambia de proyecto (A=alfa → B=beta) ----------
// X (SECRETO-1) registró 6 eventos en alfa y luego pasó a beta; SECRETO-2 (alfa) y SECRETO-3 (beta) aportan datos legítimos.
const movedRefs = (folders = []) => refs.map((r) => (r.id === 'SECRETO-1' ? { ...r, project: 'beta', folders } : r))
function moved(c) {
  fill(c, W1, 6, 'SECRETO-1', 'alfa'); fill(c, W1, 6, 'SECRETO-2', 'alfa'); fill(c, W1, 6, 'SECRETO-3', 'beta')
  const a = mk(c, { tasks: () => movedRefs() }); a.refresh()
  return a
}
const proj = (c, p, metric = 'activity.temporal') => c.prepare("SELECT * FROM pai_observations WHERE scope_kind = 'project' AND scope_value = ? AND metric = ?").get(p, metric)
const emptied = (r) => r.validity === 'stale' && r.payload === '' && r.input_hash === '' && r.sample_size === 0 && r.confidence === 0 && r.description === X.SCRUBBED
const evOf = (c, task) => count(c, 'pai_task_events', `task_id = '${task}'`)

test('M1a. A→B y se excluye B: la fila de A (con eventos de X) queda stale y VACÍA; recompute la rehace solo con los eventos de otras tareas', () => {
  const c = fresh(); const a = moved(c)
  assert.strictEqual(proj(c, 'alfa').sample_size, 12); assert.strictEqual(proj(c, 'alfa').validity, 'active')
  X.addExclusion(c, { kind: 'project', value: 'beta' }, movedRefs(), () => NOW)
  assert.strictEqual(evOf(c, 'SECRETO-1'), 0); assert.strictEqual(evOf(c, 'SECRETO-3'), 0); assert(evOf(c, 'SECRETO-2') > 0)
  assert(emptied(proj(c, 'alfa'))); assert.strictEqual(proj(c, 'beta'), undefined) // la de B se borra
  assert(c.prepare("SELECT * FROM pai_observations WHERE scope_kind = 'global' AND provenance = 'derived'").all().every(emptied))
  const r = mk(c, { tasks: () => movedRefs() }).recompute(); assert.strictEqual(r.status, 'ok')
  const p = proj(c, 'alfa'); assert.strictEqual(p.validity, 'active'); assert.strictEqual(p.sample_size, 6) // solo SECRETO-2
  assert.strictEqual(p.confidence, M.confidenceOf(6, M.DEFAULT_THRESHOLDS))
  assert(p.input_hash !== ''); assert.strictEqual(JSON.parse(p.payload).temporal.events, 6)
  assert.strictEqual(proj(c, 'beta'), undefined)
})
test('M1b. A→B y se excluye A: se borran sus eventos y la fila de A; la de B (datos legítimos) no se toca', () => {
  const c = fresh(); moved(c)
  const beta = proj(c, 'beta')
  X.addExclusion(c, { kind: 'project', value: 'alfa' }, movedRefs(), () => NOW)
  assert.strictEqual(evOf(c, 'SECRETO-1'), 0); assert.strictEqual(evOf(c, 'SECRETO-2'), 0); assert(evOf(c, 'SECRETO-3') > 0)
  assert.strictEqual(proj(c, 'alfa'), undefined)
  const b = proj(c, 'beta'); assert.strictEqual(b.validity, 'active'); assert.strictEqual(b.sample_size, 6); assert.strictEqual(b.input_hash, beta.input_hash); assert.strictEqual(b.payload, beta.payload)
})
test('M1c. exclusión de la tarea tras el cambio: A se invalida y vacía; B conserva lo suyo; recompute rehace A sin X', () => {
  const c = fresh(); moved(c); const beta = proj(c, 'beta')
  X.addExclusion(c, { kind: 'task', value: 'SECRETO-1' }, movedRefs(), () => NOW)
  assert.strictEqual(evOf(c, 'SECRETO-1'), 0)
  assert(emptied(proj(c, 'alfa')))
  assert(emptied(proj(c, 'beta'))) // proyecto ACTUAL de X: se invalida por prudencia (sobreinvalidación segura) y recompute la rehace
  assert.strictEqual(beta.sample_size, 6)
  assert(c.prepare("SELECT * FROM pai_observations WHERE scope_kind = 'global' AND provenance = 'derived'").all().every(emptied))
  mk(c, { tasks: () => movedRefs() }).recompute()
  assert.strictEqual(proj(c, 'alfa').sample_size, 6); assert.strictEqual(proj(c, 'alfa').validity, 'active')
  assert.strictEqual(proj(c, 'beta').sample_size, 6); assert.strictEqual(proj(c, 'beta').validity, 'active') // rehecha con sus propios eventos
})
test('M1c2. la tarea ya eliminada de la lista (exclusión por id) también invalida el proyecto histórico', () => {
  const c = fresh(); moved(c)
  X.addExclusion(c, { kind: 'task', value: 'SECRETO-1' }, movedRefs().filter((r) => r.id !== 'SECRETO-1'), () => NOW)
  assert(emptied(proj(c, 'alfa')))
})
test('M1d. exclusión de carpeta tras el cambio (X sigue en la carpeta): se purga igual; si X ya salió de la carpeta NO es atribuible (límite documentado)', () => {
  const c = fresh(); moved(c)
  X.addExclusion(c, { kind: 'folder', value: X.normFolder(ROOTF) }, movedRefs([SUB]), () => NOW)
  assert.strictEqual(evOf(c, 'SECRETO-1'), 0); assert(emptied(proj(c, 'alfa'))); assert(emptied(proj(c, 'beta'))) // beta: proyecto actual de X, invalidación prudente
  const c2 = fresh(); moved(c2)
  X.addExclusion(c2, { kind: 'folder', value: X.normFolder(ROOTF) }, movedRefs([]), () => NOW) // la procedencia no es verificable: no se inventa
  assert.strictEqual(evOf(c2, 'SECRETO-1'), 6); assert.strictEqual(proj(c2, 'alfa').validity, 'active')
})
test('M1e. globales y por proyecto: ninguna fila vigente conserva payload/hash/muestra de lo excluido, y las metadatos que sobreviven son solo los documentados', () => {
  const c = fresh(); moved(c); const before = c.prepare("SELECT * FROM pai_observations WHERE scope_kind = 'project' AND scope_value = 'alfa'").all()
  X.addExclusion(c, { kind: 'project', value: 'beta' }, movedRefs(), () => NOW)
  const after = c.prepare("SELECT * FROM pai_observations WHERE scope_kind = 'project' AND scope_value = 'alfa'").all()
  assert.strictEqual(after.length, before.length)
  for (const r of after) {
    const o = before.find((x) => x.id === r.id)
    for (const k of ['metric', 'identity', 'period_start', 'period_end', 'scope_kind', 'scope_value', 'created_at', 'algo_version', 'provenance']) assert.strictEqual(r[k], o[k], k)
    assert(emptied(r))
  }
  assert(c.prepare("SELECT * FROM pai_observations WHERE validity = 'active' AND provenance = 'derived'").all().every((r) => !r.payload.includes('"events":18')))
})
test('M1f. con Personal AI desactivado al excluir: la purga no depende del motor y deja las filas vacías sin recompute', () => {
  const c = fresh(); moved(c)
  const off = mk(c, { enabled: () => false, tasks: () => movedRefs() })
  X.addExclusion(c, { kind: 'project', value: 'beta' }, movedRefs(), () => NOW)
  assert(emptied(proj(c, 'alfa'))); assert.strictEqual(off.recompute().status, 'disabled'); assert(emptied(proj(c, 'alfa')))
  assert.strictEqual(mk(c, { tasks: () => movedRefs() }).recompute().status, 'ok') // al reactivarlo se rehace
  assert.strictEqual(proj(c, 'alfa').sample_size, 6)
})
test('M1g. si el recálculo posterior falla, ninguna observación vigente retiene datos excluidos; un recálculo posterior lo completa', () => {
  const c = fresh(); moved(c)
  X.addExclusion(c, { kind: 'task', value: 'SECRETO-1' }, movedRefs(), () => NOW)
  const bad = mk(c, { tasks: () => { throw new Error('sin tareas') } }).recompute()
  assert.strictEqual(bad.status, 'error')
  assert(emptied(proj(c, 'alfa')))
  assert.strictEqual(count(c, 'pai_observations', "validity = 'active' AND scope_kind = 'global'"), 0)
  assert.strictEqual(mk(c, { tasks: () => movedRefs() }).recompute().status, 'ok'); assert.strictEqual(proj(c, 'alfa').sample_size, 6)
})
test('M1h. fallo a mitad de la purga: la transacción se revierte entera (sin exclusión, sin borrar eventos, observaciones intactas) y el reintento funciona', () => {
  const c = fresh(); moved(c)
  const snap = () => JSON.stringify([c.prepare('SELECT * FROM pai_observations ORDER BY id').all(), c.prepare('SELECT COUNT(*) n FROM pai_task_events').get(), count(c, 'pai_exclusions')])
  const before = snap()
  const proxy = { exec: (q) => c.exec(q), prepare: (q) => { const st = c.prepare(q); if (/^UPDATE pai_observations SET/.test(q)) return { run: () => { throw new Error('disco lleno') }, all: st.all.bind(st), get: st.get.bind(st) }; return st } }
  assert.throws(() => X.addExclusion(proxy, { kind: 'task', value: 'SECRETO-1' }, movedRefs(), () => NOW), /disco lleno/)
  assert.strictEqual(snap(), before)
  X.addExclusion(c, { kind: 'task', value: 'SECRETO-1' }, movedRefs(), () => NOW) // reintento
  assert.strictEqual(evOf(c, 'SECRETO-1'), 0); assert(emptied(proj(c, 'alfa')))
})

// ---------- shutoki.db intacto ----------
test('S1. shutoki.db no cambió', () => assert.strictEqual(sha(shutoki), shutokiHash))

for (const [name, ok, msg] of results) console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${ok ? '' : '\n      ' + msg}`)
const bad = results.filter((r) => !r[1]).length
console.log(`\n${results.length - bad}/${results.length} correctas`)
try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* conexiones WAL abiertas en Windows: queda en %TEMP% */ }
process.exit(bad ? 1 : 0)
