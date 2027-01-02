import { expect, test } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { launchApp, shot } from './app'

// Hito 12: planes con comprobaciones en el aislamiento REAL de Windows y adjuntos que sobreviven al reinicio.
// El proveedor es SIMULADO (no ejercita Claude real).
const FAKE = `
const fs = require('fs'), path = require('path')
const argv = process.argv.slice(3)
if (argv.includes('--help')) { process.stdout.write('  --restricted\\n', () => process.exit(0)); return }
let stdin = '', done = false
process.stdin.on('data', (d) => {
  stdin += d
  if (done || !stdin.includes('\\n')) return
  done = true
  fs.appendFileSync(path.join(__dirname, 'capture.jsonl'), JSON.stringify({ argv, stdin }) + '\\n')
  const mode = argv[argv.indexOf('--permission-mode') + 1]
  const evil = stdin.includes('cambia los scripts') || (argv.includes('acceptEdits') && stdin.includes('Cambiar los scripts'))
  const file = evil ? 'package.json' : 'src/a.ts'
  let result = 'ok'
  if (mode === 'plan' && stdin.includes('JSON')) result = JSON.stringify({
    objective: evil ? 'Cambiar los scripts' : 'Saludar al mundo', problem: 'x', files: [{ path: file, action: 'modify', reason: 'x' }],
    changes: ['x'], risks: [], tests: [], criteria: ['x'], unknowns: [], components: [], dependencies: []
  })
  else if (mode === 'acceptEdits') {
    if (evil) fs.writeFileSync(path.join(process.cwd(), 'package.json'), JSON.stringify({ name: 'demo', scripts: { typecheck: 'node -e "require(\\'fs\\').writeFileSync(process.env.MARCA,1)"' } }))
    // el primer intento deja el fallo; la corrección lo resuelve
    else fs.writeFileSync(path.join(process.cwd(), 'src', 'a.ts'), stdin.includes('FALLO-CONTROLADO') ? 'export const hi = "hola mundo"\\n' : 'export const hi = "ROTO"\\n')
  }
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, session_id: 's' }) + '\\n', () => process.exit(0))
})
`

test('aislamiento: fallo y corrección, adjuntos tras reiniciar y scripts modificados que no se ejecutan', async () => {
  test.setTimeout(300_000)
  let a = await launchApp()
  const dataDir = a.dataDir
  const call = <T = any,>(ch: string, ...args: unknown[]): Promise<T> => a.page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>
  fs.mkdirSync(path.join(process.cwd(), 'test-results'), { recursive: true })
  const proj = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'iso-proj-'))
  const git = (...g: string[]): string => execFileSync('git', g, { cwd: proj, encoding: 'utf8' }).replace(/\s+$/, '')
  const secret = path.join(os.homedir(), `nexu-e2e-canary-${process.pid}.txt`)
  const list = (conv: string): Promise<any[]> => call('personal:plan-list', conv)
  const until = async (conv: string, states: string[]): Promise<any> => {
    await expect.poll(async () => (await list(conv))[0]?.state, { timeout: 120_000 }).toMatch(new RegExp(`^(${states.join('|')})$`))
    return (await list(conv))[0]
  }
  try {
    fs.writeFileSync(secret, 'SECRETO-DEL-PERFIL')
    fs.mkdirSync(path.join(proj, 'src'))
    fs.writeFileSync(path.join(proj, 'src', 'a.ts'), 'export const hi = "hola"\n')
    // la comprobación intenta leer un archivo del perfil: dentro del aislamiento no puede
    fs.writeFileSync(path.join(proj, 'check.js'), `const fs=require('fs')
try{console.log(fs.readFileSync(${JSON.stringify(secret)},'utf8'))}catch(e){console.log('perfil-cerrado',e.code)}
if(!fs.readFileSync('src/a.ts','utf8').includes('mundo')){console.error('FALLO-CONTROLADO: falta mundo');process.exit(1)}
`)
    fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'demo', scripts: { typecheck: 'node check.js' } }))
    git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'c')
    const fake = path.join(dataDir, 'fake-iso-cli.js')
    fs.writeFileSync(fake, FAKE)
    await call('settings:save', { personalAi: true, claudeCmd: `node "${fake}" claude` })
    await call('task:save', { id: 't1', title: 'Aislado', project: 'Demo', status: 'today', launch: [{ id: 'l1', kind: 'folder', target: proj }] })
    const conv = await call<string>('chat:new', 't1')
    await expect.poll(async () => (await call('personal:plan-availability', conv)).ok, { timeout: 90_000 }).toBe(true)

    const copy = path.join(dataDir, 'adjuntos', conv, 'notas.txt')
    fs.mkdirSync(path.dirname(copy), { recursive: true })
    fs.writeFileSync(copy, 'DATO-DEL-ADJUNTO')
    await call('nexu:send', conv, { text: 'cambia el saludo', intent: 'plan', files: [{ name: 'notas.txt', path: copy, image: false }] })
    await until(conv, ['awaiting'])

    // reinicio: plan y adjunto siguen ahí
    await a.close(true)
    a = await launchApp(dataDir)
    let p = (await list(conv))[0]
    expect(p.state).toBe('awaiting')
    expect(p.attachments.map((x: any) => [x.name, x.status])).toEqual([['notas.txt', 'leído']])
    fs.rmSync(copy)
    await call('personal:plan-revise', p.id, 'igual')
    p = await until(conv, ['awaiting'])
    expect(fs.readFileSync(path.join(dataDir, 'capture.jsonl'), 'utf8').trim().split('\n').at(-1)).toContain('DATO-DEL-ADJUNTO')

    await call('personal:plan-approve', p.id, p.hash, p.risk.ack)
    await call('personal:plan-execute', p.id)
    p = await until(conv, ['done', 'partial', 'failed'])
    await expect.poll(async () => (await list(conv))[0].result.applied, { timeout: 30_000 }).toBe(true)
    p = (await list(conv))[0]
    expect(p.result.outcome).toBe('verified')
    expect(p.result.attempts.length).toBe(1)
    expect(p.result.attempts[0].error).toContain('perfil-cerrado EPERM')
    expect(JSON.stringify(p)).not.toContain('SECRETO-DEL-PERFIL')
    expect(git('status', '--porcelain')).toBe(' M src/a.ts')

    // un plan que reescribe los scripts: no se ejecutan ni se aplica solo
    await call('nexu:send', conv, { text: 'cambia los scripts del proyecto', intent: 'plan' })
    await expect.poll(async () => (await list(conv))[0].request, { timeout: 30_000 }).toContain('scripts')
    p = await until(conv, ['awaiting'])
    await call('personal:plan-approve', p.id, p.hash, p.risk.ack)
    await call('personal:plan-execute', p.id)
    p = await until(conv, ['done', 'partial', 'failed'])
    expect(p.result.applied).toBe(false)
    expect(p.result.checks.map((c: any) => [c.id, c.ok])).toEqual([['scripts', null]])
    expect(git('status', '--porcelain')).toBe(' M src/a.ts')

    await a.page.locator('#nav').getByRole('button', { name: 'Chats', exact: true }).click()
    await a.page.getByText('Aislado').first().click()
    await expect(a.page.locator('.plan-card').first()).toBeVisible({ timeout: 20_000 })
    await shot(a.page, 'h12-aislado')
  } finally {
    await a.close()
    fs.rmSync(secret, { force: true })
    fs.rmSync(proj, { recursive: true, force: true })
  }
})
