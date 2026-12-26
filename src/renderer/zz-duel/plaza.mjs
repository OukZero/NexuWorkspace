import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from '@playwright/test'
const server = await createServer({ configFile: false, root: 'src/renderer', plugins: [react()], server: { port: 5198 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ channel: 'msedge' })
const errs = []
for (const [w, h] of [[1366, 800], [700, 800]]) {
  const p = await browser.newPage({ viewport: { width: w, height: h } })
  p.on('pageerror', (e) => errs.push(e.message))
  await p.goto('http://localhost:5198/zz-duel/plaza.html')
  await p.locator('.plaza-dockbar').waitFor({ timeout: 30000 })
  await p.evaluate(() => window.subs.onSocialRoom(window.peers))
  await p.waitForTimeout(800); console.log(JSON.stringify(errs), (await p.locator('.plaza-dockbar').count()))
  await p.locator('.pd-buzz > button').click({ timeout: 8000 }).catch(async (e) => { console.log(e.message); await p.screenshot({ path: 'test-results/duel/fail.png' }) })
  await p.waitForTimeout(500)
  await p.screenshot({ path: `test-results/duel/plaza-${w}.png` })
  await p.locator('.pd-pop button').first().click()
  await p.evaluate(() => window.subs.onSocialBuzz({ id: 'b' }))
  await p.waitForTimeout(1800)
  await p.screenshot({ path: `test-results/duel/buzz-${w}.png` })
  await p.close()
}
console.log('ERRS', JSON.stringify(errs))
await browser.close()
await server.close()
