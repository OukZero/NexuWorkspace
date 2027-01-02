// Hito 2 (parte pura): intención, proyecto activo y detección de aprendizaje. Deterministas, sin base ni red ni Electron.
// `node tools/test-personal-intelligence.js`
const path = require('path')
const assert = require('assert')
require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const base = path.join(__dirname, '..', 'src', 'main', 'features', 'personal', 'context', 'project')
const { classifyIntent } = require(path.join(base, 'intent.ts'))
const { resolveProject } = require(path.join(base, 'resolver.ts'))
const { detectCandidates, topicSimilarity } = require(path.join(base, 'learning.ts'))

const tests = []
const test = (name, fn) => tests.push([name, fn])
const I = (m) => classifyIntent(m)

// ── intención ──
test('I1. «tecnologías del proyecto» → estructural con estructura y documentación', () => {
  const r = I('¿Qué tecnologías utiliza este proyecto?')
  assert.strictEqual(r.intent, 'structural'); assert(r.sources.includes('structure')); assert(!r.ambiguous)
})
test('I2. «dónde está la autenticación» → símbolos, relaciones y documentación', () => {
  const r = I('¿Dónde está implementada la autenticación?')
  for (const s of ['symbols', 'relations']) assert(r.sources.includes(s), r.sources.join())
})
test('I3. «impacto de modificar este servicio» → relaciones (entrantes/salientes)', () => {
  const r = I('¿Qué impacto tendría modificar este servicio?')
  assert(['relations', 'combined'].includes(r.intent), r.intent); assert(r.sources.includes('relations'))
})
test('I4. «cómo decidimos» → decisiones/episodios, sin estructura', () => {
  const r = I('¿Cómo decidimos implementar esta funcionalidad?')
  assert(['decisions', 'episodic', 'combined'].includes(r.intent), r.intent); assert(r.sources.includes('decisions'))
})
test('I5. «qué debería mejorar de mi forma de trabajar» → personal: no se recupera nada del proyecto', () => {
  const r = I('¿Qué debería mejorar de mi forma de trabajar?')
  assert.strictEqual(r.intent, 'personal'); assert.deepStrictEqual(r.sources, [])
})
test('I6. sin señales → none, sin fuentes (el chat sigue normal)', () => {
  for (const m of ['hola', 'gracias', 'ok', '', '   ', 'cuéntame un chiste']) { const r = I(m); assert.strictEqual(r.intent, 'none', m); assert.deepStrictEqual(r.sources, []) }
})
test('I7. ambigua → alternativa segura (estructura+docs) marcada como ambigua; nunca lanza', () => {
  const r = I('explícame este proyecto')
  assert(r.ambiguous || r.intent !== 'none'); assert(r.sources.length >= 1)
  for (const m of ['\0', 'a'.repeat(100000), '¿?', '¡¡!!', '\n\n', '{}', 'null']) assert.doesNotThrow(() => I(m))
})
test('I8. determinista: mismo mensaje → mismo resultado', () => {
  const m = '¿Qué archivos se verían afectados si cambio el módulo de pagos?'
  assert.deepStrictEqual(I(m), I(m))
})
test('I9. documentación y combinaciones', () => {
  assert.strictEqual(I('¿Qué dice la documentación del README sobre la instalación?').intent, 'documentary')
  const c = I('¿Dónde se define el login y qué decidimos sobre él en el pasado?')
  assert(c.sources.length >= 2)
})

// ── proyecto activo ──
const R = (id, name, root) => ({ projectId: id, name, root })
const A = R(1, 'alfa', 'C:/w/alfa'), B = R(2, 'beta', 'C:/w/beta'), BX = R(3, 'beta-api', 'C:/w/beta/api')
const res = (o) => resolveProject({ repos: [A, B], message: '', ...o })
test('P1. prioridad 1: la selección explícita gana a conversación, cwd y mensaje', () => {
  const r = res({ explicitId: 2, convProjectIds: [1, 2], cwd: 'C:/w/alfa/src', message: 'mira alfa' })
  assert.strictEqual(r.by, 'explicit'); assert.strictEqual(r.projectId, 2)
})
test('P2. explícito no registrado/revocado → ningún proyecto y NO se cae a otro', () => {
  const r = res({ explicitId: 99, cwd: 'C:/w/alfa', message: 'alfa' })
  assert.strictEqual(r.projectId, null); assert.strictEqual(r.by, 'none')
})
test('P3. explícito fuera de los proyectos de la conversación → ninguno (no amplía permisos)', () => {
  assert.strictEqual(res({ explicitId: 2, convProjectIds: [1] }).projectId, null)
})
test('P4. prioridad 2: conversación con un solo proyecto', () => {
  const r = res({ convProjectIds: [1], message: 'habla de beta' }); assert.strictEqual(r.by, 'conversation'); assert.strictEqual(r.projectId, 1)
})
test('P5. conversación sin proyectos → ninguno', () => {
  assert.strictEqual(res({ convProjectIds: [], cwd: 'C:/w/alfa', message: 'alfa' }).projectId, null)
})
test('P6. conversación con varios: decide cwd o mensaje dentro del grupo; si no, ninguno', () => {
  assert.strictEqual(res({ convProjectIds: [1, 2], cwd: 'C:/w/beta/src' }).projectId, 2)
  assert.strictEqual(res({ convProjectIds: [1, 2], message: 'revisa alfa' }).projectId, 1)
  const n = res({ convProjectIds: [1, 2], message: 'hola' }); assert.strictEqual(n.projectId, null); assert(n.candidates.length === 2)
})
test('P7. prioridad 3: carpeta de trabajo; gana la raíz más profunda; empate → ninguno', () => {
  const r = resolveProject({ repos: [B, BX], cwd: 'C:\\w\\beta\\api\\src', message: '' }); assert.strictEqual(r.projectId, 3); assert.strictEqual(r.by, 'cwd')
  assert.strictEqual(resolveProject({ repos: [R(5, 'x', 'C:/w/x'), R(6, 'y', 'C:/w/x')], cwd: 'C:/w/x/a', message: '' }).projectId, null)
  assert.strictEqual(res({ cwd: 'C:/w/alfabeta' }).projectId, null, 'prefijo de texto no es contención de carpeta')
})
test('P8. prioridad 4: mención explícita por palabra completa; varias menciones → ninguno', () => {
  assert.strictEqual(res({ message: 'en el proyecto alfa falla algo' }).projectId, 1)
  assert.strictEqual(res({ message: 'alfa y beta' }).projectId, null)
  assert.strictEqual(res({ message: 'alfabeto' }).projectId, null, 'no es mención por subcadena')
})
test('P9. prioridad 5: sin evidencia → ninguno; nunca arbitrario', () => {
  const r = res({ message: 'hola' }); assert.strictEqual(r.projectId, null); assert.strictEqual(r.by, 'none'); assert(r.reason)
  assert.strictEqual(resolveProject({ repos: [], message: 'alfa' }).projectId, null)
})
test('P10. cambio de proyecto: el resultado sigue a la elección, no queda fijo', () => {
  assert.strictEqual(res({ explicitId: 1 }).projectId, 1); assert.strictEqual(res({ explicitId: 2 }).projectId, 2)
})

// ── aprendizaje: detección ──
const kinds = (m, p = true) => detectCandidates(m, p).map((c) => c.kind)
test('L1. corrección explícita del usuario → corrección estructural de proyecto', () => {
  const c = detectCandidates('No, en realidad el servicio de pagos está en src/billing, no en src/payments.', true)
  assert(c.length >= 1); assert(c.some((x) => x.kind === 'structural-correction' && x.scope === 'project' && x.origin === 'user'), JSON.stringify(c))
})
test('L2. decisión arquitectónica y convención', () => {
  assert(kinds('Hemos decidido usar PostgreSQL en lugar de MySQL para este proyecto.').includes('architectural-decision'))
  assert(kinds('En este proyecto siempre usamos camelCase para los nombres de los servicios.').includes('project-convention'))
})
test('L3. preferencia personal queda en ámbito personal; «en este proyecto» la vuelve convención', () => {
  const p = detectCandidates('Prefiero respuestas cortas y con ejemplos.', true)
  assert(p.some((x) => x.kind === 'personal-preference' && x.scope === 'personal'), JSON.stringify(p))
  assert(detectCandidates('Prefiero usar pnpm en este proyecto.', true).some((x) => x.kind === 'project-convention' && x.scope === 'project'))
})
test('L4. sin proyecto resuelto no hay candidatos de proyecto (no se asocia a uno al azar)', () => {
  assert(detectCandidates('Hemos decidido usar PostgreSQL para este proyecto.', false).every((c) => c.scope !== 'project'))
})
test('L5. no aprende de preguntas, código, comandos ni mensajes triviales', () => {
  for (const m of ['¿Hemos decidido usar PostgreSQL?', '/compact', 'hola', 'ok gracias', '```\nHemos decidido usar X\n```', '']) assert.strictEqual(detectCandidates(m, true).length, 0, m)
})
test('L6. un secreto en el mensaje invalida el candidato (nunca se vuelve memoria)', () => {
  const m = 'Hemos decidido usar esta clave sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 para el servicio.'
  assert.strictEqual(detectCandidates(m, true).length, 0)
  assert.strictEqual(detectCandidates('Siempre usamos password=hunter2hunter2 en este proyecto.', true).length, 0)
})
test('L7. máximo 3 candidatos por mensaje y texto acotado', () => {
  const m = Array.from({ length: 8 }, (_, i) => `Hemos decidido usar la tecnología número ${i} en este proyecto.`).join(' ')
  const c = detectCandidates(m, true); assert(c.length <= 3); for (const x of c) assert(x.text.length <= 280)
})
test('L8. la salida del modelo no se usa: la API solo recibe texto del usuario (inferencias nunca llegan como «user»)', () => {
  for (const c of detectCandidates('Quizá deberíamos usar Redis como caché en este proyecto.', true)) assert(c.kind === 'unconfirmed-proposal' || c.origin === 'user')
})
test('L9. similitud de tema para detectar contradicciones', () => {
  assert(topicSimilarity('usamos PostgreSQL como base de datos', 'usamos MySQL como base de datos') >= 0.4)
  assert(topicSimilarity('usamos PostgreSQL como base de datos', 'los tests viven en la carpeta tests') < 0.3)
})

;(async () => {
  let fail = 0
  for (const [name, fn] of tests) {
    try { await fn(); console.log('  ok  ' + name) } catch (e) { fail++; console.log('FAIL  ' + name + '\n      ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e)) }
  }
  console.log(`\n${tests.length - fail}/${tests.length} pruebas correctas`)
  process.exit(fail ? 1 : 0)
})()
