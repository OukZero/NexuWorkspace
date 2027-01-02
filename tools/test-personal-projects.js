// Pruebas de F3.3.2 (registro, autorización, revocación y purga de Project Intelligence). Sin Electron, con carpetas y bases
// temporales y datos sintéticos: `node tools/test-personal-projects.js`. Las rutas con enlace usan «junction». No toca `shutoki.db`
// ni `memoria.db` reales.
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
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-pi-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const { createConversationStore } = require(path.join(root, 'conversations/store.ts'))
const P = require(path.join(root, 'conversations/permissions.ts'))
const R = require(path.join(root, 'projects/repos.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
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
let n = 0, clock = 1_000_000, ids = 0
const open = (file) => { const c = new DatabaseSync(file); c.exec('PRAGMA journal_mode = WAL'); return c }
const fresh = () => {
  const file = path.join(out, `m${++n}.db`)
  const c = open(file); c.exec(BASE); migrate(c, MIGRATIONS)
  const tick = () => ++clock
  return { c, file, reg: P.createProjectRegistry(c, tick), pi: R.createRepoRegistry(c, tick), s: createConversationStore(c, tick, () => `conv-${++ids}`) }
}
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d }
const results = []
const test = (name, fn) => { try { fn(); results.push([name, true]) } catch (e) { results.push([name, false, String(e.stack).split('\n').slice(0, 3).join(' | ')]) } }

/** Conocimiento sintético: dos archivos con elementos y relaciones. */
function seed(c, pid, files = ['src/a.ts', 'src/b.ts']) {
  for (const rel of files) {
    const f = Number(c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, size, mtime, kind, state, analyzer_version, analyzed_at) VALUES (?, ?, 'h', 1, 1, 'code', 'indexed', 1, 1)").run(pid, rel).lastInsertRowid)
    c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at) VALUES (?, ?, 'function', 'f', 'code', 1)").run(pid, f)
    c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target) VALUES (?, ?, 'imports', './x')").run(pid, f)
  }
  c.prepare("UPDATE pai_pi_repos SET files_total = ?, files_indexed = ?, state = 'updated' WHERE project_id = ?").run(files.length, files.length, pid)
}
const count = (c, t) => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n)
const PI_TABLES = ['pai_pi_files', 'pai_pi_items', 'pai_pi_relations']
const piTotal = (c) => PI_TABLES.reduce((a, t) => a + count(c, t), 0)
const setup = (name, access) => {
  const t = fresh(); const d = dir(name); fs.writeFileSync(path.join(d, 'a.txt'), 'original')
  const p = t.reg.add({ path: d, access }); t.pi.register(p.id)
  return { ...t, d, p }
}

test('1. registro válido: queda pendiente, vinculado a pai_projects y sin leer archivos', () => {
  const { c, pi, p, d } = setup('r1')
  const l = pi.list(); assert.strictEqual(l.length, 1)
  assert.strictEqual(l[0].projectId, p.id); assert.strictEqual(l[0].state, 'pending'); assert(l[0].authorized); assert.strictEqual(l[0].filesIndexed, 0)
  assert.strictEqual(c.prepare('SELECT root FROM pai_pi_repos WHERE project_id = ?').get(p.id).root, d)
  assert.strictEqual(piTotal(c), 0)
  assert.strictEqual(count(c, 'chunks'), 0) // no se crean embeddings ni se usa el indexador documental
  assert.strictEqual(c.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('pai_pi_repos') WHERE name LIKE '%access%'").get().n, 0) // sin segunda autoridad de permisos
})

test('2. registro inválido: proyecto inexistente, acceso none, duplicado, id no numérico', () => {
  const { reg, pi, p } = setup('r2')
  assert.throws(() => pi.register(9999), /no está autorizado/)
  assert.throws(() => pi.register(p.id), /ya está registrado/)
  const q = reg.add({ path: dir('r2b'), access: 'none' })
  assert.throws(() => pi.register(q.id), /permiso de lectura/)
  for (const bad of ['1', null, undefined, {}, [1]]) assert.throws(() => pi.register(bad === undefined ? NaN : bad === null ? 0 : bad), undefined, String(bad))
})

test('3. directorio inexistente tras autorizar: no se registra y un repo ya registrado se bloquea', () => {
  const { reg, pi, c } = fresh()
  const d1 = dir('r3a'), d2 = dir('r3b')
  const a = reg.add({ path: d1 }), b = reg.add({ path: d2 })
  pi.register(b.id)
  fs.rmdirSync(d1); fs.rmdirSync(d2)
  assert.throws(() => pi.register(a.id), /no existe|accesible/)
  assert.throws(() => pi.authorize(b.id), /ya no existe/)
  assert.strictEqual(pi.list()[0].state, 'no_access'); assert.strictEqual(pi.list()[0].authorized, false)
  assert.strictEqual(c.prepare('SELECT state FROM pai_pi_repos WHERE project_id = ?').get(b.id).state, 'no_access')
})

test('4. ubicaciones prohibidas: nunca se registran, aunque estén en pai_projects (insertadas a mano)', () => {
  const { c, pi } = fresh()
  const raw = (name, p) => Number(c.prepare("INSERT INTO pai_projects (name, path, access, created_at, updated_at) VALUES (?, ?, 'read', 1, 1)").run(name, p).lastInsertRowid)
  for (const bad of [fakeHome, path.join(fakeUserData, 'x')]) {
    fs.mkdirSync(bad, { recursive: true })
    assert.throws(() => pi.register(raw(path.basename(bad), bad)), /No se puede autorizar/)
  }
  assert.strictEqual(count(c, 'pai_pi_repos'), 0)
})

test('5. carpeta padre no permitida y subcarpeta concreta válida', () => {
  const { reg, pi } = fresh()
  assert.throws(() => reg.add({ path: fakeHome }), /No se puede autorizar/)
  const sub = dir('fake', 'home', 'dev', 'proyecto')
  const p = reg.add({ path: sub }); assert.strictEqual(pi.register(p.id).authorized, true)
})

test('6. rutas: relativa, «..», UNC y extendida no entran por pai_projects.add', () => {
  const { reg } = fresh(); const base = dir('r6'); dir('r6b')
  for (const bad of ['relativa', '..\\x', `${base}\\..\\r6b`, '\\\\srv\\share\\p', '\\\\?\\C:\\Windows', '//srv/share/p', 'C:\\', `${base}\0x`])
    assert.throws(() => reg.add({ path: bad }), undefined, bad)
})

test('7. enlace/junction: se registra el destino real, nunca el enlace', () => {
  const { reg, pi } = fresh(); const real = dir('r7real'), link = path.join(out, 'r7link')
  fs.symlinkSync(real, link, 'junction')
  const p = reg.add({ path: link }); assert.strictEqual(p.path, real)
  assert.strictEqual(pi.register(p.id).projectId, p.id)
})

test('8. cambio de destino tras registrar (carpeta sustituida por una junction): se bloquea', () => {
  const t = fresh(); const d = dir('r8'); const fuera = dir('r8fuera')
  const p = t.reg.add({ path: d }); t.pi.register(p.id); seed(t.c, p.id)
  fs.rmdirSync(d); fs.symlinkSync(fuera, d, 'junction')
  assert.throws(() => t.pi.authorize(p.id), /cambió/)
  assert.strictEqual(t.pi.list()[0].authorized, false)
  assert.throws(() => t.pi.authorizeForConversation(t.s.create({ projects: [{ projectId: p.id, access: 'read' }] }).id, p.id), /cambió|no tiene acceso/)
})

test('9. niveles de acceso: read y write autorizan; none revoca y purga', () => {
  for (const a of ['read', 'write']) { const { pi, p } = setup('r9' + a, a); assert.strictEqual(pi.authorize(p.id).projectId, p.id) }
  const { c, pi, p, reg } = setup('r9n', 'read'); seed(c, p.id)
  reg.setAccess(p.id, 'none')
  assert.throws(() => pi.authorize(p.id), /desactivado|permiso/)
  assert.strictEqual(piTotal(c), 0)
  assert.strictEqual(pi.list()[0].state, 'no_access')
})

test('10. conversaciones: mínimo(global, conversación); sin vínculo no hay acceso', () => {
  const { pi, p, s, reg } = setup('r10', 'write')
  const rd = s.create({ projects: [{ projectId: p.id, access: 'read' }] }), none = s.create()
  assert.strictEqual(pi.authorizeForConversation(rd.id, p.id).access, 'read')
  assert.throws(() => pi.authorizeForConversation(none.id, p.id), /no tiene acceso/)
  const wr = s.create({ projects: [{ projectId: p.id, access: 'write' }] })
  reg.setAccess(p.id, 'read') // bajar el global recorta
  assert.strictEqual(pi.authorizeForConversation(wr.id, p.id).access, 'read')
  assert.throws(() => pi.authorizeForConversation('no-existe', p.id), /conversación/)
})

test('11. repo registrado pero proyecto desautorizado/borrado a mano: no hay acceso y recover purga los huérfanos', () => {
  const { c, pi, p } = setup('r11'); seed(c, p.id)
  c.prepare('DELETE FROM pai_projects WHERE id = ?').run(p.id) // salto de las reglas: la fila técnica NO autoriza
  assert.throws(() => pi.authorize(p.id), /ya no está autorizado/)
  assert.strictEqual(piTotal(c), 0) // authorize ya purgó
  seed(c, p.id) // reaparece conocimiento huérfano (p. ej. restaurar una copia)
  const r = pi.recover(); assert(r.orphans > 0)
  assert.strictEqual(piTotal(c) + count(c, 'pai_pi_repos'), 0)
  assert.strictEqual(pi.list().length, 0)
})

test('12. revocación con datos, relaciones, trabajo pendiente y sin tocar el disco', () => {
  const { c, pi, p, reg, d } = setup('r12'); seed(c, p.id)
  c.prepare("UPDATE pai_pi_repos SET state = 'indexing' WHERE project_id = ?").run(p.id) // trabajo en curso
  assert(piTotal(c) > 0)
  reg.setAccess(p.id, 'none')
  assert.strictEqual(piTotal(c), 0)
  const r = pi.list()[0]; assert.strictEqual(r.state, 'no_access'); assert.strictEqual(r.purgePending, false); assert.strictEqual(r.filesIndexed, 0)
  assert.strictEqual(fs.readFileSync(path.join(d, 'a.txt'), 'utf8'), 'original')
  // volver a dar acceso NO resucita nada: hace falta registrar de nuevo, y empieza vacío
  reg.setAccess(p.id, 'read'); assert.throws(() => pi.authorize(p.id), /desactivado|no_access|análisis/)
  assert.strictEqual(pi.register(p.id).state, 'pending'); assert.strictEqual(piTotal(c), 0)
})

test('13. fallo durante la purga: queda bloqueado y con error visible; recover lo termina', () => {
  const { c, pi, p, reg } = setup('r13'); seed(c, p.id)
  c.exec("CREATE TRIGGER boom BEFORE DELETE ON pai_pi_items BEGIN SELECT RAISE(ABORT, 'boom'); END")
  assert.throws(() => reg.setAccess(p.id, 'none'), /boom/)
  assert.strictEqual(c.prepare('SELECT access FROM pai_projects WHERE id = ?').get(p.id).access, 'none') // el permiso ya cayó
  assert.strictEqual(pi.knowledgeCount(p.id) > 0, true) // los datos siguen, pero…
  assert.throws(() => pi.authorize(p.id), /purga pendiente/) // …son inaccesibles
  const info = pi.list()[0]; assert.strictEqual(info.purgePending, true); assert.strictEqual(info.authorized, false)
  assert.throws(() => pi.register(p.id), /permiso de lectura/) // sin acceso no se puede registrar de nuevo
  c.exec('DROP TRIGGER boom')
  assert.deepStrictEqual(pi.recover(), { resumed: 1, orphans: 0 })
  assert.strictEqual(piTotal(c), 0); assert.strictEqual(pi.list()[0].purgePending, false)
})

test('14. interrupción real: la purga pendiente sobrevive a un reinicio (nueva conexión) y se completa', () => {
  const t = setup('r14'); seed(t.c, t.p.id)
  t.c.exec("CREATE TRIGGER boom BEFORE DELETE ON pai_pi_files BEGIN SELECT RAISE(ABORT, 'boom'); END")
  assert.throws(() => t.reg.setAccess(t.p.id, 'none'), /boom/)
  t.c.close()
  const c2 = open(t.file); migrate(c2, MIGRATIONS)
  const pi2 = R.createRepoRegistry(c2, () => ++clock)
  assert.throws(() => pi2.authorize(t.p.id), /purga pendiente/)
  c2.exec('DROP TRIGGER boom')
  assert.strictEqual(pi2.recover().resumed, 1); assert.strictEqual(piTotal(c2), 0)
  c2.close()
})

test('15. eliminación: sin huérfanos, sin archivos originales borrados, vínculos de conversación fuera', () => {
  const { c, pi, p, reg, s, d } = setup('r15'); seed(c, p.id)
  const conv = s.create({ projects: [{ projectId: p.id, access: 'read' }] })
  reg.remove(p.id)
  for (const t of [...PI_TABLES, 'pai_pi_repos', 'pai_projects', 'pai_conv_projects']) assert.strictEqual(count(c, t), 0, t)
  assert.strictEqual(fs.readFileSync(path.join(d, 'a.txt'), 'utf8'), 'original')
  assert.throws(() => pi.authorize(p.id), /ya no está autorizado|no está registrado/)
  assert.deepStrictEqual(pi.recover(), { resumed: 0, orphans: 0 })
  assert(s.get(conv.id)) // la conversación sigue; solo pierde el vínculo
})

test('16. eliminación con fallo: el proyecto queda sin acceso y con purga pendiente; reintento limpio', () => {
  const { c, pi, p, reg } = setup('r16'); seed(c, p.id)
  c.exec("CREATE TRIGGER boom BEFORE DELETE ON pai_pi_relations BEGIN SELECT RAISE(ABORT, 'boom'); END")
  assert.throws(() => reg.remove(p.id), /boom/)
  assert.strictEqual(c.prepare('SELECT access FROM pai_projects WHERE id = ?').get(p.id).access, 'none')
  assert.strictEqual(pi.knowledgeCount(p.id) > 0, true)
  assert.throws(() => pi.authorize(p.id), /purga pendiente/)
  c.exec('DROP TRIGGER boom'); reg.remove(p.id)
  assert.strictEqual(piTotal(c) + count(c, 'pai_pi_repos') + count(c, 'pai_projects'), 0)
})

test('17. dejar de analizar: borra lo derivado y el registro técnico; el proyecto sigue autorizado', () => {
  const { c, pi, p, reg } = setup('r17'); seed(c, p.id)
  pi.unregister(p.id)
  assert.strictEqual(piTotal(c) + count(c, 'pai_pi_repos'), 0); assert.strictEqual(reg.list().length, 1)
  assert.throws(() => pi.unregister(p.id), /no está registrado/)
})

test('18. exclusión de carpeta que contiene el repo: purga retroactiva y bloqueo; registrar de nuevo está vetado', () => {
  const { c, pi, p, d } = setup('r18'); seed(c, p.id)
  X.addExclusion(c, { kind: 'folder', value: d }, [], () => ++clock)
  assert.throws(() => pi.authorize(p.id), /privacidad/) // bloquea al leer, aunque no se haya purgado todavía
  assert.deepStrictEqual(pi.enforceExclusions().purged >= 0, true)
  assert.strictEqual(piTotal(c), 0)
  assert.throws(() => pi.register(p.id), /excluido por privacidad/)
  // quitar la exclusión no resucita nada
  const id = X.listExclusions(c)[0].id; X.removeExclusion(c, id, () => ++clock)
  assert.strictEqual(piTotal(c), 0); assert.throws(() => pi.authorize(p.id))
})

test('19. exclusión de una subcarpeta del repo: se purga solo esa parte (con límite de directorio) y se invalida el índice', () => {
  const { c, pi, p, d } = setup('r19'); seed(c, p.id, ['src/a.ts', 'secret/b.ts', 'secret/deep/c.ts', 'secretx/d.ts'])
  X.addExclusion(c, { kind: 'folder', value: path.join(d, 'secret') }, [], () => ++clock)
  assert.deepStrictEqual(pi.authorize(p.id).excludedRel, ['secret']) // los siguientes pasos deben saltarla
  const r = pi.enforceExclusions(); assert.strictEqual(r.scrubbed, 2)
  const left = c.prepare('SELECT rel_path FROM pai_pi_files ORDER BY rel_path').all().map((x) => x.rel_path)
  assert.deepStrictEqual(left, ['secretx/d.ts', 'src/a.ts'])
  assert.strictEqual(count(c, 'pai_pi_items'), 2); assert.strictEqual(count(c, 'pai_pi_relations'), 2)
  assert.strictEqual(pi.list()[0].state, 'stale')
})

test('20. exclusión por nombre de proyecto', () => {
  const { c, pi, p } = setup('r20'); seed(c, p.id)
  X.addExclusion(c, { kind: 'project', value: p.name }, [], () => ++clock)
  assert.throws(() => pi.authorize(p.id), /privacidad/); pi.enforceExclusions(); assert.strictEqual(piTotal(c), 0)
})

test('21. persistencia: el estado sobrevive a un reinicio y las migraciones son idempotentes', () => {
  const t = setup('r21'); seed(t.c, t.p.id); t.c.close()
  const c2 = open(t.file); migrate(c2, MIGRATIONS); migrate(c2, MIGRATIONS)
  const r = R.createRepoRegistry(c2, () => ++clock).list()
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].state, 'updated'); assert.strictEqual(r[0].filesIndexed, 2); assert.strictEqual(r[0].authorized, true)
  assert.strictEqual(count(c2, 'pai_pi_files'), 2); c2.close()
})

test('22. regresión: las operaciones de proyectos de F3.2 siguen igual sin análisis registrado', () => {
  const { reg, s, c } = fresh(); const d = dir('r22')
  const p = reg.add({ path: d }); const conv = s.create({ projects: [{ projectId: p.id, access: 'read' }] })
  assert.strictEqual(reg.setAccess(p.id, 'none').access, 'none'); assert.strictEqual(reg.rename(p.id, 'otro').name, 'otro')
  reg.remove(p.id); assert.strictEqual(count(c, 'pai_projects'), 0); assert(s.get(conv.id))
})

test('23. shutoki.db no se ha modificado', () => { assert.strictEqual(sha(shutoki), shutokiHash) })

for (const [name, ok, msg] of results) console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${ok ? '' : '\n      ' + msg}`)
const bad = results.filter((r) => !r[1]).length
console.log(`\n${results.length - bad}/${results.length} correctas`)
try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* conexiones WAL abiertas o junctions en Windows: queda en %TEMP% */ }
process.exit(bad ? 1 : 0)
