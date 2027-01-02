// Comprobaciones de una publicación (las usa .github/workflows/release.yml; también valen en local).
//   node tools/release-check.js tag v1.0.53 [ultimaPublicada]
//   node tools/release-check.js artifacts [release]
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
/** Margen sobre el instalador actual: avisa de que algo grande se coló en el paquete. */
const MAX_INSTALLER_MB = 260
/** Nada de esto puede viajar dentro de la app. */
const FORBIDDEN = [/^\/out\/preview\//, /^\/(tests|tools|docs|src|supabase|test-results)\//, /(^|\/)\.env(\.|$)/, /\.(pfx|p12|pem|key)$/i, /(^|\/)(shutoki|memoria)\.db$/]

const parse = (v) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v ?? '')
  return m ? m.slice(1).map(Number) : null
}
const newer = (a, b) => {
  const [x, y] = [parse(a), parse(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

function checkTag(tag, version, latest) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) return [`El tag «${tag}» no tiene la forma vX.Y.Z.`]
  const errors = []
  if (tag !== `v${version}`) errors.push(`El tag ${tag} no coincide con la versión ${version} de package.json.`)
  if (latest && parse(latest) && !newer(tag, latest)) errors.push(`${tag} no es posterior a la última publicada (${latest}).`)
  return errors
}

const forbidden = (files) => files.map((f) => f.replace(/\\/g, '/')).filter((f) => FORBIDDEN.some((re) => re.test(f)) && !f.startsWith('/node_modules/'))

function checkArtifacts(dir, version) {
  const errors = []
  const name = `Nexu-Workspace-Setup-${version}.exe`
  const exe = path.join(dir, name)
  for (const f of [name, `${name}.blockmap`, 'latest.yml']) if (!fs.existsSync(path.join(dir, f))) errors.push(`Falta ${f}.`)
  if (errors.length) return errors
  const yml = fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8')
  const data = fs.readFileSync(exe)
  const field = (re) => re.exec(yml)?.[1]?.trim()
  if (field(/^version:\s*(.+)$/m) !== version) errors.push('latest.yml anuncia otra versión.')
  if (field(/^path:\s*(.+)$/m) !== name) errors.push('latest.yml apunta a otro archivo.')
  if (field(/^sha512:\s*(.+)$/m) !== crypto.createHash('sha512').update(data).digest('base64')) errors.push('El sha512 de latest.yml no es el del instalador.')
  if (Number(field(/size:\s*(\d+)/)) !== data.length) errors.push('El tamaño de latest.yml no es el del instalador.')
  if (data.length > MAX_INSTALLER_MB * 1e6) errors.push(`El instalador pesa ${(data.length / 1e6).toFixed(0)} MB (máximo ${MAX_INSTALLER_MB}).`)

  const res = path.join(dir, 'win-unpacked', 'resources')
  for (const f of ['app.asar', 'sandbox/appcontainer.ps1', 'sandbox/guard.cjs', 'whisper']) if (!fs.existsSync(path.join(res, f))) errors.push(`Falta resources/${f} en la app empaquetada.`)
  if (fs.existsSync(path.join(res, 'app.asar'))) {
    const files = require('@electron/asar').listPackage(path.join(res, 'app.asar'), { isPack: false })
    const bad = forbidden(files)
    if (bad.length) errors.push(`El paquete incluye ${bad.length} archivos que no debe: ${bad.slice(0, 5).join(', ')}`)
    for (const need of ['/out/main/index.js', '/out/main/analysis-worker.js', '/resources/auth.config.json'])
      if (!files.some((f) => f.replace(/\\/g, '/') === need)) errors.push(`Falta ${need} dentro de app.asar.`)
  }
  return errors
}

module.exports = { checkTag, checkArtifacts, forbidden }

if (require.main === module) {
  const [cmd, a, b] = process.argv.slice(2)
  const { version } = require(path.join(root, 'package.json'))
  const errors = cmd === 'tag' ? checkTag(a, version, b) : cmd === 'artifacts' ? checkArtifacts(path.resolve(a ?? path.join(root, 'release')), version) : ['Uso: release-check.js tag|artifacts']
  for (const e of errors) console.error('✖', e)
  if (!errors.length) console.log('✔ correcto')
  process.exit(errors.length ? 1 : 0)
}
