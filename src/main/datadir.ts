// Qué carpeta de datos usa esta ejecución. Las bases reales (%APPDATA%\mis-tareas) solo las abre la app empaquetada
// o un lanzador que lo pide con --datos-reales: ejecutar código a medio hacer no debe poder migrarlas.
import fs from 'fs'
import path from 'path'

/** Argumento (no variable de entorno: no se hereda a procesos hijos) con el que los lanzadores piden los datos reales. */
export const REAL_DATA_FLAG = '--datos-reales'

export interface DataDirInput {
  appData: string
  envDir?: string
  packaged: boolean
  devServer: boolean
  realFlag: boolean
}

export type DataDirChoice = { dir: string; real: boolean; error?: undefined } | { error: string }

/** Ruta comparable: resuelve enlaces y uniones del tramo que exista; Windows no distingue mayúsculas. */
function canonical(p: string): string {
  let head = path.resolve(p)
  const tail: string[] = []
  for (;;) {
    try {
      head = fs.realpathSync.native(head)
      break
    } catch {
      const parent = path.dirname(head)
      if (parent === head) break
      tail.unshift(path.basename(head))
      head = parent
    }
  }
  const full = path.join(head, ...tail)
  return process.platform === 'win32' ? full.toLowerCase() : full
}

const within = (child: string, parent: string): boolean => {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export function resolveDataDir(i: DataDirInput): DataDirChoice {
  const realDir = path.join(i.appData, 'mis-tareas')
  const devDir = path.join(i.appData, 'mis-tareas-dev')
  const isReal = (d: string): boolean => {
    const a = canonical(d)
    const b = canonical(realDir)
    return within(a, b) || within(b, a)
  }
  if (i.packaged) {
    const dir = i.envDir || realDir
    return { dir, real: isReal(dir) }
  }
  const allowed = i.realFlag && !i.devServer
  if (!i.envDir) return { dir: allowed ? realDir : devDir, real: allowed }
  const real = isReal(i.envDir)
  if (real && !allowed)
    return {
      error: `SHUTOKI_DATA_DIR apunta a los datos reales (${realDir}) y esta es una ejecución de desarrollo.\n\nQuita la variable o usa otra carpeta.`
    }
  return { dir: i.envDir, real }
}
