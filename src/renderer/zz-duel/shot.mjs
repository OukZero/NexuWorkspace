import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from '@playwright/test'
const out = process.argv[2]
const server = await createServer({ configFile: false, root: 'src/renderer', plugins: [react()], server: { port: 5199 }, logLevel: 'error' })
await server.listen()
const browser = await chromium.launch({ channel: 'msedge' })
const errs = []
for (const [w, h, dobles, size] of [[1366, 800, true, 1], [1366, 800, false, 2], [700, 760, true, 2]]) {
  const p = await browser.newPage({ viewport: { width: w, height: h } })
  p.on('pageerror', (e) => errs.push(e.message))
  await p.goto('http://localhost:5199/zz-duel/index.html')
  if (dobles) await p.getByRole('button', { name: /Dobles/ }).click()
  await p.locator('.duel-sizes').nth(1).getByRole('button', { name: String(size), exact: true }).click()
  await p.getByRole('button', { name: dobles ? 'Jugar' : 'Al azar' }).click()
  await p.locator('.duel-menu button').first().waitFor({ timeout: 30000 })
  await p.waitForTimeout(800)
  const tag = `${w}-${dobles ? 'd' : 's'}`
  // alto de la barra y lo que sobra dentro de cada menú
  const size_ = async (name) => console.log(tag, name, JSON.stringify(await p.evaluate(() => ({ bar: Math.round(document.querySelector('.duel-bottom').getBoundingClientRect().height), over: [...document.querySelectorAll('.duel-bottom > *, .duel-movegrid, .duel-move, .duel-team-grid')].filter((e) => e.scrollHeight > e.clientHeight + 2).map((e) => e.className + ' +' + (e.scrollHeight - e.clientHeight)) }))))
  await size_('main')
  await p.locator('.duel-menu button', { hasText: 'Luchar' }).click()
  await p.waitForTimeout(300)
  await size_('moves')
  await p.screenshot({ path: `${out}/moves-${tag}.png` })
  await p.locator('.duel-back').click()
  const swap = p.locator('.duel-menu button', { hasText: 'Cambiar' })
  if (await swap.count()) {
    await swap.click()
    await p.waitForTimeout(300)
    await size_('team')
    await p.screenshot({ path: `${out}/team-${tag}.png` })
  }
  // con un tema claro y al rendirse
  if (await p.locator('.duel-team-menu').count()) await p.locator('.duel-back').click()
  await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; document.documentElement.dataset.preset = 'aqua' })
  await p.locator('.duel-menu button', { hasText: 'Luchar' }).click()
  await p.waitForTimeout(300)
  await p.screenshot({ path: `${out}/light-${tag}.png` })
  await p.locator('.duel-back').click()
  for (let i = 0; i < 2 && !(await p.locator('.duel-end').count()); i++) {
    const give = p.locator('.duel-menu button', { hasText: /Rendirse|Seguro/ })
    await give.click()
    await give.click()
    await p.waitForTimeout(2500)
  }
  await p.locator('.duel-end').waitFor({ timeout: 20000 })
  await size_('over')
  await p.screenshot({ path: `${out}/over-${tag}.png` })
  await p.close()
}
console.log('ERRS', JSON.stringify(errs))
await browser.close()
await server.close()
