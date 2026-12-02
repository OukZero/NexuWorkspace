import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { FintocAlert, FintocLink, FintocLinks, FintocLinkStatus, FintocStatus } from '../../../shared/types'
import { useUi } from '../ui'
import { FintocLinkPanel, formatRut } from './FintocLinkPanel'

const LABEL: Record<FintocLinkStatus, string> = { active: 'Activos', inactive: 'Inactivos', login_required: 'Vencidos' }
const COLOR: Record<FintocLinkStatus, string> = { active: '#43e0a0', inactive: '#9aa3c4', login_required: '#ff6b81' }
const ALERT_LABEL: Record<FintocAlert['type'], string> = { credentials_changed: 'credenciales cambiadas', refresh_failed: 'refresh fallido', refresh_rejected: 'refresh rechazado' }
type Filter = 'all' | FintocLinkStatus

/** Orden de gravedad: el peor estado primero. */
const WORST_ORDER: FintocLinkStatus[] = ['login_required', 'active', 'inactive']
/** Peor estado de un conjunto de links; lo usa el punto de color de las cabeceras plegadas. */
const worstStatus = (ls: FintocLink[]): FintocLinkStatus => WORST_ORDER.find((s) => ls.some((l) => l.status === s)) ?? 'inactive'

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

  /** Links filtrados y agrupados por sociedad (RUT) y, dentro, por banco; lo que tiene vencidos va primero. */
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const names = data?.holderNames ?? {}
    const rank = (l: FintocLink): number => (l.status === 'login_required' ? 0 : l.status === 'active' ? 1 : 2)
    const byHolder = new Map<string, Map<string, FintocLink[]>>()
    for (const l of data?.links ?? []) {
      if (filter !== 'all' && l.status !== filter) continue
      if (needle && !`${l.institution} ${l.username} ${l.id} ${l.holderId} ${names[l.holderId] ?? ''}`.toLowerCase().includes(needle)) continue
      const banks = byHolder.get(l.holderId) ?? new Map<string, FintocLink[]>()
      banks.set(l.institution, [...(banks.get(l.institution) ?? []), l])
      byHolder.set(l.holderId, banks)
    }
    const worst = (banks: Map<string, FintocLink[]>): number => Math.min(...[...banks.values()].flat().map(rank))
    return [...byHolder.entries()]
      .map(([rut, banks]) => ({
        rut,
        name: names[rut] ?? '',
        total: [...banks.values()].reduce((n, ls) => n + ls.length, 0),
        worst: worst(banks),
        banks: [...banks.entries()]
          .map(([bank, links]) => [bank, links.sort((a, b) => rank(a) - rank(b) || (b.lastRefreshedAt ?? 0) - (a.lastRefreshedAt ?? 0))] as const)
          .sort((a, b) => Math.min(...a[1].map(rank)) - Math.min(...b[1].map(rank)) || a[0].localeCompare(b[0]))
      }))
      .sort((a, b) => a.worst - b.worst || (a.name || a.rut).localeCompare(b.name || b.rut))
  }, [data, filter, q])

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
    for (const g of groups) {
      m[`s:${g.rut}`] = open
      for (const [bank] of g.banks) m[`b:${g.rut}|${bank}`] = open
    }
    setOpenMap(m)
  }

  if (!status) return <div className="meta" style={{ padding: 16 }}>Cargando…</div>

  if (!status.configured)
    return (
      <div style={{ padding: 16, maxWidth: 560, display: 'flex', flexDirection: 'column', gap: 10 }}>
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
    <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12, height: '100%', minHeight: 0, boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {(['login_required', 'active', 'inactive'] as FintocLinkStatus[]).map((s) => (
          <button
            key={s}
            className="btn"
            title={s === 'login_required' ? '«Vencido» = el banco rechazó las credenciales y hay que reconectar el link (Fintoc no maneja fecha de expiración).' : undefined}
            style={{ outline: filter === s ? `2px solid ${COLOR[s]}` : undefined }}
            onClick={() => setFilter(filter === s ? 'all' : s)}
          >
            <span style={{ color: COLOR[s] }}>●</span> {LABEL[s]} <b>{data ? counts[s] : '…'}</b>
          </button>
        ))}
        <span className="meta">Total {data ? data.links.length : '…'}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          {status.mode && <span className="pill">{status.mode}</span>}
          {data && <span className="meta">Actualizado {ago(data.fetchedAt)}</span>}
          <button className="btn" disabled={busy} onClick={() => void load(true)}>
            {busy ? 'Cargando…' : '↻ Actualizar'}
          </button>
          <button className="btn" onClick={() => void saveKey('')} title="Borra la key guardada">
            Cambiar key
          </button>
        </div>
      </div>

      {(counts.login_required > 0 || alerts.length > 0) && (
        <div style={{ border: '1px solid #ff6b81', borderRadius: 8, padding: '6px 12px', display: 'flex', flexDirection: 'column', gap: 2, background: 'rgba(255,107,129,.08)' }}>
          <b style={{ color: '#ff6b81', fontSize: 13 }}>
            ⚠ {counts.login_required > 0 && `${counts.login_required} link(s) con login requerido`}
            {counts.login_required > 0 && alerts.length > 0 && ' · '}
            {alerts.length > 0 && `${alerts.length} evento(s) en 30 días`}
          </b>
          {alerts.slice(0, 3).map((a) => {
            const l = data?.links.find((x) => x.id === a.linkId)
            return (
              <span key={a.id} style={{ fontSize: 12, cursor: l ? 'pointer' : undefined }} onClick={() => l && setSelected(l.id)}>
                {ALERT_LABEL[a.type]} · {l ? `${l.institution} ${l.username}` : (a.linkId ?? a.accountId ?? '—')} · {fmt(a.createdAt)}
              </span>
            )
          })}
          {alerts.length > 3 && <span className="meta">y {alerts.length - 3} más…</span>}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 360px) 1fr', gap: 12, flex: 1, minHeight: 0 }}>
        {/* Lista compacta agrupada por banco */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}>
          <input value={q} placeholder="Buscar por banco, usuario o id…" onChange={(e) => setQ(e.target.value)} />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button className="btn" style={{ padding: '0 8px', fontSize: 12 }} title="Rellena los nombres de sociedad que faltan leyendo las cuentas de los links con token (no refresca nada)" onClick={() => void syncNames()}>Buscar nombres</button>
            <button className="btn" style={{ padding: '0 8px', fontSize: 12 }} disabled={groups.length === 0} onClick={() => setAll(true)}>Desplegar todo</button>
            <button className="btn" style={{ padding: '0 8px', fontSize: 12 }} disabled={groups.length === 0} onClick={() => setAll(false)}>Plegar todo</button>
          </div>
          <div style={{ overflow: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {groups.map((g) => {
              const sKey = `s:${g.rut}`
              const sDef = g.worst === 0
              const sOpen = isOpen(sKey, sDef)
              return (
                <div key={g.rut || 'sin-rut'} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div
                    onClick={() => toggle(sKey, sDef)}
                    style={{ display: 'flex', gap: 6, alignItems: 'baseline', padding: '3px 4px 2px', borderBottom: '1px solid var(--line)', cursor: 'pointer' }}
                  >
                    <span className="meta" style={{ width: 10 }}>{sOpen ? '▾' : '▸'}</span>
                    <b style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={g.name || undefined}>
                      {g.name || (g.rut ? 'Sociedad sin nombre' : 'Sin RUT')}
                    </b>
                    {!sOpen && <span style={{ color: COLOR[worstStatus(g.banks.flatMap(([, ls]) => ls))] }}>●</span>}
                    {g.rut && <span className="meta" style={{ fontFamily: 'monospace' }}>{formatRut(g.rut)}</span>}
                    <span className="meta">{g.total}</span>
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
                  </div>
                  {sOpen &&
                    g.banks.map(([bank, links]) => {
                      const bKey = `b:${g.rut}|${bank}`
                      const bDef = worstStatus(links) === 'login_required'
                      const bOpen = isOpen(bKey, bDef)
                      return (
                        <div key={bank}>
                          <div
                            onClick={() => toggle(bKey, bDef)}
                            className="meta"
                            style={{ display: 'flex', gap: 6, alignItems: 'center', textTransform: 'uppercase', letterSpacing: '.04em', fontSize: 11, padding: '0 4px 2px', cursor: 'pointer' }}
                          >
                            <span style={{ width: 10 }}>{bOpen ? '▾' : '▸'}</span>
                            <span>
                              {bank} · {links.length}
                            </span>
                            {!bOpen && <span style={{ color: COLOR[worstStatus(links)] }}>●</span>}
                          </div>
                          {bOpen &&
                            links.map((l) => (
                              <div
                                key={l.id}
                                onClick={() => setSelected(l.id)}
                                style={{
                                  display: 'flex',
                                  gap: 8,
                                  alignItems: 'center',
                                  padding: '3px 8px',
                                  borderRadius: 6,
                                  cursor: 'pointer',
                                  fontSize: 13,
                                  background: l.id === selected ? 'rgba(255,255,255,.07)' : undefined,
                                  borderLeft: `3px solid ${COLOR[l.status]}`
                                }}
                                title={`${LABEL[l.status].replace(/s$/, '')} · creado ${fmt(l.createdAt)} · ${l.id}`}
                              >
                                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {l.username || l.id}
                                  {l.mode === 'test' && <span className="pill" style={{ marginLeft: 6 }}>test</span>}
                                  {data?.tokenIds.includes(l.id) && <span title="link_token guardado" style={{ marginLeft: 6 }}>🔑</span>}
                                </span>
                                <span style={{ color: ageColor(l.lastRefreshedAt), whiteSpace: 'nowrap', fontSize: 12 }}>{ago(l.lastRefreshedAt)}</span>
                              </div>
                            ))}
                        </div>
                      )
                    })}
                </div>
              )
            })}
            {data && groups.length === 0 && <div className="meta" style={{ padding: 8 }}>No hay links con ese filtro.</div>}
          </div>
        </div>

        {/* Detalle del link seleccionado */}
        <div style={{ overflow: 'auto', minHeight: 0 }}>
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
  )
}
