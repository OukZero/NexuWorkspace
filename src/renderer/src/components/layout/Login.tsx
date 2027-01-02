import { useState } from 'react'
import type { FormEvent, MouseEvent, ReactNode } from 'react'
import type { AuthStatus } from '../../../../shared/types'

type Step = 'signin' | 'newpass' | 'forgot' | 'reset'

const REASONS: Record<NonNullable<AuthStatus['reason']>, string> = {
  expired: 'Tu sesión caducó. Inicia sesión de nuevo.',
  revoked: 'Tu acceso fue desactivado o revocado. Si crees que es un error, habla con el administrador.'
}

const icon = (d: string): ReactNode => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
)
const MAIL = 'M3 6h18v12H3zM3 7l9 6 9-6'
const LOCK = 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3'
const EYE = 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'

/** Lo que Nexu conecta; cada trazo sale del logo del centro. */
const NODES = [
  { label: 'Tareas', path: 'M220 150 C170 110 130 70 78 56' },
  { label: 'Código', path: 'M220 150 C275 105 310 70 362 66' },
  { label: 'Memoria', path: 'M220 150 C165 185 130 235 84 258' },
  { label: 'Chat IA', path: 'M220 150 C280 190 310 225 358 244' }
]

/** La tarjeta se inclina unos grados hacia el puntero. */
const tilt = (e: MouseEvent<HTMLElement>): void => {
  const r = e.currentTarget.getBoundingClientRect()
  e.currentTarget.style.setProperty('--ry', `${((e.clientX - r.left) / r.width - 0.5) * 7}deg`)
  e.currentTarget.style.setProperty('--rx', `${(0.5 - (e.clientY - r.top) / r.height) * 7}deg`)
}
const untilt = (e: MouseEvent<HTMLElement>): void => {
  e.currentTarget.style.setProperty('--rx', '0deg')
  e.currentTarget.style.setProperty('--ry', '0deg')
}

/** Pantalla de acceso: mientras no hay sesión válida es lo único que muestra la app. */
export function Login({ status }: { status: AuthStatus }): ReactNode {
  const [step, setStep] = useState<Step>('signin')
  const [email, setEmail] = useState(status.email ?? '')
  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [show, setShow] = useState(false)

  const go = (s: Step, msg = ''): void => {
    setStep(s)
    setError('')
    setInfo(msg)
    setPassword('')
    setPassword2('')
  }

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (step === 'signin') {
        const r = await window.api.call('auth:signIn', email, password)
        if (r.needsNewPassword) go('newpass', 'Es tu primer acceso: elige una contraseña nueva.')
        // con sesión iniciada el proceso principal avisa y la ventana se recarga sola
      } else if (step === 'newpass') {
        if (password !== password2) throw new Error('Las contraseñas no coinciden.')
        await window.api.call('auth:newPassword', password)
      } else if (step === 'forgot') {
        await window.api.call('auth:forgot', email)
        go('reset', 'Si el correo existe, te enviamos un código. Escríbelo con tu contraseña nueva.')
      } else {
        if (password !== password2) throw new Error('Las contraseñas no coinciden.')
        await window.api.call('auth:confirmForgot', email, code, password)
        go('signin', 'Contraseña actualizada. Ya puedes iniciar sesión.')
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const title = { signin: 'Iniciar sesión', newpass: 'Nueva contraseña', forgot: 'Recuperar contraseña', reset: 'Restablecer contraseña' }[step]
  const action = { signin: 'Entrar', newpass: 'Guardar y entrar', forgot: 'Enviar código', reset: 'Cambiar contraseña' }[step]

  return (
    <div className="login">
      <section className="login-hero" aria-hidden="true">
        <div className="login-scene">
          <svg className="links" viewBox="0 0 440 340">
            {NODES.map((n, k) => (
              <g key={n.label}>
                <path className="wire" d={n.path} />
                <circle className="pulse" r="3.5">
                  <animateMotion dur="2.8s" begin={`-${k * 0.7}s`} repeatCount="indefinite" path={n.path} />
                </circle>
              </g>
            ))}
          </svg>
          <i className="orbit" />
          <div className="stack">
            <i className="tile t3" />
            <i className="tile t2" />
            <i className="tile t1" />
            <img className="stack-logo" src="./icon.png" alt="" />
          </div>
          <i className="floor" />
          {NODES.map((n, k) => (
            <span key={n.label} className={`node n${k + 1}`}>
              {n.label}
            </span>
          ))}
        </div>
        <div className="login-claim">
          <h2>
            Te damos la bienvenida a <em>tu espacio de trabajo.</em>
          </h2>
          <p>Tus tareas, tu código y tu memoria, donde los dejaste.</p>
        </div>
      </section>
      <form className="login-card" onSubmit={(e) => void submit(e)} onMouseMove={tilt} onMouseLeave={untilt}>
        <h1>{title}</h1>
        <div className="sub">{step === 'signin' ? 'Escribe tus datos para continuar.' : 'Nexu · acceso'}</div>

        {!status.configured && (
          <div className="login-msg err">El acceso no está configurado en esta instalación (falta resources/auth.config.json). Consulta infra/README.md.</div>
        )}
        {step === 'signin' && status.reason && !error && !info && <div className="login-msg err">{REASONS[status.reason]}</div>}
        {info && <div className="login-msg">{info}</div>}
        {error && <div className="login-msg err">{error}</div>}

        {(step === 'signin' || step === 'forgot' || step === 'reset') && (
          <>
            <label>Correo</label>
            <div className="login-field">
              {icon(MAIL)}
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@correo.com" autoFocus required autoComplete="username" />
            </div>
          </>
        )}
        {step === 'reset' && (
          <>
            <label>Código recibido por correo</label>
            <input value={code} onChange={(e) => setCode(e.target.value)} required inputMode="numeric" autoComplete="one-time-code" />
          </>
        )}
        {step !== 'forgot' && (
          <>
            <label>{step === 'signin' ? 'Contraseña' : 'Contraseña nueva'}</label>
            <div className="login-field">
              {icon(LOCK)}
              <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Tu contraseña" required autoComplete={step === 'signin' ? 'current-password' : 'new-password'} />
              <button type="button" className="login-eye" aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={show} onClick={() => setShow(!show)}>
                {icon(EYE)}
              </button>
            </div>
          </>
        )}
        {(step === 'newpass' || step === 'reset') && (
          <>
            <label>Repite la contraseña nueva</label>
            <input type="password" value={password2} onChange={(e) => setPassword2(e.target.value)} required autoComplete="new-password" />
            <div className="meta">Usa una contraseña larga que no repitas en otro sitio.</div>
          </>
        )}

        <button className="btn primary login-go" type="submit" disabled={busy || !status.configured}>
          {busy ? 'Un momento…' : action}
          {!busy && <span aria-hidden="true">→</span>}
        </button>
        <div className="login-links">
          {step === 'signin' && (
            <button type="button" className="link" onClick={() => go('forgot')}>
              Olvidé mi contraseña
            </button>
          )}
          {step !== 'signin' && (
            <button type="button" className="link" onClick={() => go('signin')}>
              Volver
            </button>
          )}
        </div>
        <div className="meta login-foot">El acceso lo concede el administrador.</div>
      </form>
    </div>
  )
}
