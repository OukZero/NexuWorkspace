import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { NewsConfig, NewsItem, NewsSource, NewsState } from '../../../../shared/types'
import { useUi } from '../../ui'
import { Markdown } from '../ui/Markdown'

type Filter = 'rel' | 'all' | 'unread'

const age = (ts: number): string => {
  const h = Math.max(0, Math.round((Date.now() - ts) / 3_600_000))
  if (h < 1) return 'hace minutos'
  if (h < 24) return `hace ${h} h`
  return `hace ${Math.round(h / 24)} d`
}

export function NewsView(): ReactNode {
  const ui = useUi()
  const [st, setSt] = useState<NewsState | null>(null)
  const [filter, setFilter] = useState<Filter>('rel')
  const [topics, setTopics] = useState('')
  const [add, setAdd] = useState<{ kind: NewsSource['kind']; url: string }>({ kind: 'rss', url: '' })

  const refresh = useCallback(async () => {
    const s = await ui.run('news:state')
    if (s) {
      setSt(s)
      setTopics((t) => t || s.config.topics.join(', '))
    }
    return s
  }, [ui])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // mientras el vigía trabaja se consulta el estado
  const running = st?.running
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => void refresh(), 3000)
    return () => clearInterval(t)
  }, [running, refresh])

  const items = useMemo(() => {
    const all = st?.items ?? []
    if (filter === 'unread') return all.filter((i) => !i.read && i.score >= 0.4)
    if (filter === 'rel') return all.filter((i) => i.score >= 0.4).sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.score - a.score)
    return all
  }, [st, filter])

  const saveConfig = async (patch: Partial<NewsConfig>): Promise<void> => {
    if (!st) return
    const next = { ...st.config, ...patch }
    setSt({ ...st, config: next })
    await ui.run('news:config', next)
  }

  const run = async (force: boolean): Promise<void> => {
    await ui.run('news:refresh', force)
    ui.toast(force ? 'Regenerando el resumen…' : 'Buscando novedades…')
    setTimeout(() => void refresh(), 800)
  }

  const read = async (i: NewsItem | null): Promise<void> => {
    await ui.run('news:read', i?.id ?? null)
    void refresh()
  }

  const save = async (i: NewsItem): Promise<void> => {
    if (await ui.run('memory:remember', `${i.title}\n${i.url}\n\n${i.summary}`, `Novedad · ${i.source}`)) ui.toast('Guardado en la memoria')
  }

  const saveTopics = (): void => void saveConfig({ topics: topics.split(',').map((t) => t.trim()).filter(Boolean) })

  const addSource = (): void => {
    const url = add.url.trim()
    if (!url || !st) return
    const src: NewsSource = { id: `${add.kind}-${Date.now().toString(36)}`, kind: add.kind, name: add.kind === 'github' ? `Releases · ${url}` : url.replace(/^https?:\/\//, '').split('/')[0], url, enabled: true }
    void saveConfig({ sources: [...st.config.sources, src] })
    setAdd({ ...add, url: '' })
  }

  const cfg = st?.config
  const all = st?.items ?? []
  const stats: [string, number, string][] = [
    ['Relevantes', all.filter((i) => i.score >= 0.4).length, 'a'],
    ['Sin leer', all.filter((i) => !i.read && i.score >= 0.4).length, 'b'],
    ['Urgentes', all.filter((i) => i.urgent && !i.read).length, 'c'],
    ['Fuentes activas', cfg?.sources.filter((s) => s.enabled).length ?? 0, 'd']
  ]
  return (
    <div className="news">
      <header className="news-head">
        <div>
          <h2>Novedades</h2>
          <p className="news-sub">
            {st?.lastRun ? `Última revisión ${age(st.lastRun)}.` : 'Aún sin revisar.'} Se filtra sin IA; una sola llamada diaria redacta el resumen.
          </p>
        </div>
        <div className="news-actions">
          <button className="btn" disabled={running} onClick={() => void run(false)}>{running ? 'Trabajando…' : 'Actualizar ahora'}</button>
          <button className="btn" disabled={running} onClick={() => void run(true)} title="Vuelve a redactar el resumen (una llamada a Haiku si está activado)">Regenerar resumen</button>
        </div>
      </header>

      {st?.error && <p className="news-err">{st.error}</p>}

      <div className="news-stats">
        {stats.map(([label, value, tone]) => (
          <div key={label} className={`news-stat t-${tone}`}>
            <b>{value}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <div className="news-body">
      <div className="news-main">
      <section className="news-card news-digest">
        <h3>Resumen {st?.digest ? `· ${st.digest.day}` : ''}</h3>
        {st?.digest ? (
          <>
            <Markdown text={st.digest.text} />
            <small className="news-sub">{st.digest.count} novedades · {st.digest.ai ? 'redactado con IA' : 'lista sin IA'}</small>
          </>
        ) : (
          <p className="news-sub">Todavía no hay resumen. Se genera cada día a partir de las {cfg?.hour ?? 8}:00, o pulsa «Regenerar resumen».</p>
        )}
      </section>

      <section className="news-card">
        <div className="news-filters" role="tablist">
          {([['rel', 'Relevantes'], ['unread', 'Sin leer'], ['all', 'Todas']] as [Filter, string][]).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={filter === k} className={`news-tab${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>{l}</button>
          ))}
          <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => void read(null)}>Marcar todo como leído</button>
        </div>
        {items.length === 0 && <p className="news-sub">Nada que mostrar con este filtro.</p>}
        <ul className="news-list">
          {items.map((i) => (
            <li key={i.id} className={`news-item${i.read ? ' read' : ''}${i.urgent ? ' urgent' : ''}`}>
              <div className="news-top">
                <span className="news-source">{i.source}</span>
                <span className="news-score" title="Relevancia para tus temas y tu stack">{Math.round(i.score * 100)} %</span>
              </div>
              <div className="news-bar" aria-hidden="true"><i style={{ width: `${Math.round(i.score * 100)}%` }} /></div>
              <div className="news-line">
                {i.urgent && <span className="news-urgent">urgente</span>}
                <a href={i.url} onClick={(e) => { e.preventDefault(); void ui.run('url:open', i.url); void read(i) }}>{i.title}</a>
              </div>
              <div className="news-meta">
                <span>{age(i.published)}</span>
                {i.topics.map((t) => <span key={t} className="news-topic">{t}</span>)}
                <span className="news-btns">
                  <button className="btn sm" onClick={() => void save(i)}>Guardar en memoria</button>
                  {!i.read && <button className="btn sm" onClick={() => void read(i)}>Leída</button>}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
      </div>

      {cfg && (
        <section className="news-card news-config">
          <h3>Configuración</h3>
          <div className="news-row">
            <label><input type="checkbox" checked={cfg.enabled} onChange={(e) => void saveConfig({ enabled: e.target.checked })} /> Vigía activo</label>
            <label>Resumen a partir de las <input type="number" min={0} max={23} value={cfg.hour} onChange={(e) => void saveConfig({ hour: Number(e.target.value) })} /> h</label>
            <label><input type="checkbox" checked={cfg.aiSummary} onChange={(e) => void saveConfig({ aiSummary: e.target.checked })} /> Redactar con IA (1 llamada a Haiku al día)</label>
            <label><input type="checkbox" checked={cfg.telegram} onChange={(e) => void saveConfig({ telegram: e.target.checked })} /> Avisar por Telegram</label>
          </div>
          <label className="news-col">Temas (separados por comas; en inglés, como los feeds)
            <input value={topics} onChange={(e) => setTopics(e.target.value)} onBlur={saveTopics} onKeyDown={(e) => e.key === 'Enter' && saveTopics()} />
          </label>
          <p className="news-sub">Stack detectado en tu código: {st?.stack.length ? st.stack.join(', ') : 'indexa tus proyectos en Memoria para detectarlo'}.</p>
          <h3>Fuentes</h3>
          <ul className="news-sources">
            {cfg.sources.map((s) => (
              <li key={s.id}>
                <label><input type="checkbox" checked={s.enabled} onChange={(e) => void saveConfig({ sources: cfg.sources.map((x) => (x.id === s.id ? { ...x, enabled: e.target.checked } : x)) })} /> {s.name}</label>
                {s.lastError ? <small className="news-err" title={s.lastError}>falla: {s.lastError}</small> : s.lastOk ? <small className="news-sub">ok {age(s.lastOk)}</small> : null}
                <button className="btn sm" onClick={() => void saveConfig({ sources: cfg.sources.filter((x) => x.id !== s.id) })} aria-label={`Quitar ${s.name}`}>Quitar</button>
              </li>
            ))}
          </ul>
          <div className="news-add">
            <select value={add.kind} onChange={(e) => setAdd({ ...add, kind: e.target.value as NewsSource['kind'] })} aria-label="Tipo de fuente">
              <option value="rss">Feed RSS/Atom</option>
              <option value="github">Releases de GitHub</option>
            </select>
            <input value={add.url} onChange={(e) => setAdd({ ...add, url: e.target.value })} placeholder={add.kind === 'github' ? 'propietario/repositorio' : 'https://…/feed.xml'} aria-label="URL o repositorio" onKeyDown={(e) => e.key === 'Enter' && addSource()} />
            <button className="btn" disabled={!add.url.trim()} onClick={addSource}>Añadir</button>
          </div>
        </section>
      )}
      </div>
    </div>
  )
}
