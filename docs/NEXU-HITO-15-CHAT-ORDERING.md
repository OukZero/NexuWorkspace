# Hito 15 — Orden de mensajes y planes

## Causa

No era un problema de fechas, eventos ni envío optimista: los planes vivían en un estado propio y `PlanPanel` los pintaba en un contenedor **después** de todos los mensajes, así que cualquier mensaje nuevo quedaba encima.

## Corrección

Una sola secuencia (`src/shared/timeline.ts`), usada por el chat de tarea y el asistente. Cada elemento es una referencia a un mensaje o a un plan; el plan no se copia al historial ni se convierte en texto.

1. El mensaje que origina un plan guarda `planId`. La tarjeta va justo debajo y **no se mueve** al aprobar, ejecutar, revisar, aplicar, rechazar o cancelar.
2. Un plan sin vínculo (anterior al hito, revisado desde cero, o cuyo evento llega antes que su mensaje) se coloca tras el último mensaje que existía al crearlo. Para conversaciones generales antiguas, donde el mensaje se guardaba justo después, se reconoce por texto y cercanía.
3. Con el historial paginado, un plan anterior a lo cargado no se muestra hasta «Mostrar anteriores»: no se amontona arriba ni abajo.

La vista baja al final cuando llega un plan o mensaje nuevo, no cuando un plan cambia de estado.

| Caso pedido | Prueba |
| --- | --- |
| A, B, C, D, E | `test-assistant-modes.js` O1 y `assistant-modes.spec.ts` |
| F (reabrir) | `assistant-modes.spec.ts` (cierra y abre la app) y O3 |
| G (historial largo) | O3 |
| H (eventos) | O2 (plan antes que su mensaje) y la prueba E2E |
| I (mensajes rápidos generando) | E2E: segundo plan y mensajes mientras se ejecuta |
| J (cambiar de conversación) | El estado de planes se vacía al cambiar de conversación; **sin prueba automática específica** |
