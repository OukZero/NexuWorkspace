import { expect, test, type Page } from '@playwright/test'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { goTo, launchApp, shot } from './app'

// Hito 9: proyecto Java → cambios y pruebas registrados en un chat → aprendizaje con su nivel de evidencia → otra tarea lo
// recupera → novedad de Spring Boot relacionada por el pom.xml. Sin internet: OSV no se llega a consultar.
const fixtures = path.join(__dirname, 'fixtures')
const call = (p: Page, ch: string, ...args: unknown[]) => p.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('continuidad y aprendizaje verificable en un proyecto Java', async () => {
  test.setTimeout(300000)
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'shutoki-fake-cli-'))
  for (const f of fs.readdirSync(fixtures)) fs.copyFileSync(path.join(fixtures, f), path.join(bin, f))
  const capture = path.join(bin, 'capture.jsonl')
  fs.rmSync(capture, { force: true })
  const captured = (): any[] => (fs.existsSync(capture) ? fs.readFileSync(capture, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  fs.mkdirSync(path.join(__dirname, '../../test-results'), { recursive: true })
  const proj = fs.mkdtempSync(path.join(__dirname, '../../test-results/h9-proj-'))
  const pom =
    '<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>3.2.1</version></parent>' +
    '<dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency></dependencies></project>'
  fs.writeFileSync(path.join(proj, 'pom.xml'), pom)

  let a = await launchApp()
  let p = a.page
  const sent = async (convId: string, msg: string): Promise<string> => {
    const before = captured().length
    await call(p, 'chat:send', convId, msg)
    const mine = (): string | undefined => captured().slice(before).map((r) => r.stdin as string).find((x) => x?.includes(msg))
    await expect.poll(() => !!mine(), { timeout: 45000 }).toBe(true)
    await sleep(1500)
    return mine()!
  }
  try {
    await call(p, 'settings:save', { claudeCmd: `node "${path.join(bin, 'fake-cli.js')}" claude`, personalAi: true })
    await goTo(p, 'Asistente')
    const project = (await call(p, 'personal:project-add', { path: proj, name: 'Servicio Java' })) as { id: number }
    await call(p, 'personal:pi-register', project.id)
    await call(p, 'personal:pi-scan', project.id, false)
    await expect.poll(async () => ((await call(p, 'personal:pi-repos')) as { state: string }[])[0]?.state, { timeout: 30000 }).toBe('updated')

    await call(p, 'task:save', { id: 't1', title: 'Reintentos del cliente de pagos', project: 'Servicio Java', status: 'today', folder: proj })
    const conv = (await call(p, 'chat:new', 't1')) as string
    await sent(conv, 'Prefiero reintentos con espera exponencial en el cliente de pagos. e2e-con-herramientas')
    await call(p, 'task:save', { id: 't1', status: 'done' })

    const view = (await call(p, 'personal:brain', { status: 'pending', kinds: ['solution', 'decision'] })) as any
    const solution = view.items.find((i: any) => i.kind === 'solution')
    expect(solution.evidence.stage).toBe('tested') // pruebas superadas, pero nadie lo ha confirmado todavía
    expect(solution.evidence.executedFiles).toEqual(['src/socket.ts'])
    expect(view.items.some((i: any) => i.kind === 'decision')).toBe(true)
    expect(solution.links.map((l: any) => l.type)).toEqual(expect.arrayContaining(['derived_from', 'verified_by']))

    // otra tarea del mismo proyecto recupera la decisión, marcada como pendiente y con su origen
    await call(p, 'task:save', { id: 't2', title: 'Reintentos del cliente de envíos', project: 'Servicio Java', status: 'today', folder: proj })
    const conv2 = (await call(p, 'chat:new', 't2')) as string
    const prompt = await sent(conv2, 'Añadamos reintentos con espera al cliente de envíos')
    expect(prompt).toContain('sin confirmar')
    expect(prompt).toContain('Reintentos del cliente de pagos')

    // lo que decides en el asistente también se propone, sin confirmarse solo (Hito 10)
    const talk = (await call(p, 'personal:conv-create', { title: 'Arquitectura de envíos' })) as { id: string }
    await call(p, 'personal:conv-send', talk.id, 'Para los envíos usaremos una cola con reintentos.')
    await expect
      .poll(async () => ((await call(p, 'personal:brain', { status: 'pending', kinds: ['decision'] })) as any).items.find((i: any) => i.convId === talk.id)?.quality.provenance.where, { timeout: 30000 })
      .toContain('conversación del asistente')

    await call(p, 'news:read', null)
    await a.close(true)
    const db = new DatabaseSync(path.join(a.dataDir, 'memoria.db'))
    db.prepare('INSERT INTO news_items (id, source_id, source, title, url, summary, published, score, topics, first_seen) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run('e2e9', 'gh-spring-projects-spring-boot', 'Releases · spring-projects/spring-boot', 'v3.3.0', 'https://github.com/spring-projects/spring-boot/releases/tag/v3.3.0', 'Notas', Date.now() - 3600_000, 0.8, '[]', Date.now())
    db.close()
    a = await launchApp(a.dataDir)
    p = a.page

    await goTo(p, 'Asistente')
    await p.getByRole('button', { name: /Cerebro central/ }).click()
    const dlg = p.getByRole('dialog', { name: 'Cerebro central' })
    const card = dlg.locator('.brain-item[data-kind="solution"]')
    await expect(card.getByText('Pruebas superadas', { exact: true })).toBeVisible()
    // calidad: lo principal a la vista y la trazabilidad al desplegar
    await expect(card.getByText('Incompleto', { exact: true })).toBeVisible()
    await card.getByText(/Procedencia y calidad/).click()
    await expect(card.getByText(/No consta qué comportamiento validan/)).toBeVisible()
    await expect(card.getByText(/Falta resultado confirmado/)).toBeVisible()
    await shot(p, 'h10-1-calidad')
    await card.getByText('Evidencia', { exact: true }).click()
    await expect(card.getByText('src/socket.ts').first()).toBeVisible()
    await shot(p, 'h9-1-evidencia')

    await dlg.getByRole('tab', { name: 'Recomendaciones' }).click()
    await expect(dlg.getByText(/spring-boot en Servicio Java/)).toBeVisible()
    // consultar vulnerabilidades avisa de qué sale del equipo y se puede cancelar sin enviar nada
    await dlg.getByRole('button', { name: 'Buscar vulnerabilidades' }).click()
    await expect(dlg.getByText(/api\.osv\.dev/)).toBeVisible()
    await shot(p, 'h9-2-vulnerabilidades')
    await dlg.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dlg.getByRole('button', { name: 'Buscar vulnerabilidades' })).toBeVisible()
    expect(fs.readFileSync(path.join(proj, 'pom.xml'), 'utf8')).toBe(pom) // nada se modificó
  } finally {
    await a.close()
    fs.rmSync(proj, { recursive: true, force: true })
    fs.rmSync(bin, { recursive: true, force: true })
  }
})
