import { parser, GFM } from '@lezer/markdown'
import type { SyntaxNodeRef } from '@lezer/common'
import { createHash } from 'node:crypto'
import { redact } from '../../../../memory/redact'
import type { AnalysisWarning, AnalyzerResult, RawItem, WarningCode } from '../contract'

/**
 * Analizador estructural de Markdown (F3.3.4, S3.3). Función PURA: recibe el contenido ya leído y verificado por Main y devuelve
 * elementos estructurados; no abre archivos, no usa red, no ejecuta nada. El árbol lo construye `@lezer/markdown` (con GFM);
 * aquí solo se recorre y se normaliza lo que el parser ya identificó. No resuelve relaciones entre archivos ni comprueba
 * que los destinos existan, y no analiza el contenido de los bloques de código.
 *
 * Procedencia: todo lo leído literalmente es `observed` (confianza 1, procedencia `docs`); el resumen del documento son recuentos
 * deterministas (`derived`); las rutas que solo aparecen mencionadas en código en línea son `inferred` (<1) y nunca se
 * presentan como referencias confirmadas.
 *
 * Identidad (`local`): sección + tipo + hash del contenido (+ ordinal si se repite en la misma sección). No depende de la
 * posición, así que insertar un párrafo al principio no cambia las claves del resto.
 */

const MAX_CHARS = 1_048_576
const MAX_ITEMS = 480 // por debajo del tope por archivo del contrato (500)
const MAX_DEPTH = 40
const NAME = 200
const SNIP = 100
const PREVIEW = 300
const MAX_META = 30

const MD = parser.configure(GFM)
/** Nodos que son sintaxis, no texto: se saltan al reconstruir el texto plano de un bloque. */
const MARKS = new Set(['HeaderMark', 'LinkMark', 'EmphasisMark', 'CodeMark', 'StrikethroughMark', 'URL', 'LinkTitle', 'LinkLabel', 'QuoteMark', 'ListMark', 'TaskMarker', 'TableDelimiter'])
const HEADING = /^(?:ATX|Setext)Heading([1-6])$/
const isList = (s: string | undefined): boolean => s === 'BulletList' || s === 'OrderedList'
const OMITTED = '[contenido omitido: posible secreto]'
const ROOT = '(raíz)'

/** Extensiones que hacen creíble que `algo.ext` en código en línea sea un archivo. */
const FILE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|json|jsonc|md|mdx|txt|toml|ya?ml|py|rs|go|java|kt|cs|css|scss|html|sql|sh|ps1|bat|env|lock|xml|ini|cfg|conf|gradle|php|rb|vue|svelte)$/i
const PATHY = /^(?:\.{1,2}\/|\/)?[\w@.+-]+(?:\/[\w@.+-]+)+$/

const sha = (s: string, n = 8): string => createHash('sha256').update(s).digest('hex').slice(0, n)
const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
const cut = (s: string, n: number): string => {
  if (s.length <= n) return s
  let e = n - 1
  const c = s.charCodeAt(e - 1)
  if (c >= 0xd800 && c <= 0xdbff) e-- // no partir un par sustituto
  return s.slice(0, e) + '…'
}
const safe = (s: string): string => (redact(s) === s ? s : OMITTED)

interface Pending {
  item: RawItem
  pri: number
  pos: number
}
interface Head {
  level: number
  path: string
  title: string
  parentTitle: string
  line: number
  item: RawItem
}

/** Metadatos de portada (`---` … `---`) al inicio: solo claves con valor escalar. Devuelve null si no hay bloque cerrado. */
function frontMatter(text: string): { end: number; entries: { key: string; value: string; line: number }[]; bad: number } | null {
  const first = /^---[ \t]*\r?\n/.exec(text)
  if (!first) return null
  let pos = first[0].length
  let line = 2
  const entries: { key: string; value: string; line: number }[] = []
  let bad = 0
  for (let i = 0; i < 200 && pos <= text.length; i++, line++) {
    let nl = text.indexOf('\n', pos)
    if (nl < 0) nl = text.length
    const raw = text.slice(pos, nl).replace(/\r$/, '')
    if (/^(?:---|\.\.\.)[ \t]*$/.test(raw)) return { end: Math.min(nl + 1, text.length), entries, bad }
    if (nl >= text.length) return null // sin cierre: es una regla horizontal, no metadatos
    if (raw.trim() && !raw.startsWith('#') && !/^\s/.test(raw) && !raw.startsWith('- ')) {
      const m = /^([A-Za-z_][\w.-]{0,63}):[ \t]*(.*)$/.exec(raw)
      if (m) entries.push({ key: m[1], value: m[2].trim().replace(/^(["'])(.*)\1$/, '$2'), line })
      else bad++
    }
    pos = nl + 1
  }
  return null
}

function classify(t: string): { kind: string; anchor: string } {
  const [base, ...rest] = t.split('#')
  const anchor = rest.join('#')
  if (!t) return { kind: 'vacío', anchor: '' }
  if (t.startsWith('#')) return { kind: 'ancla', anchor }
  if (/^[a-z]:[\\/]/i.test(t)) return { kind: 'ruta-absoluta', anchor }
  const sch = /^([a-z][a-z0-9+.-]*):/i.exec(t)
  if (sch) {
    const s = sch[1].toLowerCase()
    return { kind: s === 'http' || s === 'https' || s === 'ftp' ? 'externo' : s === 'mailto' || s === 'tel' ? 'contacto' : s === 'data' ? 'datos' : 'esquema:' + cut(s, 12), anchor: '' }
  }
  if (t.startsWith('//')) return { kind: 'externo', anchor: '' }
  if (t.startsWith('/')) return { kind: 'ruta-desde-raíz', anchor }
  return { kind: base ? 'relativo' : 'ancla', anchor }
}

export function analyzeMarkdown(input: { rel: string; kind: string; content: string; hash: string }): AnalyzerResult {
  const res = (status: AnalyzerResult['status'], items: RawItem[] = [], warnings: AnalysisWarning[] = [], truncated = false): AnalyzerResult => ({ status, items, relations: [], warnings, truncated })
  const base = input.rel.slice(input.rel.lastIndexOf('/') + 1)
  // Solo Markdown real: .mdx lleva JSX, .rst/.adoc/.txt no son Markdown (se declaran sin soporte, no se «entienden» a medias).
  if (!/\.(?:md|markdown)$/i.test(base)) return res('unsupported')
  if (typeof input.content !== 'string') return res('unparseable')
  if (input.content.length > MAX_CHARS) return res('unparseable', [], [{ code: 'size-limit', count: 1 }])
  let text = input.content.charCodeAt(0) === 0xfeff ? input.content.slice(1) : input.content
  if (text.includes('\u0000')) return res('unparseable') // binario, no texto
  if (!text.trim()) return res('ok')

  const warn = new Map<WarningCode, number>()
  const bump = (c: WarningCode, n = 1): void => void warn.set(c, (warn.get(c) ?? 0) + n)

  // Metadatos de portada: se leen aparte y se enmascaran (misma longitud y líneas) para que el parser no los tome por un encabezado.
  const fm = frontMatter(text)
  if (fm) text = text.slice(0, fm.end).replace(/[^\n]/g, ' ') + text.slice(fm.end)
  const src = text

  const starts: number[] = [0]
  for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1)
  const lineOf = (p: number): number => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= p) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }

  const tree = MD.parse(src)
  const inlineText = (from: number, to: number, cap = 2000): string => {
    const skips: [number, number][] = []
    tree.iterate({
      from,
      to,
      enter(m) {
        if (MARKS.has(m.name)) {
          skips.push([m.from, m.to])
          return false
        }
        return undefined
      }
    })
    let out = ''
    let pos = from
    for (const [a, b] of skips) {
      if (a > pos) out += src.slice(pos, a)
      pos = Math.max(pos, b)
      if (out.length > cap) break
    }
    if (out.length <= cap && to > pos) out += src.slice(pos, to)
    return clean(out.slice(0, cap * 2))
  }

  // Pasada previa: definiciones de enlaces de referencia (`[id]: destino`), por etiqueta normalizada.
  const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim()
  const stripAngles = (s: string): string => (s.startsWith('<') && s.endsWith('>') ? s.slice(1, -1) : s)
  const defs = new Map<string, string>()
  tree.iterate({
    enter(n) {
      if (n.name === 'LinkReference') {
        const lab = n.node.getChild('LinkLabel')
        const url = n.node.getChild('URL')
        if (lab && url && !defs.has(norm(src.slice(lab.from + 1, lab.to - 1)))) defs.set(norm(src.slice(lab.from + 1, lab.to - 1)), stripAngles(src.slice(url.from, url.to)))
        return false
      }
      return undefined
    }
  })

  const pend: Pending[] = []
  const counts = { heading: 0, paragraph: 0, list: 0, code: 0, link: 0, image: 0, table: 0, quote: 0, definition: 0, mention: 0 }
  const used = new Map<string, number>()
  let section = ROOT
  const heads: Head[] = [] // pila de encabezados abiertos
  const allHeads: Head[] = []
  const stack: string[] = []
  let depthHit = false
  let malformed = 0
  const rangeOf = (a: number, b: number): string => `líneas ${lineOf(a)}-${lineOf(Math.max(a, b - 1))}`

  /** Añade un elemento. `content` define la identidad (hash), `meta` son datos estructurados seguros y `preview` texto del documento. */
  const add = (type: string, pri: number, from: number, to: number, content: string, name: string, meta: string[], preview = '', extra: Partial<RawItem> = {}): void => {
    const baseLocal = `${section}§${type}:${sha(content)}`
    const seen = used.get(baseLocal) ?? 0
    used.set(baseLocal, seen + 1)
    const local = seen ? `${baseLocal}#${seen + 1}` : baseLocal
    const head = [`sección=«${cut(section, 120)}»`, ...meta, rangeOf(from, to)].join('; ')
    let description = preview ? `${head}; contenido: ${preview}` : head
    if (redact(description) !== description) description = redact(head) === head ? head : ''
    const nm = cut(clean(name), NAME) || '(vacío)'
    pend.push({
      pri,
      pos: from,
      item: { origin: 'observed', type, name: redact(nm) === nm ? nm : OMITTED, description: cut(description, 512), line: lineOf(from), provenance: 'docs', confidence: 1, local, ...extra }
    })
  }

  let list: { ordered: boolean; items: number; maxDepth: number; from: number; first: string } | null = null
  const listsIn = (): number => stack.filter((s) => isList(s)).length

  const linkLike = (n: SyntaxNodeRef, image: boolean): { target: string; ref: string; unresolved: boolean } | null => {
    const url = n.node.getChild('URL')
    if (url) return { target: stripAngles(src.slice(url.from, url.to)), ref: '', unresolved: false }
    const lab = n.node.getChild('LinkLabel')
    let label = lab ? src.slice(lab.from + 1, lab.to - 1) : src.slice(n.from + (image ? 2 : 1), n.to - 1)
    if (lab && !label.trim()) label = src.slice(n.from + (image ? 2 : 1), lab.from - 1) // `[texto][]`: la etiqueta es el propio texto
    const target = defs.get(norm(label))
    if (target !== undefined) return { target, ref: cut(clean(label), 60), unresolved: false }
    return lab ? { target: '', ref: cut(clean(label), 60), unresolved: true } : null // `[algo]` sin definición no es un enlace
  }

  tree.iterate({
    enter(n) {
      if (stack.length >= MAX_DEPTH) {
        depthHit = true
        return false
      }
      stack.push(n.name)
      const parent = stack[stack.length - 2]
      const hm = HEADING.exec(n.name)
      if (hm && parent === 'Document') {
        const level = Number(hm[1])
        const title = cut(clean(inlineText(n.from, n.to)), NAME) || '(sin título)'
        while (heads.length && heads[heads.length - 1].level >= level) heads.pop()
        const up = heads[heads.length - 1]
        const parentPath = up ? up.path : ''
        const baseSeg = cut(safe(title), 60)
        const k = `${parentPath}\u0001${baseSeg}`
        const seen = used.get(k) ?? 0
        used.set(k, seen + 1)
        const seg = seen ? `${baseSeg}#${seen + 1}` : baseSeg // encabezados repetidos: ordinal dentro de su padre
        const path = up ? `${up.path} > ${seg}` : seg
        section = path
        counts.heading++
        const item: RawItem = { origin: 'observed', type: 'heading', name: safe(title), description: '', line: lineOf(n.from), provenance: 'docs', confidence: 1, local: path }
        const h: Head = { level, path, title: item.name, parentTitle: up ? up.title : '', line: item.line ?? 0, item }
        heads.push(h)
        allHeads.push(h)
        pend.push({ pri: 1, pos: n.from, item })
        return undefined
      }
      switch (n.name) {
        case 'Paragraph': {
          if (parent !== 'Document') return undefined
          const t = inlineText(n.from, n.to)
          let hb = 0
          tree.iterate({ from: n.from, to: n.to, enter: (m) => void (m.name === 'HardBreak' && hb++) })
          counts.paragraph++
          const words = t ? t.split(' ').length : 0
          add('paragraph', 5, n.from, n.to, t, cut(safe(t), SNIP), [`palabras=${words}`, ...(hb ? [`saltos=${hb}`] : [])])
          return undefined
        }
        case 'BulletList':
        case 'OrderedList': {
          if (list) {
            list.maxDepth = Math.max(list.maxDepth, listsIn())
            return undefined
          }
          const first = n.node.getChild('ListItem')?.getChild('Paragraph')
          list = { ordered: n.name === 'OrderedList', items: 0, maxDepth: 1, from: n.from, first: first ? inlineText(first.from, first.to) : '' }
          return undefined
        }
        case 'ListItem':
          if (list && listsIn() === 1) list.items++
          return undefined
        case 'Blockquote': {
          if (stack.indexOf('Blockquote') !== stack.length - 1) return undefined // solo la cita exterior
          const t = inlineText(n.from, n.to)
          counts.quote++
          add('blockquote', 3, n.from, n.to, t, cut(safe(t), SNIP), [])
          return undefined
        }
        case 'Table': {
          const head = n.node.getChild('TableHeader')
          const cells = head ? head.getChildren('TableCell').map((c) => inlineText(c.from, c.to)) : []
          const rows = n.node.getChildren('TableRow').length
          counts.table++
          add('table', 3, n.from, n.to, `${cells.join('\u0001')}\u0002${rows}`, cells.join(' | ') || '(tabla)', [`columnas=${cells.length}`, `filas=${rows}`])
          return undefined
        }
        case 'FencedCode':
        case 'CodeBlock': {
          const fenced = n.name === 'FencedCode'
          const info = fenced ? n.node.getChild('CodeInfo') : null
          const rawLang = info ? clean(src.slice(info.from, info.to)).split(' ')[0] : ''
          const lang = /^[\w#+.-]{1,30}$/.test(rawLang) ? rawLang : rawLang ? '(inválido)' : ''
          const texts = n.node.getChildren('CodeText')
          const body = texts.length ? src.slice(texts[0].from, texts[texts.length - 1].to) : ''
          const closed = !fenced || n.node.getChildren('CodeMark').length >= 2
          if (!closed) malformed++ // valdría para CommonMark, pero casi siempre es un documento cortado
          counts.code++
          const lines = body ? body.split('\n').length : 0
          const first = clean(body.split('\n').find((l) => l.trim()) ?? '')
          const prev = body.slice(0, PREVIEW).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/\t/g, '  ')
          add('code-block', 3, n.from, n.to, `${lang}\u0001${body}`, `${lang || 'sin lenguaje'}: ${safe(cut(first, 60))}`, [`lenguaje=${lang || 'ninguno'}`, `líneas de código=${lines}`, ...(fenced ? [] : ['sangrado']), ...(closed ? [] : ['sin cierre']), ...(body.length > PREVIEW ? [`recortado a ${PREVIEW} de ${body.length} caracteres`] : [])], prev)
          stack.pop() // Lezer no llama a `leave` si `enter` devuelve false
          return false // el contenido de un bloque de código no se interpreta como Markdown ni como código
        }
        case 'LinkReference': {
          const lab = n.node.getChild('LinkLabel')
          const url = n.node.getChild('URL')
          if (!lab || !url) return undefined
          const label = cut(clean(src.slice(lab.from + 1, lab.to - 1)), 60)
          const target = stripAngles(src.slice(url.from, url.to))
          counts.definition++
          add('link-definition', 4, n.from, n.to, `${norm(label)}\u0001${target}`, label, [`destino=${classify(target).kind}`], safe(cut(target, 200)))
          stack.pop()
          return false
        }
        case 'Link':
        case 'Image': {
          const image = n.name === 'Image'
          const r = linkLike(n, image)
          if (!r) return undefined
          const text = cut(inlineText(n.from, n.to), 100)
          const cl = r.unresolved ? { kind: 'sin-definición', anchor: '' } : classify(r.target.trim())
          const shown = r.target.startsWith('data:') ? `data:${r.target.slice(5).split(/[;,]/)[0]}` : r.target
          if (image) counts.image++
          else counts.link++
          const nm = r.unresolved ? `[${r.ref}]` : shown
          add(image ? 'image' : 'link', 4, n.from, n.to, `${r.target}\u0001${r.ref}\u0001${text}`, safe(cut(nm, NAME)), [`destino=${cl.kind}`, ...(cl.anchor ? [`ancla=${safe(cut(cl.anchor, 60))}`] : []), ...(r.ref ? [`referencia=«${safe(r.ref)}»`] : []), ...(text ? [`${image ? 'alt' : 'texto'}=«${safe(text)}»`] : [])])
          return undefined
        }
        case 'Autolink':
        case 'URL': {
          if (n.name === 'URL' && (parent === 'Link' || parent === 'Image' || parent === 'LinkReference' || parent === 'Autolink')) return undefined
          const raw = n.name === 'Autolink' ? n.node.getChild('URL') : n
          if (!raw) return undefined
          const target = stripAngles(src.slice(raw.from, raw.to))
          counts.link++
          add('link', 4, n.from, n.to, `${target}\u0001auto`, safe(cut(target, NAME)), [`destino=${classify(target).kind}`, 'forma=autoenlace'])
          return undefined
        }
        case 'InlineCode': {
          const t = clean(src.slice(n.from, n.to).replace(/^`+|`+$/g, ''))
          if (t.length < 3 || t.length > 160 || /^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /\s/.test(t)) return undefined
          if (!(PATHY.test(t) && FILE_EXT.test(t)) && !(/^[\w@.-]+$/.test(t) && FILE_EXT.test(t) && t.includes('.') && !t.startsWith('.'))) return undefined
          counts.mention++
          // Solo se menciona en código en línea: no es un enlace, no se sabe si existe y no se confirma nada.
          add('path-mention', 6, n.from, n.to, t, safe(cut(t, NAME)), ['forma=código en línea', 'no verificada'], '', { origin: 'inferred', provenance: 'inferred', confidence: t.includes('/') ? 0.5 : 0.4 })
          return undefined
        }
        default:
          return undefined
      }
    },
    leave(n) {
      if (list && isList(n.name) && listsIn() === 1) {
        counts.list++
        const l = list
        list = null
        const meta = [l.ordered ? 'ordenada' : 'desordenada', `elementos=${l.items}`, `profundidad=${l.maxDepth}`]
        add('list', 3, l.from, n.to, `${l.ordered ? 'o' : 'u'}\u0001${l.first}\u0001${l.items}`, cut(safe(l.first), SNIP) || '(lista)', meta)
      }
      stack.pop()
    }
  })

  // Metadatos de portada (ya leídos aparte).
  let meta = 0
  if (fm) {
    malformed += fm.bad
    for (const e of fm.entries) {
      if (meta++ >= MAX_META) {
        bump('per-file-limit')
        break
      }
      const v = cut(clean(e.value), 150)
      const val = v ? safe(v) : '(valor compuesto, no leído)'
      pend.push({
        pri: 2,
        pos: 0,
        item: { origin: 'observed', type: 'metadata', name: e.key, description: `metadato de portada; valor=${val}; línea ${e.line}`, line: e.line, provenance: 'docs', confidence: 1, local: e.key }
      })
    }
  }

  // Rango y subordinación de cada sección (hasta el siguiente encabezado del mismo nivel o superior).
  const lastLine = lineOf(Math.max(0, src.length - 1))
  for (let i = 0; i < allHeads.length; i++) {
    const h = allHeads[i]
    let end = lastLine
    for (let j = i + 1; j < allHeads.length; j++) {
      if (allHeads[j].level <= h.level) {
        end = allHeads[j].line - 1
        break
      }
    }
    h.item.description = `nivel=${h.level}; ${h.parentTitle ? `subordinado a «${cut(h.parentTitle, 120)}»` : 'sin encabezado superior'}; líneas ${h.line}-${Math.max(h.line, end)}`
  }

  const docItem: RawItem = {
    origin: 'derived',
    type: 'document',
    name: cut(safe(allHeads.find((h) => h.level === 1)?.item.name ?? base), NAME),
    description: [`encabezados=${counts.heading}`, `párrafos=${counts.paragraph}`, `listas=${counts.list}`, `bloques de código=${counts.code}`, `tablas=${counts.table}`, `citas=${counts.quote}`, `enlaces=${counts.link}`, `imágenes=${counts.image}`, `definiciones de enlace=${counts.definition}`, `rutas mencionadas=${counts.mention}`, `metadatos=${fm ? fm.entries.length : 0}`, `líneas=${lastLine}`].join('; '),
    line: 1,
    provenance: 'docs',
    confidence: 1,
    local: '(documento)'
  }
  pend.push({ pri: 0, pos: -1, item: docItem })

  if (depthHit) bump('depth-limit')
  if (malformed) bump('malformed-entry', malformed)
  // Con más elementos de los admitidos se conservan antes los de estructura (documento, encabezados, metadatos) que el detalle.
  let truncated = false
  let kept = pend
  if (pend.length > MAX_ITEMS) {
    kept = [...pend].sort((a, b) => a.pri - b.pri || a.pos - b.pos).slice(0, MAX_ITEMS)
    bump('per-file-limit')
    truncated = true
  }
  kept.sort((a, b) => a.pos - b.pos || a.pri - b.pri)
  const status = malformed || depthHit || truncated ? 'partial' : 'ok'
  return res(status, kept.map((k) => k.item), [...warn].map(([code, count]) => ({ code, count })), truncated)
}
