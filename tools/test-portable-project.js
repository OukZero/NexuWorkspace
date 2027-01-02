// Hito 16 — proyecto portable: exportar archivos originales y conocimiento, reconstruir en otra base y rechazar lo peligroso.
// Todo en bases y carpetas temporales. Requiere `npm run build` (usa el worker de análisis compilado).
const K = require('./pi-test-kit')
const { assert, fs, path, root, setup, count, out } = K
const P = path.join(root, 'portability')
const { createPortability } = require(path.join(P, 'service.ts'))
const C = require(path.join(P, 'container.ts'))
const F = require(path.join(P, 'files.ts'))
const R = require(path.join(P, 'restore.ts'))
const { createPkStore } = require(path.join(root, 'context/project/store.ts'))

const results = []
const test = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`OK   ${name}`) } catch (e) { results.push(false); console.log(`FALLA ${name}\n     ${e.stack}`) }
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0, 255, 1, 2])
const SECRET = 'Server=db;User=sa;Password=NoDebeSalir99;'
const FILES = {
  'package.json': JSON.stringify({ name: 'portable-demo', scripts: { test: 'vitest' }, dependencies: { react: '^19.0.0' } }),
  'README.md': '# Demo portable\n\n## Ejecución\n\nnpm test\n',
  'Demo.sln': 'Microsoft Visual Studio Solution File, Format Version 12.00\r\n',
  'src/Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web" />\r\n',
  'src/Api/Program.cs': 'var app = WebApplication.Create(args);\r\napp.Run();\r\n',
  'src/web/main.ts': "import { money } from '../shared/money'\nexport const token = crypto.randomUUID()\nexport type L = { password: string }\nmoney()\n",
  'src/shared/money.ts': 'export function money(){ return 1 }\n',
  'src/copia.ts': 'export function money(){ return 1 }\n',
  'assets/logo.png': PNG,
  'docs/Guía de inicio (v2).md': 'Texto con acentos y espacios\n',
  '.env': 'API_KEY=valor-que-no-viaja-123',
  'appsettings.json': JSON.stringify({ ConnectionStrings: { Main: SECRET } }),
  'certs/server.pfx': 'clave',
  'data/local.db': 'datos',
  'node_modules/x/index.js': 'module.exports = 1\n',
  'bin/Debug/Api.dll': PNG,
  '.git/config': '[remote]\n'
}
const ALL = { proposals: true, observations: true, history: true }
const dirs = () => fs.mkdtempSync(path.join(out, 'dest-'))
const read = (d, rel) => fs.readFileSync(path.join(d, ...rel.split('/')))
const forge = (zip, edit) => {
  const files = C.readZip(zip, C.PROJECT_ZIP_LIMITS)
  edit(files)
  // un origen hostil cuadra también el inventario
  const m = JSON.parse(files.get('manifest.json').toString())
  for (const i of m.inventory) i.bytes = files.get(i.path).length
  files.set('manifest.json', Buffer.from(JSON.stringify(m)))
  files.delete('integrity/checksums.json')
  files.set('integrity/checksums.json', Buffer.from(JSON.stringify(Object.fromEntries([...files].map(([k, b]) => [k, C.sha256(b)])))))
  return C.writeZip(files)
}
const editIndex = (fn) => (files) => { const v = JSON.parse(files.get('project/files.json').toString()); fn(v); files.set('project/files.json', Buffer.from(JSON.stringify(v))) }

;(async () => {
  const a = await setup('origen', FILES)
  const pk = createPkStore(a.c)
  const prop = pk.propose({ kind: 'architectural-decision', scope: 'project', text: 'Se eligió una API mínima para no cargar controladores', origin: 'user', confidence: 1, dedupe: 'api-minima' }, a.pid, 'conv-x')
  pk.confirmProject(prop.id)
  const A = createPortability({ conn: a.c, appVersion: 'test' })
  const exportProject = async (selection) => {
    const pv = await A.preview({ projectId: a.pid, mode: 'project', include: ALL, files: selection })
    const zip = A.bytes(pv.previewId).data
    A.exported(pv.previewId)
    return { pv, zip }
  }
  const first = await exportProject()
  const status = (pv, p) => pv.project.files.find((f) => f.path === p)

  await test('P1 viajan los originales (C#, TypeScript, binarios, documentación y nombres con espacios)', () => {
    for (const f of ['Demo.sln', 'src/Api/Api.csproj', 'src/Api/Program.cs', 'src/web/main.ts', 'assets/logo.png', 'docs/Guía de inicio (v2).md', 'README.md', 'package.json']) assert.strictEqual(status(first.pv, f)?.status, 'included', f)
    assert.strictEqual(status(first.pv, 'assets/logo.png').binary, true)
    assert.strictEqual(status(first.pv, 'assets/logo.png').sha256, C.sha256(PNG))
    const blobs = [...C.readZip(first.zip, C.PROJECT_ZIP_LIMITS).keys()].filter((k) => k.startsWith('blobs/'))
    assert.strictEqual(blobs.length, new Set(first.pv.project.files.filter((f) => f.status === 'included').map((f) => f.sha256)).size, 'los duplicados se guardan una vez')
  })

  await test('P2 secretos, claves, bases, dependencias y .git quedan fuera y se informan', () => {
    for (const [f, why] of [['.env', /sensible/], ['certs/server.pfx', /sensible/], ['appsettings.json', /secreto/], ['data/local.db', /base de datos/], ['node_modules/', /regenerable/], ['bin/', /regenerable/], ['.git/', /Git/]]) assert.match(status(first.pv, f)?.reason ?? '', why, f)
    const all = [...C.readZip(first.zip, C.PROJECT_ZIP_LIMITS).values()].map((b) => b.toString('utf8')).join('\n')
    for (const s of ['NoDebeSalir99', 'valor-que-no-viaja-123', '[remote]']) assert.ok(!all.includes(s), s)
  })

  await test('P3 excepciones: permiten lo revisable, nunca archivos sensibles ni .git', async () => {
    const { pv } = await exportProject({ allow: ['appsettings.json', 'bin/', '.env', '.git/', 'certs/server.pfx'] })
    assert.strictEqual(status(pv, 'appsettings.json').status, 'included')
    assert.strictEqual(status(pv, 'bin/Debug/Api.dll').status, 'included')
    for (const f of ['.env', '.git/', 'certs/server.pfx']) assert.strictEqual(status(pv, f).status, 'excluded', f)
  })

  await test('P4 exportación parcial: recorta por carpeta y tipo y avisa de dependencias rotas', async () => {
    const { pv } = await exportProject({ omit: ['src/shared', 'assets'], categories: ['code', 'manifest'] })
    assert.strictEqual(status(pv, 'README.md').status, 'excluded')
    assert.ok(pv.project.missing.some((m) => m.startsWith('src/web/main.ts → src/shared/money')), pv.project.missing.join())
    assert.ok(pv.warnings.some((w) => /dependencias quedan rotas/.test(w)))
  })

  const b = await setup('destino', { 'otro.md': '# otro' })
  const stages = []
  const B = createPortability({ conn: b.c, appVersion: 'test', backupDir: path.join(out, 'copias'), stage: (s) => stages.push(s) })
  const open = (zip) => { const r = B.open(zip, 'p.zip'); assert.strictEqual(r.status, 'ready'); return r.inspection }
  const dest = path.join(dirs(), 'portable-demo')
  let projectId = 0

  await test('P5 reconstrucción en carpeta nueva: idéntica, sin Git, registrada y con conocimiento', async () => {
    const found = open(first.zip)
    assert.ok(found.project.files.length && found.mode === 'project' && found.schemaVersion === 2)
    const plan = B.restorePlan(found.token, dest)
    assert.ok(plan.files.every((f) => f.state === 'new') && !plan.exists)
    assert.ok(!fs.existsSync(dest), 'planificar no escribe nada')
    const rep = await B.restore(found.token, { overwrite: [], adopt: true })
    assert.deepStrictEqual(rep.errors, [])
    const included = found.project.files.filter((f) => f.status === 'included')
    assert.strictEqual(rep.verified, included.length)
    for (const f of included) assert.ok(read(dest, f.path).equals(Buffer.from(FILES[f.path])), f.path)
    for (const f of ['.env', '.git', 'node_modules', 'appsettings.json']) assert.ok(!fs.existsSync(path.join(dest, f)), f)
    assert.ok(stages.length >= 3)
    projectId = rep.projectId
    assert.ok(projectId > 0)
    assert.strictEqual(rep.knowledge.adopted, 1)
    assert.ok(createPkStore(b.c).known(projectId, 'Se eligió una API mínima para no cargar controladores'), 'la decisión queda confirmada')
    assert.deepStrictEqual(fs.readdirSync(path.dirname(dest)), ['portable-demo'], 'sin restos de preparación')
  })

  await test('P6 importar otra vez en el mismo destino no cambia nada ni duplica', async () => {
    const found = open(first.zip)
    const plan = B.restorePlan(found.token, dest)
    assert.strictEqual(plan.destination, dest)
    assert.ok(plan.files.every((f) => f.state === 'same'))
    const rep = await B.restore(found.token, { overwrite: [], adopt: true })
    assert.strictEqual(rep.written.length + rep.replaced.length, 0)
    assert.strictEqual(rep.projectId, projectId)
    assert.strictEqual(count(b.c, 'pai_kx_imports', "WHERE state = 'active'"), 1)
    assert.strictEqual(count(b.c, 'pai_pk_entries', "WHERE status = 'active'"), 1)
  })

  await test('P7 conflictos: se conservan salvo autorización, con copia, y lo ajeno no se toca', async () => {
    fs.writeFileSync(path.join(dest, 'README.md'), 'editado aquí\n')
    fs.writeFileSync(path.join(dest, 'Demo.sln'), 'mío\n')
    fs.writeFileSync(path.join(dest, 'propio.txt'), 'no está en el paquete')
    const found = open(first.zip)
    const plan = B.restorePlan(found.token, dest)
    assert.deepStrictEqual(plan.files.filter((f) => f.state === 'conflict').map((f) => f.path).sort(), ['Demo.sln', 'README.md'])
    const diff = B.restoreDiff(found.token, 'README.md')
    assert.ok(diff.current.includes('editado aquí') && diff.incoming.includes('Demo portable'))
    const rep = await B.restore(found.token, { overwrite: ['README.md'], adopt: false })
    assert.deepStrictEqual([rep.replaced, rep.kept], [['README.md'], ['Demo.sln']])
    assert.strictEqual(read(dest, 'Demo.sln').toString(), 'mío\n')
    assert.strictEqual(read(dest, 'propio.txt').toString(), 'no está en el paquete')
    assert.strictEqual(read(rep.backupDir, 'README.md').toString(), 'editado aquí\n')
  })

  await test('P8 carpeta con otras cosas: se usa una subcarpeta propia', () => {
    const d = dirs()
    fs.writeFileSync(path.join(d, 'ajeno.txt'), 'x')
    const found = open(first.zip)
    assert.strictEqual(B.restorePlan(found.token, d).destination, path.join(d, found.name))
  })

  await test('P9 paquetes alterados o con rutas peligrosas se rechazan antes de escribir', () => {
    const blob = `blobs/${status(first.pv, 'README.md').sha256}`
    const set = (p) => editIndex((v) => { v.find((f) => f.path === 'README.md').path = p })
    for (const [name, zip, re] of [
      ['contenido cambiado', forge(first.zip, (f) => f.set(blob, Buffer.from('otra cosa'))), /alterado/],
      ['contenido ausente', forge(first.zip, (f) => f.delete(blob)), /falta el contenido/],
      ['contenido sobrante', forge(first.zip, (f) => f.set(`blobs/${'a'.repeat(64)}`, Buffer.from('x'))), /no figura/],
      ['tamaño falso', forge(first.zip, editIndex((v) => { v.find((f) => f.path === 'README.md').size += 1 })), /alterado/],
      ['salida del destino', forge(first.zip, set('../fuera.txt')), /rechazado/],
      ['ruta absoluta', forge(first.zip, set('C:/Windows/x.txt')), /rechazado/],
      ['hooks de Git', forge(first.zip, set('.git/hooks/pre-commit')), /reservada/],
      ['nombre corto de .git', forge(first.zip, set('GIT~1/config')), /reservada/],
      ['flujo alternativo', forge(first.zip, set('a.txt:oculto')), /no permitido/],
      ['dispositivo', forge(first.zip, set('src/CON.txt')), /Windows/],
      ['sensible', forge(first.zip, set('config/.env')), /sensible/],
      ['repetida', forge(first.zip, set('demo.sln')), /repetidas/],
      ['archivo y carpeta', forge(first.zip, set('src')), /archivo y carpeta/]
    ]) {
      let said = 'aceptado'
      try { B.open(zip, 'x.zip') } catch (e) { said = e.message }
      assert.match(said, re, `${name}: ${said}`)
    }
  })

  await test('P10 destino sensible o a través de un enlace: rechazado', () => {
    const found = open(first.zip)
    assert.throws(() => B.restorePlan(found.token, path.join(out, 'fake', 'userdata', 'x')), /No se puede/)
    const real = dirs()
    const link = path.join(dirs(), 'enlace')
    fs.symlinkSync(real, link, 'junction')
    assert.throws(() => B.restorePlan(found.token, link), /enlace/)
    const inside = dirs()
    fs.symlinkSync(real, path.join(inside, 'src'), 'junction')
    const entries = found.project.files.filter((f) => f.path === 'src/web/main.ts')
    assert.strictEqual(R.analyzeDestination(inside, entries)[0].state, 'blocked')
  })

  await test('P11 un fallo a mitad deshace lo escrito y repone lo reemplazado', () => {
    const d = dirs()
    fs.writeFileSync(path.join(d, 'a.txt'), 'anterior')
    const data = (t) => Buffer.from(t)
    const entry = (p, t) => ({ path: p, status: 'included', sha256: C.sha256(data(t)), size: t.length, mtime: 0 })
    const entries = [entry('a.txt', 'nuevo a'), entry('sub/b.txt', 'nuevo b'), entry('sub/c.txt', 'nuevo c')]
    const blobs = new Map([['nuevo a', 0], ['nuevo b', 0], ['nuevo c', 0]].map(([t]) => [C.sha256(data(t)), data(t)]))
    const copy = fs.copyFileSync
    fs.copyFileSync = (from, to, mode) => { if (String(to).endsWith('c.txt') && !String(to).includes('.nexu-')) throw new Error('disco lleno'); return copy(from, to, mode) }
    try { assert.throws(() => R.applyRestore({ dest: d, entries, blobs, overwrite: new Set(['a.txt']), backupDir: path.join(out, 'copias-rollback') }), /se deshizo/i) } finally { fs.copyFileSync = copy }
    assert.deepStrictEqual(fs.readdirSync(d), ['a.txt'])
    assert.strictEqual(read(d, 'a.txt').toString(), 'anterior')
  })

  await test('P12 la siguiente exportación dice qué cambió', async () => {
    fs.writeFileSync(path.join(a.d, 'README.md'), '# cambiado\n')
    fs.writeFileSync(path.join(a.d, 'nuevo.md'), 'nuevo\n')
    fs.rmSync(path.join(a.d, 'Demo.sln'))
    await exportProject() // la referencia es la última exportación guardada
    fs.writeFileSync(path.join(a.d, 'README.md'), '# otra vez\n')
    const { zip } = await exportProject()
    const previous = JSON.parse(C.readZip(zip, C.PROJECT_ZIP_LIMITS).get('manifest.json')).previous
    assert.deepStrictEqual([previous.added, previous.modified, previous.removed], [[], ['README.md'], []])
  })

  await test('P13 paquete antiguo (solo metadatos): se importa y se dice que no hay archivos', async () => {
    const pv = await A.preview({ projectId: a.pid, mode: 'continuity', include: ALL })
    const found = open(A.bytes(pv.previewId).data)
    assert.strictEqual(found.project, undefined)
    assert.ok(found.warnings.some((w) => /Solo metadatos/.test(w)))
    assert.throws(() => B.restorePlan(found.token, dirs()), /no hay archivos/)
    assert.ok(B.import(found.token, 0).items > 0)
  })

  await test('P14 reglas de contenido: código normal pasa; literales y configuración con secretos no', () => {
    for (const [f, t] of [['a.ts', 'const token = randomUUID()'], ['a.ts', 'password: string'], ['a.cs', 'var password = request.Password;'], ['a.yml', 'password: ${DB_PASSWORD}'], ['a.json', '{"token": "<token>"}']]) assert.ok(!F.looksSecret(f, t), t)
    for (const [f, t] of [['a.ts', 'const apiKey = "abcd1234efgh"'], ['a.yml', 'db_password: Sup3rSecreta'], ['a.cs', 'var c = "Server=x;Password=Abc12345;";'], ['a.md', 'postgres://user:clave123@host/db']]) assert.ok(F.looksSecret(f, t), t)
  })

  await test('P15 destino propuesto: carpeta con el nombre del proyecto, libre, y la misma al repetir', () => {
    const base = dirs()
    const C2 = createPortability({ conn: (b.c), appVersion: 'test' })
    const r = C2.open(first.zip, 'p.nexu')
    // el mismo proyecto ya se reconstruyó: se propone aquel sitio
    const again = C2.suggestDestination(r.inspection.token, base)
    assert.strictEqual(again.destination.toLowerCase(), dest.toLowerCase())
    assert.strictEqual(r.inspection.restoredAt.toLowerCase(), dest.toLowerCase())
    assert.ok(again.freeBytes > 0 && again.neededBytes >= 0)
    // sin antecedentes: el nombre, y si está ocupado por otra cosa, uno nuevo
    b.c.exec('DELETE FROM pai_kx_restores')
    const name = F && r.inspection.name
    assert.strictEqual(C2.suggestDestination(r.inspection.token, base).destination, path.join(base, name))
    fs.mkdirSync(path.join(base, name))
    fs.writeFileSync(path.join(base, name, 'ajeno.txt'), 'x')
    assert.strictEqual(C2.suggestDestination(r.inspection.token, base).destination, path.join(base, `${name}-2`))
    assert.deepStrictEqual(fs.readdirSync(path.join(base, name)), ['ajeno.txt'])
  })

  await test('P16 cancelar a mitad de la reconstrucción no deja nada', () => {
    const d = path.join(dirs(), 'cancelado')
    const found = open(first.zip)
    const entries = found.project.files
    const blobs = new Map(entries.filter((e) => e.status === 'included').map((e) => [e.sha256, Buffer.from(FILES[e.path])]))
    const total = []
    assert.throws(() => R.applyRestore({ dest: d, entries, blobs, overwrite: new Set(), backupDir: path.join(out, 'nada'), tick: (n, t) => { total.push(t); if (n === 3) throw new Error('Operación cancelada.') } }), /cancelada.*quedó como estaba/)
    assert.ok(!fs.existsSync(d) && total[0] > 0)
    assert.deepStrictEqual(fs.readdirSync(path.dirname(d)), [])
  })

  await test('P17 archivo ilegible: se informa como no recuperable y el resto viaja', async () => {
    const real = fs.readFileSync
    fs.readFileSync = (p, ...x) => { if (String(p).endsWith('main.ts')) throw new Error('EBUSY'); return real(p, ...x) }
    let c
    try { c = F.collectFiles(a.d, [], {}) } finally { fs.readFileSync = real }
    assert.strictEqual(c.entries.find((e) => e.path === 'src/web/main.ts').status, 'unreadable')
    assert.ok(c.entries.some((e) => e.path === 'src/Api/Program.cs' && e.status === 'included'))
  })

  await test('P18 archivo grande: dentro del límite viaja intacto; por encima se excluye', () => {
    const d = dirs()
    const big = require('crypto').randomBytes(8 * 1024 * 1024)
    fs.writeFileSync(path.join(d, 'grande.bin'), big)
    fs.writeFileSync(path.join(d, 'enorme.bin'), '')
    fs.truncateSync(path.join(d, 'enorme.bin'), F.FILE_LIMITS.fileBytes + 1)
    const c = F.collectFiles(d, [], {})
    assert.strictEqual(c.entries.find((e) => e.path === 'grande.bin').sha256, C.sha256(big))
    assert.match(c.entries.find((e) => e.path === 'enorme.bin').reason, /tamaño máximo/)
    assert.strictEqual(C.readZip(C.writeZip(new Map([['blobs/x', big]])), C.PROJECT_ZIP_LIMITS).get('blobs/x').length, big.length)
  })

  await test('P19 el conocimiento importado conserva su procedencia', () => {
    const rows = b.c.prepare("SELECT origin, basis, state FROM pai_kx_items WHERE kind = 'decision'").all()
    assert.ok(rows.length && rows.every((r) => /^export:/.test(r.origin) && r.basis === 'user-confirmed'))
  })

  console.log(`\n${results.filter(Boolean).length}/${results.length} pruebas`)
  process.exit(results.every(Boolean) ? 0 : 1)
})()
