// Continuidad V1 → V2 (Hito 6): compara la foto del paquete con la del proyecto local y clasifica cada conocimiento con evidencias.
// Determinista y sin IA; no modifica nada. No presupone las mismas rutas ni ids: empareja por ruta, contenido y símbolos.
import type { KxComparison, KxMatchStatus } from '../../../../shared/types'
import type { Snapshot } from './collect'

export type Diff = Pick<KxComparison, 'files' | 'renamedSymbols' | 'dependencies'>

const SYMBOL_MATCH = 0.5

function symbolsByFile(s: Snapshot): Map<string, Map<string, string>> {
  const m = new Map<string, Map<string, string>>()
  for (const y of s.symbols) {
    if (!m.has(y.file)) m.set(y.file, new Map())
    m.get(y.file)!.set(y.name, y.type)
  }
  return m
}
const jaccard = (a: Map<string, string> | undefined, b: Map<string, string> | undefined): number => {
  if (!a?.size || !b?.size) return 0
  let n = 0
  for (const k of a.keys()) if (b.has(k)) n++
  return n / (a.size + b.size - n)
}
const words = (s: string): string[] => s.split(/(?=[A-Z])|[_\-.]+/).filter(Boolean).map((w) => w.toLowerCase())
const alike = (a: string, b: string): number => {
  const [x, y] = [new Set(words(a)), new Set(words(b))]
  const n = [...x].filter((w) => y.has(w)).length
  return n / Math.max(1, new Set([...x, ...y]).size)
}

export function diffSnapshots(v1: Snapshot, v2: Snapshot): Diff {
  const now = new Map(v2.files.map((f) => [f.path, f.hash]))
  const before = new Set(v1.files.map((f) => f.path))
  const fresh = v2.files.filter((f) => !before.has(f.path))
  const s1 = symbolsByFile(v1)
  const s2 = symbolsByFile(v2)
  const files: Diff['files'] = { unchanged: 0, modified: [], moved: [], removed: [], added: [], ambiguous: [] }
  const taken = new Set<string>()
  const gone: Snapshot['files'] = []
  for (const f of v1.files) {
    const h = now.get(f.path)
    if (h === undefined) gone.push(f)
    else if (h === f.hash) files.unchanged++
    else files.modified.push(f.path)
  }
  const byHash = new Map<string, string[]>()
  const bySymbol = new Map<string, string[]>()
  const add = (m: Map<string, string[]>, k: string, v: string): void => void (m.get(k)?.push(v) ?? m.set(k, [v]))
  for (const n of fresh) {
    if (n.hash) add(byHash, n.hash, n.path)
    for (const name of s2.get(n.path)?.keys() ?? []) add(bySymbol, name, n.path)
  }
  for (const f of gone) {
    const same = (byHash.get(f.hash) ?? []).filter((p) => !taken.has(p))
    if (same.length === 1) {
      taken.add(same[0])
      files.moved.push({ from: f.path, to: same[0], confidence: 0.95, why: 'mismo contenido (hash)' })
      continue
    }
    if (same.length > 1) {
      files.ambiguous.push({ from: f.path, candidates: same })
      continue
    }
    // solo pueden parecerse los que comparten algún símbolo
    const sharing = new Set([...(s1.get(f.path)?.keys() ?? [])].flatMap((name) => bySymbol.get(name) ?? []))
    const scored = [...sharing]
      .filter((p) => !taken.has(p))
      .map((p) => ({ path: p, score: jaccard(s1.get(f.path), s2.get(p)) }))
      .filter((c) => c.score >= SYMBOL_MATCH)
      .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    if (scored.length > 1 && scored[0].score - scored[1].score < 0.15) files.ambiguous.push({ from: f.path, candidates: scored.slice(0, 4).map((c) => c.path) })
    else if (scored.length) {
      taken.add(scored[0].path)
      files.moved.push({ from: f.path, to: scored[0].path, confidence: Number((scored[0].score * 0.85).toFixed(2)), why: `comparte ${Math.round(scored[0].score * 100)} % de los símbolos` })
    } else files.removed.push(f.path)
  }
  const ambiguous = new Set(files.ambiguous.flatMap((a) => a.candidates))
  files.added = fresh.map((f) => f.path).filter((p) => !taken.has(p) && !ambiguous.has(p))

  const renamedSymbols: Diff['renamedSymbols'] = []
  const pairs: [string, string][] = [...files.modified.map((p): [string, string] => [p, p]), ...files.moved.map((m): [string, string] => [m.from, m.to])]
  for (const [a, b] of pairs) {
    const out = [...(s1.get(a) ?? [])].filter(([n]) => !s2.get(b)?.has(n))
    const inn = [...(s2.get(b) ?? [])].filter(([n]) => !s1.get(a)?.has(n))
    for (const [name, type] of out) {
      const cands = inn.filter(([n, t]) => t === type && !renamedSymbols.some((r) => r.file === b && r.to === n)).map(([n]) => ({ n, score: alike(name, n) })).sort((x, y) => y.score - x.score)
      const only = out.filter(([, t]) => t === type).length === 1 && cands.length === 1
      if (cands[0] && (only || (cands[0].score >= 0.34 && cands[0].score > (cands[1]?.score ?? 0))))
        renamedSymbols.push({ file: b, from: name, to: cands[0].n, confidence: cands[0].score >= 0.34 ? 0.7 : 0.45 })
    }
  }

  const dep = (s: Snapshot): Map<string, string> => new Map(s.dependencies.map((d) => [d.name, d.version]))
  const [d1, d2] = [dep(v1), dep(v2)]
  return {
    files,
    renamedSymbols,
    dependencies: {
      added: [...d2.keys()].filter((k) => !d1.has(k)),
      removed: [...d1.keys()].filter((k) => !d2.has(k)),
      changed: [...d1].filter(([k, v]) => d2.has(k) && d2.get(k) !== v).map(([k, v]) => `${k}: ${v} → ${d2.get(k)}`)
    }
  }
}

/** Un nombre de símbolo solo cuenta como referencia si parece un identificador (evita casar palabras corrientes). */
const identifierLike = (n: string): boolean => n.length >= 4 && /^[A-Za-z_$][\w$]*$/.test(n) && /[a-z][A-Z]|_|^[A-Z][a-z]+[A-Z]|^[A-Z0-9_]{5,}$/.test(n)

export interface Verdict { match: KxMatchStatus; confidence: number; evidence: string[] }
type State = 'same' | 'changed' | 'gone' | 'unknown' | 'ambiguous'

export function createClassifier(v1: Snapshot, v2: Snapshot, diff: Diff): (text: string) => Verdict {
  const f1 = new Set(v1.files.map((f) => f.path))
  const f2 = new Set(v2.files.map((f) => f.path))
  const base = new Map<string, string[]>()
  for (const p of new Set([...f1, ...f2])) {
    const b = p.split('/').pop()!
    if (!base.get(b)?.push(p)) base.set(b, [p])
  }
  const declared = (s: Snapshot): Map<string, Set<string>> => {
    const m = new Map<string, Set<string>>()
    for (const y of s.symbols) m.get(y.name)?.add(y.file) ?? m.set(y.name, new Set([y.file]))
    return m
  }
  const sym1 = declared(v1)
  const sym2 = declared(v2)
  const movedTo = new Map(diff.files.moved.map((m) => [m.from, m]))
  const modified = new Set(diff.files.modified)
  const removed = new Set(diff.files.removed)
  const ambiguous = new Set(diff.files.ambiguous.map((x) => x.from))
  const deps1 = new Map(v1.dependencies.map((d) => [d.name, d.version]))
  const deps2 = new Map(v2.dependencies.map((d) => [d.name, d.version]))

  const fileState = (p: string): [State, string] => {
    if (modified.has(p)) return ['changed', `${p}: modificado`]
    const moved = movedTo.get(p)
    if (moved) return ['changed', `${p}: movido a ${moved.to} (${moved.why})`]
    if (ambiguous.has(p)) return ['ambiguous', `${p}: hay varios candidatos posibles`]
    if (removed.has(p)) return ['gone', `${p}: ya no existe`]
    if (f2.has(p)) return ['same', `${p}: sin cambios`]
    return ['unknown', `${p}: no figura en ninguna de las dos versiones`]
  }

  /** Dónde queda en V2 un archivo de V1 (siguiendo los movimientos). */
  const now = (p: string): string => movedTo.get(p)?.to ?? p

  return (text: string): Verdict => {
    const refs: [State, string][] = []
    // palabras «con forma de ruta o paquete», sin la puntuación que las rodea
    const tokens = new Set((text.match(/[^\s"'`()<>[\]{},;:«»]+/g) ?? []).map((t) => t.replace(/^[.]+(?=\.\/|[\w@])/, '').replace(/^\.\//, '').replace(/[.!?]+$/, '')))
    for (const t of tokens) {
      if (f1.has(t) || f2.has(t)) {
        if (t.includes('/') || base.get(t)?.length === 1) refs.push(fileState(t))
        else refs.push(['ambiguous', `${t}: varios archivos se llaman así`])
      } else if (deps1.has(t) || deps2.has(t)) {
        if (!deps2.has(t)) refs.push(['gone', `dependencia ${t}: retirada`])
        else if (!deps1.has(t)) refs.push(['same', `dependencia ${t}: presente solo en la versión local`])
        else if (deps1.get(t) !== deps2.get(t)) refs.push(['changed', `dependencia ${t}: ${deps1.get(t)} → ${deps2.get(t)}`])
        else refs.push(['same', `dependencia ${t}: sin cambios`])
      } else if (/^[\w@.\-/]*[\w-]\.(?:tsx?|jsx?|mjs|cjs|py|java|cs|go|rs|json|ya?ml|toml|md|css|html)$/.test(t)) {
        const hits = base.get(t)
        if (hits?.length === 1) refs.push(fileState(hits[0]))
        else if (hits) refs.push(['ambiguous', `${t}: varios archivos se llaman así`])
        else refs.push(['unknown', `${t}: no figura en ninguna de las dos versiones`])
      }
    }
    for (const n of new Set(text.match(/[A-Za-z_$][\w$]*/g) ?? [])) {
      if (!sym1.has(n) && !sym2.has(n)) continue
      if (!identifierLike(n) && !text.includes(`\`${n}\``) && !text.includes(`${n}(`)) continue
      const before = sym1.get(n)
      const after = sym2.get(n)
      if (before && after) {
        if ([...before].some((p) => after.has(now(p)))) refs.push(['same', `símbolo ${n}: sigue declarado`])
        else refs.push(['changed', `símbolo ${n}: ahora declarado en ${[...after].slice(0, 3).join(', ')}`])
      } else if (before) {
        const renamed = diff.renamedSymbols.find((r) => r.from === n)
        refs.push(renamed ? ['changed', `símbolo ${n}: posible renombrado a ${renamed.to}`] : ['gone', `símbolo ${n}: ya no está declarado`])
      }
    }
    const evidence = [...new Set(refs.map((r) => r[1]))].slice(0, 8)
    const has = (s: State): boolean => refs.some((r) => r[0] === s)
    const all = (s: State): boolean => refs.every((r) => r[0] === s)
    const partial = v1.truncated || v2.truncated ? 0.6 : 1
    const out = (match: KxMatchStatus, c: number): Verdict => ({ match, confidence: Number((c * partial).toFixed(2)), evidence })
    if (!refs.length) return { match: 'revision', confidence: 0, evidence: ['No cita archivos, símbolos ni dependencias: no se puede contrastar con el código.'] }
    if (has('ambiguous')) return out('revision', 0.3)
    if (all('gone')) return out('obsoleto', 0.8)
    if (all('unknown')) return out('no-encontrado', 0.6)
    if (has('gone') || has('changed')) return out('modificado', 0.7)
    if (has('unknown')) return out('revision', 0.4)
    return out('vigente', 0.85)
  }
}
