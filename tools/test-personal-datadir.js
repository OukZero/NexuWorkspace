// Hito 10: barrera de la carpeta de datos. Solo rutas temporales: `node tools/test-personal-datadir.js`
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')

const D = require(path.join(__dirname, '..', 'src', 'main', 'datadir.ts'))
const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-datadir-'))
const real = path.join(appData, 'mis-tareas')
const dev = path.join(appData, 'mis-tareas-dev')
const other = path.join(appData, 'otra')
fs.mkdirSync(real)
const run = (o) => D.resolveDataDir({ appData, packaged: false, devServer: false, realFlag: false, ...o })

let failed = 0
let total = 0
const test = (name, fn) => {
  total++
  try { fn() } catch (e) { failed++; console.log('FALLO', name, e.message) }
}

test('el servidor de desarrollo usa la carpeta aparte, aunque pida los reales', () => {
  assert.deepStrictEqual(run({ devServer: true }), { dir: dev, real: false })
  assert.deepStrictEqual(run({ devServer: true, realFlag: true }), { dir: dev, real: false })
})
test('el servidor de desarrollo rechaza SHUTOKI_DATA_DIR hacia los datos reales', () => {
  for (const envDir of [real, real.toUpperCase(), real + path.sep, path.join(real, 'sub'), appData, path.join(dev, '..', 'mis-tareas')]) {
    if (process.platform !== 'win32' && envDir === real.toUpperCase()) continue
    assert(run({ devServer: true, envDir }).error, envDir)
    assert(run({ devServer: true, envDir, realFlag: true }).error, envDir)
  }
})
test('una unión que apunta a los datos reales también se rechaza', () => {
  const link = path.join(appData, 'atajo')
  fs.symlinkSync(real, link, 'junction')
  assert(run({ devServer: true, envDir: link }).error)
  assert(run({ envDir: path.join(link, 'x') }).error)
})
test('sin empaquetar y sin la marca, nunca los reales', () => {
  assert.deepStrictEqual(run({}), { dir: dev, real: false })
  assert(run({ envDir: real }).error)
})
test('el lanzador con la marca abre los reales', () => {
  assert.deepStrictEqual(run({ realFlag: true }), { dir: real, real: true })
  assert.deepStrictEqual(run({ realFlag: true, envDir: real }), { dir: real, real: true })
})
test('las pruebas con carpeta temporal siguen igual', () => {
  assert.deepStrictEqual(run({ envDir: other }), { dir: other, real: false })
  assert.deepStrictEqual(run({ envDir: other, devServer: true }), { dir: other, real: false })
})
test('la app empaquetada conserva su comportamiento', () => {
  assert.deepStrictEqual(run({ packaged: true }), { dir: real, real: true })
  assert.deepStrictEqual(run({ packaged: true, envDir: other }), { dir: other, real: false })
})
test('los lanzadores de uso pasan la marca y el de desarrollo no', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8')
  assert(read('launch.ps1').includes(D.REAL_DATA_FLAG))
  assert(read('launch-main.ps1').includes(D.REAL_DATA_FLAG))
  assert(!read('launch-live.ps1').includes(D.REAL_DATA_FLAG))
  assert(!fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8').includes(D.REAL_DATA_FLAG))
})

fs.rmSync(appData, { recursive: true, force: true })
console.log(`${total - failed}/${total} pruebas superadas`)
process.exit(failed ? 1 : 0)
