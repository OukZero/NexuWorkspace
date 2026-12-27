import type { DatabaseSync } from 'node:sqlite'

/**
 * Esquema de la memoria personal. Vive en `memoria.db` con prefijo `pai_` para no tocar las tablas del
 * indexador ni `shutoki.db`. Las migraciones son aditivas e idempotentes: cada una solo ejecuta
 * `CREATE … IF NOT EXISTS` y sube `schema_version`; nunca hay DROP ni ALTER sobre tablas ajenas.
 */
export interface Migration {
  version: number
  sql: string
}
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS pai_facts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        category TEXT NOT NULL CHECK (category IN ('profile','procedural')),
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
        status TEXT NOT NULL CHECK (status IN ('proposed','confirmed','outdated','superseded')),
        source_type TEXT NOT NULL CHECK (source_type IN ('user','conversation','inference','statistic')),
        source_id TEXT NOT NULL DEFAULT '',
        superseded_by INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      -- una sola entrada viva (propuesta o confirmada) por categoría y clave: evita duplicados sin pisar nada
      CREATE UNIQUE INDEX IF NOT EXISTS pai_facts_active ON pai_facts(category, key) WHERE status IN ('proposed','confirmed');
      CREATE INDEX IF NOT EXISTS pai_facts_status ON pai_facts(status, category);
      CREATE TABLE IF NOT EXISTS pai_fact_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fact_id INTEGER NOT NULL,
        at INTEGER NOT NULL,
        action TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        old_status TEXT,
        new_status TEXT,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS pai_fact_history_fact ON pai_fact_history(fact_id, at);
      CREATE TABLE IF NOT EXISTS pai_episodes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK (type IN ('decision','problem_solved','result','milestone','experience','session_summary')),
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        source_type TEXT NOT NULL CHECK (source_type IN ('user','conversation','inference','statistic')),
        source_id TEXT NOT NULL DEFAULT '',
        occurred_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pai_episodes_when ON pai_episodes(occurred_at);
      CREATE INDEX IF NOT EXISTS pai_episodes_type ON pai_episodes(type, occurred_at);
      -- el mismo origen no genera dos veces el mismo episodio
      CREATE UNIQUE INDEX IF NOT EXISTS pai_episodes_source ON pai_episodes(source_type, source_id, type) WHERE source_id <> '';
      CREATE TABLE IF NOT EXISTS pai_observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        metric TEXT NOT NULL,
        description TEXT NOT NULL,
        sample_size INTEGER NOT NULL CHECK (sample_size >= 0),
        confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
        period_start INTEGER NOT NULL,
        period_end INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pai_observations_metric ON pai_observations(metric, period_end);
    `
  }
]

export const latestOf = (list: Migration[]): number => list[list.length - 1].version
export const LATEST_SCHEMA = latestOf(MIGRATIONS)

const META = 'CREATE TABLE IF NOT EXISTS pai_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)'

/**
 * Versión de esquema de una base SIN escribir nada (no crea `pai_meta`): sirve también para inspeccionar una copia
 * abierta en solo lectura. 0 = sin esquema personal todavía. `schema` es `main` o el alias de una base adjunta.
 */
export function peekVersion(conn: DatabaseSync, schema = 'main'): number {
  const has = conn.prepare(`SELECT 1 AS x FROM ${schema}.sqlite_master WHERE type = 'table' AND name = 'pai_meta'`).get()
  if (!has) return 0
  const r = conn.prepare(`SELECT value FROM ${schema}.pai_meta WHERE key = 'schema_version'`).get() as { value: string } | undefined
  return r ? Number(r.value) || 0 : 0
}
export const schemaVersion = (conn: DatabaseSync): number => peekVersion(conn)

export type VersionState = 'older' | 'current' | 'newer'
export const versionState = (v: number, list: Migration[] = MIGRATIONS): VersionState => {
  const latest = latestOf(list)
  return v < latest ? 'older' : v === latest ? 'current' : 'newer'
}

/** Error explícito si la estructura es de una versión que esta app no conoce: nunca se opera a ciegas sobre ella. */
export function assertSupported(v: number, list: Migration[] = MIGRATIONS, what = 'La memoria personal'): void {
  if (versionState(v, list) === 'newer') {
    throw new Error(`${what} es de una versión más nueva (${v}) que la que soporta esta app (${latestOf(list)}); actualiza la app. No se ha modificado nada.`)
  }
}

/** ¿Hay migraciones pendientes? Sirve para respaldar antes de tocar la base. */
export const needsMigration = (conn: DatabaseSync, list: Migration[] = MIGRATIONS): boolean => versionState(peekVersion(conn), list) === 'older'

/** Aplica las migraciones pendientes SIN abrir transacción: quien llama decide el alcance (restaurar las incluye en la suya). */
export function applyMigrations(conn: DatabaseSync, list: Migration[] = MIGRATIONS): number {
  conn.exec(META)
  let v = peekVersion(conn)
  assertSupported(v, list)
  for (const m of list) {
    if (m.version <= v) continue
    conn.exec(m.sql)
    conn.prepare("INSERT OR REPLACE INTO pai_meta (key, value) VALUES ('schema_version', ?)").run(String(m.version))
    v = m.version
  }
  return v
}

/** Migra en una sola transacción: si algo falla no queda nada a medias. Idempotente. */
export function migrate(conn: DatabaseSync, list: Migration[] = MIGRATIONS): number {
  assertSupported(peekVersion(conn), list)
  conn.exec('BEGIN IMMEDIATE')
  try {
    const v = applyMigrations(conn, list)
    conn.exec('COMMIT')
    return v
  } catch (e) {
    conn.exec('ROLLBACK')
    throw e
  }
}

/**
 * Punto de entrada al arrancar el servicio: rechaza una versión futura y, si hay migraciones pendientes, llama a
 * `beforeMigrate` (la instantánea) y migra. Si `beforeMigrate` falla no se migra.
 */
export function ensureSchema(conn: DatabaseSync, beforeMigrate?: () => void, list: Migration[] = MIGRATIONS): number {
  const v = peekVersion(conn)
  assertSupported(v, list)
  if (versionState(v, list) === 'older') beforeMigrate?.()
  return migrate(conn, list)
}
