import { expect, test, type Page } from '@playwright/test'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { goTo, launchApp, shot } from './app'

// F3.2.2 · insignias del último turno: cada estado sale del registro real del motor (CLI simulado, sin red ni Claude).
const call = (p: Page, ch: string, ...args: unknown[]) => p.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const)
const HELP = "if (process.argv.includes('--help')) { process.stdout.write(['Usage: claude [options]', '  --restricted   Restricted mode', ''].join(String.fromCharCode(10)), () => process.exit(0)); return }"
const result = (extra: string) => `${HELP}\nprocess.stdin.setEncoding('utf8'); let s=''; process.stdin.on('data',d=>{s+=d; if(s.includes(String.fromCharCode(10))){ ${extra} }})`
const SECRET = 'TEXTO-SECRETO-DEL-MENSAJE'

test('asistente personal: insignias de turno (restringida, error, bloqueada, cancelada, tras reinicio, sin datos sensibles)', async () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'asst-badges-'))
  const cli = (name: string, body: string): string => { fs.writeFileSync(path.join(bin, name), body); return `node "${path.join(bin, name)}" claude` }
  const cmds = {
    ok: cli('ok.js', result("console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:'listo',session_id:'s1'})); setTimeout(()=>process.exit(0),50)")),
    error: cli('err.js', result("console.log(JSON.stringify({type:'result',subtype:'error',is_error:true,result:'fallo simulado'})); setTimeout(()=>process.exit(1),50)")),
    old: cli('old.js', "if (process.argv.includes('--help')) { process.stdout.write('Usage: claude [options]', () => process.exit(0)); return } process.exit(0)"),
    slow: cli('slow.js', result('setTimeout(()=>{},60000)'))
  }
  const a = await launchApp()
  const proj = fs.mkdtempSync(path.join(process.cwd(), 'test-results', 'asst-badge-proj-')) // fuera de AppData
  const badge = a.page.locator('.asst-badge')
  const create = async (title: string): Promise<void> => {
    await a.page.getByRole('button', { name: '＋ Nueva conversación' }).first().click()
    await a.page.getByPlaceholder('Se completa con tu primer mensaje').fill(title)
    await a.page.getByRole('checkbox').check()
    await a.page.getByRole('button', { name: 'Crear conversación' }).click()
    await expect(a.page.getByRole('heading', { name: title })).toBeVisible()
    await expect(badge).toHaveCount(0) // sin turnos todavía: no se inventa ningún estado
  }
  const send = async (msg: string): Promise<void> => {
    await a.page.getByLabel('Mensaje', { exact: true }).fill(msg)
    await a.page.getByRole('button', { name: 'Enviar' }).click()
  }
  try {
    fs.mkdirSync(path.join(process.cwd(), 'test-results'), { recursive: true })
    await call(a.page, 'settings:save', { personalAi: true })
    await call(a.page, 'personal:project-add', { path: proj, name: 'Proyecto de prueba' })
    await goTo(a.page, 'Asistente')

    await call(a.page, 'settings:save', { claudeCmd: cmds.ok })
    await create('Turno correcto')
    await send(SECRET)
    await expect(badge).toHaveText('Restringida', { timeout: 20000 })
    await expect(badge).toHaveClass(/ok/)
    await shot(a.page, 'insignia-1-restringida')

    await call(a.page, 'settings:save', { claudeCmd: cmds.error })
    await create('Turno con error')
    await send(SECRET)
    await expect(badge).toHaveText('Error en el último turno', { timeout: 20000 })
    await expect(badge).toHaveClass(/bad/)
    await shot(a.page, 'insignia-2-error')

    await call(a.page, 'settings:save', { claudeCmd: cmds.old })
    await create('CLI sin restricción')
    await send(SECRET)
    await expect(badge).toHaveText('Bloqueada', { timeout: 20000 })
    await expect(badge).toHaveClass(/bad/)
    await shot(a.page, 'insignia-3-bloqueada')

    await call(a.page, 'settings:save', { claudeCmd: cmds.slow })
    await create('Turno cancelado')
    await send(SECRET)
    await expect(badge).toHaveText('Turno en curso', { timeout: 20000 })
    await shot(a.page, 'insignia-4-en-curso')
    await a.page.getByRole('button', { name: /Cancelar|Detener/ }).first().click()
    await expect(badge).toHaveText('Cancelada', { timeout: 20000 })
    await expect(badge).toHaveClass(/warn/)
    await shot(a.page, 'insignia-5-cancelada')

    // ninguna insignia lleva datos sensibles: ni el mensaje, ni la carpeta, ni la ruta de los datos
    for (const t of [(await badge.textContent()) ?? '', (await badge.getAttribute('title')) ?? '']) {
      expect(t).not.toContain(SECRET); expect(t).not.toContain(proj); expect(t).not.toContain(a.dataDir)
    }

    // reinicio: el estado se reconstruye del registro persistido, no de memoria
    const list = (await call(a.page, 'personal:convs', {})) as { id: string; title: string }[]
    expect(list.length).toBe(4)
    await a.close(true)
    const b = await launchApp(a.dataDir)
    try {
      const rows = (await call(b.page, 'personal:convs', {})) as { id: string; title: string }[]
      const want: Record<string, string> = { 'Turno correcto': 'ok', 'Turno con error': 'error', 'CLI sin restricción': 'unsupported', 'Turno cancelado': 'cancelled' }
      for (const r of rows) {
        const d = (await call(b.page, 'personal:conv-get', r.id)) as { lastRun: string | null }
        expect(d.lastRun).toBe(want[r.title])
      }
      await goTo(b.page, 'Asistente')
      await b.page.locator('.asst-item', { hasText: 'Turno correcto' }).click()
      await expect(b.page.locator('.asst-badge')).toHaveText('Restringida')
      await shot(b.page, 'insignia-6-tras-reinicio')
    } finally {
      await b.close()
    }
  } finally {
    fs.rmSync(proj, { recursive: true, force: true })
    await a.close().catch(() => undefined)
  }
})
