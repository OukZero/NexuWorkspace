// Hito 15: modo efectivo, permisos de «Editar» y orden cronológico de mensajes y planes. Sin Electron ni proveedores; todo en
// carpetas temporales. Uso: node tools/test-assistant-modes.js
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')

require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const src = path.join(__dirname, '..', 'src')
const { resolveIntent } = require(path.join(src, 'shared', 'intent.ts'))
const { timeline } = require(path.join(src, 'shared', 'timeline.ts'))
const { decideWrite, createEditSession } = require(path.join(src, 'main', 'features', 'personal', 'conversations', 'directEdit.ts'))

const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'nexu-modos-')))
const dir = (...p) => { const d = path.join(out, ...p); fs.mkdirSync(d, { recursive: true }); return d }
const write = (f, t) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, t), f)
const results = []
const test = (name, fn) => results.push([name, fn])

test('M1. el selector es la fuente de verdad; el texto solo restringe cuando lo pide expresamente', () => {
  for (const t of ['¿cómo funciona el login?', 'Analiza el paquete de conocimiento y reconstruye el esqueleto', 'Revisa y corrige el servicio']) assert.strictEqual(resolveIntent('edit', t).intent, 'edit', t)
  assert.strictEqual(resolveIntent('ask', 'borra todo y crea el proyecto').intent, 'ask')
  assert.strictEqual(resolveIntent('edit', 'no cambies nada, solo dime qué ves').intent, 'ask')
  assert(resolveIntent('edit', 'no cambies nada').note.length > 0, 'la restricción se explica')
})

const w = dir('escritura'), ro = dir('lectura'), nested = dir('escritura', 'docs-lectura')
const roots = [{ path: w, access: 'write' }, { path: ro, access: 'read' }, { path: nested, access: 'read' }]
const verdict = (tool, file) => decideWrite(tool, { file_path: file }, w, roots)

test('P1. permisos por ruta: crear y editar dentro; preguntar para reemplazar; negar fuera, solo lectura, claves y .git', () => {
  write(path.join(w, 'a.txt'), '1')
  assert.strictEqual(verdict('Write', path.join(w, 'sub', 'nuevo.txt')).kind, 'allow')
  assert.strictEqual(verdict('Write', 'relativo.txt').kind, 'allow')
  assert.strictEqual(verdict('Edit', path.join(w, 'a.txt')).kind, 'allow')
  assert.strictEqual(verdict('Write', path.join(w, 'a.txt')).kind, 'ask')
  for (const f of [path.join(out, 'fuera.txt'), path.join(w, '..', 'fuera.txt'), path.join(ro, 'x.txt'), path.join(nested, 'x.txt')]) {
    const v = verdict('Write', f)
    assert(v.kind === 'deny' && v.needsAccess && v.reason.includes(path.basename(f)), `${f}: ${v.reason}`)
  }
  for (const f of ['.env', path.join('.git', 'config'), path.join('.git', 'hooks', 'pre-commit')]) assert.strictEqual(verdict('Write', path.join(w, f)).kind, 'deny', f)
  assert.strictEqual(verdict('Bash', path.join(w, 'x')).kind, 'deny')
})

test('P2. un junction que sale de la carpeta autorizada no sirve para escribir fuera', () => {
  const fuera = dir('destino-externo')
  const link = path.join(w, 'enlace')
  try { fs.symlinkSync(fuera, link, 'junction') } catch { return }
  assert.strictEqual(verdict('Write', path.join(link, 'x.txt')).kind, 'deny')
})

test('P3. la sesión guarda copia antes de cambiar y el informe sale del disco, no de lo que diga el modelo', () => {
  const file = write(path.join(w, 'b.txt'), 'antes')
  const s = createEditSession({ cwd: w, roots, backupDir: path.join(out, 'copias') })
  s.allow(s.decide('Edit', { file_path: file }))
  fs.writeFileSync(file, 'después')
  s.allow(s.decide('Write', { file_path: path.join(w, 'nunca.txt') }))
  s.decide('Write', { file_path: path.join(out, 'fuera.txt') })
  const r = s.report()
  assert(/modificado: .*b\.txt/.test(r) && /no se escribió: .*nunca\.txt/.test(r) && /no permitido/.test(r), r)
  assert.strictEqual(fs.readFileSync(path.join(out, 'copias', '1-b.txt'), 'utf8'), 'antes')
})

// ── orden ──
const msg = (ts, text, extra = {}) => ({ ts, role: 'user', text, ...extra })
const plan = (id, createdAt, request = '') => ({ id, createdAt, request })
const order = (m, p, from) => timeline(m, p, from).map((i) => (i.type === 'plan' ? i.plan.id : i.message.text))

test('O1. A–D: el mensaje posterior queda debajo del plan; dos planes en orden; el estado no mueve la tarjeta', () => {
  const m = [msg(10, 'pide A', { planId: 'A' }), msg(30, 'sigo')]
  assert.deepStrictEqual(order(m, [plan('A', 10)]), ['pide A', 'A', 'sigo'])
  m.push(msg(40, 'pide B', { planId: 'B' }), msg(50, 'otro'))
  const ps = [plan('B', 40), plan('A', 10)]
  assert.deepStrictEqual(order(m, ps), ['pide A', 'A', 'sigo', 'pide B', 'B', 'otro'])
  // aprobar, ejecutar o rechazar cambia el plan, no su lugar
  assert.deepStrictEqual(order(m, ps.map((x) => ({ ...x, state: 'done', updatedAt: 999 }))), order(m, ps))
})
test('O2. plan todavía sin mensaje (llega antes por el evento) y plan revisado o antiguo: por su momento de creación', () => {
  const m = [msg(10, 'uno'), msg(20, 'dos')]
  assert.deepStrictEqual(order(m, [plan('P', 15)]), ['uno', 'P', 'dos'])
  assert.deepStrictEqual(order(m, [plan('P', 25)]), ['uno', 'dos', 'P'])
  // conversaciones generales anteriores: el mensaje se guardaba justo después de crear el plan
  assert.deepStrictEqual(order([msg(10, 'antes'), msg(1001, 'cambia X'), msg(9000, 'después')], [plan('V', 1000, 'cambia X')]), ['antes', 'cambia X', 'V', 'después'])
  assert.deepStrictEqual(order([], [plan('S', 5)]), ['S'])
})
test('O3. G y F: historial largo paginado sin duplicados ni saltos, e idéntico al recargar', () => {
  const m = Array.from({ length: 300 }, (_, i) => msg(i * 10, `m${i}`, i % 50 === 0 ? { planId: `p${i}` } : {}))
  const ps = [0, 50, 100, 150, 200, 250].map((i) => plan(`p${i}`, i * 10))
  const all = order(m, ps)
  assert.strictEqual(all.length, 306)
  assert.strictEqual(new Set(all).size, 306)
  assert.deepStrictEqual(order(m, ps, 240), all.slice(all.indexOf('m240')))
  assert.deepStrictEqual(order(JSON.parse(JSON.stringify(m)), JSON.parse(JSON.stringify(ps)).reverse()), all)
})

let ok = 0
for (const [name, fn] of results) {
  try { fn(); ok++; console.log(`  ok  ${name}`) } catch (e) { console.log(`FALLA ${name}\n      ${String(e.stack || e).split('\n').slice(0, 3).join(' | ')}`) }
}
fs.rmSync(out, { recursive: true, force: true })
console.log(`\n${ok}/${results.length} pruebas correctas`)
process.exit(ok === results.length ? 0 : 1)
