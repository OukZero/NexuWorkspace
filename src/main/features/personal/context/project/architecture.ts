// Comprensión arquitectónica de un proyecto a partir de las consultas EXISTENTES de Project Intelligence (Hito 2).
// Nada de leer el repo: solo `files`/`symbols`/`relations` (ya autorizadas, con exclusiones y vigencia). Cada afirmación lleva su nivel de
// evidencia: direct (lo observó un analizador), derived (calculado a partir de datos observados), inference (hipótesis con pruebas y confianza)
// o unknown (lo que NO se puede afirmar). No se deducen responsabilidades solo del nombre de una carpeta o archivo.
import type { PersonalPiFileRow, PersonalPiGraph, PersonalPiPage, PersonalPiRelationRow, PersonalPiSymbolRow } from '../../../../../shared/types'

export type Level = 'direct' | 'derived' | 'inference' | 'unknown'
export interface Fact {
  /** Tema: technology, entrypoint, script, dependency, layout, hub, doc, monorepo, gap… */
  topic: string
  text: string
  level: Level
  confidence: number
  /** Archivos/analizadores que lo sostienen (rutas relativas o `analizador vN`). */
  evidence: string[]
}
export interface ArchSummary {
  version: 1
  /** Qué parte del catálogo se miró (para no presentar una muestra como el total). */
  coverage: { files: number; filesSeen: number; relationsSeen: number; truncated: boolean }
  facts: Fact[]
}

/** Lo que el resumen necesita del servicio de consultas (todas las llamadas están acotadas y reautorizan el repo). */
export interface KnowledgePort {
  files(projectId: number, q?: object): PersonalPiPage<PersonalPiFileRow>
  symbols(projectId: number, q?: object): PersonalPiPage<PersonalPiSymbolRow>
  /** Elementos de manifiestos (tecnologías, dependencias, scripts…). */
  manifest(projectId: number, q?: object): PersonalPiPage<PersonalPiSymbolRow>
  relations(projectId: number, q?: object): PersonalPiPage<PersonalPiRelationRow>
  graph(projectId: number, q: object): PersonalPiGraph
}

export const SUMMARY_LIMITS = { filePages: 5, relationPages: 5, pageSize: 200, techs: 14, deps: 12, hubs: 6, dirs: 8, docs: 6 }

const level = (o: string): Level => (o === 'observed' ? 'direct' : o === 'derived' ? 'derived' : 'inference')
const prov = (r: PersonalPiSymbolRow): string => `${r.provenance.analyzer} v${r.provenance.analyzerVersion}`

function pages<T>(first: (offset: number) => PersonalPiPage<T>, max: number): { rows: T[]; truncated: boolean } {
  const rows: T[] = []
  let off = 0
  for (let i = 0; i < max; i++) {
    const p = first(off)
    rows.push(...p.items)
    if (!p.truncated || p.nextOffset == null) return { rows, truncated: false }
    off = p.nextOffset
  }
  return { rows, truncated: true }
}

/** Construye el resumen. Lanza si el repo ya no está autorizado (la consulta lo deniega): quien llama no usa nada parcial. */
export function buildSummary(k: KnowledgePort, projectId: number): ArchSummary {
  const L = SUMMARY_LIMITS
  const facts: Fact[] = []
  const sym = (type: string, limit: number): PersonalPiSymbolRow[] => k.manifest(projectId, { type, limit }).items

  // ── directo: lo que dicen los manifiestos ──
  const techs = sym('technology', L.techs)
  for (const t of techs) facts.push({ topic: 'technology', text: `Tecnología: ${t.name}`, level: level(t.provenance.origin), confidence: t.provenance.origin === 'observed' ? 1 : 0.8, evidence: [t.file, prov(t)] })
  for (const t of sym('entrypoint', 6)) facts.push({ topic: 'entrypoint', text: `Punto de entrada declarado: ${t.name}`, level: level(t.provenance.origin), confidence: 1, evidence: [t.file, prov(t)] })
  for (const t of sym('script', 8)) facts.push({ topic: 'script', text: `Script: ${t.name}`, level: level(t.provenance.origin), confidence: 1, evidence: [t.file, prov(t)] })
  for (const t of sym('build-tool', 4)) facts.push({ topic: 'build', text: `Herramienta de construcción: ${t.name}`, level: level(t.provenance.origin), confidence: 1, evidence: [t.file, prov(t)] })
  const deps = sym('dependency', L.deps)
  if (deps.length) facts.push({ topic: 'dependency', text: `Dependencias declaradas (muestra): ${deps.map((d) => d.name).join(', ')}`, level: 'direct', confidence: 1, evidence: [...new Set(deps.map((d) => d.file))].slice(0, 3) })

  // ── derivado: recuentos sobre el catálogo (sin atribuir responsabilidades) ──
  const f = pages((o) => k.files(projectId, { limit: L.pageSize, offset: o }), L.filePages)
  const byDir = new Map<string, { n: number; code: number }>()
  for (const r of f.rows) {
    const top = r.rel.includes('/') ? r.rel.split('/')[0] : '(raíz)'
    const d = byDir.get(top) ?? { n: 0, code: 0 }
    d.n++
    if (r.kind === 'code') d.code++
    byDir.set(top, d)
  }
  const dirs = [...byDir.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, L.dirs)
  if (dirs.length) facts.push({ topic: 'layout', text: `Carpetas de primer nivel por nº de archivos: ${dirs.map(([d, v]) => `${d} (${v.n}${v.code ? `, ${v.code} de código` : ''})`).join('; ')}`, level: 'derived', confidence: f.truncated ? 0.7 : 1, evidence: ['catálogo de archivos'] })
  const docs = f.rows.filter((r) => r.kind === 'doc').slice(0, L.docs)
  if (docs.length) facts.push({ topic: 'doc', text: `Documentación: ${docs.map((d) => d.rel).join(', ')}`, level: 'direct', confidence: 1, evidence: docs.map((d) => d.rel) })

  // hubs: archivos más importados, con dependencia demostrada (solo `resolved`); la unión por ruta es un cálculo → derived
  const r = pages((o) => k.relations(projectId, { kind: 'imports', resolution: 'resolved', limit: L.pageSize, offset: o }), L.relationPages)
  const incoming = new Map<string, Set<string>>()
  let unresolved = 0
  for (const e of r.rows) {
    if (e.to) (incoming.get(e.to) ?? incoming.set(e.to, new Set()).get(e.to)!).add(e.from)
  }
  const hubs = [...incoming.entries()].map(([to, s]) => ({ to, n: s.size })).sort((a, b) => b.n - a.n || a.to.localeCompare(b.to)).filter((h) => h.n >= 2).slice(0, L.hubs)
  if (hubs.length) facts.push({ topic: 'hub', text: `Archivos más importados por otros (dependencias demostradas): ${hubs.map((h) => `${h.to} (${h.n})`).join(', ')}`, level: 'derived', confidence: r.truncated ? 0.7 : 0.95, evidence: hubs.map((h) => h.to) })
  const unres = k.relations(projectId, { unresolvedOnly: true, limit: 1 })
  unresolved = unres.items.length ? (unres.truncated ? 2 : 1) : 0

  // ── inferencia (con evidencia y confianza) ──
  const manifests = f.rows.filter((x) => x.kind === 'manifest' && /(^|\/)(package\.json|pom\.xml|build\.gradle|[^/]+\.csproj)$/.test(x.rel))
  if (manifests.length >= 2 && new Set(manifests.map((m) => m.rel.split('/')[0])).size >= 2) {
    facts.push({ topic: 'monorepo', text: 'Posible monorepo o proyecto multi-módulo (varios manifiestos en carpetas distintas)', level: 'inference', confidence: 0.6, evidence: manifests.slice(0, 5).map((m) => m.rel) })
  }

  // ── desconocido: lo que no se puede afirmar ──
  const pending = f.rows.filter((x) => x.kind === 'code' && x.analysis !== 'analyzed').length
  if (pending) facts.push({ topic: 'gap', text: `${pending} archivo(s) de código sin análisis vigente: sus símbolos y relaciones pueden faltar o estar desfasados`, level: 'unknown', confidence: 1, evidence: ['catálogo de archivos'] })
  if (unresolved) facts.push({ topic: 'gap', text: 'Hay dependencias que no se pudieron resolver con certeza (no se muestran como hechos)', level: 'unknown', confidence: 1, evidence: ['relaciones sin resolver'] })
  if (f.truncated || r.truncated) facts.push({ topic: 'gap', text: 'El resumen se calculó sobre una parte del catálogo (proyecto grande): los recuentos son parciales', level: 'unknown', confidence: 1, evidence: ['límites de consulta'] })
  if (!techs.length) facts.push({ topic: 'gap', text: 'No hay tecnologías detectadas en manifiestos: no se afirma ninguna', level: 'unknown', confidence: 1, evidence: [] })

  return { version: 1, coverage: { files: f.rows.length, filesSeen: f.rows.length, relationsSeen: r.rows.length, truncated: f.truncated || r.truncated }, facts }
}
