// Hito 14: la copia diaria de memoria.db en un hilo aparte (integridad, sin duplicados, sin bloquear). Base temporal.
const { test } = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { DatabaseSync } = require('node:sqlite')

require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const { backupInBackground, backupNow, listBackups, KEEP } = require(path.resolve(__dirname, '../src/main/features/personal/backup.ts'))

const out = fs.mkdtempSync(path.join(os.tmpdir(), 'nexu-bk-'))
const dir = path.join(out, 'backups')
const file = path.join(out, 'memoria.db')
const conn = new DatabaseSync(file)
conn.exec('PRAGMA journal_mode = WAL; CREATE TABLE t (id INTEGER PRIMARY KEY, x TEXT)')
const ins = conn.prepare('INSERT INTO t (x) VALUES (?)')
conn.exec('BEGIN')
for (let i = 0; i < 60000; i++) ins.run('fragmento '.repeat(150))
conn.exec('COMMIT')
const count = (f) => {
  const c = new DatabaseSync(f, { readOnly: true })
  try { return c.prepare('SELECT COUNT(*) n FROM t').get().n } finally { c.close() }
}
test.after(() => { conn.close(); fs.rmSync(out, { recursive: true, force: true }) })

test('copia íntegra sin bloquear el hilo principal ni las escrituras', async () => {
  let last = Date.now()
  let worst = 0
  const tick = setInterval(() => { worst = Math.max(worst, Date.now() - last); last = Date.now(); ins.run('durante la copia') }, 5)
  const t0 = Date.now()
  const a = backupInBackground(file, dir, new Date(2026, 0, 1))
  const b = backupInBackground(file, dir, new Date(2026, 0, 1))
  assert.strictEqual(a, b, 'no hay dos copias simultáneas')
  const done = await a
  clearInterval(tick)
  console.log(`  copia de ${(done.bytes / 1e6).toFixed(0)} MB en ${Date.now() - t0} ms; mayor pausa del hilo principal: ${worst} ms`)
  assert.ok(count(path.join(dir, done.name)) >= 60000)
  assert.ok(worst < 150, `el hilo principal se bloqueó ${worst} ms`)
  assert.deepStrictEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), [])
})

test('la de hoy no se repite y la retención es la misma', async () => {
  assert.strictEqual(await backupInBackground(file, dir, new Date(2026, 0, 1)), null)
  for (let d = 2; d <= KEEP + 2; d++) backupNow(conn, dir, new Date(2026, 0, d))
  await backupInBackground(file, dir, new Date(2026, 0, KEEP + 3))
  assert.strictEqual(listBackups(dir).length, KEEP)
})

test('una base dañada no deja una copia ni restos', async () => {
  const bad = path.join(out, 'rota.db')
  fs.writeFileSync(bad, 'esto no es una base de datos'.repeat(100))
  const d = path.join(out, 'b2')
  await assert.rejects(backupInBackground(bad, d, new Date(2026, 0, 1)))
  assert.deepStrictEqual(fs.readdirSync(d), [])
})
