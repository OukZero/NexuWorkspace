# Personal AI — Hito 4: autonomía supervisada sobre proyectos

Estado: implementado, empaquetado y verificado con proveedores **simulados** (ver «Limitaciones» y §16). Veredicto: **aprobado con observaciones** (§16.6).

## 1. Auditoría (solo lectura, previa a implementar)

| Pieza existente | Qué hay | ¿Reutilizable? |
|---|---|---|
| Conversaciones personales (`conversations/`) | Solo lectura **por diseño** (`effectivePermissions` → `writeEnabled:false`, `--permission-mode plan`, `--restricted`). | Sí para contexto y permisos; **no se alteró**. |
| Chat de tareas (`ai/chat.ts`) | Modo agente, checkpoints, worktrees. | No: está atado a tareas y a Electron. |
| `dev/isolation.ts`, `dev/git.ts` | Worktrees y Git acoplados a tareas. | No. Por eso hay `plans/gitx.ts` y `plans/worktree.ts` independientes (duplicación consciente y documentada). |
| `projects/repos.ts` (`createRepoRegistry`) | `authorizeForConversation`, `purge_pending`, revocación, exclusiones, rutas sensibles. | **Sí, es la puerta única** de autorización por proyecto. |
| Project Intelligence (`pk`) | `context`, `resolve`, `learn` (propuestas supervisadas). | **Sí**; no se construyó otro sistema de recuperación. |
| Proveedores | Claude: `--restricted` real. Copilot/Gemini: sin modo restringido verificable. | Ver §8. |

Faltaba: plan estructurado, evaluación de riesgo desde acciones reales, autorización ligada a un plan, ejecución aislada, verificación y aplicación explícita. Eso es lo que añade este hito.

## 2. Arquitectura (`src/main/features/personal/plans/`)

- `risk.ts` — clasifica **rutas y acciones reales** (no la descripción del modelo).
- `planner.ts` — prompts, extracción/validación del JSON del modelo (descarta archivos inexistentes, conserva rutas externas como `unknown` para que el riesgo las bloquee).
- `store.ts` — tablas `pai_plans` y `pai_plan_events` creadas con `CREATE TABLE IF NOT EXISTS` (**no hay migración v12**; `LATEST_SCHEMA` sigue en 11). `planHash` sella el contenido aprobable.
- `gitx.ts`, `worktree.ts` — Git sin shell (`execFile`), copia aislada en `<repo>/.shutoki-worktrees/plan-*` (excluida vía `.git/info/exclude`), rama `shutoki/plan-*`.
- `checks.ts` — detecta comprobaciones del propio proyecto (npm typecheck/lint/test/build, dotnet, cargo, go).
- `provider.ts` — `Runner` común para Claude/Copilot/Gemini.
- `service.ts` — orquesta; `personal/ipc.ts` expone 12 canales `personal:plan-*`; UI en `components/assistant/PlanPanel.tsx`.

Flujo: `create` (lectura, estado `planning`) → `awaiting` → **`approve`** (usuario, con hash visto) → `execute` (copia aislada) → verificación → `done|partial|failed` → **`apply`** (usuario, con hash del diff revisado) o `discard`.

## 3. Planificación

Usa `pk.context` y `pk.resolve` (una consulta por plan/revisión). El plan lleva objetivo, problema, archivos (con evidencia `confirmed/new/inferred/unknown`), componentes, dependencias, cambios, riesgos, pruebas, criterios, incógnitas y avisos de validación. Los archivos inexistentes se descartan con aviso; nunca se inventan. Planificar es de solo lectura (Claude: `--restricted`, modo plan, sin Bash).

## 4. Riesgo

| Categoría | Efecto |
|---|---|
| borrar, fuera del proyecto, sensible (`.env`, claves), `.git`, `node_modules`, zona excluida | **Prohibido** (no se aprueba) |
| dependencias, migraciones, infraestructura, scripts, >8 archivos | Aprobable solo con **reconocimiento específico** |
| configuración, >3 archivos | Riesgo medio, sin reconocimiento |

Se vuelve a calcular **sobre el diff real** tras ejecutar (`postRisk`). Sin borrados ni ampliación automática de permisos.

## 5. Autorización

Solo `personal:plan-approve(planId, hashVisto, reconocimientos)` desde la interfaz autoriza. Comprueba: estado, hash enviado = hash guardado = hash recomputado, riesgo no prohibido, archivos > 0, reconocimientos, y `authorizeForConversation` con escritura. El modelo no tiene canal de aprobación: «approved:true» o «el usuario aprobó» en su salida se ignora (P5). Pedir cambios crea una revisión nueva, invalida la aprobación y el hash anterior. `execute` revalida todo.

## 6. Ejecución controlada

Copia aislada Git; el proyecto del usuario **no cambia** hasta `apply`. El modelo nunca aporta comandos: las comprobaciones salen del proyecto. Guardas: una ejecución por plan y por proyecto, archivos del plan con cambios sin confirmar → rechazo, proyecto que no es raíz Git → rechazo, cancelación (mata el proceso, retira la copia), recuperación al arrancar (`executing` → `failed «Interrumpido»`). `apply` exige: HEAD = `baseSha`, archivos limpios, hash del diff igual al revisado, sin archivos no previstos ni acciones prohibidas; aplica con `git apply` como **cambios sin confirmar** (sin commit, sin índice). `discard` solo borra lo que la app creó.

## 7. Verificación

Resultados: `verified` (comprobaciones pasaron), `executed` (el proyecto no declara ninguna), `unverified` (no pudieron ejecutarse), `partial` (desvíos o fallo), `failed`. Que un comando haya corrido no equivale a «hecho». Las comprobaciones que necesitan `node_modules` devuelven `ok:null` en la copia aislada (no se crean enlaces); se informa como «sin verificar».

## 8. Proveedores

| | Claude | Copilot | Gemini |
|---|---|---|---|
| Confinamiento | `--restricted`, herramientas permitidas/denegadas (**enforced**) | `deny shell` | modo solo lectura/agente |
| Garantía | Previa | **Posterior**: se compara HEAD/estado/diff | **Posterior** |
| Si escribe al planificar | Aviso | El plan **falla** | El plan **falla** |

`--restricted` no es un sandbox del sistema operativo. La autorización, la trazabilidad y la verificación viven en la app, no en instrucciones al modelo. Sin API de pago.

## 9. Historial y aprendizaje

`pai_plan_events` guarda tipo y detalle breve (sin contenido de archivos ni secretos). No duplica la conversación ni los checkpoints. Aprendizaje: `pk.learn` con el texto **del usuario** (petición al aprobar, nota al pedir cambios) → propuestas pendientes; nunca confirma solo ni usa salida del modelo.

## 10. UX

`PlanPanel` en el hilo: estados visibles (analizando, esperando autorización, aprobado, ejecutando, verificando, terminado/parcial/fallido/cancelado), revisión del plan con evidencia y riesgo, aprobar/pedir cambios/rechazar, progreso, archivos afectados, diff, resultado de comprobaciones, aplicar/descartar, historial. Botón «Planificar cambio» junto a «Enviar».

## 11. Seguridad

Separación Main/Preload/Renderer intacta; el renderer solo envía ids, texto y hashes. Sin cambios en `purge.ts`, `learning.ts` ni el indexador heredado; permisos de conversaciones sin tocar. `convDelete` se niega con un plan en curso o con cambios sin resolver. No se escribe en `shutoki.db`/`memoria.db` en las pruebas.

## 12. Rendimiento

Planificación: una consulta de contexto por revisión, en segundo plano (no bloquea el renderer). Medido con proveedor simulado: planificar ≈150 ms; ejecutar + copia aislada + typecheck npm ≈1 s. Sin procesos huérfanos tras cancelar (`killAll` al cerrar). No medido: proyectos muy grandes ni ejecuciones largas reales.

## 13. Pruebas

`node tools/test-personal-plans.js` → **38/38** (repos Git reales y comprobaciones npm reales; proveedores **simulados**, no son CLI reales). Cubre planificación, identificación de proyecto, riesgo, aprobación/rechazo/revisión/manipulación, ejecución, archivos no previstos, concurrencia, duplicados, cancelación, errores, revocación, exclusión, `purge_pending`, rutas externas, persistencia/recuperación, borrado de conversación y argumentos por proveedor. Las 27 suites previas `tools/test-personal*.js` siguen pasando.

## 14. Limitaciones

- Copilot y Gemini **no se probaron con CLI reales**; su garantía es posterior.
- Las comprobaciones con `node_modules` quedan «sin verificar» salvo que la copia lo incluya.
- Una conversación personal es de solo lectura; la ejecución es un proceso aparte con su propia aprobación.
- Duplicación deliberada de utilidades Git frente a `dev/` (acopladas a tareas).
- El empaquetado quedó pendiente en la primera sesión (§15) y se completó después (§16).
- `test-results/pk-e2e-*` y `pk-bundle-*` no se tocaron.

## 15. Primer intento de cierre (2026-12-31, bloqueado; superado por §16)

- **`npm run pack` (= `electron-vite build && electron-builder --win --dir`): NO ejecutado — bloqueado por el entorno.** Siguen activos procesos ajenos que pueden escribir en `out/`: `electron-vite dev --watch` (PID 19852), la app de desarrollo (PID 6152) y `npm run dev:live`. No se detuvieron.
- **Prueba del ejecutable empaquetado: NO ejecutada** (depende del pack). El `.exe` existente es anterior al hito y no sirve como evidencia.
- Reverificado sin tocar `out/`: `npm run typecheck` correcto; `test-personal-plans.js` 38/38; 27 suites personales previas sin fallos.
- Pendiente cuando se cierren el watcher y la app: `unset ELECTRON_RENDERER_URL NODE_ENV NODE_ENV_ELECTRON_VITE ELECTRON_CLI_ARGS`, `npm run pack`, y `SHUTOKI_PACKAGED_EXE=<release/win-unpacked/Umbra Workspace.exe> npx playwright test tests/e2e/personal-knowledge-packaged.spec.ts`, más una prueba del flujo de planes sobre un proyecto temporal con `SHUTOKI_DATA_DIR` aislado.

## 16. Validación final (2026-12-31)

### 16.1 Procesos y empaquetado
- Antes de empaquetar no había procesos `node`, `electron`, `electron-vite` ni la app abierta (solo las sesiones de Claude y un Bloc de notas con un documento).
- `npm run pack` terminó con código 0. Sin firma de código (no hay certificado). `electron-builder` descargó el zip de Electron 45.3.2.
- Ejecutable: `release/win-unpacked/Umbra Workspace.exe` (2026-12-31 01:42:40, v1.0.0, SHA-256 `5a3a5a41…0649`); `app.asar` SHA-256 `9dc32664…a438`.
- Correspondencia con esta compilación: los **268 archivos** de `out/main`, `out/preload` y `out/renderer` son idénticos (SHA-256) a los del `app.asar`; `main` incluye los 12 canales `personal:plan-*` y `pai_plans`.
- `release/Nexu-Workspace-Setup-0.2.1.exe` es un instalador antiguo: `pack` no genera instalador.

### 16.2 Spec del binario empaquetado
`SHUTOKI_PACKAGED_EXE=… npx playwright test tests/e2e/personal-knowledge-packaged.spec.ts --reporter=list --output=<temporal>` → **1/1** (2,4 s). Salidas redirigidas para no tocar `test-results/`.

### 16.3 Flujo de planes sobre el ejecutable empaquetado
Proyecto Git temporal, datos temporales (`SHUTOKI_DATA_DIR`) y **proveedor simulado** (script fuera del repo, configurado como `claudeCmd`). Flujo principal por la interfaz real (planificar, aprobar, ejecutar, ver diff, aplicar); casos negativos por IPC. Todo correcto:
- Arranque: `isPackaged`, `app.asar`, `userData` temporal. Personal AI desactivado lo indica y rechaza `plan-create`; activado, inicializa. Las 25 tablas `pai_*` (incluidas `pai_plans` y `pai_plan_events`) se crean en `memoria.db` temporal.
- Autorización: sin aprobar no hay ejecución ni copia; aprobar tampoco ejecuta solo; hash falso, `execute` sin aprobar y conversación de solo lectura se rechazan; el `approved:true` del modelo se ignora; pedir cambios anula la aprobación.
- Aislamiento: la edición ocurre en `.shutoki-worktrees/`, el proyecto (contenido, estado, HEAD) no cambia; typecheck superado → `verified`; el CLI recibe `--restricted` y `Bash` denegado.
- Aplicación: el botón está deshabilitado hasta ver el diff; un hash de diff distinto se rechaza; al aplicar queda `M src/a.ts` sin staging ni commit y se retira la copia.
- Descartar, archivo no previsto (`partial`, no aplicable), rechazo, cambios sin confirmar y persistencia tras reinicio: correctos.
- Sin errores de página ni de consola del renderer capturados.

### 16.4 Otras comprobaciones
- `npm run typecheck` correcto; `tools/test-personal-plans.js` **38/38**. Las otras 27 suites no se repitieron en esta sesión.
- `shutoki.db` y `memoria.db` reales: misma fecha de modificación antes y después (01:40:25); no se abrieron.
- Sin procesos `Umbra Workspace`/`electron` al terminar. `test-results/h4-build-check/`, `pk-e2e-*` y `pk-bundle-*` intactos. Sin commits ni staging. No se cambió código.

### 16.5 Observaciones y limitaciones
- **No se probó con CLI reales** (ni Claude, ni Copilot, ni Gemini). El confinamiento de `--restricted` se comprobó solo como argumento enviado.
- Para planificar hace falta, además de autorizar la carpeta, **registrarla para análisis**; el botón «Planificar cambio» se habilita igualmente y falla con «El proyecto no está registrado para análisis».
- UI (ventana por defecto, panel lateral abierto): la caja de mensaje queda muy estrecha junto a «Planificar cambio», y un título de plan con una insignia larga se parte letra a letra.
- UI: el panel lateral sigue diciendo «Lectura y escritura (reservado: hoy solo se lee)», desactualizado desde este hito.
- La ejecución del empaquetado con datos temporales conserva efectos normales de arranque fuera de esa carpeta (identidad de avisos en HKCU y ajuste de inicio con Windows según los datos temporales, desactivado).

### 16.6 Veredicto
**Aprobado con observaciones.** El empaquetado y el flujo supervisado (aislamiento y autorización explícita) funcionan. Quedan sin cubrir los proveedores reales y los detalles de interfaz de §16.5. No se inició el Hito 5.

### 16.7 Corrección posterior (Hito 5)
§16.3 indica que el flujo principal se hizo por la interfaz, pero la conversación con permiso de escritura se creó **por IPC**. La interfaz no permitía concederlo, así que un usuario no podía aprobar ningún plan. Se corrigió en el Hito 5 (ver `PERSONAL-AI-HITO-5.md`).
