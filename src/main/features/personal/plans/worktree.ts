// Copia aislada (git worktree) para ejecutar un plan sin tocar el proyecto del usuario (Hito 4).
// Idea de dev/isolation.ts, pero sin `allowed()` de tareas ni Electron. Solo se borra lo que creó la app (carpeta bajo
// `.shutoki-worktrees/` y rama `shutoki/…`); nunca reset, clean ni checkout sobre el proyecto del usuario.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PersonalPlanChange } from '../../../../shared/types'
import { IDENT, gitx } from './gitx'
import { isSensitiveFile } from '../conversations/guard'
import { resolveInside } from '../conversations/paths'

export interface Work {
  dir: string
  branch: string
  /** Proyecto (raíz del repo) del que cuelga. */
  repo: string
  /** Foto del proyecto (con lo que aún no está confirmado): la copia sale de aquí y el diff se calcula contra ella. */
  baseSha: string
  /** HEAD del proyecto al crear la copia. */
  base: string
  /** Carpeta SIN Git: `repo` es un repositorio propio de la app (copia de esta carpeta); en la del usuario no se crea nada de Git. */
  plain?: string
}
export const WT_DIR = '.shutoki-worktrees'
const MAX_DIFF = 400_000

const safeSeg = (s: string): boolean => /^[\w.-]{1,80}$/.test(s)

/** Comprueba que es un repositorio con al menos un commit cuya raíz es exactamente la carpeta autorizada. */
export async function inspectRepo(root: string): Promise<{ ok: true; head: string; branch: string } | { ok: false; reason: string }> {
  try {
    const top = (await gitx(root, ['rev-parse', '--show-toplevel'])).stdout.trim()
    if (path.resolve(top).toLowerCase() !== path.resolve(root).toLowerCase()) return { ok: false, reason: 'El proyecto autorizado no es la raíz de su repositorio Git: la ejecución aislada necesita la raíz.' }
    const head = (await gitx(root, ['rev-parse', 'HEAD'])).stdout.trim()
    const branch = (await gitx(root, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim()
    return { ok: true, head, branch }
  } catch (e) {
    if (/no está instalado/i.test(String(e))) return { ok: false, reason: 'La ejecución aislada prepara su copia con Git y no está instalado. Para cambiar archivos sin ejecutar nada usa «Editar», que no lo necesita.' }
    return { ok: false, reason: /not a git repository/i.test(String(e)) ? 'El proyecto no es un repositorio Git.' : 'Este repositorio Git no tiene ningún commit todavía y la copia aislada sale del último. Haz un primer commit tú, o usa «Editar», que no usa Git.' }
  }
}

const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', 'target', 'bin', 'obj', '__pycache__', '.gradle', 'vendor', '.terraform', '.aws', '.ssh', 'dist', 'build', WT_DIR])
const MAX_FILES = 20_000
const MAX_BYTES = 300 * 1024 * 1024

/** ¿La carpeta no pertenece a ningún repositorio Git? (Un repositorio sin commits o una subcarpeta NO cuentan como «sin Git».) */
export async function isPlainFolder(root: string): Promise<boolean> {
  try {
    await gitx(root, ['rev-parse', '--git-dir'])
    return false
  } catch (e) {
    return /not a git repository/i.test(String(e))
  }
}

/**
 * Borra una carpeta de la app. Git deja sus objetos de solo lectura y en Windows (Node de Electron) eso hace fallar el borrado.
 * Nunca lanza: es limpieza, y no puede convertir un resultado correcto en un error. No sigue enlaces.
 */
function removeTree(dir: string): void {
  const unlock = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name)
      if (e.isDirectory()) unlock(full)
      else if (e.isFile()) fs.chmodSync(full, 0o666)
    }
  }
  try {
    if (!fs.existsSync(dir)) return
    unlock(dir)
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  } catch (e) {
    console.error('[planes] no se pudo borrar la copia temporal:', e instanceof Error ? e.message : e)
  }
}

/** Copia los archivos de una carpeta sin Git: sin dependencias, salidas, claves ni enlaces. */
function copyPlain(from: string, to: string): void {
  let files = 0
  let bytes = 0
  const walk = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
      const r = rel ? path.join(rel, e.name) : e.name
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name.toLowerCase())) walk(r)
      } else if (e.isFile() && !isSensitiveFile(r) && !/^\.env(\.|$)/i.test(e.name)) {
        bytes += fs.statSync(path.join(from, r)).size
        if (++files > MAX_FILES || bytes > MAX_BYTES) throw new Error('La carpeta es demasiado grande para prepararle una copia aislada sin Git. Usa «Editar», que cambia los archivos directamente.')
        fs.mkdirSync(path.join(to, path.dirname(r)), { recursive: true })
        fs.copyFileSync(path.join(from, r), path.join(to, r))
      }
    }
  }
  walk('')
}

const shadowOf = (base: string, planId: string): string => path.join(base, `plan-${planId.replace(/[^\w]/g, '').slice(0, 8)}`)

/**
 * Copia aislada para una carpeta sin Git: se crea un repositorio DE LA APP en `base` con una copia de los archivos, y sobre él se
 * trabaja como siempre (diff, comprobaciones en el sandbox, revisión). En la carpeta del usuario no se inicializa nada.
 */
export async function createPlainWork(root: string, planId: string, base: string): Promise<Work> {
  const shadow = shadowOf(base, planId)
  removeTree(shadow)
  fs.mkdirSync(shadow, { recursive: true })
  try {
    copyPlain(root, shadow)
    await gitx(shadow, ['init', '-q'])
    // los bytes tal cual: sin conversión de finales de línea entre la copia y la carpeta
    await gitx(shadow, ['config', 'core.autocrlf', 'false'])
    await gitx(shadow, ['add', '-A', '-f'], { timeout: 120_000 })
    await gitx(shadow, [...IDENT, 'commit', '--no-verify', '--allow-empty', '-q', '-m', 'Copia para un plan de Nexu'], { timeout: 120_000 })
    return { ...(await createWork(shadow, planId)), plain: root }
  } catch (e) {
    removeTree(shadow)
    throw e
  }
}

/** Lleva a la carpeta sin Git los archivos revisados. El llamador ya comprobó que no cambiaron desde la copia. */
export function applyPlain(w: Work, changes: PersonalPlanChange[]): void {
  if (!w.plain || !isOurs(w)) throw new Error('La copia aislada no es la creada por la aplicación.')
  // primero se resuelven todas las rutas: si una no es válida, no se escribe ninguna
  const ops = changes.map((c) => {
    const to = resolveInside(w.plain as string, c.path)
    if (c.status === 'A' && fs.existsSync(to)) throw new Error(`«${c.path}» ya existe en tu carpeta: no se sobrescribe.`)
    return { to, from: c.status === 'D' ? '' : path.join(w.dir, c.path) }
  })
  for (const o of ops) {
    if (!o.from) fs.rmSync(o.to, { force: true })
    else {
      fs.mkdirSync(path.dirname(o.to), { recursive: true })
      fs.copyFileSync(o.from, o.to)
    }
  }
}

/** De los indicados (rutas relativas con «/»), los que ya no están como en la foto: el usuario los tocó después. */
export async function changedSince(root: string, baseSha: string, rels: string[], repo = root): Promise<string[]> {
  // en un repositorio propio se compara por ruta (con sus finales de línea); en una copia de carpeta sin Git, byte a byte
  const how = (rel: string): string => (repo === root ? `--path=${rel}` : '--no-filters')
  const out: string[] = []
  for (const rel of rels) {
    const before = await gitx(repo, ['rev-parse', '--verify', '-q', `${baseSha}:${rel}`], { ok: [0, 1] }).then((r) => r.stdout.trim())
    const abs = path.join(root, rel)
    const now = fs.existsSync(abs) ? (await gitx(repo, ['hash-object', how(rel), '--', abs])).stdout.trim() : ''
    if (before !== now) out.push(rel)
  }
  return out
}

/**
 * Foto del árbol de trabajo (modificado, nuevo y borrado) como un commit SUELTO, con un índice temporal: no se mueve HEAD,
 * no se toca el índice ni ninguna rama del usuario. Lo ignorado por Git y los archivos sensibles sin seguimiento no entran.
 */
async function snapshotTree(repo: string, head: string): Promise<string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nexu-idx-'))
  const env = { GIT_INDEX_FILE: path.join(tmp, 'index') }
  try {
    await gitx(repo, ['read-tree', head], { env })
    const untracked = (await gitx(repo, ['ls-files', '--others', '--exclude-standard', '-z'], { env })).stdout.split('\0').filter(Boolean)
    await gitx(repo, ['add', '-A'], { env, timeout: 120_000 })
    const secret = untracked.filter((f) => isSensitiveFile(f) || /(^|\/)\.env(\.|$)/i.test(f))
    if (secret.length) await gitx(repo, ['rm', '--cached', '-q', '--', ...secret], { env })
    const tree = (await gitx(repo, ['write-tree'], { env })).stdout.trim()
    if (tree === (await gitx(repo, ['rev-parse', `${head}^{tree}`])).stdout.trim()) return head
    return (await gitx(repo, [...IDENT, 'commit-tree', tree, '-p', head, '-m', 'Foto para un plan de Nexu'])).stdout.trim()
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

export async function createWork(repo: string, planId: string): Promise<Work> {
  const short = planId.replace(/[^\w]/g, '').slice(0, 8)
  if (!safeSeg(short) || !short) throw new Error('Identificador de plan no válido.')
  const head = (await gitx(repo, ['rev-parse', 'HEAD'])).stdout.trim()
  const dir = path.join(repo, WT_DIR, `plan-${short}`)
  const branch = `shutoki/plan-${short}`
  fs.mkdirSync(path.join(repo, WT_DIR), { recursive: true })
  // la carpeta de copias no debe aparecer como «sin seguimiento» en el proyecto del usuario
  try {
    const ex = (await gitx(repo, ['rev-parse', '--git-path', 'info/exclude'])).stdout.trim()
    const file = path.isAbsolute(ex) ? ex : path.join(repo, ex)
    const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
    if (!cur.split(/\r?\n/).includes(`${WT_DIR}/`)) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.appendFileSync(file, `${cur && !cur.endsWith('\n') ? '\n' : ''}${WT_DIR}/\n`)
    }
  } catch {
    /* no crítico */
  }
  const baseSha = await snapshotTree(repo, head)
  await gitx(repo, ['worktree', 'add', '-b', branch, dir, baseSha], { timeout: 120_000 })
  return { dir, branch, repo, baseSha, base: head }
}

/** Solo se opera sobre una copia que la app creó: carpeta dentro de `.shutoki-worktrees` del repo y rama `shutoki/…`. */
export function isOurs(w: Work): boolean {
  const root = path.resolve(w.repo, WT_DIR).toLowerCase() + path.sep
  return path.resolve(w.dir).toLowerCase().startsWith(root) && /^shutoki\/plan-\w{1,12}$/.test(w.branch)
}

export interface Collected {
  changes: PersonalPlanChange[]
  /** Modos de archivo que no son normales (enlaces simbólicos, submódulos): nunca se aceptan. */
  special: string[]
  patch: string
  truncated: boolean
  diffHash: string
  stat: { files: number; additions: number; deletions: number }
}

/** Confirma lo hecho en la rama aislada (es SU rama) y calcula el diff contra la base. */
export async function collect(w: Work, plannedPaths: Set<string>): Promise<Collected> {
  if (!isOurs(w)) throw new Error('La copia aislada no es la creada por la aplicación.')
  await gitx(w.dir, ['add', '-A'])
  const st = (await gitx(w.dir, ['status', '--porcelain'])).stdout.trim()
  if (st) await gitx(w.dir, [...IDENT, 'commit', '--no-verify', '-m', 'Cambios del plan'])
  const raw = (await gitx(w.repo, ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', w.baseSha, w.branch])).stdout.split('\0')
  const changes: PersonalPlanChange[] = []
  const special: string[] = []
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const meta = raw[i]
    const file = raw[i + 1]
    const m = /^:(\d+) (\d+) \w+ \w+ ([A-Z])/.exec(meta)
    if (!m || !file) continue
    const status = (['M', 'A', 'D'].includes(m[3]) ? m[3] : '?') as PersonalPlanChange['status']
    if (m[1] === '120000' || m[2] === '120000' || m[1] === '160000' || m[2] === '160000') special.push(file)
    changes.push({ path: file, status, planned: plannedPaths.has(file) })
  }
  const num = (await gitx(w.repo, ['diff', '--numstat', '--no-renames', w.baseSha, w.branch])).stdout.split('\n').filter(Boolean)
  let add = 0
  let del = 0
  for (const l of num) {
    const [a, b] = l.split('\t')
    add += Number(a) || 0
    del += Number(b) || 0
  }
  const patch = (await gitx(w.repo, ['diff', '--binary', '--no-color', '--no-renames', w.baseSha, w.branch])).stdout
  const diffHash = createHash('sha256').update(patch).digest('hex').slice(0, 32)
  return { changes, special, patch: patch.length > MAX_DIFF ? patch.slice(0, MAX_DIFF) : patch, truncated: patch.length > MAX_DIFF, diffHash, stat: { files: changes.length, additions: add, deletions: del } }
}

/** Parche completo (sin recortar) para aplicarlo; su hash debe coincidir con el que revisó el usuario. */
export async function fullPatch(w: Work): Promise<{ patch: string; diffHash: string }> {
  if (!isOurs(w)) throw new Error('La copia aislada no es la creada por la aplicación.')
  const patch = (await gitx(w.repo, ['diff', '--binary', '--no-color', '--no-renames', w.baseSha, w.branch])).stdout
  return { patch, diffHash: createHash('sha256').update(patch).digest('hex').slice(0, 32) }
}

/** Aplica el parche como cambios SIN confirmar en el proyecto. Comprueba antes (`--check`); nunca confirma ni toca el índice. */
export async function applyPatch(w: Work, patch: string): Promise<void> {
  await gitx(w.repo, ['apply', '--check', '--whitespace=nowarn', '-'], { input: patch })
  await gitx(w.repo, ['apply', '--whitespace=nowarn', '-'], { input: patch })
}

/** Elimina la copia y la rama que creó la app. Si no es la suya, no hace nada. */
export async function removeWork(w: Work): Promise<void> {
  if (!isOurs(w)) return
  // la copia de una carpeta sin Git es toda de la app (repositorio incluido)
  if (w.plain) {
    if (path.basename(w.repo).startsWith('plan-') && path.resolve(w.repo) !== path.resolve(w.plain)) removeTree(w.repo)
    return
  }
  try {
    if (fs.existsSync(w.dir)) await gitx(w.repo, ['worktree', 'remove', '--force', w.dir], { timeout: 120_000 })
  } catch {
    /* si git no pudo, se deja la carpeta: nunca se borra a mano algo con enlaces */
  }
  try {
    await gitx(w.repo, ['worktree', 'prune'])
    await gitx(w.repo, ['branch', '-D', w.branch])
  } catch {
    /* la rama ya no existe */
  }
}
