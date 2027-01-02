import path from 'path'
import { app } from 'electron'
import { memDb } from '../memory/store'
import { backupInBackground, pruneSnapshots, snapshot } from './backup'
import { ensureSchema } from './schema'
import { type PersonalService, createPersonalService } from './service'

export const backupDir = (): string => path.join(app.getPath('userData'), 'backups')

let svc: PersonalService | null = null

/**
 * Servicio sobre `memoria.db`. La primera vez valida la versión del esquema (una más nueva que la soportada lanza un
 * error en cada llamada y no se cachea nada) y aplica las migraciones, con instantánea previa si la base ya tenía datos.
 */
export function personal(): PersonalService {
  if (svc) return svc
  const conn = memDb()
  let snapped = false
  ensureSchema(conn, () => {
    const existing = (conn.prepare('SELECT COUNT(*) AS n FROM files').get() as { n: number }).n
    if (existing === 0) return
    try {
      snapshot(conn, backupDir())
      snapped = true
    } catch (e) {
      // sin copia no se migra: mejor fallar que tocar una base que no hemos podido respaldar
      throw new Error(`No se pudo respaldar la memoria antes de migrarla: ${(e as Error).message}`)
    }
  })
  if (snapped) {
    try {
      pruneSnapshots(backupDir())
    } catch (e) {
      console.error('[personal] limpieza de instantáneas:', (e as Error).message)
    }
  }
  svc = createPersonalService(conn)
  return svc
}

/** Copia diaria de la memoria (en segundo plano); sin llamadas a IA. */
export async function dailyBackup(): Promise<void> {
  try {
    const source = memDb().location()
    if (source) await backupInBackground(source, backupDir())
  } catch (e) {
    console.error('[personal] copia de seguridad:', (e as Error).message)
  }
}
