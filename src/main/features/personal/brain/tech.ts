// Inteligencia tecnológica (Hito 8): cruza Novedades con las dependencias reales de cada proyecto. Puro: sin red ni IA.
// El texto de las noticias es DATO externo: se cita, nunca se ejecuta ni se convierte en instrucciones.
import type { NewsItem } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { normProject } from '../activity/exclusions'
import { clean } from '../context/context-builder'
import { norm } from '../context/retriever'
import type { BrainRepo } from './derive'
import type { Draft } from './store'

export type RecClass = 'necessary' | 'recommended' | 'optional' | 'incompatible' | 'premature' | 'insufficient' | 'practice'
export const CLASS_NAME: Record<RecClass, string> = {
  necessary: 'Actualización necesaria',
  recommended: 'Actualización recomendable',
  optional: 'Actualización opcional',
  incompatible: 'Cambio mayor (posible incompatibilidad)',
  premature: 'Prematura (versión preliminar)',
  insufficient: 'Información insuficiente',
  practice: 'Buena práctica a evaluar'
}

/** Repositorios de releases y blogs de fabricante → dependencias a las que se refieren. */
const FEEDS: Record<string, string[]> = {
  'gh-electron-electron': ['electron'], 'gh-microsoft-TypeScript': ['typescript'], 'ts-blog': ['typescript'], 'gh-vitejs-vite': ['vite'],
  'gh-vercel-next.js': ['next'], nextjs: ['next'], react: ['react', 'react-dom'], 'gh-nodejs-node': ['node.js'], node: ['node.js'],
  'gh-spring-projects-spring-boot': ['spring-boot'], spring: ['spring-boot'], 'gh-dotnet-runtime': ['.net'], dotnet: ['.net'], 'gh-anthropics-claude-code': ['@anthropic-ai/claude-code']
}
const VENDOR = new Set(['github-blog', 'openai', 'google-ai', 'ts-blog', 'node', 'react', 'aws', 'hf', 'spring', 'nextjs', 'dotnet', 'inside-java'])
/** Nombres de paquete que son palabras corrientes: no bastan para relacionar una noticia. */
const GENERIC = new Set(['core', 'types', 'utils', 'test', 'open', 'next', 'vite', 'path', 'util', 'debug', 'chalk', 'glob', 'uuid', 'send', 'fast', 'once', 'main', 'node'])
const PRE = /\b(alpha|beta|rc\.?\d*|nightly|canary|preview|next\.\d)\b|-(alpha|beta|rc|next|canary)/i
const SECURITY = /cve-\d{4}-\d+|vulnerab|security (advisory|fix|update|release|patch)|actively exploited|zero[- ]day/i
const BREAKING = /breaking change|deprecat|end[- ]of[- ]life|\beol\b|removed support|migration guide/i
const PRACTICE = /best practice|buena practica|testing|accessibility|performance|security|architecture|pattern/i

export type Version = [number, number, number]
export function parseVersion(s: string): Version | null {
  const m = /(?:^|[^\d.])v?(\d{1,4})\.(\d{1,3})(?:\.(\d{1,5}))?(?![\d.])/.exec(s)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null
}
/** Versión declarada en el manifiesto («^19.0.0», «~5.4», «>=18»). */
export const declared = (spec: string): Version | null => {
  const m = /(\d{1,4})(?:\.(\d{1,3}))?(?:\.(\d{1,5}))?/.exec(spec)
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null
}
const cmp = (a: Version, b: Version): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
const show = (v: Version | null): string => (v ? v.join('.') : 'desconocida')

export const sourceType = (item: Pick<NewsItem, 'sourceId'>): 'release oficial' | 'publicación del fabricante' | 'artículo u opinión' =>
  item.sourceId.startsWith('gh-') ? 'release oficial' : VENDOR.has(item.sourceId) ? 'publicación del fabricante' : 'artículo u opinión'

export function matches(item: NewsItem, dep: string): boolean {
  const d = dep.toLowerCase()
  const feed = FEEDS[item.sourceId]
  if (feed?.includes(d)) return true
  // una release de otro producto no habla de esta dependencia aunque la nombre
  if (item.sourceId.startsWith('gh-')) return false
  if (d.length < 4 || GENERIC.has(d)) return false
  return new RegExp(`(^|[^a-z0-9@/.-])${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9/-]|$)`, 'i').test(item.title)
}

export function classify(item: NewsItem, current: Version | null): { cls: RecClass; version: Version | null } | null {
  const text = `${item.title} ${item.summary}`
  const version = parseVersion(item.title)
  const official = sourceType(item) !== 'artículo u opinión'
  const security = SECURITY.test(text)
  if (version && current && cmp(version, current) <= 0) return null // ya lo tienes o es anterior
  if (version && PRE.test(item.title)) return { cls: 'premature', version }
  if (security) return { cls: official && version && current ? 'necessary' : 'insufficient', version }
  if (version && current) {
    if (version[0] > current[0]) return { cls: 'incompatible', version }
    return { cls: BREAKING.test(text) ? 'recommended' : 'optional', version }
  }
  if (BREAKING.test(text)) return { cls: 'insufficient', version }
  if (!version && PRACTICE.test(norm(text))) return { cls: 'practice', version: null }
  return null
}

const MANIFEST_TESTS = ['typecheck', 'test', 'build', 'lint']

/** Una recomendación por proyecto, tecnología y versión mayor.menor: rechazada no vuelve salvo que cambie la evidencia. */
export function recommendations(news: NewsItem[], repos: BrainRepo[], now: number): Draft[] {
  const best = new Map<string, { draft: Draft; version: Version | null; published: number }>()
  for (const repo of repos) {
    for (const dep of repo.deps) {
      for (const item of news) {
        if (!matches(item, dep.name) || !/^https?:\/\//i.test(item.url)) continue
        const current = declared(dep.installed ?? dep.version)
        const c = classify(item, current)
        if (!c) continue
        const project = normProject(repo.name)
        const key = `rec:${project}:${dep.name.toLowerCase()}:${c.cls}:${c.version ? `${c.version[0]}.${c.version[1]}` : c.cls === 'practice' ? item.id : 'sin-version'}`
        const prev = best.get(key)
        if (prev && (prev.version && c.version ? cmp(prev.version, c.version) >= 0 : prev.published >= item.published)) continue
        const type = sourceType(item)
        const title = clean(redact(item.title), 140)
        const scripts = MANIFEST_TESTS.filter((s) => repo.scripts.includes(s))
        const have = `${dep.version || 'sin versión'}${dep.installed ? ` y fija ${dep.installed} en ${!dep.ecosystem || dep.ecosystem === 'npm' ? 'package-lock' : 'su lockfile'}` : ''}`
        // cuántos proyectos la usan es un dato de los manifiestos; el coste es una estimación y se presenta como tal
        const usedIn = repos.filter((r) => r.deps.some((d) => d.name.toLowerCase() === dep.name.toLowerCase())).map((r) => r.name)
        const cost = c.cls === 'incompatible' ? (usedIn.length > 1 ? 'alto' : 'medio-alto') : c.cls === 'optional' || c.cls === 'recommended' ? 'bajo' : 'sin datos'
        const use = dep.scope === 'dev' || dep.scope === 'test' ? ` Solo se usa en ${dep.scope === 'dev' ? 'desarrollo' : 'pruebas'}.` : ''
        const detected = c.version ? `${dep.name} ${show(c.version)} publicada; el proyecto declara ${have}` : `novedad sobre ${dep.name}, que el proyecto declara (${have})`
        const risks =
          c.cls === 'incompatible' ? 'Cambio de versión mayor: puede romper APIs; hay que leer la guía de migración.'
          : c.cls === 'premature' ? 'Versión preliminar: no usar en producción.'
          : c.cls === 'insufficient' ? 'No se puede saber si te afecta: verifica la fuente.'
          : c.cls === 'practice' ? 'Aplicarla puede implicar cambios de diseño; compárala primero con el código.'
          : 'Riesgo bajo previsible, pero hay que comprobarlo.'
        const missing = [
          ...(current ? [] : ['versión declarada legible']),
          ...(c.version ? [] : ['versión afectada o publicada']),
          ...(type === 'artículo u opinión' ? ['confirmación en documentación oficial'] : []),
          ...(dep.installed ? [] : ['versión realmente instalada (solo se conoce la declarada)']),
          'compatibilidad con el resto de dependencias'
        ]
        const changes = c.cls === 'practice' ? 'Revisar el código relacionado y preparar un plan si hay diferencias.' : `Actualizar «${dep.name}» en el manifiesto y revisar su uso en el código.`
        best.set(key, {
          version: c.version,
          published: item.published,
          draft: {
            kind: 'recommendation',
            title: `${CLASS_NAME[c.cls]}: ${dep.name} en ${clean(repo.name, 60)}`,
            text: `${CLASS_NAME[c.cls]}. Detectado: ${detected}. Fuente (${type}): ${item.source}. Afecta a «${clean(repo.name, 60)}». Riesgos: ${risks} Cambios: ${changes}${use}${cost === 'sin datos' ? '' : ` Coste de migración (estimación por el tipo de versión): ${cost}.`} Pruebas: ${scripts.join(', ') || 'no se detectaron scripts de comprobación'}. Falta saber: ${missing.join(', ')}.`,
            project,
            repoId: repo.id,
            origin: 'external',
            confidence: c.cls === 'insufficient' ? 0.3 : type === 'artículo u opinión' ? 0.4 : 0.7,
            evidence: {
              class: c.cls, tech: dep.name, ecosystem: dep.ecosystem ?? '', scope: dep.scope ?? '', file: dep.file ?? '', usedIn, costEstimate: cost, declared: dep.version, installed: dep.installed ?? '', latest: c.version ? show(c.version) : '',
              source: { name: item.source, url: item.url, title, type, published: item.published, consulted: now },
              benefit: clean(redact(item.summary), 240), risks, changes, tests: scripts, missing
            },
            terms: [dep.name.toLowerCase(), c.cls],
            dedupe: key
          }
        })
      }
    }
  }
  return [...best.values()].map((b) => b.draft).slice(0, 60)
}

/** Dependencias presentes en dos o más proyectos: patrón técnico comprobado en los manifiestos. */
export function sharedTech(repos: BrainRepo[]): { tech: string; projects: string[] }[] {
  const map = new Map<string, Set<string>>()
  for (const r of repos) for (const d of r.deps) map.set(d.name, (map.get(d.name) ?? new Set()).add(r.name))
  return [...map].filter(([, p]) => p.size > 1).map(([tech, p]) => ({ tech, projects: [...p] })).sort((a, b) => b.projects.length - a.projects.length || a.tech.localeCompare(b.tech)).slice(0, 15)
}
