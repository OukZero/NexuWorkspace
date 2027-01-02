// Flujos guiados de exportación e importación (Hito 17). Las decisiones de disco y permisos siguen en el proceso principal.
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { KxFileCategory, KxFileSelection, KxInspection, KxMode, KxOpenResult, KxPreview, KxProject, KxRestorePlan, KxRestoreReport, KxStage } from '../../../../shared/types'
import { useUi } from '../../ui'
import { Categories, Exclusions, Paths, plural, size } from './KxSummary'

const CATEGORY: Record<KxFileCategory, string> = { code: 'Código', manifest: 'Proyectos y manifiestos', config: 'Configuración', doc: 'Documentación', resource: 'Recursos y binarios' }
const ALL = Object.keys(CATEGORY) as KxFileCategory[]
const when = (t: number): string => new Date(t).toLocaleString()

/** Etapa y avance que informa el proceso principal, con la opción de cancelar. */
function Progress({ fallback }: { fallback: string }): ReactNode {
  const ui = useUi()
  const [stage, setStage] = useState<KxStage | null>(null)
  useEffect(() => window.api.onKxStage(setStage), [])
  return (
    <div className="kx-progress" role="status">
      <span>
        {stage?.label ?? fallback}
        {stage?.done ? ` · ${stage.done}${stage.total ? ` de ${stage.total}` : ' archivos'}` : '…'}
      </span>
      <progress max={stage?.total || undefined} value={stage?.total ? stage.done : undefined} />
      <button className="btn sm" onClick={() => void ui.run('personal:kx-cancel')}>Cancelar</button>
    </div>
  )
}

// ── exportación ──
type Saved = { path: string; size: number; encrypted: boolean; at: number }

export function ExportFlow({ mail }: { mail(preview: KxPreview, pass: string | undefined, passOk: boolean, encrypted: boolean): ReactNode }): ReactNode {
  const ui = useUi()
  const [projects, setProjects] = useState<KxProject[] | null>(null)
  const [pid, setPid] = useState(0)
  const [mode, setMode] = useState<KxMode>('project')
  const [include, setInclude] = useState({ proposals: true, observations: true, history: true })
  const [files, setFiles] = useState<KxFileSelection>({})
  const [preview, setPreview] = useState<KxPreview | null>(null)
  const [view, setView] = useState<{ path: string; text: string } | null>(null)
  const [encrypt, setEncrypt] = useState(false)
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const [saved, setSaved] = useState<Saved | null>(null)

  useEffect(() => {
    void ui.run('personal:kx-projects').then((r) => {
      setProjects(r ?? [])
      setPid(r?.find((p) => p.ready)?.id ?? 0)
    })
    // solo al abrir: un aviso cambia `ui` y no debe pisar el proyecto elegido
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const reset = (): void => {
    setPreview(null)
    setView(null)
    setNote('')
    setSaved(null)
  }
  const generate = async (selection: KxFileSelection = files): Promise<void> => {
    reset()
    setBusy('Preparando contenido')
    const r = await ui.run('personal:kx-preview', { projectId: pid, mode, include, files: mode === 'project' ? selection : undefined })
    setBusy('')
    if (r) setPreview(r)
  }
  const change = (v: KxFileSelection): void => {
    setFiles(v)
    void generate(v)
  }
  const passOk = !encrypt || (pass.length >= 10 && pass === pass2)
  const save = async (): Promise<void> => {
    if (!preview) return
    setNote('')
    setBusy('Exportando')
    const r = await ui.run('personal:kx-export', preview.previewId, encrypt ? pass : undefined)
    setBusy('')
    if (!r) return
    if (r.canceled) setNote('Guardado cancelado: no se ha escrito nada.')
    else setSaved({ ...r, at: Date.now() })
  }

  if (!projects) return <p className="asst-hint" role="status">Cargando proyectos…</p>
  if (!projects.length) return <p className="asst-hint">Aún no hay carpetas autorizadas. Añade una en «Carpetas autorizadas», prepárala y explórala.</p>

  const info = preview && { counts: preview.counts, files: preview.project?.files, technologies: preview.technologies, dependencies: preview.counts.dependencias ?? 0, plans: preview.plans }

  if (saved && preview && info)
    return (
      <section aria-label="Exportación completada" className="asst-kx-project">
        <h3>{preview.warnings.length ? 'Exportación completada con advertencias' : 'Exportación completada'}</h3>
        <p>
          Guardado en <b>{saved.path}</b> ({size(saved.size)}{saved.encrypted ? ', cifrado' : ', sin cifrar'}) · {when(saved.at)}
        </p>
        <Categories info={info} />
        {preview.warnings.map((w) => <p key={w} className="asst-kx-warn">{w}</p>)}
        {preview.project && <Exclusions files={preview.project.files} />}
        <p className="asst-hint">Para recuperarlo: en la otra instalación, Portabilidad → Importar, y elige este archivo.</p>
        <div className="asst-kx-row">
          <button className="btn primary" onClick={() => void ui.run('personal:kx-reveal', 'export')}>Abrir ubicación</button>
          <button className="btn" onClick={reset}>Hacer otra exportación</button>
        </div>
        {mail(preview, encrypt ? pass : undefined, passOk, encrypt)}
      </section>
    )

  const chosen = projects.find((p) => p.id === pid)
  const included = preview?.project?.files.filter((f) => f.status === 'included') ?? []
  const omit = files.omit ?? []
  const categories = files.categories ?? ALL
  const folders = [...new Set([...included.filter((f) => f.path.includes('/')).map((f) => f.path.split('/')[0]), ...omit])].sort()
  const toggle = <T,>(list: T[], item: T, on: boolean): T[] => (on ? [...list, item] : list.filter((x) => x !== item))

  return (
    <div className="asst-kx-body">
      <h3>Exportar proyecto</h3>
      <p className="asst-hint">Crea un paquete portable para recuperar el proyecto en otra instalación de NexuWorkspace, o para guardarlo como copia de respaldo.</p>
      <label className="asst-kx-field">
        Proyecto
        <select value={pid} onChange={(e) => (setPid(Number(e.target.value)), setFiles({}), reset())}>
          <option value={0}>Elige un proyecto…</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.ready}>{p.name}{p.ready ? '' : ` — ${p.reason}`}</option>
          ))}
        </select>
      </label>
      <details>
        <summary>Opciones: qué exportar</summary>
        <fieldset>
          <legend>Tipo de paquete</legend>
          <label><input type="radio" name="kx-mode" checked={mode === 'project'} onChange={() => (setMode('project'), reset())} /> Proyecto completo (recomendado): archivos originales y conocimiento</label>
          <label><input type="radio" name="kx-mode" checked={mode === 'knowledge'} onChange={() => (setMode('knowledge'), reset())} /> Solo conocimiento: sin archivos</label>
          <label><input type="radio" name="kx-mode" checked={mode === 'continuity'} onChange={() => (setMode('continuity'), reset())} /> Continuidad completa: conocimiento, estructura y operación, sin archivos</label>
          {(['proposals', 'observations', 'history'] as const).map((k) => (
            <label key={k}>
              <input type="checkbox" checked={include[k]} onChange={(e) => (setInclude({ ...include, [k]: e.target.checked }), reset())} />{' '}
              {k === 'proposals' ? 'Propuestas pendientes (marcadas como sin confirmar)' : k === 'observations' ? 'Observaciones de la carpeta' : 'Historial y planes'}
            </label>
          ))}
        </fieldset>
      </details>
      {!preview && !busy && <button className="btn primary" disabled={!pid || !chosen?.ready} onClick={() => void generate()}>Revisar contenido</button>}
      {busy && <Progress fallback={busy} />}
      {preview && info && !busy && (
        <section aria-label="Revisión del paquete">
          <h3>Esto es lo que vas a guardar</h3>
          <p>Paquete de {size(preview.size)}</p>
          <Categories info={info} />
          {preview.warnings.map((w) => <p key={w} className="asst-kx-warn">{w}</p>)}
          {preview.findings.length ? (
            <ul className="asst-kx-warn">{preview.findings.map((f) => <li key={f}>{f}</li>)}</ul>
          ) : (
            <p className="asst-hint">No se detectaron secretos en el conocimiento. La detección es por patrones: revisa el contenido.</p>
          )}
          {preview.project && (
            <>
              <Exclusions files={preview.project.files} include={(path) => change({ ...files, allow: [...(files.allow ?? []), path] })} />
              {!!files.allow?.length && (
                <p className="asst-kx-warn">
                  Incluidos por excepción: {files.allow.join(', ')}. <button className="btn sm ghost" onClick={() => change({ ...files, allow: [] })}>Quitar excepciones</button>
                </p>
              )}
              <Paths title="Dependencias rotas por la selección" paths={preview.project.missing} />
              <details>
                <summary>Elegir carpetas y tipos de archivo</summary>
                <fieldset>
                  <legend>Tipos de archivo</legend>
                  {ALL.map((c) => (
                    <label key={c}><input type="checkbox" checked={categories.includes(c)} onChange={(e) => change({ ...files, categories: toggle(categories, c, e.target.checked) })} /> {CATEGORY[c]}</label>
                  ))}
                </fieldset>
                {folders.length > 0 && (
                  <fieldset>
                    <legend>Carpetas</legend>
                    {folders.map((f) => (
                      <label key={f}><input type="checkbox" checked={!omit.includes(f)} onChange={(e) => change({ ...files, omit: toggle(omit, f, !e.target.checked) })} /> {f}/</label>
                    ))}
                  </fieldset>
                )}
              </details>
            </>
          )}
          <details>
            <summary>Ver los documentos del paquete</summary>
            <ul className="asst-kx-files">
              {preview.files.map((f) => (
                <li key={f.path}>
                  <button className="btn sm ghost" onClick={() => void ui.run('personal:kx-preview-file', preview.previewId, f.path).then((t) => t !== undefined && setView({ path: f.path, text: t }))}>{f.path}</button>
                </li>
              ))}
            </ul>
            {view && (
              <>
                <b>{view.path}</b>
                <pre className="asst-kx-view" tabIndex={0}>{view.text}</pre>
              </>
            )}
          </details>
          <label><input type="checkbox" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} /> Cifrar con contraseña</label>
          {encrypt && (
            <div className="asst-kx-row">
              <input type="password" aria-label="Contraseña" placeholder="Contraseña (mín. 10)" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />
              <input type="password" aria-label="Repite la contraseña" placeholder="Repítela" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} />
              <small className="asst-hint">No se guarda en ningún sitio: si la pierdes, el paquete no se puede abrir.</small>
            </div>
          )}
          <button className="btn primary" disabled={!passOk} onClick={() => void save()}>Exportar proyecto</button>
          {note && <p role="status">{note}</p>}
          {mail(preview, encrypt ? pass : undefined, passOk, encrypt)}
        </section>
      )}
    </div>
  )
}

// ── importación ──
type Plan = Extract<KxRestorePlan, { canceled: false }>

/** Paquete abierto: explica qué se recupera y reconstruye con una sola acción. */
function Ready({ found, plan, onPlan, onDone, onAsk }: { found: KxInspection; plan: Plan | null; onPlan(p: Plan): void; onDone(): void; onAsk?(projectId: number, text: string): void }): ReactNode {
  const ui = useUi()
  const [overwrite, setOverwrite] = useState<string[]>([])
  const [adopt, setAdopt] = useState(false)
  const [diff, setDiff] = useState<{ path: string; current: string; incoming: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const [report, setReport] = useState<KxRestoreReport | null>(null)
  const content = found.project!
  const left = content.files.filter((f) => f.status !== 'included')

  const pick = async (): Promise<void> => {
    const r = await ui.run('personal:kx-restore-pick', found.token)
    if (!r || r.canceled) return
    setOverwrite([])
    setDiff(null)
    setFailed('')
    onPlan(r)
  }
  const run = async (): Promise<void> => {
    setBusy(true)
    setFailed('')
    try {
      setReport(await window.api.call('personal:kx-restore', found.token, { overwrite, adopt }))
      onDone()
    } catch (e) {
      setFailed((e as Error).message) // el mensaje dice si se deshizo lo escrito
    }
    setBusy(false)
  }

  const of = (s: 'new' | 'same' | 'conflict' | 'blocked'): string[] => plan?.files.filter((f) => f.state === s).map((f) => f.path) ?? []

  if (report) {
    const incomplete = !report.projectId || (report.knowledge.imported === 0 && report.errors.length > 0)
    const title = incomplete ? 'Reconstrucción incompleta' : report.errors.length || report.kept.length ? 'Reconstrucción completada con advertencias' : 'Reconstrucción completada'
    const ask = `Acabo de reconstruir el proyecto «${found.name}» desde un paquete. Se recuperaron ${report.verified} archivos originales y ${report.knowledge.imported} elementos de conocimiento (${report.knowledge.pending} pendientes de revisar). No venían ${report.excluded} elementos${left.length ? ` (${left.slice(0, 8).map((f) => f.path).join(', ')})` : ''} y las dependencias no están instaladas. Explícame cómo está organizado el proyecto y qué me falta para continuar.`
    return (
      <section aria-label="Informe de reconstrucción" className="asst-kx-project">
        <h3>{title}</h3>
        <p>{report.destination}</p>
        <p>
          {plural(report.written.length, 'archivo recuperado', 'archivos recuperados')} · {report.replaced.length} reemplazados · {report.unchanged.length} ya estaban · {report.kept.length} conservados sin cambios · <b>{report.verified} originales verificados</b>
        </p>
        <p>
          Conocimiento: {report.knowledge.imported} elementos, {report.knowledge.adopted} confirmados, {report.knowledge.pending} pendientes de revisar, {report.knowledge.duplicates} ya conocidos, {report.knowledge.conflicts} conflictos.
        </p>
        <p className="asst-kx-warn">
          Falta para trabajar: instalar las dependencias y configurar las credenciales{left.length ? `, y ${plural(report.excluded, 'elemento excluido', 'elementos excluidos')} que no venía en el paquete` : ''}. No se ejecutó código ni se instaló nada.
        </p>
        <Paths title="Conflictos conservados" paths={report.kept} open />
        <Paths title="No recuperables" paths={report.unrecoverable} open />
        <Paths title="No venía en el paquete" paths={left.map((f) => `${f.path} — ${f.reason}`)} />
        {report.backupDir && <p className="asst-hint">Copia de lo reemplazado: {report.backupDir}</p>}
        {report.errors.map((e) => <p key={e} className="asst-error" role="alert">{e}</p>)}
        <div className="asst-kx-row">
          {report.projectId > 0 && onAsk && <button className="btn primary" onClick={() => onAsk(report.projectId, ask)}>Abrir en el asistente</button>}
          <button className="btn" onClick={() => void ui.run('personal:kx-reveal', 'restore', found.token)}>Abrir carpeta</button>
        </div>
      </section>
    )
  }

  const short = !!plan && plan.freeBytes >= 0 && plan.neededBytes > plan.freeBytes
  const confirmable = (found.counts.fact ?? 0) + (found.counts.decision ?? 0) > 0
  return (
    <section aria-label="Reconstruir proyecto" className="asst-kx-project">
      <Exclusions files={content.files} />
      <Paths title="Archivos que se recuperarán" paths={content.files.filter((f) => f.status === 'included').map((f) => f.path)} />
      {plan && (
        <div className="kx-dest">
          <span>Se reconstruirá en</span>
          <b>{plan.destination}</b>
          <button className="btn sm ghost" disabled={busy} onClick={() => void pick()}>Cambiar carpeta…</button>
          <small className="asst-hint">
            {plan.exists ? 'La carpeta ya existe' : 'Se creará la carpeta'} · {of('new').length} nuevos · {of('same').length} ya iguales · {of('conflict').length} con diferencias · {of('blocked').length} bloqueados
          </small>
        </div>
      )}
      {!plan && <button className="btn" onClick={() => void pick()}>Elegir carpeta…</button>}
      {plan?.elsewhere && <p className="asst-kx-warn">Este proyecto ya se reconstruyó en {plan.elsewhere}. Si sigues, quedará una segunda copia.</p>}
      {short && <p className="asst-error" role="alert">No hay espacio suficiente: hacen falta {size(plan!.neededBytes)} y quedan {size(plan!.freeBytes)}.</p>}
      <Paths title="Bloqueados: hay un enlace o una carpeta donde debería ir el archivo" paths={of('blocked')} open />
      {of('conflict').length > 0 && (
        <fieldset>
          <legend>Decide: estos archivos ya existen y son distintos</legend>
          <p className="asst-hint">Se conserva lo que tienes. Marca solo los que quieras sustituir por la versión del paquete (perderías tus cambios; se guarda una copia).</p>
          {of('conflict').slice(0, 200).map((p) => (
            <div className="asst-kx-row" key={p}>
              <label><input type="checkbox" checked={overwrite.includes(p)} onChange={(e) => setOverwrite(e.target.checked ? [...overwrite, p] : overwrite.filter((x) => x !== p))} /> {p}</label>
              <button className="btn sm ghost" onClick={() => void ui.run('personal:kx-restore-diff', found.token, p).then((d) => d && setDiff({ path: p, ...d }))}>Ver diferencias</button>
            </div>
          ))}
        </fieldset>
      )}
      {diff && (
        <div className="asst-kx-diff">
          <div><b>Ahora en {diff.path}</b><pre className="asst-kx-view" tabIndex={0}>{diff.current}</pre></div>
          <div><b>En el paquete</b><pre className="asst-kx-view" tabIndex={0}>{diff.incoming}</pre></div>
        </div>
      )}
      {confirmable && (
        <label className="kx-adopt">
          <input type="checkbox" checked={adopt} onChange={(e) => setAdopt(e.target.checked)} />
          <span>
            Confío en el origen: usar como confirmado lo que allí estaba confirmado
            <small className="asst-hint">Sin marcarlo, el conocimiento se importa igual pero el asistente no lo usará hasta que lo revises.</small>
          </span>
        </label>
      )}
      {failed && <p className="asst-error" role="alert">{failed}</p>}
      {busy ? <Progress fallback="Reconstruyendo" /> : <button className="btn primary kx-main" disabled={!plan || short} onClick={() => void run()}>Reconstruir proyecto</button>}
      <p className="asst-hint">No se borra nada, no se usa Git y no se ejecuta código. El proyecto queda registrado en solo lectura.</p>
    </section>
  )
}

export function ImportFlow({ projects, onImported, onAsk }: { projects: KxProject[]; onImported(openId?: number): void; onAsk?(projectId: number, text: string): void }): ReactNode {
  const ui = useUi()
  const [locked, setLocked] = useState<{ token: string; fileName: string; error: string } | null>(null)
  const [found, setFound] = useState<KxInspection | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [target, setTarget] = useState(0)
  const [pass, setPass] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [over, setOver] = useState(false)

  const take = async (r: KxOpenResult | undefined): Promise<void> => {
    if (!r) return
    if (r.status === 'canceled') return setNote('No se eligió ningún archivo.')
    if (r.status === 'locked') return setLocked(r)
    setLocked(null)
    setPass('')
    setFound(r.inspection)
    setTarget(r.inspection.candidates[0]?.projectId ?? 0)
    if (r.inspection.project) {
      const p = await ui.run('personal:kx-restore-suggest', r.inspection.token)
      if (p && !p.canceled) setPlan(p)
    }
  }
  const open = async (call: () => Promise<KxOpenResult | undefined>): Promise<void> => {
    setNote('')
    setFound(null)
    setPlan(null)
    setLocked(null)
    setBusy('Analizando el paquete')
    const r = await call()
    setBusy('')
    await take(r)
  }
  const confirm = async (): Promise<void> => {
    if (!found) return
    setBusy('Importando')
    const r = await ui.run('personal:kx-import', found.token, target)
    setBusy('')
    if (!r) return
    setFound(null)
    setNote(`Importado «${r.name}»: ${r.items} elementos, ${r.duplicates} duplicados, ${r.conflicts} conflictos. Nada se ha dado por confirmado.`)
    onImported(r.id)
  }
  const cancel = async (): Promise<void> => {
    if (found) await ui.run('personal:kx-discard', found.token)
    setFound(null)
    setLocked(null)
    setNote('Importación cancelada: no se ha guardado nada.')
  }

  return (
    <div
      className={`asst-kx-body kx-drop${over ? ' over' : ''}`}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const file = e.dataTransfer.files[0]
        if (file && !busy) void open(() => ui.run('personal:kx-open-path', window.api.pathOfDropped(file)))
      }}
    >
      <h3>Importar proyecto</h3>
      <p className="asst-hint">Recupera los archivos y el conocimiento de un proyecto exportado desde NexuWorkspace. Elige el paquete o suéltalo aquí.</p>
      {!busy && <button className={`btn ${found ? '' : 'primary'}`} onClick={() => void open(() => ui.run('personal:kx-open'))}>Importar proyecto…</button>}
      {busy && <Progress fallback={busy} />}
      {locked && (
        <form
          className="asst-kx-row"
          onSubmit={(e) => {
            e.preventDefault()
            void ui.run('personal:kx-unlock', locked.token, pass).then(take)
          }}
        >
          <span>«{locked.fileName}» está cifrado.</span>
          <input type="password" aria-label="Contraseña del paquete" value={pass} onChange={(e) => setPass(e.target.value)} />
          <button className="btn sm primary" disabled={!pass}>Abrir</button>
          <button type="button" className="btn sm" onClick={() => void cancel()}>Cancelar</button>
          {locked.error && <p className="asst-error" role="alert">{locked.error}</p>}
        </form>
      )}
      {found && (
        <section key={found.token} aria-label="Resumen del paquete">
          <h3>{found.name}</h3>
          <p className="asst-hint">
            {found.mode === 'project' ? 'Proyecto completo' : found.mode === 'continuity' ? 'Continuidad completa' : 'Solo conocimiento'} · exportado el {when(found.createdAt)} · formato v{found.schemaVersion} · {found.encrypted ? 'cifrado' : 'sin cifrar'} · integridad correcta
          </p>
          <Categories info={{ counts: found.counts, files: found.project?.files, technologies: found.technologies, dependencies: found.dependencies, plans: found.plans }} />
          {found.warnings.map((w) => <p key={w} className="asst-kx-warn">{w}</p>)}
          {found.project && <Ready found={found} plan={plan} onPlan={setPlan} onDone={() => onImported()} onAsk={onAsk} />}
          {found.project ? (
            <button className="btn sm ghost" onClick={() => void cancel()}>Cerrar el paquete</button>
          ) : (
            <>
              {found.duplicateOf ? (
                <p className="asst-kx-warn">Este paquete ya está importado.</p>
              ) : (
                <label className="asst-kx-field">
                  Asociar a un proyecto local
                  <select value={target} onChange={(e) => setTarget(Number(e.target.value))}>
                    <option value={0}>Sin asociar por ahora</option>
                    {projects.filter((p) => p.ready).map((p) => {
                      const c = found.candidates.find((x) => x.projectId === p.id)
                      return <option key={p.id} value={p.id}>{p.name}{c ? ` — ${c.why}` : ''}</option>
                    })}
                  </select>
                </label>
              )}
              <div className="asst-kx-row">
                <button className="btn primary" disabled={!!found.duplicateOf || !!busy} onClick={() => void confirm()}>Importar</button>
                <button className="btn" onClick={() => void cancel()}>Cancelar</button>
              </div>
            </>
          )}
        </section>
      )}
      {note && <p role="status">{note}</p>}
    </div>
  )
}
