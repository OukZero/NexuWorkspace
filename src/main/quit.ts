import { app, BrowserWindow, globalShortcut } from 'electron'
import * as chat from './features/ai/chat'
import { commit } from './db'
import { killTracked, lifecycle } from './lifecycle'
import { killPersonalRuns } from './features/personal/conversations'
import { killPtysOf } from './features/dev/pty'
import { stop as stopTelegram } from './features/telegram/service'
import { stopActive } from './features/time/timer'
import { destroyTray } from './tray'

/** Detiene todo lo que la app deja corriendo fuera de su ventana: chats, terminales, procesos de apoyo, timer y servicios. */
export function cleanup(): void {
  lifecycle.quitting = true
  // cada paso por separado: que falle uno no puede dejar procesos vivos
  // primero el registro común (síncrono, árboles enteros); después cada módulo marca lo suyo como cancelado
  const steps = [killTracked, killPersonalRuns, () => chat.killAll(), () => killPtysOf(), stopTelegram, () => globalShortcut.unregisterAll(), destroyTray]
  for (const step of steps) {
    try {
      step()
    } catch {
      /* seguir cerrando aunque algo falle */
    }
  }
}

/** Cierra la app de verdad (no a la bandeja): detiene el timer, guarda, limpia procesos y cierra todas las ventanas. */
export function quitApp(): void {
  lifecycle.quitting = true // sin esto «cerrar a la bandeja» impediría salir
  try {
    stopActive() // el timer no debe seguir contando con la app cerrada
    commit()
  } catch {
    /* sin datos que guardar */
  }
  cleanup()
  for (const w of BrowserWindow.getAllWindows()) w.destroy()
  app.quit()
  // si algo retrasa el cierre, se fuerza para que no quede ningún proceso en segundo plano
  setTimeout(() => app.exit(0), 4000).unref()
}
