import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { FintocAccount, FintocLink, FintocLinkDetail, FintocMovement } from '../../../../shared/types'
import { useUi } from '../../ui'
import { DatePicker } from '../ui/DatePicker'

const ALERT_LABEL = { credentials_changed: 'Credenciales cambiadas', refresh_failed: 'Refresh fallido', refresh_rejected: 'Refresh rechazado' } as const
const REASON: Record<string, string> = {
  retryable_error: 'error temporal, reintentable',
  support_required_error: 'requiere soporte de Fintoc',
  invalid_credentials_error: 'credenciales inválidas',
  credentials_locked_error: 'credenciales bloqueadas por el banco'
}

const dt = (ms: number | null): string => (ms ? new Date(ms).toLocaleString('es', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
const day = (ms: number): string => (ms ? new Date(ms).toLocaleDateString('es', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—')
const iso = (d: Date): string => d.toISOString().slice(0, 10)

/** Fintoc entrega importes en la unidad mínima; CLP no tiene decimales. */
export function money(n: number | null, currency: string): string {
  if (n === null) return '—'
  const dec = ['CLP', 'JPY', 'COP', 'PYG'].includes(currency) ? 0 : 2
  const v = n / 10 ** dec
  try {
    return v.toLocaleString('es', { style: 'currency', currency, minimumFractionDigits: dec, maximumFractionDigits: dec })
  } catch {
    return `${v.toLocaleString('es')} ${currency}`
  }
}

/** RUT chileno sin puntos y con guion (76039282-0). Fintoc lo entrega sin separadores; si no parece un RUT se deja tal cual. */
export function formatRut(raw: string): string {
  const s = raw.replace(/[^0-9kK]/g, '').toUpperCase()
  if (!/^\d{7,9}[0-9K]$/.test(s)) return raw
  return `${s.slice(0, -1)}-${s.slice(-1)}`
}

/** Texto de un movimiento donde buscar: descripción, contraparte, referencia, importe en crudo y formateado… */
const haystack = (m: FintocMovement): string =>
  [m.description, m.comment, m.counterpart, m.counterpartId, formatRut(m.counterpartId), m.counterpartAccount, m.referenceId, m.id, m.type, m.status, m.pending ? 'pendiente' : '', m.currency, String(Math.abs(m.amount)), money(m.amount, m.currency), day(m.postDate)]
    .join(' ')
    .toLowerCase()

export function FintocLinkPanel({ link, hasToken, onClose, onTokens, onRefreshed }: { link: FintocLink; hasToken: boolean; onClose: () => void; onTokens: (ids: string[]) => void; onRefreshed: () => void }): ReactNode {
  const ui = useUi()
  const [detail, setDetail] = useState<FintocLinkDetail | null>(null)
  const [tokenDraft, setTokenDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [accountId, setAccountId] = useState('')
  const [since, setSince] = useState(() => iso(new Date(Date.now() - 30 * 86_400_000)))
  const [until, setUntil] = useState(() => iso(new Date()))
  const [movs, setMovs] = useState<FintocMovement[] | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [q, setQ] = useState('')
  const [dir, setDir] = useState<'all' | 'in' | 'out' | 'pend'>('all')
  /** Orden por fecha: desc = más recientes primero (como lo entrega Fintoc). */
  const [asc, setAsc] = useState(false)

  const loadDetail = useCallback(async () => {
    setBusy(true)
    const d = await ui.run('fintoc:linkDetail', link.id)
    setBusy(false)
    if (!d) return
    setDetail(d)
    setAccountId((cur) => cur || d.accounts[0]?.id || '')
  }, [ui, link.id])

  useEffect(() => {
    setDetail(null)
    setMovs(null)
    setAccountId('')
    void loadDetail()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link.id, hasToken])

  const saveToken = async (t: string): Promise<void> => {
    const ids = await ui.run('fintoc:setLinkToken', link.id, t)
    if (!ids) return
    setTokenDraft('')
    onTokens(ids)
  }

  const refresh = async (): Promise<void> => {
    setBusy(true)
    const r = await ui.run('fintoc:refresh', link.id)
    setBusy(false)
    if (!r) return
    ui.toast(`Refresh pedido a Fintoc (${r.status}). Actualiza en unos minutos para ver el resultado.`)
    onRefreshed()
  }

  const loadMovs = async (): Promise<void> => {
    if (!accountId) return
    setBusy(true)
    const r = await ui.run('fintoc:movements', { linkId: link.id, accountId, since, until })
    setBusy(false)
    if (!r) return
    setMovs(r.movements)
    setTruncated(r.truncated)
  }

  const account: FintocAccount | undefined = detail?.accounts.find((a) => a.id === accountId)

  const shown = useMemo(() => {
    // Cada palabra debe aparecer (en cualquier orden), así «lider 15000» encuentra un cargo concreto.
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    const ok = (m: FintocMovement): boolean => (dir === 'all' ? true : dir === 'in' ? m.amount > 0 : dir === 'out' ? m.amount < 0 : m.pending)
    const list = (movs ?? []).filter((m) => ok(m) && terms.every((t) => haystack(m).includes(t)))
    // sort estable: a igual fecha se conserva el orden original
    return list.sort((a, b) => (asc ? a.postDate - b.postDate : b.postDate - a.postDate))
  }, [movs, q, dir, asc])

  const total = shown.reduce((s, m) => s + m.amount, 0)

  /** Analítica de lo cargado: flujo (ingresos/egresos), barras por día y saldo reconstruido hacia atrás desde el saldo actual. */
  const stats = useMemo(() => {
    if (!movs || !account) return null
    const ing = movs.filter((m) => m.amount > 0).reduce((s, m) => s + m.amount, 0)
    const egr = movs.filter((m) => m.amount < 0).reduce((s, m) => s - m.amount, 0)
    const byDay = new Map<number, number>()
    for (const m of movs) byDay.set(m.postDate, (byDay.get(m.postDate) ?? 0) + m.amount)
    const days = [...byDay.entries()].sort((a, b) => a[0] - b[0])
    // Saldo al cierre de cada día: parte del saldo actual y resta los movimientos posteriores.
    let bal = account.current ?? 0
    const series: number[] = []
    for (let i = days.length - 1; i >= 0; i--) {
      series.unshift(bal)
      bal -= days[i][1]
    }
    return { ing, egr, days: days.slice(-15), series }
  }, [movs, account])

  const chart = useMemo(() => {
    const s = stats?.series ?? []
    if (s.length < 2) return null
    const min = Math.min(...s)
    const max = Math.max(...s)
    const pts = s.map((v, i) => `${(i / (s.length - 1)) * 600} ${88 - (max === min ? 0.5 : (v - min) / (max - min)) * 76}`)
    return { line: `M${pts.join(' L')}`, area: `M${pts.join(' L')} L600 96 L0 96Z`, last: pts[pts.length - 1].split(' ') }
  }, [stats])

  const events = detail?.events ?? []
  const initials = link.institution.replace(/banco/i, '').trim().slice(0, 3).toUpperCase() || 'BK'
  const cur = account?.currency ?? 'CLP'
  const pct = stats && stats.ing + stats.egr > 0 ? Math.round((stats.ing / (stats.ing + stats.egr)) * 100) : 0
  const sign = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n), cur).replace(/[^\d.,\s]/g, '').trim()
  const maxDay = Math.max(1, ...(stats?.days.map(([, v]) => Math.abs(v)) ?? [1]))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="fx-hero">
        <div className="fx-bank">{initials}</div>
        <div style={{ minWidth: 0 }}>
          <h3>
            {link.institution} · {link.username || link.id}
            <span className={`fx-tag${link.status === 'login_required' ? ' warn' : link.status === 'inactive' ? ' gray' : ''}`}>
              {link.status === 'login_required' ? 'Vencido' : link.status === 'inactive' ? 'Inactivo' : 'Activo'}
            </span>
            {link.refreshStatus && <span className="fx-tag gray">Refresh {link.refreshStatus}</span>}
          </h3>
          <div className="fx-hero-m">
            <span>Última lectura <b style={{ color: 'var(--text)' }}>{dt(link.lastRefreshedAt)}</b></span>
            <span>Creado {dt(link.createdAt)}</span>
            <button className="btn" style={{ fontFamily: 'monospace', fontSize: 10.5, padding: '0 7px' }} title="Copiar id" onClick={() => void navigator.clipboard.writeText(link.id).then(() => ui.toast('Id copiado'))}>
              {link.id} ⧉
            </button>
          </div>
        </div>
        <div className="fx-acts">
          <button className="btn primary" disabled={busy || !hasToken} title={hasToken ? 'Pide a Fintoc releer el banco (5 min entre refrescos)' : 'Necesita el link_token'} onClick={() => void refresh()}>
            ↻ Refrescar
          </button>
          {hasToken && (
            <button className="btn" onClick={() => void saveToken('')} title="Borra el link_token guardado">
              Quitar token
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>

      {events.length > 0 && (
        <div className="fx-inline-alert" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 2 }}>
          <span>
            ⚠ <b style={{ color: '#fff' }}>{ALERT_LABEL[events[0].type]}</b> · {events.length} evento(s) en 90 días
          </span>
          {events.slice(0, 4).map((e) => (
            <span key={e.id}>
              ● {ALERT_LABEL[e.type]} · {dt(e.createdAt)}
              {e.reason ? ` · ${REASON[e.reason] ?? e.reason}` : ''}
              {e.accountId ? ` · ${e.accountId}` : ''}
            </span>
          ))}
        </div>
      )}

      {!hasToken ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 560 }}>
          <span className="meta">
            Para ver cuentas y movimientos, o refrescar, Fintoc exige el <b>link_token</b> de este link. No lo devuelve al listar links (solo al crearlo), así que pégalo aquí una vez; se guarda cifrado y no vuelve a mostrarse.
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <input style={{ flex: 1 }} type="password" autoComplete="off" value={tokenDraft} placeholder="link_…_token_…" onChange={(e) => setTokenDraft(e.target.value)} />
            <button className="btn primary" disabled={!tokenDraft.trim()} onClick={() => void saveToken(tokenDraft)}>
              Guardar token
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="fx-sec">
            <h4>Cuentas</h4>
            <i />
            <span className="meta">{detail ? `${detail.accounts.length} cuenta(s)` : 'Cargando…'}</span>
          </div>
          <div className="fx-accs">
            {detail?.accounts.map((a) => {
              const v = a.available ?? a.current
              return (
                <button key={a.id} className={`fx-acc${a.id === accountId ? ' sel' : ''}${!v ? ' zero' : ''}`} onClick={() => { setAccountId(a.id); setMovs(null) }}>
                  <div className="k">
                    <span>{a.name}</span>
                    <span style={{ fontFamily: 'monospace' }}>{a.number}</span>
                  </div>
                  <div className="amt">{money(v, a.currency)}</div>
                  <div className="sub">
                    {a.type.replace('_', ' ')} · actual {money(a.current, a.currency)}
                  </div>
                </button>
              )
            })}
            {detail && detail.accounts.length === 0 && <span className="meta">Sin cuentas en este link.</span>}
          </div>

          {account && stats && (
            <div className="fx-analytics">
              <div className="fx-card">
                <div className="ct">
                  <b>Saldo · {money(account.current, cur)}</b>
                  <span className="meta">estimado en el período cargado</span>
                </div>
                {chart ? (
                  <svg viewBox="0 0 600 96" preserveAspectRatio="none" style={{ width: '100%', height: 96, display: 'block' }}>
                    <defs>
                      <linearGradient id="fxArea" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0" stopColor="#ff6b6b" stopOpacity=".35" />
                        <stop offset="1" stopColor="#ff6b6b" stopOpacity="0" />
                      </linearGradient>
                      <linearGradient id="fxLine" x1="0" x2="1">
                        <stop offset="0" stopColor="#8c9bff" />
                        <stop offset="1" stopColor="#ff9a6b" />
                      </linearGradient>
                    </defs>
                    <path d={chart.area} fill="url(#fxArea)" />
                    <path d={chart.line} fill="none" stroke="url(#fxLine)" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
                  </svg>
                ) : (
                  <div className="meta" style={{ padding: 20 }}>Pocos días con movimientos para dibujar el saldo.</div>
                )}
              </div>
              <div className="fx-card">
                <div className="ct"><b>Flujo · período</b></div>
                <div className="fx-flows">
                  <svg viewBox="0 0 42 42" style={{ width: 84, height: 84 }}>
                    <circle cx="21" cy="21" r="15.9" fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="5" />
                    <circle cx="21" cy="21" r="15.9" fill="none" stroke="#ff6b7a" strokeWidth="5" strokeDasharray="100 0" transform="rotate(-90 21 21)" />
                    <circle cx="21" cy="21" r="15.9" fill="none" stroke="#4fd8a6" strokeWidth="5" strokeDasharray={`${pct} ${100 - pct}`} transform="rotate(-90 21 21)" />
                    <text x="21" y="22.5" textAnchor="middle" fontSize="6" fill="currentColor" fontWeight="700">{pct}%</text>
                  </svg>
                  <div className="fx-legend">
                    <div><i style={{ background: '#4fd8a6' }} /> Ingresos <b style={{ color: '#4fd8a6' }}>{sign(stats.ing)}</b></div>
                    <div><i style={{ background: '#ff6b7a' }} /> Egresos <b style={{ color: '#ff6b7a' }}>{sign(-stats.egr)}</b></div>
                    <div><i style={{ background: '#8c9bff' }} /> Neto <b>{sign(stats.ing - stats.egr)}</b></div>
                  </div>
                </div>
                <div className="fx-bars">
                  {stats.days.map(([d, v]) => (
                    <span key={d} className={v < 0 ? 'r' : ''} title={`${day(d)} · ${money(v, cur)}`} style={{ height: `${Math.max(6, (Math.abs(v) / maxDay) * 100)}%` }} />
                  ))}
                </div>
              </div>
            </div>
          )}

          {account && (
            <div className="fx-mov">
              {/* Todos los controles comparten altura y base para que queden alineados en una sola línea. */}
              <div className="fx-mov-bar">
                {movs && (
                  <div className="fx-seg">
                    {(
                      [
                        ['all', 'Todos'],
                        ['in', 'Ingresos'],
                        ['out', 'Egresos'],
                        ['pend', 'Pendientes']
                      ] as const
                    ).map(([k, label]) => (
                      <button key={k} className={dir === k ? 'on' : ''} onClick={() => setDir(k)}>
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <DatePicker value={since} ariaLabel="Desde" onChange={setSince} />
                <DatePicker value={until} ariaLabel="Hasta" onChange={setUntil} />
                {movs && <input style={{ flex: 1, minWidth: 200, height: 38 }} value={q} placeholder="Descripción, contraparte, RUT, referencia, monto…" onChange={(e) => setQ(e.target.value)} />}
                <button className="btn primary" style={{ height: 38, marginLeft: movs ? 0 : undefined }} disabled={busy} onClick={() => void loadMovs()}>
                  {busy ? 'Cargando…' : movs ? 'Cargar' : 'Cargar movimientos'}
                </button>
              </div>
              {movs && (
                <>
                  <div className="fx-sum">
                    <span><b>{shown.length}</b> de {movs.length} movimientos</span>
                    <span>Neto visible <b style={{ color: total < 0 ? '#ff6b7a' : '#4fd8a6' }}>{money(total, account.currency)}</b></span>
                    {truncated && <span style={{ color: '#f5b04c' }}>se alcanzó el tope de 3000: acota las fechas</span>}
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ textAlign: 'left' }}>
                          <th style={{ cursor: 'pointer', userSelect: 'none', whiteSpace: 'nowrap' }} title="Cambiar el orden por fecha" onClick={() => setAsc(!asc)}>
                            Fecha {asc ? '▲' : '▼'}
                          </th>
                          <th>ID</th>
                          <th>Descripción</th>
                          <th>Contraparte</th>
                          <th>Ref.</th>
                          <th>Pend.</th>
                          <th>Mon.</th>
                          <th style={{ textAlign: 'right' }}>Monto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((m) => (
                          <tr key={m.id} style={{ borderTop: '1px solid var(--ln)' }} title={`${m.id} · ${m.type} · ${m.status}${m.comment ? ` · ${m.comment}` : ''}`}>
                            <td className="fx-dim" style={{ whiteSpace: 'nowrap' }}>{day(m.postDate)}</td>
                            <td className="fx-dim" style={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                              {m.id}{' '}
                              <button className="btn" style={{ padding: '0 6px', fontSize: 11 }} title="Copiar id" onClick={() => void navigator.clipboard.writeText(m.id).then(() => ui.toast('Id copiado'))}>
                                ⧉
                              </button>
                            </td>
                            <td>
                              <span className={`fx-dir ${m.amount < 0 ? 'out' : 'in'}`}>{m.amount < 0 ? '↑' : '↓'}</span>
                              {m.description}
                            </td>
                            <td>
                              {m.counterpart ? (
                                <div className="fx-cp">
                                  <span className="fx-av" style={{ ['--h' as string]: [...m.counterpart].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 3) }}>
                                    {m.counterpart.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
                                  </span>
                                  <div>
                                    {m.counterpart}
                                    {m.counterpartId && <small>{formatRut(m.counterpartId)}</small>}
                                  </div>
                                </div>
                              ) : (
                                <span className="fx-dim">—</span>
                              )}
                            </td>
                            <td className="fx-dim">{m.referenceId || ''}</td>
                            <td>{m.pending ? <span className="pill">Pendiente</span> : <span className="fx-dim">No</span>}</td>
                            <td className="fx-dim">{m.currency}</td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: m.amount < 0 ? '#ff6b7a' : '#4fd8a6' }}>{money(m.amount, m.currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {shown.length === 0 && <div className="meta" style={{ padding: 20, textAlign: 'center' }}>Sin movimientos para este filtro.</div>}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
