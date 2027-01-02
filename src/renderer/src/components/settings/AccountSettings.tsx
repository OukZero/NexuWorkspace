import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { AuthStatus } from '../../../../shared/types'
import { useUi } from '../../ui'

/** Cuenta: con quién se inició sesión y cierre de sesión. */
export function AccountSettings({ wrap }: { wrap: (children: ReactNode) => ReactNode }): ReactNode {
  const ui = useUi()
  const [st, setSt] = useState<AuthStatus | null>(null)
  useEffect(() => {
    void window.api.call('auth:status').then(setSt)
    return window.api.onAuth(setSt)
  }, [])
  if (!st || st.disabled) return null // sin login activo no hay cuenta que mostrar
  return wrap(
    <div className="acct">
      <span className="acct-avatar" aria-hidden>
        {(st.email ?? '?').slice(0, 1).toUpperCase()}
      </span>
      <div className="acct-info">
        <b>{st.email ?? '…'}</b>
        <span>{st.offline ? 'Sin conexión: se revalidará al volver internet.' : 'Al cerrar sesión, tus datos se conservan en este equipo.'}</span>
      </div>
      <button className="btn" onClick={() => void ui.run('auth:signOut')}>
        Cerrar sesión
      </button>
    </div>
  )
}
