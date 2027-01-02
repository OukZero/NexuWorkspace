import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import { shot } from './app'

// Puerta de acceso con un Supabase SIMULADO: sin autorización no se entra y quitarla expulsa.
test('acceso: solo entra quien está en la lista', async () => {
  test.setTimeout(150_000)
  const allowed = new Set(['si@x.test'])
  let token = 0
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      const send = (status: number, json: unknown): void => void (res.writeHead(status, { 'content-type': 'application/json' }), res.end(JSON.stringify(json)))
      const url = new URL(req.url!, 'http://x')
      const who = (s = ''): string => s.split('|')[1] ?? ''
      if (url.pathname === '/auth/v1/token') {
        const b = JSON.parse(body)
        const email = url.searchParams.get('grant_type') === 'password' ? b.email : who(b.refresh_token)
        return send(200, { access_token: `a${++token}|${email}`, refresh_token: `r${token}|${email}`, expires_in: 3600, user: { email } })
      }
      if (url.pathname === '/rest/v1/app_access') return send(200, allowed.has(who(req.headers.authorization)) ? [{ active: true, expires_at: null }] : [])
      send(200, {})
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shutoki-acc-'))
  const env = {
    ...process.env, SHUTOKI_DATA_DIR: dataDir, SHUTOKI_AUTH: 'on', SHUTOKI_AUTH_PROVIDER: 'supabase',
    SHUTOKI_SUPABASE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}`, SHUTOKI_SUPABASE_KEY: 'anon'
  } as Record<string, string>
  delete env['SHUTOKI_TEST']
  const root = path.resolve(__dirname, '../..')
  let app: ElectronApplication | undefined
  const open = async (): Promise<Page> => {
    app = await electron.launch({ args: [root], cwd: root, env })
    await app.firstWindow()
    await expect.poll(() => app!.windows().some((w) => w.url().includes('index.html')), { timeout: 30_000 }).toBe(true)
    return app.windows().find((w) => w.url().includes('index.html'))!
  }
  try {
    let page = await open()
    await expect(page.locator('.login-card')).toBeVisible({ timeout: 30_000 })
    // sin sesión el proceso principal no responde a nada más que al acceso
    await expect(page.evaluate(() => (window as any).api.call('state'))).rejects.toThrow('Inicia sesión')
    // sin marco de Windows: los botones propios funcionan ya en la pantalla de acceso
    await page.getByRole('button', { name: 'Maximizar' }).click()
    await expect(page.getByRole('button', { name: 'Restaurar' })).toBeVisible()
    await page.getByRole('button', { name: 'Restaurar' }).click()
    await expect(page.getByRole('button', { name: 'Maximizar' })).toBeVisible()
    const enter = async (email: string): Promise<void> => {
      await page.locator('.login-card input[type=email]').fill(email)
      await page.locator('.login-card input[type=password]').fill('clave-de-prueba')
      await page.getByRole('button', { name: 'Entrar' }).click()
    }
    await enter('no@x.test')
    await expect(page.locator('.login-msg.err')).toContainText('no tiene acceso')
    await shot(page, 'acceso-denegado')
    await enter('si@x.test')
    await expect(page.locator('.login-card')).toHaveCount(0, { timeout: 30_000 })
    await app!.close()

    // la sesión se recuerda
    page = await open()
    await expect(page.locator('.login-card')).toHaveCount(0, { timeout: 30_000 })
    await expect(page.locator('.winbar')).toBeVisible()
    await page.waitForTimeout(1500)
    await shot(page, 'acceso-dentro')
    await app!.close()

    // quitado de la lista: al volver a abrir queda fuera
    allowed.clear()
    page = await open()
    await expect(page.locator('.login-msg.err')).toContainText('desactivado o revocado', { timeout: 30_000 })
  } finally {
    await app?.close().catch(() => undefined)
    server.close()
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
})
