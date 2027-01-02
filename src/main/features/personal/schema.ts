import type { DatabaseSync } from 'node:sqlite'

/**
 * Esquema de la memoria personal. Vive en `memoria.db` con prefijo `pai_` para no tocar las tablas del
 * indexador ni `shutoki.db`. Las migraciones son aditivas e idempotentes: cada una solo ejecuta
 * `CREATE … IF NOT EXISTS` y sube `schema_version`; nunca hay DROP ni ALTER sobre tablas ajenas.
 */
export interface Migration {
  version: number
  sql: string
  /** Pasos que SQL puro no hace de forma idempotente (ALTER TABLE ADD COLUMN solo si falta). Corre tras `sql`, en la misma transacción. */
  apply?: (conn: DatabaseSync) => void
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
  },
  {
    // Fase 3.0-B: eventos de actividad de tareas, exclusiones de privacidad y procedencia en las observaciones.
    version: 2,
    sql: `
      -- Transiciones de tareas. Sin título, descripción ni comentarios: solo id, proyecto normalizado y lo que cambia.
      CREATE TABLE IF NOT EXISTS pai_task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        project TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL CHECK (type IN ('created','completed','reopened','status_changed','priority_changed')),
        from_status TEXT,
        to_status TEXT,
        from_priority TEXT,
        to_priority TEXT,
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pai_task_events_task ON pai_task_events(task_id, at);
      CREATE INDEX IF NOT EXISTS pai_task_events_at ON pai_task_events(at);
      CREATE INDEX IF NOT EXISTS pai_task_events_project ON pai_task_events(project, at);
      -- red de seguridad contra el mismo evento dos veces (el observador ya trabaja por diferencias)
      CREATE UNIQUE INDEX IF NOT EXISTS pai_task_events_once ON pai_task_events(task_id, type, at, IFNULL(from_status,''), IFNULL(to_status,''), IFNULL(from_priority,''), IFNULL(to_priority,''));
      -- Exclusiones de privacidad: lo excluido no se registra ni se usa; lo ya derivado se elimina o invalida al añadirla.
      CREATE TABLE IF NOT EXISTS pai_exclusions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL CHECK (kind IN ('project','folder','task')),
        value TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (kind, value)
      );
      -- traza de cada alta/baja y de lo que arrastró (solo contadores y la clave de la exclusión)
      CREATE TABLE IF NOT EXISTS pai_exclusion_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        exclusion_id INTEGER NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('add','remove')),
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        at INTEGER NOT NULL,
        events_deleted INTEGER NOT NULL DEFAULT 0,
        observations_deleted INTEGER NOT NULL DEFAULT 0,
        observations_staled INTEGER NOT NULL DEFAULT 0
      );
    `,
    apply: migrateObservations
  },
  {
    // Fase 3.1: resultado numérico de las observaciones derivadas (JSON solo con contadores; jamás texto de tareas).
    version: 3,
    sql: '',
    apply: (conn) => {
      const have = (conn.prepare('PRAGMA table_info(pai_observations)').all() as { name: string }[]).some((c) => c.name === 'payload')
      if (!have) conn.exec("ALTER TABLE pai_observations ADD COLUMN payload TEXT NOT NULL DEFAULT ''")
    }
  },
  {
    // Fase 3.2: conversaciones personales (sin tarea) y proyectos autorizados. Solo tablas nuevas: nada existente cambia.
    // Sin claves foráneas (la conexión no las activa): el servicio borra los hijos en la misma transacción.
    version: 4,
    sql: `
      CREATE TABLE IF NOT EXISTS pai_projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        access TEXT NOT NULL CHECK (access IN ('none','read','write')),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pai_conversations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        goal TEXT NOT NULL DEFAULT '',
        state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived')),
        autonomy TEXT NOT NULL DEFAULT 'analysis' CHECK (autonomy IN ('analysis','proposal','supervised')),
        provider TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        session_id TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        last_activity_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pai_conversations_activity ON pai_conversations(state, last_activity_at DESC);
      CREATE TABLE IF NOT EXISTS pai_conv_projects (
        conv_id TEXT NOT NULL,
        project_id INTEGER NOT NULL,
        access TEXT NOT NULL CHECK (access IN ('read','write')),
        PRIMARY KEY (conv_id, project_id)
      );
      CREATE TABLE IF NOT EXISTS pai_conv_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conv_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
        text TEXT NOT NULL,
        ts INTEGER NOT NULL,
        meta TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS pai_conv_messages_conv ON pai_conv_messages(conv_id, id);
      CREATE TABLE IF NOT EXISTS pai_conv_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conv_id TEXT NOT NULL,
        ts INTEGER NOT NULL,
        kind TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS pai_conv_events_conv ON pai_conv_events(conv_id, id);
    `
  },
  {
    // Fase 3.3: inteligencia de proyectos. Solo tablas nuevas; `pai_projects` sigue siendo la autoridad (project_id).
    // Sin claves foráneas: el servicio borra hijos en la misma transacción. Cada archivo y sus elementos se escriben
    // juntos, así una interrupción nunca deja conocimiento a medias.
    version: 5,
    sql: `
      CREATE TABLE IF NOT EXISTS pai_pi_repos (
        project_id INTEGER PRIMARY KEY,
        root TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','indexing','updated','stale','error','cancelled','no_access')),
        analyzer_version INTEGER NOT NULL DEFAULT 0,
        files_total INTEGER NOT NULL DEFAULT 0,
        files_indexed INTEGER NOT NULL DEFAULT 0,
        files_skipped INTEGER NOT NULL DEFAULT 0,
        last_started_at INTEGER NOT NULL DEFAULT 0,
        last_analysis_at INTEGER NOT NULL DEFAULT 0,
        error TEXT NOT NULL DEFAULT '',
        purge_pending INTEGER NOT NULL DEFAULT 0,
        revoked_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pai_pi_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        rel_path TEXT NOT NULL,
        hash TEXT NOT NULL DEFAULT '',
        size INTEGER NOT NULL DEFAULT 0,
        mtime INTEGER NOT NULL DEFAULT 0,
        kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('manifest','doc','code','config','other')),
        state TEXT NOT NULL DEFAULT 'indexed' CHECK (state IN ('indexed','skipped','error')),
        reason TEXT NOT NULL DEFAULT '',
        analyzer_version INTEGER NOT NULL DEFAULT 0,
        analyzed_at INTEGER NOT NULL DEFAULT 0,
        UNIQUE (project_id, rel_path)
      );
      CREATE INDEX IF NOT EXISTS pai_pi_files_kind ON pai_pi_files(project_id, kind, state);
      CREATE TABLE IF NOT EXISTS pai_pi_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        file_id INTEGER,
        type TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        line INTEGER NOT NULL DEFAULT 0,
        provenance TEXT NOT NULL CHECK (provenance IN ('code','docs','inferred','proposal','confirmed')),
        confidence REAL NOT NULL DEFAULT 1,
        version TEXT NOT NULL DEFAULT '',
        detected_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pai_pi_items_file ON pai_pi_items(file_id);
      CREATE INDEX IF NOT EXISTS pai_pi_items_lookup ON pai_pi_items(project_id, type, name);
      CREATE TABLE IF NOT EXISTS pai_pi_relations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        file_id INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('imports','exports','reexports')),
        target TEXT NOT NULL,
        resolved TEXT NOT NULL DEFAULT '',
        line INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS pai_pi_relations_file ON pai_pi_relations(file_id);
      CREATE INDEX IF NOT EXISTS pai_pi_relations_target ON pai_pi_relations(project_id, resolved);
    `
  },
  {
    // La v5 se enmendó en sitio durante el desarrollo (se añadieron `purge_pending` y `revoked_at`). Una base que aplicó la v5 antigua
    // conservaría `pai_pi_repos` sin esas columnas (`CREATE … IF NOT EXISTS` no la toca): esta migración las repone sin alterar la v5.
    version: 6,
    sql: 'SELECT 1',
    apply: (conn) => {
      const have = new Set((conn.prepare('PRAGMA table_info(pai_pi_repos)').all() as { name: string }[]).map((c) => c.name))
      if (!have.has('purge_pending')) conn.exec('ALTER TABLE pai_pi_repos ADD COLUMN purge_pending INTEGER NOT NULL DEFAULT 0')
      if (!have.has('revoked_at')) conn.exec('ALTER TABLE pai_pi_repos ADD COLUMN revoked_at INTEGER NOT NULL DEFAULT 0')
    }
  },
  {
    // F3.3.3 (descubrimiento incremental): identidad de cada pasada (`scan_id`, solo crece) y marca por archivo de la pasada que lo vio
    // (`seen_scan`; el barrido de borrados elimina lo que no la lleva). `last_started_at` ya existía: es el inicio de la última pasada.
    // Idempotente (consulta `table_info`) y sin tocar datos: las filas existentes quedan con 0.
    version: 7,
    sql: 'SELECT 1',
    apply: (conn) => {
      const cols = (t: string): Set<string> => new Set((conn.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name))
      const repos = cols('pai_pi_repos')
      // Si la tabla no existe (base manipulada) no hay nada que ampliar: no se crea aquí.
      if (repos.size && !repos.has('scan_id')) conn.exec('ALTER TABLE pai_pi_repos ADD COLUMN scan_id INTEGER NOT NULL DEFAULT 0')
      const files = cols('pai_pi_files')
      if (files.size && !files.has('discovered_at')) conn.exec('ALTER TABLE pai_pi_files ADD COLUMN discovered_at INTEGER NOT NULL DEFAULT 0')
      if (files.size && !files.has('seen_scan')) conn.exec('ALTER TABLE pai_pi_files ADD COLUMN seen_scan INTEGER NOT NULL DEFAULT 0')
    }
  },
  {
    // F3.3.4 S0 (modelo de análisis): procedencia fina de los resultados derivados. Aditiva e idempotente; no escribe ni reinterpreta filas.
    // Los defaults son los más conservadores: una fila previa queda `inferred` (nunca `observed` sin evidencia) e inválida (`valid = 0`,
    // versión de analizador 0), de modo que nada antiguo se presenta como confirmado y todo puede reconstruirse.
    // `provenance` (fuente: code/docs/…) no se toca: `origin` es un eje distinto (cómo se obtuvo el dato).
    version: 8,
    sql: 'SELECT 1',
    apply: (conn) => {
      const cols = (t: string): Set<string> => new Set((conn.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name))
      const items = cols('pai_pi_items')
      // Si la tabla no existe (base manipulada) no se crea aquí.
      if (items.size) {
        const add: [string, string][] = [
          ['origin', "TEXT NOT NULL DEFAULT 'inferred' CHECK (origin IN ('observed','derived','inferred'))"],
          ['analyzer', "TEXT NOT NULL DEFAULT ''"],
          ['analyzer_version', 'INTEGER NOT NULL DEFAULT 0'],
          ['input_hash', "TEXT NOT NULL DEFAULT ''"],
          ['item_key', "TEXT NOT NULL DEFAULT ''"],
          ['valid', 'INTEGER NOT NULL DEFAULT 0 CHECK (valid IN (0,1))'],
          ['invalid_reason', "TEXT NOT NULL DEFAULT ''"]
        ]
        for (const [name, ddl] of add) if (!items.has(name)) conn.exec(`ALTER TABLE pai_pi_items ADD COLUMN ${name} ${ddl}`)
        // Identidad estable por proyecto; las filas sin clave (anteriores) quedan fuera del índice, así que no hay conflicto posible.
        conn.exec("CREATE UNIQUE INDEX IF NOT EXISTS pai_pi_items_key ON pai_pi_items(project_id, item_key) WHERE item_key <> ''")
        // Invalidación y reconstrucción por analizador/versión.
        conn.exec('CREATE INDEX IF NOT EXISTS pai_pi_items_analyzer ON pai_pi_items(project_id, analyzer, analyzer_version, valid)')
      }
      const files = cols('pai_pi_files')
      // '' / 0 nunca coinciden con un hash o una versión reales: todo archivo existente figura como pendiente de análisis.
      if (files.size && !files.has('analysis_hash')) conn.exec("ALTER TABLE pai_pi_files ADD COLUMN analysis_hash TEXT NOT NULL DEFAULT ''")
      if (files.size && !files.has('analysis_version')) conn.exec('ALTER TABLE pai_pi_files ADD COLUMN analysis_version INTEGER NOT NULL DEFAULT 0')
    }
  },
  {
    // S1 de F3.3.4: las relaciones llevan el mismo eje de confianza que los elementos y se invalidan con ellos; y la pasada de análisis
    // tiene identidad propia (`pai_pi_analysis`), independiente de `pai_pi_repos.scan_id`, que es del descubrimiento.
    // Las relaciones previas quedan `inferred` e inválidas. La tabla de pasadas se crea solo si existe el catálogo (base manipulada).
    version: 9,
    sql: 'SELECT 1',
    apply: (conn) => {
      const cols = (t: string): Set<string> => new Set((conn.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name))
      const rel = cols('pai_pi_relations')
      if (rel.size) {
        const add: [string, string][] = [
          ['origin', "TEXT NOT NULL DEFAULT 'inferred' CHECK (origin IN ('observed','derived','inferred'))"],
          ['analyzer', "TEXT NOT NULL DEFAULT ''"],
          ['analyzer_version', 'INTEGER NOT NULL DEFAULT 0'],
          ['input_hash', "TEXT NOT NULL DEFAULT ''"],
          ['valid', 'INTEGER NOT NULL DEFAULT 0 CHECK (valid IN (0,1))'],
          ['invalid_reason', "TEXT NOT NULL DEFAULT ''"]
        ]
        for (const [name, ddl] of add) if (!rel.has(name)) conn.exec(`ALTER TABLE pai_pi_relations ADD COLUMN ${name} ${ddl}`)
        conn.exec('CREATE INDEX IF NOT EXISTS pai_pi_relations_analyzer ON pai_pi_relations(project_id, analyzer, analyzer_version, valid)')
      }
      if (cols('pai_pi_repos').size) {
        conn.exec(`
          CREATE TABLE IF NOT EXISTS pai_pi_analysis (
            pass_id INTEGER PRIMARY KEY,
            project_id INTEGER NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('running','complete','incomplete','cancelled','revoked','superseded','error')),
            started_at INTEGER NOT NULL DEFAULT 0,
            finished_at INTEGER NOT NULL DEFAULT 0,
            total INTEGER NOT NULL DEFAULT 0,
            verified INTEGER NOT NULL DEFAULT 0,
            analyzed INTEGER NOT NULL DEFAULT 0,
            stale INTEGER NOT NULL DEFAULT 0,
            missing INTEGER NOT NULL DEFAULT 0,
            skipped INTEGER NOT NULL DEFAULT 0,
            errors INTEGER NOT NULL DEFAULT 0,
            catalog_complete INTEGER NOT NULL DEFAULT 0 CHECK (catalog_complete IN (0,1)),
            error TEXT NOT NULL DEFAULT ''
          );
          CREATE INDEX IF NOT EXISTS pai_pi_analysis_project ON pai_pi_analysis(project_id, pass_id);
        `)
      }
    }
  },
  {
    // S3.5 de F3.3.4: las relaciones ganan identidad estable (`relation_key`), estado de resolución y la evidencia mínima para
    // reconciliarlas (símbolo, alias, forma, solo-tipo, detalle, clave del elemento destino y huella de la configuración de resolución).
    // Solo añade columnas e índices: no reescribe ni borra relaciones existentes (quedan con clave vacía y no entran en la unicidad).
    version: 10,
    sql: 'SELECT 1',
    apply: (conn) => {
      const rel = new Set((conn.prepare('PRAGMA table_info(pai_pi_relations)').all() as { name: string }[]).map((c) => c.name))
      if (!rel.size) return
      const add: [string, string][] = [
        ['relation_key', "TEXT NOT NULL DEFAULT ''"],
        ['status', "TEXT NOT NULL DEFAULT ''"],
        ['symbol', "TEXT NOT NULL DEFAULT ''"],
        ['alias', "TEXT NOT NULL DEFAULT ''"],
        ['detail', "TEXT NOT NULL DEFAULT ''"],
        ['form', "TEXT NOT NULL DEFAULT ''"],
        ['type_only', 'INTEGER NOT NULL DEFAULT 0'],
        ['target_key', "TEXT NOT NULL DEFAULT ''"],
        ['resolver_hash', "TEXT NOT NULL DEFAULT ''"]
      ]
      for (const [name, ddl] of add) if (!rel.has(name)) conn.exec(`ALTER TABLE pai_pi_relations ADD COLUMN ${name} ${ddl}`)
      conn.exec("CREATE UNIQUE INDEX IF NOT EXISTS pai_pi_relations_key ON pai_pi_relations(project_id, relation_key) WHERE relation_key <> ''")
      conn.exec('CREATE INDEX IF NOT EXISTS pai_pi_relations_tkey ON pai_pi_relations(project_id, target_key)')
    }
  },
  {
    // Hito 2 (inteligencia contextual): proyecto activo por ámbito, resumen arquitectónico acumulado (derivado, se invalida solo) y
    // conocimiento aprendido con su flujo supervisado (propuestas → entradas, con historial). Todo lleva `project_id` y nunca toca
    // `pai_pi_items` (los símbolos de `pi-symbols` salen de ahí) ni los hechos personales. Solo CREATE IF NOT EXISTS: idempotente.
    version: 11,
    sql: `
      CREATE TABLE IF NOT EXISTS pai_pk_active (
        scope TEXT PRIMARY KEY,
        project_id INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pai_pk_summaries (
        project_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        content TEXT NOT NULL,
        evidence_hash TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 1,
        analyzed_at INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (project_id, kind)
      );
      CREATE TABLE IF NOT EXISTS pai_pk_proposals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scope TEXT NOT NULL CHECK (scope IN ('project','personal')),
        project_id INTEGER NOT NULL DEFAULT 0,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        dedupe TEXT NOT NULL,
        origin TEXT NOT NULL CHECK (origin IN ('user','inference')),
        confidence REAL NOT NULL DEFAULT 0.5,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected')),
        conflict_with INTEGER NOT NULL DEFAULT 0,
        source_conv TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        resolved_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX IF NOT EXISTS pai_pk_proposals_dedupe ON pai_pk_proposals(scope, project_id, dedupe);
      CREATE INDEX IF NOT EXISTS pai_pk_proposals_status ON pai_pk_proposals(status, project_id);
      CREATE TABLE IF NOT EXISTS pai_pk_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','superseded')),
        proposal_id INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pai_pk_entries_project ON pai_pk_entries(project_id, status);
      CREATE TABLE IF NOT EXISTS pai_pk_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id INTEGER NOT NULL DEFAULT 0,
        proposal_id INTEGER NOT NULL DEFAULT 0,
        project_id INTEGER NOT NULL DEFAULT 0,
        action TEXT NOT NULL,
        old_text TEXT NOT NULL DEFAULT '',
        new_text TEXT NOT NULL DEFAULT '',
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS pai_pk_history_entry ON pai_pk_history(entry_id);`
  }
]

const OBS_COLUMNS: [string, string][] = [
  ['identity', 'TEXT'],
  ['scope_kind', "TEXT NOT NULL DEFAULT 'global' CHECK (scope_kind IN ('global','project','folder','task'))"],
  ['scope_value', "TEXT NOT NULL DEFAULT ''"],
  ['provenance', "TEXT NOT NULL DEFAULT 'manual' CHECK (provenance IN ('manual','derived'))"],
  ['input_hash', "TEXT NOT NULL DEFAULT ''"],
  ['algo_version', 'INTEGER NOT NULL DEFAULT 0'],
  ['validity', "TEXT NOT NULL DEFAULT 'active' CHECK (validity IN ('active','stale','superseded'))"],
  ['updated_at', 'INTEGER NOT NULL DEFAULT 0']
]

/**
 * Amplía `pai_observations` sin perder filas. Idempotente (también se re-ejecuta al restaurar una copia de la fase 1).
 * Los duplicados (misma métrica, ámbito y periodo) NO se borran: la más reciente conserva la identidad y las demás pasan a
 * `superseded` con otra identidad; el recuento queda en `pai_meta` para que no sea silencioso.
 */
function migrateObservations(conn: DatabaseSync): void {
  const have = new Set((conn.prepare('PRAGMA table_info(pai_observations)').all() as { name: string }[]).map((c) => c.name))
  for (const [name, ddl] of OBS_COLUMNS) if (!have.has(name)) conn.exec(`ALTER TABLE pai_observations ADD COLUMN ${name} ${ddl}`)
  conn.exec('UPDATE pai_observations SET updated_at = created_at WHERE updated_at = 0')
  const rows = conn
    .prepare("SELECT id, metric, scope_kind, scope_value, period_start, period_end FROM pai_observations WHERE identity IS NULL AND provenance = 'manual' ORDER BY created_at DESC, id DESC")
    .all() as { id: number; metric: string; scope_kind: string; scope_value: string; period_start: number; period_end: number }[]
  const seen = new Set((conn.prepare('SELECT identity FROM pai_observations WHERE identity IS NOT NULL').all() as { identity: string }[]).map((r) => r.identity))
  const set = conn.prepare('UPDATE pai_observations SET identity = ?, validity = ? WHERE id = ?')
  let dups = 0
  for (const r of rows) {
    const key = `${r.metric}|${r.scope_kind}|${r.scope_value}|${r.period_start}|${r.period_end}`
    if (seen.has(key)) {
      set.run(`${key}#dup${r.id}`, 'superseded', r.id)
      dups++
    } else {
      seen.add(key)
      set.run(key, 'active', r.id)
    }
  }
  if (dups) conn.prepare("INSERT OR REPLACE INTO pai_meta (key, value) VALUES ('observations_duplicates_v2', ?)").run(String(dups))
  // identidad única solo donde existe: las observaciones nuevas de la fase 1 se crean sin identidad y no se ven afectadas
  conn.exec('CREATE UNIQUE INDEX IF NOT EXISTS pai_observations_identity ON pai_observations(identity) WHERE identity IS NOT NULL')
  conn.exec('CREATE INDEX IF NOT EXISTS pai_observations_scope ON pai_observations(scope_kind, scope_value)')
}

// Hito 8: cerebro central. Aditiva: no altera tablas ni filas anteriores.
MIGRATIONS.push({
  version: 12,
  sql: `
    CREATE TABLE IF NOT EXISTS pai_knowledge (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('solution','recommendation')),
      title TEXT NOT NULL,
      text TEXT NOT NULL,
      project TEXT NOT NULL DEFAULT '',
      repo_id INTEGER NOT NULL DEFAULT 0,
      task_id TEXT NOT NULL DEFAULT '',
      conv_id TEXT NOT NULL DEFAULT '',
      origin TEXT NOT NULL CHECK (origin IN ('user','model','derived','external')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected','obsolete')),
      confidence REAL NOT NULL DEFAULT 0.5,
      evidence TEXT NOT NULL DEFAULT '{}',
      terms TEXT NOT NULL DEFAULT '[]',
      dedupe TEXT NOT NULL UNIQUE,
      supersedes INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pai_knowledge_status ON pai_knowledge(status, project, updated_at);
    CREATE TABLE IF NOT EXISTS pai_knowledge_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      knowledge_id INTEGER NOT NULL,
      at INTEGER NOT NULL,
      action TEXT NOT NULL,
      old_text TEXT NOT NULL DEFAULT '',
      new_text TEXT NOT NULL DEFAULT '',
      old_status TEXT NOT NULL DEFAULT '',
      new_status TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS pai_knowledge_history_item ON pai_knowledge_history(knowledge_id, id);
    CREATE TABLE IF NOT EXISTS pai_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      src TEXT NOT NULL,
      dst TEXT NOT NULL,
      provenance TEXT NOT NULL CHECK (provenance IN ('verified-code','user-confirmed','derived','inferred','external-source')),
      evidence TEXT NOT NULL DEFAULT '',
      confidence REAL NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','outdated')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE (type, src, dst)
    );
    CREATE INDEX IF NOT EXISTS pai_links_src ON pai_links(src, status);
    CREATE INDEX IF NOT EXISTS pai_links_dst ON pai_links(dst, status);
    CREATE INDEX IF NOT EXISTS pai_links_type ON pai_links(type, status);
  `
})

// Hito 9: nuevos tipos de conocimiento (decisión, corrección y vulnerabilidad). SQLite no permite cambiar un CHECK, así que se
// reconstruye `pai_knowledge` conservando filas, ids y contador; historial y relaciones no se tocan.
// Sin `ALTER TABLE … RENAME`: obliga a SQLite a abrir la base temporal en la conexión viva de la app.
MIGRATIONS.push({
  version: 13,
  sql: `
    CREATE TABLE pai_knowledge_copy AS SELECT * FROM pai_knowledge;
    CREATE TABLE pai_knowledge_seq AS SELECT seq FROM sqlite_sequence WHERE name = 'pai_knowledge';
    DROP TABLE pai_knowledge;
    CREATE TABLE pai_knowledge (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN ('solution','recommendation','decision','correction','vulnerability')),
      title TEXT NOT NULL,
      text TEXT NOT NULL,
      project TEXT NOT NULL DEFAULT '',
      repo_id INTEGER NOT NULL DEFAULT 0,
      task_id TEXT NOT NULL DEFAULT '',
      conv_id TEXT NOT NULL DEFAULT '',
      origin TEXT NOT NULL CHECK (origin IN ('user','model','derived','external')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected','obsolete')),
      confidence REAL NOT NULL DEFAULT 0.5,
      evidence TEXT NOT NULL DEFAULT '{}',
      terms TEXT NOT NULL DEFAULT '[]',
      dedupe TEXT NOT NULL UNIQUE,
      supersedes INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO pai_knowledge (id, kind, title, text, project, repo_id, task_id, conv_id, origin, status, confidence, evidence, terms, dedupe, supersedes, created_at, updated_at)
      SELECT id, kind, title, text, project, repo_id, task_id, conv_id, origin, status, confidence, evidence, terms, dedupe, supersedes, created_at, updated_at FROM pai_knowledge_copy;
    DELETE FROM sqlite_sequence WHERE name = 'pai_knowledge';
    INSERT INTO sqlite_sequence (name, seq) SELECT 'pai_knowledge', seq FROM pai_knowledge_seq;
    DROP TABLE pai_knowledge_copy;
    DROP TABLE pai_knowledge_seq;
    CREATE INDEX IF NOT EXISTS pai_knowledge_status ON pai_knowledge(status, project, updated_at);
  `
})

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
    m.apply?.(conn)
    conn.prepare("INSERT OR REPLACE INTO pai_meta (key, value) VALUES ('schema_version', ?)").run(String(m.version))
    v = m.version
  }
  // Autorreparación: una base que marcó la v9/v10 con una versión anterior de esas migraciones (sin todas las columnas de
  // `pai_pi_relations`, p. ej. «alias») no las rehace sola. Sus `apply` son idempotentes, así que se repiten si faltan columnas.
  const rel = new Set((conn.prepare('PRAGMA table_info(pai_pi_relations)').all() as { name: string }[]).map((c) => c.name))
  if (rel.size && ['origin', 'analyzer', 'alias', 'resolver_hash'].some((c) => v >= (c === 'origin' || c === 'analyzer' ? 9 : 10) && !rel.has(c))) {
    for (const m of list) if ((m.version === 9 || m.version === 10) && m.version <= v) m.apply?.(conn)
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
