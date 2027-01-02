# F3.3 — Project Intelligence

## F3.3.2 — Registro, autorización y revocación de repositorios

### Arquitectura
- `pai_projects` (F3.2) sigue siendo la **única autoridad** de permisos (`none|read|write`).
- `pai_pi_repos` (migración v5) guarda solo el estado técnico de Project Intelligence, enlazado por `project_id`. **Una fila ahí nunca autoriza nada**: cada operación revalida contra `pai_projects`.
- Módulos: `projects/repos.ts` (registro y autorización), `projects/purge.ts` (purga en dos pasos), enganches en `conversations/permissions.ts` (`setAccess`, `remove`) y `activity/index.ts` (`excludeItem`).

### Reglas de autorización (`authorize`, `authorizeForConversation`)
Se deniega si: el proyecto no existe; no hay fila de repo; hay purga pendiente; el estado es `no_access`; el acceso del proyecto es `none`; la ruta ya no es canónica o cambió de destino (proyecto vs realpath vs raíz registrada); la ubicación está prohibida; una exclusión de carpeta contiene la raíz; una exclusión de proyecto coincide con el nombre. Las exclusiones de subcarpetas se devuelven en `excludedRel` para que el indexador las salte **antes de leer**. Con conversación: además el proyecto debe estar en `effectivePermissions(conv).folders` (mínimo entre global y conversación; nunca amplía).

### Rutas
Se reutilizan `canonicalDir` y `assertAuthorizable`: rechazan relativas, `..`, UNC, `\\?\`, raíces de unidad, no-directorios, inexistentes, userData, directorios de credenciales/modelos, AppData, el home exacto y Program Files/Windows. Los junctions se resuelven con realpath. Si el destino cambia, se bloquea y se marca `no_access`; ante la duda, denegar.

### Revocación y eliminación
- Paso 1 (misma transacción que el cambio de permiso): `state='no_access'`, `purge_pending=1`, `revoked_at`.
- Paso 2: borra relaciones, elementos y archivos derivados, reinicia contadores, `purge_pending=0`.
- Si el paso 2 falla: queda bloqueado (fail-closed), el error se propaga y `recover()` (al construir el servicio y en `piRepos`) reanuda la purga.
- Eliminar un proyecto purga primero, luego borra repo, vínculos de conversación y proyecto. Nunca se tocan archivos originales.
- Exclusiones: `enforceExclusions()` purga retroactivamente (proyecto entero o prefijo de subcarpeta → estado `stale`). Quitar una exclusión no resucita nada; hay que registrar de nuevo.

### IPC y UI
Canales `personal:pi-repos`, `personal:pi-register`, `personal:pi-unregister` (tipos, `ipc.ts`, renderer). UI en `ProjectsDialog.tsx`: estado de análisis, motivo de bloqueo / purga pendiente, fecha de registro, botones «Preparar para análisis» / «Dejar de analizar». No indexa todavía.

### Migraciones
v5 se enmendó **en sitio** (columnas `purge_pending`, `revoked_at`) porque nunca se aplicó a ninguna BD real (la app instalada sigue en esquema 4).

### Pruebas
`npm run test:personal:projects` 23/23. Regresión: personal 28, context 21, activity 49, analytics 47, chat 4, convs 14, perms 12, engine 12, ipc 10, isolation 27 — todas OK. Typecheck y build OK; Playwright 15/15.

### Límites y riesgos pendientes
- `addExclusion` y `enforceExclusions` no son atómicos entre sí; `authorize` revisa exclusiones en cada uso, así que sigue siendo fail-closed.
- `memory/indexer.ts` (indexador documental) no consulta `pai_exclusions` ni `pai_projects`: PI usará su propio pipeline.
- No existen embeddings ni cachés de PI aún.
- Pendientes de F3.2.2: insignias visuales de seguridad en la UI y repetir las 7 sondas con CLI real.
