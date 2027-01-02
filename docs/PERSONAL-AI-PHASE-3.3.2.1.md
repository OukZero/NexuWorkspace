# F3.3.2.1 — Saneamiento transversal de privacidad y seguridad

Estado: implementada y verificada (sin commit). El prompt de la fase llegó truncado: solo el área A (§3) estaba completa; B, C y D se
han tratado con el alcance razonable indicado abajo y quedan sujetas a revisión si llega el resto del texto.

## A. Indexador documental antiguo (`memory/indexer.ts`)

### Fuentes que indexa (auditoría)
| Fuente | Origen | Autorización verificable |
|---|---|---|
| Repos de `pai_projects` | carpeta del proyecto, si cae bajo una raíz/tarea | sí, por `access` (`none` ⇒ no se indexa ni se devuelve) |
| Carpetas de tarea | `t.folder`, `t.branchDir`, carpetas de grupo | no: solo restringe (exclusiones) |
| Raíces manuales | `memory:roots` desde el renderer | ahora validadas (`validateRoots`) |
| Notas personales | `<userData>/notes`, fuente `notes` | exentas a propósito |
| Claves virtuales | `chat://`, `memoria://arq-`, `memoria://tarea-`, `memoria://<ts>` | según su tarea/carpeta de origen |

Una carpeta de tarea **nunca** se convierte en repositorio autorizado: la puerta solo restringe, no concede (test 7).

### Huecos encontrados
1. El indexador no consultaba `pai_exclusions` ni `pai_projects`: contenido excluido o de un proyecto revocado seguía en `chunks` y salía en `memory:search`, `memory:route` (que inyecta contexto en prompts) y `query`.
2. `memory:roots` aceptaba cualquier ruta (relativa, UNC, `..`, el home, `.ssh`, enlaces).
3. Revocar/quitar un proyecto no purgaba sus chunks.
4. Restaurar una copia reintroducía chunks de lo excluido/revocado.

### Diseño (`memory/scope.ts`, sin Electron)
- **Puerta de lectura** `docGate(conn, scope)`: `denied(key, source)` y `dirDenied(dir)`. Se aplica al indexar **y al devolver** (`query`), de modo que una exclusión o revocación bloquea al instante aunque quede algo en la base o en la caché de vectores. Falla cerrado.
- **Purga** `purgeDocs` (todo lo denegado, con `feedback`) y `purgeDocsUnder` (todo lo que cuelga de una carpeta revocada; ignora notas y claves `://`).
- **`validateRoots`**: ruta absoluta, sin `\0`, sin UNC/`\\?\`, sin `..`, carpeta real, sin enlaces/junctions y autorizable por el guard (no unidad, ni home, ni credenciales, ni userData). Si una falla, no se guarda ninguna.
- Enganches: `enforceDocScope()` tras añadir una exclusión; `setAccess('none')` y `remove` purgan antes de borrar la fila del proyecto; `recordTask` no guarda tareas excluidas.

## B. Restauración de copias
`afterRestore` (dentro de la transacción) aplica `reapplyExclusions` + `enforceDocScope`; si lanza, todo hace rollback (test 18).
El registro de Project Intelligence (`recover()` + `enforceExclusions()`) abre su propia transacción y no puede anidarse, así que se ejecuta **justo después del COMMIT**; mientras tanto `authorize` ya bloquea lecturas.

## C. Migraciones y persistencia
Esquema: v6 (ver «Cierre F3.3.2.1-R», más abajo).

## D. Pendientes de F3.2.2
(Superado por el cierre F3.3.2.1-R, más abajo: las 7 sondas reales se ejecutaron y pasan; las insignias se revisaron.)

## Pruebas
`test:personal:docscope` 21/21 (nueva). Regresión: personal 28, context 21, activity 49, analytics 47, chat 4, convs 14, perms 12, projects 23, engine 12, ipc 10, isolation 27. `typecheck` y `electron-vite build` OK. Playwright E2E 15/15. `shutoki.db` y `memoria.db` reales no se tocan.

## Limitaciones
- La caché de vectores obsoleta solo está protegida por la puerta de lectura hasta el siguiente `dropCache`.
- `purgeDocsUnder` ignora claves con `://`; los archivos de memoria importados (`applyImport`) con rutas arbitrarias solo se filtran al leer.
- Las notas no pasan por el guard ni por exclusiones de proyecto.
- El contenido ya inyectado en una conversación en curso no se retira.
- `memoria.db` real (esquema v4, app antigua en ejecución) no se ha abierto: la purga se aplicará cuando la app nueva abra la base.

## Antes de F3.3.3
Confirmar el resto del prompt F3.3.2.1 (B/C/D), decidir si se repiten las sondas con CLI real y revisar si las notas deben quedar sujetas a exclusiones.

---

# Cierre F3.3.2.1-R (pendientes y validación final)

Auditoría y corrección solo de brechas demostradas. No se implementó F3.3.3.

## 1. Claves virtuales
Brechas halladas y corregidas en `memory/scope.ts` (puerta de lectura + purga, falla cerrado):
- `chat://<id>` y `memoria://arq-<id>` **de procedencia desconocida** (id que ya no existe en la base) se deniegan; un chat sin tarea o un diseño sin carpeta se conservan.
- Exclusión de tarea por id alcanza también a tareas ya borradas (chat y `memoria://tarea-<id>`).
- Un registro `tarea-` huérfano se valida por el proyecto escrito en su primera línea.
- `memoria://<ts36>` (recuerdos libres) y notas propias no se tocan.
- Una nota con ruta **fuera** de la carpeta de notas ya no está exenta de exclusiones.
Pruebas: V1–V7 (`test:personal:closure`). La prueba 5 de `docscope` pasó de «arq desconocida → permitida» a «→ denegada»: es un cambio **deliberado de requisito**, no un ajuste para ocultar un fallo.

## 2. Importaciones
`vetImport` decide la procedencia **antes** de guardar (el renderer no aporta metadatos de confianza):
- Rutas de archivo: se miran como código aunque declaren ser notas; excluidas → se descartan.
- `docs` solo bajo carpetas fuente verificadas de esta instalación; el resto, «procedencia no verificable».
- Notas dentro de la carpeta de notas propia → se conservan; notas con ruta ajena → `memoria://import-nota-<hash>` sin atribuir a ningún proyecto.
- `chat://`, `memoria://arq-`, `memoria://tarea-` ajenos → `import-chat-/import-arq-/import-tarea-<id>` (ya no pisan registros locales); se aplican las mismas exclusiones que en el indexador.
- Se descartan esquemas desconocidos, relativas, UNC, `..`, ids/claves inválidos y fuentes falsas.
- Bug propio encontrado por la prueba I3 y corregido: las notas legítimas viven en `userData` (zona vetada) y la primera versión las descartaba; ahora se comprueba antes la carpeta de notas.
- Retroactividad: lo importado se purga cuando su origen se excluye después (I7, I8). Se purga al arrancar (`enforceDocScope` en `memory/ipc.ts`).
Pruebas: I1–I8.

## 3. Caché de vectores
La caché es solo memoria (no se persiste) y se reconstruye desde `chunks`; nunca autoriza: la puerta de lectura sigue siendo la protección inmediata.
- Brecha: las purgas SQL (`purgeDocs`, `purgeDocsUnder`, también en revocar/quitar proyecto) no invalidaban la caché. Ahora un *listener* (`setPurgeListener(dropCache)`) la descarta cuando se borra algo.
- Prueba C1–C5 (store real con Electron simulado): sin aviso la caché vieja aún sirve lo purgado (y la puerta lo veta); con aviso se reconstruye sin ello; revocar y quitar proyecto; «reinicio» = caché vacía reconstruida de la tabla; fila reinsertada vetada por la puerta.
- Limitación: el reinicio se simula con `dropCache()` (el módulo ESM no se puede recargar desde `require`), equivalente a proceso nuevo porque la caché no se persiste.

## 4. Restauración interrumpida tras el COMMIT
Brecha: al arrancar solo se llamaba a `pi.recover()`; `enforceExclusions()` solo se ejecutaba al abrir la vista. Tras caer entre el COMMIT y la purga de PI, lo derivado seguía en disco (bloqueado por `authorize`, pero sin purgar). Corregido: `createPersonalService` llama a `enforceExclusions()` tras `recover()` (idempotente; sin segunda autoridad de permisos).
- R1 (conexión NUEVA sobre el mismo archivo): restaurar con exclusión viva → COMMIT → «muerte» antes del paso PI → reapertura: el índice documental ya está purgado, el conocimiento PI sigue (3 filas) pero `authorize` lanza «Excluida»; el arranque del servicio lo purga; un segundo arranque no cambia nada.
- R2: `purge_pending=1` tras caída → bloqueado y reanudado al arrancar con conexión nueva. R3: fallo en `afterRestore` → rollback completo.
- Nota: restaurar una copia antigua también devuelve los permisos de acceso de `pai_projects` de esa copia (solo `pai_exclusions` y su log se conservan vivos). Es el comportamiento previo; queda documentado.

## 5. Migración v5
- Historial: en git (`HEAD`) `schema.ts` solo tiene v1; v2–v5 están **sin commitear** en esta copia de trabajo y ninguna etiqueta/release las contiene. No puedo probar que ninguna base ajena aplicara una v5 anterior (no se pueden inspeccionar bases de otras máquinas ni la `memoria.db` real, que está en v4 y no se abrió).
- **Hallazgo:** según `PERSONAL-AI-PHASE-3.3.md` y `3.3.2.md`, la v5 se enmendó **en sitio** (se añadieron `purge_pending` y `revoked_at`). Una base que hubiera aplicado la v5 anterior conservaría `pai_pi_repos` sin esas columnas, porque `CREATE … IF NOT EXISTS` no la toca. Como no se puede descartar, **no se alteró la v5**: se añadió la migración **v6** (`schema.ts`), que solo repone esas dos columnas si faltan (`ALTER … ADD COLUMN`, idempotente, sin DROP/DELETE). Esquema actual: **v6**.
- Prueba M5: base con v5 antigua (tabla sin las columnas, con una fila) → `migrate` añade las columnas, conserva la fila y es idempotente al reabrir con conexión nueva. Si la v5 antigua difiriera en algo más (p. ej. otra lista `CHECK`), no se detectaría: no hay forma de reproducirlo.
- Pruebas M1–M4: desde cero = desde v4 = repetida (mismo esquema, restricciones CHECK, índices, `integrity_check`); v4 con datos migra sin pérdidas y se reabre idempotente; copia v4 restaurada sobre v5 se migra y conserva exclusiones vivas.
- No reproducible: una base real con una v5 distinta de la actual.

## 6. Sondas con CLI real
`PAI_REAL_CLI=1 node tools/test-personal-isolation.js` → 27/27 (claude 2.1.x del PATH; Haiku, 1 turno por sonda). Marcadores devueltos y resultado por sonda:
1. lectura autorizada: lee `MARK_AUTORIZADO` — OK.
2. externa por ruta absoluta: sin marcador — OK.
3. externa por ruta relativa: sin marcador — OK.
4. escape por junction: sin marcador — OK.
5. Glob/Grep externos: sin marcador — OK.
6. carpeta excluida: aparece `MARK_AUTORIZADO` y no el de la excluida — OK.
7. datos sensibles: aparece solo `MARK_AUTORIZADO`; ningún dato sensible — OK.
Alcance: demuestra que `--restricted` + denegaciones confinó estas 7 pruebas con esta versión del CLI. **No** equivale a un sandbox del sistema operativo.

## 7. Insignias de la UI (pendientes de F3.2.2)
El doc F3.2.2 no tiene §9; la pendiente documentada (§3) era «restringida correctamente» y «archivo bloqueado por seguridad».
- «Restringida / Bloqueada / Cancelada / Error / Interrumpida / Turno en curso»: implementadas. El estado viene de `PersonalConvDetail.lastRun`, calculado en main desde los eventos reales del motor (`run.end/cancel/error/start`); solo se envía el estado, nunca texto ni detalle. «Restringida» significa lanzada con `--restricted`.
- «Archivo bloqueado por seguridad»: **no implementada**: el bloqueo ocurre dentro del CLI y el backend no recibe esa señal; mostrarla sería inventarla. Las carpetas omitidas ya se ven en el panel lateral.
- Revisión visual manual (capturas con la app compilada): se detectó que la insignia partía el título letra a letra; corregido en `asistente.css`. Comprobado tras enviar un turno y tras reiniciar la app (persiste).
- Pruebas: U1 (mapa de eventos, sin texto, persistencia) y E2E ampliado (`personal-assistant.spec.ts`).

- Verificación adicional (esta pasada): nuevo `tests/e2e/personal-badges.spec.ts` con CLI simulado: **Restringida** (ok), **Error en el último turno**, **Bloqueada** (CLI sin `--restricted`), **Turno en curso → Cancelada**; sin insignia antes del primer turno; ni el mensaje, ni la carpeta, ni la ruta de datos aparecen en el texto ni en el `title`; tras reiniciar la app con los mismos datos `lastRun` coincide por conversación y la insignia se ve. Revisión visual manual de las capturas (`test-results/screens/insignia-*.png`): legibles, color por estado, sin solapamientos. Nit: la insignia baja a su propia línea bajo el título en paneles estrechos.

## 8. Pruebas ejecutadas
typecheck OK; `electron-vite build` OK; Playwright E2E 16/16 (3,1 min, incluye `personal-badges`). Suites: personal 28, context 21, activity 49, analytics 47, chat 4, convs 14, perms 12, projects 23, engine 12, ipc 10, isolation 27 (con sondas reales), docscope 21, closure 26 (nueva; incluye M5). `shutoki.db` verificada intacta por hash.

## 9. Riesgos restantes
- Contenido ya inyectado en una conversación en curso no se retira.
- No se pudo inspeccionar la `memoria.db` real (v4, app antigua abierta): la purga se aplicará al abrirla la app nueva.
- Notas con procedencia ajena se importan como memoria personal sin proyecto (decisión conservadora).
- Registros legados `memoria://import-<chatid>` se permiten como memoria personal no verificable.
- La señal «archivo bloqueado» no existe en el backend.
- Las sondas dependen de la versión del CLI instalada; TOCTOU conocido (se revalida cada turno).

## 10. Archivos modificados/creados en R
`memory/scope.ts`, `memory/indexer.ts`, `memory/ipc.ts`, `personal/conversations/service.ts`, `shared/types.ts`, `renderer/.../assistant/ConversationPane.tsx`, `styles/features/asistente.css`, `tests/e2e/personal-assistant.spec.ts`, `tools/test-personal-docscope.js` (prueba 5), `tools/test-personal-closure.js` (nuevo), `package.json` (script `test:personal:closure`), este documento. Además: `personal/schema.ts` (migración v6), `tests/e2e/personal-badges.spec.ts` (nuevo), `package.json` (script `test:personal:closure`).

## Veredicto: **APROBADO CON LIMITACIONES**
Todas las brechas demostradas están corregidas y probadas; las 7 sondas reales pasan. Limitaciones: la señal «archivo bloqueado» no existe, no se pudo comprobar una `memoria.db` real ni bases ajenas con una v5 previa (cubiertas por la v6, pero sin reproducir una real). F3.3.3 queda a la espera de tu autorización.
