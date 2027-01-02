// Pruebas de F3.2 · entrega 1 (conversaciones personales en memoria.db). Sin Electron y sobre bases temporales:
// `node tools/test-personal-convs.js`. No toca datos reales ni `shutoki.db`.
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
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-convs-'))
const { migrate, schemaVersion, LATEST_SCHEMA, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const { createPersonalService } = require(path.join(root, 'service.ts'))
const { snapshot, restoreBackup } = require(path.join(root, 'backup.ts'))
const { createConversationStore, DEFAULT_TITLE } = require(path.join(root, 'conversations/store.ts'))

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
const shutoki = path.join(out, 'shutoki.db')
fs.writeFileSync(shutoki, 'no-tocar')
const shutokiHash = sha(shutoki)
let n = 0
const open = (upTo) => {
  const f = path.join(out, `m${++n}.db`)
  const c = new DatabaseSync(f)
  c.exec('PRAGMA journal_mode = WAL')
  c.exec(BASE)
  migrate(c, upTo ? MIGRATIONS.filter((m) => m.version <= upTo) : MIGRATIONS)
  return { c, f }
}
let clock = 1_000_000
let ids = 0
const mk = (c) => createConversationStore(c, () => ++clock, () => `conv-${++ids}`)
const addProject = (c, p = '/tmp/a') => Number(c.prepare("INSERT INTO pai_projects (name, path, access, created_at, updated_at) VALUES ('p', ?, 'read', 1, 1)").run(p + Math.random()).lastInsertRowid)
const count = (c, t) => c.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n
const results = []
const test = (name, fn) => { try { fn(); results.push([name, true]) } catch (e) { results.push([name, false, String(e.stack).split('\n').slice(0, 3).join(' | ')]) } }

test('1. la migración v4 es aditiva: v3 → v4 conserva lo existente y las tablas nuevas existen', () => {
  const { c } = open(3)
  const svc = createPersonalService(c, () => 5)
  svc.createFact({ category: 'profile', key: 'idioma', value: 'español', sourceType: 'user' })
  assert.strictEqual(schemaVersion(c), 3)
  assert.strictEqual(migrate(c), LATEST_SCHEMA)
  assert(LATEST_SCHEMA >= 4)
  assert.strictEqual(count(c, 'pai_facts'), 1)
  for (const t of ['pai_projects', 'pai_conversations', 'pai_conv_projects', 'pai_conv_messages', 'pai_conv_events']) assert.strictEqual(count(c, t), 0, t)
  assert.strictEqual(migrate(c), LATEST_SCHEMA) // reintento idempotente
})

test('2. crear: valores por defecto y normalización', () => {
  const { c } = open()
  const s = mk(c)
  const a = s.create()
  assert.strictEqual(a.title, DEFAULT_TITLE); assert.strictEqual(a.autonomy, 'analysis'); assert.strictEqual(a.state, 'active')
  assert.strictEqual(a.messageCount, 0); assert.deepStrictEqual(a.projects, [])
  const b = s.create({ title: '  Revisar   el   plan  ', goal: 'x', autonomy: 'proposal' })
  assert.strictEqual(b.title, 'Revisar el plan'); assert.strictEqual(b.autonomy, 'proposal')
  assert.strictEqual(s.create({ title: '   ' }).title, DEFAULT_TITLE)
})

test('3. validación: autonomía, longitudes, tipos y estado', () => {
  const { c } = open()
  const s = mk(c)
  assert.throws(() => s.create({ autonomy: 'root' }), /autonomía/)
  assert.throws(() => s.create({ title: 'x'.repeat(121) }), /largo/)
  assert.throws(() => s.create({ title: 5 }), /válido/)
  const a = s.create()
  assert.throws(() => s.update(a.id, { state: 'borrada' }), /estado/)
  assert.throws(() => s.update('nope', { title: 'x' }), /no existe/)
  assert.strictEqual(count(c, 'pai_conversations'), 1)
})

test('4. proyectos: deben existir, sin repetidos, acceso válido; update los reemplaza', () => {
  const { c } = open()
  const s = mk(c)
  const p1 = addProject(c), p2 = addProject(c)
  assert.throws(() => s.create({ projects: [{ projectId: 999, access: 'read' }] }), /registrado/)
  assert.throws(() => s.create({ projects: [{ projectId: p1, access: 'none' }] }), /no es válido/)
  assert.throws(() => s.create({ projects: [{ projectId: p1, access: 'admin' }] }), /no es válido/)
  assert.throws(() => s.create({ projects: 'x' }), /no son válidos/)
  assert.strictEqual(count(c, 'pai_conversations'), 0) // la creación fallida no deja nada
  const a = s.create({ projects: [{ projectId: p1, access: 'read' }, { projectId: p1, access: 'write' }] })
  assert.deepStrictEqual(a.projects, [{ projectId: p1, access: 'write' }])
  const u = s.update(a.id, { projects: [{ projectId: p2, access: 'read' }] })
  assert.deepStrictEqual(u.projects, [{ projectId: p2, access: 'read' }])
  assert.deepStrictEqual(s.update(a.id, { title: 'otro' }).projects, [{ projectId: p2, access: 'read' }]) // sin projects no se tocan
})

test('5. historial independiente: una conversación no ve los mensajes de otra', () => {
  const { c } = open()
  const s = mk(c)
  const a = s.create(), b = s.create()
  s.addMessage(a.id, 'user', 'mensaje-A')
  s.addMessage(b.id, 'user', 'mensaje-B')
  s.addMessage(b.id, 'assistant', 'respuesta-B')
  assert.deepStrictEqual(s.messages(a.id).map((m) => m.text), ['mensaje-A'])
  assert.deepStrictEqual(s.messages(b.id).map((m) => m.text), ['mensaje-B', 'respuesta-B'])
  assert.strictEqual(s.get(b.id).messageCount, 2)
})

test('6. mensajes: validación, orden, paginación y actividad', () => {
  const { c } = open()
  const s = mk(c)
  const a = s.create(), b = s.create()
  assert(s.list()[0].id === b.id) // la última creada primero
  for (let i = 1; i <= 5; i++) s.addMessage(a.id, 'user', `m${i}`)
  assert(s.list()[0].id === a.id) // la actividad la sube
  assert.throws(() => s.addMessage(a.id, 'user', '   '), /vacío/)
  assert.throws(() => s.addMessage(a.id, 'robot', 'x'), /rol/)
  assert.throws(() => s.addMessage(a.id, 'user', 'x'.repeat(100_001)), /largo/)
  assert.throws(() => s.addMessage('nope', 'user', 'x'), /no existe/)
  const all = s.messages(a.id)
  assert.deepStrictEqual(all.map((m) => m.text), ['m1', 'm2', 'm3', 'm4', 'm5'])
  assert.deepStrictEqual(s.messages(a.id, { limit: 2 }).map((m) => m.text), ['m4', 'm5'])
  assert.deepStrictEqual(s.messages(a.id, { limit: 2, beforeId: all[3].id }).map((m) => m.text), ['m2', 'm3'])
})

test('7. lista: filtro por estado y búsqueda literal (% y _ no son comodines)', () => {
  const { c } = open()
  const s = mk(c)
  const a = s.create({ title: 'Plan de pagos' }), b = s.create({ title: 'Revisión 100%', goal: 'facturas' }), d = s.create({ title: 'Otra' })
  s.update(d.id, { state: 'archived' })
  assert.deepStrictEqual(s.list({ state: 'active' }).map((x) => x.id).sort(), [a.id, b.id].sort())
  assert.deepStrictEqual(s.list({ state: 'archived' }).map((x) => x.id), [d.id])
  assert.deepStrictEqual(s.list({ search: 'pagos' }).map((x) => x.id), [a.id])
  assert.deepStrictEqual(s.list({ search: 'FACTURAS' }).map((x) => x.id), [b.id])
  assert.deepStrictEqual(s.list({ search: '%' }).map((x) => x.id), [b.id]) // solo el título con «%» literal
  assert.deepStrictEqual(s.list({ search: '_' }).map((x) => x.id), [])
  assert.throws(() => s.list({ state: 'x' }), /estado/)
})

test('8. eventos: redactados, acotados, sin tipos arbitrarios', () => {
  const { c } = open()
  const s = mk(c)
  const a = s.create()
  const e = s.logEvent(a.id, 'conv.sent', 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789 y más')
  assert(!e.detail.includes('ghp_abcdefghij'), e.detail)
  assert(s.logEvent(a.id, 'conv.sent', 'x'.repeat(4000)).detail.length <= 300)
  assert.throws(() => s.logEvent(a.id, 'Mal Tipo!', 'x'), /evento/)
  assert.throws(() => s.logEvent('nope', 'conv.sent', 'x'), /no existe/)
  assert.strictEqual(s.events(a.id).length, 2)
})

test('9. borrar: elimina todo lo suyo y nada de las demás', () => {
  const { c } = open()
  const s = mk(c)
  const p = addProject(c)
  const a = s.create({ projects: [{ projectId: p, access: 'read' }] }), b = s.create({ projects: [{ projectId: p, access: 'read' }] })
  for (const x of [a, b]) { s.addMessage(x.id, 'user', 'hola'); s.logEvent(x.id, 'conv.sent', 'x') }
  s.remove(a.id)
  assert.strictEqual(s.get(a.id), null)
  for (const t of ['pai_conv_messages', 'pai_conv_events', 'pai_conv_projects']) assert.strictEqual(c.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE conv_id = ?`).get(a.id).n, 0, t)
  assert.strictEqual(s.messages(b.id).length, 1); assert.strictEqual(s.events(b.id).length, 1); assert.strictEqual(s.get(b.id).projects.length, 1)
  assert.strictEqual(count(c, 'pai_projects'), 1) // el registro global de proyectos no se borra con la conversación
  assert.throws(() => s.remove(a.id), /no existe/)
})

test('10. sesión del proveedor: se guarda por conversación', () => {
  const { c } = open()
  const s = mk(c)
  const a = s.create(), b = s.create()
  assert.strictEqual(s.getSession(a.id), '')
  s.setSession(a.id, 'sess-1')
  assert.strictEqual(s.getSession(a.id), 'sess-1'); assert.strictEqual(s.getSession(b.id), '')
})

test('11. persiste al reabrir la base', () => {
  const { c, f } = open()
  const a = mk(c).create({ title: 'Persistente' })
  mk(c).addMessage(a.id, 'user', 'sigo aquí')
  c.close()
  const c2 = new DatabaseSync(f)
  const s2 = mk(c2)
  assert.strictEqual(s2.get(a.id).title, 'Persistente')
  assert.deepStrictEqual(s2.messages(a.id).map((m) => m.text), ['sigo aquí'])
  c2.close()
})

test('12. las copias de seguridad incluyen las conversaciones y se restauran', () => {
  const { c } = open()
  const dir = path.join(out, 'bk'); fs.mkdirSync(dir, { recursive: true })
  const s = mk(c)
  const a = s.create({ title: 'En la copia' }); s.addMessage(a.id, 'user', 'dentro')
  const name = snapshot(c, dir)
  const b = s.create({ title: 'Posterior' }); s.addMessage(b.id, 'user', 'después')
  restoreBackup(c, dir, typeof name === 'string' ? name : name.name)
  assert.deepStrictEqual(s.list().map((x) => x.title), ['En la copia'])
  assert.strictEqual(s.messages(a.id).length, 1)
})

test('13. el resto de tablas pai_* no cambia al usar conversaciones', () => {
  const { c } = open()
  const dump = () => ['pai_facts', 'pai_fact_history', 'pai_episodes', 'pai_observations', 'pai_task_events', 'pai_exclusions', 'pai_exclusion_log', 'pai_meta']
    .map((t) => JSON.stringify(c.prepare(`SELECT * FROM ${t}`).all())).join('|')
  const before = dump()
  const s = mk(c)
  const a = s.create({ title: 't' }); s.addMessage(a.id, 'user', 'x'); s.logEvent(a.id, 'conv.sent', 'x'); s.update(a.id, { state: 'archived' }); s.remove(a.id)
  assert.strictEqual(dump(), before)
})

test('S1. shutoki.db no cambió', () => assert.strictEqual(sha(shutoki), shutokiHash))

for (const [name, ok, msg] of results) console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${ok ? '' : '\n      ' + msg}`)
const bad = results.filter((r) => !r[1]).length
console.log(`\n${results.length - bad}/${results.length} correctas`)
try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* conexiones WAL abiertas en Windows: queda en %TEMP% */ }
process.exit(bad ? 1 : 0)
