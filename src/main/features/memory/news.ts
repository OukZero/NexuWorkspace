// Vigía de novedades: lee feeds RSS/Atom y releases de GitHub, filtra por relevancia SIN IA
// (palabras clave + embeddings locales) y redacta UN resumen diario (una sola llamada a Haiku).
import { createHash } from 'crypto'
import type { NewsConfig, NewsDigest, NewsItem, NewsSource, NewsState } from '../../../shared/types'
import { getDb } from '../../db'
import { notify } from '../../notify'
import { askClaude } from '../ai/summary'
import { embed } from './embedder'
import { bump, codePaths, getKv, getMetrics, memDb, setKv } from './store'

const DAY = 86_400_000
const MAX_PER_SOURCE = 30
const MAX_AGE = 14 * DAY
const KEEP = 30 * DAY
const MIN_DIGEST = 0.4
const MIN_URGENT = 0.3
const MAX_ALERTS = 3
const UA = 'Mozilla/5.0 (compatible; ShutokiNews/1.0)'
// umbrales de similitud coseno (e5 da valores altos incluso sin relación); se ajustan con NEWS_DEBUG=1
const SEM_FLOOR = 0.79
const SEM_CEIL = 0.87

const feed = (id: string, name: string, url: string): NewsSource => ({ id, kind: 'rss', name, url, enabled: true })
const gh = (repo: string): NewsSource => ({ id: `gh-${repo.replace('/', '-')}`, kind: 'github', name: `Releases · ${repo}`, url: repo, enabled: true })

export const DEFAULT_SOURCES: NewsSource[] = [
  feed('hn', 'Hacker News (≥150)', 'https://hnrss.org/frontpage?points=150'),
  feed('github-blog', 'GitHub Blog', 'https://github.blog/feed/'),
  feed('openai', 'OpenAI', 'https://openai.com/news/rss.xml'),
  feed('google-ai', 'Google AI', 'https://blog.google/technology/ai/rss/'),
  feed('ts-blog', 'TypeScript', 'https://devblogs.microsoft.com/typescript/feed/'),
  feed('node', 'Node.js', 'https://nodejs.org/en/feed/blog.xml'),
  feed('react', 'React', 'https://react.dev/rss.xml'),
  feed('fowler', 'Martin Fowler', 'https://martinfowler.com/feed.atom'),
  feed('aws', 'AWS · Novedades', 'https://aws.amazon.com/about-aws/whats-new/recent/feed/'),
  feed('willison', 'Simon Willison', 'https://simonwillison.net/atom/everything/'),
  feed('hf', 'Hugging Face', 'https://huggingface.co/blog/feed.xml'),
  gh('anthropics/claude-code'),
  gh('electron/electron'),
  gh('microsoft/TypeScript'),
  gh('vitejs/vite'),
  feed('spring', 'Spring', 'https://spring.io/blog.atom'),
  feed('nextjs', 'Next.js', 'https://nextjs.org/feed.xml'),
  feed('dotnet', '.NET', 'https://devblogs.microsoft.com/dotnet/feed/'),
  feed('inside-java', 'Inside Java', 'https://inside.java/feed.xml'),
  gh('spring-projects/spring-boot'),
  gh('vercel/next.js'),
  gh('dotnet/runtime'),
  gh('nodejs/node')
]

export const DEFAULT_TOPICS = ['ai', 'llm', 'agents', 'claude', 'typescript', 'react', 'electron', 'aws', 'architecture', 'best practices', 'security', 'testing', 'ide', 'vscode', 'agile', 'java', 'spring boot', 'spring', 'node.js', 'next.js', 'c#', '.net']

// Versión de los valores por defecto: al subirla, se añaden una sola vez los que falten sin pisar lo que el usuario quitó después.
const SEED_VERSION = 2

const DEFAULT_CONFIG: NewsConfig = { enabled: true, hour: 8, aiSummary: true, telegram: true, topics: DEFAULT_TOPICS, sources: DEFAULT_SOURCES }

const URGENT = /cve-\d{4}-\d+|vulnerab|zero[- ]day|security (advisory|fix|update|release)|critical (security|vulnerab|bug|fix|update|patch|issue)|breaking change|deprecat|end[- ]of[- ]life|\beol\b|retire|sunset|actively exploited/i

let ready = false
let running = false
let lastError: string | undefined

function init(): void {
  if (ready) return
  memDb().exec(`
    CREATE TABLE IF NOT EXISTS news_items (
      id TEXT PRIMARY KEY, source_id TEXT NOT NULL, source TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL,
      summary TEXT NOT NULL, published INTEGER NOT NULL, score REAL NOT NULL, topics TEXT NOT NULL,
      urgent INTEGER NOT NULL DEFAULT 0, notified INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0,
      first_seen INTEGER NOT NULL, digested INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS news_digests (day TEXT PRIMARY KEY, text TEXT NOT NULL, ts INTEGER NOT NULL, ai INTEGER NOT NULL, count INTEGER NOT NULL);
  `)
  ready = true
}

export function getConfig(): NewsConfig {
  let c = getKv<Partial<NewsConfig>>('news_config', {})
  if (c.sources?.length && getKv<number>('news_seed_v', 1) < SEED_VERSION) {
    const ids = new Set(c.sources.map((s) => s.id))
    const tps = new Set(c.topics ?? [])
    c = {
      ...c,
      sources: [...c.sources, ...DEFAULT_SOURCES.filter((s) => !ids.has(s.id))],
      topics: [...(c.topics ?? []), ...DEFAULT_TOPICS.filter((t) => !tps.has(t))]
    }
    setKv('news_config', c)
  }
  if (getKv<number>('news_seed_v', 1) < SEED_VERSION) setKv('news_seed_v', SEED_VERSION)
  return { ...DEFAULT_CONFIG, ...c, sources: c.sources?.length ? c.sources : DEFAULT_SOURCES, topics: c.topics?.length ? c.topics : DEFAULT_TOPICS }
}
export function setConfig(c: NewsConfig): void {
  const hour = Math.min(23, Math.max(0, Math.round(Number(c.hour) || 0)))
  const topics = [...new Set(c.topics.map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 40)
  const sources = c.sources
    .filter((s) => s && s.url?.trim())
    .map((s) => ({ ...s, url: s.url.trim(), id: s.id || createHash('sha1').update(s.kind + s.url).digest('hex').slice(0, 10) }))
  setKv('news_config', { ...c, hour, topics, sources })
}

// ---------- stack detectado en el código indexado ----------
const EXT: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', py: 'python', cs: 'c#', java: 'java', go: 'golang', rs: 'rust', sql: 'sql', ps1: 'powershell' }
export function detectStack(): string[] {
  init()
  const n: Record<string, number> = {}
  for (const p of codePaths()) {
    const t = EXT[p.split('.').pop()?.toLowerCase() ?? '']
    if (t) n[t] = (n[t] ?? 0) + 1
  }
  return Object.entries(n).filter(([, c]) => c >= 5).sort((a, b) => b[1] - a[1]).map(([t]) => t)
}

// ---------- lectura de feeds ----------
interface Raw { title: string; url: string; summary: string; published: number }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
const decode = (s: string): string =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return ENT[e.toLowerCase()] ?? m
  })
const clean = (s: string): string =>
  decode(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
const tag = (block: string, names: string[]): string => {
  for (const n of names) {
    const m = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i').exec(block)
    if (m) return m[1]
  }
  return ''
}

export function parseFeed(xml: string): Raw[] {
  const out: Raw[] = []
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? []
  for (const b of blocks.slice(0, MAX_PER_SOURCE * 2)) {
    const title = clean(tag(b, ['title']))
    let url = ''
    // Atom: <link href=… rel="alternate"/>; RSS: <link>texto</link>
    for (const l of b.match(/<link\b[^>]*>/gi) ?? []) {
      const href = /href=["']([^"']+)["']/i.exec(l)?.[1]
      const rel = /rel=["']([^"']+)["']/i.exec(l)?.[1]
      if (href && (!rel || rel === 'alternate')) {
        url = decode(href)
        break
      }
    }
    if (!url) url = clean(tag(b, ['link'])) || clean(tag(b, ['guid']))
    const summary = clean(tag(b, ['description', 'summary', 'content:encoded', 'content'])).slice(0, 600)
    const d = Date.parse(clean(tag(b, ['pubDate', 'published', 'updated', 'dc:date'])))
    if (!title || !/^https?:\/\//i.test(url)) continue
    out.push({ title, url, summary, published: Number.isFinite(d) ? d : Date.now() })
  }
  return out
}

async function fetchSource(s: NewsSource): Promise<Raw[]> {
  const url = s.kind === 'github' ? `https://github.com/${s.url.replace(/^\/|\/$/g, '')}/releases.atom` : s.url
  if (!/^https:\/\//i.test(url)) throw new Error('solo https')
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const text = (await res.text()).slice(0, 2_000_000)
  const items = parseFeed(text)
  if (!items.length) throw new Error('feed vacío o no reconocido')
  const min = Date.now() - MAX_AGE
  return items.filter((i) => i.published >= min).sort((a, b) => b.published - a.published).slice(0, MAX_PER_SOURCE)
}

// ---------- relevancia ----------
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function matcher(term: string): RegExp {
  return term.length <= 3 ? new RegExp(`(^|[^a-z0-9])${esc(term)}([^a-z0-9]|$)`, 'i') : new RegExp(esc(term), 'i')
}

function keywordScore(title: string, summary: string, terms: string[]): { kw: number; hit: string[] } {
  let w = 0
  const hit: string[] = []
  for (const t of terms) {
    const re = matcher(t)
    const inTitle = re.test(title)
    const inSum = !inTitle && re.test(summary)
    if (inTitle || inSum) {
      w += inTitle ? 2 : 1
      hit.push(t)
    }
  }
  return { kw: Math.min(1, w / 3), hit }
}

const cos = (a: Float32Array, b: Float32Array): number => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

async function semanticScores(texts: string[], terms: string[]): Promise<(number | null)[]> {
  if (!texts.length) return []
  try {
    const [qs, ps] = await Promise.all([embed(terms, 'query'), embed(texts, 'passage')])
    const raw = ps.map((p) => Math.max(...qs.map((q) => cos(p, q))))
    if (process.env.NEWS_DEBUG) {
      const s = [...raw].sort((a, b) => a - b)
      const q = (f: number): string => s[Math.min(s.length - 1, Math.floor(s.length * f))].toFixed(3)
      console.log(`[vigía] similitud n=${s.length} min=${q(0)} p25=${q(0.25)} p50=${q(0.5)} p75=${q(0.75)} p90=${q(0.9)} max=${q(1)}`)
    }
    return raw.map((r) => Math.min(1, Math.max(0, (r - SEM_FLOOR) / (SEM_CEIL - SEM_FLOOR))))
  } catch (err) {
    console.error('[vigía] embeddings no disponibles, solo palabras clave:', (err as Error).message)
    return texts.map(() => null)
  }
}

// ---------- recogida ----------
const idOf = (url: string): string => createHash('sha1').update(url).digest('hex').slice(0, 16)

async function collect(cfg: NewsConfig): Promise<{ added: number }> {
  const terms = [...new Set([...cfg.topics, ...detectStack()])]
  const stats: Record<string, { ok: boolean; error?: string; items: number }> = getKv('news_srcstats', {})
  const sources = cfg.sources.filter((s) => s.enabled)
  const results = await Promise.all(sources.map(async (s) => {
    try {
      return { s, items: await fetchSource(s), error: undefined as string | undefined }
    } catch (err) {
      return { s, items: [] as Raw[], error: (err as Error).message }
    }
  }))

  const seen = memDb().prepare('SELECT 1 FROM news_items WHERE id = ?')
  const fresh: { s: NewsSource; r: Raw; id: string }[] = []
  for (const { s, items, error } of results) {
    stats[s.id] = { ok: !error, error, items: items.length }
    for (const r of items) {
      const id = idOf(r.url)
      if (!seen.get(id) && !fresh.some((f) => f.id === id)) fresh.push({ s, r, id })
    }
  }
  setKv('news_srcstats', stats)

  const sem = await semanticScores(fresh.map((f) => `${f.r.title}. ${f.r.summary}`.slice(0, 500)), terms)
  const ins = memDb().prepare('INSERT OR IGNORE INTO news_items (id, source_id, source, title, url, summary, published, score, topics, urgent, first_seen) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
  const now = Date.now()
  fresh.forEach((f, i) => {
    const { kw, hit } = keywordScore(f.r.title, f.r.summary, terms)
    const sm = sem[i]
    let score = sm == null ? kw : 0.5 * kw + 0.5 * sm
    // las versiones estables de lo que usas importan siempre; los betas/RC, no
    if (f.s.kind === 'github' && !/alpha|beta|rc|nightly|canary|preview|-next/i.test(f.r.title)) score = Math.max(score, 0.6)
    score = Math.round(score * 100) / 100
    const urgent = score >= MIN_URGENT && URGENT.test(f.r.title) ? 1 : 0
    ins.run(f.id, f.s.id, f.s.name, f.r.title, f.r.url, f.r.summary, f.r.published, score, JSON.stringify(hit.slice(0, 5)), urgent, now)
  })
  memDb().prepare('DELETE FROM news_items WHERE first_seen < ?').run(now - KEEP)
  // marca la salud de cada fuente en la config (para la interfaz)
  const upd = cfg.sources.map((s) => (stats[s.id] ? { ...s, lastOk: stats[s.id].ok ? now : s.lastOk, lastError: stats[s.id].error } : s))
  setKv('news_config', { ...cfg, sources: upd })
  bump('news_runs')
  bump('news_items', fresh.length)
  return { added: fresh.length }
}

function alerts(cfg: NewsConfig): void {
  const rows = memDb().prepare('SELECT id, title, source FROM news_items WHERE urgent = 1 AND notified = 0 ORDER BY score DESC, published DESC LIMIT ?').all(MAX_ALERTS) as { id: string; title: string; source: string }[]
  for (const r of rows) {
    notify({ kind: 'news', title: `Urgente · ${r.source}`, body: r.title, goto: 'news', tg: cfg.telegram })
    memDb().prepare('UPDATE news_items SET notified = 1 WHERE id = ?').run(r.id)
    bump('news_alerts')
  }
  // el resto de urgentes antiguos no se avisan: evita ráfagas en la primera ejecución
  memDb().prepare('UPDATE news_items SET notified = 1 WHERE urgent = 1 AND notified = 0').run()
}

// ---------- resumen diario ----------
const today = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const rowToItem = (r: Record<string, unknown>): NewsItem => ({
  id: r.id as string, sourceId: r.source_id as string, source: r.source as string, title: r.title as string, url: r.url as string,
  summary: r.summary as string, published: r.published as number, score: r.score as number,
  topics: JSON.parse((r.topics as string) || '[]') as string[], urgent: !!r.urgent, read: !!r.read
})

function plainDigest(items: NewsItem[]): string {
  return '## Novedades de hoy\n\n' + items.slice(0, 15).map((i) => `- **${i.title}** — ${i.source} · [abrir](${i.url})`).join('\n')
}

async function digest(cfg: NewsConfig, force: boolean): Promise<void> {
  const rows = memDb().prepare('SELECT * FROM news_items WHERE (score >= ? OR (urgent = 1 AND score >= ?)) AND (digested = 0 OR ?) AND (published >= ? OR urgent = 1) ORDER BY urgent DESC, score DESC, published DESC LIMIT 25').all(MIN_DIGEST, MIN_URGENT, force ? 1 : 0, Date.now() - 3 * DAY) as Record<string, unknown>[]
  const items = rows.map(rowToItem)
  if (!items.length) return
  let text = ''
  let ai = false
  if (cfg.aiSummary) {
    const list = items.map((i, n) => `${n + 1}. [${i.source}] ${i.title} — ${i.summary.slice(0, 220)} (${i.url})`).join('\n')
    const prompt = `Eres el vigía tecnológico de un desarrollador. Redacta en español, en markdown y en máximo 350 palabras, un resumen de las novedades de hoy con estas secciones: "Lo importante hoy", "Para tu stack" y "Buenas prácticas / lectura". Prioriza lo accionable, enlaza con [texto](url) y no inventes nada que no esté en la lista.\n\nNOVEDADES:\n${list}`
    try {
      bump('news_ai_calls')
      text = (await askClaude(prompt, getDb().settings.claudeCmd, 120_000)).trim()
      ai = text.length > 40
    } catch (err) {
      lastError = `Resumen con IA falló: ${(err as Error).message}`
    }
  }
  if (!text || !ai) text = plainDigest(items)
  const d: NewsDigest = { day: today(), text, ts: Date.now(), ai, count: items.length }
  memDb().prepare('INSERT OR REPLACE INTO news_digests (day, text, ts, ai, count) VALUES (?,?,?,?,?)').run(d.day, d.text, d.ts, d.ai ? 1 : 0, d.count)
  memDb().prepare(`UPDATE news_items SET digested = 1 WHERE id IN (${items.map(() => '?').join(',')})`).run(...items.map((i) => i.id))
  setKv('news_last_digest', d.day)
  notify({ kind: 'news', title: 'Resumen de novedades', body: `${items.length} novedades relevantes para ti.`, goto: 'news', tg: cfg.telegram })
}

export async function runWatcher(withDigest: boolean, force = false): Promise<void> {
  if (running) return
  running = true
  lastError = undefined
  try {
    init()
    const cfg = getConfig()
    await collect(cfg)
    alerts(cfg)
    if (withDigest) await digest(cfg, force)
    setKv('news_last_run', Date.now())
  } catch (err) {
    lastError = (err as Error).message
    console.error('[vigía]', lastError)
  } finally {
    running = false
  }
}

export function newsState(): NewsState {
  init()
  const rows = memDb().prepare('SELECT * FROM news_items ORDER BY published DESC LIMIT 200').all() as Record<string, unknown>[]
  const dg = memDb().prepare('SELECT * FROM news_digests ORDER BY day DESC LIMIT 1').get() as { day: string; text: string; ts: number; ai: number; count: number } | undefined
  return {
    config: getConfig(),
    items: rows.map(rowToItem),
    digest: dg ? { day: dg.day, text: dg.text, ts: dg.ts, ai: !!dg.ai, count: dg.count } : null,
    running,
    lastRun: getKv<number | null>('news_last_run', null),
    stack: detectStack(),
    error: lastError
  }
}

export function markRead(id: string | null): void {
  init()
  if (id) memDb().prepare('UPDATE news_items SET read = 1 WHERE id = ?').run(id)
  else memDb().prepare('UPDATE news_items SET read = 1').run()
}

export function newsMetrics(): { runs: number; items: number; unread: number; alerts: number; aiCalls: number; lastRun: number | null; lastDigest: string | null; sources: { name: string; ok: boolean; error?: string; items: number }[] } {
  init()
  const m = getMetrics()
  const stats = getKv<Record<string, { ok: boolean; error?: string; items: number }>>('news_srcstats', {})
  const unread = (memDb().prepare('SELECT COUNT(*) AS n FROM news_items WHERE read = 0 AND score >= ?').get(MIN_DIGEST) as { n: number }).n
  return {
    runs: m.news_runs ?? 0,
    items: m.news_items ?? 0,
    unread,
    alerts: m.news_alerts ?? 0,
    aiCalls: m.news_ai_calls ?? 0,
    lastRun: getKv<number | null>('news_last_run', null),
    lastDigest: getKv<string | null>('news_last_digest', null),
    sources: getConfig().sources.filter((s) => s.enabled).map((s) => ({ name: s.name, ok: stats[s.id]?.ok ?? false, error: stats[s.id]?.error, items: stats[s.id]?.items ?? 0 }))
  }
}

// ---------- planificador ----------
export function startWatcher(): void {
  if (process.env.SHUTOKI_TEST) return // las pruebas e2e no deben salir a internet
  const tick = (): void => {
    try {
      init()
      const cfg = getConfig()
      if (!cfg.enabled || running) return
      const now = new Date()
      const due = now.getHours() >= cfg.hour && getKv<string | null>('news_last_digest', null) !== today()
      const last = getKv<number>('news_last_run', 0)
      if (due) void runWatcher(true)
      else if (Date.now() - last > 6 * 3_600_000) void runWatcher(false)
    } catch (err) {
      console.error('[vigía] planificador:', (err as Error).message)
    }
  }
  setTimeout(tick, 90_000)
  setInterval(tick, 30 * 60_000).unref?.()
}
