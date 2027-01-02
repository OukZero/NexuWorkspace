import { _electron as electron, expect, test } from '@playwright/test'
import fs from 'fs'
import os from 'os'
import path from 'path'

// Hito 1 (consolidación): la resolución de relaciones FUNCIONA en el binario empaquetado (no solo está el código en el ASAR).
// Solo se ejecuta con SHUTOKI_PACKAGED_EXE=<ruta a "Umbra Workspace.exe">. Usa datos temporales (SHUTOKI_DATA_DIR) y un proyecto sintético.
const exe = process.env['SHUTOKI_PACKAGED_EXE']
test.skip(!exe, 'Define SHUTOKI_PACKAGED_EXE para probar el binario empaquetado.')

test('empaquetado: registro → análisis (worker) → relaciones resueltas → consulta', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shutoki-pkg-'))
  // Fuera de AppData/%TEMP%: el guard de permisos rechaza (con razón) carpetas bajo AppData.
  const projRoot = path.join(process.cwd(), 'test-results')
  fs.mkdirSync(projRoot, { recursive: true })
  const proj = fs.mkdtempSync(path.join(projRoot, 'pkgproj-'))
  const realDb = path.join(process.env['APPDATA'] ?? '', 'mis-tareas', 'shutoki.db')
  const realBefore = fs.existsSync(realDb) ? fs.statSync(realDb).mtimeMs : 0 // solo metadatos: no se abre
  fs.mkdirSync(path.join(proj, 'src'))
  fs.writeFileSync(path.join(proj, 'package.json'), '{"name":"demo","dependencies":{"react":"19"}}')
  fs.writeFileSync(path.join(proj, 'src', 'a.ts'), "import { alfa } from './b'\nimport React from 'react'\nimport { x } from './nada'\nexport const uno = alfa\nvoid React\nvoid x\n")
  fs.writeFileSync(path.join(proj, 'src', 'b.ts'), 'export const alfa = 2\n')
  fs.writeFileSync(path.join(proj, 'src', 'c.ts'), "export { alfa } from './b'\n")
  // sin ELECTRON_RUN_AS_NODE ni variables de desarrollo heredadas
  const env = { ...process.env, SHUTOKI_DATA_DIR: dataDir } as Record<string, string>
  for (const k of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_RENDERER_URL', 'NODE_ENV', 'NODE_ENV_ELECTRON_VITE', 'ELECTRON_CLI_ARGS']) delete env[k]
  const app = await electron.launch({ executablePath: exe!, args: [], env })
  try {
    await app.firstWindow()
    const deadline = Date.now() + 30000
    let page = app.windows().find((w) => w.url().includes('index.html'))
    while (!page && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200))
      page = app.windows().find((w) => w.url().includes('index.html'))
    }
    if (!page) throw new Error('No se abrió la ventana principal del empaquetado.')
    await page.waitForSelector('#nav', { timeout: 30000 })
    const call = (ch: string, ...args: unknown[]) => page!.evaluate(([c, x]) => (window as any).api.call(c, ...(x as unknown[])), [ch, args] as const)

    // 1) es de verdad el binario empaquetado: la app vive en un ASAR y los datos en el directorio temporal
    const info = await app.evaluate(async ({ app: a }) => {
      const fs = process.mainModule!.require('fs') as typeof import('fs')
      const p = process.mainModule!.require('path') as typeof import('path')
      const w = p.join(a.getAppPath(), 'out', 'main', 'analysis-worker.js')
      return { packaged: a.isPackaged, appPath: a.getAppPath(), userData: a.getPath('userData'), worker: fs.existsSync(w) }
    })
    expect(info.packaged).toBe(true)
    expect(info.appPath).toContain('app.asar')
    expect(info.worker).toBe(true) // el worker está donde lo espera el pool
    expect(path.resolve(info.userData)).toBe(path.resolve(dataDir))

    // 2) registro autorizado + exploración + análisis (el worker extrae símbolos; Main resuelve relaciones)
    await call('settings:save', { personalAi: true })
    const p = (await call('personal:project-add', { path: proj, name: 'Proyecto empaquetado' })) as { id: number }
    await call('personal:pi-register', p.id)
    await call('personal:pi-scan', p.id, false)
    await expect.poll(async () => ((await call('personal:pi-repos')) as { state: string }[])[0]?.state, { timeout: 30000 }).toBe('updated')
    await call('personal:pi-analyze', p.id)
    await expect.poll(async () => ((await call('personal:pi-analyze-status', p.id)) as { running: boolean } | null)?.running === false, { timeout: 30000 }).toBe(true)

    // 3) relaciones persistidas y consultables desde el binario empaquetado
    const rel = (await call('personal:pi-relations', p.id, { file: 'src/a.ts', kind: 'imports' })) as { items: { specifier: string; to: string; resolution: string; targetKey: string; provenance: { status?: string } }[]; reason: string }
    const by = (s: string) => rel.items.find((r) => r.specifier === s)
    expect(by('./b')?.resolution).toBe('resolved')
    expect(by('./b')?.to).toBe('src/b.ts')
    expect(by('./b')?.targetKey).not.toBe('') // símbolo emparejado, no solo archivo
    expect(by('./nada')?.resolution).toBe('not-found')
    expect(by('./nada')?.to).toBe('')
    expect(by('react')?.resolution).toBe('external')

    const inc = (await call('personal:pi-relations', p.id, { file: 'src/b.ts', direction: 'in' })) as { items: { from: string; kind: string }[] }
    expect(inc.items.map((r) => r.from).sort()).toEqual(['src/a.ts', 'src/c.ts'])
    expect(inc.items.some((r) => r.kind === 'reexports')).toBe(true)

    const g = (await call('personal:pi-graph', p.id, { file: 'src/b.ts', direction: 'importedBy', depth: 2 })) as { found: boolean; nodes: { rel: string }[] }
    expect(g.found).toBe(true)
    expect(g.nodes.map((n) => n.rel).sort()).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts'])
    const syms = (await call('personal:pi-symbols', p.id, { name: 'alfa' })) as { items: { name: string }[] }
    expect(syms.items.some((s) => s.name === 'alfa')).toBe(true)

    // 4) revocación en el empaquetado: la consulta siguiente se deniega
    await call('personal:project-set-access', p.id, 'none')
    await expect(call('personal:pi-relations', p.id, { file: 'src/a.ts' })).rejects.toThrow()
  } finally {
    await app.close().catch(() => undefined)
    fs.rmSync(proj, { recursive: true, force: true })
    fs.rmSync(dataDir, { recursive: true, force: true })
  }
  // la base real no se tocó (solo mtime)
  const realAfter = fs.existsSync(realDb) ? fs.statSync(realDb).mtimeMs : 0
  expect(realAfter).toBe(realBefore)
})
