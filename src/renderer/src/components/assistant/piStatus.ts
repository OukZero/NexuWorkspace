import type { PersonalPiAnalysis, PersonalPiRepo } from '../../../../shared/types'

/** Estado de un proyecto para la persona. Solo `upToDate` permite decir «al día»: parcial, obsoleto o con error nunca lo es. */
export type ProjectStatusKey = 'unregistered' | 'revoked' | 'pending' | 'exploring' | 'verifying' | 'cataloged' | 'incomplete' | 'stale' | 'error' | 'upToDate'
export interface ProjectStatus { key: ProjectStatusKey; label: string; detail: string; upToDate: boolean; canExplore: boolean }

const S = (key: ProjectStatusKey, label: string, detail: string, canExplore = false): ProjectStatus => ({ key, label, detail, upToDate: key === 'upToDate', canExplore })

export function projectStatus(repo: PersonalPiRepo | undefined, analysis: PersonalPiAnalysis | undefined): ProjectStatus {
  if (!repo) return S('unregistered', 'Autorizado, sin analizar', 'La carpeta está autorizada pero el asistente todavía no ha leído nada.')
  if (repo.purgePending) return S('revoked', 'Revocado: purga pendiente', 'Acceso retirado. Sus datos no se consultan y se eliminarán.')
  if (!repo.authorized || repo.state === 'no_access') return S('revoked', 'Sin acceso', repo.reason || 'Ya no hay autorización para este proyecto.')
  if (repo.scanning || repo.state === 'indexing') return S('exploring', 'Explorando', 'La exploración sigue en curso: lo que se ve puede estar incompleto.', true)
  if (repo.state === 'pending') return S('pending', 'Pendiente de análisis', 'Registrado, aún sin explorar.')
  if (repo.state === 'error' || analysis?.state === 'error') return S('error', 'Con error', repo.error || 'El último análisis terminó con error.', repo.filesIndexed > 0)
  if (repo.state === 'cancelled') return S('incomplete', 'Análisis incompleto', 'La exploración se canceló: el catálogo está a medias.', repo.filesIndexed > 0)
  if (repo.state === 'stale') return S('stale', 'Desactualizado', 'Los archivos cambiaron desde el último análisis.', true)
  if (analysis?.running) return S('verifying', 'Verificando', 'Se está comprobando que lo catalogado coincide con el disco.', true)
  if (!analysis?.state || analysis.state === 'cancelled' || analysis.state === 'superseded' || analysis.state === 'revoked') return S('cataloged', 'Catalogado, sin verificar', 'Hay archivos catalogados pero no hay una verificación completa.', true)
  if (analysis.state === 'incomplete' || !analysis.catalogComplete || analysis.stale > 0 || analysis.missing > 0) return S('incomplete', 'Verificación incompleta', 'Parte del catálogo no se pudo verificar o cambió: no se considera al día.', true)
  return S('upToDate', 'Al día', 'Catálogo explorado y verificado.', true)
}

/** Traduce el código de razón del contexto a un texto para personas (los códigos son internos). */
export const CONTEXT_REASON: Record<string, string> = {
  'proyecto-elegido-no-disponible': 'El proyecto que elegiste ya no está disponible (acceso retirado o sin análisis).',
  'proyecto-elegido-fuera-de-la-conversacion': 'El proyecto elegido no pertenece a las carpetas de esta conversación.',
  'la-conversacion-no-tiene-proyectos-analizables': 'Esta conversación no tiene proyectos analizados: no se incorporó información de proyecto.',
  'carpeta-en-varios-proyectos': 'La carpeta pertenece a varios proyectos y no se eligió ninguno: no se adivina.',
  'varios-proyectos-citados': 'El mensaje cita varios proyectos: elige uno para incorporar su conocimiento.',
  'sin-evidencia-suficiente': 'El mensaje no apunta con claridad a un proyecto: no se incorporó información de proyecto.',
  'sin-recuperacion-extra': 'Se usó el resumen del proyecto; el mensaje no pedía más detalle.',
  'analisis-no-disponible': 'El proyecto no tiene un análisis utilizable (sin analizar, parcial o con error).',
  'nada-relevante': 'No se encontró nada relevante del proyecto para este mensaje.',
  error: 'No se pudo preparar el contexto del proyecto.',
  desactivado: 'La memoria personal está desactivada.'
}
export const contextReason = (code: string): string => CONTEXT_REASON[code] ?? code
