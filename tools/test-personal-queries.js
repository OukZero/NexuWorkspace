// Pruebas de F3.3.4 S3.6 / Hito 1 (servicio de consultas del conocimiento: archivos, símbolos, relaciones, grafo, seguridad e IPC).
// Sin Electron, con carpetas y bases temporales y datos sintéticos: `node tools/test-personal-queries.js` (requiere `electron-vite build`).
// No abre `shutoki.db` ni `memoria.db` reales.
const K = require('./pi-test-kit.js')
const { assert, path, fs, root, count, X } = K

const tests = []
const test = (name, fn) => tests.push([name, fn])
const FILES = {
  'package.json': '{"name":"demo"}',
  'src/a.ts': "import { b, B } from './b'\nimport def from './d'\nimport * as ns from './b'\nimport React from 'react'\nimport { x } from './nada'\nimport type { T } from './t'\nimport { l } from './lib'\nimport { m } from './m'\nexport const a = 1\nexport { b as bb } from './b'\n",
  'src/b.ts': 'export const b = 2\nexport class B {}\nexport function helper() {}\n',
  'src/d.ts': 'export default function d() {}\nexport function helper() {}\n',
  'src/t.ts': 'export interface T { x: number }\n',
  'src/lib/index.ts': 'export const l = 1\n',
  'src/m.ts': 'export const m = 1\n', 'src/m.tsx': 'export const m = 2\n',
  'src/index.ts': "export * from './a'\n",
  'src/cyc1.ts': "import { c2 } from './cyc2'\nexport const c1 = 1\n",
  'src/cyc2.ts': "import { c1 } from './cyc1'\nexport const c2 = 1\n",
  'README.md': '# Demo\n'
}
const mk = (name = 'q', files = FILES) => K.setup(name, files)
const ids = (rows) => rows.map((r) => r.key || r.rel)

test('Q1. archivos: lista, prefijo, extensión, tipo, estado de análisis, analizadores y paginación estable', async () => {
  const t = await mk()
  const all = t.svc.piFiles(t.pid, { limit: 200 }); assert.strictEqual(all.items.length, count(t.c, 'pai_pi_files', "WHERE state='indexed'"))
  assert.deepStrictEqual(all.items.map((f) => f.rel), all.items.map((f) => f.rel).sort())
  assert(t.svc.piFiles(t.pid, { pathPrefix: 'src/lib' }).items.every((f) => f.rel.startsWith('src/lib')))
  assert.deepStrictEqual(t.svc.piFiles(t.pid, { ext: '.tsx' }).items.map((f) => f.rel), ['src/m.tsx'])
  assert(t.svc.piFiles(t.pid, { kind: 'doc' }).items.every((f) => f.kind === 'doc'))
  const a = t.svc.piFiles(t.pid, { pathPrefix: 'src/a.ts' }).items[0]
  assert.strictEqual(a.analysis, 'analyzed'); assert(a.analyzers.some((x) => x.id === 'symbols' && x.version === 2)); assert.strictEqual(a.hasPrevious, false)
  const p1 = t.svc.piFiles(t.pid, { limit: 3 }); assert.strictEqual(p1.items.length, 3); assert.strictEqual(p1.truncated, true); assert.strictEqual(p1.nextOffset, 3)
  const p2 = t.svc.piFiles(t.pid, { limit: 3, offset: p1.nextOffset }); assert(!p2.items.some((f) => p1.items.some((g) => g.rel === f.rel)))
  assert.strictEqual(t.svc.piFiles(t.pid, { analysis: 'pending' }).items.length, 0)
})
test('Q2. archivos con resultados previos o análisis desactualizado se distinguen', async () => {
  const t = await mk()
  K.write(t.d, 'src/b.ts', 'export const b = = = {{{\n'); await t.rescan(); t.svc.piAnalyze(t.pid); await t.done()
  const prev = t.svc.piFiles(t.pid, { hasPrevious: true }).items; assert(prev.some((f) => f.rel === 'src/b.ts'), JSON.stringify(prev.map((f) => f.rel)))
  assert.strictEqual(t.svc.piFiles(t.pid, { pathPrefix: 'src/b.ts' }).items[0].analysis, 'stale')
  assert.deepStrictEqual(t.svc.piFiles(t.pid, { analysis: 'stale' }).items.map((f) => f.rel), ['src/b.ts'])
})
test('Q3. símbolos duplicados: la búsqueda por nombre devuelve cada uno diferenciado por clave y archivo', async () => {
  const t = await mk()
  const r = t.svc.piSymbols(t.pid, { name: 'helper' }).items
  assert.strictEqual(r.length, 2); assert.notStrictEqual(r[0].key, r[1].key); assert.deepStrictEqual(r.map((x) => x.file).sort(), ['src/b.ts', 'src/d.ts'])
  for (const x of r) { assert.strictEqual(x.type, 'function'); assert(x.line > 0); assert.strictEqual(x.provenance.analyzer, 'symbols'); assert.strictEqual(x.provenance.vigencia, 'current') }
})
test('Q4. símbolos: tipo, prefijo, contiene, archivo, exportaciones y sin imports/exports por defecto', async () => {
  const t = await mk()
  assert(t.svc.piSymbols(t.pid, { type: 'class' }).items.every((s) => s.type === 'class'))
  assert(t.svc.piSymbols(t.pid, { name: 'he', match: 'prefix' }).items.length >= 2)
  assert(t.svc.piSymbols(t.pid, { name: 'ELP', match: 'contains' }).items.length >= 2)
  assert(t.svc.piSymbols(t.pid, { file: 'src/t.ts' }).items.some((s) => s.type === 'interface' && s.name === 'T'))
  const b = t.svc.piSymbols(t.pid, { name: 'b' }).items.find((s) => s.file === 'src/b.ts'); assert.deepStrictEqual(b.exportedAs, ['b'])
  assert(!t.svc.piSymbols(t.pid, { limit: 200 }).items.some((s) => ['import', 'export', 'reexport', 'module'].includes(s.type)))
  assert(t.svc.piSymbols(t.pid, { name: 'x%', match: 'contains' }).items.length === 0, 'los comodines LIKE se escapan')
  const nf = t.svc.piSymbols(t.pid, { file: 'src/no-existe.ts' }); assert.strictEqual(nf.items.length, 0); assert(nf.reason.length > 0)
})
test('Q5. relaciones salientes y entrantes, por tipo, símbolo y no resueltas; con proveniencia y evidencia', async () => {
  const t = await mk()
  const out = t.svc.piRelations(t.pid, { file: 'src/a.ts' }).items
  assert(out.length >= 9); assert(out.every((r) => r.from === 'src/a.ts'))
  const ext = out.find((r) => r.specifier === 'react'); assert.strictEqual(ext.resolution, 'external'); assert.strictEqual(ext.to, '')
  const un = t.svc.piRelations(t.pid, { file: 'src/a.ts', unresolvedOnly: true }).items; assert.deepStrictEqual(un.map((r) => r.resolution).sort(), ['ambiguous', 'not-found'])
  const inc = t.svc.piRelations(t.pid, { file: 'src/b.ts', direction: 'in' }).items; assert(inc.length >= 3 && inc.every((r) => r.to === 'src/b.ts' && r.from === 'src/a.ts'))
  const key = 'symbols|class|src/b.ts|B'
  const bySym = t.svc.piRelations(t.pid, { symbolKey: key, direction: 'in' }).items; assert(bySym.some((r) => r.kind === 'imports' && r.from === 'src/a.ts')); assert(bySym.every((r) => r.targetKey === key))
  assert(t.svc.piRelations(t.pid, { file: 'src/a.ts', kind: 'reexports' }).items.every((r) => r.kind === 'reexports'))
  const r0 = out.find((r) => r.specifier === './b' && r.symbol === 'b')
  assert.strictEqual(r0.provenance.analyzer, 'structure'); assert.strictEqual(r0.provenance.origin, 'derived'); assert.strictEqual(r0.provenance.vigencia, 'current'); assert(r0.provenance.inputHash)
  assert.deepStrictEqual(r0.evidence, { analyzer: 'symbols', version: 2 })
  assert.throws(() => t.svc.piRelations(t.pid, {}), /indica/i)
})
test('Q6. vigencia: lo previo/inválido no aparece como vigente; con petición explícita sale etiquetado', async () => {
  const t = await mk()
  K.write(t.d, 'src/b.ts', 'export const b = = = {{{\n'); await t.rescan(); t.svc.piAnalyze(t.pid); await t.done()
  assert.strictEqual(t.svc.piSymbols(t.pid, { file: 'src/b.ts' }).items.length, 0, 'por defecto no hay nada vigente de b.ts')
  const wp = t.svc.piSymbols(t.pid, { file: 'src/b.ts', include: 'withPrevious' }).items; assert(wp.length >= 2); assert(wp.every((s) => s.provenance.vigencia === 'previous' && s.provenance.invalidReason === 'previous'))
  assert(t.svc.piRelations(t.pid, { file: 'src/b.ts' }).items.length === 0)
  const rp = t.svc.piRelations(t.pid, { file: 'src/b.ts', include: 'withPrevious' }).items; assert(rp.length > 0 && rp.every((r) => r.provenance.vigencia !== 'current'))
  const all = t.svc.piSymbols(t.pid, { file: 'src/b.ts', include: 'all' }).items; assert(all.length >= wp.length)
  assert(!t.svc.piSymbols(t.pid, { name: 'B' }).items.some((s) => s.file === 'src/b.ts'))
})
test('Q7. grafo: dependencias directas e indirectas, orden determinista, sin duplicados', async () => {
  const t = await mk()
  const g = t.svc.piGraph(t.pid, { file: 'src/index.ts', depth: 3 })
  assert.strictEqual(g.found, true); assert.deepStrictEqual(g.nodes.map((n) => n.rel), ['src/index.ts', 'src/a.ts', 'src/b.ts', 'src/d.ts', 'src/lib/index.ts', 'src/t.ts'])
  assert.strictEqual(g.nodes.find((n) => n.rel === 'src/b.ts').depth, 2)
  assert(g.edges.every((e) => e.depth >= 1)); const keys = g.edges.map((e) => [e.from, e.to, e.kind, e.typeOnly].join('|')); assert.strictEqual(new Set(keys).size, keys.length)
  assert.deepStrictEqual(JSON.stringify(t.svc.piGraph(t.pid, { file: 'src/index.ts', depth: 3 })), JSON.stringify(g))
  assert.strictEqual(g.unresolved, 0); assert.strictEqual(t.svc.piGraph(t.pid, { file: 'src/a.ts' }).unresolved, 2)
  const d1 = t.svc.piGraph(t.pid, { file: 'src/index.ts', depth: 1 }); assert.deepStrictEqual(d1.nodes.map((n) => n.rel), ['src/index.ts', 'src/a.ts']); assert.strictEqual(d1.truncated, true)
})
test('Q8. grafo: dependientes (importedBy), ciclos sin bucle infinito y límite de aristas', async () => {
  const t = await mk()
  const by = t.svc.piGraph(t.pid, { file: 'src/b.ts', direction: 'importedBy', depth: 3 }); assert.deepStrictEqual(by.nodes.map((n) => n.rel), ['src/b.ts', 'src/a.ts', 'src/index.ts'])
  const cy = t.svc.piGraph(t.pid, { file: 'src/cyc1.ts', depth: 8 }); assert.deepStrictEqual(cy.nodes.map((n) => n.rel), ['src/cyc1.ts', 'src/cyc2.ts']); assert.strictEqual(cy.edges.length, 2); assert.strictEqual(cy.truncated, false)
  const lim = t.svc.piGraph(t.pid, { file: 'src/a.ts', limit: 2 }); assert.strictEqual(lim.edges.length, 2); assert.strictEqual(lim.truncated, true)
  const nf = t.svc.piGraph(t.pid, { file: 'src/nope.ts' }); assert.strictEqual(nf.found, false); assert(nf.reason)
})
test('Q9. detalle de un elemento: exportaciones y consumidores demostrados; clave inexistente con motivo', async () => {
  const t = await mk()
  const key = 'symbols|class|src/b.ts|B'
  const d = t.svc.piItem(t.pid, key); assert.strictEqual(d.found, true); assert.strictEqual(d.symbol.name, 'B'); assert.deepStrictEqual(d.symbol.exportedAs, ['B'])
  assert(d.exports.length === 1 && d.exports[0].kind === 'exports'); assert(d.consumers.some((c) => c.from === 'src/a.ts' && c.kind === 'imports'))
  const none = t.svc.piItem(t.pid, 'symbols|class|src/zzz.ts|Z'); assert.strictEqual(none.found, false); assert(none.reason); assert.strictEqual(none.symbol, null)
})
test('Q10. seguridad: proyecto inexistente, sin acceso, revocado y `purge_pending` se deniegan en TODAS las consultas', async () => {
  const t = await mk()
  const calls = (pid) => [() => t.svc.piFiles(pid), () => t.svc.piSymbols(pid), () => t.svc.piRelations(pid, { file: 'src/a.ts' }), () => t.svc.piItem(pid, 'k'), () => t.svc.piGraph(pid, { file: 'src/a.ts' })]
  for (const c of calls(9999)) assert.throws(c)
  const g = t.svc.piGraph(t.pid, { file: 'src/index.ts', depth: 3 }); assert(g.found) // «revocación durante la navegación»
  t.c.prepare('UPDATE pai_pi_repos SET purge_pending = 1 WHERE project_id = ?').run(t.pid)
  for (const c of calls(t.pid)) assert.throws(c)
  t.c.prepare('UPDATE pai_pi_repos SET purge_pending = 0 WHERE project_id = ?').run(t.pid)
  for (const c of calls(t.pid)) assert.doesNotThrow(c)
  t.c.prepare("UPDATE pai_projects SET access = 'none' WHERE id = ?").run(t.pid)
  for (const c of calls(t.pid)) assert.throws(c)
})
test('Q11. exclusiones: lo excluido no sale ni como resultado ni como extremo de una relación o arista', async () => {
  const t = await mk()
  X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'src', 'lib') }, [])
  assert(!t.svc.piFiles(t.pid, { limit: 200 }).items.some((f) => f.rel.startsWith('src/lib')))
  assert(!t.svc.piSymbols(t.pid, { limit: 200 }).items.some((s) => s.file.startsWith('src/lib')))
  assert(!JSON.stringify(t.svc.piRelations(t.pid, { file: 'src/a.ts' })).includes('src/lib'))
  assert(!JSON.stringify(t.svc.piGraph(t.pid, { file: 'src/a.ts', depth: 3 })).includes('src/lib'))
  const f = t.svc.piGraph(t.pid, { file: 'src/lib/index.ts' }); assert.strictEqual(f.found, false)
  assert.strictEqual(t.svc.piItem(t.pid, 'symbols|constant|src/lib/index.ts|l').found, false)
})
test('Q12. aislamiento entre repos: las consultas de un proyecto nunca devuelven datos de otro', async () => {
  const t1 = await mk('iso1'); const t2 = await K.setup('iso2', { 'package.json': '{"name":"otro"}', 'src/solo.ts': "import { b } from './b'\nexport const solo = 1\n", 'src/b.ts': 'export const b = 9\n' }, { share: t1 })
  const f2 = t1.svc.piFiles(t2.pid, { limit: 200 }).items.map((f) => f.rel); assert(!f2.includes('src/a.ts')); assert(f2.includes('src/solo.ts'))
  assert.strictEqual(t1.svc.piSymbols(t2.pid, { name: 'helper' }).items.length, 0)
  const i = t1.svc.piItem(t2.pid, 'symbols|class|src/b.ts|B'); assert.strictEqual(i.found, false)
  const g = t1.svc.piGraph(t2.pid, { file: 'src/a.ts' }); assert.strictEqual(g.found, false)
  const r = t1.svc.piRelations(t2.pid, { file: 'src/solo.ts', kind: 'imports' }).items; assert.strictEqual(r.length, 1); assert.strictEqual(r[0].to, 'src/b.ts')
  assert.strictEqual(t1.svc.piItem(t2.pid, 'symbols|constant|src/b.ts|b').symbol.file, 'src/b.ts')
})
test('Q13. argumentos inválidos: tipos, rangos, rutas absolutas/«..», SQL y campos desconocidos', async () => {
  const t = await mk()
  for (const bad of ['1', -1, 0, 1.5, null, undefined, NaN, {}, [1]]) { assert.throws(() => t.svc.piFiles(bad), /Proyecto|identificador/i); assert.throws(() => t.svc.piGraph(bad, { file: 'a' })) }
  const P = t.pid
  assert.throws(() => t.svc.piFiles(P, { limit: 0 })); assert.throws(() => t.svc.piFiles(P, { limit: 201 })); assert.throws(() => t.svc.piFiles(P, { offset: -1 })); assert.throws(() => t.svc.piFiles(P, { offset: 1e9 }))
  assert.throws(() => t.svc.piFiles(P, 'x')); assert.throws(() => t.svc.piFiles(P, [1])); assert.throws(() => t.svc.piFiles(P, { ext: 'ts' })); assert.throws(() => t.svc.piFiles(P, { kind: 'otro' }))
  assert.throws(() => t.svc.piFiles(P, { pathPrefix: '../x' })); assert.throws(() => t.svc.piFiles(P, { pathPrefix: 'C:\\Windows' })); assert.throws(() => t.svc.piFiles(P, { pathPrefix: '/etc' })); assert.throws(() => t.svc.piFiles(P, { pathPrefix: 'a\0b' }))
  assert.throws(() => t.svc.piSymbols(P, { name: 'x'.repeat(301) })); assert.throws(() => t.svc.piSymbols(P, { match: 'regex' })); assert.throws(() => t.svc.piSymbols(P, { type: "x'; DROP TABLE pai_pi_items;--" })); assert.throws(() => t.svc.piSymbols(P, { include: 'todo' }))
  assert.throws(() => t.svc.piGraph(P, { file: 'src/a.ts', depth: 9 })); assert.throws(() => t.svc.piGraph(P, { file: 'src/a.ts', depth: 0 })); assert.throws(() => t.svc.piGraph(P, { file: 'src/a.ts', limit: 501 })); assert.throws(() => t.svc.piGraph(P, {})); assert.throws(() => t.svc.piGraph(P, { file: 'src/a.ts', direction: 'x' }))
  assert.throws(() => t.svc.piItem(P, '')); assert.throws(() => t.svc.piItem(P, 5)); assert.throws(() => t.svc.piItem(P, 'a'.repeat(400)))
  assert.doesNotThrow(() => t.svc.piFiles(P, { sql: 'DROP TABLE x', path: '/etc', root: 'C:\\' })) // campos desconocidos: ignorados, nunca interpretados
  assert.doesNotThrow(() => t.svc.piSymbols(P, { name: "'; DROP TABLE pai_pi_items;--" })); assert(count(t.c, 'pai_pi_items') > 0)
})
test('Q14. solo lectura: ninguna consulta modifica la base ni abre archivos del repo', async () => {
  const t = await mk()
  const before = t.c.prepare('SELECT total_changes() AS n').get().n
  const snapFs = JSON.stringify(fs.readdirSync(t.d))
  t.svc.piFiles(t.pid); t.svc.piSymbols(t.pid, { name: 'b' }); t.svc.piRelations(t.pid, { file: 'src/a.ts' }); t.svc.piItem(t.pid, 'symbols|class|src/b.ts|B'); t.svc.piGraph(t.pid, { file: 'src/index.ts' })
  assert.strictEqual(t.c.prepare('SELECT total_changes() AS n').get().n, before)
  assert.strictEqual(JSON.stringify(fs.readdirSync(t.d)), snapFs)
  const src = fs.readFileSync(path.join(root, 'projects/query/knowledge-query.ts'), 'utf8')
  assert(!/from 'node:fs'|from 'fs'|require\('fs'\)|\.run\(|\bconn\.exec\(|child_process/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'el servicio no usa fs, escritura ni procesos')
})
test('Q15. IPC: los cinco canales están tipados, registrados y el renderer solo usa `window.api.call`', async () => {
  const rd = (f) => fs.readFileSync(path.join(__dirname, '..', ...f.split('/')), 'utf8')
  const types = rd('src/shared/types.ts'), ipc = rd('src/main/features/personal/ipc.ts')
  for (const ch of ['files', 'symbols', 'relations', 'item', 'graph']) { assert(types.includes(`'personal:pi-${ch}'`), ch); assert(ipc.includes(`api('personal:pi-${ch}'`), ch) }
  const ui = rd('src/renderer/src/components/assistant/KnowledgeDialog.tsx')
  assert(/personal:pi-files/.test(ui) && /personal:pi-graph/.test(ui) && !/sqlite|better-sqlite|DatabaseSync/i.test(ui))
  assert(!/(personal:pi-(files|symbols|relations|item|graph)).*(sql|path:)/i.test(ipc))
})
test('Q16. rendimiento: catálogo de 20 000 archivos y 100 000 relaciones — consultas acotadas, con índices y sin bloquear el bucle', async () => {
  const t = await K.setup('perf', { 'package.json': '{"name":"perf"}' }, { analyze: false })
  const N = 20000, ins = t.c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, size, mtime, kind, state, analysis_hash, analysis_version) VALUES (?, ?, 'h', 1, 1, 'code', 'indexed', 'h', 2)")
  const rel = t.c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, resolved, line, origin, analyzer, analyzer_version, input_hash, valid, invalid_reason, relation_key, status, target_key) VALUES (?, ?, 'imports', ?, ?, 1, 'derived', 'structure', 1, 'h', 1, '', ?, 'resolved', '')")
  t.c.exec('BEGIN')
  for (let i = 0; i < N; i++) ins.run(t.pid, `p/f${i}.ts`)
  const base = Number(t.c.prepare("SELECT MIN(id) m FROM pai_pi_files WHERE rel_path = 'p/f0.ts'").get().m)
  for (let i = 0; i < N; i++) for (let k = 1; k <= 5; k++) { const j = (i * 7 + k * 131) % N; rel.run(t.pid, base + i, `./f${j}`, `p/f${j}.ts`, `structure|p${i}|${k}`) }
  t.c.exec('COMMIT')
  assert.strictEqual(count(t.c, 'pai_pi_relations', "WHERE relation_key LIKE 'structure|p%'"), N * 5)
  const gaps = []; let last = Date.now(); const iv = setInterval(() => { const n = Date.now(); gaps.push(n - last); last = n }, 5)
  const T = (f) => { const s = process.hrtime.bigint(); const r = f(); return [r, Number(process.hrtime.bigint() - s) / 1e6] }
  const [g, tg] = T(() => t.svc.piGraph(t.pid, { file: 'p/f0.ts', depth: 8, limit: 500 })); assert(g.edges.length <= 500 && g.truncated); assert(tg < 1500, `grafo ${tg} ms`)
  const [gi, ti] = T(() => t.svc.piGraph(t.pid, { file: 'p/f1.ts', direction: 'importedBy', depth: 4, limit: 500 })); assert(gi.edges.length <= 500); assert(ti < 1500, `dependientes ${ti} ms`)
  const [, tf] = T(() => t.svc.piFiles(t.pid, { pathPrefix: 'p/f19', limit: 200 })); assert(tf < 800, `archivos ${tf} ms`)
  const [, tr] = T(() => t.svc.piRelations(t.pid, { file: 'p/f5.ts', direction: 'in' })); assert(tr < 800, `relaciones ${tr} ms`)
  const [, ts] = T(() => t.svc.piSymbols(t.pid, { name: 'nada' })); assert(ts < 800, `símbolos ${ts} ms`)
  clearInterval(iv)
  const plan = t.c.prepare("EXPLAIN QUERY PLAN SELECT fs.rel_path FROM pai_pi_relations r JOIN pai_pi_files fs ON fs.id = r.file_id WHERE r.project_id = 1 AND r.resolved IN ('a') AND r.kind IN ('imports') AND r.status='resolved'").all().map((x) => x.detail).join(' ')
  assert(/pai_pi_relations_target|USING INDEX/i.test(plan) && !/SCAN r\b|SCAN pai_pi_relations\b/.test(plan), plan)
  console.log(`      · grafo ${tg.toFixed(0)} ms, dependientes ${ti.toFixed(0)} ms, archivos ${tf.toFixed(0)} ms, relaciones ${tr.toFixed(0)} ms, símbolos ${ts.toFixed(0)} ms; pausa máx. del bucle ${Math.max(...gaps, 0)} ms`)
})

test('Q17. rendimiento con relaciones densas (100 por archivo): relaciones salientes y grafo usan los índices por archivo y por clave, sin recorrer el proyecto', async () => {
  // Regresión del perfilado (Hito 1, consolidación): antes, «relaciones salientes» tardaba 2,4 s y el grafo 0,43 s con 1 000 archivos × 100 relaciones
  // porque la unión con la observación recorría todas las relaciones del proyecto por cada fila y el recorrido arrancaba por el índice del proyecto.
  const { DatabaseSync } = require('node:sqlite')
  const sqls = []; const op = DatabaseSync.prototype.prepare; DatabaseSync.prototype.prepare = function (q) { sqls.push(q); return op.call(this, q) }
  let t
  try { t = await K.setup('dense', { 'package.json': '{"name":"dense"}' }, { analyze: false }) } finally { /* se restaura tras capturar */ }
  const N = 1000, ins = t.c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, size, mtime, kind, state, analysis_hash, analysis_version) VALUES (?, ?, 'h', 1, 1, 'code', 'indexed', 'h', 2)")
  const rel = t.c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, resolved, line, origin, analyzer, analyzer_version, input_hash, valid, invalid_reason, relation_key, status, target_key) VALUES (?, ?, 'imports', ?, ?, 1, 'derived', 'structure', 1, 'h', 1, '', ?, 'resolved', '')")
  t.c.exec('BEGIN')
  for (let i = 0; i < N; i++) ins.run(t.pid, `p/f${i}.ts`)
  const base = Number(t.c.prepare("SELECT MIN(id) m FROM pai_pi_files WHERE rel_path = 'p/f0.ts'").get().m)
  for (let i = 0; i < N; i++) for (let k = 1; k <= 100; k++) { const j = (i * 7 + k * 131) % N; rel.run(t.pid, base + i, `./f${j}`, `p/f${j}.ts`, `structure|p${i}|${k}`) }
  t.c.exec('COMMIT')
  sqls.length = 0
  const T = (f) => { const s = process.hrtime.bigint(); const r = f(); return [r, Number(process.hrtime.bigint() - s) / 1e6] }
  const [r, tr] = T(() => t.svc.piRelations(t.pid, { file: 'p/f5.ts', limit: 200 }))
  const [g, tg] = T(() => t.svc.piGraph(t.pid, { file: 'p/f1.ts', depth: 8, limit: 500 }))
  const [ri, tri] = T(() => t.svc.piRelations(t.pid, { file: 'p/f5.ts', direction: 'in', limit: 200 }))
  const relSql = sqls.filter((q) => /ORDER BY ff.rel_path/.test(q))
  const grSql = sqls.filter((q) => /ORDER BY src/.test(q))
  DatabaseSync.prototype.prepare = op
  assert.strictEqual(r.items.length, 100); assert(ri.items.length > 0 && ri.items.every((x) => x.to === 'p/f5.ts')); assert(g.edges.length === 500 && g.truncated)
  const plan = (q) => t.c.prepare('EXPLAIN QUERY PLAN ' + q).all().map((x) => x.detail).join(' | ')
  const p1 = plan(relSql[0]), p2 = plan(relSql[1]), p3 = plan(grSql[0])
  assert(/pai_pi_relations_file/.test(p1) && /pai_pi_relations_key/.test(p1) && !/o USING INDEX pai_pi_relations_tkey/.test(p1), p1) // salientes: por archivo y la observación por clave única
  assert(/pai_pi_relations_target/.test(p2) && /pai_pi_relations_key/.test(p2), p2) // entrantes: por destino
  assert(/pai_pi_relations_file/.test(p3), p3) // grafo hacia delante: por archivo, no por proyecto
  // presupuesto holgado frente al estado previo (2 357 ms y 429 ms): detecta el regreso a un recorrido por proyecto sin depender de la máquina
  assert(tr < 300, `relaciones salientes ${tr} ms`); assert(tg < 400, `grafo ${tg} ms`); assert(tri < 300, `relaciones entrantes ${tri} ms`)
  console.log(`      · densas: salientes ${tr.toFixed(1)} ms, entrantes ${tri.toFixed(1)} ms, grafo d8/500 ${tg.toFixed(1)} ms`)
})

;(async () => {
  let ok = 0, fail = 0
  for (const [name, fn] of tests) {
    try { await fn(); ok++; console.log('  ✓ ' + name) } catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 5).join('\n      ')) }
  }
  console.log(`\n${ok} superadas, ${fail} fallidas`)
  process.exit(fail ? 1 : 0)
})()
