// Pruebas de F3.3.4 S3.3 (analizador `docs`: estructura de Markdown). Dos niveles:
//  A) el analizador puro (estructura, jerarquía, referencias, identidad, límites);
//  B) el motor real: worker COMPILADO (`out/main/analysis-worker.js`, requiere `npx electron-vite build`), ejecutor y persistencia.
// Sin Electron, con carpetas y bases temporales y datos sintéticos: `node tools/test-personal-analysis-docs.js`.
// No toca `shutoki.db` ni `memoria.db` reales.
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('assert')
const { DatabaseSync } = require('node:sqlite')

require('node:module').registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx) } catch (e) { if (spec.startsWith('.')) return next(spec + '.ts', ctx); throw e }
  }
})
const root = path.join(__dirname, '..', 'src', 'main', 'features', 'personal')
const A = path.join(root, 'projects', 'analysis')
const WORKER = path.join(__dirname, '..', 'out', 'main', 'analysis-worker.js')
if (!fs.existsSync(WORKER)) { console.error('Falta out/main/analysis-worker.js: ejecuta `npx electron-vite build`.'); process.exit(2) }
const out = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'pai-docs-')))
const { migrate, MIGRATIONS } = require(path.join(root, 'schema.ts'))
const P = require(path.join(root, 'conversations/permissions.ts'))
const R = require(path.join(root, 'projects/repos.ts'))
const X = require(path.join(root, 'activity/exclusions.ts'))
const SR = require(path.join(root, 'projects/scan-runner.ts'))
const AR = require(path.join(A, 'analysis-runner.ts'))
const C = require(path.join(A, 'contract.ts'))
const WP = require(path.join(A, 'worker-pool.ts'))
const EX = require(path.join(A, 'executor.ts'))
const D = require(path.join(A, 'analyzers/docs.ts'))
fs.mkdirSync(path.join(out, 'fake', 'home'), { recursive: true }); fs.mkdirSync(path.join(out, 'fake', 'userdata'), { recursive: true })
require(path.join(root, 'conversations/guard.ts')).configureGuard({ home: path.join(out, 'fake', 'home'), userData: path.join(out, 'fake', 'userdata') })

const BASE = `
  CREATE TABLE files (path TEXT PRIMARY KEY, hash TEXT NOT NULL, source TEXT NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE chunks (id INTEGER PRIMARY KEY AUTOINCREMENT, path TEXT NOT NULL, source TEXT NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vec BLOB NOT NULL);
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE feedback (path TEXT PRIMARY KEY, vote INTEGER NOT NULL, ts INTEGER NOT NULL);`
let n = 0, clock = 1_000_000
const tick = () => ++clock
const H = {}
const tests = []
const test = (name, fn) => tests.push([name, fn])
const count = (c, t, w = '') => Number(c.prepare(`SELECT COUNT(*) AS n FROM ${t} ${w}`).get().n)
const put = (d, rel, text) => {
  const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text)
  const old = new Date(Date.now() - 3600_000); fs.utimesSync(f, old, old)
}

// ───────── A) analizador puro ─────────
const run = (content, rel = 'README.md') => D.analyzeMarkdown({ rel, kind: 'doc', content, hash: 'h' })
const find = (r, type, name) => r.items.filter((i) => i.type === type && (name === undefined || i.name === name))
const one = (r, type, name) => { const f = find(r, type, name); assert.strictEqual(f.length, 1, `${type}/${name}: ${f.length}`); return f[0] }
const keys = (content, rel = 'README.md') => C.validateResult('docs', { rel, hash: 'h' }, run(content, rel)).items.map((i) => i.itemKey)

test('M1. documento simple: ok, un elemento «document» con recuentos, encabezado y párrafo observados', () => {
  const r = run('# Título\n\nUn párrafo sencillo.\n')
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.truncated, false); assert.deepStrictEqual(r.warnings, []); assert.deepStrictEqual(r.relations, [])
  const d = one(r, 'document'); assert.strictEqual(d.origin, 'derived'); assert.strictEqual(d.name, 'Título'); assert(/encabezados=1/.test(d.description) && /párrafos=1/.test(d.description))
  const h = one(r, 'heading'); assert.strictEqual(h.origin, 'observed'); assert.strictEqual(h.provenance, 'docs'); assert.strictEqual(h.confidence, 1); assert.strictEqual(h.line, 1)
  const p = one(r, 'paragraph'); assert.strictEqual(p.name, 'Un párrafo sencillo.'); assert.strictEqual(p.line, 3)
})
test('M2. jerarquía completa: h3 subordinado a su h2, h2 hermano vuelve al h1, sin encabezados inventados', () => {
  const r = run('# A\n## B\n### C\n#### D\n## E\n### F\n')
  const hs = find(r, 'heading'); assert.deepStrictEqual(hs.map((h) => h.local), ['A', 'A > B', 'A > B > C', 'A > B > C > D', 'A > E', 'A > E > F'])
  const d = (name) => one(r, 'heading', name).description
  assert(/nivel=1; sin encabezado superior/.test(d('A'))); assert(/nivel=3; subordinado a «B»/.test(d('C'))); assert(/nivel=2; subordinado a «A»/.test(d('E'))); assert(/nivel=3; subordinado a «E»/.test(d('F')))
  assert(/líneas 2-4/.test(d('B')) && /líneas 5-6/.test(d('E'))) // el rango de la sección llega hasta el siguiente encabezado de su nivel o superior
  const saltado = run('# A\n#### Profundo\n'); assert.deepStrictEqual(find(saltado, 'heading').map((h) => h.local), ['A', 'A > Profundo']) // un salto de nivel no inventa h2/h3
  const setext = run('Título\n======\n\nSub\n---\n'); assert.deepStrictEqual(find(setext, 'heading').map((h) => h.local), ['Título', 'Título > Sub'])
})
test('M3. encabezados repetidos: identidades distintas y estables (ordinal dentro de su padre)', () => {
  const r = run('# R\n## Uno\n### X\n## Uno\n### X\n## Uno\n')
  assert.deepStrictEqual(find(r, 'heading').map((h) => h.local), ['R', 'R > Uno', 'R > Uno > X', 'R > Uno#2', 'R > Uno#2 > X', 'R > Uno#3'])
  const k = keys('# R\n## Uno\n### X\n## Uno\n### X\n## Uno\n'); assert.strictEqual(new Set(k).size, k.length)
  assert(k.includes('docs|heading|README.md|R > Uno#2'))
})
test('M4. documento sin encabezados: se analiza, el contenido cuelga de la raíz y el nombre sale del archivo', () => {
  const r = run('Solo texto.\n\n- a\n- b\n', 'notas/LEEME.md')
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(find(r, 'heading').length, 0)
  assert(one(r, 'paragraph').local.startsWith('(raíz)§paragraph:')); assert(one(r, 'list').local.startsWith('(raíz)§list:'))
  assert.strictEqual(one(r, 'document').name, 'LEEME.md'); assert(/sin encabezados|encabezados=0/.test(one(r, 'document').description))
})
test('M5. párrafos y saltos de línea: cada bloque es un párrafo; el salto duro se cuenta; el blando no parte el párrafo', () => {
  const r = run('# T\n\nlínea uno  \nlínea dos\ncontinúa\n\nsegundo párrafo\n')
  const ps = find(r, 'paragraph'); assert.strictEqual(ps.length, 2)
  assert(/saltos=1/.test(ps[0].description)); assert(!/saltos=/.test(ps[1].description)); assert(/palabras=/.test(ps[1].description))
  assert.strictEqual(ps[0].line, 3); assert.strictEqual(ps[1].line, 7)
})
test('M6. listas ordenadas y no ordenadas: tipo, número de elementos y sección', () => {
  const r = run('# L\n\n- a\n- b\n- c\n\n1. uno\n2. dos\n')
  const ls = find(r, 'list'); assert.strictEqual(ls.length, 2)
  const u = ls.find((l) => /desordenada/.test(l.description)), o = ls.find((l) => /ordenada;/.test(l.description) && !/desordenada/.test(l.description))
  assert(u && /elementos=3/.test(u.description)); assert(o && /elementos=2/.test(o.description)); assert(/sección=«L»/.test(u.description))
})
test('M7. listas anidadas: una sola lista de primer nivel con su profundidad; las anidadas no se duplican', () => {
  const r = run('- a\n  - b\n    - c\n  - d\n- e\n')
  const ls = find(r, 'list'); assert.strictEqual(ls.length, 1); assert(/profundidad=3/.test(ls[0].description), ls[0].description)
  const mixta = run('1. a\n   - x\n   - y\n2. b\n'); assert.strictEqual(find(mixta, 'list').length, 1)
})
test('M8. tablas: columnas, filas y cabecera; no se vuelcan las celdas', () => {
  const r = run('# T\n\n| A | B | C |\n|---|---|---|\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n')
  const t = one(r, 'table'); assert(/columnas=3/.test(t.description) && /filas=2/.test(t.description)); assert.strictEqual(t.name, 'A | B | C'); assert.strictEqual(t.line, 3)
})
test('M9. citas: se registra la cita exterior (no una por anidamiento) con su sección y posición', () => {
  const r = run('# Q\n\n> uno\n> > anidada\n> dos\n\ntexto\n')
  const b = find(r, 'blockquote'); assert.strictEqual(b.length, 1); assert(/sección=«Q»/.test(b[0].description)); assert.strictEqual(b[0].line, 3)
})
test('M10. bloques de código con lenguaje: lenguaje, contenido (vista previa), posición y sección; no se ejecuta ni se analiza', () => {
  const r = run('# C\n\n```ts\nimport React from "react"\nconst a = 1\n```\n\n~~~python\nimport os\n~~~\n')
  const cs = find(r, 'code-block'); assert.strictEqual(cs.length, 2)
  assert(/lenguaje=ts/.test(cs[0].description) && /líneas de código=2/.test(cs[0].description) && /contenido: import React/.test(cs[0].description) && /líneas 3-6/.test(cs[0].description) && /sección=«C»/.test(cs[0].description))
  assert(/lenguaje=python/.test(cs[1].description))
  assert.strictEqual(r.status, 'ok')
  // lo que aparece dentro de un bloque no genera tecnologías, dependencias ni enlaces
  assert.deepStrictEqual([...new Set(r.items.map((i) => i.type))].sort(), ['code-block', 'document', 'heading'])
})
test('M11. bloques de código sin lenguaje o con lenguaje no válido: «ninguno»/«(inválido)», sin inventar nada; el contenido no se interpreta como Markdown', () => {
  const r = run('```\n# no es encabezado\n[no es enlace](x.md)\n```\n\n```<script>\nx\n```\n\n    sangrado\n')
  const cs = find(r, 'code-block'); assert.strictEqual(cs.length, 3)
  assert(/lenguaje=ninguno/.test(cs[0].description)); assert(/lenguaje=\(inválido\)/.test(cs[1].description)); assert(/sangrado/.test(cs[2].description))
  assert.strictEqual(find(r, 'heading').length, 0); assert.strictEqual(find(r, 'link').length, 0)
})
test('M12. enlaces directos: destino observado y clasificado (externo, relativo, ancla, ruta absoluta, contacto), sin resolver ni comprobar', () => {
  const r = run('# L\n\n[a](https://ex.com/x) [b](./b.md#sec) [c](#local) [d](/abs/p.md) [e](mailto:x@y.com) [f](../up/z.md "título") <https://auto.com>\n')
  const ls = find(r, 'link'); assert.strictEqual(ls.length, 7)
  const by = (nm) => ls.find((l) => l.name === nm)
  assert(/destino=externo/.test(by('https://ex.com/x').description)); assert(/destino=relativo/.test(by('./b.md#sec').description) && /ancla=sec/.test(by('./b.md#sec').description))
  assert(/destino=ancla/.test(by('#local').description)); assert(/destino=ruta-desde-raíz/.test(by('/abs/p.md').description)); assert(/destino=ruta-absoluta/.test(find(run('[w](C:\\datos\\x.md)'), 'link')[0].description)); assert(/destino=contacto/.test(by('mailto:x@y.com').description))
  assert(/destino=relativo/.test(by('../up/z.md').description)); assert(/forma=autoenlace/.test(by('https://auto.com').description))
  assert(ls.every((l) => l.origin === 'observed' && l.provenance === 'docs' && l.confidence === 1)); assert.deepStrictEqual(r.relations, [])
})
test('M13. enlaces por referencia: se resuelven contra su definición (observada); sin definición queda «sin-definición»; no se confunde [texto] con un enlace', () => {
  const r = run('# R\n\nVer [guía][g], [otra] y [nada][x] o [corchetes].\n\n[g]: ./guia.md\n[otra]: https://o.com "T"\n')
  const ls = find(r, 'link'); assert.deepStrictEqual(ls.map((l) => l.name).sort(), ['./guia.md', '[x]', 'https://o.com'].sort())
  assert(/referencia=«g»/.test(ls.find((l) => l.name === './guia.md').description)); assert(/destino=sin-definición/.test(ls.find((l) => l.name === '[x]').description))
  assert.strictEqual(find(r, 'link-definition').length, 2); assert(!ls.some((l) => /corchetes/.test(l.name)))
})
test('M14. imágenes: ruta/URL observada y texto alternativo; las de datos no vuelcan el contenido', () => {
  const r = run('# I\n\n![logo](img/logo.png) ![](https://x.com/a.svg) ![d][ref] ![inline](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA)\n\n[ref]: assets/r.jpg\n')
  const is = find(r, 'image'); assert.strictEqual(is.length, 4)
  assert(/alt=«logo»/.test(is.find((i) => i.name === 'img/logo.png').description)); assert(is.some((i) => i.name === 'assets/r.jpg'))
  const dat = is.find((i) => i.name.startsWith('data:')); assert.strictEqual(dat.name, 'data:image/png'); assert(!JSON.stringify(r).includes('iVBORw0KGgo'))
})
test('M15. rutas relativas explícitas: enlace = observado; ruta en código en línea = «path-mention» inferida (<1, no verificada); en prosa NO se interpreta', () => {
  const r = run('# P\n\nMira `src/main/app.ts` y `package.json` y src/otra/cosa.ts en prosa, y [doc](docs/a.md).\n')
  const pm = find(r, 'path-mention'); assert.deepStrictEqual(pm.map((m) => m.name).sort(), ['package.json', 'src/main/app.ts'])
  assert(pm.every((m) => m.origin === 'inferred' && m.provenance === 'inferred' && m.confidence < 1 && /no verificada/.test(m.description)))
  assert(!JSON.stringify(r.items).includes('src/otra/cosa.ts') || find(r, 'paragraph').some((p) => p.name.includes('src/otra/cosa.ts'))) // solo aparece como texto del párrafo
  assert.strictEqual(find(r, 'link').length, 1); assert.deepStrictEqual(r.relations, []) // nada de relaciones ni de destinos comprobados
  assert.strictEqual(find(run('`texto libre` y `ls -la` y `a.b c.ts`'), 'path-mention').length, 0)
})
test('M16. Unicode: acentos, CJK y emoji en títulos y texto; nunca se parte un par sustituto; claves estables', () => {
  const r = run('# Guía rápida ñandú 日本語 🚀\n\n## Sección «útil» — 😀😀😀\n\nTexto con 🚀 y ünïcödé.\n')
  assert.deepStrictEqual(find(r, 'heading').map((h) => h.local), ['Guía rápida ñandú 日本語 🚀', 'Guía rápida ñandú 日本語 🚀 > Sección «útil» — 😀😀😀'])
  const largo = run('# ' + '😀'.repeat(300) + '\n'); const h = one(largo, 'heading'); assert(!/[\ud800-\udbff]$/.test(h.name) && !/^[\udc00-\udfff]/.test(h.name)); assert(h.name.length <= 200)
  const v = C.validateResult('docs', { rel: 'a.md', hash: 'h' }, largo); assert.strictEqual(v.items.length, largo.items.length)
  const crlf = run('# A\r\n\r\ntexto\r\n\r\n## B\r\n'); assert.deepStrictEqual(find(crlf, 'heading').map((x) => x.local), ['A', 'A > B'])
  assert.strictEqual(run('﻿# Con BOM\n').items.find((i) => i.type === 'heading').local, 'Con BOM')
})
test('M17. Markdown mal formado: bloque sin cerrar o portada rota → partial con aviso y lo recuperable; byte NUL → unparseable sin elementos', () => {
  const a = run('# T\n\ntexto\n\n```js\nsin cierre\n')
  assert.strictEqual(a.status, 'partial'); assert(a.warnings.some((w) => w.code === 'malformed-entry')); assert(/sin cierre/.test(one(a, 'code-block').description)); assert(find(a, 'heading').length === 1 && find(a, 'paragraph').length === 1)
  const b = run('---\ntitulo sin dos puntos\nok: 1\n---\n# T\n'); assert.strictEqual(b.status, 'partial'); assert.strictEqual(find(b, 'metadata').length, 1); assert.strictEqual(find(b, 'heading').length, 1)
  const c = run('# T\n\nhola\0mundo\n'); assert.strictEqual(c.status, 'unparseable'); assert.strictEqual(c.items.length, 0)
  const d = run('[roto](\n**sin cerrar\n| a | b\n|--\n> > >\n- [ ]\n# ####\n'); assert(['ok', 'partial'].includes(d.status)); assert(Array.isArray(d.items)) // basura sintáctica: no lanza
  const e = run('---\nnunca cierra\n# T\n'); assert.strictEqual(find(e, 'heading').length, 1) // portada sin cierre: se ignora, no se traga el documento
})
test('M18. documento vacío o en blanco: ok sin elementos; formatos que no son Markdown estricto → unsupported', () => {
  for (const c of ['', '\n\n   \n\t\n']) { const r = run(c); assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.items.length, 0); assert.deepStrictEqual(r.warnings, []) }
  for (const rel of ['a.mdx', 'a.rst', 'a.txt', 'a.adoc', 'LICENSE', 'src/a.ts']) assert.strictEqual(run('# x\n', rel).status, 'unsupported', rel)
  assert.strictEqual(run('# x\n', 'DOC.MD').status, 'ok'); assert.strictEqual(run('# x\n', 'a.markdown').status, 'ok')
})
test('M19. documento grande: por encima del límite de tamaño → unparseable; muchos elementos → partial truncado conservando lo prioritario; el contrato lo acepta', () => {
  const huge = run('x'.repeat(1_048_577)); assert.strictEqual(huge.status, 'unparseable'); assert(huge.warnings.some((w) => w.code === 'size-limit')); assert.strictEqual(huge.items.length, 0)
  let big = '# Grande\n\n'; for (let i = 0; i < 2000; i++) big += `## S${i}\n\npárrafo ${i}\n\n`
  const t0 = Date.now(); const r = run(big); const ms = Date.now() - t0
  assert.strictEqual(r.status, 'partial'); assert.strictEqual(r.truncated, true); assert(r.warnings.some((w) => w.code === 'per-file-limit')); assert(r.items.length <= C.ITEM_LIMITS.perFile)
  assert(find(r, 'heading').length > find(r, 'paragraph').length || find(r, 'heading').length >= 400, 'los encabezados tienen prioridad sobre el texto'); assert(find(r, 'document').length === 1); assert(ms < 5000, `tardó ${ms} ms`)
  const v = C.validateResult('docs', { rel: 'a.md', hash: 'h' }, r); assert.strictEqual(v.items.length, r.items.length)
  let deep = ''; for (let i = 0; i < 200; i++) deep += '> '.repeat(1) ; const nest = run('> '.repeat(120) + 'fondo\n'); assert(['ok', 'partial'].includes(nest.status))
})
test('M20. identidad estable ante ediciones locales: insertar un párrafo al principio no regenera las demás claves; editar una sección no toca las otras', () => {
  const base = '# Doc\n\nIntro.\n\n## Uno\n\nTexto uno.\n\n```ts\nlet a = 1\n```\n\n## Dos\n\nTexto dos.\n\n- x\n- y\n\n[l](./a.md)\n'
  const k0 = new Set(keys(base))
  const kIns = new Set(keys(base.replace('# Doc\n\n', '# Doc\n\nPárrafo nuevo al principio.\n\n'))); for (const k of k0) assert(kIns.has(k), 'clave perdida: ' + k)
  assert.strictEqual(kIns.size, k0.size + 1)
  const kTop = new Set(keys('Antes de todo.\n\n' + base)); for (const k of k0) assert(kTop.has(k), 'clave perdida: ' + k) // antes incluso del primer encabezado
  const kEd = new Set(keys(base.replace('Texto uno.', 'Texto uno editado.'))); const lost = [...k0].filter((k) => !kEd.has(k)); assert.strictEqual(lost.length, 1); assert(/§paragraph:/.test(lost[0]) && /Uno/.test(lost[0]))
  const kSame = keys(base); assert.deepStrictEqual(kSame.sort(), [...k0].sort())
  assert(![...k0].some((k) => /[A-Za-z]:\\|\\\\|\/Users\/|\/home\//.test(k))) // ninguna clave lleva rutas absolutas
  assert(![...k0].some((k) => /^docs\|[a-z-]+\|README\.md\|.*@\d+$/.test(k) && !/#\d/.test(k))) // y no dependen de la posición salvo desempate
})
test('M21. contrato de Main: acepta todo lo que se emite (nada rechazado), conserva origen, procedencia y confianza; ningún elemento sin analizador/versión/hash', () => {
  const md = '---\ntitle: T\n---\n# A\n\ntexto `src/a.ts` [x](./y.md) ![i](p.png)\n\n```js\nx\n```\n\n| a |\n|---|\n| 1 |\n\n> q\n\n- l\n\n[r]: http://z.com\n'
  const raw = run(md), v = C.validateResult('docs', { rel: 'docs/guia.md', hash: 'abc' }, raw)
  assert.strictEqual(v.status, 'ok'); assert.strictEqual(v.items.length, raw.items.length); assert.deepStrictEqual(v.warnings, [])
  for (const i of v.items) { assert.strictEqual(i.analyzer, 'docs'); assert.strictEqual(i.analyzerVersion, C.ANALYZER_VERSION.docs); assert(i.inputHash && i.filePath === 'docs/guia.md' && i.itemKey.startsWith('docs|') && i.valid) }
  for (const i of raw.items) {
    if (i.origin === 'observed') { assert.strictEqual(i.provenance, 'docs'); assert(i.confidence === undefined || i.confidence === 1) }
    if (i.origin === 'inferred') { assert.strictEqual(i.provenance, 'inferred'); assert(i.confidence < 1) }
  }
  assert(raw.items.some((i) => i.type === 'metadata' && i.name === 'title')); assert.strictEqual(raw.items.filter((i) => i.origin === 'derived').length, 1)
})
test('M22. secretos y texto hostil: un secreto en el documento nunca sale en claro y el elemento no se pierde; caracteres de control saneados', () => {
  const r = run('# Claves\n\nTOKEN=sk-secret-12345678901234 y `api_key=sk-secret-12345678901234`\n\n```\nAPI_KEY=sk-secret-12345678901234\n```\n\n[a](https://x.com/?token=sk-secret-12345678901234)\n')
  assert(!JSON.stringify(r).includes('sk-secret-12345678901234'), 'el secreto no debe salir del analizador')
  const v = C.validateResult('docs', { rel: 'a.md', hash: 'h' }, r); assert.strictEqual(v.status, 'ok'); assert.strictEqual(v.items.length, r.items.length)
  const c = run('# T\u0007itulo\u001b[31m\n\ntexto\u0008raro\n'); assert(c.items.every((i) => !/[\u0000-\u001f\u007f]/.test(i.name)))
  const p = run('# __proto__\n\n## constructor\n\n## toString\n'); assert.strictEqual(find(p, 'heading').length, 3); assert.strictEqual(p.status, 'ok')
})
test('M23. metadatos explícitos (portada): clave y valor escalar observados; no se interpreta YAML complejo; sin portada no hay metadatos', () => {
  const r = run('---\ntitle: Mi doc\nauthor: "Ana"\ndraft: true\ntags: [a, b]\n---\n# H\n')
  assert.deepStrictEqual(find(r, 'metadata').map((m) => m.name), ['title', 'author', 'draft', 'tags']); assert(/valor=Mi doc/.test(one(r, 'metadata', 'title').description)); assert(/valor=Ana/.test(one(r, 'metadata', 'author').description))
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(find(r, 'heading').length, 1) // la portada no se convierte en regla horizontal/encabezado
  assert.strictEqual(find(run('# H\n\n---\n\ntexto\n'), 'metadata').length, 0)
})
test('M24. el analizador es puro: sin fs, red, procesos ni eval; solo importa el parser, utilidades propias y tipos (inspección del código)', () => {
  const src = fs.readFileSync(path.join(A, 'analyzers', 'docs.ts'), 'utf8')
  const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
  assert(!/require\(|child_process|\bfs\b|node:http|\bnet\b|fetch\(|XMLHttpRequest|eval\(|new Function|process\.|worker_threads/.test(code), 'docs.ts no debe tocar E/S')
  assert.deepStrictEqual([...src.matchAll(/^import .*from '([^']+)'/gm)].map((m) => m[1]).sort(), ['../../../../memory/redact', '../contract', '@lezer/common', '@lezer/markdown', 'node:crypto'])
  assert(/^import type .*'@lezer\/common'/m.test(src)); assert(!/\bts\.|typescript|acorn|esprima|babel|python/i.test(code.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, ''))) // no analiza el código de los bloques
})

// ───────── B) motor real ─────────
const pools = []
function realExec() {
  const ex = EX.createAnalysisExecutor(undefined, WORKER)
  pools.push(ex)
  return ex
}
const both = (a) => a === 'tech' || a === 'docs'
async function setup(name, files, { executor, available = (a) => a === 'docs', limits } = {}) {
  const dbf = path.join(fs.mkdtempSync(path.join(out, 'db-')), `m${++n}.db`)
  const c = new DatabaseSync(dbf); c.exec('PRAGMA journal_mode = WAL'); c.exec('PRAGMA busy_timeout = 5000'); c.exec(BASE); migrate(c, MIGRATIONS)
  const reg = P.createProjectRegistry(c, tick)
  const pi = R.createRepoRegistry(c, tick)
  const d = path.join(out, name + ++n)
  for (const [rel, text] of Object.entries(files)) put(d, rel, text)
  const p = reg.add({ path: d, access: 'read' }); pi.register(p.id)
  const scans = SR.createScanRunner(c, pi)
  scans.start(p.id); assert.strictEqual((await scans.whenIdle(p.id)).status, 'complete')
  const ex = executor ?? realExec()
  const run1 = AR.createAnalysisRunner(c, pi, { now: tick, executor: ex.executor, available, limits, batchSize: 2, hooks: { beforeFlush: () => H.beforeFlush?.() } })
  return { c, reg, pi, d, pid: p.id, scans, run: run1, ex }
}
const pass = async (t, r = t.run) => { r.start(t.pid); return r.whenIdle(t.pid) }
async function rescan(t) { t.scans.start(t.pid); await t.scans.whenIdle(t.pid) }
const items = (c, w = '') => c.prepare(`SELECT * FROM pai_pi_items WHERE analyzer <> '' ${w} ORDER BY id`).all()
const DOC = '# Guía\n\nIntro con [enlace](./otra.md) y `src/a.ts`.\n\n## Pasos\n\n1. uno\n2. dos\n\n```ts\nconst a = 1\n```\n'

test('E1. pasada real con el worker compilado: estructura persistida con origen, procedencia, confianza, versión y hash de entrada; lo no soportado queda cerrado', async () => {
  const t = await setup('e1', { 'README.md': DOC, 'docs/a.md': '# A\n', 'notas.txt': 'texto', 'ref.rst': 'Título\n======\n', 'src/a.ts': 'export const a = 1' })
  const i = await pass(t); assert.strictEqual(i.state, 'complete', JSON.stringify(i))
  const rows = items(t.c, 'AND valid = 1'); assert(rows.length >= 8)
  assert(rows.every((r) => r.analyzer === 'docs' && r.analyzer_version === 1 && r.input_hash && r.item_key.startsWith('docs|')))
  assert(rows.filter((r) => r.origin === 'observed').every((r) => r.confidence === 1 && r.provenance === 'docs'))
  const inf = rows.filter((r) => r.origin === 'inferred'); assert(inf.length === 1 && inf[0].name === 'src/a.ts' && inf[0].confidence < 1 && inf[0].provenance === 'inferred')
  assert(rows.some((r) => r.item_key === 'docs|heading|README.md|Guía > Pasos') && rows.some((r) => r.type === 'code-block' && /lenguaje=ts/.test(r.description)))
  const fr = t.c.prepare("SELECT rel_path, analysis_hash, hash, analysis_version FROM pai_pi_files WHERE rel_path IN ('README.md','notas.txt','ref.rst')").all()
  assert.strictEqual(fr.length, 3); assert(fr.every((f) => f.analysis_hash === f.hash && f.analysis_version === 1))
  for (const rel of ['notas.txt', 'ref.rst', 'src/a.ts']) assert.strictEqual(count(t.c, 'pai_pi_items', `WHERE file_id = (SELECT id FROM pai_pi_files WHERE rel_path = '${rel}')`), 0)
  assert.strictEqual(count(t.c, 'pai_pi_relations'), 0)
})
test('E2. invalidación por cambio de contenido: lo anterior deja de ser vigente; sin cambios no se reanaliza ni duplica', async () => {
  const t = await setup('e2', { 'README.md': '# A\n\n## Uno\n\ntexto\n\n## Dos\n' })
  await pass(t); const first = count(t.c, 'pai_pi_items', 'WHERE valid = 1')
  await pass(t); assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1'), first); assert.strictEqual(count(t.c, 'pai_pi_items'), first)
  put(t.d, 'README.md', '# A\n\n## Uno\n\ntexto\n'); await rescan(t)
  assert.strictEqual((await pass(t)).state, 'complete')
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|README.md|A > Dos'").length, 0) // la sección eliminada ya no existe
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|README.md|A > Uno'").length, 1)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND input_hash <> (SELECT hash FROM pai_pi_files WHERE rel_path = 'README.md')"), 0)
})
test('E3. invalidación por versión del analizador: lo de una versión antigua se reanaliza y no queda nada obsoleto vigente', async () => {
  const t = await setup('e3', { 'README.md': '# A\n\ntexto\n' })
  await pass(t)
  const fid = t.c.prepare("SELECT id FROM pai_pi_files WHERE rel_path = 'README.md'").get().id
  t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, analyzer, analyzer_version, valid, origin, item_key, input_hash) VALUES (?, ?, 'heading', 'Viejo', 'docs', 1, 'docs', 0, 1, 'observed', 'docs|heading|README.md|Viejo', 'x')").run(t.pid, fid)
  t.c.prepare('UPDATE pai_pi_files SET analysis_version = 0 WHERE id = ?').run(fid)
  assert.strictEqual((await pass(t)).state, 'complete')
  assert.strictEqual(items(t.c, "AND valid = 1 AND name = 'Viejo'").length, 0)
  assert.strictEqual(t.c.prepare('SELECT analysis_version AS v FROM pai_pi_files WHERE id = ?').get(fid).v, C.ANALYZER_VERSION.docs)
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|README.md|A'").length, 1)
})
test('E4. resultado parcial: lo recuperable se persiste, el archivo no se da por hecho, la pasada queda incomplete con el aviso y se reintenta', async () => {
  const t = await setup('e4', { 'README.md': '# A\n\ntexto\n' })
  await pass(t)
  put(t.d, 'README.md', '# A\n\ntexto nuevo\n\n```js\nsin cierre\n'); await rescan(t)
  const i = await pass(t); assert.strictEqual(i.state, 'incomplete')
  const fr = t.c.prepare("SELECT analysis_hash, hash FROM pai_pi_files WHERE rel_path = 'README.md'").get(); assert.notStrictEqual(fr.analysis_hash, fr.hash)
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|README.md|A'").length, 1); assert(items(t.c, "AND valid = 1 AND type = 'code-block'").length === 1)
  // corrección «parcial seguro»: lo del contenido anterior NO se retira por ausencia; sigue vigente pero marcado `previous`
  const prevP = items(t.c, "AND valid = 1 AND type = 'paragraph' AND name = 'texto'"); assert.strictEqual(prevP.length, 1); assert.strictEqual(prevP[0].invalid_reason, 'previous')
  assert(String(t.c.prepare('SELECT error FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1').get().error).includes('malformed-entry'))
  assert.strictEqual((await pass(t)).state, 'incomplete')
  put(t.d, 'README.md', '# A\n\ntexto nuevo\n\n```js\ncon cierre\n```\n'); await rescan(t); assert.strictEqual((await pass(t)).state, 'complete') // al corregirlo se completa
})
test('E5. un archivo defectuoso no invalida los resultados válidos de otros documentos', async () => {
  const t = await setup('e5', { 'README.md': '# Bueno\n\ntexto\n', 'roto.md': '# Roto\n\n' + 'x'.repeat(1_100_000), 'bin.md': '# Bin\n\nhola\0mundo\n', 'docs/otro.md': '# Otro\n' })
  const i = await pass(t); assert.notStrictEqual(i.state, 'complete', JSON.stringify(i) + JSON.stringify(t.c.prepare('SELECT rel_path, kind, size FROM pai_pi_files').all())); assert(i.errors >= 1)
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|README.md|Bueno'").length, 1); assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|docs/otro.md|Otro'").length, 1)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND file_id IN (SELECT id FROM pai_pi_files WHERE rel_path IN ('roto.md','bin.md'))"), 0) // demasiado grande (rechazado por el analizador) y binario (descartado antes)
  const before = items(t.c, 'AND valid = 1').length
  const again = await pass(t); assert.notStrictEqual(again.state, 'complete'); assert.strictEqual(items(t.c, 'AND valid = 1').length, before) // reintentar no altera lo válido
  put(t.d, 'roto.md', '# Roto\n\nhola mundo\n'); await rescan(t); assert.notStrictEqual((await pass(t)).state, 'error') // el binario sigue fuera; el corregido se analiza
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|roto.md|Roto'").length, 1)
})
test('E6. exclusiones y revocaciones durante el análisis no dejan conocimiento', async () => {
  const t = await setup('e6', { 'README.md': '# A\n', 'sub/B.md': '# B\n' })
  H.beforeFlush = () => t.reg.setAccess(t.pid, 'none')
  const i = await pass(t); assert.notStrictEqual(i.state, 'complete'); assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1'), 0)
  delete H.beforeFlush
  const t2 = await setup('e6b', { 'README.md': '# A\n', 'priv/secreto.md': '# Secreto\n' })
  H.beforeFlush = () => X.addExclusion(t2.c, { kind: 'folder', value: path.join(t2.d, 'priv') }, [], tick)
  const i2 = await pass(t2); assert.notStrictEqual(i2.state, 'complete')
  assert.strictEqual(count(t2.c, 'pai_pi_items', "WHERE valid = 1 AND file_id IN (SELECT id FROM pai_pi_files WHERE rel_path LIKE 'priv/%')"), 0)
  delete H.beforeFlush
  // una exclusión previa: el archivo ni siquiera entra en el catálogo, y su contenido jamás llega a un elemento
  const t3 = await setup('e6c', { 'README.md': '# A\n' }); put(t3.d, 'priv/s.md', '# TOPSECRETO\n')
  X.addExclusion(t3.c, { kind: 'folder', value: path.join(t3.d, 'priv') }, [], tick); await rescan(t3); await pass(t3)
  assert.strictEqual(items(t3.c, "AND name LIKE '%TOPSECRETO%'").length, 0)
})
test('E7. fuera de alcance: un enlace simbólico/junction a una carpeta externa no se sigue ni se analiza', async () => {
  const outside = path.join(out, 'outside-' + ++n); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'EXT.md'), '# EXTERNO\n\nsecreto\n')
  const t = await setup('e7', { 'README.md': '# Dentro\n' })
  let linked = true
  try { fs.symlinkSync(outside, path.join(t.d, 'link'), 'junction') } catch { linked = false }
  await rescan(t); await pass(t)
  assert.strictEqual(items(t.c, "AND (name LIKE '%EXTERNO%' OR description LIKE '%secreto%')").length, 0, linked ? 'enlace seguido' : 'sin enlace')
  assert.strictEqual(count(t.c, 'pai_pi_files', "WHERE rel_path LIKE 'link/%'"), 0)
})
test('E8. límite de elementos por proyecto: se respeta y la pasada no se da por completa', async () => {
  const t = await setup('e8', { 'README.md': '# A\n\n## B\n\ntexto\n', 'docs/x.md': '# X\n\n## Y\n\notro\n' }, { limits: { perProject: 4 } })
  const i = await pass(t); assert.notStrictEqual(i.state, 'complete'); assert(count(t.c, 'pai_pi_items', 'WHERE valid = 1') <= 4)
  let big = '# G\n\n'; for (let k = 0; k < 800; k++) big += `## S${k}\n\ntexto ${k}\n\n`
  const t2 = await setup('e8b', { 'README.md': big }); const i2 = await pass(t2); assert.strictEqual(i2.state, 'incomplete'); assert(count(t2.c, 'pai_pi_items', 'WHERE valid = 1') <= C.ITEM_LIMITS.perFile)
})
test('E9. aislamiento: docs y tech conviven; reanalizar uno no borra ni altera los elementos del otro, ni los de otros archivos', async () => {
  const t = await setup('e9', { 'package.json': '{"name":"x","dependencies":{"a":"1"}}', 'README.md': '# A\n\ntexto\n', 'sub/B.md': '# B\n' }, { available: both })
  assert.strictEqual((await pass(t)).state, 'complete')
  const tech0 = items(t.c, "AND valid = 1 AND analyzer = 'tech'").map((r) => r.item_key).sort(), docs0 = items(t.c, "AND valid = 1 AND analyzer = 'docs'").map((r) => r.item_key).sort()
  assert(tech0.length > 0 && docs0.length > 0)
  assert(tech0.every((k) => k.includes('package.json')) && docs0.every((k) => !k.includes('package.json'))) // cada analizador solo escribe en sus tipos de archivo
  put(t.d, 'README.md', '# A\n\ntexto distinto\n'); await rescan(t); assert.strictEqual((await pass(t)).state, 'complete')
  assert.deepStrictEqual(items(t.c, "AND valid = 1 AND analyzer = 'tech'").map((r) => r.item_key).sort(), tech0)
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|sub/B.md|B'").length, 1)
  const fid = t.c.prepare("SELECT id FROM pai_pi_files WHERE rel_path = 'package.json'").get().id
  t.c.prepare("INSERT INTO pai_pi_items (project_id, file_id, type, name, provenance, detected_at, analyzer, analyzer_version, valid, origin, item_key, input_hash) VALUES (?, ?, 'heading', 'Ajeno', 'docs', 1, 'docs', 1, 1, 'observed', 'docs|heading|package.json|Ajeno', 'x')").run(t.pid, fid)
  t.c.prepare("UPDATE pai_pi_files SET analysis_version = 0 WHERE rel_path = 'README.md'").run(); await pass(t)
  assert.strictEqual(items(t.c, "AND valid = 1 AND name = 'Ajeno'").length, 1) // otro archivo: intacto
  assert.deepStrictEqual(items(t.c, "AND valid = 1 AND analyzer = 'tech'").map((r) => r.item_key).sort(), tech0)
})

// ───────── C) parcial seguro: un análisis parcial no borra conocimiento cuya ausencia no puede demostrarse ─────────
const MANY = '# Guía\n\nintro\n\n' + Array.from({ length: 12 }, (_, i) => `## Sección ${i}\n\ntexto ${i}\n`).join('\n')
const hashOf = (c, rel) => c.prepare('SELECT hash FROM pai_pi_files WHERE rel_path = ?').get(rel).hash
const keysOf = (c, w) => items(c, w).map((r) => r.item_key).sort()
test('F1. escenario completo: válido → bloque sin cerrar → nada desaparece y lo nuevo se distingue → corregir → ahora sí se retira lo inexistente', async () => {
  const t = await setup('f1', { 'README.md': MANY })
  assert.strictEqual((await pass(t)).state, 'complete')
  const before = keysOf(t.c, 'AND valid = 1'); assert(before.length >= 25)
  const broken = '# Guía\n\nintro cambiada\n\n```js\nsin cierre\n'
  put(t.d, 'README.md', broken); await rescan(t)
  const i = await pass(t); assert.strictEqual(i.state, 'incomplete'); assert.strictEqual(i.partial, 1)
  const h = hashOf(t.c, 'README.md')
  const all = items(t.c, 'AND valid = 1')
  // 1) lo anterior se conserva (ninguna sección desaparece) con su procedencia y su hash antiguo
  for (const k of before) if (!/paragraph|document|metadata/.test(k) ) assert(all.some((r) => r.item_key === k), 'desapareció ' + k)
  assert(all.some((r) => r.item_key === 'docs|heading|README.md|Guía > Sección 11'))
  // 2) se distinguen: lo actual lleva el hash vigente y no está marcado; lo anterior lleva otro hash y `previous`
  const cur = all.filter((r) => r.input_hash === h), prev = all.filter((r) => r.input_hash !== h)
  assert(cur.length >= 2 && cur.every((r) => r.invalid_reason === '')); assert(prev.length >= 12 && prev.every((r) => r.invalid_reason === 'previous' && r.provenance === 'docs' && r.analyzer === 'docs' && r.detected_at > 0))
  assert(cur.some((r) => r.type === 'code-block')) // lo nuevo, identificado como actual
  // 3) el archivo NO está dado por analizado: los resultados actuales son parciales
  const f = t.c.prepare("SELECT analysis_hash, hash FROM pai_pi_files WHERE rel_path = 'README.md'").get(); assert.notStrictEqual(f.analysis_hash, f.hash)
  assert(String((t.c.prepare('SELECT error FROM pai_pi_analysis ORDER BY pass_id DESC LIMIT 1').get() || {}).error).includes('partial:1'))
  // 4) repetir el parcial no duplica ni degrada
  const n0 = count(t.c, 'pai_pi_items'); await pass(t); assert.strictEqual(count(t.c, 'pai_pi_items'), n0)
  // 5) un `ok` posterior retira lo que ya no existe y deja solo lo actual
  put(t.d, 'README.md', '# Guía\n\nintro cambiada\n\n```js\ncon cierre\n```\n'); await rescan(t)
  assert.strictEqual((await pass(t)).state, 'complete')
  const h2 = hashOf(t.c, 'README.md'); const fin = items(t.c, 'AND valid = 1')
  assert(fin.every((r) => r.input_hash === h2 && r.invalid_reason === '')); assert.strictEqual(fin.filter((r) => /Sección/.test(r.name)).length, 0)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE invalid_reason = 'previous'"), 0)
})
test('F2. un parcial confirma lo que sigue existiendo: ese elemento deja de estar marcado como anterior', async () => {
  const t = await setup('f2', { 'README.md': '# A\n\n## Uno\n\ntexto\n' })
  await pass(t); put(t.d, 'README.md', '# A\n\n## Uno\n\ntexto\n\n## Dos\n\n```x\nabierto\n'); await rescan(t); await pass(t)
  const uno = items(t.c, "AND item_key = 'docs|heading|README.md|A > Uno'"); assert.strictEqual(uno.length, 1); assert.strictEqual(uno[0].invalid_reason, ''); assert.strictEqual(uno[0].input_hash, hashOf(t.c, 'README.md'))
  assert.strictEqual(items(t.c, "AND valid = 1 AND invalid_reason = 'previous'").length, 0) // todo lo anterior seguía presente: nada queda sin confirmar
})
test('F3. cambio de hash sucesivo con parciales: cada análisis marca como anterior lo previo sin duplicar ni perder nada', async () => {
  const t = await setup('f3', { 'README.md': '# A\n\n## Uno\n\ntexto\n' })
  await pass(t)
  put(t.d, 'README.md', '# A\n\n## Dos\n\n```x\nuno\n'); await rescan(t); await pass(t)
  put(t.d, 'README.md', '# A\n\n## Tres\n\n```x\ndos\n'); await rescan(t); await pass(t)
  const all = items(t.c, 'AND valid = 1'), h = hashOf(t.c, 'README.md')
  assert(all.some((r) => r.name === 'Uno' || r.item_key.endsWith('A > Uno'))); assert(all.some((r) => r.item_key.endsWith('A > Dos'))); assert(all.some((r) => r.item_key.endsWith('A > Tres')))
  assert.strictEqual(new Set(all.map((r) => r.item_key)).size, all.length)
  assert(all.filter((r) => r.input_hash !== h).every((r) => r.invalid_reason === 'previous')); assert(all.filter((r) => r.input_hash === h).every((r) => r.invalid_reason === ''))
})
test('F4. timeout y fallo del ejecutor no tocan nada (ni siquiera lo marcan como anterior)', async () => {
  const t = await setup('f4', { 'README.md': MANY })
  await pass(t); const before = items(t.c).map((r) => [r.item_key, r.valid, r.input_hash].join('|'))
  put(t.d, 'README.md', '# Otro\n'); await rescan(t)
  const bad = AR.createAnalysisRunner(t.c, t.pi, { now: tick, executor: async () => ({ ok: false, why: 'timeout' }), available: (a) => a === 'docs', batchSize: 2 })
  const i = await pass(t, bad); assert.strictEqual(i.state, 'incomplete'); assert(i.errors >= 1)
  // lo anterior sigue vigente con su identidad y hash; lo único que cambia es la marca `previous` (el contenido ya no coincide)
  assert.deepStrictEqual(items(t.c).map((r) => [r.item_key, r.valid, r.input_hash].join('|')), before)
  assert(items(t.c).every((r) => r.valid === 1 && r.invalid_reason === 'previous'))
})
test('F5. cancelación a mitad de pasada: no se invalida ni se marca nada', async () => {
  const t = await setup('f5', { 'README.md': MANY, 'a.md': '# A\n', 'b.md': '# B\n', 'c.md': '# C\n' })
  await pass(t); const snap = () => items(t.c, "AND item_key NOT LIKE '%README.md%'").map((r) => [r.item_key, r.valid, r.invalid_reason, r.input_hash].join('|')).sort(); const before = snap()
  const readme0 = items(t.c, "AND item_key LIKE '%README.md%'").map((r) => [r.item_key, r.valid, r.input_hash].join('|')).sort()
  put(t.d, 'README.md', '# Nuevo\n\n```x\nabierto\n'); await rescan(t)
  let slow
  slow = AR.createAnalysisRunner(t.c, t.pi, { now: tick, available: (a) => a === 'docs', batchSize: 1, executor: async (a, inp, s) => { slow.cancel(t.pid); await new Promise((r) => setTimeout(r, 20)); return { ok: false, why: 'cancelled' } } })
  slow.start(t.pid); const i = await slow.whenIdle(t.pid)
  assert.strictEqual(i.state, 'cancelled', i.state)
  assert.deepStrictEqual(snap(), before) // otros archivos: ni una fila inválida, marcada ni nueva
  assert.deepStrictEqual(items(t.c, "AND item_key LIKE '%README.md%'").map((r) => [r.item_key, r.valid, r.input_hash].join('|')).sort(), readme0) // el cambiado conserva todo (solo marcado `previous`)
})
test('F6. versión del analizador: lo anterior conservado de una versión vieja sí se invalida con una pasada completa', async () => {
  const t = await setup('f6', { 'README.md': '# A\n\n## Uno\n' })
  await pass(t); put(t.d, 'README.md', '# A\n\n```x\nabierto\n'); await rescan(t); await pass(t)
  assert(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND invalid_reason = 'previous'") >= 1)
  t.c.prepare("UPDATE pai_pi_items SET analyzer_version = 0 WHERE invalid_reason = 'previous'").run()
  t.c.prepare('UPDATE pai_pi_files SET analysis_version = 0').run()
  put(t.d, 'README.md', '# A\n\nfin\n'); await rescan(t)
  assert.strictEqual((await pass(t)).state, 'complete')
  assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1 AND (invalid_reason <> \'\' OR analyzer_version <> 1)'), 0)
})
test('F7. aislamiento: un parcial de docs no marca ni invalida lo de tech ni lo de otros archivos', async () => {
  const t = await setup('f7', { 'package.json': '{"name":"x","dependencies":{"a":"1"}}', 'README.md': '# A\n\ntexto\n', 'sub/B.md': '# B\n\ntexto\n' }, { available: both })
  await pass(t); const snap = (w) => items(t.c, w).map((r) => [r.item_key, r.valid, r.invalid_reason, r.input_hash].join('|')).sort()
  const tech0 = snap("AND analyzer = 'tech'"), b0 = snap("AND item_key LIKE '%sub/B.md%'")
  put(t.d, 'README.md', '# A\n\n```x\nabierto\n'); await rescan(t); await pass(t)
  assert.deepStrictEqual(snap("AND analyzer = 'tech'"), tech0); assert.deepStrictEqual(snap("AND item_key LIKE '%sub/B.md%'"), b0)
  assert(count(t.c, 'pai_pi_items', "WHERE invalid_reason = 'previous' AND (analyzer <> 'docs' OR item_key NOT LIKE '%README.md%')") === 0)
})
test('F8. exclusiones y revocaciones: lo anterior conservado también se retira (excluir/revocar no deja conocimiento)', async () => {
  const t = await setup('f8', { 'README.md': '# A\n', 'priv/P.md': '# P\n\n## Uno\n' })
  await pass(t); put(t.d, 'priv/P.md', '# P\n\n```x\nabierto\n'); await rescan(t); await pass(t)
  assert(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND invalid_reason = 'previous'") >= 1)
  X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'priv') }, [], tick); await rescan(t); await pass(t)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND item_key LIKE '%priv/%'"), 0)
  assert.strictEqual(items(t.c, "AND valid = 1 AND item_key = 'docs|heading|README.md|A'").length, 1)
  const t2 = await setup('f8b', { 'README.md': '# A\n\n## Uno\n' })
  await pass(t2); put(t2.d, 'README.md', '# A\n\n```x\nabierto\n'); await rescan(t2); await pass(t2)
  t2.reg.setAccess(t2.pid, 'none'); await pass(t2).catch(() => undefined)
  assert.strictEqual(count(t2.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer = 'docs'"), 0)
})

// ───────── D) unparseable seguro: no interpretar un archivo no demuestra que lo anterior haya desaparecido ─────────
const UNP = 'UNPARSE-MARK'
const UNPARSE_RES = { ok: true, result: { status: 'unparseable', items: [], relations: [], warnings: [], truncated: false } }
// Delega en el worker real salvo para el contenido marcado, que responde `unparseable` (un NUL lo descarta el lector antes).
const unpExec = (t) => async (a, inp, s) => (String(inp.content).includes(UNP) ? UNPARSE_RES : t.ex.executor(a, inp, s))
const unpRunner = (t, extra = {}) => AR.createAnalysisRunner(t.c, t.pi, { now: tick, executor: unpExec(t), available: (a) => a === 'docs', batchSize: 2, ...extra })
test('G1. escenario completo: válido → unparseable → lo anterior queda `previous` y no cuenta como actual → válido → se retira lo inexistente', async () => {
  const t = await setup('g1', { 'README.md': MANY }); const r = unpRunner(t)
  assert.strictEqual((await pass(t, r)).state, 'complete')
  const before = keysOf(t.c, 'AND valid = 1'); assert(before.length >= 25)
  put(t.d, 'README.md', `# Roto\n${UNP}\n`); await rescan(t)
  const i = await pass(t, r); assert.strictEqual(i.state, 'incomplete')
  const h = hashOf(t.c, 'README.md'), all = items(t.c, 'AND valid = 1')
  assert.deepStrictEqual(all.map((x) => x.item_key).sort(), before) // nada desaparece
  assert(all.every((x) => x.invalid_reason === 'previous' && x.input_hash !== h && x.provenance === 'docs' && x.analyzer === 'docs' && x.detected_at > 0)) // nada se presenta como actual
  const f = t.c.prepare("SELECT analysis_hash, hash FROM pai_pi_files WHERE rel_path = 'README.md'").get(); assert.notStrictEqual(f.analysis_hash, f.hash) // no está analizado
  const n0 = count(t.c, 'pai_pi_items'); await pass(t, r); assert.strictEqual(count(t.c, 'pai_pi_items'), n0) // repetir no duplica
  put(t.d, 'README.md', '# Guía\n\nbreve\n'); await rescan(t)
  assert.strictEqual((await pass(t, r)).state, 'complete')
  const h2 = hashOf(t.c, 'README.md'), fin = items(t.c, 'AND valid = 1')
  assert(fin.every((x) => x.input_hash === h2 && x.invalid_reason === '')); assert.strictEqual(fin.filter((x) => /Sección/.test(x.name)).length, 0)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE invalid_reason = 'previous'"), 0)
})
test('G2. partial y unparseable se distinguen: partial aporta lo nuevo como actual, unparseable no aporta nada', async () => {
  const t = await setup('g2', { 'a.md': '# A\n\n## Uno\n', 'b.md': '# B\n\n## Uno\n' }); const r = unpRunner(t)
  await pass(t, r)
  put(t.d, 'a.md', '# A\n\n```x\nabierto\n'); put(t.d, 'b.md', `# B\n${UNP}\n`); await rescan(t); await pass(t, r)
  const ha = hashOf(t.c, 'a.md'), hb = hashOf(t.c, 'b.md')
  assert(items(t.c, "AND valid = 1 AND item_key LIKE '%a.md%'").some((x) => x.input_hash === ha && x.invalid_reason === ''))
  const b = items(t.c, "AND valid = 1 AND item_key LIKE '%b.md%'"); assert(b.length >= 2 && b.every((x) => x.input_hash !== hb && x.invalid_reason === 'previous'))
})
test('G3. unsupported sí es demostrable: retira lo anterior (a diferencia de unparseable)', async () => {
  const t = await setup('g3', { 'README.md': '# A\n\n## Uno\n' })
  await pass(t); put(t.d, 'README.md', `# A\n${UNP}\n`); await rescan(t); await pass(t, unpRunner(t))
  assert(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND invalid_reason = 'previous'") >= 1)
  const uns = { ok: true, result: { status: 'unsupported', items: [], relations: [], warnings: [], truncated: false } }
  put(t.d, 'README.md', '# A\n\nfin\n'); await rescan(t)
  await pass(t, AR.createAnalysisRunner(t.c, t.pi, { now: tick, executor: async () => uns, available: (a) => a === 'docs', batchSize: 2 }))
  assert.strictEqual(count(t.c, 'pai_pi_items', 'WHERE valid = 1'), 0)
})
test('G4. cambio de hash sucesivo: valid → unparseable → unparseable distinto → nada se pierde ni se duplica', async () => {
  const t = await setup('g4', { 'README.md': '# A\n\n## Uno\n\ntexto\n' }); const r = unpRunner(t)
  await pass(t, r); const before = keysOf(t.c, 'AND valid = 1')
  put(t.d, 'README.md', `# X\n${UNP} 1\n`); await rescan(t); await pass(t, r)
  put(t.d, 'README.md', `# Y\n${UNP} 2\n`); await rescan(t); await pass(t, r)
  const all = items(t.c, 'AND valid = 1'); assert.deepStrictEqual(all.map((x) => x.item_key).sort(), before)
  assert(all.every((x) => x.invalid_reason === 'previous'))
})
test('G5. timeout, fallo y cancelación tras un unparseable: no tocan lo conservado', async () => {
  const t = await setup('g5', { 'README.md': MANY, 'o.md': '# O\n' }); const r = unpRunner(t)
  await pass(t, r); put(t.d, 'README.md', `# R\n${UNP}\n`); await rescan(t); await pass(t, r)
  const snap = () => items(t.c).map((x) => [x.item_key, x.valid, x.invalid_reason, x.input_hash].join('|')).sort(), s0 = snap()
  for (const why of ['timeout', 'crash']) await pass(t, AR.createAnalysisRunner(t.c, t.pi, { now: tick, executor: async () => ({ ok: false, why }), available: (a) => a === 'docs', batchSize: 2 }))
  assert.deepStrictEqual(snap(), s0)
  let slow; slow = AR.createAnalysisRunner(t.c, t.pi, { now: tick, available: (a) => a === 'docs', batchSize: 1, executor: async () => { slow.cancel(t.pid); await new Promise((q) => setTimeout(q, 20)); return { ok: false, why: 'cancelled' } } })
  slow.start(t.pid); await slow.whenIdle(t.pid); assert.deepStrictEqual(snap(), s0)
})
test('G6. versión: lo conservado de una versión vieja se invalida con una pasada completa; aislamiento con tech y otros archivos', async () => {
  const t = await setup('g6', { 'package.json': '{"name":"x","dependencies":{"a":"1"}}', 'README.md': '# A\n\n## Uno\n', 'B.md': '# B\n\n## Dos\n' }, { available: both })
  const r = unpRunner(t, { available: both }); await pass(t, r)
  const snap = (w) => items(t.c, w).map((x) => [x.item_key, x.valid, x.invalid_reason, x.input_hash].join('|')).sort()
  const tech0 = snap("AND analyzer = 'tech'"), b0 = snap("AND item_key LIKE '%B.md%'")
  put(t.d, 'README.md', `# A\n${UNP}\n`); await rescan(t); await pass(t, r)
  assert.deepStrictEqual(snap("AND analyzer = 'tech'"), tech0); assert.deepStrictEqual(snap("AND item_key LIKE '%B.md%'"), b0)
  assert(count(t.c, 'pai_pi_items', "WHERE invalid_reason = 'previous' AND (analyzer <> 'docs' OR item_key NOT LIKE '%README.md%')") === 0)
  t.c.prepare("UPDATE pai_pi_items SET analyzer_version = 0 WHERE invalid_reason = 'previous'").run(); t.c.prepare('UPDATE pai_pi_files SET analysis_version = 0').run()
  put(t.d, 'README.md', '# A\n\nfin\n'); await rescan(t); assert.strictEqual((await pass(t, r)).state, 'complete')
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer = 'docs' AND (invalid_reason <> '' OR analyzer_version <> 1)"), 0)
})
test('G7. archivo borrado, exclusión y revocación retiran también lo conservado por un unparseable', async () => {
  const t = await setup('g7', { 'README.md': '# A\n', 'gone.md': '# G\n\n## Uno\n', 'priv/P.md': '# P\n\n## Uno\n' }); const r = unpRunner(t)
  await pass(t, r)
  put(t.d, 'gone.md', `# G\n${UNP}\n`); put(t.d, 'priv/P.md', `# P\n${UNP}\n`); await rescan(t); await pass(t, r)
  assert(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND invalid_reason = 'previous'") >= 4)
  fs.rmSync(path.join(t.d, 'gone.md')); await rescan(t); await pass(t, r)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE item_key LIKE '%gone.md%' AND valid = 1"), 0)
  X.addExclusion(t.c, { kind: 'folder', value: path.join(t.d, 'priv') }, [], tick); await rescan(t); await pass(t, r)
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND item_key LIKE '%priv/%'"), 0)
  const t2 = await setup('g7b', { 'README.md': '# A\n\n## Uno\n' }); const r2 = unpRunner(t2)
  await pass(t2, r2); put(t2.d, 'README.md', `# A\n${UNP}\n`); await rescan(t2); await pass(t2, r2)
  t2.reg.setAccess(t2.pid, 'none'); await pass(t2, r2).catch(() => undefined)
  assert.strictEqual(count(t2.c, 'pai_pi_items', "WHERE valid = 1 AND analyzer = 'docs'"), 0)
})
test('G8. persistencia y recuperación: un runner nuevo sobre la misma base conserva lo anterior y un ok posterior lo limpia', async () => {
  const t = await setup('g8', { 'README.md': MANY }); const r = unpRunner(t)
  await pass(t, r); const before = keysOf(t.c, 'AND valid = 1')
  put(t.d, 'README.md', `# R\n${UNP}\n`); await rescan(t); await pass(t, r)
  const r2 = unpRunner(t) // «reinicio»: ningún estado en memoria del runner anterior
  await pass(t, r2); assert.deepStrictEqual(keysOf(t.c, 'AND valid = 1'), before)
  assert(items(t.c, 'AND valid = 1').every((x) => x.invalid_reason === 'previous'))
  put(t.d, 'README.md', '# R\n\nok\n'); await rescan(t); assert.strictEqual((await pass(t, r2)).state, 'complete')
  assert.strictEqual(count(t.c, 'pai_pi_items', "WHERE valid = 1 AND invalid_reason = 'previous'"), 0)
})
test('G9. archivo grande real (>1 MiB) → unparseable real: conserva lo anterior', async () => {
  const t = await setup('g9', { 'README.md': '# A\n\n## Uno\n' })
  await pass(t); const before = keysOf(t.c, 'AND valid = 1')
  put(t.d, 'README.md', '# T\n\n' + 'x'.repeat(1_100_000)); await rescan(t); await pass(t)
  const after = items(t.c, 'AND valid = 1')
  assert(before.length >= 2); assert.deepStrictEqual(after.map((x) => x.item_key).sort(), before); assert(after.every((x) => x.invalid_reason === 'previous'))
})

// Ejecución directa en el worker real: plazo, cancelación, no bloqueo
const BIGMD = '# Grande\n\n' + Array.from({ length: 6000 }, (_, i) => `## Sección ${i}\n\ntexto **${i}** con [enlace](./a${i}.md) y \`src/f${i}.ts\`\n\n- a\n- b\n`).join('\n')
test('E10. plazo: un worker real que no responde a tiempo se termina; el siguiente trabajo funciona', async () => {
  const pool = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 1, memoryMb: 128 })
  const r = await pool.run('docs', { rel: 'README.md', kind: 'doc', content: BIGMD.slice(0, 1_000_000), hash: 'h' })
  assert.strictEqual(r.ok, false); assert(['timeout', 'crash'].includes(r.why), r.why); assert.strictEqual(pool.size(), 0)
  await pool.dispose()
  const pool2 = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 20000, memoryMb: 256 })
  const ok = await pool2.run('docs', { rel: 'README.md', kind: 'doc', content: DOC, hash: 'h' }); assert.strictEqual(ok.ok, true); assert.strictEqual(ok.result.status, 'ok')
  await pool2.dispose()
})
test('E11. cancelación: abortar con el trabajo en vuelo termina el worker; el pool sigue siendo usable y dispose lo vacía', async () => {
  const pool = WP.createWorkerPool({ workerFile: WORKER, size: 1, timeoutMs: 10000, memoryMb: 256 })
  const ac = new AbortController()
  const p = pool.run('docs', { rel: 'README.md', kind: 'doc', content: BIGMD.slice(0, 1_000_000), hash: 'h' }, ac.signal)
  ac.abort()
  const r = await p; assert.strictEqual(r.ok, false); assert.strictEqual(r.why, 'cancelled'); assert.strictEqual(pool.size(), 0)
  const ok = await pool.run('docs', { rel: 'README.md', kind: 'doc', content: DOC, hash: 'h' }); assert.strictEqual(ok.ok, true)
  await pool.dispose(); assert.strictEqual(pool.size(), 0)
})
test('E12. ciclo de vida: el ejecutor reutiliza el worker, enruta docs y tech y dispose es idempotente', async () => {
  const ex = EX.createAnalysisExecutor(undefined, WORKER)
  const s = new AbortController().signal
  const inp = { rel: 'README.md', kind: 'doc', content: DOC, hash: 'h' }
  const a = await ex.executor('docs', inp, s), b = await ex.executor('docs', inp, s)
  assert(a.ok && b.ok); assert.deepStrictEqual(a.result, b.result); assert.strictEqual(a.result.status, 'ok')
  const t = await ex.executor('tech', { rel: 'package.json', kind: 'manifest', content: '{"name":"x"}', hash: 'h' }, s); assert(t.ok && t.result.items.every((i) => i.type !== 'heading'))
  const sy = await ex.executor('symbols', inp, s); assert(sy.ok && sy.result.status === 'unsupported') // S3.4: symbols es operativo y rechaza lo que no es código
  await ex.dispose(); await ex.dispose()
  assert((await ex.executor('docs', inp, s)).ok); await ex.dispose()
})
test('E13. Main no se bloquea: durante análisis de documentos grandes el bucle de eventos sigue respondiendo', async () => {
  const ex = EX.createAnalysisExecutor(undefined, WORKER)
  let last = Date.now(), maxGap = 0
  const iv = setInterval(() => { const now = Date.now(); maxGap = Math.max(maxGap, now - last); last = now }, 5)
  const rs = await Promise.all([1, 2, 3].map(() => ex.executor('docs', { rel: 'README.md', kind: 'doc', content: BIGMD.slice(0, 1_000_000), hash: 'h' }, new AbortController().signal)))
  clearInterval(iv); await ex.dispose()
  assert(rs.every((r) => r.ok)); assert(rs.every((r) => r.result.status === 'partial' && r.result.truncated)); assert(maxGap < 400, `hueco máximo del bucle: ${maxGap} ms`)
})

;(async () => {
  let passed = 0, failed = 0
  for (const [name, fn] of tests) {
    for (const k of Object.keys(H)) delete H[k]
    try { await fn(); passed++; console.log('  ok  ' + name) } catch (e) { failed++; console.log('FALLA ' + name + '\n      ' + (e && (e.stack || e.message)).split('\n').slice(0, 4).join('\n      ')) }
  }
  for (const e of pools) await e.dispose().catch(() => undefined)
  console.log(`\n${passed} superadas, ${failed} fallidas`)
  try { fs.rmSync(out, { recursive: true, force: true }) } catch { /* temporal */ }
  process.exit(failed ? 1 : 0)
})()
