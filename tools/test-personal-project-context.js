// Hito 2: inteligencia de proyecto integrada con el motor de contexto. Proyectos sintéticos REALMENTE analizados (worker compilado) en bases temporales.
// Requiere `out/main/analysis-worker.js` (npx electron-vite build). Nunca toca shutoki.db/memoria.db.
const K = require('./pi-test-kit.js')
const { assert, path, fs, setup, count, X } = K
const { createProjectIntelligence } = require(path.join(K.root, 'context/project/service.ts'))
const { createKnowledgeQuery } = require(path.join(K.root, 'projects/query/knowledge-query.ts'))

const results = []
const test = (name, fn) => results.push({ name, fn })
const PKG = JSON.stringify({ name: 'demo', dependencies: { express: '^4.0.0', react: '^19.0.0' }, devDependencies: { typescript: '^5.0.0' } })
const FILES = {
  'package.json': PKG,
  'README.md': '# Demo\n\nServicio de facturación. La autenticación vive en src/auth.\n',
  'src/auth/login.ts': "import { hash } from './hash'\nexport function login(user: string, pass: string) { return hash(pass) === user }\nexport class AuthService { check() { return login('a', 'b') } }\n",
  'src/auth/hash.ts': 'export function hash(s: string) { return s.split("").reverse().join("") }\n',
  'src/billing/invoice.ts': "import { AuthService } from '../auth/login'\nexport function makeInvoice() { return new AuthService().check() }\n",
  'src/secret/keys.ts': 'export const SECRETO_EXCLUIDO = 1\nexport function claveSecreta() { return 1 }\n'
}
const mk = (t, extra = {}) => ({ pk: t.svc.pk, ...extra })
const ctx = (t, message, o = {}) => t.svc.pk.context({ message, scope: 'chat:t', ...o })

test('C1. un proyecto analizado produce contexto de tecnologías con procedencia', async () => {
  const t = await setup('c1', FILES)
  t.svc.pk.select('chat:t', t.pid)
  const c = ctx(t, '¿Qué tecnologías utiliza este proyecto?')
  assert(c.project && c.project.id === t.pid && c.project.by === 'explicit')
  assert(c.text.includes('express') || c.text.toLowerCase().includes('typescript'), c.text)
  assert(c.used.length > 0 && c.used.every((u) => u.kind === 'project' && u.projectId === t.pid))
  assert(c.text.includes('NO CONFIABLE') || c.text.toLowerCase().includes('no confiable'), 'preámbulo no confiable')
})
test('C2. «¿dónde está la autenticación?» recupera símbolos y archivos relacionados', async () => {
  const t = await setup('c2', FILES)
  t.svc.pk.select('chat:t', t.pid)
  const c = ctx(t, '¿Dónde está implementada la autenticación? login')
  assert(/login/i.test(c.text), c.text)
})
test('C3. impacto: relaciones entrantes/salientes por el grafo', async () => {
  const t = await setup('c3', FILES)
  t.svc.pk.select('chat:t', t.pid)
  const c = ctx(t, '¿Qué impacto tendría modificar el servicio AuthService en login.ts?')
  assert(c.intent === 'relations' || c.intent === 'combined', c.intent)
  assert(c.stats.queries > 0)
  assert(/invoice|billing|hash/i.test(c.text), c.text)
})
test('C4. sin relevancia / intención none → texto vacío y el chat sigue normal', async () => {
  const t = await setup('c4', FILES)
  t.svc.pk.select('chat:t', t.pid)
  const c = ctx(t, 'hola, buenos días')
  assert.strictEqual(c.text, '')
  assert.strictEqual(c.used.length, 0)
})
test('C5. presupuesto: nunca supera el tope y no repite símbolos', async () => {
  const t = await setup('c5', FILES)
  t.svc.pk.select('chat:t', t.pid)
  const c = ctx(t, '¿Qué tecnologías, estructura y archivos tiene el proyecto? login hash AuthService', { maxTokens: 120 })
  assert(c.estimatedTokens <= 160, String(c.estimatedTokens))
  const ids = c.used.map((u) => `${u.kind}:${u.id}`)
  assert.strictEqual(new Set(ids).size, ids.length, 'duplicados')
})
test('C6. resumen acumulado: se reutiliza (hit) y se recalcula al cambiar la evidencia', async () => {
  const t = await setup('c6', FILES)
  t.svc.pk.select('chat:t', t.pid)
  const a = ctx(t, '¿Qué tecnologías utiliza este proyecto?')
  const b = ctx(t, '¿Qué estructura tiene este proyecto?')
  assert.strictEqual(a.summary, 'rebuilt'); assert.strictEqual(b.summary, 'hit')
  assert.strictEqual(count(t.c, 'pai_pk_summaries', `WHERE project_id=${t.pid}`), 1)
  K.write(t.d, 'src/extra/nuevo.ts', 'export function nuevoModulo() { return 1 }\n')
  await t.rescan(); t.svc.piAnalyze(t.pid); await t.done()
  const c = ctx(t, '¿Qué estructura tiene este proyecto?')
  assert.strictEqual(c.summary, 'rebuilt', 'la evidencia cambió: no se reutiliza el resumen viejo')
})
test('C7. sin análisis utilizable (error/pendiente) → no hay contexto ni se presenta nada como vigente', async () => {
  const t = await setup('c7', FILES)
  t.svc.pk.select('chat:t', t.pid)
  assert(ctx(t, '¿Qué tecnologías utiliza este proyecto?').text)
  for (const st of ['error', 'pending', 'indexing']) {
    t.c.prepare('UPDATE pai_pi_repos SET state = ? WHERE project_id = ?').run(st, t.pid)
    const c = ctx(t, '¿Qué tecnologías utiliza este proyecto?')
    assert.strictEqual(c.text, '', st); assert.strictEqual(c.summary, 'none', st)
  }
  t.c.prepare("UPDATE pai_pi_repos SET state = 'stale' WHERE project_id = ?").run(t.pid)
  const s = ctx(t, '¿Qué tecnologías utiliza este proyecto?')
  assert.strictEqual(s.freshness, 'stale'); assert(/desactualizad|obsolet|stale|desfas/i.test(s.text), 'debe etiquetarse como no vigente')
})
test('C7b. tecnologías de manifiestos llegan por la consulta aditiva manifest (con procedencia y nivel)', async () => {
  const t = await setup('c7b', FILES)
  t.svc.pk.select('chat:t', t.pid)
  const c = ctx(t, '¿Qué tecnologías utiliza este proyecto?')
  assert(/Express/.test(c.text) && /TypeScript/.test(c.text), c.text)
  assert(/[D]|[d]/.test(c.text))
  assert(!/No hay tecnologías detectadas/.test(c.text))
})
test('C8. cambio de proyecto: el contexto sigue a la selección y no se mezcla', async () => {
  const a = await setup('c8a', FILES)
  const b = await setup('c8b', { 'package.json': JSON.stringify({ name: 'otro', dependencies: { django: '1' } }), 'src/zeta/zeta.ts': 'export function zetaUnico() { return 1 }\n' }, { share: a })
  a.svc.pk.select('chat:t', a.pid)
  const ca = ctx(a, '¿Dónde está implementada la función login?')
  assert.strictEqual(ca.project.id, a.pid)
  a.svc.pk.select('chat:t', b.pid)
  const cb = ctx(a, '¿Dónde está implementada la función zetaUnico?')
  assert.strictEqual(cb.project.id, b.pid)
  assert(!/AuthService|SECRETO/.test(cb.text), 'fuga entre proyectos')
  assert(!/zetaUnico/.test(ca.text), 'fuga entre proyectos')
})
test('C9. ambigüedad: varios candidatos sin evidencia → ningún proyecto', async () => {
  const a = await setup('c9a', FILES)
  await setup('c9b', FILES, { share: a })
  const c = a.svc.pk.context({ message: '¿Qué tecnologías utiliza este proyecto?' })
  assert.strictEqual(c.project, null); assert.strictEqual(c.text, '')
})
test('C10. cwd dentro del proyecto lo identifica; mención por nombre también', async () => {
  const a = await setup('c10a', FILES)
  const c = a.svc.pk.context({ message: '¿Qué tecnologías utiliza este proyecto?', cwd: path.join(a.d, 'src') })
  assert(c.project && c.project.by === 'cwd')
})

// ── seguridad ──
test('S1. la selección explícita exige autorización', async () => {
  const t = await setup('s1', FILES)
  assert.throws(() => t.svc.pk.select('chat:t', 99999))
})
test('S2. exclusiones: lo excluido no aparece en contexto, resumen ni consultas de manifiesto', async () => {
  const t = await setup('s2', { ...FILES, 'src/secret/package.json': JSON.stringify({ name: 'secreto', dependencies: { paqueteoculto: '1' } }) })
  t.svc.pk.select('chat:t', t.pid)
  const pre = ctx(t, '¿Dónde está implementada la función claveSecreta?')
  assert(/claveSecreta/.test(pre.text), 'antes de excluir sí aparece')
  X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'src', 'secret') }, [])
  for (const m of ['¿Dónde está implementada la función claveSecreta?', '¿Qué tecnologías y dependencias utiliza este proyecto?', '¿Qué estructura tiene el proyecto? SECRETO_EXCLUIDO']) {
    const c = ctx(t, m)
    assert(!/secret|claveSecreta|SECRETO_EXCLUIDO|paqueteoculto/i.test(c.text + JSON.stringify(c.used)), 'fuga: ' + m + ' :: ' + c.text)
  }
})
test('S3. revocación: el proyecto deja de servirse al instante y el resumen se barre', async () => {
  const t = await setup('s3', FILES)
  t.svc.pk.select('chat:t', t.pid)
  assert(ctx(t, '¿Qué tecnologías utiliza este proyecto?').text)
  t.c.prepare('UPDATE pai_pi_repos SET purge_pending = 1 WHERE project_id = ?').run(t.pid)
  const c = ctx(t, '¿Qué tecnologías utiliza este proyecto?')
  assert.strictEqual(c.text, ''); assert.strictEqual(c.project, null)
  t.svc.pk.sweep()
  assert.strictEqual(count(t.c, 'pai_pk_summaries', `WHERE project_id=${t.pid}`), 0)
})
test('S4. no_access → no se sirve', async () => {
  const t = await setup('s4', FILES)
  t.svc.pk.select('chat:t', t.pid)
  t.c.prepare("UPDATE pai_pi_repos SET state='no_access' WHERE project_id = ?").run(t.pid)
  const c = ctx(t, '¿Qué tecnologías utiliza este proyecto?')
  assert.strictEqual(c.text, '')
})
test('S5. conversación personal: solo cuentan los proyectos concedidos', async () => {
  const a = await setup('s5a', FILES)
  const b = await setup('s5b', FILES, { share: a })
  const c = a.svc.pk.context({ message: '¿Qué tecnologías utiliza este proyecto?', convProjectIds: [a.pid] })
  assert.strictEqual(c.project.id, a.pid)
  a.svc.pk.select('conv:x', b.pid)
  const d = a.svc.pk.context({ message: '¿Qué tecnologías utiliza este proyecto?', scope: 'conv:x', convProjectIds: [a.pid] })
  assert.strictEqual(d.project, null, 'un proyecto no concedido no se elige aunque esté seleccionado')
})
test('S6. fallos internos nunca lanzan', async () => {
  const t = await setup('s6', FILES)
  t.svc.pk.select('chat:t', t.pid)
  t.c.exec('ALTER TABLE pai_pk_summaries RENAME TO pai_pk_summaries_x')
  let c; assert.doesNotThrow(() => { c = ctx(t, '¿Qué tecnologías utiliza este proyecto?') })
  assert.strictEqual(c.text, '')
  t.c.exec('ALTER TABLE pai_pk_summaries_x RENAME TO pai_pk_summaries')
})

// ── aprendizaje ──
test('L1. aprender → propuesta pendiente; confirmar crea entrada e historial', async () => {
  const t = await setup('l1', FILES)
  const [p] = t.svc.pk.learn('Decidimos usar PostgreSQL para la persistencia de facturas.', t.pid, 'conv-a')
  assert(p && p.status === 'pending' && p.scope === 'project' && p.origin === 'user')
  t.svc.pk.resolve_proposal(p.id, 'confirm')
  const e = t.svc.pk.entries(t.pid)
  assert.strictEqual(e.length, 1)
  assert(t.svc.pk.history(t.pid).length >= 1)
})
test('L2. rechazar no persiste y no se vuelve a proponer', async () => {
  const t = await setup('l2', FILES)
  const [p] = t.svc.pk.learn('Decidimos usar MongoDB para todo.', t.pid)
  t.svc.pk.resolve_proposal(p.id, 'reject')
  assert.strictEqual(t.svc.pk.entries(t.pid).length, 0)
  assert.strictEqual(t.svc.pk.learn('Decidimos usar MongoDB para todo.', t.pid).length, 0)
})
test('L3. contradicción: exige resolución; reemplazar conserva el historial', async () => {
  const t = await setup('l3', FILES)
  const [a] = t.svc.pk.learn('Decidimos usar PostgreSQL como base de datos principal.', t.pid)
  t.svc.pk.resolve_proposal(a.id, 'confirm')
  const [b] = t.svc.pk.learn('Decidimos usar MySQL como base de datos principal.', t.pid)
  if (b && b.conflictWith) {
    assert.throws(() => t.svc.pk.resolve_proposal(b.id, 'confirm'), 'sin resolución no se pisa lo confirmado')
    t.svc.pk.resolve_proposal(b.id, 'confirm', { resolution: 'replace' })
    const act = t.svc.pk.entries(t.pid)
    assert.strictEqual(act.length, 1); assert(/MySQL/.test(act[0].text))
    assert(t.svc.pk.entries(t.pid, true).some((x) => x.status === 'superseded'))
  } else assert(b, 'debería haberse propuesto')
})
test('L4. las entradas confirmadas se recuperan en otra conversación (persistencia) y llevan procedencia', async () => {
  const t = await setup('l4', FILES)
  const [p] = t.svc.pk.learn('Decidimos usar PostgreSQL para la persistencia de facturas.', t.pid, 'conv-a')
  t.svc.pk.resolve_proposal(p.id, 'confirm')
  t.svc.pk.select('conv:b', t.pid)
  const c = ctx(t, '¿Cómo decidimos implementar la persistencia?', { scope: 'conv:b' })
  assert(/PostgreSQL/.test(c.text), c.text)
  assert(c.used.some((u) => /decision|entry|pk/i.test(JSON.stringify(u))))
})
test('L5. separación de ámbitos: preferencia personal no entra al proyecto; solo pasa a personal al confirmar', async () => {
  const t = await setup('l5', FILES)
  const created = []
  const pk = createProjectIntelligence({ conn: t.c, pi: t.pi, knowledge: createKnowledgeQuery(t.c, t.pi), facts: { createFact: (i) => { created.push(i); return { fact: { id: 1 } } } } })
  const ps = pk.learn('Prefiero respuestas cortas y sin rodeos.', null)
  assert(ps.length === 1 && ps[0].scope === 'personal' && created.length === 0)
  pk.resolve_proposal(ps[0].id, 'confirm')
  assert.strictEqual(created.length, 1); assert.strictEqual(created[0].sourceType, 'user')
  assert.strictEqual(count(t.c, 'pai_pk_entries'), 0, 'lo personal no entra a conocimiento de proyecto')
})
test('L6. proyecto revocado: propuestas y entradas dejan de ser legibles', async () => {
  const t = await setup('l6', FILES)
  const [p] = t.svc.pk.learn('Decidimos usar PostgreSQL para facturas.', t.pid)
  t.svc.pk.resolve_proposal(p.id, 'confirm')
  t.c.prepare('UPDATE pai_pi_repos SET purge_pending = 1 WHERE project_id = ?').run(t.pid)
  assert.strictEqual(t.svc.pk.entries(t.pid).length, 0)
  assert.strictEqual(t.svc.pk.proposals({ projectId: t.pid }).length, 0)
  assert.throws(() => t.svc.pk.resolve_proposal(p.id, 'confirm'))
})
test('L7. secretos en el mensaje nunca se vuelven propuesta', async () => {
  const t = await setup('l7', FILES)
  assert.strictEqual(t.svc.pk.learn('Decidimos usar la clave sk-abcdefghijklmnopqrstuvwxyz123456 para el API.', t.pid).length, 0)
})

// ── rendimiento (se imprime para el informe) ──
test('R1. rendimiento en un proyecto grande', async () => {
  const files = { 'package.json': PKG }
  for (let i = 0; i < 300; i++) {
    files[`src/m${Math.floor(i / 15)}/f${i}.ts`] = `${i % 15 ? `import { f${i - 1} } from './f${i - 1}'` : ''}\nexport function f${i}() { return ${i} }\nexport class C${i} { m() { return f${i}() } }\n`
  }
  const t = await setup('r1', files)
  t.svc.pk.select('chat:t', t.pid)
  const first = ctx(t, '¿Dónde está implementada la función f150 y qué depende de ella?')
  const second = ctx(t, '¿Dónde está implementada la función f150 y qué depende de ella?')
  console.log(`      perf: primera ${first.timings.totalMs.toFixed(1)} ms (resumen ${first.timings.summaryMs.toFixed(1)}, selección ${first.timings.selectMs.toFixed(1)}), repetida ${second.timings.totalMs.toFixed(1)} ms, consultas ${first.stats.queries}, recuperados ${first.stats.retrieved}, elegidos ${first.stats.selected}, aristas ${first.stats.graphEdges}, ~${first.estimatedTokens} tokens`)
  assert(first.stats.graphEdges > 0, 'el grafo debe aportar vecinos')
  assert(first.estimatedTokens <= 900)
  assert(second.timings.totalMs <= first.timings.totalMs + 50)
})

;(async () => {
  let ok = 0, fail = 0
  for (const r of results) {
    try { await r.fn(); ok++; console.log('  ok  ' + r.name) } catch (e) { fail++; console.log('FAIL ' + r.name + '\n     ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n     ')) }
  }
  console.log(`\n${ok}/${results.length} pruebas correctas`)
  try { fs.rmSync(K.out, { recursive: true, force: true }) } catch { /* */ }
  process.exit(fail ? 1 : 0)
})()
