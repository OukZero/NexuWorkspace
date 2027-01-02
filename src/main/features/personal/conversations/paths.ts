import fs from 'node:fs'
import path from 'node:path'
import { normFolder, within } from '../activity/exclusions'

/**
 * Rutas de Personal AI: toda carpeta que entra o se usa pasa por aquí. El renderer y el modelo solo proponen texto;
 * esto lo convierte en una ruta real (sin `..`, sin enlaces que escapen, sin red) o lo rechaza.
 */
const MAX_PATH = 1000

/** Carpeta existente, absoluta, local (letra de unidad) y resuelta con `realpath`; nunca la raíz de una unidad. */
export function canonicalDir(input: unknown): string {
  if (typeof input !== 'string') throw new Error('La ruta no es válida.')
  const raw = input.trim()
  if (!raw || raw.length > MAX_PATH || raw.includes('\0')) throw new Error('La ruta no es válida.')
  if (raw.split(/[\\/]+/).includes('..')) throw new Error('La ruta no puede contener «..».')
  if (process.platform === 'win32') {
    // UNC (\\servidor\…), rutas de dispositivo (\\?\…) y relativas quedan fuera: el solo lectura no se puede garantizar
    if (!/^[A-Za-z]:[\\/]/.test(raw)) throw new Error('Solo se admiten carpetas locales con letra de unidad (no rutas de red ni relativas).')
  } else if (!path.isAbsolute(raw)) throw new Error('La ruta debe ser absoluta.')
  let real: string
  try {
    real = fs.realpathSync.native(path.resolve(raw))
    if (!fs.statSync(real).isDirectory()) throw new Error('no es carpeta')
  } catch {
    throw new Error('La carpeta no existe o no es accesible.')
  }
  if (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(real)) throw new Error('La carpeta apunta fuera de las unidades locales.')
  if (path.parse(real).root === real) throw new Error('No se puede autorizar la raíz de una unidad.')
  return real
}

/** ¿`candidate` es `root` o está dentro? Compara rutas ya canónicas, con límite de directorio y sin distinguir mayúsculas. */
export const isInside = (root: string, candidate: string): boolean => within(normFolder(candidate), normFolder(root))

/**
 * Ruta relativa → ruta real dentro de `root`, aunque el destino aún no exista (se resuelve el ancestro existente más cercano).
 * Rechaza absolutas, `..` y cualquier enlace/junction cuyo destino salga de `root`.
 */
export function resolveInside(root: string, rel: unknown): string {
  if (typeof rel !== 'string' || !rel.trim() || rel.includes('\0') || rel.length > MAX_PATH) throw new Error('La ruta no es válida.')
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel) || rel.startsWith('\\\\')) throw new Error('La ruta debe ser relativa a una carpeta autorizada.')
  if (rel.split(/[\\/]+/).includes('..')) throw new Error('La ruta no puede contener «..».')
  const realRoot = fs.realpathSync.native(root)
  let probe = path.resolve(realRoot, rel)
  const rest: string[] = []
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe)
    if (parent === probe) throw new Error('La ruta no es válida.')
    rest.unshift(path.basename(probe))
    probe = parent
  }
  const real = path.join(fs.realpathSync.native(probe), ...rest)
  if (!isInside(realRoot, real)) throw new Error('La ruta sale de la carpeta autorizada.')
  return real
}

/** Patrón de denegación de Claude Code para una carpeta: C:\a\b → Edit(//c/a/b/**). null si no es una unidad local. */
export function denyPattern(folder: string, tool: 'Edit' | 'Read' = 'Edit'): string | null {
  const p = path.resolve(folder).replace(/\\/g, '/')
  const m = /^([A-Za-z]):(\/.*)?$/.exec(p)
  if (!m) return null
  return `${tool}(//${m[1].toLowerCase()}${(m[2] ?? '').replace(/\/$/, '')}/**)`
}
