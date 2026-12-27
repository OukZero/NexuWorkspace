// Pegamento con la app (Electron, ajustes, memoria documental). La lógica vive en el resto del módulo y se prueba sin esto.
import type { PersonalContextReport, Task } from '../../../../shared/types'
import { getDb } from '../../../db'
import { modelState } from '../../memory/embedder'
import { query } from '../../memory/indexer'
import { personal } from '../index'
import { type PersonalContext, personalContext, toReport } from './index'

/** Último informe por conversación. Solo en memoria: no se persiste ni se envía fuera. */
const last = new Map<string, PersonalContextReport>()
export const lastReport = (convId: string): PersonalContextReport | null => last.get(convId) ?? null
export const forgetReport = (convId: string): void => void last.delete(convId)

export const personalEnabled = (): boolean => getDb().settings.personalAi === true

/** Contexto personal para un mensaje del chat; con el ajuste desactivado no abre la base ni busca nada. */
export async function personalForChat(message: string, task?: Pick<Task, 'title' | 'project'>): Promise<PersonalContext> {
  // la memoria es opcional: cualquier fallo (ajustes, base, modelo) deja el chat como si estuviera apagada, sin texto parcial
  try {
    return await personalContext(message, [task?.project ?? '', task?.title ?? ''].filter(Boolean), {
      enabled: personalEnabled(),
      reader: personal,
      // la búsqueda documental solo si el modelo de embeddings ya está cargado: nunca dispara una descarga desde el chat
      docs: modelState().model === 'listo' ? (q, n) => query(q, n) : undefined
    })
  } catch (e) {
    console.error('[personal] contexto no disponible:', (e as Error).message)
    return { enabled: false, text: '', used: [], estimatedTokens: 0 }
  }
}

export function remember(convId: string, c: PersonalContext): void {
  if (c.used.length) last.set(convId, toReport(c))
  else last.delete(convId)
}
