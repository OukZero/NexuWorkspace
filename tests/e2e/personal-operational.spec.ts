import { expect, test, type Page } from '@playwright/test'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { goTo, launchApp, shot } from './app'

// Hito 7: los datos actuales de la app llegan al proveedor (simulado) sin carpetas autorizadas y sin aprendizaje previo.
const fixtures = path.join(__dirname, 'fixtures')
const call = (p: Page, ch: string, ...args: unknown[]) => p.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('datos operativos en el chat y en el asistente, con supervisión del aprendizaje', async () => {
  test.setTimeout(240000)
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'shutoki-fake-cli-'))
  for (const f of fs.readdirSync(fixtures)) fs.copyFileSync(path.join(fixtures, f), path.join(bin, f))
  fs.rmSync(path.join(bin, 'capture.jsonl'), { force: true })
  const capture = path.join(bin, 'capture.jsonl')
  const captured = (): any[] => (fs.existsSync(capture) ? fs.readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'shutoki-proj-'))
  const a = await launchApp()
  const p = a.page
  /** Envía y devuelve el texto que recibió el proveedor. */
  const sent = async (channel: string, convId: string, msg: string, provider = 'claude'): Promise<string> => {
    const before = captured().length
    await call(p, channel, convId, msg)
    await expect.poll(() => captured().length, { timeout: 45000 }).toBeGreaterThan(before)
    await sleep(1200)
    const rec = captured()[before]
    return provider === 'copilot' ? rec.argv[rec.argv.indexOf('-p') + 1] : rec.stdin
  }
  try {
    await call(p, 'settings:save', { claudeCmd: `node "${path.join(bin, 'fake-cli.js')}" claude`, geminiCmd: `node "${path.join(bin, 'fake-cli.js')}" gemini`, copilotCmd: path.join(bin, 'fake-copilot.ps1'), personalAi: true })
    await call(p, 'task:save', { id: 't1', title: 'Cerrar el informe trimestral', project: 'Nexu', priority: 'high', status: 'today', folder: proj })
    await call(p, 'task:save', { id: 't2', title: 'Migrar la pasarela', project: 'Fintoc', status: 'next', folder: proj })

    // chat de tareas: los tres proveedores reciben los datos actuales
    for (const provider of ['claude', 'gemini', 'copilot'] as const) {
      const conv = (await call(p, 'chat:new', 't1')) as string
      await call(p, 'chat:config', conv, { provider })
      const prompt = await sent('chat:send', conv, '¿Qué tareas tengo pendientes?', provider)
      expect(prompt).toContain('Datos actuales de NexuWorkspace')
      expect(prompt).toContain('Cerrar el informe trimestral')
      expect(prompt).toContain('Migrar la pasarela')
    }
    // una pregunta general no consulta nada
    const plain = (await call(p, 'chat:new', 't1')) as string
    expect(await sent('chat:send', plain, '¿Qué es un closure?')).not.toContain('Datos actuales de NexuWorkspace')

    // asistente, sin carpetas autorizadas: la tarea creada justo antes ya aparece
    await goTo(p, 'Asistente')
    await p.getByRole('button', { name: '＋ Nueva conversación' }).first().click()
    const dlg = p.getByRole('dialog')
    await dlg.getByRole('textbox').first().fill('Mi trabajo')
    await dlg.getByRole('button', { name: /Crear/ }).click()
    await call(p, 'task:save', { id: 't3', title: 'Tarea recién creada', project: 'Nexu', status: 'next' })
    let before = captured().length
    await p.getByRole('textbox', { name: 'Mensaje' }).fill('¿Tengo tareas vencidas?')
    await p.getByRole('button', { name: 'Enviar' }).click()
    await expect.poll(() => captured().length, { timeout: 45000 }).toBeGreaterThan(before)
    const due: string = captured()[before].stdin
    expect(due).toContain('no guarda fecha de vencimiento')
    expect(due).toContain('Tarea recién creada')
    await expect(p.locator('.asst-sources')).toContainText('Datos consultados', { timeout: 20000 })
    await shot(p, 'h7-1-datos-consultados')

    // aprendizaje: se propone, no se confirma solo; el usuario modifica y confirma, y rechaza otra
    before = captured().length
    await p.getByRole('textbox', { name: 'Mensaje' }).fill('Mi objetivo es publicar la aplicación en marzo. Tengo experiencia en TypeScript.')
    await p.getByRole('button', { name: 'Enviar' }).click()
    await expect.poll(() => captured().length, { timeout: 45000 }).toBeGreaterThan(before)
    let pending: any[] = []
    await expect.poll(async () => (pending = (await call(p, 'personal:pk-proposals', 'pending')) as any[]).length).toBe(2)
    expect((await call(p, 'personal:facts', {})) as any[]).toHaveLength(0)
    const goal = pending.find((x) => x.kind === 'goal')
    const skill = pending.find((x) => x.kind === 'skill')
    await call(p, 'personal:pk-resolve', goal.id, 'confirm', { text: 'Mi objetivo es publicar Nexu en marzo.' })
    await call(p, 'personal:pk-resolve', skill.id, 'reject')
    const facts = (await call(p, 'personal:facts', {})) as any[]
    expect(facts).toHaveLength(1)
    expect(facts[0]).toMatchObject({ status: 'confirmed', value: 'Mi objetivo es publicar Nexu en marzo.' })
    expect(await call(p, 'personal:pk-proposals', 'pending')).toHaveLength(0)

    // exclusiones: lo excluido no sale del equipo
    await call(p, 'personal:exclusion-add', { kind: 'project', value: 'Fintoc' })
    const conv2 = (await call(p, 'chat:new', 't1')) as string
    const after = await sent('chat:send', conv2, '¿Qué tareas tengo pendientes?')
    expect(after).toContain('Cerrar el informe trimestral')
    expect(after).not.toContain('Migrar la pasarela')

    // desactivado: no se consulta ni se envía nada
    await call(p, 'settings:save', { personalAi: false })
    const conv3 = (await call(p, 'chat:new', 't1')) as string
    expect(await sent('chat:send', conv3, '¿Qué tareas tengo pendientes?')).not.toContain('Datos actuales de NexuWorkspace')
  } finally {
    await a.close()
    fs.rmSync(proj, { recursive: true, force: true })
    fs.rmSync(bin, { recursive: true, force: true })
  }
})
