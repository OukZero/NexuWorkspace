# Personal AI — F3.3.3: descubrimiento e indexación incremental

Alcance: descubridor incremental de repositorios autorizados (seguro, cancelable, recuperable, idempotente). **No** hace análisis semántico, extracción de símbolos, comprensión de arquitectura ni grafo (eso es F3.3.4+). No guarda contenido de archivos: solo metadatos y SHA-256.

## Migración v7 (`schema.ts`)
- `pai_pi_repos.scan_id`, `pai_pi_files.discovered_at`, `pai_pi_files.seen_scan` (todas `INTEGER NOT NULL DEFAULT 0`).
- Idempotente, no destructiva; no toca v5/v6. Si una tabla no existe no la crea. Se reutiliza `last_started_at` como inicio de la última pasada. Sin `scan_cursor`: una pasada interrumpida se cancela, no se reanuda.
- Verificada desde v6 y desde una v5 antigua (bases temporales).

## Módulos
- `projects/discovery-rules.ts` (puro): `LIMITS` (50 000 archivos, profundidad 20, lotes de 200, 5 MB de hash), `DISCOVERY_VERSION`, carpetas excluidas, `isSensitivePath` (reutiliza `guard.isSensitiveFile`), `classify`, `preflight`, regla *racy* y `needsHash`.
- `projects/discovery.ts`: recorrido, lectura con hash en streaming, persistencia por lotes, barrido final y `reconcileExistence`.
- `projects/scan-runner.ts`: ciclo de vida (`start`, `cancel`, `status`, `recover`, `reconcile`).
- `projects/repos.ts`: `check()` de solo lectura.

## Flujo de seguridad
`pai_projects` es la única autoridad; `pai_pi_repos` es estado técnico.
1. `authorize()` fuera de transacción antes de cada lote.
2. Transacción corta (`BEGIN IMMEDIATE`): `check(pid, scanId)` (proyecto, permisos, purga, repo y `scan_id`), se reaplican las exclusiones vigentes, se persiste el lote, commit. Sin trabajo asíncrono dentro.
3. Si la pasada ya no es la vigente (revocación, purga, otra pasada, desregistro) no se escribe nada.
4. Antes de abrir cada archivo: exclusiones, reglas sensibles, `lstat` (archivo regular, no enlace), apertura con `O_NOFOLLOW` donde existe y comparación `fstat`/`lstat` (tamaño, mtime, ino), lectura acotada con hash en streaming.
5. Las carpetas se comparan con `realpath` para no seguir junctions o enlaces que salgan del repo; las carpetas excluidas no se leen.
6. Sensibles, excluidas y no permitidas no dejan fila ni nombre. Los errores se guardan como código genérico; el hash nunca va a logs ni al renderer.

## Comportamiento incremental
Nuevo → hash. Tamaño o mtime distinto → hash. Hash distinto → actualiza e invalida `items`/`relations` del archivo. Mismo hash → solo metadatos. Mismo tamaño y mtime → no se relee (salvo modo `deep` o condición *racy*). Borrado → se eliminan registro y derivados. Movido = borrar + crear. Error de lectura → fila `error`, se reintenta. Como v5 no tiene claves foráneas, los huérfanos se limpian explícitamente.

## Cancelación y recuperación
- Sin barrido de borrados si el recorrido no terminó (cancelación, límite, directorio ilegible → `cancelled`/`stale`).
- Al arrancar, los repos en `indexing` sin ejecución viva pasan a `cancelled` (no se reanudan) y se reconcilian por `lstat` sin leer contenido, revalidando autorización y exclusiones; nunca sobre repos revocados o en purga. Es idempotente.
- Un repo `cancelled`/`stale`/`error` no se presenta como al día en la UI.

## IPC y UI
Canales `personal:pi-scan`, `personal:pi-scan-cancel`, `personal:pi-scan-status` (tipos → `api()` → renderer). Validación en Main; el renderer solo envía el id del proyecto. `ProjectsDialog` muestra explorar/actualizar, exploración profunda, cancelar, progreso, recuentos y aviso de catálogo incompleto.

## Limitaciones
- TOCTOU reducido, no eliminado: no hay aislamiento del SO. Entre la validación y la lectura un proceso externo puede cambiar el sistema de archivos; `fstat` lo detecta en parte.
- Windows no tiene `O_NOFOLLOW`; se apoya en `lstat`, `realpath` y `fstat`.
- Enlaces duros: `nlink > 1` se omite con motivo genérico `hardlink`; puede excluir archivos legítimos (política conservadora).
- Modo rápido: una modificación que conserve tamaño y mtime puede no detectarse (la regla *racy* cubre solo la ventana cercana a la pasada previa). `deep` lo resuelve bajo demanda.
- Junctions: probado con una junction real creada por la prueba (se retira con `rmdir` sobre el enlace); el enlace simbólico de archivo **no se pudo reproducir** (EPERM, sin privilegio).
- Cambiar las reglas exige subir `DISCOVERY_VERSION` para forzar la revisión del catálogo.

## Fuera de alcance: indexador heredado (fix de seguridad independiente posterior)
No modificados `memory/indexer.ts`, `scope.ts`, `store.ts`, `embedder.ts`. Hallazgos:
- `gate()` se calcula una vez (L144); nada revalida antes de `putFile` y no hay `enforceDocScope()` final.
- La autoridad llega por tareas/raíces y no por `pai_projects`.
- El regex SECRET da falsos positivos (`tokenizer.ts`, `AuthToken.ts`, `secretary.ts`) y falsos negativos (`.npmrc`, `id_ed25519`, `id_ecdsa`, `vault.kdbx`, `service-account.json`).
- `SKIP_DIRS` propio y sin atajo por stat.

## Pruebas
`npm run test:personal:discovery` (34 pruebas: migración, reglas, `check()`, incremental, sensibles, enlaces, revocación entre lotes, exclusión durante la pasada, pasada vieja, concurrencia, cancelación, límites, reinicio, huérfanos, privacidad, `shutoki.db` intacto).

## Auditoría final (cierre)
Defectos corregidos:
1. **Exclusiones sensibles a mayúsculas.** `excludedRel` sale en minúsculas (rutas normalizadas) y se comparaba con la ruta real: `Src/Privado` no quedaba excluida en Windows. `underExcluded` ahora compara sin distinguir mayúsculas y el barrido final filtra en JS (no con `LIKE`, que solo ignora mayúsculas en ASCII).
2. **`reconcileExistence`.** Solo `ENOENT`/`ENOTDIR` cuentan como borrado. Si la raíz no se puede comprobar o la ruta es inválida (fuera de la raíz) no se borra nada. Cualquier otro error (`EACCES`, `EPERM`, `EIO`…) conserva la fila y marca el repo `stale` con «Catálogo incompleto…».
3. Se añadió el gancho de pruebas `afterAuthorize` para simular una revocación entre `authorize()` y la transacción.

Limitación abierta (fuera de fase): `purge.ts#purgePrefix` usa `rel_path = ?`/`LIKE`; con carpetas con letras no ASCII en otra capitalización no coincidiría. El descubridor lo cubre en su barrido; `purge.ts` no se modificó.
