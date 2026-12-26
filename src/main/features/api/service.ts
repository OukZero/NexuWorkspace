import fs from 'fs'
import path from 'path'
import type { ApiKV, ApiRequest, ApiResponse, ApiStore } from '../../../shared/types'
import { dataPath } from '../../db'

/**
 * Cliente HTTP integrado. La petición sale desde el proceso principal (sin CORS) y el estado
 * (colecciones, entornos, historial) se guarda en un JSON junto a la base de datos.
 */

const MAX_BODY = 5 * 1024 * 1024 // más allá se corta la respuesta para no bloquear la interfaz
const TIMEOUT_MS = 30_000
const MAX_HISTORY = 50

const file = (): string => path.join(path.dirname(dataPath()), 'apiclient.json')
const empty = (): ApiStore => ({ collections: [], envs: [], activeEnv: null, history: [] })

export function loadStore(): ApiStore {
  let raw: string
  try {
    raw = fs.readFileSync(file(), 'utf8')
  } catch {
    return empty() // primera vez: aún no hay archivo
  }
  try {
    // se valida la forma: un campo nulo o mal tipado no debe romper la pantalla al renderizar
    const p = JSON.parse(raw) as Partial<ApiStore>
    const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
    return {
      collections: list<ApiStore['collections'][number]>(p.collections).filter((c) => c && Array.isArray(c.requests)),
      envs: list<ApiStore['envs'][number]>(p.envs).filter((e) => e && Array.isArray(e.vars)),
      activeEnv: typeof p.activeEnv === 'string' ? p.activeEnv : null,
      history: list<ApiStore['history'][number]>(p.history).filter((h) => h && h.req),
      tabs: list<ApiRequest>(p.tabs).filter((t) => t && typeof t.id === 'string'),
      activeTab: typeof p.activeTab === 'string' ? p.activeTab : undefined
    }
  } catch {
    // no se sobrescribe un archivo ilegible: se aparta para poder recuperarlo a mano
    try {
      fs.renameSync(file(), file() + '.corrupt-' + Date.now())
    } catch {
      /* si no se puede renombrar, el siguiente guardado lo reemplazará */
    }
    return empty()
  }
}

export function saveStore(s: ApiStore): void {
  const out: ApiStore = { ...s, history: s.history.slice(0, MAX_HISTORY) }
  const tmp = `${file()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2), 'utf8')
  fs.renameSync(tmp, file()) // escritura atómica: un corte no deja el archivo a medias
}

// solo variables propias: «{{constructor}}» no debe resolver propiedades heredadas de Object
const fill = (s: string, vars: Record<string, string>): string => s.replace(/\{\{\s*([^}\s]+)\s*\}\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m))
const active = (l: ApiKV[]): ApiKV[] => l.filter((x) => x.on && x.key.trim())

export async function sendRequest(req: ApiRequest, vars: Record<string, string>): Promise<ApiResponse> {
  const t0 = Date.now()
  const fail = (error: string): ApiResponse => ({ status: 0, statusText: '', ms: Date.now() - t0, size: 0, headers: [], body: '', truncated: false, error })
  try {
    let url: URL
    try {
      url = new URL(fill(req.url.trim(), vars))
    } catch {
      return fail('La dirección no es válida. Incluye http:// o https:// y revisa las variables {{…}}.')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return fail('Solo se admiten direcciones http y https.')
    for (const p of active(req.params)) url.searchParams.append(fill(p.key, vars), fill(p.value, vars))

    const headers = new Headers()
    for (const h of active(req.headers)) headers.set(fill(h.key, vars), fill(h.value, vars))
    const a = req.auth
    if (a.type === 'bearer' && a.token) headers.set('Authorization', `Bearer ${fill(a.token, vars)}`)
    else if (a.type === 'basic') headers.set('Authorization', `Basic ${Buffer.from(`${fill(a.user ?? '', vars)}:${fill(a.pass ?? '', vars)}`).toString('base64')}`)
    else if (a.type === 'apikey' && a.name) {
      if (a.in === 'query') url.searchParams.set(fill(a.name, vars), fill(a.value ?? '', vars))
      else headers.set(fill(a.name, vars), fill(a.value ?? '', vars))
    }

    let body: string | undefined
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.bodyType === 'json' || req.bodyType === 'text') {
        body = fill(req.body, vars)
        if (req.bodyType === 'json' && !headers.has('content-type')) headers.set('Content-Type', 'application/json')
      } else if (req.bodyType === 'form') {
        const f = new URLSearchParams()
        for (const p of active(req.form)) f.append(fill(p.key, vars), fill(p.value, vars))
        body = f.toString()
        if (!headers.has('content-type')) headers.set('Content-Type', 'application/x-www-form-urlencoded')
      }
    }

    const res = await fetch(url, { method: req.method, headers, body, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) })
    const chunks: Uint8Array[] = []
    let size = 0
    let truncated = false
    const reader = res.body?.getReader()
    while (reader) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_BODY) {
        truncated = true
        void reader.cancel()
        break
      }
      chunks.push(value)
    }
    return {
      status: res.status,
      statusText: res.statusText,
      ms: Date.now() - t0,
      size,
      headers: [...res.headers.entries()],
      body: Buffer.concat(chunks).toString('utf8'),
      truncated
    }
  } catch (e) {
    const err = e as Error
    if (err.name === 'TimeoutError') return fail(`Sin respuesta tras ${TIMEOUT_MS / 1000} s.`)
    const cause = (err as { cause?: { code?: string; message?: string } }).cause
    return fail(cause?.code ? `${err.message} (${cause.code})` : err.message)
  }
}
