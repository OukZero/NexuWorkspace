// Comprobaciones de un plan SOLO dentro de un AppContainer de Windows (Hito 12). Aquí no existe ninguna ruta que
// ejecute código del proyecto en el equipo: si el aislamiento no está o no se puede demostrar, no se comprueba nada.
import { trackChild } from '../../../lifecycle'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { PersonalPlanCheck } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { isSensitiveFile } from '../conversations/guard'
import type { CheckDef } from './checks'

export interface CheckInput {
  /** Copia aislada del plan: lo que se comprueba. */
  work: string
  /** Proyecto autorizado: solo se leen sus dependencias ya instaladas. */
  original: string
  defs: CheckDef[]
  excludedRel: string[]
  timeoutMs: number
  onChild?: (kill: () => void) => void
  step?: (msg: string) => void
}
export interface CheckRunner {
  run(i: CheckInput): Promise<PersonalPlanCheck[]>
}

const TAIL = 1500
const MEMORY = 2 * 1024 ** 3
const PROCESSES = 48
const skipped = (d: CheckDef, why: string): PersonalPlanCheck => ({ id: d.id, label: d.label, ok: null, ms: 0, output: `No se ejecutó: ${why}` })

/** Sin ejecutor aislado no hay comprobaciones: es el valor por defecto. */
export const noSandbox = (why = 'no hay un entorno aislado disponible.'): CheckRunner => ({ run: async (i) => i.defs.map((d) => skipped(d, why)) })

const readJson = (file: string): Record<string, any> => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}
const DEP_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides']
const LOCKS = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']
const bytes = (f: string): string => {
  try {
    return fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
  } catch {
    return ''
  }
}
/** Un plan que cambia dependencias no puede comprobarse con las ya instaladas, y Nexu no instala nada. */
export function depsChanged(original: string, work: string): boolean {
  const pick = (dir: string): string => {
    const pkg = readJson(path.join(dir, 'package.json'))
    return JSON.stringify(DEP_KEYS.map((k) => pkg[k] ?? null))
  }
  return pick(original) !== pick(work) || LOCKS.some((f) => bytes(path.join(original, f)) !== bytes(path.join(work, f)))
}

function findNode(): string | null {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const f = path.join(dir.replace(/^"|"$/g, ''), 'node.exe')
    if (dir && fs.existsSync(f)) return f
  }
  return null
}

/** Copia controlada: sin .git, sin enlaces, sin archivos sensibles ni carpetas excluidas. */
function copyProject(from: string, to: string, excluded: string[], rel = ''): void {
  fs.mkdirSync(path.join(to, rel), { recursive: true })
  for (const e of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name
    const low = r.toLowerCase()
    if (['.git', 'node_modules', '.shutoki-worktrees'].includes(e.name.toLowerCase())) continue
    if (excluded.some((x) => low === x.toLowerCase() || low.startsWith(x.toLowerCase() + '/'))) continue
    if (e.isDirectory()) copyProject(from, to, excluded, r)
    else if (e.isFile() && !isSensitiveFile(r) && !/(^|\/)\.env(\.|$)/i.test(r)) fs.copyFileSync(path.join(from, r), path.join(to, r))
  }
}

const run = (file: string, args: string[], ok: (code: number) => boolean = (c) => c === 0): Promise<void> =>
  new Promise((resolve, reject) => {
    const child = execFile(file, args, { windowsHide: true, maxBuffer: 1 << 20, timeout: 600_000 }, (err, out, stderr) => {
      const code = err ? Number((err as { code?: unknown }).code ?? 1) : 0
      if (ok(code)) resolve()
      else reject(new Error((stderr || out || err?.message || `código ${code}`).slice(-400)))
    })
    trackChild(child)
  })

const BUILTIN = /^(call|cd|chdir|copy|del|dir|echo|exit|if|for|mkdir|md|move|ren|rmdir|rd|set|type|ver)$/i
/** ¿El script empieza algún paso con un programa que no existe dentro? (cmd lo dice en el idioma del equipo: se mira el disco). */
function missingTool(line: string, cwd: string, dirs: string[]): boolean {
  return line.split(/&&|\|\||&/).some((part) => {
    const word = /^\s*\(*\s*("[^"]+"|[^\s"()<>|]+)/.exec(part)?.[1]?.replace(/"/g, '')
    if (!word || BUILTIN.test(word) || /[%=]/.test(word)) return false
    return ![cwd, ...dirs].some((dir) => ['', '.exe', '.cmd', '.bat', '.com'].some((ext) => fs.existsSync(path.resolve(dir, word + ext))))
  })
}

const remove = (dir: string): void => {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch (e) {
    console.error('[personal] no se pudo borrar el entorno temporal:', (e as Error).message)
  }
}

const OWNER = 'owner.json'

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Recupera lo que dejó un cierre a mitad de una comprobación: la copia temporal del proyecto y su perfil de AppContainer.
 * Solo toca entornos propios cuyo dueño ya no existe.
 */
export async function sweepSandboxes(resources: string, tmp = os.tmpdir()): Promise<number> {
  const stale: { base: string; name: string }[] = []
  for (const entry of fs.readdirSync(tmp)) {
    if (!entry.startsWith('nexu-check-')) continue
    const base = path.join(tmp, entry)
    try {
      const owner = JSON.parse(fs.readFileSync(path.join(base, OWNER), 'utf8')) as { pid: number; name: string }
      if (!alive(owner.pid) && /^nexu\.check\.[0-9a-f]{16}$/.test(owner.name)) stale.push({ base, name: owner.name })
    } catch {
      /* sin dueño anotado (versiones anteriores o a medio crear): no se toca */
    }
  }
  const shell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  for (const s of stale) {
    const spec = path.join(s.base, 'spec-limpieza.json')
    try {
      fs.writeFileSync(spec, JSON.stringify({ action: 'delete', name: s.name }))
      await run(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(resources, 'appcontainer.ps1'), '-Spec', spec])
    } catch (e) {
      console.error('[personal] no se pudo eliminar un contenedor antiguo:', (e as Error).message)
      continue // se reintenta en el próximo arranque
    }
    remove(s.base)
  }
  return stale.length
}

/** `resources`: carpeta con appcontainer.ps1 y guard.cjs. */
export function appContainerSandbox(resources: string, tmp = os.tmpdir()): CheckRunner {
  const system = process.env.SystemRoot ?? 'C:\\Windows'
  const shell = path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = path.join(resources, 'appcontainer.ps1')

  const call = (dir: string, spec: Record<string, unknown>, onChild?: CheckInput['onChild']): Promise<string> => {
    // el JSON queda fuera de lo concedido al contenedor
    const file = path.join(dir, `spec-${randomBytes(4).toString('hex')}.json`)
    fs.writeFileSync(file, JSON.stringify(spec))
    return new Promise((resolve, reject) => {
      const c = spawn(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Spec', file], { windowsHide: true })
      // borrar el contenedor es limpieza: no se registra, o el propio cierre la cortaría
      if (spec.action !== 'delete') trackChild(c)
      let out = ''
      let err = ''
      // al morir el lanzador se cierra el job y con él todo lo que hubiera dentro
      onChild?.(() => void spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true }))
      c.stdout.on('data', (b) => (out += b))
      c.stderr.on('data', (b) => (err = (err + b).slice(-600)))
      c.on('error', reject)
      c.on('close', (code) => {
        fs.rmSync(file, { force: true })
        if (code === 0) resolve(out.trim())
        else reject(new Error(err.trim() || 'El lanzador del aislamiento falló.'))
      })
    })
  }

  return {
    async run(i) {
      const all = (why: string): PersonalPlanCheck[] => i.defs.map((d) => skipped(d, why))
      if (!i.defs.length) return []
      if (process.platform !== 'win32' || !fs.existsSync(script)) return all('este equipo no tiene el aislamiento de Windows que usa Nexu.')
      const node = findNode()
      if (!node) return all('no se encontró node.exe en el equipo.')
      const pkg = readJson(path.join(i.work, 'package.json'))
      const changed = depsChanged(i.original, i.work)
      const declares = DEP_KEYS.some((k) => Object.keys(pkg[k] ?? {}).length)
      const modules = path.join(i.original, 'node_modules')

      const base = fs.mkdtempSync(path.join(tmp, 'nexu-check-'))
      // `box` es lo único que el contenedor puede tocar; `canary` demuestra que lo demás no
      const box = path.join(base, 'box')
      const work = path.join(box, 'work')
      const name = `nexu.check.${randomBytes(8).toString('hex')}`
      let created = false
      try {
        fs.mkdirSync(work, { recursive: true })
        // quién es el dueño: si la app muere a mitad, el siguiente arranque sabe qué borrar (ver sweepSandboxes)
        fs.writeFileSync(path.join(base, OWNER), JSON.stringify({ pid: process.pid, name }))
        const sid = await call(base, { action: 'create', name })
        created = true
        if (!/^S-1-15-2-[\d-]+$/.test(sid)) return all('no se pudo crear el contenedor.')
        await run(path.join(system, 'System32', 'icacls.exe'), [box, '/grant', `*${sid}:(OI)(CI)(M)`, '/Q'])
        fs.copyFileSync(node, path.join(box, 'node.exe'))
        fs.copyFileSync(path.join(resources, 'guard.cjs'), path.join(box, 'guard.cjs'))
        // dentro no hay gestores de paquetes ni git: que un script los pida no es un fallo del código, es «sin comprobar»
        for (const tool of ['npm', 'npx', 'yarn', 'pnpm', 'git']) fs.writeFileSync(path.join(box, `${tool}.cmd`), `@echo NEXU_SANDBOX_MISSING ${tool}\r\n@exit /b 1\r\n`)
        const canary = path.join(base, 'canary.txt')
        fs.writeFileSync(canary, 'fuera')

        // entorno mínimo: ninguna variable del equipo (credenciales, tokens, perfiles) entra
        const env = (extra: Record<string, string> = {}): Record<string, string> => ({
          SystemRoot: system, ComSpec: path.join(system, 'System32', 'cmd.exe'), PATHEXT: '.COM;.EXE;.BAT;.CMD',
          PATH: [path.join(work, 'node_modules', '.bin'), box, path.join(system, 'System32')].join(';'),
          TEMP: work, TMP: work, USERPROFILE: work, APPDATA: work, LOCALAPPDATA: work, CI: '1', FORCE_COLOR: '0',
          // sin esto node intenta leer la raíz del disco, que el contenedor no puede ver
          NODE_OPTIONS: '--preserve-symlinks --preserve-symlinks-main', ...extra
        })
        const inside = async (command: string, timeoutMs: number, e = env()): Promise<{ code: number; output: string }> => {
          const output = path.join(box, 'out.txt')
          fs.rmSync(output, { force: true })
          const code = Number(await call(base, { action: 'run', sid, command, cwd: work, env: e, output, timeoutMs, memory: MEMORY, processes: PROCESSES }, i.onChild))
          let text = ''
          try {
            const size = fs.statSync(output).size
            const fd = fs.openSync(output, 'r')
            const buf = Buffer.alloc(Math.min(size, 8000))
            fs.readSync(fd, buf, 0, buf.length, size - buf.length)
            fs.closeSync(fd)
            text = buf.toString('utf8')
          } catch {
            /* sin salida */
          }
          return { code, output: text }
        }

        // se demuestra en cada ejecución: no se lee fuera y no hay red (192.0.2.1 es una dirección reservada, no existe)
        fs.writeFileSync(path.join(box, 'probe.js'), `const r={}
try{require('fs').readFileSync(${JSON.stringify(canary)});r.file='abierto'}catch(e){r.file=e.code}
require('net').connect(9,'192.0.2.1').on('connect',()=>done('abierta')).on('error',e=>done(e.code)).setTimeout(3000,()=>done('abierta'))
function done(n){r.net=n;console.log('NEXU_PROBE '+JSON.stringify(r));process.exit(0)}`)
        const probe = await inside(`"${path.join(box, 'node.exe')}" "${path.join(box, 'probe.js')}"`, 60_000)
        const proof = /NEXU_PROBE (\{.*\})/.exec(probe.output)
        const seen = proof ? (JSON.parse(proof[1]) as { file?: string; net?: string }) : {}
        if (seen.file !== 'EPERM' || seen.net !== 'EACCES') return all('no se pudo demostrar que el aislamiento restringe archivos y red.')

        i.step?.('Preparando la copia para el aislamiento')
        copyProject(i.work, work, i.excludedRel)
        let blocked = ''
        if (changed) blocked = 'el plan cambió las dependencias y Nexu no instala paquetes: compruébalo en tu proyecto.'
        else if (declares && !fs.existsSync(modules)) blocked = 'el proyecto no tiene las dependencias instaladas y Nexu no las instala.'
        else if (declares && i.defs.some((d) => d.needsModules)) {
          // robocopy: 0-7 son éxito; /XJ no sigue enlaces fuera de la carpeta
          await run(path.join(system, 'System32', 'Robocopy.exe'), [modules, path.join(work, 'node_modules'), '/E', '/XJ', '/MT:16', '/NFL', '/NDL', '/NJH', '/NJS', '/NP'], (c) => c < 8)
        }

        const results: PersonalPlanCheck[] = []
        for (const d of i.defs) {
          if (!d.needsModules || blocked) {
            results.push(skipped(d, d.needsModules ? blocked : 'esta herramienta todavía no se ejecuta aislada.'))
            continue
          }
          i.step?.(`Comprobando aislado: ${d.label}`)
          const scripts = pkg.scripts ?? {}
          const line = [scripts[`pre${d.id}`], scripts[d.id], scripts[`post${d.id}`]].filter(Boolean).join(' && ')
          const t0 = Date.now()
          // sin npm: el script se ejecuta con cmd, que hereda la salida y no necesita tuberías
          const r = await inside(`"${path.join(system, 'System32', 'cmd.exe')}" /d /s /c "${line}"`, i.timeoutMs, env({
            NODE_OPTIONS: `--preserve-symlinks --preserve-symlinks-main --require "${path.join(box, 'guard.cjs').replace(/\\/g, '/')}"`,
            npm_lifecycle_event: d.id
          }))
          const why = r.output.includes('NEXU_SANDBOX_PIPE') ? 'usa procesos con tuberías' : r.output.includes('NEXU_SANDBOX_MISSING') || (r.code > 0 && missingTool(line, work, [path.join(work, 'node_modules', '.bin'), box, path.join(system, 'System32')])) ? 'usa una herramienta que el aislamiento no tiene' : ''
          const output = redact(r.code === -1 ? `Superó el tiempo límite.\n${r.output}` : r.output).slice(-TAIL)
          results.push({ id: d.id, label: d.label, ok: why ? null : r.code === 0, ms: Date.now() - t0, output: why ? `No se pudo comprobar aislado: ${why}.\n${output}` : output })
        }
        return results
      } catch (e) {
        return all(`falló el aislamiento (${redact((e as Error).message).slice(0, 200)}).`)
      } finally {
        let gone = true
        if (created)
          await call(base, { action: 'delete', name }).catch((e) => {
            gone = false
            console.error('[personal] no se pudo eliminar el contenedor:', (e as Error).message)
          })
        // si no se pudo, queda solo la anotación del dueño para reintentarlo en otro arranque (la copia del proyecto se borra ya)
        remove(gone ? base : box)
      }
    }
  }
}
