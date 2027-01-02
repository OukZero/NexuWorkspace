// Carga, desde dentro del paquete, todo lo que el proceso principal importa (detecta exclusiones de más).
// Uso: ELECTRON_RUN_AS_NODE=1 "<win-unpacked>/Nexu Workspace.exe" tools/check-packaged-deps.js <win-unpacked>
const path = require('path')
const { createRequire } = require('module')
const { externals } = require('./package-deps')

const asar = path.join(path.resolve(process.argv[2]), 'resources', 'app.asar')
const load = createRequire(path.join(asar, 'out', 'main', 'index.js'))
const fs = require('fs')
let bad = 0
;(async () => {
  for (const name of externals()) {
    try {
      // electron-updater solo puede inicializarse dentro de la app: basta con que resuelva
      name === 'electron-updater' ? load.resolve(name) : load(name)
      console.log('OK   ', name)
    } catch (e) {
      bad++
      console.log('FALLA', name, e.message.split('\n')[0])
    }
  }
  try {
    const ff = load('ffmpeg-static').replace('app.asar', 'app.asar.unpacked')
    if (!fs.existsSync(ff)) throw new Error('falta ffmpeg.exe')
    const wb = new (load('exceljs').Workbook)()
    wb.addWorksheet('x').addRow([1])
    await wb.xlsx.writeBuffer()
    const pty = load('node-pty')
    await new Promise((resolve, reject) => {
      const p = pty.spawn('cmd.exe', ['/c', 'echo NEXU'], {})
      let out = ''
      p.onData((d) => (out += d))
      p.onExit(() => (out.includes('NEXU') ? resolve() : reject(new Error('la terminal no respondió'))))
    })
    console.log('OK    ffmpeg, Excel y terminal funcionan')
  } catch (e) {
    bad++
    console.log('FALLA uso:', e.message)
  }
  process.exit(bad ? 1 : 0)
})()
