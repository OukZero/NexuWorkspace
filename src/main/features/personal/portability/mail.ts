// Envío OPCIONAL del paquete con Microsoft Graph (Hito 6). Solo permiso `Mail.Send`; OAuth con PKCE (sin contraseñas ni secreto de
// cliente) y el refresh token cifrado por el sistema. Sin Electron aquí: lo que depende de la app se inyecta, y las pruebas usan falsos.
import { createHash, randomBytes } from 'node:crypto'
import http from 'node:http'
import type { KxMailStatus } from '../../../../shared/types'

/** Límite del adjunto en una sola petición de Graph; uno mayor exigiría más permisos (borradores), así que no se admite. */
export const MAX_ATTACHMENT = 3 * 1024 * 1024
export const MAIL_SCOPES = 'offline_access Mail.Send User.Read'

export interface MailTokens { refresh: string; clientId: string; tenant: string; account: string }
export interface MailDeps {
  fetch: typeof fetch
  clientId: () => string
  tenant: () => string
  load: () => Promise<MailTokens | null>
  save: (t: MailTokens) => Promise<void>
  clear: () => void
  openExternal: (url: string) => void
  /** Puerto y URI de redirección ya registrados para Outlook. */
  port: number
  redirect: string
}

export const validRecipient = (v: string): boolean => v.length <= 254 && /^[^\s@,;<>"()]+@[^\s@,;<>"()]+\.[^\s@,;<>"()]{2,}$/.test(v)

export function createGraphMail(d: MailDeps) {
  let tokens: MailTokens | null | undefined
  let server: http.Server | null = null
  let lastError = ''
  const current = async (): Promise<MailTokens | null> => {
    if (tokens === undefined) tokens = await d.load().catch(() => null)
    return tokens && tokens.clientId === d.clientId() && tokens.tenant === d.tenant() ? tokens : null
  }
  const status = async (): Promise<KxMailStatus> => {
    const t = await current()
    return { provider: 'microsoft', configured: !!d.clientId(), connected: !!t, account: t?.account ?? '', maxBytes: MAX_ATTACHMENT, error: lastError }
  }
  async function token(body: Record<string, string>, tenant: string): Promise<{ access: string; refresh?: string }> {
    const res = await d.fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body)
    })
    const j = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; error_description?: string } | null
    if (!res.ok || !j?.access_token) throw new Error((j?.error_description || `Microsoft respondió ${res.status}`).split('\r\n')[0])
    return { access: j.access_token, refresh: j.refresh_token }
  }

  return {
    status,
    async disconnect(): Promise<KxMailStatus> {
      server?.close()
      tokens = null
      lastError = ''
      d.clear()
      return status()
    },
    async connect(): Promise<KxMailStatus> {
      const clientId = d.clientId()
      const tenant = d.tenant()
      if (!clientId) throw new Error('Configura primero el identificador de aplicación de Outlook en Ajustes.')
      server?.close()
      lastError = ''
      const verifier = randomBytes(48).toString('base64url')
      const state = randomBytes(16).toString('hex')
      const code = await new Promise<string>((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          const u = new URL(req.url ?? '/', d.redirect)
          if (u.pathname !== new URL(d.redirect).pathname) return void res.writeHead(404).end()
          const ok = !u.searchParams.get('error') && u.searchParams.get('state') === state && !!u.searchParams.get('code')
          res.writeHead(ok ? 200 : 400, { 'content-type': 'text/html; charset=utf-8' })
          res.end(`<meta charset="utf-8"><body style="font:16px system-ui;padding:3em">${ok ? 'Correo conectado. Ya puedes cerrar esta pestaña.' : 'No se pudo conectar. Vuelve a intentarlo desde la app.'}</body>`)
          done(ok ? null : new Error('No se completó la autorización.'), u.searchParams.get('code') ?? '')
        })
        const timeout = setTimeout(() => done(new Error('Tiempo agotado esperando la autorización en el navegador.')), 3 * 60_000)
        const done = (e: Error | null, c = ''): void => {
          clearTimeout(timeout)
          srv.close()
          if (server === srv) server = null
          if (e) reject(e)
          else resolve(c)
        }
        server = srv
        srv.on('error', (e: NodeJS.ErrnoException) => done(new Error(e.code === 'EADDRINUSE' ? `El puerto ${d.port} está ocupado.` : e.message)))
        srv.listen(d.port, '127.0.0.1', () => {
          const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: d.redirect, response_mode: 'query', scope: MAIL_SCOPES, state, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'), prompt: 'select_account' })
          d.openExternal(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/authorize?${q}`)
        })
      })
      const r = await token({ grant_type: 'authorization_code', code, redirect_uri: d.redirect, client_id: clientId, code_verifier: verifier }, tenant)
      if (!r.refresh) throw new Error('Microsoft no devolvió un permiso renovable.')
      const me = (await d.fetch('https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName', { headers: { authorization: `Bearer ${r.access}` } }).then((x) => x.json()).catch(() => ({}))) as { mail?: string; userPrincipalName?: string }
      tokens = { refresh: r.refresh, clientId, tenant, account: me.mail || me.userPrincipalName || 'cuenta conectada' }
      await d.save(tokens)
      return status()
    },
    /** Envía. La autorización explícita del usuario la exige quien llama, antes. */
    async send(m: { to: string; subject: string; body: string; fileName: string; data: Buffer }): Promise<void> {
      if (!validRecipient(m.to)) throw new Error('La dirección del destinatario no es válida.')
      if (m.data.length > MAX_ATTACHMENT) throw new Error('El paquete supera los 3 MB que admite el envío: guárdalo como archivo y compártelo por otro medio.')
      const t = await current()
      if (!t) throw new Error('El correo no está conectado: puedes guardar el paquete como archivo.')
      try {
        const r = await token({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: t.clientId, scope: MAIL_SCOPES }, t.tenant)
        if (r.refresh) {
          tokens = { ...t, refresh: r.refresh }
          await d.save(tokens)
        }
        const res = await d.fetch('https://graph.microsoft.com/v1.0/me/sendMail', {
          method: 'POST',
          headers: { authorization: `Bearer ${r.access}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            message: {
              subject: m.subject,
              body: { contentType: 'Text', content: m.body },
              toRecipients: [{ emailAddress: { address: m.to } }],
              attachments: [{ '@odata.type': '#microsoft.graph.fileAttachment', name: m.fileName, contentBytes: m.data.toString('base64') }]
            },
            saveToSentItems: true // el envío queda visible para el usuario en su buzón
          })
        })
        if (!res.ok) throw new Error(`El proveedor rechazó el envío (${res.status}).`)
        lastError = ''
      } catch (e) {
        lastError = (e as Error).message
        throw e
      }
    }
  }
}
export type GraphMail = ReturnType<typeof createGraphMail>
