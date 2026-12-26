import { test } from '@playwright/test'
import { launchApp, goTo, shot } from './app'
test('settings', async () => {
  const a = await launchApp()
  const p = a.page
  await p.getByText('Completo', { exact: true }).click()
  await p.waitForTimeout(600)
  await p.keyboard.press('Control+k'); await p.keyboard.type('Ajustes'); await p.waitForTimeout(400); await p.keyboard.press('Enter')
  await p.waitForTimeout(800)
  await shot(p, 'set-1')
  for (const n of ['Interfaz', 'Personaje', 'Skills', 'Prompts y agentes']) {
    await p.locator('.settings-tabs button', { hasText: n }).click().catch(() => console.log('skip', n))
    await p.waitForTimeout(700)
    await shot(p, 'set-' + n.split(' ')[0])
  }
  await a.close()
})
