// Se precarga DENTRO del aislamiento. Un AppContainer no permite las tuberías de Node: un proceso hijo con salida
// capturada se quedaría colgado, así que se falla al momento con una marca que Nexu reconoce como «no se pudo comprobar».
'use strict'
const cp = require('node:child_process')
const bad = (stdio) => {
  if (stdio === 'inherit' || stdio === 'ignore') return false
  if (!Array.isArray(stdio)) return true
  return [0, 1, 2].some((i) => stdio[i] === undefined || stdio[i] === null || stdio[i] === 'pipe' || stdio[i] === 'overlapped') || stdio.includes('ipc')
}
const fail = () => {
  process.stderr.write('NEXU_SANDBOX_PIPE: la comprobación necesita procesos con tuberías, que el aislamiento no permite.\n')
  throw Object.assign(new Error('NEXU_SANDBOX_PIPE'), { code: 'EPERM' })
}
const spawn = cp.ChildProcess.prototype.spawn
cp.ChildProcess.prototype.spawn = function (o) {
  if (bad(o.stdio === undefined ? 'pipe' : o.stdio)) fail()
  return spawn.call(this, o)
}
for (const name of ['spawnSync', 'execFileSync', 'execSync']) {
  const real = cp[name]
  cp[name] = function (...args) {
    const o = args.find((a) => a && typeof a === 'object' && !Array.isArray(a))
    if (bad(o?.stdio ?? 'pipe')) fail()
    return real.apply(this, args)
  }
}
require('node:module').syncBuiltinESMExports()
