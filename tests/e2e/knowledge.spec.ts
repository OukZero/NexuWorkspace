import { expect, test } from '@playwright/test'
import fs from 'fs'
import path from 'path'
import { launchApp } from './app'

// Hito 1: la app real (worker incluido) cataloga, analiza, resuelve relaciones y las consulta por IPC; la revocación corta las consultas.
test('conocimiento estructurado: analizar, consultar, navegar y revocar', async () => {
  const base = path.resolve(__dirname, '../../test-results') // fuera de AppData (la app rechaza carpetas de credenciales/configuración)
  fs.mkdirSync(base, { recursive: true })
  const repo = fs.mkdtempSync(path.join(base, 'kn-'))
  fs.mkdirSync(path.join(repo, 'src'))
  fs.writeFileSync(path.join(repo, 'package.json'), '{"name":"kn"}')
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), "import { b } from './b'\nimport React from 'react'\nexport const a = b\n")
  fs.writeFileSync(path.join(repo, 'src', 'b.ts'), 'export const b = 1\n')
  const a = await launchApp()
  const call = (ch: string, ...args: unknown[]) => a.page.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const) as Promise<any>
  const poll = async (fn: () => Promise<boolean>, ms = 30000): Promise<void> => {
    const end = Date.now() + ms
    while (Date.now() < end) { if (await fn()) return; await new Promise((r) => setTimeout(r, 300)) }
    throw new Error('tiempo agotado')
  }
  try {
    const p = await call('personal:project-add', { path: repo })
    await call('personal:project-set-access', p.id, 'read')
    await call('personal:pi-register', p.id)
    await call('personal:pi-scan', p.id, false)
    await poll(async () => (await call('personal:pi-repos')).find((r: any) => r.projectId === p.id)?.state === 'updated')
    await call('personal:pi-analyze', p.id)
    await poll(async () => { const s = await call('personal:pi-analyze-status', p.id); return !!s && !s.running && s.state !== 'running' })
    const files = await call('personal:pi-files', p.id, {})
    expect(files.items.map((f: any) => f.rel)).toContain('src/a.ts')
    const syms = await call('personal:pi-symbols', p.id, { name: 'b' })
    expect(syms.items.length).toBe(1)
    const rel = await call('personal:pi-relations', p.id, { file: 'src/a.ts' })
    expect(rel.items.find((r: any) => r.specifier === './b').to).toBe('src/b.ts')
    expect(rel.items.find((r: any) => r.specifier === 'react').resolution).toBe('external')
    const g = await call('personal:pi-graph', p.id, { file: 'src/a.ts' })
    expect(g.nodes.map((n: any) => n.rel)).toEqual(['src/a.ts', 'src/b.ts'])
    const it = await call('personal:pi-item', p.id, syms.items[0].key)
    expect(it.found).toBe(true)
    expect(it.consumers.some((c: any) => c.from === 'src/a.ts')).toBe(true)
    // argumentos inválidos: error del main, nunca datos
    await expect(call('personal:pi-files', p.id, { pathPrefix: '../fuera' })).rejects.toThrow()
    // retirar el acceso corta todas las consultas
    await call('personal:project-set-access', p.id, 'none')
    await expect(call('personal:pi-files', p.id, {})).rejects.toThrow()
    await expect(call('personal:pi-graph', p.id, { file: 'src/a.ts' })).rejects.toThrow()
  } finally {
    await a.close()
    fs.rmSync(repo, { recursive: true, force: true })
  }
})
