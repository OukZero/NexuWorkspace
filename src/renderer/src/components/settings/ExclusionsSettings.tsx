import { useEffect, useMemo, useState } from 'react'
import type { ExclusionKind, PersonalExclusion } from '../../../../shared/types'
import { useDB } from '../../store'
import { useUi } from '../../ui'
import { Select } from '../ui/Select'

const KIND_LABEL: Record<ExclusionKind, string> = { project: 'Proyecto', folder: 'Carpeta', task: 'Tarea' }

/**
 * Exclusiones de la memoria personal. Acciones inmediatas (no usan el borrador de Ajustes ni `save()`):
 * cada alta o baja se aplica al momento en `memoria.db`.
 */
export function ExclusionsSettings(): React.JSX.Element {
  const ui = useUi()
  const db = useDB()
  const [list, setList] = useState<PersonalExclusion[]>([])
  const [kind, setKind] = useState<ExclusionKind>('project')
  const [value, setValue] = useState('')

  const refresh = (): Promise<void> => window.api.call('personal:exclusions').then(setList).catch(() => {})
  useEffect(() => {
    void refresh()
  }, [])

  const projects = useMemo(() => [...new Set(db.tasks.map((t) => t.project.trim()).filter(Boolean))].sort(), [db.tasks])
  // los títulos solo se muestran desde las tareas vivas; en memoria.db se guarda únicamente el id
  const titleOf = (id: string): string => db.tasks.find((t) => t.id === id)?.title ?? 'Tarea que ya no existe'
  const shown = (e: PersonalExclusion): string => (e.kind === 'task' ? titleOf(e.value) : e.value)

  const pickFolder = async (): Promise<void> => {
    const dir = await ui.run('folder:pick')
    if (dir) setValue(dir)
  }

  const add = async (): Promise<void> => {
    if (!value.trim()) return
    const what = kind === 'task' ? `la tarea «${titleOf(value)}»` : `${KIND_LABEL[kind].toLowerCase()} «${value}»`
    const ok = await ui.confirm(
      `Se excluirá ${what}.\n\nTambién se eliminará la actividad ya registrada y se eliminarán o invalidarán los datos derivados que dependan de ella. Esto no se puede deshacer.`,
      { title: 'Excluir de la memoria personal', confirmLabel: 'Excluir' }
    )
    if (!ok) return
    const r = await ui.run('personal:exclusion-add', { kind, value: value.trim() })
    if (!r) return
    setValue('')
    await refresh()
    ui.toast(r.created ? `Excluido. Eventos eliminados: ${r.eventsDeleted}; observaciones eliminadas: ${r.observationsDeleted}; invalidadas: ${r.observationsStaled}.` : 'Ya estaba excluido.')
  }

  const remove = async (e: PersonalExclusion): Promise<void> => {
    if (!(await ui.confirm('Se dejará de excluir hacia delante. Lo que ya se eliminó no se recupera.', { title: 'Quitar exclusión', confirmLabel: 'Quitar' }))) return
    if ((await ui.run('personal:exclusion-remove', e.id)) !== undefined) await refresh()
  }

  return (
    <div style={{ marginTop: 12 }}>
      <label>Exclusiones de la memoria personal</label>
      <div className="meta">
        Lo excluido no se registra ni se analiza, y no se envía a Claude. Al excluir también se elimina la actividad ya registrada y se eliminan o invalidan los datos derivados; quitar la exclusión no los recupera.
      </div>
      {list.length === 0 ? (
        <div className="meta" style={{ marginTop: 6 }}>No hay exclusiones.</div>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0' }}>
          {list.map((e) => (
            <li key={e.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '3px 0' }}>
              <span className="meta" style={{ minWidth: 64 }}>{KIND_LABEL[e.kind]}</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={shown(e)}>{shown(e)}</span>
              <button className="btn sm" onClick={() => void remove(e)}>Quitar</button>
            </li>
          ))}
        </ul>
      )}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 8 }}>
        <Select
          value={kind}
          onChange={(v) => {
            setKind(v as ExclusionKind)
            setValue('')
          }}
          ariaLabel="Tipo de exclusión"
          options={[
            { value: 'project', label: 'Proyecto' },
            { value: 'folder', label: 'Carpeta' },
            { value: 'task', label: 'Tarea' }
          ]}
        />
        {kind === 'project' && <Select value={value} onChange={setValue} ariaLabel="Proyecto" searchable creatable options={projects.map((p) => ({ value: p, label: p }))} />}
        {kind === 'task' && <Select value={value} onChange={setValue} ariaLabel="Tarea" searchable options={db.tasks.map((t) => ({ value: t.id, label: t.title }))} />}
        {kind === 'folder' && (
          <>
            <input value={value} readOnly placeholder="Elige una carpeta" style={{ flex: 1 }} />
            <button className="btn sm" onClick={() => void pickFolder()}>Elegir…</button>
          </>
        )}
        <button className="btn sm" disabled={!value.trim()} onClick={() => void add()}>Excluir</button>
      </div>
    </div>
  )
}
