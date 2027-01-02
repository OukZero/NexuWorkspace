// Proyecto activo de un mensaje (Hito 2). Puro: recibe los repos YA autorizados y decide; nunca elige «el primero» ni mezcla proyectos.
import { norm } from '../retriever'

export interface RepoRef {
  projectId: number
  name: string
  root: string
}
export type ResolvedBy = 'explicit' | 'conversation' | 'cwd' | 'message' | 'none'
export interface Resolution {
  projectId: number | null
  name: string
  by: ResolvedBy
  /** Por qué no hay proyecto (o por qué lo hay), sin contenido del mensaje. */
  reason: string
  /** Candidatos que quedaron en pie cuando hubo ambigüedad. */
  candidates: number[]
}
export interface ResolveInput {
  /** Repos registrados y autorizados AHORA (los demás no existen para el resolutor). */
  repos: RepoRef[]
  /** 1. Proyecto elegido por el usuario (id). */
  explicitId?: number | null
  /** 2. Proyectos de la conversación (ids). Si se indica la lista, los candidatos se limitan a ella. */
  convProjectIds?: number[]
  /** 3. Carpeta de trabajo de la sesión y/o nombre del proyecto de la tarea. */
  cwd?: string
  taskProject?: string
  /** 4. Texto del usuario. */
  message: string
}

const none = (reason: string, candidates: number[] = []): Resolution => ({ projectId: null, name: '', by: 'none', reason, candidates })
const hit = (r: RepoRef, by: ResolvedBy, reason: string): Resolution => ({ projectId: r.projectId, name: r.name, by, reason, candidates: [r.projectId] })

/** Ruta comparable: minúsculas, barras normales, sin barra final. */
export const normPath = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const within = (dir: string, root: string): boolean => dir === root || dir.startsWith(root + '/')

/** Nombres de proyecto citados en el texto (palabra completa; ≥3 caracteres para no casar con «a» o «de»). */
export function mentioned(message: string, repos: RepoRef[]): RepoRef[] {
  const t = ' ' + norm(message).replace(/[^a-z0-9_.-]+/g, ' ') + ' '
  return repos.filter((r) => {
    const n = norm(r.name).trim()
    return n.length >= 3 && t.includes(' ' + n + ' ')
  })
}

/** Orden de prioridad del Hito 2: explícito → conversación → carpeta de trabajo → referencias del mensaje → nada. */
export function resolveProject(i: ResolveInput): Resolution {
  const byId = new Map(i.repos.map((r) => [r.projectId, r]))
  if (i.explicitId != null) {
    // una elección explícita que ya no está autorizada NO cae a otro proyecto: eso sería elegir en su nombre
    const r = byId.get(i.explicitId)
    if (!r) return none('proyecto-elegido-no-disponible')
    if (i.convProjectIds && !i.convProjectIds.includes(r.projectId)) return none('proyecto-elegido-fuera-de-la-conversacion')
    return hit(r, 'explicit', 'elegido por el usuario')
  }
  // en una conversación personal solo cuentan los proyectos que se le concedieron
  const pool = i.convProjectIds ? i.repos.filter((r) => i.convProjectIds!.includes(r.projectId)) : i.repos
  if (i.convProjectIds) {
    if (pool.length === 1) return hit(pool[0], 'conversation', 'único proyecto de la conversación')
    // varios: se sigue con carpeta de trabajo y mensaje, pero solo entre ellos; si no desempatan, no se adivina
    if (!pool.length) return none('la-conversacion-no-tiene-proyectos-analizables')
  }
  if (i.cwd) {
    const d = normPath(i.cwd)
    // anidados: gana la raíz más profunda (la carpeta contiene a una y a otra; la más específica es la que se está tocando)
    const hits = pool.filter((r) => within(d, normPath(r.root))).sort((a, b) => normPath(b.root).length - normPath(a.root).length)
    if (hits.length) {
      const deepest = normPath(hits[0].root).length
      const tie = hits.filter((r) => normPath(r.root).length === deepest)
      if (tie.length === 1) return hit(tie[0], 'cwd', 'carpeta de trabajo dentro del proyecto')
      return none('carpeta-en-varios-proyectos', tie.map((r) => r.projectId))
    }
  }
  if (i.taskProject) {
    const n = norm(i.taskProject).trim()
    const t = pool.filter((r) => norm(r.name).trim() === n)
    if (t.length === 1) return hit(t[0], 'cwd', 'proyecto de la tarea')
  }
  const m = mentioned(i.message, pool)
  if (m.length === 1) return hit(m[0], 'message', 'proyecto citado en el mensaje')
  if (m.length > 1) return none('varios-proyectos-citados', m.map((r) => r.projectId))
  return none('sin-evidencia-suficiente', i.convProjectIds ? pool.map((r) => r.projectId) : [])
}
