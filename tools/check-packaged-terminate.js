// S3.1: bajo el runtime empaquetado, un bucle síncrono infinito en un worker se termina de verdad y Main no se bloquea.
const { Worker } = require('node:worker_threads'); const path = require('node:path')
const w = new Worker(path.join(__dirname, 'fixtures', 'analysis-worker-fixture.js'), { env: {}, resourceLimits: { maxOldGenerationSizeMb: 64 } })
let gap = 0, last = Date.now(); const iv = setInterval(() => { const n = Date.now(); gap = Math.max(gap, n - last); last = n }, 10)
w.once('message', () => { w.postMessage({ t: 'run', job: 1, analyzer: 'tech', input: { rel: 'a', kind: 'manifest', content: 'SPIN', hash: 'h' } })
  setTimeout(async () => { const t0 = Date.now(); const c = await w.terminate(); clearInterval(iv); console.log('terminado en', Date.now() - t0, 'ms, exit', c, '| hueco máx.', gap, 'ms'); process.exit(gap < 250 ? 0 : 2) }, 300) })
setTimeout(() => { console.log('SIN LISTO'); process.exit(3) }, 8000)
