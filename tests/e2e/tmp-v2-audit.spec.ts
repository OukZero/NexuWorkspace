import { test } from '@playwright/test'
import { launchApp, goTo, shot } from './app'
const VIEWS = ['Módulos', 'Inicio', 'Guía', 'Tablero', 'Espacio', 'Chats', 'Imputación de horas', 'Calendario Redmine', 'Productividad', 'Consumo IA', 'Notas', 'Reuniones', 'Arquitectura', 'Diagramas', 'Aprender', 'Carpetas', 'Equipo', 'Videos', 'Navegador', 'Música', 'Social', 'Fintoc', 'API']
test.setTimeout(300000)
test('audit v2', async () => {
  const { page, close } = await launchApp()
  try {
    await page.setViewportSize({ width: 1440, height: 900 })
    const full = page.getByText('Completo', { exact: true })
    if (await full.count()) await full.first().click().catch(() => undefined)
    await page.waitForTimeout(500)
    await shot(page, 'v2-00-shell')
    for (const v of VIEWS) {
      try { await goTo(page, v); await page.waitForTimeout(500); await shot(page, 'v2-' + v.replace(/\s/g, '_')) }
      catch (e) { console.log('skip', v) }
    }
    await page.keyboard.press('Control+k'); await page.waitForTimeout(400); await shot(page, 'v2-palette')
    await page.keyboard.type('Ajustes'); await page.keyboard.press('Enter')
    await page.waitForSelector('.settings-tabs button')
    const tabs = page.locator('.settings-tabs button')
    for (let i = 0; i < Math.min(await tabs.count(), 6); i++) { await tabs.nth(i).click(); await page.waitForTimeout(300); await shot(page, 'v2-ajustes-' + i) }
  } finally { await close() }
})
