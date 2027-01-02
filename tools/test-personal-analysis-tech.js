// Pruebas de F3.3.4 S3.2 (analizador `tech`: manifiestos y configuración). Dos niveles:
//  A) el analizador puro (formatos, procedencia, identidad, límites);
//  B) el motor real: worker COMPILADO (`out/main/analysis-worker.js`, requiere `npx electron-vite build`), ejecutor y persistencia.
// Sin Electron, con carpetas y bases temporales y datos sintéticos: `node tools/test-personal-analysis-tech.js`.
// No toca `shutoki.db` ni `memoria.db` reales.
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
if (!fs.existsSync(WORKER)) { console.error('Falta out/main/analysis-worker.js: ejecuta `npx electron-vite build`.'); process.exit(2) }
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-tech-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const P = require(path.join(root, 'conversations/permissions.ts'))
const R = require(path.join(root, 'projects/repos.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
const SR = require(path.join(root, 'projects/scan-runner.ts'))
const AR = require(path.join(A, 'analysis-runner.ts'))
const C = require(path.join(A, 'contract.ts'))
const RG = require(path.join(A, 'registry.ts'))
const WP = require(path.join(A, 'worker-pool.ts'))
const EX = require(path.join(A, 'executor.ts'))
const T = require(path.join(A, 'analyzers/tech.ts'))
fs.mkdirSync(path.join(out, 'fake', 'home'), { recursive: true }); fs.mkdirSync(path.join(out, 'fake', 'userdata'), { recursive: true })
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: path.join(out, 'fake', 'home'), userData: path.join(out, 'fake', 'userdata') })

const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
let n = 0, clock = 1_000_000
const tick = () => ++clock
const H = {}
const tests = []
const test = (name, fn) => tests.push([name, fn])
const count = (c, t, w = '') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get().n)
const put = (d, rel, text) => {
  const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text)
  const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old)
}

// ───────── A) analizador puro ─────────
const run = (rel, content) => T.analyzeTech({ rel, kind: 'manifest', content, hash: 'h' })
const find = (r, type, name) => r.items.filter((i) => i.type === type && (name === undefined || i.name === name))
const one = (r, type, name) => { const f = find(r, type, name); assert.strictEqual(f.length, 1, `${type}/${name}: ${f.length}`); return f[0] }

const PKG = JSON.stringify({
  name: 'demo', version: '1.2.3', type: 'module', main: 'dist/index.js', bin: { demo: 'bin/demo.js' }, packageManager: 'pnpm@9.1.0',
  engines: { node: '>=20' }, scripts: { build: 'tsc', test: 'API_KEY=sk-secret-12345678901234 jest' },
  dependencies: { react: '^19.0.0', lodash: '4.17.21' }, devDependencies: { typescript: '~5.4.0', vitest: '^2.0.0', react: '^19.0.0' }
})

test('T1. package.json válido: dependencias prod/dev, versiones declaradas, scripts por nombre, engines y entrypoints', () => {
  const r = run('package.json', PKG)
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.truncated, false); assert.deepStrictEqual(r.warnings, []); assert.deepStrictEqual(r.relations, [])
  const deps = find(r, 'dependency')
  assert.strictEqual(deps.length, 5) // react aparece en prod y en dev: dos elementos distintos
  const d = (g, name) => deps.find((x) => x.local === `${g}:${name}`)
  assert.strictEqual(d('prod', 'react').version, '^19.0.0'); assert.strictEqual(d('dev', 'react').version, '^19.0.0')
  assert.strictEqual(d('dev', 'typescript').version, '~5.4.0'); assert.strictEqual(d('prod', 'lodash').version, '4.17.21')
  assert(/producción/.test(d('prod', 'lodash').description)); assert(/desarrollo/.test(d('dev', 'vitest').description))
  assert.deepStrictEqual(find(r, 'script').map((s) => s.name).sort(), ['build', 'test'])
  assert.strictEqual(one(r, 'runtime-requirement', 'node').version, '>=20')
  assert.strictEqual(one(r, 'package-manager', 'pnpm').version, '9.1.0'); assert.strictEqual(one(r, 'module-system').name, 'ESM')
  assert(find(r, 'entrypoint').some((e) => e.name === 'dist/index.js')); assert(find(r, 'entrypoint').some((e) => e.name === 'bin/demo.js'))
  assert.strictEqual(one(r, 'package', 'demo').version, '1.2.3')
})
test('T2. los scripts se guardan SOLO por nombre: el comando (y un posible secreto) no sale del analizador', () => {
  const r = run('package.json', PKG)
  const json = JSON.stringify(r)
  assert(!json.includes('sk-secret') && !json.includes('API_KEY') && !json.includes('jest"'), 'el comando del script no debe aparecer')
})
test('T3. procedencia: observed = campo literal; derived = tabla fija con evidencia; inferred = heurística con confianza < 1 y justificación', () => {
  const r = run('package.json', PKG)
  for (const i of r.items) {
    assert(['observed', 'derived', 'inferred'].includes(i.origin))
    if (i.origin === 'observed') { assert.strictEqual(i.provenance, 'code'); assert(i.confidence === undefined || i.confidence === 1) }
    if (i.origin === 'derived') { assert.strictEqual(i.provenance, 'code'); assert(i.confidence < 1 && i.confidence > 0); assert(/Derivado/.test(i.description), i.name) }
    if (i.origin === 'inferred') { assert.strictEqual(i.provenance, 'inferred'); assert(i.confidence < 1); assert(/Inferido/.test(i.description), i.name) }
  }
  assert.strictEqual(one(r, 'technology', 'React').origin, 'derived'); assert.strictEqual(one(r, 'technology', 'TypeScript').origin, 'derived')
  assert.strictEqual(one(r, 'technology', 'Node.js').origin, 'derived') // por engines.node
  const bare = run('package.json', '{"name":"x"}')
  assert.strictEqual(one(bare, 'technology', 'Node.js').origin, 'inferred'); assert.strictEqual(one(bare, 'technology', 'JavaScript').origin, 'inferred')
  assert.strictEqual(find(run('package.json', '{"devDependencies":{"typescript":"5"}}'), 'technology', 'JavaScript').length, 0) // con typescript no se infiere JS
})
test('T4. el contrato de Main acepta todo lo que emite (ningún elemento rechazado) y mantiene el origen', () => {
  const raw = run('package.json', PKG)
  const v = C.validateResult('tech', { rel: 'package.json', hash: 'abc' }, raw)
  assert.strictEqual(v.status, 'ok'); assert.strictEqual(v.items.length, raw.items.length); assert.deepStrictEqual(v.warnings, [])
  for (const i of v.items) { assert.strictEqual(i.analyzer, 'tech'); assert.strictEqual(i.analyzerVersion, C.ANALYZER_VERSION.tech); assert.strictEqual(i.inputHash.length > 0, true); assert.strictEqual(i.filePath, 'package.json'); assert(i.valid) }
  assert.strictEqual(v.items.filter((i) => i.origin === 'inferred').every((i) => i.confidence < 1), true)
})
test('T5. identidad estable: mismo contenido → mismas claves; el orden de las dependencias no cambia la identidad; prod y dev no colisionan', () => {
  const keys = (rel, c) => C.validateResult('tech', { rel, hash: 'h' }, run(rel, c)).items.map((i) => i.itemKey).sort()
  assert.deepStrictEqual(keys('package.json', PKG), keys('package.json', PKG))
  const a = JSON.stringify({ dependencies: { a: '1', b: '2' } }), b = JSON.stringify({ dependencies: { b: '2', a: '1' } })
  assert.deepStrictEqual(keys('package.json', a), keys('package.json', b))
  const k = keys('package.json', PKG); assert.strictEqual(new Set(k).size, k.length)
  assert(k.includes('tech|dependency|package.json|prod:react') && k.includes('tech|dependency|package.json|dev:react'))
  assert.notDeepStrictEqual(keys('package.json', a), keys('sub/package.json', a)) // la ruta forma parte de la identidad
})
test('T6. tsconfig.json con comentarios y comas finales: versión de TS no inventada, opciones relevantes observadas', () => {
  const r = run('tsconfig.json', `{
    // comentario
    "extends": "./base.json", /* bloque */
    "compilerOptions": { "target": "ES2022", "module": "ESNext", "strict": true, "jsx": "react-jsx", "paths": {"@/*": ["src/*"]}, "url": "http://x//y", },
    "references": [{"path":"./a"}],
  }`)
  assert.strictEqual(r.status, 'ok')
  const cfg = (nm) => one(r, 'config', nm)
  assert.strictEqual(cfg('compilerOptions.target').description, 'compilerOptions.target = ES2022'); assert.strictEqual(cfg('compilerOptions.strict').description, 'compilerOptions.strict = true')
  assert.strictEqual(cfg('extends').origin, 'observed'); assert(cfg('compilerOptions.paths')); assert(cfg('references'))
  assert.strictEqual(find(r, 'config', 'compilerOptions.url').length, 0) // solo opciones de la lista blanca
  assert.strictEqual(one(r, 'technology', 'TypeScript').origin, 'derived'); assert.strictEqual(one(r, 'technology', 'TypeScript').version, undefined)
  const js = run('jsconfig.json', '{"compilerOptions":{"checkJs":true}}')
  assert.strictEqual(js.status, 'ok'); assert.strictEqual(one(js, 'technology', 'JavaScript').origin, 'derived'); assert.strictEqual(find(js, 'technology', 'TypeScript').length, 0)
  assert.strictEqual(run('tsconfig.app.json', '{}').status, 'ok'); assert.strictEqual(run('sub/tsconfig.node.json', '{}').status, 'ok')
})
test('T7. pyproject.toml (PEP 621): requires-python, dependencias, extras, grupos y backend', () => {
  const r = run('pyproject.toml', `[project]
name = "demo"
version = "0.1.0"
requires-python = ">=3.11"
dependencies = ["fastapi>=0.110", "requests[security] == 2.31.0", "uvicorn"]
[project.optional-dependencies]
docs = ["sphinx>=7"]
[dependency-groups]
dev = ["pytest>=8", "ruff"]
[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"
[tool.ruff]
line-length = 100
`)
  assert.strictEqual(r.status, 'ok')
  assert.strictEqual(one(r, 'runtime-requirement', 'python').version, '>=3.11')
  const dep = (loc) => find(r, 'dependency').find((x) => x.local === loc)
  assert.strictEqual(dep('prod:fastapi').version, '>=0.110'); assert.strictEqual(dep('prod:requests').version, '==2.31.0'); assert.strictEqual(dep('prod:uvicorn').version, '')
  assert.strictEqual(dep('optional:docs:sphinx').version, '>=7'); assert.strictEqual(dep('group:dev:pytest').version, '>=8'); assert(dep('build:hatchling'))
  assert.strictEqual(one(r, 'technology', 'FastAPI').origin, 'derived'); assert.strictEqual(one(r, 'technology', 'Python').origin, 'derived'); assert.strictEqual(one(r, 'technology', 'Hatch').origin, 'derived')
  assert(one(r, 'config', 'tool.ruff'))
})
test('T8. pyproject.toml con Poetry: grupos, python y package manager', () => {
  const r = run('pyproject.toml', `[tool.poetry]
name = "p"
version = "1.0"
[tool.poetry.dependencies]
python = "^3.10"
django = { version = "^5.0", extras = ["argon2"] }
[tool.poetry.group.test.dependencies]
pytest = "^8"
`)
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(one(r, 'runtime-requirement', 'python').version, '^3.10')
  assert.strictEqual(find(r, 'dependency').find((x) => x.local === 'prod:django').version, '^5.0'); assert(find(r, 'dependency').find((x) => x.local === 'group:test:pytest'))
  assert.strictEqual(one(r, 'technology', 'Poetry').origin, 'derived')
})
test('T9. requirements.txt: especificadores, extras, comentarios, continuaciones, -r sin seguirlos y URLs sin guardar', () => {
  const r = run('requirements.txt', `# comentario
flask>=2.0,<3  # inline
Django==5.0.1 ; python_version >= "3.10"
numpy
-r base.txt
--index-url https://user:pass@pypi.example/simple
-e git+https://github.com/x/y.git#egg=y
pkg @ https://example.com/pkg.whl
long-name==1.0 \\
  --hash=sha256:abc
`)
  assert.strictEqual(r.status, 'ok', JSON.stringify(r.warnings))
  const dep = (nm) => find(r, 'dependency', nm)[0]
  assert.strictEqual(dep('flask').version, '>=2.0,<3'); assert.strictEqual(dep('flask').line, 2); assert.strictEqual(dep('Django').version, '==5.0.1'); assert.strictEqual(dep('numpy').version, '')
  assert.strictEqual(dep('pkg').version, ''); assert(dep('long-name'))
  assert(find(r, 'config', 'include:base.txt').length === 1)
  assert(!JSON.stringify(r).includes('pass@') && !JSON.stringify(r).includes('example.com'), 'URLs y credenciales no se almacenan')
  assert.strictEqual(one(r, 'technology', 'Flask').origin, 'derived'); assert.strictEqual(one(r, 'technology', 'Django').origin, 'derived')
})
test('T10. Cargo.toml: crate, edición, rust-version, dependencias prod/dev/build y workspace', () => {
  const r = run('Cargo.toml', `[package]
name = "demo"
version = "0.2.0"
edition = "2021"
rust-version = "1.75"
[dependencies]
tokio = { version = "1", features = ["full"] }
serde = "1.0"
local = { path = "../local" }
[dev-dependencies]
criterion = "0.5"
[build-dependencies]
cc = "1"
[[bin]]
name = "demo"
path = "src/main.rs"
`)
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(one(r, 'runtime-requirement', 'rust').version, '1.75'); assert(one(r, 'config', 'edition'))
  const dep = (loc) => find(r, 'dependency').find((x) => x.local === loc)
  assert.strictEqual(dep('prod:tokio').version, '1'); assert.strictEqual(dep('prod:serde').version, '1.0'); assert.strictEqual(dep('dev:criterion').version, '0.5'); assert.strictEqual(dep('build:cc').version, '1'); assert.strictEqual(dep('prod:local').version, '')
  assert.strictEqual(one(r, 'technology', 'Rust').origin, 'derived'); assert.strictEqual(one(r, 'technology', 'Tokio').origin, 'derived'); assert(find(r, 'entrypoint', 'src/main.rs').length === 1)
})
test('T11. JSON/TOML inválidos → unparseable sin elementos y sin filtrar contenido; TOML duplicado también', () => {
  for (const [rel, c] of [['package.json', '{"name": "x",'], ['package.json', '[1,2]'], ['package.json', ''], ['tsconfig.json', '{"a": }'], ['pyproject.toml', '[project\nname = '], ['pyproject.toml', 'a = 1\na = 2'], ['Cargo.toml', '= = ='], ['tsconfig.json', 'null']]) {
    const r = run(rel, c); assert.strictEqual(r.status, 'unparseable', `${rel}: ${c.slice(0, 20)}`); assert.deepStrictEqual(r.items, []); assert.deepStrictEqual(r.warnings, [])
  }
})
test('T12. archivo incompleto/parcialmente legible → partial con aviso malformed-entry; nunca ok', () => {
  const r = run('package.json', JSON.stringify({ name: 'x', scripts: 'nope', engines: { node: 20 }, dependencies: { good: '1.0.0', bad: { v: 1 }, alsobad: 5 }, devDependencies: [1] }))
  assert.strictEqual(r.status, 'partial')
  assert.deepStrictEqual(r.warnings.map((w) => w.code), ['malformed-entry']); assert(r.warnings[0].count >= 4)
  assert(find(r, 'dependency', 'good').length === 1); assert.strictEqual(find(r, 'dependency', 'bad').length, 0) // lo legible se conserva; lo roto no se inventa
  const v = C.validateResult('tech', { rel: 'package.json', hash: 'h' }, r)
  assert.strictEqual(v.status, 'partial'); assert(v.warnings.some((w) => w.code === 'malformed-entry' && w.count === r.warnings[0].count)) // el aviso llega a Main
  const rq = run('requirements.txt', 'ok==1\n%%%garbage%%%\nfine>=2\n')
  assert.strictEqual(rq.status, 'partial'); assert.strictEqual(find(rq, 'dependency').length, 2)
  const py = run('pyproject.toml', '[project]\nname="x"\ndependencies = ["ok>=1", 5]\n')
  assert.strictEqual(py.status, 'partial'); assert(find(py, 'dependency', 'ok').length === 1)
})
test('T13. vacío y no soportado: package.json "{}" es válido y mínimo; requirements/TOML vacíos son ok sin dependencias; otros formatos → unsupported', () => {
  const e = run('package.json', '{}'); assert.strictEqual(e.status, 'ok'); assert.strictEqual(find(e, 'dependency').length, 0)
  assert.strictEqual(run('requirements.txt', '').status, 'ok'); assert.strictEqual(run('requirements.txt', '\n# nada\n').status, 'ok'); assert.strictEqual(find(run('requirements.txt', ''), 'dependency').length, 0)
  assert.strictEqual(run('pyproject.toml', '').status, 'ok')
  for (const rel of ['go.mod', 'pom.xml', 'build.gradle', 'composer.json', 'Pipfile', 'app.csproj', 'config/settings.json', '.eslintrc.json', 'data.yaml', 'x.toml', 'sub/Gemfile']) {
    const r = run(rel, 'module x\n'); assert.strictEqual(r.status, 'unsupported', rel); assert.deepStrictEqual(r.items, [])
  }
})
test('T14. BOM, CRLF y mayúsculas del nombre se toleran', () => {
  assert.strictEqual(run('package.json', '﻿' + PKG).status, 'ok')
  assert.strictEqual(find(run('requirements.txt', 'a==1\r\nb==2\r\n'), 'dependency').length, 2)
  assert.strictEqual(run('PACKAGE.JSON', PKG).status, 'ok'); assert.strictEqual(run('a/b/Cargo.toml', '[package]\nname="x"').status, 'ok')
})
test('T15. límites: archivo enorme → unparseable + size-limit; demasiados elementos → partial truncado; entradas de control rechazadas', () => {
  const big = run('package.json', ' '.repeat(1_048_577)); assert.strictEqual(big.status, 'unparseable'); assert.deepStrictEqual(big.warnings, [{ code: 'size-limit', count: 1 }])
  const deps = {}; for (let i = 0; i < 3000; i++) deps['pkg' + i] = '1.' + i
  const r = run('package.json', JSON.stringify({ dependencies: deps }))
  assert.strictEqual(r.status, 'partial'); assert.strictEqual(r.truncated, true); assert(r.items.length <= 480); assert(r.warnings.some((w) => w.code === 'per-file-limit'))
  const v = C.validateResult('tech', { rel: 'package.json', hash: 'h' }, r); assert(v.items.length <= C.ITEM_LIMITS.perFile); assert.strictEqual(v.status, 'partial')
  const ctl = run('package.json', JSON.stringify({ dependencies: { 'a\nb': '1', ok: '1' } })); assert.strictEqual(ctl.status, 'partial'); assert.strictEqual(find(ctl, 'dependency').length, 1)
  const lines = Array.from({ length: 5000 }, (_, i) => `p${i}==1`).join('\n'); const rq = run('requirements.txt', lines); assert.strictEqual(rq.truncated, true); assert(rq.items.length <= 480)
})
test('T16. prototipos y claves hostiles no contaminan ni se ejecutan', () => {
  const r = run('package.json', '{"__proto__":{"polluted":1},"dependencies":{"__proto__":"1","constructor":"2","toString":"3"},"scripts":{"__proto__":"x"}}')
  assert.strictEqual(({}).polluted, undefined); assert(['ok', 'partial'].includes(r.status))
  assert(find(r, 'technology', 'React').length === 0)
})
test('T17. el analizador es puro: no usa fs, red, procesos ni eval (inspección del código fuente)', () => {
  const src = fs.readFileSync(path.join(A, 'analyzers', 'tech.ts'), 'utf8')
  assert(!/require\(|from 'node:|from "node:|child_process|\bfs\b|http|fetch\(|eval\(|new Function|process\./.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')), 'tech.ts no debe tocar E/S')
  assert.deepStrictEqual([...src.matchAll(/^import .*from '([^']+)'/gm)].map((m) => m[1]).sort(), ['../contract', 'smol-toml'])
})

// ───────── B) motor real ─────────
const pools = []
function realExec(opts = {}) {
  const ex = EX.createAnalysisExecutor(undefined, WORKER)
  pools.push(ex)
  return ex
}
async function setup(name, files, { executor, available = (a) => a === 'tech', registry, limits } = {}) {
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
  const run1 = AR.createAnalysisRunner(c, pi, { now: tick, executor: ex.executor, available, limits, batchSize: 2, hooks: { beforeFlush: () => H.beforeFlush?.() } })
  return { c, reg, pi, d, pid: p.id, scans, run: run1, ex }
}
const pass = async (t, r = t.run) => { r.start(t.pid); return r.whenIdle(t.pid) }
async function rescan(t) { t.scans.start(t.pid); await t.scans.whenIdle(t.pid) }
const items = (c, w = '') => c.prepare(`SELECT * FROM pai_pi_items WHERE analyzer <> '' ${w} ORDER BY id`).all()

test('E1. pasada real con el worker compilado: manifiestos persistidos, origen y confianza conservados, archivos no soportados cerrados', async () => {
  const t = await setup('e1', { 'package.json': PKG, 'tsconfig.json': '{"compilerOptions":{"strict":true}}', 'requirements.txt': 'flask>=2\n', 'pyproject.toml': '[project]\nname="x"\n', 'go.mod': 'module x\n', 'data/settings.json': '{"a":1}', 'src/a.ts': 'export const a = 1' })
  const i = await pass(t); assert.strictEqual(i.state, 'complete', JSON.stringify(i))
  const rows = items(t.c, 'AND valid = 1')
  assert(rows.length > 20); assert(rows.every((r) => r.analyzer === 'tech' && r.analyzer_version === 1 && r.input_hash && r.item_key.startsWith('tech|')))
  const inf = rows.filter((r) => r.origin === 'inferred'); assert(inf.every((r) => r.confidence < 1 && r.provenance === 'inferred'))
  const obs = rows.filter((r) => r.origin === 'observed'); assert(obs.length > 0 && obs.every((r) => r.confidence === 1 && r.provenance === 'code'))
  const rs = rows.find((r) => r.item_key === 'tech|dependency|package.json|prod:react'); assert(rs && rs.version === '^19.0.0')
  const fr = t.c.prepare("SELECT rel_path, analysis_hash, hash, analysis_version FROM pai_pi_files WHERE rel_path IN ('package.json','go.mod','data/settings.json')").all()
  assert(fr.every((f) => f.analysis_hash === f.hash && f.analysis_version === 1)) // unsupported también queda cerrado
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE file_id = (SELECT id FROM pai_pi_files WHERE rel_path = 'go.mod')"), 0)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE file_id = (SELECT id FROM pai_pi_files WHERE rel_path = 'src/a.ts')"), 0) // symbols sigue pending
  assert(!JSON.stringify(rows).includes('sk-secret'))
})
test('E2. cambio de contenido invalida lo anterior; sin cambios no se reanaliza ni duplica', async () => {
  const t = await setup('e2', { 'package.json': JSON.stringify({ dependencies: { a: '1', b: '1' } }) })
  await pass(t); const first = count(t.c, 'pai_pi_items', 'WHERE valid = 1')
  await pass(t); assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1'), first); assert.strictEqual(count(t.c, 'pai_pi_items'), first)
  put(t.d, 'package.json', JSON.stringify({ dependencies: { a: '2' } })); await rescan(t)
  const i = await pass(t); assert.strictEqual(i.state, 'complete')
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'tech|dependency|package.json|prod:a'")[0].version, '2')
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'tech|dependency|package.json|prod:b'").length, 0) // b ya no está declarada
})
test('E3. invalidación por versión del analizador: lo analizado con una versión antigua se reanaliza y no queda vigente nada obsoleto', async () => {
  const t = await setup('e3', { 'package.json': '{"name":"x","dependencies":{"a":"1"}}' })
  await pass(t)
  const fid = t.c.prepare("SELECT id FROM pai_pi_files WHERE rel_path = 'package.json'").get().id
  // simula un resultado de una versión anterior (v0) del analizador, con su marca de archivo
  t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, analyzer, analyzer_version, valid, origin, item_key, input_hash) VALUES (?, ?, 'dependency', 'viejo', 'code', 1, 'tech', 0, 1, 'observed', 'tech|dependency|package.json|prod:viejo', 'x')").run(t.pid, fid)
  t.c.prepare('UPDATE pai_pi_files SET analysis_version = 0 WHERE id = ?').run(fid)
  const i = await pass(t); assert.strictEqual(i.state, 'complete')
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'tech|dependency|package.json|prod:viejo'").length, 0)
  assert.strictEqual(t.c.prepare('SELECT analysis_version AS v FROM pai_pi_files WHERE id = ?').get(fid).v, C.ANALYZER_VERSION.tech)
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'tech|dependency|package.json|prod:a'").length, 1)
})
test('E4. un análisis parcial persiste lo legible, no marca el archivo y la pasada queda incomplete con el aviso', async () => {
  const t = await setup('e4', { 'package.json': JSON.stringify({ name: 'x', dependencies: { a: '1', b: '1' } }) })
  await pass(t)
  put(t.d, 'package.json', JSON.stringify({ name: 'x', dependencies: { a: '1', b: { bad: true } }, scripts: 7 })); await rescan(t)
  const i = await pass(t); assert.strictEqual(i.state, 'incomplete')
  const fr = t.c.prepare("SELECT analysis_hash, hash FROM pai_pi_files WHERE rel_path = 'package.json'").get(); assert.notStrictEqual(fr.analysis_hash, fr.hash) // sin marca de hecho
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'tech|dependency|package.json|prod:a'").length, 1) // lo legible se conserva
  // corrección «parcial seguro» (S3.3): lo ilegible no se confirma como actual; lo anterior se conserva marcado `previous` (no se retira por ausencia)
  const pb = items(t.c, "AND valid = 1 AND item_key = 'tech|dependency|package.json|prod:b'"); assert.strictEqual(pb.length, 1); assert.strictEqual(pb[0].invalid_reason, 'previous')
  assert(String(t.c.prepare('SELECT error FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1').get().error).includes('malformed-entry'))
  const again = await pass(t); assert.strictEqual(again.state, 'incomplete') // sigue sin cerrarse: se reintenta, nunca se da por completo
})
test('E5. JSON inválido: errores contados, no se persiste nada del archivo y la pasada no es complete; al corregirlo se completa', async () => {
  const t = await setup('e5', { 'package.json': '{"dependencies":{"a":"1"}}' })
  await pass(t); assert(items(t.c, 'AND valid = 1').length > 0)
  put(t.d, 'package.json', '{"dependencies": {'); await rescan(t)
  const i = await pass(t); assert.notStrictEqual(i.state, 'complete'); assert(i.errors >= 1)
  // Cambio semántico aprobado: nada del contenido ilegible se persiste y lo anterior se CONSERVA solo como `previous` (no vigente).
  const kept = items(t.c, 'AND valid = 1'); assert(kept.length > 0); assert(kept.every((x) => x.invalid_reason === 'previous'))
  put(t.d, 'package.json', '{"dependencies":{"a":"2"}}'); await rescan(t)
  assert.strictEqual((await pass(t)).state, 'complete')
  assert(items(t.c, 'AND valid = 1').every((x) => x.invalid_reason === ''))
})
test('E6. el reanálisis de tech no borra elementos de otro analizador ni de otro archivo, y un parcial con el mismo contenido no borra por ausencia', async () => {
  const t = await setup('e6', { 'package.json': '{"name":"x"}', 'sub/package.json': '{"name":"y"}' })
  await pass(t)
  const fid = t.c.prepare("SELECT id FROM pai_pi_files WHERE rel_path = 'package.json'").get().id
  t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, analyzer, analyzer_version, valid, origin, item_key, input_hash) VALUES (?, ?, 'heading', 'Intro', 'docs', 1, 'docs', 1, 1, 'observed', 'docs|heading|package.json|Intro', 'x')").run(t.pid, fid)
  t.c.prepare('UPDATE pai_pi_files SET analysis_version = 0 WHERE id = ?').run(fid) // fuerza reanálisis SIN cambiar el contenido
  assert.strictEqual((await pass(t)).state, 'complete')
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE analyzer = 'docs' AND valid = 1"), 1)
  assert(items(t.c, "AND valid = 1 AND name = 'y'").length === 1)
})
test('E7. revocación y exclusión durante el análisis no dejan conocimiento', async () => {
  const t = await setup('e7', { 'package.json': '{"name":"a"}', 'sub/package.json': '{"name":"b"}' })
  H.beforeFlush = () => t.reg.setAccess(t.pid, 'none')
  const i = await pass(t); assert.notStrictEqual(i.state, 'complete'); assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1'), 0)
  delete H.beforeFlush
  const t2 = await setup('e7b', { 'package.json': '{"name":"a"}', 'priv/package.json': '{"name":"b"}' })
  H.beforeFlush = () => X.addExclusion(t2.c, { kind: 'folder', value: path.join(t2.d, 'priv') }, [], tick)
  const i2 = await pass(t2); assert.notStrictEqual(i2.state, 'complete')
  assert.strictEqual(count(t2.c, 'pai_pi_items', "WHERE valid = 1 AND file_id IN (SELECT id FROM pai_pi_files WHERE rel_path LIKE 'priv/%')"), 0)
  delete H.beforeFlush
})
test('E8. un archivo excluido o fuera del catálogo no se analiza (symlink a un manifiesto externo incluido)', async () => {
  const outside = path.join(out, 'outside-' + ++n); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'package.json'), '{"name":"EXTERNO","dependencies":{"secreto":"1"}}')
  const t = await setup('e8', { 'package.json': '{"name":"dentro"}' })
  let linked = true
  try { fs.symlinkSync(outside, path.join(t.d, 'link'), 'junction') } catch { linked = false }
  await rescan(t); await pass(t)
  assert.strictEqual(items(t.c, "AND (name = 'EXTERNO' OR name = 'secreto')").length, 0, linked ? 'enlace seguido' : 'sin enlace')
  assert.strictEqual(count(t.c, 'pai_pi_files', "WHERE rel_path LIKE 'link/%'"), 0)
})

// Ejecución directa en el worker real: plazo, cancelación, no bloqueo
test('E9. plazo: un worker real que no responde a tiempo se termina; el siguiente trabajo funciona', async () => {
  const pool = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 1, memoryMb: 128 })
  const big = JSON.stringify({ dependencies: Object.fromEntries(Array.from({ length: 20000 }, (_, i) => ['p' + i, '1.0.' + i])) })
  const r = await pool.run('tech', { rel: 'package.json', kind: 'manifest', content: big, hash: 'h' })
  assert.strictEqual(r.ok, false); assert(['timeout', 'crash'].includes(r.why), r.why)
  assert.strictEqual(pool.size(), 0)
  await pool.dispose()
})
test('E10. cancelación: abortar con el trabajo en vuelo termina el worker y no deja tareas pendientes', async () => {
  const pool = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 10000, memoryMb: 128 })
  const ac = new AbortController()
  const p = pool.run('tech', { rel: 'package.json', kind: 'manifest', content: PKG, hash: 'h' }, ac.signal)
  ac.abort()
  const r = await p; assert.strictEqual(r.ok, false); assert.strictEqual(r.why, 'cancelled'); assert.strictEqual(pool.size(), 0)
  const ok = await pool.run('tech', { rel: 'package.json', kind: 'manifest', content: PKG, hash: 'h' }); assert.strictEqual(ok.ok, true) // el pool sigue siendo usable
  await pool.dispose(); assert.strictEqual(pool.size(), 0)
})
test('E11. ciclo de vida: el worker se crea al primer uso, se reutiliza entre archivos y dispose lo termina (idempotente)', async () => {
  const ex = EX.createAnalysisExecutor(undefined, WORKER)
  const inp = { rel: 'package.json', kind: 'manifest', content: PKG, hash: 'h' }
  const s = new AbortController().signal
  const a = await ex.executor('tech', inp, s), b = await ex.executor('tech', inp, s)
  assert(a.ok && b.ok); assert.deepStrictEqual(a.result, b.result) // mismo resultado y mismo worker reutilizado
  const sy = await ex.executor('symbols', inp, s); assert(sy.ok && sy.result.status === 'unsupported') // S3.4 (decisión aprobada): symbols es operativo; un manifiesto no es código
  await ex.dispose(); await ex.dispose()
  const c = await ex.executor('tech', inp, s); assert(c.ok) // tras dispose se puede volver a crear
  await ex.dispose()
})
test('E12. Main no se bloquea: durante un análisis grande el bucle de eventos sigue respondiendo', async () => {
  const big = JSON.stringify({ dependencies: Object.fromEntries(Array.from({ length: 30000 }, (_, i) => ['p' + i, '1.0.' + i])) })
  const ex = EX.createAnalysisExecutor(undefined, WORKER)
  let last = Date.now(), maxGap = 0
  const iv = setInterval(() => { const now = Date.now(); maxGap = Math.max(maxGap, now - last); last = now }, 5)
  const rs = await Promise.all([1, 2, 3].map(() => ex.executor('tech', { rel: 'package.json', kind: 'manifest', content: big, hash: 'h' }, new AbortController().signal)))
  clearInterval(iv); await ex.dispose()
  assert(rs.every((r) => r.ok)); assert(maxGap < 400, `hueco máximo del bucle: ${maxGap} ms`)
})
test('E13. el contrato de Main fija el límite por archivo y por proyecto sobre el resultado real', async () => {
  const deps = {}; for (let i = 0; i < 3000; i++) deps['d' + i] = '1'
  const t = await setup('e13', { 'package.json': JSON.stringify({ dependencies: deps }) })
  const i = await pass(t); assert.strictEqual(i.state, 'incomplete')
  assert(count(t.c, 'pai_pi_items', 'WHERE valid = 1') <= C.ITEM_LIMITS.perFile)
  const t2 = await setup('e13b', { 'package.json': '{"name":"a"}', 'sub/package.json': '{"name":"b","dependencies":{"x":"1","y":"1"}}' }, { limits: { perProject: 3 } })
  const i2 = await pass(t2); assert.notStrictEqual(i2.state, 'complete'); assert(count(t2.c, 'pai_pi_items', 'WHERE valid = 1') <= 3)
})

;(async () => {
  let passed = 0, failed = 0
  for (const [name, fn] of tests) {
    for (const k of Object.keys(H)) delete H[k]
    try { await fn(); passed++; console.log('  ok  ' + name) } catch (e) { failed++; console.log('FALLA ' + name + '\n      ' + (e && (e.stack || e.message)).split('\n').slice(0, 4).join('\n      ')) }
  }
  for (const e of pools) await e.dispose().catch(() => undefined)
  console.log(`\n${passed} superadas, ${failed} fallidas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* temporal */ }
  process.exit(failed ? 1 : 0)
})()
