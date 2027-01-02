import { createHash } from 'node:crypto'
import { ITEM_LIMITS } from '../contract'
import { matchExport, matchLocal, type Match, type MatchEnv } from './symbol-matcher'
import { RESOLVER_VERSION, type CatalogFile, type DesiredRel, type ObservedRel, type Resolution, type ResolverConfig } from './types'

/**
 * Constructor de relaciones derivadas (F3.3.4 S3.5), puro. Por cada relación OBSERVADA (`symbols`) produce exactamente una derivada
 * (origen `derived`, analizador `structure`) con su estado de resolución. Observado, derivado e inferido no se mezclan: la derivada
 * nunca sustituye ni modifica a la observada, solo la referencia por clave.
 */

export interface BuildEnv extends MatchEnv {
  /** Resolución con memoria por (archivo origen, especificador): evita repetir trabajo (sin recorridos cuadráticos). */
  configFor(fromRel: string): ResolverConfig
}

const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

/** Clave de la relación derivada: 1:1 con la observada y estable ante cambios de línea. */
export function derivedKey(obsKey: string): string {
  const k = `structure|${obsKey}`
  return k.length <= ITEM_LIMITS.key ? k : `structure|#${sha(obsKey).slice(0, 40)}`
}

const isBare = (spec: string): boolean => !(spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/') || spec.startsWith('node:'))

export function buildFile(src: CatalogFile, rows: ObservedRel[], env: BuildEnv, cache: { m: Map<string, Match> }): DesiredRel[] {
  const out: DesiredRel[] = []
  let cfg: ResolverConfig | undefined // la configuración depende solo del archivo origen: se calcula una vez
  const matchOf = (file: CatalogFile, name: string): Match => {
    const k = `${file.id}#${name}`
    let m = cache.m.get(k)
    if (!m) {
      m = matchExport(env, file, name)
      cache.m.set(k, m)
    }
    return m
  }
  const own = env.stamp(src)
  for (const r of rows) {
    const base = {
      relationKey: derivedKey(r.key),
      obsKey: r.key,
      fileId: r.fileId,
      kind: r.kind,
      target: r.target,
      line: r.line,
      symbol: r.symbol,
      alias: r.alias,
      form: r.form,
      typeOnly: r.typeOnly
    }
    if (!r.valid) {
      // la observada ya no es vigente: la derivada se invalida con la misma causa (no se recalcula nada)
      out.push({ ...base, resolved: '', status: 'unverifiable', detail: 'source-invalid', targetKey: '', resolverHash: '', previous: false, invalidReason: `source-${r.invalidReason || 'invalid'}`.slice(0, ITEM_LIMITS.reason), weak: true, trail: [own] })
      continue
    }
    let status: DesiredRel['status'] = 'resolved'
    let detail = ''
    let resolved = ''
    let targetKey = ''
    let weak = false
    let trail: string[] = []
    let cfgHash = ''
    if (r.kind === 'exports') {
      resolved = src.rel
      const m = matchLocal(env, src, r)
      ;({ detail, targetKey, weak, trail } = fromMatch(m))
    } else {
      cfg ??= env.configFor(src.rel)
      const t: Resolution = env.resolve(src.rel, r.target)
      status = t.status
      detail = t.detail
      if (isBare(r.target)) cfgHash = cfg.hash
      // una exclusión es política, no un hueco de evidencia: no se conserva el destino anterior como `previous` (no se recupera lo excluido)
      if (t.status === 'unverifiable' && t.detail !== 'excluded') weak = true
      if (t.status === 'resolved') {
        resolved = t.target
        const tf = env.file(t.target)
        if (!tf) {
          status = 'unverifiable'
          detail = 'target-missing'
          weak = true
        } else {
          trail = [env.stamp(tf)]
          const sym = r.kind === 'imports' ? importSymbol(r) : r.form === 'named' ? r.symbol : ''
          if (sym) {
            const m = matchOf(tf, sym)
            ;({ detail, targetKey, weak, trail } = fromMatch(m))
          } else detail = r.form || 'module' // espacio de nombres, `export *`, efecto lateral o `require`: solo se prueba la dependencia entre archivos
        }
      }
    }
    const resolverHash = sha([RESOLVER_VERSION, r.key, r.inputHash, src.hash, cfgHash, status, resolved, detail, targetKey, ...trail].join('\u0000'))
    out.push({
      ...base,
      resolved,
      status,
      detail,
      targetKey,
      resolverHash,
      previous: r.previous,
      invalidReason: '',
      weak: weak || r.previous,
      trail: [own, ...trail]
    })
  }
  return out
}

/** Nombre exportado que busca una importación; `''` si no hay correspondencia a nivel de símbolo (espacio de nombres, efecto lateral, require). */
function importSymbol(r: ObservedRel): string {
  if (r.form === 'default') return 'default'
  if (r.form === 'named') return r.symbol
  return ''
}

function fromMatch(m: Match): { detail: string; targetKey: string; weak: boolean; trail: string[] } {
  return m.k === 'matched' ? { detail: 'symbol', targetKey: m.key, weak: false, trail: m.trail } : { detail: m.detail, targetKey: '', weak: !m.definite, trail: m.trail }
}
