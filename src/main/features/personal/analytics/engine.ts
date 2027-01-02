import type { DatabaseSync } from 'node:sqlite'
import { type TaskRef, SCRUBBED, isExcluded, listExclusions, normProject } from '../activity/exclusions'
import { ALGO_VERSION, DEFAULT_THRESHOLDS, type Ev, METRIC_NAMES, METRICS, type Thresholds, completed, confidenceOf, describe, distribution, eventKey, flow, identityOf, inputHash, nextWeek, temporal, weekStart } from './metrics'

/**
 * Motor determinista de observaciones personales (F3.1). Lee `pai_task_events` de `memoria.db`, aplica las exclusiones ANTES
 * de calcular y guarda resultados estadísticos semanales en `pai_observations` (procedencia `derived`). No usa IA, no crea
 * hechos, no recomienda ni actúa, y no toca `shutoki.db`. Recibe la conexión y las tareas por dependencia: se prueba con bases temporales.
 *
 * Garantías:
 *  - idempotente: con las mismas entradas y la misma versión del algoritmo no escribe nada;
 *  - una sola transacción por ejecución: si algo falla se revierte todo y la app sigue;
 *  - una versión nueva del algoritmo crea filas nuevas y deja las anteriores como `superseded`, nunca las pisa;
 *  - una fila `stale` solo vuelve a `active` con `recompute()` (que valida las exclusiones de nuevo), jamás con `refresh()`.
 */
export interface AnalyticsDeps {
  conn: () => DatabaseSync
  /** ¿Personal AI activado? Desactivado: ni se lee ni se escribe. */
  enabled: () => boolean
  /** Tareas actuales con sus carpetas candidatas. Si lanza, no se calcula nada (no se puede verificar la procedencia). */
  tasks: () => TaskRef[]
  now?: () => number
  thresholds?: Partial<Thresholds>
  /** Etiqueta de la zona horaria que entra en el hash; el cálculo usa la hora local del proceso. */
  tz?: () => string
  onError?: (e: Error) => void
}

export interface RunResult {
  status: 'ok' | 'disabled' | 'busy' | 'error'
  created: number
  updated: number
  unchanged: number
  reactivated: number
  /** Observaciones vigentes que ya no tienen datos que las respalden: pasan a `stale` y se vacían. */
  invalidated: number
  /** Filas de una versión anterior del algoritmo que pasan a `superseded`. */
  superseded: number
  /** Filas `stale` que no se tocaron porque la ejecución no era un recálculo explícito. */
  skippedStale: number
  /** Eventos descartados antes de calcular. */
  dropped: { duplicates: number; excluded: number; unverified: number }
  error?: string
}

export interface DerivedObservation {
  id: number
  metric: string
  scopeKind: 'global' | 'project'
  scopeValue: string
  periodStart: number
  /** Exclusivo: el lunes siguiente. */
  periodEnd: number
  sampleSize: number
  confidence: number
  validity: 'active' | 'stale' | 'superseded'
  algoVersion: number
  inputHash: string
  description: string
  payload: Record<string, unknown> | null
  createdAt: number
  updatedAt: number
}

export interface Readiness {
  weeksWithData: number
  sufficientWeeks: number
  totalEvents: number
  /** ¿Hay base para que una fase posterior compare periodos? No convierte nada en «patrón». */
  sufficient: boolean
  thresholds: Thresholds
}

const empty = (status: RunResult['status']): RunResult => ({ status, created: 0, updated: 0, unchanged: 0, reactivated: 0, invalidated: 0, superseded: 0, skippedStale: 0, dropped: { duplicates: 0, excluded: 0, unverified: 0 } })

interface Item {
  identity: string
  metric: string
  kind: 'global' | 'project'
  value: string
  ps: number
  pe: number
  sample: number
  hash: string
  payload: string
  description: string
  confidence: number
}

export function createAnalytics(deps: AnalyticsDeps) {
  const now = deps.now ?? Date.now
  const th: Thresholds = { ...DEFAULT_THRESHOLDS, ...deps.thresholds }
  const tz = (): string => deps.tz?.() ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''
  let busy = false
  let lastLog = 0

  const fail = (e: unknown): string => {
    const err = e instanceof Error ? e : new Error(String(e))
    const t = now()
    if (t - lastLog >= 60_000) {
      lastLog = t
      if (deps.onError) deps.onError(err)
      else console.error('[personal] analítica:', err.message)
    }
    return err.message
  }

  /** Eventos de semanas ya cerradas, sin duplicados, de tareas verificables y fuera de toda exclusión. */
  function load(conn: DatabaseSync, t: number): { weeks: Map<number, Ev[]>; dropped: RunResult['dropped'] } {
    const dropped = { duplicates: 0, excluded: 0, unverified: 0 }
    const refs = new Map(deps.tasks().map((r) => [r.id, r]))
    const ex = listExclusions(conn)
    const rows = conn.prepare('SELECT task_id, project, type, from_status, to_status, from_priority, to_priority, at FROM pai_task_events WHERE at < ? ORDER BY at, id').all(weekStart(t)) as unknown as Ev[]
    const seen = new Set<string>()
    const verdict = new Map<string, boolean>() // tarea+proyecto → ¿se descarta? (evita repetir el cálculo por evento)
    const weeks = new Map<number, Ev[]>()
    for (const e of rows) {
      const k = eventKey(e)
      if (seen.has(k)) {
        dropped.duplicates++
        continue
      }
      seen.add(k)
      const ref = refs.get(e.task_id)
      if (!ref) {
        dropped.unverified++ // sin la tarea no se pueden comprobar sus carpetas: no se usa
        continue
      }
      const vk = e.task_id + '\u0001' + e.project
      let drop = verdict.get(vk)
      if (drop === undefined) {
        // se evalúa el proyecto con el que se registró el evento Y el actual de la tarea: basta con que uno esté excluido
        drop = isExcluded(ex, { ...ref, project: e.project }) || isExcluded(ex, ref)
        verdict.set(vk, drop)
      }
      if (drop) {
        dropped.excluded++
        continue
      }
      const w = weekStart(e.at)
      const list = weeks.get(w)
      if (list) list.push(e)
      else weeks.set(w, [e])
    }
    return { weeks, dropped }
  }

  function items(weeks: Map<number, Ev[]>): Item[] {
    const out: Item[] = []
    const zone = tz()
    const push = (metric: string, kind: 'global' | 'project', value: string, ps: number, pe: number, evs: Ev[], body: object): void => {
      const payload = { algo: ALGO_VERSION, tz: zone, periodStart: ps, periodEndExclusive: pe, source: { tables: ['pai_task_events'], exclusionsApplied: true, events: evs.length }, ...body }
      out.push({
        identity: identityOf(metric, kind, value, ps, pe),
        metric,
        kind,
        value,
        ps,
        pe,
        sample: evs.length,
        hash: inputHash(metric, kind, value, ps, pe, zone, evs),
        payload: JSON.stringify(payload),
        description: describe(metric, ps, pe, evs.length),
        confidence: confidenceOf(evs.length, th)
      })
    }
    for (const [ps, evs] of [...weeks].sort((a, b) => a[0] - b[0])) {
      const pe = nextWeek(ps)
      if (evs.length >= th.minWeekEvents) {
        push(METRICS.temporal, 'global', '', ps, pe, evs, { temporal: temporal(evs) })
        push(METRICS.completed, 'global', '', ps, pe, evs, { completed: completed(evs) })
        push(METRICS.projects, 'global', '', ps, pe, evs, { distribution: distribution(evs) })
        push(METRICS.flow, 'global', '', ps, pe, evs, { flow: flow(evs) })
      }
      const by = new Map<string, Ev[]>()
      for (const e of evs) if (e.project) (by.get(e.project) ?? by.set(e.project, []).get(e.project)!).push(e)
      for (const [project, list] of [...by].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
        if (list.length < th.minWeekEvents) continue
        push(METRICS.temporal, 'project', project, ps, pe, list, { temporal: temporal(list) })
        push(METRICS.completed, 'project', project, ps, pe, list, { completed: completed(list) })
        push(METRICS.flow, 'project', project, ps, pe, list, { flow: flow(list) })
      }
    }
    return out
  }

  /** `reactivate` = recálculo explícito: solo así una fila `stale` puede volver a `active` (con las exclusiones validadas en esta misma ejecución). */
  function run(reactivate: boolean): RunResult {
    if (!deps.enabled()) return empty('disabled')
    if (busy) return empty('busy')
    busy = true
    const res = empty('ok')
    try {
      const conn = deps.conn()
      const t = now()
      conn.exec('BEGIN IMMEDIATE')
      try {
        const { weeks, dropped } = load(conn, t)
        res.dropped = dropped
        const computed = items(weeks)
        const marks = METRIC_NAMES.map(() => '?').join(',')
        const have = new Map(
          (conn.prepare(`SELECT id, identity, validity, input_hash, algo_version FROM pai_observations WHERE provenance = 'derived' AND metric IN (${marks})`).all(...METRIC_NAMES) as { id: number; identity: string; validity: string; input_hash: string; algo_version: number }[]).map((r) => [r.identity, r])
        )
        const ins = conn.prepare("INSERT INTO pai_observations (metric, description, sample_size, confidence, period_start, period_end, created_at, identity, scope_kind, scope_value, provenance, input_hash, algo_version, validity, updated_at, payload) VALUES (?,?,?,?,?,?,?,?,?,?,'derived',?,?,'active',?,?)")
        const upd = conn.prepare("UPDATE pai_observations SET description = ?, sample_size = ?, confidence = ?, input_hash = ?, validity = 'active', updated_at = ?, payload = ? WHERE id = ?")
        const live = new Set<string>()
        for (const c of computed) {
          live.add(c.identity)
          const row = have.get(c.identity)
          if (!row) {
            ins.run(c.metric, c.description, c.sample, c.confidence, c.ps, c.pe, t, c.identity, c.kind, c.value, c.hash, ALGO_VERSION, t, c.payload)
            res.created++
          } else if (row.validity === 'active') {
            if (row.input_hash === c.hash) res.unchanged++
            else (upd.run(c.description, c.sample, c.confidence, c.hash, t, c.payload, row.id), res.updated++)
          } else if (row.validity === 'stale' && reactivate) {
            upd.run(c.description, c.sample, c.confidence, c.hash, t, c.payload, row.id)
            res.reactivated++
          } else if (row.validity === 'stale') res.skippedStale++
        }
        // vigentes de esta versión sin datos que las respalden (borrados, excluidos o bajo el umbral): se invalidan y se vacían
        const inval = conn.prepare("UPDATE pai_observations SET validity = 'stale', payload = '', input_hash = '', sample_size = 0, confidence = 0, description = ?, updated_at = ? WHERE id = ?")
        const sup = conn.prepare("UPDATE pai_observations SET validity = 'superseded', updated_at = ? WHERE id = ?")
        for (const [identity, row] of have) {
          if (row.validity !== 'active' || live.has(identity)) continue
          if (row.algo_version === ALGO_VERSION) (inval.run(SCRUBBED, t, row.id), res.invalidated++)
          else if (row.algo_version < ALGO_VERSION) (sup.run(t, row.id), res.superseded++) // histórico: se conserva tal cual, ya no es vigente
          // una versión MÁS NUEVA (app anterior tras actualizar) no se toca
        }
        conn.exec('COMMIT')
      } catch (e) {
        conn.exec('ROLLBACK')
        throw e
      }
      return res
    } catch (e) {
      return { ...empty('error'), error: fail(e) }
    } finally {
      busy = false
    }
  }

  const toDerived = (r: Record<string, unknown>): DerivedObservation => {
    let payload: Record<string, unknown> | null = null
    try {
      payload = r.payload ? (JSON.parse(r.payload as string) as Record<string, unknown>) : null
    } catch {
      payload = null
    }
    return {
      id: r.id as number,
      metric: r.metric as string,
      scopeKind: r.scope_kind as 'global' | 'project',
      scopeValue: r.scope_value as string,
      periodStart: r.period_start as number,
      periodEnd: r.period_end as number,
      sampleSize: r.sample_size as number,
      confidence: r.confidence as number,
      validity: r.validity as DerivedObservation['validity'],
      algoVersion: r.algo_version as number,
      inputHash: r.input_hash as string,
      description: r.description as string,
      payload,
      createdAt: r.created_at as number,
      updatedAt: r.updated_at as number
    }
  }

  return {
    /** Ejecución automática (arranque diferido y temporizador): calcula y escribe solo lo que cambió. No reactiva filas `stale`. */
    refresh: (): RunResult => run(false),
    /** Recálculo explícito (el usuario añadió una exclusión o restauró una copia): valida de nuevo y puede reactivar filas `stale`. */
    recompute: (): RunResult => run(true),

    /**
     * Consulta. Por defecto solo observaciones vigentes de la versión actual del algoritmo; el histórico (`stale`, `superseded`,
     * otras versiones) solo con `history: true`. Orden: periodo ascendente (útil para la evolución semanal).
     */
    query(f: { metric?: string; scopeKind?: 'global' | 'project'; scopeValue?: string; since?: number; until?: number; history?: boolean; limit?: number } = {}): DerivedObservation[] {
      const where = ["provenance = 'derived'"]
      const args: (string | number)[] = []
      if (f.metric) where.push('metric = ?'), args.push(f.metric)
      if (f.scopeKind) where.push('scope_kind = ?'), args.push(f.scopeKind)
      if (f.scopeValue !== undefined) where.push('scope_value = ?'), args.push(normProject(f.scopeValue))
      if (f.since !== undefined) where.push('period_start >= ?'), args.push(f.since)
      if (f.until !== undefined) where.push('period_start < ?'), args.push(f.until)
      if (f.history !== true) where.push("validity = 'active'", 'algo_version = ?'), args.push(ALGO_VERSION)
      const limit = Math.min(1000, Math.max(1, Math.floor(f.limit ?? 200) || 200))
      return (deps.conn().prepare(`SELECT * FROM pai_observations WHERE ${where.join(' AND ')} ORDER BY period_start ASC, metric ASC, scope_value ASC, id ASC LIMIT ?`).all(...args, limit) as Record<string, unknown>[]).map(toDerived)
    },

    /** ¿Hay muestra suficiente para que una fase posterior compare periodos? Solo lectura; aplica las mismas exclusiones. */
    readiness(): Readiness {
      const { weeks } = load(deps.conn(), now())
      let total = 0
      let ok = 0
      for (const evs of weeks.values()) {
        total += evs.length
        if (evs.length >= th.minWeekEvents) ok++
      }
      return { weeksWithData: weeks.size, sufficientWeeks: ok, totalEvents: total, sufficient: ok >= th.minWeeks && total >= th.minTotalEvents, thresholds: th }
    }
  }
}

export type Analytics = ReturnType<typeof createAnalytics>
