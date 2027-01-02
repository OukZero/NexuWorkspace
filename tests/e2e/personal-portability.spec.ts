import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { goTo, launchApp } from './app'

// Hito 6: portabilidad del conocimiento POR LA INTERFAZ, entre dos instalaciones con datos temporales. Los diálogos del sistema se
// sustituyen en main y el proveedor de correo es simulado: no se envía nada ni se sale a la red.
const shots = path.join(process.cwd(), 'test-results', 'h6')
const RULE = 'formatMoney vive en src/format.ts y redondea a dos decimales'

// siembra conocimiento confirmado en la base temporal con la app cerrada (no hay canal para crearlo sin conversar)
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

type Call = <T = unknown>(ch: string, ...args: unknown[]) => Promise<T>
const caller = (page: Page): Call => <T,>(ch: string, ...args: unknown[]) => page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>

async function prepare(page: Page, proj: string): Promise<void> {
  const call = caller(page)
  await call('settings:save', { personalAi: true, outlookClientId: 'app-de-prueba' })
  const p = await call<{ id: number }>('personal:project-add', { path: proj, name: 'Demo' })
  await call('personal:pi-register', p.id)
  await call('personal:pi-scan', p.id, false)
  await expect.poll(async () => (await call<{ scanning: boolean }[]>('personal:pi-repos'))[0].scanning, { timeout: 20000 }).toBe(false)
  await call('personal:pi-analyze', p.id)
  await expect.poll(async () => (await call<{ running: boolean; state: string }>('personal:pi-analyze-status', p.id)).state, { timeout: 20000 }).toBe('complete')
}

async function openPortability(page: Page): Promise<void> {
  await goTo(page, 'Asistente')
  await page.getByRole('button', { name: 'Portabilidad del conocimiento' }).click()
  await expect(page.getByRole('dialog', { name: 'Portabilidad del conocimiento' })).toBeVisible()
}

const stubDialogs = (app: ElectronApplication, o: { save?: string; open?: string; confirm?: number }): Promise<void> =>
  app.evaluate(({ dialog }, a) => {
    const d = dialog as any
    d.showSaveDialog = async () => (a.save ? { canceled: false, filePath: a.save } : { canceled: true })
    d.showOpenDialog = async () => (a.open ? { canceled: false, filePaths: [a.open] } : { canceled: true, filePaths: [] })
    d.showMessageBox = async (...args: any[]) => {
      ;(globalThis as any).__confirm = args[args.length - 1]
      return { response: a.confirm ?? 0 }
    }
  }, o)

test('portabilidad: exportar, correo opcional, importar en otra instalación, comparar, adoptar y revertir', async () => {
  test.setTimeout(240_000)
  fs.mkdirSync(shots, { recursive: true })
  const base = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'h6-proj-'))
  const make = (name: string, files: Record<string, string>): string => {
    const dir = path.join(base, name)
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      fs.writeFileSync(path.join(dir, rel), text)
    }
    return dir
  }
  const pkg = JSON.stringify({ name: 'demo-app', dependencies: { react: '^19.0.0' } })
  const v1 = make('v1', { 'package.json': pkg, 'src/format.ts': 'export function formatMoney(){ return 1 }\n' })
  const v2 = make('v2', { 'package.json': pkg, 'src/money/format.ts': 'export function formatMoney(){ return 1 }\n', 'src/extra.ts': 'export function extraThing(){ return 2 }\n' })
  const out = path.join(base, 'paquete.nxkx')

  // ── instalación de origen ──
  let a = await launchApp()
  try {
    await prepare(a.page, v1)
    const dataDir = a.dataDir
    await a.close(true)
    const seed = path.join(base, 'seed.js')
    fs.writeFileSync(seed, SEED)
    execFileSync('node', [seed, dataDir, process.cwd().replace(/\\/g, '/'), RULE], { stdio: 'pipe' })
    a = await launchApp(dataDir)
    const { page, app } = a
    await openPortability(page)
    const dlg = page.getByRole('dialog', { name: 'Portabilidad del conocimiento' })
    await dlg.getByText('Opciones: qué exportar').click()
    await dlg.getByLabel(/Continuidad completa/).check()
    await dlg.getByRole('button', { name: 'Revisar contenido' }).click()
    await dlg.getByText('Ver los documentos del paquete').click()
    await dlg.getByRole('button', { name: 'knowledge/confirmed-facts.json' }).click()
    await expect(dlg.locator('.asst-kx-view')).toContainText('formatMoney')
    await page.screenshot({ path: path.join(shots, '1-revision.png') })

    // cancelar el diálogo de guardado no escribe nada
    await stubDialogs(app, {})
    await dlg.getByRole('button', { name: 'Exportar proyecto', exact: true }).click()
    await expect(dlg).toContainText('Guardado cancelado')
    expect(fs.existsSync(out)).toBe(false)

    // sin correo conectado: se explica y se puede seguir
    await dlg.getByText('Enviar por correo (opcional)').click()
    await expect(dlg.getByRole('button', { name: 'Conectar Outlook' })).toBeVisible()

    // guardar cifrado
    await dlg.getByLabel('Cifrar con contraseña').check()
    await dlg.getByLabel('Contraseña', { exact: true }).fill('clave-larga-1234')
    await expect(dlg.getByRole('button', { name: 'Exportar proyecto', exact: true })).toBeDisabled()
    await dlg.getByLabel('Repite la contraseña').fill('clave-larga-1234')
    await stubDialogs(app, { save: out })
    await dlg.getByRole('button', { name: 'Exportar proyecto', exact: true }).click()
    await expect(dlg).toContainText('cifrado)')
    expect(fs.readFileSync(out).subarray(0, 8).toString()).toBe('NXKXENC1')

    // ── correo con cuenta configurada (proveedor simulado en main) ──
    await app.evaluate(async ({ safeStorage, app: electronApp }) => {
      const fsm = (process as any).getBuiltinModule('fs')
      const file = (process as any).getBuiltinModule('path').join(electronApp.getPath('userData'), 'kx-mail.bin')
      fsm.writeFileSync(file, await (safeStorage as any).encryptStringAsync(JSON.stringify({ refresh: 'r', clientId: 'app-de-prueba', tenant: 'common', account: 'yo@ejemplo.test' })))
      ;(globalThis as any).__mail = []
      globalThis.fetch = (async (url: any, o: any) => {
        ;(globalThis as any).__mail.push({ url: String(url), body: String(o?.body ?? '') })
        return { ok: true, status: 202, json: async () => ({ access_token: 'a' }) }
      }) as any
    })
    await a.close(true)
    a = await launchApp(dataDir) // la sesión de correo se lee una vez por arranque
    await a.app.evaluate(() => {
      ;(globalThis as any).__mail = []
      globalThis.fetch = (async (url: any, o: any) => {
        ;(globalThis as any).__mail.push({ url: String(url), body: String(o?.body ?? '') })
        return { ok: true, status: 202, json: async () => ({ access_token: 'a' }) }
      }) as any
    })
    await openPortability(a.page)
    const dlg2 = a.page.getByRole('dialog', { name: 'Portabilidad del conocimiento' })
    await dlg2.getByRole('button', { name: 'Revisar contenido' }).click()
    await dlg2.getByText('Enviar por correo (opcional)').click()
    await expect(dlg2).toContainText('yo@ejemplo.test')
    await dlg2.getByLabel('Destinatario').fill('ana@ejemplo.test')
    const sends = (): Promise<number> => a.app.evaluate(() => ((globalThis as any).__mail as { url: string }[]).filter((m) => m.url.endsWith('/sendMail')).length)
    await stubDialogs(a.app, { confirm: 0 })
    await dlg2.getByRole('button', { name: 'Enviar…' }).click()
    await expect(dlg2).toContainText('Envío cancelado')
    expect(await sends()).toBe(0)
    await stubDialogs(a.app, { confirm: 1 })
    await dlg2.getByRole('button', { name: 'Enviar…' }).click()
    await expect(dlg2).toContainText('Enviado a ana@ejemplo.test')
    expect(await sends()).toBe(1)
    const confirmed = await a.app.evaluate(() => (globalThis as any).__confirm)
    expect(confirmed.detail).toContain('SIN CIFRAR')
    await a.page.screenshot({ path: path.join(shots, '2-correo.png') })
    await dlg2.getByRole('tab', { name: 'Historial' }).click()
    await expect(dlg2).toContainText('correo (microsoft): ana@ejemplo.test')
  } finally {
    await a.close()
  }

  // ── otra instalación, con la versión 2 del proyecto y sin correo ──
  const b = await launchApp()
  try {
    const { page, app } = b
    await prepare(page, v2)
    await openPortability(page)
    const dlg = page.getByRole('dialog', { name: 'Portabilidad del conocimiento' })
    await dlg.getByRole('tab', { name: 'Importar' }).click()
    await stubDialogs(app, {})
    await dlg.getByRole('button', { name: 'Importar proyecto…' }).click()
    await expect(dlg).toContainText('No se eligió ningún archivo')
    await stubDialogs(app, { open: out })
    await dlg.getByRole('button', { name: 'Importar proyecto…' }).click()
    await dlg.getByLabel('Contraseña del paquete').fill('clave-equivocada')
    await dlg.getByRole('button', { name: 'Abrir' }).click()
    await expect(dlg.getByRole('alert')).toContainText('contraseña incorrecta')
    await dlg.getByLabel('Contraseña del paquete').fill('clave-larga-1234')
    await dlg.getByRole('button', { name: 'Abrir' }).click()
    await expect(dlg).toContainText('integridad correcta')
    await page.screenshot({ path: path.join(shots, '3-resumen.png') })
    await dlg.getByRole('button', { name: 'Importar', exact: true }).click()
    await expect(dlg).toContainText('Nada se ha dado por confirmado')
    const call = caller(page)
    const pid = (await call<{ id: number }[]>('personal:projects'))[0].id
    expect(await call<unknown[]>('personal:pk-entries', pid)).toHaveLength(0)

    await dlg.getByRole('button', { name: 'Comparar V1/V2' }).click()
    await expect(dlg).toContainText('src/format.ts → src/money/format.ts')
    await expect(dlg.locator('.asst-kx-modificado').first()).toBeVisible()
    await page.screenshot({ path: path.join(shots, '4-comparacion.png') })
    await dlg.locator('.asst-kx-items li', { hasText: 'formatMoney vive' }).getByRole('button', { name: 'Adoptar' }).click()
    await expect.poll(async () => (await call<unknown[]>('personal:pk-entries', pid)).length).toBe(1)

    await dlg.getByRole('button', { name: 'Revertir importación' }).click()
    await page.getByRole('button', { name: 'Revertir', exact: true }).click()
    await expect(dlg).toContainText('Revertida')
    await expect(page.getByText('Esta importación se revirtió')).toHaveCount(0)
    expect(await call<unknown[]>('personal:pk-entries', pid)).toHaveLength(0)

    // ventana mínima: el diálogo no desborda en horizontal
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.setSize(900, 560)))
    await page.waitForTimeout(300)
    expect(await dlg.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
    await page.screenshot({ path: path.join(shots, '5-minima.png') })
  } finally {
    await b.close()
  }
})

test('portabilidad: IPC manipulado, paquete incompatible, conflicto en pantalla y permisos revocados', async () => {
  test.setTimeout(180_000)
  fs.mkdirSync(shots, { recursive: true })
  const base = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'h6-proj-'))
  const proj = path.join(base, 'p')
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true })
  fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ name: 'demo-app' }))
  fs.writeFileSync(path.join(proj, 'src', 'format.ts'), 'export function formatMoney(){ return 1 }\n')
  const seed = path.join(base, 'seed.js')
  fs.writeFileSync(seed, SEED)
  const sow = (dir: string, rule: string): void => void execFileSync('node', [seed, dir, process.cwd().replace(/\\/g, '/'), rule], { stdio: 'pipe' })
  const out = path.join(base, 'origen.zip')
  const bad = path.join(base, 'roto.zip')
  fs.writeFileSync(bad, 'esto no es un paquete')

  // origen: exporta una regla; destino: tiene otra del mismo tema
  let a = await launchApp()
  try {
    await prepare(a.page, proj)
    const dir = a.dataDir
    await a.close(true)
    sow(dir, 'Los importes monetarios del sistema se guardan como centavos')
    a = await launchApp(dir)
    const call = caller(a.page)
    const pid = (await call<{ id: number }[]>('personal:projects'))[0].id
    const pre = await call<{ previewId: string }>('personal:kx-preview', { projectId: pid, mode: 'knowledge', include: {} })
    await stubDialogs(a.app, { save: out })
    await call('personal:kx-export', pre.previewId)
  } finally {
    await a.close()
  }
  let b = await launchApp()
  try {
    await prepare(b.page, proj)
    const dir = b.dataDir
    await b.close(true)
    sow(dir, 'Los importes monetarios del sistema se guardan como decimales')
    b = await launchApp(dir)
    const { page, app } = b
    const call = caller(page)
    const pid = (await call<{ id: number }[]>('personal:projects'))[0].id

    // ── el renderer no puede inventar identificadores, modos ni rutas ──
    await expect(call('personal:kx-preview', { projectId: pid, mode: 'todo' })).rejects.toThrow(/no es válido/)
    await expect(call('personal:kx-preview', { projectId: 9999, mode: 'knowledge' })).rejects.toThrow(/No se puede usar/)
    await expect(call('personal:kx-export', 'C:/Windows/evil.zip')).rejects.toThrow(/vista previa/)
    await expect(call('personal:kx-preview-file', 'x', '../../secreto')).rejects.toThrow(/vista previa/)
    await expect(call('personal:kx-import', 'token-falso', pid)).rejects.toThrow(/ya no está disponible/)
    await expect(call('personal:kx-unlock', 'token-falso', 'x')).rejects.toThrow(/ya no está disponible/)
    await expect(call('personal:kx-item-action', 1.5, 'adopt')).rejects.toThrow(/no es válido/)
    await expect(call('personal:kx-item-action', 999, 'adopt')).rejects.toThrow(/no encontrado/)
    await expect(call('personal:kx-revert', -1)).rejects.toThrow(/no es válido/)
    await expect(call('personal:kx-mail-send', 'x', 'a@b.cl, c@d.cl')).rejects.toThrow(/no es válida/)
    await expect(call('personal:kx-mail-send', 'x', 'ana@ejemplo.test')).rejects.toThrow(/no está conectado/)
    expect((await call<{ connected: boolean }>('personal:kx-mail-status')).connected).toBe(false)

    // ── con la memoria personal apagada no hay portabilidad ──
    await call('settings:save', { personalAi: false })
    await expect(call('personal:kx-open')).rejects.toThrow(/desactivada/)
    expect(await call('personal:kx-log')).toEqual([])
    await call('settings:save', { personalAi: true })

    // ── paquete no válido: aviso y nada guardado ──
    await openPortability(page)
    const dlg = page.getByRole('dialog', { name: 'Portabilidad del conocimiento' })
    await dlg.getByRole('tab', { name: 'Importar' }).click()
    await stubDialogs(app, { open: bad })
    await dlg.getByRole('button', { name: 'Importar proyecto…' }).click()
    await expect(page.getByText(/Paquete dañado o no admitido/)).toBeVisible()
    expect(await call('personal:kx-imports')).toEqual([])

    // ── conflicto: dos salidas explícitas ──
    await stubDialogs(app, { open: out })
    await dlg.getByRole('button', { name: 'Importar proyecto…' }).click()
    await dlg.getByRole('button', { name: 'Importar', exact: true }).click()
    await expect(dlg).toContainText('1 conflictos')
    const item = dlg.locator('.asst-kx-items li', { hasText: 'centavos' }).first()
    await expect(item).toContainText('Conflicto con lo confirmado aquí')
    await expect(item.getByRole('button', { name: 'Conservar ambos' })).toBeVisible()
    await page.screenshot({ path: path.join(shots, '6-conflicto.png') })
    await item.getByRole('button', { name: 'Reemplazar lo actual' }).click()
    await expect.poll(async () => (await call<{ text: string }[]>('personal:pk-entries', pid)).map((e) => e.text).join()).toContain('centavos')
    expect(await call<unknown[]>('personal:pk-entries', pid, true)).toHaveLength(2) // el anterior queda como reemplazado

    // ── permiso revocado: no se compara ni se exporta, y la pantalla lo dice ──
    await call('personal:project-set-access', pid, 'none')
    const imp = (await call<{ id: number }[]>('personal:kx-imports'))[0].id
    await expect(call('personal:kx-compare', imp)).rejects.toThrow(/No se puede usar/)
    await dlg.getByRole('tab', { name: 'Historial' }).click()
    await expect(dlg).toContainText('adoptar')
    await dlg.getByRole('tab', { name: 'Exportar' }).click()
    await expect(dlg.locator('option', { hasText: 'Demo —' })).toBeDisabled()
    await expect(dlg.getByRole('button', { name: 'Revisar contenido' })).toBeDisabled()
    await dlg.getByRole('tab', { name: 'Importar' }).click()
    await dlg.getByRole('button', { name: 'Revisar', exact: true }).click()
    await expect(dlg.getByRole('combobox')).toContainText('sin permiso')
  } finally {
    await b.close()
    fs.rmSync(base, { recursive: true, force: true })
  }
})
