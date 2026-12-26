import { app, safeStorage } from 'electron'
import fs from 'fs'
import path from 'path'
import type {
  FintocAccount,
  FintocAlert,
  FintocLink,
  FintocLinkDetail,
  FintocLinks,
  FintocMovement,
  FintocMovements,
  FintocMovementsQuery,
  FintocRefreshResult,
  FintocStatus
} from '../../../shared/types'

// La secret key y los link_token viven solo en main, cifrados con safeStorage; el renderer nunca los recibe de vuelta.
const file = (): string => path.join(app.getPath('userData'), 'fintoc.bin')
const tokensFile = (): string => path.join(app.getPath('userData'), 'fintoc-tokens.bin')
const API = 'https://api.fintoc.com'
const TTL = 60_000
const PER_PAGE = 300
const MAX_PAGES = 20 // tope de seguridad: 6000 links
const MAX_MOV_PAGES = 10 // 3000 movimientos por consulta
const MAX_EVENT_PAGES = 20 // tope de seguridad por tipo de evento: 6000 eventos

/** Escribe a un temporal y lo renombra: si se corta la app a mitad, el archivo cifrado anterior queda intacto. */
function writeAtomic(target: string, data: Buffer | string): void {
  const tmp = `${target}.tmp`
  fs.writeFileSync(tmp, data)
  fs.renameSync(tmp, target)
}

let key: string | null = null
let tokens: Record<string, string> | null = null
let cache: { at: number; data: FintocLinks } | null = null

function load(): string | null {
  if (key !== null) return key
  try {
    if (!safeStorage.isEncryptionAvailable() || !fs.existsSync(file())) return null
    key = safeStorage.decryptString(fs.readFileSync(file())).trim() || null
  } catch {
    key = null
  }
  return key
}

function loadTokens(): Record<string, string> {
  if (tokens) return tokens
  try {
    tokens =
      safeStorage.isEncryptionAvailable() && fs.existsSync(tokensFile())
        ? (JSON.parse(safeStorage.decryptString(fs.readFileSync(tokensFile()))) as Record<string, string>)
        : {}
  } catch {
    tokens = {}
  }
  return tokens
}

export function getStatus(): FintocStatus {
  const k = load()
  return { configured: !!k, mode: k ? (k.startsWith('sk_live') ? 'live' : k.startsWith('sk_test') ? 'test' : 'desconocido') : undefined }
}

export function saveKey(raw: string): FintocStatus {
  const k = raw.trim()
  cache = null
  if (!k) {
    key = null
    tokens = {}
    fs.rmSync(file(), { force: true })
    fs.rmSync(tokensFile(), { force: true }) // los link_token pertenecen a la organización de esa key
    return getStatus()
  }
  if (!/^sk_(live|test)_/.test(k)) throw new Error('Debe ser una secret key de Fintoc (empieza por sk_live_ o sk_test_).')
  if (!safeStorage.isEncryptionAvailable()) throw new Error('El cifrado del sistema no está disponible: no se puede guardar la key.')
  writeAtomic(file(), safeStorage.encryptString(k))
  key = k
  return getStatus()
}

/** Guarda o borra (token vacío) el link_token de un link. Devuelve los ids con token. */
export function setLinkToken(linkId: string, raw: string): string[] {
  const t = raw.trim()
  const map = { ...loadTokens() }
  if (!t) delete map[linkId]
  else {
    if (!/^link_/.test(t)) throw new Error('El link_token de Fintoc empieza por link_.')
    if (!safeStorage.isEncryptionAvailable()) throw new Error('El cifrado del sistema no está disponible: no se puede guardar el token.')
    map[linkId] = t
  }
  if (Object.keys(map).length) writeAtomic(tokensFile(), safeStorage.encryptString(JSON.stringify(map)))
  else fs.rmSync(tokensFile(), { force: true })
  tokens = map
  return Object.keys(map)
}

// Nombre de cada sociedad por RUT. No es secreto (el RUT sí viene en el link), va en claro.
const holdersFile = (): string => path.join(app.getPath('userData'), 'fintoc-holders.json')
let holders: Record<string, string> | null = null

function loadHolders(): Record<string, string> {
  if (holders) return holders
  try {
    holders = fs.existsSync(holdersFile()) ? (JSON.parse(fs.readFileSync(holdersFile(), 'utf8')) as Record<string, string>) : {}
  } catch {
    holders = {}
  }
  return holders
}

function saveHolders(map: Record<string, string>): void {
  holders = map
  if (Object.keys(map).length) writeAtomic(holdersFile(), JSON.stringify(map))
  else fs.rmSync(holdersFile(), { force: true })
}

/** Pone o borra (nombre vacío) el nombre de la sociedad de un RUT. */
export function setHolderName(rut: string, name: string): Record<string, string> {
  const map = { ...loadHolders() }
  const n = name.trim().slice(0, 120)
  if (!rut) throw new Error('Falta el RUT.')
  if (n) map[rut] = n
  else delete map[rut]
  saveHolders(map)
  return map
}

function tokenFor(linkId: string): string {
  const t = loadTokens()[linkId]
  if (!t) throw new Error('Falta el link_token de este link. Fintoc solo lo entrega al crear el link, así que pégalo en el detalle del link.')
  return t
}

/** GET/POST autenticado contra la API. Devuelve el JSON y la cabecera Link (para paginar). */
async function call<T>(method: 'GET' | 'POST', url: string): Promise<{ json: T; next: boolean }> {
  const k = load()
  if (!k) throw new Error('Configura primero la secret key de Fintoc.')
  const res = await fetch(`${API}${url}`, { method, headers: { Authorization: k, Accept: 'application/json' } })
  if (!res.ok) {
    let code = ''
    try {
      const body = (await res.json()) as { error?: { code?: string; message?: string } }
      code = body.error?.code ?? ''
    } catch {
      /* sin cuerpo JSON */
    }
    if (code === 'on_demand_policy_required') throw new Error('Tu organización no tiene habilitado el refresh bajo demanda en Fintoc.')
    if (code === 'invalid_link_token') throw new Error('Fintoc no reconoce ese link_token (¿es de otro modo live/test o está mal copiado?).')
    if (res.status === 401 || res.status === 403) throw new Error(`Fintoc rechazó la petición (${res.status}${code ? ` · ${code}` : ''}). Revisa la key y los permisos.`)
    if (res.status === 429) throw new Error('Fintoc limita la frecuencia: espera unos minutos (5 min entre refrescos del mismo link).')
    throw new Error(`Fintoc respondió ${res.status}${code ? ` · ${code}` : ''}.`)
  }
  return { json: (await res.json()) as T, next: /rel="next"/.test(res.headers.get('link') ?? '') }
}

interface RawLink {
  id: string
  status?: string
  active?: boolean
  mode?: string
  username?: string
  holder_id?: string
  holder_type?: string
  institution?: { id?: string; name?: string; country?: string }
  created_at?: string
  last_time_refreshed?: string | null
  refresh_status?: string | null
}

const toLink = (r: RawLink): FintocLink => ({
  id: r.id,
  status: r.status === 'login_required' ? 'login_required' : r.status === 'inactive' || r.active === false ? 'inactive' : 'active',
  mode: r.mode === 'test' ? 'test' : 'live',
  institution: r.institution?.name ?? r.institution?.id ?? '—',
  country: r.institution?.country ?? '',
  username: r.username ?? '',
  holderType: r.holder_type ?? '',
  holderId: r.holder_id ?? '',
  createdAt: r.created_at ? Date.parse(r.created_at) : 0,
  lastRefreshedAt: r.last_time_refreshed ? Date.parse(r.last_time_refreshed) : null,
  refreshStatus: r.refresh_status ?? null
})

/** Todos los links de la organización (paginado por offset). `force` salta la caché de 1 min. */
export async function listLinks(force = false): Promise<FintocLinks> {
  const extras = (): Pick<FintocLinks, 'tokenIds' | 'holderNames'> => ({ tokenIds: Object.keys(loadTokens()), holderNames: loadHolders() })
  if (!force && cache && Date.now() - cache.at < TTL) return { ...cache.data, ...extras() }
  const links: FintocLink[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { json: batch } = await call<RawLink[]>('GET', `/v1/links?per_page=${PER_PAGE}&page=${page}`)
    links.push(...batch.map(toLink))
    if (batch.length < PER_PAGE) break
  }
  const data: FintocLinks = { links, fetchedAt: Date.now(), tokenIds: [], holderNames: {} }
  cache = { at: data.fetchedAt, data }
  return { ...data, ...extras() }
}

// ── Alertas (eventos) ────────────────────────────────────────────────────────

interface RawEvent {
  id: string
  type: string
  created_at: string
  data?: Record<string, unknown>
}

const ALERT_TYPES: Array<[string, FintocAlert['type']]> = [
  ['link.credentials_changed', 'credentials_changed'],
  ['account.refresh_intent.failed', 'refresh_failed'],
  ['account.refresh_intent.rejected', 'refresh_rejected']
]

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null)

function toAlert(e: RawEvent, type: FintocAlert['type']): FintocAlert {
  const d = e.data ?? {}
  // El payload es el objeto del evento: un link (credentials_changed) o un refresh intent (refreshed_object_id = cuenta).
  const isLink = d.object === 'link'
  const refreshed = str(d.refreshed_object_id)
  return {
    id: e.id,
    type,
    createdAt: Date.parse(e.created_at) || 0,
    linkId: isLink ? str(d.id) : str(d.link_id) ?? str(obj(d.link)?.id),
    accountId: !isLink && str(d.refreshed_object) === 'account' ? refreshed : str(d.account_id),
    reason: str(d.public_error)
  }
}

/** Eventos de credenciales cambiadas y refresh fallidos/rechazados de los últimos `days` días, más recientes primero. */
export async function listAlerts(days = 30, resourceId?: string): Promise<FintocAlert[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10)
  const rid = resourceId ? `&resource_id=${encodeURIComponent(resourceId)}` : ''
  const out: FintocAlert[] = []
  for (const [type, kind] of ALERT_TYPES) {
    // Paginación por cursor: sin seguir las páginas, con más de un límite de eventos se perdían alertas en silencio.
    let after = ''
    for (let page = 1; page <= MAX_EVENT_PAGES; page++) {
      const cursor = after ? `&starting_after=${encodeURIComponent(after)}` : ''
      const { json, next } = await call<RawEvent[]>('GET', `/v2/events?type=${type}&since=${since}&limit=${PER_PAGE}${rid}${cursor}`)
      if (!Array.isArray(json) || json.length === 0) break
      out.push(...json.map((e) => toAlert(e, kind)))
      // Sigue si la cabecera Link marca next, o si la página vino llena (por si falta la cabecera).
      if (!next && json.length < PER_PAGE) break
      after = json[json.length - 1].id
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

// ── Detalle, refresh y movimientos (requieren link_token) ────────────────────

interface RawAccount {
  id: string
  name?: string
  official_name?: string
  number?: string
  type?: string
  currency?: string
  holder_name?: string
  holder_id?: string
  balance?: { available?: number; current?: number }
  refreshed_at?: string | null
  refresh_status?: string | null
  removed_from_link?: boolean
}

const toAccount = (a: RawAccount): FintocAccount => ({
  id: a.id,
  name: a.name ?? a.official_name ?? a.id,
  number: a.number ?? '',
  type: a.type ?? '',
  currency: a.currency ?? '',
  holderName: a.holder_name ?? '',
  available: a.balance?.available ?? null,
  current: a.balance?.current ?? null,
  refreshedAt: a.refreshed_at ? Date.parse(a.refreshed_at) : null,
  refreshStatus: a.refresh_status ?? null
})

export async function linkDetail(linkId: string): Promise<FintocLinkDetail> {
  const hasToken = !!loadTokens()[linkId]
  const events = await listAlerts(90, linkId).catch(() => [] as FintocAlert[])
  let accounts: FintocAccount[] = []
  if (hasToken) {
    const { json } = await call<{ accounts?: RawAccount[] | null }>('GET', `/v1/links/${encodeURIComponent(tokenFor(linkId))}`)
    const raw = (json.accounts ?? []).filter((a) => !a.removed_from_link)
    accounts = raw.map(toAccount)
    // Aprende el nombre de la sociedad si aún no tiene (no pisa uno puesto a mano).
    const known = loadHolders()
    const learned = raw.filter((a) => a.holder_id && a.holder_name && !known[a.holder_id])
    if (learned.length) saveHolders({ ...known, ...Object.fromEntries(learned.map((a) => [a.holder_id!, a.holder_name!])) })
  }
  return { linkId, hasToken, accounts, events }
}

/**
 * Rellena en lote los nombres de sociedad que faltan, leyendo las cuentas de cada link que tiene token.
 * Solo lectura: no refresca nada. Devuelve cuántos nombres aprendió y los RUT que siguen sin nombre.
 */
export async function syncHolderNames(): Promise<{ learned: number; pending: string[] }> {
  const { links } = await listLinks()
  const tokens = loadTokens()
  const known = { ...loadHolders() }
  let learned = 0
  for (const l of links) {
    if (!tokens[l.id] || known[l.holderId]) continue
    // Un link con token caducado o error no detiene el lote: se queda sin nombre y aparece en `pending`.
    const { json } = await call<{ accounts?: RawAccount[] | null }>('GET', `/v1/links/${encodeURIComponent(tokens[l.id])}`).catch(() => ({
      json: { accounts: null },
      next: false
    }))
    const match = (json.accounts ?? []).find((a) => a.holder_id === l.holderId && a.holder_name)
    if (match?.holder_name) {
      known[l.holderId] = match.holder_name
      learned++
    }
  }
  if (learned) saveHolders(known)
  const pending = [...new Set(links.map((l) => l.holderId))].filter((rut) => rut && !known[rut])
  return { learned, pending }
}

/** Pide a Fintoc una nueva lectura del banco (refresh intent «only_last»). */
export async function refreshLink(linkId: string): Promise<FintocRefreshResult> {
  const t = encodeURIComponent(tokenFor(linkId))
  const { json } = await call<{ id: string; status: string }>('POST', `/v1/refresh_intents?link_token=${t}&refresh_type=only_last`)
  cache = null
  return { id: json.id, status: json.status }
}

interface RawMovement {
  id: string
  amount: number
  currency?: string
  post_date?: string
  transaction_date?: string | null
  description?: string
  comment?: string | null
  reference_id?: string | null
  type?: string
  status?: string
  pending?: boolean
  recipient_account?: RawCounterpart | null
  sender_account?: RawCounterpart | null
}
interface RawCounterpart {
  holder_id?: string
  holder_name?: string
  number?: string
  institution?: { name?: string } | null
}

function toMovement(m: RawMovement): FintocMovement {
  // Un cargo (importe negativo) se paga al destinatario; un abono viene del remitente.
  const c = (m.amount < 0 ? m.recipient_account : m.sender_account) ?? m.recipient_account ?? m.sender_account ?? null
  return {
    id: m.id,
    amount: m.amount,
    currency: m.currency ?? '',
    postDate: m.post_date ? Date.parse(m.post_date) : 0,
    transactionDate: m.transaction_date ? Date.parse(m.transaction_date) : null,
    description: m.description ?? '',
    comment: m.comment ?? '',
    referenceId: m.reference_id ?? '',
    type: m.type ?? '',
    status: m.status ?? (m.pending ? 'pending' : 'confirmed'),
    pending: !!m.pending,
    counterpart: [c?.holder_name, c?.institution?.name].filter(Boolean).join(' · '),
    counterpartId: c?.holder_id ?? '',
    counterpartAccount: c?.number ?? ''
  }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Movimientos de una cuenta en un rango de fechas (se descargan todas las páginas hasta el tope; el filtro fino se hace en la vista). */
export async function listMovements(q: FintocMovementsQuery): Promise<FintocMovements> {
  if (!DAY.test(q.since) || !DAY.test(q.until)) throw new Error('Fechas inválidas.')
  const t = encodeURIComponent(tokenFor(q.linkId))
  const movements: FintocMovement[] = []
  let truncated = false
  for (let page = 1; page <= MAX_MOV_PAGES; page++) {
    const { json: batch, next } = await call<RawMovement[]>(
      'GET',
      `/v1/accounts/${encodeURIComponent(q.accountId)}/movements?link_token=${t}&since=${q.since}&until=${q.until}&per_page=${PER_PAGE}&page=${page}&confirmed_only=false`
    )
    movements.push(...batch.map(toMovement))
    if (batch.length < PER_PAGE || !next) break
    if (page === MAX_MOV_PAGES) truncated = true
  }
  return { movements: movements.sort((a, b) => b.postDate - a.postDate), truncated }
}
