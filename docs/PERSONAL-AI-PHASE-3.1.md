# Personal AI — Fase 3.1: motor determinista de observaciones

Estado: implementado y probado, **sin commit**. No incluye F3.2 ni F3.3.

## 1. Arquitectura

```
pai_task_events (memoria.db)  ──►  analytics/engine.ts  ──►  pai_observations (provenance='derived')
        ▲                              ▲        │
 activity/ (F3.0-B)         activity/exclusions.ts   └─ analytics/metrics.ts (funciones puras)
```

- `personal/analytics/metrics.ts`: cálculo puro (sin BD, sin Electron). Semanas, franjas, métricas, identidad, hash.
- `personal/analytics/engine.ts`: `createAnalytics(deps)`; todo se inyecta (`conn`, `enabled`, `tasks`, `now`, `thresholds`, `tz`), por eso se prueba con BD temporales.
- `personal/analytics/index.ts`: cableado a Electron (ajuste `personalAi`, tareas de `getDb()`, `memDb()`) y planificación.
- Migración **v3** (`schema.ts`): columna `pai_observations.payload` (resultado estructurado en JSON). Aditiva e idempotente.
- Sin IA, sin red, sin workers, sin colas, sin dependencias nuevas. **No se añadieron canales IPC.**
- El Context Engine no se ha modificado. Hallazgo: `retriever.ts` lee `getObservations({limit:200})` y puntúa por texto; las derivadas se filtrarían al chat. Se evita en `service.getObservations`, que **excluye `provenance='derived'` por defecto** (`includeDerived:true` las incluye). Las derivadas no llegan al chat.

### Ejecución
- `refresh()`: automático (2 min tras arrancar y cada 6 h, con `unref`). **Nunca al guardar tareas.** No reactiva `stale`.
- `recompute()`: explícito. Se llama al añadir una exclusión y tras restaurar una copia. Es el único que reactiva `stale`.
- Una sola transacción `BEGIN IMMEDIATE`; ante error, `ROLLBACK` y resultado `status:'error'` (nunca lanza). `busy` evita reentradas; `disabled` no toca la BD.

## 2. Métricas (solo con datos reales de `pai_task_events`)

| Métrica | Ámbito | Contenido |
|---|---|---|
| `activity.temporal` | global y proyecto | eventos por día de la semana (lun=0) y franja |
| `tasks.completed` | global y proyecto | eventos de cierre, tareas únicas, cierres repetidos, reaperturas |
| `projects.distribution` | global | eventos y proporción por proyecto; «sin identificar» aparte; top 50 + `others` |
| `tasks.flow` | global y proyecto | creadas, cerradas, reabiertas, cambios de estado, de prioridad (subidas/bajadas), destino por estado |

Es **actividad registrada**, no horas de trabajo efectivas. Una observación semanal no es un «patrón» (reservado para fases posteriores). La evolución semanal es la consulta ordenada de observaciones semanales.

## 3. Fórmulas y criterios
- Semana: lunes 00:00 local (inicio inclusivo) a lunes siguiente (fin exclusivo), calculada por días de calendario (seguro con cambio horario). Solo semanas **cerradas**.
- Franjas por hora local: noche 0–5, mañana 6–11, tarde 12–17, noche-tarde/«evening» 18–23.
- `share = events / total`, redondeado a 4 decimales.
- Tareas únicas = `task_id` distintos con evento `completed`; `repeatedCompletions = eventos − únicas`.
- `confidence = min(1, muestra / minTotalEvents)` a 2 decimales: **adecuación de la muestra, no probabilidad**.
- Umbrales ajustables (`deps.thresholds`): `minWeekEvents=5` por observación/ámbito, `minWeeks=4` y `minTotalEvents=30` para `readiness()`. Son referencias iniciales, no umbrales universales.
- Una semana sin datos suficientes **no genera fila**: «sin fila» ≠ «cero» (los eventos solo se capturan con Personal AI activo).

## 4. Identidad y procedencia
- `identity = derived:{metric}|{scope_kind}|{scope_value}|{inicio}|{fin}|v{algo}`; índice único parcial → sin duplicados.
- `provenance='derived'`, `scope_kind` global/project, `algo_version`, `input_hash` (sha256 de algo, métrica, ámbito, periodo, zona horaria y tuplas de eventos ordenadas), `updated_at`.
- El `payload` incluye `source: {tables:['pai_task_events'], exclusionsApplied:true, events}`. La descripción lleva solo fechas y cifras: **no nombra proyectos ni contiene títulos, descripciones o ids de tareas**.
- La zona horaria entra en el hash: cambiarla recalcula.

## 5. Validez
- Hash igual y misma versión → **sin escritura** (ni `updated_at`).
- Hash distinto → `UPDATE` solo de esa observación.
- Versión de algoritmo anterior → la fila pasa a `superseded` **conservando su resultado**; se crea la nueva. Una versión **más nueva** (app antigua) no se toca.
- `superseded` nunca se reactiva, ni con `recompute()`.
- `stale` solo vuelve a `active` con `recompute()`, tras recalcular con las exclusiones vigentes.
- Una observación activa sin datos que la respalden se invalida (`stale`) y se vacía.

## 6. Política de exclusiones
- Se aplican **antes** de calcular: se descartan eventos cuya tarea/proyecto/carpeta (con subcarpetas, sin prefijos parecidos) esté excluida, mirando el proyecto del evento y el actual de la tarea.
- Eventos de tareas no verificables (ya no existen) se descartan: sin procedencia cierta no se genera observación.
- Al excluir (retroactivo), `purgeFor` **invalida y vacía** (`payload`, `input_hash`, `sample_size`, `confidence`, descripción genérica) las derivadas globales activas **y superseded**, y borra o invalida las de ámbito concreto.
- **Corrección F3.1-B (defecto B1).** La versión inicial de este apartado afirmaba que «ninguna fila retiene datos excluidos»; era falso: las filas por proyecto se invalidaban solo por el proyecto ACTUAL de la tarea, y una tarea que pasó de A a B conservaba sus eventos registrados en A, así que al excluir B (o la tarea, o su carpeta) la fila de A seguía `active` con `payload` derivado de ella. Ahora `purgeFor` une el proyecto actual con los proyectos HISTÓRICOS (`SELECT DISTINCT project FROM pai_task_events` de esas tareas, leído antes de borrar) e invalida y vacía las filas por proyecto de todos ellos (derivadas activas y superseded). No se borran filas de A: pueden contener datos de otras tareas; quedan `stale` y vacías hasta que `recompute()` las rehace con los eventos restantes (si no alcanzan el umbral, siguen vacías).
- **Atomicidad.** Borrado de eventos, borrado/invalidación de observaciones, alta de la exclusión y registro ocurren en la MISMA transacción de `addExclusion` (sin transacciones anidadas): o se aplica todo o nada. El recálculo posterior (`analyticsRecompute()` en `ipc.ts`) va aparte, pero solo REPOBLA: ninguna fila activa puede retener datos excluidos aunque ese recálculo falle, esté ocupado o Personal AI esté desactivado, porque la invalidación ya es definitiva. `load()` revalida las exclusiones al recalcular.
- Sobreinvalidación prudente: el proyecto actual de la tarea también se invalida aunque no tenga eventos suyos; `recompute()` lo rehace.
- Tras restaurar copia: migración, purga de huérfanos y `purgeAll`, luego `recompute()`.
- Nada se envía fuera.

## 7. Limitaciones
- **Sin historial de proyecto/carpeta (R1).** Solo existe el proyecto registrado en cada evento; no se guarda cuándo una tarea cambió de carpeta. Una exclusión de carpeta solo alcanza a tareas que HOY están en ella; si la tarea salió antes, no se atribuyen eventos históricos (no se inventa procedencia).
- **Metadatos que sobreviven a una invalidación (B2).** `metric`, `identity`, `period_start/end`, `scope_kind/scope_value` (de ámbitos no excluidos), `created_at`, `algo_version`, `provenance`, `updated_at`. Se vacían `payload`, `input_hash`, `sample_size`, `confidence` y `description` (texto genérico). Las filas del ámbito excluido se borran.
- **`confidence` tiene dos significados no comparables (M3).** Derivadas: suficiencia de la muestra (`min(1, eventos/mínimo)`), NO una probabilidad ni certeza estadística. Manuales: valoración aportada por quien las crea. El contexto del chat la presenta como «valoración indicada N %, no es una probabilidad». Sin cambios de esquema.
- Aislamiento del chat (M2, verificado por ejecución con `npm run test:personal:chat`): las derivadas nunca llegan al modelo; el contexto lee observaciones sin `includeDerived` y ninguna llamada del chat lo usa (solo `service.ts`/tipos lo mencionan; `personal:observations` lo acepta del renderer, que hoy no lo envía).
- Varios cambios entre dos *commit* de una tarea colapsan en un evento; no se reconstruyen transiciones no capturadas.
- Las tareas anteriores a la captura no tienen `created`; no hay reconstrucción de backlog ni de tareas abiertas.
- La retención de 12 meses poda semanas antiguas, que pasan a `stale` y vacías.
- Solo semanas cerradas: la actual no aparece hasta el lunes.
- No hay disparador en la UI salvo exclusión/restauración; no hay interfaz nueva.
- La zona horaria es la del sistema en el momento del cálculo.

## 8. Resultados de pruebas (ejecutadas en esta fase)
| Comando | Resultado |
|---|---|
| `npm run test:personal:analytics` | **47/47** (38 + 9 de F3.1-B: M1a–M1h, M1c2) |
| `npm run test:personal` | 28/28 |
| `npm run test:personal:context` | **21/21** (19 + M2 test 20, M3 test 21) |
| `npm run test:personal:activity` | 49/49 |
| `npm run test:personal:chat` | **4/4** (M2 de extremo a extremo: handler real `chat:send` → `personalForChat` → `chat.send` → CLI simulado que captura el prompt; `tools/test-personal-chat-e2e.js`) |
| `npm run typecheck` | sin errores |
| `npx electron-vite build` | OK (solo avisos previos de import dinámico) |

Cambio en una prueba previa: en `test-personal-activity.js` V1 y V3 usaban filas `derived` como relleno para probar vigencia; se marcaron `manual`, porque las derivadas ya no salen por defecto (comportamiento buscado).

Cobertura del test nuevo: cálculo con eventos conocidos, distribución temporal, únicas vs eventos, distribución por proyecto, vacío/insuficiente, duplicados, idempotencia sin escrituras, cambio de `input_hash`, cambio de `algo_version`, exclusiones de proyecto/carpeta/tarea, exclusión retroactiva, `stale`/`superseded`, restauración de copia (incl. v2), fallo de persistencia con rollback, Personal AI desactivado, ausencia de contenido sensible, aislamiento del Context Engine, migración v3 y `shutoki.db` intacto en el test.

## 9. Integridad de `shutoki.db`
- Las pruebas usan solo BD temporales; el código nuevo no abre ni escribe `shutoki.db`.
- **Referencia cerrada válida «antes» NO tomada en esta fase**: al empezar y al terminar la app estaba abierta (6 procesos Electron, WAL/SHM activos). Un hash con la app abierta no es verificación válida y no se presenta como tal.
- Última referencia válida (app cerrada, F3.0-C): `e37b9bf26cec0c602af1eaecdb75046d5bc81372f1e28dc0c5dc324339b588ba`, 4 886 528 bytes.

### 9.1 Cierre formal (2026-12-27): verificación NO CONCLUYENTE

F3.1 se cierra aceptando esta salvedad. No se afirma que la base esté corrupta ni que esté íntegra respecto de la referencia.

| | Referencia (F3.0-C) | Comprobación de cierre |
|---|---|---|
| SHA256 | `e37b9bf26cec0c602af1eaecdb75046d5bc81372f1e28dc0c5dc324339b588ba` | `ec41fd933664a03fd6d7b6d301e98899f188b4b122ef21b3c140144e651bea19` |
| Tamaño | 4 886 528 bytes | 5 017 600 bytes (+131 072) |

- Durante la comprobación no se encontraron procesos de NexuWorkspace ni existían `shutoki.db-wal` / `shutoki.db-shm`.
- La base pudo abrirse en exclusiva y dos cálculos consecutivos dieron el mismo hash.
- La fecha de modificación (2026-12-27 22:00:34) es posterior a la referencia, pero no se conoce cuándo se tomó esta.
- No se puede atribuir el cambio a F3.1 ni descartar que se deba al uso normal de la aplicación.

**Estado actual (solo lectura).** Python `sqlite3` (SQLite 3.49.1) con `mode=ro&immutable=1`, sin abrir la app ni ejecutar migraciones: `PRAGMA quick_check` = `ok` y `PRAGMA integrity_check` = `ok`. Hash, tamaño, fecha y lista de archivos idénticos antes y después. Esto solo describe la estructura actual del archivo; no prueba que F3.1 no lo haya modificado ni que su contenido sea el esperado.
