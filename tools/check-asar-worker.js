// Comprobación S3.1–S3.3: el worker compilado carga desde el ASAR del exe empaquetado, ejecuta los analizadores `tech`,
// `docs` y `symbols` reales (incluidas las dependencias externalizadas smol-toml, @lezer/markdown y @babel/parser), no bloquea el bucle y se termina limpiamente.
// Uso: ELECTRON_RUN_AS_NODE=1 "release/win-unpacked/Umbra Workspace.exe" tools/check-asar-worker.js release/win-unpacked
const { Worker } = require('node:worker_threads')
const path = require('node:path')
const file = path.join(path.resolve(process.argv[2]), 'resources', 'app.asar', 'out', 'main', 'analysis-worker.js')
console.log('electron', process.versions.electron, '| ruta dentro de asar:', file.includes('app.asar'))
const w = new Worker(file, { env: {}, argv: [], execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 32 } })
const t0 = Date.now(); let gap = 0, last = Date.now()
const iv = setInterval(() => { const n = Date.now(); gap = Math.max(gap, n - last); last = n }, 10)
const jobs = [
  { rel: 'package.json', kind: 'manifest', content: '{"name":"x","dependencies":{"react":"^19"},"devDependencies":{"typescript":"5"},"scripts":{"build":"tsc"}}' },
  { rel: 'pyproject.toml', kind: 'manifest', content: '[project]\nname="p"\ndependencies=["requests>=2"]\n' }, // ejercita smol-toml
  { rel: 'package.json', kind: 'manifest', content: '{"dependencies": {' }, // JSON inválido
  { rel: 'go.mod', kind: 'manifest', content: 'module x' }, // sin soporte
  { analyzer: 'docs', rel: 'README.md', kind: 'doc', content: '---\ntitle: t\n---\n# Guía\n\nTexto [x](./a.md) y `src/b.ts`.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nlet a = 1\n```\n' }, // ejercita @lezer/markdown
  { analyzer: 'docs', rel: 'guia.rst', kind: 'doc', content: 'Título\n======' }, // sin soporte
  { analyzer: 'docs', rel: 'x.md', kind: 'doc', content: 'a\u0000b' }, // binario
  { analyzer: 'docs', rel: 'p.md', kind: 'doc', content: '# P\n\n```js\nsin cierre\n' }, // parcial
  { analyzer: 'symbols', rel: 'src/a.ts', kind: 'code', content: 'import a from "a"\nexport function f(x: number): string { return "" }\nexport class K<T> extends B { m(): void {} }\nexport interface I { y: number }\n' }, // ejercita @babel/parser (TS)
  { analyzer: 'symbols', rel: 'src/b.tsx', kind: 'code', content: 'export const B = () => <b/>\n' }, // TSX
  { analyzer: 'symbols', rel: 'src/c.cjs', kind: 'code', content: 'const x = require("x")\nmodule.exports = { x }\n' }, // CommonJS
  { analyzer: 'symbols', rel: 'src/d.js', kind: 'code', content: 'function (' }, // sintaxis irrecuperable
  { analyzer: 'symbols', rel: 'x.py', kind: 'code', content: 'x = 1\n' } // sin soporte
]
const res = []; let n = 0; let errored = false; let exits = 0
w.on('exit', () => { exits++ })
const next = () => w.postMessage({ t: 'run', job: n + 1, analyzer: jobs[n].analyzer || 'tech', input: { rel: jobs[n].rel, kind: jobs[n].kind, content: jobs[n].content, hash: 'h' + n } })
w.on('error', (e) => { errored = true; console.log('ERROR', e.code || e.message); process.exit(1) })
w.on('message', async (m) => {
  if (m.t === 'ready') return next()
  const r = m.result || m
  const items = r.items ? r.items.length : 0
  console.log(jobs[n].rel, '→', m.t, r.status || m.code, 'items:', items)
  res.push({ t: m.t, status: r.status || m.code, items }); n++
  if (n < jobs.length) return next()
  const code = await w.terminate(); clearInterval(iv)
  // terminate() resuelve SIEMPRE con 1 en Node cuando detiene un hilo en marcha (no es un fallo del worker): lo que importa es que no hubo 'error' y que el 'exit' llegó una sola vez.
  await new Promise((r) => setTimeout(r, 50))
  console.log('terminate() =', code, '(1 = hilo detenido por terminate, esperado) | evento error:', errored, '| exit emitido:', exits, '| ms', Date.now() - t0, '| hueco máx. del bucle', gap)
  const ok = !errored && exits === 1 && res[0].status === 'ok' && res[0].items >= 4 && res[1].status === 'ok' && res[1].items >= 2 && res[2].status === 'unparseable' && res[3].status === 'unsupported'
    && res[4].status === 'ok' && res[4].items >= 7 && res[5].status === 'unsupported' && res[6].status === 'unparseable' && res[7].status === 'partial' && res[7].items >= 2
    && res[8].status === 'ok' && res[8].items >= 6 && res[9].status === 'ok' && res[9].items >= 2 && res[10].status === 'ok' && res[10].items >= 2
    && res[11].status === 'unparseable' && res[12].status === 'unsupported'
  console.log(ok ? 'ASAR TECH+DOCS+SYMBOLS OK' : 'ASAR TECH+DOCS+SYMBOLS FALLA', JSON.stringify(res))
  process.exit(ok ? 0 : 2)
})
setTimeout(() => { console.log('SIN RESPUESTA'); process.exit(3) }, 8000)
