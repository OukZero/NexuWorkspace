import { expect, test } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { goTo, launchApp, shot } from './app'

// Hito 15: «Editar» directo sin Git, confirmación antes de reemplazar, planes en su sitio dentro del hilo y selectores.
// Proveedor SIMULADO (no ejercita Claude real): habla el mismo protocolo de permisos (control_request) que el CLI.
const FAKE = `
const fs = require('fs'), path = require('path')
const argv = process.argv.slice(3)
if (argv.includes('--help')) { process.stdout.write('  --restricted\\n', () => process.exit(0)); return }
const say = (o, then) => process.stdout.write(JSON.stringify(o) + '\\n', then)
const done = (result) => say({ type: 'assistant', message: { content: [{ type: 'text', text: result }] }, session_id: 's' }, () => say({ type: 'result', subtype: 'success', is_error: false, result, session_id: 's' }, () => process.exit(0)))
let queue = [], started = false
const next = () => queue.length ? say({ type: 'control_request', request_id: 'r' + queue.length, request: { subtype: 'can_use_tool', tool_name: queue[0][0], input: queue[0][1] } }) : done('Terminé de editar.')
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type === 'control_response') {
    const [tool, input] = queue.shift()
    if (m.response.response.behavior === 'allow') { fs.mkdirSync(path.dirname(input.file_path), { recursive: true }); fs.writeFileSync(input.file_path, input.content) }
    return next()
  }
  if (started) return
  started = true
  const text = JSON.stringify(m.message.content)
  fs.appendFileSync(path.join(__dirname, 'modes-capture.jsonl'), JSON.stringify({ argv, text }) + '\\n')
  const root = process.cwd()
  if (argv.includes('--permission-prompt-tool') && text.includes('ESQUELETO')) { queue = [['Write', { file_path: path.join(root, 'api', 'README.md'), content: '# api' }], ['Write', { file_path: path.join(root, 'api', 'src', 'index.ts'), content: 'export {}' }]]; return next() }
  if (argv.includes('--permission-prompt-tool') && text.includes('REEMPLAZA')) { queue = [['Write', { file_path: path.join(root, 'existente.txt'), content: 'pisado' }]]; return next() }
  const mode = argv[argv.indexOf('--permission-mode') + 1]
  if (mode === 'plan' && text.includes('JSON')) return done(JSON.stringify({ objective: 'Plan ' + (text.includes('SEGUNDO') ? 'segundo' : 'primero'), problem: 'x', files: [{ path: 'existente.txt', action: 'modify', reason: 'x' }], changes: ['x'], risks: [], tests: [], criteria: ['x'], unknowns: [], components: [], dependencies: [] }))
  if (mode === 'acceptEdits') { fs.writeFileSync(path.join(root, 'existente.txt'), 'cambiado por el plan'); return done('Cambiado.') }
  done('Respuesta.')
})
`

test('Editar sin Git, reemplazo confirmado, planes en orden y selectores', async () => {
  test.setTimeout(240_000)
  fs.mkdirSync(path.join(process.cwd(), 'test-results'), { recursive: true })
  // carpeta SIN Git: no puede estar en el temporal (AppData está protegida), así que Git no debe ver el repositorio de arriba
  process.env.GIT_CEILING_DIRECTORIES = path.join(process.cwd(), 'test-results')
  const proj = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'h15-proj-'))
  let a = await launchApp()
  const dataDir = a.dataDir

  const call = <T = unknown,>(ch: string, ...args: unknown[]): Promise<T> => a.page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>
  const captures = (): { argv: string[]; text: string }[] => fs.readFileSync(path.join(dataDir, 'modes-capture.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  /** El hilo tal como se ve: mensajes del usuario y tarjetas de plan, en orden. */
  const thread = (): Promise<string[]> => a.page.evaluate(() => [...document.querySelectorAll('.chat-main .msgs .msg.user, .chat-main .msgs .plan-card')].map((e) => (e.classList.contains('plan-card') ? 'plan: ' + (e.textContent!.match(/Plan (primero|segundo)/)?.[0] ?? '?') : e.textContent!.match(/m\d/)?.[0] ?? e.textContent!)))
  try {
    fs.writeFileSync(path.join(proj, 'existente.txt'), 'original')
    const fake = path.join(dataDir, 'fake-modes-cli.js')
    fs.writeFileSync(fake, FAKE)
    await call('settings:save', { personalAi: true, claudeCmd: `node "${fake}" claude` })
    await call('task:save', { id: 't1', title: 'Esqueleto', project: 'Demo', status: 'today', launch: [{ id: 'l1', kind: 'folder', target: proj }] })
    await call('chat:new', 't1')
    let page = a.page
    await goTo(page, 'Chats')
    await page.getByText('Esqueleto').first().click()
    const box = page.locator('.composer textarea')
    const idle = (): Promise<void> => expect(page.locator('.msg.assistant.live')).toHaveCount(0, { timeout: 20000 })
    const mode = (n: string) => page.getByRole('radio', { name: n, exact: true })
    const send = async (text: string): Promise<void> => {
      await box.fill(text)
      await box.press('Enter')
      await expect(box).toHaveValue('')
    }

    // ── teclado: el grupo de modos se recorre con flechas y nunca arranca en «Editar» ──
    await expect(mode('Preguntar')).toBeChecked()
    await mode('Preguntar').focus()
    await page.keyboard.press('ArrowRight')
    await expect(mode('Editar')).toBeChecked()

    // ── elegir y enviar al instante: sale con «Editar», crea carpetas y archivos sin Git y sin ejecutar nada ──
    await send('m1 reconstruye el ESQUELETO')
    await expect.poll(() => fs.existsSync(path.join(proj, 'api', 'src', 'index.ts')), { timeout: 20000 }).toBe(true)
    await idle()
    await expect(page.locator('.msg.system').last()).toContainText('comprobado en disco')
    await expect(page.locator('.msg.user .mmode').last()).toHaveText('Editar')
    const edit = captures().at(-1)!
    expect(edit.text).toContain('Modo de ESTE mensaje: «Editar»')
    expect(edit.argv).toContain('--restricted')
    expect(edit.argv.join(' ')).toContain('Bash')
    expect(fs.existsSync(path.join(proj, '.git'))).toBe(false)

    // ── reemplazar un archivo existente pide confirmación; rechazar lo deja igual ──
    await send('m2 REEMPLAZA el archivo')
    await expect(page.locator('.perm')).toContainText('existente.txt', { timeout: 20000 })
    await shot(page, 'h15-confirmar-reemplazo')
    await page.locator('.perm').getByRole('button', { name: 'Rechazar' }).click()
    await idle()
    expect(fs.readFileSync(path.join(proj, 'existente.txt'), 'utf8')).toBe('original')
    await expect(page.locator('.msg.system').last()).toContainText('No autorizaste')

    // ── Preguntar después de Editar: el modo no se arrastra ──
    await mode('Preguntar').click()
    await send('m3 explica')
    await idle()
    expect(captures().at(-1)!.text).toContain('Modo de ESTE mensaje: «Preguntar»')
    expect(captures().at(-1)!.argv).not.toContain('--permission-prompt-tool')

    // ── dos planes: cada tarjeta queda bajo su mensaje; lo nuevo, debajo ──
    await mode('Planificar').click()
    const cards = page.locator('.plan-card')
    await send('m4 cambia el archivo')
    await expect(cards.first().getByRole('status')).toHaveText('Esperando tu autorización', { timeout: 30000 })
    await send('m5 SEGUNDO cambio')
    await expect(cards.nth(1).getByRole('status')).toHaveText('Esperando tu autorización', { timeout: 30000 })
    await mode('Preguntar').click()
    await send('m6 sigo preguntando')
    await idle()
    const expected = ['m1', 'm2', 'm3', 'm4', 'plan: Plan primero', 'm5', 'plan: Plan segundo', 'm6']
    expect(await thread()).toEqual(expected)

    // rechazar y ejecutar no mueven las tarjetas; tampoco un mensaje mientras se ejecuta
    await cards.nth(0).getByRole('button', { name: 'Rechazar' }).click()
    await expect(cards.nth(0).getByRole('status')).toHaveText('Rechazado', { timeout: 20000 })
    await cards.nth(1).getByRole('button', { name: 'Aprobar y aplicar cambios' }).click()
    await send('m7 mientras tanto')
    await expect(cards.nth(1).getByRole('status')).toHaveText('Terminado', { timeout: 60000 })
    await idle()
    expect(await thread()).toEqual([...expected, 'm7'])
    // carpeta sin Git: el plan aprobado se aplica y en la carpeta no se inicializa nada
    await expect(cards.nth(1).getByText('Aplicado como cambios sin confirmar')).toBeVisible({ timeout: 30000 })
    expect(fs.readFileSync(path.join(proj, 'existente.txt'), 'utf8')).toBe('cambiado por el plan')
    expect(fs.existsSync(path.join(proj, '.git'))).toBe(false)
    await shot(page, 'h15-hilo-planes')

    // ── selector de proveedor y modelo: desplegable, teclado y estados ──
    await page.locator('.mp-trigger').click()
    const pop = page.locator('.mp-pop')
    await expect(pop.getByRole('radio', { name: /Claude/ }).first()).toBeChecked()
    await expect(pop).toContainText('abre una conversación nueva')
    await pop.getByRole('radio', { name: /haiku/i }).first().focus()
    await page.keyboard.press('ArrowDown')
    await shot(page, 'h15-selector-modelo')
    await pop.getByRole('radio', { name: /^haiku/ }).click()
    await expect(page.locator('.mp-trigger')).toContainText('haiku')
    await send('m8 con otro modelo')
    await idle()
    expect(captures().at(-1)!.argv).toContain('haiku')
    await expect(mode('Preguntar')).toBeChecked()

    // ── tamaños de ventana ──
    for (const [w, h] of [[1200, 780], [900, 560]]) {
      await a.app.evaluate(({ BrowserWindow }, [x, y]) => { const win = BrowserWindow.getAllWindows().find((v) => v.webContents.getURL().includes('index.html'))!; win.unmaximize(); win.setContentSize(x, y) }, [w, h])
      await page.waitForTimeout(400)
      const over = await page.evaluate(() => { const main = document.querySelector('.chat-main')!.getBoundingClientRect(); return Math.max(...['.composer', '.mp-trigger', '.nx-seg'].map((s) => { const r = document.querySelector('.chat-main ' + s)!.getBoundingClientRect(); return Math.max(r.right - main.right, r.bottom - main.bottom) })) })
      expect(over, `${w}x${h}`).toBeLessThanOrEqual(1)
      await shot(page, `h15-compositor-${w}`)
    }

    // ── cerrar y volver a abrir: mismo orden, sin duplicados ──
    const before = await thread()
    await a.close(true)
    a = await launchApp(dataDir)
    page = a.page
    await goTo(page, 'Chats')
    await page.getByText('Esqueleto').first().click()
    await expect(page.locator('.plan-card')).toHaveCount(2, { timeout: 20000 })
    expect(await thread()).toEqual(before)
  } finally {
    await a.close()
    fs.rmSync(proj, { recursive: true, force: true })
  }
})
