import type { PersonalProjectInfo } from '../../../../shared/types'
import type { PersonalContextUse, PersonalEpisode, PersonalFact, PersonalObservation, PersonalService } from './deps'

/** Solo lectura: el contexto nunca escribe, así que el módulo solo ve estos métodos del servicio. */
export type PersonalReader = Pick<PersonalService, 'getFacts' | 'getEpisodes' | 'getObservations'>

/** Fragmento de la memoria documental (`memory/`): solo se aceptan los de origen `memory` (lo que el usuario guardó a propósito). */
export interface DocHit {
  path: string
  source: string
  text: string
  score: number
}
export type DocSearch = (query: string, limit: number) => Promise<DocHit[]>

export interface ContextOptions {
  /** Presupuesto del bloque entero (cabecera incluida), en tokens estimados. */
  maxTokens: number
  maxFacts: number
  maxEpisodes: number
  maxObservations: number
  maxDocs: number
  /** Tope de hechos procedurales confirmados que entran sin relevancia (preferencias de estilo). */
  maxProcedural: number
  /** Propuestas (sin confirmar) solo si son muy relevantes y se marcan como tentativas. Por defecto no. */
  includeProposed: boolean
  /** Puntuación mínima (0–1) para entrar. */
  minRelevance: number
  /** Episodios más antiguos que esto (ms) puntúan algo menos; nunca se excluyen por edad. */
  now: number
}

export const DEFAULT_OPTIONS: Omit<ContextOptions, 'now'> = {
  maxTokens: 600,
  maxFacts: 8,
  maxEpisodes: 3,
  maxObservations: 2,
  maxDocs: 2,
  maxProcedural: 3,
  includeProposed: false,
  minRelevance: 0.34
}

export interface Scored<T> {
  item: T
  score: number
  reason: string
}
export interface Candidates {
  facts: Scored<PersonalFact>[]
  episodes: Scored<PersonalEpisode>[]
  observations: Scored<PersonalObservation>[]
  docs: Scored<DocHit>[]
}

/** Lo que el chat recibe: texto listo para anteponer y el informe de procedencia. */
export interface PersonalContext {
  enabled: boolean
  /** Bloque para el modelo ('' si no hay nada relevante o está desactivado). */
  text: string
  used: PersonalContextUse[]
  estimatedTokens: number
  /** Hito 2: proyecto activo del mensaje y cómo se eligió (sin contenido del proyecto). */
  project?: PersonalProjectInfo
}
