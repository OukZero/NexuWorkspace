const { app, BrowserWindow } = require('electron')
const fs = require('fs'), path = require('path')
app.commandLine.appendSwitch('force-device-scale-factor','3'); app.whenReady().then(async () => {
  const w = new BrowserWindow({ width: 1100, height: 800, show: false })
  await w.loadFile(path.join(__dirname, 'out.html'))
  await new Promise(r => setTimeout(r, 600))
  const [cx, cy] = JSON.parse(process.argv[process.argv.length-1]); const cell = 1000 / 34
  const img = await w.webContents.capturePage({ x: Math.max(0,Math.round((cx-1.5)*cell-37)), y: Math.max(0,Math.round((cy-2.2)*cell-73)), width: Math.round(4*cell), height: Math.round(3.6*cell) })
  fs.writeFileSync(path.join(__dirname, 'out2.png'), img.toPNG()); app.quit()
})
