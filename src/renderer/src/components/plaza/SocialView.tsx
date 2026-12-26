import { EmptyState } from '../ui/EmptyState'
import { SocialHelp } from './SocialHelp'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { SocialPost, SocialStatus } from '../../../../shared/types'
import { PlazaRoom } from './PlazaRoom'
import type { PlazaReplyReq, PlazaStats } from './PlazaRoom'

/** «hace 5 min», «hace 2 h»… para las publicaciones. */
function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'ahora'
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`
  return new Date(iso).toLocaleDateString('es', { day: 'numeric', month: 'short' })
}

/** Acceso al apartado social (cuenta propia en Supabase, distinta del acceso a la app). */
function SocialLogin({ onDone }: { onDone: (s: SocialStatus) => void }): ReactNode {
  // in: entrar · up: registro · confirm: esperando a que abra el enlace del correo · forgot: pedir código de recuperación · reset: código + contraseña nueva
  const [mode, setMode] = useState<'in' | 'up' | 'confirm' | 'forgot' | 'reset'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const go = (m: typeof mode, text = ''): void => { setMode(m); setMsg(text); setCode('') }

  // al volver del correo se intenta entrar solo; si aún no está confirmado se sigue esperando sin avisos
  useEffect(() => {
    if (mode !== 'confirm') return
    const retry = (): void => void window.api.call('social:signIn', email, password).then(onDone).catch(() => undefined)
    window.addEventListener('focus', retry)
    return () => window.removeEventListener('focus', retry)
  }, [mode, email, password, onDone])

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setBusy(true)
    setMsg('')
    try {
      if (mode === 'in' || mode === 'confirm') onDone(await window.api.call('social:signIn', email, password))
      else if (mode === 'up') {
        const s = await window.api.call('social:signUp', email, password, name)
        if (s.pending) go('confirm')
        else onDone(s)
      } else if (mode === 'forgot') {
        await window.api.call('social:recover', email)
        go('reset', 'Si el correo tiene cuenta, te enviamos un código. Escríbelo con tu contraseña nueva.')
      } else onDone(await window.api.call('social:resetPassword', email, code, password))
    } catch (err) {
      setMsg((err as Error).message)
    }
    setBusy(false)
  }

  const title = { in: 'Entra al apartado social', up: 'Crea tu cuenta social', confirm: 'Confirma tu correo', forgot: 'Recupera tu contraseña', reset: 'Elige una contraseña nueva' }[mode]
  const cta = { in: 'Entrar', up: 'Crear cuenta', confirm: 'Ya confirmé, entrar', forgot: 'Enviar código', reset: 'Cambiar contraseña' }[mode]
  const needsPass = mode === 'in' || mode === 'up' || mode === 'reset'

  return (
    <form className="soc-login" onSubmit={(e) => void submit(e)}>
      <h3>{title}</h3>
      {mode === 'in' || mode === 'up' ? <p className="soc-hint">Es una cuenta aparte del acceso a la app: la usan tus compañeros para verte y leerte.</p> : null}
      {mode === 'up' && <input placeholder="Nombre visible" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} required />}
      {mode === 'confirm' && <p className="soc-hint">Abre el enlace que enviamos a <b>{email}</b> y vuelve aquí: entrarás sin escribir ningún código. Si el enlace abre una página con error, la cuenta queda confirmada igual.</p>}
      {mode !== 'confirm' && <input type="email" placeholder="Correo" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />}
      {mode === 'reset' && <input placeholder="Código del correo" value={code} inputMode="numeric" maxLength={10} onChange={(e) => setCode(e.target.value)} required autoComplete="one-time-code" />}
      {needsPass && <input type="password" placeholder={mode === 'reset' ? 'Contraseña nueva (mín. 6)' : 'Contraseña (mín. 6)'} value={password} minLength={6} onChange={(e) => setPassword(e.target.value)} required autoComplete={mode === 'in' ? 'current-password' : 'new-password'} />}
      {msg && <div className="soc-msg">{msg}</div>}
      <button className="btn primary" disabled={busy}>
        {busy ? 'Un momento…' : cta}
      </button>
      {mode === 'in' && <button type="button" className="soc-link" onClick={() => go('forgot')}>¿Olvidaste tu contraseña?</button>}
      {(mode === 'in' || mode === 'up') && (
        <button type="button" className="soc-link" onClick={() => go(mode === 'in' ? 'up' : 'in')}>
          {mode === 'in' ? '¿No tienes cuenta? Regístrate' : '¿Ya tienes cuenta? Entra'}
        </button>
      )}
      {(mode === 'confirm' || mode === 'forgot' || mode === 'reset') && <button type="button" className="soc-link" onClick={() => go('in')}>Volver a entrar</button>}
    </form>
  )
}

/**
 * Con la ventana sin foco se paran las animaciones en bucle (luces, nieve): una sola en marcha obliga a recomponer
 * toda la plaza en cada fotograma (~2 núcleos). Las de entrada no se tocan o los mensajes nuevos quedarían invisibles.
 */
function useCalmWhenIdle(): void {
  useEffect(() => {
    let timer: number | undefined
    const paused = new Set<Animation>()
    const pause = (): void => {
      for (const a of document.getAnimations()) {
        if (a.playState !== 'running' || a.effect?.getTiming().iterations !== Infinity) continue
        a.pause()
        paused.add(a)
      }
    }
    const rest = (): void => {
      clearInterval(timer)
      pause()
      // las que nacen mientras tanto (alguien llega o echa a andar)
      timer = window.setInterval(pause, 3000)
    }
    const wake = (): void => {
      clearInterval(timer)
      paused.forEach((a) => a.playState === 'paused' && a.play())
      paused.clear()
    }
    window.addEventListener('blur', rest)
    window.addEventListener('focus', wake)
    if (!document.hasFocus()) rest()
    return () => {
      window.removeEventListener('blur', rest)
      window.removeEventListener('focus', wake)
      wake()
    }
  }, [])
}

/** Feed del equipo: publicaciones cortas de quienes tienen cuenta social. */
export function SocialView({ alone = false }: { alone?: boolean }): ReactNode {
  /** En ventana propia: si se mantiene encima de las demás. */
  const [pinned, setPinned] = useState(false)
  useCalmWhenIdle()
  const [help, setHelp] = useState(() => !localStorage.getItem('social-help-seen'))
  const closeHelp = (): void => {
    localStorage.setItem('social-help-seen', '1')
    setHelp(false)
  }
  const [st, setSt] = useState<SocialStatus | null>(null)
  const [posts, setPosts] = useState<SocialPost[]>([])
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'plaza' | 'feed'>('plaza')
  const [stats, setStats] = useState<PlazaStats>({ online: 0, focus: 0, msgs: 0, tasks: 0, mention: null })
  const [replyReq, setReplyReq] = useState<PlazaReplyReq | null>(null)

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      setPosts(await window.api.call('social:feed'))
    } catch (e) {
      setError((e as Error).message)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    void window.api.call('social:status').then(setSt).catch(() => setSt({ signedIn: false }))
  }, [])
  useEffect(() => {
    if (st?.signedIn) void load()
  }, [st?.signedIn, load])

  const publish = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    const body = text.trim()
    if (!body) return
    try {
      const p = await window.api.call('social:post', body)
      setPosts((l) => [p, ...l])
      setText('')
      setError('')
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const remove = async (id: string): Promise<void> => {
    try {
      await window.api.call('social:delete', id)
      setPosts((l) => l.filter((p) => p.id !== id))
    } catch (err) {
      setError((err as Error).message)
    }
  }

  if (!st) return <div className="skel-list" aria-busy="true" aria-label="Cargando"><div className="skel" style={{ width: '60%' }} /><div className="skel" /><div className="skel" style={{ width: '80%' }} /></div>
  if (!st.signedIn) return <SocialLogin onDone={setSt} />

  return (
    <div className={`soc soc-new-ui ${alone ? 'soc-alone' : ''}`}>
      <div className="sx-top">
        <span className="grow" />
        <span className="soc-hint">
          Conectado como <b>{st.name}</b>
        </span>
        <button className="btn" onClick={() => setHelp(true)}>
          ❓ ¿Qué puedo hacer?
        </button>
        {alone ? (
          <button className="btn" aria-pressed={pinned} title="Mantener encima de las demás ventanas" onClick={() => void window.api.call('window:social', pinned ? 'unpin' : 'pin').then((s) => setPinned(s.pinned))}>
            {pinned ? '📌 Fijada' : '📌 Fijar'}
          </button>
        ) : (
          <button className="btn" title="Abrir Social en su propia ventana, para tenerlo siempre a la vista" onClick={() => void window.api.call('window:social', 'open')}>
            ⧉ Ventana aparte
          </button>
        )}
        <button className="btn" disabled={loading} onClick={() => void load()}>
          {loading ? 'Actualizando…' : '↻ Actualizar'}
        </button>
        <button className="btn" onClick={() => void window.api.call('social:signOut').then(setSt)}>
          Salir
        </button>
      </div>
      {help && <SocialHelp onClose={closeHelp} />}
      <div className="sx-kpis">
        <div className="sx-kpi" style={{ '--c': '#4fd8a6' } as React.CSSProperties}><small>En línea</small><b>{stats.online}</b></div>
        <div className="sx-kpi" style={{ '--c': '#8c9bff' } as React.CSSProperties}><small>En foco</small><b>{stats.focus}</b></div>
        <div className="sx-kpi" style={{ '--c': '#ff6b6b' } as React.CSSProperties}><small>Mensajes hoy</small><b>{stats.msgs}</b></div>
        <div className="sx-kpi" style={{ '--c': '#f5b04c' } as React.CSSProperties}><small>Tareas compartidas</small><b>{stats.tasks}</b></div>
        {stats.mention ? (
          <button
            className="sx-mention"
            onClick={() => {
              // abre el chat de la oficina con el destino puesto en quien escribió
              if (stats.mention?.peer) setReplyReq({ peer: stats.mention.peer, n: Date.now() })
              setTab('plaza')
            }}
            title="Responder en privado en el chat de la oficina"
          >
            <span className="sx-dot" />
            <div><b>{stats.mention.who} te escribió</b><small>«{stats.mention.text}»</small></div>
            <i>Responder →</i>
          </button>
        ) : (
          <div className="sx-mention none"><div><b>Sin menciones</b><small>Los privados que recibas aparecen aquí</small></div></div>
        )}
      </div>
      <div className="soc-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'plaza'} className={tab === 'plaza' ? 'on' : ''} onClick={() => setTab('plaza')}>
          Plaza
        </button>
        <button role="tab" aria-selected={tab === 'feed'} className={tab === 'feed' ? 'on' : ''} onClick={() => setTab('feed')}>
          Publicaciones
        </button>
      </div>
      {tab === 'plaza' && st.id && <PlazaRoom myId={st.id} onStats={setStats} replyReq={replyReq} />}
      {tab === 'feed' && (
        <>
      <form className="soc-new" onSubmit={(e) => void publish(e)}>
        <textarea placeholder="¿Qué quieres compartir con el equipo?" value={text} maxLength={500} rows={3} onChange={(e) => setText(e.target.value)} />
        <div className="soc-new-row">
          <small>{text.length}/500</small>
          <button className="btn primary" disabled={!text.trim()}>
            Publicar
          </button>
        </div>
      </form>
      {error && (
        <div className="soc-msg state-err" role="alert">
          <span>⚠ {error}</span>
          <button className="btn sm" onClick={() => void load()}>Reintentar</button>
        </div>
      )}
      {!posts.length && !loading && !error && <EmptyState kind="chart" title="Aún no hay publicaciones" text="¡Escribe la primera!" />}
      <div className="soc-feed">
        {posts.map((p) => (
          <article key={p.id} className={`soc-post ${p.mine ? 'mine' : ''}`}>
            <header>
              <b>{p.author}</b>
              <small>{ago(p.createdAt)}</small>
              <span className="grow" />
              {p.mine && (
                <button className="soc-link" aria-label="Borrar publicación" onClick={() => void remove(p.id)}>
                  Borrar
                </button>
              )}
            </header>
            <p>{p.body}</p>
          </article>
        ))}
      </div>
        </>
      )}
    </div>
  )
}
