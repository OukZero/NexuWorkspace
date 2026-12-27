// Pruebas de la memoria personal (Fase 1). Ejecuta los módulos sin dependencia de Electron
// sobre bases SQLite temporales. No toca datos reales: `node tools/test-personal.js`
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const assert = require('assert')
const { DatabaseSync } = require('node:sqlite')

// Node ejecuta TypeScript directamente (type stripping); solo hace falta resolver los imports sin extensión.
require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const root = path.join(__dirname, '..', 'src', 'main', 'features')
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-test-'))
const { migrate, schemaVersion, LATEST_SCHEMA } = require(path.join(root, 'personal/schema.ts'))
const { createPersonalService } = require(path.join(root, 'personal/service.ts'))
const { backupNow, listBackups, restoreBackup, KEEP } = require(path.join(root, 'personal/backup.ts'))

const OLD_SCHEMA = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const open = (f) => { const c = new DatabaseSync(f); c.exec('PRAGMA journal_mode = WAL'); return c }
const results = []
const test = (name, fn) => { try { fn(); results.push([name, true]) } catch (e) { results.push([name, false, e.message]) } }
const throws = (fn, re) => assert.throws(fn, re)

// «shutoki.db» de mentira: se comprueba que nada lo toca
const shutoki = path.join(out, 'shutoki.db')
fs.writeFileSync(shutoki, 'no-tocar')
const shutokiHash = hash(shutoki)

const dbFile = path.join(out, 'memoria.db')
let conn = open(dbFile)
conn.exec(OLD_SCHEMA)
conn.prepare("INSERT INTO files VALUES ('a.md','h','docs',1)").run()
conn.prepare("INSERT INTO chunks (path,source,ord,text,vec) VALUES ('a.md','docs',0,'texto antiguo',?)").run(Buffer.from([1, 2, 3, 4]))
conn.prepare("INSERT INTO feedback VALUES ('a.md',1,5)").run()
let t = 1_000_000
const mk = (c) => createPersonalService(c, () => ++t)

test('1. crea las tablas en una base existente sin tocar las anteriores', () => {
  assert.strictEqual(schemaVersion(conn), 0)
  assert.strictEqual(migrate(conn), LATEST_SCHEMA)
  const names = conn.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
  for (const n of ['pai_facts', 'pai_episodes', 'pai_observations', 'pai_fact_history', 'pai_meta', 'files', 'chunks', 'kv', 'feedback']) assert(names.includes(n), n)
})
test('1b. migrar de nuevo es idempotente', () => {
  assert.strictEqual(migrate(conn), LATEST_SCHEMA)
  assert.strictEqual(migrate(conn), LATEST_SCHEMA)
  assert.strictEqual(schemaVersion(conn), LATEST_SCHEMA)
})
test('11. los datos anteriores de la memoria siguen intactos', () => {
  assert.strictEqual(conn.prepare('SELECT text FROM chunks').get().text, 'texto antiguo')
  assert.strictEqual(conn.prepare('SELECT vote FROM feedback').get().vote, 1)
})

let s = mk(conn)
test('3. crea y consulta facts (usuario → confirmado; inferencia → propuesto)', () => {
  const a = s.createFact({ category: 'profile', key: 'Lenguaje  favorito', value: 'TypeScript', sourceType: 'user' })
  assert(a.created && a.fact.status === 'confirmed' && a.fact.key === 'lenguaje favorito' && a.fact.confidence === 1)
  const b = s.createFact({ category: 'procedural', key: 'tests', value: 'Prefiere pruebas e2e', sourceType: 'inference' })
  assert(b.fact.status === 'proposed' && b.fact.confidence === 0.4)
  assert.strictEqual(s.getFacts().length, 2)
  assert.strictEqual(s.getFacts({ category: 'procedural' }).length, 1)
  assert.strictEqual(s.getFacts({ status: 'proposed' })[0].key, 'tests')
})
test('3b. una inferencia nunca entra confirmada, ni con otra confianza', () => {
  for (const src of ['conversation', 'inference', 'statistic']) {
    const r = s.createFact({ category: 'profile', key: 'x-' + src, value: 'v', confidence: 1, sourceType: src })
    assert.strictEqual(r.fact.status, 'proposed')
  }
})
test('4. confirma un recuerdo propuesto y deja procedencia', () => {
  const p = s.getFacts({ status: 'proposed' }).find((f) => f.key === 'tests')
  const c = s.confirmFact(p.id)
  assert(c.status === 'confirmed' && c.confidence === 1 && c.sourceType === 'inference') // el origen se conserva
  const h = s.getProvenance(p.id).history.map((x) => x.action)
  assert.deepStrictEqual(h, ['create', 'confirm'])
  throws(() => s.confirmFact(99999), /No existe/)
})
test('5. corrige un recuerdo (queda el valor anterior en el historial)', () => {
  const f = s.getFacts({ category: 'procedural' })[0]
  const u = s.updateFact(f.id, { value: 'Prefiere pruebas unitarias y e2e' })
  assert(u.value.includes('unitarias') && u.sourceType === 'user')
  const last = s.getProvenance(f.id).history.pop()
  assert(last.action === 'update' && last.oldValue === 'Prefiere pruebas e2e')
  throws(() => s.updateFact(f.id, { confidence: 2 }), /entre 0 y 1/)
})
test('9. duplicados: mismo valor no duplica; distinto sobre confirmado no sobrescribe', () => {
  const dup = s.createFact({ category: 'profile', key: 'lenguaje favorito', value: 'TypeScript', sourceType: 'inference' })
  assert(dup.duplicate && !dup.created)
  const cf = s.createFact({ category: 'profile', key: 'lenguaje favorito', value: 'Rust', sourceType: 'inference' })
  assert(cf.conflict && cf.fact.value === 'TypeScript')
  assert.strictEqual(s.getFacts({ category: 'profile' }).filter((f) => f.key === 'lenguaje favorito').length, 1)
})
test('9b. una propuesta se refresca; si el usuario repite el valor, se confirma', () => {
  s.createFact({ category: 'profile', key: 'editor', value: 'Vim', sourceType: 'inference' })
  const r = s.createFact({ category: 'profile', key: 'editor', value: 'VS Code', sourceType: 'conversation' })
  assert(!r.created && !r.conflict && r.fact.value === 'VS Code' && r.fact.status === 'proposed')
  const u = s.createFact({ category: 'profile', key: 'editor', value: 'VS Code', sourceType: 'user' })
  assert(u.duplicate && u.fact.status === 'confirmed')
})
test('6. invalida, reemplaza y elimina', () => {
  const f = s.createFact({ category: 'profile', key: 'zona', value: 'UTC-3', sourceType: 'user' }).fact
  const o = s.invalidateFact(f.id)
  assert.strictEqual(o.status, 'outdated')
  assert.strictEqual(s.getFacts().some((x) => x.id === f.id), false) // no aparece entre los vigentes
  assert.strictEqual(s.getFacts({ includeInactive: true }).some((x) => x.id === f.id), true)
  // al estar obsoleto ya no bloquea la clave
  const g = s.createFact({ category: 'profile', key: 'zona', value: 'UTC-4', sourceType: 'user' }).fact
  const n = s.replaceFact(g.id, { category: 'profile', key: 'zona', value: 'UTC-5', sourceType: 'user' })
  assert.strictEqual(s.getProvenance(g.id).fact.status, 'superseded')
  assert.strictEqual(s.getProvenance(g.id).fact.supersededBy, n.id)
  assert.strictEqual(s.getProvenance(n.id).history.pop().action, 'replace')
  throws(() => s.invalidateFact(g.id), /reemplazado/)
  assert.strictEqual(s.deleteFact(n.id), true)
  throws(() => s.getProvenance(n.id), /No existe/)
  assert.strictEqual(s.getProvenance(g.id).fact.supersededBy, null)
  assert.strictEqual(conn.prepare('SELECT COUNT(*) AS n FROM pai_fact_history WHERE fact_id = ?').get(n.id).n, 0)
})
test('6b. replace con choque de clave revierte todo', () => {
  const a = s.createFact({ category: 'profile', key: 'r-a', value: '1', sourceType: 'user' }).fact
  s.createFact({ category: 'profile', key: 'r-b', value: '2', sourceType: 'user' })
  throws(() => s.replaceFact(a.id, { category: 'profile', key: 'r-b', value: '3', sourceType: 'user' }), /vigente/)
  assert.strictEqual(s.getProvenance(a.id).fact.status, 'confirmed')
})
test('7. episodios (y no se duplican por origen)', () => {
  const e = s.createEpisode({ type: 'decision', title: 'Elegir SQLite', summary: 'Se mantiene SQLite', sourceType: 'user', sourceId: 'tarea-1', occurredAt: 500 })
  const again = s.createEpisode({ type: 'decision', title: 'otro título', summary: 'x', sourceType: 'user', sourceId: 'tarea-1' })
  assert.strictEqual(again.id, e.id)
  s.createEpisode({ type: 'milestone', title: 'Fase 1', summary: 'ok', sourceType: 'conversation', occurredAt: 900 })
  assert.deepStrictEqual(s.getEpisodes().map((x) => x.title), ['Fase 1', 'Elegir SQLite'])
  assert.strictEqual(s.getEpisodes({ type: 'decision' }).length, 1)
  assert.strictEqual(s.getEpisodes({ since: 800 }).length, 1)
  throws(() => s.createEpisode({ type: 'otro', title: 't', summary: 's', sourceType: 'user' }), /tipo/)
})
test('8. observaciones', () => {
  const o = s.createObservation({ metric: 'horas_foco', description: 'Media de foco', sampleSize: 12, confidence: 0.7, periodStart: 1, periodEnd: 9 })
  assert(o.id > 0 && o.sampleSize === 12)
  assert.strictEqual(s.getObservations({ metric: 'horas_foco' }).length, 1)
  throws(() => s.createObservation({ metric: 'm', description: 'd', sampleSize: -1, confidence: 0.5, periodStart: 1, periodEnd: 2 }), /muestra/)
  throws(() => s.createObservation({ metric: 'm', description: 'd', sampleSize: 1, confidence: 0.5, periodStart: 5, periodEnd: 2 }), /periodo/)
})
test('privacidad: rechaza secretos y valida entradas', () => {
  throws(() => s.createFact({ category: 'profile', key: 'k', value: 'password: abcdef123', sourceType: 'user' }), /secreto/)
  throws(() => s.createFact({ category: 'profile', key: 'k', value: 'AKIAABCDEFGHIJKLMNOP', sourceType: 'user' }), /secreto/)
  throws(() => s.createFact({ category: 'otra', key: 'k', value: 'v', sourceType: 'user' }), /categoría/)
  throws(() => s.createFact({ category: 'profile', key: 'k', value: 'v', sourceType: 'robot' }), /origen/)
  throws(() => s.createFact({ category: 'profile', key: ' ', value: 'v', sourceType: 'user' }), /vacío/)
  throws(() => s.createFact({ category: 'profile', key: 'k', value: 'x'.repeat(2001), sourceType: 'user' }), /largo/)
})
test('2. reapertura sin pérdida de datos', () => {
  const before = s.getFacts({ includeInactive: true }).length
  conn.close()
  conn = open(dbFile)
  assert.strictEqual(migrate(conn), LATEST_SCHEMA)
  s = mk(conn)
  assert.strictEqual(s.getFacts({ includeInactive: true }).length, before)
  assert.strictEqual(s.getEpisodes().length, 2)
  assert.strictEqual(conn.prepare('SELECT text FROM chunks').get().text, 'texto antiguo')
})

const bdir = path.join(out, 'backups')
test('10a. copia de seguridad: consistente, una por día y con rotación', () => {
  const b = backupNow(conn, bdir, new Date(2026, 0, 1))
  assert(b && b.bytes > 0)
  assert.strictEqual(backupNow(conn, bdir, new Date(2026, 0, 1)), null) // no se repite
  for (let d = 2; d <= 12; d++) backupNow(conn, bdir, new Date(2026, 0, d))
  const list = listBackups(bdir)
  assert.strictEqual(list.length, KEEP)
  assert.strictEqual(list[0].name, 'memoria-2026-01-12.db')
  assert(!fs.readdirSync(bdir).some((n) => n.endsWith('.tmp')))
  // la copia se puede abrir y contiene los datos
  const c = new DatabaseSync(path.join(bdir, list[0].name), { readOnly: true })
  assert(c.prepare('SELECT COUNT(*) AS n FROM pai_facts').get().n > 0)
  c.close()
})
test('10b. restaura una copia y deja instantánea de lo actual', () => {
  const name = listBackups(bdir)[0].name
  const factsAtBackup = s.getFacts({ includeInactive: true }).length
  // cambios posteriores a la copia
  s.createFact({ category: 'profile', key: 'posterior', value: 'v', sourceType: 'user' })
  conn.prepare("INSERT INTO files VALUES ('b.md','h','docs',2)").run()
  assert.strictEqual(s.getFacts({ includeInactive: true }).length, factsAtBackup + 1)
  restoreBackup(conn, bdir, name)
  assert.strictEqual(s.getFacts({ includeInactive: true }).length, factsAtBackup)
  assert.strictEqual(conn.prepare('SELECT COUNT(*) AS n FROM files').get().n, 1)
  assert.strictEqual(conn.prepare('SELECT text FROM chunks').get().text, 'texto antiguo')
  assert(fs.readdirSync(bdir).some((n) => /^memoria-instantanea-\d+\.db$/.test(n)))
  throws(() => restoreBackup(conn, bdir, '../memoria.db'), /no válido/)
  throws(() => restoreBackup(conn, bdir, 'memoria-2020-01-01.db'), /no existe/)
})
test('10c. una copia dañada no se restaura y no cambia nada', () => {
  fs.writeFileSync(path.join(bdir, 'memoria-2025-12-31.db'), Buffer.from('basura que no es sqlite'.repeat(50)))
  const n = s.getFacts({ includeInactive: true }).length
  assert.throws(() => restoreBackup(conn, bdir, 'memoria-2025-12-31.db'))
  assert.strictEqual(s.getFacts({ includeInactive: true }).length, n)
})
test('10d. restaurar una copia anterior a la fase 1 conserva lo personal', () => {
  const old = path.join(out, 'viejo.db')
  const c = open(old)
  c.exec(OLD_SCHEMA)
  c.prepare("INSERT INTO files VALUES ('viejo.md','h','docs',1)").run()
  c.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  c.close()
  fs.copyFileSync(old, path.join(bdir, 'memoria-2025-12-30.db'))
  const n = s.getFacts({ includeInactive: true }).length
  restoreBackup(conn, bdir, 'memoria-2025-12-30.db')
  assert.strictEqual(conn.prepare('SELECT path FROM files').get().path, 'viejo.md')
  assert.strictEqual(s.getFacts({ includeInactive: true }).length, n)
})
// ───────── correcciones de la auditoría ─────────
const { ensureSchema, versionState, needsMigration, peekVersion, MIGRATIONS } = require(path.join(root, 'personal/schema.ts'))
const { snapshot, listSnapshots } = require(path.join(root, 'personal/backup.ts'))
const { redact } = require(path.join(root, 'memory/redact.ts'))
let n = 0
/** Base nueva (esquema anterior + fase 1) con su servicio y su carpeta de copias, para no mezclar casos. */
const fresh = () => {
  const dir = path.join(out, 'caso-' + ++n)
  fs.mkdirSync(dir)
  const c = open(path.join(dir, 'memoria.db'))
  c.exec(OLD_SCHEMA)
  migrate(c)
  return { c, dir, bk: path.join(dir, 'backups'), svc: createPersonalService(c, () => ++t) }
}
const dbs = (d) => fs.readdirSync(d).filter((x) => /.db$/.test(x)).length // sin los -wal/-shm que crea abrir una copia
const filesN = (c) => c.prepare('SELECT COUNT(*) AS n FROM files').get().n
const histN = (c) => c.prepare('SELECT COUNT(*) AS n FROM pai_fact_history').get().n
const readOnlyCopy = (file, version, withFacts = true) => {
  const c = open(file)
  c.exec(OLD_SCHEMA)
  if (withFacts) c.exec('CREATE TABLE pai_facts (id INTEGER PRIMARY KEY)')
  c.exec('CREATE TABLE pai_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  c.prepare("INSERT INTO pai_meta VALUES ('schema_version', ?)").run(String(version))
  c.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  c.close()
}

test('13. restaurar la copia más antigua no la borra antes de usarla', () => {
  const { c, bk } = fresh()
  const base = 1_700_000_000_000
  for (let i = 1; i <= 5; i++) { c.prepare('INSERT INTO files VALUES (?,?,?,?)').run('f' + i, 'h', 'docs', i); snapshot(c, bk, base + i) }
  assert.strictEqual(listSnapshots(bk).length, 5)
  const oldest = 'memoria-instantanea-' + (base + 1) + '.db'
  restoreBackup(c, bk, oldest) // la instantánea que crea la restauración haría rotar la más antigua
  assert(fs.existsSync(path.join(bk, oldest)), 'la copia restaurada sigue existiendo')
  assert.strictEqual(filesN(c), 1) // y se restauró de verdad (no un archivo vacío creado por ATTACH)
  assert.strictEqual(c.prepare('SELECT path FROM files').get().path, 'f1')
  c.close()
})

test('14. una versión futura se rechaza sin tocar nada', () => {
  assert.strictEqual(versionState(0), 'older'); assert.strictEqual(versionState(LATEST_SCHEMA), 'current'); assert.strictEqual(versionState(LATEST_SCHEMA + 1), 'newer')
  const { c, bk, svc: sv } = fresh()
  sv.createFact({ category: 'profile', key: 'a', value: 'b', sourceType: 'user' })
  fs.mkdirSync(bk)
  readOnlyCopy(path.join(bk, 'memoria-2025-11-01.db'), 99)
  const before = [filesN(c), histN(c), dbs(bk)]
  throws(() => restoreBackup(c, bk, 'memoria-2025-11-01.db'), /más nueva/)
  assert.deepStrictEqual([filesN(c), histN(c), dbs(bk)], before) // ni datos ni instantánea nueva
  assert.strictEqual(peekVersion(c), LATEST_SCHEMA)
  // al arrancar el servicio sobre una base ya de versión futura: error y sin copia previa ni migración
  c.prepare("UPDATE pai_meta SET value = '99' WHERE key = 'schema_version'").run()
  let called = false
  throws(() => ensureSchema(c, () => { called = true }), /más nueva/)
  assert(!called && peekVersion(c) === 99)
  assert(!needsMigration(c))
  c.close()
})

test('15. si falla una migración durante la restauración no queda nada a medias', () => {
  const { c, bk } = fresh()
  c.prepare("INSERT INTO files VALUES ('a','h','docs',1)").run()
  backupNow(c, bk, new Date(2026, 0, 5))
  c.prepare("INSERT INTO files VALUES ('b','h','docs',2)").run()
  const mala = [...MIGRATIONS, { version: LATEST_SCHEMA + 1, sql: 'CREATE TABLE pai_x (a); INSERT INTO tabla_que_no_existe VALUES (1)' }]
  let finished = 0
  throws(() => restoreBackup(c, bk, 'memoria-2026-01-05.db', { migrations: mala, onFinish: () => finished++ }), /tabla_que_no_existe/)
  assert.strictEqual(finished, 1) // la caché se invalida también al fallar
  assert.strictEqual(filesN(c), 2) // se revirtió el volcado
  assert.strictEqual(peekVersion(c), LATEST_SCHEMA)
  assert(!c.prepare("SELECT 1 FROM sqlite_master WHERE name = 'pai_x'").get())
  assert.strictEqual(c.prepare('PRAGMA database_list').all().length, 1) // la copia quedó desconectada
  c.exec('BEGIN'); c.exec('ROLLBACK') // y no hay transacción abierta
  c.close()
})

test('16. una inferencia no puede reemplazar un recuerdo confirmado', () => {
  const { c, svc: sv } = fresh()
  const f = sv.createFact({ category: 'profile', key: 'editor', value: 'VS Code', sourceType: 'user' }).fact
  const h = histN(c)
  throws(() => sv.replaceFact(f.id, { category: 'profile', key: 'editor', value: 'Vim', sourceType: 'inference' }), /usuario/)
  assert.strictEqual(histN(c), h)
  assert.deepStrictEqual(sv.getFacts().map((x) => [x.value, x.status]), [['VS Code', 'confirmed']])
  // el usuario sí: el historial lo atribuye a él
  const nuevo = sv.replaceFact(f.id, { category: 'profile', key: 'editor', value: 'Vim', sourceType: 'user' })
  assert(nuevo.status === 'confirmed' && nuevo.sourceType === 'user')
  const actores = c.prepare("SELECT action, source_type FROM pai_fact_history WHERE action IN ('superseded','replace')").all().map((r) => r.action + ':' + r.source_type)
  assert.deepStrictEqual(actores.sort(), ['replace:user', 'superseded:user'])
  // una inferencia sí puede reemplazar a otra propuesta; queda propuesta y atribuida a la inferencia
  const p = sv.createFact({ category: 'procedural', key: 'tests', value: 'a', sourceType: 'inference' }).fact
  const r = sv.replaceFact(p.id, { category: 'procedural', key: 'tests', value: 'b', sourceType: 'inference' })
  assert(r.status === 'proposed' && r.sourceType === 'inference')
  assert(c.prepare("SELECT 1 FROM pai_fact_history WHERE fact_id = ? AND action = 'replace' AND source_type = 'inference'").get(r.id))
  c.close()
})

test('17. una corrección del usuario sobre una propuesta no la pisa una inferencia', () => {
  const { c, svc: sv } = fresh()
  const p = sv.createFact({ category: 'procedural', key: 'ide', value: 'Eclipse', sourceType: 'inference' }).fact
  assert.strictEqual(p.status, 'proposed')
  // solo cambiar la confianza no es una decisión sobre el valor: sigue propuesta
  assert.strictEqual(sv.updateFact(p.id, { confidence: 0.5 }).status, 'proposed')
  const u = sv.updateFact(p.id, { value: 'Neovim' })
  assert(u.status === 'confirmed' && u.sourceType === 'user' && u.confidence === 1)
  const r = sv.createFact({ category: 'procedural', key: 'ide', value: 'Eclipse', sourceType: 'inference' })
  assert(r.conflict && !r.created)
  assert.strictEqual(sv.getFacts()[0].value, 'Neovim')
  assert(c.prepare("SELECT 1 FROM pai_fact_history WHERE action = 'update' AND old_status = 'proposed' AND new_status = 'confirmed' AND source_type = 'user'").get())
  // datos antiguos: propuesta ya marcada como del usuario (la dejaba así la versión anterior)
  const l = sv.createFact({ category: 'procedural', key: 'legacy', value: 'x', sourceType: 'inference' }).fact
  c.prepare("UPDATE pai_facts SET source_type = 'user', value = 'corregido' WHERE id = ?").run(l.id)
  const r2 = sv.createFact({ category: 'procedural', key: 'legacy', value: 'otra', sourceType: 'conversation' })
  assert(r2.conflict)
  assert.strictEqual(c.prepare('SELECT value FROM pai_facts WHERE id = ?').get(l.id).value, 'corregido')
  c.close()
})

test('18. si VACUUM INTO falla se limpia el .tmp y no se borra ninguna copia válida', () => {
  const { c, bk } = fresh()
  for (let d = 1; d <= KEEP; d++) backupNow(c, bk, new Date(2026, 1, d))
  const antes = fs.readdirSync(bk).sort()
  // huérfano de un intento anterior: se barre y no cuenta para la retención
  fs.writeFileSync(path.join(bk, 'memoria-2020-01-01.db.tmp'), 'resto')
  const roto = { exec: (sql) => { fs.writeFileSync(sql.match(/VACUUM INTO '(.*)'/)[1], 'parcial'); throw new Error('disco lleno') } }
  throws(() => backupNow(roto, bk, new Date(2026, 2, 1)), /disco lleno/) // se conserva el error original
  assert.deepStrictEqual(fs.readdirSync(bk).sort(), antes)
  // «éxito» que deja basura: la verificación lo detecta y tampoco se rota nada
  const basura = { exec: (sql) => fs.writeFileSync(sql.match(/VACUUM INTO '(.*)'/)[1], Buffer.from('no es sqlite'.repeat(100))) }
  throws(() => backupNow(basura, bk, new Date(2026, 2, 1)))
  assert.deepStrictEqual(fs.readdirSync(bk).sort(), antes)
  assert.strictEqual(listBackups(bk).length, KEEP)
  c.close()
})

test('19. redact detecta credenciales en español y formatos de token', () => {
  const casos = [
    ['mi contraseña: Sup3rS3cret', 'Sup3rS3cret'], ['contrasena = abcd', 'abcd'], ['credencial: abcd1234', 'abcd1234'],
    ['la clave de acceso: Abc123xyz9', 'Abc123xyz9'], ['secreto: a1b2c3d4', 'a1b2c3d4'], ['token de sesión: abc123def456', 'abc123def456'],
    ['mi contraseña de wifi es hunter2', 'hunter2'], ['la clave es P@ssw0rd!', 'P@ssw0rd!'], ['password: abcdef123', 'abcdef123'],
    ['ghp_' + 'a1B2c3D4e5'.repeat(4), 'a1B2c3D4e5'], ['github_pat_11AAAAAAA0abcdefghijklmnop_qrstuvwxyz', 'abcdefghijklmnop'],
    ['sk-ant-api03-abcdefghij1234567890XYZ', 'abcdefghij1234567890'], ['sk-proj-abcdefghij1234567890', 'abcdefghij1234567890'],
    ['Authorization: Bearer abcdefgh12345', 'abcdefgh12345'], ['usa Bearer abcdefghijklmnopqrst1234 aquí', 'abcdefghijklmnopqrst1234'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0'],
    ['postgres://admin:S3cr3t!@db.local:5432/app', 'S3cr3t!'], ['mongodb+srv://u:p4ss@cluster.x.net/db', 'p4ss'],
    ['xoxb-1234567890-abcdefghij', 'abcdefghij'], ['sk_live_abcdefghijklmnop1234', 'abcdefghijklmnop1234'],
    ['AIza' + 'a1B2c3D4e5'.repeat(3) + 'a1B2c', 'a1B2c3D4e5a1B2c3D4e5'], ['AKIAABCDEFGHIJKLMNOP', 'ABCDEFGHIJKLMNOP'],
    ['123456789:' + 'AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw9', 'AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw9'],
    ['-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA', 'MIIEowIBAAKCAQEA'], ['AZURE_ACCOUNT_KEY=abcdefghijkl', 'abcdefghijkl']
  ]
  for (const [txt, secreto] of casos) {
    const r = redact(txt)
    assert(r !== txt && !r.includes(secreto), `no se ocultó: ${txt} → ${r}`)
    assert.strictEqual(redact(r), r, 'idempotente: ' + txt)
  }
  for (const ok of ['la contraseña es obligatoria', 'clave primaria: id', 'Bearer authentication scheme', 'Prefiere TypeScript', 'el token expira en 5 minutos', 'usa clave: usuario_id', 'https://example.com/a/b', 'tokens: abc']) {
    assert.strictEqual(redact(ok), ok, 'falso positivo: ' + ok)
  }
  // el servicio no guarda nada si detecta una credencial
  const { c, svc: sv } = fresh()
  throws(() => sv.createFact({ category: 'profile', key: 'x', value: 'mi contraseña es hunter2', sourceType: 'user' }), /credencial/)
  assert.strictEqual(c.prepare('SELECT COUNT(*) AS n FROM pai_facts').get().n, 0)
  c.close()
})

test('20. restaurar una copia anterior a la fase 1 la migra y sigue funcionando', () => {
  const { c, bk, svc: sv } = fresh()
  sv.createFact({ category: 'profile', key: 'a', value: 'b', sourceType: 'user' })
  fs.mkdirSync(bk)
  const viejo = open(path.join(bk, 'memoria-2025-12-30.db'))
  viejo.exec(OLD_SCHEMA); viejo.prepare("INSERT INTO files VALUES ('viejo.md','h','docs',1)").run()
  viejo.exec('PRAGMA wal_checkpoint(TRUNCATE)'); viejo.close()
  restoreBackup(c, bk, 'memoria-2025-12-30.db')
  assert.strictEqual(c.prepare('SELECT path FROM files').get().path, 'viejo.md')
  assert.strictEqual(peekVersion(c), LATEST_SCHEMA)
  assert.strictEqual(sv.getFacts().length, 1) // lo personal se conserva
  assert(sv.createFact({ category: 'profile', key: 'c', value: 'd', sourceType: 'user' }).created)
  // una copia que no es de la memoria se rechaza sin cambios ni instantánea
  const ajena = open(path.join(bk, 'memoria-2025-12-29.db')); ajena.exec('CREATE TABLE kv (key TEXT, value TEXT)'); ajena.close()
  const antes = dbs(bk)
  throws(() => restoreBackup(c, bk, 'memoria-2025-12-29.db'), /faltan tablas/)
  assert.strictEqual(dbs(bk), antes)
  assert.strictEqual(c.prepare('SELECT path FROM files').get().path, 'viejo.md')
  c.close()
})
test('12. shutoki.db no se ha modificado', () => assert.strictEqual(hash(shutoki), shutokiHash))

conn.close()
try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* conexiones de pruebas fallidas aún abiertas: es un directorio temporal */ }
let bad = 0
for (const [n, ok, msg] of results) { console.log(`${ok ? 'OK  ' : 'FALLA'} ${n}${ok ? '' : '\n      ' + msg}`); if (!ok) bad++ }
console.log(`\n${results.length - bad}/${results.length} correctas`)
process.exit(bad ? 1 : 0)
