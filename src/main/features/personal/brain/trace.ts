// Qué pasó de verdad en una conversación de trabajo (Hito 9): archivos cambiados, comprobaciones ejecutadas y correcciones.
// Puro y determinista sobre la actividad de herramientas que la app ya registra; no ejecuta nada ni usa IA.
import type { Activity } from '../../../../shared/types'
import { redact } from '../../memory/redact'
import { clean } from '../context/context-builder'

export type CheckKind = 'test' | 'build' | 'typecheck' | 'lint'
export interface CheckRun {
  kind: CheckKind
  command: string
  /** null = no se puede saber (la tubería o el encadenado ocultan el resultado). */
  ok: boolean | null
  ts: number
}
export interface Correction {
  kind: CheckKind
  command: string
  error: string
  files: string[]
  ts: number
}
export interface Trace {
  files: string[]
  checks: CheckRun[]
  corrections: Correction[]
  /** Última ejecución de cada comprobación posterior al último cambio. */
  current: CheckRun[]
  /** Hubo comprobaciones, pero después se volvió a cambiar código. */
  stale: boolean
}

const KINDS: [CheckKind, RegExp][] = [
  ['typecheck', /\btypecheck\b|\btsc\b|\bmypy\b|\bpyright\b/],
  ['lint', /\beslint\b|\bruff check\b|\b(npm|pnpm|yarn) (run )?lint\b/],
  ['test', /\b(npm|pnpm|yarn) (run )?test[\w:.-]*|\bpytest\b|\bjest\b|\bvitest\b|\bplaywright test\b|\bnode (--test\b|tools[\\/]test-)|\b(mvnw?|gradlew?)(\.cmd|\.bat)? .*\b(test|verify|check)\b|\bdotnet test\b|\bcargo test\b|\bgo test\b/],
  ['build', /\b(npm|pnpm|yarn) (run )?(build|pack)\b|\b(electron-)?vite build\b|\b(mvnw?|gradlew?)(\.cmd|\.bat)? .*\b(package|install|compile|build|assemble)\b|\b(dotnet|cargo|go) build\b|\bcargo check\b/]
]
export const checkKind = (command: string): CheckKind | null => KINDS.find(([, re]) => re.test(command))?.[0] ?? null
/** `a | tail`, `a; b` o `a || true` devuelven el estado de otra cosa: no prueban que la comprobación pasara. */
const masked = (c: string): boolean => /\|\||(^|[^>&])\|(?!\|)|;/.test(c)
const NOT_RUN = /permission|denied|haven't granted|rejected|interrupted|cancel|denegad/i

export function trace(activity: Activity[]): Trace {
  const files = new Set<string>()
  const checks: CheckRun[] = []
  const corrections: Correction[] = []
  const failing = new Map<string, { run: CheckRun; error: string; files: Set<string> }>()
  let lastEdit = 0
  for (const a of [...activity].sort((x, y) => x.ts - y.ts)) {
    if (a.status === 'running') continue
    if (a.kind === 'edit' && a.status === 'ok' && a.target && redact(a.target) === a.target) {
      files.add(a.target.replace(/\\/g, '/'))
      lastEdit = a.ts
      for (const f of failing.values()) f.files.add(a.target.replace(/\\/g, '/'))
      continue
    }
    if (a.kind !== 'run') continue
    const kind = checkKind(a.target)
    if (!kind || redact(a.target) !== a.target || (a.status === 'error' && NOT_RUN.test(a.detail ?? ''))) continue
    const command = clean(a.target, 120)
    const run: CheckRun = { kind, command, ok: masked(a.target) ? null : a.status === 'ok', ts: a.ts }
    checks.push(run)
    if (run.ok === false) {
      failing.set(command, { run, error: clean(redact(a.detail ?? ''), 200), files: failing.get(command)?.files ?? new Set() })
    } else if (run.ok) {
      const f = failing.get(command)
      // solo es una corrección si entre el fallo y el acierto se cambió algo
      if (f?.files.size) corrections.push({ kind, command, error: f.error, files: [...f.files].slice(0, 12), ts: a.ts })
      failing.delete(command)
    }
  }
  const last = new Map<string, CheckRun>()
  for (const c of checks) if (c.ts >= lastEdit && c.ok !== null) last.set(c.command, c)
  return {
    files: [...files].slice(0, 40),
    checks: checks.slice(-20),
    corrections: corrections.slice(-5),
    current: [...last.values()],
    stale: !last.size && checks.some((c) => c.ok !== null && c.ts < lastEdit)
  }
}

/** Hasta dónde llegó una solución. Cada escalón exige su propia evidencia; terminar la tarea no es ninguno. */
export type Stage = 'proposed' | 'decided' | 'executed' | 'failing' | 'checked' | 'tested' | 'verified'
export const STAGE_NAME: Record<Stage, string> = {
  proposed: 'solo propuesta',
  decided: 'decidida, sin ejecución registrada',
  executed: 'cambios ejecutados, sin comprobar',
  failing: 'la última comprobación falló',
  checked: 'comprobada (compila, tipos o lint), sin pruebas',
  tested: 'pruebas superadas después del último cambio',
  verified: 'verificada (pruebas superadas y confirmada o revisada)'
}
export function stageOf(o: { executed: boolean; decided: boolean; current: { kind: CheckKind | string; ok: boolean | null }[]; approved?: boolean }): Stage {
  const ran = o.current.filter((c) => c.ok !== null)
  if (ran.some((c) => !c.ok)) return 'failing'
  if (ran.length && ran.some((c) => c.kind === 'test')) return o.approved ? 'verified' : 'tested'
  if (ran.length) return 'checked'
  return o.executed ? 'executed' : o.decided ? 'decided' : 'proposed'
}
