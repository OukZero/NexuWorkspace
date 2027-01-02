// Recopila lo que NexuWorkspace ya sabe de UN proyecto (Hito 6). No aprende nada nuevo: lee las tablas de Project Intelligence,
// del conocimiento confirmado y de los planes. La autorización la comprueba quien llama. Todo texto pasa por `clean` (secretos y rutas
// locales tapados) antes de salir.
import type { DatabaseSync } from 'node:sqlite'
import type { KxBasis, KxItemKind } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { normFolder } from '../activity/exclusions'
import { isSensitivePath } from '../projects/discovery-rules'
import { readVerified } from '../projects/analysis/safe-read'
import { sha256 } from './container'

export interface Item {
  uid: string
  kind: KxItemKind
  text: string
  basis: KxBasis
  confidence: number
  createdAt: number
  updatedAt: number
  /** Estado en el origen (active, superseded, pending, rejected…). */
  status: string
  origin: string
}
export interface Link { from: string; to: string; type: 'supersedes' | 'proposes' | 'conflicts-with' }

export interface Snapshot {
  analyzedAt: number
  state: string
  truncated: boolean
  files: { path: string; hash: string; kind: string }[]
  symbols: { file: string; type: string; name: string; basis: KxBasis }[]
  dependencies: { name: string; version: string; file: string }[]
  technologies: { name: string; basis: KxBasis; confidence: number; description: string }[]
  entrypoints: { name: string; file: string }[]
  scripts: { name: string; file: string; command: string }[]
  headings: { file: string; name: string }[]
  imports: { from: string; to: string; target: string }[]
}

export const LIMITS = { files: 6000, symbols: 20000, imports: 20000, items: 2000, history: 500, text: 4000 }

/** Rutas absolutas de cualquier sitio (unidad, recurso de red o carpeta de usuario). Una URL no casa. */
const ABSOLUTE = /(?<![\w:/\\])(?:[A-Za-z]:[\\/]|\\\\[\w.$-]+\\|\/(?:home|Users|root|mnt|var|etc|opt|srv)\/)[^\s"'`<>|;,)]*/g

export interface Cleaner {
  (text: unknown, where: string): string
  findings: Set<string>
}
/** Tapa secretos y sustituye rutas locales; anota dónde lo hizo para que el usuario lo revise. */
export function cleaner(roots: [string, string][]): Cleaner {
  const findings = new Set<string>()
  const variants = roots
    .filter(([p]) => p.length > 3)
    .flatMap(([p, label]) => [p, p.replace(/\\/g, '/'), p.replace(/\\/g, '\\\\')].map((v) => [v, label] as const))
    .sort((a, b) => b[0].length - a[0].length)
  const fn = ((text: unknown, where: string): string => {
    let out = String(text ?? '').slice(0, LIMITS.text)
    const red = redact(out)
    if (red !== out) findings.add(`Posible secreto tapado en ${where}`)
    out = red
    for (const [v, label] of variants) {
      const low = v.toLowerCase()
      let i = out.toLowerCase().indexOf(low)
      while (i >= 0) {
        findings.add(`Ruta local sustituida en ${where}`)
        out = out.slice(0, i) + label + out.slice(i + v.length)
        i = out.toLowerCase().indexOf(low, i + label.length)
      }
    }
    const stripped = out.replace(ABSOLUTE, '<ruta>')
    if (stripped !== out) findings.add(`Ruta local sustituida en ${where}`)
    return stripped.slice(0, LIMITS.text)
  }) as Cleaner
  fn.findings = findings
  return fn
}

type Row = Record<string, string | number | null>
const rows = (c: DatabaseSync, sql: string, ...args: (string | number)[]): Row[] => c.prepare(sql).all(...args) as Row[]
const tableExists = (c: DatabaseSync, t: string): boolean => !!c.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t)
const basisOf = (origin: string): KxBasis => (origin === 'observed' ? 'verified-code' : origin === 'derived' ? 'derived' : 'inferred')

/** Foto de la estructura analizada: la misma función describe la V1 (al exportar) y la V2 (al comparar). */
export function snapshot(conn: DatabaseSync, projectId: number, clean: Cleaner): Snapshot {
  const repo = conn.prepare('SELECT state, last_analysis_at FROM pai_pi_repos WHERE project_id = ?').get(projectId) as { state: string; last_analysis_at: number } | undefined
  const allFiles = rows(conn, "SELECT id, rel_path, hash, kind FROM pai_pi_files WHERE project_id = ? AND state = 'indexed' ORDER BY rel_path LIMIT ?", projectId, LIMITS.files + 1)
  const files = allFiles.slice(0, LIMITS.files).filter((f) => !isSensitivePath(String(f.rel_path)))
  const rel = new Map(files.map((f) => [Number(f.id), String(f.rel_path)]))
  const paths = new Set(rel.values())
  const items = rows(conn, 'SELECT file_id, type, name, description, version, origin, confidence, analyzer FROM pai_pi_items WHERE project_id = ? AND valid = 1 ORDER BY file_id, type, name LIMIT ?', projectId, LIMITS.symbols)
  const out: Snapshot = {
    analyzedAt: repo?.last_analysis_at ?? 0,
    state: repo?.state ?? 'pending',
    truncated: allFiles.length > LIMITS.files || items.length === LIMITS.symbols,
    files: files.map((f) => ({ path: String(f.rel_path), hash: String(f.hash), kind: String(f.kind) })),
    symbols: [], dependencies: [], technologies: [], entrypoints: [], scripts: [], headings: [], imports: []
  }
  for (const r of items) {
    const file = rel.get(Number(r.file_id)) ?? ''
    const type = String(r.type)
    const name = clean(r.name, 'un nombre detectado en el código')
    const basis = basisOf(String(r.origin))
    if (type === 'dependency') out.dependencies.push({ name, version: clean(r.version, 'una versión de dependencia'), file })
    else if (type === 'technology') {
      if (!out.technologies.some((t) => t.name === name)) out.technologies.push({ name, basis, confidence: Number(r.confidence), description: clean(r.description, 'la descripción de una tecnología') })
    } else if (type === 'entrypoint') out.entrypoints.push({ name, file })
    else if (type === 'script') out.scripts.push({ name, file, command: '' })
    else if (r.analyzer === 'docs') {
      if (type === 'heading' && out.headings.length < 500) out.headings.push({ file, name })
    } else if (r.analyzer === 'symbols' && file && type !== 'module' && type !== 'import') out.symbols.push({ file, type, name, basis })
  }
  for (const r of rows(conn, "SELECT file_id, target, resolved FROM pai_pi_relations WHERE project_id = ? AND kind IN ('imports','reexports') ORDER BY file_id, target LIMIT ?", projectId, LIMITS.imports)) {
    const from = rel.get(Number(r.file_id))
    if (!from) continue
    const to = paths.has(String(r.resolved)) ? String(r.resolved) : ''
    out.imports.push({ from, to, target: clean(r.target, 'una importación') })
  }
  // la misma importación puede constar sin resolver y resuelta: se conserva la resuelta
  const resolved = new Set(out.imports.filter((i) => i.to).map((i) => `${i.from}|${i.target}`))
  out.imports = out.imports.filter((i) => i.to || !resolved.has(`${i.from}|${i.target}`))
  return out
}

/** Los comandos de los scripts no se guardan en la base: se releen (verificados por hash) solo para la continuidad completa. */
export async function scriptCommands(snap: Snapshot, root: string, excludedRel: string[], clean: Cleaner): Promise<void> {
  const manifests = [...new Set(snap.scripts.map((s) => s.file))].filter((f) => f.endsWith('package.json')).slice(0, 30)
  for (const file of manifests) {
    const hash = snap.files.find((f) => f.path === file)?.hash
    if (!hash) continue
    const r = await readVerified(root, file, excludedRel, hash, 1024 * 1024)
    if (!r.ok) continue
    let scripts: Record<string, unknown> = {}
    try {
      scripts = (JSON.parse(r.content) as { scripts?: Record<string, unknown> }).scripts ?? {}
    } catch {
      continue
    }
    for (const s of snap.scripts) if (s.file === file && typeof scripts[s.name] === 'string') s.command = clean(scripts[s.name], `el script «${s.name}»`).slice(0, 500)
  }
}

/** Identidad lógica: nombre del paquete declarado o, si no hay, el nombre del proyecto. No depende de rutas ni de ids locales. */
export function logicalIdOf(conn: DatabaseSync, projectId: number, projectName: string): string {
  const pkg = conn.prepare("SELECT name FROM pai_pi_items WHERE project_id = ? AND type = 'package' AND valid = 1 ORDER BY id LIMIT 1").get(projectId) as { name: string } | undefined
  return sha256((pkg?.name ?? projectName).trim().toLowerCase()).slice(0, 32)
}

export interface Knowledge { items: Item[]; links: Link[]; omitted: number }

export function knowledge(
  conn: DatabaseSync,
  projectId: number,
  projectPath: string,
  logicalId: string,
  include: { proposals: boolean; observations: boolean; history: boolean },
  clean: Cleaner
): Knowledge {
  const items: Item[] = []
  const links: Link[] = []
  const seen = new Set<string>()
  let omitted = 0
  // Lo que llegó de otra instalación y se adoptó conserva su identidad y su origen al volver a exportarse
  const imported = new Map<number, { uid: string; origin: string; createdAt: number }>()
  if (tableExists(conn, 'pai_kx_items')) {
    for (const r of rows(conn, "SELECT entry_id, uid, origin, source_created_at FROM pai_kx_items WHERE entry_id > 0 AND state = 'adopted'")) imported.set(Number(r.entry_id), { uid: String(r.uid), origin: String(r.origin), createdAt: Number(r.source_created_at) })
  }
  const push = (kind: KxItemKind, key: string, text: string, rest: Omit<Item, 'uid' | 'kind' | 'text'>, uid?: string): string => {
    const t = clean(text, `conocimiento (${kind})`)
    const id = uid ?? sha256(`${logicalId}|${kind}|${key}|${t}|${rest.createdAt}`).slice(0, 24)
    if (!seen.has(id) && items.length >= LIMITS.items) omitted++
    else if (!seen.has(id)) {
      seen.add(id)
      items.push({ uid: id, kind, text: t, ...rest })
    }
    return id
  }

  const entryUid = new Map<number, string>()
  for (const e of rows(conn, 'SELECT * FROM pai_pk_entries WHERE project_id = ? ORDER BY id', projectId)) {
    const from = imported.get(Number(e.id))
    const active = e.status === 'active'
    entryUid.set(
      Number(e.id),
      push(
        e.kind === 'architectural-decision' ? 'decision' : 'fact',
        `entry:${e.id}`,
        String(e.text),
        { basis: active ? 'user-confirmed' : 'outdated', confidence: 1, createdAt: from?.createdAt ?? Number(e.created_at), updatedAt: Number(e.updated_at), status: String(e.status), origin: from?.origin ?? 'local' },
        from?.uid
      )
    )
  }
  for (const h of rows(conn, "SELECT entry_id, new_text, at FROM pai_pk_history WHERE project_id = ? AND action = 'supersede' ORDER BY id", projectId)) {
    const old = entryUid.get(Number(h.entry_id))
    const next = items.find((i) => i.status === 'active' && i.text === clean(h.new_text, 'el historial'))
    if (old && next) links.push({ from: next.uid, to: old, type: 'supersedes' })
  }
  if (include.proposals) {
    for (const p of rows(conn, "SELECT * FROM pai_pk_proposals WHERE scope = 'project' AND project_id = ? AND status = 'pending' ORDER BY id", projectId)) {
      const uid = push('proposal', `proposal:${p.id}`, String(p.text), { basis: p.origin === 'user' ? 'unknown' : 'inferred', confidence: Number(p.confidence), createdAt: Number(p.created_at), updatedAt: Number(p.created_at), status: 'pending', origin: 'local' })
      const other = entryUid.get(Number(p.conflict_with))
      if (other) links.push({ from: uid, to: other, type: 'conflicts-with' })
    }
  }
  for (const s of rows(conn, 'SELECT * FROM pai_pk_summaries WHERE project_id = ? ORDER BY kind', projectId)) {
    let facts: { text?: string; level?: string; confidence?: number }[] = []
    try {
      facts = (JSON.parse(String(s.content)) as { facts?: typeof facts }).facts ?? []
    } catch {
      /* resumen ilegible: no se exporta */
    }
    for (const f of facts) {
      const basis: KxBasis = f.level === 'direct' ? 'verified-code' : f.level === 'derived' ? 'derived' : f.level === 'inference' ? 'inferred' : 'unknown'
      push('summary', `summary:${s.kind}`, String(f.text ?? ''), { basis, confidence: Number(f.confidence ?? 0), createdAt: Number(s.created_at), updatedAt: Number(s.analyzed_at), status: 'active', origin: 'local' })
    }
  }
  if (include.observations) {
    // solo las ligadas de forma verificable a la carpeta del proyecto (las demás son actividad personal)
    for (const o of rows(conn, "SELECT * FROM pai_observations WHERE scope_kind = 'folder' AND scope_value = ? ORDER BY id LIMIT 200", normFolder(projectPath))) {
      push('observation', `obs:${o.id}`, String(o.description), { basis: 'derived', confidence: Number(o.confidence), createdAt: Number(o.created_at), updatedAt: Number(o.period_end), status: 'active', origin: 'local' })
    }
  }
  if (include.history) {
    const total = Number((conn.prepare('SELECT COUNT(*) AS n FROM pai_pk_history WHERE project_id = ?').get(projectId) as { n: number }).n)
    omitted += Math.max(0, total - LIMITS.history)
    for (const h of rows(conn, 'SELECT * FROM (SELECT * FROM pai_pk_history WHERE project_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id', projectId, LIMITS.history)) {
      // proponer o rechazar NO confirma nada: esas filas solo salen si se piden las propuestas, y nunca como hechos
      const unconfirmed = h.action === 'propose' || h.action === 'reject'
      if (unconfirmed && !include.proposals) continue
      const label = h.action === 'propose' ? 'propuesta (sin confirmar)' : h.action === 'reject' ? 'propuesta rechazada' : h.action
      // en una propuesta, `old_text` es la entrada con la que chocaba
      const text = [label, h.old_text && `antes: ${h.old_text}`, h.new_text && `después: ${h.new_text}`].filter(Boolean).join(' · ')
      push('history', `hist:${h.id}`, text, { basis: unconfirmed ? 'unknown' : 'user-confirmed', confidence: unconfirmed ? 0 : 1, createdAt: Number(h.at), updatedAt: Number(h.at), status: String(h.action), origin: 'local' })
    }
    if (tableExists(conn, 'pai_plans')) {
      for (const p of rows(conn, 'SELECT id, request, state, error, created_at, updated_at FROM pai_plans WHERE project_id = ? ORDER BY created_at LIMIT 200', projectId)) {
        const text = `Plan (${p.state}): ${p.request}${p.error ? ` — ${p.error}` : ''}`
        // una petición de plan es una intención, no un hecho comprobado
        push('history', `plan:${p.id}`, text, { basis: 'unknown', confidence: 0, createdAt: Number(p.created_at), updatedAt: Number(p.updated_at), status: `plan:${p.state}`, origin: 'local' })
      }
    }
  }
  return { items, links: links.filter((l) => seen.has(l.from) && seen.has(l.to)), omitted }
}
