import fs from 'fs'
import path from 'path'
import { dialog } from 'electron'
import { api } from '../../api'
import { getMain } from '../../windows'
import { applyImport, buildExport, query, reindex, remember, status } from './indexer'
import { route } from './router'
import { setRoots, setVote } from './store'

export function registerMemoryIpc(): void {
  api('memory:search', (q, limit) => query(q, limit))
  api('memory:route', (text) => route(text))
  api('memory:vote', (p, vote) => {
    setVote(p, vote)
    return true as const
  })
  api('memory:status', () => status())
  // el indexado puede tardar minutos: se lanza en segundo plano y el estado se consulta con `memory:status`
  api('memory:reindex', (full) => {
    void reindex(full).catch((err) => console.error('[memoria] indexado:', (err as Error).message))
  })
  api('memory:remember', async (text, title) => {
    await remember(text, title)
    return true as const
  })
  api('memory:export', async () => {
    const opts = { defaultPath: `memoria-nexu-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: 'Memoria de Nexu', extensions: ['json'] }] }
    const main = getMain()
    const res = main ? await dialog.showSaveDialog(main, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return null
    fs.writeFileSync(res.filePath, JSON.stringify(buildExport()))
    return res.filePath
  })
  api('memory:import', async () => {
    const opts = { properties: ['openFile' as const], filters: [{ name: 'Memoria de Nexu', extensions: ['json'] }] }
    const main = getMain()
    const res = main ? await dialog.showOpenDialog(main, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || !res.filePaths[0]) return null
    return applyImport(JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')))
  })
  api('memory:roots', (list) => setRoots(list.filter((p) => typeof p === 'string' && p.trim()).map((p) => path.resolve(p))))
}
