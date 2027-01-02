import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { FintocAlert, FintocLink, FintocLinks, FintocLinkStatus, FintocStatus } from '../../../../shared/types'
import { useUi } from '../../ui'
import { FintocLinkPanel, formatRut } from './FintocLinkPanel'

const LABEL: Record<FintocLinkStatus, string> = { active: 'Activos', inactive: 'Inactivos', login_required: 'Vencidos' }
const COLOR: Record<FintocLinkStatus, string> = { active: '#43e0a0', inactive: '#9aa3c4', login_required: '#ff6b81' }
const ALERT_LABEL: Record<FintocAlert['type'], string> = { credentials_changed: 'credenciales cambiadas', refresh_failed: 'refresh fallido', refresh_rejected: 'refresh rechazado' }
type Filter = 'all' | FintocLinkStatus

const DAY = 86_400_000
const fmt = (ms: number | null): string => (ms ? new Date(ms).toLocaleString('es', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')

/** Cuánto hace de una fecha: «hace 3 d». */
function ago(ms: number | null): string {
  if (!ms) return 'nunca'
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000))
  if (m < 60) return `hace ${m} min`
  if (m < 1440) return `hace ${Math.floor(m / 60)} h`
  return `hace ${Math.floor(m / 1440)} d`
}

/** Un link «activo» sin leer hace meses es un link abandonado: ámbar > 30 d, rojo > 90 d. */
function ageColor(ms: number | null): string {
  if (!ms) return '#ff6b81'
  const d = (Date.now() - ms) / DAY
  return d > 90 ? '#ff6b81' : d > 30 ? '#f5b84a' : 'var(--muted)'
}

export function FintocView(): ReactNode {
  const ui = useUi()
  const [status, setStatus] = useState<FintocStatus | null>(null)
  const [data, setData] = useState<FintocLinks | null>(null)
  const [busy, setBusy] = useState(false)
  const [keyDraft, setKeyDraft] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  /** Chips del panel de sociedades: «Con alerta» = algún link vencido o con evento; «Antiguas» = alguna lectura de hace > 30 días. */
  const [orgFilter, setOrgFilter] = useState<'all' | 'alert' | 'token' | 'old'>('all')
  const [showAlerts, setShowAlerts] = useState(false)
  const [alerts, setAlerts] = useState<FintocAlert[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  /** Override de plegado por clave («s:RUT» sociedad, «b:RUT|banco» banco); sin entrada = valor por defecto. */
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({})

  const load = useCallback(
    async (force: boolean) => {
      setBusy(true)
      const r = await ui.run('fintoc:links', force)
      if (r) setData(r)
      // Solo al cargar la vista o pulsar Actualizar: sin sondeo periódico.
      const a = await window.api.call('fintoc:alerts', 30).catch(() => null)
      if (a) setAlerts(a)
      setBusy(false)
    },
    [ui]
  )

  useEffect(() => {
    void window.api.call('fintoc:status').then((s) => {
      setStatus(s)
      if (s.configured) void load(false)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const saveKey = async (k: string): Promise<void> => {
    const s = await ui.run('fintoc:saveKey', k)
    if (!s) return
    setStatus(s)
    setKeyDraft('')
    setData(null)
    setAlerts([])
    setSelected(null)
    if (s.configured) await load(true)
  }

  const counts = useMemo(() => {
    const c = { active: 0, inactive: 0, login_required: 0 }
    for (const l of data?.links ?? []) c[l.status]++
    return c
  }, [data])

  const tokenSet = useMemo(() => new Set(data?.tokenIds ?? []), [data])

  const alertLinks = useMemo(() => new Set(alerts.map((a) => a.linkId).filter(Boolean) as string[]), [alerts])

  /** Links filtrados y agrupados por sociedad (RUT); lo que tiene vencidos va primero. */
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const names = data?.holderNames ?? {}
    const rank = (l: FintocLink): number => (l.status === 'login_required' ? 0 : l.status === 'active' ? 1 : 2)
    const byHolder = new Map<string, FintocLink[]>()
    for (const l of data?.links ?? []) {
      if (filter !== 'all' && l.status !== filter) continue
      if (needle && !`${l.institution} ${l.username} ${l.id} ${l.holderId} ${names[l.holderId] ?? ''}`.toLowerCase().includes(needle)) continue
      byHolder.set(l.holderId, [...(byHolder.get(l.holderId) ?? []), l])
    }
    return [...byHolder.entries()]
      .map(([rut, links]) => ({
        rut,
        name: names[rut] ?? '',
        total: links.length,
        worst: Math.min(...links.map(rank)),
        links: links.sort((a, b) => rank(a) - rank(b) || (b.lastRefreshedAt ?? 0) - (a.lastRefreshedAt ?? 0))
      }))
      .filter((g) => {
        if (orgFilter === 'alert') return g.links.some((l) => l.status === 'login_required' || alertLinks.has(l.id))
        if (orgFilter === 'token') return g.links.some((l) => tokenSet.has(l.id))
        if (orgFilter === 'old') return g.links.some((l) => !l.lastRefreshedAt || Date.now() - l.lastRefreshedAt > 30 * DAY)
        return true
      })
      .sort((a, b) => a.worst - b.worst || (a.name || a.rut).localeCompare(b.name || b.rut))
  }, [data, filter, q, orgFilter, tokenSet, alertLinks])

  const renameHolder = async (rut: string, current: string): Promise<void> => {
    const n = window.prompt(`Nombre de la sociedad ${rut} (vacío = borrar):`, current)
    if (n === null) return
    const map = await ui.run('fintoc:setHolderName', rut, n)
    if (map) setData((d) => (d ? { ...d, holderNames: map } : d))
  }

  /** Rellena los nombres que faltan con los link_token guardados y avisa de los RUT que siguen sin nombre. */
  const syncNames = async (): Promise<void> => {
    setBusy(true)
    const r = await ui.run('fintoc:syncHolderNames')
    setBusy(false)
    if (!r) return
    const map = await ui.run('fintoc:links')
    if (map) setData(map)
    ui.toast(r.pending.length ? `${r.learned} nombres nuevos. Sin nombre: ${r.pending.length} RUT (ponlo a mano pulsando el RUT).` : `${r.learned} nombres nuevos. Todas las sociedades tienen nombre.`)
  }

  /** Por defecto solo queda abierto lo que tiene vencidos. Con búsqueda activa todo se abre para no ocultar coincidencias. */
  const isOpen = (key: string, defOpen: boolean): boolean => q.trim() !== '' || (openMap[key] ?? defOpen)
  const toggle = (key: string, defOpen: boolean): void => setOpenMap((m) => ({ ...m, [key]: !(m[key] ?? defOpen) }))
  const setAll = (open: boolean): void => {
    const m: Record<string, boolean> = {}
    for (const g of groups) m[`s:${g.rut}`] = open
    setOpenMap(m)
  }

  if (!status) return <div style={{ padding: 16 }}><div className="skel-list" aria-busy="true" aria-label="Cargando"><div className="skel" style={{ width: '60%' }} /><div className="skel" /><div className="skel" style={{ width: '80%' }} /></div></div>

  if (!status.configured)
    return (
      <div className="fintoc-setup" style={{ padding: 16, maxWidth: 560, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <b>Conecta tu organización de Fintoc</b>
        <span className="meta">Pega la secret key (sk_live_… o sk_test_…). Se guarda cifrada en este equipo y nunca vuelve a mostrarse.</span>
        <input type="password" autoComplete="off" value={keyDraft} placeholder="sk_live_…" onChange={(e) => setKeyDraft(e.target.value)} />
        <div>
          <button className="btn primary" disabled={!keyDraft.trim()} onClick={() => void saveKey(keyDraft)}>
            Guardar y cargar links
          </button>
        </div>
      </div>
    )

  const sel = data?.links.find((l) => l.id === selected) ?? null

  return (
    <div className="fintoc">
      <div className="fx-bar">
        <span className="meta">{data ? `Links bancarios · ${data.links.length} en total` : 'Cargando links…'}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          {status.mode && <span className="pill">{status.mode}</span>}
          {data && <span className="meta">Actualizado {ago(data.fetchedAt)}</span>}
          <button className="btn primary" disabled={busy} onClick={() => void load(true)}>
            {busy ? 'Cargando…' : '↻ Actualizar'}
          </button>
          <button className="btn" onClick={() => void saveKey('')} title="Borra la key guardada">
            Cambiar key
          </button>
        </div>
      </div>

      <div className="fx-kpis">
        {(
          [
            ['login_required', '!', 'Vencidos', '#ff6b7a'],
            ['active', '✓', 'Activos', '#4fd8a6'],
            ['inactive', '•', 'Inactivos', '#8c9bff']
          ] as const
        ).map(([s, ic, label, c]) => (
          <button
            key={s}
            className={`fx-kpi${filter === s ? ' sel' : ''}`}
            style={{ ['--c' as string]: c }}
            title={s === 'login_required' ? '«Vencido» = el banco rechazó las credenciales y hay que reconectar el link (Fintoc no maneja fecha de expiración).' : undefined}
            onClick={() => setFilter(filter === s ? 'all' : s)}
          >
            <span className="ic">{ic}</span>
            <span>
              <div className="lbl">{label}</div>
              <div className="val">{data ? counts[s] : '…'}</div>
            </span>
          </button>
        ))}
        <button
          className={`fx-kpi${orgFilter === 'token' ? ' sel' : ''}`}
          style={{ ['--c' as string]: '#f5b04c' }}
          title="Mostrar solo las sociedades con algún link_token guardado"
          onClick={() => setOrgFilter(orgFilter === 'token' ? 'all' : 'token')}
        >
          <span className="ic">🔑</span>
          <span>
            <div className="lbl">Con token</div>
            <div className="val">{data ? data.tokenIds.length : '…'}</div>
          </span>
        </button>
        {(counts.login_required > 0 || alerts.length > 0) && (
          <button className="fx-alert" onClick={() => setShowAlerts(true)} title="Ver todas las alertas">
            <span className="dot" />
            <span style={{ minWidth: 0 }}>
              <b style={{ fontSize: 12 }}>{counts.login_required > 0 && `${counts.login_required} links con login requerido`}</b>
              {counts.login_required > 0 && alerts.length > 0 && ' · '}
              {alerts.length > 0 && <span className="meta">{alerts.length} eventos en 30 días</span>}
              {alerts[0] && (
                <small>
                  {ALERT_LABEL[alerts[0].type]} · {(() => { const l = data?.links.find((x) => x.id === alerts[0].linkId); return l ? `${l.institution} ${l.username}` : (alerts[0].linkId ?? alerts[0].accountId ?? '—') })()} · {fmt(alerts[0].createdAt)}
                </small>
              )}
            </span>
            <span className="go">Revisar →</span>
          </button>
        )}
      </div>

      {showAlerts && (
        <div className="modal" onMouseDown={(e) => e.target === e.currentTarget && setShowAlerts(false)}>
          <div role="dialog" aria-label="Alertas de Fintoc" style={{ background: 'var(--panel)', border: '1px solid var(--ln2)', borderRadius: 12, padding: 16, width: 'min(760px, 92vw)', maxHeight: '80vh', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <b style={{ flex: 1 }}>⚠ {alerts.length} alertas · últimos 30 días</b>
              <button className="icon" aria-label="Cerrar" onClick={() => setShowAlerts(false)}>✕</button>
            </div>
            <div style={{ overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 2, minHeight: 0 }}>
              {alerts.map((a) => {
                const l = data?.links.find((x) => x.id === a.linkId)
                return (
                  <div
                    key={a.id}
                    style={{ display: 'flex', gap: 10, padding: '5px 8px', borderRadius: 6, fontSize: 13, cursor: l ? 'pointer' : undefined, borderBottom: '1px solid var(--ln)' }}
                    title={l ? 'Abrir este link' : undefined}
                    onClick={() => {
                      if (!l) return
                      setSelected(l.id)
                      setShowAlerts(false)
                    }}
                  >
                    <span style={{ color: '#ff6b81', whiteSpace: 'nowrap' }}>{ALERT_LABEL[a.type]}</span>
                    <span style={{ flex: 1 }}>{l ? `${l.institution} ${l.username}` : (a.linkId ?? a.accountId ?? '—')}</span>
                    <span className="meta" style={{ whiteSpace: 'nowrap' }}>{fmt(a.createdAt)}</span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      <div className="fx-grid">
        {/* Sociedades: tarjetas con barra de salud, scroll propio */}
        <div className="fx-pane">
          <div className="fx-pane-h">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <b style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '.7px', color: 'var(--muted)' }}>Sociedades</b>
              <span className="meta">{data ? `${groups.length} de ${new Set(data.links.map((l) => l.holderId)).size}` : ''}</span>
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
                <button className="fx-chip" disabled={groups.length === 0} onClick={() => setAll(true)}>Expandir</button>
                <button className="fx-chip" disabled={groups.length === 0} onClick={() => setAll(false)}>Plegar</button>
              </div>
            </div>
            <input value={q} placeholder="Filtrar por RUT, nombre o banco…" onChange={(e) => setQ(e.target.value)} />
            <div className="fx-chips">
              {(
                [
                  ['all', 'Todas'],
                  ['alert', 'Con alerta'],
                  ['token', 'Con token'],
                  ['old', 'Antiguas']
                ] as const
              ).map(([k, label]) => (
                <button key={k} className={`fx-chip${orgFilter === k ? ' on' : ''}`} onClick={() => setOrgFilter(k)}>
                  {label}
                </button>
              ))}
              <button className="fx-chip" title="Rellena los nombres de sociedad que faltan leyendo las cuentas de los links con token (no refresca nada)" onClick={() => void syncNames()}>
                Buscar nombres
              </button>
            </div>
          </div>
          <div className="fx-pane-b" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {groups.map((g) => {
              const sKey = `s:${g.rut}`
              const sDef = g.worst === 0 || g.links.some((l) => l.id === selected)
              const sOpen = isOpen(sKey, sDef)
              const hue = [...g.rut].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7)
              const initials = (g.name || 'SA').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
              const tokens = g.links.filter((l) => tokenSet.has(l.id)).length
              return (
                <div key={g.rut || 'sin-rut'} className={`fx-org${sOpen ? ' open' : ''}`}>
                  <div className="fx-org-h" onClick={() => toggle(sKey, sDef)}>
                    <div className="fx-av" style={{ ['--h' as string]: hue }}>{initials}</div>
                    <div style={{ minWidth: 0 }}>
                      <div className="fx-org-n" title={g.name || undefined}>{g.name || (g.rut ? 'Sociedad sin nombre' : 'Sin RUT')}</div>
                      <div className="fx-org-m">
                        {g.rut && formatRut(g.rut)}
                        {tokens > 0 && <span className="fx-key"> · 🔑 {tokens === g.total ? tokens : `${tokens}/${g.total}`}</span>}
                      </div>
                    </div>
                    <span className="fx-cnt">{g.total}</span>
                    {g.rut && (
                      <button
                        className="btn"
                        style={{ padding: '0 6px' }}
                        title="Poner nombre a la sociedad"
                        onClick={(e) => {
                          e.stopPropagation()
                          void renameHolder(g.rut, g.name)
                        }}
                      >
                        ✎
                      </button>
                    )}
                    <span className="meta" style={{ width: 10 }}>{sOpen ? '▾' : '▸'}</span>
                  </div>
                  <div className="fx-health">
                    {(['active', 'login_required', 'inactive'] as FintocLinkStatus[]).map((s) => {
                      const n = g.links.filter((l) => l.status === s).length
                      return n ? <span key={s} style={{ width: `${(n / g.total) * 100}%`, background: COLOR[s] }} /> : null
                    })}
                  </div>
                  {sOpen && (
                    <div style={{ padding: '2px 6px 8px' }}>
                      {g.links.map((l) => (
                        <div
                          key={l.id}
                          className={`fx-lk${l.id === selected ? ' sel' : ''}`}
                          onClick={() => setSelected(l.id)}
                          title={`${LABEL[l.status].replace(/s$/, '')} · creado ${fmt(l.createdAt)} · ${l.id}`}
                        >
                          <span className="fx-st" style={{ background: COLOR[l.status] }} />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {l.institution}
                              {l.mode === 'test' && <span className="pill" style={{ marginLeft: 6 }}>test</span>}
                            </div>
                            <div className="fx-org-m">{l.username || l.id}</div>
                          </div>
                          {tokenSet.has(l.id) && <span className="fx-key" title="link_token guardado">🔑</span>}
                          <span style={{ color: ageColor(l.lastRefreshedAt), whiteSpace: 'nowrap', fontSize: 10.5 }}>{ago(l.lastRefreshedAt)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
            {data && groups.length === 0 && <div className="meta" style={{ padding: 8 }}>No hay links con ese filtro.</div>}
          </div>
        </div>

        {/* Detalle del link seleccionado */}
        <div className="fx-pane">
          <div className="fx-pane-b" style={{ padding: 12 }}>
          {sel && data ? (
            <FintocLinkPanel
              key={sel.id}
              link={sel}
              hasToken={data.tokenIds.includes(sel.id)}
              onClose={() => setSelected(null)}
              onTokens={(ids) => setData((d) => (d ? { ...d, tokenIds: ids } : d))}
              onRefreshed={() => void load(true)}
            />
          ) : (
            <div className="meta" style={{ padding: 24 }}>
              Selecciona un link para ver sus cuentas, movimientos y eventos.
              <br />
              Naranja = más de 30 días sin leer · rojo = más de 90 días.
            </div>
          )}
          </div>
        </div>
      </div>
    </div>
  )
}
