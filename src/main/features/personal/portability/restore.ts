// Reconstrucción local de un paquete (Hito 16): solo operaciones de archivos. No usa Git, no ejecuta nada y no borra nada ajeno.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { KxFileEntry, KxRestoreFile } from '../../../../shared/types'
import { getGuardEnv, whyForbidden } from '../conversations/guard'
import { isSensitivePath } from '../projects/discovery-rules'
import { PackageError, sha256 } from './container'
import { unsafeRel } from './files'

/** Rechaza el paquete ENTERO si alguna ruta no puede escribirse con seguridad: antes de tocar el destino. */
export function checkPaths(entries: KxFileEntry[]): void {
  const files = new Set<string>()
  const dirs = new Set<string>()
  for (const e of entries) {
    if (e.status !== 'included') continue
    const why = unsafeRel(e.path) ?? (isSensitivePath(e.path) ? 'es un archivo sensible' : null)
    if (why) throw new PackageError(`Paquete rechazado: «${e.path.slice(0, 120)}» ${why}.`)
    const low = e.path.toLowerCase()
    if (files.has(low)) throw new PackageError(`Paquete rechazado: hay rutas repetidas («${e.path.slice(0, 120)}»).`)
    files.add(low)
    const parts = low.split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  for (const f of files) if (dirs.has(f)) throw new PackageError(`Paquete rechazado: «${f.slice(0, 120)}» es a la vez archivo y carpeta.`)
}

const lstat = (p: string): fs.Stats | null => {
  try {
    return fs.lstatSync(p)
  } catch {
    return null
  }
}

/** El destino no puede ser una ubicación sensible ni llegar a través de un enlace. */
export function checkDestination(dest: string): string {
  if (!path.isAbsolute(dest)) throw new Error('El destino no es una ruta absoluta.')
  const full = path.resolve(dest)
  let base = full
  while (!lstat(base)) {
    const up = path.dirname(base)
    if (up === base) throw new Error('La unidad de destino no existe.')
    base = up
  }
  if (!fs.statSync(base).isDirectory()) throw new Error('El destino no es una carpeta.')
  if (fs.realpathSync.native(base).toLowerCase() !== base.toLowerCase()) throw new Error('El destino pasa por un enlace o unión: elige la carpeta real.')
  const why = whyForbidden(full, getGuardEnv())
  if (why) throw new Error(why)
  return full
}

/** ¿Algún tramo de la ruta dentro del destino es un enlace, o un archivo donde hace falta una carpeta? */
function blocked(dest: string, rel: string): boolean {
  const parts = rel.split('/')
  let p = dest
  for (let i = 0; i < parts.length; i++) {
    p = path.join(p, parts[i])
    const st = lstat(p)
    if (!st) return false
    if (st.isSymbolicLink() || (i < parts.length - 1 ? !st.isDirectory() : !st.isFile())) return true
  }
  return false
}

export function analyzeDestination(dest: string, entries: KxFileEntry[]): KxRestoreFile[] {
  return entries
    .filter((e) => e.status === 'included')
    .map((e) => {
      const abs = path.join(dest, ...e.path.split('/'))
      if (blocked(dest, e.path)) return { path: e.path, size: e.size, state: 'blocked' as const }
      const st = lstat(abs)
      if (!st) return { path: e.path, size: e.size, state: 'new' as const }
      return { path: e.path, size: e.size, state: st.size === e.size && sha256(fs.readFileSync(abs)) === e.sha256 ? ('same' as const) : ('conflict' as const) }
    })
}

export interface Applied {
  written: string[]
  replaced: string[]
  unchanged: string[]
  kept: string[]
  verified: number
  errors: string[]
  backupDir: string
}

/**
 * Escribe primero todo en una carpeta de preparación junto al destino y lo verifica; solo entonces lo coloca. Si el destino no
 * existía, basta un renombrado. Si existía, un fallo deshace lo creado y repone lo reemplazado.
 */
export interface RestoreArgs {
  dest: string
  entries: KxFileEntry[]
  blobs: Map<string, Buffer>
  overwrite: ReadonlySet<string>
  backupDir: string
  /** Avance; lanzar desde aquí deshace lo escrito. */
  tick?: (done: number, total: number) => void
}
export function applyRestore(o: RestoreArgs): Applied {
  checkPaths(o.entries)
  const dest = checkDestination(o.dest)
  const state = analyzeDestination(dest, o.entries) // se vuelve a mirar ahora: el destino pudo cambiar tras la autorización
  const out: Applied = { written: [], replaced: [], unchanged: [], kept: [], verified: 0, errors: [], backupDir: '' }
  const byPath = new Map(o.entries.map((e) => [e.path, e]))
  const todo: KxRestoreFile[] = []
  for (const f of state) {
    if (f.state === 'same') out.unchanged.push(f.path)
    else if (f.state === 'blocked' || (f.state === 'conflict' && !o.overwrite.has(f.path))) out.kept.push(f.path)
    else todo.push(f)
  }
  const existed = !!lstat(dest)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const stage = path.join(path.dirname(dest), `.nexu-restaurando-${randomUUID().slice(0, 8)}`)
  const at = (base: string, rel: string): string => path.join(base, ...rel.split('/'))
  const createdFiles: string[] = []
  const createdDirs: string[] = []
  const backups: [string, string][] = []
  const mkdirTracked = (dir: string): void => {
    if (lstat(dir)) return
    mkdirTracked(path.dirname(dir))
    fs.mkdirSync(dir)
    createdDirs.push(dir)
  }
  try {
    fs.mkdirSync(stage)
    // dos vueltas por archivo: preparar y colocar
    let step = 0
    const advance = (): void => o.tick?.(++step, todo.length * 2)
    for (const f of todo) {
      advance()
      const e = byPath.get(f.path)!
      const data = o.blobs.get(e.sha256)
      if (!data || sha256(data) !== e.sha256) throw new PackageError(`Falta el contenido de «${e.path}».`)
      fs.mkdirSync(path.dirname(at(stage, f.path)), { recursive: true })
      fs.writeFileSync(at(stage, f.path), data, { flag: 'wx' })
      if (e.mtime) fs.utimesSync(at(stage, f.path), new Date(), new Date(e.mtime))
      if (sha256(fs.readFileSync(at(stage, f.path))) !== e.sha256) throw new Error(`«${e.path}» no quedó escrito correctamente.`)
    }
    if (!existed && todo.length) fs.renameSync(stage, dest)
    else
      for (const f of todo) {
        advance()
        const target = at(dest, f.path)
        mkdirTracked(path.dirname(target))
        if (f.state === 'conflict') {
          const copy = at(o.backupDir, f.path)
          fs.mkdirSync(path.dirname(copy), { recursive: true })
          fs.copyFileSync(target, copy)
          backups.push([copy, target])
          out.backupDir = o.backupDir
          fs.copyFileSync(at(stage, f.path), target)
        } else {
          fs.copyFileSync(at(stage, f.path), target, fs.constants.COPYFILE_EXCL)
          createdFiles.push(target)
        }
      }
    for (const f of todo) (f.state === 'conflict' ? out.replaced : out.written).push(f.path)
  } catch (e) {
    const stuck: string[] = []
    const undo = (what: string, fn: () => void): void => {
      try {
        fn()
      } catch {
        stuck.push(what)
      }
    }
    for (const p of createdFiles) undo(p, () => fs.rmSync(p, { force: true }))
    for (const [copy, target] of backups) undo(target, () => fs.copyFileSync(copy, target))
    for (const d of [...createdDirs].reverse()) {
      try {
        fs.rmdirSync(d) // solo si quedó vacía: nunca se borra contenido ajeno
      } catch {
        /* no está vacía */
      }
    }
    const why = ((e as NodeJS.ErrnoException).code === 'ENOSPC' ? 'no queda espacio en el disco de destino' : (e as Error).message).replace(/.$/, '') + '.'
    if (stuck.length) throw new Error(`No se pudo reconstruir: ${why} Tampoco se pudo deshacer todo; revisa: ${stuck.slice(0, 5).join(', ')}. Copias en ${o.backupDir}.`)
    throw new Error(`No se pudo reconstruir: ${why} Se deshizo lo escrito: el destino quedó como estaba.`)
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
  }
  for (const rel of [...out.written, ...out.replaced, ...out.unchanged]) {
    if (sha256(fs.readFileSync(at(dest, rel))) === byPath.get(rel)!.sha256) out.verified++
    else out.errors.push(`«${rel}» no coincide con el original.`)
  }
  return out
}
