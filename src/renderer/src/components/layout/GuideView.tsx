import { useEffect, useRef, type ReactNode } from 'react'
import { useUi, type View } from '../../ui'
import { showSettingsTab } from '../settings/SettingsView'

// El video y sus capítulos los genera «npm run video:guia»; con glob la app compila aunque aún no existan.
const VIDEO = Object.values(import.meta.glob<string>('../assets/guide/guia.webm', { eager: true, query: '?url', import: 'default' }))[0]
const CHAPTERS = Object.values(import.meta.glob<Array<{ at: number; title: string }>>('../assets/guide/capitulos.json', { eager: true, import: 'default' }))[0] ?? []

export const GUIDE_SEEN_KEY = 'guide-seen'

type SettingsTab = Parameters<typeof showSettingsTab>[0]
interface Step {
  title: string
  items: string[]
  go?: View
  tab?: SettingsTab
}

const SETUP: Step[] = [
  { title: 'Tu jornada', items: ['Horas objetivo por día, pausa por inactividad y recordatorios', 'Qué se abre al hacer click en una tarea y el prompt inicial'], go: 'settings', tab: 'general' },
  { title: 'Apariencia', items: ['Tema, colores y tipografía', 'Orden del menú y qué secciones se ven'], go: 'settings', tab: 'apariencia' },
  { title: 'Chat e IA', items: ['Necesitas Claude Code (o Copilot) instalado y con sesión iniciada en tu equipo', 'Elige proveedor, modelo y qué comandos puede ejecutar sin preguntar'], go: 'settings', tab: 'ia' },
  { title: 'Skills', items: ['Capacidades extra de Claude: probar la interfaz en un navegador, diseño, MCP, documentos…', 'Instala las recomendadas con un click; Claude las usa solo cuando hacen falta'], go: 'settings', tab: 'skills' },
  { title: 'Integraciones', items: ['Redmine: dirección y actividad por defecto', 'GitHub: token opcional para issues y PR', 'Telegram, Spotify y calendario de Outlook, solo si los usas'], go: 'settings', tab: 'integraciones' },
  { title: 'Sistema y datos', items: ['Terminal, bandeja e inicio con Windows', 'Exporta o haz copias de seguridad de tus datos'], go: 'settings', tab: 'sistema' }
]

const USE: Step[] = [
  { title: 'Tareas y timer', items: ['En Inicio escribe en «Nueva tarea» y pulsa Intro', 'Asigna una carpeta de proyecto para poder chatear sobre ella', 'Ctrl + Alt + T inicia o pausa el timer'], go: 'today' },
  { title: 'Tablero', items: ['Arrastra las tarjetas entre columnas'], go: 'board' },
  { title: 'Horas y Redmine', items: ['Revisa el día, corrige y exporta a Excel', 'Prepara las horas que vas a imputar en Redmine'], go: 'hours' },
  { title: 'Notas y reuniones', items: ['Las notas se guardan como Markdown', 'Graba una reunión: se transcribe en tu equipo y propone tareas'], go: 'notes' },
  { title: 'Diseñar y aprender', items: ['Arquitectura y Diagramas con ayuda de la IA', 'Cursos de UI/UX, sistemas y AWS en Aprender'], go: 'learn' },
  { title: 'Social', items: ['Crea tu cuenta, confirma el correo y entra a la plaza', 'Chat, llamadas, mascotas y combates con tu equipo'], go: 'social' }
]

const KEYS = 'Ctrl + K busca cualquier cosa · Ctrl + / muestra los atajos · Ctrl + Alt + N captura una tarea desde cualquier programa'

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export function GuideView(): ReactNode {
  const ui = useUi()
  const video = useRef<HTMLVideoElement>(null)

  useEffect(() => localStorage.setItem(GUIDE_SEEN_KEY, '1'), [])

  const open = (s: Step): void => {
    if (s.tab) showSettingsTab(s.tab)
    if (s.go) ui.go(s.go)
  }
  const seek = (at: number): void => {
    const v = video.current
    if (!v) return
    v.currentTime = at
    void v.play()
  }
  const steps = (list: Step[]): ReactNode => (
    <ol className="guide-steps">
      {list.map((s) => (
        <li key={s.title}>
          <h3>{s.title}</h3>
          <ul>
            {s.items.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
          <button className="btn" onClick={() => open(s)}>
            Ir ahí →
          </button>
        </li>
      ))}
    </ol>
  )

  return (
    <div className="guide">
      <div className="guide-in">
        {VIDEO && (
          <section className="guide-video">
            <video ref={video} src={`${VIDEO}#t=3`} controls muted preload="metadata" aria-label="Video: cómo configurar y usar la app" />
            <div className="guide-chapters" role="group" aria-label="Capítulos del video">
              {CHAPTERS.map((c) => (
                <button key={c.at} onClick={() => seek(c.at)}>
                  <time>{clock(c.at)}</time> {c.title}
                </button>
              ))}
            </div>
          </section>
        )}
        <h2>1. Configura la app</h2>
        {steps(SETUP)}
        <h2>2. Úsala en el día a día</h2>
        {steps(USE)}
        <p className="guide-keys">{KEYS}</p>
      </div>
    </div>
  )
}
