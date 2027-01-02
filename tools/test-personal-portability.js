// Hito 6 — portabilidad del conocimiento: exportar, importar, continuidad V1/V2 y correo (proveedor simulado; no se envía nada).
// Todo en bases y carpetas temporales. Requiere `npm run build` (usa el worker de análisis compilado).
const K = require('./pi-test-kit')
const http = require('http')
const { assert, fs, path, root, setup, count } = K
const P = path.join(root, 'portability')
const { createPortability } = require(path.join(P, 'service.ts'))
const C = require(path.join(P, 'container.ts'))
const B = require(path.join(P, 'bundle.ts'))
const M = require(path.join(P, 'mail.ts'))
const { createPkStore } = require(path.join(root, 'context/project/store.ts'))

const results = []
const test = async (name, fn) => {
  try { await fn(); results.push(true); console.log(`OK   ${name}`) } catch (e) { results.push(false); console.log(`FALLA ${name}\n     ${e.stack}`) }
}

const KEY = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0000000000000000000000000000\n-----END RSA PRIVATE KEY-----'
const V1 = {
  'package.json': JSON.stringify({ name: 'demo-app', scripts: { dev: 'vite --token=abc123456789' }, dependencies: { react: '^18.0.0', lodash: '^4.0.0' } }),
  '.env': 'SECRET_KEY=no-debe-salir-nunca-123',
  'README.md': '# Demo\n\n## Instalación\n\nnpm install\n',
  'src/orderService.ts': 'export function createOrder(){ return 1 }\nexport function cancelOrder(){ return 2 }\n',
  'src/paymentGateway.ts': 'export function chargeCard(){ return 1 }\nexport function refundCard(){ return 2 }\n',
  'src/legacyReport.ts': 'export function buildLegacyReport(){ return 1 }\nexport function printLegacyReport(){ return 2 }\n',
  'src/shared/format.ts': 'export function formatMoney(){ return 1 }\n',
  'src/util.ts': 'export function alphaOne(){ return 1 }\nexport function betaTwo(){ return 2 }\n',
  'src/main.ts': "import { createOrder } from './orderService'\nimport { formatMoney } from './shared/format'\ncreateOrder(); formatMoney()\n"
}
const V2 = {
  'package.json': JSON.stringify({ name: 'demo-app', scripts: { dev: 'vite' }, dependencies: { react: '^19.0.0', zod: '^3.0.0' } }),
  'src/orders/orderService.ts': V1['src/orderService.ts'],
  'src/paymentGateway.ts': 'export function chargePayment(){ return 10 }\nexport function refundCard(){ return 2 }\n',
  'src/shared/format.ts': V1['src/shared/format.ts'],
  'src/core/util.ts': V1['src/util.ts'],
  'src/legacy/util.ts': V1['src/util.ts'],
  'src/notifications.ts': 'export function sendNotice(){ return 1 }\n'
}
const T = {
  format: 'formatMoney vive en src/shared/format.ts y redondea a dos decimales',
  charge: 'La función chargeCard valida el límite antes de cobrar al cliente',
  legacy: 'El informe antiguo se genera con buildLegacyReport en src/legacyReport.ts',
  missing: 'El archivo src/inexistente.ts gestiona las alertas nocturnas',
  style: 'Las personas usuarias prefieren respuestas breves en pantalla',
  ambiguous: 'La utilidad alphaOne está en src/util.ts',
  order: 'La cancelación pasa por cancelOrder dentro de src/orderService.ts',
  cents: 'Los importes monetarios del sistema se persisten como centavos',
  secret: 'El acceso de pruebas usa password=Sup3rSecreta123 contra staging'
}
const ALL = { proposals: true, observations: true, history: true }

function confirm(c, pid, text, kind = 'contextual-observation', resolution = 'keep-both') {
  const pk = createPkStore(c)
  const p = pk.propose({ kind, scope: 'project', text, origin: 'user', confidence: 1, dedupe: text.toLowerCase() }, pid, 'conv-x')
  return pk.confirmProject(p.id, undefined, resolution).entry
}
const unzip = (zip) => C.readZip(zip)
const allText = (files) => [...files.values()].map((b) => b.toString('utf8')).join('\n')
/** Reconstruye un paquete tras alterar archivos, recalculando las sumas (simula un origen hostil, no una simple corrupción). */
const forge = (zip, edit, { sums = true } = {}) => {
  const files = unzip(zip)
  edit(files)
  if (sums) {
    files.delete('integrity/checksums.json')
    files.set('integrity/checksums.json', Buffer.from(JSON.stringify(Object.fromEntries([...files].map(([k, b]) => [k, C.sha256(b)])))))
  }
  return C.writeZip(files)
}
const editJson = (name, fn) => (files) => { const v = JSON.parse(files.get(name).toString()); files.set(name, Buffer.from(JSON.stringify(fn(v) ?? v))) }

;(async () => {
  const a = await setup('origen', V1)
  confirm(a.c, a.pid, T.format)
  confirm(a.c, a.pid, T.charge)
  confirm(a.c, a.pid, T.legacy, 'architectural-decision')
  confirm(a.c, a.pid, T.missing)
  confirm(a.c, a.pid, T.style)
  confirm(a.c, a.pid, T.ambiguous)
  confirm(a.c, a.pid, T.order)
  confirm(a.c, a.pid, T.cents)
  confirm(a.c, a.pid, T.secret)
  const old = confirm(a.c, a.pid, 'Los reportes mensuales se exportan en formato CSV plano')
  const pk = createPkStore(a.c)
  const rep = pk.propose({ kind: 'architectural-decision', scope: 'project', text: 'Los reportes mensuales se exportan en formato XLSX con estilos', origin: 'user', confidence: 1, dedupe: 'xlsx' }, a.pid, 'conv-x')
  if (rep.conflictWith) pk.confirmProject(rep.id, undefined, 'replace')
  else pk.confirmProject(rep.id)
  pk.propose({ kind: 'contextual-observation', scope: 'project', text: 'Quizá convenga mover las facturas a una cola', origin: 'inference', confidence: 0.4, dedupe: 'cola' }, a.pid, 'conv-x')

  const A = createPortability({ conn: a.c, appVersion: '9.9.9', home: path.join(K.out, 'fake', 'home') })
  let knowledgeZip, fullZip, fullPreview

  await test('E1 exportación de conocimiento: manifiesto, formato versionado y sin documentos de operación', async () => {
    const pre = await A.preview({ projectId: a.pid, mode: 'knowledge', include: ALL })
    knowledgeZip = A.bytes(pre.previewId).data
    const f = unzip(knowledgeZip)
    const m = JSON.parse(f.get('manifest.json'))
    assert.deepStrictEqual([m.format, m.schemaVersion, m.minReaderVersion, m.mode, m.generator], ['nexu.knowledge', 1, 1, 'knowledge', 'NexuWorkspace 9.9.9'])
    assert.ok(m.exportId && m.createdAt && m.project.logicalId && m.project.fingerprint && m.provenance && m.inventory.length > 5)
    assert.ok(f.has('knowledge/confirmed-facts.json') && f.has('integrity/export-report.md') && !f.has('operations/commands.md') && !f.has('project/business-logic.md'))
  })
  await test('E2 continuidad completa: documentos técnicos y funcionales, comandos verificados', async () => {
    fullPreview = await A.preview({ projectId: a.pid, mode: 'continuity', include: ALL })
    fullZip = A.bytes(fullPreview.previewId).data
    const f = unzip(fullZip)
    for (const n of ['project/overview.md', 'project/architecture.md', 'project/structure.json', 'project/dependencies.json', 'project/execution-flows.md', 'project/business-logic.md', 'project/conventions.md', 'project/integrations.md', 'history/evolution.md', 'history/technical-decisions.md', 'history/unresolved-issues.md', 'operations/setup.md', 'operations/commands.md', 'operations/configuration.md', 'operations/integrations.md'])
      assert.ok(f.has(n), n)
    assert.match(f.get('operations/commands.md').toString(), /`dev` \(package\.json\): `vite --token=\[oculto\]`/)
    assert.match(f.get('project/architecture.md').toString(), /src\/main|src\b/)
    assert.match(f.get('project/business-logic.md').toString(), /confirmado por el usuario/)
    assert.match(f.get('project/execution-flows.md').toString(), /no es una ejecución observada/)
  })
  await test('E3 relaciones y procedencia conservadas; las propuestas siguen pendientes', () => {
    const p = B.parsePackage(fullZip)
    const by = (t) => p.items.find((i) => i.text === t)
    assert.strictEqual(by(T.format).basis, 'user-confirmed')
    assert.ok(by(T.format).createdAt > 0)
    assert.strictEqual(p.items.find((i) => i.status === 'superseded' && /CSV/.test(i.text) && i.kind !== 'history').basis, 'outdated')
    assert.ok(p.links.some((l) => l.type === 'supersedes'), 'falta el vínculo de reemplazo')
    const prop = p.items.find((i) => i.kind === 'proposal')
    assert.deepStrictEqual([prop.status, prop.basis], ['pending', 'inferred'])
    assert.ok(p.snap.imports.some((i) => i.from === 'src/main.ts' && i.to === 'src/orderService.ts'))
    assert.ok(old.id)
  })
  await test('E4 sin secretos, archivos sensibles ni rutas locales, y el usuario queda avisado', () => {
    const text = allText(unzip(fullZip))
    for (const bad of ['Sup3rSecreta123', 'abc123456789', 'no-debe-salir', 'SECRET_KEY', '"path": ".env"', KEY.slice(30, 60)]) assert.ok(!text.includes(bad), bad)
    for (const p of [a.d, a.d.replace(/\\/g, '/'), a.d.replace(/\\/g, '\\\\')]) assert.ok(!text.toLowerCase().includes(p.toLowerCase()), 'ruta local')
    assert.ok(fullPreview.findings.length >= 1)
  })
  await test('E5 sumas de verificación correctas y detección de alteraciones', () => {
    const f = unzip(fullZip)
    const sums = JSON.parse(f.get('integrity/checksums.json'))
    for (const [n, b] of f) if (n !== 'integrity/checksums.json') assert.strictEqual(sums[n], C.sha256(b), n)
    assert.throws(() => B.parsePackage(forge(fullZip, (x) => x.set('project/overview.md', Buffer.from('alterado')), { sums: false })), /suma/)
    assert.throws(() => B.parsePackage(forge(fullZip, (x) => x.delete('project/overview.md'), { sums: false })), /falta/)
    assert.throws(() => B.parsePackage(forge(fullZip, (x) => x.set('intruso.txt', Buffer.from('x')), { sums: false })), /suma/)
  })
  await test('E6 proyecto vacío o sin explorar: paquete válido con avisos de información insuficiente', async () => {
    const e = await setup('vacio', { 'nota.txt': 'x' }, { analyze: false })
    const X = createPortability({ conn: e.c })
    const pre = await X.preview({ projectId: e.pid, mode: 'continuity', include: ALL })
    assert.ok(pre.warnings.some((w) => /Paquete incompleto/.test(w)) && pre.warnings.some((w) => /conocimiento confirmado/.test(w)))
    assert.match(X.previewFile(pre.previewId, 'project/business-logic.md'), /Sin información suficiente/)
    assert.strictEqual(B.parsePackage(X.bytes(pre.previewId).data).items.length, 0)
  })
  await test('E7 autorización: proyecto sin registrar o revocado no se exporta, ni con una vista previa anterior', async () => {
    const e = await setup('revocado', { 'a.ts': 'export const uno = 1\n' })
    const X = createPortability({ conn: e.c })
    const pre = await X.preview({ projectId: e.pid, mode: 'knowledge', include: ALL })
    e.svc.projectSetAccess(e.pid, 'none')
    assert.throws(() => X.bytes(pre.previewId), /No se puede usar/)
    await assert.rejects(X.preview({ projectId: e.pid, mode: 'knowledge', include: ALL }), /No se puede usar/)
    await assert.rejects(X.preview({ projectId: 999, mode: 'knowledge', include: ALL }), /No se puede usar/)
    await assert.rejects(X.preview({ projectId: e.pid, mode: 'todo', include: ALL }), /no es válido/)
  })
  await test('E8 escritura atómica y registro de la operación sin contenido', () => {
    const dir = fs.mkdtempSync(path.join(K.out, 'export-'))
    const target = path.join(dir, 'paquete.zip')
    A.write(target, fullZip, 'origen')
    assert.deepStrictEqual(fs.readdirSync(dir), ['paquete.zip'])
    assert.throws(() => A.write(path.join(dir, 'no', 'existe.zip'), fullZip, 'origen'))
    const log = A.log()
    assert.deepStrictEqual(log.slice(0, 2).map((l) => l.result), ['error al escribir', 'correcto'])
    assert.ok(!JSON.stringify(log).includes('chargeCard') && !JSON.stringify(log).includes(dir.replace(/\\/g, '\\\\')))
  })
  await test('E9 cifrado: ida y vuelta, contraseña errónea, manipulación y parámetros hostiles', () => {
    assert.throws(() => C.encrypt(fullZip, 'corta'), /al menos/)
    const enc = C.encrypt(fullZip, 'clave-larga-1234')
    assert.ok(C.isEncrypted(enc) && !enc.includes(Buffer.from('chargeCard')) && !enc.includes(Buffer.from('manifest.json')))
    assert.ok(C.decrypt(enc, 'clave-larga-1234').equals(fullZip))
    assert.throws(() => C.decrypt(enc, 'otra-clave-12345'), /descifrar/)
    const flip = Buffer.from(enc); flip[flip.length - 40] ^= 1
    assert.throws(() => C.decrypt(flip, 'clave-larga-1234'), /descifrar/)
    const greedy = Buffer.from(enc.toString('latin1').replace('"N":32768', '"N":99999999'), 'latin1')
    assert.throws(() => C.decrypt(greedy, 'clave-larga-1234'), /descifrar/)
  })

  // ── instalación independiente con la versión 2 del proyecto ──
  const b = await setup('destino', V2)
  confirm(b.c, b.pid, 'Los importes monetarios del sistema se persisten como decimales')
  const Bsvc = createPortability({ conn: b.c })
  let imp

  await test('I1 importación válida en otra instalación: resumen, asociación sugerida y nada confirmado solo', () => {
    const before = count(b.c, 'pai_pk_entries')
    const r = Bsvc.open(fullZip, 'paquete.zip')
    assert.strictEqual(r.status, 'ready')
    assert.strictEqual(r.inspection.candidates[0].why, 'misma identidad de proyecto')
    imp = Bsvc.import(r.inspection.token, b.pid)
    assert.ok(imp.items > 10 && imp.conflicts >= 1)
    assert.strictEqual(count(b.c, 'pai_pk_entries'), before, 'importar no confirma nada')
    const items = Bsvc.items(imp.id)
    const src = B.parsePackage(fullZip).items.find((i) => i.text === T.format)
    const got = items.find((i) => i.uid === src.uid)
    assert.deepStrictEqual([got.sourceCreatedAt, got.basis, got.state], [src.createdAt, 'user-confirmed', 'imported'])
    assert.ok(items.some((i) => i.kind === 'proposal' && i.sourceStatus === 'pending' && i.state === 'imported'))
  })
  await test('I2 duplicados: el mismo paquete no se importa dos veces; lo repetido queda marcado', async () => {
    const r = Bsvc.open(fullZip, 'paquete.zip')
    assert.strictEqual(r.inspection.duplicateOf, imp.id)
    assert.throws(() => Bsvc.import(r.inspection.token, b.pid), /ya está importado/)
    const again = await A.preview({ projectId: a.pid, mode: 'continuity', include: ALL })
    const r2 = Bsvc.open(A.bytes(again.previewId).data, 'otra.zip')
    const second = Bsvc.import(r2.inspection.token, b.pid)
    assert.strictEqual(second.duplicates, second.items)
    Bsvc.revert(second.id)
  })
  await test('I3 paquetes corruptos, incompatibles y ajenos se rechazan sin guardar nada', () => {
    const n = count(b.c, 'pai_kx_imports')
    for (const [zip, re] of [
      [Buffer.from('esto no es un zip, claramente'), /ZIP/],
      [fullZip.subarray(0, fullZip.length - 50), /ZIP|truncado|incompleto/],
      [forge(fullZip, editJson('manifest.json', (m) => { m.schemaVersion = 99 })), /incompatible/],
      [forge(fullZip, editJson('manifest.json', (m) => { m.minReaderVersion = 3 })), /incompatible/],
      [forge(fullZip, editJson('manifest.json', (m) => { m.format = 'otro' })), /formato/],
      [forge(fullZip, (f) => f.set('manifest.json', Buffer.from('{'))), /JSON/]
    ]) assert.throws(() => Bsvc.open(zip, 'x.zip'), re)
    assert.strictEqual(count(b.c, 'pai_kx_imports'), n)
  })
  await test('I4 relaciones inválidas, identificadores repetidos y tipos mezclados', () => {
    for (const [zip, re] of [
      [forge(fullZip, editJson('knowledge/relationships.json', () => [{ from: 'nadie', to: 'nada', type: 'supersedes' }])), /inexistentes/],
      [forge(fullZip, editJson('knowledge/confirmed-facts.json', (v) => [...v, v[0]])), /repetidos/],
      [forge(fullZip, editJson('knowledge/confirmed-facts.json', (v) => { v[0].kind = 'proposal' })), /mezcla/],
      [forge(fullZip, editJson('knowledge/confirmed-facts.json', (v) => { v[0].basis = 'verdad-absoluta' })), /procedencia/],
      [forge(fullZip, editJson('project/structure.json', (s) => { s.imports.push({ from: 'no.ts', to: '', target: 'x' }) })), /inexistentes/]
    ]) assert.throws(() => B.parsePackage(zip), re)
  })
  await test('I5 rutas manipuladas y ZIP malicioso: nada se escribe fuera y todo se rechaza', () => {
    const patch = (from, to) => Buffer.from(fullZip.toString('latin1').split(from).join(to), 'latin1')
    assert.throws(() => C.readZip(patch('manifest.json', '../../evil.js')), /ruta no permitida/)
    assert.throws(() => C.readZip(patch('manifest.json', 'C:/evil/x.cmd')), /ruta no permitida/)
    assert.throws(() => C.writeZip(new Map([['../x', Buffer.from('x')]])), /no válido/)
    assert.throws(() => C.writeZip(new Map([['/abs', Buffer.from('x')]])), /no válido/)
    assert.throws(() => B.parsePackage(forge(fullZip, editJson('project/structure.json', (s) => { s.files[0].path = '../../etc/passwd' }))), /fuera del proyecto/)
    assert.throws(() => B.parsePackage(forge(fullZip, editJson('project/structure.json', (s) => { s.files[0].path = 'C:\\Windows\\x' }))), /fuera del proyecto/)
    // bomba: declara 10 bytes y descomprime 20 MB
    const bomb = Buffer.from(C.writeZip(new Map([['a.txt', Buffer.alloc(20 * 1024 * 1024)]])))
    assert.throws(() => C.readZip(bomb), /demasiado grande/)
    bomb.writeUInt32LE(10, bomb.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24)
    assert.throws(() => C.readZip(bomb), /descomprimir|coincide/)
    assert.throws(() => C.readZip(Buffer.alloc(C.ZIP_LIMITS.packageBytes + 1)), /tamaño máximo/)
    assert.throws(() => C.readZip(C.writeZip(new Map(Array.from({ length: 201 }, (_, i) => [`f${i}`, Buffer.from('x')])))), /demasiados/)
  })
  await test('I6 fallo a mitad de la importación: transacción completa revertida', async () => {
    const z = await setup('parcial', V2)
    const X = createPortability({ conn: z.c })
    z.c.exec(`CREATE TRIGGER kx_boom BEFORE INSERT ON pai_kx_items WHEN NEW.text LIKE '%inexistente%' BEGIN SELECT RAISE(ABORT, 'fallo inyectado'); END`)
    const r = X.open(fullZip, 'p.zip')
    assert.throws(() => X.import(r.inspection.token, z.pid), /fallo inyectado/)
    assert.deepStrictEqual([count(z.c, 'pai_kx_imports'), count(z.c, 'pai_kx_items')], [0, 0])
    assert.match(X.log()[0].result, /error/)
    z.c.exec('DROP TRIGGER kx_boom')
    assert.ok(X.import(r.inspection.token, z.pid).id)
  })
  await test('I7 paquete cifrado: se bloquea sin contraseña, falla con una errónea y abre con la buena; cancelar no guarda', async () => {
    const z = await setup('cifrado', V2)
    const X = createPortability({ conn: z.c })
    const r = X.open(C.encrypt(fullZip, 'clave-larga-1234'), 'p.nxkx')
    assert.strictEqual(r.status, 'locked')
    assert.match(X.unlock(r.token, 'no-es-la-clave').error, /contraseña/)
    const ok = X.unlock(r.token, 'clave-larga-1234')
    assert.strictEqual(ok.inspection.encrypted, true)
    X.discard(r.token)
    assert.throws(() => X.import(r.token, z.pid), /ya no está disponible/)
    assert.strictEqual(count(z.c, 'pai_kx_imports'), 0)
    assert.strictEqual(X.log()[0].result, 'cancelado')
  })

  let cmp
  await test('V1 continuidad: estructura distinta (movido, eliminado, nuevo, ambiguo) y dependencias', () => {
    cmp = Bsvc.compare(imp.id)
    assert.deepStrictEqual(cmp.files.moved.map((m) => [m.from, m.to]), [['src/orderService.ts', 'src/orders/orderService.ts']])
    assert.ok(cmp.files.removed.includes('src/legacyReport.ts'), 'módulo eliminado')
    assert.ok(cmp.files.added.includes('src/notifications.ts'), 'módulo nuevo')
    assert.deepStrictEqual(cmp.files.ambiguous.map((x) => x.from), ['src/util.ts'])
    assert.ok(cmp.renamedSymbols.some((r) => r.from === 'chargeCard' && r.to === 'chargePayment'), JSON.stringify(cmp.renamedSymbols))
    assert.ok(cmp.dependencies.removed.includes('lodash') && cmp.dependencies.added.includes('zod') && cmp.dependencies.changed.some((d) => d.startsWith('react')))
  })
  await test('V2 estados con evidencia: vigente, modificado, obsoleto, no encontrado, contradictorio y revisión', () => {
    const st = (t) => cmp.items.find((i) => i.text === t && i.kind !== 'history')
    assert.strictEqual(st(T.format).match, 'vigente')
    assert.strictEqual(st(T.charge).match, 'modificado')
    assert.strictEqual(st(T.order).match, 'modificado')
    assert.strictEqual(st(T.legacy).match, 'obsoleto')
    assert.strictEqual(st(T.missing).match, 'no-encontrado')
    assert.strictEqual(st(T.style).match, 'revision')
    assert.strictEqual(st(T.ambiguous).match, 'revision')
    assert.strictEqual(st(T.cents).match, 'contradictorio')
    assert.ok(st(T.charge).evidence.some((e) => /chargePayment/.test(e)) && st(T.format).matchConfidence > 0.5)
    assert.ok(cmp.items.filter((i) => i.kind === 'history').every((i) => i.match === ''), 'el historial no se reclasifica')
  })
  await test('V3 comparar no cambia el conocimiento local; sin análisis o sin asociar no compara', async () => {
    assert.strictEqual(count(b.c, 'pai_pk_entries'), 1)
    const z = await setup('sinanalizar', V2, { analyze: false })
    const X = createPortability({ conn: z.c })
    const free = X.import(X.open(fullZip, 'p.zip').inspection.token, 0)
    assert.throws(() => X.compare(free.id), /Asocia/)
    X.link(free.id, z.pid)
    assert.throws(() => X.compare(free.id), /no está analizado/)
    assert.throws(() => X.link(free.id, 999), /No se puede usar/)
  })
  await test('I8 conflictos y adopción explícita: exige resolución, deja historial y las propuestas siguen siendo propuestas', () => {
    const items = () => Bsvc.items(imp.id)
    const cents = items().find((i) => i.text === T.cents && i.kind === 'fact')
    assert.match(cents.conflictWith, /decimales/)
    assert.throws(() => Bsvc.itemAction(cents.id, 'adopt'), /Choca/)
    assert.strictEqual(count(b.c, 'pai_pk_proposals', "WHERE status = 'pending'"), 0)
    Bsvc.itemAction(cents.id, 'adopt', 'replace')
    Bsvc.itemAction(items().find((i) => i.text === T.format).id, 'adopt')
    const prop = items().find((i) => i.kind === 'proposal')
    assert.throws(() => Bsvc.itemAction(prop.id, 'adopt'), /siguen siendo propuestas/)
    Bsvc.itemAction(prop.id, 'propose')
    assert.strictEqual(count(b.c, 'pai_pk_proposals', "WHERE status = 'pending'"), 1)
    assert.throws(() => Bsvc.itemAction(items().find((i) => i.kind === 'history').id, 'adopt'), /historial/i)
    const superseded = items().find((i) => i.sourceStatus === 'superseded' && i.kind === 'fact')
    assert.throws(() => Bsvc.itemAction(superseded.id, 'adopt'), /vigente/)
    Bsvc.itemAction(superseded.id, 'dismiss')
    assert.throws(() => Bsvc.link(imp.id, 0), /revierte/)
  })
  await test('I9 reexportar conserva identidad y procedencia de lo adoptado', async () => {
    const pre = await Bsvc.preview({ projectId: b.pid, mode: 'knowledge', include: ALL })
    const got = B.parsePackage(Bsvc.bytes(pre.previewId).data).items.find((i) => i.text === T.format && i.kind === 'fact')
    const src = B.parsePackage(fullZip).items.find((i) => i.text === T.format && i.kind === 'fact')
    assert.deepStrictEqual([got.uid, got.createdAt], [src.uid, src.createdAt])
    assert.match(got.origin, /^export:/)
  })
  await test('I10 revertir retira lo adoptado, restaura lo reemplazado y conserva el historial', () => {
    Bsvc.revert(imp.id)
    const active = b.c.prepare("SELECT text FROM pai_pk_entries WHERE status = 'active'").all().map((r) => r.text)
    assert.deepStrictEqual(active, ['Los importes monetarios del sistema se persisten como decimales'])
    assert.deepStrictEqual([count(b.c, 'pai_kx_items'), count(b.c, 'pai_pk_proposals', "WHERE source_conv LIKE 'kx:%'")], [0, 0])
    assert.ok(count(b.c, 'pai_pk_history', "WHERE action = 'restore'") === 1)
    assert.throws(() => Bsvc.items(imp.id), /revirtió/)
    assert.ok(Bsvc.open(fullZip, 'p.zip').inspection.duplicateOf === 0, 'tras revertir se puede volver a importar')
  })

  const freePort = () => new Promise((res) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)) }) })
  const mailWorld = async (over = {}) => {
    const port = await freePort()
    const w = { calls: [], saved: null, client: 'cliente-1', fail: 0, badState: false }
    w.mail = M.createGraphMail({
      fetch: async (url, o = {}) => {
        w.calls.push({ url: String(url), o })
        const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
        if (String(url).includes('/token')) return json(200, { access_token: 'acceso', refresh_token: 'renovacion' })
        if (String(url).includes('/me?')) return json(200, { mail: 'yo@ejemplo.test' })
        return json(w.fail || 202, {})
      },
      clientId: () => w.client, tenant: () => 'common',
      load: async () => w.saved, save: async (t) => { w.saved = t }, clear: () => { w.saved = null },
      openExternal: (u) => {
        const q = new URL(u).searchParams
        w.authUrl = u
        setImmediate(() => void fetch(`http://127.0.0.1:${port}/callback?code=c1&state=${w.badState ? 'otro' : q.get('state')}`).catch(() => {}))
      },
      port, redirect: `http://localhost:${port}/callback`, ...over
    })
    return w
  }
  const message = (data = fullZip) => ({ to: 'ana@ejemplo.test', subject: 's', body: 'b', fileName: 'p.zip', data })

  // ── cierre del hito: defectos buscados a propósito ──
  const world = async (name, files = V2) => { const s = await setup(name, files); return { ...s, x: createPortability({ conn: s.c }), pk: createPkStore(s.c) } }
  const exportOf = async (s, include = ALL, mode = 'continuity') => { const pre = await s.x.preview({ projectId: s.pid, mode, include }); return { pre, data: s.x.bytes(pre.previewId).data } }

  await test('C1 el historial no presenta propuestas sin confirmar como hechos, y desaparecen si no se piden', async () => {
    const s = await world('historial')
    const maybe = s.pk.propose({ kind: 'contextual-observation', scope: 'project', text: 'Hipótesis: el cuello de botella está en la cola', origin: 'inference', confidence: 0.3, dedupe: 'h1' }, s.pid, 'c')
    const no = s.pk.propose({ kind: 'contextual-observation', scope: 'project', text: 'Idea rechazada sobre usar otro framework', origin: 'inference', confidence: 0.3, dedupe: 'h2' }, s.pid, 'c')
    s.pk.reject(no.id)
    const withP = B.parsePackage((await exportOf(s)).data)
    for (const i of withP.items.filter((i) => /Hipótesis|rechazada/.test(i.text))) assert.notStrictEqual(i.basis, 'user-confirmed', `${i.kind}: ${i.text}`)
    const without = await exportOf(s, { ...ALL, proposals: false })
    const all = allText(unzip(without.data))
    assert.ok(!all.includes('cuello de botella') && !all.includes('otro framework'), 'las propuestas se cuelan por el historial')
    assert.ok(maybe)
  })
  await test('C2 rutas absolutas ajenas a la raíz tampoco salen', async () => {
    const s = await world('rutas')
    confirm(s.c, s.pid, 'La copia va a D:\\Clientes\\Acme\\respaldo y a /home/pedro/datos o \\\\servidor\\compartido\\x; ver https://ejemplo.test/doc')
    const all = allText(unzip((await exportOf(s)).data))
    for (const bad of ['Clientes', 'pedro', 'servidor\\', 'compartido']) assert.ok(!all.includes(bad), bad)
    assert.ok(all.includes('https://ejemplo.test/doc'), 'las URL se conservan')
  })
  await test('C3 la vista previa deja de servir al revocar o al cambiar las exclusiones', async () => {
    const s = await world('vista')
    const { pre } = await exportOf(s)
    s.c.prepare("INSERT INTO pai_exclusions (kind, value, created_at) VALUES ('folder', ?, 1)").run(require(path.join(root, 'activity/exclusions.ts')).normFolder(path.join(s.d, 'src', 'core')))
    assert.throws(() => s.x.bytes(pre.previewId), /exclusiones|No se puede usar/)
    s.c.exec('DELETE FROM pai_exclusions')
    const again = await exportOf(s)
    s.svc.projectSetAccess(s.pid, 'none')
    assert.throws(() => s.x.previewFile(again.pre.previewId, 'manifest.json'), /No se puede usar/)
    assert.throws(() => s.x.bytes(again.pre.previewId), /No se puede usar/)
  })
  await test('C4 adoptar es atómico: un fallo a mitad no deja propuesta ni entrada', async () => {
    const s = await world('atomico')
    const imp = s.x.import(s.x.open(fullZip, 'p.zip').inspection.token, s.pid)
    const it = s.x.items(imp.id).find((i) => i.text === T.format && i.kind === 'fact')
    const before = [count(s.c, 'pai_pk_entries'), count(s.c, 'pai_pk_proposals'), count(s.c, 'pai_pk_history')]
    s.c.exec(`CREATE TRIGGER kx_boom BEFORE UPDATE ON pai_kx_items BEGIN SELECT RAISE(ABORT, 'fallo inyectado'); END`)
    assert.throws(() => s.x.itemAction(it.id, 'adopt'), /fallo inyectado/)
    assert.throws(() => s.x.itemAction(it.id, 'propose'), /fallo inyectado/)
    assert.deepStrictEqual([count(s.c, 'pai_pk_entries'), count(s.c, 'pai_pk_proposals'), count(s.c, 'pai_pk_history')], before)
  })
  await test('C5 revertir: atómico, respeta lo que el usuario confirmó por su cuenta y lo ajeno', async () => {
    const s = await world('revertir')
    const mine = confirm(s.c, s.pid, 'Conocimiento propio que no procede de ningún paquete')
    const imp = s.x.import(s.x.open(fullZip, 'p.zip').inspection.token, s.pid)
    const items = s.x.items(imp.id)
    s.x.itemAction(items.find((i) => i.text === T.format && i.kind === 'fact').id, 'adopt')
    s.x.itemAction(items.find((i) => i.text === T.style && i.kind === 'fact').id, 'propose')
    s.x.itemAction(items.find((i) => i.text === T.legacy && i.kind === 'decision').id, 'propose')
    const byMe = s.pk.proposals({ status: 'pending' }).find((p) => p.text === T.style)
    s.pk.confirmProject(byMe.id, undefined, 'keep-both')
    s.c.exec(`CREATE TRIGGER kx_boom BEFORE UPDATE ON pai_kx_imports BEGIN SELECT RAISE(ABORT, 'fallo inyectado'); END`)
    const state = () => JSON.stringify([s.c.prepare('SELECT id, status FROM pai_pk_entries ORDER BY id').all(), count(s.c, 'pai_kx_items'), count(s.c, 'pai_pk_proposals')])
    const before = state()
    assert.throws(() => s.x.revert(imp.id), /fallo inyectado/)
    assert.strictEqual(state(), before)
    s.c.exec('DROP TRIGGER kx_boom')
    s.x.revert(imp.id)
    const active = s.c.prepare("SELECT text FROM pai_pk_entries WHERE status = 'active' ORDER BY id").all().map((r) => r.text)
    assert.deepStrictEqual(active, [mine.text, T.style])
    assert.ok(s.pk.proposals({ status: 'confirmed' }).some((p) => p.text === T.style), 'se borró la propuesta que confirmó el usuario')
    assert.ok(!s.pk.proposals({ status: 'pending' }).some((p) => p.text === T.legacy))
    assert.ok(s.x.log().some((l) => l.op === 'revertir'))
  })
  await test('C6 adoptar conserva el texto completo y la fecha de actualización del origen', async () => {
    const s = await world('largo')
    const long = 'Regla extensa ' + 'muy detallada '.repeat(70) + 'FINAL'
    confirm(s.c, s.pid, long)
    const d = await world('largo-destino')
    const { data } = await exportOf(s)
    const imp = d.x.import(d.x.open(data, 'p.zip').inspection.token, d.pid)
    const it = d.x.items(imp.id).find((i) => i.kind === 'fact')
    assert.ok(it.sourceUpdatedAt > 0, 'sin fecha de actualización')
    d.x.itemAction(it.id, 'adopt')
    assert.strictEqual(d.pk.entries(d.pid)[0].text, long)
  })
  await test('C7 un proyecto con más elementos que el límite produce un paquete importable y avisa', async () => {
    const s = await world('grande')
    const ins = s.c.prepare("INSERT INTO pai_pk_history (entry_id, proposal_id, project_id, action, old_text, new_text, at) VALUES (0,0,?,'confirm','',?,?)")
    for (let i = 0; i < 400; i++) ins.run(s.pid, 'evento ' + i, i + 1)
    const e = s.c.prepare("INSERT INTO pai_pk_entries (project_id, kind, text, created_at, updated_at, status) VALUES (?,?,?,?,?,?)")
    for (let i = 0; i < 2100; i++) e.run(s.pid, 'contextual-observation', 'dato número ' + i, i + 1, i + 1, 'active')
    const old = e.run(s.pid, 'contextual-observation', 'valor anterior', 1, 1, 'superseded').lastInsertRowid
    s.c.prepare("INSERT INTO pai_pk_history (entry_id, proposal_id, project_id, action, old_text, new_text, at) VALUES (?,0,?,'supersede','valor anterior','dato número 0',5)").run(old, s.pid)
    const { pre, data } = await exportOf(s)
    B.parsePackage(data)
    assert.ok(pre.warnings.some((w) => /omit/i.test(w)), pre.warnings.join('|'))
  })
  await test('C8 inventario y recuentos se comprueban', () => {
    assert.throws(() => B.parsePackage(forge(fullZip, editJson('manifest.json', (m) => { m.inventory.pop() }))), /inventario/)
    assert.throws(() => B.parsePackage(forge(fullZip, editJson('manifest.json', (m) => { m.counts.fact = 999 }))), /recuentos/)
  })
  await test('C9 un símbolo que cambia de archivo no es «vigente» y una ruta parecida no cuenta como la citada', () => {
    const snap = (files, symbols) => ({ analyzedAt: 1, state: 'updated', truncated: false, files: files.map(([p, hash]) => ({ path: p, hash, kind: 'code' })), symbols: symbols.map(([file, name]) => ({ file, name, type: 'function', basis: 'verified-code' })), dependencies: [], imports: [] })
    const { diffSnapshots, createClassifier } = require(path.join(P, 'match.ts'))
    const v1 = snap([['src/a.ts', '1'], ['src/b.ts', '2']], [['src/a.ts', 'computeTax'], ['src/a.ts', 'keepMe'], ['src/b.ts', 'other']])
    const v2 = snap([['src/a.ts', '9'], ['src/b.ts', '8']], [['src/a.ts', 'keepMe'], ['src/b.ts', 'other'], ['src/b.ts', 'computeTax']])
    const c = createClassifier(v1, v2, diffSnapshots(v1, v2))
    const moved = c('El impuesto lo calcula computeTax')
    assert.strictEqual(moved.match, 'modificado', JSON.stringify(moved))
    assert.ok(moved.evidence.some((e) => e.includes('src/b.ts')))
    assert.notStrictEqual(c('La vista está en src/a.tsx').match, 'vigente')
    const same = snap([['src/a.ts', '1']], [['src/a.ts', 'keepMe']])
    const k = createClassifier(same, same, diffSnapshots(same, same))
    assert.deepStrictEqual([k('Ver src/a.ts.').match, k('Ver (`src/a.ts`)').match], ['vigente', 'vigente'])
    const partial = createClassifier({ ...same, truncated: true }, same, diffSnapshots(same, same))('Ver src/a.ts')
    assert.ok(partial.confidence < k('Ver src/a.ts').confidence)
  })
  await test('C10 comparar un proyecto grande no bloquea (6000 archivos, 20000 símbolos, 500 elementos)', () => {
    const { diffSnapshots, createClassifier } = require(path.join(P, 'match.ts'))
    const make = (prefix, h) => ({ analyzedAt: 1, state: 'updated', truncated: false, files: Array.from({ length: 6000 }, (_, i) => ({ path: `${prefix}/m${i}.ts`, hash: h + i, kind: 'code' })), symbols: Array.from({ length: 20000 }, (_, i) => ({ file: `${prefix}/m${i % 6000}.ts`, name: `doThing${h}${i}`, type: 'function', basis: 'verified-code' })), dependencies: [], imports: [] })
    const t = Date.now()
    const v1 = make('src', 'a'), v2 = make('lib', 'b')
    const c = createClassifier(v1, v2, diffSnapshots(v1, v2))
    for (let i = 0; i < 500; i++) c(`La función doThinga${i} vive en src/m${i}.ts y conviene revisarla con calma ` + 'palabra '.repeat(40))
    console.log(`     ${Date.now() - t} ms`)
    assert.ok(Date.now() - t < 15000)
  })
  await test('C11 lo importado no llega al contexto del chat ni crea conocimiento', async () => {
    const s = await world('contexto')
    s.x.import(s.x.open(fullZip, 'p.zip').inspection.token, s.pid)
    s.svc.pk.select('chat:1', s.pid)
    const ctx = s.svc.pk.context({ message: '¿cómo redondea formatMoney y qué hace chargeCard?', scope: 'chat:1' })
    assert.ok(ctx)
    for (const t of Object.values(T)) assert.ok(!JSON.stringify(ctx).includes(t), t)
    assert.strictEqual(count(s.c, 'pai_pk_entries'), 0)
  })
  await test('C12 el modo «solo conocimiento» lleva solo la estructura mínima para comparar', () => {
    const k = JSON.parse(unzip(knowledgeZip).get('project/structure.json'))
    for (const key of ['scripts', 'headings', 'entrypoints', 'technologies']) assert.deepStrictEqual(k[key] ?? [], [], key)
  })
  await test('C13 límites del contenedor y cabeceras hostiles', () => {
    const big = (n) => Buffer.alloc(n)
    assert.throws(() => C.readZip(C.writeZip(new Map([['a', big(16 * 1024 * 1024 + 1)]]))), /demasiado grande/)
    assert.throws(() => C.readZip(C.writeZip(new Map(['a', 'b', 'c', 'd', 'e'].map((n) => [n, big(14 * 1024 * 1024)])))), /demasiado grande/)
    const z = C.writeZip(new Map([['ab', Buffer.from('x')], ['cd', Buffer.from('y')]]))
    const cd = z.indexOf(Buffer.from([0x50, 0x4b, 1, 2]))
    const mod = (fn) => { const c = Buffer.from(z); fn(c); return c }
    assert.throws(() => C.readZip(mod((c) => c.writeUInt16LE(12, cd + 10))), /compresión/)
    assert.throws(() => C.readZip(mod((c) => c.writeUInt16LE(1, cd + 8))), /cifrado ZIP/)
    assert.throws(() => C.readZip(mod((c) => c.writeUInt32LE(0, 0))), /entrada incorrecta/)
    assert.throws(() => C.readZip(mod((c) => c.writeUInt32LE(1e9, cd + 42))), /entrada incorrecta/)
    assert.throws(() => C.readZip(Buffer.from(z.toString('latin1').split('cd').join('ab'), 'latin1')), /repetidos/)
    const e1 = C.encrypt(z, 'clave-larga-1234'), e2 = C.encrypt(z, 'clave-larga-1234')
    assert.ok(!e1.equals(e2) && C.decrypt(e2, 'clave-larga-1234').equals(z))
    const head = Buffer.from(e1.toString('latin1').replace('"kdf":"scrypt"', '"kdf":"scrypX"'), 'latin1')
    assert.throws(() => C.decrypt(head, 'clave-larga-1234'), /descifrar/)
    assert.throws(() => C.decrypt(e1.subarray(0, 30), 'clave-larga-1234'), /descifrar/)
  })
  await test('C14 correo: la sesión guardada se recupera sin llamar al proveedor; el registro no guarda contraseñas ni contenido', async () => {
    const w = await mailWorld()
    w.saved = { refresh: 'r', clientId: 'cliente-1', tenant: 'common', account: 'yo@ejemplo.test' }
    assert.deepStrictEqual([(await w.mail.status()).connected, w.calls.length], [true, 0])
    w.client = 'otra-app'
    assert.strictEqual((await w.mail.status()).connected, false)
    const s = await world('registro')
    const r = s.x.open(C.encrypt(fullZip, 'clave-larga-1234'), 'p.nxkx')
    s.x.unlock(r.token, 'mala-contrasena-secreta')
    const dump = JSON.stringify([s.x.log(), s.c.prepare('SELECT * FROM pai_kx_imports').all()])
    for (const bad of ['mala-contrasena-secreta', 'clave-larga-1234', 'chargeCard']) assert.ok(!dump.includes(bad), bad)
  })

  // ── correo: proveedor simulado ──
  await test('M1 sin configuración ni conexión: estado claro, no se envía y la exportación sigue funcionando', async () => {
    const w = await mailWorld()
    w.client = ''
    assert.deepStrictEqual([(await w.mail.status()).configured, (await w.mail.status()).connected], [false, false])
    await assert.rejects(w.mail.connect(), /identificador/)
    await assert.rejects(w.mail.send(message()), /no está conectado/)
    assert.strictEqual(w.calls.length, 0)
    assert.ok((await A.preview({ projectId: a.pid, mode: 'knowledge', include: ALL })).size > 0)
  })
  await test('M2 cuenta configurada: PKCE, permisos mínimos, envío con adjunto y desconexión', async () => {
    const w = await mailWorld()
    const st = await w.mail.connect()
    assert.deepStrictEqual([st.connected, st.account], [true, 'yo@ejemplo.test'])
    const q = new URL(w.authUrl).searchParams
    assert.deepStrictEqual([q.get('code_challenge_method'), q.get('scope'), q.has('client_secret')], ['S256', 'offline_access Mail.Send User.Read', false])
    await w.mail.send(message())
    const sent = w.calls.find((c) => c.url.endsWith('/sendMail'))
    const body = JSON.parse(sent.o.body)
    assert.strictEqual(body.message.toRecipients[0].emailAddress.address, 'ana@ejemplo.test')
    assert.ok(Buffer.from(body.message.attachments[0].contentBytes, 'base64').equals(fullZip))
    assert.strictEqual((await w.mail.disconnect()).connected, false)
    assert.strictEqual(w.saved, null)
    await assert.rejects(w.mail.send(message()), /no está conectado/)
  })
  await test('M3 errores del proveedor, adjunto grande, destinatario inválido y estado OAuth ajeno', async () => {
    const w = await mailWorld()
    await w.mail.connect()
    w.fail = 500
    await assert.rejects(w.mail.send(message()), /rechazó el envío \(500\)/)
    assert.match((await w.mail.status()).error, /500/)
    w.calls.length = 0
    await assert.rejects(w.mail.send(message(Buffer.alloc(M.MAX_ATTACHMENT + 1))), /3 MB/)
    for (const to of ['no-es-correo', 'a@b.cl, c@d.cl', 'a@b.cl\nBcc: x@y.cl']) await assert.rejects(w.mail.send({ ...message(), to }), /no es válida/)
    assert.strictEqual(w.calls.length, 0)
    const bad = await mailWorld()
    bad.badState = true
    await assert.rejects(bad.mail.connect(), /autorización/)
    assert.strictEqual(bad.saved, null)
  })

  await test('H10 el Cerebro viaja con estado, evidencia, historial y relaciones; al importar no sobrescribe ni confirma nada', async () => {
    const { createBrainStore } = require(path.join(__dirname, '..', 'src', 'main', 'features', 'personal', 'brain', 'store.ts'))
    const src = createBrainStore(a.c)
    const draft = (text, dedupe, extra = {}) => ({ kind: 'decision', title: text, text, project: 'x', repoId: a.pid, origin: 'derived', confidence: 0.6, evidence: { quote: text, detection: 'frase tuya en el chat', files: ['src/a.ts'], secret: 'no debe viajar' }, terms: [], dedupe, ...extra })
    src.propose([draft('Guardamos los importes como enteros', 'h1'), draft('No guardamos los importes como enteros', 'h2'), draft('Las colas se procesan de noche', 'h3'), draft('El acceso usa password=Sup3rSecreta123', 'h4')])
    const id = (text) => src.list().find((i) => i.text === text).id
    src.resolve(id('Guardamos los importes como enteros'), 'confirm')
    src.resolve(id('Las colas se procesan de noche'), 'reject')
    src.link({ type: 'supersedes', src: 'knowledge:' + id('Guardamos los importes como enteros'), dst: 'knowledge:' + id('Las colas se procesan de noche'), provenance: 'user-confirmed', evidence: 'prueba', confidence: 1 })

    const pre = await A.preview({ projectId: a.pid, mode: 'knowledge', include: ALL })
    const zip = A.bytes(pre.previewId).data
    const raw = unzip(zip).get('knowledge/brain.json').toString()
    assert.ok(!raw.includes('Sup3rSecreta') && !raw.includes('no debe viajar') && !raw.includes('task:') && !raw.includes('conv:'))
    assert.strictEqual(pre.counts.cerebro, 3)
    assert.strictEqual(B.parsePackage(zip).brain.links.some((l) => l.type === 'supersedes'), true)

    const target = await setup('cerebro', V2)
    const dst = createBrainStore(target.c)
    const project = target.c.prepare('SELECT name FROM pai_projects WHERE id = ?').get(target.pid).name.toLowerCase()
    dst.propose([draft('No guardamos los importes como enteros', 'local', { project, repoId: target.pid })])
    const local = dst.list()[0]
    dst.resolve(local.id, 'confirm')
    const svc = createPortability({ conn: target.c })
    const open = svc.open(zip, 'cerebro.zip')
    assert.strictEqual(open.inspection.counts.cerebro, 3)
    const done = svc.import(open.inspection.token, target.pid)
    const now = dst.list()
    assert.strictEqual(dst.get(local.id).status, 'confirmed')
    assert.strictEqual(now.length, 3, 'lo que ya existía no se duplica')
    const got = now.find((i) => i.text === 'Guardamos los importes como enteros')
    assert.deepStrictEqual([got.status, got.origin, got.evidence.imported.originalStatus], ['pending', 'external', 'confirmed'])
    assert.ok(dst.history(got.id).some((h) => h.action === 'origen: confirm'))
    assert.ok(dst.linksOf('knowledge:' + got.id).some((l) => l.type === 'contradicts' && l.dst === 'knowledge:' + local.id))
    assert.ok(dst.linksOf('knowledge:' + got.id).some((l) => l.type === 'supersedes'))
    assert.strictEqual(now.find((i) => i.text === 'Las colas se procesan de noche').status, 'rejected')
    // refrescar desde las fuentes locales no retira lo importado
    dst.sync([], ['decision'])
    assert.strictEqual(dst.get(got.id).status, 'pending')
    svc.revert(done.id)
    assert.deepStrictEqual(dst.list().map((i) => i.id), [local.id])
    const { parseBrain } = require(path.join(__dirname, '..', 'src', 'main', 'features', 'personal', 'portability', 'brain.ts'))
    const pack = JSON.parse(raw)
    assert.throws(() => parseBrain({ ...pack, items: [{ ...pack.items[0], status: 'verificado' }] }), /valor desconocido/)
    assert.throws(() => parseBrain({ ...pack, links: [{ type: 'supersedes', from: 'b1', to: 'b99', evidence: '' }] }), /inexistentes/)
    assert.throws(() => parseBrain({ ...pack, items: [pack.items[0], pack.items[0]] }), /repite/)
  })

  console.log(`\n${results.filter(Boolean).length}/${results.length} pruebas`)
  process.exit(results.every(Boolean) ? 0 : 1)
})().catch((e) => { console.error(e); process.exit(1) })
