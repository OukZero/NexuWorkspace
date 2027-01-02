import { expect, test } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { goTo, launchApp } from './app'

test('asistente orbital: mapa, foco, detalles en modal y línea de tiempo', async () => {
  test.setTimeout(120_000)
  const base = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'orbit-'))
  const src = path.join(base, 'src')
  fs.mkdirSync(src, { recursive: true })
  fs.writeFileSync(path.join(base, 'package.json'), JSON.stringify({ name: 'demo-orbita' }))
  fs.writeFileSync(path.join(src, 'types.ts'), 'export type Id = number\\n')
  for (const n of ['db', 'store', 'api', 'chat']) fs.writeFileSync(path.join(src, n + '.ts'), "import type { Id } from './types'\\nexport const " + n + ": Id = 1\\n")
  fs.writeFileSync(path.join(src, 'main.ts'), "import { db } from './db'\\nimport { api } from './api'\\nexport const main = db + api\\n")
  const a = await launchApp()
  try {
    const { page } = a
    const call = <T,>(ch: string, ...args: unknown[]) => page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>
    await call('settings:save', { personalAi: true })
    const p = await call<{ id: number }>('personal:project-add', { path: base, name: 'Demo' })
    await call('personal:pi-register', p.id)
    await call('personal:pi-scan', p.id, false)
    await expect.poll(async () => (await call<{ scanning: boolean }[]>('personal:pi-repos'))[0].scanning, { timeout: 30000 }).toBe(false)
    await call('personal:pi-analyze', p.id)
    await expect.poll(async () => (await call<{ running: boolean }>('personal:pi-analyze-status', p.id)).running, { timeout: 30000 }).toBe(false)
    await goTo(page, 'Asistente')

    const map = page.getByRole('region', { name: 'Mapa orbital del proyecto' })
    await expect(map.locator('.orb-focus h3')).toHaveText('types.ts')
    await map.getByRole('button', { name: /^src\/db\.ts:/ }).click()
    await expect(map.locator('.orb-focus h3')).toHaveText('db.ts')
    await map.getByRole('combobox', { name: 'Ir a un archivo' }).fill('src/api.ts')
    await expect(map.locator('.orb-focus h3')).toHaveText('api.ts')

    await page.getByRole('button', { name: '＋ Nueva conversación' }).first().click()
    const dlg = page.getByRole('dialog')
    await dlg.getByRole('textbox').first().fill('Prueba de órbita')
    await dlg.getByRole('button', { name: /Crear/ }).click()
    await expect(page.getByRole('navigation', { name: 'Conversaciones' })).toContainText('Prueba de órbita')
    await map.getByRole('button', { name: 'Explicar este archivo' }).click()
    await expect(page.getByRole('textbox', { name: 'Mensaje' })).toHaveValue(/^Explica qué hace src\//)
    await page.screenshot({ path: path.join(process.cwd(), 'test-results', 'asistente-orbital.png') })

    expect(await map.locator('.orb-dot').count()).toBeGreaterThan(0)
    await page.getByRole('button', { name: 'Detalles' }).click()
    const details = page.getByRole('dialog', { name: 'Detalles de la conversación' })
    await expect(details).toContainText('Qué puede hacer aquí')
    await page.screenshot({ path: path.join(process.cwd(), 'test-results', 'asistente-detalles.png') })
    await page.keyboard.press('Escape')
    await expect(details).toHaveCount(0)
  } finally {
    await a.close()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

// siembra conocimiento con la app cerrada (no hay canal para crearlo sin conversar)
const SEED = `
const { registerHooks } = require('node:module')
registerHooks({ resolve(s, c, n) { try { return n(s, c) } catch (e) { if (s.startsWith('.')) return n(s + '.ts', c); throw e } } })
const { DatabaseSync } = require('node:sqlite')
const [dir, repo] = process.argv.slice(2)
const { createPkStore } = require(repo + '/src/main/features/personal/context/project/store.ts')
const c = new DatabaseSync(dir + '/memoria.db')
const pid = c.prepare('SELECT id FROM pai_projects').get().id
const pk = createPkStore(c)
const add = (text) => pk.propose({ kind: 'project-convention', scope: 'project', text, origin: 'user', confidence: 1, dedupe: text }, pid, 'seed')
pk.confirmProject(add('El estado se guarda en db.ts').id)
pk.confirmProject(add('Las pantallas viejas viven en legacyView.ts').id)
add('Los canales se declaran en src/types.ts')
c.close()
`

test('cerebro: une lo que sabe con los archivos, marca lo desactualizado y permite confirmar', async () => {
  test.setTimeout(150_000)
  const base = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'brain-'))
  fs.mkdirSync(path.join(base, 'src'), { recursive: true })
  fs.writeFileSync(path.join(base, 'package.json'), JSON.stringify({ name: 'demo-cerebro' }))
  fs.writeFileSync(path.join(base, 'src', 'types.ts'), 'export type Id = number\n')
  for (const n of ['db', 'store', 'api']) fs.writeFileSync(path.join(base, 'src', n + '.ts'), "import type { Id } from './types'\nexport const " + n + ": Id = 1\n")
  const seed = path.join(base, 'seed.js')
  fs.writeFileSync(seed, SEED)
  let a = await launchApp()
  try {
    let call = <T,>(ch: string, ...args: unknown[]) => a.page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>
    await call('settings:save', { personalAi: true })
    const p = await call<{ id: number }>('personal:project-add', { path: base, name: 'Demo' })
    await call('personal:pi-register', p.id)
    await call('personal:pi-scan', p.id, false)
    await expect.poll(async () => (await call<{ scanning: boolean }[]>('personal:pi-repos'))[0].scanning, { timeout: 30000 }).toBe(false)
    await call('personal:pi-analyze', p.id)
    await expect.poll(async () => (await call<{ running: boolean }>('personal:pi-analyze-status', p.id)).running, { timeout: 30000 }).toBe(false)
    const dir = a.dataDir
    await a.close(true)
    execFileSync('node', [seed, dir, process.cwd().replace(/\\/g, '/')], { stdio: 'pipe' })
    a = await launchApp(dir)
    const { page } = a
    await goTo(page, 'Asistente')
    await page.getByRole('button', { name: 'Cerebro', exact: true }).click()
    const brain = page.getByRole('region', { name: 'Cerebro del proyecto' })
    await expect(brain).toContainText('archivos explicados')
    await expect(brain.getByRole('button', { name: 'Por confirmar · 1' })).toBeVisible()
    await expect(brain.getByRole('button', { name: 'Desactualizado · 1' })).toBeVisible()
    const go = brain.getByRole('combobox', { name: 'Ir a un elemento' })
    await go.selectOption('src/db.ts')
    await expect(brain.locator('.orb-focus')).toContainText('El estado se guarda en db.ts')
    await go.selectOption({ label: 'Los canales se declaran en src/types.ts' })
    await brain.getByRole('button', { name: 'Sí, recordarlo' }).click()
    await expect(brain.getByRole('button', { name: 'Por confirmar · 0' })).toBeVisible()
    await page.waitForTimeout(500)
    await page.screenshot({ path: path.join(process.cwd(), 'test-results', 'asistente-cerebro.png') })
    await page.getByRole('button', { name: 'Órbita', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Mapa orbital del proyecto' })).toBeVisible()
  } finally {
    await a.close()
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('inicio: cabecera Nexu, accesos por módulo y portabilidad', async () => {
  const a = await launchApp()
  try {
    const { page } = a
    await page.evaluate(() => (window as any).api.call('settings:save', { personalAi: true }))
    await page.reload()
    await page.locator('#nav').getByRole('button', { name: 'Inicio', exact: true }).click()
    await expect(page.getByRole('heading', { name: '¿En qué trabajamos hoy?' })).toBeVisible()
    await expect(page.getByRole('button', { name: /Memoria personal/ })).toBeVisible()
    await page.waitForTimeout(1500)
    await page.screenshot({ path: path.join(process.cwd(), 'test-results', 'inicio-nexu.png') })
    await page.locator('.hv2 .nx-port').getByRole('button', { name: 'Gestionar →' }).click()
    await expect(page.getByRole('dialog', { name: /Portabilidad/ })).toBeVisible()
  } finally {
    await a.close()
  }
})
