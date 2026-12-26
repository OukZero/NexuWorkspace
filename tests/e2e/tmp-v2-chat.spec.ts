import { test } from '@playwright/test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { launchApp, shot } from './app'

// Semilla: una tarea con dos conversaciones; la primera con mensajes, pasos de la IA, uso y rama aislada.
function seed(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shutoki-e2e-'))
  const t0 = Date.now() - 20 * 60000
  const act = (id: string, dt: number, kind: string, label: string, target: string, hunks?: Array<{ old: string | null; new: string }>): object => ({ id, ts: t0 + dt, tool: kind, status: 'ok', kind, label, target, hunks })
  const task = { id: 't1', title: 'Rediseño del inicio', description: '', project: 'Shutoki', client: '', folder: '', priority: 'med', estimateMin: 360, status: 'today', recurrence: { type: 'none' }, createdAt: t0, doneAt: null, rmIssue: '#4821 - Rediseño' }
  const data = {
    tasks: [task],
    chats: {
      t1: {
        taskId: 't1', createdAt: t0, title: 'Vistas seleccionables del inicio', sessionId: 'abc', running: false, mode: 'agent',
        worktree: { dir: 'C:/tmp/wt', branch: 'feat/inicio-v2', base: 'main', repo: 'C:/tmp/repo' },
        usage: { contextTokens: 76000, contextWindow: 200000, model: 'claude-sonnet-4-5', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreateTokens: 0, costUsd: 0, durationMs: 6000, updatedAt: t0 },
        messages: [
          { role: 'user', text: 'Haz que las tres vistas del inicio se puedan elegir desde Personalización.', ts: t0 },
          { role: 'assistant', text: 'Añadí el campo `homeLayout` a la apariencia y un selector «Vista del inicio» en Personalización. Solo aparece con el menú V2 activo.', ts: t0 + 6000 },
          { role: 'user', text: 'Perfecto. Ahora que el recuadro del mosaico no se pierda si el tema es verde.', ts: t0 + 60000 },
          { role: 'assistant', text: 'Cambié el recuadro para que use el color complementario del acento: en un tema verde sale magenta y en uno cian, coral.', ts: t0 + 70000 }
        ],
        activity: [
          act('a1', 1000, 'read', 'Leyó', 'src/renderer/src/theme.ts'),
          act('a2', 2000, 'read', 'Leyó', 'src/renderer/src/components/layout/HomeV2.tsx'),
          act('a3', 3000, 'edit', 'Editó', 'src/renderer/src/components/layout/HomeV2.tsx', [{ old: 'a\nb', new: 'a\nb\nc\nd\ne\nf\ng\nh' }]),
          act('a4', 4000, 'edit', 'Editó', 'src/renderer/src/styles/overrides/shell-v2.css', [{ old: 'x\ny\nz', new: 'x\ny\nz\nw\nv' }]),
          act('a5', 62000, 'read', 'Leyó', 'src/renderer/src/theme.ts'),
          act('a6', 63000, 'edit', 'Editó', 'src/renderer/src/theme.ts', [{ old: null, new: 'q\nr' }])
        ]
      },
      t1b: { taskId: 't1', createdAt: t0 + 1000, title: 'Color del recuadro según tema', sessionId: null, running: false, messages: [{ role: 'user', text: 'hola', ts: t0 - 3600000 }], activity: [] }
    }
  }
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(data))
  return dir
}

test('chat v2', async () => {
  const { page, close } = await launchApp(seed())
  const setLook = (mode: string): Promise<void> =>
    page.evaluate((m) => { const k = 'shutoki.appearance'; const o = JSON.parse(localStorage.getItem(k) || '{}'); o.dock = 'v2'; o.homeLayout = 'foco'; o.mode = m; o.preset = m === 'light' ? 'nexoclaro' : 'shutoki'; o.auto = { ...(o.auto || {}), on: false }; localStorage.setItem(k, JSON.stringify(o)) }, mode)
  for (const m of ['light', 'dark']) {
    await setLook(m)
    await page.reload()
    await page.waitForSelector('.v2rail', { timeout: 15000 })
    await page.getByText('Completo').click({ timeout: 1500 }).catch(() => {})
    await page.click('.v2-i[aria-label="Hoy"]')
    await page.waitForSelector('.hv2', { timeout: 15000 })
    await page.locator('.hv2-tl').first().click()
    await page.waitForSelector('.chatpane .composer', { timeout: 15000 })
    if (!(await page.locator('.cs2').count())) {
      await page.locator('.chat-head [title="Más acciones"]').click()
      await page.getByText('Mostrar el inspector').click()
    }
    // plegar el menú del área para tener el ancho del mockup y abrir la conversación con actividad
    if (await page.locator('.v2-fold').count()) await page.locator('.v2-fold').click()
    await page.locator('.sessp .sess', { hasText: 'Vistas seleccionables' }).first().click({ timeout: 3000 }).catch(() => {})
    await page.waitForTimeout(1500)
    await shot(page, `v2c-${m}`)
    await page.locator('.ctrail .ct-row').first().click({ timeout: 3000 }).catch(() => {})
    await page.fill('.composer textarea', 'Explícame qué hace este módulo')
    await page.waitForTimeout(500)
    await shot(page, `v2c-${m}-open`)
  }
  await close()
})
