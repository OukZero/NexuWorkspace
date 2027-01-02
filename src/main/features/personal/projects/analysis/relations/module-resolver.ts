import { createHash } from 'node:crypto'
import { isExcludedDir, isSensitivePath, underExcluded } from '../../discovery-rules'
import { stripJsonc } from '../analyzers/tech'
import type { Resolution, ResolverConfig } from './types'

/**
 * Resolución de módulos DETERMINISTA y pura (F3.3.4 S3.5). No toca disco: decide solo con el conjunto de rutas del catálogo.
 * Reglas (en este orden): esquemas ajenos → no soportado; `node:` → externo; relativas → sondeo de extensiones e `index`;
 * alias de `tsconfig` solo si la configuración es válida y soportada; el resto → paquete externo (jamás una dependencia interna).
 * Nunca se inventa un destino: varios candidatos → `ambiguous`; sin pruebas suficientes → `unverifiable`.
 */

/** Extensiones de código admitidas, en el orden en que se sondean (el orden no decide: varios candidatos = ambiguo). */
export const CODE_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'] as const
/** Un especificador con extensión JS puede referirse al fuente TS que lo genera (convención de TypeScript con ESM). */
const JS_TO_TS: Readonly<Record<string, readonly string[]>> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts']
}
const MAX_SPEC = 500

export interface PathIndex {
  /** Ruta exacta (sensible a mayúsculas) → existe en el catálogo. */
  has(rel: string): boolean
  /** Rutas del catálogo que coinciden ignorando mayúsculas. */
  ci(rel: string): string[]
}

/** Índice por ruta: O(1) por consulta (nada de recorrer el catálogo por cada importación). */
export function buildPathIndex(paths: Iterable<string>): PathIndex {
  const exact = new Set<string>()
  const lower = new Map<string, string[]>()
  for (const p of paths) {
    exact.add(p)
    const k = p.toLowerCase()
    const l = lower.get(k)
    if (l) l.push(p)
    else lower.set(k, [p])
  }
  return { has: (r) => exact.has(r), ci: (r) => lower.get(r.toLowerCase()) ?? [] }
}

export interface ResolveEnv {
  index: PathIndex
  /** ¿El catálogo está completo? Solo entonces la ausencia de un archivo es una prueba (`not-found`). */
  catalogComplete: boolean
  excludedRel: readonly string[]
}

const res = (status: Resolution['status'], target = '', detail = ''): Resolution => ({ status, target, detail })

/** Normaliza una ruta POSIX; devuelve `null` si sale de la raíz del repo. */
export function joinRel(baseDir: string, spec: string): string | null {
  const out: string[] = baseDir ? baseDir.split('/') : []
  for (const seg of spec.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(seg)
  }
  return out.join('/')
}

const dirOf = (rel: string): string => {
  const i = rel.lastIndexOf('/')
  return i < 0 ? '' : rel.slice(0, i)
}
const extOf = (p: string): string => {
  const base = p.slice(p.lastIndexOf('/') + 1)
  const i = base.lastIndexOf('.')
  return i <= 0 ? '' : base.slice(i).toLowerCase()
}

/** ¿No se puede afirmar nada sobre esta ruta porque el descubrimiento no la mira (excluida, sensible, carpeta ignorada)? */
function opaque(rel: string, env: ResolveEnv): boolean {
  return underExcluded(rel, env.excludedRel) || isSensitivePath(rel) || rel.split('/').slice(0, -1).some((s) => isExcludedDir(s))
}

/** Sondea una ruta base (sin resolver alias): archivo exacto, extensiones, `index.*`. */
function probe(base: string, env: ResolveEnv): Resolution {
  const { index } = env
  const ext = extOf(base)
  const files: string[] = []
  const add = (p: string): void => {
    if (index.has(p) && !files.includes(p)) files.push(p)
  }
  if (CODE_EXTS.includes(ext as (typeof CODE_EXTS)[number])) {
    add(base)
    const alt = JS_TO_TS[ext]
    if (alt) {
      const stem = base.slice(0, base.length - ext.length)
      for (const e of alt) add(stem + e)
    }
  } else {
    // con otra extensión (`.json`, `.css`…) cuenta el archivo exacto; sin extensión conocida también se sondea `nombre.ext`
    add(base)
    if (!files.length) for (const e of CODE_EXTS) add(base + e)
  }
  if (files.length === 1) return res('resolved', files[0])
  if (files.length > 1) return res('ambiguous', '', 'candidates')
  const dirs: string[] = []
  for (const e of CODE_EXTS) {
    const p = `${base}/index${e}`
    if (index.has(p)) dirs.push(p)
  }
  if (dirs.length === 1) return res('resolved', dirs[0])
  if (dirs.length > 1) return res('ambiguous', '', 'index-candidates')
  // sin coincidencia exacta: ¿existiría con otra capitalización? (en Windows/macOS funciona, en Linux no: no se adivina)
  const probes = [base, ...CODE_EXTS.map((e) => base + e), ...CODE_EXTS.map((e) => `${base}/index${e}`)]
  if (probes.some((p) => index.ci(p).length)) return res('not-found', '', 'case')
  if (opaque(base, env)) return res('unverifiable', '', 'excluded')
  return env.catalogComplete ? res('not-found') : res('unverifiable', '', 'catalog-incomplete')
}

/** Coincidencia de `paths` de tsconfig: un único `*` como máximo; gana el patrón con el prefijo más largo (como TypeScript). */
function matchPattern(pattern: string, spec: string): string | null {
  const star = pattern.indexOf('*')
  if (star < 0) return pattern === spec ? '' : null
  const pre = pattern.slice(0, star)
  const post = pattern.slice(star + 1)
  if (spec.length < pre.length + post.length || !spec.startsWith(pre) || !spec.endsWith(post)) return null
  return spec.slice(pre.length, spec.length - post.length)
}

export function resolveSpecifier(fromRel: string, spec: string, cfg: ResolverConfig, env: ResolveEnv): Resolution {
  if (!spec || spec.length > MAX_SPEC || /[\u0000-\u001f\u007f]/.test(spec) || spec.trim() !== spec) return res('unsupported', '', 'invalid-specifier')
  if (spec.includes('\\')) return res('unsupported', '', 'backslash')
  if (spec.startsWith('node:')) return res('external', '', 'builtin')
  // cualquier otro esquema (`http:`, `data:`, `file:`, `C:`…) no es un módulo del repo ni un paquete
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(spec)) return res('unsupported', '', 'scheme')
  if (spec.startsWith('/')) return res('unsupported', '', 'absolute')
  if (spec.startsWith('#')) return res('unsupported', '', 'package-imports')
  if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
    const base = joinRel(dirOf(fromRel), spec)
    if (base === null || base === '') return res('unsupported', '', 'outside-repo')
    return probe(base, env)
  }
  // especificador «bare»: alias de tsconfig, `baseUrl` o paquete
  if (cfg.state === 'invalid') return res('unverifiable', '', 'config-invalid')
  if (cfg.state === 'unsupported') return res('unverifiable', '', 'config-unsupported')
  if (cfg.state === 'unverifiable') return res('unverifiable', '', 'config-unreadable')
  if (cfg.state === 'valid') {
    let best: { len: number; targets: string[]; cap: string } | null = null
    for (const p of cfg.paths) {
      const cap = matchPattern(p.pattern, spec)
      if (cap === null) continue
      const len = p.pattern.indexOf('*') < 0 ? p.pattern.length + 1 : p.pattern.indexOf('*')
      if (!best || len > best.len) best = { len, targets: p.targets, cap }
    }
    if (best) {
      const root = cfg.baseUrl ?? cfg.dir
      const hits: Resolution[] = []
      for (const t of best.targets) {
        const base = joinRel(root, t.replace('*', best.cap))
        if (base === null) return res('unsupported', '', 'alias-outside-repo')
        const r = base === '' ? res('not-found') : probe(base, env)
        // como TypeScript, el primer destino del alias que resuelve gana; un ambiguo se informa tal cual
        if (r.status === 'resolved' || r.status === 'ambiguous') return { ...r, detail: r.detail || 'alias' }
        hits.push(r)
      }
      const open = hits.find((h) => h.status === 'unverifiable')
      return open ? res('unverifiable', '', open.detail) : res('not-found', '', 'alias')
    }
    if (cfg.baseUrl !== null) {
      const base = joinRel(cfg.baseUrl, spec)
      if (base) {
        const r = probe(base, env)
        if (r.status === 'resolved' || r.status === 'ambiguous') return { ...r, detail: r.detail || 'baseUrl' }
      }
    }
  }
  return res('external', '', 'package')
}

/**
 * Interpreta un `tsconfig.json` SOLO en lo que afecta a la resolución y SOLO si es determinista. `extends`, `rootDirs`, `rootDir`
 * con alias o formas inesperadas → `unsupported`; JSON roto → `invalid`. Nunca se ejecuta ni se evalúa nada.
 */
export function parseTsconfig(text: string, dir: string, fileHash: string): ResolverConfig {
  const mk = (state: ResolverConfig['state'], baseUrl: string | null = null, paths: ResolverConfig['paths'] = []): ResolverConfig => ({
    state,
    dir,
    baseUrl,
    paths,
    hash: createHash('sha256').update(`${state}\u0000${dir}\u0000${fileHash}`).digest('hex').slice(0, 24)
  })
  let data: unknown
  try {
    data = JSON.parse(stripJsonc(text))
  } catch {
    return mk('invalid')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return mk('invalid')
  const o = data as Record<string, unknown>
  if (o.extends !== undefined) return mk('unsupported')
  const co = o.compilerOptions
  if (co === undefined) return mk('valid')
  if (!co || typeof co !== 'object' || Array.isArray(co)) return mk('invalid')
  const c = co as Record<string, unknown>
  if (c.rootDirs !== undefined || c.moduleSuffixes !== undefined || c.customConditions !== undefined) return mk('unsupported')
  let baseUrl: string | null = null
  if (c.baseUrl !== undefined) {
    if (typeof c.baseUrl !== 'string' || c.baseUrl.includes('\\') || c.baseUrl.startsWith('/') || /^[A-Za-z]:/.test(c.baseUrl)) return mk('invalid')
    const b = joinRel(dir, c.baseUrl)
    if (b === null) return mk('unsupported') // sale del repo: no se sigue
    baseUrl = b
  }
  const paths: ResolverConfig['paths'] = []
  if (c.paths !== undefined) {
    if (!c.paths || typeof c.paths !== 'object' || Array.isArray(c.paths)) return mk('invalid')
    for (const [pattern, targets] of Object.entries(c.paths as Record<string, unknown>)) {
      if (!Array.isArray(targets) || !targets.length || (pattern.match(/\*/g)?.length ?? 0) > 1) return mk('invalid')
      const list: string[] = []
      for (const t of targets) {
        if (typeof t !== 'string' || t.includes('\\') || t.startsWith('/') || /^[A-Za-z]:/.test(t) || (t.match(/\*/g)?.length ?? 0) > 1) return mk('invalid')
        list.push(t)
      }
      paths.push({ pattern, targets: list })
    }
    if (paths.length > 200) return mk('unsupported')
  }
  return mk('valid', baseUrl, paths)
}

export const NO_CONFIG: ResolverConfig = { state: 'none', dir: '', baseUrl: null, paths: [], hash: 'none' }
