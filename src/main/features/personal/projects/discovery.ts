import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { normFolder } from '../activity/exclusions'
import { DISCOVERY_VERSION, LIMITS, depthOf, isExcludedDir, needsHash, preflight, underExcluded, type FileKind } from './discovery-rules'
import type { RepoAuth } from './repos'
import { inTx } from './purge'

/**
 * Descubrimiento incremental de archivos de un repo AUTORIZADO. Solo cataloga (ruta, tamaño, mtime, hash SHA-256 de los bytes
 * originales, tipo): no ejecuta código del repo, no analiza contenido ni calcula embeddings.
 *
 * Seguridad (la autoridad es `pai_projects`; `pai_pi_repos` es estado técnico):
 *  - Antes de cada lote se reautoriza FUERA de la transacción y, dentro de una transacción corta y síncrona, se vuelve a comprobar
 *    con `check()` (solo lectura) que el proyecto sigue autorizado y que esta pasada sigue siendo la vigente.
 *  - Antes de abrir un archivo: reglas de nombre/carpeta/exclusión/sensibles, `lstat` (regular, sin enlaces, con límite de tamaño),
 *    apertura con `O_NOFOLLOW` donde exista, `fstat` del descriptor comparado con el `lstat`, y lectura acotada con hash en streaming.
 *  - Los directorios se comparan con `realpath` contra lo esperado: un enlace simbólico o «junction» que salga del repo no se sigue.
 * Límites que no se pueden eliminar sin aislamiento del sistema operativo: entre la comprobación y la apertura queda una ventana
 * TOCTOU mínima (se reduce con O_NOFOLLOW y la comparación `fstat`, pero Windows no ofrece apertura sin seguir enlaces intermedios).
 */

export type ScanStatus = 'complete' | 'incomplete' | 'limit' | 'cancelled' | 'revoked' | 'superseded' | 'error'
export interface ScanCounts {
  eligible: number
  added: number
  modified: number
  unchanged: number
  deleted: number
  skipped: number
  errors: number
  /** Solo recuentos: de los sensibles, excluidos e ignorados no se guarda nada (ni nombres ni rutas). */
  ignored: number
  sensitive: number
  links: number
}
export interface ScanProgress extends ScanCounts {
  phase: 'listing' | 'finishing'
}
export interface ScanOutcome {
  status: ScanStatus
  counts: ScanCounts
}

export interface ScanCtx {
  conn: DatabaseSync
  projectId: number
  scanId: number
  deep: boolean
  /** Inicio de la pasada previa (para la regla «racy»); 0 si no hubo. */
  prevStartedAt: number
  signal: AbortSignal
  now: () => number
  /** Reautoriza FUERA de transacción (puede revocar y purgar; lanza si ya no está autorizado). */
  authorize: () => void
  /** Barrera de solo lectura (`repos.check`). */
  check: (projectId: number, scanId?: number) => { ok: true; auth: RepoAuth } | { ok: false; reason: string; superseded: boolean }
  onProgress?: (p: ScanProgress) => void
  /** Ganchos solo para pruebas (cambios entre `lstat` y apertura, revocación entre lotes…). */
  hooks?: { beforeOpen?: (rel: string) => void | Promise<void>; beforeFlush?: (n: number) => void | Promise<void>; afterAuthorize?: () => void | Promise<void> }
  racyWindowMs?: number
  limits?: Partial<{ maxFiles: number; batch: number; maxHashBytes: number; maxDepth: number }>
}

interface Prev {
  id: number
  hash: string
  size: number
  mtime: number
  state: string
  analyzerVersion: number
  analyzedAt: number
}
interface Op {
  rel: string
  kind: FileKind
  state: 'indexed' | 'skipped' | 'error'
  reason: string
  hash: string
  size: number
  mtime: number
  prev?: Prev
  /** same: solo marca vista; meta: cambia metadato sin invalidar; changed: invalida lo derivado; new */
  mode: 'new' | 'same' | 'meta' | 'changed'
}

class Stop extends Error {
  readonly status: ScanStatus
  constructor(status: ScanStatus) {
    super(status)
    this.status = status
  }
}

const errCode = (e: unknown): string => {
  const c = (e as { code?: unknown })?.code
  return typeof c === 'string' && /^[A-Z0-9_]{2,16}$/.test(c) ? c : 'EIO'
}
const tick = (): Promise<void> => new Promise((r) => setImmediate(r))
const same = (a: string, b: string): boolean => normFolder(a) === normFolder(b)

const emptyCounts = (): ScanCounts => ({ eligible: 0, added: 0, modified: 0, unchanged: 0, deleted: 0, skipped: 0, errors: 0, ignored: 0, sensitive: 0, links: 0 })

/** Lee con límite duro y calcula SHA-256 en streaming. Nunca devuelve ni registra contenido. */
async function readHashed(abs: string, lst: fs.Stats, maxBytes: number): Promise<{ hash: string } | { skip: 'size' | 'binary' | 'CHANGED' }> {
  const fh = await fs.promises.open(abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.size !== lst.size || Math.floor(st.mtimeMs) !== Math.floor(lst.mtimeMs) || (lst.ino && st.ino && lst.ino !== st.ino)) return { skip: 'CHANGED' }
    if (st.size > maxBytes) return { skip: 'size' }
    const h = crypto.createHash('sha256')
    const buf = Buffer.allocUnsafe(64 * 1024)
    let total = 0
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, null)
      if (!bytesRead) break
      total += bytesRead
      if (total > maxBytes) return { skip: 'size' } // el archivo creció tras el fstat
      if (total === bytesRead && buf.subarray(0, Math.min(bytesRead, 8192)).includes(0)) return { skip: 'binary' }
      h.update(buf.subarray(0, bytesRead))
    }
    return total === st.size ? { hash: h.digest('hex') } : { skip: 'CHANGED' }
  } finally {
    await fh.close().catch(() => undefined)
  }
}

/** Lo que `persist` escribe en una transacción: ya sin async. Devuelve el recuento de invalidados. */
function persist(conn: DatabaseSync, ctx: ScanCtx, ops: Op[]): void {
  const t = ctx.now()
  // Cambio de contenido: lo que no viene de un analizador se borra como siempre. Lo de los analizadores NO se borra aquí: que el
  // archivo cambie no demuestra qué desaparece (un análisis parcial o fallido no lo sabría), así que queda vigente pero marcado
  // `previous`; solo un análisis `ok` lo reemplaza/retira y el motor lo invalida si es otra versión, una exclusión o una revocación.
  const delRel = conn.prepare("DELETE FROM pai_pi_relations WHERE file_id = ? AND analyzer = ''")
  const delItems = conn.prepare("DELETE FROM pai_pi_items WHERE file_id = ? AND analyzer = ''")
  const prevRel = conn.prepare("UPDATE pai_pi_relations SET invalid_reason = 'previous' WHERE file_id = ? AND analyzer <> '' AND valid = 1 AND invalid_reason = ''")
  const prevItems = conn.prepare("UPDATE pai_pi_items SET invalid_reason = 'previous' WHERE file_id = ? AND analyzer <> '' AND valid = 1 AND invalid_reason = ''")
  const upd =conn.prepare('UPDATE pai_pi_files SET hash = ?, size = ?, mtime = ?, kind = ?, state = ?, reason = ?, analyzer_version = ?, analyzed_at = ?, seen_scan = ? WHERE id = ? AND project_id = ?')
  const seen = conn.prepare('UPDATE pai_pi_files SET seen_scan = ? WHERE id = ? AND project_id = ?')
  const ins = conn.prepare(
    'INSERT INTO pai_pi_files (project_id, rel_path, hash, size, mtime, kind, state, reason, analyzer_version, analyzed_at, discovered_at, seen_scan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(project_id, rel_path) DO UPDATE SET hash = excluded.hash, size = excluded.size, mtime = excluded.mtime, kind = excluded.kind, state = excluded.state, reason = excluded.reason, analyzer_version = excluded.analyzer_version, analyzed_at = excluded.analyzed_at, seen_scan = excluded.seen_scan'
  )
  for (const o of ops) {
    if (o.mode === 'same' && o.prev) {
      seen.run(ctx.scanId, o.prev.id, ctx.projectId)
    } else if (o.prev) {
      if (o.mode === 'changed') {
        delRel.run(o.prev.id)
        delItems.run(o.prev.id)
        prevRel.run(o.prev.id)
        prevItems.run(o.prev.id)
      }
      upd.run(o.hash, o.size, o.mtime, o.kind, o.state, o.reason, DISCOVERY_VERSION, t, ctx.scanId, o.prev.id, ctx.projectId)
    } else {
      ins.run(ctx.projectId, o.rel, o.hash, o.size, o.mtime, o.kind, o.state, o.reason, DISCOVERY_VERSION, t, t, ctx.scanId)
    }
  }
}

/** Borra archivos (y lo derivado de ellos) por id, sin depender de claves foráneas (la v5 no las tiene). */
export function deleteFileRows(conn: DatabaseSync, ids: number[]): void {
  const r = conn.prepare('DELETE FROM pai_pi_relations WHERE file_id = ?')
  const i = conn.prepare('DELETE FROM pai_pi_items WHERE file_id = ?')
  const f = conn.prepare('DELETE FROM pai_pi_files WHERE id = ?')
  for (const id of ids) {
    r.run(id)
    i.run(id)
    f.run(id)
  }
}

/** Ejecuta la pasada. No modifica el estado del repo salvo en el barrido final (el estado lo fija quien la lanzó). */
export async function runDiscovery(ctx: ScanCtx): Promise<ScanOutcome> {
  const { conn, projectId: pid } = ctx
  const L = { ...LIMITS, ...ctx.limits }
  const counts = emptyCounts()
  const progress = (phase: ScanProgress['phase']): void => ctx.onProgress?.({ ...counts, phase })
  let incomplete = false
  try {
    ctx.authorize()
    const first = ctx.check(pid, ctx.scanId)
    if (!first.ok) throw new Stop(first.superseded ? 'superseded' : 'revoked')
    const root = first.auth.root
    const excludedAtStart = JSON.stringify([...first.auth.excludedRel].sort())

    const catalog = new Map<string, Prev>()
    for (const r of conn.prepare('SELECT id, rel_path, hash, size, mtime, state, analyzer_version, analyzed_at FROM pai_pi_files WHERE project_id = ?').all(pid) as {
      id: number; rel_path: string; hash: string; size: number; mtime: number; state: string; analyzer_version: number; analyzed_at: number
    }[]) {
      catalog.set(r.rel_path, { id: r.id, hash: r.hash, size: r.size, mtime: r.mtime, state: r.state, analyzerVersion: r.analyzer_version, analyzedAt: r.analyzed_at })
    }

    let batch: Op[] = []
    const flush = async (): Promise<void> => {
      if (!batch.length) return
      await ctx.hooks?.beforeFlush?.(batch.length)
      try {
        ctx.authorize() // fuera de transacción: puede revocar y purgar
      } catch {
        throw new Stop('revoked')
      }
      await ctx.hooks?.afterAuthorize?.() // solo pruebas: simula una revocación justo antes de la transacción
      const ops = batch
      batch = []
      inTx(conn, () => {
        const c = ctx.check(pid, ctx.scanId) // dentro de la transacción: solo lectura, atómico respecto de revocaciones y purgas
        if (!c.ok) throw new Stop(c.superseded ? 'superseded' : 'revoked')
        // reaplica las exclusiones VIGENTES: una añadida durante la pasada no deja pasar lo que ya se había leído
        persist(conn, ctx, ops.filter((o) => !underExcluded(o.rel, c.auth.excludedRel)))
      })
      progress('listing')
    }

    const stack: { abs: string; rel: string }[] = [{ abs: root, rel: '' }]
    let n = 0
    while (stack.length) {
      if (ctx.signal.aborted) throw new Stop('cancelled')
      const dir = stack.pop() as { abs: string; rel: string }
      // un enlace/«junction» que salga del repo se detecta comparando la ruta real con la esperada; no se lista
      try {
        const real = fs.realpathSync.native(dir.abs)
        if (!same(real, dir.rel ? path.join(root, ...dir.rel.split('/')) : root)) {
          counts.links++
          continue
        }
      } catch {
        incomplete = true
        continue
      }
      let d: fs.Dir
      try {
        d = await fs.promises.opendir(dir.abs)
      } catch {
        incomplete = true // una carpeta ilegible deja el recorrido incompleto: no se puede barrer lo que no se vio
        continue
      }
      try {
        for await (const e of d) {
          if (++n % L.yieldEvery === 0) await tick()
          if (ctx.signal.aborted) throw new Stop('cancelled')
          const rel = dir.rel ? `${dir.rel}/${e.name}` : e.name
          const abs = path.join(dir.abs, e.name)
          if (e.isSymbolicLink()) {
            counts.links++
            continue
          }
          if (e.isDirectory()) {
            if (isExcludedDir(e.name) || underExcluded(rel, first.auth.excludedRel)) {
              counts.ignored++
              continue
            }
            if (depthOf(rel + '/x') > L.maxDepth) {
              incomplete = true
              throw new Stop('limit')
            }
            stack.push({ abs, rel })
            continue
          }
          if (!e.isFile()) continue
          const pre = preflight(rel, first.auth.excludedRel)
          if (!pre.open) {
            if (pre.why === 'sensitive') counts.sensitive++
            else counts.ignored++
            continue
          }
          if (++counts.eligible > L.maxFiles) throw new Stop('limit')
          const op = await examine(ctx, L, abs, rel, pre.kind, catalog.get(rel), counts)
          if (op) batch.push(op)
          if (batch.length >= L.batch) await flush()
        }
      } finally {
        await d.close().catch(() => undefined)
      }
    }
    await flush()
    if (incomplete) throw new Stop('incomplete')

    // recorrido COMPLETO: ahora sí se barre lo que ya no existe
    progress('finishing')
    inTx(conn, () => {
      const c = ctx.check(pid, ctx.scanId)
      if (!c.ok) throw new Stop(c.superseded ? 'superseded' : 'revoked')
      const gone = (conn.prepare('SELECT id FROM pai_pi_files WHERE project_id = ? AND seen_scan <> ?').all(pid, ctx.scanId) as { id: number }[]).map((r) => r.id)
      deleteFileRows(conn, gone)
      counts.deleted = gone.length
      // en JS y no con LIKE: SQLite solo ignora mayúsculas en ASCII y la exclusión debe valer también para nombres con acentos
      if (c.auth.excludedRel.length) {
        const all = conn.prepare('SELECT id, rel_path FROM pai_pi_files WHERE project_id = ?').all(pid) as { id: number; rel_path: string }[]
        deleteFileRows(conn, all.filter((r) => underExcluded(r.rel_path, c.auth.excludedRel)).map((r) => r.id))
      }
      // huérfanos de lo derivado (sin claves foráneas): nada debe apuntar a un archivo que ya no está
      conn.prepare('DELETE FROM pai_pi_items WHERE project_id = ? AND file_id IS NOT NULL AND file_id NOT IN (SELECT id FROM pai_pi_files)').run(pid)
      conn.prepare('DELETE FROM pai_pi_relations WHERE project_id = ? AND file_id NOT IN (SELECT id FROM pai_pi_files)').run(pid)
      const q = (w: string): number => Number((conn.prepare(`SELECT COUNT(*) AS n FROM pai_pi_files WHERE project_id = ?${w}`).get(pid) as { n: number }).n)
      const total = q('')
      const indexed = q(" AND state = 'indexed'")
      const state = JSON.stringify([...c.auth.excludedRel].sort()) === excludedAtStart ? 'updated' : 'stale'
      conn
        .prepare("UPDATE pai_pi_repos SET state = ?, files_total = ?, files_indexed = ?, files_skipped = ?, last_analysis_at = ?, error = '', updated_at = ? WHERE project_id = ? AND scan_id = ? AND state = 'indexing'")
        .run(state, total, indexed, total - indexed, ctx.now(), ctx.now(), pid, ctx.scanId)
    })
    return { status: 'complete', counts }
  } catch (e) {
    if (e instanceof Stop) return { status: e.status, counts }
    return { status: 'error', counts }
  }
}

/** Decide qué hacer con un archivo elegible: lstat, comparación con el catálogo y, solo si hace falta, lectura con hash. */
async function examine(ctx: ScanCtx, L: { maxHashBytes: number }, abs: string, rel: string, kind: FileKind, prev: Prev | undefined, counts: ScanCounts): Promise<Op | null> {
  let lst: fs.Stats
  try {
    lst = await fs.promises.lstat(abs)
  } catch (e) {
    counts.errors++
    return { rel, kind, state: 'error', reason: errCode(e), hash: '', size: 0, mtime: 0, prev, mode: prev ? 'changed' : 'new' }
  }
  const mtime = Math.floor(lst.mtimeMs)
  const base = { rel, kind, size: lst.size, mtime, prev }
  if (!lst.isFile() || lst.isSymbolicLink()) {
    counts.links++
    return null
  }
  // política conservadora: un archivo con varios enlaces duros puede apuntar fuera del repo; no es prueba concluyente y puede
  // excluir archivos legítimos, por eso el motivo es genérico y no se guarda ninguna ruta externa
  if (lst.nlink > 1) {
    counts.skipped++
    return { ...base, state: 'skipped', reason: 'hardlink', hash: '', mode: prev ? 'changed' : 'new' }
  }
  if (lst.size > L.maxHashBytes) {
    counts.skipped++
    return { ...base, state: 'skipped', reason: 'size', hash: '', mode: prev ? 'changed' : 'new' }
  }
  if (prev && !needsHash(prev, { size: lst.size, mtimeMs: lst.mtimeMs }, { deep: ctx.deep, prevScanStartedAt: ctx.prevStartedAt, racyWindowMs: ctx.racyWindowMs })) {
    counts.unchanged++
    return { ...base, state: 'indexed', reason: '', hash: prev.hash, mode: 'same' }
  }
  await ctx.hooks?.beforeOpen?.(rel)
  try {
    const r = await readHashed(abs, lst, L.maxHashBytes)
    if ('skip' in r) {
      if (r.skip === 'CHANGED') counts.errors++
      else counts.skipped++
      return { ...base, state: r.skip === 'CHANGED' ? 'error' : 'skipped', reason: r.skip, hash: '', mode: prev ? 'changed' : 'new' }
    }
    if (!prev) {
      counts.added++
      return { ...base, state: 'indexed', reason: '', hash: r.hash, mode: 'new' }
    }
    if (prev.state === 'indexed' && prev.hash === r.hash) {
      counts.unchanged++
      return { ...base, state: 'indexed', reason: '', hash: r.hash, mode: 'meta' } // mismo contenido: solo metadatos
    }
    counts.modified++
    return { ...base, state: 'indexed', reason: '', hash: r.hash, mode: 'changed' }
  } catch (e) {
    counts.errors++
    return { ...base, state: 'error', reason: errCode(e), hash: '', mode: prev ? 'changed' : 'new' }
  }
}

/**
 * Reconciliación de existencia SIN leer contenido: borra del catálogo lo que ya no existe en disco. Reautoriza y reaplica las
 * exclusiones; nunca se ejecuta con una pasada viva (`state = 'indexing'`) ni sobre repos revocados o en purga.
 */
export async function reconcileExistence(conn: DatabaseSync, projectId: number, authorize: () => void, check: ScanCtx['check'], signal?: AbortSignal): Promise<number> {
  authorize()
  const first = check(projectId)
  if (!first.ok) return 0
  // si la raíz no se puede comprobar (unidad desconectada, permisos) NADA se interpreta como borrado: se conserva y se marca incompleto
  let rootOk = true
  try {
    rootOk = (await fs.promises.lstat(first.auth.root)).isDirectory()
  } catch {
    rootOk = false
  }
  const rows = conn.prepare('SELECT id, rel_path FROM pai_pi_files WHERE project_id = ?').all(projectId) as { id: number; rel_path: string }[]
  const missing: number[] = []
  let unverified = rootOk ? 0 : 1
  let n = 0
  if (rootOk) {
    for (const r of rows) {
      if (signal?.aborted) return 0
      if (++n % LIMITS.yieldEvery === 0) await tick()
      if (underExcluded(r.rel_path, first.auth.excludedRel)) {
        missing.push(r.id) // quedó bajo una exclusión: tampoco debe conservarse
        continue
      }
      const abs = path.join(first.auth.root, ...r.rel_path.split('/'))
      const back = path.relative(first.auth.root, abs)
      if (!r.rel_path || back.startsWith('..') || path.isAbsolute(back)) {
        unverified++ // ruta inválida: no se toca el disco fuera del repo ni se da por borrada
        continue
      }
      try {
        await fs.promises.lstat(abs)
      } catch (e) {
        const code = (e as { code?: string }).code
        if (code === 'ENOENT' || code === 'ENOTDIR') missing.push(r.id)
        else unverified++ // EACCES, EPERM, EIO, EBUSY…: no se sabe si existe, así que se conserva
      }
    }
  }
  if (!missing.length && !unverified) return 0
  authorize()
  return inTx(conn, () => {
    const c = check(projectId)
    const st = conn.prepare('SELECT state FROM pai_pi_repos WHERE project_id = ?').get(projectId) as { state: string } | undefined
    if (!c.ok || !st || st.state === 'indexing') return 0
    deleteFileRows(conn, missing)
    if (unverified) {
      // dejar constancia: el catálogo puede incluir archivos cuya existencia no se pudo comprobar
      conn
        .prepare("UPDATE pai_pi_repos SET state = CASE WHEN state = 'updated' THEN 'stale' ELSE state END, error = CASE WHEN error = '' THEN ? ELSE error END WHERE project_id = ? AND purge_pending = 0")
        .run('Catálogo incompleto: no se pudo comprobar la existencia de algunos archivos.', projectId)
    }
    return missing.length
  })
}
