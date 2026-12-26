import type { Attachment } from '../../shared/types'

/**
 * Lo que hay escrito en el cuadro de cada conversación. El chat se vuelve a montar al cambiar de conversación,
 * de modo (Diseño, Git…) o de pantalla; sin esto el texto se perdía. El texto sobrevive también al reiniciar la app.
 */
const KEY = 'shutoki.inputDrafts'
const files = new Map<string, Attachment[]>() // los adjuntos solo viven mientras la app está abierta

/** Se lee y escribe siempre sobre localStorage (compartido entre ventanas): una copia en memoria quedaba vieja
 *  al separar o devolver la tarea y la última ventana en escribir pisaba los cambios de la otra. */
function read(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, string> | null
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

export const getInputDraft = (convId: string): string => {
  const t = read()[convId]
  return typeof t === 'string' ? t : ''
}

export function saveInputDraft(convId: string, text: string): void {
  try {
    const all = read()
    if (text) all[convId] = text
    else delete all[convId]
    localStorage.setItem(KEY, JSON.stringify(all))
  } catch {
    /* sin storage */
  }
}

/** Avisa cuando otra ventana cambia el borrador de esta conversación. */
export function onInputDraftChange(convId: string, cb: (text: string) => void): () => void {
  const h = (e: StorageEvent): void => {
    if (e.key === KEY) cb(getInputDraft(convId))
  }
  window.addEventListener('storage', h)
  return () => window.removeEventListener('storage', h)
}

export const getFilesDraft = (convId: string): Attachment[] => files.get(convId) ?? []

export function saveFilesDraft(convId: string, list: Attachment[]): void {
  if (list.length) files.set(convId, list)
  else files.delete(convId)
}
