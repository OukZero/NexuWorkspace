// Pruebas de F3.2 · entrega 2 (proyectos autorizados, rutas y permiso efectivo). Sin Electron, con carpetas y bases temporales:
// `node tools/test-personal-perms.js`. Los enlaces se prueban con «junction» (no exige administrador). No toca `shutoki.db`.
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
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-perms-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const { createConversationStore } = require(path.join(root, 'conversations/store.ts'))
const P = require(path.join(root, 'conversations/permissions.ts'))
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: path.join(out, 'fake', 'home'), userData: path.join(out, 'fake', 'userdata') }) // F3.2.2: sin configurar no se autoriza nada
const PA = require(path.join(root, 'conversations/paths.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))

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
const fresh = () => {
  const c = new DatabaseSync(path.join(out, `m${++n}.db`))
  c.exec('PRAGMA journal_mode = WAL'); c.exec(BASE); migrate(c, MIGRATIONS)
  return { c, reg: P.createProjectRegistry(c, () => ++clock), s: createConversationStore(c, () => ++clock, () => `conv-${++ids}`) }
}
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d }
const results = []
const test = (name, fn) => { try { fn(); results.push([name, true]) } catch (e) { results.push([name, false, String(e.stack).split('\n').slice(0, 3).join(' | ')]) } }

const proj = dir('proj'), otro = dir('proj-otro'), fuera = dir('fuera')
fs.writeFileSync(path.join(proj, 'a.txt'), 'a'); fs.writeFileSync(path.join(fuera, 'secreto.txt'), 's')
fs.symlinkSync(fuera, path.join(proj, 'enlace'), 'junction')

test('1. canonicalDir rechaza rutas peligrosas o inexistentes', () => {
  for (const bad of [undefined, null, 5, '', '   ', 'relativa\\x', '..\\x', `${proj}\\..\\proj-otro`, '\\\\servidor\\share\\x', '\\\\?\\C:\\Windows', 'C:\\no\\existe\\jamas', path.join(proj, 'a.txt'), 'C:\\', 'x\0y', 'z'.repeat(1001)])
    assert.throws(() => PA.canonicalDir(bad), undefined, String(bad))
  assert.strictEqual(PA.canonicalDir(proj), proj)
  assert.strictEqual(PA.canonicalDir(proj.toUpperCase()).toLowerCase(), proj.toLowerCase()) // mayúsculas → la real
})

test('2. isInside respeta el límite de directorio', () => {
  assert(PA.isInside(proj, path.join(proj, 'a', 'b')) && PA.isInside(proj, proj))
  assert(!PA.isInside(proj, otro) && !PA.isInside(proj, out))
})

test('3. resolveInside: relativas dentro sí; «..», absolutas y enlaces que escapan no', () => {
  assert.strictEqual(PA.resolveInside(proj, 'a.txt'), path.join(proj, 'a.txt'))
  assert.strictEqual(PA.resolveInside(proj, 'nueva/carpeta/x.ts'), path.join(proj, 'nueva', 'carpeta', 'x.ts')) // aún no existe
  for (const bad of ['..\\proj-otro', 'a/../../x', path.join(out, 'x'), 'C:\\Windows', '\\\\srv\\x', '', 'enlace\\secreto.txt', 'enlace', 'enlace/nuevo.txt', 'a\0b'])
    assert.throws(() => PA.resolveInside(proj, bad), undefined, bad)
})

test('4. registro: ruta canónica, acceso por defecto «lectura», sin duplicados (ni por mayúsculas)', () => {
  const { reg } = fresh()
  const a = reg.add({ path: proj })
  assert.strictEqual(a.path, proj); assert.strictEqual(a.access, 'read'); assert.strictEqual(a.name, 'proj')
  assert.throws(() => reg.add({ path: proj }), /ya está registrada/)
  assert.throws(() => reg.add({ path: proj.toUpperCase() }), /ya está registrada/)
  assert.throws(() => reg.add({ path: otro, access: 'root' }), /acceso/)
  assert.throws(() => reg.add({ path: '\\\\srv\\x' }), /local/)
  assert.throws(() => reg.add({ path: otro, name: 'x'.repeat(81) }), /largo/)
  assert.strictEqual(reg.list().length, 1)
  assert.strictEqual(reg.setAccess(a.id, 'write').access, 'write')
  assert.throws(() => reg.setAccess(a.id, 'todo'), /acceso/)
  assert.throws(() => reg.setAccess(999, 'read'), /no está registrado/)
})

test('5. efectivo = mínimo(global, conversación) en toda la matriz y nunca supera el global', () => {
  const { c, reg, s } = fresh()
  const p = reg.add({ path: proj })
  const expected = { none: { read: null, write: null }, read: { read: 'read', write: 'read' }, write: { read: 'read', write: 'write' } }
  for (const g of ['none', 'read', 'write']) for (const r of ['read', 'write']) {
    reg.setAccess(p.id, g)
    const conv = s.create({ projects: [{ projectId: p.id, access: r }] })
    const e = P.effectivePermissions(c, conv.id)
    const want = expected[g][r]
    assert.deepStrictEqual(e.folders.map((f) => f.access), want ? [want] : [], `${g}/${r}`)
    if (!want) assert.strictEqual(e.skipped[0].reason, 'sin permiso global')
    s.remove(conv.id)
  }
})

test('6. bajar el permiso global recorta de inmediato; quitar el proyecto lo desvincula de las conversaciones', () => {
  const { c, reg, s } = fresh()
  const p = reg.add({ path: proj, access: 'write' })
  const conv = s.create({ projects: [{ projectId: p.id, access: 'write' }] })
  assert.strictEqual(P.effectivePermissions(c, conv.id).folders[0].access, 'write')
  reg.setAccess(p.id, 'read')
  assert.strictEqual(P.effectivePermissions(c, conv.id).folders[0].access, 'read')
  reg.remove(p.id)
  assert.deepStrictEqual(s.get(conv.id).projects, []); assert.strictEqual(P.effectivePermissions(c, conv.id).folders.length, 0)
  assert(fs.existsSync(proj)) // el disco no se toca
})

test('7. la autonomía no amplía nada: ninguna conversación escribe y el CLI va en modo plan con Edit denegado', () => {
  const { c, reg, s } = fresh()
  const p = reg.add({ path: proj, access: 'write' })
  for (const autonomy of ['analysis', 'proposal', 'supervised']) {
    const conv = s.create({ autonomy, projects: [{ projectId: p.id, access: 'write' }] })
    const e = P.effectivePermissions(c, conv.id)
    assert.strictEqual(e.writeEnabled, false); assert.strictEqual(e.autonomy, autonomy)
    assert.strictEqual(e.cli.permissionMode, 'plan')
    assert.deepStrictEqual(e.cli.addDirs, [proj])
    assert(e.cli.deny.includes(`Edit(//${proj[0].toLowerCase()}${proj.slice(2).replace(/\\/g, '/')}/**)`), e.cli.deny.join())
    assert.throws(() => P.authorizePath(e, 'a.txt', 'write'), /plan aprobado/)
  }
})

test('8. conversaciones aisladas: cada una solo ve sus carpetas', () => {
  const { c, reg, s } = fresh()
  const a = reg.add({ path: proj }), b = reg.add({ path: otro })
  const c1 = s.create({ projects: [{ projectId: a.id, access: 'read' }] }), c2 = s.create({ projects: [{ projectId: b.id, access: 'read' }] }), c3 = s.create()
  assert.deepStrictEqual(P.effectivePermissions(c, c1.id).cli.addDirs, [proj])
  assert.deepStrictEqual(P.effectivePermissions(c, c2.id).cli.addDirs, [otro])
  assert.deepStrictEqual(P.effectivePermissions(c, c3.id).folders, [])
  assert.throws(() => P.effectivePermissions(c, 'nope'), /no existe/)
})

test('9. authorizePath: dentro sí; fuera, hermana con prefijo, «..», enlace y absolutas ajenas no', () => {
  const { c, reg, s } = fresh()
  const p = reg.add({ path: proj })
  const e = P.effectivePermissions(c, s.create({ projects: [{ projectId: p.id, access: 'read' }] }).id)
  assert.strictEqual(P.authorizePath(e, 'a.txt', 'read'), path.join(proj, 'a.txt'))
  assert.strictEqual(P.authorizePath(e, path.join(proj, 'a.txt'), 'read'), path.join(proj, 'a.txt'))
  for (const bad of [path.join(otro, 'x'), path.join(fuera, 'secreto.txt'), '..\\proj-otro\\x', path.join(proj, '..', 'proj-otro'), 'enlace\\secreto.txt', path.join(proj, 'enlace', 'secreto.txt'), 'C:\\Windows\\win.ini', '', 5, 'x\0'])
    assert.throws(() => P.authorizePath(e, bad, 'read'), undefined, String(bad))
})

test('10. si la carpeta desaparece o cambia de destino, se omite al calcular el efectivo', () => {
  const { c, reg, s } = fresh()
  const d1 = dir('vol1'), d2 = dir('vol2')
  const p1 = reg.add({ path: d1 }), p2 = reg.add({ path: d2 })
  const conv = s.create({ projects: [{ projectId: p1.id, access: 'read' }, { projectId: p2.id, access: 'read' }] })
  assert.strictEqual(P.effectivePermissions(c, conv.id).folders.length, 2)
  fs.rmSync(d1, { recursive: true })
  fs.rmSync(d2, { recursive: true })
  fs.symlinkSync(fuera, d2, 'junction') // misma ruta, otro destino
  const e = P.effectivePermissions(c, conv.id)
  assert.strictEqual(e.folders.length, 0); assert.strictEqual(e.skipped.length, 2)
  assert(e.skipped.some((x) => /ya no existe/.test(x.reason)) && e.skipped.some((x) => /otro sitio/.test(x.reason)))
  assert.deepStrictEqual(e.cli.addDirs, [])
})

test('11. exclusiones de privacidad: proyecto dentro de una carpeta excluida se omite; subcarpeta excluida se deniega', () => {
  const { c, reg, s } = fresh()
  const base = dir('priv'), inner = dir('priv', 'inner'), sub = dir('app', 'secretos'), app = path.dirname(sub)
  const pi = reg.add({ path: inner }), pa = reg.add({ path: app })
  const conv = s.create({ projects: [{ projectId: pi.id, access: 'read' }, { projectId: pa.id, access: 'read' }] })
  X.addExclusion(c, { kind: 'folder', value: base }, [], () => ++clock)
  X.addExclusion(c, { kind: 'folder', value: sub }, [], () => ++clock)
  const e = P.effectivePermissions(c, conv.id)
  assert.deepStrictEqual(e.folders.map((f) => f.path), [app])
  assert(e.skipped.some((x) => x.projectId === pi.id && /privacidad/.test(x.reason)))
  assert.deepStrictEqual(e.denyFolders, [X.normFolder(sub)])
  assert(e.cli.deny.some((d) => d.startsWith('Read(')) && e.cli.deny.some((d) => d.startsWith('Edit(')))
  assert.throws(() => P.authorizePath(e, path.join(sub, 'k.txt'), 'read'), /privacidad|autorizada/)
  dir('app', 'src'); assert(P.authorizePath(e, 'src', 'read'))
})

test('12. los permisos no tocan el resto de tablas pai_* ni shutoki.db', () => {
  const { c, reg, s } = fresh()
  const dump = () => ['pai_facts', 'pai_fact_history', 'pai_episodes', 'pai_observations', 'pai_task_events', 'pai_exclusions', 'pai_exclusion_log', 'pai_meta']
    .map((t) => JSON.stringify(c.prepare(`SELECT * FROM ${t}`).all())).join('|')
  const before = dump()
  const p = reg.add({ path: proj }); P.effectivePermissions(c, s.create({ projects: [{ projectId: p.id, access: 'read' }] }).id)
  assert.strictEqual(dump(), before)
  assert.strictEqual(sha(shutoki), shutokiHash)
})

for (const [name, ok, msg] of results) console.log(`${ok ? 'OK  ' : 'FALLA'} ${name}${ok ? '' : '\n      ' + msg}`)
const bad = results.filter((r) => !r[1]).length
console.log(`\n${results.length - bad}/${results.length} correctas`)
try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* conexiones WAL abiertas en Windows: queda en %TEMP% */ }
process.exit(bad ? 1 : 0)
