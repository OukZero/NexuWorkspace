# Personal AI · Hito 8: cerebro central e inteligencia tecnológica

## 1. Objetivo
Conectar proyectos, tareas, conversaciones y Novedades en un conocimiento acumulativo, supervisado y trazable, sin cambiar el flujo de tareas ni crear un segundo motor de contexto, de planes o de noticias. No se entrena ningún modelo.

## 2. Estado inicial
Rama `feat/memoria-y-vigia-ia`, con 189 entradas en `git status` y nada en staging antes de empezar. Los Hitos 1–7 estaban sin commit. `electron-vite dev --watch` del usuario estaba abierto y no se tocó. No se abrieron `shutoki.db` ni `memoria.db` reales.

## 3. Auditoría
- **Memoria (memoria.db, v1–v11):** hechos, episodios, observaciones, exclusiones, proyectos, conversaciones, Project Intelligence (`pai_pi_*`), propuestas y entradas por proyecto (`pai_pk_*`).
- **Context Engine:** `personalForChat` es la única entrada, tanto del chat de tareas como del asistente.
- **Planes (Hito 4):** crear, aprobar por hash, ejecutar en worktree, comprobar y aplicar.
- **Novedades:** RSS/Atom y releases de GitHub; guarda título, URL, fuente, fecha y un extracto de hasta 600 caracteres. Borra a los 30 días y solo recoge elementos de menos de 14. No guarda versión ni tecnología; deduplica por URL. Su «stack» sale de extensiones de archivo, no de dependencias.
- **Dependencias:** Project Intelligence ya las extrae de los manifiestos, con la versión **declarada**.

## 4. Arquitectura anterior
Cada fuente respondía por separado: hechos personales, conocimiento por proyecto, datos operativos y noticias. No había relaciones entre ellas ni aprendizaje al terminar una tarea.

## 5. Arquitectura final
```
tareas · chats de tarea · planes aplicados · dependencias analizadas · news_items
                 │ (lectura; permisos y exclusiones)
        brain/runtime.ts → derive.ts / tech.ts (puros, sin IA)
                 │
        brain/store.ts  (pai_knowledge, pai_knowledge_history, pai_links)
                 │
        brain/service.ts → Context Engine (personalForChat) · IPC · diálogo «Cerebro central»
```

## 6. Modelo de entidades y relaciones
Lo que ya vivía en otro sitio no se copia: se referencia como `tipo:id` (`project:`, `task:`, `conv:`, `tech:`, `plan:`, `knowledge:`, `user:me`). Solo hay dos clases nuevas de conocimiento, `solution` y `recommendation`, con estado `pending`, `confirmed`, `rejected` u `obsolete` («modificado» es confirmar con texto nuevo y queda en el historial).

Cada relación tiene tipo, origen, destino, procedencia, evidencia, confianza, estado (`active`/`outdated`) y fechas.

| Relación | Cuándo se crea | Procedencia |
|---|---|---|
| `belongs_to`, `derived_from` | al proponer | derivada |
| `used_in` | dependencia en un manifiesto analizado | verificada en código |
| `affects`, `recommends` | recomendación vigente | fuente externa |
| `contradicts` | mismo tema y texto distinto | inferida |
| `supersedes`, `resolves`, `adopted_in` | decisión del usuario | confirmada |
| `reusable_in` | se parece a una tarea abierta de otro proyecto | inferida |
| `implemented_in`, `verified_by` | plan aplicado; comprobaciones superadas | derivada |

Símbolos, archivos y módulos siguen en Project Intelligence y **no** están enlazados a `pai_links`. No existe `depends_on` ni `compatible_with`: no hay datos con los que justificarlos.

## 7. Migraciones
La v12 crea tres tablas y sus índices; no altera nada anterior. Usa el mecanismo existente (transaccional, con instantánea previa). Probada desde v11 con datos, dos veces seguidas y tras reabrir. Se actualizaron las aserciones de versión (11 → 12) en cuatro suites anteriores.

## 8. Servicios implementados
`brain/store.ts` (persistencia, historial, decisiones, relaciones, purga), `derive.ts` (soluciones, declaraciones del usuario, reutilización), `tech.ts` (versiones, clasificación, recomendaciones), `service.ts` (refresco, recuperación, petición de plan), `manifest.ts` (versiones instaladas), `runtime.ts` (fuentes reales). Canales: `personal:brain`, `personal:brain-resolve`, `personal:brain-history`, `personal:brain-plan`.

## 9. Integración con Context Engine
Un bloque «Cerebro de Nexu» (máximo unos 900 tokens) dentro de `personalForChat`. Cada línea lleva etiqueta: confirmado, sin confirmar, otro proyecto o fuente externa. Con `personalAi` apagado, con comandos `/` o con la tarea excluida no se añade nada. Un mensaje corriente solo recupera lo confirmado que se le parezca; las preguntas sobre novedades o sobre trabajo pasado refrescan primero. Si no hay coincidencias, lo dice. Si falla, no se añade nada.

## 10. Tareas y conversaciones
El flujo no cambió: ni timer, ni imputación, ni creación de conversaciones. Terminar una tarea no borra su conversación ni su conocimiento (E2E). Los chats de tarea y del asistente reciben el mismo cerebro. Se añadió el conmutador **Consultar / Trabajar** (asistente ↔ chats de tarea); cada lado conserva su conversación. El asistente no hereda la tarea desde la que se cambia.

## 11. Aprendizaje transversal
Un conocimiento confirmado de un proyecto que comparte al menos dos términos con una tarea abierta de otro queda como `reusable_in` (inferido). Al recuperarlo se indica el proyecto de origen, las coincidencias y las dependencias distintas. Nunca se aplica solo. «Usar como regla general» es una acción aparte y guarda el proyecto de origen.

## 12. Aprendizaje desde sesiones
Al terminar una tarea con trabajo registrado se **propone** una solución que separa: intención (título), resumen de la IA (hecho y decisiones que recogió), decisiones y alternativas descartadas escritas por el usuario, confirmación del usuario y minutos. Terminar la tarea no cuenta como verificación. Las respuestas del modelo nunca son decisiones del usuario. Los planes solo cuentan si se aplicaron, y su verificación son las comprobaciones ejecutadas. La detección de decisiones es por frases («decidimos», «descartamos», «ya funciona»): lo dicho de otra forma no se recoge. No se auditan los registros de ejecución ni las revisiones de cambios fuera de los planes.

## 13. Integración con Novedades
Se leen los `news_items` existentes; Novedades no se modificó y no hay segundo agregador. La recomendación guarda su copia de la fuente (nombre, URL, título, tipo, publicación y consulta), así que sobrevive a la limpieza de 30 días. El tipo es «release oficial», «publicación del fabricante» o «artículo u opinión», según la fuente.

## 14. Inteligencia tecnológica
Solo se relaciona con dependencias **declaradas** en repos autorizados y vigentes. Las releases de un producto solo afectan a ese producto; un artículo tiene que nombrar el paquete en el título.

En npm, si hay `package-lock.json` en la raíz, se compara con la versión **instalada** que fija; `engines.node` relaciona las releases de Node.js.

**Alcance real:** paquetes npm y pip cuyo nombre coincide. **Java y .NET no se relacionan**: el analizador no lee `pom.xml` ni `*.csproj` (los declara no soportados). No se evalúan dependencias transitivas, no se leen `pnpm-lock` ni `yarn.lock`, y no se consultan bases de vulnerabilidades (solo lo que digan las fuentes) ni documentación oficial de compatibilidad.

## 15. Recomendaciones
Clases: necesaria, recomendable, opcional, cambio mayor (posible incompatibilidad), prematura, información insuficiente y buena práctica. Una versión igual o anterior a la declarada no genera nada. Cada una explica qué se detectó, fuente, proyecto, riesgos, cambios, pruebas disponibles y qué falta saber; el beneficio es el extracto de la fuente. Rechazada, no vuelve salvo versión o evidencia nueva. Si una solución confirmada menciona la tecnología, la recomendación la cita. La relevancia **no** pondera preferencias personales ni estima coste de migración.

«Preparar plan supervisado» crea una conversación de solo lectura y un plan del Hito 4, sin aprobar. La petición la compone la app con paquete, versiones y URL: el texto de la noticia no entra. Nada se instala ni se actualiza solo.

## 16. Seguridad
- Exclusiones de proyecto, carpeta y tarea: no se deriva, no se recupera y lo ya derivado se borra en el siguiente refresco.
- Repo revocado o sin acceso: sus elementos dejan de verse y de enviarse.
- Secretos: lo que el redactor detecta no se guarda ni se envía.
- IPC validado en Main; el renderer no escribe SQL ni relaciones. Solo una acción del usuario confirma.
- Noticias tratadas como datos no confiables.
- Con `personalAi` activo, el conocimiento recuperado (puede nombrar otros proyectos tuyos) se envía al proveedor de la conversación.

## 17. Rendimiento
Volumen sintético (2000 tareas, 600 dependencias, 200 noticias): base nueva 21 ms; primer refresco ~1,05 s; refresco sin cambios ~210 ms; consulta de novedades ~220 ms; mensaje corriente 6 ms; 200 relaciones nuevas ~1,2 s (una transacción por relación); bandeja 5 ms; relaciones de un nodo 2 ms. No hay procesos periódicos nuevos ni llamadas de IA. El refresco es síncrono en el proceso principal: con ese volumen, la primera pregunta sobre novedades puede notarse.

## 18. Pruebas
- Unitarias e integración: `npm run test:personal:brain` (17 pruebas) y las demás `tools/test-personal*.js`.
- E2E: `tests/e2e/personal-brain.spec.ts` (proveedor **simulado**; la noticia se siembra en una base temporal).
- Suite E2E completa, build y empaquetado en una copia aislada, ya eliminada.

## 19. Resultados
- `npm run typecheck`: correcto.
- Suites `tools/test-personal*.js`: todas correctas salvo `test-personal-context` (20/21). La prueba 15 compara `chat.ts` con HEAD y ese archivo tiene cambios anteriores a este hito.
- E2E completa: 27 superadas, 1 omitida.
- `electron-vite build` y empaquetado `--dir`: correctos; sobre el ejecutable, 5 E2E superadas.
- `npm run pack` no se ejecutó en el repositorio porque el modo desarrollo estaba abierto.

## 20. Limitaciones
- **Criterio F parcial:** sin Java ni .NET (bloqueo real: no hay analizador de sus manifiestos), sin transitivas, sin fuentes propias de avisos de seguridad y sin ponderar preferencias ni coste (ver 14 y 15).
- **Criterio D parcial:** «Nexu AI» es un conmutador entre las dos pantallas, no una sola superficie; el asistente sigue funcionando solo con Claude.
- **Criterio E parcial:** detección de decisiones por reglas.
- La categoría del conocimiento se limita a solución y recomendación; preferencias, objetivos y patrones siguen en los sistemas de los Hitos 5–7.
- Sin caducidad automática por fecha: la vigencia se expresa con estados.
- El historial se ve en cada elemento del diálogo; el mapa «Cerebro» del asistente no dibuja estas relaciones.
- La exportación de portabilidad no incluye las tablas nuevas; la copia de seguridad sí.
- No verificado con proveedores reales ni con Novedades reales.

## 21. Riesgos
- Falsos positivos al relacionar artículos con paquetes o tareas parecidas: por eso todo queda pendiente o marcado como inferido.
- El resumen de la IA puede ser inexacto; se etiqueta y hay que confirmarlo.
- Con muchos miles de tareas convendrá refrescar de forma incremental.

## 22. Decisiones técnicas
- Referencias `tipo:id` en vez de una tabla por entidad, para no duplicar datos.
- Derivación determinista, sin IA: reproducible y sin coste.
- Refresco bajo demanda, no periódico.
- Lo confirmado o rechazado no lo modifica ningún refresco.

## 23. Archivos modificados
**Nuevos:** `src/main/features/personal/brain/{store,derive,tech,service,manifest,runtime}.ts`, `src/renderer/src/components/assistant/{BrainDialog,NexuModes}.tsx`, `tools/test-personal-brain.js`, `tests/e2e/personal-brain.spec.ts`, este documento.

**Modificados:** `personal/schema.ts`, `personal/ipc.ts`, `personal/context/runtime.ts`, `shared/types.ts`, `AssistantView.tsx`, `chat/Chat.tsx`, `styles/features/asistente.css`, `package.json`, y `tools/test-personal-{analysis,analysis-relations,analysis-runner,discovery}.js`.

Sin commits ni staging.

## 24. Veredicto final
**APROBADO CON OBSERVACIONES.** Los criterios A, B, C, G y H quedan cubiertos con las pruebas citadas. D, E y F están implementados de forma **parcial**, como detalla la sección 20; esas partes no deben darse por hechas.
