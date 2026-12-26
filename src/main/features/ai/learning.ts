import { TRACKS } from '../../../shared/courses'
import type { LessonState } from '../../../shared/types'
import { commit, getDb } from '../../db'
import { askClaude } from './summary'

const pending = new Map<string, Promise<LessonState>>()

function find(id: string) {
  for (const track of TRACKS)
    for (const course of track.courses) {
      const lesson = course.lessons.find((l) => l.id === id)
      if (lesson) return { track, course, lesson }
    }
  throw new Error('Lección no encontrada')
}

const stateOf = (id: string): LessonState => ((getDb().learning ??= {})[id] ??= {})

export const listLearning = (): Record<string, LessonState> => getDb().learning ?? {}

export function setLessonDone(id: string, done: boolean): LessonState {
  find(id)
  const s = stateOf(id)
  s.done = done
  commit()
  return s
}

async function write(id: string): Promise<LessonState> {
  const { track, course, lesson } = find(id)
  const prompt = [
    'Eres profesor y escribes una lección práctica en español, clara y sin relleno.',
    `RUTA: ${track.title}\nCURSO: ${course.title}\nLECCIÓN: ${lesson.title}`,
    `OBJETIVO: ${lesson.goal}`,
    `ALUMNOS: ${track.level}`,
    course.format ?? 'Estructura: la idea clave en pocas líneas, el paso a paso con un ejemplo concreto, errores habituales y un reto final para practicar (sin la solución). Entre 500 y 900 palabras.',
    'Formato: markdown con secciones `##` (y `###` para subpasos), listas y bloques de código. No empieces repitiendo el título de la lección. Avisos de costes o riesgos como cita (`>`). No uses tablas. No pongas enlaces: la app ya muestra las lecturas recomendadas.',
    'Si un paso puede generar costes en la nube, avísalo antes del paso y explica cómo borrar lo creado. Si no estás seguro de un precio o límite, no des la cifra.'
  ].join('\n\n')
  const out = await askClaude(prompt, getDb().settings.claudeCmd, 600000, 'sonnet')
  const s = stateOf(id)
  s.text = out.replace(/\r/g, '').trim()
  s.generatedAt = Date.now()
  commit()
  return s
}

/** Redacta la lección una sola vez y la guarda; `force` la vuelve a escribir. */
export function openLesson(id: string, force?: boolean): Promise<LessonState> {
  const saved = getDb().learning?.[id]
  if (saved?.text && !force) return Promise.resolve(saved)
  // salir de la vista y volver a pedirla no debe pagar la lección dos veces
  let p = pending.get(id)
  if (!p) {
    p = write(id).finally(() => pending.delete(id))
    pending.set(id, p)
  }
  return p
}
