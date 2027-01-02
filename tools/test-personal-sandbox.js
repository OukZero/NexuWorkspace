// Hito 12: las comprobaciones de un plan se ejecutan en un AppContainer REAL de Windows (no simulado).
// Proyectos ficticios en carpetas temporales; no abre ninguna base. `node tools/test-personal-sandbox.js`
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')

require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const root = path.join(__dirname, '..')
const S = require(path.join(root, 'src/main/features/personal/plans/sandbox.ts'))
const box = S.appContainerSandbox(path.join(root, 'resources', 'sandbox'))

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-box-'))
let seq = 0
const project = (files) => {
  const d = path.join(out, `p${++seq}`)
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true })
    fs.writeFileSync(path.join(d, rel), text)
  }
  return d
}
const pkg = (script, extra = {}) => JSON.stringify({ name: 'demo', scripts: { test: script }, ...extra })
const defs = [{ id: 'test', label: 'Pruebas', command: 'npm test', needsModules: true }]
const check = async (work, o = {}) => (await box.run({ work, original: o.original ?? work, defs, excludedRel: o.excludedRel ?? [], timeoutMs: o.timeoutMs ?? 60_000 }))[0]
const node = (code, extra = {}) => project({ 'package.json': pkg('node t.js'), 't.js': code, ...extra })
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('nexu-check-'))

const results = []
const test = (name, fn) => results.push([name, fn])
const before = leftovers()

test('S1. una comprobación correcta pasa y una que falla falla, con su salida', async () => {
  const ok = await check(node("console.log('todo bien')"))
  assert.strictEqual(ok.ok, true, ok.output); assert(/todo bien/.test(ok.output))
  const bad = await check(node("console.error('roto en t.js'); process.exit(3)"))
  assert.strictEqual(bad.ok, false, bad.output); assert(/roto en t\.js/.test(bad.output))
})
test('S2. no lee ni escribe fuera: perfil del usuario, otro proyecto y la raíz del equipo', async () => {
  const secret = path.join(os.homedir(), `nexu-canary-${process.pid}.txt`)
  const target = path.join(os.homedir(), `nexu-canary-w-${process.pid}.txt`)
  const other = project({ 'privado.txt': 'OTRO-PROYECTO' })
  fs.writeFileSync(secret, 'SECRETO-DEL-PERFIL')
  try {
    const r = await check(node(`const fs=require('fs')
for (const f of ${JSON.stringify([secret, path.join(other, 'privado.txt')])}) { try { console.log(fs.readFileSync(f,'utf8')) } catch (e) { console.log('lectura', e.code) } }
try { fs.readdirSync(${JSON.stringify(os.homedir())}); console.log('LISTA-HOME') } catch (e) { console.log('lista', e.code) }
try { fs.writeFileSync(${JSON.stringify(target)}, 'x'); console.log('ESCRIBIO') } catch (e) { console.log('escritura', e.code) }`))
    assert.strictEqual(r.ok, true, r.output)
    assert(!/SECRETO-DEL-PERFIL|OTRO-PROYECTO|LISTA-HOME|ESCRIBIO/.test(r.output), r.output)
    assert.strictEqual((r.output.match(/lectura EPERM/g) || []).length, 2, r.output)
    assert(!fs.existsSync(target))
  } finally {
    fs.rmSync(secret, { force: true }); fs.rmSync(target, { force: true })
  }
})
test('S3. sin red (ni internet ni local) y sin variables del equipo', async () => {
  process.env.NEXU_TOKEN_DE_PRUEBA = 'tok-secreto-123'
  const server = require('net').createServer((s) => s.end()).listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  try {
    const r = await check(node(`const net=require('net')
console.log('env', Object.keys(process.env).sort().join(','), process.env.NEXU_TOKEN_DE_PRUEBA || 'sin-token')
const go=(h,p)=>new Promise((ok)=>{const s=net.connect(p,h,()=>{console.log('CONECTO',h);ok()});s.on('error',(e)=>{console.log('red',h,e.code);ok()});s.setTimeout(3000,()=>{console.log('red',h,'timeout');s.destroy();ok()})})
go('1.1.1.1',443).then(()=>go('127.0.0.1',${server.address().port})).then(()=>process.exit(0))`))
    assert.strictEqual(r.ok, true, r.output)
    assert(!/CONECTO|tok-secreto/.test(r.output), r.output)
    assert(/red 1\.1\.1\.1 EACCES/.test(r.output), r.output)
    assert(!/USERNAME|HOMEPATH|SSH_|ANTHROPIC|GITHUB|APPDATA=.*Roaming/.test(r.output), r.output)
  } finally {
    server.close(); delete process.env.NEXU_TOKEN_DE_PRUEBA
  }
})
test('S4. límite de tiempo, y ningún proceso sobrevive', async () => {
  const t0 = Date.now()
  const r = await check(node(`const cp=require('child_process'); cp.spawn(process.execPath,['-e','setTimeout(()=>{},120000)'],{stdio:'inherit'}); console.log('arrancado'); setTimeout(()=>{},120000)`), { timeoutMs: 6000 })
  assert.strictEqual(r.ok, false); assert(/Superó el tiempo/.test(r.output), r.output)
  assert(Date.now() - t0 < 60_000)
  const alive = require('child_process').execFileSync('powershell', ['-NoProfile', '-Command', "@(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.ExecutablePath -like '*nexu-check-*' }).Count"], { encoding: 'utf8' }).trim()
  assert.strictEqual(alive, '0')
})
test('S5. límite de memoria y de procesos', async () => {
  const mem = await check(node('const a=[]; for(;;) a.push(Buffer.alloc(128*1024*1024,1))'))
  assert.strictEqual(mem.ok, false, mem.output)
  const many = await check(node(`const cp=require('child_process'); let n=0
try { for (let i=0;i<200;i++) { const c=cp.spawn(process.execPath,['-e','setTimeout(()=>{},3000)'],{stdio:'ignore'}); c.on('error',()=>{}); if (c.pid) n++ } } catch (e) {}
console.log('procesos', n); process.exit(0)`))
  const n = Number((/procesos (\d+)/.exec(many.output) || [])[1] || 0)
  assert(n < 60, many.output)
})
test('S6. un proceso hijo con tuberías no se cuelga: queda «sin comprobar», nunca «superada»', async () => {
  const r = await check(node("try { require('child_process').execSync('echo x') } catch (e) {} console.log('fin')"))
  assert.strictEqual(r.ok, null, r.output); assert(/tuberías/.test(r.output))
})
test('S11. un script que pide npm, git u otra herramienta ausente queda «sin comprobar», no «fallado»', async () => {
  for (const script of ['npm run otra', 'git status', 'herramienta-que-no-existe --x']) {
    const r = await check(project({ 'package.json': pkg(script) }))
    assert.strictEqual(r.ok, null, script + ' ' + r.output); assert(/herramienta que el aislamiento no tiene/.test(r.output), r.output)
  }
})
test('S7. la copia no lleva secretos, ni .git, ni carpetas excluidas, y lo que escriba no vuelve', async () => {
  const d = node(`const fs=require('fs'); console.log(fs.readdirSync('.').sort().join(' '), fs.existsSync('priv/k.txt') ? 'CON-EXCLUIDA' : ''); fs.writeFileSync('nuevo.txt','x')`, { '.env': 'A=1', 'id_rsa': 'k', '.git/config': 'x', 'priv/k.txt': 'x' })
  const r = await check(d, { excludedRel: ['priv'] })
  assert.strictEqual(r.ok, true, r.output)
  assert(!/\.env|id_rsa|\.git|CON-EXCLUIDA/.test(r.output), r.output)
  assert(!fs.existsSync(path.join(d, 'nuevo.txt')), 'el aislamiento no escribe en la copia del plan')
})
test('S8. dependencias: usa las instaladas; si el plan las cambia o faltan, no instala ni ejecuta', async () => {
  const dep = { dependencies: { saludo: '1.0.0' } }
  const base = { 'package.json': pkg('node t.js', dep), 't.js': "console.log(require('saludo'))" }
  const installed = project({ ...base, 'node_modules/saludo/index.js': "module.exports='desde-node_modules'" })
  const work = project(base)
  const r = await check(work, { original: installed })
  assert.strictEqual(r.ok, true, r.output); assert(/desde-node_modules/.test(r.output))
  const changed = project({ ...base, 'package.json': pkg('node t.js', { dependencies: { saludo: '2.0.0' } }) })
  const c = await check(changed, { original: installed })
  assert.strictEqual(c.ok, null); assert(/no instala/.test(c.output), c.output)
  const none = await check(work, { original: project(base) })
  assert.strictEqual(none.ok, null); assert(/no las instala/.test(none.output), none.output)
})
test('S9. sin aislamiento no se ejecuta nada en el equipo', async () => {
  const marker = path.join(out, 'marca.txt')
  const d = node(`require('fs').writeFileSync(${JSON.stringify(marker)},'x')`)
  const input = { work: d, original: d, defs, excludedRel: [], timeoutMs: 10_000 }
  for (const runner of [S.noSandbox(), S.appContainerSandbox(path.join(out, 'no-existe'))]) {
    const [r] = await runner.run(input)
    assert.strictEqual(r.ok, null); assert(/No se ejecutó/.test(r.output))
  }
  const path0 = process.env.PATH
  process.env.PATH = ''
  try { assert.strictEqual((await box.run(input))[0].ok, null) } finally { process.env.PATH = path0 }
  // un lanzador que falla tampoco degrada a ejecución directa
  const broken = path.join(out, 'roto')
  fs.mkdirSync(broken)
  fs.writeFileSync(path.join(broken, 'appcontainer.ps1'), 'exit 1')
  const [r] = await S.appContainerSandbox(broken).run(input)
  assert.strictEqual(r.ok, null); assert(/falló el aislamiento/.test(r.output), r.output)
  assert(!fs.existsSync(marker))
})
test('S10. no quedan entornos temporales ni contenedores', async () => {
  assert.deepStrictEqual(leftovers().filter((n) => !before.includes(n)), [])
  const profiles = require('child_process').execFileSync('powershell', ['-NoProfile', '-Command', "@(Get-ChildItem \"$env:LOCALAPPDATA\\Packages\" -Filter 'nexu.check.*' -ErrorAction SilentlyContinue).Count"], { encoding: 'utf8' }).trim()
  assert.strictEqual(profiles, '0')
})

;(async () => {
  let failed = 0
  for (const [name, fn] of results) {
    const t0 = Date.now()
    try { await fn(); console.log('ok  ', name, `(${Date.now() - t0} ms)`) } catch (e) { failed++; console.log('FAIL', name, '\n', String(e.stack).slice(0, 1500)) }
  }
  console.log(`\n${results.length - failed}/${results.length} pruebas correctas (aislamiento REAL de Windows)`)
  fs.rmSync(out, { recursive: true, force: true })
  process.exit(failed ? 1 : 0)
})()
