import { useState } from 'react'
import type { ReactNode } from 'react'
import type { FolderGroup, LaunchItem, Priority, RecurrenceType, Status, Subtask, Task, UndoPayload } from '../../../../shared/types'
import { taskTemplatesOf } from '../../../../shared/templates'
import { useDB } from '../../store'
import { DOW, PRIO, STATUS, baseName } from '../../utils'
import { useUi } from '../../ui'
import { useRedmineProgress } from '../hours/RedmineBar'
import { LaunchEditor } from '../ui/LaunchEditor'
import { Select } from '../ui/Select'

const newId = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

const REC: Array<[RecurrenceType, string]> = [
  ['none', 'No se repite'],
  ['daily', 'Todos los días'],
  ['weekdays', 'Lunes a viernes'],
  ['weekly', 'Días de la semana…']
]

export function TaskModal({ task: t }: { task: Partial<Task> }): ReactNode {
  const ui = useUi()
  const db = useDB()
  const isNew = !t.id
  const [groupIds, setGroupIds] = useState<string[]>(t.groupIds ?? [])
  const [title, setTitle] = useState(t.title ?? '')
  const [description, setDescription] = useState(t.description ?? '')
  const [workDone, setWorkDone] = useState(t.workDone ?? '')
  const [client, setClient] = useState(t.client ?? '')
  const [project, setProject] = useState(t.project ?? '')
  const [folder, setFolder] = useState(t.folder ?? '')
  const [priority, setPriority] = useState<Priority>(t.priority ?? 'med')
  const [status, setStatus] = useState<Status>(t.status ?? 'today')
  const [est, setEst] = useState(t.estimateMin ? String(t.estimateMin / 60) : '')
  const [recType, setRecType] = useState<RecurrenceType>(t.recurrence?.type ?? 'none')
  const [days, setDays] = useState<number[]>(t.recurrence?.days ?? [])
  const [notes, setNotes] = useState(t.notes ?? '')
  const [tags, setTags] = useState((t.tags ?? []).join(', '))
  const [subtasks, setSubtasks] = useState<Subtask[]>(t.subtasks ?? [])
  const [newSub, setNewSub] = useState('')
  const [rmProject, setRmProject] = useState(t.rmProject ?? '')
  const [rmIssue, setRmIssue] = useState(t.rmIssue ?? '')
  const [launch, setLaunch] = useState<LaunchItem[]>(t.launch ?? [])
  const [newGroup, setNewGroup] = useState<FolderGroup | null>(null)
  const catalog = db.settings.redmineCatalog ?? {}
  const rmProg = useRedmineProgress()
  const rmRunning = !!rmProg?.running
  // proyectos y tareas leídos de Redmine; las tareas se filtran por el proyecto elegido. Se suman los valores ya usados en otras tareas.
  const rmOptions = (k: 'rmProject' | 'rmIssue'): Array<{ value: string; label: string }> => {
    const used = db.tasks.filter((x) => k === 'rmProject' || !rmProject || x.rmProject === rmProject).map((x) => x[k]?.trim())
    const fromRedmine = k === 'rmProject' ? Object.keys(catalog) : (catalog[rmProject]?.issues.map((i) => i.label) ?? [])
    return [...new Set([...fromRedmine, ...used].filter((x): x is string => !!x))].sort().map((v) => ({ value: v, label: v }))
  }
  const loadCatalog = async (): Promise<void> => {
    const r = await ui.run('redmine:catalog')
    if (r) ui.toast(`Cargados ${r.projects} proyectos y ${r.issues} tareas abiertas${r.closed ? ` (${r.closed} cerradas quitadas)` : ''}${r.openFilter ? ' (solo abiertas, verificado con Redmine)' : '. No hay un filtro de abiertas que Redmine pueda verificar: pueden venir cerradas'}`, !r.openFilter)
    if (r?.dump) ui.toast(`Respuestas de Redmine guardadas en: ${r.dump}`)
  }

  // tarea tipo: rellena lo que aún está vacío y suma sus subtareas
  const applyTemplate = (id: string): void => {
    const tt = taskTemplatesOf(db.settings).find((x) => x.id === id)
    if (!tt) return
    setTitle((v) => (v.trim() ? v : tt.titlePrefix))
    setDescription((v) => (v.trim() ? v : tt.description))
    setPriority(tt.priority)
    if (tt.estimateMin) setEst(String(tt.estimateMin / 60))
    setTags((v) => [...new Set([...v.split(/[,\s]+/).filter(Boolean), ...tt.tags])].join(', '))
    setSubtasks((cur) => [
      ...cur,
      ...tt.subtasks
        .map((x) => x.trim())
        .filter((x) => x && !cur.some((c) => c.text === x))
        .map((text) => ({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text, done: false }))
    ])
  }

  const addSub = (): void => {
    const text = newSub.trim()
    if (!text) return
    setSubtasks((s) => [...s, { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text, done: false }])
    setNewSub('')
  }

  const pick = async (): Promise<void> => {
    const p = await ui.run('folder:pick')
    if (!p) return
    setFolder(p)
    if (!project) setProject(baseName(p))
  }

  // grupo nuevo desde la propia tarea: se guarda y queda marcado, sin ir a la sección «Carpetas»
  const addGroupFolder = async (): Promise<void> => {
    const p = await ui.run('folder:pick')
    if (!p || !newGroup) return
    if (newGroup.folders.some((f) => f.path.toLowerCase() === p.toLowerCase())) return ui.toast('Esa carpeta ya está en el grupo', true)
    setNewGroup({ ...newGroup, name: newGroup.name || baseName(p), folders: [...newGroup.folders, { path: p, access: 'write' }] })
  }
  const saveGroup = async (): Promise<void> => {
    if (!newGroup) return
    if (!newGroup.name.trim()) return ui.toast('Ponle un nombre al grupo', true)
    if (!newGroup.folders.length) return ui.toast('Añade al menos una carpeta', true)
    await ui.run('group:save', { ...newGroup, name: newGroup.name.trim() })
    setGroupIds((p) => [...p, newGroup.id])
    setNewGroup(null)
  }

  const save = async (): Promise<void> => {
    if (!title.trim()) return ui.toast('Pon un título', true)
    const hours = parseFloat(est)
    await ui.run('task:save', {
      id: t.id,
      title: title.trim(),
      description,
      client: client.trim(),
      project: project.trim(),
      folder: folder.trim(),
      rmProject: rmProject.trim(),
      rmIssue: rmIssue.trim(),
      priority,
      status,
      estimateMin: isNaN(hours) ? 0 : Math.round(hours * 60),
      recurrence: { type: recType, days },
      groupIds,
      launch: launch.filter((i) => i.kind === 'terminal' || i.target.trim()).map((i) => ({ ...i, target: i.target.trim(), label: i.label?.trim() || undefined, args: i.args?.trim() || undefined })),
      notes,
      tags: [...new Set(tags.split(/[,\s]+/).map((x) => x.replace(/^#/, '').trim()).filter(Boolean))],
      subtasks: newSub.trim() ? [...subtasks, { id: Date.now().toString(36), text: newSub.trim(), done: false }] : subtasks,
      ...(isNew && !t.workDone ? {} : { workDone })
    })
    ui.closeModal()
  }

  const del = async (): Promise<void> => {
    if (!t.id || !(await ui.confirm('Se eliminará la tarea junto con sus registros de tiempo. Podrás deshacerlo unos segundos.', { title: 'Eliminar tarea', confirmLabel: 'Eliminar', danger: true }))) return
    // se guarda todo lo que se borra con la tarea, para poder deshacer
    const task = db.tasks.find((x) => x.id === t.id)
    const payload: UndoPayload = {
      tasks: task ? [task] : [],
      entries: db.entries.filter((e) => e.taskId === t.id),
      chats: Object.fromEntries(Object.entries(db.chats).filter(([, c]) => c.taskId === t.id))
    }
    await ui.run('task:delete', t.id)
    ui.closeModal()
    ui.toast('Tarea eliminada', false, { label: 'Deshacer', run: () => void ui.run('undo:restore', payload) })
  }

  return (
    <div className="dialog">
      <div className="tm-head">
        <h2>{isNew ? 'Nueva tarea' : 'Editar tarea'}</h2>
        <button className="tm-x" type="button" title="Cerrar sin guardar (Esc)" aria-label="Cerrar" onClick={ui.closeModal}>
          ✕
        </button>
      </div>
      {isNew && taskTemplatesOf(db.settings).length > 0 && (
        <div className="tt-pick" role="group" aria-label="Tarea tipo">
          <span className="meta">Tipo:</span>
          {taskTemplatesOf(db.settings).map((tt) => (
            <button key={tt.id} type="button" className="btn sm" title={`Rellena título, prioridad, estimación y ${tt.subtasks.length} subtareas`} onClick={() => applyTemplate(tt.id)}>
              {tt.icon} {tt.name}
            </button>
          ))}
        </div>
      )}
      <label>Título</label>
      <input value={title} autoFocus onChange={(e) => setTitle(e.target.value)} />
      <label>Descripción / contexto para la IA</label>
      <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
      <div className="grid2">
        <div>
          <label>Prioridad</label>
          <Select value={priority} onChange={(v) => setPriority(v as Priority)} options={Object.entries(PRIO).map(([k, v]) => ({ value: k, label: v }))} />
        </div>
        <div>
          <label>Estado</label>
          <Select value={status} onChange={(v) => setStatus(v as Status)} options={Object.entries(STATUS).map(([k, v]) => ({ value: k, label: v }))} />
        </div>
        <div>
          <label>Estimación (horas)</label>
          <input type="number" step="0.25" value={est} onChange={(e) => setEst(e.target.value)} />
        </div>
        <div>
          <label>Repetir</label>
          <Select value={recType} onChange={(v) => setRecType(v as RecurrenceType)} options={REC.map(([k, v]) => ({ value: k, label: v }))} />
        </div>
      </div>
      {recType === 'weekly' && (
        <div className="days" style={{ marginTop: 8 }}>
          {[1, 2, 3, 4, 5, 6, 0].map((d) => (
            <label key={d}>
              <input
                type="checkbox"
                checked={days.includes(d)}
                onChange={(e) => setDays((p) => (e.target.checked ? [...p, d] : p.filter((x) => x !== d)))}
              />
              {DOW[d]}
            </label>
          ))}
        </div>
      )}
      <details className="tm-sec" open={subtasks.length > 0 || !!notes}>
        <summary>Subtareas, notas y etiquetas</summary>
      <label>
        Subtareas {subtasks.length > 0 && `(${subtasks.filter((s) => s.done).length}/${subtasks.length})`} · las pendientes se le pasan a la IA en el prompt
      </label>
      <div className="subtasks">
        {subtasks.map((s) => (
          <div key={s.id} className={`sub-item ${s.done ? 'done' : ''}`}>
            <input type="checkbox" checked={s.done} aria-label={`Completar: ${s.text}`} onChange={(e) => setSubtasks((l) => l.map((x) => (x.id === s.id ? { ...x, done: e.target.checked } : x)))} />
            <input
              className="sub-text"
              value={s.text}
              aria-label="Texto de la subtarea"
              onChange={(e) => setSubtasks((l) => l.map((x) => (x.id === s.id ? { ...x, text: e.target.value } : x)))}
            />
            <button className="icon" title="Quitar subtarea" aria-label="Quitar subtarea" onClick={() => setSubtasks((l) => l.filter((x) => x.id !== s.id))}>
              ✕
            </button>
          </div>
        ))}
        <input
          value={newSub}
          placeholder="Añadir subtarea… (Enter)"
          aria-label="Nueva subtarea"
          onChange={(e) => setNewSub(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              addSub()
            }
          }}
        />
      </div>
      <label>Notas</label>
      <textarea style={{ minHeight: 70 }} value={notes} placeholder="Apuntes rápidos, enlaces, decisiones…" onChange={(e) => setNotes(e.target.value)} />
      <label>Etiquetas (separadas por coma)</label>
      <input value={tags} placeholder="urgente, bug, cliente-x" onChange={(e) => setTags(e.target.value)} />
      </details>
      <details className="tm-sec" open={!!(client || project || rmProject || rmIssue || folder)}>
        <summary>Cliente, Redmine y carpeta</summary>
      {(!isNew || t.workDone) && (
        <>
          <label>Lo realizado (resumen del trabajo hecho)</label>
          <textarea
            style={{ minHeight: 120 }}
            value={workDone}
            placeholder="Se completa con el botón «Resumir en la tarea» del chat. También puedes editarlo a mano."
            onChange={(e) => setWorkDone(e.target.value)}
          />
        </>
      )}
      <div className="grid2">
        <div>
          <label>Cliente</label>
          <input value={client} onChange={(e) => setClient(e.target.value)} />
        </div>
        <div>
          <label>Proyecto</label>
          <input value={project} onChange={(e) => setProject(e.target.value)} />
        </div>
      </div>
      <div className="rm-head">
        <label>Redmine · dónde se imputan las horas de esta tarea</label>
        <button className={`rm-load ${rmRunning ? 'busy' : ''}`} type="button" disabled={rmRunning} title="Lee de Redmine todos los proyectos y sus tareas abiertas" onClick={() => void loadCatalog()}>
          <span className="rm-load-ic" aria-hidden>↻</span>
          {rmRunning ? 'Leyendo…' : Object.keys(catalog).length ? 'Actualizar desde Redmine' : 'Traer de Redmine'}
        </button>
      </div>
      {rmProg?.running && (
        <div className="rm-mini" role="status">
          <div className="rm-mini-t">
            <span>{rmProg.step}</span>
            {rmProg.total > 0 && <b>{Math.min(100, Math.round((rmProg.done / rmProg.total) * 100))}%</b>}
          </div>
          <div className={`rm-bar-track ${rmProg.total > 0 ? '' : 'ind'}`}>
            <div className="rm-bar-fill" style={{ width: rmProg.total > 0 ? `${Math.min(100, (rmProg.done / rmProg.total) * 100)}%` : '35%' }} />
          </div>
        </div>
      )}
      <div className="grid2">
        <Select
          ariaLabel="Proyecto de Redmine"
          value={rmProject}
          onChange={(v) => {
            setRmProject(v)
            // la tarea elegida debe ser del proyecto: si no lo es, se limpia
            const known = catalog[v]?.issues.some((i) => i.label === rmIssue)
            if (catalog[v] && !known) setRmIssue('')
          }}
          creatable
          options={[{ value: '', label: '— Proyecto de Redmine —' }, ...rmOptions('rmProject')]}
        />
        <Select
          ariaLabel="Tarea de Redmine"
          value={rmIssue}
          onChange={setRmIssue}
          creatable
          options={[{ value: '', label: '— Tarea de Redmine (#123 - nombre) —' }, ...rmOptions('rmIssue')]}
        />
      </div>
      <label>Carpeta del proyecto <span className="meta">· opcional: sin carpeta la tarea sirve para contar y imputar horas</span></label>
      <div className="folder">
        <input value={folder} placeholder="C:\proyectos\mi-app" onChange={(e) => setFolder(e.target.value)} />
        <button className="btn" onClick={pick}>
          Elegir…
        </button>
      </div>
      </details>
      <details className="tm-sec" open={launch.length > 0 || groupIds.length > 0}>
        <summary>Entorno y grupos de carpetas</summary>
      <label>Entorno de la tarea · se abre de un clic con el botón «Lanzar» (carpeta, navegador, Postman, base de datos…)</label>
      <LaunchEditor items={launch} onChange={setLaunch} />
      <label>Grupos de carpetas con acceso para la IA{!folder.trim() && ' · sin carpeta propia, se trabaja en la primera carpeta con permiso de escritura del grupo'}</label>
      {db.groups.length ? (
        <div className="days" style={{ flexWrap: 'wrap' }}>
          {db.groups.map((g) => (
            <label key={g.id} title={g.folders.map((f) => `${f.access === 'read' ? '👁' : '✎'} ${f.path}`).join('\n')}>
              <input
                type="checkbox"
                checked={groupIds.includes(g.id)}
                onChange={(e) => setGroupIds((p) => (e.target.checked ? [...p, g.id] : p.filter((x) => x !== g.id)))}
              />
              {g.name} <span className="chip">{g.folders.length}</span>
            </label>
          ))}
        </div>
      ) : (
        <div className="meta">Aún no hay grupos: crea el primero aquí.</div>
      )}
      {newGroup ? (
        <div className="tm-grp">
          <input value={newGroup.name} placeholder="Nombre del grupo (p. ej. Proyecto cliente X)" aria-label="Nombre del grupo" onChange={(e) => setNewGroup({ ...newGroup, name: e.target.value })} />
          {newGroup.folders.map((f) => (
            <div key={f.path} className="tm-grp-row">
              <span className="tm-grp-p" title={f.path}>{f.path}</span>
              <button
                type="button"
                className="btn sm"
                title="Con «Solo lectura», Claude puede leer pero no editar esa carpeta"
                onClick={() => setNewGroup({ ...newGroup, folders: newGroup.folders.map((x) => (x.path === f.path ? { ...x, access: x.access === 'write' ? 'read' : 'write' } : x)) })}
              >
                {f.access === 'write' ? '✎ Leer y modificar' : '👁 Solo lectura'}
              </button>
              <button type="button" className="icon" aria-label="Quitar carpeta" onClick={() => setNewGroup({ ...newGroup, folders: newGroup.folders.filter((x) => x.path !== f.path) })}>
                ✕
              </button>
            </div>
          ))}
          <div className="tm-grp-act">
            <button type="button" className="btn sm" onClick={() => void addGroupFolder()}>＋ Añadir carpeta…</button>
            <span className="sp" />
            <button type="button" className="btn sm" onClick={() => setNewGroup(null)}>Cancelar</button>
            <button type="button" className="btn sm primary" onClick={() => void saveGroup()}>Crear grupo</button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn sm" style={{ marginTop: 8 }} onClick={() => setNewGroup({ id: newId(), name: '', folders: [] })}>
          ＋ Crear grupo de carpetas
        </button>
      )}
      </details>
      {(t.log ?? []).length > 0 && (
        <details className="tm-sec">
          <summary>Historial de lo hecho ({(t.log ?? []).length})</summary>
          {[...(t.log ?? [])].reverse().map((l, i) => (
            <div key={i} className="commit" style={{ marginBottom: 6 }}>
              {new Date(l.ts).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {l.text}
            </div>
          ))}
        </details>
      )}
      <div className="foot">
        {!isNew && (
          <button className="btn danger" onClick={del}>
            Eliminar
          </button>
        )}
        <span className="sp" />
        <button className="btn" onClick={ui.closeModal}>
          Cancelar
        </button>
        <button className="btn primary" onClick={save}>
          Guardar
        </button>
      </div>
    </div>
  )
}
