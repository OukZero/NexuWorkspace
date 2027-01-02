import { getDb } from '../../../db'
import { memDb } from '../../memory/store'
import { foldersOf } from '../activity'
import { personal } from '../index'
import { type Analytics, type DerivedObservation, type Readiness, type RunResult, createAnalytics } from './engine'

let engine: Analytics | null = null
const get = (): Analytics =>
  (engine ??= createAnalytics({
    conn: () => (personal(), memDb()),
    enabled: () => getDb().settings.personalAi === true,
    tasks: () => getDb().tasks.map((t) => ({ id: t.id, project: t.project, folders: foldersOf(t) }))
  }))

/**
 * Estrategia de ejecución: NUNCA al guardar una tarea. Una pasada diferida tras el arranque y otra cada 6 h (por si la app
 * queda abierta días); cada una es idempotente y solo escribe lo que cambió. Un fallo se registra y no afecta a la app.
 */
export function startAnalyticsSchedule(): void {
  setTimeout(analyticsRefresh, 2 * 60_000).unref()
  setInterval(analyticsRefresh, 6 * 3_600_000).unref()
}

export const analyticsRefresh = (): RunResult => get().refresh()
/** Recálculo explícito: se llama tras una acción del usuario (añadir una exclusión, restaurar una copia). Nunca lanza. */
export const analyticsRecompute = (): RunResult => get().recompute()
export const analyticsQuery = (f?: Parameters<Analytics['query']>[0]): DerivedObservation[] => get().query(f)
export const analyticsReadiness = (): Readiness => get().readiness()
