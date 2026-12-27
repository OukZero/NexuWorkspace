import { expect, test } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { launchApp } from './app'

test('personal AI: IPC, persistencia y copia', async () => {
  const a = await launchApp()
  const call = (p: typeof a.page, ch: string, ...args: unknown[]) => p.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const)
  const f = (await call(a.page, 'personal:fact-create', { category: 'profile', key: 'idioma', value: 'español', sourceType: 'user' })) as any
  expect(f.fact.status).toBe('confirmed')
  const inf = (await call(a.page, 'personal:fact-create', { category: 'procedural', key: 'commits', value: 'convencionales', sourceType: 'inference' })) as any
  expect(inf.fact.status).toBe('proposed')
  await call(a.page, 'personal:episode-create', { type: 'milestone', title: 'Fase 1', summary: 'núcleo', sourceType: 'user' })
  await call(a.page, 'personal:observation-create', { metric: 'm', description: 'd', sampleSize: 1, confidence: 0.5, periodStart: 1, periodEnd: 2 })
  const b = (await call(a.page, 'personal:backup')) as any
  expect(b.name).toMatch(/^memoria-\d{4}-\d{2}-\d{2}\.db$/)
  expect(await call(a.page, 'personal:backup')).toBeNull()
  const st = (await call(a.page, 'personal:status')) as any
  expect(st.facts.confirmed).toBe(1)
  expect(st.facts.proposed).toBe(1)
  expect(st.schemaVersion).toBe(1)
  const bad = await a.page.evaluate(() => (window as any).api.call('personal:fact-create', { category: 'profile', key: 'k', value: 'token=abcdef123456', sourceType: 'user' }).then(() => 'ok', (e: Error) => e.message))
  expect(String(bad)).toMatch(/secreto/)
  const dir = a.dataDir
  await a.close(true)
  // reabrir con los mismos datos: sigue ahí
  const c = await launchApp(dir)
  expect(((await call(c.page, 'personal:facts')) as any[]).length).toBe(2)
  expect(((await call(c.page, 'personal:backups')) as any[]).length).toBe(1)
  expect(fs.existsSync(path.join(dir, 'memoria.db'))).toBe(true)
  await c.close()
})
