// Acceso con Supabase: sesión por HTTPS (sin SDK) y lista de autorizados en `app_access` (ver supabase/access.sql).
// Sin electron: se prueba con Node.
export interface SupabaseConfig {
  url: string
  key: string
}

export interface SupabaseSession {
  accessToken: string
  refreshToken: string
  email: string
  expiresIn: number
}

/** `rejected` = el servidor dijo que no; si es false fue la red o el servicio y se puede seguir sin conexión. */
export class AccessError extends Error {
  rejected: boolean
  revoked: boolean
  constructor(message: string, rejected: boolean, revoked = false) {
    super(message)
    this.rejected = rejected
    this.revoked = revoked
  }
}

export const NO_ACCESS = 'Tu cuenta no tiene acceso a Nexu. Pídeselo al administrador.'

export function supabaseAuth(cfg: SupabaseConfig, fetchFn: typeof fetch = fetch) {
  async function call<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
    let res: Response
    try {
      res = await fetchFn(`${cfg.url}${path}`, {
        method: init.method ?? (init.body ? 'POST' : 'GET'),
        headers: { apikey: cfg.key, 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(15_000)
      })
    } catch {
      throw new AccessError('Sin conexión con el servicio de acceso. Revisa tu internet.', false)
    }
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (res.ok) return json as T
    const raw = String(json?.error_description ?? json?.msg ?? json?.message ?? json?.error_code ?? '')
    const message = /invalid login/i.test(raw) ? 'Correo o contraseña incorrectos.'
      : /not confirmed/i.test(raw) ? 'Falta confirmar tu correo: abre el enlace que te enviamos.'
        : /expired|otp/i.test(raw) ? 'El código no es válido o caducó. Pide uno nuevo.'
          : res.status === 429 ? 'Demasiados intentos. Espera unos minutos.'
            : raw || `Error del servicio de acceso (${res.status}).`
    // 429 y 5xx son fallos pasajeros, no un «no»
    throw new AccessError(message, res.status >= 400 && res.status < 500 && res.status !== 429)
  }

  type Token = { access_token: string; refresh_token: string; expires_in: number; user?: { email?: string } }
  const session = (t: Token, email: string): SupabaseSession => ({ accessToken: t.access_token, refreshToken: t.refresh_token, expiresIn: t.expires_in, email: t.user?.email ?? email })

  return {
    signIn: async (email: string, password: string): Promise<SupabaseSession> => session(await call<Token>('/auth/v1/token?grant_type=password', { body: { email, password } }), email),
    /** Supabase cambia el refresh token en cada uso: hay que guardar el nuevo. */
    refresh: async (refreshToken: string, email: string): Promise<SupabaseSession> => session(await call<Token>('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: refreshToken } }), email),
    /** Lanza si la cuenta no está autorizada. */
    async requireAccess(accessToken: string): Promise<void> {
      const rows = await call<{ active: boolean; expires_at: string | null }[]>('/rest/v1/app_access?select=active,expires_at', { token: accessToken })
      const a = Array.isArray(rows) ? rows[0] : undefined
      if (!a?.active || (a.expires_at && Date.parse(a.expires_at) < Date.now())) throw new AccessError(NO_ACCESS, true, true)
    },
    signOut: (accessToken: string): Promise<unknown> => call('/auth/v1/logout?scope=local', { method: 'POST', token: accessToken }),
    recover: (email: string): Promise<unknown> => call('/auth/v1/recover', { body: { email } }),
    async resetPassword(email: string, code: string, password: string): Promise<void> {
      const t = await call<Token>('/auth/v1/verify', { body: { type: 'recovery', email, token: code } })
      await call('/auth/v1/user', { method: 'PUT', body: { password }, token: t.access_token })
    }
  }
}
