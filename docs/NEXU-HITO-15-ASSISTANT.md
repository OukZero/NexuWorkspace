# Hito 15 — Módulo Asistente: modos, causas y arquitectura

## Causas raíz

| Problema | Causa real |
| --- | --- |
| Selector en «Editar» y respuesta «estás en Preguntar» | (1) `resolveIntent` convertía en «Preguntar» cualquier frase que empezara como pregunta o análisis («Analiza … y reconstruye»). (2) El CLI reanuda la sesión y reutiliza el system prompt del primer turno, y el aviso «Estás en Preguntar» quedaba en el historial sin que nada lo anulara. (3) El modo elegido se guardaba de forma asíncrona: un envío inmediato podía salir con el anterior. |
| «Editar» no podía crear archivos sin Git | «Editar» no editaba: creaba un plan, y la ejecución de planes exigía un repositorio Git con commit. |
| Planes siempre al final | `PlanPanel` era un contenedor aparte, pintado después de todos los mensajes. |
| Superficies que ignoraban el selector | El chat acoplado y la mini ventana usan `chat:send`, que aplicaba el modo heredado: sin modo guardado (la interfaz mostraba «Preguntar») se lanzaba con edición y comandos permitidos. |

## Arquitectura anterior y corregida

Antes: selector → `nexu:send` → `resolveIntent` (podía cambiar el modo) → «Preguntar» = chat en solo lectura; «Editar» y «Planificar» = plan supervisado.

Ahora, un mensaje sigue este camino:

1. El selector envía `intent` explícito en cada `nexu:send`. Un valor ausente o desconocido se rechaza; en la interfaz, un valor guardado inválido es «Preguntar».
2. `resolveIntent` solo **restringe** cuando el texto lo pide expresamente («no cambies nada», «prepara un plan», «recuerda que…»). La interfaz muestra antes de enviar el modo efectivo y el motivo.
3. `nexu.ts` enruta: `ask` → solo lectura; `edit` → edición directa; `plan` → sistema de planes existente.
4. Cada mensaje al modelo lleva delante su modo (`MODE_NOTE`), que anula cualquier indicación anterior de la sesión.
5. El mensaje se guarda con su `mode` (y `planId` si originó un plan) y la interfaz lo muestra.
6. `chat:send` (chat acoplado, mini, atajos) aplica el mismo modo que el selector de la conversación.

No hay runtime, historial ni sistema de planes nuevos: se reutilizan el chat de tarea, el motor de conversaciones y `PlanService`.

| Concepto | Dónde se ve |
| --- | --- |
| Modo visual (elegido) | Control segmentado del compositor |
| Modo efectivo | Línea bajo el selector si difiere; etiqueta en cada mensaje enviado |
| Capacidades realmente autorizadas | Argumentos del CLI y `directEdit.ts` (ver PERMISSIONS); informe «comprobado en disco» |

## Archivos

Nuevos: `src/main/features/personal/conversations/directEdit.ts`, `src/shared/timeline.ts`, `src/renderer/src/components/assistant/ModelPicker.tsx`, `tools/test-assistant-modes.js`, `tests/e2e/assistant-modes.spec.ts`.

Modificados: `shared/{intent,types}.ts`; `main/features/ai/{chat,ipc}.ts`; `main/features/personal/{nexu,ipc}.ts`; `personal/conversations/{engine,index,service,store}.ts`; `personal/plans/{worktree,service,store}.ts`; `renderer/.../assistant/{IntentBar,PlanPanel,ConversationPane}.tsx`; `renderer/.../chat/{Chat,MessageRow}.tsx`; `styles/overrides/composer.css`; pruebas `tools/test-personal-{nexu,engine,cycle,plans}.js` y `tests/e2e/nexu-unificado.spec.ts`.

No hay migraciones: el modo y el vínculo del plan van en la columna `meta` ya existente (conversaciones) y en el mensaje JSON (tareas).

## Pruebas

- `node tools/test-assistant-modes.js`: modo, permisos por ruta, copia previa, orden y paginación.
- `test-personal-engine.js` 0 y 0b: «Editar» en el motor general con el protocolo de permisos simulado.
- `test-personal-plans.js` E12 y E12b: repositorio sin commits y carpeta sin Git.
- `tests/e2e/assistant-modes.spec.ts`: la app compilada con proveedor simulado (teclado, «Editar», confirmación, cambio de modo, planes en orden, selector de modelo, 900×560 y 1200×780, reapertura).
- Humo manual con Claude Code 2.1.337 real (un turno Haiku, fuera de la app): las escrituras dentro de la carpeta llegan como `control_request` y la de fuera la rechaza el CLI sin preguntar.

Los resultados de la última ejecución están en el informe final de la entrega.

## Resultado de la última ejecución (2027-01-02)

| Comprobación | Resultado |
| --- | --- |
| `npm run typecheck` | correcto |
| `node tools/run-tests.js` | 42/43 archivos. Falla solo `test-personal-context.js` 15, que compara `chat.ts` y otros con HEAD y falla mientras haya cambios sin confirmar (ya fallaba antes del hito) |
| Suite E2E completa (copia aislada) | 36 pasan, 1 omitida, 0 fallan |

## Riesgos y cambios de comportamiento

- «Editar» ahora cambia archivos al momento, sin aprobación previa. Las protecciones son la lista de carpetas, la confirmación al reemplazar y la copia previa. Quien quiera revisar antes usa «Planificar».
- Con Copilot o Gemini, «Editar» se rechaza y remite a «Planificar».
- Los envíos desde el chat acoplado, la mini ventana y los atajos siguen ahora el selector: sin «Editar» elegido ya no modifican ni ejecutan.
- «Editar» no borra, renombra ni mueve.

## No verificado

- «Editar» con Claude real **a través de la app** (solo el protocolo, con el CLI real fuera de ella y con un proveedor simulado dentro).
- Copilot y Gemini reales.
- El ejecutable empaquetado.
- Cambio de conversación mientras un plan se genera (sin prueba específica).
