import { api } from '../../api'
import { dropCache, memDb } from '../memory/store'
import { backupNow, listBackups, listSnapshots, restoreBackup } from './backup'
import { toReport } from './context'
import { lastReport, personalForChat } from './context/runtime'
import { backupDir, dailyBackup, personal } from './index'

/** Canales de la memoria personal. El renderer nunca toca SQLite: todo pasa por el servicio, que valida. */
export function registerPersonalIpc(): void {
  api('personal:status', () => ({ ...personal().status(), lastBackup: listBackups(backupDir())[0] ?? null }))
  api('personal:facts', (f) => personal().getFacts(f))
  api('personal:fact-create', (i) => personal().createFact(i))
  api('personal:fact-confirm', (fid) => personal().confirmFact(fid))
  api('personal:fact-update', (fid, patch) => personal().updateFact(fid, patch))
  api('personal:fact-invalidate', (fid) => personal().invalidateFact(fid))
  api('personal:fact-replace', (fid, i) => personal().replaceFact(fid, i))
  api('personal:fact-delete', (fid) => personal().deleteFact(fid))
  api('personal:fact-provenance', (fid) => personal().getProvenance(fid))
  api('personal:episodes', (f) => personal().getEpisodes(f))
  api('personal:episode-create', (i) => personal().createEpisode(i))
  api('personal:episode-delete', (eid) => personal().deleteEpisode(eid))
  api('personal:observations', (f) => personal().getObservations(f))
  api('personal:observation-create', (i) => personal().createObservation(i))
  api('personal:backup', () => backupNow(memDb(), backupDir()))
  api('personal:backups', () => [...listBackups(backupDir()), ...listSnapshots(backupDir())])
  api('personal:restore', (name) => {
    restoreBackup(memDb(), backupDir(), name, { onFinish: dropCache }) // la caché se invalida aunque falle a medias
    return true as const
  })

  // procedencia: qué recuerdos entrarían (o entraron) en un mensaje. Solo lectura; el informe no incluye el contenido
  api('personal:context-preview', async (message) => {
    const c = await personalForChat(String(message ?? ''))
    return toReport(c)
  })
  api('personal:context-last', (convId) => lastReport(String(convId)))

  // copia diaria: una poco después de arrancar y una comprobación cada 6 h por si la app queda abierta días
  setTimeout(dailyBackup, 3 * 60_000).unref()
  setInterval(dailyBackup, 6 * 3_600_000).unref()
}
