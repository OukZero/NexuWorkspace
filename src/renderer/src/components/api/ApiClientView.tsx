import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ApiAuth, ApiKV, ApiMethod, ApiRequest, ApiResponse, ApiStore } from '../../../../shared/types'
import { exportPostman, importPostman } from '../../../../shared/postman'
import { useUi } from '../../ui'
import { G } from '../plaza/glyphs'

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

/** Vista «API»: cliente HTTP estilo Postman con colecciones, entornos ({{variables}}), historial e importación/exportación de Postman v2.1. */
export function ApiClientView(): ReactNode {
  const ui = useUi()
  const [store, setStore] = useState<ApiStore | null>(null)
  const [req, setReq] = useState<ApiRequest>(blank)
  const [colId, setColId] = useState<string>('')
  const [tab, setTab] = useState<'params' | 'headers' | 'body' | 'auth'>('params')
  const [rtab, setRtab] = useState<'body' | 'headers'>('body')
  const [res, setRes] = useState<ApiResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [envOpen, setEnvOpen] = useState(false)
  const [side, setSide] = useState<'cols' | 'hist'>('cols')
  const timer = useRef<number | undefined>(undefined)
  const fileIn = useRef<HTMLInputElement>(null)

  useEffect(() => {
    void window.api.call('apiclient:load').then((s) => {
      setStore(s)
      setColId(s.collections[0]?.id ?? '')
    })
  }, [])

  /** Cambia el estado y lo guarda poco después (varios cambios seguidos = una sola escritura). */
  const update = (fn: (s: ApiStore) => ApiStore): void => {
    setStore((prev) => {
      if (!prev) return prev
      const next = fn(prev)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void window.api.call('apiclient:save', next).catch(() => undefined), 400)
      return next
    })
  }

  const env = store?.envs.find((e) => e.id === store.activeEnv) ?? null
  const vars = useMemo(() => Object.fromEntries((env?.vars ?? []).filter((v) => v.on && v.key).map((v) => [v.key, v.value])), [env])
  const patch = (p: Partial<ApiRequest>): void => setReq((r) => ({ ...r, ...p }))

  if (!store) return <div className="apic" />

  const send = async (): Promise<void> => {
    if (!req.url.trim() || busy) return
    setBusy(true)
    setRes(null)
    try {
      const r = await window.api.call('apiclient:send', req, vars)
      setRes(r)
      update((s) => ({ ...s, history: [{ id: uid(), at: Date.now(), req, status: r.status, ms: r.ms }, ...s.history].slice(0, 50) }))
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
    if (colId === id) setColId('')
  }

  const setAuth = (p: Partial<ApiAuth>): void => patch({ auth: { ...req.auth, ...p } })
  const enabled = (l: ApiKV[]): number => l.filter((x) => x.on && x.key).length

  return (
    <div className="apic">
      <aside className="apic-side" aria-label="Colecciones">
        <div className="apic-sidetop">
          <button className={`btn sm${side === 'cols' ? ' p' : ''}`} onClick={() => setSide('cols')}>
            Colecciones
          </button>
          <button className={`btn sm${side === 'hist' ? ' p' : ''}`} onClick={() => setSide('hist')}>
            Historial
          </button>
        </div>
        {side === 'cols' ? (
          <>
            <div className="apic-actions">
              <button className="btn sm" onClick={() => setReq(blank())}>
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
            <div className="apic-list">
              {store.collections.map((c) => (
                <div key={c.id} className={`apic-col${c.id === colId ? ' sel' : ''}`}>
                  <button className="apic-colname" onClick={() => setColId(c.id)}>
                    {c.name} <span className="muted">· {c.requests.length}</span>
                  </button>
                  <button className="ib" aria-label={`Eliminar ${c.name}`} onClick={() => void delCollection(c.id)}>
                    ×
                  </button>
                  {c.id === colId &&
                    c.requests.map((r) => (
                      <div key={r.id} className={`apic-item${r.id === req.id ? ' sel' : ''}`}>
                        <button onClick={() => { setReq(r); setRes(null) }}>
                          <b className={`apic-m m-${r.method}`}>{r.method}</b> {r.name}
                        </button>
                        <button className="ib" aria-label={`Quitar ${r.name}`} onClick={() => update((s) => ({ ...s, collections: s.collections.map((x) => (x.id === c.id ? { ...x, requests: x.requests.filter((y) => y.id !== r.id) } : x)) }))}>
                          ×
                        </button>
                      </div>
                    ))}
                </div>
              ))}
              {!store.collections.length && <div className="apic-empty">Aún no hay colecciones. Guarda una petición o importa una colección de Postman.</div>}
            </div>
          </>
        ) : (
          <div className="apic-list">
            {store.history.map((h) => (
              <div key={h.id} className="apic-item">
                <button onClick={() => { setReq({ ...h.req, id: uid() }); setRes(null) }}>
                  <b className={`apic-m m-${h.req.method}`}>{h.req.method}</b> {h.req.url || h.req.name}
                  <span className="muted"> · {h.status || 'error'} · {h.ms} ms</span>
                </button>
              </div>
            ))}
            {!store.history.length && <div className="apic-empty">Las peticiones que envíes aparecerán aquí.</div>}
          </div>
        )}
      </aside>

      <section className="apic-main">
        <div className="apic-bar">
          <input className="apic-name" value={req.name} aria-label="Nombre de la petición" onChange={(e) => patch({ name: e.target.value })} />
          <select aria-label="Entorno" value={store.activeEnv ?? ''} onChange={(e) => update((s) => ({ ...s, activeEnv: e.target.value || null }))}>
            <option value="">Sin entorno</option>
            {store.envs.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
          <button className="btn sm" onClick={() => setEnvOpen(!envOpen)} aria-expanded={envOpen}>
            Entornos
          </button>
          <select aria-label="Guardar en la colección" value={colId} onChange={(e) => setColId(e.target.value)}>
            {!store.collections.length && <option value="">Mi colección (nueva)</option>}
            {store.collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button className="btn sm" onClick={save}>
            Guardar
          </button>
        </div>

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
          <select className={`apic-method m-${req.method}`} aria-label="Método" value={req.method} onChange={(e) => patch({ method: e.target.value as ApiMethod })}>
            {METHODS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <input
            value={req.url}
            placeholder="https://api.ejemplo.com/recurso  ·  {{base}}/recurso"
            aria-label="Dirección"
            spellCheck={false}
            onChange={(e) => patch({ url: e.target.value })}
            onKeyDown={(e) => (e.key === 'Enter' ? void send() : undefined)}
          />
          <button className="btn p" disabled={busy || !req.url.trim()} onClick={() => void send()}>
            <G n="send" size={13} /> {busy ? 'Enviando…' : 'Enviar'}
          </button>
        </div>

        <div className="apic-tabs" role="tablist">
          {(
            [
              ['params', `Parámetros${enabled(req.params) ? ` (${enabled(req.params)})` : ''}`],
              ['headers', `Cabeceras${enabled(req.headers) ? ` (${enabled(req.headers)})` : ''}`],
              ['body', 'Cuerpo'],
              ['auth', 'Autenticación']
            ] as const
          ).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {l}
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
              <select aria-label="Tipo de autenticación" value={req.auth.type} onChange={(e) => setAuth({ type: e.target.value as ApiAuth['type'] })}>
                <option value="none">Ninguna</option>
                <option value="bearer">Bearer token</option>
                <option value="basic">Usuario y contraseña</option>
                <option value="apikey">Clave de API</option>
              </select>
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
                  <select aria-label="Dónde enviarla" value={req.auth.in ?? 'header'} onChange={(e) => setAuth({ in: e.target.value as 'header' | 'query' })}>
                    <option value="header">Cabecera</option>
                    <option value="query">Parámetro de la URL</option>
                  </select>
                </>
              )}
            </div>
          )}
        </div>

        <div className="apic-res">
          {busy && <div className="apic-empty">Esperando respuesta…</div>}
          {!busy && !res && <div className="apic-empty">Pulsa «Enviar» para ver la respuesta.</div>}
          {res?.error && <div className="apic-err" role="alert">{res.error}</div>}
          {res && !res.error && (
            <>
              <div className="apic-stat">
                <b className={res.status < 300 ? 'ok' : res.status < 400 ? 'warn' : 'bad'}>
                  {res.status} {res.statusText}
                </b>
                <span>{res.ms} ms</span>
                <span>{kb(res.size)}</span>
                <span className="apic-rt">
                  <button className={rtab === 'body' ? 'on' : ''} onClick={() => setRtab('body')}>
                    Cuerpo
                  </button>
                  <button className={rtab === 'headers' ? 'on' : ''} onClick={() => setRtab('headers')}>
                    Cabeceras ({res.headers.length})
                  </button>
                </span>
                <button className="btn sm" onClick={() => void navigator.clipboard.writeText(res.body).then(() => ui.toast('Copiado'))}>
                  Copiar
                </button>
              </div>
              {res.truncated && <div className="apic-warn">Respuesta cortada a 5 MB.</div>}
              {rtab === 'body' ? (
                <pre className="apic-code out">{Pretty({ res }) || '(sin cuerpo)'}</pre>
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
