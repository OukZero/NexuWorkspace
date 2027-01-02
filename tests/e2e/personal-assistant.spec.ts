import { expect, test } from '@playwright/test'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { goTo, launchApp, shot } from './app'

// F3.2 · entrega 5: lista de conversaciones, estados y alta (sin envío de mensajes todavía).
test('asistente personal: estados, alta, búsqueda, archivo y persistencia', async () => {
  const a = await launchApp()
  const call = (p: typeof a.page, ch: string, ...args: unknown[]) => p.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const)
  const pickProfile = async (p: typeof a.page): Promise<void> => {
    const c = p.getByRole('button', { name: /Completo/ })
    if (await c.isVisible().catch(() => false)) await c.click()
  }
  await pickProfile(a.page)
  // fuera de AppData (Temp): F3.2.2 no deja autorizar carpetas dentro de los datos de aplicaciones del usuario
  const base = path.join(process.cwd(), 'test-results', 'asst-proj')
  fs.mkdirSync(base, { recursive: true })
  const proj = fs.mkdtempSync(path.join(base, 'p-'))
  try {
    await call(a.page, 'settings:save', { personalAi: false })
    await goTo(a.page, 'Asistente')
    await expect(a.page.getByText('El asistente personal está desactivado')).toBeVisible()
    await shot(a.page, 'asistente-1-desactivado')

    await call(a.page, 'settings:save', { personalAi: true })
    await expect(a.page.getByText('Empieza una conversación')).toBeVisible()
    await expect(a.page.getByText('Aún no tienes conversaciones.')).toBeVisible()
    await shot(a.page, 'asistente-2-vacio')

    // alta sin carpetas autorizadas
    await a.page.getByRole('button', { name: '＋ Nueva conversación' }).first().click()
    await expect(a.page.getByText('No hay carpetas autorizadas')).toBeVisible()
    await shot(a.page, 'asistente-3-nueva-sin-carpetas')
    await a.page.getByRole('button', { name: 'Cancelar' }).click()

    // con una carpeta autorizada
    await call(a.page, 'personal:project-add', { path: proj, name: 'Proyecto de prueba' })
    await a.page.getByRole('button', { name: /Carpetas autorizadas/ }).click()
    await expect(a.page.getByRole('dialog').getByText('Proyecto de prueba')).toBeVisible()
    await shot(a.page, 'asistente-4-carpetas')
    await a.page.getByRole('button', { name: 'Listo' }).click()

    await a.page.getByRole('button', { name: '＋ Nueva conversación' }).first().click()
    await a.page.getByPlaceholder('Se completa con tu primer mensaje').fill('Revisar arquitectura')
    await a.page.getByRole('checkbox').check()
    await shot(a.page, 'asistente-5-nueva')
    await a.page.getByRole('button', { name: 'Crear conversación' }).click()
    await expect(a.page.getByRole('heading', { name: 'Revisar arquitectura' })).toBeVisible()
    await a.page.getByRole('button', { name: 'Detalles' }).click()
    await expect(a.page.getByRole('dialog').getByText('Solo lectura')).toBeVisible()
    await shot(a.page, 'asistente-6-detalle')
    await a.page.keyboard.press('Escape')

    // entrega 6: enviar un mensaje (proveedor simulado), ver la respuesta, plegar el panel
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'asst-fake-cli-'))
    for (const f of fs.readdirSync(path.join(__dirname, 'fixtures'))) fs.copyFileSync(path.join(__dirname, 'fixtures', f), path.join(bin, f))
    await call(a.page, 'settings:save', { claudeCmd: `node "${path.join(bin, 'fake-cli.js')}" claude` })
    await expect(a.page.getByText('Aún no hay mensajes')).toBeVisible()
    await a.page.getByLabel('Mensaje', { exact: true }).fill('Hola asistente')
    await a.page.getByRole('button', { name: 'Enviar' }).click()
    await expect(a.page.locator('.asst-msg.user', { hasText: 'Hola asistente' })).toBeVisible()
    await expect(a.page.locator('.asst-msg.assistant:not(.live)', { hasText: 'ok' })).toBeVisible({ timeout: 20000 })
    // insignia real del último turno (registro del motor), también tras el cierre del turno
    await expect(a.page.locator('.asst-badge.ok', { hasText: 'Restringida' })).toBeVisible({ timeout: 10000 })
    await a.page.screenshot({ path: path.join(process.cwd(), 'test-results', 'badge-ok.png') })
    await expect(a.page.getByRole('button', { name: 'Enviar' })).toBeVisible()
    await shot(a.page, 'asistente-6b-mensajes')
    await a.page.getByRole('button', { name: 'Detalles' }).click()
    await expect(a.page.locator('.asst-side')).toHaveCount(1)
    await a.page.keyboard.press('Escape')
    await expect(a.page.locator('.asst-side')).toHaveCount(0)
    await shot(a.page, 'asistente-6c-detalles-cerrados')
    await expect(a.page.locator('.asst-item', { hasText: 'Revisar arquitectura' }).getByText('2 mensajes')).toBeVisible()

    // segunda conversación, búsqueda y sin resultados
    await call(a.page, 'personal:conv-create', { title: 'Otra cosa' })
    await a.page.getByLabel('Buscar conversaciones').fill('arqui')
    await expect(a.page.locator('.asst-item')).toHaveCount(1)
    await a.page.getByLabel('Buscar conversaciones').fill('zzzz')
    await expect(a.page.getByText('Ninguna conversación coincide')).toBeVisible()
    await a.page.getByLabel('Buscar conversaciones').fill('')
    await expect(a.page.locator('.asst-item')).toHaveCount(2)

    // archivar y ver archivadas
    await a.page.locator('.asst-item', { hasText: 'Revisar arquitectura' }).click()
    await a.page.getByRole('button', { name: 'Detalles' }).click()
    await a.page.getByRole('button', { name: 'Archivar' }).click()
    await expect(a.page.locator('.asst-item')).toHaveCount(1)
    await a.page.getByRole('tab', { name: 'Archivadas' }).click()
    await expect(a.page.locator('.asst-item')).toHaveCount(1)
    await shot(a.page, 'asistente-7-archivadas')

    // persiste tras reiniciar
    const dir = a.dataDir
    await a.close(true)
    const b = await launchApp(dir)
    await pickProfile(b.page)
    await goTo(b.page, 'Asistente')
    await expect(b.page.locator('.asst-item')).toHaveCount(1)
    await b.page.getByRole('tab', { name: 'Archivadas' }).click()
    await expect(b.page.locator('.asst-item', { hasText: 'Revisar arquitectura' })).toBeVisible()
    // el historial sobrevive al reinicio y la conversación archivada no admite mensajes nuevos
    await b.page.locator('.asst-item', { hasText: 'Revisar arquitectura' }).click()
    await expect(b.page.locator('.asst-msg.user', { hasText: 'Hola asistente' })).toBeVisible()
    await expect(b.page.locator('.asst-msg.assistant', { hasText: 'ok' })).toBeVisible()
    await expect(b.page.locator('.asst-badge.ok', { hasText: 'Restringida' })).toBeVisible() // persiste tras reiniciar
    await b.page.screenshot({ path: path.join(process.cwd(), 'test-results', 'badge-restart.png') })
    await expect(b.page.getByText('Conversación archivada')).toBeVisible()
    await expect(b.page.getByLabel('Mensaje', { exact: true })).toHaveCount(0)
    await shot(b.page, 'asistente-8-tras-reiniciar')
    await b.close()
  } finally {
    fs.rmSync(proj, { recursive: true, force: true })
  }
})
