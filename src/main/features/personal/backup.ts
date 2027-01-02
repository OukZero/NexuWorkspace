import fs from 'fs'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { Worker } from 'node:worker_threads'
import type { PersonalBackup } from '../../../shared/types'
import { MIGRATIONS, type Migration, applyMigrations, assertSupported, peekVersion } from './schema'

/**
 * Copias de `memoria.db` (el respaldo de `shutoki.db` no la cubre). Se usa `VACUUM INTO`: SQLite genera una copia
 * consistente aunque haya WAL y escrituras en curso; copiar el archivo a mano podría dejar una copia incoherente.
 *  - una por día (si ya existe la de hoy no se repite) y se conservan las últimas KEEP;
 *  - se escribe en un `.tmp`, se verifica y solo entonces se renombra: una copia a medias o inválida nunca aparece;
 *  - crear una copia y aplicar la retención son pasos separados: nada se borra hasta que la nueva está verificada;
 *  - restaurar NO reemplaza el archivo: vuelca el contenido de la copia en la base abierta, tras guardar una instantánea.
 */
export const KEEP = 7
export const KEEP_SNAPSHOTS = 5
const DAILY = /^memoria-\d{4}-\d{2}-\d{2}\.db$/
const SNAP = /^memoria-instantanea-\d+\.db$/
const STALE_TMP = /^memoria-.*\.db\.tmp$/

const sqlText = (p: string): string => `'${p.replace(/'/g, "''")}'`
const day = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function info(dir: string, name: string, kind: PersonalBackup['kind']): PersonalBackup {
  const st = fs.statSync(path.join(dir, name))
  return { name, bytes: st.size, at: st.mtimeMs, kind }
}

/** Abre una copia en solo lectura y comprueba que SQLite la da por íntegra. */
function verifyFile(file: string): void {
  const probe = new DatabaseSync(file, { readOnly: true })
  try {
    const ok = (probe.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check
    if (ok !== 'ok') throw new Error('La copia está dañada; no se usa.')
  } finally {
    probe.close()
  }
}

function copyTo(conn: DatabaseSync, dir: string, name: string): void {
  fs.mkdirSync(dir, { recursive: true })
  // restos de intentos interrumpidos: no entran en ninguna lista ni en la retención, así que se barren aquí
  for (const n of fs.readdirSync(dir)) if (STALE_TMP.test(n)) fs.rmSync(path.join(dir, n), { force: true })
  const tmp = path.join(dir, `${name}.tmp`)
  try {
    conn.exec(`VACUUM INTO ${sqlText(tmp)}`)
    verifyFile(tmp)
    fs.renameSync(tmp, path.join(dir, name))
  } catch (e) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      /* no se tapa el error original con uno de limpieza */
    }
    throw e
  }
}

const sorted = (dir: string, re: RegExp): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => re.test(n)).sort() : [])

function pruneOld(dir: string, re: RegExp, keep: number, protect: string[] = []): void {
  const names = sorted(dir, re)
  for (const n of names.slice(0, Math.max(0, names.length - keep))) if (!protect.includes(n)) fs.rmSync(path.join(dir, n), { force: true })
}
export const pruneDaily = (dir: string): void => pruneOld(dir, DAILY, KEEP)
/** `protect`: copias que no se pueden borrar (p. ej. la que se acaba de restaurar). */
export const pruneSnapshots = (dir: string, protect: string[] = []): void => pruneOld(dir, SNAP, KEEP_SNAPSHOTS, protect)

/** Copias diarias, de la más reciente a la más antigua. */
export function listBackups(dir: string): PersonalBackup[] {
  return sorted(dir, DAILY).reverse().map((n) => info(dir, n, 'daily'))
}

/** Instantáneas previas a migrar o restaurar, de la más reciente a la más antigua. */
export function listSnapshots(dir: string): PersonalBackup[] {
  return sorted(dir, SNAP).reverse().map((n) => info(dir, n, 'snapshot'))
}

/** Copia de hoy; `null` si ya existe. */
export function backupNow(conn: DatabaseSync, dir: string, date = new Date()): PersonalBackup | null {
  const name = `memoria-${day(date)}.db`
  if (fs.existsSync(path.join(dir, name))) return null
  copyTo(conn, dir, name)
  pruneDaily(dir)
  return info(dir, name, 'daily')
}

// La copia diaria va en un hilo aparte: VACUUM INTO y la verificación de integridad bloqueaban la app ~0,5 s con ~140 MB.
// Lee con su propia conexión (la base está en WAL: no frena las escrituras) y solo renombra lo ya verificado.
const WORKER = `const { workerData: w, parentPort } = require('node:worker_threads')
const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
try {
  const src = new DatabaseSync(w.source)
  try { src.exec('PRAGMA busy_timeout = 5000'); src.exec('VACUUM INTO ' + w.sql) } finally { src.close() }
  const probe = new DatabaseSync(w.tmp, { readOnly: true })
  try {
    if (probe.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('La copia está dañada; no se usa.')
  } finally { probe.close() }
  fs.renameSync(w.tmp, w.dest)
  parentPort.postMessage('')
} catch (e) {
  try { fs.rmSync(w.tmp, { force: true }) } catch {}
  parentPort.postMessage(String(e.message || e))
}`

const inFlight = new Map<string, Promise<PersonalBackup | null>>()

/** Como `backupNow`, sin bloquear. Nunca hay dos copias a la vez hacia la misma carpeta. */
export function backupInBackground(source: string, dir: string, date = new Date()): Promise<PersonalBackup | null> {
  const running = inFlight.get(dir)
  if (running) return running
  const name = `memoria-${day(date)}.db`
  if (fs.existsSync(path.join(dir, name))) return Promise.resolve(null)
  const job = new Promise<PersonalBackup | null>((resolve, reject) => {
    fs.mkdirSync(dir, { recursive: true })
    for (const n of fs.readdirSync(dir)) if (STALE_TMP.test(n)) fs.rmSync(path.join(dir, n), { force: true })
    const tmp = path.join(dir, `${name}.tmp`)
    const w = new Worker(WORKER, { eval: true, workerData: { source, tmp, sql: sqlText(tmp), dest: path.join(dir, name) } })
    let result: string | null = null
    w.on('message', (m: string) => (result = m))
    w.on('error', (e: Error) => (result = e.message))
    w.on('exit', () => {
      if (result !== '') return reject(new Error(result ?? 'La copia se interrumpió.'))
      pruneDaily(dir)
      resolve(info(dir, name, 'daily'))
    })
  }).finally(() => inFlight.delete(dir))
  inFlight.set(dir, job)
  return job
}

/** Instantánea puntual (antes de migrar o restaurar). Solo crea: la retención es `pruneSnapshots`. */
export function snapshot(conn: DatabaseSync, dir: string, ts = Date.now()): PersonalBackup {
  const name = `memoria-instantanea-${ts}.db`
  copyTo(conn, dir, name)
  return info(dir, name, 'snapshot')
}

export interface RestoreOptions {
  /** Lista de migraciones (se inyecta en las pruebas). */
  migrations?: Migration[]
  /** Se ejecuta siempre al terminar, con éxito o con error (p. ej. invalidar la caché de vectores). */
  onFinish?: () => void
  /** Dentro de la transacción, tras el volcado y las migraciones (p. ej. reaplicar exclusiones). Si lanza, se revierte todo. */
  afterRestore?: (conn: DatabaseSync) => void
}

/** Privacidad: una copia antigua no puede «des-excluir» nada, así que estas tablas siempre conservan lo vivo. */
const KEEP_LIVE = new Set(['pai_exclusions', 'pai_exclusion_log'])

/**
 * Vuelca una copia en la base abierta. Solo toca las tablas que existen en ambas; las que la copia no tiene
 * (p. ej. `pai_*` si es anterior a la fase 1) se dejan como están en vez de borrarlas.
 * Orden: validar la copia (existe, íntegra, con las tablas esperadas, versión soportada) → validar la base viva →
 * instantánea → volcado + migraciones en UNA transacción → retención. Si algo falla antes del COMMIT no cambia nada.
 */
export function restoreBackup(conn: DatabaseSync, dir: string, name: string, opts: RestoreOptions = {}): void {
  const list = opts.migrations ?? MIGRATIONS
  try {
    if (!DAILY.test(name) && !SNAP.test(name)) throw new Error('Nombre de copia no válido.')
    const file = path.join(dir, name)
    if (!fs.existsSync(file)) throw new Error('Esa copia no existe.')

    // 1) la copia se inspecciona antes de tocar nada, también la base viva
    const probe = new DatabaseSync(file, { readOnly: true })
    try {
      const ok = (probe.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check
      if (ok !== 'ok') throw new Error('La copia está dañada; no se restaura.')
      const have = new Set((probe.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((r) => r.name))
      if (!have.has('files') || !have.has('chunks')) throw new Error('La copia no es de la memoria (faltan tablas); no se restaura.')
      const v = peekVersion(probe)
      if (have.has('pai_facts') && v < 1) throw new Error('La copia tiene datos personales sin versión de esquema; no se restaura.')
      assertSupported(v, list, 'La copia')
    } finally {
      probe.close()
    }
    assertSupported(peekVersion(conn), list)

    // 2) lo actual queda guardado por si la restauración no era la esperada
    snapshot(conn, dir)

    // 3) volcado y migraciones, todo o nada
    conn.exec(`ATTACH DATABASE ${sqlText(file)} AS bk`)
    try {
      const tables = (conn.prepare("SELECT name FROM bk.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((r) => r.name)
      conn.exec('BEGIN IMMEDIATE')
      try {
        for (const t of tables) {
          if (KEEP_LIVE.has(t)) continue
          const live = (conn.prepare(`PRAGMA main.table_info("${t}")`).all() as { name: string }[]).map((c) => c.name)
          if (!live.length) continue
          const bk = new Set((conn.prepare(`PRAGMA bk.table_info("${t}")`).all() as { name: string }[]).map((c) => c.name))
          const cols = live.filter((c) => bk.has(c)).map((c) => `"${c}"`).join(', ')
          conn.exec(`DELETE FROM main."${t}"`)
          conn.exec(`INSERT INTO main."${t}" (${cols}) SELECT ${cols} FROM bk."${t}"`)
        }
        // si la copia era de un esquema anterior se deja al día dentro de la misma transacción
        applyMigrations(conn, list)
        opts.afterRestore?.(conn)
        conn.exec('COMMIT')
      } catch (e) {
        conn.exec('ROLLBACK')
        throw e
      }
    } finally {
      conn.exec('DETACH DATABASE bk')
    }

    // 4) retención: la copia restaurada nunca se borra; un fallo de limpieza no invalida una restauración ya hecha
    try {
      pruneSnapshots(dir, [name])
    } catch (e) {
      console.error('[personal] limpieza de instantáneas:', (e as Error).message)
    }
  } finally {
    opts.onFinish?.()
  }
}
