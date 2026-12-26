import { test } from '@playwright/test'
import { launchApp, shot } from './app'
test('shell v2', async () => {
  const { page, close } = await launchApp()
  await page.evaluate(() => { const k = 'shutoki.appearance'; const o = JSON.parse(localStorage.getItem(k) || '{}'); o.dock = 'v2'; localStorage.setItem(k, JSON.stringify(o)) })
  await page.reload()
  await page.waitForSelector('.v2rail', { timeout: 15000 })
  await page.getByText('Completo').click().catch(() => {})
  await page.waitForTimeout(600)
  for (const [area, name] of [['Tareas', 'board'], ['Chat IA', 'chat'], ['Tiempo', 'hours'], ['Conocimiento', 'notes'], ['Desarrollo', 'api']]) {
    await page.click(`.v2-i[aria-label="${area}"]`)
    await page.waitForTimeout(900)
    await shot(page, `v2s-${name}`)
  }
  await page.click('.v2-i[aria-label="Ajustes"]')
  await page.waitForTimeout(700)
  await page.fill('.settings-find', 'prompt')
  await shot(page, 'v2s-settings')
  await page.click('.v2-i[aria-label="Tareas"]')
  await page.waitForTimeout(700)
  await shot(page, 'v2s-board2')
  await close()
})
