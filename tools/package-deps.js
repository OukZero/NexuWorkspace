// Qué dependencias tienen que viajar en el instalador. Las de la interfaz ya van compiladas en out/renderer:
// solo hace falta copiar lo que el proceso principal importa en ejecución (y lo que eso necesita).
//   node tools/package-deps.js          comprueba que package.json está al día
//   node tools/package-deps.js --write  regenera las exclusiones de build.files
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
/** Declaradas por una librería pero no usadas en esta plataforma: transformers en Node usa onnxruntime-node, no el de navegador. */
const NOT_USED = ['onnxruntime-web']
/** Binarios de otras plataformas (el instalador es solo Windows x64). */
const FOREIGN = ['!**/node_modules/onnxruntime-node/bin/napi-v*/{darwin,linux}/**', '!**/node_modules/onnxruntime-node/bin/napi-v*/win32/arm64/**', '!**/node_modules/node-pty/prebuilds/{darwin-*,win32-arm64}/**']
const ALWAYS = ['out/**/*', '!out/preview/**', 'resources/**/*', 'package.json']

const sources = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.ts$/.test(e.name) ? [`${dir}/${e.name}`] : []))

/** Paquetes que el código de main/preload carga en ejecución (los `import type` desaparecen al compilar). */
function externals() {
  const found = new Set()
  for (const f of ['src/main', 'src/preload', 'src/shared'].flatMap(sources)) {
    const text = fs.readFileSync(path.join(root, f), 'utf8').replace(/^\s*import type [\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '').replace(/typeof import\([^)]*\)/g, '')
    for (const m of text.matchAll(/(?:^\s*import\s(?!type\s)[^'"]*?from\s*|^\s*import\s*|\brequire\(\s*|\bimport\(\s*)['"]([^'".][^'"]*)['"]/gm)) {
      const name = m[1].startsWith('@') ? m[1].split('/').slice(0, 2).join('/') : m[1].split('/')[0]
      if (fs.existsSync(path.join(root, 'node_modules', name, 'package.json')) && name !== 'electron') found.add(name)
    }
  }
  return [...found].sort()
}

const resolveDir = (name, from) => {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', name)
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate
    if (dir === root || dir === path.dirname(dir)) return null
  }
}

function walk(names, skip) {
  const seen = new Map()
  const visit = (name, from) => {
    if (skip.includes(name)) return
    const dir = resolveDir(name, from)
    if (!dir || seen.has(dir)) return
    seen.set(dir, name)
    const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    for (const dep of Object.keys({ ...p.dependencies, ...p.optionalDependencies, ...p.peerDependencies })) visit(dep, dir)
  }
  for (const n of names) visit(n, root)
  return new Set(seen.values())
}

function plan() {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const needed = walk(externals(), NOT_USED)
  const all = walk(Object.keys(pkg.dependencies), [])
  const excluded = [...all].filter((n) => !needed.has(n)).sort()
  return { needed: [...needed].sort(), excluded, files: [...ALWAYS, `!**/node_modules/{${excluded.join(',')}}/**`, ...FOREIGN] }
}

module.exports = { externals, plan }

if (require.main === module) {
  const file = path.join(root, 'package.json')
  const raw = fs.readFileSync(file, 'utf8')
  const pkg = JSON.parse(raw)
  const { needed, excluded, files } = plan()
  const same = JSON.stringify(pkg.build.files) === JSON.stringify(files)
  console.log(`principal importa: ${externals().join(', ')}\nviajan ${needed.length} paquetes, se excluyen ${excluded.length}`)
  if (process.argv.includes('--write')) {
    pkg.build.files = files
    const text = JSON.stringify(pkg, null, 2) + '\n'
    fs.writeFileSync(file, raw.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text)
  } else if (!same) {
    console.error('✖ build.files está desactualizado: node tools/package-deps.js --write')
    process.exit(1)
  }
}
