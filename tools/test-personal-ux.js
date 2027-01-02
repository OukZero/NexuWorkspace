// Hito 3: experiencia de conocimiento de proyecto (overview, estados honestos, seguridad y rendimiento en 3 tamaños).
// Proyectos sintéticos REALMENTE analizados (worker compilado) en bases temporales. Nunca toca shutoki.db/memoria.db.
const K = require('./pi-test-kit.js')
const { assert, path, fs, setup, count, X } = K

const results = []
const test = (name, fn) => results.push({ name, fn })
const PKG = JSON.stringify({ name: 'demo', dependencies: { express: '^4.0.0', react: '^19.0.0' }, devDependencies: { typescript: '^5.0.0' } })
const FILES = {
  'package.json': PKG,
  'README.md': '# Demo\n\nServicio de facturación.\n',
  'src/auth/login.ts': "import { hash } from './hash'\nexport function login(u: string, p: string) { return hash(p) === u }\n",
  'src/auth/hash.ts': 'export function hash(s: string) { return s }\n',
  'src/secret/keys.ts': 'export const SECRETO_EXCLUIDO = 1\n'
}
const synth = (n) => {
  const f = { 'package.json': PKG }
  for (let i = 0; i < n; i++) f[`src/m${Math.floor(i / 20)}/f${i}.ts`] = `${i % 20 ? `import { f${i - 1} } from './f${i - 1}'\n` : ''}export function f${i}() { return ${i} }\nexport class C${i} { m() { return f${i}() } }\n`
  return f
}
const ms = (fn) => { const t = process.hrtime.bigint(); const r = fn(); return [r, Number(process.hrtime.bigint() - t) / 1e6] }

// ── overview: estados reales, nunca «available» si no está al día ──
test('O1. proyecto analizado → available con hechos, cobertura y procedencia', async () => {
  const t = await setup('o1', FILES)
  const o = t.svc.pk.overview(t.pid)
  assert.strictEqual(o.status, 'available'); assert.strictEqual(o.reason, '')
  assert(o.facts.length > 0 && o.coverage.files > 0)
  assert(o.facts.every((f) => ['direct', 'derived', 'inference', 'unknown'].includes(f.level) && Array.isArray(f.evidence)))
  assert(o.facts.some((f) => /express/i.test(f.text)), 'tecnologías del manifiesto')
})
test('O2. segunda consulta reutiliza el resumen (hit) y no lo reconstruye', async () => {
  const t = await setup('o2', FILES)
  assert.strictEqual(t.svc.pk.overview(t.pid).summary, 'rebuilt')
  assert.strictEqual(t.svc.pk.overview(t.pid).summary, 'hit')
})
test('O3. estados: pendiente/indexando/cancelado/error/obsoleto nunca se presentan como disponibles', async () => {
  const t = await setup('o3', FILES)
  const want = { pending: 'not-analyzed', indexing: 'partial', cancelled: 'partial', error: 'error', stale: 'stale' }
  for (const [st, exp] of Object.entries(want)) {
    t.c.prepare('UPDATE pai_pi_repos SET state = ? WHERE project_id = ?').run(st, t.pid)
    const o = t.svc.pk.overview(t.pid)
    assert.strictEqual(o.status, exp, st); assert.notStrictEqual(o.status, 'available', st)
    if (st !== 'stale') assert.strictEqual(o.facts.length, 0, st + ': sin hechos si no hay análisis fiable')
    else assert(o.reason, 'obsoleto lleva explicación')
  }
})
test('O4. revocado, purga pendiente, sin acceso → unavailable sin datos', async () => {
  for (const [name, sql] of [['purge', 'UPDATE pai_pi_repos SET purge_pending = 1 WHERE project_id = ?'], ['noacc', "UPDATE pai_pi_repos SET state='no_access' WHERE project_id = ?"]]) {
    const t = await setup('o4' + name, FILES)
    assert.strictEqual(t.svc.pk.overview(t.pid).status, 'available')
    t.c.prepare(sql).run(t.pid)
    const o = t.svc.pk.overview(t.pid)
    assert.strictEqual(o.status, 'unavailable', name); assert.strictEqual(o.facts.length, 0); assert.strictEqual(o.name, '')
  }
})
test('O5. proyecto inexistente / no autorizado → unavailable', async () => {
  const t = await setup('o5', FILES)
  assert.strictEqual(t.svc.pk.overview(987654).status, 'unavailable')
})
test('O6. exclusiones: lo excluido no aparece en el resumen', async () => {
  const t = await setup('o6', { ...FILES, 'src/secret/package.json': JSON.stringify({ name: 'x', dependencies: { paqueteoculto: '1' } }) })
  X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'src', 'secret') }, [])
  const o = t.svc.pk.overview(t.pid)
  assert(!/paqueteoculto|secret|SECRETO/i.test(JSON.stringify(o)), 'fuga por exclusión')
})
test('O7. cambio de evidencia → se reconstruye (no sirve el resumen viejo)', async () => {
  const t = await setup('o7', FILES)
  t.svc.pk.overview(t.pid)
  K.write(t.d, 'src/extra/nuevo.ts', 'export function nuevoModulo() { return 1 }\n')
  await t.rescan(); t.svc.piAnalyze(t.pid); await t.done()
  assert.strictEqual(t.svc.pk.overview(t.pid).summary, 'rebuilt')
})
test('O8. aislamiento: el resumen de un proyecto no contiene el de otro', async () => {
  const a = await setup('o8a', FILES)
  const b = await setup('o8b', { 'package.json': JSON.stringify({ name: 'otro', dependencies: { django: '1' } }), 'src/z.ts': 'export const z = 1\n' }, { share: a })
  assert(!/django/i.test(JSON.stringify(a.svc.pk.overview(a.pid))))
  assert(!/express/i.test(JSON.stringify(a.svc.pk.overview(b.pid))))
})
test('O9. el overview es solo lectura: no crea propuestas ni entradas', async () => {
  const t = await setup('o9', FILES)
  const before = [count(t.c, 'pai_pk_proposals'), count(t.c, 'pai_pk_entries'), count(t.c, 'pai_pk_history')]
  t.svc.pk.overview(t.pid)
  assert.deepStrictEqual([count(t.c, 'pai_pk_proposals'), count(t.c, 'pai_pk_entries'), count(t.c, 'pai_pk_history')], before)
})
test('O10. fallo interno de la caché → no lanza ni devuelve datos parciales', async () => {
  const t = await setup('o10', FILES)
  t.c.exec('ALTER TABLE pai_pk_summaries RENAME TO pai_pk_summaries_x')
  let o; assert.doesNotThrow(() => { o = t.svc.pk.overview(t.pid) })
  assert.notStrictEqual(o.status, 'available'); assert.strictEqual(o.facts.length, 0)
  t.c.exec('ALTER TABLE pai_pk_summaries_x RENAME TO pai_pk_summaries')
})

// ── lógica pura de estados del renderer (se compila con rolldown solo para esta suite) ──
test('P1. piStatus: solo «Al día» con verificación completa y sin cambios', async () => {
  const { rolldown } = require('rolldown')
  const out = path.join(K.out, 'pistatus.cjs')
  const b = await rolldown({ input: path.join(K.root, '../../../renderer/src/components/assistant/piStatus.ts'), platform: 'node', logLevel: 'silent' })
  await b.write({ file: out, format: 'cjs' })
  const { projectStatus, contextReason } = require(out)
  const repo = (o = {}) => ({ projectId: 1, name: 'a', path: '/a', access: 'read', state: 'updated', authorized: true, reason: '', registeredAt: 1, lastAnalysisAt: 2, filesIndexed: 5, purgePending: false, error: '', filesTotal: 5, filesSkipped: 0, scanning: false, lastStartedAt: 1, ...o })
  const an = (o = {}) => ({ projectId: 1, state: 'complete', running: false, total: 5, verified: 5, analyzed: 5, stale: 0, missing: 0, skipped: 0, errors: 0, catalogComplete: true, ...o })
  assert.strictEqual(projectStatus(undefined, undefined).key, 'unregistered')
  assert.strictEqual(projectStatus(repo(), an()).key, 'upToDate')
  for (const [r, a, k] of [
    [repo({ purgePending: true }), an(), 'revoked'], [repo({ authorized: false }), an(), 'revoked'], [repo({ state: 'no_access' }), undefined, 'revoked'],
    [repo({ state: 'pending' }), undefined, 'pending'], [repo({ scanning: true }), an(), 'exploring'], [repo({ state: 'indexing' }), an(), 'exploring'],
    [repo({ state: 'error' }), an(), 'error'], [repo(), an({ state: 'error' }), 'error'], [repo({ state: 'cancelled' }), an(), 'incomplete'],
    [repo({ state: 'stale' }), an(), 'stale'], [repo(), an({ running: true, state: 'running' }), 'verifying'], [repo(), undefined, 'cataloged'],
    [repo(), an({ state: 'incomplete' }), 'incomplete'], [repo(), an({ stale: 2 }), 'incomplete'], [repo(), an({ missing: 1 }), 'incomplete'], [repo(), an({ catalogComplete: false }), 'incomplete']
  ]) { const s = projectStatus(r, a); assert.strictEqual(s.key, k, JSON.stringify([r.state, a && a.state, k])); assert.strictEqual(s.upToDate, k === 'upToDate') }
  assert(/proyecto/i.test(contextReason('la-conversacion-no-tiene-proyectos-analizables')) && contextReason('x-desconocido') === 'x-desconocido')
})

// ── rendimiento: pequeño / mediano / grande (se imprime para el informe) ──
for (const [label, n] of [['pequeño', 40], ['mediano', 400], ['grande', 3000]]) {
  test(`R. rendimiento ${label} (${n} archivos)`, async () => {
    const t0 = Date.now()
    const t = await setup('r' + n, synth(n), { analyze: false })
    const tScan = Date.now() - t0
    const t1a = Date.now(); t.svc.piAnalyze(t.pid); await K.wait(() => !t.svc.piAnalyzeStatus(t.pid).running && t.svc.piAnalyzeStatus(t.pid).state !== '', 240000); const tAn = Date.now() - t1a
    const [o1, t1] = ms(() => t.svc.pk.overview(t.pid))
    const [o2, t2] = ms(() => t.svc.pk.overview(t.pid))
    const [files, tf] = ms(() => t.svc.piFiles(t.pid, { limit: 50 }))
    const [g, tg] = ms(() => t.svc.piGraph(t.pid, { file: `src/m${Math.floor((Math.floor(n / 2) + 10 - (Math.floor(n / 2) % 20)) / 20)}/f${Math.floor(n / 2) + 10 - (Math.floor(n / 2) % 20)}.ts`, depth: 2, limit: 80 }))
    console.log(`      perf ${label}: exploración ${tScan} ms, análisis ${tAn} ms; overview 1.ª ${t1.toFixed(1)} ms (${o1.summary}), repetida ${t2.toFixed(1)} ms (${o2.summary}), archivos(50) ${tf.toFixed(1)} ms, grafo(d2,80) ${tg.toFixed(1)} ms · aristas ${g.edges.length}, truncado ${g.truncated}`)
    assert.strictEqual(o1.status, 'available'); assert.strictEqual(o2.summary, 'hit')
    assert(files.items.length <= 50 && g.edges.length <= 80, 'límites respetados')
    assert(t2 <= t1 + 20, 'la repetida no debe ser más lenta')
    assert(tg < 2000 && tf < 1000, 'consultas acotadas')
  })
}

;(async () => {
  let ok = 0, fail = 0
  for (const r of results) {
    try { await r.fn(); ok++; console.log('  ok  ' + r.name) } catch (e) { fail++; console.log('FAIL ' + r.name + '\n     ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n     ')) }
  }
  console.log(`\n${ok}/${results.length} pruebas correctas`)
  try { fs.rmSync(K.out, { recursive: true, force: true }) } catch { /* */ }
  process.exit(fail ? 1 : 0)
})()
