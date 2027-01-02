// «Editar» (Hito 15): el modelo crea y modifica archivos directamente, sin Git y sin ejecutar nada. Cada escritura pasa por aquí
// antes de hacerse: dentro de una carpeta con permiso de escritura, con copia de lo que se va a cambiar y comprobación al final.
// Sin Electron: lo usan el chat de tarea y el motor de conversaciones, y se prueba aislado.
import fs from 'node:fs'
import path from 'node:path'
import type { Intent } from '../../../../shared/intent'
import { isSensitiveFile } from './guard'
import { resolveInside } from './paths'

export const WRITE_TOOLS = ['Edit', 'MultiEdit', 'Write']
/** Nada que ejecute código, salga a la red o lance subagentes: «Editar» solo toca archivos. */
export const EDIT_BLOCKED = ['Bash', 'PowerShell', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task']

/**
 * Va delante de CADA mensaje: el CLI reanuda la sesión (y reutiliza el system prompt del primer turno), así que sin esto el
 * modelo sigue creyendo que está en el modo de un mensaje anterior.
 */
export const MODE_NOTE: Record<Exclude<Intent, 'plan'>, string> = {
  ask: 'Modo de ESTE mensaje: «Preguntar» (anula cualquier modo indicado antes en la conversación). En este turno solo puedes leer y analizar: no puedes crear, editar ni borrar archivos ni ejecutar comandos. Solo si te piden un cambio, indica que elijan «Editar» o «Planificar» en el selector; si es una pregunta, no menciones los modos.',
  edit: 'Modo de ESTE mensaje: «Editar» (anula cualquier modo indicado antes en la conversación, incluido «Preguntar» o «solo análisis»). SÍ puedes crear y modificar archivos con Write y Edit dentro de las carpetas con permiso de escritura; las carpetas nuevas se crean al escribir un archivo dentro. No puedes ejecutar comandos, instalar, compilar, probar, borrar ni usar Git: si hace falta, dilo y sugiere «Planificar». Para cambiar un archivo que ya existe usa Edit (reemplazar uno entero con Write requiere confirmación). Si una ruta queda fuera de tus permisos, no busques otra vía: di la ruta y qué acceso falta.'
}

export interface EditRoot {
  path: string
  access: 'read' | 'write'
}

export interface Verdict {
  kind: 'allow' | 'ask' | 'deny'
  file: string
  exists: boolean
  /** Por qué no se permite o por qué hay que preguntar ('' si se permite). */
  reason: string
  /** Denegado porque falta acceso a la ruta (no por el modo). */
  needsAccess?: boolean
}

const inside = (root: string, file: string): string | null => {
  const rel = path.relative(root, file)
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null
}

/** ¿Se puede hacer esta escritura? `roots` son las carpetas de la conversación con su acceso; la de solo lectura gana. */
export function decideWrite(tool: string, input: Record<string, unknown>, cwd: string, roots: EditRoot[]): Verdict {
  const raw = typeof input['file_path'] === 'string' ? (input['file_path'] as string) : ''
  const file = raw ? path.resolve(cwd, raw) : ''
  const exists = !!file && fs.existsSync(file)
  const deny = (reason: string, needsAccess = false): Verdict => ({ kind: 'deny', file, exists, reason, needsAccess })
  if (!WRITE_TOOLS.includes(tool)) return deny('En «Editar» solo se pueden crear y modificar archivos.')
  if (!file || raw.includes('\0')) return deny('La ruta no es válida.')
  const holding = roots.filter((r) => inside(path.resolve(r.path), file) !== null)
  if (!holding.length) return deny(`«${file}» está fuera de las carpetas autorizadas: hace falta permiso de escritura sobre su carpeta.`, true)
  if (holding.some((r) => r.access !== 'write')) return deny(`«${file}» está en una carpeta de solo lectura: hace falta permiso de escritura.`, true)
  try {
    const root = path.resolve(holding[0].path)
    resolveInside(root, inside(root, file)) // enlaces o junctions que saquen la escritura de la carpeta
  } catch {
    return deny(`«${file}» apunta fuera de la carpeta autorizada (enlace o junction).`, true)
  }
  if (isSensitiveFile(file) || file.split(/[\\/]/).some((s) => s.toLowerCase() === '.git')) return deny(`«${file}» es un archivo protegido (claves, .env o datos de Git).`)
  if (exists && tool === 'Write') return { kind: 'ask', file, exists, reason: 'Reemplaza por completo un archivo que ya existe.' }
  return { kind: 'allow', file, exists, reason: '' }
}

/** Registro de un turno de edición: autoriza, guarda la copia de lo que se va a cambiar y comprueba al final. */
export function createEditSession(o: { cwd: string; roots: EditRoot[]; backupDir: string }) {
  const touched = new Map<string, string>() // archivo -> copia previa ('' si no existía)
  const rejected = new Map<string, Verdict>()
  let n = 0
  return {
    decide(tool: string, input: Record<string, unknown>): Verdict {
      const v = decideWrite(tool, input, o.cwd, o.roots)
      if (v.kind === 'deny' && v.file) rejected.set(v.file, v)
      return v
    },
    /** Se llama justo antes de permitir la escritura. Lanza si no se puede guardar la copia: sin copia no se pisa nada. */
    allow(v: Verdict): void {
      if (touched.has(v.file)) return
      let copy = ''
      if (fs.existsSync(v.file)) {
        fs.mkdirSync(o.backupDir, { recursive: true })
        copy = path.join(o.backupDir, `${++n}-${path.basename(v.file)}`)
        fs.copyFileSync(v.file, copy)
      }
      touched.set(v.file, copy)
      rejected.delete(v.file)
    },
    reject(v: Verdict, reason: string): void {
      rejected.set(v.file, { ...v, kind: 'deny', reason })
    },
    /** Resumen comprobado en disco, no lo que diga el modelo. */
    report(): string {
      const done: string[] = []
      for (const [file, copy] of touched) {
        if (!fs.existsSync(file)) done.push(`- no se escribió: ${file}`)
        else if (!copy) done.push(`- creado: ${file}`)
        else done.push(fs.readFileSync(file).equals(fs.readFileSync(copy)) ? `- sin cambios: ${file}` : `- modificado: ${file}`)
      }
      const lines = done.length ? [`Editar · comprobado en disco (${done.length}). No se ejecutó código.`, ...done.slice(0, 40)] : ['Editar · no se escribió ningún archivo.']
      if (done.length > 40) lines.push(`… y ${done.length - 40} más.`)
      for (const v of [...rejected.values()].slice(0, 10)) lines.push(`- no permitido: ${v.reason}`)
      if ([...rejected.values()].some((v) => v.needsAccess)) lines.push('Para permitirlo, da permiso de escritura sobre esa carpeta (tarea: «Editar tarea»; conversación: panel lateral) y vuelve a pedirlo. No se amplió ningún permiso.')
      if ([...touched.values()].some(Boolean)) lines.push(`Copia de los archivos anteriores: ${o.backupDir}`)
      return lines.join('\n')
    }
  }
}

export type EditSession = ReturnType<typeof createEditSession>
