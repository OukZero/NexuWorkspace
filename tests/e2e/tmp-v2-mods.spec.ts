import { test } from '@playwright/test'
import { launchApp, shot } from './app'
test('mods v2', async () => {
  const { page, close } = await launchApp()
  await page.evaluate(() => { const k = 'shutoki.appearance'; const o = JSON.parse(localStorage.getItem(k) || '{}'); o.dock = 'v2'; localStorage.setItem(k, JSON.stringify(o)) })
  await page.reload()
  await page.waitForSelector('.v2rail', { timeout: 15000 })
  await page.getByText('Completo').click().catch(() => {})
  await page.waitForTimeout(600)
  await page.getByText('Módulos', { exact: true }).first().click()
  await page.waitForSelector('.mv2', { timeout: 8000 })
  await shot(page, 'v2m-list')
  await close()
})
