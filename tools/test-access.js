// Control de acceso: cliente de Supabase y Edge Function de actualizaciones, contra servidores SIMULADOS.
// `node tools/test-access.js`
const assert = require('assert')
const path = require('path')
const root = path.join(__dirname, '..')
const { supabaseAuth, NO_ACCESS } = require(path.join(root, 'src/main/authSupabase.ts'))

const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const tests = []
const test = (name, fn) => tests.push([name, fn])

const auth = (route) => supabaseAuth({ url: 'https://x.test', key: 'anon' }, async (u, i) => route(new URL(u), i))

test('A1. sin fila, desactivada o caducada no hay acceso; activa sí', async () => {
  for (const rows of [[], [{ active: false, expires_at: null }], [{ active: true, expires_at: '2000-01-01T00:00:00Z' }]]) {
    await assert.rejects(auth(() => json(rows)).requireAccess('t'), (e) => e.message === NO_ACCESS && e.rejected && e.revoked)
  }
  await auth(() => json([{ active: true, expires_at: null }])).requireAccess('t')
})
test('A2. un «no» del servidor se distingue de un fallo de red o del servicio', async () => {
  await assert.rejects(auth(() => json({ error_description: 'Invalid login credentials' }, 400)).signIn('a@b.c', 'x'), (e) => e.rejected && /incorrectos/.test(e.message))
  for (const status of [429, 500, 503]) await assert.rejects(auth(() => json({}, status)).refresh('r', 'a'), (e) => !e.rejected)
  await assert.rejects(auth(() => { throw new Error('ECONNREFUSED') }).refresh('r', 'a'), (e) => !e.rejected)
})
test('A3. cada renovación devuelve el refresh token nuevo', async () => {
  const s = await auth(() => json({ access_token: 'a2', refresh_token: 'r2', expires_in: 3600, user: { email: 'a@b.c' } })).refresh('r1', 'x')
  assert.deepStrictEqual([s.accessToken, s.refreshToken, s.email], ['a2', 'r2', 'a@b.c'])
})

// ---- Edge Function ----
let handle
const env = { supabaseUrl: 'https://x.test', anonKey: 'anon', githubToken: 'ghp_SECRETO', repo: 'o/r' }
const asset = (name) => ({ name, url: `https://api.github.com/assets/${name}` })
function world({ access = [{ active: true, expires_at: null }], session = true } = {}) {
  const seen = []
  const fetchFn = async (url, init = {}) => {
    seen.push({ url: String(url), auth: init.headers?.authorization })
    const u = String(url)
    if (u.startsWith('https://x.test/rest/')) return session ? json(access) : json({}, 401)
    if (u.endsWith('/releases/latest')) return json({ assets: [asset('latest.yml'), asset('App-Setup-1.1.0.exe'), asset('notas.txt')] })
    if (u.startsWith('https://api.github.com/assets/')) return new Response(null, { status: 302, headers: { location: `https://firmado.test/${u.split('/').pop()}` } })
    return new Response('version: 1.1.0\n')
  }
  const get = (name, headers = { authorization: 'Bearer user-token' }) => handle(new Request(`https://x.test/functions/v1/updates/${name}`, { headers }), env, fetchFn)
  return { get, seen }
}
test('F1. sin sesión, con sesión no válida o sin autorización no se toca GitHub', async () => {
  for (const [opts, headers, status] of [[{}, {}, 401], [{ session: false }, undefined, 401], [{ access: [] }, undefined, 403], [{ access: [{ active: false, expires_at: null }] }, undefined, 403], [{ access: [{ active: true, expires_at: '2000-01-01' }] }, undefined, 403]]) {
    const w = world(opts)
    assert.strictEqual((await w.get('latest.yml', headers)).status, status)
    assert(!w.seen.some((s) => s.url.includes('github')))
  }
})
test('F2. autorizado: la versión se entrega y el instalador va por enlace firmado, sin el token', async () => {
  const w = world()
  const yml = await w.get('latest.yml')
  assert.strictEqual(yml.status, 200); assert.strictEqual(await yml.text(), 'version: 1.1.0\n')
  const exe = await w.get('App-Setup-1.1.0.exe')
  assert.strictEqual(exe.status, 302); assert.strictEqual(exe.headers.get('location'), 'https://firmado.test/App-Setup-1.1.0.exe')
  assert(!JSON.stringify([...exe.headers]).includes('SECRETO'))
  // el token de GitHub solo va a GitHub, y el del usuario solo a Supabase
  for (const s of w.seen) assert.strictEqual(!!s.auth?.includes('SECRETO'), s.url.startsWith('https://api.github.com'), s.url)
  for (const s of w.seen) if (s.auth?.includes('user-token')) assert(s.url.startsWith('https://x.test/'))
})
test('F3. solo se sirve lo que pide el actualizador', async () => {
  for (const name of ['notas.txt', 'source.zip', '..%2F..%2Fx.exe', 'otro.exe']) assert.strictEqual((await world().get(name)).status, 404, name)
})

;(async () => {
  ;({ handle } = await import(require('url').pathToFileURL(path.join(root, 'supabase/functions/updates/index.ts')).href))
  let failed = 0
  for (const [name, fn] of tests) {
    try { await fn(); console.log('ok  ', name) } catch (e) { failed++; console.log('FAIL', name, '\n', e.stack) }
  }
  console.log(`\n${tests.length - failed}/${tests.length} (servidores SIMULADOS)`)
  process.exit(failed ? 1 : 0)
})()
