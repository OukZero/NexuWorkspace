// Explicación de lo que lleva un paquete (Hito 17). Todo sale de los datos reales del paquete: nada se da por incluido si no está.
import type { ReactNode } from 'react'
import type { KxFileEntry } from '../../../../shared/types'

export const size = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
const LIST = 200

export function Paths({ title, paths, open }: { title: string; paths: string[]; open?: boolean }): ReactNode {
  if (!paths.length) return null
  return (
    <details open={open}>
      <summary>{title} ({paths.length})</summary>
      <ul className="asst-kx-files">
        {paths.slice(0, LIST).map((p) => <li key={p}>{p}</li>)}
        {paths.length > LIST && <li>… y {paths.length - LIST} más</li>}
      </ul>
    </details>
  )
}

const GROUPS: { id: string; title: string; effect: string; match(f: KxFileEntry): boolean }[] = [
  { id: 'unreadable', title: 'No se pudieron leer', effect: 'No viajan. Comprueba que ningún programa los tenga bloqueados y vuelve a exportar.', match: (f) => f.status === 'unreadable' },
  { id: 'secret', title: 'Credenciales y posibles secretos', effect: 'Tendrás que volver a configurarlos en el equipo de destino.', match: (f) => /sensible|secreto|credenciales|claves/.test(f.reason) },
  { id: 'deps', title: 'Dependencias, compilación y cachés', effect: 'Normalmente habrá que instalar las dependencias y compilar de nuevo.', match: (f) => /regenerable/.test(f.reason) },
  { id: 'temp', title: 'Temporales y registros', effect: 'No hacen falta para seguir trabajando.', match: (f) => /temporal/.test(f.reason) },
  { id: 'db', title: 'Bases de datos locales', effect: 'Sus datos no se podrán recuperar desde el paquete.', match: (f) => /base de datos/.test(f.reason) },
  { id: 'git', title: 'Historial de Git', effect: 'Se recuperan los archivos actuales, no sus versiones anteriores.', match: (f) => /Git/.test(f.reason) },
  { id: 'choice', title: 'Fuera por tu selección o tu privacidad', effect: 'No se podrán reconstruir desde este paquete.', match: (f) => /seleccionad|privacidad/.test(f.reason) },
  { id: 'other', title: 'Otros (enlaces, tamaño, nombres no admitidos)', effect: 'No se podrán reconstruir desde este paquete.', match: () => true }
]

/** Exclusiones agrupadas por motivo, cada una con su consecuencia. `include` permite pedir una excepción donde se admite. */
export function Exclusions({ files, include }: { files: KxFileEntry[]; include?(path: string): void }): ReactNode {
  let rest = files.filter((f) => f.status !== 'included')
  if (!rest.length) return <p className="asst-hint">No se excluyó ningún archivo.</p>
  const groups = GROUPS.map((g) => {
    const mine = rest.filter(g.match)
    rest = rest.filter((f) => !mine.includes(f))
    return { ...g, mine }
  }).filter((g) => g.mine.length)
  return (
    <details>
      <summary>Qué queda fuera y qué implica ({files.filter((f) => f.status !== 'included').length})</summary>
      {groups.map((g) => (
        <section key={g.id} className="kx-excl">
          <b>{g.title} ({g.mine.length})</b>
          <p className="asst-hint">{g.effect}</p>
          <ul className="asst-kx-files">
            {g.mine.slice(0, LIST).map((f) => (
              <li key={f.path}>
                {include && f.overridable ? (
                  <label><input type="checkbox" checked={false} onChange={() => include(f.path)} aria-label={`Incluir ${f.path}`} /> {f.path}</label>
                ) : (
                  <span>{f.path}</span>
                )}{' '}
                <small>— {f.reason}</small>
              </li>
            ))}
            {g.mine.length > LIST && <li>… y {g.mine.length - LIST} más</li>}
          </ul>
        </section>
      ))}
    </details>
  )
}

export interface ContentInfo {
  counts: Record<string, number>
  files?: KxFileEntry[]
  technologies: string[]
  dependencies: number
  plans: number
}

type State = 'Incluida' | 'Parcial' | 'No incluida'
function Card({ title, state, has, use }: { title: string; state: State; has: string; use: string }): ReactNode {
  return (
    <li className={`kx-card kx-${state === 'Incluida' ? 'full' : state === 'Parcial' ? 'part' : 'none'}`}>
      <header><b>{title}</b><span>{state}</span></header>
      <p>{has}</p>
      <p className="asst-hint">{use}</p>
    </li>
  )
}

const join = (parts: (string | false)[]): string => parts.filter(Boolean).join(' · ')

/** Las cuatro categorías de un paquete. `verb` cambia entre exportar («permitirá») e importar («podrás»). */
export function Categories({ info }: { info: ContentInfo }): ReactNode {
  const n = (k: string): number => info.counts[k] ?? 0
  const included = info.files?.filter((f) => f.status === 'included') ?? []
  const left = (info.files?.length ?? 0) - included.length
  const unreadable = info.files?.filter((f) => f.status === 'unreadable').length ?? 0
  const memory = n('fact') + n('decision') + n('observation') + n('summary') + n('cerebro')
  const history = n('history') + n('proposal')
  const technical = info.technologies.length + info.dependencies + n('archivos')
  return (
    <ul className="kx-cards" aria-label="Contenido del paquete">
      <Card
        title="Archivos del proyecto"
        state={!included.length ? 'No incluida' : left ? 'Parcial' : 'Incluida'}
        has={included.length
          ? join([plural(included.length, 'archivo', 'archivos'), size(included.reduce((a, f) => a + f.size, 0)), !!left && plural(left, 'exclusión', 'exclusiones'), !!unreadable && plural(unreadable, 'no legible', 'no legibles')])
          : `Sin contenido de archivos${n('archivos') ? `: solo la lista de ${n('archivos')}` : ''}.`}
        use={included.length ? 'Código, carpetas y configuración permitida: permite reconstruir los archivos originales incluidos.' : 'No permite reconstruir el código.'}
      />
      <Card
        title="Conocimiento del proyecto"
        state={technical ? 'Incluida' : 'No incluida'}
        has={technical ? join([!!info.technologies.length && info.technologies.join(', '), !!info.dependencies && plural(info.dependencies, 'dependencia', 'dependencias'), !!n('archivos') && plural(n('archivos'), 'archivo analizado', 'archivos analizados')]) : 'El proyecto no tiene análisis.'}
        use="Arquitectura, módulos y relaciones que Nexu ha detectado, para entender el proyecto sin releerlo entero."
      />
      <Card
        title="Memoria y decisiones"
        state={memory ? 'Incluida' : 'No incluida'}
        has={memory ? join([!!n('fact') && plural(n('fact'), 'hecho', 'hechos'), !!n('decision') && plural(n('decision'), 'decisión', 'decisiones'), !!n('observation') && plural(n('observation'), 'observación', 'observaciones'), !!n('summary') && plural(n('summary'), 'resumen', 'resúmenes'), !!n('cerebro') && `${n('cerebro')} del Cerebro`]) : 'Todavía no hay nada registrado.'}
        use="El contexto acumulado, con su procedencia, para no empezar desde cero. Lo que no se registró no se puede recuperar."
      />
      <Card
        title="Información operativa"
        state={history ? 'Incluida' : 'No incluida'}
        has={history ? join([!!n('history') && plural(n('history'), 'registro de historial', 'registros de historial'), !!info.plans && plural(info.plans, 'plan', 'planes'), !!n('proposal') && plural(n('proposal'), 'propuesta pendiente', 'propuestas pendientes')]) : 'Sin historial ni propuestas.'}
        use="Historial y planes quedan como referencia (no se vuelven a ejecutar); las propuestas siguen pendientes de tu revisión."
      />
    </ul>
  )
}
