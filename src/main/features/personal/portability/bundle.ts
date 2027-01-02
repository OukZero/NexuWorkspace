// Formato `nexu.knowledge` (Hito 6): generación de los documentos del paquete y validación estricta al leerlo.
import type { KxFileEntry, KxItemKind, KxMode } from '../../../../shared/types'
import { type Item, type Link, type Snapshot, LIMITS } from './collect'
import { PackageError, PROJECT_ZIP_LIMITS, readZip, sha256, writeZip, ZIP_LIMITS } from './container'
import { checkPaths } from './restore'
import { BRAIN_FILE, type BrainPack, parseBrain } from './brain'

export const FORMAT = 'nexu.knowledge'
export const SCHEMA_VERSION = 1
/** Los paquetes con archivos originales usan la versión 2; los de solo conocimiento siguen en la 1 para no romper instalaciones antiguas. */
export const PROJECT_SCHEMA = 2
export const FILES_INDEX = 'project/files.json'
const BLOB = /^blobs\/[0-9a-f]{64}$/
/** Versión mínima de lector que puede interpretar un paquete generado aquí. */
export const MIN_READER = 1

export interface Manifest {
  format: typeof FORMAT
  schemaVersion: number
  minReaderVersion: number
  exportId: string
  createdAt: number
  mode: KxMode
  generator: string
  project: { logicalId: string; name: string; packageVersion: string; analyzedAt: number; analysisState: string; fingerprint: string }
  provenance: string
  encryption: { note: string }
  inventory: { path: string; bytes: number }[]
  counts: Record<string, number>
  /** Exportación anterior del mismo proyecto desde esta instalación y qué cambió desde entonces. */
  previous?: { exportId: string; createdAt: number; added: string[]; modified: string[]; removed: string[] }
}

export interface Model {
  project?: { entries: KxFileEntry[]; blobs: Map<string, Buffer> }
  previous?: Manifest['previous']
  exportId: string
  createdAt: number
  mode: KxMode
  appVersion: string
  name: string
  logicalId: string
  packageVersion: string
  snap: Snapshot
  items: Item[]
  links: Link[]
  brain?: BrainPack
  findings: string[]
  warnings: string[]
}

const BASIS_TEXT: Record<string, string> = {
  'verified-code': 'verificado en el código',
  'user-confirmed': 'confirmado por el usuario',
  derived: 'derivado de evidencia',
  inferred: 'inferido',
  unknown: 'desconocido',
  outdated: 'desactualizado'
}
const NONE = '_Sin información suficiente en NexuWorkspace: no se puede reconstruir esta parte a partir del paquete._'
const bullet = (list: string[]): string => (list.length ? list.map((l) => `- ${l.replace(/\s*\n\s*/g, ' ')}`).join('\n') : NONE)
const doc = (title: string, ...sections: [string, string][]): string => `# ${title}\n\n${sections.map(([h, b]) => `## ${h}\n\n${b}`).join('\n\n')}\n`
const json = (v: unknown): string => JSON.stringify(v, null, 2) + '\n'
const tag = (i: Item): string => `${i.text} _(${BASIS_TEXT[i.basis]})_`
const day = (t: number): string => (t ? new Date(t).toISOString().slice(0, 10) : 's/f')

const INTEGRATIONS: [RegExp, string][] = [
  [/^electron/, 'Aplicación de escritorio (Electron)'], [/(octokit|^@actions\/)/, 'GitHub'], [/(telegram)/, 'Telegram'], [/(openai)/, 'OpenAI'],
  [/(anthropic)/, 'Anthropic'], [/(aws-sdk|^@aws-)/, 'AWS'], [/(^pg$|postgres)/, 'PostgreSQL'], [/(mysql)/, 'MySQL'], [/(mongo)/, 'MongoDB'], [/(redis)/, 'Redis'],
  [/(stripe)/, 'Stripe'], [/(sentry)/, 'Sentry'], [/(firebase)/, 'Firebase'], [/(supabase)/, 'Supabase']
]

const dirOf = (p: string): string => (p.includes('/') ? p.split('/').slice(0, p.startsWith('src/') ? 3 : 1).join('/').replace(/\/[^/]*\.[^/]*$/, '') : '(raíz)')

function modules(s: Snapshot): { name: string; files: number; symbols: string[] }[] {
  const m = new Map<string, { files: number; symbols: string[] }>()
  for (const f of s.files) {
    const d = m.get(dirOf(f.path)) ?? { files: 0, symbols: [] }
    d.files++
    m.set(dirOf(f.path), d)
  }
  for (const y of s.symbols) {
    const d = m.get(dirOf(y.file))
    if (d && d.symbols.length < 12 && !d.symbols.includes(y.name)) d.symbols.push(y.name)
  }
  return [...m.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)).slice(0, 40)
}

function moduleEdges(s: Snapshot): string[] {
  const n = new Map<string, number>()
  for (const i of s.imports) {
    if (!i.to) continue
    const [a, b] = [dirOf(i.from), dirOf(i.to)]
    if (a !== b) n.set(`${a} → ${b}`, (n.get(`${a} → ${b}`) ?? 0) + 1)
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([k, v]) => `${k} (${v} importaciones)`)
}

function documents(m: Model): Map<string, string> {
  const s = m.snap
  const of = (...kinds: KxItemKind[]): Item[] => m.items.filter((i) => kinds.includes(i.kind))
  const confirmed = of('fact', 'decision').filter((i) => i.status === 'active')
  const byTopic = (re: RegExp): string[] => confirmed.filter((i) => re.test(i.text)).map(tag)
  const tech = s.technologies.map((t) => `${t.name} _(${BASIS_TEXT[t.basis]})_`)
  const mods = modules(s).map((d) => `**${d.name}** — ${d.files} archivos${d.symbols.length ? `; declara: ${d.symbols.join(', ')}` : ''} _(derivado de evidencia)_`)
  const out = new Map<string, string>()
  out.set('project/overview.md', doc(`${m.name} — visión general`,
    ['Estado de origen', `Análisis del ${day(s.analyzedAt)} (${s.state}). ${s.files.length} archivos catalogados${s.truncated ? ' (muestra truncada)' : ''}.`],
    ['Tecnologías', bullet(tech)],
    ['Conocimiento confirmado', bullet(confirmed.slice(0, 30).map(tag))]))
  out.set('project/architecture.md', doc(`${m.name} — arquitectura`,
    ['Módulos (por carpeta)', bullet(mods)],
    ['Dependencias entre módulos (importaciones estáticas)', bullet(moduleEdges(s))],
    ['Resumen acumulado', bullet(of('summary').map(tag))],
    ['Decisiones de diseño confirmadas', bullet(of('decision').filter((i) => i.status === 'active').map(tag))],
    ['Límites', 'Las responsabilidades de cada módulo solo constan si aparecen en el conocimiento confirmado; no se deducen del nombre de las carpetas.']))
  out.set('knowledge/confirmed-facts.json', json(of('fact')))
  out.set('knowledge/decisions.json', json(of('decision')))
  out.set('knowledge/project-summaries.json', json(of('summary')))
  out.set('knowledge/architecture-knowledge.json', json({ technologies: s.technologies, entrypoints: s.entrypoints, modules: modules(s) }))
  out.set('knowledge/observations.json', json(of('observation')))
  out.set('knowledge/relationships.json', json(m.links))
  if (m.brain?.items.length) out.set(BRAIN_FILE, json(m.brain))
  out.set('knowledge/pending-proposals.json', json(of('proposal')))
  out.set('knowledge/history.json', json(of('history')))
  const hist = of('history').sort((a, b) => a.createdAt - b.createdAt)
  out.set('history/evolution.md', doc(`${m.name} — evolución`, ['Cambios registrados', bullet(hist.map((i) => `${day(i.createdAt)} · ${i.text}`))]))
  out.set('history/technical-decisions.md', doc(`${m.name} — decisiones técnicas`, ['Vigentes y reemplazadas', bullet(of('decision').map((i) => `${day(i.createdAt)} · ${tag(i)}`))]))
  out.set('history/unresolved-issues.md', doc(`${m.name} — pendientes`,
    ['Propuestas sin confirmar (NO son hechos)', bullet(of('proposal').map(tag))],
    ['Planes fallidos o sin terminar', bullet(hist.filter((i) => /plan:(failed|error|cancelled|stale|interrupted)/.test(i.status)).map((i) => i.text))]))

  // ── Estructura legible por máquina: la usa la comparación V1/V2 incluso en el modo «solo conocimiento» ──
  const minimal = { ...s, technologies: [], entrypoints: [], scripts: [], headings: [] }
  out.set('project/structure.json', json({ ...(m.mode !== 'knowledge' ? s : minimal), dependencies: undefined }))
  out.set('project/dependencies.json', json(s.dependencies))
  if (m.mode !== 'knowledge') {
    out.set('project/execution-flows.md', doc(`${m.name} — flujos`,
      ['Aviso', 'Flujo ESTÁTICO derivado de las importaciones; no es una ejecución observada.'],
      ['Puntos de entrada declarados', bullet(s.entrypoints.map((e) => `${e.name} (${e.file})`))],
      ['Recorrido entre módulos', bullet(moduleEdges(s))],
      ['Flujos de datos y comunicación entre capas confirmados', bullet(byTopic(/flujo|ipc|canal|contrato|capa|comunica|evento|api/i))]))
    out.set('project/business-logic.md', doc(`${m.name} — lógica de negocio`, ['Conocimiento confirmado por el usuario', bullet(confirmed.map(tag))], ['Lo que no consta', 'El código no se analiza semánticamente: las reglas no confirmadas por el usuario no figuran aquí.']))
    out.set('project/conventions.md', doc(`${m.name} — convenciones`, ['Convenciones y patrones', bullet(byTopic(/convenci|siempre|nunca|usa|patr[oó]n|estilo|nombr|preferimos|evita/i))]))
    const integ = s.dependencies.flatMap((d) => INTEGRATIONS.filter(([re]) => re.test(d.name)).map(([, label]) => `${label}: paquete ${d.name} _(inferido por el nombre del paquete)_`))
    out.set('project/integrations.md', doc(`${m.name} — integraciones`, ['Detectadas en dependencias', bullet([...new Set(integ)])], ['Confirmadas por el usuario', bullet(byTopic(/integraci|servicio|api|oauth|webhook|redmine|github|telegram|outlook|spotify/i))]))
    const commands = s.scripts.map((c) => `\`${c.name}\` (${c.file})${c.command ? `: \`${c.command.replace(/`/g, "'")}\`` : ': comando no disponible'}`)
    out.set('operations/setup.md', doc(`${m.name} — puesta en marcha`, ['Tecnologías necesarias', bullet(tech)], ['Dependencias declaradas', bullet(s.dependencies.map((d) => `${d.name} ${d.version} (${d.file})`))], ['Documentación detectada en el repositorio', bullet(s.headings.slice(0, 80).map((h) => `${h.file}: ${h.name}`))]))
    out.set('operations/commands.md', doc(`${m.name} — comandos`, ['Scripts declarados (verificados en el código)', bullet(commands)]))
    out.set('operations/configuration.md', doc(`${m.name} — configuración`, ['Archivos de configuración catalogados', bullet(s.files.filter((f) => f.kind === 'config' || f.kind === 'manifest').map((f) => f.path))], ['Valores', 'No se exportan valores de configuración, variables de entorno ni credenciales.']))
    out.set('operations/integrations.md', doc(`${m.name} — operación de integraciones`, ['Procedimientos confirmados', bullet(byTopic(/despleg|publica|release|instal|arranc|ejecut|backup|servidor/i))]))
  }
  return out
}

export interface Built { zip: Buffer; files: Map<string, Buffer>; manifest: Manifest }

export function buildPackage(m: Model, tick?: (done: number, total: number) => void): Built {
  const files = new Map<string, Buffer>()
  for (const [k, v] of documents(m)) files.set(k, Buffer.from(v, 'utf8'))
  const counts: Record<string, number> = { archivos: m.snap.files.length, dependencias: m.snap.dependencies.length, vinculos: m.links.length }
  for (const i of m.items) counts[i.kind] = (counts[i.kind] ?? 0) + 1
  files.set('integrity/export-report.md', Buffer.from(doc('Informe de exportación',
    ['Modo', m.mode === 'project' ? 'Proyecto completo' : m.mode === 'continuity' ? 'Continuidad completa' : 'Solo conocimiento'],
    ['Contenido', bullet(Object.entries(counts).map(([k, v]) => `${k}: ${v}`))],
    ['Secretos y rutas', bullet(m.findings.length ? m.findings : ['No se detectó nada que tapar (la detección es por patrones: revisa el contenido).'])],
    ['Avisos', bullet(m.warnings.length ? m.warnings : ['Ninguno.'])],
    ['No incluido', bullet([m.project ? 'Lo listado como excluido en project/files.json' : 'Código fuente y recursos del repositorio', 'Valores de configuración, credenciales y archivos sensibles', 'Conversaciones, hechos y episodios personales', 'Rutas absolutas e identificadores locales'])]
  ), 'utf8'))
  if (m.project) {
    files.set(FILES_INDEX, Buffer.from(json(m.project.entries), 'utf8'))
    counts.originales = m.project.entries.filter((e) => e.status === 'included').length
  }
  const documentsOnly = [...files]
  for (const [hash, data] of m.project?.blobs ?? []) files.set(`blobs/${hash}`, data)
  const manifest: Manifest = {
    format: FORMAT,
    schemaVersion: m.project ? PROJECT_SCHEMA : SCHEMA_VERSION,
    minReaderVersion: m.project ? PROJECT_SCHEMA : MIN_READER,
    previous: m.previous,
    exportId: m.exportId,
    createdAt: m.createdAt,
    mode: m.mode,
    generator: `NexuWorkspace ${m.appVersion}`,
    project: { logicalId: m.logicalId, name: m.name, packageVersion: m.packageVersion, analyzedAt: m.snap.analyzedAt, analysisState: m.snap.state, fingerprint: sha256(m.snap.files.map((f) => `${f.path}:${f.hash}`).join('\n')) },
    provenance: 'Exportación manual revisada por el usuario de la instalación de origen.',
    encryption: { note: 'El cifrado, si se elige, envuelve el paquete completo (AES-256-GCM, scrypt).' },
    inventory: documentsOnly.map(([path, b]) => ({ path, bytes: b.length })),
    counts
  }
  files.set('manifest.json', Buffer.from(json(manifest), 'utf8'))
  files.set('integrity/checksums.json', Buffer.from(json(Object.fromEntries([...files].map(([k, b]) => [k, sha256(b)]))), 'utf8'))
  const zip = writeZip(files, tick)
  parsePackage(zip, tick) // no se entrega nunca un paquete que otra instalación vaya a rechazar
  return { zip, files, manifest }
}

export interface Parsed { manifest: Manifest; items: Item[]; links: Link[]; snap: Snapshot; brain: BrainPack; files: KxFileEntry[]; blobs: Map<string, Buffer> }

/** Índice de archivos: nada se da por bueno sin recalcular la huella del contenido que lo acompaña. */
function parseFiles(raw: unknown, blobs: Map<string, Buffer>): KxFileEntry[] {
  const used = new Set<string>()
  const entries = list(raw, PROJECT_ZIP_LIMITS.entries * 2, 'el índice de archivos').map((x): KxFileEntry => {
    const f = obj(x, 'un archivo')
    const status = f.status === 'included' || f.status === 'excluded' || f.status === 'unreadable' ? f.status : bad('hay un estado de archivo desconocido')
    const entry: KxFileEntry = {
      path: str(f.path, 500, 'una ruta'), status, reason: str(f.reason, 200, 'un motivo'), overridable: f.overridable === true,
      size: num(f.size, 'un tamaño'), category: str(f.category, 20, 'una clasificación') as KxFileEntry['category'],
      sha256: str(f.sha256, 64, 'una huella'), mtime: num(f.mtime, 'una fecha'), binary: f.binary === true
    }
    if (status === 'included') {
      const data = blobs.get(entry.sha256)
      if (!data) bad(`falta el contenido de ${entry.path}`)
      else if (data.length !== entry.size || sha256(data) !== entry.sha256) bad(`${entry.path} está alterado`)
      used.add(entry.sha256)
    }
    return entry
  })
  if (used.size !== blobs.size) bad('hay contenido que no figura en el índice')
  checkPaths(entries)
  return entries
}

const bad = (why: string): never => {
  throw new PackageError(`Paquete no válido: ${why}.`)
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number, what: string): string => (typeof v === 'string' && v.length <= max && !v.includes('\0') ? v : bad(`${what} no es un texto admitido`))
const num = (v: unknown, what: string): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : bad(`${what} no es un número admitido`))
const list = (v: unknown, max: number, what: string): unknown[] => (Array.isArray(v) && v.length <= max ? v : bad(`${what} no es una lista admitida`))
const obj = (v: unknown, what: string): Record<string, unknown> => (isObj(v) ? v : bad(`${what} no es un objeto`))
/** Ruta relativa del proyecto de origen: solo se compara como texto, pero igualmente se rechaza cualquier salida de la raíz. */
const relPath = (v: unknown): string => {
  const p = str(v, 500, 'una ruta')
  return !p || /^([a-zA-Z]:|\/|\\)/.test(p) || p.split(/[\\/]/).includes('..') ? bad('contiene una ruta fuera del proyecto') : p
}

const BASES = ['verified-code', 'user-confirmed', 'derived', 'inferred', 'unknown', 'outdated']

export function parsePackage(zip: Buffer, tick?: (done: number, total: number) => void): Parsed {
  const files = readZip(zip, PROJECT_ZIP_LIMITS, tick)
  const read = (path: string): unknown => {
    const b = files.get(path)
    if (!b) return bad(`falta ${path}`)
    try {
      return JSON.parse(b.toString('utf8'))
    } catch {
      return bad(`${path} no es JSON`)
    }
  }
  const mf = obj(read('manifest.json'), 'el manifiesto')
  if (mf.format !== FORMAT) bad('el formato no es de NexuWorkspace')
  if (num(mf.schemaVersion, 'la versión') < 1 || num(mf.minReaderVersion, 'la versión mínima') > PROJECT_SCHEMA || (mf.schemaVersion as number) > PROJECT_SCHEMA)
    throw new PackageError('Versión de paquete incompatible: actualiza NexuWorkspace para importarlo.')

  const sums = obj(read('integrity/checksums.json'), 'las sumas de verificación')
  for (const [name, buf] of files) if (name !== 'integrity/checksums.json' && sums[name] !== sha256(buf)) bad(`la suma de ${name} no coincide`)
  for (const name of Object.keys(sums)) if (!files.has(name)) bad(`falta ${name}`)

  const project = obj(mf.project, 'el proyecto')
  if (mf.mode !== 'knowledge' && mf.mode !== 'continuity' && mf.mode !== 'project') bad('el modo es desconocido')
  const isProject = mf.mode === 'project'
  if (isProject !== files.has(FILES_INDEX)) bad('el contenido no corresponde al modo')
  const blobs = new Map([...files].filter(([n]) => BLOB.test(n)).map(([n, b]) => [n.slice(6), b]))
  if (!isProject && (zip.length > ZIP_LIMITS.packageBytes || files.size > ZIP_LIMITS.entries || blobs.size)) bad('supera los límites de un paquete de conocimiento')
  str(mf.exportId, 80, 'el identificador')
  num(mf.createdAt, 'la fecha')
  str(project.logicalId, 80, 'la identidad del proyecto')
  str(project.name, 200, 'el nombre del proyecto')

  const uids = new Set<string>()
  const items: Item[] = []
  const groups: [string, KxItemKind][] = [['confirmed-facts', 'fact'], ['decisions', 'decision'], ['project-summaries', 'summary'], ['observations', 'observation'], ['pending-proposals', 'proposal'], ['history', 'history']]
  for (const [file, kind] of groups) {
    for (const raw of list(read(`knowledge/${file}.json`), LIMITS.items, file)) {
      const i = obj(raw, 'un elemento')
      if (i.kind !== kind) bad(`${file} mezcla tipos`)
      const uid = str(i.uid, 80, 'un identificador')
      if (!uid || uids.has(uid)) bad('hay identificadores repetidos')
      uids.add(uid)
      if (!BASES.includes(i.basis as string)) bad('hay una procedencia desconocida')
      items.push({ uid, kind, text: str(i.text, LIMITS.text, 'un texto'), basis: i.basis as Item['basis'], confidence: Math.min(1, num(i.confidence, 'la confianza')), createdAt: num(i.createdAt, 'una fecha'), updatedAt: num(i.updatedAt, 'una fecha'), status: str(i.status, 60, 'un estado'), origin: str(i.origin, 80, 'un origen') })
    }
  }
  const links = list(read('knowledge/relationships.json'), LIMITS.items * 2, 'las relaciones').map((raw): Link => {
    const l = obj(raw, 'una relación')
    if (!uids.has(l.from as string) || !uids.has(l.to as string)) bad('hay relaciones que apuntan a elementos inexistentes')
    if (l.type !== 'supersedes' && l.type !== 'proposes' && l.type !== 'conflicts-with') bad('hay un tipo de relación desconocido')
    return { from: l.from as string, to: l.to as string, type: l.type as Link['type'] }
  })

  const st = obj(read('project/structure.json'), 'la estructura')
  const arr = (v: unknown, max: number, what: string): Record<string, unknown>[] => list(v, max, what).map((x) => obj(x, what))
  const paths = new Set<string>()
  const snap: Snapshot = {
    analyzedAt: num(st.analyzedAt, 'la fecha de análisis'),
    state: str(st.state, 40, 'el estado'),
    truncated: st.truncated === true,
    files: arr(st.files, LIMITS.files, 'los archivos').map((f) => {
      const path = relPath(f.path)
      paths.add(path)
      return { path, hash: str(f.hash, 128, 'un hash'), kind: str(f.kind, 20, 'un tipo') }
    }),
    symbols: arr(st.symbols, LIMITS.symbols, 'los símbolos').map((y) => ({ file: relPath(y.file), type: str(y.type, 40, 'un tipo'), name: str(y.name, LIMITS.text, 'un nombre'), basis: y.basis as Item['basis'] })),
    dependencies: arr(read('project/dependencies.json'), LIMITS.symbols, 'las dependencias').map((d) => ({ name: str(d.name, 300, 'una dependencia'), version: str(d.version, 300, 'una versión'), file: str(d.file, 500, 'una ruta') })),
    technologies: [],
    entrypoints: [],
    scripts: [],
    headings: [],
    imports: arr(st.imports, LIMITS.imports, 'las importaciones').map((i) => {
      const from = relPath(i.from)
      const to = str(i.to, 500, 'una ruta')
      if (!paths.has(from) || (to && !paths.has(to))) bad('hay relaciones entre archivos inexistentes')
      return { from, to, target: str(i.target, LIMITS.text, 'una importación') }
    })
  }
  const inventory = list(mf.inventory, 200, 'el inventario').map((x) => obj(x, 'el inventario'))
  const listed = new Map(inventory.map((x) => [x.path, x.bytes]))
  const content = [...files].filter(([n]) => n !== 'manifest.json' && n !== 'integrity/checksums.json' && !BLOB.test(n))
  if (listed.size !== inventory.length || listed.size !== content.length || content.some(([n, b]) => listed.get(n) !== b.length)) bad('el inventario no coincide con el contenido')
  const counts = obj(mf.counts, 'los recuentos')
  const entries = isProject ? parseFiles(read(FILES_INDEX), blobs) : []
  const real: Record<string, number> = { archivos: snap.files.length, dependencias: snap.dependencies.length, vinculos: links.length }
  if (isProject) real.originales = entries.filter((e) => e.status === 'included').length
  for (const i of items) real[i.kind] = (real[i.kind] ?? 0) + 1
  if (Object.keys({ ...real, ...counts }).some((k) => (counts[k] ?? 0) !== (real[k] ?? 0))) bad('los recuentos no coinciden con el contenido')
  // opcional: los paquetes anteriores no lo traen
  const brain = files.has(BRAIN_FILE) ? parseBrain(read(BRAIN_FILE)) : { items: [], links: [] }
  return { manifest: mf as unknown as Manifest, items, links, snap, brain, files: entries, blobs }
}
