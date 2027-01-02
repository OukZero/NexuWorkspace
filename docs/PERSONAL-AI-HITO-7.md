# Hito 7 — Inteligencia personal y acceso contextual a NexuWorkspace

## 1. Objetivo
Que Nexu consulte los datos que ya existen en la aplicación (tareas, tiempo, actividad, conversaciones) desde el chat, sin pegarlos a mano ni autorizar carpetas, y que proponga conocimiento personal bajo supervisión.

## 2. Estado inicial
- El chat de tareas y el asistente recibían memoria personal y conocimiento de proyecto, pero no las tareas ni el tiempo.
- Ya existía aprendizaje supervisado desde mensajes (`pai_pk_proposals`), con solo dos categorías personales.
- Había observaciones derivadas de la actividad (analítica, Fase 3.1).
- El árbol de trabajo tenía muchos cambios sin commit de trabajos anteriores.

## 3. Auditoría de arquitectura
- `personalForChat` (`context/runtime.ts`) es el único punto por el que pasan los dos chats: ahí se engancha la consulta.
- El asistente lanza `claude -p --restricted` sin MCP ni herramientas de escritura; solo funciona con Claude (ya era así).
- `Task` **no tiene fecha de vencimiento**. No hay historial completo de cambios. `project` es texto libre. `doneAt` solo guarda la última finalización.

## 4. Fuentes de información
| Fuente | Origen | Uso |
|---|---|---|
| Tareas, subtareas, etiquetas, resúmenes de sesión | `shutoki.db` | consultas y patrones |
| Registros de tiempo | `shutoki.db` | tiempo, actividad, patrones |
| Reservas de tiempo | `shutoki.db` | priorización |
| Mensajes del usuario (chats de tarea y asistente) | `shutoki.db` / `memoria.db` | búsqueda |
| Notas y reuniones (solo título y fecha) | sus servicios | actividad |
| Observaciones de analítica | `memoria.db` | patrones |

No se consultan: calendario externo, consumo de IA, borradores de Redmine, contenido de notas ni transcripciones.

## 5. Arquitectura implementada
`src/main/features/personal/operational/`:
- `intent.ts`: decide, con reglas, si la pregunta necesita datos y cuáles.
- `queries.ts`: nueve consultas tipadas de solo lectura.
- `index.ts`: bloque para el modelo, con presupuesto (~1.800 tokens) y procedencia.
- `patterns.ts`: patrones de actividad con umbrales de evidencia.
- `runtime.ts`: foto de los datos reales, exclusiones y pegamento con la app.

**Decisión de diseño:** la app elige y ejecuta las consultas; el modelo no llama herramientas ni genera SQL. Funciona igual con cualquier proveedor y no abre permisos nuevos. El coste es que una pregunta formulada fuera de las reglas no consulta nada.

## 6. Servicios reutilizados
Context Engine (`context/runtime.ts`), redacción de secretos, exclusiones, analítica, bandeja de propuestas e historial, servicios de notas y reuniones. No hay un segundo motor de contexto.

## 7. Servicios nuevos
Los cinco archivos anteriores; en el almacén de propuestas, `syncActivity` y `dropOrphans`.

## 8. Consultas disponibles
`tasks` (pendientes, en curso, terminadas, por proyecto y fecha), `priorities`, `projects`, `time`, `activity`, `decisions`, `stale`, `patterns`, `search`. Argumentos validados, máximo 50 filas por página.

Preguntas que resuelve:
- ¿Qué tareas tengo pendientes? · Muéstrame más
- ¿Tengo tareas vencidas? → avisa de que no hay vencimientos y ofrece las antiguas o arrastradas
- ¿Qué debería priorizar hoy? → orden recomendado, con el motivo
- ¿En qué proyectos estoy trabajando?
- ¿Qué hice ayer? · ¿y la semana pasada?
- ¿Cuánto tiempo trabajé esta semana?
- ¿Qué tareas llevan mucho tiempo sin actualizarse?
- ¿Qué decisiones tomamos sobre este proyecto? (de los resúmenes de sesión)
- ¿Qué dije sobre la autenticación?
- ¿Qué patrones identificas en mi forma de trabajar?
- ¿Cómo va mi trabajo en el proyecto X?

## 9. Integración con el chat
El bloque se antepone al mensaje, marcado como datos no fiables. El asistente muestra «Datos consultados: …»; el chat de tareas, una etiqueta en el mensaje. Si la consulta falla, se indica al modelo para que no invente.

## 10. Proveedores
| Proveedor | Chat de tareas | Asistente |
|---|---|---|
| Claude | sí | sí |
| Copilot | sí | no disponible (limitación previa) |
| Gemini | sí | no disponible (limitación previa) |

Probado con CLI simulados, no con los servicios reales.

## 11. Aprendizaje conversacional
Categorías nuevas: habilidad, objetivo, restricción, forma de trabajo y aprendizaje, además de las anteriores. Lo temporal («hoy», «por ahora»), las preguntas y los textos con secretos no se proponen. Todo queda pendiente hasta confirmar, modificar o rechazar. Lo rechazado no vuelve a proponerse.

## 12. Aprendizaje desde tareas y actividad
Se recalcula al abrir la bandeja, sin IA ni procesos periódicos. Umbrales (30 días):
- concentración en un proyecto: ≥10 h, ≥5 días y ≥50 %;
- franja horaria: ≥20 registros y ≥65 %;
- etiqueta recurrente: ≥5 tareas terminadas.

Es idempotente; una propuesta pendiente se actualiza o desaparece según los datos.

## 13. Relaciones y procedencia
Solo relaciones registradas (tarea–proyecto, tiempo–tarea, sesión–tarea, propuesta–conversación). Cada propuesta conserva tipo, origen, confianza, fecha y conversación; no el identificador del mensaje. No se relacionan proyectos por palabras.

## 14. Seguridad y permisos
- Solo lectura, sin SQL ni herramientas nuevas para el modelo.
- Todo depende del ajuste «asistente personal»; apagado, no se consulta ni se envía nada.
- Las exclusiones (proyecto, carpeta, tarea) se aplican a consultas y aprendizaje. Si no se pueden leer, no se envían datos.
- Redacción de secretos y aplanado del texto para que un título no pueda cerrar el bloque.
- **Con el ajuste activo, al preguntar por tu trabajo, esos datos se envían al proveedor de IA.** El texto de Ajustes ahora lo dice.

## 15. Base de datos
Sin cambios de esquema ni migraciones.

## 16–17. Pruebas y resultados
| Prueba | Resultado |
|---|---|
| `tools/test-personal-operational.js` (nueva) | 18/18 |
| Resto de `tools/test-personal*.js` | todas correctas salvo `test-personal-context` 20/21 |
| `npm run typecheck` | sin errores |
| E2E completa (copia aislada) | 26 correctas, 1 omitida |
| `electron-vite build` | correcto |
| Empaquetado desde la copia aislada | correcto |
| E2E contra el ejecutable (operativa, asistente, smoke) | 4/4 |

La falla restante es la comprobación «el flujo del chat no se ha tocado»: compara `chat.ts` con el último commit, y ese archivo tiene cambios anteriores a este hito.

El empaquetado y sus 4 pruebas se hicieron antes de la última optimización de `stale`; después se repitieron typecheck, unitarias nuevas, build y E2E completa. No se ejecutó `npm run pack` en el repositorio porque `dev:live` estaba abierto y escribe en `out/`.

## 18. Rendimiento
Con 5.000 tareas y 30.000 registros, cada consulta tarda menos de 65 ms (`stale` tardaba 460 ms; corregido). Una pregunta general no lee datos.

## 19. Limitaciones
- La detección es por reglas en español.
- Sin vencimientos ni historial de cambios de tareas.
- La búsqueda exige todas las palabras y mira los 2.000 mensajes más recientes del asistente.
- Los resúmenes de sesión son texto de la IA; se presentan como tales.
- Lo ya confirmado por el usuario se conserva aunque desaparezca su origen (los patrones llevan el período en el texto).

## 20. Riesgos
- Envío de datos de trabajo al proveedor (ver §14).
- Una regla puede consultar de más o de menos.
- No se ha medido la calidad de las respuestas con un modelo real.

## 21. Pendientes
Fecha de vencimiento en las tareas; identificador de mensaje en las propuestas; asistente con Copilot y Gemini; historial de cambios de tareas.

## 22. Veredicto
**APROBADO CON OBSERVACIONES.** Los criterios funcionales se cumplen con proveedores simulados. Observaciones: sin vencimientos, detección por reglas en lugar de llamadas a herramientas por el modelo, asistente solo con Claude, calidad sin verificar con un modelo real y una prueba previa que sigue fallando.

Sin commits ni staging.
