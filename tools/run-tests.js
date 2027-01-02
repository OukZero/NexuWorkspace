// Todas las pruebas de `tools/test-*.js`, una tras otra. `test-app.js` no es una prueba (abre la app para probar a mano).
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const files = fs.readdirSync(__dirname).filter((f) => /^test-.*\.js$/.test(f) && f !== 'test-app.js').sort()
const failed = []
for (const f of files) {
  const t0 = Date.now()
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: 'utf8', timeout: 10 * 60_000, maxBuffer: 1 << 25 })
  const ok = r.status === 0
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${f} (${Math.round((Date.now() - t0) / 1000)} s)`)
  if (!ok) {
    failed.push(f)
    console.log(`${r.stdout}\n${r.stderr}`.slice(-4000))
  }
}
console.log(`\n${files.length - failed.length}/${files.length} archivos de pruebas correctos`)
process.exit(failed.length ? 1 : 0)
