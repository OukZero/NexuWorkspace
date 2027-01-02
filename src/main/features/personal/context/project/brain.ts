import type { DatabaseSync } from 'node:sqlite'
import type { PersonalBrain, PersonalBrainNote, PersonalPiNetwork, PersonalPkEntry, PersonalPkProposal } from '../../../../../shared/types'

/**
 * «Cerebro» de un proyecto: une lo que Nexu sabe (entradas confirmadas y propuestas) con lo que el proyecto tiene (archivos del
 * catálogo). La unión es textual y demostrable: la nota nombra una ruta, un nombre de archivo único o un símbolo. Solo lectura;
 * no llama a ningún modelo ni guarda nada.
 */
const MAX_NOTES = 40
const MAX_DARK = 18
const FILE_LIKE = /\.(?:tsx?|jsx?|mjs|cjs|py|java|cs|go|rs|php|rb|kt|swift|vue|json|ya?ml|toml|md|css|scss|html|sql)$/

export interface BrainInput {
  conn: DatabaseSync
  projectId: number
  entries: PersonalPkEntry[]
  proposals: PersonalPkProposal[]
  network: PersonalPiNetwork
}

export function buildBrain({ conn, projectId, entries, proposals, network }: BrainInput): PersonalBrain {
  const paths = (conn.prepare("SELECT rel_path FROM pai_pi_files WHERE project_id = ? AND state = 'indexed'").all(projectId) as { rel_path: string }[]).map((r) => r.rel_path)
  const known = new Set(paths)
  const byName = new Map<string, string[]>()
  for (const p of paths) {
    const name = p.slice(p.lastIndexOf('/') + 1)
    if (!byName.get(name)?.push(p)) byName.set(name, [p])
  }
  const symbols = conn.prepare(
    "SELECT DISTINCT f.rel_path AS rel FROM pai_pi_items i JOIN pai_pi_files f ON f.id = i.file_id WHERE i.project_id = ? AND i.name = ? AND i.valid = 1 AND i.type NOT IN ('import', 'module') AND f.state = 'indexed' LIMIT 3"
  )

  const link = (text: string): { files: string[]; missing: string[] } => {
    const files = new Set<string>()
    const missing = new Set<string>()
    for (const raw of text.match(/[^\s"'`()<>[\]{},;:«»]+/g) ?? []) {
      const t = raw.replace(/^\.\//, '').replace(/[.!?]+$/, '')
      if (known.has(t)) files.add(t)
      else if (FILE_LIKE.test(t)) {
        const hits = byName.get(t)
        if (hits?.length === 1) files.add(hits[0])
        // «Node.js» y similares no son archivos: solo cuenta como desaparecido lo que se escribe como nombre o ruta de archivo
        else if (!hits && (t.includes('/') || /^[a-z]|[a-z][A-Z]/.test(t))) missing.add(t)
      }
    }
    for (const name of new Set(text.match(/[A-Za-z_$][\w$]{2,}/g) ?? [])) {
      // una palabra corriente no es un símbolo: debe parecer un identificador o ir marcada como código
      if (!/[a-z][A-Z]|_|\$/.test(name) && !text.includes(`\`${name}\``) && !text.includes(`${name}(`)) continue
      const rows = symbols.all(projectId, name) as { rel: string }[]
      if (rows.length === 1) files.add(rows[0].rel)
    }
    return { files: [...files].slice(0, 8), missing: [...missing].slice(0, 4) }
  }

  const note = (key: string, id: number, text: string, pending: boolean, conflictWith = 0, conflictText = ''): PersonalBrainNote => {
    const l = link(text)
    return { key, id, pending, text, status: pending ? 'pend' : l.missing.length ? 'old' : 'ok', conflictWith, conflictText, ...l }
  }
  const notes = [
    ...proposals.filter((p) => p.scope === 'project' && p.projectId === projectId).map((p) => note(`p${p.id}`, p.id, p.text, true, p.conflictWith, p.conflictText)),
    ...entries.map((e) => note(`e${e.id}`, e.id, e.text, false))
  ].slice(0, MAX_NOTES)

  const degree = new Map((network.found ? network.nodes : []).map((n) => [n.rel, n.in + n.out]))
  const explained = new Set(notes.flatMap((n) => n.files))
  const dark = [...degree.keys()].filter((r) => !explained.has(r)).sort((a, b) => degree.get(b)! - degree.get(a)!).slice(0, MAX_DARK)
  return {
    projectId,
    found: paths.length > 0,
    reason: paths.length ? '' : 'Este proyecto todavía no se ha explorado.',
    totalFiles: paths.length,
    explained: explained.size,
    notes,
    files: [...explained, ...dark].map((rel) => ({ rel, degree: degree.get(rel) ?? 0 }))
  }
}
