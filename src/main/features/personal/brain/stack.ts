// Lectura del stack real de un proyecto a partir de sus manifiestos y lockfiles (Hito 9).
// PURO: recibe el contenido ya leído; no abre archivos, no ejecuta nada ni resuelve contra internet.
// Distingue lo pedido (`version`), lo resuelto por un lockfile (`installed`) y lo transitivo: nunca se mezclan.
import { parse as parseToml } from 'smol-toml'

export type Ecosystem = 'npm' | 'pypi' | 'maven' | 'nuget' | 'cargo' | 'runtime'
export type Scope = 'prod' | 'dev' | 'optional' | 'peer' | 'build' | 'test'
export interface StackDep {
  name: string
  version: string
  installed?: string
  ecosystem?: Ecosystem
  scope?: Scope
  file?: string
}
export interface LockedDep {
  name: string
  version: string
  ecosystem: Ecosystem
  scope?: Scope
}
export interface Stack {
  direct: StackDep[]
  transitive: LockedDep[]
  /** Lo que no se pudo leer del todo: se comunica, no se disimula. */
  notes: string[]
}
export interface StackFile {
  /** Ruta relativa con `/`. */
  rel: string
  content: string
}

const MAX_TRANSITIVE = 3000
const MAX_DIRECT = 600

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const NAME = /^[@A-Za-z0-9][\w.@/:+-]{0,200}$/
const SPEC = /^[\w.^~<>=!*|, :+\-()[\]$]{0,120}$/
const spec = (v: string): string => (SPEC.test(v) ? v.trim() : '')
const dirOf = (rel: string): string => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '')
const baseOf = (rel: string): string => rel.slice(rel.lastIndexOf('/') + 1).toLowerCase()
export const pyName = (s: string): string => s.toLowerCase().replace(/[-_.]+/g, '-')

// ───────────────────────── XML mínimo (pom, csproj, props) ─────────────────────────
interface Node {
  tag: string
  attrs: Record<string, string>
  kids: Node[]
  text: string
}
export function parseXml(src: string): Node {
  const root: Node = { tag: '', attrs: {}, kids: [], text: '' }
  const stack = [root]
  const clean = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[?!][^>]*>/g, '')
  const re = /<(\/?)([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g
  let m: RegExpExecArray | null
  let count = 0
  while ((m = re.exec(clean)) && count < 20_000) {
    const top = stack[stack.length - 1]
    if (m[5] !== undefined) {
      top.text += m[5].trim()
      continue
    }
    if (m[1]) {
      const at = stack.map((n) => n.tag).lastIndexOf(m[2])
      if (at > 0) stack.length = at
      continue
    }
    const attrs: Record<string, string> = {}
    for (const a of m[3].matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = a[2] ?? a[3]
    const node: Node = { tag: m[2], attrs, kids: [], text: '' }
    top.kids.push(node)
    count++
    if (!m[4] && stack.length < 40) stack.push(node)
  }
  return root
}
const kids = (n: Node | undefined, tag: string): Node[] => n?.kids.filter((k) => k.tag === tag) ?? []
const kid = (n: Node | undefined, tag: string): Node | undefined => kids(n, tag)[0]
const textOf = (n: Node | undefined, tag: string): string => kid(n, tag)?.text ?? ''

// ───────────────────────── Maven ─────────────────────────
function pom(file: StackFile, out: Stack): void {
  const p = kid(parseXml(file.content), 'project')
  if (!p) return void out.notes.push(`${file.rel}: no se pudo leer.`)
  const props: Record<string, string> = {}
  for (const k of kid(p, 'properties')?.kids ?? []) props[k.tag] = k.text
  const parent = kid(p, 'parent')
  props['project.version'] ??= textOf(p, 'version') || textOf(parent, 'version')
  const resolve = (v: string): string => {
    let cur = v
    for (let i = 0; i < 4 && cur.includes('${'); i++) cur = cur.replace(/\$\{([^}]+)\}/g, (all, k: string) => props[k] ?? all)
    return cur.includes('${') ? '' : cur
  }
  const managed = new Map<string, string>()
  let bom = ''
  for (const d of kids(kid(kid(p, 'dependencyManagement'), 'dependencies'), 'dependency')) {
    const key = `${textOf(d, 'groupId')}:${textOf(d, 'artifactId')}`
    managed.set(key, resolve(textOf(d, 'version')))
    if (key === 'org.springframework.boot:spring-boot-dependencies') bom = resolve(textOf(d, 'version'))
  }
  let spring = textOf(parent, 'groupId') === 'org.springframework.boot' ? resolve(textOf(parent, 'version')) : bom
  let usesSpring = !!spring
  for (const d of kids(kid(p, 'dependencies'), 'dependency')) {
    const group = textOf(d, 'groupId')
    const artifact = textOf(d, 'artifactId')
    const name = `${group}:${artifact}`
    if (!group || !artifact || !NAME.test(name)) continue
    if (group === 'org.springframework.boot') usesSpring = true
    const own = resolve(textOf(d, 'version'))
    const scope = textOf(d, 'scope')
    out.direct.push({
      name,
      // sin versión propia: la fija `dependencyManagement`; si la fija un padre externo no se puede saber aquí
      version: spec(own || managed.get(name) || ''),
      ecosystem: 'maven',
      scope: scope === 'test' ? 'test' : textOf(d, 'optional') === 'true' ? 'optional' : scope === 'provided' || scope === 'system' ? 'build' : 'prod',
      file: file.rel
    })
  }
  if (usesSpring) out.direct.push({ name: 'spring-boot', version: spec(spring), ecosystem: 'runtime', scope: 'prod', file: file.rel })
  const java = resolve(props['maven.compiler.release'] || props['java.version'] || props['maven.compiler.target'] || '')
  if (java) out.direct.push({ name: 'java', version: spec(java), ecosystem: 'runtime', scope: 'prod', file: file.rel })
  if (parent && !spring) out.notes.push(`${file.rel}: las versiones que hereda del POM padre no se resuelven.`)
  if (kid(p, 'profiles')) out.notes.push(`${file.rel}: las dependencias de perfiles Maven no se incluyen.`)
}

// ───────────────────────── Gradle (lectura por patrones: parcial a propósito) ─────────────────────────
const GRADLE_DEP = /\b(implementation|api|compileOnly|runtimeOnly|annotationProcessor|testImplementation|testRuntimeOnly|testCompileOnly)\b\s*\(?\s*["']([\w.-]+):([\w.-]+)(?::([^"':@]*))?[^"']*["']/g
function gradle(file: StackFile, out: Stack): void {
  const src = file.content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const m of src.matchAll(GRADLE_DEP)) {
    const version = m[4] ?? ''
    out.direct.push({ name: `${m[2]}:${m[3]}`, version: version.includes('$') ? '' : spec(version), ecosystem: 'maven', scope: m[1].startsWith('test') ? 'test' : m[1] === 'compileOnly' || m[1] === 'annotationProcessor' ? 'build' : 'prod', file: file.rel })
  }
  const boot = /id\s*\(?\s*["']org\.springframework\.boot["']\s*\)?\s*version\s*\(?\s*["']([\w.-]+)["']/.exec(src)
  if (boot) out.direct.push({ name: 'spring-boot', version: spec(boot[1]), ecosystem: 'runtime', scope: 'prod', file: file.rel })
  const java = /JavaLanguageVersion\.of\(\s*(\d{1,2})\s*\)|sourceCompatibility\s*=\s*(?:JavaVersion\.VERSION_)?["']?(\d{1,2})/.exec(src)
  if (java) out.direct.push({ name: 'java', version: java[1] ?? java[2], ecosystem: 'runtime', scope: 'prod', file: file.rel })
  out.notes.push(`${file.rel}: Gradle se lee por patrones; dependencias declaradas con lógica o variables pueden faltar.`)
}
function versionCatalog(file: StackFile, out: Stack): void {
  const t = parseToml(file.content) as Obj
  const versions = isObj(t.versions) ? t.versions : {}
  for (const v of Object.values(isObj(t.libraries) ? t.libraries : {})) {
    let name = ''
    let version = ''
    if (typeof v === 'string') {
      const [g, a, ver] = v.split(':')
      name = `${g}:${a}`
      version = ver ?? ''
    } else if (isObj(v)) {
      name = str(v.module) || `${str(v.group)}:${str(v.name)}`
      version = typeof v.version === 'string' ? v.version : isObj(v.version) ? str(versions[str(v.version.ref)]) : ''
    }
    if (NAME.test(name) && name.includes(':') && !name.startsWith(':')) out.direct.push({ name, version: spec(version), ecosystem: 'maven', file: file.rel })
  }
}
function gradleLock(file: StackFile, locked: Map<string, string>): void {
  for (const line of file.content.split(/\r?\n/)) {
    const m = /^([\w.-]+:[\w.-]+):([\w.+-]+)=/.exec(line)
    if (m) locked.set(m[1], m[2])
  }
}

// ───────────────────────── .NET ─────────────────────────
function csproj(file: StackFile, central: Map<string, string>, out: Stack): void {
  const p = kid(parseXml(file.content), 'Project')
  if (!p) return void out.notes.push(`${file.rel}: no se pudo leer.`)
  const refs = kids(p, 'ItemGroup').flatMap((g) => kids(g, 'PackageReference'))
  const isTest = refs.some((r) => r.attrs.Include === 'Microsoft.NET.Test.Sdk')
  for (const r of refs) {
    const name = r.attrs.Include ?? ''
    if (!NAME.test(name)) continue
    const own = r.attrs.VersionOverride ?? r.attrs.Version ?? textOf(r, 'Version')
    const version = own.includes('$(') ? '' : own || central.get(name.toLowerCase()) || ''
    out.direct.push({ name, version: spec(version), ecosystem: 'nuget', scope: isTest ? 'test' : 'prod', file: file.rel })
  }
  for (const g of kids(p, 'PropertyGroup')) {
    const frameworks = (textOf(g, 'TargetFramework') || textOf(g, 'TargetFrameworks')).split(';')
    for (const f of frameworks) {
      const m = /^(?:netcoreapp(\d+\.\d+)|net(\d+\.\d+))/.exec(f.trim())
      if (m) out.direct.push({ name: '.net', version: m[1] ?? m[2], ecosystem: 'runtime', scope: 'prod', file: file.rel })
    }
  }
}
function centralPackages(file: StackFile, out: Map<string, string>): void {
  const p = kid(parseXml(file.content), 'Project')
  for (const v of kids(p, 'ItemGroup').flatMap((g) => kids(g, 'PackageVersion'))) if (v.attrs.Include && v.attrs.Version) out.set(v.attrs.Include.toLowerCase(), v.attrs.Version)
}
function nugetLock(file: StackFile, direct: Map<string, string>, transitive: LockedDep[]): void {
  const deps = (JSON.parse(file.content) as Obj).dependencies
  if (!isObj(deps)) return
  for (const framework of Object.values(deps)) {
    if (!isObj(framework)) continue
    for (const [name, v] of Object.entries(framework)) {
      if (!isObj(v) || !NAME.test(name) || !str(v.resolved)) continue
      if (v.type === 'Direct') direct.set(name.toLowerCase(), str(v.resolved))
      else if (v.type !== 'Project') transitive.push({ name, version: str(v.resolved), ecosystem: 'nuget' })
    }
  }
}

// ───────────────────────── Node ─────────────────────────
const NPM_GROUPS: [string, Scope][] = [['dependencies', 'prod'], ['devDependencies', 'dev'], ['peerDependencies', 'peer'], ['optionalDependencies', 'optional']]
function packageJson(file: StackFile, out: Stack): void {
  const data = JSON.parse(file.content.replace(/^﻿/, '')) as Obj
  for (const [field, scope] of NPM_GROUPS) {
    for (const [name, v] of Object.entries(isObj(data[field]) ? (data[field] as Obj) : {})) if (NAME.test(name)) out.direct.push({ name, version: spec(str(v)), ecosystem: 'npm', scope, file: file.rel })
  }
  const node = isObj(data.engines) ? str(data.engines.node) : ''
  if (node) out.direct.push({ name: 'node.js', version: spec(node), ecosystem: 'runtime', scope: 'prod', file: file.rel })
}
const VERSION = /^\d{1,5}(\.\d{1,5}){0,3}[\w.+-]{0,60}$/
interface NpmLocked {
  /** Versión que usa la raíz. */
  root: Map<string, string>
  all: LockedDep[]
}
function addLocked(l: NpmLocked, name: string, version: string, root: boolean, scope?: Scope): void {
  if (!NAME.test(name) || !VERSION.test(version)) return
  if (root && !l.root.has(name)) l.root.set(name, version)
  l.all.push({ name, version, ecosystem: 'npm', scope })
}
function packageLock(file: StackFile, l: NpmLocked): void {
  const data = JSON.parse(file.content) as Obj
  if (isObj(data.packages)) {
    for (const [path, v] of Object.entries(data.packages)) {
      const at = path.lastIndexOf('node_modules/')
      if (at < 0 || !isObj(v) || v.link === true) continue
      const name = path.slice(at + 'node_modules/'.length)
      addLocked(l, name, str(v.version), at === 0, v.dev === true ? 'dev' : v.optional === true ? 'optional' : 'prod')
    }
  } else if (isObj(data.dependencies)) {
    for (const [name, v] of Object.entries(data.dependencies)) if (isObj(v)) addLocked(l, name, str(v.version), true, v.dev === true ? 'dev' : 'prod')
  }
}
/** pnpm: se leen `importers` (o la raíz antigua) para las directas y las claves de `packages`/`snapshots` para el resto. */
function pnpmLock(file: StackFile, l: NpmLocked): void {
  let section = ''
  let importer = ''
  let group = ''
  let dep = ''
  for (const line of file.content.split(/\r?\n/)) {
    if (!line.trim()) continue
    const indent = line.length - line.trimStart().length
    const body = line.trim()
    if (indent === 0) {
      section = body.replace(/:.*$/, '')
      importer = ''
      group = /^(dependencies|devDependencies|optionalDependencies)$/.test(section) ? section : ''
      continue
    }
    if (section === 'packages' || section === 'snapshots') {
      const m = indent === 2 ? /^['"]?\/?(@?[^@'"(\s]+(?:\/[^@'"(\s]+)?)[@/](\d[\w.+-]*)/.exec(body) : null
      if (m) addLocked(l, m[1], m[2], false)
      continue
    }
    const key = body.replace(/:(\s.*)?$/, '').replace(/^['"]|['"]$/g, '')
    const value = /:\s+(.+)$/.exec(body)?.[1]?.replace(/^['"]|['"]$/g, '') ?? ''
    if (section === 'importers') {
      if (indent === 2) importer = key
      else if (indent === 4) group = key
      else if (indent === 6) dep = key
      if (importer === '.' && indent === 6 && value) addLocked(l, key, value.split('(')[0], true)
      if (importer === '.' && indent === 8 && key === 'version' && group) addLocked(l, dep, value.split('(')[0], true)
    } else if (group) {
      if (indent === 2) {
        dep = key
        if (value) addLocked(l, key, value.split('(')[0], true)
      } else if (key === 'version') addLocked(l, dep, value.split('(')[0], true)
    }
  }
}
function yarnLock(file: StackFile, l: NpmLocked, declared: Map<string, string>): void {
  let names: { name: string; range: string }[] = []
  for (const line of file.content.split(/\r?\n/)) {
    if (line && !line.startsWith(' ') && !line.startsWith('#') && line.endsWith(':')) {
      names = line.slice(0, -1).split(/,\s*/).map((s) => {
        const e = s.replace(/^"|"$/g, '')
        const at = e.indexOf('@', 1)
        return { name: at > 0 ? e.slice(0, at) : e, range: at > 0 ? e.slice(at + 1).replace(/^npm:/, '') : '' }
      })
      continue
    }
    const v = /^ {2}version:?\s+"?([^"\s]+)"?/.exec(line)
    if (!v || !names.length || names[0].name === '__metadata') continue
    // la raíz usa la entrada cuyo rango coincide con el declarado en package.json
    const root = names.some((n) => declared.get(n.name) === n.range)
    addLocked(l, names[0].name, v[1], root)
    names = []
  }
}

// ───────────────────────── Python ─────────────────────────
const REQ = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*([<>=!~][^;#]*)?/
function requirement(line: string, file: string, scope: Scope, out: Stack): void {
  const m = REQ.exec(line.trim())
  if (m && NAME.test(m[1])) out.direct.push({ name: m[1], version: spec((m[2] ?? '').replace(/\s+/g, '')), ecosystem: 'pypi', scope, file })
}
function requirements(file: StackFile, out: Stack): void {
  const scope: Scope = /dev|test/.test(baseOf(file.rel)) ? 'dev' : 'prod'
  for (const raw of file.content.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').split(/\s--\w/)[0].trim()
    if (line && !line.startsWith('-')) requirement(line, file.rel, scope, out)
  }
}
function pyproject(file: StackFile, out: Stack): void {
  const data = parseToml(file.content) as Obj
  const project = isObj(data.project) ? data.project : {}
  for (const d of Array.isArray(project.dependencies) ? project.dependencies : []) requirement(str(d), file.rel, 'prod', out)
  for (const list of Object.values(isObj(project['optional-dependencies']) ? project['optional-dependencies'] : {})) for (const d of Array.isArray(list) ? list : []) requirement(str(d), file.rel, 'optional', out)
  const poetry = isObj(data.tool) && isObj(data.tool.poetry) ? data.tool.poetry : {}
  for (const [name, v] of Object.entries(isObj(poetry.dependencies) ? poetry.dependencies : {})) {
    if (name !== 'python' && NAME.test(name)) out.direct.push({ name, version: spec(typeof v === 'string' ? v : isObj(v) ? str(v.version) : ''), ecosystem: 'pypi', scope: 'prod', file: file.rel })
  }
}
/** poetry.lock, uv.lock y pdm.lock comparten `[[package]]` con nombre y versión. */
function pyLock(file: StackFile, locked: Map<string, string>): void {
  const list = (parseToml(file.content) as Obj).package
  for (const p of Array.isArray(list) ? list : []) if (isObj(p) && NAME.test(str(p.name)) && VERSION.test(str(p.version))) locked.set(pyName(str(p.name)), str(p.version))
}

// ───────────────────────── composición ─────────────────────────
export const LOCK_NAMES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'packages.lock.json', 'poetry.lock', 'uv.lock', 'pdm.lock', 'gradle.lockfile']
export const isStackManifest = (rel: string): boolean =>
  /(^|\/)(package\.json|pom\.xml|build\.gradle(\.kts)?|libs\.versions\.toml|directory\.packages\.props|pyproject\.toml|requirements[\w.-]*\.txt)$|\.(cs|fs|vb)proj$/i.test(rel)

export function readStack(files: StackFile[]): Stack {
  const out: Stack = { direct: [], transitive: [], notes: [] }
  const safe = (f: StackFile, fn: () => void): void => {
    try {
      fn()
    } catch {
      out.notes.push(`${f.rel}: no se pudo leer (formato no válido).`) // el error del parser puede citar el contenido
    }
  }
  const central = new Map<string, string>()
  for (const f of files) if (baseOf(f.rel) === 'directory.packages.props') safe(f, () => centralPackages(f, central))
  for (const f of files) {
    const b = baseOf(f.rel)
    safe(f, () => {
      if (b === 'package.json') packageJson(f, out)
      else if (b === 'pom.xml') pom(f, out)
      else if (b === 'build.gradle' || b === 'build.gradle.kts') gradle(f, out)
      else if (b === 'libs.versions.toml') versionCatalog(f, out)
      else if (/\.(cs|fs|vb)proj$/.test(b)) csproj(f, central, out)
      else if (b === 'pyproject.toml') pyproject(f, out)
      else if (/^requirements[\w.-]*\.txt$/.test(b)) requirements(f, out)
    })
  }

  // lockfiles: cada uno resuelve solo lo declarado en su carpeta o por debajo
  for (const f of files) {
    const b = baseOf(f.rel)
    if (!LOCK_NAMES.includes(b)) continue
    const dir = dirOf(f.rel)
    const under = (d: StackDep, eco: Ecosystem): boolean => d.ecosystem === eco && (d.file ?? '').startsWith(dir)
    safe(f, () => {
      if (b === 'package-lock.json' || b === 'pnpm-lock.yaml' || b === 'yarn.lock') {
        const l: NpmLocked = { root: new Map(), all: [] }
        const declared = new Map(out.direct.filter((d) => under(d, 'npm')).map((d) => [d.name, d.version]))
        if (b === 'package-lock.json') packageLock(f, l)
        else if (b === 'pnpm-lock.yaml') pnpmLock(f, l)
        else yarnLock(f, l, declared)
        for (const d of out.direct.filter((x) => under(x, 'npm'))) d.installed ??= l.root.get(d.name)
        out.transitive.push(...l.all.filter((x) => !declared.has(x.name)))
      } else if (b === 'packages.lock.json') {
        const direct = new Map<string, string>()
        nugetLock(f, direct, out.transitive)
        for (const d of out.direct.filter((x) => under(x, 'nuget'))) d.installed ??= direct.get(d.name.toLowerCase())
      } else {
        const locked = new Map<string, string>()
        const eco: Ecosystem = b === 'gradle.lockfile' ? 'maven' : 'pypi'
        if (eco === 'maven') gradleLock(f, locked)
        else pyLock(f, locked)
        const key = (n: string): string => (eco === 'pypi' ? pyName(n) : n)
        const mine = out.direct.filter((x) => under(x, eco))
        for (const d of mine) d.installed ??= locked.get(key(d.name))
        const names = new Set(mine.map((d) => key(d.name)))
        for (const [name, version] of locked) if (!names.has(name)) out.transitive.push({ name, version, ecosystem: eco })
      }
    })
  }

  const seen = new Set<string>()
  out.transitive = out.transitive.filter((d) => {
    const k = `${d.ecosystem}:${d.name}@${d.version}`
    return !seen.has(k) && !!seen.add(k)
  })
  if (out.transitive.length > MAX_TRANSITIVE) out.notes.push(`Dependencias transitivas recortadas a ${MAX_TRANSITIVE} de ${out.transitive.length}.`)
  out.transitive = out.transitive.slice(0, MAX_TRANSITIVE)
  if (out.direct.length > MAX_DIRECT) out.notes.push(`Dependencias directas recortadas a ${MAX_DIRECT}.`)
  out.direct = out.direct.slice(0, MAX_DIRECT)
  out.notes = [...new Set(out.notes)].slice(0, 20)
  return out
}
