import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from '@playwright/test'
const server = await createServer({ configFile: false, root: 'src/renderer', plugins: [react()], server: { port: 5197 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ channel: 'msedge' })
const errs = []
for (const [w, h, theme] of [[1366, 800, 'dark'], [1000, 760, 'light']]) {
  const p = await browser.newPage({ viewport: { width: w, height: h } })
  p.on('pageerror', (e) => errs.push(e.message))
  await p.addInitScript((t) => localStorage.setItem('shutoki.appearance', JSON.stringify(t === 'dark' ? {} : { mode: 'light', preset: 'latte' })), theme)
  await p.goto('http://localhost:5197/zz-duel/plaza.html')
  await p.locator('.plaza-dockbar').waitFor({ timeout: 30000 })
  await p.evaluate(() => window.subs.onSocialRoom(window.peers))
  await p.waitForTimeout(1500)
  await p.screenshot({ path: `test-results/plaza/${theme}.png` })
  await p.locator('.plaza-hud > button').first().click()
  await p.waitForTimeout(300)
  await p.screenshot({ path: `test-results/plaza/hud-${theme}.png` })
  await p.locator('.hud-menu button', { hasText: 'Personaje' }).click()
  await p.waitForTimeout(600)
  await p.screenshot({ path: `test-results/plaza/look-${theme}.png` })
  for (const t of ['Estilo de dibujo', 'Mascota']) { await p.locator('.lk-tabs button', { hasText: t }).click(); await p.waitForTimeout(400); await p.screenshot({ path: `test-results/plaza/look-${theme}-${t.slice(0, 3)}.png` }) }
  await p.keyboard.press('Escape')
  await p.locator('.plaza-dockbar button[aria-label="Dispositivos"]').click()
  await p.waitForTimeout(400)
  await p.screenshot({ path: `test-results/plaza/dev-${theme}.png` })
  await p.close()
}
console.log('ERRS', JSON.stringify(errs))
await browser.close(); await server.close()
