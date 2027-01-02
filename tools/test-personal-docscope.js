// Pruebas de F3.3.2.1 (ámbito del indexador documental). Sin Electron, con carpetas y bases temporales y datos sintéticos:
// `node tools/test-personal-docscope.js`. No toca `shutoki.db` ni `memoria.db` reales.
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
const root = path.join(__dirname, '..', 'src', 'main', 'features')
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-ds-')))
const personal = path.join(root, 'personal')
const { migrate, MIGRATIONS } = require(path.join(personal, 'schema.ts'))
const P = require(path.join(personal, 'conversations/permissions.ts'))
const X = require(path.join(personal, 'activity/exclusions.ts'))
const B = require(path.join(personal, 'backup.ts'))
const S = require(path.join(root, 'memory/scope.ts'))
const G = require(path.join(personal, 'conversations/guard.ts'))
const fakeHome = path.join(out, 'fake', 'home')
const fakeUserData = path.join(out, 'fake', 'userdata')
fs.mkdirSync(fakeHome, { recursive: true }); fs.mkdirSync(fakeUserData, { recursive: true })
G.configureGuard({ home: fakeHome, userData: fakeUserData })
const env = G.getGuardEnv()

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
const fresh = () => {
  const c = new DatabaseSync(path.join(out, `m${++n}.db`)); c.exec('PRAGMA journal_mode = WAL'); c.exec(BASE); migrate(c, MIGRATIONS)
  return c
}
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d }
const results = []
const test = (name, fn) => { try { fn(); results.push([name, true]) } catch (e) { results.push([name, false, String(e.stack).split('\n').slice(0, 3).join(' | ')]) } }
const count = (c, t, w = '1=1') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${w}`).get().n)
const put = (c, key, source = 'code') => {
  c.prepare('INSERT OR REPLACE INTO files (path, hash, source, updated) VALUES (?, ?, ?, 1)').run(key, 'h', source)
  c.prepare("INSERT INTO chunks (path, source, ord, text, vec) VALUES (?, ?, 0, 'sintetico', x'00')").run(key, source)
}
const scope = (o = {}) => ({ tasks: [], chatTask: {}, archDir: {}, env, ...o })
const gate = (c, o) => S.docGate(c, scope(o))
const f = (d, name = 'a.ts') => path.join(d, name)

test('1. sin exclusiones ni revocaciones se permite todo lo ordinario', () => {
  const c = fresh(); const g = gate(c)
  assert.strictEqual(g.denied(f(dir('ok1')), 'code'), null)
  assert.strictEqual(g.denied('memoria://123', 'memory'), null)
})
test('2. exclusión de carpeta: deniega esa carpeta y sus hijos, no el prefijo parecido', () => {
  const c = fresh(); const sec = dir('secret'); dir('secretx')
  X.addExclusion(c, { kind: 'folder', value: sec }, [])
  const g = gate(c)
  assert(g.denied(f(sec), 'code')); assert(g.denied(path.join(sec, 'sub', 'z.md'), 'docs'))
  assert.strictEqual(g.denied(f(path.join(out, 'secretx')), 'code'), null)
})
test('3. tarea excluida: su carpeta, su rama aislada, su registro y sus chats', () => {
  const c = fresh(); const tf = dir('t3'); const br = dir('t3-branch')
  const tasks = [{ id: 'T1', project: 'alfa', folder: tf, folders: [tf], branchDir: br }, { id: 'T2', project: 'beta', folder: dir('t3b'), folders: [] }]
  X.addExclusion(c, { kind: 'task', value: 'T1' }, tasks)
  const g = gate(c, { tasks, chatTask: { c1: 'T1', c2: 'T2' } })
  assert(g.denied(f(tf), 'code')); assert(g.denied(f(br), 'code'))
  assert(g.denied('memoria://tarea-T1', 'memory')); assert.strictEqual(g.denied('memoria://tarea-T2', 'memory'), null)
  assert(g.denied('chat://c1', 'chat')); assert.strictEqual(g.denied('chat://c2', 'chat'), null)
})
test('4. exclusión por nombre de proyecto alcanza a las tareas de ese proyecto', () => {
  const c = fresh(); const tf = dir('t4')
  const tasks = [{ id: 'T9', project: 'Beta', folder: tf, folders: [tf] }]
  X.addExclusion(c, { kind: 'project', value: 'beta' }, tasks)
  const g = gate(c, { tasks })
  assert(g.denied(f(tf), 'code')); assert(g.denied('memoria://tarea-T9', 'memory'))
})
test('5. diseño de arquitectura: se deniega según la carpeta de su proyecto', () => {
  const c = fresh(); const d = dir('arq5')
  X.addExclusion(c, { kind: 'folder', value: d }, [])
  const g = gate(c, { archDir: { a1: d, a2: dir('arq5b') } })
  assert(g.denied('memoria://arq-a1', 'memory')); assert.strictEqual(g.denied('memoria://arq-a2', 'memory'), null)
  assert(g.denied('memoria://arq-desconocida', 'memory'))
})
test('6. proyecto con acceso «none»: sin autorización verificable no se devuelve', () => {
  const c = fresh(); const reg = P.createProjectRegistry(c, () => ++clock)
  const d = dir('p6'); const p = reg.add({ path: d, access: 'read' })
  assert.strictEqual(gate(c).denied(f(d), 'code'), null)
  reg.setAccess(p.id, 'none')
  assert(gate(c).denied(f(d), 'code'))
  reg.setAccess(p.id, 'read')
  assert.strictEqual(gate(c).denied(f(d), 'code'), null)
})
test('7. una carpeta de tarea NO se convierte en repositorio autorizado', () => {
  const c = fresh(); const tf = dir('t7')
  const tasks = [{ id: 'T7', project: 'p', folder: tf, folders: [tf] }]
  const before = count(c, 'pai_projects')
  gate(c, { tasks }).denied(f(tf), 'code'); S.purgeDocs(c, gate(c, { tasks }))
  assert.strictEqual(count(c, 'pai_projects'), before); assert.strictEqual(count(c, 'pai_pi_repos'), 0)
})
test('8. ubicaciones prohibidas (home, userData) se deniegan al leer', () => {
  const c = fresh(); const g = gate(c)
  assert(g.denied(path.join(fakeHome, '.ssh', 'id_rsa'), 'code'))
  assert(g.denied(path.join(fakeUserData, 'memoria.db'), 'code'))
})
test('9. las notas están exentas aunque vivan en userData', () => {
  const c = fresh(); const g = gate(c)
  assert.strictEqual(g.denied(path.join(fakeUserData, 'notes', 'n.md'), 'notes'), null)
})
test('10. dirDenied: inexistente, home, carpeta normal y enlace', () => {
  const c = fresh(); const g = gate(c)
  assert(g.dirDenied(path.join(out, 'no-existe')))
  assert(g.dirDenied(fakeHome))
  const real = dir('d10'); assert.strictEqual(g.dirDenied(real), null)
  const link = path.join(out, 'l10'); fs.symlinkSync(real, link, 'junction')
  assert(g.dirDenied(link))
})
test('11. dirDenied respeta exclusiones y revocaciones', () => {
  const c = fresh(); const d = dir('d11'); X.addExclusion(c, { kind: 'folder', value: d }, [])
  assert(gate(c).dirDenied(d))
})
test('12. purgeDocs borra chunks, ficheros y feedback de lo denegado y conserva el resto', () => {
  const c = fresh(); const sec = dir('p12s'); const ok = dir('p12o')
  put(c, f(sec)); put(c, f(ok)); put(c, 'memoria://1', 'memory')
  c.prepare('INSERT INTO feedback (path, vote, ts) VALUES (?, 1, 1)').run(f(sec))
  X.addExclusion(c, { kind: 'folder', value: sec }, [])
  const r = S.purgeDocs(c, gate(c))
  assert(r > 0)
  assert.strictEqual(count(c, 'chunks', 'path = ?'.replace('?', `'${f(sec).replace(/'/g, "''")}'`)), 0)
  assert.strictEqual(count(c, 'files'), 2); assert.strictEqual(count(c, 'chunks'), 2); assert.strictEqual(count(c, 'feedback'), 0)
  assert.strictEqual(S.purgeDocs(c, gate(c)), 0)
})
test('13. purgeDocsUnder: solo lo que cuelga de la carpeta; ni notas ni claves virtuales', () => {
  const c = fresh(); const d = dir('p13'); const o = dir('p13x')
  put(c, f(d)); put(c, path.join(d, 'sub', 'b.md'), 'docs'); put(c, f(o)); put(c, 'memoria://z', 'memory')
  put(c, path.join(d, 'n.md'), 'notes')
  S.purgeDocsUnder(c, d)
  assert.strictEqual(count(c, 'files', "path LIKE '%p13/%' OR path LIKE '%p13\\%'"), 1) // solo la nota
  assert.strictEqual(count(c, 'files', "source = 'memory'"), 1); assert.strictEqual(count(c, 'files', `path = '${f(o).replace(/'/g, "''")}'`), 1)
})
test('14. validateRoots rechaza relativas, «..», UNC, \\\\?\\, archivos, enlaces y ubicaciones prohibidas', () => {
  const real = dir('v14'); const file = path.join(real, 'x.txt'); fs.writeFileSync(file, 'x')
  const link = path.join(out, 'l14'); fs.symlinkSync(real, link, 'junction')
  const r = S.validateRoots(['rel/dir', real + path.sep + '..' + path.sep + 'v14','\\\\srv\\share\\x', '\\\\?\\' + real, file, link, fakeHome, path.join(fakeHome, '.ssh'), 42, '', real], env)
  assert.deepStrictEqual(r.ok, [real])
  assert.strictEqual(r.rejected.length, 8)
})
test('15. revocar (setAccess none) purga los chunks de esa carpeta', () => {
  const c = fresh(); const reg = P.createProjectRegistry(c, () => ++clock)
  const d = dir('p15'); const o = dir('p15o'); const p = reg.add({ path: d, access: 'read' })
  put(c, f(d)); put(c, f(o))
  reg.setAccess(p.id, 'none')
  assert.strictEqual(count(c, 'files'), 1); assert.strictEqual(count(c, 'chunks'), 1)
})
test('16. quitar el proyecto purga los chunks y deja el resto', () => {
  const c = fresh(); const reg = P.createProjectRegistry(c, () => ++clock)
  const d = dir('p16'); const o = dir('p16o'); const p = reg.add({ path: d, access: 'read' })
  put(c, f(d)); put(c, f(o))
  reg.remove(p.id)
  assert.strictEqual(count(c, 'files'), 1); assert.strictEqual(count(c, 'chunks'), 1)
})
test('17. restaurar una copia con contenido excluido/revocado lo purga tras restaurar', () => {
  const c = fresh(); const sec = dir('p17'); const bk = dir('bk17')
  put(c, f(sec)); put(c, f(dir('p17o')))
  const snap = B.snapshot(c, bk) // la copia lleva el contenido aún sin excluir
  X.addExclusion(c, { kind: 'folder', value: sec }, [])
  B.restoreBackup(c, bk, snap.name, { afterRestore: (cc) => { S.purgeDocs(cc, gate(cc)) } })
  assert.strictEqual(count(c, 'files'), 1)
  assert.strictEqual(count(c, 'files', `path = '${f(sec).replace(/'/g, "''")}'`), 0)
  assert.strictEqual(count(c, 'pai_exclusions'), 1) // las exclusiones vivas se conservan
})
test('18. si la purga posterior a restaurar falla, no cambia nada (rollback)', () => {
  const c = fresh(); const bk = dir('bk18'); put(c, f(dir('p18')))
  const snap = B.snapshot(c, bk)
  put(c, f(dir('p18b')))
  assert.throws(() => B.restoreBackup(c, bk, snap.name, { afterRestore: () => { throw new Error('boom') } }), /boom/)
  assert.strictEqual(count(c, 'files'), 2)
})
test('19. una exclusión añadida después de restaurar también se aplica', () => {
  const c = fresh(); const bk = dir('bk19'); const d = dir('p19'); put(c, f(d))
  const snap = B.snapshot(c, bk)
  B.restoreBackup(c, bk, snap.name, {})
  assert.strictEqual(count(c, 'files'), 1)
  X.addExclusion(c, { kind: 'folder', value: d }, [])
  S.purgeDocs(c, gate(c)); assert.strictEqual(count(c, 'files'), 0)
})
test('20. sin tablas documentales no falla (esquema antiguo)', () => {
  const c = new DatabaseSync(path.join(out, 'vacio.db'))
  assert.strictEqual(S.purgeDocs(c, { denied: () => 'x', dirDenied: () => 'x' }), 0)
  assert.strictEqual(S.purgeDocsUnder(c, out), 0)
})
test('21. shutoki.db intacto', () => { assert.strictEqual(sha(shutoki), shutokiHash) })

let bad = 0
for (const [name, ok, err] of results) { console.log(`${ok ? 'OK ' : 'FALLA'} ${name}${ok ? '' : '\n      ' + err}`); if (!ok) bad++ }
console.log(`\n${results.length - bad}/${results.length} pruebas correctas`)
process.exit(bad ? 1 : 0)
