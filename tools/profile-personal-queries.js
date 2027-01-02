// Perfilado de las consultas de conocimiento (Hito 1, consolidación): tiempo total, parte SQLite y pausa del bucle de Main por canal.
// Datos sintéticos y bases temporales; no abre shutoki.db ni memoria.db. Uso: node tools/profile-personal-queries.js [--max-ms=N]
// Con --max-ms falla (rc 1) si alguna consulta supera ese tope (guardia de regresión del presupuesto de bloqueo).
const K = require('./pi-test-kit.js')
const maxArg = process.argv.find((a) => a.startsWith('--max-ms=')); const MAX = maxArg ? Number(maxArg.slice(9)) : 0
const RELS = 100000
const nArg = process.argv.find((a) => a.startsWith('--n=')); const SIZES = nArg ? nArg.slice(4).split(',').map(Number) : [1000, 10000, 50000]

async function scenario(N) {
  const t = await K.setup('prof' + N, { 'package.json': '{"name":"perf"}' }, { analyze: false })
  const ins = t.c.prepare("INSERT INTO pai_pi_files (project_id, rel_path, hash, size, mtime, kind, state, analysis_hash, analysis_version) VALUES (?, ?, 'h', 1, 1, 'code', 'indexed', 'h', 2)")
  const itm = t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, description, line, provenance, confidence, detected_at, origin, analyzer, analyzer_version, input_hash, item_key, valid, invalid_reason) VALUES (?, ?, ?, ?, '', 1, 'code', 1, 1, 'observed', 'symbols', 2, 'h', ?, 1, '')")
  const rel = t.c.prepare("INSERT INTO pai_pi_relations (project_id, file_id, kind, target, resolved, line, origin, analyzer, analyzer_version, input_hash, valid, invalid_reason, relation_key, status, target_key) VALUES (?, ?, 'imports', ?, ?, 1, 'derived', 'structure', 1, 'h', 1, '', ?, 'resolved', '')")
  t.c.exec('BEGIN')
  for (let i = 0; i < N; i++) ins.run(t.pid, `p/f${i}.ts`)
  const base = Number(t.c.prepare("SELECT MIN(id) m FROM pai_pi_files WHERE rel_path = 'p/f0.ts'").get().m)
  for (let i = 0; i < N; i++) for (let k = 0; k < 3; k++) itm.run(t.pid, base + i, k ? 'function' : 'class', `sym${i}_${k}`, `symbols|x|p/f${i}.ts|sym${i}_${k}`)
  const per = Math.max(1, Math.round(RELS / N))
  for (let i = 0; i < N; i++) for (let k = 1; k <= per; k++) {
    const j = k % 10 === 0 ? 0 : (i * 7 + k * 131) % N // el 10 % apunta al «hub» f0: dependientes masivos
    rel.run(t.pid, base + i, `./f${j}`, `p/f${j}.ts`, `structure|p${i}|${k}`)
  }
  t.c.exec('COMMIT')
  return t
}

// Parte SQLite: se envuelven .all/.get de las sentencias preparadas.
const probe = Object.getPrototypeOf(new (require('node:sqlite').DatabaseSync)(':memory:').prepare('SELECT 1'))
let sqlMs = 0
for (const m of ['all', 'get']) { const o = probe[m]; probe[m] = function (...a) { const s = process.hrtime.bigint(); try { return o.apply(this, a) } finally { sqlMs += Number(process.hrtime.bigint() - s) / 1e6 } } }

;(async () => {
  let worst = 0; const lines = []
  for (const N of SIZES) {
    const t0 = Date.now(); const t = await scenario(N); console.log(`[datos ${N} archivos listos en ${Date.now() - t0} ms]`)
    const symKey = t.svc.piSymbols(t.pid, { name: 'sym5_0' }).items[0]?.key
    const cases = [
      ['files (pág. 50)', () => t.svc.piFiles(t.pid, { limit: 50 })],
      ['files (prefijo, 200)', () => t.svc.piFiles(t.pid, { pathPrefix: 'p/f1', limit: 200 })],
      ['symbols (nombre)', () => t.svc.piSymbols(t.pid, { name: 'sym5' })],
      ['item', () => t.svc.piItem(t.pid, symKey)],
      ['relations out', () => t.svc.piRelations(t.pid, { file: 'p/f5.ts' })],
      ['relations in (hub)', () => t.svc.piRelations(t.pid, { file: 'p/f0.ts', direction: 'in', limit: 200 })],
      ['graph imports d2/200', () => t.svc.piGraph(t.pid, { file: 'p/f1.ts', depth: 2, limit: 200 })],
      ['graph imports d8/500', () => t.svc.piGraph(t.pid, { file: 'p/f1.ts', depth: 8, limit: 500 })],
      ['graph importedBy hub d4/500', () => t.svc.piGraph(t.pid, { file: 'p/f0.ts', direction: 'importedBy', depth: 4, limit: 500 })]
    ]
    for (const [name, f] of cases) {
      const ts = []; let sqlT = 0; f() // calentamiento
      for (let r = 0; r < 7; r++) { sqlMs = 0; const s = process.hrtime.bigint(); f(); ts.push(Number(process.hrtime.bigint() - s) / 1e6); sqlT += sqlMs }
      ts.sort((a, b) => a - b); const med = ts[3], max = ts[6]; worst = Math.max(worst, max)
      const ln = `${String(N).padStart(6)} | ${name.padEnd(28)} | mediana ${med.toFixed(1).padStart(7)} ms | máx ${max.toFixed(1).padStart(7)} ms | SQLite ${(sqlT / 7).toFixed(1).padStart(7)} ms`; lines.push(ln); console.log(ln)
    }
    t.c.close?.()
  }
  console.log('archivos | consulta                     | tiempo (= bloqueo del bucle de Main, las llamadas son síncronas)')
  console.log(`peor caso medido: ${worst.toFixed(1)} ms`)
  process.exit(MAX && worst > MAX ? 1 : 0)
})()
