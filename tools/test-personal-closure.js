// Pruebas de F3.3.2.1-R (cierre): claves virtuales, importaciones, caché de vectores, restauración interrumpida y migración v5.
// Sin Electron real (se sustituye por un stub), con carpetas y bases temporales y datos sintéticos: `node tools/test-personal-closure.js`.
// No toca `shutoki.db` ni `memoria.db` reales.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const assert = require('assert')
const { DatabaseSync } = require('node:sqlite')

const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-cl-')))
const userData = path.join(out, 'userdata'); fs.mkdirSync(userData, { recursive: true })
const stub = path.join(out, 'electron-stub.js')
fs.writeFileSync(stub, `exports.app = { getPath: () => ${JSON.stringify(userData)} }; exports.default = exports`)
require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'electron') return { url: require('url').pathToFileURL(stub).href, shortCircuit: true, format: 'commonjs' }
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const root = path.join(__dirname, '..', 'src', 'main', 'features')
const personal = path.join(root, 'personal')
const { migrate, MIGRATIONS, LATEST_SCHEMA } = require(path.join(personal, 'schema.ts'))
const { createConversationStore } = require(path.join(personal, 'conversations/store.ts'))
const P = require(path.join(personal, 'conversations/permissions.ts'))
const R = require(path.join(personal, 'projects/repos.ts'))
const X = require(path.join(personal, 'activity/exclusions.ts'))
const B = require(path.join(personal, 'backup.ts'))
const G = require(path.join(personal, 'conversations/guard.ts'))
const { createPersonalService } = require(path.join(personal, 'conversations/service.ts'))
const S = require(path.join(root, 'memory/scope.ts'))
const fakeHome = path.join(out, 'fake', 'home'); fs.mkdirSync(fakeHome, { recursive: true })
G.configureGuard({ home: fakeHome, userData })
const env = G.getGuardEnv()

const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
const shutoki = path.join(out, 'shutoki.db'); fs.writeFileSync(shutoki, 'no-tocar')
const shutokiHash = sha(shutoki)
let n = 0, clock = 1_000_000, ids = 0
const open = (file) => { const c = new DatabaseSync(file); c.exec('PRAGMA journal_mode = WAL'); return c }
const fresh = (upTo) => {
  const file = path.join(out, `m${++n}.db`); const c = open(file); c.exec(BASE)
  migrate(c, upTo ? MIGRATIONS.filter((m) => m.version <= upTo) : MIGRATIONS)
  return { c, file }
}
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d }
const results = []
const test = (name, fn) => { try { fn(); results.push([name, true]) } catch (e) { results.push([name, false, String(e.stack).split('\n').slice(0, 3).join(' | ')]) } }
const count = (c, t, w = '1=1') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${w}`).get().n)
const q = (s) => s.replace(/'/g, "''")
const put = (c, key, source = 'code', text = 'sintetico') => {
  c.prepare('INSERT OR REPLACE INTO files (path, hash, source, updated) VALUES (?, ?, ?, 1)').run(key, 'h', source)
  c.prepare('INSERT INTO chunks (path, source, ord, text, vec) VALUES (?, ?, 0, ?, x\'00\')').run(key, source, text)
}
const scope = (o = {}) => ({ tasks: [], chatTask: {}, archDir: {}, env, ...o })
const gate = (c, o) => S.docGate(c, scope(o))
const f = (d, name = 'a.ts') => path.join(d, name)

// ───── 1. claves virtuales ─────
test('V1. chat de procedencia desconocida (no está en la base) no se devuelve; uno sin tarea sí', () => {
  const { c } = fresh()
  const g = gate(c, { chatTask: { libre: undefined, c1: 'T1' } })
  assert(g.denied('chat://fantasma', 'chat'))
  assert.strictEqual(g.denied('chat://libre', 'chat'), null)
  assert.strictEqual(g.denied('chat://c1', 'chat'), null)
})
test('V2. diseño desconocido se deniega; uno sin carpeta se permite', () => {
  const { c } = fresh()
  const g = gate(c, { archDir: { sin: '', con: dir('v2') } })
  assert(g.denied('memoria://arq-otro', 'memory')); assert.strictEqual(g.denied('memoria://arq-sin', 'memory'), null)
})
test('V3. exclusión por id de una tarea YA BORRADA alcanza a sus chats y a su registro', () => {
  const { c } = fresh(); X.addExclusion(c, { kind: 'task', value: 'GONE' }, [])
  const g = gate(c, { chatTask: { c: 'GONE' } })
  assert(g.denied('chat://c', 'chat')); assert(g.denied('memoria://tarea-GONE', 'memory'))
})
test('V4. registro de tarea huérfano: la exclusión del proyecto escrito en su texto lo alcanza', () => {
  const { c } = fresh()
  put(c, 'memoria://tarea-ZZ', 'memory', 'Tarea cerrada: Algo (con) paréntesis (Beta)\n\ndetalle')
  put(c, 'memoria://tarea-YY', 'memory', 'Tarea cerrada: Otra cosa (Gamma)\n\ndetalle')
  X.addExclusion(c, { kind: 'project', value: 'beta' }, [])
  const g = gate(c)
  assert(g.denied('memoria://tarea-ZZ', 'memory')); assert.strictEqual(g.denied('memoria://tarea-YY', 'memory'), null)
  S.purgeDocs(c, g); assert.strictEqual(count(c, 'files'), 1)
})
test('V5. memoria libre (remember) y recuerdos sin procedencia de proyecto se conservan', () => {
  const { c } = fresh(); X.addExclusion(c, { kind: 'project', value: 'beta' }, [])
  put(c, 'memoria://lq3k9', 'memory', 'Decisión personal'); put(c, path.join(userData, 'notes', 'n.md'), 'notes')
  assert.strictEqual(S.purgeDocs(c, gate(c, { notesDir: path.join(userData, 'notes') })), 0); assert.strictEqual(count(c, 'files'), 2)
})
test('V6. una nota con ruta FUERA de la carpeta de notas ya no está exenta', () => {
  const { c } = fresh(); const sec = dir('v6'); X.addExclusion(c, { kind: 'folder', value: sec }, [])
  const g = gate(c, { notesDir: path.join(userData, 'notes') })
  assert(g.denied(f(sec), 'notes')); assert.strictEqual(g.denied(path.join(userData, 'notes', 'n.md'), 'notes'), null)
})
test('V7. tras una exclusión por tarea se purgan chat, registro y diseño derivados y se conservan los demás', () => {
  const { c } = fresh(); const tf = dir('v7'); const tasks = [{ id: 'T7', project: 'p7', folder: tf, folders: [tf] }, { id: 'T8', project: 'p8', folders: [] }]
  put(c, 'chat://a', 'chat'); put(c, 'chat://b', 'chat'); put(c, 'memoria://tarea-T7', 'memory'); put(c, 'memoria://tarea-T8', 'memory'); put(c, 'memoria://arq-1', 'memory', 'Arquitectura\nProyecto: ' + tf)
  put(c, 'memoria://arq-1', 'memory')
  X.addExclusion(c, { kind: 'task', value: 'T7' }, tasks)
  S.purgeDocs(c, gate(c, { tasks, chatTask: { a: 'T7', b: 'T8' }, archDir: { 1: tf } }))
  assert.deepStrictEqual(c.prepare('SELECT path FROM files ORDER BY path').all().map((r) => r.path), ['chat://b', 'memoria://tarea-T8'])
})

// ───── 2. importaciones ─────
const imp = (c, o, file) => S.vetImport({ path: file.path, source: file.source ?? 'memory', chunks: [{ text: file.text ?? 'x' }] }, gate(c, o), scope(o), o?.dirs ?? [], (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16))
test('I1. ruta de archivo en carpeta excluida: se descarta aunque diga ser nota', () => {
  const { c } = fresh(); const sec = dir('i1'); X.addExclusion(c, { kind: 'folder', value: sec }, [])
  for (const source of ['docs', 'notes', 'memory']) assert('skip' in imp(c, { dirs: [sec] }, { path: f(sec), source }))
})
test('I2. docs: solo si cuelgan de una carpeta fuente verificada de esta instalación', () => {
  const { c } = fresh(); const ok = dir('i2'); const ajena = dir('i2x')
  assert.deepStrictEqual(imp(c, { dirs: [ok] }, { path: f(ok, 'r.md'), source: 'docs' }), { key: f(ok, 'r.md'), source: 'docs' })
  assert('skip' in imp(c, { dirs: [ok] }, { path: f(ajena, 'r.md'), source: 'docs' }))
  assert('skip' in imp(c, { dirs: [] }, { path: 'C:\\otra\\maquina\\r.md', source: 'docs' }))
})
test('I3. notas: con ruta propia se conservan; con ruta ajena pasan a import-nota sin atribuirlas a ningún proyecto', () => {
  const { c } = fresh(); const nd = path.join(userData, 'notes')
  assert.deepStrictEqual(imp(c, { notesDir: nd }, { path: path.join(nd, 'a.md'), source: 'notes' }), { key: path.join(nd, 'a.md'), source: 'notes' })
  const r = imp(c, { notesDir: nd }, { path: 'D:\\Otra\\notas\\a.md', source: 'notes' })
  assert(r.key.startsWith('memoria://import-nota-')); assert.strictEqual(r.source, 'notes')
})
test('I4. chat/diseño/tarea ajenos conservan tipo e id; los que ya existen no se pisan', () => {
  const { c } = fresh(); const o = { chatTask: { propio: 'T' }, archDir: { a1: '' }, tasks: [{ id: 'TT', project: 'p', folders: [] }] }
  assert.deepStrictEqual(imp(c, o, { path: 'chat://nuevo', source: 'chat' }), { key: 'memoria://import-chat-nuevo', source: 'chat' })
  assert('skip' in imp(c, o, { path: 'chat://propio', source: 'chat' }))
  assert('skip' in imp(c, o, { path: 'memoria://arq-a1', source: 'memory' }))
  assert.strictEqual(imp(c, o, { path: 'memoria://arq-a9', source: 'memory' }).key, 'memoria://import-arq-a9')
  assert.strictEqual(imp(c, o, { path: 'memoria://tarea-TT', source: 'memory' }).key, 'memoria://import-tarea-TT') // no pisa el registro local
})
test('I5. diseño importado cuyo «Proyecto:» está excluido, o tarea excluida, se descartan antes de guardar', () => {
  const { c } = fresh(); const sec = dir('i5'); X.addExclusion(c, { kind: 'folder', value: sec }, []); X.addExclusion(c, { kind: 'task', value: 'TX' }, [])
  assert('skip' in imp(c, {}, { path: 'memoria://arq-zz', source: 'memory', text: 'Arquitectura: x\nProyecto: ' + sec }))
  assert('skip' in imp(c, {}, { path: 'memoria://tarea-TX', source: 'memory' }))
  assert('skip' in imp(c, {}, { path: 'chat://q', source: 'chat', text: 'x' }) === false)
})
test('I6. se descartan esquemas desconocidos, rutas relativas, UNC, «..», claves con barras y fuentes falsas', () => {
  const { c } = fresh(); const ok = dir('i6')
  for (const p of ['http://x/y', 'file:///etc/passwd', 'rel/ruta.md', '\\\\srv\\s\\a.md', '//srv/s/a.md', ok + path.sep + '..' + path.sep + 'a.md', 'memoria://a/b', 'memoria://', '', 'a\0b'])
    assert('skip' in imp(c, { dirs: [ok] }, { path: p, source: 'docs' }), p)
  assert('skip' in imp(c, {}, { path: 'memoria://libre', source: 'notes' }))
  assert.deepStrictEqual(imp(c, {}, { path: 'memoria://libre', source: 'memory' }), { key: 'memoria://libre', source: 'memory' })
})
test('I7. exclusión retroactiva: lo importado se purga cuando su origen se excluye después', () => {
  const { c } = fresh(); const sec = dir('i7'); const tasks = [{ id: 'T9', project: 'p9', folders: [] }]
  // se importa con el origen aún permitido
  const a = imp(c, { tasks }, { path: 'memoria://tarea-T9', source: 'memory' }); const b = imp(c, {}, { path: 'memoria://arq-q', source: 'memory', text: 'Arquitectura\nProyecto: ' + sec })
  put(c, a.key, 'memory', 'Tarea cerrada: x (p9)'); put(c, b.key, 'memory', 'Arquitectura\nProyecto: ' + sec); put(c, 'memoria://import-chat-z', 'chat')
  assert.strictEqual(S.purgeDocs(c, gate(c, { tasks })), 0)
  X.addExclusion(c, { kind: 'task', value: 'T9' }, tasks); X.addExclusion(c, { kind: 'folder', value: sec }, [])
  S.purgeDocs(c, gate(c, { tasks }))
  assert.deepStrictEqual(c.prepare('SELECT path FROM files').all().map((r) => r.path), ['memoria://import-chat-z'])
})
test('I8. recuperación: nada excluido sale en la lectura aunque siga en la tabla', () => {
  const { c } = fresh(); const sec = dir('i8'); put(c, 'memoria://import-arq-w', 'memory', 'Arquitectura\nProyecto: ' + sec)
  X.addExclusion(c, { kind: 'folder', value: sec }, [])
  assert(gate(c).denied('memoria://import-arq-w', 'memory'))
})

// ───── 3. caché de vectores (store real, con Electron simulado) ─────
const vec = (i) => { const v = new Float32Array(384); v[i % 384] = 1; return v }
const freshStore = () => {
  for (const k of Object.keys(require.cache)) if (k.endsWith(path.join('memory', 'store.ts'))) delete require.cache[k]
  const dbFile = path.join(userData, 'memoria.db'); void dbFile
  return require(path.join(root, 'memory/store.ts'))
}
test('C1-C5. caché: exclusión, revocación, reinicio y reconstrucción no devuelven lo prohibido', () => {
  fs.rmSync(path.join(userData, 'memoria.db'), { force: true })
  const store = freshStore()
  const d = store.memDb(); migrate(d, MIGRATIONS)
  const sec = dir('c1'); const ok = dir('c1o'); const rev = dir('c1r')
  const reg = P.createProjectRegistry(d, () => ++clock); const pr = reg.add({ path: rev, access: 'read' })
  const seedFile = (p) => store.putFile(p, 'h', 'code', [{ ord: 0, text: 'secreto de ' + p, vec: vec(1) }])
  seedFile(f(sec)); seedFile(f(ok)); seedFile(f(rev))
  const run = () => store.search(vec(1), 'secreto', 30).map((h) => h.path).sort()
  assert.strictEqual(run().length, 3) // caché creada con los tres
  // exclusión SIN avisar a la caché: la tabla se purga pero la caché sigue sirviendo → la puerta de lectura es lo que protege
  X.addExclusion(d, { kind: 'folder', value: sec }, [])
  S.purgeDocs(d, gate(d))
  assert(run().includes(f(sec)), 'la caché vieja aún la tiene (por eso existe la puerta de lectura)')
  const g = gate(d); assert(g.denied(f(sec), 'code')); assert(!run().filter((p) => !g.denied(p, 'code')).includes(f(sec)))
  // con el aviso registrado, la caché se reconstruye sin lo purgado
  S.setPurgeListener(store.dropCache)
  seedFile(f(sec)) // reaparece en la tabla (p. ej. copia restaurada)
  S.purgeDocs(d, gate(d))
  assert(!run().includes(f(sec)))
  // revocación: setAccess 'none' purga con el aviso y la caché ya no la sirve
  assert(run().includes(f(rev)))
  reg.setAccess(pr.id, 'none')
  assert(!run().includes(f(rev)))
  // quitar el proyecto: la puerta ya no lo conoce, pero la purga previa y el aviso lo sacan igualmente
  reg.setAccess(pr.id, 'read'); seedFile(f(rev)); assert(run().includes(f(rev)))
  reg.remove(pr.id); assert(!run().includes(f(rev)))
  // reinicio: módulo nuevo = caché vacía; se reconstruye desde la tabla, que ya no tiene nada prohibido
  S.setPurgeListener(null); store.dropCache() // reinicio: la caché (solo en memoria) vuelve a construirse desde la tabla
  const after = store.search(vec(1), 'secreto', 30).map((h) => h.path)
  assert.deepStrictEqual(after, [f(ok)])
  assert.strictEqual(store.counts().files, 1)
  // la caché no es una autoridad: una fila reinsertada aparece en la caché pero la puerta la veta
  store.putFile(f(sec), 'h', 'code', [{ ord: 0, text: 'secreto', vec: vec(1) }])
  const g2 = gate(store.memDb()); assert(store.search(vec(1), 'secreto', 30).filter((h) => !g2.denied(h.path, h.source)).every((h) => h.path !== f(sec)))
})

// ───── 4. restauración interrumpida tras el COMMIT ─────
const seedPi = (c, pid) => {
  const fl = Number(c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, size, mtime, kind, state, analyzer_version, analyzed_at) VALUES (?, 'src/a.ts', 'h', 1, 1, 'code', 'indexed', 1, 1)").run(pid).lastInsertRowid)
  c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at) VALUES (?, ?, 'function', 'f', 'code', 1)").run(pid, fl)
  c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target) VALUES (?, ?, 'imports', './x')").run(pid, fl)
  c.prepare("UPDATE pai_pi_repos SET files_total = 1, files_indexed = 1, state = 'updated' WHERE project_id = ?").run(pid)
}
const service = (c) => createPersonalService({ conn: c, store: createConversationStore(c, () => ++clock, () => `cv-${++ids}`), projects: P.createProjectRegistry(c, () => ++clock), engine: { isRunning: () => false } })
test('R1. restauración interrumpida: inaccesible durante el intervalo, se purga al arrancar, idempotente, con conexión NUEVA', () => {
  const { c, file } = fresh(); const bk = dir('bk-r1'); const d = dir('r1'); fs.writeFileSync(f(d, 'a.txt'), 'x')
  const reg = P.createProjectRegistry(c, () => ++clock); const pi = R.createRepoRegistry(c, () => ++clock)
  const p = reg.add({ path: d, access: 'read' }); pi.register(p.id); seedPi(c, p.id); put(c, f(d))
  const snap = B.snapshot(c, bk) // la copia lleva el conocimiento y el índice sin excluir
  X.addExclusion(c, { kind: 'folder', value: d }, []) // exclusión viva posterior
  // 1-3: restaurar con exclusiones aplicadas dentro de la transacción y COMMIT correcto
  B.restoreBackup(c, bk, snap.name, { afterRestore: (cc) => { X.purgeAll(cc, [], 5); S.purgeDocs(cc, gate(cc)) } })
  // 4: «muere» el proceso antes del paso de Project Intelligence (no se llama a recover/enforceExclusions)
  c.close()
  // 5: reinicio = conexión nueva sobre el mismo archivo
  const c2 = open(file); const pi2 = R.createRepoRegistry(c2, () => ++clock)
  assert.strictEqual(count(c2, 'files', `path = '${q(f(d))}'`), 0, 'el índice documental ya salió dentro de la transacción')
  assert.strictEqual(pi2.knowledgeCount(p.id), 3, 'el conocimiento derivado sigue en disco durante el intervalo…')
  assert.throws(() => pi2.authorize(p.id), /Excluida/, '…pero NO es accesible')
  assert.strictEqual(count(c2, 'pai_exclusions'), 1, 'la exclusión viva sobrevivió a la restauración')
  // 6: el arranque real del servicio recupera el trabajo pendiente
  service(c2)
  assert.strictEqual(pi2.knowledgeCount(p.id), 0)
  assert.throws(() => pi2.authorize(p.id), /Excluida/)
  // 7: idempotente: otro arranque y otra pasada no cambian nada ni fallan
  const before = JSON.stringify(c2.prepare('SELECT * FROM pai_pi_repos').all())
  service(c2); const r = R.createRepoRegistry(c2, () => clock); r.recover(); r.enforceExclusions()
  assert.strictEqual(r.knowledgeCount(p.id), 0)
  assert.deepStrictEqual(JSON.parse(before).map((x) => x.state), JSON.parse(JSON.stringify(c2.prepare('SELECT * FROM pai_pi_repos').all())).map((x) => x.state))
  c2.close()
})
test('R2. purga a medias (purge_pending) tras una caída: bloqueada y se reanuda con conexión nueva', () => {
  const { c, file } = fresh(); const d = dir('r2')
  const reg = P.createProjectRegistry(c, () => ++clock); const pi = R.createRepoRegistry(c, () => ++clock)
  const p = reg.add({ path: d, access: 'read' }); pi.register(p.id); seedPi(c, p.id)
  pi.markPurge(p.id) // paso 1 hecho; paso 2 (borrar) no llegó a ejecutarse
  c.close()
  const c2 = open(file); const pi2 = R.createRepoRegistry(c2, () => ++clock)
  assert.strictEqual(pi2.knowledgeCount(p.id), 3); assert.throws(() => pi2.authorize(p.id), /purga pendiente/)
  assert.strictEqual(pi2.knowledgeCount(p.id), 3, 'authorize bloquea sin borrar aún') 
  service(c2); assert.strictEqual(pi2.knowledgeCount(p.id), 0); assert.strictEqual(count(c2, 'pai_pi_repos', 'purge_pending = 1'), 0)
  c2.close()
})
test('R3. fallo en afterRestore: nada cambia (rollback) y el índice sigue igual', () => {
  const { c, file } = fresh(); const bk = dir('bk-r3'); put(c, f(dir('r3')))
  const snap = B.snapshot(c, bk); put(c, f(dir('r3b')))
  assert.throws(() => B.restoreBackup(c, bk, snap.name, { afterRestore: () => { throw new Error('boom') } }), /boom/)
  c.close(); const c2 = open(file); assert.strictEqual(count(c2, 'files'), 2); c2.close()
})

// ───── 5. migración v5 ─────
const schemaOf = (c) => JSON.stringify(c.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all())
const piTables = ['pai_pi_repos', 'pai_pi_files', 'pai_pi_items', 'pai_pi_relations']
test('M1. desde cero, desde v4 y repetida producen el mismo esquema v5 con sus restricciones', () => {
  const a = fresh().c; const b = fresh(4).c
  piTables.forEach((t) => assert.strictEqual(count(b, 'sqlite_master', `name = '${t}'`), 0, 'v4 no tiene las tablas de v5'))
  migrate(b, MIGRATIONS); migrate(b, MIGRATIONS); migrate(a, MIGRATIONS)
  assert.strictEqual(schemaOf(a), schemaOf(b))
  assert.strictEqual(Number(b.prepare("SELECT value FROM pai_meta WHERE key = 'schema_version'").get().value), LATEST_SCHEMA)
  assert.throws(() => b.prepare("INSERT INTO pai_pi_repos (project_id, root, state, created_at, updated_at) VALUES (1, 'x', 'inventado', 1, 1)").run(), /CHECK|constraint/i)
  assert(count(b, 'sqlite_master', "type = 'index' AND name LIKE 'pai_pi_%'") >= 1)
  assert.strictEqual(b.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})
test('M2. una base v4 con datos reales sintéticos migra sin perder nada y una v5 se reabre idempotente', () => {
  const { c, file } = fresh(4); put(c, 'memoria://m2', 'memory'); const reg = P.createProjectRegistry(c, () => ++clock); const pr = reg.add({ path: dir('m2'), access: 'read' })
  c.close(); const c2 = open(file); migrate(c2, MIGRATIONS)
  assert.strictEqual(count(c2, 'files'), 1); assert.strictEqual(count(c2, 'pai_projects'), 1); void pr
  const s1 = schemaOf(c2); c2.close(); const c3 = open(file); migrate(c3, MIGRATIONS); assert.strictEqual(schemaOf(c3), s1); c3.close()
})
test('M3. copias antiguas (v4) se restauran sobre una base v5: se migran y las exclusiones vivas se conservan', () => {
  const old = fresh(4); const live = fresh(); const bk = dir('bk-m3')
  put(old.c, 'memoria://m3', 'memory'); const snap = B.snapshot(old.c, bk)
  X.addExclusion(live.c, { kind: 'folder', value: dir('m3x') }, [])
  B.restoreBackup(live.c, bk, snap.name, {})
  assert.strictEqual(count(live.c, 'files'), 1); assert.strictEqual(count(live.c, 'pai_exclusions'), 1)
  piTables.forEach((t) => assert.strictEqual(count(live.c, 'sqlite_master', `name = '${t}'`), 1))
  assert.strictEqual(live.c.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})
test('M4. historial: la v5 solo usa CREATE … IF NOT EXISTS (no destruye datos si alguien ya la aplicó)', () => {
  const sql = MIGRATIONS.find((m) => m.version === 5).sql
  assert(!/\bDROP\b|\bDELETE\b|\bALTER\b/i.test(sql))
  for (const m of sql.match(/CREATE (TABLE|INDEX)[^\n(]*/g)) assert(/IF NOT EXISTS/.test(m), m)
})
// ───── 6. insignias: estado del último turno desde el registro real ─────
test('U1. lastRun sale de los eventos reales del motor (sin texto) y sobrevive al reinicio', () => {
  const { c, file } = fresh(); const st = createConversationStore(c, () => ++clock, () => `cv-${++ids}`)
  const sv = service(c); const cv = sv.convCreate({ title: 'x' })
  assert.strictEqual(sv.convGet(cv.id).lastRun, null)
  const want = [[['run.start', ''], 'interrupted'], [['run.end', 'ok'], 'ok'], [['run.cancel', ''], 'cancelled'], [['run.error', 'restricted-unsupported'], 'unsupported'], [['run.error', 'Fallo secreto sk-123'], 'error']]
  for (const [[k, d], r] of want) { st.logEvent(cv.id, k, d); assert.strictEqual(sv.convGet(cv.id).lastRun, r, k + d) }
  assert(!JSON.stringify(sv.convGet(cv.id)).includes('sk-123'))
  assert.strictEqual(Object.keys(sv.convGet(cv.id)).sort().join(), 'conversation,lastRun,messages,running')
  c.close(); const c2 = open(file); assert.strictEqual(service(c2).convGet(cv.id).lastRun, 'error'); c2.close()
})
test('M5. v5 antigua (sin purge_pending/revoked_at) → la v6 repone las columnas sin perder filas, y es idempotente', () => {
  const { c, file } = fresh(4)
  c.exec("CREATE TABLE pai_pi_repos (project_id INTEGER PRIMARY KEY, root TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending', analyzer_version INTEGER NOT NULL DEFAULT 0, files_total INTEGER NOT NULL DEFAULT 0, files_indexed INTEGER NOT NULL DEFAULT 0, files_skipped INTEGER NOT NULL DEFAULT 0, last_started_at INTEGER NOT NULL DEFAULT 0, last_analysis_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)")
  c.exec("INSERT INTO pai_pi_repos (project_id, root, created_at, updated_at) VALUES (7, 'x', 1, 1)")
  c.exec("INSERT OR REPLACE INTO pai_meta (key, value) VALUES ('schema_version', '5')")
  assert.strictEqual(migrate(c), LATEST_SCHEMA)
  const cols = c.prepare('PRAGMA table_info(pai_pi_repos)').all().map((x) => x.name)
  assert(cols.includes('purge_pending') && cols.includes('revoked_at'))
  assert.strictEqual(count(c, 'pai_pi_repos', 'project_id = 7 AND purge_pending = 0 AND revoked_at = 0'), 1)
  c.close(); const c2 = open(file); assert.strictEqual(migrate(c2), LATEST_SCHEMA); assert.strictEqual(migrate(c2), LATEST_SCHEMA); c2.close()
})
test('Z. shutoki.db intacto', () => { assert.strictEqual(sha(shutoki), shutokiHash) })

let bad = 0
for (const [name, ok, err] of results) { console.log(`${ok ? 'OK ' : 'FALLA'} ${name}${ok ? '' : '\n      ' + err}`); if (!ok) bad++ }
console.log(`\n${results.length - bad}/${results.length} pruebas correctas`)
process.exit(bad ? 1 : 0)
