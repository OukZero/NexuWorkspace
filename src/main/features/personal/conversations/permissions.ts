import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { PersonalAutonomy, PersonalConvAccess } from '../../../../shared/types'
import { listExclusions, normFolder, within } from '../activity/exclusions'
import { assertAuthorizable, getGuardEnv, sensitiveFileDeny, whyForbidden } from './guard'
import { canonicalDir, denyPattern, isInside, resolveInside } from './paths'
import { purgeDocsUnder } from '../../memory/scope'
import { deleteKnowledge, inTx, markPurge, purgeKnowledge } from '../projects/purge'

/**
 * Proyectos autorizados (global) y permiso efectivo de cada conversación. Solo corre en main: el renderer envía ids y
 * nunca rutas ni niveles efectivos. Regla: efectivo = mínimo(global, conversación); la autonomía nunca lo amplía.
 */
export type GlobalAccess = 'none' | PersonalConvAccess
const RANK: Record<GlobalAccess, number> = { none: 0, read: 1, write: 2 }
const LEVELS = Object.keys(RANK) as GlobalAccess[]
const MAX_NAME = 80

export interface AuthorizedProject {
  id: number
  name: string
  path: string
  access: GlobalAccess
  createdAt: number
  updatedAt: number
}

interface ProjectRow {
  id: number
  name: string
  path: string
  access: GlobalAccess
  created_at: number
  updated_at: number
}
const toProject = (r: ProjectRow): AuthorizedProject => ({ id: r.id, name: r.name, path: r.path, access: r.access, createdAt: r.created_at, updatedAt: r.updated_at })

export function createProjectRegistry(conn: DatabaseSync, now: () => number = Date.now) {
  const rows = () => conn.prepare('SELECT * FROM pai_projects ORDER BY name COLLATE NOCASE, id').all() as unknown as ProjectRow[]
  const must = (id: number): ProjectRow => {
    const r = conn.prepare('SELECT * FROM pai_projects WHERE id = ?').get(Number(id)) as ProjectRow | undefined
    if (!r) throw new Error('El proyecto no está registrado.')
    return r
  }
  const level = (v: unknown): GlobalAccess => {
    if (!LEVELS.includes(v as GlobalAccess)) throw new Error('El nivel de acceso no es válido.')
    return v as GlobalAccess
  }
  const nameOf = (v: unknown, fallback: string): string => {
    if (v === undefined || v === null || v === '') return fallback
    if (typeof v !== 'string') throw new Error('El nombre no es válido.')
    const s = v.replace(/\s+/g, ' ').trim()
    if (s.length > MAX_NAME) throw new Error(`El nombre es demasiado largo (máx. ${MAX_NAME}).`)
    return s || fallback
  }

  return {
    list: (): AuthorizedProject[] => rows().map(toProject),

    /** Registra una carpeta. La ruta se canonicaliza aquí; por defecto entra en solo lectura (nunca escritura implícita). */
    add(input: { path: unknown; name?: unknown; access?: unknown }): AuthorizedProject {
      const real = canonicalDir(input?.path)
      assertAuthorizable(real, getGuardEnv()) // ubicaciones sensibles: nunca, aunque el renderer lo pida
      const access = input.access === undefined ? 'read' : level(input.access)
      if (rows().some((r) => normFolder(r.path) === normFolder(real))) throw new Error('Esa carpeta ya está registrada.')
      const t = now()
      const r = conn.prepare('INSERT INTO pai_projects (name, path, access, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(nameOf(input.name, real.split(/[\\/]/).pop() || real), real, access, t, t)
      return toProject(must(Number(r.lastInsertRowid)))
    },

    /** Cambia el máximo global. Bajarlo recorta de inmediato a todas las conversaciones (el efectivo se calcula al usarlo). */
    setAccess(id: number, access: unknown): AuthorizedProject {
      must(id)
      const lvl = level(access)
      if (lvl === 'none') {
        // revocar: primero se bloquea el conocimiento derivado en la MISMA transacción que el permiso; luego se purga
        inTx(conn, () => {
          conn.prepare('UPDATE pai_projects SET access = ?, updated_at = ? WHERE id = ?').run(lvl, now(), Number(id))
          markPurge(conn, Number(id), now())
        })
        // la memoria documental también suelta lo que colgaba de esta carpeta (además se deniega al leer mientras el acceso sea «ninguno»)
        inTx(conn, () => purgeDocsUnder(conn, must(id).path))
        purgeKnowledge(conn, Number(id), now()) // si falla queda `purge_pending`: bloqueado y reintentable con recover()
      } else conn.prepare('UPDATE pai_projects SET access = ?, updated_at = ? WHERE id = ?').run(lvl, now(), Number(id))
      return toProject(must(id))
    },

    rename(id: number, name: unknown): AuthorizedProject {
      const cur = must(id)
      conn.prepare('UPDATE pai_projects SET name = ?, updated_at = ? WHERE id = ?').run(nameOf(name, cur.name), now(), cur.id)
      return toProject(must(id))
    },

    /** Quita el proyecto y su vínculo con todas las conversaciones. No borra nada del disco. */
    remove(id: number): void {
      const dir = must(id).path
      // 1) el permiso cae a «ninguno» y el conocimiento se bloquea a la vez; 2) borrado atómico de todo (conocimiento, vínculos, proyecto).
      // Si el paso 2 falla, el proyecto sigue sin acceso y con purga pendiente: nada es recuperable y se puede reintentar.
      inTx(conn, () => {
        conn.prepare("UPDATE pai_projects SET access = 'none', updated_at = ? WHERE id = ?").run(now(), Number(id))
        markPurge(conn, Number(id), now())
      })
      // antes de que el proyecto desaparezca (después ya no habría quien lo denegara al leer)
      inTx(conn, () => purgeDocsUnder(conn, dir))
      inTx(conn, () => {
        deleteKnowledge(conn, Number(id))
        conn.prepare('DELETE FROM pai_pi_repos WHERE project_id = ?').run(Number(id))
        conn.prepare('DELETE FROM pai_conv_projects WHERE project_id = ?').run(Number(id))
        conn.prepare('DELETE FROM pai_projects WHERE id = ?').run(Number(id))
      })
    }
  }
}

export type ProjectRegistry = ReturnType<typeof createProjectRegistry>

export interface EffectiveFolder {
  projectId: number
  name: string
  path: string
  /** min(global, conversación): el techo, no una autorización de escribir (ver `writeEnabled`). */
  access: PersonalConvAccess
  globalAccess: GlobalAccess
  requestedAccess: PersonalConvAccess
}

export interface EffectivePermissions {
  convId: string
  autonomy: PersonalAutonomy
  folders: EffectiveFolder[]
  skipped: { projectId: number; name: string; reason: string }[]
  /** Subcarpetas excluidas dentro de un proyecto autorizado: se deniegan lectura y escritura. */
  denyFolders: string[]
  /** Hasta F3.4 (planes aprobados) ninguna conversación puede modificar archivos, tampoco en «supervisada». */
  writeEnabled: false
  /** Argumentos para el proveedor (Claude Code): siempre modo plan y escritura denegada en todas las carpetas. */
  cli: { permissionMode: 'plan'; addDirs: string[]; deny: string[] }
}

export const minAccess = (a: GlobalAccess, b: GlobalAccess): GlobalAccess => (RANK[a] <= RANK[b] ? a : b)

/**
 * Carpetas de una conversación de TAREA con el acceso que el usuario les dio en la tarea (null si no es una). Ahí manda la
 * tarea; en el registro global solo pesan «sin acceso», las exclusiones de privacidad y las ubicaciones sensibles.
 */
type TaskFolders = (convId: string) => Array<{ path: string; access: PersonalConvAccess }> | null
let taskFolders: TaskFolders = () => null
export const setTaskFolderResolver = (fn: TaskFolders): void => void (taskFolders = fn)

/** Proyecto autorizado que es exactamente esa carpeta. */
export function projectAt(conn: DatabaseSync, folder: string): { id: number; name: string; path: string; access: GlobalAccess } | null {
  const rows = conn.prepare('SELECT id, name, path, access FROM pai_projects').all() as { id: number; name: string; path: string; access: GlobalAccess }[]
  return rows.find((r) => normFolder(r.path) === normFolder(folder)) ?? null
}

/**
 * Calcula el permiso efectivo de una conversación en este momento. Cada vez revalida el disco: si la ruta ya no existe o
 * resuelve a otro sitio (enlace cambiado, carpeta movida), o cae en una exclusión de privacidad, esa carpeta se omite.
 */
export function effectivePermissions(conn: DatabaseSync, convId: string): EffectivePermissions {
  const conv = conn.prepare('SELECT id, autonomy FROM pai_conversations WHERE id = ?').get(String(convId)) as { id: string; autonomy: PersonalAutonomy } | undefined
  const own = conv ? null : taskFolders(String(convId))
  if (!conv && own === null) throw new Error('La conversación no existe.')
  const links = conv
    ? (conn
        .prepare('SELECT cp.project_id, cp.access AS req, p.name, p.path, p.access AS global FROM pai_conv_projects cp JOIN pai_projects p ON p.id = cp.project_id WHERE cp.conv_id = ? ORDER BY p.id')
        .all(conv.id) as { project_id: number; req: PersonalConvAccess; name: string; path: string; global: GlobalAccess }[])
    : own!.flatMap((f) => {
        const p = projectAt(conn, f.path)
        return p ? [{ project_id: p.id, req: f.access, name: p.name, path: p.path, global: (p.access === 'none' ? 'none' : 'write') as GlobalAccess }] : []
      })
  const excluded = listExclusions(conn).filter((e) => e.kind === 'folder').map((e) => e.value)

  const folders: EffectiveFolder[] = []
  const skipped: EffectivePermissions['skipped'] = []
  const deny = new Set<string>(sensitiveFileDeny())
  const denyFolders = new Set<string>()
  const addDirs: string[] = []
  for (const l of links) {
    const skip = (reason: string): void => void skipped.push({ projectId: l.project_id, name: l.name, reason })
    const access = minAccess(l.global, l.req)
    if (access === 'none') {
      skip('sin permiso global')
      continue
    }
    let real: string
    try {
      real = canonicalDir(l.path)
    } catch {
      skip('la carpeta ya no existe o no es válida')
      continue
    }
    if (normFolder(real) !== normFolder(l.path)) {
      skip('la ruta ahora apunta a otro sitio')
      continue
    }
    const bad = whyForbidden(real, getGuardEnv())
    if (bad) {
      skip('ubicación sensible: no se puede autorizar')
      continue
    }
    if (excluded.some((x) => within(normFolder(real), x))) {
      skip('excluida por privacidad')
      continue
    }
    const pattern = denyPattern(real)
    if (!pattern) {
      skip('no se puede garantizar el solo lectura')
      continue
    }
    folders.push({ projectId: l.project_id, name: l.name, path: real, access: access as PersonalConvAccess, globalAccess: l.global, requestedAccess: l.req })
    addDirs.push(real)
    deny.add(pattern)
    // una exclusión de carpeta que cae DENTRO del proyecto no se puede dejar accesible
    for (const x of excluded) if (within(x, normFolder(real))) denyFolders.add(x)
  }
  for (const x of denyFolders) for (const tool of ['Edit', 'Read'] as const) {
    const p = denyPattern(x, tool)
    if (p) deny.add(p)
  }
  return {
    convId: conv?.id ?? String(convId),
    autonomy: conv?.autonomy ?? 'supervised',
    folders,
    skipped,
    denyFolders: [...denyFolders],
    writeEnabled: false,
    cli: { permissionMode: 'plan', addDirs, deny: [...deny] }
  }
}

/**
 * Autoriza una ruta que propone el modelo o el renderer. Devuelve la ruta real o lanza. La ruta puede ser absoluta (debe caer
 * dentro de una carpeta efectiva) o relativa a una de ellas. Escribir está siempre denegado hasta que exista un plan aprobado.
 */
export function authorizePath(eff: EffectivePermissions, input: unknown, need: 'read' | 'write'): string {
  if (need === 'write') throw new Error('Escribir no está permitido en una conversación: requiere un plan aprobado.')
  if (typeof input !== 'string' || !input.trim() || input.includes('\0')) throw new Error('La ruta no es válida.')
  const raw = input.trim()
  const absolute = /^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('/')
  let found: string | null = null
  for (const f of eff.folders) {
    try {
      if (absolute) {
        if (raw.split(/[\\/]+/).includes('..')) throw new Error('..')
        const real = resolveInside(f.path, relativeTo(f.path, raw))
        if (isInside(f.path, real)) found = real
      } else found = resolveInside(f.path, raw)
    } catch {
      /* esta carpeta no la admite: se prueba la siguiente */
    }
    if (found) break
  }
  if (!found) throw new Error('La ruta no está dentro de una carpeta autorizada para esta conversación.')
  const real = found
  if (eff.denyFolders.some((x) => within(normFolder(real), x))) throw new Error('La ruta está excluida por privacidad.')
  return real
}

/** Relativa de `abs` respecto a `root`; si `abs` queda fuera devuelve algo con «..», que `resolveInside` rechaza. */
function relativeTo(root: string, abs: string): string {
  const rel = path.relative(root, abs)
  return rel === '' ? '.' : rel
}
