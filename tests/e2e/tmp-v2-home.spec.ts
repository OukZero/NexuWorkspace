import { test } from '@playwright/test'
import { launchApp, shot } from './app'
test('home v2', async () => {
  const { page, close } = await launchApp()
  const setLook = (layout: string, mode: string): Promise<void> =>
    page.evaluate(([l, m]) => { const k = 'shutoki.appearance'; const o = JSON.parse(localStorage.getItem(k) || '{}'); o.dock = 'v2'; o.homeLayout = l; o.mode = m; localStorage.setItem(k, JSON.stringify(o)) }, [layout, mode])
  await setLook('foco', 'light')
  await page.reload()
  await page.waitForSelector('.v2rail', { timeout: 15000 })
  await page.getByText('Completo').click().catch(() => {})
  await page.waitForTimeout(600)
  await page.click('.v2-i[aria-label="Hoy"]')
  await page.waitForSelector('.hv2', { timeout: 8000 })
  for (const t of ['Revisar el informe de ventas', 'Preparar la demo del viernes']) {
    await page.fill('.hv2-add input', t)
    await page.press('.hv2-add input', 'Enter')
  }
  await page.waitForTimeout(800)
  await page.locator('.hv2-play').first().click({ force: true })
  for (const [l, m] of [['foco', 'light'], ['bento', 'light'], ['agenda', 'light'], ['bento', 'dark']]) {
    await setLook(l, m)
    await page.reload()
    await page.waitForSelector('.v2rail', { timeout: 15000 })
    await page.getByText('Completo').click({ timeout: 1500 }).catch(() => {})
    await page.click('.v2-i[aria-label="Hoy"]')
    await page.waitForSelector('.hv2', { timeout: 15000 })
    await page.waitForTimeout(1500)
    await shot(page, `v2h-${l}-${m}`)
  }
  await close()
})
