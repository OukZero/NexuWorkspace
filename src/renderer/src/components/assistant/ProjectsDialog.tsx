import { useCallback, useEffect, useState } from 'react'
import { projectStatus } from './piStatus'
import type { ReactNode } from 'react'
import type { PersonalPiAnalysis, PersonalPiRepo, PersonalPiScan, PersonalProject } from '../../../../shared/types'
import { useUi } from '../../ui'
import { Skeleton } from '../ui/EmptyState'
import { KnowledgeDialog } from './KnowledgeDialog'

export const ACCESS_LABEL: Record<PersonalProject['access'], string> = { none: 'Sin acceso', read: 'Solo lectura', write: 'Lectura y cambios supervisados' }

const ANALYSIS_LABEL: Record<Exclude<PersonalPiAnalysis['state'], ''>, string> = {
  running: 'Verificando',
  complete: 'Verificación completa',
  incomplete: 'Verificación incompleta',
  cancelled: 'Cancelada',
  revoked: 'Detenida: ya no hay autorización',
  superseded: 'Reemplazada o interrumpida por una exploración',
  error: 'Con error'
}

/** Resumen de la pasada de verificación. Solo recuentos; una pasada parcial nunca se presenta como completa. */
function analysisText(a: PersonalPiAnalysis, catalog = 0): string {
  if (!a.state) return ''
  // `total` es lo visitado hasta ahora: solo es el tamaño real cuando la pasada recorrió todo; si no, el denominador es el catálogo
  const finished = a.state === 'complete' || a.state === 'incomplete'
  const den = finished ? a.total : catalog
  const parts = [`${ANALYSIS_LABEL[a.state]}: ${den >= a.verified && den > 0 ? `${a.verified}/${den}` : a.verified} archivos verificados`]
  if (a.stale) parts.push(`${a.stale} cambiaron`)
  if (a.missing) parts.push(`${a.missing} ya no existen`)
  if (a.skipped) parts.push(`${a.skipped} omitidos`)
  if (a.errors) parts.push(`${a.errors} con error`)
  if (!a.catalogComplete && a.state !== 'running') parts.push('el catálogo estaba incompleto: explora de nuevo')
  return parts.join(' · ')
}

/** Estado real del análisis del proyecto. Registrar solo lo prepara: todavía no se lee ningún archivo. */
function PiLine({ repo, scan, analysis, canRegister, onRegister, onUnregister, onScan, onCancel, onAnalyze, onAnalyzeCancel, onKnowledge }: { repo?: PersonalPiRepo; scan?: PersonalPiScan; analysis?: PersonalPiAnalysis; canRegister: boolean; onRegister(): void; onUnregister(): void; onScan(deep: boolean): void; onCancel(): void; onAnalyze(): void; onAnalyzeCancel(): void; onKnowledge(): void }): ReactNode {
  const analyzing = !!analysis?.running
  const st = projectStatus(repo, analysis)
  const registered = !!repo && repo.state !== 'no_access'
  // cancelado, desactualizado o con error: la última pasada no llegó al final, el catálogo no está al día
  const incomplete = !!repo && (repo.state === 'cancelled' || repo.state === 'stale' || repo.state === 'error')
  return (
    <small className="asst-pi">
      {repo ? (
        <>
          Estado: <b className={`asst-st asst-st-${st.key}`} title={st.detail}>{st.label}</b>
          {repo.lastAnalysisAt ? ` · último análisis ${new Date(repo.lastAnalysisAt).toLocaleString()}` : ''}
          {repo.purgePending ? ' · purga pendiente (bloqueado)' : !repo.authorized && repo.reason ? ` · bloqueado: ${repo.reason}` : ''}
          {repo.scanning && scan ? ` · explorando: ${scan.eligible} archivos (${scan.added} nuevos, ${scan.modified} modificados)` : ''}
          {!repo.scanning && repo.state === 'updated' ? ` · ${repo.filesIndexed} archivos catalogados${repo.filesSkipped ? `, ${repo.filesSkipped} omitidos` : ''}` : ''}
          {incomplete && !repo.scanning ? ' · incompleto: el catálogo puede no estar al día' : ''}
          {repo.state !== 'indexing' && repo.error ? ` · ${repo.error}` : ''}
          {' · '}registrado el {new Date(repo.registeredAt).toLocaleDateString()}
        </>
      ) : (
        'Análisis: sin registrar'
      )}{' '}
      {registered ? (
        <>
          {repo?.scanning ? (
            <button className="btn sm" onClick={onCancel}>Cancelar exploración</button>
          ) : (
            <>
              <button className="btn sm" disabled={!repo?.authorized || analyzing} onClick={() => onScan(false)}>{incomplete || repo?.state === 'pending' ? 'Explorar' : 'Actualizar'}</button>{' '}
              <button className="btn sm" disabled={!repo?.authorized || analyzing} title="Vuelve a leer todos los archivos" onClick={() => onScan(true)}>Exploración profunda</button>{' '}
              {analyzing ? (
                <button className="btn sm" onClick={onAnalyzeCancel}>Cancelar verificación</button>
              ) : (
                <button className="btn sm" disabled={!repo?.authorized || repo.state === 'pending'} title="Comprueba que los archivos catalogados no cambiaron. Todavía no extrae contenido." onClick={onAnalyze}>Verificar catálogo</button>
              )}{' '}
            </>
          )}
          <button className="btn sm" disabled={!repo?.authorized || repo.state === 'pending' || !!repo.scanning} title="Explora archivos, símbolos y relaciones ya analizados (solo lectura)" onClick={onKnowledge}>Conocimiento</button>{' '}
          <button className="btn sm" disabled={!!repo?.scanning} onClick={onUnregister}>Dejar de analizar</button>
          {analysis?.state ? <><br />{analysisText(analysis, repo?.filesIndexed ?? 0)}</> : null}
        </>
      ) : (
        <button className="btn sm" disabled={!canRegister} onClick={onRegister}>Preparar para análisis</button>
      )}
    </small>
  )
}

/** Carpetas autorizadas: el techo global de acceso. Las conversaciones eligen un subconjunto y nunca lo superan. */
export function ProjectsDialog({ onClose, onChanged }: { onClose(): void; onChanged(): void }): ReactNode {
  const ui = useUi()
  const [list, setList] = useState<PersonalProject[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [knowing, setKnowing] = useState<PersonalProject | null>(null)
  const [repos, setRepos] = useState<PersonalPiRepo[]>([])

  const load = useCallback(async () => {
    const r = await ui.run('personal:projects')
    if (r) setList(r)
    else setFailed(true)
    const pi = await ui.run('personal:pi-repos')
    if (pi) {
      setRepos(pi)
      // el último resultado de cada proyecto registrado (el main no devuelve nada si ya no hay autorización)
      // en paralelo (antes una tras otra: la latencia crecía con el número de proyectos)
      const got = await Promise.all(pi.filter((r) => r.state !== 'no_access').map(async (r) => [r.projectId, await window.api.call('personal:pi-analyze-status', r.projectId).catch(() => null)] as const))
      const next: Record<number, PersonalPiAnalysis> = {}
      for (const [id, a] of got) if (a) next[id] = a
      setAnalyses(next)
    }
  }, [ui])
  const [analyses, setAnalyses] = useState<Record<number, PersonalPiAnalysis>>({})
  const piAnalyze = async (p: PersonalProject): Promise<void> => {
    if (await ui.run('personal:pi-analyze', p.id)) await load()
  }
  const piAnalyzeCancel = async (p: PersonalProject): Promise<void> => {
    await ui.run('personal:pi-analyze-cancel', p.id)
    await load()
  }
  const analyzingIds = Object.values(analyses).filter((a) => a.running).map((a) => a.projectId).join(',')
  useEffect(() => {
    if (!analyzingIds) return
    const t = setInterval(() => void load(), 1000) // mientras haya una pasada viva se refresca el progreso (solo recuentos)
    return () => clearInterval(t)
  }, [analyzingIds, load])
  const piRegister = async (p: PersonalProject): Promise<void> => {
    if (await ui.run('personal:pi-register', p.id)) await load()
  }
  const [scans, setScans] = useState<Record<number, PersonalPiScan>>({})
  const piScan = async (p: PersonalProject, deep: boolean): Promise<void> => {
    if (await ui.run('personal:pi-scan', p.id, deep)) await load()
  }
  const piCancel = async (p: PersonalProject): Promise<void> => {
    await ui.run('personal:pi-scan-cancel', p.id)
    await load()
  }
  const active = repos.filter((r) => r.scanning).map((r) => r.projectId).join(',')
  useEffect(() => {
    if (!active) return
    // mientras haya una exploración se consulta su progreso (solo recuentos) y el estado real
    const t = setInterval(() => {
      void (async () => {
        for (const id of active.split(',').map(Number)) {
          const s = await window.api.call('personal:pi-scan-status', id).catch(() => null)
          if (s) setScans((m) => ({ ...m, [id]: s }))
        }
        await load()
      })()
    }, 1000)
    return () => clearInterval(t)
  }, [active, load])
  const piUnregister = async (p: PersonalProject): Promise<void> => {
    if (!(await ui.confirm(`Se borrará lo que el asistente haya analizado de «${p.name}». La carpeta sigue autorizada y no se toca nada del disco.`, { title: 'Dejar de analizar', confirmLabel: 'Dejar de analizar', danger: true }))) return
    if (await ui.run('personal:pi-unregister', p.id)) await load()
  }
  useEffect(() => {
    void load()
  }, [load])

  const changed = async (): Promise<void> => {
    await load()
    onChanged()
  }
  const add = async (): Promise<void> => {
    const dir = await ui.run('folder:pick')
    if (dir && (await ui.run('personal:project-add', { path: dir }))) await changed()
  }
  const setAccess = async (p: PersonalProject, access: PersonalProject['access']): Promise<void> => {
    if (await ui.run('personal:project-set-access', p.id, access)) await changed()
  }
  const remove = async (p: PersonalProject): Promise<void> => {
    if (!(await ui.confirm(`«${p.name}» dejará de estar autorizada y se quitará de todas las conversaciones. No se borra nada del disco.`, { title: 'Quitar carpeta', confirmLabel: 'Quitar', danger: true }))) return
    if (await ui.run('personal:project-remove', p.id)) await changed()
  }

  return (
    <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog asst-dialog" role="dialog" aria-modal="true" aria-labelledby="asst-proj-title">
        <h2 id="asst-proj-title">Carpetas autorizadas</h2>
        <p className="asst-hint">Es el máximo que puede ver el asistente. Cada conversación elige un subconjunto y nunca lo amplía.</p>
        <details className="asst-more">
          <summary>Qué puede leer y modificar, y qué se bloquea siempre</summary>
          <p>Al chatear solo se lee; con «Lectura y cambios supervisados» una conversación puede, además, aplicar planes que tú apruebes: se ejecutan en una copia aislada y nada llega al proyecto hasta que lo aplicas. Para planificar, prepara la carpeta para análisis y explórala. Por seguridad no se aceptan carpetas del sistema, tu carpeta de usuario completa, los datos de la app ni `.ssh`, `.aws` o `.claude`, y siempre se bloquean archivos como `.env`, `*.pem`, `*.key` o `id_rsa*` dentro de las carpetas autorizadas. El bloqueo depende del modo restringido de Claude Code, no de un aislamiento del sistema operativo.</p>
        </details>
        {failed ? (
          <p className="asst-error" role="alert">No se pudieron cargar las carpetas.</p>
        ) : !list ? (
          <Skeleton label="Cargando carpetas" rows={2} />
        ) : list.length === 0 ? (
          <p className="asst-hint">Aún no hay carpetas autorizadas. Añade una para que el asistente pueda leer tu proyecto.</p>
        ) : (
          <ul className="asst-projects">
            {list.map((p) => (
              <li key={p.id}>
                <div className="asst-proj-main">
                  <b>{p.name}</b>
                  <small title={p.path}>{p.path}</small>
                  <PiLine repo={repos.find((r) => r.projectId === p.id)} scan={scans[p.id]} analysis={analyses[p.id]} onAnalyze={() => void piAnalyze(p)} onAnalyzeCancel={() => void piAnalyzeCancel(p)} onKnowledge={() => setKnowing(p)} canRegister={p.access !== 'none'} onRegister={() => void piRegister(p)} onUnregister={() => void piUnregister(p)} onScan={(deep) => void piScan(p, deep)} onCancel={() => void piCancel(p)} />
                </div>
                <select value={p.access} aria-label={`Acceso de ${p.name}`} onChange={(e) => void setAccess(p, e.target.value as PersonalProject['access'])}>
                  {(['none', 'read', 'write'] as const).map((a) => (
                    <option key={a} value={a}>{ACCESS_LABEL[a]}</option>
                  ))}
                </select>
                <button className="btn sm danger" onClick={() => void remove(p)}>Quitar</button>
              </li>
            ))}
          </ul>
        )}
        {knowing && list?.some((p) => p.id === knowing.id && p.access !== 'none') ? <KnowledgeDialog project={knowing} onClose={() => setKnowing(null)} /> : null}
        <div className="asst-actions">
          <button className="btn" onClick={() => void add()}>＋ Añadir carpeta</button>
          <button className="btn primary" onClick={onClose}>Listo</button>
        </div>
      </div>
    </div>
  )
}
