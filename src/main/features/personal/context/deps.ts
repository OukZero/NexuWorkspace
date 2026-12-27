// Solo tipos: así el módulo de contexto (y sus pruebas) no arrastra Electron ni la apertura de bases de datos.
export type { PersonalContextUse, PersonalEpisode, PersonalFact, PersonalObservation } from '../../../../shared/types'
export type { PersonalService } from '../service'
