import { _electron as electron, test, type Page } from '@playwright/test'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { goTo, shot } from '../e2e/app'

// Recorre la app con datos de ejemplo (carpeta temporal, sin sesión ni integraciones) y la graba
// con rótulos. Deja guia.webm y capitulos.json en los assets de la Guía.
const root = path.resolve(__dirname, '../..')
const out = path.join(root, 'src/renderer/src/assets/guide')
const SIZE = { width: 1280, height: 760 }

test('video de la guía', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shutoki-video-'))
  const videoDir = path.join(dataDir, 'video')
  const app = await electron.launch({
    args: [root],
    cwd: root,
    env: { ...process.env, SHUTOKI_TEST: '1', SHUTOKI_DATA_DIR: dataDir, ELECTRON_ENABLE_LOGGING: '' } as Record<string, string>,
    recordVideo: { dir: videoDir, size: SIZE }
  })
  await app.firstWindow()
  const t0 = Date.now()
  let page: Page | undefined
  while (!page && Date.now() - t0 < 30000) {
    page = app.windows().find((w) => w.url().includes('index.html'))
    if (!page) await new Promise((r) => setTimeout(r, 200))
  }
  if (!page) throw new Error('No se abrió la ventana principal.')
  const p = page
  await p.waitForSelector('#nav', { timeout: 30000 })
  await app.evaluate(({ BrowserWindow }, s) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes('index.html'))!
    w.unmaximize()
    w.setContentSize(s.width, s.height)
  }, SIZE)

  // Social necesita cuenta y servidor: aquí responde un equipo inventado.
  await app.evaluate(({ ipcMain }) => {
    const fake = (ch: string, value: unknown): void => {
      ipcMain.removeHandler(ch)
      ipcMain.handle(ch, () => ({ ok: true, data: value }))
    }
    fake('social:status', { configured: true, signedIn: true, id: 'yo', email: 'demo@ejemplo.com', name: 'Demo', pet: null })
    for (const ch of ['social:join', 'social:send', 'social:battle', 'social:presence', 'social:layoutLoad', 'social:layoutSave']) fake(ch, null)
    fake('social:offices', { ready: true, admin: false, offices: [] })
    fake('social:feed', [{ id: '1', author: 'Compañero', body: '¡Bienvenidos al equipo!', createdAt: new Date().toISOString(), mine: false }])
  })
  await p.evaluate(async () => {
    const call = (window as unknown as { api: { call: (c: string, a: unknown) => Promise<unknown> } }).api.call
    for (const title of ['Preparar la demo del viernes', 'Revisar el pull request', 'Documentar la API']) await call('task:save', { title, project: 'Ejemplo', status: 'today' })
  })

  const chapters: Array<{ at: number; title: string }> = []
  const wait = (ms: number): Promise<void> => p.waitForTimeout(ms)
  const chapter = (title: string): void => void chapters.push({ at: Math.round((Date.now() - t0) / 100) / 10, title })
  let n = 0
  const say = async (text: string, ms = 4200): Promise<void> => {
    await p.evaluate((t) => {
      let el = document.getElementById('guia-rotulo')
      if (!el) {
        el = document.createElement('div')
        el.id = 'guia-rotulo'
        el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;max-width:80%;padding:12px 20px;border-radius:12px;background:#10121aee;color:#fff;font:600 18px/1.4 system-ui;text-align:center;box-shadow:0 8px 30px #0008;pointer-events:none'
        document.body.appendChild(el)
      }
      el.textContent = t
    }, text)
    await wait(ms)
    await shot(p, `video-${String(++n).padStart(2, '0')}`)
  }
  const tab = async (name: string): Promise<void> => {
    await p.getByRole('button', { name: new RegExp(`^${name}`) }).last().click()
    await wait(500)
  }

  await goTo(p, 'Inicio')
  chapter('Bienvenida')
  await say('Bienvenido. En este video verás cómo configurar la app y usarla en el día a día.')

  chapter('Configurar: jornada')
  await goTo(p, 'Guía')
  await say('El apartado «Guía» resume todo; cada paso tiene un botón «Ir ahí».')
  await p.getByRole('button', { name: 'Ir ahí' }).first().click()
  await tab('General')
  await say('Empieza en Ajustes → General: horas objetivo, inactividad y recordatorios. Pulsa «Guardar» al terminar.', 5000)
  chapter('Configurar: apariencia')
  await tab('Apariencia')
  await say('En Apariencia eliges tema, colores y qué secciones aparecen en el menú.')
  chapter('Configurar: chat e IA')
  await tab('Chat e IA')
  await say('En «Chat e IA» eliges Claude o Copilot (instalado y con sesión iniciada) y los permisos de comandos.', 5000)
  chapter('Configurar: integraciones')
  await tab('Integraciones')
  await say('Integraciones: Redmine, GitHub, Telegram, Spotify y calendario. Solo las que uses.', 5000)
  chapter('Configurar: sistema y datos')
  await tab('Sistema')
  await say('En Sistema: terminal, bandeja e inicio con Windows.')
  await tab('Tus datos')
  await say('En «Tus datos» exportas, importas y haces copias de seguridad.')

  chapter('Tareas y timer')
  await goTo(p, 'Inicio')
  const input = p.getByLabel('Nueva tarea para hoy').first()
  if (await input.count()) {
    await say('En Inicio, escribe una tarea y pulsa Intro.', 1500)
    await input.pressSequentially('Mi primera tarea', { delay: 90 })
    await wait(600)
    await input.press('Enter')
  }
  await say('Con Ctrl + Alt + T inicias o pausas el timer. Ctrl + Alt + N captura una tarea desde cualquier programa.', 5000)
  chapter('Tablero')
  await goTo(p, 'Tablero')
  await say('En el Tablero arrastras las tarjetas entre columnas.')
  chapter('Horas y Redmine')
  await goTo(p, 'Horas')
  await say('En Horas revisas el día, corriges y exportas a Excel.')
  await goTo(p, 'Redmine')
  await say('En Redmine preparas las horas que vas a imputar.')
  chapter('Notas y reuniones')
  await goTo(p, 'Notas')
  await say('Las notas se guardan como archivos Markdown en tu equipo.')
  await goTo(p, 'Reuniones')
  await say('Reuniones graba la voz, la transcribe en tu equipo y propone tareas.')
  chapter('Diagramas y cursos')
  await goTo(p, 'Diagramas')
  await say('Diagramas y Arquitectura: dibuja a mano o pídeselo a la IA.')
  await goTo(p, 'Aprender')
  await say('En Aprender tienes cursos de UI/UX, diseño de sistemas y AWS.')

  chapter('Social')
  await goTo(p, 'Social')
  await say('Social es la oficina virtual del equipo: crea tu cuenta, confirma el correo y entra.', 5000)
  const ok = p.getByRole('button', { name: 'Entendido' })
  if (await ok.count()) await ok.click()
  await say('Muévete con WASD, siéntate con E y chatea con quien tengas cerca, con todos o en privado.', 5000)
  await p.getByRole('button', { name: 'Opciones del mapa' }).click()
  await say('En «Opciones del mapa»: tu personaje, habitaciones, mascota, combates y edición de la oficina.', 5500)
  await p.getByRole('button', { name: 'Opciones del mapa' }).click()
  await say('«Ventana aparte» deja Social siempre a la vista. «¿Qué puedo hacer?» muestra todo lo disponible.', 5000)

  chapter('Atajos y ayuda')
  await goTo(p, 'Inicio')
  await say('Ctrl + K busca cualquier cosa y Ctrl + / muestra los atajos. Este video queda siempre en «Guía».', 5500)

  const video = p.video()!
  await app.close()
  fs.mkdirSync(out, { recursive: true })
  await video.saveAs(path.join(out, 'guia.webm'))
  fs.writeFileSync(path.join(out, 'capitulos.json'), JSON.stringify(chapters, null, 2))
  fs.rmSync(dataDir, { recursive: true, force: true })
})
