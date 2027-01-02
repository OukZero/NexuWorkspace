// Utilidades comunes de las suites de relaciones y consultas (F3.3.4 S3.5/S3.6). No es una suite: solo prepara bases y repos temporales.
// Nunca abre `shutoki.db`/`memoria.db` reales: todo vive en carpetas temporales.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { DatabaseSync } = require('node:sqlite')

require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const root = path.join(__dirname, '..', 'src', 'main', 'features', 'personal')
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-kit-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const { createConversationStore } = require(path.join(root, 'conversations/store.ts'))
const { createProjectRegistry } = require(path.join(root, 'conversations/permissions.ts'))
const { createPersonalService } = require(path.join(root, 'conversations/service.ts'))
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: path.join(out, 'fake', 'home'), userData: path.join(out, 'fake', 'userdata') })
const X = require(path.join(root, 'activity/exclusions.ts'))
const { createRepoRegistry } = require(path.join(root, 'projects/repos.ts'))

const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
const WORKER = path.join(__dirname, '..', 'out', 'main', 'analysis-worker.js')
let n = 0, clock = 1_000_000
const tick = () => ++clock
const wait = async (fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)) } throw new Error('tiempo agotado') }
const count = (c, t, w = '') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get().n)
const openDb = (file) => { const c = new DatabaseSync(file); c.exec('PRAGMA journal_mode = WAL'); return c }

function service(c) {
  const store = createConversationStore(c, tick, () => `conv-${++n}`)
  const reg = createProjectRegistry(c, tick)
  return { reg, svc: createPersonalService({ conn: c, store, projects: reg, engine: { isRunning: () => false, runningIds: () => [] }, analysisWorkerFile: WORKER }) }
}
const write = (d, rel, text) => {
  const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text)
  const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old)
}
/** Proyecto autorizado, registrado, explorado y (si `analyze`) analizado con el worker compilado. */
async function setup(name, files, { analyze = true, share = null } = {}) {
  // `share`: otro proyecto en la MISMA base (para probar el aislamiento entre repos)
  let file, c, reg, svc
  if (share) ({ file, c, reg, svc } = share)
  else {
    file = path.join(fs.mkdtempSync(path.join(out, 'db-')), `m${++n}.db`)
    c = openDb(file); c.exec(BASE); migrate(c, MIGRATIONS)
    ;({ reg, svc } = service(c))
  }
  const d = path.join(out, name + n); fs.mkdirSync(d, { recursive: true })
  for (const [rel, text] of Object.entries(files)) write(d, rel, text)
  const p = svc.projectAdd({ path: d }); svc.piRegister(p.id)
  svc.piScan(p.id); await wait(() => !svc.piScanStatus(p.id).running)
  const done = async (id = p.id) => { await wait(() => !svc.piAnalyzeStatus(id).running && svc.piAnalyzeStatus(id).state !== ''); return svc.piAnalyzeStatus(id) }
  const rescan = async () => { svc.piScan(p.id); await wait(() => !svc.piScanStatus(p.id).running) }
  const pi = share ? share.pi : createRepoRegistry(c) // registro de repos (autorización) para los ejecutores que se crean a mano
  const t = { c, file, reg, pi, svc, d, pid: p.id, done, rescan }
  if (analyze) { svc.piAnalyze(p.id); await done() }
  return t
}
module.exports = { fs, os, path, assert: require('assert'), DatabaseSync, root, out, migrate, MIGRATIONS, X, BASE, WORKER, tick, wait, count, openDb, service, setup, write }
