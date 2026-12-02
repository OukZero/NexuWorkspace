import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { FintocAccount, FintocLink, FintocLinkDetail, FintocMovement } from '../../../shared/types'
import { useUi } from '../ui'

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

/** RUT chileno con puntos y guion (76.039.282-0). Fintoc lo entrega sin separadores; si no parece un RUT se deja tal cual. */
export function formatRut(raw: string): string {
  const s = raw.replace(/[^0-9kK]/g, '').toUpperCase()
  if (!/^\d{7,9}[0-9K]$/.test(s)) return raw
  return `${s.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}-${s.slice(-1)}`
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
  const [dir, setDir] = useState<'all' | 'in' | 'out'>('all')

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
    return (movs ?? []).filter((m) => (dir === 'all' || (dir === 'in' ? m.amount > 0 : m.amount < 0)) && terms.every((t) => haystack(m).includes(t)))
  }, [movs, q, dir])

  const total = shown.reduce((s, m) => s + m.amount, 0)

  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <b>
          {link.institution} · {link.username || link.id}
        </b>
        <button className="btn" style={{ fontFamily: 'monospace', fontSize: 11 }} title="Copiar id" onClick={() => void navigator.clipboard.writeText(link.id).then(() => ui.toast('Id copiado'))}>
          {link.id} ⧉
        </button>
        <span className="meta">
          Refresh: {link.refreshStatus ?? '—'} · última lectura {dt(link.lastRefreshedAt)} · creado {dt(link.createdAt)}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button className="btn" disabled={busy || !hasToken} title={hasToken ? 'Pide a Fintoc releer el banco (5 min entre refrescos)' : 'Necesita el link_token'} onClick={() => void refresh()}>
            ↻ Refrescar link
          </button>
          <button className="btn" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>

      {detail && detail.events.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="meta">Eventos de atención (90 días)</span>
          {detail.events.map((e) => (
            <span key={e.id} style={{ color: '#ff6b81', fontSize: 13 }}>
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
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {detail?.accounts.map((a) => (
              <button key={a.id} className="stat" style={{ cursor: 'pointer', textAlign: 'left', outline: a.id === accountId ? '2px solid var(--accent)' : undefined }} onClick={() => { setAccountId(a.id); setMovs(null) }}>
                <span>
                  {a.name} {a.number && `· ${a.number}`}
                </span>
                <b>{money(a.available ?? a.current, a.currency)}</b>
                <span className="meta">
                  {a.type.replace('_', ' ')} · actual {money(a.current, a.currency)}
                </span>
              </button>
            ))}
            {detail && detail.accounts.length === 0 && <span className="meta">Sin cuentas en este link.</span>}
            <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void saveToken('')} title="Borra el link_token guardado">
              Quitar token
            </button>
          </div>

          {account && (
            <>
              {/* Todos los controles comparten altura y base para que queden alineados en una sola línea. */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <label className="meta" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>Desde <input type="date" style={{ height: 32 }} value={since} onChange={(e) => setSince(e.target.value)} /></label>
                <label className="meta" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>Hasta <input type="date" style={{ height: 32 }} value={until} onChange={(e) => setUntil(e.target.value)} /></label>
                <button className="btn primary" style={{ height: 32 }} disabled={busy} onClick={() => void loadMovs()}>
                  {busy ? 'Cargando…' : 'Cargar movimientos'}
                </button>
                {movs && (
                  <>
                    <input style={{ flex: 1, minWidth: 220, height: 32 }} value={q} placeholder="Buscar: descripción, contraparte, RUT, referencia, monto… (varias palabras)" onChange={(e) => setQ(e.target.value)} />
                    <select style={{ height: 32, width: 'auto' }} value={dir} onChange={(e) => setDir(e.target.value as 'all' | 'in' | 'out')}>
                      <option value="all">Todos</option>
                      <option value="in">Abonos</option>
                      <option value="out">Cargos</option>
                    </select>
                  </>
                )}
              </div>
              {movs && (
                <>
                  <span className="meta">
                    {shown.length} de {movs.length} movimientos · neto {money(total, account.currency)}
                    {truncated && ' · se alcanzó el tope de 3000: acota las fechas'}
                  </span>
                  <div style={{ overflow: 'auto', maxHeight: 360 }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead>
                        <tr style={{ textAlign: 'left', color: 'var(--muted)' }}>
                          <th>Fecha</th>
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
                          <tr key={m.id} style={{ borderTop: '1px solid var(--line)' }} title={`${m.id} · ${m.type} · ${m.status}${m.comment ? ` · ${m.comment}` : ''}`}>
                            <td style={{ whiteSpace: 'nowrap' }}>{day(m.postDate)}</td>
                            <td className="meta" style={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }} title={m.id}>{m.id.length > 12 ? `${m.id.slice(0, 12)}…` : m.id}</td>
                            <td>{m.description}</td>
                            <td>
                              {m.counterpart || '—'}
                              {m.counterpartId && <span className="meta"> {formatRut(m.counterpartId)}</span>}
                            </td>
                            <td className="meta">{m.referenceId || ''}</td>
                            <td>{m.pending ? <span className="pill">Pendiente</span> : <span className="meta">No</span>}</td>
                            <td className="meta">{m.currency}</td>
                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: m.amount < 0 ? '#ff6b81' : '#43e0a0' }}>{money(m.amount, m.currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
