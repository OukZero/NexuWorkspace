import type { ApiAuth, ApiCollection, ApiEnv, ApiKV, ApiMethod, ApiRequest } from './types'

/** Conversión desde/hacia colecciones de Postman v2.1 (las carpetas se aplanan: «Carpeta / Petición»). */

const METHODS: ApiMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
const SCHEMA = 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'

type J = Record<string, unknown>
const obj = (v: unknown): J => (v && typeof v === 'object' ? (v as J) : {})
const arr = (v: unknown): J[] => (Array.isArray(v) ? v.map(obj) : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const rid = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
const kv = (key = '', value = '', on = true): ApiKV => ({ key, value, on })

const dec = (s: string): string => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** Los pares de Postman guardan `disabled: true` en los desactivados. */
const pairs = (v: unknown): ApiKV[] => arr(v).map((p) => kv(str(p.key), str(p.value), !p.disabled))

/** Auth de Postman: {type, bearer:[{key,value}], …} → nuestro formato. */
function auth(a: unknown): ApiAuth | null {
  const o = obj(a)
  const type = str(o.type)
  const get = (k: string): string => str(arr(o[type]).find((x) => x.key === k)?.value)
  if (type === 'bearer') return { type: 'bearer', token: get('token') }
  if (type === 'basic') return { type: 'basic', user: get('username'), pass: get('password') }
  if (type === 'apikey') return { type: 'apikey', name: get('key'), value: get('value'), in: get('in') === 'query' ? 'query' : 'header' }
  if (type === 'noauth') return { type: 'none' }
  return null
}

function toRequest(name: string, r: J, inherited: ApiAuth | null): ApiRequest {
  const u = r.url
  const raw = typeof u === 'string' ? u : str(obj(u).raw)
  // solo el primer «?» separa la consulta: un «?» dentro de un valor no debe cortar la URL
  const cut = raw.indexOf('?')
  const base = cut < 0 ? raw : raw.slice(0, cut)
  const query = cut < 0 ? '' : raw.slice(cut + 1).split('#')[0]
  const params = query
    .split('&')
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf('=')
      return i < 0 ? kv(dec(p), '') : kv(dec(p.slice(0, i)), dec(p.slice(i + 1)))
    })
  const m = str(r.method).toUpperCase() as ApiMethod
  const b = obj(r.body)
  let bodyType: ApiRequest['bodyType'] = 'none'
  let body = ''
  let form: ApiKV[] = []
  if (b.mode === 'raw') {
    body = str(b.raw)
    bodyType = obj(obj(b.options).raw).language === 'json' ? 'json' : 'text'
  } else if (b.mode === 'urlencoded' || b.mode === 'formdata') {
    bodyType = 'form' // formdata se envía como urlencoded: los archivos no se admiten por ahora
    form = pairs(b[b.mode as string]).filter((p) => p.key)
  }
  return {
    id: rid(),
    name,
    method: METHODS.includes(m) ? m : 'GET',
    url: base,
    params,
    headers: pairs(r.header),
    bodyType,
    body,
    form,
    auth: auth(r.auth) ?? inherited ?? { type: 'none' }
  }
}

function walk(items: unknown, prefix: string, inherited: ApiAuth | null, out: ApiRequest[]): void {
  for (const it of arr(items)) {
    const name = str(it.name) || 'Sin nombre'
    const full = prefix ? `${prefix} / ${name}` : name
    if (it.item) walk(it.item, full, auth(it.auth) ?? inherited, out)
    else if (it.request) out.push(toRequest(full, obj(it.request), inherited))
  }
}

/** Convierte el JSON de una colección de Postman. Devuelve también las variables de colección como entorno (si hay). */
export function importPostman(text: string): { collection: ApiCollection; env: ApiEnv | null } {
  let j: J
  try {
    j = obj(JSON.parse(text))
  } catch {
    throw new Error('El archivo no es un JSON válido.')
  }
  if (!Array.isArray(j.item)) throw new Error('No parece una colección de Postman (falta «item»).')
  const requests: ApiRequest[] = []
  walk(j.item, '', auth(j.auth), requests)
  const name = str(obj(j.info).name) || 'Colección importada'
  const vars = pairs(j.variable)
  return { collection: { id: rid(), name, requests }, env: vars.length ? { id: rid(), name: `${name} (variables)`, vars } : null }
}

function postmanAuth(a: ApiAuth): J | undefined {
  const l = (k: string, v = ''): J => ({ key: k, value: v, type: 'string' })
  if (a.type === 'bearer') return { type: 'bearer', bearer: [l('token', a.token)] }
  if (a.type === 'basic') return { type: 'basic', basic: [l('username', a.user), l('password', a.pass)] }
  if (a.type === 'apikey') return { type: 'apikey', apikey: [l('key', a.name), l('value', a.value), l('in', a.in === 'query' ? 'query' : 'header')] }
  return undefined
}

/** Genera una colección de Postman v2.1 lista para importar. */
export function exportPostman(c: ApiCollection): string {
  const item = c.requests.map((r) => {
    const query = r.params.filter((p) => p.key)
    const on = query.filter((p) => p.on)
    const raw = on.length ? `${r.url}?${on.map((p) => `${encodeURIComponent(p.key)}=${encodeURIComponent(p.value)}`).join('&')}` : r.url
    const body: J | undefined =
      r.bodyType === 'json' || r.bodyType === 'text'
        ? { mode: 'raw', raw: r.body, options: { raw: { language: r.bodyType === 'json' ? 'json' : 'text' } } }
        : r.bodyType === 'form'
          ? { mode: 'urlencoded', urlencoded: r.form.map((p) => ({ key: p.key, value: p.value, disabled: !p.on })) }
          : undefined
    return {
      name: r.name,
      request: {
        method: r.method,
        header: r.headers.map((h) => ({ key: h.key, value: h.value, disabled: !h.on })),
        url: { raw, query: query.map((p) => ({ key: p.key, value: p.value, disabled: !p.on })) },
        ...(body ? { body } : {}),
        ...(postmanAuth(r.auth) ? { auth: postmanAuth(r.auth) } : {})
      }
    }
  })
  return JSON.stringify({ info: { name: c.name, schema: SCHEMA }, item }, null, 2)
}
