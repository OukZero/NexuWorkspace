import { test, expect } from '@playwright/test'
import { launchApp, goTo, shot } from './app'

// Recorre todas las vistas en varios temas/formas y falla ante errores de consola o de página.
const VIEWS = ['Módulos', 'Inicio', 'Guía', 'Tablero', 'Espacio', 'Chats', 'Imputación de horas', 'Calendario Redmine', 'Productividad', 'Consumo IA', 'Notas', 'Reuniones', 'Arquitectura', 'Diagramas', 'Aprender', 'Carpetas', 'Equipo', 'Videos', 'Navegador', 'Música', 'Social', 'Fintoc']
const THEMES: Array<[string, Record<string, unknown>]> = [
  ['dark', {}],
  ['latte', { mode: 'light', preset: 'latte' }],
  ['solarlight', { mode: 'light', preset: 'solarlight' }],
  ['solardark', { mode: 'dark', preset: 'solardark' }]
]

test.setTimeout(600000)
for (const [tname, ap] of THEMES) {
  test(`barrido ${tname}`, async () => {
    const { page, close } = await launchApp()
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)) })
    try {
      await page.evaluate((a) => localStorage.setItem('shutoki.appearance', JSON.stringify(a)), ap)
      await page.reload()
      await page.waitForSelector('#nav')
      const full = page.getByText('Completo', { exact: true })
      if (await full.count()) await full.first().click().catch(() => undefined)
      for (const v of VIEWS) {
        try { await goTo(page, v); await page.waitForTimeout(350); await shot(page, `${tname}-${v.replace(/\s/g, '_')}`) }
        catch (e) { errors.push(`nav ${v}: ${(e as Error).message.split('\n')[0]}`) }
      }
      // Ajustes: todas las pestañas
      await page.keyboard.press('Control+k'); await page.keyboard.type('Ajustes'); await page.keyboard.press('Enter')
      await page.waitForSelector('.settings-tabs button')
      const tabs = page.locator('.settings-tabs button')
      for (let i = 0; i < await tabs.count(); i++) { await tabs.nth(i).click(); await page.waitForTimeout(250); await shot(page, `${tname}-ajustes-${i}`) }
    } finally { await close() }
    expect(errors, errors.join('\n')).toEqual([])
  })
}
