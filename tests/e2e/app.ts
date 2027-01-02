import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'fs'
import os from 'os'
import path from 'path'

const root = path.resolve(__dirname, '../..')

/** Abre la app compilada (out/) en modo de pruebas: datos temporales, sin sesión ni integraciones. */
export async function launchApp(reuseDir?: string): Promise<{ app: ElectronApplication; page: Page; dataDir: string; close: (keepData?: boolean) => Promise<void> }> {
  const dataDir = reuseDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'shutoki-e2e-'))
  const app = await electron.launch({
    // SHUTOKI_E2E_EXE: las mismas pruebas contra un ejecutable ya empaquetado
    ...(process.env.SHUTOKI_E2E_EXE ? { executablePath: process.env.SHUTOKI_E2E_EXE, args: [] } : { args: [root] }),
    cwd: root,
    env: { ...process.env, SHUTOKI_TEST: '1', SHUTOKI_DATA_DIR: dataDir, ELECTRON_ENABLE_LOGGING: '' } as Record<string, string>
  })
  // la ventana principal es la que carga la interfaz (puede haber otras auxiliares)
  const isMain = (u: string): boolean => u.includes('index.html')
  await app.firstWindow()
  const deadline = Date.now() + 30000
  let page = app.windows().find((w) => isMain(w.url()))
  while (!page && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200))
    page = app.windows().find((w) => isMain(w.url()))
  }
  if (!page) throw new Error('No se abrió la ventana principal.')
  await page.waitForSelector('#nav', { timeout: 30000 })
  // primer arranque (datos temporales): sale el selector de perfil a pantalla completa y bloquea los clics hasta elegir uno
  const full = page.locator('.mode-pick').getByRole('button', { name: /Completo/ })
  if (await full.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) {
    await full.click()
    await page.locator('.mode-pick').waitFor({ state: 'detached', timeout: 5000 })
  }
  const close = async (keepData = false): Promise<void> => {
    await app.close().catch(() => undefined)
    if (!keepData) fs.rmSync(dataDir, { recursive: true, force: true })
  }
  return { app, page, dataDir, close }
}

/** Abre una sección del menú lateral por su nombre visible (p. ej. «Equipo»). */
export async function goTo(page: Page, name: string): Promise<void> {
  await page.locator('#nav').getByRole('button', { name, exact: true }).click()
}

export const shotsDir = path.join(root, 'test-results', 'screens')
export async function shot(page: Page, name: string): Promise<string> {
  fs.mkdirSync(shotsDir, { recursive: true })
  const file = path.join(shotsDir, `${name}.png`)
  await page.screenshot({ path: file })
  return file
}
