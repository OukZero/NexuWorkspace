import { useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import type { ApiAuth, ApiKV, ApiMethod, ApiRequest, ApiResponse, ApiStore } from '../../../../shared/types'
import { exportPostman, importPostman } from '../../../../shared/postman'
import { useUi } from '../../ui'
import { G } from '../plaza/glyphs'
import * as Popover from '@radix-ui/react-popover'
import { Select } from '../ui/Select'

const METHODS: ApiMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const uid = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
const blank = (): ApiRequest => ({ id: uid(), name: 'Nueva petición', method: 'GET', url: '', params: [], headers: [], bodyType: 'none', body: '', form: [], auth: { type: 'none' } })
const kb = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`)

/** Tabla clave/valor con casilla de activación; siempre deja una fila vacía al final. */
function KVEditor({ rows, onChange, keyPh = 'Clave', valPh = 'Valor' }: { rows: ApiKV[]; onChange: (r: ApiKV[]) => void; keyPh?: string; valPh?: string }): ReactNode {
  const set = (i: number, p: Partial<ApiKV>): void => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const all = [...rows, { key: '', value: '', on: true }]
  return (
    <div className="apic-kv">
      <div className="apic-kvrow apic-kvhead">
        <span />
        <span>{keyPh.toUpperCase()}</span>
        <span>{valPh.toUpperCase()}</span>
        <span />
      </div>
      {all.map((r, i) => (
        <div key={i} className="apic-kvrow">
          <input type="checkbox" checked={r.on} disabled={i === rows.length} aria-label="Activar fila" onChange={(e) => set(i, { on: e.target.checked })} />
          <input
            value={r.key}
            placeholder={keyPh}
            aria-label={keyPh}
            onChange={(e) => (i === rows.length ? onChange([...rows, { key: e.target.value, value: '', on: true }]) : set(i, { key: e.target.value }))}
          />
          <input
            value={r.value}
            placeholder={valPh}
            aria-label={valPh}
            onChange={(e) => (i === rows.length ? onChange([...rows, { key: '', value: e.target.value, on: true }]) : set(i, { value: e.target.value }))}
          />
          {i < rows.length ? (
            <button className="ib" aria-label="Quitar fila" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              ×
            </button>
          ) : (
            <span />
          )}
        </div>
      ))}
      <button className="apic-addrow" onClick={() => onChange([...rows, { key: '', value: '', on: true }])}>
        + Añadir
      </button>
    </div>
  )
}

function Pretty({ res }: { res: ApiResponse }): string {
  const ct = res.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? ''
  if (/json/i.test(ct) && !res.truncated) {
    try {
      return JSON.stringify(JSON.parse(res.body), null, 2)
    } catch {
      /* se muestra tal cual */
    }
  }
  return res.body
}

const isJsonRes = (res: ApiResponse): boolean => /json/i.test(res.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '')
const TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g

/** Colorea JSON (claves, cadenas, números) con las variables del tema; el resto se muestra tal cual. */
function Highlight({ text, json }: { text: string; json: boolean }): ReactNode {
  if (!json || text.length > 300000) return text
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    out.push(
      <span key={at} className={m[1] ? (m[2] ? 'jk' : 'js') : 'jn'}>
        {m[1] ?? m[0]}
      </span>
    )
    if (m[2]) out.push(m[2])
    last = at + m[0].length
  }
  out.push(text.slice(last))
  return out
}

/** Vista «API»: cliente HTTP estilo Postman con colecciones, entornos ({{variables}}), historial e importación/exportación de Postman v2.1. */
export function ApiClientView(): ReactNode {
  const ui = useUi()
  const [store, setStore] = useState<ApiStore | null>(null)
  // Peticiones abiertas en pestañas; `req` es la activa.
  const [tabs, setTabs] = useState<ApiRequest[]>(() => [blank()])
  const [activeId, setActiveId] = useState('')
  const req = tabs.find((t) => t.id === activeId) ?? tabs[0]
  const [q, setQ] = useState('')
  const [resH, setResH] = useState(0) // alto del panel de respuesta (0 = mitad)
  const [colId, setColId] = useState<string>('')
  const [tab, setTab] = useState<'params' | 'headers' | 'body' | 'auth'>('params')
  const [rtab, setRtab] = useState<'body' | 'headers'>('body')
  const [res, setRes] = useState<ApiResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [envOpen, setEnvOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [side, setSide] = useState<'cols' | 'hist'>('cols')
  const timer = useRef<number | undefined>(undefined)
  const fileIn = useRef<HTMLInputElement>(null)
  const pendingSave = useRef<ApiStore | null>(null) // último estado aún no escrito en disco

  // hasta cargar el disco no se escriben las pestañas por defecto, que pisarían las guardadas
  const ready = useRef(false)
  useEffect(() => {
    void window.api.call('apiclient:load').then((s) => {
      setStore(s)
      setColId(s.collections[0]?.id ?? '')
      if (s.tabs?.length) {
        setTabs(s.tabs)
        setActiveId(s.tabs.some((t) => t.id === s.activeTab) ? (s.activeTab as string) : s.tabs[0].id)
      } else {
        setActiveId(tabs[0].id)
      }
      ready.current = true
    })
  }, [])

  // las pestañas y su borrador se guardan con el resto: al volver a la vista están como se dejaron
  useEffect(() => {
    if (!ready.current) return
    update((s) => ({ ...s, tabs, activeTab: activeId }))
  }, [tabs, activeId])

  /** Escribe ya el estado pendiente: al desmontar o cerrar la ventana no se pierde el último cambio. */
  const flush = (): void => {
    window.clearTimeout(timer.current)
    const s = pendingSave.current
    if (!s) return
    pendingSave.current = null
    void window.api.call('apiclient:save', s).catch(() => undefined)
  }

  useEffect(() => {
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])

  /** Cambia el estado y lo guarda poco después (varios cambios seguidos = una sola escritura). */
  // el temporizador va en un efecto y no dentro del updater de setStore: StrictMode ejecuta los updaters dos veces
  const dirty = useRef(false)
  const update = (fn: (s: ApiStore) => ApiStore): void => {
    dirty.current = true
    setStore((prev) => (prev ? fn(prev) : prev))
  }
  useEffect(() => {
    if (!store || !dirty.current) return
    dirty.current = false
    pendingSave.current = store
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 400)
  }, [store])

  const env = store?.envs.find((e) => e.id === store.activeEnv) ?? null
  const vars = useMemo(() => Object.fromEntries((env?.vars ?? []).filter((v) => v.on && v.key).map((v) => [v.key, v.value])), [env])
  const patch = (p: Partial<ApiRequest>): void => setTabs((ts) => ts.map((t) => (t.id === req.id ? { ...t, ...p } : t)))
  const openReq = (r: ApiRequest): void => {
    setTabs((ts) => (ts.some((t) => t.id === r.id) ? ts : [...ts, r]))
    setActiveId(r.id)
    setRes(null)
  }
  const closeTab = (id: string): void => {
    const i = tabs.findIndex((t) => t.id === id)
    const rest = tabs.filter((t) => t.id !== id)
    const next = rest.length ? rest : [blank()]
    setTabs(next)
    if (id === req.id) {
      setActiveId(next[Math.min(i, next.length - 1)].id)
      setRes(null)
    }
  }
  /** Arrastra el separador para repartir la altura entre petición y respuesta. */
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const main = e.currentTarget.parentElement
    if (!main) return
    const bottom = main.getBoundingClientRect().bottom
    const move = (ev: PointerEvent): void => setResH(Math.max(120, Math.min(main.clientHeight - 200, bottom - ev.clientY)))
    const up = (): void => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // formatear un JSON de hasta 5 MB no debe repetirse en cada render
  const prettyBody = useMemo(() => (res && !res.error ? Pretty({ res }) : ''), [res])

  if (!store) return <div className="apic" />

  const send = async (): Promise<void> => {
    if (!req.url.trim() || busy) return
    setBusy(true)
    setRes(null)
    try {
      const r = await window.api.call('apiclient:send', req, vars)
      setRes(r)
      // el historial no guarda el secreto de la autenticación (token, contraseña, valor de la clave)
      update((s) => ({ ...s, history: [{ id: uid(), at: Date.now(), req: { ...req, auth: { type: req.auth.type } }, status: r.status, ms: r.ms }, ...s.history].slice(0, 50) }))
    } catch (e) {
      ui.toast((e as Error).message, true)
    } finally {
      setBusy(false)
    }
  }

  const save = (): void => {
    const target = colId || uid()
    update((s) => {
      const cols = s.collections.some((c) => c.id === target) ? s.collections : [...s.collections, { id: target, name: 'Mi colección', requests: [] }]
      return { ...s, collections: cols.map((c) => (c.id !== target ? c : { ...c, requests: c.requests.some((r) => r.id === req.id) ? c.requests.map((r) => (r.id === req.id ? req : r)) : [...c.requests, req] })) }
    })
    setColId(target)
    ui.toast('Petición guardada')
  }

  const onImport = async (f: File | undefined): Promise<void> => {
    if (!f) return
    try {
      const { collection, env: e } = importPostman(await f.text())
      update((s) => ({ ...s, collections: [...s.collections, collection], envs: e ? [...s.envs, e] : s.envs }))
      setColId(collection.id)
      ui.toast(`Importadas ${collection.requests.length} peticiones de «${collection.name}»`)
    } catch (err) {
      ui.toast((err as Error).message, true)
    }
  }

  const onExport = (): void => {
    const c = store.collections.find((x) => x.id === colId)
    if (!c) return ui.toast('Elige una colección para exportar.', true)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([exportPostman(c)], { type: 'application/json' }))
    a.download = `${c.name.replace(/[\\/:*?"<>|]+/g, '_')}.postman_collection.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const delCollection = async (id: string): Promise<void> => {
    if (!(await ui.confirm('¿Eliminar la colección y todas sus peticiones?', { danger: true, confirmLabel: 'Eliminar' }))) return
    update((s) => ({ ...s, collections: s.collections.filter((c) => c.id !== id) }))
    // si se borra la colección elegida, el selector pasa a la siguiente (no a un destino oculto)
    if (colId === id) setColId(store.collections.find((c) => c.id !== id)?.id ?? '')
  }

  const setAuth = (p: Partial<ApiAuth>): void => patch({ auth: { ...req.auth, ...p } })
  const enabled = (l: ApiKV[]): number => l.filter((x) => x.on && x.key).length

  const q1 = q.trim().toLowerCase()
  const match = (r: ApiRequest): boolean => !q1 || r.name.toLowerCase().includes(q1) || r.url.toLowerCase().includes(q1)
  const saved = (t: ApiRequest): boolean => store.collections.some((c) => c.requests.some((r) => JSON.stringify(r) === JSON.stringify(t)))
  const resBody = prettyBody
  const resJson = !!res && isJsonRes(res)
  const resCls = res ? (res.status < 300 ? 'ok' : res.status < 400 ? 'warn' : 'bad') : ''
  const gutter = resBody ? Array.from({ length: resBody.split('\n').length }, (_, i) => i + 1).join('\n') : ''
  const copyBody = (): void => void navigator.clipboard.writeText(res?.body ?? '').then(() => ui.toast('Copiado'))

  return (
    <div className="apic">
      <aside className="apic-side" aria-label="Colecciones">
        <div className="apic-seg" role="tablist">
          <button role="tab" aria-selected={side === 'cols'} className={side === 'cols' ? 'on' : ''} onClick={() => setSide('cols')}>
            Colecciones
          </button>
          <button role="tab" aria-selected={side === 'hist'} className={side === 'hist' ? 'on' : ''} onClick={() => setSide('hist')}>
            Historial
          </button>
        </div>
        {side === 'cols' ? (
          <>
            <div className="apic-actions">
              <button className="btn sm" onClick={() => openReq(blank())}>
                <G n="plus" size={13} /> Nueva
              </button>
              <button className="btn sm" onClick={() => fileIn.current?.click()}>
                Importar
              </button>
              <button className="btn sm" onClick={onExport} title="Exporta la colección seleccionada como Postman v2.1">
                Exportar
              </button>
              <input ref={fileIn} type="file" accept=".json,application/json" hidden onChange={(e) => { void onImport(e.target.files?.[0]); e.target.value = '' }} />
            </div>
            <label className="apic-search">
              <G n="search" size={13} />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar peticiones…" aria-label="Filtrar peticiones" />
            </label>
            <div className="apic-list">
              {store.collections.map((c) => {
                const reqs = c.requests.filter(match)
                if (q1 && !reqs.length) return null
                const open = !!q1 || c.id === colId
                return (
                  <div key={c.id} className={`apic-col${open ? ' open' : ''}${c.id === colId ? ' sel' : ''}`}>
                    <div className="apic-colrow">
                      <button className="apic-colname" aria-expanded={open} onClick={() => setColId(c.id)}>
                        <span className="apic-chev" aria-hidden>
                          <G n="chevron" size={10} />
                        </span>
                        <span className="apic-cn">{c.name}</span>
                        <span className="apic-cnt">{c.requests.length}</span>
                      </button>
                      <button className="ib" aria-label={`Eliminar ${c.name}`} onClick={() => void delCollection(c.id)}>
                        ×
                      </button>
                    </div>
                    {open &&
                      reqs.map((r) => (
                        <div key={r.id} className={`apic-item${r.id === req.id ? ' sel' : ''}`}>
                          <button onClick={() => openReq(r)}>
                            <b className={`apic-m m-${r.method}`}>{r.method}</b>
                            <span className="apic-iname">{r.name}</span>
                          </button>
                          <button className="ib" aria-label={`Quitar ${r.name}`} onClick={() => update((s) => ({ ...s, collections: s.collections.map((x) => (x.id === c.id ? { ...x, requests: x.requests.filter((y) => y.id !== r.id) } : x)) }))}>
                            ×
                          </button>
                        </div>
                      ))}
                  </div>
                )
              })}
              {!store.collections.length && <div className="apic-empty">Aún no hay colecciones. Guarda una petición o importa una colección de Postman.</div>}
              {!!store.history.length && !q1 && (
                <>
                  <div className="apic-label">Recientes</div>
                  {store.history.slice(0, 3).map((h) => (
                    <div key={h.id} className="apic-item">
                      <button onClick={() => openReq({ ...h.req, id: uid() })}>
                        <b className={`apic-m m-${h.req.method}`}>{h.req.method}</b>
                        <span className="apic-iname">{h.req.url || h.req.name}</span>
                      </button>
                    </div>
                  ))}
                </>
              )}
            </div>
          </>
        ) : (
          <div className="apic-list">
            {store.history.map((h) => (
              <div key={h.id} className="apic-item">
                <button onClick={() => openReq({ ...h.req, id: uid() })}>
                  <b className={`apic-m m-${h.req.method}`}>{h.req.method}</b>
                  <span className="apic-iname">{h.req.url || h.req.name}</span>
                  <span className="apic-cnt">{h.status || 'error'} · {h.ms} ms</span>
                </button>
              </div>
            ))}
            {!store.history.length && <div className="apic-empty">Las peticiones que envíes aparecerán aquí.</div>}
          </div>
        )}
      </aside>

      <section className="apic-main">
        <div className="apic-top">
          <div className="apic-tabstrip" role="tablist">
            {tabs.map((t) => (
              <div key={t.id} className={`apic-rtab${t.id === req.id ? ' on' : ''}`}>
                <button role="tab" aria-selected={t.id === req.id} onClick={() => { setActiveId(t.id); setRes(null) }}>
                  <b className={`apic-m m-${t.method}`}>{t.method}</b>
                  <span className="apic-rname">{t.name || 'Sin nombre'}</span>
                  {!saved(t) && <i className="apic-dot" title="Sin guardar" />}
                </button>
                <button className="apic-x" aria-label={`Cerrar ${t.name}`} onClick={() => closeTab(t.id)}>
                  ×
                </button>
              </div>
            ))}
            <button className="apic-add" aria-label="Nueva petición" onClick={() => openReq(blank())}>
              <G n="plus" size={13} />
            </button>
          </div>
          <div className="apic-envsel">
            <label className="apic-envpick">
              <i className={`apic-envdot${env ? ' on' : ''}`} />
              <Select
                ariaLabel="Entorno"
                className="apic-sel apic-sel-env"
                value={store.activeEnv ?? ''}
                options={[{ value: '', label: 'Sin entorno' }, ...store.envs.map((e) => ({ value: e.id, label: e.name }))]}
                onChange={(v) => update((s) => ({ ...s, activeEnv: v || null }))}
              />
            </label>
            <button className="btn sm" onClick={() => setEnvOpen(!envOpen)} aria-expanded={envOpen}>
              Variables
            </button>
          </div>
        </div>

        <div className="apic-reqpane">
          {envOpen && (
            <div className="apic-env">
              <div className="apic-envtop">
                <b>Entornos</b>
                <span className="muted">Usa {'{{variable}}'} en la URL, cabeceras, cuerpo y autenticación.</span>
                <button className="btn sm" onClick={() => { const e = { id: uid(), name: `Entorno ${store.envs.length + 1}`, vars: [] }; update((s) => ({ ...s, envs: [...s.envs, e], activeEnv: e.id })) }}>
                  <G n="plus" size={13} /> Nuevo
                </button>
              </div>
              {env ? (
                <>
                  <div className="apic-envname">
                    <input value={env.name} aria-label="Nombre del entorno" onChange={(e) => update((s) => ({ ...s, envs: s.envs.map((x) => (x.id === env.id ? { ...x, name: e.target.value } : x)) }))} />
                    <button
                      className="btn sm"
                      onClick={async () => {
                        if (await ui.confirm(`¿Eliminar el entorno «${env.name}»?`, { danger: true, confirmLabel: 'Eliminar' })) update((s) => ({ ...s, envs: s.envs.filter((x) => x.id !== env.id), activeEnv: null }))
                      }}
                    >
                      Eliminar
                    </button>
                  </div>
                  <KVEditor rows={env.vars} keyPh="Variable" onChange={(vs) => update((s) => ({ ...s, envs: s.envs.map((x) => (x.id === env.id ? { ...x, vars: vs } : x)) }))} />
                </>
              ) : (
                <div className="apic-empty">Elige un entorno arriba o crea uno nuevo.</div>
              )}
            </div>
          )}

          <div className="apic-url">
            <Select
              ariaLabel="Método"
              className={`apic-sel apic-method m-${req.method}`}
              value={req.method}
              options={METHODS.map((m) => ({ value: m, label: m }))}
              onChange={(v) => patch({ method: v as ApiMethod })}
            />
            <input
              value={req.url}
              placeholder="https://api.ejemplo.com/recurso  ·  {{base}}/recurso"
              aria-label="Dirección"
              spellCheck={false}
              onChange={(e) => patch({ url: e.target.value })}
              onKeyDown={(e) => (e.key === 'Enter' ? void send() : undefined)}
            />
            <Popover.Root open={saveOpen} onOpenChange={setSaveOpen}>
              <Popover.Trigger asChild>
                <button className="btn">Guardar</button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content className="sel-menu apic-savebox" align="end" sideOffset={6}>
                  <label>
                    <span className="muted">Nombre</span>
                    <input value={req.name} aria-label="Nombre de la petición" onChange={(e) => patch({ name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { save(); setSaveOpen(false) } }} />
                  </label>
                  <label>
                    <span className="muted">Colección</span>
                    <Select
                      ariaLabel="Guardar en la colección"
                      className="apic-sel"
                      value={colId}
                      options={store.collections.length ? store.collections.map((c) => ({ value: c.id, label: c.name })) : [{ value: '', label: 'Mi colección (nueva)' }]}
                      onChange={setColId}
                    />
                  </label>
                  <button className="btn p" onClick={() => { save(); setSaveOpen(false) }}>
                    Guardar petición
                  </button>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
            <button className="btn p apic-send" disabled={busy || !req.url.trim()} onClick={() => void send()}>
              <G n="send" size={13} /> {busy ? 'Enviando…' : 'Enviar'}
            </button>
          </div>

          <div className="apic-tabs" role="tablist">
            {(
              [
                ['params', 'Parámetros', enabled(req.params)],
                ['headers', 'Cabeceras', enabled(req.headers)],
                ['body', 'Cuerpo', 0],
                ['auth', 'Autenticación', 0]
              ] as const
            ).map(([k, l, n]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {l}
                {n > 0 && <span className="apic-cnt">{n}</span>}
              </button>
            ))}
          </div>
          <div className="apic-pane">
            {tab === 'params' && <KVEditor rows={req.params} onChange={(params) => patch({ params })} />}
            {tab === 'headers' && <KVEditor rows={req.headers} keyPh="Cabecera" onChange={(headers) => patch({ headers })} />}
            {tab === 'body' && (
              <>
                <div className="apic-radios">
                  {(['none', 'json', 'text', 'form'] as const).map((t) => (
                    <label key={t}>
                      <input type="radio" checked={req.bodyType === t} onChange={() => patch({ bodyType: t })} /> {{ none: 'Ninguno', json: 'JSON', text: 'Texto', form: 'Formulario' }[t]}
                    </label>
                  ))}
                </div>
                {(req.bodyType === 'json' || req.bodyType === 'text') && <textarea className="apic-code" value={req.body} spellCheck={false} aria-label="Cuerpo" placeholder={req.bodyType === 'json' ? '{\n  "clave": "valor"\n}' : ''} onChange={(e) => patch({ body: e.target.value })} />}
                {req.bodyType === 'form' && <KVEditor rows={req.form} onChange={(form) => patch({ form })} />}
                {(req.method === 'GET' || req.method === 'HEAD') && req.bodyType !== 'none' && <div className="apic-empty">{req.method} no envía cuerpo: cambia el método para usarlo.</div>}
              </>
            )}
            {tab === 'auth' && (
              <div className="apic-auth">
                <Select
                  ariaLabel="Tipo de autenticación"
                  className="apic-sel"
                  value={req.auth.type}
                  options={[
                    { value: 'none', label: 'Ninguna' },
                    { value: 'bearer', label: 'Bearer token' },
                    { value: 'basic', label: 'Usuario y contraseña' },
                    { value: 'apikey', label: 'Clave de API' }
                  ]}
                  onChange={(v) => setAuth({ type: v as ApiAuth['type'] })}
                />
                {req.auth.type === 'bearer' && <input value={req.auth.token ?? ''} placeholder="Token" aria-label="Token" onChange={(e) => setAuth({ token: e.target.value })} />}
                {req.auth.type === 'basic' && (
                  <>
                    <input value={req.auth.user ?? ''} placeholder="Usuario" aria-label="Usuario" onChange={(e) => setAuth({ user: e.target.value })} />
                    <input type="password" value={req.auth.pass ?? ''} placeholder="Contraseña" aria-label="Contraseña" onChange={(e) => setAuth({ pass: e.target.value })} />
                  </>
                )}
                {req.auth.type === 'apikey' && (
                  <>
                    <input value={req.auth.name ?? ''} placeholder="Nombre (p. ej. X-API-Key)" aria-label="Nombre" onChange={(e) => setAuth({ name: e.target.value })} />
                    <input value={req.auth.value ?? ''} placeholder="Valor" aria-label="Valor" onChange={(e) => setAuth({ value: e.target.value })} />
                    <Select
                      ariaLabel="Dónde enviarla"
                      className="apic-sel"
                      value={req.auth.in ?? 'header'}
                      options={[
                        { value: 'header', label: 'Cabecera' },
                        { value: 'query', label: 'Parámetro de la URL' }
                      ]}
                      onChange={(v) => setAuth({ in: v as 'header' | 'query' })}
                    />
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="apic-split" role="separator" aria-orientation="horizontal" aria-label="Redimensionar respuesta" onPointerDown={startDrag} />

        <div className="apic-res" style={resH ? { flex: `0 0 ${resH}px` } : undefined}>
          <div className="apic-resbar">
            <b>Respuesta</b>
            {res && !res.error && (
              <>
                <span className={`apic-pill ${resCls}`}>
                  {res.status} {res.statusText}
                </span>
                <span className="apic-meta2">
                  Tiempo <b>{res.ms} ms</b>
                </span>
                <span className="apic-meta2">
                  Tamaño <b>{kb(res.size)}</b>
                </span>
                <button className="apic-link" onClick={copyBody}>
                  Copiar
                </button>
              </>
            )}
          </div>
          {busy && <div className="apic-empty">Esperando respuesta…</div>}
          {!busy && !res && <div className="apic-empty">Pulsa «Enviar» para ver la respuesta.</div>}
          {res?.error && <div className="apic-err" role="alert">{res.error}</div>}
          {res && !res.error && (
            <>
              <div className="apic-rtabs">
                <button className={rtab === 'body' ? 'on' : ''} onClick={() => setRtab('body')}>
                  Cuerpo
                </button>
                <button className={rtab === 'headers' ? 'on' : ''} onClick={() => setRtab('headers')}>
                  Cabeceras<span className="apic-cnt">{res.headers.length}</span>
                </button>
                <span className="apic-kind">{resJson ? 'JSON' : 'Texto'} · UTF-8</span>
              </div>
              {res.truncated && <div className="apic-warn">Respuesta cortada a 5 MB.</div>}
              {rtab === 'body' ? (
                <div className="apic-view">
                  <pre className="apic-ln" aria-hidden>{gutter}</pre>
                  <pre className="apic-src">
                    <code>{resBody ? <Highlight text={resBody} json={resJson} /> : '(sin cuerpo)'}</code>
                  </pre>
                </div>
              ) : (
                <table className="apic-hdrs">
                  <tbody>
                    {res.headers.map(([k, v], i) => (
                      <tr key={i}>
                        <th>{k}</th>
                        <td>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  )
}
