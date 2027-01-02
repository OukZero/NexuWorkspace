import { expect, test } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { launchApp } from './app'

// Hito 14: al cerrar la app no puede quedar vivo ningún proceso que ella lanzó.
// El proveedor es SIMULADO: se queda colgado a propósito para que el cierre ocurra «en mitad del trabajo».
const FAKE = `
const fs = require('fs'), path = require('path'), { spawn } = require('child_process')
const argv = process.argv.slice(3)
if (argv.includes('--help')) { process.stdout.write('  --restricted\\n', () => process.exit(0)); return }
const hang = (label) => {
  // un nieto, como las herramientas que lanza un CLI real
  const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  fs.appendFileSync(path.join(__dirname, 'running.txt'), label + ' ' + process.pid + ' ' + g.pid + '\\n')
  setInterval(() => {}, 1000)
}
let stdin = '', done = false
process.stdin.on('data', (d) => {
  stdin += d
  if (done || !stdin.includes('\\n')) return
  done = true
  const mode = argv[argv.indexOf('--permission-mode') + 1]
  if (stdin.includes('CUELGA-TURNO')) return hang('turno')
  if (mode === 'acceptEdits') {
    if (stdin.includes('CUELGA-PLAN')) return hang('plan')
    fs.writeFileSync(path.join(process.cwd(), 'src', 'a.ts'), 'export const hi = 2\\n')
  }
  const result = mode === 'plan' && stdin.includes('JSON') ? JSON.stringify({
    objective: stdin.includes('CUELGA-PLAN') ? 'CUELGA-PLAN' : 'x', problem: 'x', files: [{ path: 'src/a.ts', action: 'modify', reason: 'x' }],
    changes: ['x'], risks: [], tests: [], criteria: ['x'], unknowns: [], components: [], dependencies: []
  }) : 'ok'
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, session_id: 's' }) + '\\n', () => process.exit(0))
})
`

interface Proc {
  ProcessId: number
  ParentProcessId: number
  Name: string
  CommandLine: string | null
}
const processes = (): Proc[] =>
  JSON.parse(
    execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'], {
      encoding: 'utf8',
      maxBuffer: 1 << 25
    })
  )

/** Todo lo que cuelga de `root` (sin contar los procesos internos de Electron, que mueren con él). */
function descendants(root: number): Proc[] {
  const all = processes()
  const out: Proc[] = []
  const walk = (pid: number): void => {
    for (const p of all.filter((x) => x.ParentProcessId === pid && !out.includes(x))) {
      out.push(p)
      walk(p.ProcessId)
    }
  }
  walk(root)
  return out.filter((p) => !/^(electron|conhost|OpenConsole)\.exe$|^Nexu Workspace\.exe$/i.test(p.Name))
}

/** Entornos aislados que dejó la app con ese PID. */
const sandboxes = (pid: number): string[] =>
  fs.readdirSync(os.tmpdir()).filter((n) => {
    if (!n.startsWith('nexu-check-')) return false
    try {
      return JSON.parse(fs.readFileSync(path.join(os.tmpdir(), n, 'owner.json'), 'utf8')).pid === pid
    } catch {
      return false
    }
  })

const containers = (): number => fs.readdirSync(path.join(process.env.LOCALAPPDATA as string, 'Packages')).filter((n) => n.startsWith('nexu.check.')).length

type App = Awaited<ReturnType<typeof launchApp>>
const call = <T = any,>(a: App, ch: string, ...args: unknown[]): Promise<T> =>
  a.page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>

async function setup(): Promise<{ a: App; proj: string; running: () => string[] }> {
  const a = await launchApp()
  fs.mkdirSync(path.join(process.cwd(), 'test-results'), { recursive: true })
  const proj = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'life-proj-'))
  const git = (...g: string[]): void => void execFileSync('git', g, { cwd: proj })
  fs.mkdirSync(path.join(proj, 'src'))
  fs.writeFileSync(path.join(proj, 'src', 'a.ts'), 'export const hi = 1\n')
  // la comprobación se cuelga solo dentro del plan (cuando el cambio ya está aplicado)
  fs.writeFileSync(path.join(proj, 'check.js'), "if (require('fs').readFileSync('src/a.ts','utf8').includes('2')) setInterval(() => {}, 1000)\n")
  fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'demo', scripts: { typecheck: 'node check.js' } }))
  git('init', '-q')
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'c')
  const fake = path.join(a.dataDir, 'fake-cli.js')
  fs.writeFileSync(fake, FAKE)
  await call(a, 'settings:save', { personalAi: true, claudeCmd: `node "${fake}" claude` })
  await call(a, 'task:save', { id: 't1', title: 'Ciclo', project: 'Demo', status: 'today', launch: [{ id: 'l1', kind: 'folder', target: proj }] })
  const log = path.join(a.dataDir, 'running.txt')
  return { a, proj, running: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []) }
}

async function closeAndCheck(a: App, proj: string, minimum: number): Promise<void> {
  const root = a.app.process().pid as number
  const before = descendants(root)
  // si no hay nada vivo antes de cerrar, la prueba no demuestra nada
  expect(before.length).toBeGreaterThanOrEqual(minimum)
  // «Salir» de verdad (el mismo camino que la bandeja); no se usa app.close(), que espera a las tuberías de los huérfanos
  const exited = new Promise((r) => a.app.process().once('exit', r))
  await call(a, 'app:quit').catch(() => undefined)
  await Promise.race([exited, new Promise((_, no) => setTimeout(() => no(new Error('La app no terminó en 20 s')), 20_000))])
  await new Promise((r) => setTimeout(r, 2500))
  const alive = new Set(processes().map((p) => p.ProcessId))
  const orphans = before.filter((p) => alive.has(p.ProcessId))
  // solo se limpian procesos de esta prueba (descendientes de la app que acaba de abrir)
  for (const p of orphans) {
    try {
      process.kill(p.ProcessId)
    } catch {
      /* ya terminó */
    }
  }
  fs.rmSync(proj, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  expect(orphans.map((p) => `${p.Name}:${p.ProcessId}`)).toEqual([])
}

test('cerrar durante una conversación del asistente, un chat de tarea y una terminal', async () => {
  test.setTimeout(180_000)
  const { a, proj, running } = await setup()
  const conv = await call(a, 'personal:conv-create', {})
  await call(a, 'personal:conv-send', conv.id, 'CUELGA-TURNO')
  const chat = await call<string>(a, 'chat:new', 't1')
  await call(a, 'chat:send', chat, 'CUELGA-TURNO')
  await call(a, 'pty:create', 't1', 80, 24)
  await expect.poll(() => running().length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2)
  await closeAndCheck(a, proj, 4)

  // después de cerrar así, la app vuelve a arrancar con sus datos
  const b = await launchApp(a.dataDir)
  expect((await call<unknown[]>(b, 'personal:conv-running')).length).toBe(0)
  await b.close()
})

for (const [name, request] of [
  ['la ejecución de un plan', 'CUELGA-PLAN cambia el valor'],
  ['una comprobación aislada', 'cambia el valor']
] as const) {
  test(`cerrar durante ${name}`, async () => {
    test.setTimeout(240_000)
    const containersBefore = containers()
    const { a, proj, running } = await setup()
    const conv = await call<string>(a, 'chat:new', 't1')
    await expect.poll(async () => (await call(a, 'personal:plan-availability', conv)).ok, { timeout: 90_000 }).toBe(true)
    await call(a, 'nexu:send', conv, { text: request, intent: 'plan', files: [] })
    const plan = async (): Promise<any> => (await call<any[]>(a, 'personal:plan-list', conv))[0]
    await expect.poll(async () => (await plan())?.state, { timeout: 90_000 }).toBe('awaiting')
    const p = await plan()
    await call(a, 'personal:plan-approve', p.id, p.hash, p.risk.ack)
    await call(a, 'personal:plan-execute', p.id)
    const root = a.app.process().pid as number
    if (request.startsWith('CUELGA')) await expect.poll(() => running().length, { timeout: 90_000 }).toBeGreaterThanOrEqual(1)
    // el aislamiento lanza PowerShell y, dentro del contenedor, node con el script del proyecto
    else
      await expect
        // (no vale «cualquier node»: el CLI simulado y el sondeo del aislamiento también lo son)
        .poll(() => descendants(root).some((x) => /^node\.exe$/i.test(x.Name) && /check\.js/.test(x.CommandLine ?? '')), { timeout: 120_000, intervals: [1500] })
        .toBe(true)
    await closeAndCheck(a, proj, 2)
    if (request.startsWith('CUELGA')) return

    // el cierre cortó la comprobación: el siguiente arranque borra la copia del proyecto y el contenedor
    const b = await launchApp(a.dataDir)
    await expect.poll(() => [sandboxes(root).length, containers()], { timeout: 60_000, intervals: [2000] }).toEqual([0, containersBefore])
    await b.close()
  })
}
