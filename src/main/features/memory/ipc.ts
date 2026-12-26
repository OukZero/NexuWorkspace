import fs from 'fs'
import path from 'path'
import { dialog } from 'electron'
import { api } from '../../api'
import { getMain } from '../../windows'
import { applyImport, buildExport, query, reindex, remember, status } from './indexer'
import { route } from './router'
import fs2 from 'fs'
import { app } from 'electron'
import type { MemoryMetrics } from '../../../shared/types'
import { markRead, newsMetrics, newsState, runWatcher, setConfig, startWatcher } from './news'
import { bump, bySource, counts, getMetrics, setRoots, setVote } from './store'

export function registerMemoryIpc(): void {
  api('memory:search', (q, limit) => query(q, limit))
  api('memory:route', (text) => route(text))
  api('memory:vote', (p, vote) => {
    setVote(p, vote)
    if (vote) bump(vote > 0 ? 'vote_up' : 'vote_down')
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
  api('news:state', () => newsState())
  api('news:refresh', (force) => {
    void runWatcher(true, !!force)
  })
  api('news:config', (c) => setConfig(c))
  api('news:read', (id) => markRead(id))
  api('memory:metrics', (): MemoryMetrics => {
    const m = getMetrics()
    const c = counts()
    let bytes = 0
    try {
      bytes = fs2.statSync(path.join(app.getPath('userData'), 'memoria.db')).size
    } catch {
      /* aún sin base */
    }
    const byIntent = Object.fromEntries(Object.entries(m).filter(([k]) => k.startsWith('intent_')).map(([k, v]) => [k.slice(7), v]))
    return {
      index: { files: c.files, chunks: c.chunks, bytes, bySource: bySource() },
      searches: { total: m.search_total ?? 0, byIntent, votesUp: m.vote_up ?? 0, votesDown: m.vote_down ?? 0 },
      news: newsMetrics()
    }
  })
  startWatcher()
  api('memory:roots', (list) => setRoots(list.filter((p) => typeof p === 'string' && p.trim()).map((p) => path.resolve(p))))
}
