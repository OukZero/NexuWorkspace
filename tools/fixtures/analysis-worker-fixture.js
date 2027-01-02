// Worker de PRUEBA (S3.1): sigue el protocolo de `worker-protocol.ts` y actúa según el prefijo del contenido. Solo lo usan los tests;
// el código de producción fija su propia ruta de worker y nunca acepta esta. Sin fs, sin red, sin datos reales.
const { parentPort } = require('node:worker_threads')
const ok = (extra = {}) => ({ status: 'ok', items: [{ origin: 'observed', type: 'name', name: 'demo', provenance: 'code' }], relations: [{ kind: 'imports', target: './x', line: 1 }], warnings: [], truncated: false, ...extra })
parentPort.on('message', (m) => {
  if (!m || m.t !== 'run') return
  const c = m.input.content
  const send = (result) => parentPort.postMessage({ t: 'result', job: m.job, result })
  if (c.startsWith('SLEEP')) return void setTimeout(() => send(ok()), 60_000)
  if (c.startsWith('SPIN')) { for (;;) { /* bucle síncrono: solo terminate() lo corta */ } }
  if (c.startsWith('CRASH')) process.exit(3)
  if (c.startsWith('MEM')) { const a = []; for (;;) a.push(new Array(1e6).fill(1)) }
  if (c.startsWith('THROW')) return void parentPort.postMessage({ t: 'fail', job: m.job, code: 'analyzer-error' })
  if (c.startsWith('BAD')) return send('basura')
  if (c.startsWith('UNSUP')) return send({ status: 'unsupported', items: [], relations: [], warnings: [], truncated: false })
  if (c.startsWith('UNPARSE')) return send({ status: 'unparseable', items: [], relations: [], warnings: [], truncated: false })
  if (c.startsWith('PARTIAL')) return send(ok({ status: 'partial', items: [{ origin: 'observed', type: 'name', name: 'p1', provenance: 'code' }, { nope: true }] }))
  if (c.startsWith('MANY')) return send(ok({ items: Array.from({ length: 5 }, (_, i) => ({ origin: 'observed', type: 'name', name: 'n' + i, provenance: 'code' })), relations: [] }))
  if (c.startsWith('SAME')) return send(ok({ items: [{ origin: 'observed', type: 'function', name: 'f', provenance: 'code', line: 1 }, { origin: 'observed', type: 'function', name: 'f', provenance: 'code', line: 9 }], relations: [] }))
  if (c.startsWith('REL')) return send(ok({ relations: [{ kind: 'imports', target: './a' }, { kind: 'documents', target: './b' }, { kind: 'exports', target: 'x'.repeat(400) }] }))
  send(ok())
})
parentPort.postMessage({ t: 'ready' })
