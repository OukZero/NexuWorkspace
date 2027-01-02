// Pruebas del Hito 9: stack multiecosistema, traza de ejecución, decisiones, vulnerabilidades, continuidad y migración v13.
// Datos sintéticos y bases temporales; sin red (OSV simulado) ni IA real: `node tools/test-personal-stack.js`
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
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-stack-'))
const S = require(path.join(root, 'schema.ts'))
const { createBrainStore } = require(path.join(root, 'brain/store.ts'))
const D = require(path.join(root, 'brain/derive.ts'))
const K = require(path.join(root, 'brain/stack.ts'))
const M = require(path.join(root, 'brain/manifest.ts'))
const R = require(path.join(root, 'brain/trace.ts'))
const C = require(path.join(root, 'brain/decide.ts'))
const O = require(path.join(root, 'brain/osv.ts'))
const T = require(path.join(root, 'brain/tech.ts'))
const { createBrain } = require(path.join(root, 'brain/service.ts'))

const DAY = 86_400_000
const NOW = new Date(2026, 11, 30, 18, 0).getTime()
let seq = 0
const open = []
const db = () => { const c = new DatabaseSync(path.join(out, `s${++seq}.db`)); S.migrate(c); open.push(c); return c }
const task = (id, o = {}) => ({ id, title: `Tarea ${id}`, description: '', project: 'Alfa', client: '', folder: '', priority: 'med', estimateMin: 0, status: 'done', recurrence: { type: 'none' }, createdAt: NOW - 3 * DAY, doneAt: NOW - DAY, ...o })
const session = (o = {}) => ({ ts: NOW - DAY, convId: 'c1', title: 't', done: [], decisions: [], pending: [], files: [], branch: '', ...o })
const data = (o = {}) => ({ tasks: [], chats: [], minutes: new Map(), repos: [], plans: [], news: [], excluded: { taskIds: new Set(), projects: new Set() }, now: NOW, ...o })
const user = (text) => ({ role: 'user', text, ts: NOW - DAY })
const ai = (text) => ({ role: 'assistant', text, ts: NOW - DAY })
let ts = 0
const edit = (target, status = 'ok') => ({ id: `a${++ts}`, ts, tool: 'Edit', kind: 'edit', label: 'Editó', target, status })
const run = (target, status = 'ok', detail) => ({ id: `a${++ts}`, ts, tool: 'Bash', kind: 'run', label: 'Ejecutó', target, status, detail })
const repo = (id, name, deps = [], o = {}) => ({ id, name, root: `C:\\repos\\${name}`, deps, scripts: ['test'], ...o })
const F = (rel, content) => ({ rel, content: typeof content === 'string' ? content : JSON.stringify(content) })
const by = (stack, name) => stack.direct.find((d) => d.name === name)

const results = []
const test = (name, fn) => results.push([name, fn])

test('Maven: propiedades, dependencyManagement, Spring Boot, Java y lo heredado', () => {
  const s = K.readStack([F('pom.xml', `<?xml version="1.0"?>
<project><!-- <dependency> comentada -->
  <parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.1</version></parent>
  <properties><java.version>17</java.version><jackson.version>2.15.2</jackson.version></properties>
  <dependencyManagement><dependencies><dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId><version>42.6.0</version></dependency></dependencies></dependencyManagement>
  <dependencies>
    <dependency><groupId>com.fasterxml.jackson.core</groupId><artifactId>jackson-databind</artifactId><version>\${jackson.version}</version></dependency>
    <dependency><groupId>org.postgresql</groupId><artifactId>postgresql</artifactId></dependency>
    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>
    <dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter</artifactId><version>5.10.0</version><scope>test</scope></dependency>
  </dependencies>
</project>`)])
  assert.strictEqual(by(s, 'com.fasterxml.jackson.core:jackson-databind').version, '2.15.2')
  assert.strictEqual(by(s, 'org.postgresql:postgresql').version, '42.6.0')
  assert.strictEqual(by(s, 'org.springframework.boot:spring-boot-starter-web').version, '', 'heredada del padre: no se inventa')
  assert.strictEqual(by(s, 'spring-boot').version, '3.2.1')
  assert.strictEqual(by(s, 'java').version, '17')
  assert.strictEqual(by(s, 'org.junit.jupiter:junit-jupiter').scope, 'test')
})

test('Gradle y catálogo de versiones, marcados como lectura parcial', () => {
  const s = K.readStack([
    F('app/build.gradle.kts', `plugins { id("org.springframework.boot") version "3.3.0" }\n// implementation("no:cuenta:1.0")\ndependencies {\n implementation("com.google.guava:guava:33.0.0-jre")\n testImplementation 'org.mockito:mockito-core:5.8.0'\n implementation("a.b:c:$v")\n}`),
    F('gradle/libs.versions.toml', '[versions]\nokhttp = "4.12.0"\n[libraries]\nokhttp = { module = "com.squareup.okhttp3:okhttp", version.ref = "okhttp" }\n'),
    F('app/gradle.lockfile', 'com.google.guava:guava:33.0.0-jre=runtimeClasspath\ncom.google.guava:failureaccess:1.0.2=runtimeClasspath\n')
  ])
  assert.strictEqual(by(s, 'com.google.guava:guava').installed, '33.0.0-jre')
  assert.strictEqual(by(s, 'org.mockito:mockito-core').scope, 'test')
  assert.strictEqual(by(s, 'a.b:c').version, '')
  assert.strictEqual(by(s, 'com.squareup.okhttp3:okhttp').version, '4.12.0')
  assert(!by(s, 'no:cuenta'))
  assert(s.transitive.some((d) => d.name === 'com.google.guava:failureaccess'))
  assert(s.notes.some((n) => /parcial|patrones/.test(n)))
})

test('.NET: csproj, versiones centrales y packages.lock.json con transitivas', () => {
  const s = K.readStack([
    F('Api/Api.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Serilog" /><PackageReference Include="Dapper" Version="2.1.24" /></ItemGroup></Project>'),
    F('Directory.Packages.props', '<Project><ItemGroup><PackageVersion Include="Serilog" Version="3.1.1" /></ItemGroup></Project>'),
    F('Api/packages.lock.json', { dependencies: { 'net8.0': { Serilog: { type: 'Direct', requested: '[3.1.1, )', resolved: '3.1.1' }, 'System.Text.Json': { type: 'Transitive', resolved: '8.0.0' }, Otro: { type: 'Project' } } } })
  ])
  assert.strictEqual(by(s, 'Serilog').version, '3.1.1')
  assert.strictEqual(by(s, 'Serilog').installed, '3.1.1')
  assert.strictEqual(by(s, '.net').version, '8.0')
  assert.deepStrictEqual(s.transitive.map((d) => d.name), ['System.Text.Json'])
})

test('Node: package-lock, pnpm y yarn separan directas, transitivas y versión resuelta', () => {
  const pkg = F('package.json', { dependencies: { react: '^18.0.0' }, devDependencies: { '@types/node': '^22.0.0' } })
  const npm = K.readStack([pkg, F('package-lock.json', { packages: { '': {}, 'node_modules/react': { version: '18.3.1' }, 'node_modules/@types/node': { version: '22.1.0', dev: true }, 'node_modules/loose-envify': { version: '1.4.0' }, 'node_modules/x/node_modules/react': { version: '17.0.0' } } })])
  const pnpm = K.readStack([pkg, F('pnpm-lock.yaml', "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      react:\n        specifier: ^18.0.0\n        version: 18.3.1\n    devDependencies:\n      '@types/node':\n        specifier: ^22.0.0\n        version: 22.1.0\npackages:\n  react@18.3.1:\n    resolution: {integrity: x}\n  loose-envify@1.4.0:\n    resolution: {integrity: y}\nsnapshots:\n  '@types/node@22.1.0': {}\n")])
  const yarn = K.readStack([pkg, F('yarn.lock', '# yarn lockfile v1\n\n"@types/node@^22.0.0":\n  version "22.1.0"\n\nloose-envify@^1.1.0:\n  version "1.4.0"\n\nreact@^17.0.0:\n  version "17.0.0"\n\nreact@^18.0.0:\n  version "18.3.1"\n')])
  for (const [name, s] of [['npm', npm], ['pnpm', pnpm], ['yarn', yarn]]) {
    assert.strictEqual(by(s, 'react').installed, '18.3.1', name)
    assert.strictEqual(by(s, '@types/node').installed, '22.1.0', name)
    assert.strictEqual(by(s, '@types/node').scope, 'dev', name)
    assert(s.transitive.some((d) => d.name === 'loose-envify' && d.version === '1.4.0'), `${name}: transitiva`)
    assert(!s.direct.some((d) => d.name === 'loose-envify'), `${name}: una transitiva no se presenta como declarada`)
  }
})

test('Python: requirements, pyproject y lock', () => {
  const s = K.readStack([
    F('pyproject.toml', '[project]\nname="x"\ndependencies=["Django>=5.0"]\n[project.optional-dependencies]\nx=["redis==5.0.1"]\n'),
    F('requirements-dev.txt', 'pytest==8.0.0 # x\n-r base.txt\n'),
    F('uv.lock', '[[package]]\nname="django"\nversion="5.0.4"\n[[package]]\nname="asgiref"\nversion="3.8.1"\n')
  ])
  assert.strictEqual(by(s, 'Django').installed, '5.0.4')
  assert.strictEqual(by(s, 'pytest').scope, 'dev')
  assert(s.transitive.some((d) => d.name === 'asgiref'))
})

test('lectura del repo: nada fuera de la raíz, archivo roto declarado y caché por cambios', () => {
  const dir = fs.mkdtempSync(path.join(out, 'repo-'))
  fs.writeFileSync(path.join(dir, 'pom.xml'), '<project><dependencies><dependency><groupId>g</groupId><artifactId>a</artifactId><version>1.0</version></dependency></dependencies></project>')
  fs.writeFileSync(path.join(dir, 'package.json'), '{roto')
  fs.writeFileSync(path.join(out, 'fuera.csproj'), '<Project><ItemGroup><PackageReference Include="Fuera" Version="1"/></ItemGroup></Project>')
  const s = M.repoStack(dir, ['pom.xml', '../fuera.csproj'])
  assert(by(s, 'g:a') && !by(s, 'Fuera'))
  assert(s.notes.some((n) => n.startsWith('package.json')))
  assert.strictEqual(M.repoStack(dir, ['pom.xml', '../fuera.csproj']), s, 'sin cambios no se relee')
  const merged = M.mergeStack([{ name: 'g:a', version: '' }], s)
  assert.deepStrictEqual([merged[0].version, merged[0].ecosystem], ['1.0', 'maven'])
})

test('traza: resultado enmascarado, cambios posteriores y corrección comprobada', () => {
  const ok = R.trace([edit('src/a.ts'), run('npm test')])
  assert.strictEqual(R.stageOf({ executed: true, decided: false, current: ok.current }), 'tested')
  assert.strictEqual(R.trace([edit('a.ts'), run('npm test | tail -5')]).current.length, 0, 'la tubería oculta el resultado')
  const stale = R.trace([edit('a.ts'), run('npm test'), edit('a.ts')])
  assert(stale.stale && stale.current.length === 0)
  const fix = R.trace([edit('a.ts'), run('npm test', 'error', 'TypeError: x'), edit('src/b.ts'), run('npm test')])
  assert.deepStrictEqual([fix.corrections.length, fix.corrections[0].files], [1, ['src/b.ts']])
  assert.strictEqual(R.trace([run('npm test', 'error'), run('npm test')]).corrections.length, 0, 'sin cambio no hay corrección')
  assert.strictEqual(R.trace([run('npm test', 'error', 'Permission denied by user')]).checks.length, 0)
  assert.strictEqual(R.stageOf({ executed: true, decided: true, current: R.trace([edit('a'), run('npm run typecheck')]).current, approved: true }), 'checked', 'compilar no es probar')
})

test('aprendizaje: terminar la tarea no verifica; las pruebas y tu confirmación sí', () => {
  const chat = (messages, activity) => [{ convId: 'c1', taskId: 't1', messages, activity }]
  const t = task('t1', { title: 'Añadir reintentos', description: 'El socket se cae' })
  const [a] = D.solutionsFromTasks(data({ tasks: [t], chats: chat([], [edit('src/ws.ts')]) }))
  assert.strictEqual(a.evidence.stage, 'executed')
  assert(a.text.includes('sin comprobar') && a.evidence.problem === 'El socket se cae')
  const [b] = D.solutionsFromTasks(data({ tasks: [t], chats: chat([], [edit('src/ws.ts'), run('npm test')]) }))
  assert.strictEqual(b.evidence.stage, 'tested')
  const [c] = D.solutionsFromTasks(data({ tasks: [t], chats: chat([user('Ya funciona.')], [edit('src/ws.ts'), run('npm test')]) }))
  assert.strictEqual(c.evidence.stage, 'verified')
  assert(c.confidence > b.confidence && b.confidence > a.confidence)
})

test('decisiones: sin frases clave fijas; la propuesta aceptada se presenta como inferencia y lo de la IA no es tuyo', () => {
  const msgs = [ai('Te propongo usar SQLite para la caché local.'), user('Dale, hazlo'), ai('Decidimos usar Mongo.'), user('Prefiero que los errores se registren en un archivo.')]
  const ds = C.decisionsFromTasks(data({ tasks: [task('t1', { status: 'doing' })], chats: [{ convId: 'c1', taskId: 't1', messages: msgs }] }))
  assert(ds.some((d) => d.origin === 'derived' && d.text.includes('Prefiero')))
  const acc = ds.find((d) => d.text.includes('SQLite'))
  assert(acc.origin === 'model' && acc.confidence < 0.5 && acc.text.includes('Dale'))
  assert(!ds.some((d) => d.text.includes('Mongo')))
  assert.strictEqual(C.acceptedProposals([ai('Te propongo usar Redis.'), user('Sí, pero no uses Redis')]).length, 0, 'un sí con reparos no es aceptar')
  assert(ds.every((d) => d.kind === 'decision'))
})

test('extracción con IA: solo con cita literal, autor decidido por la app y siempre pendiente', () => {
  const msgs = [user('Las fechas las guardamos siempre en UTC para evitar líos.'), ai('También podríamos cachear las respuestas en memoria.')]
  const ctx = { task: { id: 't1', title: 'Fechas' }, project: 'alfa', repoId: 1, convId: 'c1' }
  const out1 = JSON.stringify([
    { decision: 'Guardar las fechas en UTC', quote: 'guardamos siempre en UTC', reason: '' },
    { decision: 'Cachear respuestas en memoria', quote: 'cachear las respuestas en memoria' },
    { decision: 'Usar Kubernetes en producción', quote: 'usaremos kubernetes seguro' }
  ])
  const r = C.parseExtraction(`Claro:\n${out1}`, msgs, ctx)
  assert.strictEqual(r.length, 2, 'la cita inventada se descarta')
  assert.strictEqual(r[0].evidence.author, 'usuario')
  assert.strictEqual(r[1].evidence.author, 'asistente')
  assert(r[1].text.includes('no consta que la aceptaras'))
  assert.deepStrictEqual(C.parseExtraction('no es json', msgs, ctx), [])
  const s = createBrainStore(db())
  assert.strictEqual(s.propose(r), 2)
  s.sync([], ['decision', 'correction'])
  assert(s.list().every((i) => i.status === 'pending'), 'el refresco no las retira')
  s.resolve(s.list()[0].id, 'reject')
  assert.strictEqual(s.propose(r), 0)
  assert(C.extractionPrompt([user('token=ghp_abcdefghijklmnopqrstuvwxyz0123456789 ok')]).includes('oculto'))
})

test('extracción con IA: no repite lo registrado ni toma órdenes por decisiones', () => {
  const msgs = [user('Prefiero nombres de funciones en español. Añade la función y ejecuta exactamente: npm test'), user('A partir de ahora ejecuta las pruebas antes de cada entrega.'), user('Las fechas las guardamos siempre en UTC.')]
  const ctx = { task: { id: 't1', title: 'x' }, project: 'alfa', repoId: 1, convId: 'c1' }
  const known = ['Prefiero nombres de funciones en español.']
  const answer = JSON.stringify([
    { decision: 'Nombrar las funciones en español', quote: 'Prefiero nombres de funciones en español' },
    { decision: 'Ejecutar las pruebas con el comando npm test, tal como se indicó', quote: 'ejecuta exactamente: npm test' },
    { decision: 'Ejecutar las pruebas antes de cada entrega', quote: 'A partir de ahora ejecuta las pruebas antes de cada entrega' },
    { decision: 'Guardar las fechas en UTC', quote: 'guardamos siempre en UTC' },
    { decision: 'Usar UTC para las fechas', quote: 'guardamos siempre en UTC' }
  ])
  const r = C.parseExtraction(answer, msgs, ctx, known)
  assert.deepStrictEqual(r.map((d) => d.title), ['Ejecutar las pruebas antes de cada entrega', 'Guardar las fechas en UTC'])
  assert(C.extractionPrompt(msgs, known).includes('ya están registradas'))
})

const advisory = { id: 'GHSA-aaaa-bbbb-cccc', summary: 'Prototype pollution', aliases: ['CVE-2026-1111'], database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'lodash', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.19' }] }] }] }
const vulnRepo = repo(1, 'Alfa', [{ name: 'lodash', version: '^4.17.0', installed: '4.17.15', ecosystem: 'npm', scope: 'prod' }, { name: 'express', version: '^4.0.0', ecosystem: 'npm' }], { transitive: [{ name: 'lodash', version: '4.0.0', ecosystem: 'npm' }] })
const fakeOsv = (hit) => async (url, body) => (url.endsWith('/querybatch') ? { results: body.queries.map((q) => (hit(q) ? { vulns: [{ id: advisory.id }] } : {})) } : advisory)

test('OSV: solo nombres y versiones exactas; versión corregida, transitivas y consulta vacía', async () => {
  const q = O.osvQueries([vulnRepo])
  assert.deepStrictEqual([q.queries.length, q.skipped], [2, 1])
  assert.deepStrictEqual(Object.keys(q.queries[0]).sort(), ['ecosystem', 'name', 'version'])
  const r = await O.osvScan(q.queries, fakeOsv(() => true))
  const drafts = O.vulnerabilityDrafts(r.findings, [vulnRepo], NOW)
  const direct = drafts.find((d) => d.evidence.installed === '4.17.15')
  assert(direct.text.includes('Corregida en 4.17.19') && direct.text.includes('directa') && direct.evidence.severity === 'HIGH')
  assert(drafts.find((d) => d.evidence.installed === '4.0.0').text.includes('transitiva'))
  assert.strictEqual(O.fixedIn(advisory, 'lodash', '4.18.0'), '')
  await assert.rejects(O.osvScan(q.queries, async () => ({})), /interpretar/)
})

test('vulnerabilidades en el cerebro: pendiente, plan con datos propios y se retira al actualizar', async () => {
  const s = createBrainStore(db())
  let repos = [vulnRepo]
  const b = createBrain(s, () => data({ repos }))
  const r = await b.scanVulnerabilities(fakeOsv((q) => q.version === '4.17.15'))
  assert.deepStrictEqual([r.found, r.checked, r.skipped], [1, 2, 1])
  b.refresh()
  const [v] = s.list({ kind: 'vulnerability' })
  assert.strictEqual(v.status, 'pending')
  assert.throws(() => s.resolve(v.id, 'global'), /proyecto/)
  const plan = b.planRequest(v.id)
  assert(plan.request.includes('GHSA-aaaa-bbbb-cccc') && plan.request.includes('4.17.19') && !plan.request.includes('Prototype'))
  repos = [{ ...vulnRepo, deps: [{ ...vulnRepo.deps[0], installed: '4.17.21' }] }]
  b.refresh()
  assert.strictEqual(s.get(v.id).status, 'obsolete')
})

test('continuidad: otra tarea recupera la decisión, explica por qué y no la copia entera', () => {
  const s = createBrainStore(db())
  const alfa = repo(1, 'Alfa', [{ name: 'ws', version: '^8.0.0', ecosystem: 'npm' }])
  const first = task('t1', { title: 'Corregir reconexión del websocket', sessions: [session({ done: ['Reintento exponencial en websocket'], pending: ['Probar sin red'] })] })
  const second = task('t2', { title: 'Reconexión del websocket en notificaciones', status: 'doing' })
  const d = data({ tasks: [first, second], repos: [alfa], chats: [{ convId: 'c1', taskId: 't1', messages: [user('Decidimos usar ws con espera exponencial para la reconexión del websocket.'), user('otra charla irrelevante sobre el almuerzo')], activity: [edit('src/socket.ts'), run('npm test', 'error', 'timeout'), edit('src/socket.ts'), run('npm test')] }] })
  const b = createBrain(s, () => d)
  b.refresh()
  assert(s.list().every((i) => i.status === 'pending'))
  const kinds = s.list().map((i) => i.kind).sort()
  assert.deepStrictEqual(kinds, ['correction', 'decision', 'solution'])
  const sol = s.list({ kind: 'solution' })[0]
  const links = s.linksOf(`knowledge:${sol.id}`)
  assert(links.some((l) => l.type === 'derived_from' && l.dst.startsWith('knowledge:')), 'decisión que la originó')
  assert(links.some((l) => l.type === 'verified_by' && l.dst === 'conv:c1'))
  assert(links.some((l) => l.type === 'used_in' && l.src === 'tech:ws'))
  const c = b.context('Sigamos con la reconexión del websocket', { taskId: 't2' })
  assert(c.text.includes('sin confirmar') && c.text.includes('de la tarea «Corregir reconexión del websocket»'), c.text)
  assert(!c.text.includes('almuerzo'))
  assert(c.used.every((u) => u.reason && u.reason !== ''), 'cada elemento se justifica')
  assert.strictEqual(b.context('¿Qué tiempo hará mañana en la playa?'), null)
  const resume = b.context('¿En qué estábamos? ¿Qué quedó pendiente?')
  assert(resume.text.includes('tarea activa') && resume.text.includes('Reconexión del websocket en notificaciones'), resume.text)
  // una exclusión retira también lo nuevo
  d.excluded = { taskIds: new Set(['t1']), projects: new Set() }
  b.refresh()
  assert.strictEqual(s.list().length, 0)
})

test('preferencias confirmadas y coste estimado junto a la recomendación', () => {
  const s = createBrainStore(db())
  const news = { id: 'n', sourceId: 'gh-electron-electron', source: 'Releases', title: 'v43.0.0', url: 'https://github.com/x', summary: '', published: NOW, score: 1, topics: [], urgent: false, read: false }
  const b = createBrain(s, () => data({ repos: [repo(1, 'Alfa', [{ name: 'electron', version: '^42.0.0' }])], news: [news], preferences: [{ text: 'Actualizar electron solo tras probar el empaquetado', project: 'alfa' }] }))
  b.refresh()
  const [r] = s.list({ kind: 'recommendation' })
  assert(r.text.includes('Ya tienes confirmado') && r.text.includes('estimación'))
  assert.strictEqual(r.evidence.costEstimate, 'medio-alto')
})

test('migración v12 → v13 conserva filas, ids, historial y lo nuevo cabe', () => {
  const file = path.join(out, 'mig.db')
  const c = new DatabaseSync(file)
  S.applyMigrations(c, S.MIGRATIONS.filter((m) => m.version <= 12))
  const ins = c.prepare("INSERT INTO pai_knowledge (kind,title,text,origin,status,dedupe,created_at,updated_at) VALUES ('solution','t',?,'user','confirmed',?,1,1)")
  ins.run('uno', 'a'); ins.run('dos', 'b')
  c.prepare("DELETE FROM pai_knowledge WHERE dedupe = 'b'").run()
  c.prepare("INSERT INTO pai_knowledge_history (knowledge_id,at,action) VALUES (1,1,'confirm')").run()
  assert.throws(() => c.prepare("INSERT INTO pai_knowledge (kind,title,text,origin,dedupe,created_at,updated_at) VALUES ('decision','t','x','user','d',1,1)").run())
  assert.strictEqual(S.migrate(c), 13)
  assert.strictEqual(S.migrate(c), 13)
  assert.strictEqual(c.prepare('PRAGMA database_list').all().length, 1, 'no deja abierta una base temporal')
  assert.strictEqual(c.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'pai_knowledge\\_%' ESCAPE '\\' AND name NOT IN ('pai_knowledge_history','pai_knowledge_status','pai_knowledge_history_item')").get().n, 0)
  const s = createBrainStore(c)
  assert.deepStrictEqual([s.get(1).text, s.get(1).status, s.history(1).length], ['uno', 'confirmed', 1])
  s.propose([{ kind: 'decision', title: 't', text: 'nueva', project: '', origin: 'user', confidence: 1, evidence: {}, terms: [], dedupe: 'z' }])
  assert.strictEqual(s.list({ kind: 'decision' })[0].id, 3, 'un id borrado no se reutiliza')
  c.close()
})

;(async () => {
  let ok = 0
  for (const [name, fn] of results) {
    try { await fn(); ok++; console.log(`ok    ${name}`) } catch (e) { console.log(`FALLO ${name}\n      ${e.stack.split('\n').slice(0, 5).join('\n      ')}`) }
  }
  console.log(`\n${ok}/${results.length} pruebas superadas`)
  for (const c of open) try { c.close() } catch {}
  try { fs.rmSync(out, { recursive: true, force: true }) } catch {}
  process.exit(ok === results.length ? 0 : 1)
})()
