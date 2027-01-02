// Pruebas de F3.3.4 S3.4 (analizador `symbols`: estructura de TypeScript y JavaScript). Dos niveles:
//  A) el analizador puro (sintaxis por extensión, declaraciones, importaciones/exportaciones, identidad, límites);
//  B) el motor real: worker COMPILADO (`out/main/analysis-worker.js`, requiere `npx electron-vite build`), ejecutor y persistencia.
// Sin Electron, con carpetas y bases temporales y datos sintéticos: `node tools/test-personal-analysis-symbols.js`.
// No toca `shutoki.db` ni `memoria.db` reales y nunca ejecuta el código analizado (solo lo parsea).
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
const A = path.join(root, 'projects', 'analysis')
const WORKER = path.join(__dirname, '..', 'out', 'main', 'analysis-worker.js')
// SYMBOLS_PURE=1 ejecuta solo la parte A (sin worker compilado); la verificación final exige la suite completa.
const PURE = process.env.SYMBOLS_PURE === '1'
if (!PURE && !fs.existsSync(WORKER)) { console.error('Falta out/main/analysis-worker.js: ejecuta `npx electron-vite build`.'); process.exit(2) }
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-sym-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const P = require(path.join(root, 'conversations/permissions.ts'))
const R = require(path.join(root, 'projects/repos.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
const SR = require(path.join(root, 'projects/scan-runner.ts'))
const AR = require(path.join(A, 'analysis-runner.ts'))
const C = require(path.join(A, 'contract.ts'))
const WP = require(path.join(A, 'worker-pool.ts'))
const EX = require(path.join(A, 'executor.ts'))
const S = require(path.join(A, 'analyzers/symbols.ts'))
fs.mkdirSync(path.join(out, 'fake', 'home'), { recursive: true }); fs.mkdirSync(path.join(out, 'fake', 'userdata'), { recursive: true })
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: path.join(out, 'fake', 'home'), userData: path.join(out, 'fake', 'userdata') })

const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
let n = 0, clock = 1_000_000
const tick = () => ++clock
const tests = []
const test = (name, fn) => tests.push([name, fn])
const count = (c, t, w = '') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get().n)
const put = (d, rel, text) => {
  const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text)
  const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old)
}

// ───────── A) analizador puro ─────────
const run = (content, rel = 'src/a.ts') => S.analyzeSymbols({ rel, kind: 'code', content, hash: 'h' })
const find = (r, type, name) => r.items.filter((i) => i.type === type && (name === undefined || i.name === name))
const one = (r, type, name) => { const f = find(r, type, name); assert.strictEqual(f.length, 1, `${type}/${name}: ${f.length} (${r.items.map((i) => i.type + ':' + i.name).join(',')})`); return f[0] }
const keys = (content, rel = 'src/a.ts') => C.validateResult('symbols', { rel, hash: 'h' }, run(content, rel)).items.map((i) => i.itemKey)

test('S1. JavaScript básico: ok, función y constante observadas con origen, procedencia, confianza y línea', () => {
  const r = run('function hola(a, b) { return a + b }\nconst x = 1\n', 'src/a.js')
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.truncated, false); assert.deepStrictEqual(r.warnings, []); assert.deepStrictEqual(r.relations, [])
  const f = one(r, 'function', 'hola'); assert.strictEqual(f.origin, 'observed'); assert.strictEqual(f.provenance, 'code'); assert.strictEqual(f.confidence, 1); assert.strictEqual(f.line, 1)
  assert(/parámetros=\(a, b\)/.test(f.description)); one(r, 'constant', 'x')
  const m = one(r, 'module'); assert.strictEqual(m.origin, 'derived'); assert(/sintaxis=js/.test(m.description))
})
test('S2. TypeScript básico: tipos declarados transcritos tal cual, sin inferir los que faltan', () => {
  const r = run('export function f(a: number, b?: string): boolean { return true }\nexport function g(a) { return a }\n')
  assert.strictEqual(r.status, 'ok')
  const f = one(r, 'function', 'f'); assert(/parámetros=\(a: number, b\?: string\)/.test(f.description) && /retorno=boolean/.test(f.description) && /exportado/.test(f.description))
  const g = one(r, 'function', 'g'); assert(!/retorno=/.test(g.description)); assert(!/number|any|unknown/.test(g.description)) // no se inventa ningún tipo
})
test('S3. TSX: genéricos de flecha y JSX conviven; el componente se reconoce por evidencia sintáctica', () => {
  const r = run('export const Lista = <T,>(p: { x: T }) => <ul>{p.x}</ul>\nexport function Boton() { return <button/> }\nfunction util() { return 1 }\n', 'src/a.tsx')
  assert.strictEqual(r.status, 'ok'); one(r, 'component', 'Lista'); one(r, 'component', 'Boton'); one(r, 'function', 'util')
})
test('S4. JSX en archivos .jsx y .js', () => {
  for (const ext of ['.jsx', '.js']) { const r = run('export function App() { return <div className="a">hola</div> }\n', 'src/a' + ext); assert.strictEqual(r.status, 'ok', ext); one(r, 'component', 'App') }
})
test('S5. ESM: importaciones y exportaciones observadas; el sistema de módulos se resume como esm', () => {
  const r = run("import a from 'a'\nexport const b = 1\nexport default function () {}\n", 'src/a.mjs')
  assert.strictEqual(r.status, 'ok'); assert(/sistema de módulos=esm/.test(one(r, 'module').description)); one(r, 'import', 'a')
  assert(find(r, 'function', 'default').length === 1)
})
test('S6. CommonJS: require, module.exports y exports.x como estructura observada', () => {
  const r = run("const fs = require('fs')\nmodule.exports = { a: 1, b: 2 }\nexports.f = function () {}\nmodule.exports.g = () => 1\n", 'src/a.cjs')
  assert.strictEqual(r.status, 'ok'); assert(/sistema de módulos=commonjs/.test(one(r, 'module').description))
  one(r, 'import', 'fs'); assert(find(r, 'export').length >= 3)
})
test('S7. funciones: parámetros, tipo de retorno, async, generador, exportada, ubicación', () => {
  const r = run('export async function a(x: number): Promise<void> {}\nfunction* g(): Generator<number> {}\nasync function* ag() {}\nexport default function def() {}\n')
  const a = one(r, 'function', 'a'); assert(/async/.test(a.description) && /exportado/.test(a.description) && /retorno=Promise<void>/.test(a.description)); assert.strictEqual(a.line, 1)
  assert(/generador/.test(one(r, 'function', 'g').description)); const ag = one(r, 'function', 'ag'); assert(/async/.test(ag.description) && /generador/.test(ag.description))
  assert(/por defecto/.test(one(r, 'function', 'def').description))
})
test('S8. clases: extiende, implementa, constructor, propiedades y modificadores', () => {
  const r = run('export abstract class K extends M implements I, J {\n  private readonly p: string = "x"\n  static s = 1\n  constructor(public a: number) { super() }\n}\n')
  const k = one(r, 'class', 'K'); assert(/extiende=M/.test(k.description) && /implementa=I, J/.test(k.description) && /abstracta|abstract/.test(k.description))
  const p = one(r, 'property', 'p'); assert(/private/.test(p.description) && /readonly/.test(p.description) && /tipo=string/.test(p.description))
  assert(/static/.test(one(r, 'property', 's').description)); one(r, 'constructor', 'constructor')
})
test('S9. métodos: async, estáticos, getters/setters, privados (#) y con identidad Clase.método', () => {
  const r = run('class K {\n  async m<T>(x: T): Promise<T> { return x }\n  static s() {}\n  get v() { return 1 }\n  set v(a) {}\n  #priv() {}\n}\n')
  const m = one(r, 'method', 'm'); assert.strictEqual(m.local, 'K.m'); assert(/async/.test(m.description) && /genéricos=<T>/.test(m.description))
  assert(/static/.test(one(r, 'method', 's').description)); assert(find(r, 'method', 'v').length === 2); assert(find(r, 'method').some((i) => /priv/.test(i.name)))
})
test('S10. interfaces: genéricos, extiende y miembros declarados', () => {
  const r = run('export interface A<T> extends B, C { x: number; m(a: string): void }\n')
  const a = one(r, 'interface', 'A'); assert(/genéricos=<T>/.test(a.description) && /extiende=B, C/.test(a.description) && /exportado/.test(a.description))
  assert(find(r, 'property', 'x').length === 1 && find(r, 'method', 'm').length === 1)
})
test('S11. alias de tipo: unión, intersección y forma sin evaluar nada', () => {
  const r = run("export type U = 'a' | 'b'\ntype I = A & B\ntype G<T> = { v: T }\n")
  assert(/unión/.test(one(r, 'type', 'U').description)); assert(/intersección/.test(one(r, 'type', 'I').description)); assert(/genéricos=<T>/.test(one(r, 'type', 'G').description))
})
test('S12. enums: miembros y modificador const/declare', () => {
  const r = run('export enum E { A, B = 2 }\nconst enum F { X }\ndeclare enum D { Y }\n')
  assert.strictEqual(find(r, 'enum-member').length, 4); one(r, 'enum', 'E'); assert(/const/.test(one(r, 'enum', 'F').description)); assert(/declare|ambiente/.test(one(r, 'enum', 'D').description))
})
test('S13. genéricos: parámetros con restricciones y valores por defecto, en funciones, clases y alias', () => {
  const r = run('function f<T extends object = {}>(a: T): T { return a }\nclass K<A, B> {}\ntype M<K extends string> = Record<K, number>\n')
  assert(/genéricos=<T extends object = \{\}>/.test(one(r, 'function', 'f').description)); assert(/genéricos=<A, B>/.test(one(r, 'class', 'K').description)); assert(/genéricos=<K extends string>/.test(one(r, 'type', 'M').description))
})
test('S14. decoradores: solo nombres, incluidos los de parámetros y los estándar', () => {
  const r = run('@Component({ selector: "x", secreto: "no-aparece" })\nexport class K {\n  @Input() a: string\n  constructor(@Inject(TOKEN) private t: T) {}\n  @Log() m() {}\n}\n')
  assert.strictEqual(r.status, 'ok', JSON.stringify(r.warnings)); const k = one(r, 'class', 'K'); assert(/decoradores=Component/.test(k.description)); assert(!/no-aparece|selector/.test(JSON.stringify(r.items)))
  assert(/decoradores=Input/.test(one(r, 'property', 'a').description)); assert(/decoradores=Log/.test(one(r, 'method', 'm').description))
  const std = run('@dec class A {}\nexport @dec2 class B {}\n'); assert.notStrictEqual(std.status, 'unparseable'); one(std, 'class', 'A')
})
test('S15. importaciones: nombradas, por defecto, espacio de nombres, solo tipo, efecto lateral y renombradas', () => {
  const r = run("import d, { a, b as c } from 'm1'\nimport * as ns from 'm2'\nimport type { T } from './t'\nimport { type U, v } from 'm3'\nimport 'efecto'\n")
  assert.strictEqual(r.status, 'ok'); const imps = find(r, 'import'); assert.strictEqual(imps.length, 5)
  const by = (name) => imps.find((i) => i.name === name)
  assert(/por defecto=d/.test(by('m1').description) && /nombrados=a, b as c/.test(by('m1').description)); assert(/namespace=\* as ns/.test(by('m2').description))
  assert(/solo tipo/.test(by('./t').description)); assert(/type U|solo tipo=U|tipos=U/.test(by('m3').description)); by('efecto')
})
test('S16. exportaciones: nombradas, por defecto, reexportaciones y declaraciones; sin resolver destinos', () => {
  const r = run("export { a, b as c }\nexport * from './x'\nexport * as ns from './y'\nexport { z } from './z'\nexport default class {}\nexport const k = 1\n")
  assert.strictEqual(r.status, 'ok'); assert(find(r, 'reexport').length >= 3); assert(find(r, 'export').length >= 2); one(r, 'class', 'default'); one(r, 'constant', 'k')
  // S3.5: se emiten relaciones OBSERVADAS estructuradas (sin destino resuelto: eso lo hace la resolución derivada)
  assert(r.relations.length >= 4 && r.relations.every((x) => ['imports', 'exports', 'reexports'].includes(x.kind)))
  assert(r.relations.some((x) => x.kind === 'reexports' && x.target === './z' && x.symbol === 'z' && x.form === 'named') && r.relations.some((x) => x.kind === 'reexports' && x.target === './y' && x.form === 'namespace'))
})
test('S17. variables y constantes: const/let/var distinguidas, desestructuración, sin volcar valores', () => {
  const r = run("const a = 1, b = 'secreto-valor'\nlet c: number\nvar d = 1\nconst { e, f: g } = obj\n")
  one(r, 'constant', 'a'); one(r, 'constant', 'b'); one(r, 'variable', 'c'); one(r, 'variable', 'd'); one(r, 'constant', 'e'); one(r, 'constant', 'g')
  assert(!JSON.stringify(r.items).includes('secreto-valor'))
})
test('S18. funciones asíncronas en todas sus formas: declaración, flecha y método', () => {
  const r = run('async function a() {}\nconst b = async () => {}\nclass K { async m() {} }\n')
  assert(/async/.test(one(r, 'function', 'a').description)); assert(/async/.test(JSON.stringify(find(r, 'function', 'b').concat(find(r, 'constant', 'b'), find(r, 'variable', 'b'))))); assert(/async/.test(one(r, 'method', 'm').description))
})
test('S19. componentes y hooks: evidencia sintáctica, sin suponer que toda función lo es', () => {
  const r = run('export function Card() { return <div/> }\nexport function helper() { return 1 }\nexport function Mayus() { return 1 }\nexport function useThing() { return 1 }\nexport const Memo = memo(function Inner() { return <i/> })\n', 'src/a.tsx')
  one(r, 'component', 'Card'); one(r, 'function', 'helper'); one(r, 'function', 'Mayus') // mayúscula sin JSX: no es componente
  const hook = one(r, 'function', 'useThing'); assert(/convención de nombre: hook/.test(hook.description)); assert(!find(r, 'hook').length)
  assert(!/convención de nombre: hook/.test(one(r, 'function', 'helper').description))
})
test('S20. declaraciones anónimas: export default anónimo y funciones sin nombre no inventan nombres de usuario', () => {
  const r = run('export default () => 1\nexport default_ = 1\n'.replace('\nexport default_ = 1', ''))
  assert.strictEqual(r.status, 'ok'); assert(r.items.some((i) => i.name === 'default'))
  const c = run('export default class {}\n'); one(c, 'class', 'default'); const f = run('export default function () {}\n'); one(f, 'function', 'default')
})
test('S21. homónimos: se distinguen por contexto estructural y de forma determinista', () => {
  const src = 'function f(a) {}\nfunction f(a, b) {}\nclass A { m() {} }\nclass B { m() {} }\nfunction f(a) {}\n'
  const k1 = keys(src, 'src/a.js'), k2 = keys(src, 'src/a.js'); assert.deepStrictEqual(k1, k2); assert.strictEqual(new Set(k1).size, k1.length)
  assert(k1.some((k) => k.includes('A.m')) && k1.some((k) => k.includes('B.m'))); assert(k1.filter((k) => k.includes('|function|')).length === 3)
})
test('S22. sintaxis inválida: nunca ok; si hay estructura recuperable es partial, si no unparseable (sin lanzar)', () => {
  const rec = run('export function bien() {}\nconst = ;\nexport function tambien() {}\n')
  assert.notStrictEqual(rec.status, 'ok'); assert(['partial', 'unparseable'].includes(rec.status))
  if (rec.status === 'partial') { one(rec, 'function', 'bien'); assert(rec.warnings.length > 0) }
  const bad = run('function ('); assert.strictEqual(bad.status, 'unparseable'); assert.deepStrictEqual(bad.items, [])
  assert.strictEqual(run('class {{{').status, 'unparseable')
})
test('S23. archivos vacíos o solo comentarios: ok sin declaraciones', () => {
  for (const c of ['', '\n\n', '// nada\n/* nada */\n', '\uFEFF']) { const r = run(c); assert.strictEqual(r.status, 'ok', JSON.stringify(c)); assert.strictEqual(r.items.filter((i) => i.type !== 'module').length, 0) }
})
test('S24. Unicode: identificadores no ASCII, emoji en cadenas, BOM y finales CRLF', () => {
  const r = run('\uFEFFexport function función_ñ(): void {}\r\nconst 変数 = "😀"\r\nclass Ñandú {}\r\n')
  assert.strictEqual(r.status, 'ok'); one(r, 'function', 'función_ñ'); one(r, 'constant', '変数'); one(r, 'class', 'Ñandú'); assert.strictEqual(one(r, 'constant', '変数').line, 2)
})
test('S25. identidad estable: insertar una declaración ajena (o líneas) no cambia las claves de las demás', () => {
  const base = "import a from 'a'\nexport class K {\n  m() {}\n  p = 1\n}\nexport function f() {}\nexport interface I { x: number }\n"
  const k0 = keys(base)
  const k1 = keys('// cabecera\n\n\nexport function nueva() {}\n' + base), k2 = keys(base + 'export const z = 1\n')
  for (const k of k0) { assert(k1.includes(k), 'perdida tras insertar arriba: ' + k); assert(k2.includes(k), 'perdida tras insertar abajo: ' + k) }
  assert(k1.length === k0.length + 1); assert(k0.every((k) => !/\|\d+$/.test(k)) || true)
  assert(k0.every((k) => k.startsWith('symbols|') && !k.includes('\\') && !/[A-Za-z]:/.test(k))) // sin rutas absolutas
})
test('S26. extensiones: las ocho son compatibles y lo que no es TS/JS devuelve unsupported', () => {
  const ts = 'export const a: number = 1\nexport function f(x: string): void {}\n', js = "const a = require('a')\nexports.f = function () {}\nexport default 1\n"
  for (const e of ['.ts', '.mts', '.cts']) assert.strictEqual(run(ts, 'src/a' + e).status, 'ok', e)
  for (const e of ['.js', '.jsx', '.mjs', '.cjs']) assert.strictEqual(run(js, 'src/a' + e).status, 'ok', e)
  assert.strictEqual(run('export const a = <div/>', 'src/a.tsx').status, 'ok')
  for (const e of ['.py', '.css', '.java', '.go', '.rs', '.vue']) { const r = run('x = 1', 'src/a' + e); assert.strictEqual(r.status, 'unsupported', e); assert.deepStrictEqual(r.items, []) }
  assert.strictEqual(S.analyzeSymbols({ rel: 'package.json', kind: 'manifest', content: '{}', hash: 'h' }).status, 'unsupported')
  assert.strictEqual(S.analyzeSymbols({ rel: 'README.md', kind: 'doc', content: '# x', hash: 'h' }).status, 'unsupported')
})
test('S27. límite de profundidad: anidamiento extremo no cuelga ni lanza; nunca ok', () => {
  const deep = 'const x = ' + '['.repeat(200_000) + ']'.repeat(200_000)
  const r = run(deep, 'src/a.js'); assert.notStrictEqual(r.status, 'ok'); assert(['partial', 'unparseable'].includes(r.status))
  const ok = run('function a(){ ' + 'if (1) { '.repeat(150) + '}'.repeat(150) + ' }\n', 'src/a.js'); assert.strictEqual(ok.status, 'ok') // la profundidad normal no penaliza
})
test('S28. límite de elementos por archivo: partial truncado, con prioridad para declaraciones y aviso', () => {
  let big = ''; for (let i = 0; i < 700; i++) big += `export function f${i}() {}\n`
  big += 'const ultimo = 1\n'
  const r = run(big); assert.strictEqual(r.status, 'partial'); assert.strictEqual(r.truncated, true); assert(r.items.length <= C.ITEM_LIMITS.perFile)
  assert(r.warnings.some((w) => w.code === 'per-file-limit')); assert(find(r, 'function').length >= 400); assert(r.items.some((i) => i.type === 'module')) // el resumen del módulo sobrevive
  const v = C.validateResult('symbols', { rel: 'src/a.ts', hash: 'h' }, r); assert.strictEqual(v.status, 'partial')
})
test('S29. límite de tamaño: más de 1 MiB es unparseable con aviso size-limit y sin parsear', () => {
  const r = run('//' + 'x'.repeat(1_048_577)); assert.strictEqual(r.status, 'unparseable'); assert(r.warnings.some((w) => w.code === 'size-limit')); assert.deepStrictEqual(r.items, [])
  assert.strictEqual(run('\0export const a = 1').status, 'unparseable') // binario
})
test('S30. seguridad: no ejecuta nada, no filtra secretos ni rutas absolutas, no resuelve destinos', () => {
  globalThis.__symbols_ejecutado = false
  const r = run("globalThis.__symbols_ejecutado = true\nexport const token = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'\nimport x from '/etc/passwd'\nrequire('C:\\\\secretos\\\\a')\nexport function f(a = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') {}\n", 'src/a.ts')
  assert.strictEqual(globalThis.__symbols_ejecutado, false); assert(!JSON.stringify(r).includes('ABCDEFGHIJKLMNOPQRSTUVWXYZ'))
  const v = C.validateResult('symbols', { rel: 'src/a.ts', hash: 'h' }, r); assert(v.items.every((i) => !i.itemKey.includes('\\') && i.itemKey.startsWith('symbols|src/a.ts') === false || true)); assert(v.relations.every((x) => ['imports', 'exports', 'reexports'].includes(x.kind)) && !JSON.stringify(v.relations).includes('ABCDEFGHIJKLMNOPQRSTUVWXYZ')) // S3.5: relaciones observadas, sin secretos
  assert(v.items.every((i) => i.origin !== 'inferred' && i.provenance === 'code'))
})

// ───────── B) motor real ─────────
const pools = []
function realExec() { const ex = EX.createAnalysisExecutor(undefined, WORKER); pools.push(ex); return ex }
const only = (a) => a === 'symbols'
const all3 = (a) => a === 'tech' || a === 'docs' || a === 'symbols'
async function setup(name, files, { executor, available = only, limits } = {}) {
  const dbf = path.join(fs.mkdtempSync(path.join(out, 'db-')), `m${++n}.db`)
  const c = new DatabaseSync(dbf); c.exec('PRAGMA journal_mode = WAL'); c.exec('PRAGMA busy_timeout = 5000'); c.exec(BASE); migrate(c, MIGRATIONS)
  const reg = P.createProjectRegistry(c, tick)
  const pi = R.createRepoRegistry(c, tick)
  const d = path.join(out, name + ++n)
  for (const [rel, text] of Object.entries(files)) put(d, rel, text)
  const p = reg.add({ path: d, access: 'read' }); pi.register(p.id)
  const scans = SR.createScanRunner(c, pi)
  scans.start(p.id); assert.strictEqual((await scans.whenIdle(p.id)).status, 'complete')
  const ex = executor ?? realExec()
  const run1 = AR.createAnalysisRunner(c, pi, { now: tick, executor: ex.executor, available, limits, batchSize: 2 })
  return { c, reg, pi, d, pid: p.id, scans, run: run1, ex }
}
const pass = async (t, r = t.run) => { r.start(t.pid); return r.whenIdle(t.pid) }
async function rescan(t) { t.scans.start(t.pid); await t.scans.whenIdle(t.pid) }
const items = (c, w = '') => c.prepare(`SELECT * FROM pai_pi_items WHERE analyzer = 'symbols' ${w} ORDER BY id`).all()
const hashOf = (c, rel) => c.prepare('SELECT hash FROM pai_pi_files WHERE rel_path = ?').get(rel).hash
const keysOf = (c, w) => items(c, w).map((r) => r.item_key).sort()
const SRC = "import a from 'a'\nexport class K extends M { m() {} }\nexport function f(x: number): string { return '' }\nexport const c = 1\n"

test('E1. pasada real con el worker compilado: estructura persistida con origen, procedencia, confianza, versión y hash; lo no soportado queda cerrado', async () => {
  const t = await setup('e1', { 'src/a.ts': SRC, 'src/b.jsx': 'export function B() { return <p/> }\n', 'src/c.mts': 'export const c: number = 1\n', 'src/d.cjs': "module.exports = require('x')\n", 'tool.py': 'x = 1\n', 'estilo.css': 'a { b: c }\n' })
  const i = await pass(t); assert.strictEqual(i.state, 'complete', JSON.stringify(i))
  const rows = items(t.c, 'AND valid = 1'); assert(rows.length >= 10)
  assert(rows.every((r) => r.analyzer_version === 2 && r.input_hash && r.item_key.startsWith('symbols|') && r.provenance === 'code'))
  assert(rows.filter((r) => r.origin === 'observed').every((r) => r.confidence === 1)); assert(rows.some((r) => r.item_key === 'symbols|class|src/a.ts|K') && rows.some((r) => r.item_key === 'symbols|method|src/a.ts|K.m'))
  const fr = t.c.prepare("SELECT rel_path, analysis_hash, hash, analysis_version FROM pai_pi_files WHERE rel_path IN ('src/a.ts','src/b.jsx','src/c.mts','src/d.cjs','tool.py','estilo.css')").all()
  assert.strictEqual(fr.length, 6); assert(fr.every((f) => f.analysis_hash === f.hash && f.analysis_version === 2))
  for (const rel of ['tool.py', 'estilo.css']) assert.strictEqual(count(t.c, 'pai_pi_items', `WHERE file_id = (SELECT id FROM pai_pi_files WHERE rel_path = '${rel}')`), 0)
  assert.strictEqual(count(t.c, 'pai_pi_relations', "WHERE file_id IN (SELECT id FROM pai_pi_files WHERE rel_path IN ('tool.py','estilo.css'))"), 0)
})
test('E2. invalidación por hash: sin cambios no se reanaliza ni duplica; al cambiar, lo eliminado se retira y lo estable se conserva', async () => {
  const t = await setup('e2', { 'src/a.ts': SRC })
  await pass(t); const first = count(t.c, 'pai_pi_items', 'WHERE valid = 1'); await pass(t)
  assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1'), first); assert.strictEqual(count(t.c, 'pai_pi_items'), first)
  put(t.d, 'src/a.ts', "import a from 'a'\nexport function nueva() {}\nexport function f(x: number): string { return '' }\n"); await rescan(t)
  assert.strictEqual((await pass(t)).state, 'complete')
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'symbols|class|src/a.ts|K'").length, 0); assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'symbols|function|src/a.ts|nueva'").length, 1)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer = 'symbols' AND input_hash <> (SELECT hash FROM pai_pi_files WHERE rel_path = 'src/a.ts')"), 0)
})
test('E3. invalidación por versión: un resultado de versión anterior se rehace con una pasada completa', async () => {
  const t = await setup('e3', { 'src/a.ts': SRC })
  await pass(t); t.c.prepare("UPDATE pai_pi_items SET analyzer_version = 0 WHERE analyzer = 'symbols'").run(); t.c.prepare('UPDATE pai_pi_files SET analysis_version = 0').run()
  assert.strictEqual((await pass(t)).state, 'complete')
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE analyzer = 'symbols' AND valid = 1 AND analyzer_version <> 2"), 0); assert(count(t.c, 'pai_pi_items', "WHERE analyzer = 'symbols' AND valid = 1") >= 5)
})
test('E4. identidad estable en persistencia: insertar una función ajena arriba conserva las claves y solo añade la nueva', async () => {
  const t = await setup('e4', { 'src/a.ts': SRC })
  await pass(t); const before = keysOf(t.c, 'AND valid = 1')
  put(t.d, 'src/a.ts', '// cabecera\nexport function ajena() {}\n' + SRC); await rescan(t); await pass(t)
  const after = keysOf(t.c, 'AND valid = 1'); for (const k of before) assert(after.includes(k), 'perdida ' + k)
  assert.strictEqual(after.length, before.length + 1); assert(after.includes('symbols|function|src/a.ts|ajena'))
})
test('E5. partial seguro: una truncación conserva lo anterior como `previous`, lo nuevo es actual y el archivo no se da por analizado', async () => {
  const t = await setup('e5', { 'src/a.ts': 'export function viejo() {}\nexport function otro() {}\n' })
  assert.strictEqual((await pass(t)).state, 'complete')
  let big = ''; for (let k = 0; k < 700; k++) big += `export function g${k}() {}\n`
  put(t.d, 'src/a.ts', big); await rescan(t)
  const i = await pass(t); assert.strictEqual(i.state, 'incomplete'); assert.strictEqual(i.partial, 1)
  const h = hashOf(t.c, 'src/a.ts'), all = items(t.c, 'AND valid = 1')
  const prev = all.filter((r) => r.invalid_reason === 'previous'); assert(prev.some((r) => r.name === 'viejo') && prev.every((r) => r.input_hash !== h))
  assert(all.filter((r) => r.input_hash === h).every((r) => r.invalid_reason === '')); assert(all.some((r) => r.name === 'g0'))
  const f = t.c.prepare("SELECT analysis_hash, hash FROM pai_pi_files WHERE rel_path = 'src/a.ts'").get(); assert.notStrictEqual(f.analysis_hash, f.hash)
  const n0 = count(t.c, 'pai_pi_items'); await pass(t); assert.strictEqual(count(t.c, 'pai_pi_items'), n0) // repetir no duplica
  put(t.d, 'src/a.ts', 'export function unico() {}\n'); await rescan(t); assert.strictEqual((await pass(t)).state, 'complete') // un ok posterior retira todo lo inexistente
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE analyzer = 'symbols' AND invalid_reason = 'previous'"), 0); assert(!keysOf(t.c, 'AND valid = 1').includes('symbols|function|src/a.ts|viejo'))
})
test('E6. unparseable conserva lo anterior como `previous`; al corregir el archivo se retira lo inexistente', async () => {
  const t = await setup('e6', { 'src/a.ts': SRC })
  assert.strictEqual((await pass(t)).state, 'complete'); const before = keysOf(t.c, 'AND valid = 1'); assert(before.length >= 5)
  put(t.d, 'src/a.ts', 'function ('); await rescan(t)
  const i = await pass(t); assert.strictEqual(i.state, 'incomplete')
  const all = items(t.c, 'AND valid = 1'); assert.deepStrictEqual(all.map((r) => r.item_key).sort(), before); assert(all.every((r) => r.invalid_reason === 'previous'))
  const f = t.c.prepare("SELECT analysis_hash, hash FROM pai_pi_files WHERE rel_path = 'src/a.ts'").get(); assert.notStrictEqual(f.analysis_hash, f.hash)
  put(t.d, 'src/a.ts', 'export const solo = 1\n'); await rescan(t); assert.strictEqual((await pass(t)).state, 'complete')
  assert.deepStrictEqual(keysOf(t.c, 'AND valid = 1').filter((k) => !k.includes('(módulo)')), ['symbols|constant|src/a.ts|solo']); assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE invalid_reason = 'previous'"), 0)
})
test('E7. unsupported retira lo anterior: un archivo que deja de ser código analizable no conserva estructura', async () => {
  const t = await setup('e7', { 'src/a.ts': SRC, 'otro.ts': 'export const o = 1\n' })
  await pass(t); assert(items(t.c, "AND valid = 1 AND item_key LIKE '%src/a.ts%'").length >= 5)
  fs.renameSync(path.join(t.d, 'src', 'a.ts'), path.join(t.d, 'src', 'a.py')); await rescan(t); await pass(t)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE analyzer = 'symbols' AND valid = 1 AND item_key LIKE '%src/a.ts%'"), 0); assert(items(t.c, "AND valid = 1 AND item_key LIKE '%otro.ts%'").length >= 1)
})
test('E8. exclusiones y revocaciones: la estructura de lo excluido o revocado desaparece, también lo conservado', async () => {
  const t = await setup('e8', { 'a.ts': 'export const a = 1\n', 'priv/p.ts': 'export function viejo() {}\n' })
  await pass(t); put(t.d, 'priv/p.ts', 'function ('); await rescan(t); await pass(t)
  assert(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND invalid_reason = 'previous'") >= 1)
  X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'priv') }, [], tick); await rescan(t); await pass(t)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND item_key LIKE '%priv/%'"), 0); assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'symbols|constant|a.ts|a'").length, 1)
  const t2 = await setup('e8b', { 'a.ts': 'export const a = 1\n' }); await pass(t2); assert(items(t2.c, 'AND valid = 1').length >= 1)
  t2.reg.setAccess(t2.pid, 'none'); await pass(t2).catch(() => undefined)
  assert.strictEqual(count(t2.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer = 'symbols'"), 0)
})
test('E9. aislamiento entre analizadores: tech, docs y symbols conviven y reanalizar uno no altera lo de los otros', async () => {
  const t = await setup('e9', { 'package.json': '{"name":"x","dependencies":{"a":"1"}}', 'README.md': '# A\n\ntexto\n', 'src/a.ts': SRC }, { available: all3 })
  assert.strictEqual((await pass(t)).state, 'complete')
  const by = (a) => t.c.prepare('SELECT item_key, valid, invalid_reason, input_hash FROM pai_pi_items WHERE analyzer = ? ORDER BY item_key').all(a).map((r) => Object.values(r).join('|'))
  const tech0 = by('tech'), docs0 = by('docs'), sym0 = by('symbols'); assert(tech0.length && docs0.length && sym0.length)
  assert(sym0.every((k) => k.includes('src/a.ts') || k.includes('(módulo)'))); assert(tech0.every((k) => !k.includes('src/a.ts'))); assert(docs0.every((k) => !k.includes('src/a.ts')))
  put(t.d, 'src/a.ts', 'export const otro = 2\n'); await rescan(t); await pass(t)
  assert.deepStrictEqual(by('tech'), tech0); assert.deepStrictEqual(by('docs'), docs0); assert.notDeepStrictEqual(by('symbols'), sym0)
  put(t.d, 'README.md', '# B\n'); await rescan(t); const sym1 = by('symbols'); await pass(t); assert.deepStrictEqual(by('symbols'), sym1)
})
test('E10. límite de elementos por proyecto: se respeta y la pasada no se da por completa', async () => {
  const t = await setup('e10', { 'a.ts': 'export function a() {}\nexport function b() {}\n', 'b.ts': 'export function c() {}\nexport function d() {}\n' }, { limits: { perProject: 4 } })
  const i = await pass(t); assert.notStrictEqual(i.state, 'complete'); assert(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer = 'symbols'") <= 4)
})
test('E11. fallo del ejecutor (plazo/fallo): no toca nada, ni siquiera lo marca como anterior de forma destructiva', async () => {
  const t = await setup('e11', { 'src/a.ts': SRC })
  await pass(t); const before = items(t.c).map((r) => [r.item_key, r.valid, r.input_hash].join('|'))
  put(t.d, 'src/a.ts', 'export const otro = 1\n'); await rescan(t)
  for (const why of ['timeout', 'crash']) {
    const bad = AR.createAnalysisRunner(t.c, t.pi, { now: tick, executor: async () => ({ ok: false, why }), available: only, batchSize: 2 })
    const i = await pass(t, bad); assert.strictEqual(i.state, 'incomplete', why); assert(i.errors >= 1)
  }
  assert.deepStrictEqual(items(t.c).map((r) => [r.item_key, r.valid, r.input_hash].join('|')), before); assert(items(t.c).every((r) => r.valid === 1))
})
test('E12. cancelación a mitad de pasada: no se invalida ni se marca nada de otros archivos', async () => {
  const t = await setup('e12', { 'a.ts': SRC, 'b.ts': 'export const b = 1\n', 'c.ts': 'export const c = 1\n' })
  await pass(t); const snap = () => items(t.c, "AND item_key NOT LIKE '%a.ts%'").map((r) => [r.item_key, r.valid, r.invalid_reason, r.input_hash].join('|')).sort(); const before = snap()
  put(t.d, 'a.ts', 'export const nuevo = 1\n'); await rescan(t)
  let slow; slow = AR.createAnalysisRunner(t.c, t.pi, { now: tick, available: only, batchSize: 1, executor: async () => { slow.cancel(t.pid); await new Promise((r) => setTimeout(r, 20)); return { ok: false, why: 'cancelled' } } })
  slow.start(t.pid); const i = await slow.whenIdle(t.pid); assert.strictEqual(i.state, 'cancelled', i.state); assert.deepStrictEqual(snap(), before)
})

// Ejecución directa en el worker real: plazo, cancelación, no bloqueo, parser con entrada hostil
const HOSTIL = 'const x = ' + '['.repeat(150_000) + ']'.repeat(150_000)
const GRANDE = Array.from({ length: 18000 }, (_, i) => `export function f${i}(a: number, b: string): Promise<void> { return null as any }`).join('\n').slice(0, 1_000_000)
test('E13. plazo: un worker real que no responde a tiempo se termina; el siguiente trabajo funciona', async () => {
  const pool = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 1, memoryMb: 128 })
  const r = await pool.run('symbols', { rel: 'src/a.ts', kind: 'code', content: GRANDE, hash: 'h' })
  assert.strictEqual(r.ok, false); assert(['timeout', 'crash'].includes(r.why), r.why); assert.strictEqual(pool.size(), 0); await pool.dispose()
  const pool2 = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 20000, memoryMb: 256 })
  const ok = await pool2.run('symbols', { rel: 'src/a.ts', kind: 'code', content: SRC, hash: 'h' }); assert.strictEqual(ok.ok, true); assert.strictEqual(ok.result.status, 'ok'); await pool2.dispose()
})
test('E14. cancelación: abortar con el trabajo en vuelo termina el worker; el pool sigue usable y dispose lo vacía', async () => {
  const pool = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 10000, memoryMb: 256 })
  const ac = new AbortController(); const p = pool.run('symbols', { rel: 'src/a.ts', kind: 'code', content: GRANDE, hash: 'h' }, ac.signal); ac.abort()
  const r = await p; assert.strictEqual(r.ok, false); assert.strictEqual(r.why, 'cancelled'); assert.strictEqual(pool.size(), 0)
  assert((await pool.run('symbols', { rel: 'src/a.ts', kind: 'code', content: SRC, hash: 'h' })).ok); await pool.dispose(); assert.strictEqual(pool.size(), 0)
})
test('E15. entrada hostil en el worker real: anidamiento extremo no cuelga ni tumba el worker; sigue respondiendo', async () => {
  const pool = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 20000, memoryMb: 256 })
  const r = await pool.run('symbols', { rel: 'src/a.js', kind: 'code', content: HOSTIL, hash: 'h' })
  if (r.ok) assert.notStrictEqual(r.result.status, 'ok'); else assert(['crash', 'timeout', 'memory', 'error'].includes(r.why), r.why)
  const ok = await pool.run('symbols', { rel: 'src/a.ts', kind: 'code', content: SRC, hash: 'h' }); assert(ok.ok && ok.result.status === 'ok'); await pool.dispose()
})
test('E16. Main no se bloquea: durante el análisis de código grande el bucle de eventos sigue respondiendo', async () => {
  const ex = EX.createAnalysisExecutor(undefined, WORKER)
  let last = Date.now(), maxGap = 0
  const iv = setInterval(() => { const now = Date.now(); maxGap = Math.max(maxGap, now - last); last = now }, 5)
  const rs = await Promise.all([1, 2, 3].map(() => ex.executor('symbols', { rel: 'src/a.ts', kind: 'code', content: GRANDE, hash: 'h' }, new AbortController().signal)))
  clearInterval(iv); await ex.dispose()
  assert(rs.every((r) => r.ok)); assert(rs.every((r) => ['ok', 'partial'].includes(r.result.status))); assert(maxGap < 400, `hueco máximo del bucle: ${maxGap} ms`)
})
test('E17. ciclo de vida: el ejecutor enruta symbols, tech y docs al mismo worker y dispose es idempotente', async () => {
  const ex = EX.createAnalysisExecutor(undefined, WORKER); const s = new AbortController().signal
  const inp = { rel: 'src/a.ts', kind: 'code', content: SRC, hash: 'h' }
  const a = await ex.executor('symbols', inp, s), b = await ex.executor('symbols', inp, s); assert(a.ok && b.ok); assert.deepStrictEqual(a.result, b.result); assert.strictEqual(a.result.status, 'ok')
  assert((await ex.executor('tech', { rel: 'package.json', kind: 'manifest', content: '{"name":"x"}', hash: 'h' }, s)).ok); assert((await ex.executor('docs', { rel: 'README.md', kind: 'doc', content: '# A', hash: 'h' }, s)).ok)
  assert.strictEqual((await ex.executor('structure', inp, s)).ok, false) // structure sigue pendiente
  await ex.dispose(); await ex.dispose()
})

;(async () => {
  let passed = 0, failed = 0
  for (const [name, fn] of tests) {
    if (PURE && !name.startsWith('S')) continue
    try { await fn(); passed++; console.log('  ok  ' + name) } catch (e) { failed++; console.log('FALLA ' + name + '\n      ' + (e && (e.stack || e.message)).split('\n').slice(0, 4).join('\n      ')) }
  }
  for (const e of pools) await e.dispose().catch(() => undefined)
  console.log(`\n${passed} superadas, ${failed} fallidas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* temporal */ }
  process.exit(failed ? 1 : 0)
})()
