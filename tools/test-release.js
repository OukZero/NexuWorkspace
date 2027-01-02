// Hito 14: reglas de publicación (tags, integridad de artefactos y forma de los workflows).
const { test } = require('node:test')
const assert = require('node:assert')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { checkTag, checkArtifacts, forbidden } = require('./release-check')

const read = (f) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n')

test('solo vale un tag vX.Y.Z que coincida con package.json y sea posterior a lo publicado', () => {
  assert.deepStrictEqual(checkTag('v1.0.53', '1.0.53', 'v1.0.52'), [])
  for (const [tag, version, latest] of [['1.0.53', '1.0.53'], ['v1.0.53-beta', '1.0.53'], ['release-1', '1.0.53'], ['v1.0.54', '1.0.53'], ['v1.0.52', '1.0.52', 'v1.0.52'], ['v1.0.9', '1.0.9', 'v1.0.10']])
    assert.ok(checkTag(tag, version, latest).length, `${tag} debería rechazarse`)
})

test('los artefactos deben cuadrar con latest.yml', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexu-rel-'))
  const name = 'Nexu-Workspace-Setup-9.9.9.exe'
  assert.ok(checkArtifacts(dir, '9.9.9').length)
  const data = Buffer.from('instalador de mentira')
  fs.writeFileSync(path.join(dir, name), data)
  fs.writeFileSync(path.join(dir, `${name}.blockmap`), 'x')
  fs.writeFileSync(path.join(dir, 'latest.yml'), `version: 9.9.9\nfiles:\n  - url: ${name}\n    size: ${data.length}\npath: ${name}\nsha512: ${crypto.createHash('sha512').update(data).digest('base64')}\n`)
  const ok = checkArtifacts(dir, '9.9.9')
  assert.ok(ok.every((e) => e.includes('resources/')), ok.join(' '))
  fs.appendFileSync(path.join(dir, name), '!') // alterado después de firmar el manifiesto
  assert.ok(checkArtifacts(dir, '9.9.9').some((e) => e.includes('sha512')))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('no viajan fuentes, vistas previas, secretos ni bases de datos', () => {
  const bad = ['/out/preview/a.png', '/tests/x.js', '/resources/.env', '/resources/cert.pfx', '/resources/memoria.db']
  assert.deepStrictEqual(forbidden([...bad, '/out/main/index.js', '/node_modules/x/tools/y.js']), bad)
})

test('publicar exige un tag y las mismas verificaciones que main', () => {
  const release = read('.github/workflows/release.yml')
  const on = release.slice(release.indexOf('\non:'), release.indexOf('\npermissions:'))
  assert.match(on, /tags:/)
  assert.doesNotMatch(on, /branches|workflow_dispatch|pull_request/)
  assert.match(release, /uses: \.\/\.github\/workflows\/ci\.yml/)
  assert.match(release, /needs: verificar/)
  assert.match(release, /--draft/)
  const ci = read('.github/workflows/ci.yml')
  assert.doesNotMatch(ci, /gh release|--publish always|contents: write/)
  for (const step of ['npm run typecheck', 'node tools/run-tests.js', 'electron-vite build', 'playwright test']) assert.match(ci, new RegExp(step.replace('.', '\\.')))
})
