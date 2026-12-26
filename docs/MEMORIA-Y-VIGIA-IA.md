# Memoria del proyecto y vigía de novedades (integrado en Shutoki)

Rama: `feat/memoria-y-vigia-ia`. Decisiones tomadas: integrado en la app, embeddings **locales**, digest **diario**.

## Objetivo
1. **Memoria**: Shutoki indexa código, docs, notas, sesiones y decisiones, y las recupera por significado.
2. **Router**: con una sola instrucción decide qué contexto cargar y dónde mirar.
3. **Vigía**: cada día recoge novedades (IA, frameworks, IDEs, buenas prácticas, metodologías, código), filtra por relevancia y entrega un digest.

No se entrena ninguna red propia: se usa recuperación semántica (RAG) con un modelo de embeddings local.

## Restricciones del repo
- `CLAUDE.md` prohíbe llamadas periódicas a la IA y el uso de la ventana de 5 h es casi total. Por tanto:
  - Recolección, deduplicación y filtrado **sin IA** (RSS/APIs + embeddings locales).
  - **Una** llamada diaria a Haiku (`askClaude`) para resumir lo que sobrevive al filtro.
  - Tope diario configurable en Ajustes, enlazado a `usage.ts`.
- SQLite ya es `node:sqlite` (`src/main/sqlite-store.ts`): sin módulos nativos. Los vectores se guardan como BLOB y la similitud coseno se calcula en JS (suficiente para decenas de miles de fragmentos). No hace falta `sqlite-vec`.
- Embeddings locales: `@huggingface/transformers` con un modelo pequeño multilingüe (p. ej. `multilingual-e5-small`), ejecutado en un worker para no bloquear el main. Verificar que `npm run pack` lo empaqueta bien.

## Fases

### Fase 1 · Memoria
- `src/main/memory/` : `chunker.ts`, `embedder.ts` (worker), `index.ts` (almacén + búsqueda), `watcher.ts` (reindexado incremental por hash).
- Tablas propias en el mismo `.db`: `mem_chunks(id, source, path, hash, text, vec BLOB, updated)`.
- Fuentes: repos configurados, `docs/`, notas (`notes.ts`), sesiones (`sessions.ts`), issues/PR (`forge.ts`).
- Registro de decisiones: al cerrar una tarea/PR, resumen corto (Haiku, una vez por tarea) con qué, por qué y archivos tocados.
- Canales IPC: `memory:search`, `memory:remember`, `memory:status`, `memory:reindex`.
- Excluir `.env`, claves y `node_modules`.

### Fase 2 · Router de una instrucción
- Clasifica la intención (bug, feature, review, investigación) con reglas; Haiku solo si hay ambigüedad.
- Recupera K fragmentos + decisiones previas + archivos probables y los inyecta vía `context.ts` al chat.
- Muestra qué contexto cargó y por qué; 👍/👎 y correcciones reajustan pesos por fuente.

### Fase 3 · Vigía diario
- Fuentes editables en Ajustes (RSS/Atom, releases de GitHub, changelogs): Anthropic y otros proveedores de IA, Electron/React/TypeScript/Vite, IDEs (VS Code, JetBrains, Cursor), arXiv, Hacker News, blogs de buenas prácticas y metodologías.
- Perfil de interés derivado de `package.json` + código indexado + temas fijados a mano.
- Pipeline diario: descarga → dedup → puntuación por embeddings → top N → un resumen Haiku → categorías (afecta ya / oportunidad / cultura).
- Alertas urgentes (deprecación o CVE de una dependencia usada) por reglas, sin IA.
- Entrega: vista nueva «Novedades» + Telegram (`telegram.ts`). Propuestas accionables («crear issue»).

### Fase 4 · Control
- Panel: qué sabe, qué usa más; borrar/fijar memorias; poda de lo antiguo o contradicho.
- Métricas: aciertos del router, tokens/día, digests leídos.

## Convenciones al implementar
Canal IPC = tipo en `IpcChannels` → `api(...)` en `ipc.ts` → llamada desde el renderer. Textos en español. Editar con la herramienta Edit (CRLF). `npm run typecheck` antes de dar por terminado.

## Orden de entrega
1. Indexador + búsqueda semántica  2. Registro de decisiones  3. Router  4. Vigía diario + Telegram  5. Alertas  6. Panel y feedback.
