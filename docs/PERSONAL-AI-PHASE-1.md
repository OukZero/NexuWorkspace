# Personal AI — Fase 1: núcleo de memoria persistente

Infraestructura independiente para guardar conocimiento sobre el usuario. **No está conectada al chat**, no analiza comportamiento ni envía nada a Claude.

## Arquitectura
```
renderer ──window.api.call('personal:*')──► personal/ipc.ts ──► personal/service.ts ──► memoria.db (tablas pai_*)
                                                   │                  ▲ validación, trazabilidad, redact
                                                   └─► personal/backup.ts (VACUUM INTO)
personal/index.ts: abre el servicio sobre memDb() (memory/store.ts), migra y respalda antes si hacía falta
```
- `service.ts` y `backup.ts` reciben la conexión: no dependen de Electron y se prueban con bases temporales.
- Reutiliza `memDb()` (no duplica `memory/store.ts`) y `redact` (movido a `memory/redact.ts`; `indexer.ts` lo reexporta).
- `shutoki.db` no se toca. Sin Drizzle, sin API de Anthropic, sin servicios externos.

## Tablas (`memoria.db`)
| Tabla | Campos |
|---|---|
| `pai_facts` | id, category (`profile`/`procedural`), key, value, confidence (0..1), status (`proposed`/`confirmed`/`outdated`/`superseded`), source_type, source_id, superseded_by, created_at, updated_at |
| `pai_fact_history` | id, fact_id, at, action, old/new value, old/new status, source_type, source_id (procedencia) |
| `pai_episodes` | id, type (`decision`, `problem_solved`, `result`, `milestone`, `experience`, `session_summary`), title, summary, source_type, source_id, occurred_at, created_at |
| `pai_observations` | id, metric, description, sample_size, confidence, period_start, period_end, created_at (solo almacenamiento) |
| `pai_meta` | key/value; `schema_version` |

Índices: único parcial `(category, key)` para recuerdos vigentes (propuesto/confirmado); único parcial `(source_type, source_id, type)` en episodios con origen; por estado, fecha, métrica e historial.

`source_type`: `user` (explícito), `conversation` (extraído), `inference` (inferido), `statistic` (calculado).

## Reglas de calidad
- Solo `user` crea recuerdos confirmados; el resto entra siempre como `proposed`, aunque se indique confianza 1.
- `confirmFact` es la única vía propuesto → confirmado (acción explícita; deja la confianza en 1 y conserva el origen).
- Duplicados por `(categoría, clave normalizada)`: mismo valor → no duplica (si el usuario repite una propuesta, se confirma); valor distinto sobre uno **confirmado** → `conflict: true`, sin cambios; sobre una propuesta → se refresca.
- **Corregir (`updateFact`)**: el valor pasa a origen `user` y el anterior queda en el historial. Si el recuerdo era una **propuesta**, la corrección la **confirma** (confianza 1 salvo que se indique otra). Decisión: corregir un valor es una decisión explícita del usuario y reutilizar `confirmed` da la protección ya existente (otro valor desde una inferencia → `conflict`, sin cambios) sin añadir un estado nuevo; la alternativa («propuesta protegida») obligaba a una migración y a que cada consumidor distinguiera dos tipos de propuesta. Cambiar solo la confianza no confirma. Defensa adicional: una propuesta que ya conste con origen `user` (datos de la versión anterior) tampoco la refresca un origen que no sea `user`.
- **Reemplazar (`replaceFact`)**: el anterior pasa a `superseded` (enlazado) y se crea el nuevo, en una transacción. Un recuerdo **confirmado** solo lo reemplaza un origen `user` (una inferencia recibe error y no cambia nada); una inferencia sí puede reemplazar una propuesta, y el nuevo entra como `proposed`. Las entradas `superseded`/`replace` del historial llevan el origen real, no `user` fijo. `deleteFact` borra recuerdo e historial.
- Se rechaza cualquier texto que `redact()` modificaría (credenciales); límites de longitud y validación de tipos.

## Canales IPC (`IpcChannels`)
`personal:status`, `personal:facts`, `personal:fact-create`, `personal:fact-confirm`, `personal:fact-update`, `personal:fact-invalidate`, `personal:fact-replace`, `personal:fact-delete`, `personal:fact-provenance`, `personal:episodes`, `personal:episode-create`, `personal:episode-delete`, `personal:observations`, `personal:observation-create`, `personal:backup`, `personal:backups`, `personal:restore`.
Correspondencia con el servicio: createFact, getFacts, confirmFact, updateFact, invalidateFact, deleteFact, createEpisode, getEpisodes, createObservation, getObservations (+ replaceFact, getProvenance, deleteEpisode). No hay interfaz de usuario todavía.

## Migraciones y versiones
`schema.ts`. **La versión vive en `pai_meta` (`key = 'schema_version'`), no en `kv`** (la Fase 0 proponía `kv`; se descartó porque `kv` es del indexador y sus claves se exportan/importan con la memoria, mientras que `pai_meta` es parte del esquema personal y viaja con sus tablas). Leer la versión no escribe (`peekVersion`).
- Tres estados respecto a la versión soportada: **anterior** (se respalda y se migra), **igual** (nada) y **posterior** (error explícito «versión más nueva…», sin tocar nada; nunca se opera sobre una estructura futura).
- Se valida al arrancar el servicio (`ensureSchema`; el error se repite en cada llamada y no se cachea) y en cada restauración (la copia y la base viva).
- Las migraciones se aplican en **una** transacción; son aditivas (`CREATE … IF NOT EXISTS`). Si `memoria.db` ya tenía datos se guarda antes una instantánea (si falla, no se migra).

## Copias de seguridad
- `VACUUM INTO` (consistente con WAL) de **toda** `memoria.db` → `%APPDATA%\mis-tareas\backups\memoria-AAAA-MM-DD.db`, junto a las de `shutoki.db`.
- Una por día; se conservan 7. Primera comprobación a los 3 min de arrancar y luego cada 6 h (sin IA).
- Crear y rotar son pasos distintos: se escribe en `.tmp`, se **verifica** (`integrity_check`) y solo entonces se renombra y se aplica la retención. Si `VACUUM INTO` o la verificación fallan, se borra el `.tmp` (sin tapar el error original) y no se elimina ninguna copia válida. Los `.tmp` huérfanos se barren antes de cada copia y no cuentan para nada.
- Instantáneas `memoria-instantanea-<ts>.db` antes de migrar y de restaurar; se conservan 5 y la que se está restaurando nunca se borra. `personal:backups` devuelve diarias e instantáneas (`kind`).
- **Restaurar** (`personal:restore <nombre>`), en este orden: (1) valida el nombre y que exista; (2) inspecciona la copia en solo lectura: íntegra, con `files` y `chunks`, y con versión de esquema soportada (una posterior se rechaza; datos `pai_*` sin versión también); (3) comprueba la versión de la base viva; (4) solo entonces guarda una instantánea de lo actual; (5) vuelca la copia **y aplica las migraciones en la misma transacción** (si algo falla, ROLLBACK: no cambia nada); (6) retención. `dropCache()` se ejecuta siempre (`finally`). Solo toca tablas presentes en ambas: una copia anterior a la Fase 1 se restaura, los datos `pai_*` actuales se conservan y se migra después de validar. Devuelve éxito solo si terminó todo.
- Procedimiento manual con la app cerrada: copiar `backups\memoria-<día>.db` sobre `memoria.db` y borrar `memoria.db-wal` y `memoria.db-shm`.

## Archivos
Creados: `src/main/features/personal/{schema,service,backup,index,ipc}.ts`, `src/main/features/memory/redact.ts`, `tools/test-personal.js`, `tests/e2e/personal.spec.ts` (Playwright con carpeta de datos temporal), `docs/PERSONAL-AI-PHASE-0.md` y este documento.
Modificados: `src/shared/types.ts` (tipos + 17 canales), `src/main/ipc.ts` (registro), `memory/indexer.ts` (importa/reexporta `redact`), `memory/store.ts` (`dropCache`), `package.json` (`npm run test:personal`).

## Pruebas
`npm run test:personal` (bases temporales, sin tocar datos reales): **28/28 correctas**. Cubre lo de la Fase 1 y, tras la auditoría: (13) restaurar la copia más antigua sin que se borre antes, (14) rechazo de versión futura sin cambios ni instantánea y estados anterior/igual/posterior, (15) fallo de migración durante la restauración (ROLLBACK, `onFinish`, copia desconectada), (16) una inferencia no reemplaza un recuerdo confirmado + atribución en el historial, (17) una corrección del usuario no la pisa una inferencia (incluido el caso de datos antiguos), (18) fallo de `VACUUM INTO`/copia inválida/`.tmp` huérfano, (19) credenciales en español y formatos de token (positivos, falsos positivos e idempotencia), (20) restaurar una copia anterior a la Fase 1 y rechazar una ajena.
E2E: `tests/e2e/personal.spec.ts` (`env -u ELECTRON_RENDERER_URL npx playwright test tests/e2e/personal.spec.ts`, tras `npx electron-vite build`): canales IPC, copia, reapertura. `npm run typecheck` y `electron-vite build`: correctos.

## Limitaciones
- Sin UI ni conexión al chat (por diseño).
- La copia incluye los vectores: el tamaño crece con el índice (7 copias).
- El restaurar vuelca tablas; no cubre una `memoria.db` corrupta que no abra (usar el procedimiento manual).
- `source_id` es texto libre; no se valida que la fuente exista.
- `redact` solo reconoce patrones (formatos de token conocidos y «palabra sensible + valor»). Las palabras genéricas en español exigen un dígito o símbolo en el valor para evitar falsos positivos, así que «mi clave es tortuga» pasa; «contraseña: tortuga» no. La regla inglesa existente también tapa «secreto: <palabra>» (prefijo `secret`). No detecta emails ni otros datos personales.
- `pai_fact_history` no tiene campo de motivo; añadirlo requeriría la migración 2.
- `deleteFact` borra el historial del recuerdo y puede dejar ids huérfanos en el de otros.
- Copias y restauraciones son síncronas y bloquean el proceso principal mientras duran; las copias no van cifradas.
- Una copia diaria inválida de hoy no se rehace hasta el día siguiente.
- La exportación/importación de memoria (`memory:export`/`import`) no incluye `pai_*`.
- La prueba del hash de `shutoki.db` es débil: ningún camino de código lo abre; la garantía real es que el código solo usa `memDb()`.
- No probado en el `.exe` empaquetado.

## Recomendaciones para la Fase 2
1. Vista para revisar propuestas (confirmar/corregir/descartar) y ver la procedencia.
2. Extracción de propuestas desde `recordTask` y notas de sesión (siempre `proposed`).
3. Excluir `pai_*` de `memory:export`/`import` o añadir un formato propio, con cifrado opcional.
4. Antes de conectar al chat: inyectar solo hechos `confirmed`, con tope de tamaño.
5. Redacción de emails/PII y exclusión por proyecto.
