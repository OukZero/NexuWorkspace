import { parse as parseToml } from 'smol-toml'
import type { AnalyzerResult, AnalysisWarning, RawItem } from '../contract'

/**
 * Analizador `tech` (F3.3.4, S3.2): tecnologías, dependencias y configuración a partir de manifiestos.
 * Función PURA: recibe el contenido ya leído y verificado por Main y devuelve un resultado; no abre archivos, no ejecuta
 * scripts ni código del manifiesto, no resuelve dependencias transitivas ni consulta Internet. Corre en el worker.
 *
 * Tres niveles de certeza, nunca mezclados:
 *  - observed: copiado tal cual de un campo del archivo (dependencia, versión declarada, nombre de script, opción de tsconfig).
 *  - derived:  calculado de forma determinista con una tabla fija a partir de una observación concreta (react → React). La
 *              evidencia va en la descripción. Confianza < 1: un nombre de paquete no prueba por sí solo el uso real.
 *  - inferred: heurística que NO se apoya en un campo del archivo (solo en su presencia o ausencia). Confianza baja y con
 *              la justificación en la descripción.
 * Los scripts se registran por NOMBRE: el comando puede contener credenciales y nunca se guarda ni se ejecuta.
 */

export interface TechInput {
  rel: string
  kind: string
  content: string
  hash: string
}

/** Tamaño máximo de un manifiesto (los reales rondan KB). Por encima: no se parsea; Main ya acotó la lectura a 5 MiB. */
const MAX_CHARS = 1_048_576
/** Margen bajo el tope por archivo de Main (500): si hay más se corta aquí y se declara `truncated`. */
const MAX_ITEMS = 480
const MAX_NAME = 200
const MAX_VALUE = 200

type Group = 'prod' | 'dev' | 'peer' | 'optional' | 'build' | string
const GROUP_TEXT: Record<string, string> = {
  prod: 'Dependencia directa de producción',
  dev: 'Dependencia directa de desarrollo',
  peer: 'Dependencia peer',
  optional: 'Dependencia opcional',
  build: 'Dependencia de construcción',
  workspace: 'Dependencia compartida del workspace'
}

// ───────────────────────── tablas fijas (derivación determinista) ─────────────────────────
type Cat = 'framework' | 'library' | 'build-tool' | 'language' | 'test-framework' | 'runtime' | 'package-manager' | 'linter' | 'orm'
const NPM_TECH: Record<string, [string, Cat]> = {
  react: ['React', 'framework'], next: ['Next.js', 'framework'], vue: ['Vue', 'framework'], nuxt: ['Nuxt', 'framework'],
  '@angular/core': ['Angular', 'framework'], svelte: ['Svelte', 'framework'], '@sveltejs/kit': ['SvelteKit', 'framework'],
  express: ['Express', 'framework'], fastify: ['Fastify', 'framework'], koa: ['Koa', 'framework'], '@nestjs/core': ['NestJS', 'framework'],
  electron: ['Electron', 'framework'], 'react-native': ['React Native', 'framework'], astro: ['Astro', 'framework'],
  vite: ['Vite', 'build-tool'], webpack: ['webpack', 'build-tool'], esbuild: ['esbuild', 'build-tool'], rollup: ['Rollup', 'build-tool'],
  tsup: ['tsup', 'build-tool'], turbo: ['Turborepo', 'build-tool'], nx: ['Nx', 'build-tool'], 'electron-vite': ['electron-vite', 'build-tool'],
  'electron-builder': ['electron-builder', 'build-tool'], typescript: ['TypeScript', 'language'],
  jest: ['Jest', 'test-framework'], vitest: ['Vitest', 'test-framework'], mocha: ['Mocha', 'test-framework'],
  '@playwright/test': ['Playwright', 'test-framework'], playwright: ['Playwright', 'test-framework'], cypress: ['Cypress', 'test-framework'],
  eslint: ['ESLint', 'linter'], prettier: ['Prettier', 'linter'], tailwindcss: ['Tailwind CSS', 'library'],
  prisma: ['Prisma', 'orm'], '@prisma/client': ['Prisma', 'orm'], typeorm: ['TypeORM', 'orm'], sequelize: ['Sequelize', 'orm'],
  mongoose: ['Mongoose', 'orm'], redux: ['Redux', 'library'], zustand: ['Zustand', 'library'], graphql: ['GraphQL', 'library']
}
const PY_TECH: Record<string, [string, Cat]> = {
  django: ['Django', 'framework'], flask: ['Flask', 'framework'], fastapi: ['FastAPI', 'framework'], starlette: ['Starlette', 'framework'],
  pytest: ['pytest', 'test-framework'], numpy: ['NumPy', 'library'], pandas: ['pandas', 'library'], torch: ['PyTorch', 'library'],
  tensorflow: ['TensorFlow', 'library'], sqlalchemy: ['SQLAlchemy', 'orm'], pydantic: ['Pydantic', 'library'], celery: ['Celery', 'library'],
  requests: ['Requests', 'library'], ruff: ['Ruff', 'linter'], black: ['Black', 'linter'], mypy: ['mypy', 'linter'], uvicorn: ['Uvicorn', 'library']
}
const RUST_TECH: Record<string, [string, Cat]> = {
  tokio: ['Tokio', 'library'], 'actix-web': ['Actix Web', 'framework'], axum: ['Axum', 'framework'], rocket: ['Rocket', 'framework'],
  serde: ['Serde', 'library'], diesel: ['Diesel', 'orm'], tauri: ['Tauri', 'framework'], clap: ['clap', 'library']
}
const PY_BACKENDS: Record<string, string> = {
  'poetry.core.masonry.api': 'Poetry', 'setuptools.build_meta': 'setuptools', 'hatchling.build': 'Hatch', 'flit_core.buildapi': 'Flit',
  'pdm.backend': 'PDM', 'maturin': 'Maturin'
}
const PY_TOOLS = new Set(['ruff', 'black', 'mypy', 'pytest', 'isort', 'setuptools', 'hatch', 'poetry', 'uv', 'pdm', 'flit', 'pylint', 'coverage'])
const TS_OPTIONS = [
  'target', 'module', 'moduleResolution', 'strict', 'jsx', 'lib', 'outDir', 'rootDir', 'baseUrl', 'allowJs', 'checkJs', 'composite', 'incremental',
  'noEmit', 'esModuleInterop', 'resolveJsonModule', 'isolatedModules', 'verbatimModuleSyntax', 'declaration', 'sourceMap', 'skipLibCheck',
  'noUncheckedIndexedAccess', 'noImplicitAny', 'useDefineForClassFields'
]

// ───────────────────────── emisión acotada ─────────────────────────
class Out {
  items: RawItem[] = []
  malformed = 0
  truncated = false
  private seen = new Set<string>()
  /** Añade un elemento; devuelve false si ya se alcanzó el tope (el resto se descarta y se declara `truncated`). */
  add(it: RawItem): boolean {
    const id = `${it.type}\u0000${it.local ?? it.name}`
    if (this.seen.has(id)) return true // misma identidad ya emitida (p. ej. react en dev y prod → una sola tecnología)
    if (this.items.length >= MAX_ITEMS) { this.truncated = true; return false }
    this.seen.add(id)
    this.items.push(it)
    return true
  }
  bad(): void { this.malformed++ }
  result(): AnalyzerResult {
    const warnings: AnalysisWarning[] = []
    if (this.malformed) warnings.push({ code: 'malformed-entry', count: this.malformed })
    if (this.truncated) warnings.push({ code: 'per-file-limit', count: 1 })
    // Un manifiesto leído con omisiones NUNCA se presenta como completo.
    const partial = this.malformed > 0 || this.truncated
    return { status: partial ? 'partial' : 'ok', items: this.items, relations: [], warnings, truncated: this.truncated }
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u001f\u007f]/
const okName = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= MAX_NAME && !CTRL.test(s)
const clip = (s: string, n = MAX_VALUE): string => (s.length > n ? s.slice(0, n) : s)
/** Valor escalar legible (nunca objetos grandes): cadenas acotadas, números y booleanos. */
function scalar(v: unknown): string | null {
  if (typeof v === 'string') return CTRL.test(v) ? null : clip(v)
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v) && v.length <= 20 && v.every((x) => typeof x === 'string' && !CTRL.test(x))) return clip(v.join(', '))
  return null
}

// ───────────────────────── JSON con comentarios (tsconfig) ─────────────────────────
/** Quita comentarios y comas finales fuera de las cadenas. Sin `eval` ni dependencias: es un recorrido carácter a carácter. */
export function stripJsonc(src: string): string {
  let o = ''
  let i = 0
  let lastSig = -1 // índice en `o` del último carácter significativo
  const n = src.length
  while (i < n) {
    const c = src[i]
    if (c === '"') {
      let j = i + 1
      while (j < n && src[j] !== '"') j += src[j] === '\\' ? 2 : 1
      o += src.slice(i, j + 1); lastSig = o.length - 1; i = j + 1
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++
    } else if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2
    } else {
      if ((c === '}' || c === ']') && lastSig >= 0 && o[lastSig] === ',') o = o.slice(0, lastSig) + o.slice(lastSig + 1)
      o += c
      if (!/\s/.test(c)) lastSig = o.length - 1
      i++
    }
  }
  return o
}

// ───────────────────────── package.json ─────────────────────────
function depItem(out: Out, group: Group, name: unknown, spec: unknown, file: string): void {
  if (!okName(name) || typeof spec !== 'string' || spec.length > MAX_VALUE || CTRL.test(spec)) return void out.bad()
  out.add({ origin: 'observed', type: 'dependency', name, version: spec, provenance: 'code', local: `${group}:${name}`, description: `${GROUP_TEXT[group] ?? 'Dependencia'} declarada en ${file}.` })
}
function techItem(out: Out, table: Record<string, [string, Cat]>, depName: string, group: Group, version: string): void {
  const t = Object.hasOwn(table, depName) ? table[depName] : undefined
  if (!t) return
  out.add({
    origin: 'derived', type: 'technology', name: t[0], version, provenance: 'code', confidence: 0.9, local: t[0],
    description: `Categoría: ${t[1]}. Derivado de la dependencia «${depName}» (${group}) declarada en el manifiesto.`
  })
}

function analyzePackageJson(data: Record<string, unknown>, out: Out): void {
  const file = 'package.json'
  if (okName(data.name)) out.add({ origin: 'observed', type: 'package', name: data.name, version: typeof data.version === 'string' ? clip(data.version) : '', provenance: 'code', description: 'Paquete npm declarado.' })
  if (data.type === 'module' || data.type === 'commonjs') out.add({ origin: 'observed', type: 'module-system', name: data.type === 'module' ? 'ESM' : 'CommonJS', provenance: 'code', description: `Campo «type» = ${data.type}.` })
  if (typeof data.packageManager === 'string') {
    const m = /^([a-z][a-z0-9-]*)@([^\s+]+)/i.exec(data.packageManager)
    if (m) out.add({ origin: 'observed', type: 'package-manager', name: m[1], version: clip(m[2]), provenance: 'code', description: 'Campo «packageManager».' })
    else out.bad()
  } else if (data.packageManager !== undefined) out.bad()
  if (data.workspaces !== undefined) out.add({ origin: 'observed', type: 'config', name: 'workspaces', provenance: 'code', description: 'El paquete declara «workspaces» (monorepo).' })

  // entrypoints declarados (se registra la ruta declarada; no se comprueba que exista)
  for (const f of ['main', 'module', 'types', 'browser'] as const) {
    const v = data[f]
    if (v === undefined) continue
    if (typeof v === 'string' && okName(v)) out.add({ origin: 'observed', type: 'entrypoint', name: v, provenance: 'code', local: f, description: `Campo «${f}».` })
    else if (f !== 'browser') out.bad()
  }
  if (typeof data.bin === 'string' && okName(data.bin)) out.add({ origin: 'observed', type: 'entrypoint', name: data.bin, provenance: 'code', local: 'bin', description: 'Campo «bin».' })
  else if (isObj(data.bin)) for (const [k, v] of Object.entries(data.bin).slice(0, 50)) okName(k) && okName(v) ? out.add({ origin: 'observed', type: 'entrypoint', name: v, provenance: 'code', local: `bin:${k}`, description: `Ejecutable «${k}».` }) : out.bad()
  if (typeof data.exports === 'string' && okName(data.exports)) out.add({ origin: 'observed', type: 'entrypoint', name: data.exports, provenance: 'code', local: 'exports', description: 'Campo «exports».' })
  else if (isObj(data.exports)) for (const k of Object.keys(data.exports).slice(0, 50)) okName(k) ? out.add({ origin: 'observed', type: 'entrypoint', name: k, provenance: 'code', local: `exports:${k}`, description: 'Subruta declarada en «exports».' }) : out.bad()

  // requisitos de ejecución explícitos
  let nodeEngine = false
  if (isObj(data.engines)) {
    for (const [k, v] of Object.entries(data.engines).slice(0, 20)) {
      if (okName(k) && typeof v === 'string' && v.length <= MAX_VALUE && !CTRL.test(v)) {
        out.add({ origin: 'observed', type: 'runtime-requirement', name: k, version: v, provenance: 'code', description: `Versión mínima/compatible declarada en «engines».` })
        if (k === 'node') nodeEngine = true
      } else out.bad()
    }
  } else if (data.engines !== undefined) out.bad()

  // scripts: solo el nombre (el comando puede llevar credenciales y jamás se ejecuta)
  if (isObj(data.scripts)) for (const k of Object.keys(data.scripts).slice(0, 100)) okName(k) ? out.add({ origin: 'observed', type: 'script', name: k, provenance: 'code', description: 'Script npm declarado (el comando no se almacena ni se ejecuta).' }) : out.bad()
  else if (data.scripts !== undefined) out.bad()

  // tecnologías derivadas e inferidas
  const groups: [string, Group][] = [['dependencies', 'prod'], ['devDependencies', 'dev'], ['peerDependencies', 'peer'], ['optionalDependencies', 'optional']]
  let ts = false
  for (const [field, group] of groups) {
    const v = data[field]
    if (v === undefined) continue
    if (!isObj(v)) { out.bad(); continue }
    for (const [n, s] of Object.entries(v)) {
      if (out.items.length >= MAX_ITEMS) { out.truncated = true; break }
      if (n === 'typescript') ts = true
      if (typeof s === 'string') techItem(out, NPM_TECH, n, group, clip(s))
    }
  }
  if (nodeEngine) out.add({ origin: 'derived', type: 'technology', name: 'Node.js', provenance: 'code', confidence: 0.9, local: 'Node.js', description: 'Categoría: runtime. Derivado de «engines.node».' })
  else out.add({ origin: 'inferred', type: 'technology', name: 'Node.js', provenance: 'inferred', confidence: 0.6, local: 'Node.js', description: 'Categoría: runtime. Inferido solo por la presencia de package.json; no declara «engines.node».' })
  if (!ts) out.add({ origin: 'inferred', type: 'technology', name: 'JavaScript', provenance: 'inferred', confidence: 0.5, local: 'JavaScript', description: 'Categoría: language. Inferido: manifiesto npm sin «typescript» declarado; no se examinó el código fuente.' })

  // dependencias al final: son lo más numeroso y lo primero que se recorta si hay exceso
  for (const [field, group] of groups) {
    const v = data[field]
    if (!isObj(v)) continue
    for (const [n, s] of Object.entries(v)) if (out.items.length < MAX_ITEMS) depItem(out, group, n, s, file); else { out.truncated = true; break }
  }
}

// ───────────────────────── tsconfig.json / jsconfig.json ─────────────────────────
function analyzeTsconfig(data: Record<string, unknown>, out: Out, isTs: boolean): void {
  if (isTs) out.add({ origin: 'derived', type: 'technology', name: 'TypeScript', provenance: 'code', confidence: 0.9, local: 'TypeScript', description: 'Categoría: language. Derivado de la existencia de un tsconfig.json (no declara la versión del compilador).' })
  else out.add({ origin: 'derived', type: 'technology', name: 'JavaScript', provenance: 'code', confidence: 0.9, local: 'JavaScript', description: 'Categoría: language. Derivado de la existencia de un jsconfig.json.' })
  if (data.extends !== undefined) {
    const s = scalar(data.extends)
    s ? out.add({ origin: 'observed', type: 'config', name: 'extends', provenance: 'code', description: `extends = ${s}` }) : out.bad()
  }
  if (isObj(data.compilerOptions)) {
    for (const k of TS_OPTIONS) {
      if (!Object.hasOwn(data.compilerOptions, k)) continue
      const s = scalar(data.compilerOptions[k])
      s !== null ? out.add({ origin: 'observed', type: 'config', name: `compilerOptions.${k}`, provenance: 'code', description: `compilerOptions.${k} = ${s}` }) : out.bad()
    }
    if (isObj(data.compilerOptions.paths)) out.add({ origin: 'observed', type: 'config', name: 'compilerOptions.paths', provenance: 'code', description: `${Object.keys(data.compilerOptions.paths).length} alias de ruta declarados.` })
  } else if (data.compilerOptions !== undefined) out.bad()
  if (Array.isArray(data.references)) out.add({ origin: 'observed', type: 'config', name: 'references', provenance: 'code', description: `${data.references.length} referencias de proyecto declaradas.` })
}

// ───────────────────────── requirements.txt ─────────────────────────
const REQ = /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(?:\[[^\]]*\])?\s*([^;#]*)/
function analyzeRequirements(text: string, out: Out): void {
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const start = i + 1
    let raw = lines[i]
    while (raw.endsWith('\\') && i + 1 < lines.length) raw = raw.slice(0, -1) + ' ' + lines[++i] // continuación de línea
    const line = raw.replace(/(^|\s)#.*$/, '').trim()
    if (!line) continue
    if (line.startsWith('-')) {
      // -r/-c/-e/--index-url…: directivas que este analizador no resuelve (no sigue otros archivos ni URLs)
      const m = /^(-r|-c|--requirement|--constraint)\s+(\S+)/.exec(line)
      if (m && !/^[a-z]+:\/\//i.test(m[2]) && okName(m[2])) out.add({ origin: 'observed', type: 'config', name: `include:${m[2]}`, provenance: 'code', line: start, description: 'Incluye otro archivo de requisitos; no se resuelve en este análisis.' })
      continue
    }
    const cut = line.split(/\s--\w/)[0].trim() // opciones por requisito (--hash=…)
    const m = REQ.exec(cut)
    if (!m || !okName(m[1])) { out.bad(); continue }
    const rest = m[2].trim()
    if (rest.startsWith('@')) { out.add({ origin: 'observed', type: 'dependency', name: m[1], version: '', provenance: 'code', line: start, local: `prod:${m[1].toLowerCase().replace(/[-_.]+/g, '-')}`, description: 'Dependencia directa de producción declarada en requirements.txt (por URL: no se almacena).' }); continue }
    if (rest.length > MAX_VALUE || (rest && !/^[<>=!~].*$/.test(rest))) { out.bad(); continue }
    out.add({ origin: 'observed', type: 'dependency', name: m[1], version: rest.replace(/\s+/g, ''), provenance: 'code', line: start, local: `prod:${m[1].toLowerCase().replace(/[-_.]+/g, '-')}`, description: 'Dependencia directa de producción declarada en requirements.txt.' })
    techItem(out, PY_TECH, m[1].toLowerCase().replace(/[-_.]+/g, '-'), 'prod', rest.replace(/\s+/g, ''))
  }
  out.add({ origin: 'derived', type: 'technology', name: 'Python', provenance: 'code', confidence: 0.9, local: 'Python', description: 'Categoría: language. Derivado de la existencia de requirements.txt.' })
  out.add({ origin: 'derived', type: 'technology', name: 'pip', provenance: 'code', confidence: 0.8, local: 'pip', description: 'Categoría: package-manager. Derivado de requirements.txt (formato de pip; otras herramientas también lo leen).' })
}

// ───────────────────────── TOML: pyproject.toml y Cargo.toml ─────────────────────────
function pep508(out: Out, s: unknown, group: Group, file: string): void {
  if (typeof s !== 'string') return void out.bad()
  const m = REQ.exec(s.trim())
  if (!m || !okName(m[1])) return void out.bad()
  const norm = m[1].toLowerCase().replace(/[-_.]+/g, '-')
  const rest = m[2].trim().replace(/\s+/g, '')
  if (rest.length > MAX_VALUE || (rest && !/^[<>=!~@]/.test(rest))) return void out.bad()
  const version = rest.startsWith('@') ? '' : rest
  out.add({ origin: 'observed', type: 'dependency', name: m[1], version, provenance: 'code', local: `${group}:${norm}`, description: `${GROUP_TEXT[group] ?? `Dependencia del grupo «${group.replace(/^[a-z]+:/, '')}»`} declarada en ${file}.` })
  techItem(out, PY_TECH, norm, group, version)
}

function analyzePyproject(data: Record<string, unknown>, out: Out): void {
  const file = 'pyproject.toml'
  const project = isObj(data.project) ? data.project : undefined
  const poetry = isObj(data.tool) && isObj(data.tool.poetry) ? data.tool.poetry : undefined
  const meta = project ?? poetry
  if (meta && okName(meta.name)) out.add({ origin: 'observed', type: 'package', name: meta.name, version: typeof meta.version === 'string' ? clip(meta.version) : '', provenance: 'code', description: 'Paquete Python declarado.' })
  if (project && typeof project['requires-python'] === 'string') out.add({ origin: 'observed', type: 'runtime-requirement', name: 'python', version: clip(project['requires-python'] as string), provenance: 'code', description: 'Campo «requires-python».' })
  if (isObj(data['build-system'])) {
    const bs = data['build-system']
    if (typeof bs['build-backend'] === 'string' && okName(bs['build-backend'])) {
      out.add({ origin: 'observed', type: 'build-tool', name: bs['build-backend'] as string, provenance: 'code', description: 'Campo «build-system.build-backend».' })
      const known = Object.hasOwn(PY_BACKENDS, bs['build-backend'] as string) ? PY_BACKENDS[bs['build-backend'] as string] : undefined
      if (known) out.add({ origin: 'derived', type: 'technology', name: known, provenance: 'code', confidence: 0.9, local: known, description: `Categoría: build-tool. Derivado de build-backend «${bs['build-backend'] as string}».` })
    }
    if (Array.isArray(bs.requires)) for (const r of bs.requires.slice(0, 50)) pep508(out, r, 'build', file)
    else if (bs.requires !== undefined) out.bad()
  }
  if (project) {
    if (Array.isArray(project.dependencies)) for (const d of project.dependencies.slice(0, 300)) pep508(out, d, 'prod', file)
    else if (project.dependencies !== undefined) out.bad()
    if (isObj(project['optional-dependencies'])) {
      for (const [g, list] of Object.entries(project['optional-dependencies']).slice(0, 30)) {
        if (!okName(g) || !Array.isArray(list)) { out.bad(); continue }
        for (const d of list.slice(0, 200)) pep508(out, d, `optional:${g}`, file)
      }
    }
    if (isObj(project.scripts)) for (const [k, v] of Object.entries(project.scripts).slice(0, 50)) okName(k) && okName(v) ? out.add({ origin: 'observed', type: 'entrypoint', name: v, provenance: 'code', local: `script:${k}`, description: `Script de consola «${k}».` }) : out.bad()
  }
  if (isObj(data['dependency-groups'])) {
    for (const [g, list] of Object.entries(data['dependency-groups']).slice(0, 30)) {
      if (!okName(g) || !Array.isArray(list)) { out.bad(); continue }
      for (const d of list.slice(0, 200)) if (typeof d === 'string') pep508(out, d, `group:${g}`, file) // las inclusiones {include-group} no se resuelven
    }
  }
  if (poetry) {
    const tables: [unknown, Group][] = [[poetry.dependencies, 'prod'], [poetry['dev-dependencies'], 'dev']]
    if (isObj(poetry.group)) for (const [g, v] of Object.entries(poetry.group).slice(0, 30)) tables.push([isObj(v) ? v.dependencies : undefined, `group:${g}`])
    for (const [tbl, group] of tables) {
      if (tbl === undefined) continue
      if (!isObj(tbl)) { out.bad(); continue }
      for (const [n, v] of Object.entries(tbl).slice(0, 300)) {
        const spec = typeof v === 'string' ? v : isObj(v) && typeof v.version === 'string' ? v.version : isObj(v) ? '' : null
        if (spec === null || !okName(n) || spec.length > MAX_VALUE) { out.bad(); continue }
        if (n === 'python') { out.add({ origin: 'observed', type: 'runtime-requirement', name: 'python', version: spec, provenance: 'code', description: 'Dependencia «python» de Poetry.' }); continue }
        out.add({ origin: 'observed', type: 'dependency', name: n, version: spec, provenance: 'code', local: `${group}:${n.toLowerCase().replace(/[-_.]+/g, '-')}`, description: `${GROUP_TEXT[group] ?? 'Dependencia de grupo'} declarada en ${file} (Poetry).` })
        techItem(out, PY_TECH, n.toLowerCase().replace(/[-_.]+/g, '-'), group, spec)
      }
    }
    if (isObj(poetry.scripts)) for (const [k, v] of Object.entries(poetry.scripts).slice(0, 50)) okName(k) && okName(v) ? out.add({ origin: 'observed', type: 'entrypoint', name: v, provenance: 'code', local: `script:${k}`, description: `Script de Poetry «${k}».` }) : out.bad()
    out.add({ origin: 'derived', type: 'technology', name: 'Poetry', provenance: 'code', confidence: 0.9, local: 'Poetry', description: 'Categoría: package-manager. Derivado de la sección [tool.poetry].' })
  }
  if (isObj(data.tool)) {
    for (const k of Object.keys(data.tool)) if (PY_TOOLS.has(k)) out.add({ origin: 'observed', type: 'config', name: `tool.${k}`, provenance: 'code', description: `Sección [tool.${k}] presente.` })
    if (isObj(data.tool.uv)) out.add({ origin: 'derived', type: 'technology', name: 'uv', provenance: 'code', confidence: 0.9, local: 'uv', description: 'Categoría: package-manager. Derivado de la sección [tool.uv].' })
  }
  out.add({ origin: 'derived', type: 'technology', name: 'Python', provenance: 'code', confidence: 0.9, local: 'Python', description: 'Categoría: language. Derivado de la existencia de pyproject.toml.' })
}

function analyzeCargo(data: Record<string, unknown>, out: Out): void {
  const file = 'Cargo.toml'
  if (isObj(data.package)) {
    const p = data.package
    if (okName(p.name)) out.add({ origin: 'observed', type: 'package', name: p.name, version: typeof p.version === 'string' ? clip(p.version) : '', provenance: 'code', description: 'Crate declarado.' })
    if (typeof p.edition === 'string') out.add({ origin: 'observed', type: 'config', name: 'edition', provenance: 'code', description: `edition = ${clip(p.edition, 20)}` })
    if (typeof p['rust-version'] === 'string') out.add({ origin: 'observed', type: 'runtime-requirement', name: 'rust', version: clip(p['rust-version'] as string), provenance: 'code', description: 'Campo «rust-version».' })
  }
  if (isObj(data.workspace)) out.add({ origin: 'observed', type: 'config', name: 'workspace', provenance: 'code', description: 'El manifiesto declara un workspace de Cargo.' })
  if (isObj(data.lib) && typeof data.lib.path === 'string' && okName(data.lib.path)) out.add({ origin: 'observed', type: 'entrypoint', name: data.lib.path, provenance: 'code', local: 'lib', description: 'Ruta de la biblioteca.' })
  if (Array.isArray(data.bin)) for (const b of data.bin.slice(0, 50)) isObj(b) && okName(b.name) ? out.add({ origin: 'observed', type: 'entrypoint', name: typeof b.path === 'string' && okName(b.path) ? b.path : (b.name as string), provenance: 'code', local: `bin:${b.name as string}`, description: `Ejecutable «${b.name as string}».` }) : out.bad()
  const tables: [unknown, Group][] = [[data.dependencies, 'prod'], [data['dev-dependencies'], 'dev'], [data['build-dependencies'], 'build'], [isObj(data.workspace) ? data.workspace.dependencies : undefined, 'workspace']]
  for (const [tbl, group] of tables) {
    if (tbl === undefined) continue
    if (!isObj(tbl)) { out.bad(); continue }
    for (const [n, v] of Object.entries(tbl).slice(0, 300)) {
      const spec = typeof v === 'string' ? v : isObj(v) ? (typeof v.version === 'string' ? v.version : v.workspace === true ? 'workspace' : '') : null
      if (spec === null || !okName(n) || spec.length > MAX_VALUE) { out.bad(); continue }
      out.add({ origin: 'observed', type: 'dependency', name: n, version: spec, provenance: 'code', local: `${group}:${n}`, description: `${GROUP_TEXT[group]} declarada en ${file}.` })
      techItem(out, RUST_TECH, n, group, spec)
    }
  }
  out.add({ origin: 'derived', type: 'technology', name: 'Rust', provenance: 'code', confidence: 0.9, local: 'Rust', description: 'Categoría: language. Derivado de la existencia de Cargo.toml.' })
  out.add({ origin: 'derived', type: 'technology', name: 'Cargo', provenance: 'code', confidence: 0.9, local: 'Cargo', description: 'Categoría: package-manager. Derivado de la existencia de Cargo.toml.' })
}

// ───────────────────────── despacho ─────────────────────────
const UNSUPPORTED: AnalyzerResult = { status: 'unsupported', items: [], relations: [], warnings: [], truncated: false }
const BAD: AnalyzerResult = { status: 'unparseable', items: [], relations: [], warnings: [], truncated: false }

/** Formatos con soporte real (parser disponible). El resto (go.mod, pom.xml, Pipfile, *.csproj…) se declara `unsupported`: no se finge entenderlo. */
export function analyzeTech(input: TechInput): AnalyzerResult {
  const base = (input.rel.split('/').pop() ?? '').toLowerCase()
  const fmt = base === 'package.json' ? 'package' : /^(ts|js)config(\..+)?\.json$/.test(base) ? 'tsconfig' : base === 'pyproject.toml' ? 'pyproject' : base === 'cargo.toml' ? 'cargo' : base === 'requirements.txt' ? 'requirements' : null
  if (!fmt) return UNSUPPORTED
  if (typeof input.content !== 'string' || input.content.length > MAX_CHARS) return { ...BAD, warnings: [{ code: 'size-limit', count: 1 }] }
  const text = input.content.charCodeAt(0) === 0xfeff ? input.content.slice(1) : input.content
  const out = new Out()
  try {
    if (fmt === 'requirements') analyzeRequirements(text, out) // vacío es válido: un requirements.txt sin líneas no declara dependencias
    else if (fmt === 'pyproject' || fmt === 'cargo') {
      const data = parseToml(text) as Record<string, unknown> // TOML vacío es válido (tabla vacía)
      fmt === 'pyproject' ? analyzePyproject(data, out) : analyzeCargo(data, out)
    } else {
      const data: unknown = JSON.parse(fmt === 'tsconfig' ? stripJsonc(text) : text) // JSON vacío NO es válido
      if (!isObj(data)) return BAD
      fmt === 'package' ? analyzePackageJson(data, out) : analyzeTsconfig(data, out, base.startsWith('ts'))
    }
  } catch {
    return BAD // sintaxis inválida (el mensaje del parser puede contener el contenido: no se propaga)
  }
  return out.result()
}
