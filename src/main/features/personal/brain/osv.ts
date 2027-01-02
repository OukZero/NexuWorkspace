// Vulnerabilidades publicadas (Hito 9) desde OSV.dev, que agrega GitHub Security Advisories y las bases de cada ecosistema.
// Solo bajo petición explícita del usuario: salen del equipo NOMBRES y VERSIONES de paquetes, nada más (ni código ni rutas).
import { redact } from '../../memory/redact'
import { normProject } from '../activity/exclusions'
import { clean } from '../context/context-builder'
import type { BrainRepo } from './derive'
import type { Draft } from './store'

export const OSV_URL = 'https://api.osv.dev/v1'
const OSV_ECOSYSTEM: Record<string, string> = { npm: 'npm', pypi: 'PyPI', maven: 'Maven', nuget: 'NuGet', cargo: 'crates.io' }
const MAX_QUERIES = 1000
const MAX_DETAILS = 150

export interface OsvQuery {
  name: string
  version: string
  ecosystem: string
}
/** Solo versiones exactas: la resuelta por un lockfile o una fijada sin rango. Un rango no dice qué se usa. */
export function exactVersion(d: { version: string; installed?: string; ecosystem?: string }): string {
  if (d.installed) return d.installed
  const v = d.version.replace(/^==\s*/, '')
  const pinned = d.ecosystem === 'maven' || d.ecosystem === 'nuget' || d.version.startsWith('==') || d.ecosystem === 'npm'
  return pinned && /^\d+(\.\d+){1,3}(-[\w.]+)?$/.test(v) ? v : ''
}
export function osvQueries(repos: BrainRepo[]): { queries: OsvQuery[]; skipped: number; truncated: boolean } {
  const map = new Map<string, OsvQuery>()
  let skipped = 0
  const add = (name: string, version: string, eco: string): void => void map.set(`${eco}:${name}@${version}`, { name, version, ecosystem: eco })
  for (const r of repos) {
    for (const d of r.deps) {
      const eco = OSV_ECOSYSTEM[d.ecosystem ?? '']
      if (!eco) continue
      const v = exactVersion(d)
      if (v) add(d.name, v, eco)
      else skipped++
    }
    for (const d of r.transitive ?? []) if (OSV_ECOSYSTEM[d.ecosystem]) add(d.name, d.version, OSV_ECOSYSTEM[d.ecosystem])
  }
  const all = [...map.values()]
  return { queries: all.slice(0, MAX_QUERIES), skipped, truncated: all.length > MAX_QUERIES }
}

export interface Advisory {
  id: string
  summary?: string
  aliases?: string[]
  withdrawn?: string
  database_specific?: { severity?: string }
  affected?: { package?: { name?: string; ecosystem?: string }; ranges?: { type?: string; events?: { introduced?: string; fixed?: string }[] }[] }[]
}
export interface Finding extends OsvQuery {
  advisory: Advisory
}
export type Fetch = (url: string, body?: unknown) => Promise<unknown>

export async function osvScan(queries: OsvQuery[], fetch: Fetch): Promise<{ findings: Finding[]; truncated: boolean }> {
  if (!queries.length) return { findings: [], truncated: false }
  const res = (await fetch(`${OSV_URL}/querybatch`, { queries: queries.map((q) => ({ package: { name: q.name, ecosystem: q.ecosystem }, version: q.version })) })) as { results?: { vulns?: { id?: string }[] }[] }
  if (!Array.isArray(res?.results) || res.results.length !== queries.length) throw new Error('OSV devolvió una respuesta que no se puede interpretar.')
  const hits = res.results.flatMap((r, i) => (r?.vulns ?? []).flatMap((v) => (typeof v.id === 'string' && /^[\w.-]{3,60}$/.test(v.id) ? [{ query: queries[i], id: v.id }] : [])))
  const ids = [...new Set(hits.map((h) => h.id))]
  const details = new Map<string, Advisory>()
  for (let i = 0; i < Math.min(ids.length, MAX_DETAILS); i += 8) {
    await Promise.all(ids.slice(i, Math.min(i + 8, MAX_DETAILS)).map(async (id) => details.set(id, (await fetch(`${OSV_URL}/vulns/${id}`)) as Advisory)))
  }
  return {
    findings: hits.flatMap((h) => {
      const advisory = details.get(h.id)
      return advisory && !advisory.withdrawn ? [{ ...h.query, advisory }] : []
    }),
    truncated: ids.length > MAX_DETAILS
  }
}

const parts = (v: string): number[] => v.split(/[.+-]/).slice(0, 4).map((x) => Number.parseInt(x, 10) || 0)
const newer = (a: string, b: string): number => {
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0)
  return 0
}
/** La menor versión corregida posterior a la que se usa, según los rangos publicados para ese paquete. */
export function fixedIn(a: Advisory, name: string, version: string): string {
  const fixes = (a.affected ?? [])
    .filter((x) => x.package?.name?.toLowerCase() === name.toLowerCase())
    .flatMap((x) => x.ranges ?? [])
    .filter((r) => r.type !== 'GIT')
    .flatMap((r) => (r.events ?? []).map((e) => e.fixed ?? ''))
    .filter((f) => /^\d[\w.+-]{0,40}$/.test(f) && newer(f, version) > 0)
  return fixes.sort(newer)[0] ?? ''
}

export function vulnerabilityDrafts(findings: Finding[], repos: BrainRepo[], now: number): Draft[] {
  const out: Draft[] = []
  for (const f of findings) {
    for (const r of repos) {
      const direct = r.deps.find((d) => d.name === f.name && OSV_ECOSYSTEM[d.ecosystem ?? ''] === f.ecosystem && exactVersion(d) === f.version)
      const deep = direct ? undefined : (r.transitive ?? []).find((d) => d.name === f.name && d.version === f.version && OSV_ECOSYSTEM[d.ecosystem] === f.ecosystem)
      if (!direct && !deep) continue
      const a = f.advisory
      const fixed = fixedIn(a, f.name, f.version)
      const severity = /^(LOW|MODERATE|MEDIUM|HIGH|CRITICAL)$/i.test(a.database_specific?.severity ?? '') ? a.database_specific!.severity!.toUpperCase() : ''
      const scope = (direct ?? deep)?.scope
      const relation = direct ? 'directa' : 'transitiva (no la declaraste tú)'
      const cve = (a.aliases ?? []).find((x) => /^CVE-\d{4}-\d+$/.test(x)) ?? ''
      const summary = clean(redact(a.summary ?? ''), 200)
      const url = `https://osv.dev/vulnerability/${a.id}`
      const risks = 'Que la versión esté afectada no demuestra que tu código use la parte vulnerable: eso hay que comprobarlo.'
      out.push({
        kind: 'vulnerability',
        title: `Vulnerabilidad en ${f.name} ${f.version} (${clean(r.name, 60)})`,
        text:
          `Vulnerabilidad publicada ${a.id}${cve ? ` (${cve})` : ''}${severity ? `, gravedad ${severity}` : ', gravedad no indicada'}, en ${f.name} ${f.version}. ` +
          `Dependencia ${relation}${scope === 'dev' || scope === 'test' ? `, solo de ${scope === 'dev' ? 'desarrollo' : 'pruebas'}` : ''}. ` +
          `${fixed ? `Corregida en ${fixed}.` : 'La fuente no indica una versión corregida.'} ${summary ? `Según la fuente: «${summary}». ` : ''}${risks}`,
        project: normProject(r.name),
        repoId: r.id,
        origin: 'external',
        confidence: 0.85,
        evidence: {
          class: fixed ? 'necessary' : 'insufficient', tech: f.name, ecosystem: f.ecosystem, declared: direct?.version ?? '', installed: f.version, latest: fixed,
          relation: direct ? 'directa' : 'transitiva', scope: scope ?? '', advisory: a.id, severity, risks,
          source: { name: 'OSV.dev', url, title: a.id, type: 'base de vulnerabilidades', published: now, consulted: now },
          missing: ['si el código usa la parte afectada', ...(fixed ? [] : ['versión corregida'])]
        },
        terms: [f.name.toLowerCase(), 'vulnerabilidad'],
        dedupe: `vuln:${normProject(r.name)}:${f.name}@${f.version}:${a.id}`
      })
    }
  }
  return out.slice(0, 200)
}
