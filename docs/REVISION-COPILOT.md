# Revisión de funcionalidades con Claude y GitHub Copilot

Qué ocurre en la aplicación cuando el proveedor activo (Ajustes › IA › «Proveedor de las conversaciones nuevas») es **GitHub Copilot**.

Leyenda:
- **Adaptada**: funciona con Copilot (o no usa IA y no cambia).
- **Automática, apagada**: la llamada a la IA se lanza sola; con Copilot no se lanza (queda una alternativa local o nada).
- **Manual, bloqueada**: requiere una acción del usuario que depende de Claude Code; con Copilot queda deshabilitada con el tooltip «No es posible utilizar esta funcionalidad con GitHub Copilot por defecto».
- **Pendiente de verificar**: depende de la CLI de Copilot, que no está instalada en el equipo de desarrollo; no se ha podido probar.

## Llamadas automáticas a la IA

| Funcionalidad | Dónde | Con Copilot |
|---|---|---|
| Resumen al cerrar un tramo del timer | `time/timer.ts` (`queueSummary`) → `ai/summary.ts` (`summarize`) | Automática, apagada: usa el resumen local (o nada si está en «off»). |
| Nota de sesión al cerrar una pestaña | `ai/ipc.ts` (`chat:close`) | Automática, apagada. |
| Resumen de la reunión tras transcribir | `meetings/service.ts` | Automática, apagada: la transcripción sí se hace (Whisper local); el resumen queda manual. |
| Propuesta de tareas tras transcribir | `meetings/service.ts` (`meetingAutoTasks`) | Automática, apagada. |
| Sondeo de límites de Claude | `ai/usage.ts` (`refreshLimits`) | Apagado; el botón «Actualizar» queda bloqueado. |

No hay llamadas periódicas a la IA: los intervalos de `index.ts` (30 s, 10 min, 60 s) no llaman a Claude.

## Funcionalidades manuales

| Funcionalidad | Vista / botón | Estado con Copilot | Motivo |
|---|---|---|---|
| Conversaciones de chat (enviar, adjuntos, contexto, cambio de modelo, varias pestañas) | Chats | **Adaptada** | Ya se ejecutan por proveedor (`chat.ts`). Pendiente de verificar en tiempo real. |
| Proveedor por conversación | Selector del chat | **Adaptada** | Las conversaciones nuevas usan el proveedor de Ajustes. |
| Cabecera y burbujas del chat | Chat | **Adaptada** | Muestran el nombre del proveedor de la conversación. |
| Panel «Uso de la IA» del inicio | Inicio | **Adaptada** | Con Copilot muestra solicitudes premium del mes y cuota; sin límites de Claude. |
| Consumo IA | Consumo IA | **Adaptada** | Ya tenía una sección de Copilot. |
| Resumir la conversación en «Lo realizado» | Chat › Resumir | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Guardar nota de sesión | Chat › menú | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Diseño (mockups) | Pestaña Diseño de la tarea | **Adaptada (pendiente de verificar)** | Con Copilot usa su modelo de Anthropic (`claude-sonnet-5.5` por defecto, cambiable en el selector). Las instrucciones de diseño van en el primer mensaje y se le da acceso a la carpeta de mockups. Sin WebFetch/WebSearch de Claude: las referencias web pueden fallar. |
| Asistente (Ctrl+J) | Atajo / paleta | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Equipo de agentes (chat, orquestación, QA) | Vista Equipo | **Bloqueada** | Agentes con edición de archivos y herramientas de Claude Code. |
| Vídeos (guion) | Vista Vídeos | **Bloqueada** | El guion se pide a Claude. La grabación no usa IA y sigue funcionando. |
| Arquitectura | Vista Arquitectura | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Catálogo de skills | Ajustes › Skills, TeamView | **Bloqueada** | Instala skills de Claude Code. |
| Acceso a Claude (iniciar sesión) | Mensajes de sesión | **Bloqueada** | Específico de Claude Code. |
| Abrir en Claude Desktop | Chat › menú | **Bloqueada** | Específico de Claude. |
| Mensaje de commit por IA | Git › Commit | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Descripción del PR por IA | Git › Descripción PR | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Comentario de Redmine por IA | Redmine › «Generar con IA» | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Redactar el daily con IA | Daily › «Redactar con IA» | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Rehacer resumen de reunión | Reuniones › Resumen | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Proponer tareas desde una reunión | Reuniones › Proponer | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Diagrama por texto | Plaza › Pizarra | **Adaptada (pendiente de verificar)** | Llamada one-shot que con Copilot pasa por la CLI (`askCopilot`, solo lectura, modelo de Anthropic). Gasta solicitudes premium y solo se lanza a mano. |
| Revisión de código | Chat › Revisión | **Adaptada (pendiente de verificar)** | Crea una conversación de revisión con el proveedor activo. |
| Reintentar transcripción de reunión | Reuniones › Reintentar | **Adaptada** | Solo transcribe en local; el resumen ya no se lanza. |
| Creación de issues y ramas desde GitHub | Git / Forge | **Adaptada** | No usa IA. |

## Guardas en el proceso principal

Las acciones bloqueadas también rechazan la llamada en main (`claudeOnly()` en `shared/provider.ts`), no solo en la interfaz. Canales protegidos: `skills:install`, `skills:installRecommended`, `window:skills`, `claude:login`, `team:ask`, `team:qa`, `team:orchestrate`, `video:script` y `usage:refresh` (guarda propia).

Las llamadas one-shot (`askClaude` en `ai/summary.ts`) con Copilot activo se ejecutan con la CLI de Copilot (`askCopilot`): modelos de Anthropic (haiku→`claude-haiku-5.5`, sonnet→`claude-sonnet-5.5`, opus→`claude-opus-5.5`), sin permisos de escritura ni shell y con el consumo anotado en «Consumo IA». Las llamadas con edición (agentes del Equipo) siguen siendo solo de Claude.

Excepciones deliberadas:
- `team:route` no se bloquea: si la llamada a Haiku falla ya decide por palabras clave, así que con Copilot degrada sin error.
- `video:record` no se bloquea: la grabación no llama a la IA.

## Aspecto de lo bloqueado

Todo elemento con el tooltip «No es posible utilizar…» se ve atenuado, en gris y con un candado 🔒 (regla genérica por atributo `title` al final de `cockpit.css`). Las vistas Equipo y Vídeos, además de quedar bloqueadas en el menú, muestran un aviso «Módulo bloqueado» si se abren directamente.

## Verificado en código

- `forge.ts`: `pushWithPr` (crear rama, push, PR) no llama a Claude. Solo `prText` (descripción del PR) usa `askClaude`, y ya está bloqueado.
- Telegram y WhatsApp: no hay llamadas a la IA. Telegram reenvía las conversaciones y permisos del proveedor de cada chat; los textos ya usan el nombre del proveedor de esa conversación.

## Pendiente

- Verificar con la CLI instalada las llamadas one-shot (`askCopilot`): formato de eventos JSONL, modelos disponibles en el plan y lectura del consumo.
- Copilot CLI no está instalada aquí: la ejecución de conversaciones y la lectura del consumo deben probarse en un equipo con la CLI.
- La cuota de solicitudes premium depende del plan; el consumo solo cuenta lo hecho desde Nexu.
- En Ajustes, la opción «Con IA» del resumen automático sigue visible con Copilot; al elegirla, el timer usa el resumen local.
- Algunos textos de Ajustes siguen hablando de Claude Code (p. ej. «Comando de Claude», «Guardar una nota de sesión… usa tu Claude Code»): son propios de Claude y no se han renombrado.
