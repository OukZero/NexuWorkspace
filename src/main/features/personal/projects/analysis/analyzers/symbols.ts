import { parse } from '@babel/parser'
import { createHash } from 'node:crypto'
import { redact } from '../../../../memory/redact'
import type { AnalysisWarning, AnalyzerResult, RawItem, RawRelation, WarningCode } from '../contract'

/**
 * Analizador estructural de TypeScript y JavaScript (F3.3.4, S3.4; id `symbols`). Función PURA: recibe el contenido ya leído y
 * verificado por Main y devuelve elementos; no abre archivos, no usa red y NO ejecuta nada del código analizado (solo lo parsea).
 * El AST lo construye `@babel/parser`; aquí solo se recorren las declaraciones y se normaliza lo que el parser ya identificó.
 *
 * Alcance: declaraciones de módulo (y las de namespaces/`declare module`) y los miembros de clases, interfaces y enums. No se
 * extraen locales de cuerpos de función. S3.5: además de los elementos, emite la EVIDENCIA ESTRUCTURADA de cada import/export/reexport
 * como relaciones `observed` (especificador, símbolo, alias, forma, solo-tipo). Aquí NO se resuelve ningún destino: eso lo hace el
 * resolutor (`relations/`). No hay inferencia de tipos: solo se transcriben las anotaciones declaradas.
 *
 * Procedencia: todo lo leído literalmente es `observed` (confianza 1, procedencia `code`); el resumen del módulo son recuentos
 * deterministas (`derived`). Nunca `inferred`.
 *
 * Identidad (`local`): ámbito + nombre; si varias declaraciones comparten ámbito, tipo y nombre (sobrecargas, homónimos) se
 * distinguen por un hash de su firma (+ ordinal si aún coinciden). No depende de la línea: insertar código en otra parte no
 * cambia las claves del resto.
 */

const MAX_CHARS = 1_048_576
const MAX_ITEMS = 480 // por debajo del tope por archivo del contrato (500)
const MAX_DEPTH = 200
/** Nodos que se visitan en total al buscar JSX dentro de funciones: acota el coste aunque el archivo sea patológico. */
const MAX_VISITS = 1_500_000
const PER_FN_VISITS = 50_000
const NAME = 200
const TYPE_TXT = 100
const LIST_TXT = 200
const MAX_LIST = 20

/** Sintaxis por extensión: solo se declara soporte para lo que `@babel/parser` procesa con estos plugins (ver pruebas). */
interface Syntax {
  ts: boolean
  jsx: boolean
  sourceType: 'module' | 'unambiguous'
}
const SYNTAX: Readonly<Record<string, Syntax>> = {
  '.ts': { ts: true, jsx: false, sourceType: 'unambiguous' },
  '.tsx': { ts: true, jsx: true, sourceType: 'unambiguous' },
  '.mts': { ts: true, jsx: false, sourceType: 'module' },
  '.cts': { ts: true, jsx: false, sourceType: 'unambiguous' },
  '.js': { ts: false, jsx: true, sourceType: 'unambiguous' },
  '.jsx': { ts: false, jsx: true, sourceType: 'unambiguous' },
  '.mjs': { ts: false, jsx: true, sourceType: 'module' },
  '.cjs': { ts: false, jsx: true, sourceType: 'unambiguous' }
}
export const SUPPORTED_EXTENSIONS: readonly string[] = Object.keys(SYNTAX)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type N = { type: string; start?: number; end?: number; loc?: { start: { line: number }; end: { line: number } }; [k: string]: any }

const OMITTED = '[contenido omitido: posible secreto]'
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
const FUNC_NODES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod', 'ClassPrivateMethod'])
const SKIP_KEYS = new Set(['loc', 'leadingComments', 'trailingComments', 'innerComments', 'extra', 'typeAnnotation', 'returnType', 'typeParameters', 'typeArguments', 'superTypeParameters'])
const FN_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'TSDeclareFunction'])
const WRAPPERS = new Set(['memo', 'forwardRef'])
const EXPORTABLE = new Set(['function', 'component', 'class', 'interface', 'enum', 'type', 'constant', 'variable', 'namespace'])
const isCap = (s: string): boolean => /^[A-Z]/.test(s)
const isHook = (s: string): boolean => /^use[A-Z0-9_]/.test(s)

interface Pending {
  item: RawItem
  pri: number
  pos: number
  base: string
  sig: string
}

function empty(status: AnalyzerResult['status'], warnings: AnalysisWarning[] = [], truncated = false): AnalyzerResult {
  return { status, items: [], relations: [], warnings, truncated }
}

export function analyzeSymbols(input: { rel: string; kind: string; content: string; hash: string }): AnalyzerResult {
  const dot = input.rel.lastIndexOf('.')
  const ext = dot > 0 ? input.rel.slice(dot).toLowerCase() : ''
  const syn = SYNTAX[ext]
  if (input.kind !== 'code' || !syn) return empty('unsupported')
  let src = input.content
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1)
  if (src.includes('\u0000')) return empty('unparseable') // binario disfrazado de código
  if (src.length > MAX_CHARS) return empty('unparseable', [{ code: 'size-limit', count: 1 }])

  const warn = new Map<WarningCode, number>()
  const bump = (c: WarningCode, n = 1): void => void warn.set(c, (warn.get(c) ?? 0) + n)
  const warnings = (): AnalysisWarning[] => [...warn].map(([code, count]) => ({ code, count }))

  // ───────── 1) parseo (con recuperación de errores; sin ejecutar nada) ─────────
  const base: string[] = syn.ts ? ['typescript'] : []
  if (syn.jsx) base.push('jsx')
  let ast: N | null = null
  let errCount = 0
  const attempts: unknown[][] = [[...base, 'decorators-legacy'], [...base, ['decorators', {}]]]
  for (let i = 0; i < attempts.length; i++) {
    // El segundo intento (decoradores estándar) solo se prueba si el primero falló y hay algo que parezca un decorador.
    if (i > 0 && (ast && errCount === 0 ? true : !src.includes('@'))) break
    try {
      const f = parse(src, {
        sourceType: syn.sourceType,
        errorRecovery: true,
        allowReturnOutsideFunction: true, // CommonJS envuelve el archivo en una función
        allowNewTargetOutsideFunction: true,
        allowSuperOutsideMethod: true,
        allowUndeclaredExports: true,
        plugins: attempts[i] as never
      }) as unknown as N
      const n = (f.errors as unknown[] | undefined)?.length ?? 0
      if (!ast || n < errCount) {
        ast = f
        errCount = n
      }
    } catch (e) {
      // RangeError = pila agotada por anidación extrema; cualquier otro error es sintaxis irrecuperable.
      if (e instanceof RangeError) {
        bump('depth-limit')
        return empty('unparseable', warnings())
      }
    }
  }
  if (!ast) return empty('unparseable', warnings())

  // ───────── 2) recorrido de declaraciones ─────────
  const program = ast.program as N
  const pend: Pending[] = []
  const rels: RawRelation[] = []
  let seq = 0
  let depthHit = false
  let budgetHit = false
  let visits = 0
  const cnt = { esm: 0, cjs: 0 }

  const line = (n: N): number => n.loc?.start.line ?? 0
  const range = (n: N): string => (n.loc ? `líneas ${n.loc.start.line}-${n.loc.end.line}` : '')
  const txt = (n: N | null | undefined, max = TYPE_TXT): string => (n && n.start !== undefined && n.end !== undefined ? cut(safe(clean(src.slice(n.start, n.end))), max) : '')
  const nm = (s: string): string => cut(safe(clean(s)), NAME) || '(sin nombre)'

  function add(pri: number, type: string, name: string, scope: string, node: N, parts: (string | false | null | undefined)[], origin: 'observed' | 'derived' = 'observed'): void {
    const p = parts.filter((x): x is string => typeof x === 'string' && x !== '')
    const sig = p.join(';')
    const description = cut([...p, range(node)].filter(Boolean).join('; '), 500)
    const nameClean = nm(name)
    if (scope === '' && EXPORTABLE.has(type) && nameClean !== OMITTED && (p.includes('exportado') || p.includes('exportado por defecto'))) {
      const dflt = p.includes('exportado por defecto')
      rels.push({ kind: 'exports', target: dflt ? 'default' : nameClean, symbol: nameClean, alias: dflt ? 'default' : nameClean, form: dflt ? 'default' : 'local', line: line(node) })
    }
    const baseLocal = `${scope}${nameClean}`
    pend.push({ pri, pos: seq++, base: `${type}\u0001${baseLocal}`, sig, item: { origin, type, name: nameClean, description, line: line(node), provenance: 'code', confidence: 1, local: baseLocal } })
  }

  const annOf = (n: N | null | undefined): string => {
    const a = n?.typeAnnotation
    return a && a.type === 'TSTypeAnnotation' ? txt(a.typeAnnotation) : ''
  }
  const generics = (n: N): string => (n.typeParameters && n.typeParameters.type === 'TSTypeParameterDeclaration' ? txt(n.typeParameters, 80) : '')
  const mods = (n: N): string[] =>
    [n.declare && 'declare', n.accessibility, n.abstract && 'abstract', n.static && 'static', n.override && 'override', n.readonly && 'readonly', n.optional && 'opcional', n.definite && 'definite'].filter(Boolean) as string[]
  const decos = (n: N): string => {
    const ds = (n.decorators as N[] | undefined) ?? []
    if (!ds.length) return ''
    const names = ds.slice(0, MAX_LIST).map((d) => {
      const e = d.expression as N
      const c = e.type === 'CallExpression' ? (e.callee as N) : e
      return e.type === 'Identifier' || c.type === 'Identifier' ? nm(c.name) : txt(c, 40) || '(expresión)'
    })
    return `decoradores=${cut(names.join(', '), LIST_TXT)}`
  }

  function param(p: N): string {
    const t = (n: N): string => {
      const a = annOf(n)
      return a ? `: ${a}` : ''
    }
    switch (p.type) {
      case 'Identifier':
        return `${nm(p.name)}${p.optional ? '?' : ''}${t(p)}`
      case 'AssignmentPattern':
        return `${param(p.left)} = …`
      case 'RestElement':
        return `...${p.argument.type === 'Identifier' ? nm(p.argument.name) : '…'}${t(p)}`
      case 'ObjectPattern':
        return `{…}${t(p)}`
      case 'ArrayPattern':
        return `[…]${t(p)}`
      case 'TSParameterProperty':
        return `${[p.accessibility, p.readonly && 'readonly'].filter(Boolean).join(' ')} ${param(p.parameter)}`.trim()
      default:
        return '…'
    }
  }
  const paramsOf = (f: N): string => {
    const ps = (f.params as N[] | undefined) ?? []
    const shown = ps.slice(0, MAX_LIST).map(param)
    return `parámetros=(${cut(shown.join(', ') + (ps.length > MAX_LIST ? ', …' : ''), LIST_TXT)})`
  }
  const retOf = (f: N): string => {
    const r = f.returnType
    return r && r.type === 'TSTypeAnnotation' ? `retorno=${txt(r.typeAnnotation)}` : ''
  }
  const fnParts = (f: N): string[] =>
    [paramsOf(f), retOf(f), generics(f) && `genéricos=${generics(f)}`, f.async && 'async', f.generator && 'generador'].filter(Boolean) as string[]

  /** ¿La función contiene JSX en su propio cuerpo (sin entrar en funciones anidadas)? Evidencia sintáctica, no deducción. */
  function hasJsx(f: N): boolean {
    const stack: N[] = [f.body as N]
    let local = 0
    while (stack.length) {
      const x = stack.pop() as N
      if (!x || typeof x.type !== 'string') continue
      if (++visits > MAX_VISITS) {
        budgetHit = true
        return false
      }
      if (++local > PER_FN_VISITS) return false
      if (x.type === 'JSXElement' || x.type === 'JSXFragment') return true
      if (x !== f.body && FUNC_NODES.has(x.type)) continue
      for (const k in x) {
        if (SKIP_KEYS.has(k)) continue
        const v = x[k]
        if (Array.isArray(v)) {
          for (const c of v) if (c && typeof c.type === 'string') stack.push(c)
        } else if (v && typeof v === 'object' && typeof v.type === 'string') stack.push(v)
      }
    }
    return false
  }

  const flag = (exp: string): string => (exp === 'default' ? 'exportado por defecto' : exp === 'export' ? 'exportado' : '')

  /** Función o función-flecha (con o sin nombre). `node` aporta el rango de líneas; `extra` los datos propios del contexto. */
  function fnLike(f: N, name: string | null, scope: string, exp: string, node: N, extra: string[] = []): void {
    const jsx = f.type !== 'TSDeclareFunction' && hasJsx(f)
    const nmv = name ?? 'default'
    const comp = jsx && name !== null && isCap(name)
    add(1, comp ? 'component' : 'function', nmv, scope, node, [
      flag(exp),
      name === null && 'anónima',
      ...extra,
      ...fnParts(f),
      jsx && 'jsx=sí',
      name !== null && isHook(name) && 'convención de nombre: hook',
      f.type === 'TSDeclareFunction' && 'solo firma'
    ])
  }

  function cls(c: N, name: string | null, scope: string, depth: number, exp: string, node: N, extra: string[] = []): void {
    const nmv = name ?? 'default'
    const sup = c.superClass ? txt(c.superClass as N, 80) + txt((c.superTypeParameters ?? c.superTypeArguments) as N, 60) : ''
    const impl = ((c.implements as N[] | undefined) ?? []).slice(0, MAX_LIST).map((i) => txt(i, 60))
    add(1, 'class', nmv, scope, node, [
      flag(exp),
      name === null && 'anónima',
      ...extra,
      ...mods(c).filter((m) => m === 'abstract' || m === 'declare'),
      generics(c) && `genéricos=${generics(c)}`,
      sup && `extiende=${sup}`,
      impl.length > 0 && `implementa=${cut(impl.join(', '), LIST_TXT)}`,
      decos(c)
    ])
    const owner = `${scope}${nm(nmv)}.`
    for (const m of ((c.body as N).body as N[]) ?? []) {
      if (depth > MAX_DEPTH) {
        depthHit = true
        return
      }
      member(m, owner)
    }
  }

  const keyName = (m: N): string => {
    const k = m.key as N | undefined
    if (!k) return '(sin nombre)'
    if (m.computed && k.type !== 'StringLiteral' && k.type !== 'NumericLiteral') return '[…]'
    if (k.type === 'Identifier') return k.name
    if (k.type === 'StringLiteral') return k.value
    if (k.type === 'NumericLiteral') return String(k.value)
    if (k.type === 'PrivateName') return `#${k.id.name}`
    return '[…]'
  }

  function member(m: N, owner: string): void {
    switch (m.type) {
      case 'ClassMethod':
      case 'ClassPrivateMethod':
      case 'TSDeclareMethod': {
        const ctor = m.kind === 'constructor'
        add(4, ctor ? 'constructor' : 'method', ctor ? 'constructor' : keyName(m), owner, m, [
          ...mods(m),
          (m.kind === 'get' || m.kind === 'set') && `acceso=${m.kind}`,
          ...fnParts(m),
          decos(m),
          m.type === 'TSDeclareMethod' && 'solo firma'
        ])
        // Propiedades de parámetro (`constructor(private x: T)`): son campos de la clase declarados en la firma.
        if (ctor) {
          for (const p of ((m.params as N[]) ?? []).slice(0, MAX_LIST)) {
            if (p.type === 'TSParameterProperty') {
              const inner = (p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter) as N
              if (inner.type === 'Identifier') add(4, 'property', inner.name, owner, p, ['parámetro del constructor', p.accessibility, p.readonly && 'readonly', annOf(inner) && `tipo=${annOf(inner)}`])
            }
          }
        }
        return
      }
      case 'ClassProperty':
      case 'ClassPrivateProperty':
      case 'ClassAccessorProperty': {
        const v = m.value as N | null | undefined
        add(4, 'property', keyName(m), owner, m, [...mods(m), annOf(m) && `tipo=${annOf(m)}`, v && (v.type === 'ArrowFunctionExpression' || v.type === 'FunctionExpression') && 'valor=función', decos(m)])
        return
      }
      default:
        return
    }
  }

  function typeForm(t: N): string {
    switch (t.type) {
      case 'TSUnionType':
        return 'unión'
      case 'TSIntersectionType':
        return 'intersección'
      case 'TSTypeLiteral':
        return 'objeto'
      case 'TSFunctionType':
      case 'TSConstructorType':
        return 'función'
      case 'TSConditionalType':
        return 'condicional'
      case 'TSMappedType':
        return 'mapeado'
      case 'TSTypeReference':
        return 'referencia'
      case 'TSArrayType':
        return 'arreglo'
      case 'TSTupleType':
        return 'tupla'
      case 'TSLiteralType':
        return 'literal'
      case 'TSTemplateLiteralType':
        return 'plantilla'
      default:
        return 'otro'
    }
  }

  function iface(s: N, scope: string, exp: string): void {
    const name = nm(s.id.name)
    const ext = ((s.extends as N[] | undefined) ?? []).slice(0, MAX_LIST).map((e) => txt(e, 60)) // el nodo entero conserva los argumentos de tipo (B<T>)
    add(1, 'interface', name, scope, s, [flag(exp), s.declare && 'declare', generics(s) && `genéricos=${generics(s)}`, ext.length > 0 && `extiende=${cut(ext.join(', '), LIST_TXT)}`])
    const owner = `${scope}${name}.`
    for (const m of ((s.body as N).body as N[]) ?? []) {
      if (m.type === 'TSPropertySignature') {
        add(4, 'property', keyName(m), owner, m, ['miembro de interfaz', m.readonly && 'readonly', m.optional && 'opcional', annOf(m) && `tipo=${annOf(m)}`])
      } else if (m.type === 'TSMethodSignature') {
        const f = { ...m, params: m.parameters ?? m.params, returnType: m.typeAnnotation ?? m.returnType } as N
        add(4, 'method', keyName(m), owner, m, ['miembro de interfaz', m.optional && 'opcional', paramsOf(f), retOf(f)])
      }
    }
  }

  function enumDecl(s: N, scope: string, exp: string): void {
    const name = nm(s.id.name)
    add(1, 'enum', name, scope, s, [flag(exp), s.const && 'const', s.declare && 'declare'])
    const owner = `${scope}${name}.`
    const members = ((s.members as N[]) ?? (s.body?.members as N[]) ?? []) as N[]
    for (const m of members) {
      const id = m.id as N
      add(4, 'enum-member', id.type === 'Identifier' ? id.name : String(id.value ?? '…'), owner, m, [m.initializer ? 'con inicializador' : ''])
    }
  }

  function moduleDecl(s: N, scope: string, depth: number, exp: string): void {
    const id = s.id as N
    const isGlobal = s.kind === 'global' || s.global === true
    const name = isGlobal ? 'global' : id.type === 'StringLiteral' ? id.value : id.name
    const asModule = !isGlobal && (s.kind === 'module' || id.type === 'StringLiteral')
    add(1, asModule ? 'module' : 'namespace', name, scope, s, [flag(exp), s.declare && 'declare', isGlobal && 'ámbito global'])
    const owner = `${scope}${nm(name)}.`
    const body = s.body as N | null | undefined
    if (!body) return
    if (body.type === 'TSModuleDeclaration') return stmt(body, owner, depth + 1, '')
    for (const st of (body.body as N[]) ?? []) stmt(st, owner, depth + 1, '')
  }

  function importDecl(s: N): void {
    cnt.esm++
    const src0 = s.source as N
    const forms: string[] = []
    const named: string[] = []
    let dflt = ''
    let ns = ''
    for (const sp of (s.specifiers as N[]) ?? []) {
      if (sp.type === 'ImportDefaultSpecifier') dflt = nm(sp.local.name)
      else if (sp.type === 'ImportNamespaceSpecifier') ns = nm(sp.local.name)
      else if (sp.type === 'ImportSpecifier') {
        const imp = sp.imported as N
        const i = imp.type === 'Identifier' ? imp.name : String(imp.value)
        named.push(`${sp.importKind === 'type' ? 'type ' : ''}${nm(i)}${sp.local.name !== i ? ` as ${nm(sp.local.name)}` : ''}`)
      }
    }
    if (dflt) forms.push('por defecto')
    if (named.length) forms.push('nombrados')
    if (ns) forms.push('namespace')
    if (!forms.length) forms.push('efecto lateral')
    const spec = String(src0.value ?? '')
    const declType = s.importKind === 'type' || s.importKind === 'typeof'
    if (spec) {
      const ln = line(s)
      for (const sp of (s.specifiers as N[]) ?? []) {
        if (sp.type === 'ImportDefaultSpecifier') rels.push({ kind: 'imports', target: spec, symbol: 'default', alias: nm(sp.local.name), form: 'default', typeOnly: declType, line: ln })
        else if (sp.type === 'ImportNamespaceSpecifier') rels.push({ kind: 'imports', target: spec, symbol: '*', alias: nm(sp.local.name), form: 'namespace', typeOnly: declType, line: ln })
        else if (sp.type === 'ImportSpecifier') {
          const imp = sp.imported as N
          const i = imp.type === 'Identifier' ? imp.name : String(imp.value)
          rels.push({ kind: 'imports', target: spec, symbol: nm(i), alias: nm(sp.local.name), form: 'named', typeOnly: declType || sp.importKind === 'type' || sp.importKind === 'typeof', line: ln })
        }
      }
      if (!((s.specifiers as N[]) ?? []).length) rels.push({ kind: 'imports', target: spec, symbol: '', alias: '', form: 'side-effect', typeOnly: false, line: ln })
    }
    add(3, 'import', String(src0.value ?? ''), '', s, [
      `formas=${forms.join('+')}`,
      s.importKind === 'type' || s.importKind === 'typeof' ? 'solo tipo' : '',
      dflt && `por defecto=${dflt}`,
      named.length > 0 && `nombrados=${cut(named.slice(0, MAX_LIST).join(', '), LIST_TXT)}${named.length > MAX_LIST ? ', …' : ''}`,
      ns && `namespace=* as ${ns}`
    ])
  }

  const exportName = (n: N): string => (n.type === 'Identifier' ? n.name : String(n.value ?? '…'))

  function exportItem(type: 'export' | 'reexport', name: string, node: N, parts: (string | false | null | undefined)[]): void {
    cnt.esm++
    add(2, type, name, '', node, parts)
  }

  /** `require('x')` con un único literal de cadena (forma CommonJS observable sin ejecutar nada). */
  const requireOf = (e: N | null | undefined): string | null =>
    e && e.type === 'CallExpression' && e.callee.type === 'Identifier' && e.callee.name === 'require' && e.arguments.length === 1 && e.arguments[0].type === 'StringLiteral' ? (e.arguments[0].value as string) : null

  function variable(s: N, scope: string, exp: string): void {
    const type = s.kind === 'const' || s.kind === 'using' || s.kind === 'await using' ? 'constant' : 'variable'
    for (const d of (s.declarations as N[]) ?? []) {
      const id = d.id as N
      const init = d.init as N | null | undefined
      const req = scope === '' ? requireOf(init) : null
      if (req !== null) {
        cnt.cjs++
        const names = id.type === 'ObjectPattern' ? ((id.properties as N[]) ?? []).slice(0, MAX_LIST).map((p) => (p.type === 'ObjectProperty' && p.value.type === 'Identifier' ? nm(p.value.name) : '…')) : []
        if (req) rels.push({ kind: 'imports', target: req, symbol: '', alias: id.type === 'Identifier' ? nm(id.name) : '', form: 'require', line: line(s) })
        add(3, 'import', req, '', s, ['formas=require', id.type === 'Identifier' && `enlazado=${nm(id.name)}`, names.length > 0 && `nombrados=${cut(names.join(', '), LIST_TXT)}`])
        continue
      }
      if (id.type === 'Identifier') {
        const a = annOf(id)
        if (init && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')) {
          fnLike(init, id.name, scope, exp, s, [a && `tipo=${a}`, `declarada con ${s.kind}`])
        } else if (init && init.type === 'ClassExpression') {
          cls(init, id.name, scope, 0, exp, s)
        } else if (init && init.type === 'CallExpression' && wrapped(init)) {
          const inner = init.arguments[0] as N
          fnLike(inner, id.name, scope, exp, s, [`envoltorio=${wrapName(init)}`, a && `tipo=${a}`])
        } else {
          add(3, type, id.name, scope, s, [flag(exp), s.declare && 'declare', a && `tipo=${a}`])
        }
      } else if (id.type === 'ObjectPattern' || id.type === 'ArrayPattern') {
        const names: string[] = []
        const collect = (p: N, n: number): void => {
          if (n > 8 || names.length >= MAX_LIST) return
          if (p.type === 'Identifier') names.push(p.name)
          else if (p.type === 'AssignmentPattern') collect(p.left, n + 1)
          else if (p.type === 'RestElement') collect(p.argument, n + 1)
          else if (p.type === 'ObjectPattern') for (const q of p.properties as N[]) collect(q.type === 'RestElement' ? q.argument : (q.value as N), n + 1)
          else if (p.type === 'ArrayPattern') for (const q of p.elements as (N | null)[]) if (q) collect(q, n + 1)
        }
        collect(id, 0)
        for (const n of names) add(3, type, n, scope, s, [flag(exp), 'desestructurado'])
      }
    }
  }
  const wrapName = (c: N): string => {
    const f = c.callee as N
    return f.type === 'Identifier' ? f.name : f.type === 'MemberExpression' && f.property.type === 'Identifier' ? f.property.name : ''
  }
  const wrapped = (c: N): boolean => WRAPPERS.has(wrapName(c)) && c.arguments.length > 0 && FN_TYPES.has((c.arguments[0] as N).type)

  function stmt(s: N, scope: string, depth: number, exp: string): void {
    if (depth > MAX_DEPTH) {
      depthHit = true
      return
    }
    switch (s.type) {
      case 'ExportNamedDeclaration': {
        cnt.esm++
        if (s.declaration) return stmt(s.declaration as N, scope, depth, 'export')
        const from = s.source ? (s.source as N).value : ''
        for (const sp of (s.specifiers as N[]) ?? []) {
          const nameN = (sp.exported ?? sp.local) as N
          const parts = [s.exportKind === 'type' || sp.exportKind === 'type' ? 'solo tipo' : '', sp.type === 'ExportNamespaceSpecifier' ? 'forma=namespace' : '', from && `desde=${nm(String(from))}`, sp.local && sp.local.name !== exportName(nameN) && `local=${nm(sp.local.name ?? '')}`]
          const exported = exportName(nameN)
          const tOnly = s.exportKind === 'type' || sp.exportKind === 'type'
          if (s.source) {
            if (String(from)) rels.push(sp.type === 'ExportNamespaceSpecifier' ? { kind: 'reexports', target: String(from), symbol: '*', alias: nm(exported), form: 'namespace', typeOnly: tOnly, line: line(s) } : { kind: 'reexports', target: String(from), symbol: nm(exportName((sp.local ?? nameN) as N)), alias: nm(exported), form: 'named', typeOnly: tOnly, line: line(s) })
          } else if (sp.local) {
            rels.push({ kind: 'exports', target: nm(exported), symbol: nm(exportName(sp.local as N)), alias: nm(exported), form: 'named', typeOnly: tOnly, line: line(s) })
          }
          exportItem(s.source ? 'reexport' : 'export', exported, s, parts)
        }
        return
      }
      case 'ExportAllDeclaration':
        if (String((s.source as N).value ?? '')) rels.push({ kind: 'reexports', target: String((s.source as N).value), symbol: '*', alias: '', form: 'all', typeOnly: s.exportKind === 'type', line: line(s) })
        return exportItem('reexport', '*', s, [`desde=${nm(String((s.source as N).value))}`, s.exportKind === 'type' ? 'solo tipo' : ''])
      case 'ExportDefaultDeclaration': {
        const d = s.declaration as N
        cnt.esm++
        if (d.type === 'FunctionDeclaration' || d.type === 'TSDeclareFunction') return fnLike(d, d.id ? d.id.name : null, scope, 'default', s)
        if (d.type === 'ClassDeclaration') return cls(d, d.id ? d.id.name : null, scope, depth, 'default', s)
        if (d.type === 'ClassExpression') return cls(d, d.id ? d.id.name : null, scope, depth, 'default', s)
        if (d.type === 'TSInterfaceDeclaration') return iface(d, scope, 'default')
        if (d.type === 'ArrowFunctionExpression' || d.type === 'FunctionExpression') return fnLike(d, d.id ? d.id.name : null, scope, 'default', s)
        const v = d.type === 'Identifier' ? nm(d.name) : d.type === 'MemberExpression' ? txt(d, 80) : ''
        rels.push({ kind: 'exports', target: 'default', symbol: d.type === 'Identifier' ? nm(d.name) : '', alias: 'default', form: 'default', line: line(s) })
        return add(2, 'export', 'default', scope, s, ['forma=por defecto', v ? `valor=${v}` : `expresión=${d.type}`, d.type === 'CallExpression' && wrapped(d) && `envoltorio=${wrapName(d)}`])
      }
      case 'ImportDeclaration':
        return importDecl(s)
      case 'TSImportEqualsDeclaration': {
        cnt.esm++
        const r = s.moduleReference as N
        const target = r.type === 'TSExternalModuleReference' ? String((r.expression as N).value) : txt(r, 80)
        if (r.type === 'TSExternalModuleReference' && target) rels.push({ kind: 'imports', target, symbol: '', alias: nm(s.id.name), form: 'require', typeOnly: s.importKind === 'type', line: line(s) })
        return add(3, 'import', target, '', s, ['formas=import-equals', `enlazado=${nm(s.id.name)}`, s.isExport && 'exportado', s.importKind === 'type' && 'solo tipo'])
      }
      case 'TSExportAssignment':
        cnt.cjs++
        rels.push({ kind: 'exports', target: 'export=', symbol: '', alias: '', form: 'commonjs', line: line(s) })
        return add(2, 'export', 'export=', scope, s, ['forma=export =', txt(s.expression as N, 60) && `valor=${txt(s.expression as N, 60)}`])
      case 'TSNamespaceExportDeclaration':
        return add(2, 'export', s.id.name, scope, s, ['forma=export as namespace'])
      case 'FunctionDeclaration':
      case 'TSDeclareFunction':
        return fnLike(s, s.id ? s.id.name : null, scope, exp, s, [s.declare && 'declare'].filter(Boolean) as string[])
      case 'ClassDeclaration':
        return cls(s, s.id ? s.id.name : null, scope, depth, exp, s)
      case 'TSInterfaceDeclaration':
        return iface(s, scope, exp)
      case 'TSTypeAliasDeclaration': {
        const t = s.typeAnnotation as N
        return add(1, 'type', s.id.name, scope, s, [flag(exp), s.declare && 'declare', generics(s) && `genéricos=${generics(s)}`, `forma=${typeForm(t)}`, `tipo=${txt(t, 120)}`])
      }
      case 'TSEnumDeclaration':
        return enumDecl(s, scope, exp)
      case 'TSModuleDeclaration':
        return moduleDecl(s, scope, depth, exp)
      case 'VariableDeclaration':
        return variable(s, scope, exp)
      case 'ExpressionStatement': {
        if (scope !== '') return
        const e = s.expression as N
        const req = requireOf(e)
        if (req !== null) {
          cnt.cjs++
          if (req) rels.push({ kind: 'imports', target: req, symbol: '', alias: '', form: 'side-effect', line: line(s) })
          return add(3, 'import', req, '', s, ['formas=require', 'efecto lateral'])
        }
        if (e.type !== 'AssignmentExpression' || e.operator !== '=' || e.left.type !== 'MemberExpression') return
        const l = e.left as N
        const o = l.object as N
        const p = l.property as N
        if (l.computed || p.type !== 'Identifier') return
        if (o.type === 'Identifier' && o.name === 'module' && p.name === 'exports') {
          cnt.cjs++
          const keys = e.right.type === 'ObjectExpression' ? ((e.right.properties as N[]) ?? []).slice(0, MAX_LIST).map((q) => (q.key && q.key.type === 'Identifier' ? nm(q.key.name) : '…')) : []
          rels.push({ kind: 'exports', target: 'module.exports', symbol: '', alias: '', form: 'commonjs', line: line(s) })
          return add(2, 'export', 'module.exports', '', s, ['forma=commonjs', keys.length > 0 && `claves=${cut(keys.join(', '), LIST_TXT)}`])
        }
        const viaModule = o.type === 'MemberExpression' && o.object.type === 'Identifier' && o.object.name === 'module' && o.property.type === 'Identifier' && o.property.name === 'exports'
        if ((o.type === 'Identifier' && o.name === 'exports') || viaModule) {
          cnt.cjs++
          rels.push({ kind: 'exports', target: nm(p.name), symbol: '', alias: nm(p.name), form: 'commonjs', line: line(s) })
          return add(2, 'export', p.name, '', s, ['forma=commonjs'])
        }
        return
      }
      default:
        return
    }
  }

  for (const s of (program.body as N[]) ?? []) stmt(s, '', 0, '')

  // ───────── 3) identidad: homónimos se distinguen por firma (+ordinal) ─────────
  const groups = new Map<string, Pending[]>()
  for (const p of pend) {
    const g = groups.get(p.base)
    if (g) g.push(p)
    else groups.set(p.base, [p])
  }
  for (const g of groups.values()) {
    if (g.length < 2) continue
    const seen = new Map<string, number>()
    for (const p of g) {
      const k = `${p.item.local}~${sha(p.sig, 6)}`
      const n = (seen.get(k) ?? 0) + 1
      seen.set(k, n)
      p.item.local = n > 1 ? `${k}#${n}` : k
    }
  }

  // ───────── 4) resumen del módulo y recuento ─────────
  const by = (t: string): number => pend.filter((p) => p.item.type === t).length
  const lastLine = src.length === 0 ? 0 : src.split('\n').length
  const system = cnt.esm && cnt.cjs ? 'mixto' : cnt.esm ? 'esm' : cnt.cjs ? 'commonjs' : 'indeterminado'
  const slash = input.rel.lastIndexOf('/')
  const summary: RawItem = {
    origin: 'derived',
    type: 'module',
    name: nm(input.rel.slice(slash + 1)),
    description: [`sintaxis=${ext.slice(1)}`, `sistema de módulos=${system}`, `funciones=${by('function')}`, `componentes=${by('component')}`, `clases=${by('class')}`, `interfaces=${by('interface')}`, `tipos=${by('type')}`, `enums=${by('enum')}`, `constantes=${by('constant')}`, `variables=${by('variable')}`, `importaciones=${by('import')}`, `exportaciones=${by('export') + by('reexport')}`, `líneas=${lastLine}`].join('; '),
    line: 1,
    provenance: 'code',
    confidence: 1,
    local: '(módulo)'
  }
  pend.push({ item: summary, pri: 0, pos: -1, base: '', sig: '' })

  if (depthHit) bump('depth-limit')
  if (budgetHit) bump('size-limit')
  if (errCount) bump('malformed-entry', errCount)
  // Con más elementos de los admitidos se conservan antes los de estructura (módulo, declaraciones, exports) que el detalle.
  let truncated = false
  let kept = pend
  if (pend.length > MAX_ITEMS) {
    kept = [...pend].sort((a, b) => a.pri - b.pri || a.pos - b.pos).slice(0, MAX_ITEMS)
    bump('per-file-limit')
    truncated = true
  }
  kept.sort((a, b) => a.pos - b.pos || a.pri - b.pri)
  const status = errCount || depthHit || budgetHit || truncated ? 'partial' : 'ok'
  return { status, items: kept.map((k) => k.item), relations: rels, warnings: warnings(), truncated }
}
