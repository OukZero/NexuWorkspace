import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PersonalConversation, PersonalEffective, PersonalProject } from '../../../../shared/types'
import { useDB } from '../../store'
import { useUi } from '../../ui'
import { G } from '../plaza/glyphs'
import { EmptyState } from '../ui/EmptyState'
import { NewConversationDialog } from './NewConversationDialog'
import { ConversationPane } from './ConversationPane'
import { OrbitMap } from './OrbitMap'
import { BrainMap } from './BrainMap'
import { PortabilityDialog } from './PortabilityDialog'
import { BrainDialog } from './BrainDialog'
import { ProjectsDialog } from './ProjectsDialog'

const startOfDay = (ts: number): number => new Date(new Date(ts).toDateString()).getTime()
const when = (ts: number, now: number): string =>
  startOfDay(ts) === startOfDay(now) ? new Date(ts).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : new Date(ts).toLocaleDateString('es', { day: 'numeric', month: 'short' })

type Filter = 'active' | 'archived'

type Layout = 'chat' | 'split' | 'map'
const LAYOUTS: [Layout, string][] = [['chat', 'Chat'], ['split', 'Ambos'], ['map', 'Mapa']]

/** Las conversaciones, de la más reciente a la más antigua, separadas por día. */
const byDay = (list: PersonalConversation[]): [string, PersonalConversation[]][] => {
  const today = new Date().setHours(0, 0, 0, 0)
  const groups = new Map<string, PersonalConversation[]>()
  for (const c of [...list].sort((a, b) => b.lastActivityAt - a.lastActivityAt)) {
    const day = c.lastActivityAt >= today ? 'Hoy' : c.lastActivityAt >= today - 86_400_000 ? 'Ayer' : 'Anteriores'
    groups.set(day, [...(groups.get(day) ?? []), c])
  }
  return [...groups]
}

/** Asistente personal: conversación, mapa orbital del proyecto e historial como línea de tiempo, en una sola pantalla. */
export function AssistantView(): ReactNode {
  const ui = useUi()
  const db = useDB()
  const enabled = db.settings.personalAi === true
  const [filter, setFilter] = useState<Filter>('active')
  const [search, setSearch] = useState('')
  const [convs, setConvs] = useState<PersonalConversation[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [projects, setProjects] = useState<PersonalProject[]>([])
  const [sel, setSel] = useState<string | null>(() => sessionStorage.getItem('asst.conv'))
  const [eff, setEff] = useState<PersonalEffective | null>(null)
  // el Inicio puede pedir que se abra directamente la portabilidad
  const [dialog, setDialog] = useState<null | 'new' | 'projects' | 'portability' | 'brain'>(() => (sessionStorage.getItem('asst.open') === 'portability' ? 'portability' : null))
  useEffect(() => ['asst.open', 'asst.ask', 'asst.conv'].forEach((k) => sessionStorage.removeItem(k)), [])
  const [rev, setRev] = useState(0)
  const bump = useCallback(() => setRev((n) => n + 1), [])
  const [files, setFiles] = useState<Map<string, string>>(() => new Map())
  const [request, setRequest] = useState<{ rel: string; n: number } | null>(null)
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(() => {
    const text = sessionStorage.getItem('asst.ask')
    return text ? { text, n: -1 } : null
  })
  const seq = useRef(0)
  /** Texto que se deja escrito al abrir una conversación recién creada. */
  const pending = useRef('')
  // reparto del espacio: conversar, ambos a la vez o explorar el mapa
  const [layout, setLayout] = useState<Layout>(() => (LAYOUTS.find(([id]) => id === localStorage.getItem('asst.layout'))?.[0] ?? 'split'))
  const showLayout = (l: Layout): void => {
    localStorage.setItem('asst.layout', l)
    setLayout(l)
  }
  const [map, setMap] = useState<'orbita' | 'cerebro'>(() => (localStorage.getItem('asst.map') === 'cerebro' ? 'cerebro' : 'orbita'))
  const showMap = (m: 'orbita' | 'cerebro'): void => {
    localStorage.setItem('asst.map', m)
    setMap(m)
  }
  // citar un archivo necesita el mapa a la vista; preguntar desde el mapa necesita el chat
  const showFile = useCallback((rel: string) => {
    setLayout((l) => (l === 'chat' ? 'split' : l))
    setRequest({ rel, n: ++seq.current })
  }, [])
  const ask = useCallback((text: string) => {
    setLayout((l) => (l === 'map' ? 'split' : l))
    setPrefill({ text, n: ++seq.current })
  }, [])

  const load = useCallback(async () => {
    try {
      const [c, p] = await Promise.all([window.api.call('personal:convs', { state: filter, search: search.trim() || undefined }), window.api.call('personal:projects')])
      setConvs(c)
      setProjects(p)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [filter, search])

  // la búsqueda espera un instante para no consultar en cada tecla
  useEffect(() => {
    if (!enabled) return
    const t = setTimeout(() => void load(), search ? 200 : 0)
    return () => clearTimeout(t)
  }, [enabled, load, search])

  const refresh = useCallback(() => void load(), [load])
  const selected = convs?.find((c) => c.id === sel) ?? null
  // siempre hay un chat a la vista: el más reciente
  useEffect(() => {
    // (con `sel` puesto no se toca: una conversación recién creada aún no está en la lista)
    if (!sel && convs?.length) setSel([...convs].sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0].id)
  }, [convs, sel])
  // nada preparado para una conversación pasa a otra
  useEffect(() => {
    setPrefill(pending.current ? { text: pending.current, n: ++seq.current } : null)
    pending.current = ''
    setRequest(null)
  }, [sel])
  useEffect(() => setEff(null), [selected?.id])
  useEffect(() => {
    if (!selected) return
    let live = true
    void window.api.call('personal:conv-effective', selected.id).then((e) => live && setEff(e), () => undefined)
    return () => {
      live = false
    }
  }, [selected?.id, selected?.projects.map((p) => `${p.projectId}:${p.access}`).join(), rev]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!enabled)
    return (
      <div className="asst">
        <EmptyState
          kind="routines"
          title="El asistente personal está desactivado"
          text="Actívalo en Ajustes → Memoria personal. Hasta entonces no se crea ni se usa ninguna memoria."
          action={<button className="btn primary" onClick={() => ui.go('settings')}>Abrir ajustes</button>}
        />
      </div>
    )

  const folders = projects.filter((p) => p.access !== 'none').length

  // las carpetas autorizadas pueden haber cambiado desde fuera (otra ventana, ajustes): se releen al abrir el alta
  const openDialog = (d: 'new' | 'projects' | 'portability' | 'brain'): void => {
    setDialog(d)
    void load()
  }
  /** Proyecto recién reconstruido: conversación propia, con acceso de lectura y la pregunta escrita sin enviar. */
  const openRestored = async (projectId: number, text: string): Promise<void> => {
    const c = await ui.run('personal:conv-create', { title: 'Proyecto importado', projects: [{ projectId, access: 'read' }] })
    if (!c) return
    pending.current = text
    setDialog(null)
    setFilter('active')
    setSel(c.id)
    await load()
  }
  const archive = async (c: PersonalConversation): Promise<void> => {
    if (await ui.run('personal:conv-archive', c.id, c.state !== 'archived')) {
      if (sel === c.id) setSel(null)
      await load()
    }
  }
  const remove = async (c: PersonalConversation): Promise<void> => {
    if (!(await ui.confirm(`Se borrará «${c.title}» con todos sus mensajes. No se puede deshacer.`, { title: 'Eliminar conversación', confirmLabel: 'Eliminar', danger: true }))) return
    if (await ui.run('personal:conv-delete', c.id)) {
      setSel(null)
      await load()
    }
  }

  // las conversaciones de tarea son del mismo asistente: se listan aquí y se abren junto a su tarea
  const q = search.trim().toLocaleLowerCase('es')
  const taskConvs = Object.entries(db.chats)
    .filter(([, c]) => c.messages.length > 0 && !c.closed && !c.kind)
    .map(([id, c]) => ({ id, taskId: c.taskId, title: c.title || 'Conversación', task: db.tasks.find((t) => t.id === c.taskId)?.title ?? 'Sin tarea', count: c.messages.filter((m) => m.role !== 'system').length, ts: c.messages[c.messages.length - 1].ts }))
    .filter((c) => !q || `${c.title} ${c.task}`.toLocaleLowerCase('es').includes(q))
    .sort((a, b) => b.ts - a.ts)
    .slice(0, 12)

  const now = Date.now()
  const dialogs = (
    <>
      {dialog === 'new' && (
        <NewConversationDialog
          projects={projects}
          onClose={() => setDialog(null)}
          onManage={() => setDialog('projects')}
          onCreated={(c) => {
            setDialog(null)
            setFilter('active')
            setSel(c.id)
            void load()
          }}
        />
      )}
      {dialog === 'portability' && <PortabilityDialog onClose={() => { setDialog(null); bump() }} onAsk={(projectId, text) => void openRestored(projectId, text)} />}
      {dialog === 'brain' && <BrainDialog onClose={() => { setDialog(null); bump() }} onPlan={(id) => { setDialog(null); setFilter('active'); setSearch(''); setSel(id); void load() }} />}
      {dialog === 'projects' && <ProjectsDialog onClose={() => { setDialog(null); bump() }} onChanged={() => { void load(); bump() }} />}
    </>
  )
  return (
    <div className="asst asst-orbit" data-layout={layout}>
      <header className="orb-top">
        <button className="btn primary" onClick={() => openDialog('new')}>＋ Nueva conversación</button>
        <input type="search" value={search} placeholder="Buscar conversaciones" aria-label="Buscar conversaciones" onChange={(e) => setSearch(e.target.value)} />
        <div className="orb-seg" role="tablist">
          {(['active', 'archived'] as const).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => { setFilter(f); setSel(null) }}>
              {f === 'active' ? 'Activas' : 'Archivadas'}
            </button>
          ))}
        </div>
        <span className="orb-spacer" />
        <div className="orb-seg" role="group" aria-label="Distribución">
          {LAYOUTS.map(([id, label]) => (
            <button key={id} aria-pressed={layout === id} onClick={() => showLayout(id)}>{label}</button>
          ))}
        </div>
        <div className="orb-seg" role="group" aria-label="Mapa">
          <button aria-pressed={map === 'orbita'} onClick={() => showMap('orbita')}>Órbita</button>
          <button aria-pressed={map === 'cerebro'} onClick={() => showMap('cerebro')}>Cerebro</button>
        </div>
        <div className="orb-dockbar" role="toolbar" aria-label="Herramientas del asistente">
          <button aria-label={`Carpetas autorizadas (${folders})`} onClick={() => openDialog('projects')}>
            <G n="folders" size={16} />
            <span>Carpetas</span>
            <em className={folders ? 'on' : ''}>{folders}</em>
          </button>
          <button aria-label="Cerebro central: conocimiento y recomendaciones" onClick={() => openDialog('brain')}>
            <G n="bullets" size={16} />
            <span>Aprendizajes</span>
          </button>
          <button aria-label="Portabilidad del conocimiento" onClick={() => openDialog('portability')}>
            <G n="download" size={16} />
            <span>Portabilidad</span>
          </button>
        </div>
      </header>
      <main className="asst-main">
        {selected ? (
          <ConversationPane key={selected.id} conv={selected} eff={eff} onArchive={() => void archive(selected)} onRemove={() => void remove(selected)} onChanged={refresh} rev={rev} onOpenProjects={() => openDialog('projects')} files={files} onFile={showFile} prefill={prefill} />
        ) : convs && convs.length === 0 && !search.trim() && filter === 'active' ? (
          <EmptyState
            kind="routines"
            title="Empieza una conversación"
            text="Cada conversación es independiente, pero comparten tu identidad y tu memoria personal."
            action={<button className="btn primary" onClick={() => openDialog('new')}>＋ Nueva conversación</button>}
          />
        ) : (
          <p className="asst-hint">{failed ? 'No se pudieron cargar las conversaciones.' : !convs ? 'Cargando conversaciones…' : 'Crea una conversación para preguntar sobre lo que ves en el mapa.'}</p>
        )}
      </main>
      {map === 'cerebro' ? (
        <BrainMap projects={projects} onAsk={selected && selected.state !== 'archived' ? ask : undefined} rev={rev} />
      ) : (
      <OrbitMap projects={projects} memo={selected?.id ?? 'inicio'} request={request} onFiles={setFiles} onAsk={selected && selected.state !== 'archived' ? ask : undefined} />
      )}
      <nav className="orb-time" aria-label="Conversaciones">
        <p className="orb-time-head" title="Cada conversación recuerda dónde estabas en el mapa">
          <span>Conversaciones</span>
          <em>{convs?.length ?? 0}</em>
        </p>
        <div className="orb-track">
          {filter === 'active' && taskConvs.length > 0 && (
            <section>
              <h4>De tus tareas</h4>
              {taskConvs.map((c) => (
                <button key={c.id} className="asst-item task" title="Abre la conversación junto a su tarea" onClick={() => ui.openChat(c.taskId, c.id)}>
                  <b>{c.title}</b>
                  <small>{c.task} · {c.count} {c.count === 1 ? 'mensaje' : 'mensajes'}</small>
                </button>
              ))}
            </section>
          )}
          {failed ? (
            <button className="btn sm" onClick={() => void load()}>Reintentar</button>
          ) : convs && !convs.length ? (
            <p className="asst-hint">{search.trim() ? `Ninguna conversación coincide con «${search.trim()}».` : filter === 'archived' ? 'No hay conversaciones archivadas.' : 'Aún no tienes conversaciones.'}</p>
          ) : (
            byDay(convs ?? []).map(([day, list]) => (
              <section key={day}>
                <h4>{day}</h4>
                {list.map((c) => (
                  <button key={c.id} className={`asst-item ${c.id === sel ? 'on' : ''}`} aria-current={c.id === sel} onClick={() => setSel(c.id)}>
                    <b title={c.title}>{c.title}</b>
                    <small>{when(c.lastActivityAt, Date.now())} · {c.messageCount} {c.messageCount === 1 ? 'mensaje' : 'mensajes'}</small>
                  </button>
                ))}
              </section>
            ))
          )}
        </div>
      </nav>
      {dialogs}
    </div>
  )
}
