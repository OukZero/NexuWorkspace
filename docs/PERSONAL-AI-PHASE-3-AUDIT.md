# Personal AI — Fase 3: auditoría de fuentes de actividad

Estado: **auditoría de solo lectura**. No se ha modificado código, bases de datos, configuración ni migraciones. Nada de lo descrito en las secciones 6–8 está implementado; es una propuesta pendiente de aprobación.

Convención: **[V]** = verificado leyendo el código; **[NV]** = no verificado (ver sección 5 y el final de la 4).

---

## 1. Inventario de fuentes reales

Todo el estado de la app vive en `shutoki.db` (`%APPDATA%\mis-tareas\`), gestionado por `src/main/sqlite-store.ts`. La memoria personal (Fase 1) vive aparte, en `memoria.db`.

| Fuente | Dónde | Escritura | Fechas disponibles |
|---|---|---|---|
| Tareas `db.tasks` | `tasks/ipc.ts` (`task:save`), `time/scheduler.ts` (recurrentes), `meetings/service.ts` (propuestas), `dev/ci.ts` | `commit()` | `createdAt`, `doneAt` (sin `updatedAt`) |
| Entradas de tiempo `db.entries` | `time/timer.ts` (`startTimer`, `stopActive`) | `commit()` | `start`, `end` |
| Chats `db.chats[taskId]` | `ai/chat.ts`, `ai/ipc.ts` | `commit()` | `createdAt`, `messages[].ts`, `activity[].ts` |
| Notas de sesión `task.sessions[]` | `ai/sessions.ts` (`createNote`, usa `askClaude`) | `commit()` | `ts` por nota |
| Registro de la entrada `task.log[]` | `timer.ts` `queueSummary` (resumen de git, local o IA) | `commit()` | `ts` |
| Consumo `db.usage[]` | `UsageRecord` (`ts`, `taskId`, `model`, tokens, `costUsd`, `provider`) | `commit()` | `ts` |
| Bloques de foco `db.focusBlocks` | calendario/planificación | `commit()` | `start`, `end` |
| Reuniones | `meetings/service.ts` (`Meeting`, `createdAt`, `durationMs`, `taskId?`) | `commit()` | `createdAt` |
| Latido `db.heartbeat` | `index.ts` (un único número, se sobrescribe) | `commit()` | solo el último |
| Memoria documental | `memory/` (`memDb`: `files`, `chunks`, `feedback`, `metrics`, `news_*`) | propia | `updated`, `ts` |
| Feedback de memoria | tabla `feedback(path, vote, ts)` vía `memory:vote` | propia | `ts` |
| Registro de decisiones | `recordTask()` (`memory/indexer.ts`): al cerrar una tarea indexa título + notas | indexer | al cerrar |
| Memoria personal | `memoria.db`: `pai_facts`, `pai_fact_history`, `pai_episodes`, `pai_observations` | `personal/service.ts` | `created_at`, `updated_at` |

Proyectos: **no existe una entidad «proyecto»**. `Task.project` es un texto libre (más `client`, `folder`, `rmProject`). La relación tarea↔proyecto es solo esa cadena. [V]

## 2. Esquemas y relaciones relevantes

**Persistencia de `shutoki.db`** [V]: cada lista del estado (`tasks`, `entries`, `groups`, `usage`, `notifications`, `focusBlocks`, `architectures`, `diagrams`), `chats` y `kv` es una tabla `(key TEXT PK, ord INTEGER, data TEXT)` donde `data` es el JSON del objeto. No hay columnas por campo ni SQL relacional; para analizar hay que leer y parsear JSON. Se escribe solo lo cambiado (diff por fila) y hay copia diaria con `VACUUM INTO`.

**Campos de `Task`** [V]: `id`, `title`, `description`, `project`, `client`, `folder`, `priority` (`high|med|low`), `estimateMin`, `status` (`next|today|doing|review|done`), `recurrence`, `createdAt`, `doneAt`, `archived?`, `lastGenerated?`, `fromTemplate?`, `carried?`, `tags?`, `subtasks?`, `notes?`, `log?`, `sessions?`, `rmProject/rmIssue/rmActivity`, `issue/branch/pr`.

**Relaciones** [V]
- `Entry.taskId → Task.id`; `Chat` se indexa por `taskId`; `UsageRecord.taskId → Task.id`; `FocusBlock.taskId`; `Meeting.taskId?`; `SessionNote.convId → Chat`.
- `Task.fromTemplate → Task.id` (copias de tareas recurrentes).
- Sin claves foráneas reales: borrar una tarea deja huérfanos entradas/uso.

**Comportamiento de estado** [V] (`tasks/ipc.ts`, `timer.ts`, `scheduler.ts`)
- `status → done` fija `doneAt = Date.now()` si estaba vacío; cualquier otro estado lo **borra a `null`** (se pierde la fecha anterior).
- `startTimer` pasa `today|next → doing` automáticamente.
- El scheduler incrementa `carried` cuando la copia recurrente de ayer sigue abierta y la arrastra a `today`.
- Al arrancar, los timers abiertos se cierran al último `heartbeat` (puede sobreestimar o subestimar).
- `queueSummary` ignora tramos < 2 min y tareas sin carpeta.

**`memoria.db`** [V] (`personal/schema.ts`)
- `pai_facts(category profile|procedural, key, value, confidence, status proposed|confirmed|outdated|superseded, source_type user|conversation|inference|statistic, source_id, …)` con índice único `(category,key)` para estados vivos; `pai_fact_history` auditoría.
- `pai_episodes(type, title, summary, source_type, source_id, occurred_at, …)` con índice único `(source_type, source_id, type)` (anti-duplicado por origen).
- `pai_observations(metric, description, sample_size, confidence, period_start, period_end, created_at)` — ya existe, **sin índice único** y sin campo de procedencia ni de estado (ver §5).
- `createFact` con `source_type='user'` nace `confirmed`; con cualquier otro, `proposed`. Un hecho `confirmed` no lo pisa una inferencia (devuelve `conflict`). [V]

## 3. Señales disponibles y su fiabilidad

Principio: **actividad registrada ≠ tiempo real dedicado**. Una `Entry` mide el tiempo con el timer encendido, no el trabajo. Lo que sigue indica en cada caso qué se mide de verdad.

| Señal | Fuente real | Campos | Cálculo | Frecuencia posible | Fiabilidad | Limitaciones / sesgos |
|---|---|---|---|---|---|---|
| Horarios y frecuencia | `entries` | `start`, `end` | Histograma por hora/día de semana de inicios y duración | Diaria/semanal | **Media-alta** | Mide timer encendido; olvidos de parar; cierre por `heartbeat`; zona horaria local; si se registra tiempo a posteriori sesga |
| Distribución por proyecto | `entries` ⨝ `tasks.project` | `taskId`, `project`, duración | Suma de minutos por `project` normalizado | Semanal | **Media** | `project` es texto libre (variantes, vacío); tareas borradas pierden proyecto; tiempo ≠ esfuerzo |
| Tareas creadas | `tasks` | `createdAt` | Conteo por periodo | Diaria | **Media** | Incluye copias recurrentes y propuestas de reuniones: filtrar `fromTemplate` |
| Tareas completadas | `tasks` | `doneAt`, `status` | Conteo por `doneAt` | Diaria | **Media** | `doneAt` se borra si se reabre; se marca `done` a veces en bloque; CI también lo fija (`ci.ts`) |
| Tareas pospuestas | `tasks.carried` | `carried` | Suma/promedio | Diaria | **Baja-media** | Solo cuenta arrastres de recurrentes; para tareas normales no hay señal de posposición |
| Tareas reabiertas | — | `doneAt` previa | **No calculable hoy** | — | — | `doneAt` se pierde al reabrir; no hay histórico de estados |
| Tipos de actividad frecuentes | `chat.activity[]` | `kind`, `tool`, `target`, `ts` | Frecuencia por `kind` | Semanal | **Media-alta** | Sólo lo hecho por la IA en chats; `activity` puede podarse (ver §5) |
| Tecnologías y herramientas | `activity.target` (extensiones), `task.tags`, `folder`, `branch`, `chat.model/provider`, `usage.model` | extensión de archivo, tags | Conteo de extensiones y proveedores | Semanal | **Media** | Extensión ≠ tecnología (`.ts` en Node y en React); además `memory/news.ts#detectStack` ya infiere el stack de las carpetas y puede reutilizarse |
| Cambios de prioridad | — | `priority` solo valor actual | **No calculable** | — | — | No hay histórico; `task:save` sobrescribe |
| Patrones de organización | `tasks.status/subtasks/estimateMin/focusBlocks` | varios | Ratio con subtareas, estimaciones vs. tiempo real (`estimateMin` vs suma de `entries`), uso de foco | Semanal | **Media-baja** | `estimateMin` opcional; estado actual, no trayectoria |
| Correcciones explícitas | chat `messages[]` (rol `user`) | `text` | Solo detección por texto («no, mejor…», «eso no») | — | **Baja** | No hay marca estructurada de corrección en `ChatMessage`; heurística de lenguaje → alto riesgo de falsos positivos |
| Preferencias declaradas | chat `messages[]` + notas de sesión (`decisions`) | `text`, `decisions[]` | Extraer por Claude; entra como `hypothesis` | Por sesión | **Baja-media** | Declarar ≠ preferir siempre; contexto de la tarea |
| Feedback de utilidad | `memory/feedback` | `path`, `vote`, `ts` | Conteo por vez | Continua | **Alta** (explícito) | Solo sobre resultados de la memoria documental, no sobre el chat |
| Evolución de proyectos | `tasks` por `project` a lo largo del tiempo + `sessions[].decisions` | `createdAt`, `doneAt`, `title`, `decisions` | Series temporales por proyecto; cambios de tags/stack | Mensual | **Media-baja** | Texto libre; sin histórico de cambios del proyecto; los cambios de rumbo requieren interpretación |
| Coste y uso de IA | `usage` | `ts`, `model`, tokens, `costUsd` | Agregados por día/proveedor | Diaria | **Alta** | Solo lo que la app lanza; no cubre Claude Code abierto fuera de la app |
| Reuniones | `Meeting` | `createdAt`, `durationMs`, `taskId` | Conteo/duración | Semanal | **Media** | Dependen de que se graben |

Todas las señales «Alta/Media» son **deterministas** (agregados sobre datos ya guardados). Ninguna requiere IA para calcularse.

## 4. Señales que no se pueden calcular todavía

- **Reaperturas de tareas**: `doneAt` se anula al reabrir; sin histórico de transiciones. [V]
- **Cambios de prioridad y de estado en el tiempo**: no hay tabla de eventos ni `updatedAt`; solo el valor actual. [V]
- **Trayectoria de una tarea** (cuánto tiempo estuvo en `review`, etc.): imposible sin eventos.
- **Posposición real de tareas no recurrentes**: sin señal.
- **Correcciones del usuario al asistente** de forma fiable: no hay campo estructurado.
- **Trabajo fuera de la app** (editor sin timer, Claude Code abierto aparte): invisible.
- **Proyectos como entidad**: no hay `projects`; renombrar `project` rompe la serie histórica.
- **Datos sensibles de Claude Code** (transcripciones privadas del CLI, `~/.claude`): **fuera de alcance**, no se usarán por mecanismos no soportados.
- **[NV]** Ajustes de privacidad/exclusión específicos de Personal AI: no encontré en `Settings` una lista de exclusión por proyecto/tarea; solo el interruptor `personalAi`. Habría que crearla (decisión en §10).
- **[NV]** Poda de `chat.activity`/`messages` por antigüedad (si existe); no comprobé cuánto histórico se conserva realmente.

Se puede arrancar la captura de eventos hacia delante (sección 8, F3.0) para que estas señales existan en el futuro, pero **no se pueden reconstruir hacia atrás**.

## 5. Riesgos y problemas de calidad de datos

1. **`project` texto libre**: variantes («Nexu», «nexu », «NEXU») y vacíos. Requiere normalización determinista (minúsculas, trim) y una tabla de alias confirmada por el usuario.
2. **Tiempo ≠ trabajo**: olvidos de parar el timer, cierres por `heartbeat`, entradas muy largas. Limitar duraciones (p. ej. descartar tramos > 12 h o marcarlos «dudosos») y declararlo en la observación.
3. **`doneAt` volátil**: no usar `doneAt` como histórico de reaperturas.
4. **Datos huérfanos**: entradas/uso de tareas borradas.
5. **Tareas generadas** (recurrentes, propuestas de reunión, CI) inflan conteos: filtrar por `fromTemplate` y origen.
6. **Archivado**: `archived` excluye tareas, pero sus entradas siguen existiendo.
7. **Sesgo de supervivencia**: solo se ve lo registrado en la app.
8. **Muestras pequeñas**: con pocas observaciones cualquier «patrón» es ruido. Exigir umbral de muestra y de ventana.
9. **Privacidad**: títulos de tareas, descripciones, mensajes de chat y notas pueden contener datos sensibles, secretos o información de terceros. `redact()` tapa credenciales con patrones, pero no detecta datos personales de terceros ni información confidencial de clientes.
10. **`pai_observations` hoy es solo almacenamiento**: sin índice único (riesgo de duplicados al recalcular), sin procedencia, sin estado de vigencia, sin enlace a hechos. Para Fase 3 hará falta una migración **aditiva** de `memoria.db` (decisión en §10); no toca `shutoki.db`.
11. **Coste**: el volumen actual es pequeño (listas JSON en memoria); calcular agregados es barato. El coste real está en Claude (llamadas), no en las estadísticas.
12. **Interferencia con el chat**: el análisis no debe correr durante un `chat:send` ni bloquear el hilo principal; usar el mismo modelo de ejecución «en segundo plano y tolerante a fallos» que `queueSummary`.

## 6. Arquitectura propuesta

Nada se reconstruye: se añade un subdirectorio dentro de `src/main/features/personal/`, p. ej. `activity/`, que **lee** el estado con `getDb()` (solo lectura) y **escribe únicamente** a través de `personal()` (`createObservation`, `createFact`, `createEpisode`).

```
getDb() (solo lectura) ─► collectors ─► observations (deterministas)
                                          │
                                          ▼
                              detectores de patrones (estadística pura)
                                          │ (agregados, anonimizados, redactados)
                                          ▼
                       interpretación con Claude CLI (opcional, manual o diaria)
                                          │
                                          ▼
                        hipótesis (pai_facts, status=proposed, source=inference|statistic)
                                          │  confirmación explícita (UI)
                                          ▼
                              hecho confirmado (confirmFact)
```

Componentes
- **collectors**: funciones puras `getDb() → Observation[]`, una por señal de §3 (horarios, distribución por proyecto, creadas/completadas, `carried`, tipos de actividad, extensiones/proveedores). Sin I/O externo, sin IA, deterministas y testeables con datos sintéticos.
- **detectores de patrones**: aplican umbrales (muestra mínima, ventana mínima, estabilidad entre ventanas) y producen «patrón estadístico» con `sample_size`, `confidence` calculada por regla (no por Claude).
- **intérprete**: Claude CLI (`askClaude`, Haiku por defecto) recibe **solo agregados ya calculados y redactados** (nunca títulos de tareas ni mensajes crudos) y devuelve JSON con hipótesis. Claude **interpreta**, no calcula: no se le pide contar ni sumar. Se valida el JSON con esquema estricto y límites de longitud; si falla, se descarta.
- **separación de capas**:
  - Observaciones → `pai_observations` (datos y estadísticas, nunca se muestran al chat como hechos).
  - Hipótesis → `pai_facts` con `status='proposed'`, `source_type='inference'` (o `statistic`), `confidence` ≤ 0,6.
  - Hechos confirmados → solo por `confirmFact` desde acción explícita del usuario.
- **procedencia y trazabilidad**: cada hipótesis guarda en `source_id` un identificador `obs:<metric>:<periodo>[,…]` que apunta a las observaciones; `pai_fact_history` ya registra cambios. Las observaciones guardan metric + periodo + muestra. Falta (migración aditiva) un campo `inputs_hash` o `source_ref` para reproducir el cálculo.
- **detección de cambios y caducidad**: re-ejecutar el detector con la ventana actual; si un patrón deja de cumplirse en N ventanas consecutivas, la hipótesis `proposed` se retira y un hecho `confirmed` se **marca para revisión** (propuesta de `invalidate`), nunca se cambia solo.
- **anti-duplicados**: clave determinista `(category, key)` ya única en `pai_facts` para estados vivos [V]; para observaciones, clave `(metric, period_start, period_end)` con índice único (migración). Los cálculos son idempotentes: recalcular una ventana reemplaza, no suma.
- **privacidad**: lista de exclusión (proyectos, carpetas, tareas) en ajustes; `redact()` sobre cualquier texto que salga hacia hipótesis; no se envía a Claude contenido crudo; nada de contenido de chats por defecto; opción de borrar todo lo derivado.
- **coste y frecuencia**: colectores y detectores locales: una pasada al día o bajo demanda (milisegundos con volúmenes actuales). Llamada a Claude: **como máximo una por ventana (semanal)** y solo si cambian los agregados (hash), usando Haiku; manual por defecto. Sin llamadas periódicas automáticas sin aprobar (norma de CLAUDE.md).
- **respeto de ajustes**: todo condicionado a `settings.personalAi`; sin ese interruptor no se recoge, no se calcula y no se llama a la IA.

Restricciones de compatibilidad (cumplimiento verificado en diseño)
- No toca `shutoki.db` ni sus estructuras: lectura vía `getDb()`, ningún `commit()` ni cambio de `DB`. [por diseño]
- No interfiere con el chat: proceso en segundo plano, errores aislados con try/catch; el contexto del chat sigue usando solo hechos confirmados (Fase 2).
- Sin llamadas externas ni servicios de pago: Claude CLI local ya instalado; sin SDK ni API de Anthropic.
- Sin datos privados de Claude Code por vías no soportadas: solo lo que la app ya guarda.

## 7. Modelo de aprendizaje supervisado

Flujo: **Actividad → Observaciones → Patrones → Interpretación → Hipótesis → Confirmación del usuario → Memoria personal**.

| Etapa | Qué es | Quién la produce | ¿Automático? |
|---|---|---|---|
| Observación | Dato calculado: «semana 12–18: 14,5 h en `nexu`, 3,0 h en `fintoc`» | Código determinista | Sí, se guarda |
| Patrón estadístico | «En 6 de 8 semanas más del 60 % del tiempo es `nexu`» (muestra y ventana) | Código determinista | Sí, se guarda como observación |
| Interpretación | Texto que explica el patrón | Claude (solo agregados) | Se genera, no se guarda como hecho |
| Hipótesis | «Parece que trabajas principalmente en Nexu» | Claude + validación | Se guarda **propuesta** (`proposed`), no entra al chat |
| Confirmación | El usuario acepta, edita o rechaza | Usuario | Requiere acción explícita |
| Hecho personal | `confirmed`, `source_type='user'` en la práctica de la confirmación | `confirmFact` | Solo tras confirmación |

Ejemplos
1. **Proyectos habituales**: observaciones de horas por `project` → patrón «dominante 3 de 4 semanas» → hipótesis «Trabajas sobre todo en Nexu» → el usuario confirma → hecho `profile`.
2. **Organización recurrente**: observación «80 % de los inicios de timer entre 9–11 h» → hipótesis «Prefieres trabajar por la mañana» → el usuario puede rechazar (p. ej. «es solo este mes»). Sin confirmación no influye en nada.
3. **Tecnologías frecuentes**: extensiones y tags dominantes → hipótesis «Usas TypeScript y React» (ya confirmable manualmente en Fase 2).
4. **Cambio de rumbo de un proyecto**: patrón «hasta febrero tags `backend`; desde marzo `ui`» → hipótesis de evolución → el usuario confirma como episodio `milestone` o la descarta. Es una de las inferencias más inciertas; confianza máxima baja.

**Garantía de que una inferencia nunca se convierte sola en hecho** (reglas duras)
- Escrituras automáticas solo en `pai_observations`, y en `pai_facts` únicamente con `status='proposed'` y `source_type ∈ {inference, statistic}`.
- Solo `confirmFact`/`createFact` con `source_type='user'` crean `confirmed`; el módulo de actividad **no tendrá acceso** a esa vía (se prueba con test).
- El contexto del chat (Fase 2) solo lee `confirmed` [V]: las hipótesis no llegan nunca al prompt.
- Un patrón que deja de cumplirse nunca borra ni edita un hecho confirmado; solo propone revisión.
- Todo es reversible: borrar hipótesis/observaciones derivadas sin tocar el resto.

## 8. Propuesta de implementación por sub-fases

- **F3.0 — Preparación (sin análisis)**: migración aditiva `memoria.db` v2 (índice único de observaciones, campo de procedencia, estado de vigencia); lista de exclusión en ajustes; (opcional) log de eventos de tareas en `memoria.db` (cambios de estado/prioridad) para que existan señales futuras. No toca `shutoki.db`.
- **F3.1 — Colectores deterministas**: horarios, distribución por proyecto, creadas/completadas, `carried`, actividad y tecnologías. Tests con datos sintéticos.
- **F3.2 — Detectores y observaciones**: umbrales, ventanas, idempotencia, caducidad de patrones. Sin IA.
- **F3.3 — Panel de observaciones (solo lectura)**: ver datos y estadísticas; cada observación con su procedencia. Sin IA aún.
- **F3.4 — Interpretación con Claude**: manual primero; agregados redactados; JSON validado; genera hipótesis `proposed`.
- **F3.5 — Revisión y confirmación**: UI para aceptar/editar/rechazar; revisión de patrones caducos.
- **F3.6 — Programación y mantenimiento**: pasada diaria local; interpretación semanal opcional; métricas.

Cada sub-fase termina en un punto estable, con aprobación antes de pasar a la siguiente.

## 9. Pruebas necesarias

- **Unitarias** (`node:sqlite` sobre BD temporal, datos sintéticos, nunca datos reales): cada colector con tareas/entradas fabricadas; normalización de `project`; filtros de generadas; tramos dudosos.
- **Idempotencia**: recalcular dos veces no duplica observaciones ni hipótesis.
- **Umbrales**: muestra insuficiente no genera patrón.
- **Caducidad**: patrón que desaparece retira la hipótesis; hecho confirmado no se modifica.
- **Seguridad de estado**: el módulo no puede llamar a `confirmFact` ni crear `confirmed`; ningún test debe encontrar `confirmed` creado por el módulo.
- **Privacidad**: exclusiones respetadas; `redact()` sobre salidas; el prompt a Claude no contiene títulos, descripciones ni mensajes.
- **Ajuste desactivado**: con `personalAi=false` no se recopila, no se calcula, no se llama a Claude.
- **Aislamiento**: `shutoki.db` idéntica byte a byte (hash) antes y después; el chat funciona con la fase activada (reutilizar E2E `personal-chat.spec.ts`).
- **Claude simulado**: CLI falso (como los fixtures de Fase 2) con salidas válidas, mal formadas, vacías y maliciosas (inyección en las hipótesis).
- **Rendimiento**: tiempo con 10 000 tareas / 100 000 entradas sintéticas.
- **Regresión**: `npm run test:personal`, `test:personal:context`, E2E y `typecheck`.

## 10. Decisiones que necesitan aprobación antes de implementar

1. **¿Migración aditiva de `memoria.db`?** (índice único y procedencia en `pai_observations`, estado de vigencia). Alternativa: tabla nueva `pai_patterns`.
2. **¿Registrar eventos de tareas** (cambios de estado y prioridad) en `memoria.db` desde ahora? Sin esto, reaperturas, prioridad y trayectoria seguirán sin poder calcularse. Implica un gancho de solo lectura en `task:save`, que es código existente.
3. **Lista de exclusión**: ¿por proyecto, por carpeta, por tarea, o todo? ¿Dónde se guarda (ajustes en `shutoki.db` vs `memoria.db`)? Guardarlo en `Settings` implica tocar `types.ts` y `db.ts`.
4. **¿Se permite enviar a Claude agregados** (proyectos y recuentos) o solo categorías anónimas («proyecto A»)? Los nombres de proyecto pueden ser sensibles.
5. **Frecuencia** de interpretación: manual, semanal o diaria. Recomiendo manual al principio.
6. **Umbrales** de muestra, ventana y confianza máxima de las hipótesis (propongo ≥ 4 semanas, ≥ 20 observaciones, confianza ≤ 0,6).
7. **Normalización de `project`**: ¿alias confirmados por el usuario?
8. **Qué señales entran en la primera entrega**; recomiendo: horarios, distribución por proyecto, tareas completadas, tecnologías. Dejar fuera (por baja fiabilidad) correcciones explícitas y preferencias por texto hasta F3.5.
9. **Contenido de chat**: ¿se permite alguna vez analizar mensajes? Por defecto **no** (solo metadatos).
10. **Retención**: cuánto tiempo se guardan observaciones y cómo se borran.

---

## Datos no verificados

- Existencia y alcance de una lista de exclusión/privacidad para Personal AI en `Settings` (no hallada; sin lectura completa de `Settings`).
- Retención/poda real de `chat.activity` y `chat.messages`.
- Cómo se origina el cambio de prioridad en la UI (solo vi `task:save`; no revisé el renderer).
- Contenido real de `shutoki.db` del usuario: **no se abrió**; todas las conclusiones salen del código y los tipos.
- Alcance exacto de `db.focusBlocks` y de `calendar` (solo el tipo `FocusBlock`).
- Comportamiento de `ci.ts` y `meetings` al crear/cerrar tareas (solo se vieron las líneas que asignan `doneAt`/`createdAt`).
- `ai/learning.ts` (`db.learning`) y su relación con las señales de aprendizaje: no analizado.

---

# Auditoría complementaria F3.0-A

Solo lectura: no se ha modificado código, tipos, configuración ni bases de datos, ni se han ejecutado pruebas. Convención: **[V]** verificado en el código; **[NV]** no verificado.

## A1. Rutas de escritura de tareas

Todas mutan el objeto en memoria de `getDb().tasks` (los repos `tasksRepo` devuelven las mismas referencias) y persisten con `commit()` → `save()` → `store.write(db)`.

| # | Archivo · función | Qué hace / campos | ¿Estado anterior? | ¿`commit()`? | ¿Sin `task:save`? |
|---|---|---|---|---|---|
| 1 | `tasks/ipc.ts` · `task:save` (alta) | `push` con valores por defecto + `...t` | No aplica | Sí (+ `generateRecurring()`) | — |
| 2 | `tasks/ipc.ts` · `task:save` (edición) | `{...db.tasks[i], ...t}` reemplaza el objeto; `doneAt` según `status`; si pasa a `done` para el timer y llama a `recordTask` | Sí (`db.tasks[i]` antes de reemplazar) | Sí | — |
| 3 | `tasks/ipc.ts` · `task:delete` | Filtra la tarea; borra sus chats, `entries` y `focusBlocks`; desvincula notas | Sí | Sí | **Sí** |
| 4 | `tasks/ipc.ts` · `group:delete` | Quita `groupIds` de las tareas | Sí | Sí | **Sí** |
| 5 | `tasks/ipc.ts` · `undo:restore` | Vuelve a insertar tareas/entradas/chats borrados (reaparecen con su `id` original) | No | Sí | **Sí** |
| 6 | `time/timer.ts` · `startTimer` | `today|next → doing` | Sí (lee `status`) | **No**: lo hacen quienes lo llaman (`time/ipc.ts`, `ipc.ts:81`, `ai/chat.ts:627` vía `ensureTimer`, `calendar/service.ts:371`) | **Sí** (4 llamantes) |
| 7 | `time/timer.ts` · `queueSummary` | Añade a `t.log` a los ≥2 min, en diferido (2 s) | — | Sí | **Sí** |
| 8 | `time/scheduler.ts` · `generateRecurring` | Alta de copia (`fromTemplate`, `status:'today'`, `createdAt`); si la copia sigue abierta: `status→today` (salvo `doing`) y `carried++`; escribe `lastGenerated` en la plantilla | Sí en el arrastre; no en el alta | Sí, al final si hubo cambios | **Sí**; se invoca desde `task:save`, `index.ts:156` y `index.ts:178` (arranque y periódico) |
| 9 | `meetings/service.ts` · `createMeetingTasks` | Alta con `status:'next'`, prioridad validada, `project:''` | No aplica | Sí (si `n>0`) | **Sí** (`meetings:createTasks`) |
| 10 | `dev/ci.ts` · `syncStatus` | `status→review` (+`reviewPr`), `→done` (+`doneAt`, para el timer, `recordTask`), `→doing` | Sí (`task.status` antes) | Sí, en cada rama | **Sí** (sondeo periódico de PR) |
| 11 | `dev/forge.ts` | `issue`, `branch`, `pr` | Sí | [NV] no revisé el `commit()` de cada punto | **Sí** |
| 12 | `ai/ipc.ts` · `chat:summarize` | `workDone` | Sí | Sí | **Sí** |
| 13 | `ai/sessions.ts` · `createNote`, `deleteNote`, `pendingToSubtask` | `sessions`, `subtasks` | Sí | Sí | **Sí** |
| 14 | `db.ts` · `replaceDb` (importar) | Sustituye **todo** el estado (con snapshot previo) | Sí | Sí | **Sí** |
| 15 | `db.ts` · `normalize` / `initDb` | Migraciones al arrancar, sin eventos | — | — | **Sí** |

Otros hallazgos [V]:
- **`archived` no tiene ningún escritor**: solo se lee (assistant, ci, telegram, scheduler, utils). No existe «archivar» como transición hoy.
- **`priority` solo cambia** por `task:save` (formulario `TaskModal`, y el alta del asistente). No hay otro camino.
- Cambios de **`status`** fuera de `task:save`: filas 6, 8 y 10. Un registro basado solo en `task:save` perdería entre otros el paso automático a `doing` al arrancar el timer (el camino más frecuente), los cierres por PR fusionado y los arrastres.
- Cada vez que el formulario `TaskModal` guarda envía **todos** los campos (también los que no cambian): `task:save` no equivale a «cambio».
- `startTimer` muta el estado y no hace `commit()` propio: el evento no puede engancharse en la mutación sin ver el siguiente `commit()`.

### Punto recomendado para capturar transiciones

**La comparación de estados en `commit()`/`save()` (`db.ts`)**, no en cada ruta ni en `task:save`.

Motivos:
1. **Toda** la lista anterior termina en `commit()` → `save()` [V]; es el único cuello de botella y cubre también rutas futuras.
2. El almacén ya compara contra el estado anterior (`sqlite-store.ts`: `snapshotOf`/`apply` guardan `cache` por fila) [V]: existe el patrón «anterior vs. nuevo».
3. Un diff elimina duplicados por construcción: una transición se registra solo si `status`/`priority` difieren del último estado **conocido**, aunque el formulario mande el mismo valor.

Diseño mínimo (sin implementar): un observador que mantenga en memoria un mapa `id → {status, priority, project, doneAt, archived}` y, en cada `save()`, compare solo esos campos (no serializa tareas completas) y emita eventos hacia `memoria.db`.

Salvedades que F3.0-B debe resolver:
- **Línea base**: la primera lectura al arrancar y `replaceDb` no deben generar eventos (marcar «importación»).
- **Coalescencia**: si dos cambios ocurren entre dos `commit()` se verá uno solo (`today→doing→done` aparecería como `today→done`). Aceptable y documentable.
- **Alta y borrado**: `id` nuevo = `created`; `id` desaparecido = `deleted`; reaparición tras `undo:restore` = `restored` (no es un alta nueva).
- **Doble fuente**: no mezclar con ganchos en `task:save`; un único observador.
- **Fallo aislado**: un error al escribir en `memoria.db` no debe romper `commit()` (try/catch) ni bloquear el guardado de `shutoki.db`.
- **Respeto de ajustes**: sin `personalAi` el observador no escribe; las exclusiones se aplican antes de emitir.
- **Origen del cambio**: el diff no distingue quién lo causó (usuario, CI, scheduler). Si interesa, un campo `origin` requiere marcar el contexto antes de mutar; recomiendo dejarlo fuera de F3.0-B y tratar «cualquier causa» como una sola señal.
- Tocar `commit()` es **código existente de la app** (no `shutoki.db` ni sus tablas); es el único cambio fuera de `personal/` y debe aprobarse expresamente.

## A2. Settings y privacidad

- **Tipo**: `interface Settings` en `shared/types.ts` (≈ líneas 591–760), campos opcionales con comentario. `personalAi?: boolean` (≈ 690) con la documentación «desactivado por defecto; desactivarlo no borra nada». [V]
- **Valores por defecto**: `DEFAULT_SETTINGS` en `db.ts`. `personalAi` **no figura**, así que `undefined` ≡ desactivado. [V]
- **Normalización**: `normalize()` hace `{...DEFAULT_SETTINGS, ...raw.settings}` y migraciones puntuales (`redmineUrl` fijo, modelos, `openModeChat`, `tokenSavingsApplied`). `personalAi` no necesita migración. [V]
- **Persistencia**: `settings` va al almacén `kv` de `shutoki.db` como un único JSON. [V]
- **IPC**: `settings:save` (`ipc.ts:118`) hace `db.settings = {...db.settings, ...s, redmineUrl}` y `commit()`. Es una **fusión**: un campo ausente en `s` se conserva. [V] Los ajustes llegan al renderer en el estado completo (`push()`), sin canal de lectura aparte.
- **Interfaz**: `SettingsView.tsx` trabaja con un borrador en memoria (`draft`); `save()` compone un objeto con una lista explícita de campos (`personalAi: s.personalAi === true` en la línea ≈ 283). El interruptor está en la tarjeta de comandos/permisos (≈ línea 523): «Usar mi memoria personal en los chats» con el aviso de que se envía al proveedor. [V]
- **Lectura en main**: `personalEnabled()` en `personal/context/runtime.ts:14` = `getDb().settings.personalAi === true`. [V]
- **Exclusiones existentes**: **ninguna** para Personal AI. [V] (No hay lista por proyecto, carpeta o tarea en `Settings`.)

### Diseño de exclusiones sin tocar `shutoki.db`

Técnicamente posible: guardarlas **en `memoria.db`**, en una tabla nueva `pai_exclusions` (migración aditiva de `personal/schema.ts`, v2), y exponerlas por canales IPC nuevos (`personal:exclusions`, `personal:exclusion-add`, `personal:exclusion-remove`) con los tres pasos de CLAUDE.md (tipo en `IpcChannels`, `api()` en `personal/ipc.ts`, llamada del renderer).

Esquema propuesto (no creado):
```
pai_exclusions(id, kind CHECK IN ('project','folder','task'), value, created_at)
UNIQUE(kind, value)
```
Reglas de coincidencia (deterministas, calculadas en main):
- **project**: normalizado (`trim`, minúsculas) frente a `Task.project`; las tareas con proyecto vacío no coinciden.
- **folder**: prefijo de ruta con `path.resolve(...).toLowerCase()` (patrón ya usado en `dev/git.ts:62`) contra `effectiveTask(t).folder`, que incluye las carpetas de grupos.
- **task**: por `id`. Un `id` huérfano tras borrar la tarea es inocuo.

Condiciones:
- La interfaz se añade a `SettingsView.tsx` (nueva tarjeta junto a `personalAi`), pero **los datos no entran en `Settings`**, por lo que ni `types.ts: Settings`, ni `DEFAULT_SETTINGS`, ni `normalize()`, ni la lista de `save()` cambian. El `personalAi` sigue en `shutoki.db`, sin cambios.
- Efecto retroactivo: añadir una exclusión debe **borrar o excluir** lo ya derivado (observaciones/hipótesis de esa tarea o proyecto). Requiere guardar en cada observación a qué proyecto/tarea se refiere, o recalcular desde cero. Decisión para F3.0-B.
- Los eventos de transición de tareas excluidas **no se registran** (se comprueba antes de escribir).
- Riesgo: la exclusión por proyecto es sensible a variantes de escritura; la UI debe ofrecer los proyectos existentes en lugar de texto libre.
- **Limitación importante**: si `memoria.db` se restaura desde una copia antigua, las exclusiones también retroceden. Documentarlo y/o incluir `pai_exclusions` en la comprobación de `backup.ts`. [NV] cómo restaura exactamente `backup.ts` esa tabla nueva.

## A3. Historial y retención

| Dato | Límite o poda | Estado |
|---|---|---|
| `chat.messages` | **Ninguna poda automática** encontrada; solo `chat.reset` lo vacía (nuevo chat conservando proveedor/modelo/`createdAt`) | [V] en `ai/*.ts`; [NV] en el resto del código |
| `chat.activity` | Máx. **300** por chat (`MAX_ACTIVITY`, `chat.ts:26`; `splice` en 418 y 507) | [V] |
| `db.usage` | Máx. **5000** registros globales (`MAX_USAGE_RECORDS`, `chat.ts:28`; recorta los más antiguos en 372 y 541) | [V] |
| `task.sessions` | Últimas **30** notas por tarea (`MAX_NOTES`, `sessions.ts:100`) | [V] |
| `db.focusBlocks` | Los bloques cuyo `end` es anterior a 7 días se borran en `checkFocusBlocks` (`calendar/service.ts:379`) | [V] |
| `entries` | No hay poda por antigüedad | [V] en lo revisado |
| `task.log` | Sin límite hallado | [V] en `timer.ts` |
| Copias de seguridad de `shutoki.db` | Una por día (`VACUUM INTO` en `sqlite-store.ts`); no vi rotación | [NV] si se borran las antiguas |
| Audio de reuniones | Setting `meetingAudioDays` | [V] solo el tipo |

Borrado de tareas (`task:delete`) [V]:
- **Se borran** sus chats (cancela el proceso antes), sus `entries` y sus `focusBlocks`; se matan sus terminales.
- **Se conservan**: las notas (solo pierden el vínculo), los `usage` (con `taskId` huérfano), y las reuniones (campo `taskId` huérfano; [NV] si se limpia).
- **Deshacer** (`undo:restore`) devuelve tareas, entradas y chats, pero **no** los bloques de foco ni los `usage`; la ventana de deshacer es la del aviso en pantalla (UI).

### Riesgos de retención y eliminación para Personal AI
1. **Pérdida del histórico base**: al borrar una tarea desaparecen sus `entries`; las observaciones que ya se calcularon solo viven en `memoria.db`. Si no se guardan agregados periódicos, las series de horas por proyecto **cambian retroactivamente** al borrar tareas. Mitigación: observaciones inmutables por periodo cerrado + `inputs` registrados.
2. **Muestras sesgadas por `usage`**: con tope de 5000 registros el consumo antiguo se pierde; no usarlo para series largas.
3. **`activity` acotada a 300 por chat**: las frecuencias de tipos de actividad están sesgadas hacia lo reciente en chats largos.
4. **`chat.messages` sin tope**: permitiría analizar texto, pero se desaconseja (privacidad; ya decidido por defecto «solo metadatos»).
5. **Eventos propios**: si `memoria.db` guarda eventos de transición, deben borrarse al eliminar la tarea o conservarse como anónimos. Decisión de privacidad: recomiendo **borrar con la tarea** los eventos y las observaciones atribuidas solo a ella, y mantener los agregados por proyecto.
6. **Importar/restaurar** (`replaceDb`, `undo:restore`) puede crear divergencias entre `shutoki.db` y `memoria.db`; el observador debe tratarlos como líneas base, no como transiciones.
7. **Retención propia**: definir ventana máxima para eventos crudos (p. ej. 12 meses) y compactarlos en agregados.

## A4. Prioridad y estado en el renderer

Puntos de escritura (todos usan `task:save`) [V]:

| Componente | Acción | ¿Transición real? |
|---|---|---|
| `tasks/TaskModal.tsx:111` | Guardar el formulario: envía `status` y `priority` siempre | **Solo si cambian** respecto al valor previo. Único lugar donde cambia la prioridad de una tarea existente |
| `tasks/Board.tsx:48` | Arrastrar tarjeta a otra columna (`drop`) | Real si la columna difiere; arrastrar a la misma no cambia nada |
| `tasks/TaskRow.tsx:39` | Casilla: `done ↔ today` | Real. **Reabrir** siempre vuelve a `today` (no hay forma de reabrir a otro estado) |
| `layout/HomeV2.tsx:149,152,220` | Alta; casilla; botón «A hoy» (`next → today`) | Real |
| `layout/Panel.tsx:161,170,171` | Alta; columna «en marcha» (`doing` + `timer:start`); otra columna (`today`) | Real |
| `layout/Assistant.tsx:26,30` | El asistente crea o cambia estado | Real, pero originado por el asistente (acción confirmada por el usuario) |
| `mini/Mini.tsx:355` | Alta rápida | Alta |
| `tasks/TaskInfoModal.tsx:22` | Marcar subtarea | **No** es estado de tarea |
| `tasks/FilterBar`, `FocusBlockButton` («Mañana») | Filtros / bloque de calendario | **Solo visualización o calendario**: no cambian la tarea |

Hallazgos:
- **Posposición**: **no existe** una acción de pospuesta en el renderer. «Mañana» en `FocusBlockButton` agenda un bloque de calendario, no cambia la tarea. La única señal de arrastre es `carried`, creado por `generateRecurring` en tareas con `fromTemplate`. Posponer tareas no recurrentes **no es medible** hoy. [V]
- **Recurrentes**: la plantilla (`recurrence.type != 'none'`) genera copias (`fromTemplate`) y `isWorkTask` las excluye del trabajo normal; `Panel`/`TaskRow` pintan «rutina» y «N d pendiente» (visualización de `carried`). [V]
- **Reapertura**: `done→today` es identificable por diff (`doneAt` pasa de número a `null`). Hoy esa información se **pierde**; el observador la capturaría hacia delante.
- **Cambios de estado automáticos** (`doing` por el timer, `review/done/doing` por CI) no pasan por el renderer; solo el diff en `commit()` los ve.
- Las tareas tipo (`taskTemplates` en ajustes) fijan la prioridad inicial de las tareas nuevas: no son transiciones.

## A5. `ai/learning.ts`

Módulo completo leído (59 líneas). Es un **sistema de cursos y lecciones**, no aprendizaje sobre el usuario [V].
- **Almacena**: `db.learning: Record<lessonId, LessonState>` en el KV de `shutoki.db`. `LessonState = { text?, generatedAt?, done? }` (la lección redactada y si el usuario la marcó como hecha).
- **Calcula**: nada estadístico. `find(id)` localiza la lección en `TRACKS` (`shared/courses`); `openLesson` genera el texto una sola vez.
- **Proveedor**: `askClaude(prompt, claudeCmd, 600000, 'sonnet')`, es decir, el CLI de Claude con modelo Sonnet, **bajo demanda del usuario** (al abrir una lección sin texto, o con `force`); sin API ni servicio externo. Deduplica llamadas concurrentes con `pending`.
- **Patrones o aprendizaje**: ninguno; no observa tareas, tiempo ni chats.
- **Reutilizable**: solo `done` y `generatedAt` por lección como indicio débil de intereses de estudio; no recomiendo usarlo en F3 (sesgado, escaso).
- **Conflictos con Personal AI**: sin conflicto funcional. Posible confusión de nombres («learning») y de clave KV; Personal AI usa el prefijo `pai_` y otra base. Ambos usan `askClaude`, pero `learning` invoca Sonnet a petición, así que no compite por llamadas periódicas. Recomendación: no mezclar ni reutilizar el módulo; nombrar el nuevo directorio `personal/activity/` para evitar ambigüedad.
- Un detalle verificado: `learning` figura en `KV` de `sqlite-store.ts`, de modo que se persiste con el resto del estado.

## A6. Propuesta técnica final

**1. Punto de registro de eventos**: observador de diferencias de tareas en `commit()`/`save()` de `db.ts` (un único gancho, aprobado expresamente), que emite hacia `memoria.db`. Ningún gancho en `task:save`.

**2. Rutas que debe cubrir** (todas llegan a `commit()` [V]): `task:save` alta/edición; `task:delete`; `undo:restore`; `startTimer` (`today|next→doing`, vía `time/ipc.ts`, `ipc.ts:81`, `ai/chat.ts:627`, `calendar/service.ts:371`); `generateRecurring` (altas, `carried`, `→today`); `createMeetingTasks`; `ci.ts syncStatus` (`review`/`done`/`doing`); `replaceDb` (como línea base); `group:delete` (solo `groupIds`, ignorable). Pruebas de cada una en F3.0-B. Fuera de alcance por no afectar a transiciones: `workDone`, `sessions`, `subtasks`, `log`, `issue/branch/pr`.

**3. Exclusiones**: tabla `pai_exclusions` en `memoria.db` (A2), canales IPC nuevos, tarjeta de ajustes; sin tocar `Settings`. Se evalúan antes de emitir eventos y antes de calcular observaciones; añadir una exclusión purga lo ya derivado.

**4. Retención**: eventos crudos con ventana definida y compactación a agregados; borrar con la tarea los eventos atribuidos solo a ella; tratar import/restauración como línea base; no depender de `usage` ni de `activity` para series largas (A3).

**5. `ai/learning.ts`**: sin relación funcional; no se reutiliza ni se modifica. Separar nombres y prefijos.

**6. Cambios necesarios en F3.0-B** (propuestos, pendientes de aprobación):
- `personal/schema.ts`: migración v2 aditiva en `memoria.db`: `pai_task_events` (id de tarea, tipo, `from`, `to`, `at`, proyecto normalizado, `source`), `pai_exclusions`, índice único y procedencia en `pai_observations`. **Tabla de eventos nueva**: confirmar si los eventos se guardan con título (no recomendado; solo `taskId` y proyecto normalizado).
- `personal/activity/` (nuevo): observador de diferencias, normalización de proyecto, evaluación de exclusiones.
- `db.ts`: una llamada tolerante a fallos en `save()` hacia el observador (único cambio en código existente; no cambia el esquema ni los datos de `shutoki.db`).
- `shared/types.ts`: tipos IPC de exclusiones y consulta de eventos (sin tocar `Settings`).
- `personal/ipc.ts` + `SettingsView.tsx`: canales y tarjeta de exclusiones.
- Pruebas: nuevas en `tools/` con BD temporales; hash de `shutoki.db` sin variación por parte del módulo; diff de cada ruta de escritura; interruptor desactivado = sin eventos.

**Riesgos abiertos**: coalescencia de cambios entre commits; alcance del «origen»; tamaño de `pai_task_events`; restauración de copias de `memoria.db`; impacto de rendimiento del diff en cada `commit()` (barato si compara solo cinco campos; se medirá).

## A7. Datos no verificados en esta auditoría

- Todos los `commit()` de `dev/forge.ts` (filas 11).
- Rotación o borrado de las copias diarias de `shutoki.db`.
- Si hay poda de `chat.messages` fuera de `ai/*.ts`.
- Qué ocurre con `Meeting.taskId` al borrar una tarea.
- Cómo restaura `personal/backup.ts` una tabla nueva (`pai_exclusions`).
- Frecuencia exacta de `generateRecurring` en `index.ts:156/178` (solo vi que se invoca al arrancar y de forma periódica por contexto).
- Comportamiento de `Telegram` al modificar tareas: solo vi lecturas.
- Contenido real de `shutoki.db`: no se abrió.

## A8. Decisiones adicionales que necesitan aprobación (F3.0-B)

1. ¿Se autoriza el único gancho en `db.ts save()` (observador de diferencias, tolerante a fallos)?
2. ¿Eventos con `taskId` + proyecto normalizado, sin título? (Recomendado: sí, sin título.)
3. ¿Borrar los eventos al eliminar la tarea o conservarlos anonimizados?
4. Ventana de retención de eventos crudos (propongo 12 meses, luego agregados).
5. ¿Exclusiones: proyecto, carpeta y tarea, con efecto retroactivo (purgar lo derivado)?
6. ¿Incluir un campo `origin` (usuario/CI/scheduler)? Recomiendo aplazarlo.
7. ¿Aceptar la coalescencia de cambios entre commits?

---

## F3.0-B — Modelo de datos y migración

### 1. Preflight (comprobado, no asumido)

| Punto | Resultado |
|---|---|
| `dev/forge.ts` | Solo modifica `issue`, `branch`, `branchDir` y `pr`; nunca estado ni prioridad. Todas las rutas llaman a `commit()` → `save()`. |
| Borrado de tareas | Única ruta: `tasks/ipc.ts:60` (+ `replaceDb`). |
| Altas de tareas | `tasks/ipc.ts:30`, deshacer (`:90`), `meetings/service.ts:446`, `time/scheduler.ts:33`. Todas acaban en `save()`. |
| `Meeting.taskId` | No se limpia al borrar la tarea (referencia huérfana inofensiva para el observador; no se ha tocado). |
| `replaceDb` | Cubierto con una línea base explícita (`notifySaved('baseline')`) antes de `commit()`. |
| Copias / restauración de `memoria.db` | `restoreBackup` vuelca tabla a tabla; se adaptó (ver §5). |

Conclusión: ninguna ruta de escritura esquiva `save()`, así que el observador centralizado en `db.ts` las cubre todas. Limitación: varios cambios entre dos commits se funden en uno (decisión 7).

### 2. Cambios implementados
- `db.ts`: `setSaveObserver` / `notifySaved`; `save()` notifica tras escribir; `replaceDb` notifica `baseline`. Un fallo del observador se registra y se ignora: nunca rompe `commit()`.
- `personal/schema.ts`: migración **v2** (aditiva, transaccional, idempotente) con paso `apply` opcional.
- `personal/activity/exclusions.ts`, `observer.ts`, `index.ts` (nuevos).
- `personal/backup.ts`: `afterRestore` y `KEEP_LIVE`.
- IPC + tipos: `personal:task-events` (solo lectura), `personal:exclusions`, `personal:exclusion-add`, `personal:exclusion-remove`.
- UI: `settings/ExclusionsSettings.tsx` dentro de la tarjeta de la memoria personal; no usa el borrador de Ajustes ni `save()`.
- `startActivityObserver()` en `index.ts` tras `initDb()`.

### 3. Modelo de datos final (v2)
- `pai_task_events(id, task_id, project, type, from_status, to_status, from_priority, to_priority, at)`. `type` ∈ created/completed/reopened/status_changed/priority_changed. Sin título, descripción, comentarios ni `origin`. Índices por tarea, fecha y proyecto, más un índice único anti-duplicados.
- `pai_exclusions(id, kind, value, created_at, UNIQUE(kind, value))`, `kind` ∈ project/folder/task.
- `pai_exclusion_log(id, exclusion_id, action, kind, value, at, events_deleted, observations_deleted, observations_staled)`: trazabilidad de altas y bajas.
- `pai_observations` ampliada: `identity` (índice único parcial), `scope_kind`, `scope_value`, `provenance`, `input_hash`, `algo_version`, `validity`, `updated_at`. Las columnas de la fase 1 no cambian.

### 4. Migración
- v1 → v2 en transacción; si algo falla se revierte versión, tablas y columnas (probado).
- Columnas añadidas solo si faltan (`PRAGMA table_info`): re-ejecutable, también tras restaurar una copia v1.
- Duplicados de observaciones: la más reciente conserva la identidad; las anteriores pasan a `validity='superseded'` con identidad `…#dup<id>`. Nada se borra; el recuento queda en `pai_meta.observations_duplicates_v2`. La unicidad se crea después.
- Instantánea previa a migrar: ya la hace `ensureSchema`. `shutoki.db` no se modifica.

### 5. Reglas del observador y de las exclusiones
- Escribe solo con `settings.personalAi === true`; la línea base en memoria se mantiene siempre (activar el ajuste no genera eventos atrasados).
- `created` solo si `createdAt` tiene ≤60 s y no hay `fromTemplate` (así deshacer un borrado y las copias recurrentes no cuentan). `today` + aumento de `carried` (planificador) se ignora.
- El proyecto se guarda normalizado; la carpeta no se guarda: las exclusiones por carpeta se resuelven contra las tareas vivas.
- Retención 12 meses (al arrancar y como máximo cada 24 h).
- Exclusión (transacción única): borra eventos y observaciones del ámbito, y marca `stale` las observaciones derivadas globales vigentes. Retroactivo, trazado en `pai_exclusion_log`. Quitar una exclusión no recupera nada.
- Restauración: `pai_exclusions` y `pai_exclusion_log` se conservan siempre (una copia antigua no puede «des-excluir») y `afterRestore` reaplica la purga dentro de la misma transacción; si falla, se revierte todo.
- «Aplicar exclusiones antes de enviar a Claude»: el Context Engine no se ha modificado; en F3.0-B no hay agregados ni envío de actividad, por lo que `isExcluded`/`listExclusions` quedan listos para F3.1.

### 6. Pruebas
`npm run test:personal:activity` (nuevo): **24/24**, con bases temporales — migración v1→v2, idempotencia, duplicados, rollback, los 5 tipos de evento, sin título/descripción, borrado de tarea, arranque/importación/deshacer/recurrentes sin falsos eventos, desactivado, fallo de memoria sin romper, retención, exclusiones por proyecto/carpeta/tarea (retroactivas, transaccionales), restauración de copias v1 y v2 (tablas, índices, versión, `integrity_check`) y fallo en `afterRestore`.
Regresión: `test:personal` 28/28, `test:personal:context` 19/19. `npm run typecheck` limpio, `electron-vite build` correcto.
SHA256: `shutoki.db` de prueba sin cambios (S1) y el real idéntico antes y después (solo lectura).

### 7. Riesgos y limitaciones pendientes
- Varios cambios entre commits se funden en uno; reabrir y completar dentro del mismo commit no deja evento.
- Reaperturas del planificador y copias recurrentes no se registran (no son acciones del usuario).
- La purga retroactiva no se puede deshacer.
- Hechos/episodios con `source_type='statistic'` aún no se purgan (F3 no crea ninguno); revisar en F3.1.
- Una exclusión por carpeta solo alcanza tareas existentes; eventos de tareas ya borradas se eliminan igualmente al borrarlas.
- `Meeting.taskId` queda huérfano al borrar una tarea (preexistente).
- Tras restaurar, las observaciones derivadas globales pasan a `stale` si hay exclusiones (conservador).
- La UI no se ha probado en la app abierta; solo typecheck y build.

### 8. Archivos
Modificados: `src/main/db.ts`, `src/main/index.ts`, `src/main/features/personal/{schema,ipc,backup}.ts`, `src/shared/types.ts`, `src/renderer/src/components/settings/SettingsView.tsx`, `package.json`.
Nuevos: `src/main/features/personal/activity/{exclusions,observer,index}.ts`, `src/renderer/src/components/settings/ExclusionsSettings.tsx`, `tools/test-personal-activity.js`.

Detenido aquí a la espera de revisión. No se ha iniciado F3.1.

---

## F3.0-B — Revisión correctiva (auditoría de solo lectura)

Alcance: lectura de `activity/{observer,exclusions,index}.ts`, `db.ts` (`save`, `notifySaved`, `replaceDb`), `schema.ts` (v2), `backup.ts`, `service.ts`, `tasks/ipc.ts`, `meetings/service.ts`, `time/scheduler.ts`, `shared/util.ts` (`workFolder`), `context/retriever.ts` y `tools/test-personal-activity.js`. No se modificó código, pruebas, configuración ni bases de datos. Clasificación: **B** bloqueante, **I** importante, **m** menor, **OK** sin problema.

### Resumen de hallazgos

| # | Hallazgo | Clase |
|---|---|---|
| 1.1 | Crear → eliminar → «Deshacer» en <60 s genera un `created` con fecha de la restauración y se pierde el resto del historial | **I** |
| 1.2 | Deshacer sobre una tarea de más de 60 s: sin evento falso, pero su historial (ya purgado al borrar) no vuelve | m |
| 1.3 | Arranque, `replaceDb`, recurrentes, reuniones, reaparición de ids por otras vías | OK |
| 2.1 | Captura de mejor esfuerzo: si falla `memoria.db`, la transición se pierde sin reintento ni duplicado | m (documentar) |
| 2.2 | Un fallo del observador no afecta a `shutoki.db` | OK |
| 3.1 | La carpeta se resuelve con `fs.existsSync` y solo la primera carpeta de grupo con permiso de escritura: una exclusión por carpeta puede no aplicarse (disco desmontado, 2.ª carpeta, solo lectura) | **I** |
| 3.2 | Tras restaurar una copia antigua, eventos de tareas ya borradas en carpetas excluidas quedan hasta el siguiente arranque | **I** |
| 3.3 | La purga de observaciones por carpeta solo borra el ámbito idéntico, no subcarpetas ni observaciones de proyecto con tareas de esa carpeta | **I** (latente: hoy no hay derivadas) |
| 3.4 | No hace falta añadir `folder` a `pai_task_events` | OK |
| 4.1 | `getObservations` (usado por el recuperador del chat) no filtra `validity`: `stale` y `superseded` llegan al contexto enviado a Claude | **B para F3.1** (hoy solo afecta a duplicados `superseded` manuales) |
| 4.2 | Ninguna operación reactiva observaciones invalidadas | OK |
| 4.3 | Falta definir el protocolo de recálculo (identidad, `input_hash`, `algo_version`) | m (F3.1) |
| 5 | Observador síncrono en el hilo principal; coste estimado, **no medido** | m |
| 6.1 | Retención correcta, idempotente y atómica | OK |
| 6.2 | Si la limpieza falla, revierte también los eventos nuevos del mismo guardado; con Personal AI desactivado no se limpia | m |

### 1. Altas reales frente a restauraciones — Verificado
Código: `observer.ts` `observe()` (líneas 100-110), `tasks/ipc.ts` (`task:save`, `task:delete`, `undo:restore`), `db.ts` `replaceDb`, `meetings/service.ts:446`, `time/scheduler.ts:33-47`.

**Comportamiento real.** `created` se emite cuando un id aparece, `createdAt` tiene ≤60 s y no hay `fromTemplate`. `undo:restore` reinserta la tarea tal cual (conserva `createdAt`).
- **1.1 (I).** Secuencia: alta (evento `created`) → opcionalmente más cambios → `task:delete` (el observador borra todos sus eventos, decisión 3) → «Deshacer» a los pocos segundos (el aviso de deshacer dura segundos) → el id reaparece con `createdAt` aún <60 s → se registra **otro** `created` con `at` = momento de la restauración. No hay duplicado (el original ya se borró), pero la fecha es falsa y se pierden `completed`, `priority_changed`, etc. de ese intervalo. El caso de la prueba O4 usa `createdAt` de hace una hora y no cubre este.
- **1.2 (m).** Con `createdAt` antiguo no hay evento falso, pero el historial borrado tampoco se recupera. Es consecuencia de la decisión 3; aceptable si se documenta.
- **1.3 (OK).** Arranque: `baseline` sin eventos. `replaceDb`: `baseline` antes de `commit()`, y el `save()` posterior no encuentra diferencias. Recurrentes: copias con `fromTemplate` ignoradas; el arrastre del planificador (`carried`+1 → `today`) se ignora. Reuniones: `createMeetingTasks` crea tareas `next` sin `fromTemplate` → sí cuentan como `created` (acción confirmada por el usuario; sin `origin`, decisión 6). Reaparición de ids: solo por deshacer (los ids son `Date`+aleatorio) o por importación (línea base).

**Riesgo:** historial con una fecha de alta inexacta y sin sus transiciones. **Prueba:** falta «alta → borrar → deshacer en <60 s». **Recomendación mínima (sin tocar rutas):** el observador guarda en memoria los ids que desaparecieron en los últimos ~10 min (`Map<id, instante>`) y, si uno reaparece, lo adopta en silencio sin `created`. No requiere esquema ni cambios fuera de `observer.ts`. Documentar que el historial purgado al borrar no se restaura.

### 2. Fallos de persistencia — Verificado
Flujo: `commit()` → `save()` → `current().write(db)` → `notifySaved('save')` (try/catch) → `observe(tasks)` → `run()` (BEGIN IMMEDIATE…COMMIT, try/catch con `fail()` limitado a un registro por minuto) → `push()`.
- **Línea base:** `prev` avanza al inicio de `observe`, antes de escribir (línea 97), y también si Personal AI está desactivado o la escritura falla. `baseline()` la reemplaza al arrancar e importar.
- **Fallo en `memoria.db`:** la transacción es única (todo o nada). `prev` ya avanzó, así que **la transición se pierde para siempre**: no se reintenta y por tanto **no puede duplicarse**. Pérdida posible: los eventos de ese guardado (y, si coincidían, los borrados de eventos por tarea eliminada, que sí se corrigen en el siguiente arranque por `baseline`).
- **Fallo al escribir `shutoki.db`:** `write` lanza antes de `notifySaved`, `prev` no avanza y el siguiente guardado correcto registra la diferencia acumulada (se recupera, con la fecha del guardado que sí funcionó).
- **Efecto sobre `shutoki.db` (OK):** la escritura termina antes de notificar y el observador queda aislado por dos try/catch. Solo añade latencia síncrona antes de `push()`. La primera llamada puede ejecutar `personal()` (migración + instantánea) dentro de `save()`; es un coste único. `node:sqlite` abre con tiempo de espera 0 por defecto (no verificado en esta versión), de modo que un bloqueo ajeno daría error inmediato en vez de bloquear el hilo.
- **Conclusión:** **captura de mejor esfuerzo**, sin cola ni reintentos; no se justifican porque el dato es estadístico y un evento perdido no corrompe nada. El fallo es silencioso salvo un `console.error` por minuto.
**Prueba existente:** O7 (la conexión lanza). **Faltan:** fallo a mitad de la transacción (rollback sin eventos parciales) y que `save()` siga funcionando con un observador que lanza (requiere Electron; se puede probar `notifySaved` aislando `db.ts`). **Recomendación:** documentar la pérdida y, opcionalmente, un contador en memoria de eventos perdidos visible en `status` (sin persistir).

### 3. Exclusiones históricas por carpeta — Verificado
Código: `exclusions.ts` `isExcluded`, `matching`, `purgeFor`, `purgeAll`, `addExclusion`; `activity/index.ts` `refs()`; `workFolder`.

| Caso | Resultado |
|---|---|
| Carpeta con tareas vivas | Se purgan **con certeza** los eventos de esas tareas (por `task_id`), incluidos los registrados cuando la tarea estaba en otra carpeta (sobre-purga segura). |
| Tareas ya eliminadas | Sus eventos ya se borraron al eliminarlas; no hay nada que resolver. Excepción: copias restaurables (3.2). |
| Cambio de carpeta o grupo | Si la tarea **sigue** en la carpeta excluida se purga todo su historial. Si **salió** de ella, sus eventos antiguos no se pueden atribuir: permanecen. |
| Sin carpeta | `normFolder('')` = `''` → nunca coincide con una exclusión de carpeta (correcto). |
| Observaciones globales derivadas | Pasan a `stale` (conservador, sin atribución posible). |
| Copias antiguas | `pai_exclusions` vivas se conservan y `purgeAll` se reaplica en la misma transacción. |

- **3.1 (I).** `effectiveTask` usa `workFolder(…, fs.existsSync)`: la carpeta propia gana; si no, la **primera** carpeta de grupo con `access === 'write'` **que exista**. Consecuencias: (a) con el disco desmontado la tarea resuelve a `''` y **su evento se guarda sin excluir**; (b) una exclusión por una 2.ª carpeta del grupo, o por una carpeta de solo lectura, nunca coincide. **Recomendación:** que `folderOf` del observador devuelva todas las carpetas candidatas (propia + todas las del grupo, sin `existsSync`) y que `isExcluded` acepte una lista. Cambio acotado al observador y a `refs()`.
- **3.2 (I).** `purgeAll` solo ve tareas vivas. Al restaurar una copia antigua pueden volver eventos de tareas ya borradas cuya carpeta no se puede resolver; solo los elimina el siguiente `baseline` (al arrancar, y solo con Personal AI activado). **Recomendación:** que `afterRestore` también borre los eventos cuyo `task_id` no exista (misma lógica que `baseline`); es seguro porque esos eventos no pueden consultarse con sentido.
- **3.3 (I, latente).** `purgeFor` borra `scope_kind = kind AND scope_value = value`. Una exclusión de `C:\a` no borra observaciones de ámbito `folder` en `C:\a\sub`, ni de ámbito `project` calculadas con tareas de esa carpeta. Hoy no existen observaciones derivadas, así que no hay fuga; debe resolverse antes de F3.1 (prefijo con separador para carpetas y, para ámbitos mixtos, invalidar a `stale` en vez de intentar atribuir).
- **3.4 (OK).** **No se recomienda añadir `folder` a `pai_task_events`.** Con la decisión 3 las tareas borradas no dejan eventos, y la sobre-purga por `task_id` cubre las vivas. El único hueco real (tareas que salieron de la carpeta) es raro, y guardar rutas añadiría un dato más sensible que el proyecto. Los agregados de F3.1 deben filtrar siempre por la resolución **actual** de cada tarea, no por lo guardado.
**Pruebas:** X2 (carpeta y subcarpetas). Faltan: tarea que cambia de carpeta, grupo con varias carpetas/solo lectura, carpeta inexistente, subcarpeta con observación de ámbito `folder`, restauración con eventos huérfanos.

### 4. Identidad, vigencia y recálculo — Verificado (lectura + pruebas)
Escritores de `pai_observations` (grep completo): `service.createObservation` (INSERT con valores por defecto), `migrateObservations` (identidad y `superseded`) y `purgeFor` (DELETE y `active`→`stale`). No hay recálculo ni upsert todavía.
- **Significado actual.** `active`: vigente. `stale`: invalidada (p. ej. por una exclusión) y pendiente de recalcular. `superseded`: sustituida por otra de la misma identidad (hoy, duplicados de la migración). (El enunciado decía `valid`; el valor real es `active`.)
- **4.2 (OK).** Ninguna operación pasa de `stale`/`superseded` a `active`. Restaurar una copia antigua puede traer filas `active`, pero `purgeAll` vuelve a invalidar las derivadas globales y borra las de ámbito excluido mientras la exclusión exista; si la exclusión se retiró, no hay motivo para invalidar.
- **4.1 (B para F3.1).** `retriever.ts:126` llama a `getObservations({ limit: 200 })` y `service.getObservations` (línea 310) **no filtra por `validity`**: las `stale` y `superseded` entran en el contexto que se envía a Claude, y también salen por `personal:observations`. Hoy solo afecta a los duplicados `superseded` de la migración (comportamiento anterior a F3.0-B), pero en cuanto F3.1 cree derivadas, una observación invalidada por una exclusión seguiría llegando a Claude. **Recomendación:** `WHERE validity = 'active'` por defecto en `getObservations` (con un parámetro explícito para ver todas); es el servicio, no el motor de contexto.
- **4.3 (m).** La identidad no incluye `input_hash` ni `algo_version`, así que recalcular debe **actualizar en sitio** (nuevo hash/versión, `validity='active'`, `updated_at`) o marcar la anterior `superseded` con otra identidad. No debe usarse un upsert que ponga `active` sin comprobar que el nuevo cálculo ya respeta las exclusiones vigentes. Las observaciones nuevas de la fase 1 se crean con identidad nula (el índice único es parcial), por lo que allí los duplicados pueden reaparecer. Además, el recuento `observations_duplicates_v2` se sobrescribe si la migración se repite tras restaurar una copia v1.
**Pruebas:** M3 (duplicados) y X1 (`stale`). Faltan: `getObservations` oculta no vigentes, recálculo con mismo/otro hash, y que restaurar una copia antigua no reactiva una `stale` mientras exista la exclusión.

### 5. Rendimiento de `save()` — No verificado (estimación)
**Síncrono:** sí. `observe()` y `node:sqlite` (`DatabaseSync`) se ejecutan en el hilo principal dentro de `save()`. Intenté medir con bases temporales fuera del repositorio, pero la ejecución no fue autorizada, así que **no hay medidas**; lo siguiente es una estimación por análisis:
- **Comparación** (siempre, O(N)): construir el mapa, normalizar el proyecto y recorrer dos veces. Orden de magnitud: ~0,1 ms con 100 tareas, ~1 ms con 1.000, ~5-15 ms con 10.000. Sin cambios no abre `memoria.db`.
- **Escritura** (solo si hay eventos o tareas eliminadas): una transacción con `listExclusions` más unos pocos INSERT; no depende de N salvo los borrados. Con `synchronous` por defecto y WAL cada COMMIT fuerza fsync: típicamente 1-10 ms, y más con antivirus o disco lento. `refOf` llama a `effectiveTask` (con `existsSync`) solo por evento.
- **Contexto:** `sqlite-store.write(db)` ya recorre todo el estado en cada guardado, así que la comparación es del mismo orden y no cambia la complejidad.
**Recomendación:** si se quiere certeza, autorizar una medición con bases temporales (100/1.000/10.000 tareas, 1 y 50 cambios). No hace falta optimizar antes.

### 6. Retención — Verificado
Código: `observer.ts` `prune()` / `prune0()`.
- Solo ejecuta `DELETE FROM pai_task_events WHERE at < ahora − 365 días`: no toca hechos, episodios ni observaciones (OK). Idempotente por construcción (OK). Corre dentro de `run()`: todo o nada (OK).
- **6.2 (m).** `lastPrune` se fija antes del DELETE: si falla, no se reintenta hasta 24 h después. Cuando la limpieza va en el mismo guardado que nuevos eventos, un fallo revierte **también esos eventos**. Con Personal AI desactivado no se limpia, de modo que los eventos antiguos permanecen sin límite aunque no se registre nada nuevo. **Recomendación:** limpiar en una transacción propia y aunque el ajuste esté desactivado.
**Pruebas:** O9 (corte de 12 meses). Faltan: idempotencia explícita, fallo de limpieza sin estado parcial, limpieza con el ajuste desactivado.

### Orden de corrección sugerido
1. 4.1 filtro de vigencia en `getObservations` (antes de F3.1).
2. 3.1 y 3.3 resolución completa de carpetas y purga de ámbitos anidados.
3. 1.1 ids recientemente eliminados en el observador, y 3.2 limpieza de huérfanos en `afterRestore`.
4. 6.2, la medición del punto 5 y las pruebas que faltan.

Informe entregado en solo lectura. No se ha iniciado F3.1; a la espera de revisión explícita.

---

# F3.0-C — Correcciones de integridad, privacidad y retención

## Correcciones implementadas
1. **Observaciones vigentes**: `getObservations()` filtra `validity='active'` por defecto; `includeInactive: true` devuelve también `stale`/`superseded`. Afecta al Context Engine (sin tocarlo) y al IPC.
2. **Carpetas deterministas**: se evalúan todas las carpetas candidatas (propia + todas las de grupos, cualquier acceso, sin `existsSync`). Excluida si alguna coincide; `C:\proyecto` no excluye `C:\proyecto-otro`. No se guardan rutas en `pai_task_events`.
3. **Purga retroactiva**: una exclusión de carpeta cubre subcarpetas. Se borran las observaciones atribuibles; las globales o de ámbito mixto pasan a `stale`. Nunca se reactivan solas.
4. **Deshacer <60 s**: el observador recuerda en memoria los ids eliminados (10 min, máx. 2000); un id que reaparece se adopta sin `created`. `task:delete` / `undo:restore` intactos.
5. **`afterRestore`**: borra eventos huérfanos y reaplica las purgas dentro de la transacción de restauración (rollback total si falla). No toca hechos ni episodios.
6. **Retención**: transacción propia, independiente de la captura, también con `personalAi` desactivado; un fallo no revierte los eventos nuevos y se reintenta; solo borra eventos >12 meses; idempotente.

## Pruebas (resultados reales)
- `npm run test:personal:activity`: 49/49 · `npm run test:personal`: 28/28 · `npm run test:personal:context`: 19/19.
- `npm run typecheck`: limpio · `npx electron-vite build`: correcto (solo el aviso previo de WhatsAppView).

## Rendimiento (`node tools/perf-personal-activity.js`, BD temporal, mediana de 25 rondas)
| Tareas | Cambios | Comparación (ms) | Total con escritura (ms) | Escritura ≈ (ms) |
|---|---|---|---|---|
| 100 | 0 / 1 / 50 | 0.020 / 0.008 / 0.007 | 0.029 / 1.638 / 3.051 | 0.009 / 1.630 / 3.044 |
| 1000 | 0 / 1 / 50 | 0.072 / 0.090 / 0.061 | 0.104 / 1.755 / 2.495 | 0.032 / 1.665 / 2.434 |
| 10000 | 0 / 1 / 50 | 1.044 / 1.159 / 0.792 | 1.151 / 3.765 / 3.458 | 0.107 / 2.607 / 2.667 |
La comparación es O(N) y despreciable; la escritura es ~2–3 ms por transacción. No se requiere cambio de arquitectura. (Escritura = total − comparación; «comparación» se midió con el observador desactivado.)

## Limitaciones restantes
- Deshacer no recupera los eventos borrados con la tarea.
- La memoria de ids eliminados se pierde al reiniciar y caduca a los 10 min.
- Eventos de tareas que salieron de una carpeta excluida no son atribuibles.
- La atribución de observaciones se limita a las tareas vivas.
- Captura best-effort; no hay contador de eventos perdidos.
- `foldersOf` ignora el «acceso» del grupo (deliberado).
- La retención solo abre `memoria.db` si el archivo existe.
- `tools/test-personal-activity.js` quedó en LF (antes CRLF).

## Riesgos pendientes
- Hash de `shutoki.db` distinto antes/después: ver informe de entrega (la app Shutoki estaba abierta y escribe en esa BD; los scripts usan solo BD temporales).

---

## F3.0-C — Correcciones de integridad, privacidad y retención

Corrige los hallazgos de la revisión correctiva de F3.0-B. Sin colectores, detectores, estadísticas ni llamadas a Claude. `shutoki.db` y el Context Engine no se tocan; no se añaden títulos, descripciones ni `origin` a los eventos.

### Correcciones implementadas

1. **Vigencia de observaciones (4.1).** `getObservations()` devuelve solo `validity='active'`. El historial exige `includeInactive: true` (`ObservationFilter`). El filtro está en el servicio (SQL), así que lo heredan el recuperador del chat y el IPC `personal:observations`.
2. **Carpetas (3.1).** `foldersOf(t)` devuelve la carpeta propia y todas las de grupo, con cualquier acceso, sin `fs.existsSync`. `isExcluded` excluye si **cualquier** candidata cae dentro de la carpeta excluida (igualdad o prefijo con separador, así que `C:\proyecto` no excluye `C:\proyecto-otro`). No se guardan rutas en `pai_task_events`.
3. **Purga retroactiva de observaciones (3.3).** Para exclusiones de carpeta y proyecto se evalúa cada observación de ámbito `folder`/`project`:
   - se **borran** las atribuibles con seguridad (carpeta igual o dentro de la excluida; proyecto igual);
   - se marcan **`stale`** las derivadas activas de ámbito mixto o global (carpetas ancestras, o que contienen carpetas de las tareas afectadas);
   - nunca se reactiva nada.
4. **Crear → borrar → deshacer (1.1).** El observador recuerda en memoria los ids borrados (10 min, máx. 2000). Si reaparecen, no se emite `created`. `task:delete` y `undo:restore` no cambian.
5. **`afterRestore` (3.2).** Dentro de la transacción de restauración se eliminan los eventos de tareas que ya no existen (`purgeOrphanEvents`), se conservan las exclusiones vigentes y se reaplican las purgas. Cualquier fallo revierte todo. No se borran hechos confirmados ni episodios.
6. **Retención.** `retain()` corre en su **propia transacción**, separada de la captura, también con Personal AI desactivado (si `memoria.db` existe). Solo borra eventos de más de 12 meses; no toca hechos, episodios ni observaciones; es idempotente. Si falla, no se pierden los eventos nuevos y se reintenta en la siguiente observación (`lastPrune` solo avanza al tener éxito).

### Pruebas ejecutadas (resultados reales)

| Comando | Resultado |
|---|---|
| `npm run test:personal:activity` | **49/49** correctas |
| `npm run test:personal` | **28/28** correctas |
| `npm run test:personal:context` | **19/19** correctas |
| `npm run typecheck` | limpio |
| `npx electron-vite build` | correcto (solo el aviso previo de import dinámico de WhatsApp) |

Casos nuevos: V1–V3 (active/stale/superseded y contexto del chat sin no vigentes), F1–F7 (carpeta propia, secundaria de grupo, solo lectura, inaccesible, subcarpetas sin falsos positivos, cambio de carpeta), P1–P5 (purga de observaciones), U1–U3 (deshacer < 60 s), R1–R2 (restauración con eventos huérfanos y reversión), RT1–RT5 (retención desactivada, fallo sin perder eventos nuevos, reintento, rollback).

**Verificación de `shutoki.db`.** Las pruebas usan una `shutoki.db` temporal y confirman que no cambia. En la base real, el SHA256 al inicio de la fase era `caa27dcc…672e` y al final `7b2e3bc6…8f95`. **No coincide**: la app estaba abierta (procesos `electron.exe` activos, base en WAL, escrituras a las 02:55). Ninguna prueba ni script de esta fase apunta a la ruta real, así que lo atribuyo a la app en ejecución, pero no puedo demostrarlo con el hash. Para una comprobación limpia hay que cerrar la app y comparar.

### Rendimiento (bases temporales, datos sintéticos, mediana de 25 rondas)

`node tools/perf-personal-activity.js`. «Comparación» = firma + diferencias sin escribir; «escritura» = diferencia hasta el total con escritura en `memoria.db`.

| Tareas | Cambios | Comparación (ms) | Total con escritura (ms) | Escritura ≈ (ms) |
|---:|---:|---:|---:|---:|
| 100 | 0 | 0.021 | 0.015 | 0.000 |
| 100 | 1 | 0.013 | 1.561 | 1.549 |
| 100 | 50 | 0.007 | 2.481 | 2.473 |
| 1 000 | 0 | 0.072 | 0.120 | 0.048 |
| 1 000 | 1 | 0.077 | 1.684 | 1.607 |
| 1 000 | 50 | 0.052 | 2.381 | 2.329 |
| 10 000 | 0 | 1.030 | 1.080 | 0.051 |
| 10 000 | 1 | 0.783 | 2.754 | 1.971 |
| 10 000 | 50 | 0.779 | 3.516 | 2.737 |

Conclusión: la comparación es lineal y despreciable (~1 ms con 10 000 tareas); la escritura cuesta 1,5–2,8 ms y solo ocurre si hay cambios. No hace falta cambiar la arquitectura. Salvedad: la medición es de un proceso y un disco, con `memoria.db` vacía de eventos al inicio y sin contención con el resto de la app.

### Limitaciones que permanecen

- Los eventos borrados al eliminar una tarea **no se recuperan** al deshacer: la tarea vuelve sin historial.
- La captura es *best-effort*: `prev` avanza antes de escribir, así que un fallo pierde esos eventos (sin reintento ni duplicados).
- La memoria de ids borrados dura 10 min y se pierde al reiniciar; un deshacer posterior a eso, o tras reiniciar, puede emitir `created` si la tarea es reciente (< 60 s desde `createdAt`, que ya queda cubierto en la práctica).
- Tareas movidas de carpeta: los eventos antiguos no se pueden atribuir a la carpeta anterior (no se guardan rutas).
- El marcado `stale` es conservador: puede invalidar observaciones que no estaban realmente afectadas; el recálculo es trabajo de F3.1.
- La retención se omite si `memoria.db` aún no existe.
- Sin cambios: `createObservation` sigue sin exigir identidad estable de la observación (protocolo de recálculo pendiente para F3.1).

### Riesgos pendientes

- Confirmar con la app cerrada que `shutoki.db` no cambia (ver arriba).
- Definir en F3.1 cómo se recalculan las observaciones `stale` sin reactivar datos excluidos.
- Revisar el rendimiento real de `save()` en la app con una base de usuario grande (la medición es sintética).

## F3.1-A — Auditoría correctiva del motor de observaciones (solo lectura)

Alcance: `activity/exclusions.ts` (`purgeFor`, `purgeAll`, `addExclusion`), `analytics/engine.ts` (`load`, `items`, `run`), `analytics/metrics.ts` (`confidenceOf`, `describe`), `service.ts` (`getObservations`), `schema.ts` (v3), `context/retriever.ts`, `context/context-builder.ts`, `ipc.ts`. No se modificó código, tests ni BD. La fuga B1 se reprodujo con un script en memoria sobre BD temporal.

### Hallazgos
**B1 — BLOQUEANTE. `purgeFor` deduce los proyectos afectados solo con el proyecto ACTUAL de la tarea, no con el proyecto de sus eventos.**
- `exclusions.ts:89`: `projects` sale de `hit` (tareas excluidas, proyecto actual). Los eventos conservan el proyecto con el que se registraron (`pai_task_events.project`).
- Secuencia: tarea X en A (eventos registrados como A, con filas `project:A` ya calculadas) → X se mueve a B → se excluye B (o la carpeta de X). Se borran los eventos de X y se vacían las globales, pero las filas `project:A` activas NO están en `projects`: conservan `sample_size` y `payload` con la actividad de X.
- Reproducido: con Personal AI desactivado al excluir (el recálculo es un no-op), la fila `project:a` queda `active`, `sample_size=8`, payload de 310 bytes, aunque los eventos de X ya no existen. Con Personal AI activo se corrige solo si `analyticsRecompute()` llega a ejecutarse (en `ipc.ts` va tras la exclusión, en otra transacción; si falla, está `busy` o se interrumpe, la fila persiste hasta el siguiente `refresh`).
- Misma raíz con carpetas: la exclusión de carpeta se evalúa con las carpetas actuales; no hay historial de carpetas (ver R1).
- Corrección propuesta (no aplicada): en `purgeFor`, antes de borrar eventos, añadir a `projects` los `DISTINCT project` de los eventos de las tareas afectadas; y/o que el motor invalide las filas con `stale` previa al comprobar exclusiones aunque `enabled()` sea falso para la parte de purga.
- Corrección documental pendiente: `PERSONAL-AI-PHASE-3.1.md` §6 afirma que «ninguna fila stale/superseded retiene datos»; es falso mientras B1 exista.

**M1 — MEDIA. Sin test que cubra B1 ni el cambio de proyecto.** Ningún test de `test-personal-analytics.js` mueve una tarea de proyecto.

**M2 — MEDIA. El aislamiento del chat solo se prueba en `service.getObservations` (analytics P2).** No hay test en `retrieve()`/context-builder con una derivada activa; los dos tests de actividad que antes ejercitaban derivadas (V1, V3) pasaron a filas `manual`. La ruta real es correcta (ver abajo), pero la regresión no está protegida de extremo a extremo.

**M3 — MEDIA. `confidence` tiene dos semánticas en la misma columna.** Manual: valor dado por el llamante (0..1). Derivada: `min(1, muestra/minTotalEvents)` (`metrics.ts:146`), es decir, adecuación de muestra, y una sola semana con ≥30 eventos da 1,0. `context-builder.ts:69` lo muestra como «confianza N %» y `retriever.ts:109` lo usa como peso de ranking. Hoy no afecta (las derivadas no llegan al chat), pero el nombre del campo, la UI del contexto y el payload no dicen que no es probabilidad; solo lo documenta `PHASE-3.1.md`. El valor 0 de una fila invalidada también es ambiguo (invalidada ≠ confianza nula).

**B2 — BAJA (informativa). Una fila invalidada conserva metadatos:** `metric`, `identity`, `period_start/end`, `scope_value` (en filas de proyecto no excluido), `created_at`. Revela que hubo actividad esa semana, no su contenido. Es un registro histórico sin datos derivados; aceptable si se documenta.

**R1 — RIESGO. Sin historial de carpetas ni de cambios de proyecto.** Una tarea que estuvo en una carpeta/proyecto excluido y se movió antes de la exclusión no se puede atribuir: sus eventos antiguos no se purgan por carpeta (por proyecto sí, vía `project = ?`). Conservador en el motor (`load` descarta si el proyecto del evento O el actual están excluidos), pero no retroactivo en la purga.

### Respuesta a cada punto
1. **Purga.**
   - Globales: activas → `stale` + vacías; `superseded` con payload → vaciadas; ya `stale` ya estaban vacías. Pasa.
   - Mixtas/ámbito: borradas si son del ámbito excluido; invalidadas y vaciadas si son de un proyecto/carpeta con tareas excluidas. Pasa, excepto B1.
   - Distinción: *invalidar* = `validity='stale'`; *eliminar datos derivados* = `payload/input_hash/sample_size/confidence/description` vaciados; *histórico sin datos* = la fila restante (B2). `stale` y `superseded` quedan ambos vaciados.
2. **Cambio de proyecto.** El evento se atribuye a UN solo proyecto: el de su registro (`e.project`); nunca se duplica ni se reatribuye (el índice único no incluye proyecto y `eventKey` impide duplicados). En `load` se descarta si excluido el proyecto del evento O el actual de la tarea. A excluido, tarea ya en B: se borran sus eventos `project=A`; los eventos posteriores como B se conservan (correcto). B excluido, tarea movida desde A: se borran todos sus eventos, pero las filas `project:A` no se invalidan → B1.
3. **Confidence.** Escrita solo en `engine.ts:164/212/216/218` (`confidenceOf`) y vaciada a 0 al invalidar; manual en `service.ts:302-305`. Consumida en `context-builder.ts:69` y `retriever.ts:109`. No se usa como certeza de inferencia. Falta documentarla en código y para fases futuras (M3).
4. **Aislamiento del Context Engine.** Único consumidor: `retriever.ts:126` → `getObservations({limit:200})` sin `includeDerived`; el filtro `provenance='manual'` es por defecto. `includeDerived` solo aparece en el tipo y en `service.ts`. Salvedad: `personal:observations` (ipc.ts:24) reenvía el filtro del renderer tal cual, de modo que el renderer podría pedir derivadas (no lo hace hoy y no es ruta al LLM). Manuales: tests de contexto/actividad siguen verdes. Gap: M2.
5. **Regresión/arquitectura.**
   - `refresh()` no reactiva `stale` (X5, `skippedStale`); `recompute()` reactiva solo `stale` revalidado y nunca `superseded` (A1, X5, X8).
   - Sin datos → invalidada y vaciada (V1, X1, X8).
   - Una transacción `BEGIN IMMEDIATE` por ejecución con `ROLLBACK` (F1, F2); `addExclusion` también transaccional.
   - Desactivado: `run` sale antes de abrir la conexión (D1). Pero el purgado de `addExclusion` sí ocurre aunque esté desactivado y la recomputación no (origen de la reproducción B1).

### Escenarios
| Escenario | Resultado | Respaldo |
|---|---|---|
| Purga global active/stale/superseded | Pasa | X5, X7, X8 |
| Purga de proyecto/carpeta/tarea | Pasa | X1–X6 |
| Tarea movida de A a B y exclusión de B (o de su carpeta) | **Falla (B1)** | script de auditoría; sin test |
| `refresh` no reactiva / `recompute` revalida | Pasa | X5, X8 |
| `superseded` no se reactiva | Pasa | A1 |
| Derivadas fuera del chat | Pasa (servicio) / sin test E2E | P2; M2 |
| Rollback y desactivado | Pasa | F1, F2, D1 |

### Veredicto
**F3.1 NO puede cerrarse** hasta corregir B1 (calcular los proyectos afectados desde los eventos y no solo desde el proyecto actual), añadir un test del cambio de proyecto, corregir la afirmación del §6 de `PHASE-3.1.md`, y cubrir M2/M3 (test del recorrido a contexto y nota sobre la semántica de `confidence`). Riesgos pendientes: R1, B2 y la verificación de `shutoki.db` con la app cerrada (sigue sin referencia válida).

## F3.1-B — Corrección tras la auditoría

**Defecto registrado:** la afirmación de `PHASE-3.1.md` §6 («ninguna fila retiene datos excluidos») era falsa mientras existió B1. Queda corregida allí y aquí.

**B1 (resuelto).** `activity/exclusions.ts::purgeFor` ahora lee los proyectos históricos de `pai_task_events` de las tareas afectadas (antes de borrar), los une a los proyectos actuales e invalida y vacía sus filas por proyecto. Sirve para exclusiones de proyecto, tarea y carpeta (si la tarea está hoy en la carpeta). No depende de `personalAi` ni de un segundo `recompute`; se ejecuta dentro de la transacción de `addExclusion`.

**Pruebas nuevas (analytics M1a–M1h, M1c2):** A→B excluyendo B; A→B excluyendo A (la fila de B no se toca: mismo hash y payload); exclusión de tarea; tarea ya ausente de la lista; carpeta con la tarea dentro y tarea que ya salió (límite R1); metadatos supervivientes y campos vaciados (payload, input_hash, sample_size, confidence, validity); desactivado; fallo del recálculo posterior; fallo a mitad de la purga con rollback total y reintento; recompute de A solo con eventos de otras tareas (sample 6, hash y payload recalculados). Contexto: test 20 (E2E retrieve→builder→texto del proveedor: la manual entra, la derivada activa muy relevante no; sin `includeDerived` en `context/` ni `ai/ipc.ts`) y test 21 (presentación de `confidence`).

**M3.** `confidence` documentada en `metrics.ts`, `service.ts`, `shared/types.ts`; el constructor de contexto muestra «valoración indicada N %, no es una probabilidad». Sin cambios de esquema.

**Resultados:** analytics 47/47, personal 28/28, context 21/21, activity 49/49, typecheck limpio, build OK.

**Riesgos residuales:** R1 (sin historial de carpeta/proyecto; no se atribuye lo no verificable); sobreinvalidación prudente del proyecto actual; `personal:observations` acepta `includeDerived` del renderer (hoy sin uso; el chat no lo usa); `shutoki.db`: sin hash válido con la app cerrada (pendiente del usuario con `verify-shutoki-db.tmp.ps1`).

## F3.1-C — Cierre formal con salvedad (2026-12-27)

F3.1 se cierra con la verificación histórica de integridad de `shutoki.db` como **NO CONCLUYENTE**. No se afirma que la base esté corrupta ni que esté íntegra respecto de la referencia.

- Referencia F3.0-C: `e37b9bf26cec0c602af1eaecdb75046d5bc81372f1e28dc0c5dc324339b588ba`, 4 886 528 bytes.
- Actual: `ec41fd933664a03fd6d7b6d301e98899f188b4b122ef21b3c140144e651bea19`, 5 017 600 bytes (diferencia: 131 072 bytes).
- Sin procesos de NexuWorkspace ni archivos WAL/SHM durante la comprobación; apertura exclusiva posible y dos hashes consecutivos iguales.
- La fecha de modificación (2026-12-27 22:00:34) es posterior a la referencia, pero no se conoce cuándo se tomó esta.
- El cambio no se puede atribuir a F3.1 ni descartar como consecuencia del uso normal de la app.
- Estado actual, en solo lectura (`mode=ro&immutable=1`, SQLite 3.49.1): `quick_check` = `ok`, `integrity_check` = `ok`; archivo sin cambios tras la consulta. No es una prueba histórica de que F3.1 no modificó la base.

Sin commit. F3.2 no iniciada.
