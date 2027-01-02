import { expect, test } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { launchApp } from './app'

test('tema V2.1: menú con todos los módulos, asistente protagonista y apartados propios', async () => {
  test.setTimeout(150_000)
  const base = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'nexu-'))
  fs.mkdirSync(path.join(base, 'src'), { recursive: true })
  fs.writeFileSync(path.join(base, 'package.json'), JSON.stringify({ name: 'demo-nexu' }))
  fs.writeFileSync(path.join(base, 'src', 'types.ts'), 'export type Id = number\n')
  for (const n of ['db', 'store', 'api']) fs.writeFileSync(path.join(base, 'src', n + '.ts'), "import type { Id } from './types'\nexport const " + n + ': Id = 1\n')
  const a = await launchApp()
  const { page } = a
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const shot = async (name: string): Promise<void> => {
    await page.waitForTimeout(900)
    await page.screenshot({ path: path.join(process.cwd(), 'test-results', `v21-${name}.png`) })
  }
  try {
    await a.app.evaluate(({ BrowserWindow }) => {
      for (const w of BrowserWindow.getAllWindows()) if (w.webContents.getURL().includes('index.html')) { w.unmaximize(); w.setContentSize(1500, 940) }
    })
    await page.evaluate(async (dir) => {
      const call = (window as any).api.call
      await call('settings:save', { personalAi: true })
      const p = await call('personal:project-add', { path: dir, name: 'Demo' })
      await call('personal:pi-register', p.id)
      await call('personal:pi-scan', p.id, false)
      for (let i = 0; i < 100 && (await call('personal:pi-repos'))[0].scanning; i++) await new Promise((r) => setTimeout(r, 200))
      await call('personal:pi-analyze', p.id)
      for (let i = 0; i < 100 && (await call('personal:pi-analyze-status', p.id)).running; i++) await new Promise((r) => setTimeout(r, 200))
      for (const title of ['Diseño del tema', 'Revisar la barra']) await call('task:save', { title, project: 'Nexu', status: 'today' })
      const look = { dock: 'v21', preset: 'auroranexu', mode: 'dark', seasons: false, companion: false }
      localStorage.setItem('shutoki.appearance', JSON.stringify(look))
      await call('settings:save', { appearance: look })
    }, base)
    await page.reload()
    const nav = page.getByRole('navigation', { name: 'Principal' })
    const go = (name: string): Promise<void> => nav.getByRole('button', { name, exact: true }).click()

    await go('Inicio')
    await expect(page.getByRole('heading', { name: '¿En qué trabajamos hoy?' })).toBeVisible()
    for (const name of ['Tablero', 'Chats', 'Imputación de horas', 'Notas', 'Proyectos', 'Memoria viva', 'Planes', 'Ajustes']) await expect(nav.getByRole('button', { name, exact: true })).toBeAttached()
    await expect(page.getByRole('button', { name: 'Nueva tarea' }).first()).toBeVisible()
    await shot('inicio')

    await page.getByRole('button', { name: /Project Intelligence/ }).click()
    await expect(page.getByRole('region', { name: 'Mapa orbital del proyecto' })).toBeVisible()
    await shot('proyectos')
    await go('Inicio')
    await page.getByRole('button', { name: /Memoria personal/ }).click()
    await expect(page.getByRole('region', { name: 'Cerebro del proyecto' })).toBeVisible()
    await shot('memoria')
    await go('Inicio')
    await page.getByRole('button', { name: /Autonomía supervisada/ }).click()
    await expect(page.getByRole('heading', { name: 'Planes', level: 1 })).toBeVisible()
    await shot('planes')
    await go('Asistente')
    await shot('asistente')
    await go('Tablero')
    await shot('tablero')
    await go('Imputación de horas')
    await shot('horas')
    await go('Ajustes')
    await shot('ajustes')
    await nav.getByRole('button', { name: 'Plegar menú' }).click()
    await go('Inicio')
    await shot('plegado')
    expect(errors).toEqual([])
  } finally {
    await a.close()
    fs.rmSync(base, { recursive: true, force: true })
  }
})
