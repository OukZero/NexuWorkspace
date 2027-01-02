import { spawn, spawnSync, type ChildProcess } from 'child_process'

/** Estado de cierre compartido: distingue «cerrar la ventana» (se oculta a la bandeja) de salir de verdad. */
export const lifecycle = { quitting: false }

// Registro único de los procesos que la app lanza y gobierna (CLIs de IA, planes, comprobaciones, whisper, terminales).
// En Windows lo lanzado con `shell: true` cuelga de cmd.exe y sobrevive a la app: hay que terminar el árbol.
// Los programas que el usuario abre («Abrir proyecto») no se registran: son suyos y deben seguir vivos.
const tracked = new Set<number>()

/** Síncrono a propósito: al salir, la app no puede terminar antes de que taskkill haya recorrido el árbol. */
function killTrees(pids: number[]): void {
  if (!pids.length) return
  if (process.platform !== 'win32') {
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* ya terminó */
      }
    }
    return
  }
  spawnSync('taskkill', [...pids.flatMap((pid) => ['/pid', String(pid)]), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 })
}

export function trackPid(pid: number | undefined): void {
  if (!pid) return
  // cerrando: no se admiten ejecuciones nuevas (p. ej. una respuesta encolada que arranca al morir la anterior)
  if (lifecycle.quitting) killTrees([pid])
  else tracked.add(pid)
}

export function untrackPid(pid: number | undefined): void {
  if (pid) tracked.delete(pid)
}

export function trackChild<T extends ChildProcess>(c: T): T {
  trackPid(c.pid)
  c.once('close', () => untrackPid(c.pid))
  return c
}

/** Mata los procesos registrados junto con todo su árbol. */
export function killTracked(): void {
  killTrees([...tracked])
  tracked.clear()
}
