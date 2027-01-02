import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import { Login } from './components/layout/Login'
import { WindowBar } from './components/layout/WindowBar'
const SkillsWindow = lazy(() => import('./components/chat/SkillsWindow').then((m) => ({ default: m.SkillsWindow })))
const SocialView = lazy(() => import('./components/plaza/SocialView').then((m) => ({ default: m.SocialView })))
import { initStore, peek } from './store'
import { hydrate, initTheme } from './theme'
import { hydrateProfile } from './modes'
import '@fontsource/sora/600.css'
import '@fontsource/sora/700.css'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import './styles/index.css'
import { initTooltips } from './tooltip'
import { initFx } from './fx'

initTheme()
initFx()
initTooltips()
const root = createRoot(document.getElementById('root') as HTMLElement)

// solo la ventana principal va sin marco (las sueltas, social y skills conservan el de Windows y llevan parámetros en la URL)
const frameless = !location.search
if (frameless) document.documentElement.dataset.frameless = ''

/** Bienvenida al iniciar sesión: se muestra sobre el acceso y después se recarga para entrar a la app. */
function welcome(): void {
  const el = document.createElement('div')
  el.className = 'login-welcome'
  el.setAttribute('role', 'status')
  el.innerHTML = '<div class="lw-logo"><i></i><i></i><img src="./icon.png" alt=""></div><b>Sesión iniciada</b><span>Preparando tu espacio…</span><u></u>'
  document.body.appendChild(el)
  sessionStorage.setItem('nexu-enter', '1')
  setTimeout(() => location.reload(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 300 : 1700)
}

// al llegar desde el acceso, la app aparece con un fundido
if (sessionStorage.getItem('nexu-enter')) {
  sessionStorage.removeItem('nexu-enter')
  document.documentElement.dataset.enter = ''
  setTimeout(() => delete document.documentElement.dataset.enter, 1200)
}

async function boot(): Promise<void> {
  const st = await window.api.call('auth:status')
  // si la sesión se inicia o se cierra (también por caducidad o acceso revocado) se recarga: o entra a la app o vuelve al login
  let leaving = false
  window.api.onAuth((s) => {
    if (s.signedIn === st.signedIn || leaving) return
    leaving = true
    if (s.signedIn) welcome()
    else location.reload()
  })
  if (!st.signedIn) {
    root.render(
      <StrictMode>
        {frameless && <WindowBar />}
        <Login status={st} />
      </StrictMode>
    )
    return
  }
  await initStore()
  hydrate(peek()?.settings.appearance) // equipo sin preferencias guardadas: se toman las de los datos
  hydrateProfile(peek()?.settings.profile)
  const query = new URLSearchParams(location.search)
  if (query.has('social')) document.title = 'Social · Nexu' // el título del HTML pisa el de la ventana
  const page = query.has('skills') ? <SkillsWindow /> : query.has('social') ? <main className="soc-window"><SocialView alone /></main> : <App />
  root.render(<StrictMode>{frameless && <WindowBar />}<ErrorBoundary><Suspense fallback={null}>{page}</Suspense></ErrorBoundary></StrictMode>)
}
// sin esto, un fallo al arrancar deja solo el fondo y ningún mensaje
boot().catch((e: unknown) => {
  console.error(e)
  const box = document.createElement('pre')
  box.style.cssText = 'position:fixed;inset:0;margin:0;padding:24px;color:#fff;background:#000c;white-space:pre-wrap;overflow:auto'
  box.textContent = 'No se pudo iniciar la app:\n\n' + (e instanceof Error ? e.stack ?? e.message : String(e))
  document.body.appendChild(box)
})
