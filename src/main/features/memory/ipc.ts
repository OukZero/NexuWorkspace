import path from 'path'
import { api } from '../../api'
import { query, reindex, remember, status } from './indexer'
import { setRoots } from './store'

export function registerMemoryIpc(): void {
  api('memory:search', (q, limit) => query(q, limit))
  api('memory:status', () => status())
  // el indexado puede tardar minutos: se lanza en segundo plano y el estado se consulta con `memory:status`
  api('memory:reindex', (full) => {
    void reindex(full).catch((err) => console.error('[memoria] indexado:', (err as Error).message))
  })
  api('memory:remember', async (text, title) => {
    await remember(text, title)
    return true as const
  })
  api('memory:roots', (list) => setRoots(list.filter((p) => typeof p === 'string' && p.trim()).map((p) => path.resolve(p))))
}
