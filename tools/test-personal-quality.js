// Hito 10: calidad del conocimiento, evidencias posteriores, conversaciones del asistente y migraciones.
// Datos sintéticos y bases temporales: `node tools/test-personal-quality.js`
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
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-quality-'))
const S = require(path.join(root, 'schema.ts'))
const { createBrainStore } = require(path.join(root, 'brain/store.ts'))
const { createBrain } = require(path.join(root, 'brain/service.ts'))
const Q = require(path.join(root, 'brain/quality.ts'))

const DAY = 86_400_000
const NOW = Date.now()
let seq = 0
const open = []
const conn = () => { const c = new DatabaseSync(path.join(out, `q${++seq}.db`)); S.migrate(c); open.push(c); return c }
const task = (id, o = {}) => ({ id, title: `Tarea ${id}`, description: '', project: 'Alfa', client: '', folder: '', priority: 'med', estimateMin: 0, status: 'done', recurrence: { type: 'none' }, createdAt: NOW - 3 * DAY, doneAt: NOW - DAY, ...o })
const data = (o = {}) => ({ tasks: [], chats: [], conversations: [], minutes: new Map(), repos: [], plans: [], news: [], excluded: { taskIds: new Set(), projects: new Set() }, now: NOW, ...o })
const user = (text) => ({ role: 'user', text, ts: NOW - DAY })
const ai = (text) => ({ role: 'assistant', text, ts: NOW - DAY })
const edit = (target, ts) => ({ id: `e${ts}`, ts, tool: 'Edit', kind: 'edit', label: 'Editó', target, status: 'ok' })
const run = (ts, status = 'ok', target = 'npm test') => ({ id: `r${ts}`, ts, tool: 'Bash', kind: 'run', label: 'Ejecutó', target, status })
const repo = (id, name, deps = []) => ({ id, name, root: `C:\\repos\\${name}`, deps, scripts: ['test'] })
const setup = (d) => { const s = createBrainStore(conn()); const b = createBrain(s, () => d); b.refresh(); return { s, b } }
const items = (s, kind) => s.list({ kind })
const q = (b, d, i) => b.assessor(d)(i)

const results = []
const test = (name, fn) => results.push([name, fn])

const chat = (id, taskId, messages, activity = []) => ({ convId: id, taskId, messages, activity })

test('procedencia conocida y desconocida; tus palabras sin confirmar no son hechos', () => {
  const d = data({ tasks: [task('t1')], chats: [chat('c1', 't1', [user('Usaremos PostgreSQL para guardar los pedidos.')])] })
  const { s, b } = setup(d)
  const mine = items(s, 'decision')[0]
  const a = q(b, d, mine)
  assert.strictEqual(a.provenance.origin, 'lo escribiste tú')
  assert(a.provenance.where.includes('Tarea t1') && a.provenance.complete)
  assert.strictEqual(a.nature, 'dicho por ti, sin confirmar')
  assert.strictEqual(q(b, d, s.resolve(mine.id, 'confirm')).nature, 'decisión confirmada')
  // registro antiguo sin nada que diga de dónde salió
  s.insert({ kind: 'decision', title: 'vieja', text: 'Guardar registros en disco', project: 'alfa', origin: 'derived', confidence: 0.9, evidence: {}, terms: [], dedupe: 'vieja' })
  const old = q(b, d, items(s, 'decision').find((i) => i.title === 'vieja'))
  assert.strictEqual(old.nature, 'procedencia desconocida')
  assert.strictEqual(old.confidence, 'sin determinar')
  assert(old.reasons[0].includes('no consta'))
})

test('código 0 no es verificación: pruebas superadas frente a verificado', () => {
  const chats = [chat('c1', 't1', [user('Añade la función de totales.')], [edit('src/a.js', 10), run(20)])]
  const d = data({ tasks: [task('t1')], chats })
  const { s, b } = setup(d)
  const a = q(b, d, items(s, 'solution')[0])
  assert.strictEqual(a.verification, 'pruebas')
  assert(a.verificationNote.includes('No consta qué comportamiento'))
  assert(a.missing.some((m) => m.what === 'Resultado confirmado'))
  const d2 = data({ tasks: [task('t1')], chats: [chat('c1', 't1', [user('Perfecto, ya funciona.')], [edit('src/a.js', 10), run(20)])] })
  const two = setup(d2)
  assert.strictEqual(q(two.b, d2, items(two.s, 'solution')[0]).verification, 'verificado')
})

test('un plan aplicado con pruebas superadas no queda como verificado', () => {
  const d = data({ repos: [repo(1, 'Alfa')], plans: [{ id: 'p1', convId: 'x', repoId: 1, request: 'Ordenar la lista', state: 'done', applied: true, files: ['src/l.js'], checks: [{ label: 'pruebas', ok: true }] }] })
  const { s, b } = setup(d)
  assert.strictEqual(q(b, d, items(s, 'solution')[0]).verification, 'pruebas')
})

test('solución incompleta: dice qué falta sin inventarlo', () => {
  const d = data({ tasks: [task('t1', { sessions: [{ ts: NOW - DAY, convId: 'c1', title: 't', done: ['Se corrigió el redondeo'], decisions: [], pending: ['Revisar el informe'], files: [], branch: '' }] })] })
  const { s, b } = setup(d)
  const a = q(b, d, items(s, 'solution')[0])
  assert.strictEqual(a.verification, 'sin-evidencia')
  for (const what of ['Descripción del problema', 'Archivos afectados', 'Pruebas', 'Trabajo pendiente']) assert(a.missing.some((m) => m.what === what && m.why), what)
})

test('una prueba que falla después cuestiona la afirmación y la relaciona, sin borrarla', () => {
  const chats = [chat('c1', 't1', [user('Calcula los totales.')], [edit('src/a.js', 10), run(20)])]
  const d = data({ tasks: [task('t1')], chats })
  const { s, b } = setup(d)
  const sol = items(s, 'solution')[0]
  s.resolve(sol.id, 'confirm')
  d.tasks.push(task('t2', { status: 'doing' }))
  d.chats.push(chat('c2', 't2', [user('Cambia el redondeo.')], [edit('src/a.js', 30), run(40, 'error')]))
  b.refresh()
  const kept = s.get(sol.id)
  assert.strictEqual(kept.status, 'confirmed')
  const a = q(b, d, kept)
  assert.strictEqual(a.verification, 'cuestionado')
  assert.strictEqual(a.freshness.state, 'revisar')
  assert(a.reuse.startsWith('Solo como pista'))
  assert(s.linksOf(`knowledge:${sol.id}`).some((l) => l.type === 'contradicts' && l.dst === 'conv:c2'))
  assert(b.context('¿qué solución aplicamos a los totales?', { taskId: 't2' }).text.includes('CUESTIONADO'))
  d.chats[1].activity.push(run(50))
  b.refresh()
  assert.notStrictEqual(q(b, d, s.get(sol.id)).verification, 'cuestionado')
  assert(!s.linksOf(`knowledge:${sol.id}`).some((l) => l.type === 'contradicts'))
})

test('contradicción, diferencia entre proyectos y de versiones; nada se resuelve solo', () => {
  const s = createBrainStore(conn())
  const put = (text, project, dedupe) => { s.insert({ kind: 'decision', title: text, text, project, taskId: dedupe, origin: 'derived', confidence: 0.6, evidence: { quote: text, detection: 'frase tuya en el chat' }, terms: [], dedupe }); return s.list().find((i) => i.title === text) }
  const a = put('Usaremos PostgreSQL para guardar los pedidos', 'alfa', 'a')
  const b = put('No usaremos PostgreSQL para guardar los pedidos', 'alfa', 'b')
  const c = put('Usaremos MariaDB para guardar los pedidos', 'beta', 'c')
  const v1 = put('Compilamos el servicio de pagos con Java 17', 'alfa', 'd')
  const v2 = put('Compilamos el servicio de pagos con Java 21', 'alfa', 'e')
  assert.strictEqual(Q.relate(a, b), 'contradicción posible')
  assert.strictEqual(Q.relate(a, c), 'diferencia entre proyectos')
  assert.strictEqual(Q.relate(v1, v2), 'diferencia de versiones')
  s.resolve(a.id, 'confirm')
  assert.throws(() => s.resolve(b.id, 'confirm'), /Contradice/)
  assert.strictEqual(s.get(a.id).status, 'confirmed')
  s.resolve(b.id, 'confirm', { resolution: 'replace' })
  assert.strictEqual(s.get(a.id).status, 'obsolete')
  assert(s.history(a.id).length >= 3, 'el historial se conserva')
  const d = data()
  assert.strictEqual(q(createBrain(s, () => d), d, s.get(a.id)).freshness.state, 'obsoleto')
})

test('lo antiguo se marca para revisar', () => {
  const d = data({ tasks: [task('t1')], chats: [chat('c1', 't1', [user('Usaremos colas para los correos.')])] })
  const { s, b } = setup(d)
  const i = items(s, 'decision')[0]
  const later = { ...d, now: NOW + 400 * DAY }
  assert.strictEqual(q(b, later, i).freshness.state, 'revisar')
})

test('recomendación: distingue lo comprobado de lo pendiente', () => {
  const d = data({ repos: [repo(1, 'Alfa', [{ name: 'electron', version: '^42.0.0' }])] })
  const s = createBrainStore(conn())
  s.insert({ kind: 'recommendation', title: 'electron', text: 'Hay electron 43', project: 'alfa', repoId: 1, origin: 'external', confidence: 0.6, evidence: { tech: 'electron', declared: '^42.0.0', latest: '43.0.0', source: { name: 'Blog', url: 'https://example.org/e' } }, terms: [], dedupe: 'r' })
  const a = q(createBrain(s, () => d), d, s.list()[0])
  assert.strictEqual(a.nature, 'recomendación externa')
  assert.strictEqual(a.verification, 'no-aplica')
  assert(a.missing.some((m) => m.what === 'Compatibilidad con el proyecto'))
  assert(a.missing.some((m) => m.what === 'Vulnerabilidades'))
  assert(!a.missing.some((m) => m.what === 'Versión actual'))
})

test('conversaciones del asistente: lo tuyo y lo aceptado entran como propuestas; lo que solo dijo la IA, no', () => {
  const d = data({ conversations: [{ id: 'k1', title: 'Arquitectura', project: 'alfa', repoId: 0, messages: [
    ai('Te propongo usar Redis para las sesiones.'),
    user('Vale, adelante'),
    ai('También recomiendo migrar todo a microservicios.'),
    user('¿Y cuánto costaría eso?'),
    user('Prefiero registrar los errores en formato JSON.'),
    user('El acceso es password=Sup3rSecreta123, usaremos ese.')
  ] }] })
  const { s, b } = setup(d)
  const found = items(s, 'decision')
  assert.strictEqual(found.length, 2)
  assert(found.every((i) => i.status === 'pending' && i.convId === 'k1' && !i.taskId))
  const accepted = found.find((i) => i.text.includes('Redis'))
  assert.strictEqual(accepted.origin, 'model')
  assert.strictEqual(q(b, d, accepted).nature, 'propuesta')
  assert.strictEqual(q(b, d, found.find((i) => i.text.includes('JSON'))).nature, 'dicho por ti, sin confirmar')
  assert(!JSON.stringify(found).includes('microservicios') && !JSON.stringify(found).includes('Sup3rSecreta'))
  d.conversations = []
  b.refresh()
  assert.strictEqual(items(s, 'decision').filter((i) => i.status === 'pending').length, 0, 'sin fuente, lo pendiente se retira')
})

test('proyecto excluido: sus conversaciones no generan nada', () => {
  const d = data({ excluded: { taskIds: new Set(), projects: new Set(['alfa']) }, conversations: [{ id: 'k1', title: 'x', project: 'alfa', repoId: 0, messages: [user('Usaremos Redis para las sesiones.')] }] })
  const { s } = setup(d)
  assert.strictEqual(s.list().length, 0)
})

test('otro proyecto: explica por qué, qué cambia y cómo se puede reutilizar', () => {
  const deps = (v) => [{ name: 'react', version: v }]
  const d = data({ repos: [repo(1, 'Alfa', deps('^17.0.0')), repo(2, 'Beta', deps('^19.0.0'))], tasks: [task('t1'), task('t2', { project: 'Beta', status: 'doing', title: 'Paginación del listado de clientes' })], chats: [chat('c1', 't1', [user('Para la paginación del listado de clientes usaremos cursores.')])] })
  const { s, b } = setup(d)
  s.resolve(items(s, 'decision')[0].id, 'confirm')
  const text = b.context('¿cómo resolvimos algo parecido a la paginación del listado de clientes?', { taskId: 't2' }).text
  assert(text.includes('otro proyecto: alfa'), text)
  assert(/versiones: react 17\.0\.0 → 19\.0\.0/.test(text), text)
  assert(/adaptar y validar|compruébalo|Revísalas/.test(text))
})

test('reconoce que no tiene información suficiente o confirmada', () => {
  const empty = setup(data())
  assert(empty.b.context('¿qué decidimos sobre la facturación?').text.includes('No hay conocimiento registrado'))
  const d = data({ tasks: [task('t1')], chats: [chat('c1', 't1', [user('Usaremos facturación por lotes nocturnos.')])] })
  const one = setup(d)
  assert(one.b.context('¿qué decidimos sobre la facturación por lotes?', { taskId: 't1' }).text.includes('Nada de lo anterior está confirmado'))
})

test('migraciones: desde versiones anteriores conserva ids, relaciones e historial, y repetirlas no cambia nada', () => {
  for (const from of [1, 8, 11, 12]) {
    const c = new DatabaseSync(path.join(out, `m${from}.db`))
    open.push(c)
    S.migrate(c, S.MIGRATIONS.filter((m) => m.version <= from))
    if (from >= 12) {
      c.prepare("INSERT INTO pai_knowledge (id, kind, title, text, origin, status, dedupe, created_at, updated_at) VALUES (7,'solution','t','texto','derived','confirmed','d7',1,2)").run()
      c.prepare("INSERT INTO pai_knowledge_history (knowledge_id, at, action) VALUES (7, 1, 'confirm')").run()
      c.prepare("INSERT INTO pai_links (type, src, dst, provenance, created_at, updated_at) VALUES ('belongs_to','knowledge:7','user:me','derived',1,1)").run()
    }
    assert.strictEqual(S.migrate(c), S.LATEST_SCHEMA)
    assert.strictEqual(S.migrate(c), S.LATEST_SCHEMA)
    if (from >= 12) {
      const s = createBrainStore(c)
      assert.strictEqual(s.get(7).text, 'texto')
      assert.strictEqual(s.history(7).length, 1)
      assert.strictEqual(s.linksOf('knowledge:7').length, 1)
      s.insert({ kind: 'decision', title: 'n', text: 'nuevo', project: '', origin: 'derived', confidence: 1, evidence: {}, terms: [], dedupe: 'n' })
      assert(s.list().some((i) => i.id === 8), 'el contador de ids continúa')
    }
  }
})

test('migración interrumpida: no deja nada a medias y se puede reintentar', () => {
  const c = new DatabaseSync(path.join(out, 'rota.db'))
  open.push(c)
  S.migrate(c, S.MIGRATIONS.filter((m) => m.version <= 12))
  c.prepare("INSERT INTO pai_knowledge (kind, title, text, origin, status, dedupe, created_at, updated_at) VALUES ('solution','t','texto','derived','pending','d',1,1)").run()
  const broken = [...S.MIGRATIONS.filter((m) => m.version <= 12), { ...S.MIGRATIONS.find((m) => m.version === 13), apply: () => { throw new Error('corte') } }]
  assert.throws(() => S.migrate(c, broken), /corte/)
  assert.strictEqual(S.peekVersion(c), 12)
  assert.strictEqual(c.prepare('SELECT count(*) AS n FROM pai_knowledge').get().n, 1)
  assert.strictEqual(S.migrate(c), S.LATEST_SCHEMA)
  assert.strictEqual(c.prepare('SELECT count(*) AS n FROM pai_knowledge').get().n, 1)
})

let failed = 0
for (const [name, fn] of results) {
  try { fn() } catch (e) { failed++; console.log('FALLO', name, '\n ', e.message) }
}
for (const c of open) try { c.close() } catch {}
try { fs.rmSync(out, { recursive: true, force: true }) } catch {}
console.log(`${results.length - failed}/${results.length} pruebas superadas`)
process.exit(failed ? 1 : 0)
