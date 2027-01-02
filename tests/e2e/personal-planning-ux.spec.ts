import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { goTo, launchApp } from './app'

// Hito 5: disponibilidad de «Planificar cambio», permiso opcional de escritura y distribución del chat. Todo el flujo
// se hace POR LA INTERFAZ (las llamadas IPC solo preparan la carpeta o comprueban la barrera de main). Proveedor SIMULADO.
const FAKE = `
const fs = require('fs'), path = require('path')
const argv = process.argv.slice(3)
if (argv.includes('--help')) { process.stdout.write('  --restricted\\n', () => process.exit(0)); return }
let stdin = '', done = false
process.stdin.on('data', (d) => {
  stdin += d
  if (done || !stdin.includes('\\n')) return
  done = true
  const mode = argv[argv.indexOf('--permission-mode') + 1]
  let result = 'Respuesta larga. ' + 'El proyecto organiza sus módulos por dominio. '.repeat(12) + 'identificadorSinEspacios'.repeat(12)
  if (mode === 'plan' && stdin.includes('JSON')) result = JSON.stringify({
    objective: 'Unificar el saludo de bienvenida en todas las pantallas de la aplicación y documentar la convención resultante',
    problem: 'El saludo está repetido', files: [{ path: 'src/a.ts', action: 'modify', reason: 'cambia el texto' }],
    changes: ['Cambiar la constante'], risks: [], tests: [], criteria: ['El saludo cambia'], unknowns: [], components: [], dependencies: []
  })
  else if (mode === 'acceptEdits') fs.writeFileSync(path.join(process.cwd(), 'src', 'a.ts'), 'export const hi = "hola mundo"\\n')
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, session_id: 's' }) + '\\n', () => process.exit(0))
})
`

const shots = path.join(process.cwd(), 'test-results', 'h5')

/** Medidas de lo que antes fallaba: ancho útil de la caja, título sin partir letra a letra y sin scroll horizontal. */
async function layout(page: Page): Promise<{ textarea: number; thread: number; side: number; title: number; msgs: number; buttonsRow: number; overflow: string[] }> {
  return page.evaluate(() => {
    const w = (s: string): number => Math.round(document.querySelector(s)?.getBoundingClientRect().width ?? 0)
    const overflow = ['.asst', '.asst-conv', '.asst-thread', '.asst-msgs', '.asst-composer', '.asst-side', '.plan-card']
      .filter((s) => [...document.querySelectorAll(s)].some((e) => e.scrollWidth > e.clientWidth + 1))
    const msgs = Math.round(document.querySelector('.asst-msgs')?.getBoundingClientRect().height ?? 0)
    const buttonsRow = new Set([...document.querySelectorAll('.asst-send .btn')].map((b) => Math.round(b.getBoundingClientRect().top))).size
    return { textarea: w('.asst-composer textarea'), thread: w('.asst-thread'), side: w('.asst-side'), title: w('.plan-toggle'), msgs, buttonsRow, overflow }
  })
}

test('planificación: disponibilidad real, permiso opcional, flujo por la interfaz y diseño adaptable', async () => {
  test.setTimeout(180_000)
  fs.mkdirSync(shots, { recursive: true })
  const a = await launchApp()
  const { page, app, dataDir } = a
  const call = <T = unknown,>(ch: string, ...args: unknown[]): Promise<T> => page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>
  const proj = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'h5-proj-'))
  const git = (...g: string[]): string => execFileSync('git', g, { cwd: proj, encoding: 'utf8' }).replace(/\s+$/, '')
  try {
    fs.mkdirSync(path.join(proj, 'src'))
    fs.writeFileSync(path.join(proj, 'src', 'a.ts'), 'export const hi = "hola"\n')
    git('init', '-q')
    git('add', '-A')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'c')
    const fake = path.join(dataDir, 'fake-plan-cli.js')
    fs.writeFileSync(fake, FAKE)
    await call('settings:save', { personalAi: true, claudeCmd: `node "${fake}" claude` })
    await call('personal:project-add', { path: proj, name: 'Demo' })
    await goTo(page, 'Asistente')

    // ── conversación SIN preparar el proyecto ──
    await page.getByRole('button', { name: '＋ Nueva conversación' }).first().click()
    await page.getByPlaceholder('Se completa con tu primer mensaje').fill('Revisión del saludo')
    await page.getByRole('checkbox', { name: /Demo/ }).check()
    await expect(page.getByRole('checkbox', { name: /Permitir aplicar planes/ })).toHaveCount(0) // carpeta sin cambios permitidos
    await page.getByRole('button', { name: 'Crear conversación' }).click()
    const planBtn = page.getByRole('button', { name: 'Enviar' })
    const intent = (name: string) => page.getByRole('radio', { name, exact: true }).click()
    await intent('Planificar')
    const why = page.locator('#asst-plan-why')
    await page.getByLabel('Mensaje', { exact: true }).fill('cambia el saludo')
    await expect(why).toContainText('no está preparado para análisis')
    await expect(planBtn).toBeDisabled()
    const convId = (await call<{ id: string }[]>('personal:convs'))[0].id
    await expect(call('personal:plan-create', convId, 'cambia el saludo')).rejects.toThrow(/no está preparado para análisis/)
    await page.screenshot({ path: path.join(shots, '1-sin-preparar.png') })

    // ── preparar, sin explorar y explorar, desde el diálogo que ya existía ──
    await why.getByRole('button', { name: 'Abrir carpetas autorizadas' }).click()
    await page.getByRole('button', { name: 'Preparar para análisis' }).click()
    await page.getByRole('button', { name: 'Listo' }).click()
    await expect(why).toContainText('todavía no se ha explorado')
    await expect(planBtn).toBeDisabled()
    await why.getByRole('button', { name: 'Abrir carpetas autorizadas' }).click()
    await page.getByRole('button', { name: 'Explorar', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Actualizar' })).toBeVisible({ timeout: 20000 })
    await page.getByLabel('Acceso de Demo').selectOption({ label: 'Lectura y cambios supervisados' })
    await page.getByRole('button', { name: 'Listo' }).click()
    await page.getByLabel('Mensaje', { exact: true }).fill('cambia el saludo')
    await expect(planBtn).toBeEnabled()
    await expect(why).toHaveCount(0)

    // ── detalles (modal): capacidades reales, sin el texto antiguo ──
    const side = page.locator('.asst-side')
    await page.getByRole('button', { name: 'Detalles' }).click()
    await expect(page.getByText(/reservado: hoy solo se lee/)).toHaveCount(0)
    await expect(side).toContainText('No permitido en esta conversación')
    const allow = side.getByRole('checkbox', { name: 'Permitir aplicar planes' })
    await expect(allow).not.toBeChecked() // por defecto nunca hay escritura
    await page.keyboard.press('Escape')

    // ── mensajes largos y plan sin permiso ──
    await intent('Preguntar')
    await page.getByRole('button', { name: 'Enviar' }).click()
    await expect(page.locator('.asst-msg.assistant:not(.live)')).toBeVisible({ timeout: 20000 })
    await page.getByLabel('Mensaje', { exact: true }).fill('cambia el saludo')
    await intent('Planificar')
    await planBtn.click()
    const card = page.locator('.plan-card').first()
    await expect(card.getByRole('status')).toHaveText('Esperando tu autorización', { timeout: 20000 })
    await expect(card).toContainText('activa «Permitir aplicar planes»')
    await expect(card.getByRole('button', { name: 'Aprobar y aplicar cambios' })).toBeDisabled()

    // ── tamaños de ventana, con el panel abierto y cerrado ──
    await page.getByLabel('Mensaje', { exact: true }).fill('siguiente cambio')
    const measures: Record<string, Awaited<ReturnType<typeof layout>>> = {}
    for (const [name, width, height] of [['defecto', 1200, 780], ['minima', 900, 560], ['amplia', 1700, 950]] as const) {
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html'))!
        win.unmaximize()
        win.setContentSize(w, h)
      }, [width, height] as const)
      await page.waitForTimeout(400)
      await card.scrollIntoViewIfNeeded()
      measures[name] = await layout(page)
      await page.screenshot({ path: path.join(shots, `2-${name}.png`) })
    }
    console.log(JSON.stringify(measures))
    for (const [key, m] of Object.entries(measures)) {
      expect(m.overflow, key).toEqual([])
      expect(m.textarea, `${key}: caja de mensaje`).toBeGreaterThanOrEqual(230)
      expect(m.title, `${key}: título del plan`).toBeGreaterThanOrEqual(160)
      expect(m.msgs, `${key}: alto útil del hilo`).toBeGreaterThanOrEqual(150)
      expect(m.buttonsRow, `${key}: los botones van juntos`).toBe(1)
    }

    // ── permiso explícito → aprobar → ejecutar en copia → diff → aplicar ──
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html'))!.setContentSize(1200, 780))
    await page.getByRole('button', { name: 'Detalles' }).click()
    await allow.click() // se marca cuando main confirma el permiso
    await expect(allow).toBeChecked()
    await expect(side).toContainText('Permitido: cada plan que apruebes')
    await page.keyboard.press('Escape')
    await expect(card.getByRole('button', { name: 'Aprobar y aplicar cambios' })).toBeEnabled()
    await card.getByRole('button', { name: 'Aprobar y aplicar cambios' }).click()
    await expect(card.getByRole('status')).toHaveText('Terminado', { timeout: 30000 })
    await expect(card.getByText('Aplicado como cambios sin confirmar')).toBeVisible({ timeout: 20000 })
    expect([git('status', '--porcelain'), git('diff', '--cached', '--name-only')]).toEqual([' M src/a.ts', ''])

    // ── revocación y desactivación ──
    await page.getByRole('button', { name: /Carpetas autorizadas/ }).click()
    await page.getByLabel('Acceso de Demo').selectOption({ label: 'Sin acceso' })
    await page.getByRole('button', { name: 'Listo' }).click()
    await page.getByLabel('Mensaje', { exact: true }).fill('otro cambio')
    await expect(why).toContainText('no está disponible')
    await expect(planBtn).toBeDisabled()
    await expect(call('personal:plan-create', convId, 'otro cambio')).rejects.toThrow()
    await page.screenshot({ path: path.join(shots, '4-revocado.png') })
    await call('settings:save', { personalAi: false })
    await expect(page.getByText('El asistente personal está desactivado')).toBeVisible()
    await expect(call('personal:plan-create', convId, 'otro cambio')).rejects.toThrow(/desactivada/)
  } finally {
    await a.close()
    fs.rmSync(proj, { recursive: true, force: true })
  }
})
