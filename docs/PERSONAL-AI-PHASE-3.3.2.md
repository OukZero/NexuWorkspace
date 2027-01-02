# F3.3.2 — Registro de repositorios, autorización y revocación

## Arquitectura
- `pai_projects` sigue siendo la única autoridad de permisos. `pai_pi_repos` guarda solo estado técnico de Project Intelligence (estado, contadores, `purge_pending`, `revoked_at`) y **nunca autoriza**.
- `projects/repos.ts`: registro (`register`, `unregister`, `list`), autorización efectiva (`authorize`, `authorizeForConversation`), `recover()` y `enforceExclusions()`.
- `projects/purge.ts`: purga en dos pasos con fail-closed (`markPurge` → `purgeKnowledge`).

## Reglas de autorización (se evalúan en cada operación, en Main)
Proyecto existente y autorizado → acceso global ≥ lectura → sin purga pendiente → repo registrado y no `no_access` → ruta canónica igual a `pai_projects.path` y a `repo.root` → guarda de ubicaciones sensibles → sin exclusiones. Una conversación solo puede recortar (mínimo entre global y conversación). Cualquier duda deniega.

## Purga
1. Transacción: `state='no_access'`, `purge_pending=1`, `revoked_at`.
2. Borrado de relaciones, elementos y archivos; `purge_pending=0`.
Si el paso 2 falla, el repo queda bloqueado con error visible y `recover()` (al arrancar y al listar) lo reintenta. Eliminar el proyecto hace lo mismo y después borra repo, vínculos de conversación y proyecto. Nunca se tocan los archivos originales. No existen embeddings de PI.

## Exclusiones
Retroactivas: `excludeItem` llama a `enforceExclusions()`; `authorize` además las comprueba al leer. Una exclusión de subcarpeta purga solo ese prefijo (con límite de directorio) y marca el índice como `stale`.

## IPC y UI
`personal:pi-repos`, `personal:pi-register`, `personal:pi-unregister`. En `ProjectsDialog` cada proyecto muestra «Análisis: estado», motivo de bloqueo o purga pendiente, fecha de registro y botón «Preparar para análisis» / «Dejar de analizar».

## Migraciones
v5 (F3.3.1) se editó in situ para añadir `purge_pending` y `revoked_at`: no se había aplicado a ninguna base real (la real sigue en v4).

## Decisiones, límites y riesgos
- Parser: `@babel/parser` (TS 7 no tiene API de compilador JS).
- El indexador documental antiguo (`memory/indexer.ts`) no consulta `pai_exclusions` ni `pai_projects`: hallazgo abierto, no corregido. PI usa su propio pipeline.
- Restaurar un backup no llama a `enforceExclusions` (se compensa en `authorize` y `piRepos`).
- Pendientes: insignias de UI de F3.2.2 y sondas con CLI real.
- No se indexa nada todavía.

## Pruebas
`npm run test:personal:projects` (23): registro, rutas, junctions, cambio de destino, permisos, conversaciones, revocación, fallo e interrupción de purga, eliminación sin huérfanos, exclusiones, persistencia, `shutoki.db` intacta.
