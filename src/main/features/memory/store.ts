import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { app } from 'electron'
import type { MemoryHit } from '../../../shared/types'
import { DIMS } from './embedder'

/**
 * Almacén de la memoria: un SQLite aparte («memoria.db») para no mezclarlo con el estado de la app.
 * Los vectores van como BLOB de float32; la búsqueda es un producto escalar en memoria (basta para decenas de miles).
 */
export interface ChunkRow {
  path: string
  source: MemoryHit['source']
  ord: number
  text: string
  vec: Float32Array
}

let conn: DatabaseSync | null = null
/** Caché de vectores para buscar sin releer la base; se invalida al escribir. */
let cache: { rows: { path: string; source: MemoryHit['source']; text: string; norm: string; vec: Float32Array }[] } | null = null

function db(): DatabaseSync {
  if (conn) return conn
  conn = new DatabaseSync(path.join(app.getPath('userData'), 'memoria.db'))
  conn.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
    CREATE INDEX IF NOT EXISTS chunks_path ON chunks(path);
    CREATE TABLE IF NOT EXISTS roots (path TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS metrics (key TEXT PRIMARY KEY, n INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);
  `)
  return conn
}

/** Acceso al SQLite de la memoria para otros módulos (el vigía guarda aquí sus tablas). */
export const memDb = db

/** Descarta la caché de vectores (tras restaurar una copia la base cambia por debajo). */
export const dropCache = (): void => {
  cache = null
}

export function getKv<T>(key: string, fallback: T): T {
  const r = db().prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
  if (!r) return fallback
  try {
    return JSON.parse(r.value) as T
  } catch {
    return fallback
  }
}
export const setKv = (key: string, value: unknown): void => void db().prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))

/** Contadores simples para el panel. */
export const bump = (key: string, by = 1): void => void db().prepare('INSERT INTO metrics (key, n) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET n = n + excluded.n').run(key, by)
export const getMetrics = (): Record<string, number> => Object.fromEntries((db().prepare('SELECT key, n FROM metrics').all() as { key: string; n: number }[]).map((r) => [r.key, r.n]))

export const bySource = (): Record<string, number> => Object.fromEntries((db().prepare('SELECT source, COUNT(*) AS n FROM files GROUP BY source').all() as { source: string; n: number }[]).map((r) => [r.source, r.n]))
export const codePaths = (): string[] => (db().prepare("SELECT path FROM files WHERE source = 'code'").all() as { path: string }[]).map((r) => r.path)

export const fileHash = (p: string): string | undefined => (db().prepare('SELECT hash FROM files WHERE path = ?').get(p) as { hash: string } | undefined)?.hash
export const indexedPaths = (): string[] => (db().prepare('SELECT path FROM files').all() as { path: string }[]).map((r) => r.path)

/** Reemplaza todos los fragmentos de un archivo de forma atómica. */
export function putFile(p: string, hash: string, source: MemoryHit['source'], chunks: Omit<ChunkRow, 'path' | 'source'>[]): void {
  const d = db()
  d.exec('BEGIN')
  try {
    d.prepare('DELETE FROM chunks WHERE path = ?').run(p)
    const ins = d.prepare('INSERT INTO chunks (path, source, ord, text, vec) VALUES (?, ?, ?, ?, ?)')
    for (const c of chunks) ins.run(p, source, c.ord, c.text, Buffer.from(c.vec.buffer, c.vec.byteOffset, c.vec.byteLength))
    d.prepare('INSERT OR REPLACE INTO files (path, hash, source, updated) VALUES (?, ?, ?, ?)').run(p, hash, source, Date.now())
    d.exec('COMMIT')
  } catch (err) {
    d.exec('ROLLBACK')
    throw err
  }
  cache = null
}

export function removeFile(p: string): void {
  const d = db()
  d.prepare('DELETE FROM chunks WHERE path = ?').run(p)
  d.prepare('DELETE FROM files WHERE path = ?').run(p)
  cache = null
}

export function clearAll(): void {
  db().exec('DELETE FROM chunks; DELETE FROM files;')
  cache = null
}

export const counts = (): { files: number; chunks: number } => ({
  files: (db().prepare('SELECT COUNT(*) AS n FROM files').get() as { n: number }).n,
  chunks: (db().prepare('SELECT COUNT(*) AS n FROM chunks').get() as { n: number }).n
})

/** Votos 👍/👎 por archivo (+1 / −1). No se borran al reindexar: son del usuario, no del índice. */
export const getVotes = (): Map<string, number> => new Map((db().prepare('SELECT path, vote FROM feedback').all() as { path: string; vote: number }[]).map((r) => [r.path, r.vote]))
export function setVote(p: string, vote: number): void {
  if (vote === 0) db().prepare('DELETE FROM feedback WHERE path = ?').run(p)
  else db().prepare('INSERT OR REPLACE INTO feedback (path, vote, ts) VALUES (?, ?, ?)').run(p, vote > 0 ? 1 : -1, Date.now())
}

export interface DumpFile {
  path: string
  hash: string
  source: MemoryHit['source']
  chunks: { ord: number; text: string; vec: string }[]
}

/** Volcado de los archivos de ciertas fuentes (vectores en base64) para exportar. */
export function dump(sources: MemoryHit['source'][]): DumpFile[] {
  const d = db()
  const files = d.prepare('SELECT path, hash, source FROM files').all() as { path: string; hash: string; source: MemoryHit['source'] }[]
  const sel = d.prepare('SELECT ord, text, vec FROM chunks WHERE path = ? ORDER BY ord')
  return files
    .filter((f) => sources.includes(f.source))
    .map((f) => ({
      ...f,
      chunks: (sel.all(f.path) as { ord: number; text: string; vec: Uint8Array }[]).map((c) => ({ ord: c.ord, text: c.text, vec: Buffer.from(c.vec).toString('base64') }))
    }))
}

/** Inserta un archivo ya vectorizado (importación); reemplaza el que tenga la misma ruta. */
export function putDumped(f: DumpFile): void {
  const vecs = f.chunks.map((c) => {
    const b = Buffer.from(c.vec, 'base64')
    // copia alineada: un Buffer de un pool no garantiza el desplazamiento múltiplo de 4
    const v = new Float32Array(b.byteLength / 4)
    new Uint8Array(v.buffer).set(b)
    return v
  })
  if (vecs.some((v) => v.length !== DIMS)) throw new Error('El archivo usa otro modelo de vectores.')
  putFile(f.path, f.hash, f.source, f.chunks.map((c, i) => ({ ord: c.ord, text: c.text, vec: vecs[i] })))
}

export const getRoots =(): string[] => (db().prepare('SELECT path FROM roots').all() as { path: string }[]).map((r) => r.path)
export function setRoots(list: string[]): void {
  const d = db()
  d.exec('DELETE FROM roots')
  const ins = d.prepare('INSERT OR IGNORE INTO roots (path) VALUES (?)')
  for (const r of list) ins.run(r)
}

function loaded(): NonNullable<typeof cache> {
  if (cache) return cache
  const rows = (db().prepare('SELECT path, source, text, vec FROM chunks').all() as { path: string; source: MemoryHit['source']; text: string; vec: Uint8Array }[]).map((r) => {
    // copia alineada: el BLOB no garantiza el desplazamiento que exige Float32Array
    const copy = new Uint8Array(r.vec)
    return { path: r.path, source: r.source, text: r.text, norm: normalize(r.path + ' ' + r.text) + ' ' + (r.text + ' ' + r.path).toLowerCase(), vec: new Float32Array(copy.buffer, 0, DIMS) }
  })
  cache = { rows }
  return cache
}

/** Minúsculas, sin tildes y con camelCase/snake_case separados: así «registerIpc» encaja con «register ipc». */
const normalize = (t: string): string =>
  t.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-./\\]+/g, ' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

const STOP = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'un', 'una', 'que', 'se', 'por', 'con', 'para', 'como', 'donde', 'cual', 'the', 'and', 'for', 'how', 'where', 'what', 'son', 'es', 'al', 'lo', 'y', 'o'])
const terms = (q: string): string[] => {
  const split = normalize(q).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !STOP.has(w))
  // un identificador tal cual (askClaude) es mucho más específico que sus partes («ask», «claude»)
  const whole = (q.match(/[A-Za-z0-9]*[a-z][A-Z][A-Za-z0-9]*/g) ?? []).map((w) => w.toLowerCase())
  return [...new Set([...split, ...whole])]
}

/** Pesos de la mezcla: el significado manda, las palabras exactas (nombres, identificadores) desempatan. */
const W_VEC = 0.6
const W_KEY = 0.4
/** Por debajo de esta puntuación mezclada (0–1) un fragmento no se muestra. */
const MIN_SCORE = 0.25
/** Desviaciones sobre la media donde la similitud empieza a contar (0 puntos) y donde puntúa del todo (1). */
const Z_FLOOR = 1.5
const Z_FULL = 4.5

/**
 * Búsqueda híbrida: similitud vectorial (normalizada entre el peor y el mejor fragmento) + coincidencia de palabras
 * ponderada por rareza (idf). Devuelve como máximo 2 fragmentos por archivo para variar las fuentes.
 */
export function search(q: Float32Array, query: string, limit: number): MemoryHit[] {
  const rows = loaded().rows
  if (rows.length === 0) return []
  const vec = rows.map((r) => {
    let s = 0
    for (let i = 0; i < DIMS; i++) s += q[i] * r.vec[i]
    return s
  })
  // puntuación z: cuántas desviaciones por encima de la media está cada fragmento. A diferencia de min-max, una consulta
  // sin relación con nada no «gana» un 100 % solo por ser la menos mala.
  const mean = vec.reduce((a, b) => a + b, 0) / vec.length
  const sd = Math.sqrt(vec.reduce((a, b) => a + (b - mean) ** 2, 0) / vec.length) || 1
  const sem = vec.map((s) => Math.min(Math.max(((s - mean) / sd - Z_FLOOR) / (Z_FULL - Z_FLOOR), 0), 1))

  const words = terms(query)
  const idf = words.map((w) => {
    const df = rows.reduce((n, r) => n + (r.norm.includes(w) ? 1 : 0), 0)
    return df === 0 ? 0 : Math.log(1 + rows.length / df)
  })
  const idfSum = idf.reduce((a, b) => a + b, 0)

  const scored = rows.map((r, i) => {
    const key = idfSum ? words.reduce((n, w, k) => n + (r.norm.includes(w) ? idf[k] : 0), 0) / idfSum : 0
    // sin palabras útiles en la consulta (idfSum = 0) solo cuenta el significado
    const s = idfSum ? W_VEC * sem[i] + W_KEY * key : sem[i]
    return { r, s }
  })
  scored.sort((a, b) => b.s - a.s)
  const perFile = new Map<string, number>()
  const out: MemoryHit[] = []
  for (const { r, s } of scored) {
    if (s < MIN_SCORE) break
    const n = perFile.get(r.path) ?? 0
    if (n >= 2) continue
    perFile.set(r.path, n + 1)
    out.push({ path: r.path, source: r.source, text: r.text, score: Math.round(s * 1000) / 1000 })
    if (out.length >= limit) break
  }
  return out
}
