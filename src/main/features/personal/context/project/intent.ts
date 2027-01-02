// Clasificador de intención del mensaje (Hito 2). Determinista y ligero: reglas léxicas sobre texto normalizado, sin modelo ni red.
// Decide QUÉ fuentes de conocimiento del proyecto consultar; la memoria personal la sigue recuperando el motor existente.
import { norm } from '../retriever'

export type Intent = 'personal' | 'episodic' | 'documentary' | 'structural' | 'relations' | 'decisions' | 'combined' | 'none'
/** Fuentes del proyecto que el selector sabe consultar. */
export type Source = 'structure' | 'symbols' | 'relations' | 'docs' | 'decisions'

export interface IntentResult {
  intent: Intent
  /** Fuentes del proyecto a consultar (vacío = ninguna recuperación extra). */
  sources: Source[]
  /** Reglas que dispararon (diagnóstico, sin contenido del mensaje). */
  signals: string[]
  /** Evidencia débil: se aplica el respaldo seguro (consulta mínima y presupuesto reducido). */
  ambiguous: boolean
}

type Cat = Exclude<Intent, 'combined' | 'none'>
interface Rule {
  cat: Cat
  id: string
  re: RegExp
  w: number
}
const R = (cat: Cat, id: string, re: RegExp, w = 1): Rule => ({ cat, id, re, w })

// Texto ya normalizado (minúsculas, sin tildes).
const RULES: Rule[] = [
  // estructura: tecnologías, manifiestos, organización, implementación
  R('structural', 'tech', /\b(tecnolog\w*|stack|framework\w*|lenguaje\w*|librerias?|dependencias? del proyecto|version de (node|java|python))\b/, 2),
  R('structural', 'layout', /\b(estructura|organiza\w*|carpetas?|arquitectura|modulos?|paquetes?|monorepo|punto de entrada|entrypoint)\b/, 1.5),
  R('structural', 'where', /\b(donde (esta|se|vive|queda)\w*|en que (archivo|fichero|carpeta)|que (archivo|fichero)s?|implementad[oa]s?|se implementa|funcion(a|alidad))\b/, 1.5),
  R('structural', 'symbol', /\b(funcion|clase|metodo|simbolo|interfaz|componente|servicio|controlador|endpoint)\b/, 1),
  R('structural', 'conv', /\b(convencion(es)?|estilo de codigo|patrones? (de|del) proyecto)\b/, 1),
  // relaciones: dependencias e impacto
  R('relations', 'impact', /\b(impacto|afect(a|ar|aria|ara|an)\w*|romper\w*|se rompe|rompera|depende\w*|dependen|dependientes|quien (usa|importa|llama)|que (usa|importa)|usado por|importad[oa] por|acopl\w+)\b/, 2),
  R('relations', 'change', /\b(si (cambio|modifico|borro|elimino|renombro)|modificar (este|el|la)|cambiar (este|el|la)|refactor\w*)\b/, 1.5),
  R('relations', 'graph', /\b(grafo|relacion(es)?|importa\w*|exporta\w*|referencias?)\b/, 1),
  // documentación
  R('documentary', 'docs', /\b(documentacion|readme|docs?\b|guia|manual|segun (la|el) (doc|readme)|esta documentad\w+|wiki|changelog)\b/, 2),
  // decisiones y episodios del equipo
  R('decisions', 'decided', /\b(decidimos|decidi|decidiste|decision(es)?|acordamos|elegimos|optamos|por que (usamos|elegimos|decidimos|escogimos)|como (decidimos|acordamos|resolvimos)|motivo de (usar|elegir))\b/, 2.5),
  R('episodic', 'past', /\b(la (ultima )?vez|el otro dia|antes (hicimos|arreglamos|resolvimos)|ya (lo )?(hicimos|arreglamos|resolvimos)|recuerdas?|hablamos|dijimos|que hicimos|cuando (hicimos|arreglamos)|ayer|semana pasada)\b/, 2),
  // memoria personal: hábitos y forma de trabajar del usuario
  R('personal', 'me', /\b(mi (forma|manera|estilo|ritmo|rutina|metodo)|mis (habitos|costumbres|preferencias|patrones)|como trabajo|mejorar de mi|sobre mi\b|que sabes de mi|mis observaciones)\b/, 2.5),
  R('personal', 'habit', /\b(deberia mejorar|en que fallo|mis errores|mis fortalezas|mi productividad)\b/, 1.5)
]
/** Señal débil de que se habla del proyecto sin decir de qué (activa el respaldo seguro). */
const PROJECTISH = /\b(proyecto|repo(sitorio)?|codigo|codebase|aplicacion|app|programa|este servicio|este modulo|esta clase)\b/

const SRC: Record<Cat, Source[]> = {
  structural: ['structure', 'symbols', 'docs'],
  relations: ['relations', 'symbols', 'structure'],
  documentary: ['docs', 'structure'],
  decisions: ['decisions'],
  episodic: ['decisions'],
  personal: []
}
const TIE = 0.55

/**
 * Clasifica el mensaje. Reglas: puntúa cada categoría; si dos superan el umbral y están cerca, es `combined` con la unión de sus fuentes;
 * sin señal clara pero con mención al proyecto, cae a una consulta estructural mínima (`ambiguous`); sin nada, `none` (sin recuperación extra).
 * `personal`: el proyecto no aporta nada (el motor personal ya recupera hechos, episodios y observaciones).
 */
export function classifyIntent(message: string): IntentResult {
  const t = norm(message).slice(0, 2000)
  const score = new Map<Cat, number>()
  const signals: string[] = []
  for (const r of RULES) {
    if (!r.re.test(t)) continue
    score.set(r.cat, (score.get(r.cat) ?? 0) + r.w)
    signals.push(r.id)
  }
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1])
  const top = ranked[0]
  if (!top || top[1] < 1) {
    if (PROJECTISH.test(t)) return { intent: 'structural', sources: ['structure', 'docs'], signals: ['projectish'], ambiguous: true }
    return { intent: 'none', sources: [], signals, ambiguous: false }
  }
  const second = ranked[1]
  if (second && second[1] >= 1.5 && second[1] >= TIE * top[1]) {
    const sources = [...new Set([...SRC[top[0]], ...SRC[second[0]]])]
    return { intent: 'combined', sources, signals, ambiguous: false }
  }
  // «personal» puro no consulta el proyecto; el resto sí. «¿dónde está X?» también mira quién lo usa (vecinos del archivo hallado)
  const sources = signals.includes('where') && top[0] === 'structural' ? [...SRC.structural, 'relations' as Source] : SRC[top[0]]
  return { intent: top[0], sources, signals, ambiguous: top[1] < 1.5 }
}
