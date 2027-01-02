// Adaptador de proveedores para planes (Hito 4). Claude / Copilot / Gemini detrás de una misma interfaz `Runner`.
// Garantías REALES (se muestran al usuario, no se maquillan):
//  - Claude: `--restricted` + herramientas permitidas/denegadas explícitas → asegurado por el CLI (no es un sandbox del SO).
//  - Copilot y Gemini: sin modo restringido equiparable → solo se puede comprobar DESPUÉS (diff contra el alcance del plan,
//    ejecución en un worktree aislado y proyecto original intacto). La autorización y la verificación viven siempre en la app.
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { buildInvocation } from '../../ai/copilot'
import { geminiArgs, parseGeminiLine } from '../../ai/gemini'
import { RESTRICTION_FLAGS } from '../conversations/engine'

export type Provider = 'claude' | 'copilot' | 'gemini'
export type Assurance = 'enforced' | 'after-the-fact'
export const ASSURANCE: Record<Provider, Assurance> = { claude: 'enforced', copilot: 'after-the-fact', gemini: 'after-the-fact' }

export interface RunSpec {
  provider: Provider
  /** `read` = solo análisis (planificar). `edit` = editar archivos dentro de `cwd` (ejecutar un plan aprobado). */
  mode: 'read' | 'edit'
  cwd: string
  prompt: string
  addDirs: string[]
  /** Patrones de denegación de Claude (carpetas excluidas, etc.). */
  deny: string[]
  timeoutMs: number
}
export interface RunOut {
  ok: boolean
  text: string
  error: string
  cancelled: boolean
}
export interface Runner {
  run(spec: RunSpec, h: { onKill(kill: () => void): void }): Promise<RunOut>
}

const READ = ['Read', 'Glob', 'Grep', 'LS']
const EDIT = ['Edit', 'MultiEdit', 'Write']
const BLOCK_ALWAYS = ['Bash', 'WebFetch', 'WebSearch', 'Task', 'NotebookEdit']
const UNSAFE = /["%^!`\r\n\0]/
const q = (s: string): string => `"${s}"`

/** Argumentos de Claude. Lanza si una ruta no se puede pasar con seguridad al shell. */
export function claudeArgs(spec: Pick<RunSpec, 'mode' | 'addDirs' | 'deny'>): string[] {
  const bad = [...spec.addDirs, ...spec.deny].find((s) => UNSAFE.test(s))
  if (bad) throw new Error('Una ruta del proyecto tiene caracteres que no se pueden pasar con seguridad al asistente.')
  const edit = spec.mode === 'edit'
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', ...RESTRICTION_FLAGS, '--permission-mode', edit ? 'acceptEdits' : 'plan']
  args.push('--allowedTools', ...(edit ? [...READ, ...EDIT] : READ).map(q))
  args.push('--disallowedTools', ...[...BLOCK_ALWAYS, ...(edit ? [] : EDIT), ...spec.deny].map(q))
  for (const d of spec.addDirs) args.push('--add-dir', q(d))
  return args
}

interface Deps {
  spawnShell: (command: string, cwd: string) => ChildProcess
  spawnFile: (file: string, argv: string[], cwd: string) => ChildProcess
  kill: (c: ChildProcess) => void
  cmd: (p: Provider) => string
}

/** Extrae el texto final de la salida (JSONL de cualquiera de los tres CLI). */
export function collectText(provider: Provider, lines: string[]): { text: string; error: string } {
  let delta = ''
  let final = ''
  let error = ''
  for (const l of lines) {
    if (!l.startsWith('{')) continue
    let ev: Record<string, any>
    try {
      ev = JSON.parse(l)
    } catch {
      continue
    }
    if (provider === 'claude') {
      if (ev.type === 'assistant') for (const b of ev.message?.content ?? []) if (b?.type === 'text' && b.text) delta += b.text
      if (ev.type === 'result') {
        if (ev.is_error) error = String(ev.result || 'El asistente terminó con error.')
        else if (typeof ev.result === 'string' && ev.result.trim()) final = ev.result
      }
    } else if (provider === 'copilot') {
      if (ev.type === 'assistant.message_delta') delta += ev.data?.deltaContent ?? ''
      else if (ev.type === 'assistant.message' && ev.data?.content?.trim()) final = ev.data.content
    } else {
      const g = parseGeminiLine(l)
      if (g?.type === 'message' && g.role === 'assistant' && g.content) delta += g.content
      if (g?.type === 'error') error = typeof g.error === 'string' ? g.error : g.error?.message || 'Error del asistente.'
    }
  }
  return { text: (final || delta).trim(), error }
}

export function createRunner(d: Deps): Runner {
  return {
    run(spec, h) {
      return new Promise<RunOut>((resolve) => {
        let child: ChildProcess
        let stdin = ''
        try {
          if (spec.provider === 'claude') {
            child = d.spawnShell(`${d.cmd('claude')} ${claudeArgs(spec).join(' ')}`, spec.cwd)
            stdin = JSON.stringify({ type: 'user', message: { role: 'user', content: spec.prompt } }) + '\n'
          } else if (spec.provider === 'copilot') {
            const inv = buildInvocation({
              cmd: d.cmd('copilot'), prompt: spec.prompt, sessionId: null, allow: spec.mode === 'edit' ? ['write'] : [],
              deny: ['shell', ...(spec.mode === 'edit' ? [] : ['write'])], addDirs: spec.addDirs, images: []
            })
            child = d.spawnFile(inv.file, inv.argv, spec.cwd)
          } else {
            child = d.spawnShell(`${d.cmd('gemini')} ${geminiArgs({ sessionId: randomUUID(), resume: false, readOnly: spec.mode === 'read', agent: spec.mode === 'edit' }).join(' ')}`, spec.cwd)
            stdin = spec.prompt
          }
        } catch (e) {
          resolve({ ok: false, text: '', error: (e as Error).message, cancelled: false })
          return
        }
        let cancelled = false
        let done = false
        let buf = ''
        let err = ''
        const lines: string[] = []
        const kill = (): void => {
          cancelled = true
          d.kill(child)
        }
        h.onKill(kill)
        const timer = setTimeout(() => {
          err = 'Se agotó el tiempo de la ejecución.'
          d.kill(child)
        }, spec.timeoutMs)
        child.stdout?.on('data', (b: Buffer) => {
          buf += b.toString('utf8')
          let i: number
          while ((i = buf.indexOf('\n')) >= 0) (lines.push(buf.slice(0, i).trim()), (buf = buf.slice(i + 1)))
        })
        child.stderr?.on('data', (b: Buffer) => {
          err = (err + b.toString('utf8')).slice(-800)
        })
        const end = (code: number | null, spawnErr?: Error): void => {
          if (done) return
          done = true
          clearTimeout(timer)
          if (buf.trim()) lines.push(buf.trim())
          const { text, error } = collectText(spec.provider, lines)
          const missing = /ENOENT|no se reconoce|not recognized|command not found/i.test(`${spawnErr?.message ?? ''} ${err}`)
          if (cancelled) return resolve({ ok: false, text, error: 'Cancelado por el usuario.', cancelled: true })
          if (spawnErr || code !== 0 || error) return resolve({ ok: false, text, error: error || (missing ? 'El CLI del proveedor no está instalado o no está en el PATH.' : spawnErr?.message || err.trim() || `El asistente terminó con código ${code}.`), cancelled: false })
          resolve({ ok: true, text, error: '', cancelled: false })
        }
        child.on('error', (e) => end(null, e))
        child.on('close', (c) => end(c))
        child.stdin?.on('error', () => {})
        if (stdin) child.stdin?.end(stdin)
        else child.stdin?.end()
      })
    }
  }
}
