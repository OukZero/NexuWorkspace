import { recoverSandboxes } from './features/personal/conversations'
import { APP_ID } from './appid'
import { app, dialog, globalShortcut, shell } from 'electron'
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { REAL_DATA_FLAG, resolveDataDir } from './datadir'
import * as auth from './auth'
import * as chat from './features/ai/chat'
import { commit, getDb, initDb, save } from './db'
import { startActivityObserver } from './features/personal/activity'
import { registerIpc } from './ipc'
import { killPtysOf } from './features/dev/pty'
import { lifecycle } from './lifecycle'
import { cleanup } from './quit'
import { registerMockupProtocol, registerMockupScheme } from './features/ai/mockups'
import { registerNoteProtocol, registerNoteScheme } from './features/notes/service'
import { registerVideoProtocol, registerVideoScheme } from './features/video/ipc'
import { showSplash } from './splash'
import { pollCi } from './features/dev/ci'
import { checkFocusBlocks, checkMeetings } from './features/calendar/service'
import { checkDaily, checkIdle, checkReminder, generateRecurring } from './features/time/scheduler'
import { restart as startTelegram, stop as stopTelegram } from './features/telegram/service'
import { activeEntry, stopActive } from './features/time/timer'
import { initUpdater } from './updater'
import { applyLoginItem, destroyTray, initTray } from './tray'
import { createWindows, emit, openSkills, showWin } from './windows'
import { notify } from './notify'
import { recommendedPending } from './features/ai/skills'
import { openWhatsApp, registerWhatsAppIpc } from './features/whatsapp/service'
import { initWebviews } from './features/web/service'
import { initContextMenu } from './contextMenu'
import { initMeetings } from './features/meetings/service'

// La app se llamaba "mis-tareas": se conserva esa carpeta de datos para no perder tareas, horas ni chats al renombrar.
// SHUTOKI_DATA_DIR permite probar con datos descartables sin tocar los reales.
// SHUTOKI_TEST=1 (solo sin empaquetar y con SHUTOKI_DATA_DIR): modo de pruebas E2E, sin sesión ni efectos fuera de la app.
const TEST_MODE = !app.isPackaged && process.env['SHUTOKI_TEST'] === '1' && !!process.env['SHUTOKI_DATA_DIR']
if (TEST_MODE) process.env['SHUTOKI_AUTH'] = 'off'
// Barrera de datos: en desarrollo nunca se abren (ni migran) las bases reales; ver datadir.ts.
const dataDir = resolveDataDir({
  appData: app.getPath('appData'),
  envDir: process.env['SHUTOKI_DATA_DIR'],
  packaged: app.isPackaged,
  devServer: !!process.env['ELECTRON_RENDERER_URL'] || process.env['NODE_ENV_ELECTRON_VITE'] === 'development',
  realFlag: process.argv.includes(REAL_DATA_FLAG)
})
if (dataDir.error !== undefined) {
  console.error(dataDir.error)
  dialog.showErrorBox('Nexu no se abrirá con estos datos', dataDir.error)
  process.exit(1)
}
app.setPath('userData', dataDir.dir)
// con una carpeta de datos aparte la app no toca el sistema: acceso directo, arranque con Windows, identidad de avisos ni actualizaciones
const ISOLATED = !!process.env['SHUTOKI_DATA_DIR'] && !dataDir.real
if (ISOLATED) process.env['SHUTOKI_ISOLATED'] = '1'
if (!app.isPackaged && !dataDir.real) console.warn('Datos de desarrollo (los reales no se tocan):', dataDir.dir)
app.setAppUserModelId(APP_ID) // agrupa la app en la barra de tareas de Windows con su propio icono
registerMockupScheme() // debe registrarse antes de que la app esté lista
registerNoteScheme()
registerVideoScheme()

/**
 * Windows toma el nombre y el icono de las notificaciones del acceso directo del menú Inicio que tenga este AppUserModelId.
 * El instalador ya lo crea; en desarrollo (electron.exe) no existe y salía «Electron», así que se crea uno.
 */
function ensureStartMenuShortcut(): void {
  if (process.platform !== 'win32') return
  try {
    const root = path.join(__dirname, '../..')
    const launcher = path.join(root, 'tools', 'launch.ps1')
    const icon = path.join(root, 'resources', 'nexo.ico')
    const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Nexu.lnk')
    // accesos con nombres anteriores: se quitan para que no queden duplicados
    for (const old of ['Shutoki.lnk', 'Shutoki One.lnk', 'Umbra Workspace.lnk', 'Nexu Workspace.lnk']) fs.rmSync(path.join(path.dirname(lnk), old), { force: true })
    if (app.isPackaged) {
      // se reescribe siempre apuntando a este .exe y con el AppUserModelId: un acceso directo viejo o sin él deja el nombre e icono de «Electron» en la barra y los avisos
      shell.writeShortcutLink(lnk, 'create', { target: process.execPath, cwd: path.dirname(process.execPath), icon: process.execPath, iconIndex: 0, description: 'Nexu · Personal Intelligence Workspace', appUserModelId: APP_ID })
      return
    }
    shell.writeShortcutLink(lnk, 'create', {
      target: path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      args: `-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${launcher}"`,
      cwd: root,
      icon,
      iconIndex: 0,
      description: 'Nexu · Personal Intelligence Workspace',
      appUserModelId: APP_ID
    })
  } catch {
    /* sin permiso para escribir el acceso directo: las notificaciones salen con el nombre de Electron */
  }
}

/**
 * Identidad de los avisos de Windows (nombre e icono) registrada por AppUserModelId: no depende del acceso directo ni de la caché de iconos.
 * El icono se copia fuera de app.asar porque el sistema no puede leerlo desde ahí.
 */
function registerToastIdentity(): void {
  if (process.platform !== 'win32') return
  try {
    const src = path.join(__dirname, '../../resources/icon.png')
    const dst = path.join(app.getPath('userData'), 'toast-icon.png')
    if (fs.existsSync(src)) fs.writeFileSync(dst, fs.readFileSync(src))
    const key = `HKCU\\Software\\Classes\\AppUserModelId\\${APP_ID}`
    const add = (name: string, value: string): void => {
      execFile('reg', ['add', key, '/v', name, '/t', 'REG_EXPAND_SZ', '/d', value, '/f'], { windowsHide: true }, () => undefined)
    }
    add('DisplayName', 'Nexu')
    if (fs.existsSync(dst)) add('IconUri', dst)
  } catch {
    /* sin acceso al registro: los avisos usan el icono del acceso directo */
  }
}

let gotLock = app.requestSingleInstanceLock()
// tras «Reiniciar la aplicación» o tras actualizar (el instalador relanza con --force-run), la instancia anterior puede tardar un poco en soltar el bloqueo
const relaunched = process.argv.includes('--restarted') || process.argv.includes('--force-run')
for (let i = 0; !gotLock && relaunched && i < 50; i++) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)
  gotLock = app.requestSingleInstanceLock()
}
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', showWin)

  // Avisa una sola vez de las skills recomendadas que faltan; no instala nada sin que el usuario lo pida.
  const suggestSkills = (): void => {
    setTimeout(() => {
      const s = getDb().settings
      if (s.skillsPrompted) return
      const missing = recommendedPending()
      s.skillsPrompted = true
      commit()
      if (!missing.length) return
      notify({ kind: 'attention', title: 'Skills recomendadas para Claude', body: `Faltan ${missing.length}${missing.length > 3 ? '' : `: ${missing.join(', ')}`}. Haz click para verlas e instalarlas.`, tg: false, onClick: openSkills })
    }, 20000)
  }

  void app.whenReady().then(async () => {
    if (!TEST_MODE && !process.argv.includes('--hidden')) showSplash() // primero: lo demás tarda un poco
    if (!TEST_MODE && !ISOLATED) {
      ensureStartMenuShortcut()
      registerToastIdentity()
    }
    initDb()
    startActivityObserver()
    registerMockupProtocol()
    registerNoteProtocol()
    registerVideoProtocol()
    registerIpc()
    registerWhatsAppIpc()
    initWebviews()
    initContextMenu()
    initMeetings()
    const db = getDb()
    // los timers abiertos de una sesión anterior se cierran al último latido
    if (db.heartbeat) for (const e of db.entries) if (!e.end) e.end = Math.max(e.start, db.heartbeat)
    await auth.initAuth() // sin sesión válida el renderer solo muestra el login y el IPC rechaza todo lo demás
    createWindows()
    // sin prisa: limpia lo que dejó una comprobación aislada cortada por el cierre anterior
    setTimeout(() => void recoverSandboxes().catch(() => undefined), 8000).unref()
    if (TEST_MODE) return // sin bandeja, atajos globales, actualizador, Telegram ni sondeos periódicos
    initTray(openWhatsApp)
    applyLoginItem()
    if (!ISOLATED) initUpdater()
    globalShortcut.register('Control+Alt+N', () => {
      showWin()
      if (!auth.isSignedIn()) return
      emit('quickadd')
    })
    // los servicios que trabajan con los datos del usuario solo corren con sesión iniciada
    let servicesOn = false
    const startServices = (): void => {
      if (servicesOn) return
      servicesOn = true
      startTelegram()
      generateRecurring()
      suggestSkills()
    }
    if (auth.isSignedIn()) startServices()
    auth.onAuthChange((s) => {
      if (s.signedIn) return startServices()
      servicesOn = false
      stopTelegram()
      stopActive() // el timer no sigue contando con la sesión cerrada
      commit()
    })
    setInterval(() => {
      if (!auth.isSignedIn()) return
      db.heartbeat = Date.now()
      checkIdle()
      checkReminder()
      checkDaily()
      void pollCi()
      checkMeetings()
      checkFocusBlocks()
    }, 30000)
    setInterval(() => {
      if (auth.isSignedIn()) generateRecurring()
    }, 10 * 60 * 1000)
    setInterval(() => {
      if (activeEntry()) save()
    }, 60000)
  })

  app.on('before-quit', () => {
    lifecycle.quitting = true
  })
  app.on('will-quit', () => {
    cleanup()
    try {
      save()
    } catch {
      /* sin datos que guardar */
    }
  })
  app.on('window-all-closed', () => app.quit())
}
