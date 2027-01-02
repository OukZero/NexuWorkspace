# Hito 10 — Integridad, confiabilidad y calidad del conocimiento

Fecha: 2027-01-01. Sin commits ni staging (HEAD sigue en `58eb9ba`).

## A. Resultado

- El Cerebro dice de dónde sale cada cosa, qué la respalda, qué le falta, con qué choca y si se puede reutilizar.
- Una prueba que falla más tarde cuestiona lo que se daba por superado, sin borrarlo.
- Lo que decides (o aceptas) en el asistente entra como propuesta.
- El Cerebro viaja en los paquetes `nexu.knowledge`.
- Una ejecución de desarrollo ya no puede abrir ni migrar los datos reales.
- No hay migración de base de datos: la calidad se calcula al leer, así que nada antiguo se rellena a posteriori.

## B. Auditoría

### Estado inicial y problemas

| Problema | Consecuencia |
|---|---|
| `userData` era `SHUTOKI_DATA_DIR` o, si no, la carpeta real, en cualquier ejecución | `dev:live` migró la `memoria.db` real a v12 y v13 durante H8 y H9 |
| El acceso directo del menú Inicio ejecuta `tools/launch.ps1`, que compila el árbol de trabajo | Código a medio hacer puede abrir los datos reales por una segunda vía |
| Un plan aplicado con pruebas superadas quedaba «verificado» sin que nadie confirmara el comportamiento | Exceso de certeza |
| La «confianza» era un número fijo según el origen | Parecía una medida de verdad |
| La contradicción se medía sobre el texto completo, con el nombre de la tarea | Falsos parecidos entre decisiones |
| Las conversaciones del asistente no alimentaban el Cerebro | Decisiones perdidas |
| El paquete de portabilidad no incluía las tablas del Cerebro | Se perdía al cambiar de equipo |

### Fuentes del Cerebro

| Fuente | Estado |
|---|---|
| Tareas, resúmenes de sesión, chats de tarea y su actividad | Integradas |
| Conversaciones del asistente | **Nuevo**: decisiones, descartes y propuestas aceptadas |
| Planes aplicados y sus comprobaciones | Integradas |
| Dependencias, Novedades, OSV | Integradas |
| Preferencias confirmadas de la memoria de proyecto | Solo para acompañar recomendaciones y recuperación |
| Subtareas, revisiones de cambios, feedback libre | **No integradas** |
| Soluciones y correcciones nacidas en el asistente sin plan | **No integradas** (allí no hay ejecución que las respalde) |

## C. Implementación

- `src/main/datadir.ts` (nuevo), `index.ts`, `tray.ts`, `tools/launch.ps1`, `launch-main.ps1`, `launch-live.ps1`: barrera de datos.
- `brain/quality.ts` (nuevo): procedencia, verificación, completitud, contradicciones, vigencia y confianza.
- `brain/service.ts`, `store.ts`, `decide.ts`, `derive.ts`, `runtime.ts`: conversaciones, evidencia posterior, avisos en el chat, importación.
- `portability/brain.ts` (nuevo), `bundle.ts`, `service.ts`: `knowledge/brain.json`.
- `BrainDialog.tsx`, `PortabilityDialog.tsx`, `asistente.css`, `shared/types.ts`.
- Base de datos: sin cambios de esquema (sigue en v13).

## Protección de datos

| Ejecución | Carpeta |
|---|---|
| Empaquetada | `%APPDATA%\mis-tareas` (o `SHUTOKI_DATA_DIR`) |
| `launch.ps1` / `launch-main.ps1` (pasan `--datos-reales`) | `%APPDATA%\mis-tareas` |
| `npm run dev`, `dev:live`, `electron .` sin la marca | `%APPDATA%\mis-tareas-dev` |
| Desarrollo con `SHUTOKI_DATA_DIR` hacia los datos reales | **No arranca** (también por mayúsculas, carpeta madre o unión) |

Cambios de comportamiento:
- `dev:live` arranca con datos de desarrollo aparte (vacíos la primera vez; puede pedir inicio de sesión).
- La marca es un argumento, no una variable: no se hereda a procesos que lance la app.
- Sin empaquetar, solo la ejecución con datos reales decide el arranque con Windows.
- `launch-main.ps1` ejecuta el código de `origin/main`, que no tiene esta barrera ni conoce el esquema v13.

No cubre: abrir un ejecutable empaquetado (p. ej. el de `npm run pack`) usa los datos reales y puede migrarlos; y `launch.ps1` sigue compilando el árbol de trabajo tal como esté.

## Modelo de procedencia y confiabilidad

- Naturaleza: decisión confirmada · confirmado por ti · dicho por ti sin confirmar · propuesta · inferencia · recomendación externa · procedencia desconocida.
- Confianza cualitativa (alta, media, baja, sin determinar) con sus motivos. Sin procedencia no se puntúa.
- Contradicciones: contradicción posible, diferencia entre proyectos, diferencia de versiones, cambio en el tiempo, reemplazo. Nunca se resuelven solas.
- Vigencia: obsoleto (reemplazado o marcado), revisar (prueba posterior fallida, archivos cambiados después, más de 180 días, fuente borrada).

## Modelo de evidencias

verificado (pruebas superadas **y** dijiste que funciona) · pruebas superadas (no consta qué validan) · comprobada sin pruebas · ejecutada sin comprobar · última comprobación con fallos · cuestionada · sin evidencia.

Una comprobación con el mismo comando que falla después en el mismo proyecto cuestiona la anterior y crea la relación `contradicts` hacia esa conversación. Si vuelve a pasar, la relación se retira.

## Completitud

Solución: problema, archivos, pruebas, resultado confirmado, pendientes. Decisión: motivo, alternativas, implementación. Corrección: causa. Recomendación y vulnerabilidad: versiones, compatibilidad y consulta de vulnerabilidades. Solo se señala lo que falta; no se rellena.

## Aprendizaje y recuperación

- Del asistente solo entra lo que escribiste o aceptaste con un «sí». Queda pendiente. Si la conversación toca un proyecto excluido o sin permiso, se ignora entera.
- El chat recibe, por cada conocimiento: estado, proyecto, motivo de recuperación, confianza, faltantes y avisos (cuestionado, contradicho, desactualizado). En otro proyecto, además, diferencias de dependencias y de versión mayor.
- Si nada está confirmado o hay contradicción, el contexto se lo dice al modelo. Que el modelo obedezca no está probado.

## Portabilidad

`knowledge/brain.json` (opcional): soluciones, decisiones y correcciones con estado, procedencia, evidencia, historial y relaciones entre ellas. Sin conversaciones, ids locales ni recomendaciones. Sin marcar «propuestas», solo sale lo confirmado.

Al importar: todo entra **pendiente** (lo rechazado u obsoleto sigue así), lo ya conocido no se duplica, lo que contradice algo local queda enlazado sin reemplazarlo. Revertir la importación retira lo que no hayas decidido.

Lectores anteriores ignoran el archivo: importan el resto y pierden el Cerebro.

## D. Validación

| Prueba | Resultado | Tipo / observaciones |
|---|---|---|
| `npm run typecheck` | sin errores | estática |
| `test-personal-datadir.js` (nueva) | 8/8 | rutas temporales; no arranca Electron |
| `test-personal-quality.js` (nueva) | 14/14 | datos sintéticos; incluye migraciones desde v1, v8, v11, v12 e interrupción |
| `test-personal-portability.js` | 40/40 | incluye el Cerebro entre dos instalaciones de prueba |
| Resto de suites `test-personal*` | 31 correctas; `context` 20/21 | la 15 ya fallaba (compara `chat.ts` con HEAD) |
| E2E completa (copia aislada) | 28 correctas, 1 omitida | proveedores simulados |
| E2E sobre ejecutable empaquetado (copia aislada) | 8/8 | `continuity`, `brain`, `portability`, `assistant`, `operational`, `smoke` |
| Proveedor real (Claude, Copilot, Gemini) | **no ejecutada** en este hito | |
| Rechazo de datos reales dentro de Electron | **no ejecutada** | probarlo exigiría apuntar a la carpeta real; cubierto por la prueba del módulo y revisión del cableado |

## E. Integridad de datos

No se abrió, migró, restauró ni copió ninguna base real, y no se tocaron las instantáneas `memoria-instantanea-1798765574415.db` (v12) y `memoria-instantanea-1798778664611.db` (v13). Las pruebas usaron carpetas temporales.

**Verificación posterior (2027-01-01, autorizada, solo sobre copias ya borradas):** `PRAGMA integrity_check` correcto en `shutoki.db` y `memoria.db`; esquema 13; ninguna tabla perdida ni con menos filas que la copia anterior (`memoria.db` contra la instantánea v12, cuyo esquema era 11; `shutoki.db` contra la copia del 31-12: 12 tareas, 403 registros de horas, 73 conversaciones y 3468 mensajes). No compara el contenido fila a fila ni las tablas de búsqueda.

## F. Limitaciones

- Contradicciones y parecidos son léxicos: habrá falsos positivos y se escaparán reformulaciones. No hay embeddings.
- «Cuestionado» compara el mismo comando en el mismo proyecto; no cubre las comprobaciones de los planes.
- No se capturan restricciones ni consecuencias esperadas de una decisión.
- No consta qué comportamiento valida una prueba.
- Las decisiones se detectan por frases; el asistente no genera correcciones ni soluciones propias.
- La importación del Cerebro ocurre tras la del resto del paquete; si falla, queda anotado en el registro y se puede revertir y repetir.

## G. Evaluación

Más confiable: distingue confirmado, inferido y verificado, y lo demuestran las pruebas anteriores. Más completa: suma el asistente y la portabilidad. Más útil: **sin demostrar** con uso real; depende de cuánto ruido den los faltantes y las contradicciones en tus datos.

## H. Siguientes pasos (no implementados)

1. Probar con Claude real las preguntas de «¿qué sabes y qué no?».
2. Anotar al confirmar qué comportamiento validan las pruebas, y el motivo de una decisión.
3. Ajustar umbrales de contradicción con casos reales.
