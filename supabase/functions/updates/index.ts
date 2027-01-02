// Edge Function: entrega las actualizaciones de un repositorio privado solo a usuarios autorizados.
// El token de GitHub vive aquí como secreto y nunca llega a los equipos. Sin dependencias: se prueba con Node.
export interface Env {
  supabaseUrl: string
  anonKey: string
  githubToken: string
  repo: string
}

const deny = (status: number, message: string): Response => new Response(message, { status })
/** Solo lo que pide el actualizador. */
const ALLOWED = /^(latest\.yml|[\w.-]+\.(exe|blockmap))$/

export async function handle(req: Request, env: Env, fetchFn: typeof fetch = fetch): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return deny(405, 'Método no permitido.')
  const auth = req.headers.get('authorization') ?? ''
  if (!/^Bearer \S+$/.test(auth)) return deny(401, 'Inicia sesión.')
  // la consulta va con el token del usuario: Supabase lo valida y la política RLS solo le enseña su fila
  const rows = await fetchFn(`${env.supabaseUrl}/rest/v1/app_access?select=active,expires_at`, { headers: { apikey: env.anonKey, authorization: auth } })
  if (!rows.ok) return deny(401, 'Sesión no válida.')
  const [access] = (await rows.json()) as { active: boolean; expires_at: string | null }[]
  if (!access?.active || (access.expires_at && Date.parse(access.expires_at) < Date.now())) return deny(403, 'Tu cuenta no tiene acceso.')

  const name = new URL(req.url).pathname.split('/').pop() ?? ''
  if (!ALLOWED.test(name)) return deny(404, 'No existe.')
  const github = { authorization: `Bearer ${env.githubToken}`, 'user-agent': 'nexu-updates', 'x-github-api-version': '2022-11-28' }
  const release = await fetchFn(`https://api.github.com/repos/${env.repo}/releases/latest`, { headers: { ...github, accept: 'application/vnd.github+json' } })
  if (!release.ok) return deny(502, `GitHub no respondió (${release.status}).`)
  const asset = ((await release.json()) as { assets?: { name: string; url: string }[] }).assets?.find((a) => a.name === name)
  if (!asset) return deny(404, 'No está en la última versión publicada.')
  // GitHub contesta con un enlace temporal ya firmado: se entrega ese, no el token
  const file = await fetchFn(asset.url, { headers: { ...github, accept: 'application/octet-stream' }, redirect: 'manual' })
  const location = file.headers.get('location')
  if (name === 'latest.yml') {
    const body = location ? await fetchFn(location) : file
    return body.ok ? new Response(await body.text(), { headers: { 'content-type': 'text/yaml; charset=utf-8', 'cache-control': 'no-store' } }) : deny(502, 'No se pudo leer la versión.')
  }
  return location ? new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } }) : deny(502, 'GitHub no entregó el enlace de descarga.')
}

declare const Deno: { serve(h: (r: Request) => Promise<Response>): void; env: { get(k: string): string | undefined } } | undefined
if (typeof Deno !== 'undefined') {
  const env = (k: string): string => Deno!.env.get(k) ?? ''
  Deno.serve((r) => handle(r, { supabaseUrl: env('SUPABASE_URL'), anonKey: env('SUPABASE_ANON_KEY'), githubToken: env('GITHUB_TOKEN'), repo: env('GITHUB_REPO') || 'OukZero/NexuWorkspace' }))
}
