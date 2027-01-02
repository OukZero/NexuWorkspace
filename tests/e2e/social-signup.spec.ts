import { expect, test } from '@playwright/test'
import { goTo, launchApp, shot } from './app'

// Hito 14: el registro público de Social está suspendido y la pantalla lo dice.
test('Social permite entrar y recuperar la contraseña, pero no registrarse', async () => {
  const a = await launchApp()
  try {
    await goTo(a.page, 'Social')
    const form = a.page.locator('.soc-login')
    await expect(form).toBeVisible({ timeout: 20_000 })
    await expect(form).toContainText('El registro público está temporalmente deshabilitado')
    await expect(form.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible()
    await expect(form.getByRole('button', { name: /Regístrate|Crear cuenta/ })).toHaveCount(0)
    await shot(a.page, 'h14-social-sin-registro')
    await form.getByRole('button', { name: '¿Olvidaste tu contraseña?' }).click()
    await expect(form.getByRole('button', { name: 'Enviar código' })).toBeVisible()
    // el canal de alta ya no existe en el proceso principal
    const err = await a.page.evaluate(() => (window as any).api.call('social:signUp', 'x@example.com', '123456', 'x').then(() => '', (e: Error) => e.message))
    expect(err).not.toBe('')
  } finally {
    await a.close()
  }
})
