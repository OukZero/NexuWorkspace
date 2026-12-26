import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { MemoryHit, MemoryMetrics, MemoryStatus, RouteResult } from '../../../../shared/types'
import { useUi } from '../../ui'

const SOURCE: Record<MemoryHit['source'], string> = { code: 'Código', docs: 'Docs', notes: 'Nota', memory: 'Recuerdo', chat: 'Chat', infra: 'Despliegue' }
const MODEL: Record<MemoryStatus['model'], string> = {
  'sin-cargar': 'Modelo sin cargar',
  cargando: 'Cargando modelo… (la primera vez se descarga, ~2 min)',
  listo: 'Modelo listo',
  error: 'Error del modelo'
}

export function MemoryView(): ReactNode {
  const ui = useUi()
  const [st, setSt] = useState<MemoryStatus | null>(null)
  const [q, setQ] = useState('')
  const [res, setRes] = useState<RouteResult | null>(null)
  const hits = res?.hits ?? null
  const [busy, setBusy] = useState(false)
  const [met, setMet] = useState<MemoryMetrics | null>(null)
  const [note, setNote] = useState({ title: '', text: '' })
  const seq = useRef(0) // descarta respuestas de búsquedas anteriores

  const refresh = useCallback(async () => {
    const s = await ui.run('memory:status')
    if (s) setSt(s)
    const m = await ui.run('memory:metrics')
    if (m) setMet(m)
    return s
  }, [ui])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // mientras se indexa (o el modelo carga) se consulta el avance
  const active = st?.indexing || st?.model === 'cargando'
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => void refresh(), 2000)
    return () => clearInterval(t)
  }, [active, refresh])

  const search = async (): Promise<void> => {
    if (!q.trim()) return
    const mine = ++seq.current
    setBusy(true)
    const r = await ui.run('memory:route', q)
    if (mine !== seq.current) return
    setBusy(false)
    if (r) setRes(r)
  }

  const vote = async (h: MemoryHit, v: number): Promise<void> => {
    if (!res) return
    // pulsar el mismo voto otra vez lo quita
    const next = res.votes[h.path] === v ? 0 : v
    if (!(await ui.run('memory:vote', h.path, next))) return
    const votes = { ...res.votes }
    if (next === 0) delete votes[h.path]
    else votes[h.path] = next
    setRes({ ...res, votes })
  }

  const copyContext = async (): Promise<void> => {
    if (!res) return
    await navigator.clipboard.writeText(res.context)
    ui.toast('Contexto copiado: pégalo en un chat')
  }

  const reindex = async (full: boolean): Promise<void> => {
    if (full && !(await ui.confirm('Se borra el índice y se vuelve a crear desde cero. ¿Continuar?', { confirmLabel: 'Reindexar' }))) return
    await ui.run('memory:reindex', full)
    void refresh()
  }

  const addRoot = async (): Promise<void> => {
    const dir = await ui.run('folder:pick')
    if (!dir || !st) return
    await ui.run('memory:roots', [...new Set([...st.roots, dir])])
    void refresh()
  }

  const removeRoot = async (dir: string): Promise<void> => {
    if (!st) return
    await ui.run('memory:roots', st.roots.filter((r) => r !== dir))
    void refresh()
  }

  const remember = async (): Promise<void> => {
    if (!note.text.trim()) return
    const ok = await ui.run('memory:remember', note.text, note.title || undefined)
    if (!ok) return
    setNote({ title: '', text: '' })
    ui.toast('Guardado en la memoria')
    void refresh()
  }

  const exportMem = async (): Promise<void> => {
    const file = await ui.run('memory:export')
    if (file) ui.toast('Memoria exportada')
  }

  const importMem = async (): Promise<void> => {
    const n = await ui.run('memory:import')
    if (n == null) return
    ui.toast(`Importados ${n} elementos`)
    void refresh()
  }

  const pct = st && st.progress.total ? Math.round((st.progress.done / st.progress.total) * 100) : 0

  return (
    <div className="mem">
      <header className="mem-head">
        <div>
          <h2>Memoria del proyecto</h2>
          <p className="mem-sub">Busca por significado en tu código, docs, notas y decisiones. Todo se procesa en local.</p>
        </div>
        <div className="mem-actions">
          <button className="btn" disabled={st?.indexing} onClick={() => void reindex(false)}>Actualizar índice</button>
          <button className="btn" disabled={st?.indexing} onClick={() => void reindex(true)}>Reindexar todo</button>
          <button className="btn" onClick={() => void exportMem()} title="Recuerdos, chats, notas y docs (sin código)">Exportar</button>
          <button className="btn" onClick={() => void importMem()}>Importar</button>
        </div>
      </header>

      <section className="mem-card mem-status">
        <div className="mem-stats">
          <span><b>{st?.files ?? 0}</b> archivos</span>
          <span><b>{st?.chunks ?? 0}</b> fragmentos</span>
          <span className={`mem-model mem-model-${st?.model ?? 'sin-cargar'}`}>{st ? MODEL[st.model] : '…'}</span>
        </div>
        {st?.indexing && (
          <div className="mem-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${pct}%` }} />
            <small>Indexando {st.progress.done} / {st.progress.total}</small>
          </div>
        )}
        {st?.error && <p className="mem-err">{st.error}</p>}
      </section>

      <section className="mem-card">
        <form className="mem-search" onSubmit={(e) => { e.preventDefault(); void search() }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej.: dónde se registra un canal IPC" aria-label="Buscar en la memoria" />
          <button className="btn primary" disabled={busy || !q.trim() || !st?.chunks}>{busy ? 'Buscando…' : 'Buscar'}</button>
        </form>
        {res && (
          <div className="mem-route">
            <span className="mem-intent">{res.label}</span>
            <small>{res.why}</small>
            {res.hits.length > 0 && <button className="btn sm" onClick={() => void copyContext()}>Copiar contexto</button>}
          </div>
        )}
        {!st?.chunks && !st?.indexing && <p className="mem-empty">Aún no hay nada indexado. Pulsa «Actualizar índice» para empezar.</p>}
        {hits && hits.length === 0 && <p className="mem-empty">Sin resultados.</p>}
        <ul className="mem-hits">
          {hits?.map((h, i) => (
            <li key={`${h.path}-${i}`} className="mem-hit">
              <header>
                <span className={`mem-tag mem-tag-${h.source}`}>{SOURCE[h.source]}</span>
                <code title={h.path}>{h.path.startsWith('memoria://') ? 'Recuerdo guardado' : h.path}</code>
                <small>{Math.round(h.score * 100)} %</small>
                <span className="mem-vote">
                  <button className={res?.votes[h.path] === 1 ? 'on' : ''} onClick={() => void vote(h, 1)} aria-label="Útil" aria-pressed={res?.votes[h.path] === 1} title="Útil: sube este archivo en próximas búsquedas">👍</button>
                  <button className={res?.votes[h.path] === -1 ? 'on' : ''} onClick={() => void vote(h, -1)} aria-label="No útil" aria-pressed={res?.votes[h.path] === -1} title="No útil: lo baja en próximas búsquedas">👎</button>
                </span>
              </header>
              <pre>{h.text.length > 600 ? h.text.slice(0, 600) + '…' : h.text}</pre>
            </li>
          ))}
        </ul>
      </section>

      {met && (
        <section className="mem-card mem-panel">
          <h3>Panel</h3>
          <div className="mem-metrics">
            <div><b>{(met.index.bytes / 1_048_576).toFixed(1)} MB</b><small>base local</small></div>
            <div><b>{met.searches.total}</b><small>búsquedas</small></div>
            <div><b>{met.searches.votesUp}/{met.searches.votesDown}</b><small>👍 / 👎</small></div>
            <div><b>{met.news.unread}</b><small>novedades sin leer</small></div>
            <div><b>{met.news.alerts}</b><small>alertas urgentes</small></div>
            <div><b>{met.news.aiCalls}</b><small>llamadas a IA del vigía</small></div>
          </div>
          <p className="mem-sub">
            Por origen: {Object.entries(met.index.bySource).map(([k, v]) => `${SOURCE[k as MemoryHit['source']] ?? k} ${v}`).join(' · ') || '—'}
            {Object.keys(met.searches.byIntent).length > 0 && ` · Intenciones: ${Object.entries(met.searches.byIntent).map(([k, v]) => `${k} ${v}`).join(', ')}`}
          </p>
          <p className="mem-sub">
            Vigía: {met.news.runs} revisiones · {met.news.items} novedades vistas · último resumen {met.news.lastDigest ?? 'ninguno'}
            {met.news.sources.some((x) => !x.ok) && (
              <> · con fallos: <span className="mem-err">{met.news.sources.filter((x) => !x.ok).map((x) => x.name).join(', ')}</span></>
            )}
          </p>
        </section>
      )}

      <div className="mem-cols">
        <section className="mem-card">
          <h3>Carpetas indexadas</h3>
          <p className="mem-sub">Además de las carpetas de tus tareas y las notas.</p>
          <ul className="mem-roots">
            {st?.roots.map((r) => (
              <li key={r}><code title={r}>{r}</code><button className="btn sm" onClick={() => void removeRoot(r)} aria-label={`Quitar ${r}`}>Quitar</button></li>
            ))}
            {st && st.roots.length === 0 && <li className="mem-empty">Ninguna añadida.</li>}
          </ul>
          <button className="btn" onClick={() => void addRoot()}>Añadir carpeta…</button>
        </section>

        <section className="mem-card">
          <h3>Recordar algo</h3>
          <p className="mem-sub">Una decisión, convención o dato que quieras que se encuentre después.</p>
          <input value={note.title} onChange={(e) => setNote({ ...note, title: e.target.value })} placeholder="Título (opcional)" aria-label="Título del recuerdo" />
          <textarea rows={4} value={note.text} onChange={(e) => setNote({ ...note, text: e.target.value })} placeholder="Ej.: Usamos node:sqlite, no better-sqlite3, para no tener módulos nativos." aria-label="Texto a recordar" />
          <button className="btn" disabled={!note.text.trim()} onClick={() => void remember()}>Guardar</button>
        </section>
      </div>
    </div>
  )
}
