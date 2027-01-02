// Git para los planes (Hito 4). Sin Electron ni `allowed()` de tareas: las rutas ya las autorizó el registro de proyectos personales.
// Siempre execFile sin shell y con tiempo límite. Nunca se usa reset/clean/checkout sobre el proyecto del usuario.
import { execFile } from 'node:child_process'

export interface GitOut {
  stdout: string
  stderr: string
}

export function gitx(cwd: string, args: string[], opts: { timeout?: number; ok?: number[]; input?: string; env?: Record<string, string> } = {}): Promise<GitOut> {
  const ok = opts.ok ?? [0]
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      args,
      {
        cwd,
        timeout: opts.timeout ?? 60_000,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LC_ALL: 'C.UTF-8', ...opts.env }
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : -1) : 0
        if (err && !ok.includes(code)) {
          const msg = (stderr || stdout || '').toString().trim()
          reject(new Error((code === -1 && /ENOENT/.test(err.message) ? 'Git no está instalado o no se encuentra en el PATH.' : msg) || err.message))
          return
        }
        resolve({ stdout: stdout.toString(), stderr: stderr.toString() })
      }
    )
    if (opts.input !== undefined) {
      child.stdin?.on('error', () => {})
      child.stdin?.end(opts.input)
    }
  })
}

/** Identidad fija para los commits que hace la app en SU rama aislada (no toca la configuración del usuario). */
export const IDENT = ['-c', 'user.name=Nexu Workspace', '-c', 'user.email=workspace@localhost', '-c', 'commit.gpgsign=false']
