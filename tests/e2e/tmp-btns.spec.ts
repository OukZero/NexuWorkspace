import { test } from '@playwright/test'
import { launchApp, goTo, shot } from './app'
test('btns', async () => {
  const a = await launchApp()
  const p = a.page
  await p.getByText('Completo', { exact: true }).click()
  await p.waitForTimeout(600)
  for (const n of ['Tablero', 'Imputación de horas', 'Notas', 'Reuniones', 'Carpetas', 'Social']) {
    try { await goTo(p, n); await p.waitForTimeout(900); await shot(p, 'btn-' + n.split(' ')[0]) } catch (e) { console.log('skip', n) }
  }
  await a.close()
})
