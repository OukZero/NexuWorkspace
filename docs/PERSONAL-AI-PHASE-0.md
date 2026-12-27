# Personal AI — Fase 0: preparación e inventario

Solo lectura: no se ha modificado código, tareas, proyectos ni datos. Todo lo que sigue se verificó contra el código actual de la rama `feat/memoria-y-vigia-ia`.

## 1. Componentes verificados

| Componente | Archivo | Estado verificado |
|---|---|---|
| Memoria semántica | `src/main/features/memory/{indexer,store,embedder}.ts` | Operativa. Embeddings locales (`Xenova/multilingual-e5-small`, q8, 384 dim) en el proceso main; búsqueda híbrida 0.6 vector / 0.4 palabras clave. |
| Almacén `memoria.db` | `memory/store.ts` | SQLite aparte (`node:sqlite`, WAL) en `userData`. Escritura atómica por archivo. |
| Router de instrucciones | `memory/router.ts` + `memory:route` | Existe, pero solo lo usa la vista Memoria. |
| Vigía de novedades | `memory/news.ts` | Operativo; una llamada diaria a Haiku. |
| Asistente (Ctrl+J) | `features/ai/assistant.ts`, `renderer/components/layout/Assistant.tsx` | Operativo; ver §1.1. |
| Chat con Claude | `features/ai/chat.ts` | Lanza el CLI `claude -p` en stream-json. No hay SDK ni `ANTHROPIC_API_KEY` en `src`. |
| Estado de la app | `db.ts`, `sqlite-store.ts` | `shutoki.db` con tablas `key/ord/data(JSON)`. |

### 1.1 Asistente y aprobación (verificado)
- `planAssistant(text)` (`assistant.ts`) llama a `askClaude` con el modelo más barato y recibe JSON.
- `validate()` acepta solo una lista cerrada: `open_view, create_task, set_status, start_timer, stop_timer, create_note, block_time, launch_env, open_web, read_page, send_prompt`. Máximo 6 acciones; las inválidas se descartan y se avisa.
- Canales: `assistant:plan` y `assistant:read` (`features/ai/ipc.ts:33-34`). **El plan no ejecuta nada**: la ejecución (`execute()`, `Assistant.tsx:14`) ocurre en el renderer, tras pulsar «Ejecutar». Solo las acciones sin efecto (p. ej. abrir una vista) se ejecutan sin confirmar (`Assistant.tsx:86`).
- No hay acceso a archivos ni comandos libres. `send_prompt` pasa por el chat normal y por `permissions.ts`.

### 1.2 Claude Code CLI
- Se invoca con `Settings.claudeCmd`; flags en `chat.ts:741-779`. `childEnv.ts` retira `GH_TOKEN` del entorno hijo. No se tocan credenciales.

## 2. Componentes reutilizables
- `askClaude()` (`summary.ts`): llamada de fondo con Haiku por defecto → base para cualquier análisis de Personal AI.
- `memory.query()` / `memory:search`: recuperación ya lista; falta conectarla al chat.
- `remember()` y `memoria://…`: documentos virtuales para guardar conocimiento propio sin tablas nuevas.
- `recordTask()`: registro de decisiones al cerrar tarea.
- `kv` de `memoria.db` y `metrics`: configuración y contadores.
- `buildExport/applyImport`: exportación e importación (formato `nexu-memory` v1).
- `notify()` / `broadcast()`: avisos al usuario y eventos al renderer.
- Patrón «plan → confirmar → ejecutar» del asistente.

## 3. Limitaciones encontradas
1. **La memoria no está conectada al chat**: `chat.ts` y `assistant.ts` no la consultan (grep sin coincidencias).
2. **`memoria.db` no entra en las copias de seguridad.** Las copias diarias (`VACUUM INTO backups/shutoki-<día>.db`, `sqlite-store.ts:112-116`) y la instantánea previa a importar (`replaceDb` → `snapshot('pre-importacion')`) cubren solo `shutoki.db`. La memoria se puede reconstruir reindexando, pero los textos de `remember`, los votos y el histórico del vigía se perderían. Mitigación existente: la exportación manual.
3. **Sin versionado de esquema** en ninguna de las dos bases: `shutoki.db` migra por `normalize()` al leer; `memoria.db` solo usa `CREATE TABLE IF NOT EXISTS`.
4. **Sin eventos formales**: no hay bus de eventos de tareas/sesiones/proyectos (ver §6).
5. El modelo de embeddings aún no está descargado en la carpeta real del usuario (primera indexación lo descarga).
6. La exportación no está cifrada.
7. Ruido del vigía sin resolver (Simon Willison, releases `plugin-legacy` de Vite, alphas de Node).
8. Sin verificar en la app real: migración `SEED_VERSION` con config previa, detección de stack, indexado real de chats/arquitecturas, import/export, votos y registro de decisiones.

## 4. Tablas existentes de `memoria.db`
| Tabla | Columnas |
|---|---|
| `files` | `path` PK, `hash`, `source`, `updated` |
| `chunks` | `id` PK autoinc, `path`, `source`, `ord`, `text`, `vec` BLOB; índice `chunks_path` |
| `roots` | `path` PK (carpetas manuales) |
| `kv` | `key` PK, `value` |
| `metrics` | `key` PK, `n` |
| `feedback` | `path` PK, `vote`, `ts` |
| `news_items`, `news_digests` | creadas desde `news.ts` mediante `memDb` |

`shutoki.db` (no se debe tocar): `tasks, entries, groups, usage, notifications, focusBlocks, architectures, diagrams, chats, kv`.

## 5. Fuentes de información disponibles
- Carpetas de tareas (`folder`, `branchDir`), `roots` manuales y carpeta `notes`.
- Chats (`chat://<id>`, ≤60 000 caracteres, mensajes ≤2000, sin mensajes de sistema, mínimo 2 líneas).
- Arquitecturas (`memoria://arq-<id>`), texto recordado, decisiones por tarea (`memoria://tarea-<id>`).
- Código, docs e infraestructura (extensiones listadas en `indexer.ts`; límite 200 KB por archivo).
- Notas de sesión (`task.sessions`) y transcripts de Claude en `~/.claude/projects/*.jsonl` (los lee `summary.ts`; **no están indexados**).
- Noticias (feeds y releases de GitHub) en `news_items`.

## 6. Eventos disponibles
| Evento | Dónde | Notas |
|---|---|---|
| Tarea → `done` | `tasks/ipc.ts:22-26` (`task:save`) y `dev/ci.ts:143-148` (PR fusionado) | Ambos llaman a `recordTask` en segundo plano. Único gancho real de ciclo de vida de tareas. |
| Chat cerrado | `ai/ipc.ts` `chat:close` | Dispara la nota de sesión automática si `autoSessionNotes` y `autoAiAllowed`. |
| Cambio de estado | `commit()` → `broadcast('state', db)` (`db.ts:147`) | Solo al renderer; sin suscripción para main. |
| Fin de respuesta de chat | `chat.ts:578` (`notify`) | Aviso, no evento. |
| Cambios de PR/CI | `ci.ts:113-153` | Solo notificaciones. |
| Proyectos | — | **No hay entidad «proyecto»**: es un campo de texto `task.project`. Sin eventos propios. |

## 7. Copias de seguridad y recuperación
- `shutoki.db`: copia diaria (`backups/shutoki-<día>.db`, tras la primera escritura del día) y `snapshot(label)`; `data:backups` abre la carpeta. Importar JSON (`replaceDb`) guarda antes `pre-importacion`.
- `memoria.db`: sin copia automática (limitación 2). Recuperación = reindexar + importar exportación.

## 8. Cómo añadir tablas sin riesgo
- Solo en `memoria.db` (nunca en `shutoki.db`, cuyo esquema genérico `key/ord/data` y `normalize()` no deben tocarse).
- `CREATE TABLE IF NOT EXISTS` con prefijo propio (p. ej. `pai_`), en el mismo bloque de `store.ts` o en un módulo nuevo que use `memDb`, como ya hace `news.ts`.
- Añadir `kv['schema_version']` para migraciones futuras; nunca `ALTER` ni `DROP` de tablas existentes.
- Las tablas nuevas deben quedar fuera de `EXPORTABLE`/`clearAll` salvo decisión explícita (`clearAll` hoy vacía `files/chunks`; revisar que no arrastre tablas nuevas).
- Tomar un `VACUUM INTO` de `memoria.db` antes de la primera migración.

## 9. Riesgos de migración
| Riesgo | Impacto | Mitigación |
|---|---|---|
| Cambiar `FORMAT` del indexer | Reindexado completo | No tocarlo; cambiar solo con motivo. |
| Cambiar modelo/dimensión de embeddings | Importaciones antiguas rechazadas | Mantener `multilingual-e5-small`. |
| Tablas nuevas en `shutoki.db` | `normalize()` y diff por snapshot pueden descartarlas | No hacerlo. |
| Pérdida de `memoria.db` | Votos, `remember`, histórico del vigía | Añadir copia diaria (Fase 1). |
| Llamadas periódicas a IA | Consumo de la ventana de 5 h | Mantener Haiku y una llamada/día; sin polling. |
| Índice de transcripts | Mucho volumen y datos sensibles | Aplicar `redact` y exclusiones antes. |

## 10. Estrategia de privacidad
Vigente (`indexer.ts`):
- Nombre de archivo excluido por `SECRET = /(^\.env)|\.(pem|key|pfx|p12|crt)$|secret|credential|id_rsa|token/i`.
- `SKIP_DIRS`: `node_modules, .git, out, dist, build, release, coverage, .next, .cache, .tmp-emb, playwright-report, test-results`; sin `.tfvars`/`.tfstate`, sin lockfiles, sin symlinks, profundidad ≤12.
- `redact()` enmascara bloques de clave privada, claves AWS (`AKIA|ASIA…`) y `password|secret|token|api_key|…` seguidos de `:`/`=` y ≥6 caracteres. Se aplica también al texto de chats.
- Todo es local; solo la llamada a Haiku (resumen del vigía/asistente) sale vía el CLI, y solo con títulos de noticias o la instrucción del usuario.

Huecos y propuesta para la Fase 1:
1. Lista de exclusión por carpeta/proyecto configurable.
2. Redacción de emails y otros datos personales en chats/transcripts.
3. Regex `SECRET` demasiado amplia (excluye archivos legítimos con «token»); afinarla.
4. `.html` se indexa como código (arrastra maquetas de `docs/v2`).
5. Exportación sin cifrar: ofrecer contraseña opcional.
6. Nunca leer credenciales de Claude (cookies/tokens); usar solo el CLI.
7. Regla firme: no enviar a servicios externos datos del usuario ni de proyectos; solo se envía lo mínimo al CLI.

## 11. Archivos a modificar en la siguiente fase (previsión)
- `memory/store.ts`: tablas `pai_*` y `schema_version`; copia diaria de `memoria.db`.
- `memory/indexer.ts`: exclusiones por proyecto, `redact` ampliado, `SECRET` afinada, `.html`.
- `features/ai/chat.ts` (y, si procede, `assistant.ts`): inyectar contexto de `memory.query` mediante `--append-system-prompt-file`.
- `memory/ipc.ts` + `shared/types.ts` (`IpcChannels`) + renderer: nuevos canales (tres a la vez).
- `tasks/ipc.ts` / `dev/ci.ts`: solo si se centraliza el gancho de cierre de tarea.
- `renderer/components/…` (vista Memoria) y `docs/`.

## 12. Diferencias respecto a la auditoría
1. El mapa de `CLAUDE.md` está desactualizado: `src/main/ipc.ts` tiene ~172 líneas, los handlers viven en `features/*/ipc.ts` y `chat.ts` está en `features/ai/`.
2. La auditoría hablaba de «copias» en general: en realidad cubren solo `shutoki.db`, no `memoria.db`.
3. La auditoría no distinguía entre el plan (main) y la ejecución (renderer) del asistente; la aprobación vive en el renderer.
4. Las exclusiones de privacidad existen y son más concretas de lo descrito (regex y listas exactas en §10), pero sin lista por proyecto ni redacción de PII.
5. «Proyecto» no es una entidad: solo `task.project` (texto).
6. Los transcripts de `~/.claude/projects` se leen para notas de sesión pero no se indexan.

---
**Fase 1 no iniciada: queda a la espera de tu aprobación.**
