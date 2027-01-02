import { expect, test } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { goTo, launchApp, shot } from './app'

// Hito 1 · S3.6: explorar el conocimiento estructurado de un proyecto (archivos, símbolos, relaciones) y perder el acceso a mitad de navegación.
test('conocimiento: archivos, símbolos, relaciones con proveniencia y revocación durante la navegación', async () => {
  const a = await launchApp()
  const call = (ch: string, ...args: unknown[]) => a.page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const)
  const c = a.page.getByRole('button', { name: /Completo/ })
  if (await c.isVisible().catch(() => false)) await c.click()
  const base = path.join(process.cwd(), 'test-results', 'asst-kn')
  fs.mkdirSync(path.join(base, 'src'), { recursive: true })
  const proj = fs.mkdtempSync(path.join(base, 'p-'))
  try {
    fs.mkdirSync(path.join(proj, 'src'))
    fs.writeFileSync(path.join(proj, 'package.json'), '{"name":"demo"}')
    fs.writeFileSync(path.join(proj, 'src', 'a.ts'), "import { alfa } from './b'\nimport { x } from './nada'\nexport const uno = alfa\n")
    fs.writeFileSync(path.join(proj, 'src', 'b.ts'), 'export const alfa = 2\n')
    await call('settings:save', { personalAi: true })
    await goTo(a.page, 'Asistente')
    const p = (await call('personal:project-add', { path: proj, name: 'Proyecto conocimiento' })) as { id: number }
    await call('personal:pi-register', p.id)
    await call('personal:pi-scan', p.id, false)
    await expect.poll(async () => ((await call('personal:pi-repos')) as { state: string }[])[0]?.state, { timeout: 30000 }).toBe('updated')
    await call('personal:pi-analyze', p.id)
    await expect.poll(async () => ((await call('personal:pi-analyze-status', p.id)) as { running: boolean } | null)?.running === false, { timeout: 30000 }).toBe(true)

    await a.page.getByRole('button', { name: /Carpetas autorizadas/ }).click()
    await a.page.getByRole('button', { name: 'Conocimiento', exact: true }).click()
    // Hito 3: la pestaña inicial es el resumen; los archivos pasan a una pestaña
    await expect(a.page.getByTestId('kn-summary')).toBeVisible()
    await a.page.getByRole('dialog').getByRole('button', { name: 'Archivos', exact: true }).click()
    await expect(a.page.getByTestId('kn-files').getByRole('button', { name: 'src/a.ts' })).toBeVisible()
    await a.page.getByTestId('kn-files').getByRole('button', { name: 'src/a.ts' }).click()
    const detail = a.page.getByTestId('kn-detail')
    await expect(detail.getByText('no encontrada')).toBeVisible() // './nada' se muestra como incertidumbre, no como dependencia
    await expect(detail.getByRole('button', { name: 'src/b.ts' }).first()).toBeVisible()
    await expect(detail.getByText(/symbols v2/).first()).toBeVisible()
    await shot(a.page, 'conocimiento-1-archivo')
    // Hito 3: grafo de la vecindad (SVG) con alternativa accesible; lo no resuelto no se dibuja como arista
    await detail.getByRole('button', { name: 'Ver en el grafo' }).click()
    await expect(a.page.getByTestId('kn-graph')).toBeVisible()
    await expect(a.page.getByTestId('kn-graph').getByRole('img')).toBeVisible()
    await shot(a.page, 'conocimiento-1b-grafo')
    await a.page.getByRole('dialog').getByRole('button', { name: 'Aprendido', exact: true }).click()
    await expect(a.page.getByTestId('kn-learned')).toBeVisible()
    await a.page.getByRole('dialog').getByRole('button', { name: 'Archivos', exact: true }).click()
    await a.page.getByTestId('kn-files').getByRole('button', { name: 'src/a.ts' }).click()

    await a.page.getByRole('button', { name: 'Símbolos' }).click()
    await a.page.getByLabel('Nombre del símbolo').fill('alfa')
    await a.page.getByTestId('kn-symbols').getByRole('button', { name: 'alfa' }).click()
    await expect(a.page.getByTestId('kn-detail').getByText('Quién lo importa o reexporta (1)')).toBeVisible()
    await shot(a.page, 'conocimiento-2-simbolo')

    // revocar a mitad de navegación: la siguiente consulta se deniega y el diálogo se vacía
    await call('personal:project-set-access', p.id, 'none')
    await a.page.getByLabel('Nombre del símbolo').fill('alfa ')
    await expect(a.page.getByRole('alert')).toBeVisible()
    await expect(a.page.getByTestId('kn-symbols')).toHaveCount(0)
    await shot(a.page, 'conocimiento-3-revocado')
  } finally {
    await a.close().catch(() => {})
    fs.rmSync(proj, { recursive: true, force: true })
  }
})
