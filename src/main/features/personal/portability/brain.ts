// El Cerebro Central dentro del paquete `nexu.knowledge` (Hito 10): `knowledge/brain.json`, opcional para no romper paquetes antiguos.
// Viaja lo que explica cada conocimiento (estado, procedencia, evidencia, historial y relaciones), nunca conversaciones ni ids locales.
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { BrainItemKind, BrainLinkType, BrainOrigin, BrainStatus } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { normProject } from '../activity/exclusions'
import { topicTokens } from '../context/project/learning'
import { createBrainStore, LINK_TYPES } from '../brain/store'
import type { Cleaner } from './collect'
import { PackageError } from './container'

export const BRAIN_FILE = 'knowledge/brain.json'
const MAX_ITEMS = 500
const MAX_HISTORY = 20
/** Las recomendaciones y vulnerabilidades no viajan: cada instalación las vuelve a calcular con sus dependencias. */
const KINDS: BrainItemKind[] = ['solution', 'decision', 'correction']
const STATUSES: BrainStatus[] = ['pending', 'confirmed', 'rejected', 'obsolete']
const ORIGINS: BrainOrigin[] = ['user', 'model', 'derived', 'external']
const TEXTS = ['quote', 'stage', 'detection', 'author', 'reason', 'userReason', 'taskTitle', 'userConfirmation', 'verification', 'problem', 'command', 'error']
const LISTS = ['discarded', 'limitations', 'files', 'executedFiles', 'userDecisions']

export interface BrainEntry {
  uid: string
  kind: BrainItemKind
  title: string
  text: string
  origin: BrainOrigin
  status: BrainStatus
  confidence: number
  evidence: Record<string, unknown>
  createdAt: number
  updatedAt: number
  history: { at: number; action: string; newText: string }[]
}
export interface BrainPack {
  items: BrainEntry[]
  links: { type: BrainLinkType; from: string; to: string; evidence: string }[]
}

/** Solo los campos conocidos de la evidencia, ya tapados. */
function evidenceOf(raw: Record<string, unknown>, text: (v: unknown) => string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const k of TEXTS) if (typeof raw[k] === 'string' && raw[k]) out[k] = text(raw[k])
  for (const k of LISTS) if (Array.isArray(raw[k])) out[k] = (raw[k] as unknown[]).filter((x) => typeof x === 'string').slice(0, 30).map(text)
  if (Array.isArray(raw.checks)) {
    out.checks = (raw.checks as { label?: unknown; ok?: unknown }[]).slice(0, 20).flatMap((c) => (typeof c?.label === 'string' ? [{ label: text(c.label), ok: c.ok === true ? true : c.ok === false ? false : null }] : []))
  }
  return out
}

type Row = Record<string, unknown>

export function collectBrain(conn: DatabaseSync, projectId: number, projectName: string, proposals: boolean, clean: Cleaner): BrainPack {
  const store = createBrainStore(conn)
  const marks = KINDS.map(() => '?').join(',')
  const rows = conn.prepare(`SELECT id FROM pai_knowledge WHERE kind IN (${marks}) AND (repo_id = ? OR (repo_id = 0 AND project = ?)) ORDER BY id LIMIT ?`).all(...KINDS, projectId, normProject(projectName), MAX_ITEMS) as Row[]
  const uids = new Map<string, string>()
  const items: BrainEntry[] = []
  for (const r of rows) {
    const i = store.get(Number(r.id))!
    const history = store.history(i.id)
    // sin pedir las propuestas, solo sale lo que llegaste a confirmar (aunque luego quedara obsoleto)
    if (!proposals && !(i.status === 'confirmed' || (i.status === 'obsolete' && history.some((h) => h.action === 'confirm')))) continue
    const text = (v: unknown): string => clean(v, 'el cerebro')
    const uid = `b${items.length + 1}`
    uids.set(`knowledge:${i.id}`, uid)
    items.push({
      uid,
      kind: i.kind,
      title: text(i.title),
      text: text(i.text),
      origin: i.origin,
      status: i.status,
      confidence: i.confidence,
      evidence: evidenceOf(i.evidence, text),
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
      history: history.slice(0, MAX_HISTORY).map((h) => ({ at: h.at, action: h.action, newText: text(h.newText) }))
    })
  }
  const links: BrainPack['links'] = []
  for (const [ref, uid] of uids) {
    for (const l of store.linksOf(ref, 100)) {
      const to = uids.get(l.dst)
      if (l.src === ref && to) links.push({ type: l.type, from: uid, to, evidence: clean(l.evidence, 'el cerebro') })
    }
  }
  return { items, links }
}

const bad = (why: string): never => {
  throw new PackageError(`Paquete no válido: ${why}.`)
}
const str = (v: unknown, max: number): string => (typeof v === 'string' && v.length <= max && !v.includes('\0') ? v : bad('el cerebro tiene un texto no admitido'))
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : bad('el cerebro tiene un número no admitido'))
const arr = (v: unknown, max: number): Row[] => (Array.isArray(v) && v.length <= max && v.every((x) => !!x && typeof x === 'object') ? (v as Row[]) : bad('el cerebro tiene una lista no admitida'))
const one = <T extends string>(v: unknown, list: readonly T[]): T => (list.includes(v as T) ? (v as T) : bad('el cerebro tiene un valor desconocido'))

export function parseBrain(raw: unknown): BrainPack {
  const doc = (raw ?? {}) as Row
  const uids = new Set<string>()
  const items = arr(doc.items, MAX_ITEMS).map((i): BrainEntry => {
    const uid = str(i.uid, 80)
    if (!uid || uids.has(uid)) bad('el cerebro repite identificadores')
    uids.add(uid)
    return {
      uid,
      kind: one(i.kind, KINDS),
      title: str(i.title, 400),
      text: str(i.text, 4000),
      origin: one(i.origin, ORIGINS),
      status: one(i.status, STATUSES),
      confidence: Math.min(1, num(i.confidence)),
      evidence: evidenceOf((i.evidence ?? {}) as Row, (v) => str(v, 4000)),
      createdAt: num(i.createdAt),
      updatedAt: num(i.updatedAt),
      history: arr(i.history, MAX_HISTORY).map((h) => ({ at: num(h.at), action: str(h.action, 60), newText: str(h.newText, 4000) }))
    }
  })
  const links = arr(doc.links, MAX_ITEMS * 4).map((l) => {
    if (!uids.has(l.from as string) || !uids.has(l.to as string)) bad('el cerebro enlaza elementos inexistentes')
    return { type: one(l.type, LINK_TYPES), from: l.from as string, to: l.to as string, evidence: str(l.evidence, 300) }
  })
  return { items, links }
}

export interface ImportTarget {
  importId: number
  packageName: string
  logicalId: string
  project: string
  repoId: number
}

export function importBrain(conn: DatabaseSync, pack: BrainPack, t: ImportTarget): { added: number; duplicates: number; conflicts: number } {
  const store = createBrainStore(conn)
  const res = store.importItems(
    pack.items.map((i) => {
      const evidence = evidenceOf(i.evidence, (v) => redact(String(v)))
      const claim = String(evidence.quote ?? i.text)
      return {
        kind: i.kind,
        title: redact(i.title),
        text: redact(i.text),
        project: t.project,
        repoId: t.repoId,
        origin: 'external' as const,
        confidence: Math.min(0.5, i.confidence),
        evidence: { ...evidence, imported: { importId: t.importId, package: redact(t.packageName), originalStatus: i.status, originalOrigin: i.origin, originalCreatedAt: i.createdAt } },
        terms: topicTokens(`${i.title} ${claim}`).slice(0, 30),
        dedupe: `kx:${t.logicalId}:${createHash('sha256').update(`${i.kind}\n${claim}`).digest('hex').slice(0, 20)}`,
        history: i.history,
        // lo que allí se rechazó o quedó obsoleto no debe volver como propuesta
        status: i.status === 'rejected' || i.status === 'obsolete' ? i.status : undefined
      }
    })
  )
  const id = new Map(pack.items.map((i, k) => [i.uid, res.ids[k]]))
  for (const l of pack.links) {
    const [a, b] = [id.get(l.from), id.get(l.to)]
    if (a && b && a !== b) store.link({ type: l.type, src: `knowledge:${a}`, dst: `knowledge:${b}`, provenance: 'external-source', evidence: l.evidence, confidence: 0.5 })
  }
  return { added: res.added, duplicates: res.duplicates, conflicts: res.conflicts }
}

/** Revertir la importación retira lo que no hayas decidido tú; lo confirmado o rechazado aquí es tuyo. */
export function revertBrain(conn: DatabaseSync, importId: number): number {
  return createBrainStore(conn).purge((i) => (i.evidence.imported as { importId?: number } | undefined)?.importId === importId && i.status !== 'confirmed' && !i.evidence.decidedAt, [])
}
