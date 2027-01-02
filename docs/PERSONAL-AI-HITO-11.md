# Hito 11 — Asistente unificado, experiencia visual y ejecución supervisada

Guía de uso: [NEXU-ASISTENTE.md](NEXU-ASISTENTE.md).

## A. Resultado

Un solo asistente con **Preguntar / Editar / Planificar** en las conversaciones de tarea y en las generales. Desaparece
el selector Consultar/Trabajar. Editar siempre prepara un plan, se aprueba entero y Nexu lo ejecuta en una copia aislada.
Se aplica con «Memoria personal» activada; apagada, el chat de tareas no cambia.

## B. Arquitectura

**Antes:** dos chats. El de tarea (`ai/chat.ts`, tres proveedores) editaba directamente, con o sin preguntar según el
modo. El general (`personal/conversations`) solo leía, y era el único con planes supervisados.

**Ahora:** una entrada (`nexu:send` → `personal/nexu.ts`) que solo enruta:

- *Preguntar* → el chat de tarea o el motor de conversaciones existentes, en solo lectura.
- *Editar / Planificar* → el sistema de planes existente (hash, worktree, diff, aplicar).

Reutilizado: planes, permisos, memoria, Cerebro, los dos almacenes de historial (sin migración). Las conversaciones de
tarea entran en los planes con un adaptador (`taskConversation`) y un resolutor de carpeta en `permissions.ts`.
Eliminado: `NexuModes.tsx`. No hay tercer chat, segundo sistema de planes ni otra aprobación.

## C. Experiencia visual

- Selector de intención con color propio y una línea que dice qué puede hacer ese envío.
- Tarjeta de plan con fases (Plan → Aprobación → Ejecución → Revisión → Aplicado), progreso real por pasos, informe
  final, lo que quedó fuera de alcance y el diff; se desplaza a la vista al cambiar de fase.
- Modelo separado de la intención, también en las conversaciones generales.
- Las conversaciones de tarea aparecen en la lista del Asistente («De tus tareas»).
- Capturas: `test-results/screens/h11-*.png`.

No se rediseñó el render de los mensajes: cada chat conserva el suyo (comparten estilos base).

## D. Funcionamiento

- **Preguntar:** responde leyendo. En tareas, el turno deniega `Edit`, `Write` y `Bash`.
- **Editar:** petición → plan → «Aprobar y ejecutar» → copia aislada → comprobaciones → informe → «Ver diff» → «Aplicar».
- **Planificar:** la misma tarjeta, marcada «Plan propuesto»; queda pendiente hasta que decidas.
- El texto puede restringir la intención, nunca ampliarla.

## E. Autonomía

Aprobar autoriza: archivos listados (crear, modificar y, con casilla propia, borrar), `npm ci --ignore-scripts` si el
plan lo muestra, las comprobaciones del proyecto y hasta 2 intentos de corrección. Lo no previsto se declara
(`FUERA_DE_ALCANCE`) y se ofrece una ampliación con aprobación nueva. El modelo sigue sin terminal.

**Cambios respecto al Hito 4 (ampliaciones pedidas por la especificación):** borrar archivos deja de estar siempre
prohibido; la app puede instalar dependencias (descarga paquetes de la red); una comprobación fallida reintenta.

## F. Cerebro

Al preguntar y al planificar se recupera memoria, Cerebro y conocimiento del proyecto como datos no confiables; al
planificar, además, los últimos mensajes. Las preguntas reciben el registro de planes de la conversación. Aprobar o
revisar un plan propone aprendizajes con el texto del usuario (pendientes, nunca confirmados solos).

No hecho: no se registran decisiones ni correcciones nuevas *durante* la ejecución, y no se verificó que el Cerebro
derive soluciones de planes creados desde conversaciones de tarea.

## G. Pruebas

| Prueba | Resultado | Tipo |
|---|---|---|
| `npm run typecheck` | correcto | estático |
| Suites unitarias (`tools/test-personal*.js`) | 34 de 35; `context` 20/21 | automatizada, proveedor simulado |
| `test-personal-nexu.js` (nueva) | 9/9 | intención, enrutado, permisos, borrado, corrección, alcance, memoria |
| E2E completa en copia aislada | 29 pasan, 1 omitida | Electron, proveedor simulado |
| Empaquetada (unificado, planes, humo, chat) | 8/8 | subconjunto, no la suite completa |

El fallo de `context` es la prueba 15, que ya fallaba antes: compara `chat.ts` con `HEAD`.

## H. Limitaciones

- **Ningún proveedor real** se usó en este hito (ni Claude, ni Copilot, ni Gemini).
- Sin probar: `npm ci` real dentro de un plan; Copilot/Gemini en modo «Preguntar».
- Editar exige Git. En conversaciones de tarea el permiso sale de la tarea (carpeta, entorno o grupos) y se prepara solo;
  en las generales sigue saliendo de «Carpetas autorizadas». No ejecuta sobre archivos con cambios sin confirmar.
- Planes sin adjuntos y con el modelo predeterminado; conversaciones generales solo con Claude y sin adjuntos.
- «Preguntar» no gestiona los servidores MCP configurados por el usuario.
- Agentes (solo lectura desde el chat), «Revisar código» y Telegram conservan sus propios caminos.
- La intención por texto usa patrones en español: puede equivocarse, siempre hacia no modificar en las dudas que reconoce.

## I. Evaluación

Se comporta como un asistente en lo principal: mismo compositor, mismas intenciones, mismo plan. Siguen existiendo dos
entradas de menú (**Chats** y **Asistente**), dos historiales y dos renders de mensaje. Unificarlos más exige migrar
datos.

## J. Siguientes pasos (no implementados)

Probar con proveedores reales; un render de mensajes común; una sola entrada de menú; adjuntos en planes.
