// Medición del observador de actividad (F3.0-C) con bases temporales y tareas sintéticas. No toca datos reales:
// `node tools/perf-personal-activity.js`. Separa comparación (siempre, O(N)) y escritura en memoria.db (solo si hay cambios).
const fs = require('fs')
const os = require('os')
const path = require('path')
const { DatabaseSync } = require('node:sqlite')
require('node:module').registerHooks({
  resolve(spec, ctx, next) { try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e } }
})
const root = path.join(__dirname, '..', 'src', 'main', 'features', 'personal')
const { MIGRATIONS, migrate } = require(path.join(root, 'schema.ts'))
const { createTaskObserver } = require(path.join(root, 'activity/observer.ts'))

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pai-perf-'))
const c = new DatabaseSync(path.join(out, 'memoria.db'))
c.exec('PRAGMA journal_mode = WAL')
c.exec('CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL); CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);')
migrate(c, MIGRATIONS)

const mk = (n, flip) => Array.from({ length: n }, (_, i) => ({ id: 't' + i, title: 'x', description: '', status: i < 50 && flip ? 'doing' : 'next', priority: 'med', project: 'p' + (i % 20), createdAt: 1, carried: 0 }))
const med = (a) => [...a].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))[Math.floor(a.length / 2)]
const ms = (ns) => (Number(ns) / 1e6).toFixed(3)

function measure(n, changes, enabled) {
  const obs = createTaskObserver({ conn: () => c, enabled: () => enabled, folderOf: () => ['C:\w\a', 'C:\w\b'], hasStore: () => false, onError: (e) => { throw e } })
  let tasks = mk(n, false)
  obs.baseline(tasks)
  const times = []
  for (let i = 0; i < 25; i++) {
    // cada ronda cambia `changes` tareas (alterna next/doing); las tareas se preparan fuera del cronómetro
    tasks = tasks.map((t, k) => (k < changes ? { ...t, status: t.status === 'next' ? 'doing' : 'next' } : t))
    const t0 = process.hrtime.bigint()
    obs.observe(tasks)
    times.push(process.hrtime.bigint() - t0)
  }
  return med(times)
}

console.log('N tareas | cambios | comparación (ms) | total con escritura (ms) | escritura ≈ (ms)')
for (const n of [100, 1000, 10000]) {
  for (const ch of [0, 1, 50]) {
    c.exec('DELETE FROM pai_task_events')
    const cmp = measure(n, ch, false) // desactivado: solo firma + diferencias, sin tocar memoria.db
    const tot = measure(n, ch, true)
    console.log(`${String(n).padStart(8)} | ${String(ch).padStart(7)} | ${ms(cmp).padStart(16)} | ${ms(tot).padStart(24)} | ${ms(tot > cmp ? tot - cmp : 0n).padStart(16)}`)
  }
}
c.close()
try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* WAL abierto en Windows */ }
