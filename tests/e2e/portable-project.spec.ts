import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { goTo, launchApp, shot } from './app'

// Hito 16: proyecto completo POR LA INTERFAZ entre dos instalaciones con datos temporales. Solo se sustituyen los diálogos del sistema.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 255, 1])
const FILES: Record<string, string | Buffer> = {
  'package.json': JSON.stringify({ name: 'portable-demo', scripts: { test: 'node --test' } }),
  'README.md': '# Demo portable\n',
  'Demo.sln': 'Microsoft Visual Studio Solution File\r\n',
  'src/Api/Program.cs': 'var app = 1;\r\n',
  'src/web/main.ts': 'export function main(){ return 1 }\n',
  'assets/logo.png': PNG,
  '.env': 'API_KEY=no-debe-viajar-123456'
}

const RULE = 'Los importes se guardan siempre en centavos enteros'
// conocimiento confirmado en la base temporal, con la app cerrada
const SEED = `
const { registerHooks } = require('node:module')
registerHooks({ resolve(s, c, n) { try { return n(s, c) } catch (e) { if (s.startsWith('.')) return n(s + '.ts', c); throw e } } })
const { DatabaseSync } = require('node:sqlite')
const [dir, repo, rule] = process.argv.slice(2)
const { createPkStore } = require(repo + '/src/main/features/personal/context/project/store.ts')
const c = new DatabaseSync(dir + '/memoria.db')
const pid = c.prepare('SELECT id FROM pai_projects').get().id
const pk = createPkStore(c)
pk.confirmProject(pk.propose({ kind: 'project-convention', scope: 'project', text: rule, origin: 'user', confidence: 1, dedupe: rule }, pid, 'seed').id)
c.close()
`
// proveedor SIMULADO: guarda lo que recibiría el modelo
const FAKE = `
const fs = require('fs'), path = require('path')
const argv = process.argv.slice(3)
if (argv.includes('--help')) { process.stdout.write('  --restricted\\n', () => process.exit(0)); return }
require('readline').createInterface({ input: process.stdin }).once('line', (l) => {
  fs.appendFileSync(path.join(__dirname, 'capture.jsonl'), JSON.stringify({ argv, l, system: argv.includes('--append-system-prompt-file') ? fs.readFileSync(argv[argv.indexOf('--append-system-prompt-file') + 1], 'utf8') : '' }) + '\\n')
  const say = (o, then) => process.stdout.write(JSON.stringify(o) + '\\n', then)
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Entendido.' }] }, session_id: 's' }, () => say({ type: 'result', subtype: 'success', is_error: false, result: 'Entendido.', session_id: 's' }, () => process.exit(0)))
})
`
const caller = (page: Page) => <T = unknown,>(ch: string, ...args: unknown[]): Promise<T> => page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>
const stubDialogs = (app: ElectronApplication, o: { save?: string; open?: string[] }): Promise<void> =>
  app.evaluate(({ dialog }, a) => {
    const queue = [...(a.open ?? [])]
    const d = dialog as any
    d.showSaveDialog = async () => ({ canceled: false, filePath: a.save })
    d.showOpenDialog = async () => ({ canceled: false, filePaths: [queue.shift()] })
  }, o)
async function openPortability(page: Page) {
  await goTo(page, 'Asistente')
  await page.getByRole('button', { name: 'Portabilidad del conocimiento' }).click()
  return page.getByRole('dialog', { name: 'Portabilidad del conocimiento' })
}

test('proyecto completo: exportar en una instalación y reconstruirlo en otra', async () => {
  test.setTimeout(240_000)
  fs.mkdirSync(path.join(process.cwd(), 'test-results'), { recursive: true })
  process.env.GIT_CEILING_DIRECTORIES = path.join(process.cwd(), 'test-results')
  const base = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'h16-proj-'))
  const origin = path.join(base, 'portable-demo')
  for (const [rel, data] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(origin, rel)), { recursive: true })
    fs.writeFileSync(path.join(origin, rel), data)
  }
  const pkg = path.join(base, 'proyecto.zip')
  const target = path.join(base, 'destino')
  fs.mkdirSync(target)

  let a = await launchApp()
  try {
    // ── origen ──
    let call = caller(a.page)
    await call('settings:save', { personalAi: true })
    const p = await call<{ id: number }>('personal:project-add', { path: origin, name: 'portable-demo' })
    await call('personal:pi-register', p.id)
    await call('personal:pi-scan', p.id, false)
    await expect.poll(async () => (await call<{ scanning: boolean }[]>('personal:pi-repos'))[0].scanning, { timeout: 20000 }).toBe(false)
    await call('personal:pi-analyze', p.id)
    await expect.poll(async () => (await call<{ state: string }>('personal:pi-analyze-status', p.id)).state, { timeout: 30000 }).toBe('complete')
    const originData = a.dataDir
    await a.close(true)
    fs.writeFileSync(path.join(base, 'seed.js'), SEED)
    execFileSync('node', [path.join(base, 'seed.js'), originData, process.cwd().replace(/\\/g, '/'), RULE], { stdio: 'pipe' })
    a = await launchApp(originData)
    call = caller(a.page)
    await stubDialogs(a.app, { save: pkg })
    let dlg = await openPortability(a.page)
    await dlg.getByRole('button', { name: 'Revisar contenido' }).click()
    const cards = dlg.getByRole('list', { name: 'Contenido del paquete' })
    await expect(cards).toContainText('Archivos del proyecto')
    await expect(cards).toContainText('Parcial')
    await expect(cards).toContainText('1 hecho')
    await dlg.getByText(/Qué queda fuera/).click()
    await expect(dlg).toContainText('Tendrás que volver a configurarlos')
    await shot(a.page, 'h17-exportar')
    await dlg.getByRole('button', { name: 'Exportar proyecto', exact: true }).click()
    await expect(dlg).toContainText('Exportación completada')
    await expect(dlg.getByRole('button', { name: 'Abrir ubicación' })).toBeVisible()
    await shot(a.page, 'h17-exportada')
    await a.close()
    fs.rmSync(origin, { recursive: true, force: true }) // el destino no puede depender del origen

    // ── otra instalación ──
    process.env.SHUTOKI_KX_BASE = target
    a = await launchApp()
    call = caller(a.page)
    const fake = path.join(a.dataDir, 'fake-cli.js')
    fs.writeFileSync(fake, FAKE)
    await call('settings:save', { personalAi: true, claudeCmd: `node "${fake}" claude` })
    await stubDialogs(a.app, { open: [pkg] })
    dlg = await openPortability(a.page)
    await dlg.getByRole('tab', { name: 'Importar' }).click()
    await dlg.getByRole('button', { name: 'Importar proyecto…' }).click()
    await expect(dlg).toContainText('Proyecto completo')
    await expect(dlg).toContainText('6 nuevos')
    const dest = path.join(target, 'portable-demo')
    await expect(dlg.locator('.kx-dest b')).toHaveText(dest)
    expect(fs.readdirSync(target)).toEqual([])
    await dlg.getByLabel(/Confío en el origen/).check()
    await shot(a.page, 'h17-listo')
    // una sola acción
    await dlg.getByRole('button', { name: 'Reconstruir proyecto' }).click()
    const report = dlg.getByRole('region', { name: 'Informe de reconstrucción' })
    await expect(report).toContainText('6 originales verificados', { timeout: 30000 })
    await expect(report).toContainText('Reconstrucción completada')
    await expect(report).toContainText('1 confirmados')
    await shot(a.page, 'h17-informe')
    for (const [rel, data] of Object.entries(FILES))
      if (rel !== '.env') expect(fs.readFileSync(path.join(dest, rel)).equals(Buffer.from(data)), rel).toBe(true)
    expect(fs.existsSync(path.join(dest, '.env'))).toBe(false)
    expect(fs.existsSync(path.join(dest, '.git'))).toBe(false)
    const restored = (await call<{ projectId: number; path: string }[]>('personal:pi-repos'))[0]
    expect(restored.path.toLowerCase()).toBe(dest.toLowerCase())
    await expect.poll(async () => (await call<{ state: string }>('personal:pi-analyze-status', restored.projectId)).state, { timeout: 30000 }).toBe('complete')

    // ── repetir (como al soltar el archivo): mismo destino, sin duplicar proyecto ──
    const again = await call<{ status: string; inspection: { token: string } }>('personal:kx-open-path', pkg)
    expect(again.status).toBe('ready')
    const plan = await call<{ destination: string; files: { state: string }[] }>('personal:kx-restore-suggest', again.inspection.token)
    expect(plan.destination.toLowerCase()).toBe(dest.toLowerCase())
    expect(plan.files.every((f) => f.state === 'same')).toBe(true)
    await call('personal:kx-restore', again.inspection.token, { overwrite: [], adopt: true })
    expect((await call<unknown[]>('personal:projects')).length).toBe(1)
    await expect(call('personal:kx-open-path', path.join(dest, 'README.md'))).rejects.toThrow(/paquete de Nexu/)

    // ── abrir en el asistente y comprobar que usa el conocimiento recuperado ──
    await report.getByRole('button', { name: 'Abrir en el asistente' }).click()
    const box = a.page.getByLabel('Mensaje', { exact: true })
    await expect(box).toHaveValue(/Acabo de reconstruir el proyecto/)
    await box.fill('¿qué decidimos sobre cómo se guardan los importes?')
    await a.page.getByRole('button', { name: 'Enviar' }).click()
    await expect(a.page.locator('.asst-msg.assistant:not(.live)')).toBeVisible({ timeout: 20000 })
    expect(fs.readFileSync(path.join(a.dataDir, 'capture.jsonl'), 'utf8')).toMatch(/\[U\][^\\]*Los importes se guardan siempre en centavos enteros/)
    await shot(a.page, 'h17-asistente')
  } finally {
    await a.close()
    fs.rmSync(base, { recursive: true, force: true })
  }
})
