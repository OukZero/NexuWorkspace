import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { TRACKS } from '../../../../shared/courses'
import type { Course, Lesson, Track } from '../../../../shared/courses'
import type { LessonState } from '../../../../shared/types'
import { useUi } from '../../ui'
import { Markdown } from '../ui/Markdown'

const lessonsOf = (t: Track): Lesson[] => t.courses.flatMap((c) => c.lessons)

// el enlace dice a dónde lleva, no «Guía 1»
const docLabel = (u: string): string => {
  const { hostname, pathname } = new URL(u)
  if (hostname !== 'docs.aws.amazon.com') return hostname.replace(/^www\./, '')
  // la última parte de la ruta distingue dos guías del mismo servicio
  const parts = pathname.split('/').filter(Boolean)
  const page = parts.at(-1)!.replace(/\.html$/, '').replace(/-/g, ' ')
  return `AWS · ${parts[0]}: ${page}`
}

// la app ya pone el título: si la lección lo repite al empezar, se quita
const lessonBody = (text: string, title: string): string => {
  const [first = '', ...rest] = text.trimStart().split('\n')
  return first.replace(/^#{1,4}\s+/, '').trim().toLowerCase() === title.toLowerCase() ? rest.join('\n') : text
}

// mismos títulos (y en el mismo orden) que pinta Markdown, fuera de los bloques de código
const headingsOf = (md: string): { level: number; text: string }[] =>
  md.split('```').flatMap((part, i) =>
    i % 2 ? [] : part.split('\n').flatMap((l) => {
      const h = /^(#{1,4})\s+(.*)$/.exec(l)
      return h ? [{ level: h[1]!.length, text: h[2]!.replace(/[*`]/g, '') }] : []
    })
  )

export function LearnView(): ReactNode {
  const ui = useUi()
  const [states, setStates] = useState<Record<string, LessonState>>({})
  const [loaded, setLoaded] = useState(false)
  const [curId, setCurId] = useState<string | null>(null) // null = portada
  const [busy, setBusy] = useState<string[]>([]) // lecciones que se están redactando
  const body = useRef<HTMLElement>(null)

  useEffect(() => {
    void ui.run('learn:list').then((s) => {
      if (s) setStates(s)
      setLoaded(true)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    body.current?.scrollTo(0, 0)
  }, [curId])

  const put = (id: string, s: LessonState): void => setStates((m) => ({ ...m, [id]: { ...s } }))

  const generate = async (id: string, force?: boolean): Promise<void> => {
    setBusy((b) => [...b, id])
    const s = await ui.run('learn:open', id, force)
    if (s) put(id, s)
    setBusy((b) => b.filter((x) => x !== id))
  }

  const toggleDone = async (id: string): Promise<void> => {
    const s = await ui.run('learn:done', id, !states[id]?.done)
    if (s) put(id, s)
  }

  const doneIn = (ls: Lesson[]): number => ls.filter((l) => states[l.id]?.done).length

  const lessonButton = (l: Lesson): ReactNode => (
    <button key={l.id} className={'learn-item' + (l.id === curId ? ' on' : '') + (states[l.id]?.done ? ' done' : '')} aria-current={l.id === curId} onClick={() => setCurId(l.id)}>
      <span className="learn-mark" aria-label={states[l.id]?.done ? 'Completada' : 'Pendiente'}>{states[l.id]?.done ? '✓' : ''}</span>
      {l.title}
    </button>
  )

  const track = TRACKS.find((t) => lessonsOf(t).some((l) => l.id === curId))

  if (!track) {
    const courseCard = (c: Course): ReactNode => (
      <section key={c.title} className="learn-card">
        <header>
          <h3>{c.title}</h3>
          <small>{doneIn(c.lessons)}/{c.lessons.length}</small>
        </header>
        {c.lessons.map(lessonButton)}
      </section>
    )
    return (
      <div className="learn learn-home">
        <p className="learn-intro">Elige una lección. La primera vez que la abras puedes pedir que se redacte; después queda guardada en tu equipo.</p>
        {TRACKS.map((t) => {
          const ls = lessonsOf(t)
          const done = doneIn(ls)
          // se retoma por la primera lección sin terminar
          const next = ls.find((l) => !states[l.id]?.done) ?? ls[0]!
          return (
            <section key={t.id} className="learn-band" aria-label={t.title}>
              <div className="learn-route">
                <h2>{t.title}</h2>
                <p>{t.about}</p>
                <progress max={ls.length} value={done} aria-label={`Progreso de ${t.title}`} />
                <small>{done} de {ls.length} lecciones</small>
                <button className="btn primary" onClick={() => setCurId(next.id)}>{done ? 'Continuar' : 'Empezar'}</button>
              </div>
              <div className="learn-courses">
                <div className="learn-grid" data-n={t.courses.length}>{t.courses.map(courseCard)}</div>
              </div>
            </section>
          )
        })}
      </div>
    )
  }

  const all = lessonsOf(track)
  const i = all.findIndex((l) => l.id === curId)
  const lesson = all[i]!
  const course = track.courses.find((c) => c.lessons.includes(lesson))!
  const state = states[lesson.id]
  const writing = busy.includes(lesson.id)
  const prev = all[i - 1]
  const next = all[i + 1]
  const text = state?.text ? lessonBody(state.text, lesson.title) : ''
  const headings = headingsOf(text)
  // el índice solo muestra las secciones principales, no cada subpaso
  const top = Math.min(...headings.map((h) => h.level))
  const goHeading = (n: number): void => body.current?.querySelectorAll('.md-h')[n]?.scrollIntoView({ behavior: 'smooth' })

  return (
    <div className="learn learn-reader">
      <aside className="learn-list">
        <button className="btn" onClick={() => setCurId(null)}>← Todos los cursos</button>
        <div className="learn-progress">
          <b>{track.title}</b>
          <progress max={all.length} value={doneIn(all)} aria-label="Progreso de la ruta" />
          <small>{doneIn(all)} de {all.length} lecciones</small>
        </div>
        {track.courses.map((c) => (
          <section key={c.title}>
            <h3>{c.title}</h3>
            {c.lessons.map(lessonButton)}
          </section>
        ))}
      </aside>

      <article className="learn-main" ref={body}>
        <div className="learn-cols">
        <div className="learn-page">
          <header className="learn-head">
            <small>{course.title} · lección {course.lessons.indexOf(lesson) + 1} de {course.lessons.length}</small>
            <h2>{lesson.title}</h2>
            <p><b>Al terminar sabrás:</b> {lesson.goal}</p>
          </header>

          {writing && (
            <div className="learn-writing" role="status">
              <span className="learn-spin" aria-hidden="true" />
              <span><b>{text ? 'Rehaciendo la lección…' : 'Redactando la lección…'}</b> Puede tardar un par de minutos; puedes seguir usando la app.</span>
            </div>
          )}
          {writing && !text && (
            <div className="learn-skeleton" aria-hidden="true">
              {[40, 100, 92, 65, 30, 96, 80].map((w, n) => <i key={n} style={{ width: `${w}%` }} />)}
            </div>
          )}
          {text ? (
            <Markdown text={text} />
          ) : (
            loaded && !writing && (
              <div className="learn-card learn-empty">
                <p>Esta lección todavía no está redactada. Se genera una sola vez y queda guardada.</p>
                <button className="btn primary" onClick={() => void generate(lesson.id)}>Generar lección</button>
              </div>
            )
          )}

          {lesson.docs && (
            <div className="learn-docs">
              <b>Para seguir leyendo</b>
              {lesson.docs.map((u) => (
                <button key={u} className="btn" title={u} onClick={() => void ui.run('url:open', u)}>{docLabel(u)} ↗</button>
              ))}
            </div>
          )}

          <footer className="learn-foot">
            <button className="btn" disabled={!prev} title={prev?.title} onClick={() => prev && setCurId(prev.id)}>← Anterior</button>
            <div className="learn-actions">
              {state?.text && (
                <>
                  <button className="btn" disabled={writing} title="Vuelve a redactar la lección (gasta tokens)" onClick={() => void generate(lesson.id, true)}>Rehacer</button>
                  <button className={'btn' + (state.done ? '' : ' primary')} onClick={() => void toggleDone(lesson.id)}>{state.done ? 'Marcar como pendiente' : '✓ Marcar completada'}</button>
                </>
              )}
            </div>
            <button className="btn" disabled={!next} title={next?.title} onClick={() => next && setCurId(next.id)}>Siguiente →</button>
          </footer>
        </div>
        {headings.length > 1 && (
          <nav className="learn-toc" aria-label="En esta lección">
            <b>En esta lección</b>
            {headings.map((h, n) => h.level === top && <button key={n} onClick={() => goHeading(n)}>{h.text}</button>)}
          </nav>
        )}
        </div>
      </article>
    </div>
  )
}
