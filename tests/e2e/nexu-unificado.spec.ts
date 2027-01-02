import { expect, test } from '@playwright/test'
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { goTo, launchApp, shot } from './app'

// Hito 11/15: el mismo Nexu en la conversación de una tarea y en las generales. Proveedor SIMULADO (no ejercita Claude real).
const FAKE = `
const fs = require('fs'), path = require('path')
const argv = process.argv.slice(3)
if (argv.includes('--help')) { process.stdout.write('  --restricted\\n', () => process.exit(0)); return }
let stdin = '', done = false
process.stdin.on('data', (d) => {
  stdin += d
  if (done || !stdin.includes('\\n')) return
  done = true
  fs.appendFileSync(path.join(__dirname, 'nexu-capture.jsonl'), JSON.stringify({ argv, stdin }) + '\\n')
  const mode = argv[argv.indexOf('--permission-mode') + 1]
  let result = 'El saludo vive en src/a.ts.'
  if (mode === 'plan' && stdin.includes('JSON')) result = JSON.stringify({
    objective: 'Saludar al mundo', problem: 'El saludo es corto', files: [{ path: 'src/a.ts', action: 'modify', reason: 'cambia el texto' }],
    changes: ['Cambiar la constante'], risks: [], tests: [], criteria: ['El saludo cambia'], unknowns: [], components: [], dependencies: []
  })
  else if (mode === 'acceptEdits' && stdin.includes('APROBADO')) { fs.writeFileSync(path.join(process.cwd(), 'src', 'a.ts'), 'export const hi = "hola mundo"\\n'); result = 'Cambié la constante del saludo.' }
  process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: result }] }, session_id: 's' }) + '\\n')
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, session_id: 's' }) + '\\n', () => process.exit(0))
})
`

test('Nexu unificado: preguntar en solo lectura, planificar, aprobar y seguir en el mismo hilo', async () => {
  test.setTimeout(180_000)
  const a = await launchApp()
  const { page, dataDir } = a
  const call = <T = unknown,>(ch: string, ...args: unknown[]): Promise<T> => page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<T>
  fs.mkdirSync(path.join(process.cwd(), 'test-results'), { recursive: true })
  const proj = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'h11-proj-'))
  const git = (...g: string[]): string => execFileSync('git', g, { cwd: proj, encoding: 'utf8' }).replace(/\s+$/, '')
  try {
    fs.mkdirSync(path.join(proj, 'src'))
    fs.writeFileSync(path.join(proj, 'src', 'a.ts'), 'export const hi = "hola"\n')
    git('init', '-q')
    git('add', '-A')
    git('-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'c')
    const fake = path.join(dataDir, 'fake-nexu-cli.js')
    fs.writeFileSync(fake, FAKE)
    await call('settings:save', { personalAi: true, claudeCmd: `node "${fake}" claude` })
    await call('task:save', { id: 't1', title: 'Saludo', project: 'Demo', status: 'today' })
    const conv = await call<string>('chat:new', 't1')
    await call('chat:send', conv, 'hola')
    await goTo(page, 'Chats')
    await page.getByText('Saludo').first().click()
    await expect(page.locator('.msg.assistant:not(.live)').first()).toBeVisible({ timeout: 20000 })
    fs.rmSync(path.join(dataDir, 'nexu-capture.jsonl'), { force: true })

    // sin selector Consultar/Trabajar y con las tres intenciones
    await expect(page.getByRole('button', { name: 'Consultar', exact: true })).toHaveCount(0)
    for (const n of ['Preguntar', 'Editar', 'Planificar']) await expect(page.getByRole('radio', { name: n, exact: true })).toBeVisible()
    await expect(page.getByRole('radio', { name: 'Preguntar', exact: true })).toBeChecked()

    const box = page.locator('.composer textarea')
    await box.fill('¿dónde está el saludo?')
    await box.press('Enter')
    await expect(page.locator('.msg.assistant').last()).toContainText('src/a.ts', { timeout: 20000 })
    const capture = (): { argv: string[] }[] => fs.readFileSync(path.join(dataDir, 'nexu-capture.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const denied = capture()[0].argv.join(' ')
    expect(denied).toContain('--disallowedTools')
    for (const tool of ['Edit', 'Write', 'Bash']) expect(denied).toContain(tool)
    expect(git('status', '--porcelain')).toBe('')

    // Editar en una tarea sin carpetas: es un problema de permiso, no de modo
    await page.getByRole('radio', { name: 'Editar', exact: true }).click()
    await box.fill('cambia el saludo')
    await expect(page.locator('.asst-plan-why')).toContainText('no es el modo')
    // Planificar en la misma situación: se explica y no se envía
    await page.getByRole('radio', { name: 'Planificar', exact: true }).click()
    await expect(page.locator('.asst-plan-why')).toContainText('ninguna carpeta con permiso de escritura')
    // el aviso no puede comerse el hilo, ni en ventana grande ni en la mínima
    for (const [w, h] of [[2000, 1096], [900, 560], [1200, 780]]) {
      await a.app.evaluate(({ BrowserWindow }, [x, y]) => { const win = BrowserWindow.getAllWindows().find((v) => v.webContents.getURL().includes('index.html'))!; win.unmaximize(); win.setContentSize(x, y) }, [w, h])
      await page.waitForTimeout(400)
      const m = await page.evaluate(() => { const r = (s: string) => document.querySelector(s)!.getBoundingClientRect(); return { msgs: r('.chat-main .msgs').height, why: r('.chat-main .asst-plan-why').height, gap: r('.chat-main .composer').top - r('.chat-main .msgs').bottom, main: r('.chat-main').height, over: r('.chat-main .asst-plan-why').bottom - r('.chat-main').bottom } })
      console.log(w, h, JSON.stringify(m))
      expect(m.why, 'alto del aviso').toBeLessThan(90)
      // en la ventana mínima la cabecera ya deja muy poco alto: ahí basta con que el aviso sea una línea y nada se salga
      if (h >= 700) expect(m.msgs, 'alto del hilo').toBeGreaterThan(m.main * 0.35)
      else expect(m.why, 'aviso en una línea').toBeLessThan(36)
      expect(m.over, 'nada se sale de la columna').toBeLessThanOrEqual(1)
      await shot(page, 'h11-aviso-' + w)
    }
    await shot(page, 'h11-editar-sin-permiso')

    // basta con poner la carpeta en la tarea (aquí, en su «Entorno»): sin autorizarla ni explorarla a mano
    await call('task:save', { id: 't1', title: 'Saludo', project: 'Demo', status: 'today', launch: [{ id: 'l1', kind: 'folder', target: proj }] })
    await expect(page.locator('.asst-plan-why')).toHaveCount(0, { timeout: 30000 })
    const registered = await call<{ access: string }[]>('personal:projects')
    expect(registered.map((r) => r.access)).toEqual(['read']) // las demás conversaciones no ganan escritura

    await box.press('Enter')
    const card = page.locator('.plan-card').first()
    await expect(card.getByRole('status')).toHaveText('Esperando tu autorización', { timeout: 20000 })
    await expect(card).toContainText('Plan propuesto')
    expect(git('status', '--porcelain')).toBe('')
    await shot(page, 'h11-plan-por-aprobar')
    await card.getByRole('button', { name: 'Aprobar y aplicar cambios' }).click()
    await expect(card.getByRole('status')).toHaveText('Terminado', { timeout: 40000 })
    await expect(card).toContainText('Informe final')
    await expect(card.getByText('Aplicado como cambios sin confirmar')).toBeVisible({ timeout: 20000 })
    expect(git('status', '--porcelain')).toBe(' M src/a.ts')
    await shot(page, 'h11-informe-final')

    // Hito 12: lo que dices tras probarlo queda registrado y viaja con la siguiente pregunta
    await card.getByLabel('Qué viste al probarlo').fill('en la segunda pantalla sigue igual')
    await card.getByRole('button', { name: 'No funciona' }).click()
    await expect(card).toContainText('Dijiste que no funciona')
    await shot(page, 'h12-veredicto')

    // continuidad: la siguiente pregunta lleva el registro del plan
    await page.getByRole('radio', { name: 'Preguntar', exact: true }).click()
    await box.fill('¿qué cambiaste?')
    await box.press('Enter')
    const asked = (): string => fs.readFileSync(path.join(dataDir, 'nexu-capture.jsonl'), 'utf8').trim().split('\n').filter((l) => l.includes('qué cambiaste')).at(-1) ?? ''
    await expect.poll(asked, { timeout: 20000 }).toContain('Saludar al mundo')
    expect(asked()).toContain('NO funciona')

    // una preferencia se ofrece recordar en el mismo chat, sin ir a «Detalles»
    await expect(page.locator('.msg.assistant.live')).toHaveCount(0, { timeout: 20000 })
    await box.fill('Prefiero que me respondas con listas cortas y sin introducciones.')
    await box.press('Enter')
    const ask = page.locator('.learn-ask')
    await expect(ask).toContainText('listas cortas', { timeout: 20000 })
    await expect(ask).toBeInViewport()
    await shot(page, 'h12-recordar-tarea')
    await ask.getByRole('button', { name: 'Recordar' }).first().click()
    await expect(ask).toHaveCount(0)

    // la conversación de la tarea también aparece en el Asistente
    await goTo(page, 'Asistente')
    await expect(page.locator('.asst-item.task')).toHaveCount(1)
    await page.getByRole('button', { name: '＋ Nueva conversación' }).first().click()
    await page.getByRole('button', { name: 'Crear conversación' }).click()
    await expect(page.getByRole('radio', { name: 'Editar', exact: true })).toBeVisible()
    await shot(page, 'h11-general')

    // en una general, incluso con «Editar» marcado: «recuerda que…» no prepara un plan
    await page.getByRole('radio', { name: 'Editar', exact: true }).click()
    const general = page.locator('.asst-composer textarea')
    await general.fill('Recuerda que los viernes reviso las tareas pendientes.')
    await general.press('Enter')
    await expect(page.locator('.learn-ask')).toContainText('viernes', { timeout: 20000 })
    await expect(page.locator('.plan-card')).toHaveCount(0)
    // mismas filas de mensaje que en la tarea
    await expect(page.locator('.asst-msgs .mrow.user article.msg.user .mwho').first()).toHaveText('Tú')
    await expect(page.locator('.learn-ask').getByRole('button', { name: 'Recordar' })).toBeInViewport({ ratio: 1 })
    // los botones no quedan recortados dentro de la tarjeta
    expect(await page.locator('.learn-ask').evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
    await shot(page, 'h12-recordar-general')
  } finally {
    await a.close()
    fs.rmSync(proj, { recursive: true, force: true })
  }
})
