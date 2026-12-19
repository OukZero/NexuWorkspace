import { test, expect } from '@playwright/test'
import { launchApp, goTo, shot } from './app'

test.setTimeout(300000)
for (const radius of ['sharp', 'round']) {
  test(`formas ${radius}`, async () => {
    const { page, close } = await launchApp()
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    try {
      await page.evaluate((r) => localStorage.setItem('shutoki.appearance', JSON.stringify({ radius: r })), radius)
      await page.reload(); await page.waitForSelector('#nav')
      const full = page.getByText('Completo', { exact: true })
      if (await full.count()) await full.first().click().catch(() => undefined)
      for (const v of ['Tablero', 'Imputación de horas', 'Reuniones', 'Chats']) { await goTo(page, v); await page.waitForTimeout(350); await shot(page, `shape-${radius}-${v.replace(/\s/g, '_')}`) }
    } finally { await close() }
    expect(errors).toEqual([])
  })
}
