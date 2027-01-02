# Nexu: el asistente

Un solo asistente, en las conversaciones generales (**Asistente**) y en las de tarea (**Chats**). Las dos usan el mismo
compositor, las mismas intenciones y la misma tarjeta de plan. Requiere «Memoria personal» activada; con ella apagada,
el chat de tareas funciona como antes.

## Intenciones

| Intención | Qué hace | Qué no hace |
|---|---|---|
| **Preguntar** | Explica, analiza, recomienda | No edita ni ejecuta: en los chats de tarea el turno se lanza sin `Edit`, `Write` ni `Bash` (Copilot: sin `write` ni `shell`; Gemini: `--approval-mode plan`) |
| **Editar** | Prepara un plan; lo apruebas; se ejecuta en una copia aislada; revisas el diff y aplicas | No toca el proyecto hasta «Aplicar» |
| **Planificar** | Solo el plan | No ejecuta nada |

El texto puede **restringir** lo elegido («no hagas cambios todavía», «prepara un plan», o una pregunta con Editar), nunca
ampliarlo (`src/shared/intent.ts`). El compositor avisa antes de enviar cuando va a tratarlo distinto.

## Para usar Editar o Planificar

La carpeta tiene que ser un repositorio Git con al menos un commit.

**En una conversación de tarea manda la tarea.** Valen su carpeta, las carpetas de su «Entorno» y sus grupos (respetando
«solo lectura»). Al elegir Editar se preparan y exploran solas; aparecen en «Carpetas autorizadas» como solo lectura, así
las demás conversaciones no ganan escritura. Poner una carpeta «sin acceso» o excluirla por privacidad la bloquea igual.
Con varias carpetas, cada plan trabaja en una (la que nombres; si no, la de trabajo).

**En una conversación general** la carpeta debe estar en «Carpetas autorizadas», explorada, con «Lectura y cambios
supervisados», y hay que marcar «Permitir aplicar planes».

La copia aislada parte de cómo está el proyecto ahora, incluidos los cambios sin confirmar (no entran los archivos
ignorados por Git ni los sensibles sin seguimiento).

**Aprobar el plan es la única confirmación**, incluidos borrados y dependencias: si el resultado sale bien, se aplica solo,
sin commit. Se queda sin aplicar si fallan o no se pueden ejecutar las comprobaciones, si el modelo se salió del plan o si tocaste esos archivos
mientras se ejecutaba.

## Qué autoriza «Aprobar y ejecutar»

Todo lo que muestra el plan, sin confirmaciones por archivo o comando:

- crear y modificar los archivos listados;
- borrar los marcados «borrar» (exige su casilla específica; los borra la aplicación);
- ejecutar en un entorno aislado (sin red ni acceso a tus carpetas) las comprobaciones que declara el proyecto, sin instalar
  nada (ver [Hito 12](PERSONAL-AI-HITO-12.md)), y corregir fallos dentro de esos archivos (máximo 2 intentos).

El modelo no tiene terminal. Lo que necesite y no esté en el plan se muestra como «fuera del plan», con un botón para
preparar una ampliación, que exige otra aprobación. Si cambia el contenido del plan, la aprobación deja de valer.

## Límites

- Las conversaciones generales solo responden con Claude; los planes admiten Claude, Copilot y Gemini. Copilot y Gemini
  no se pueden confinar: se verifica el diff después.
- Los planes usan el modelo predeterminado del proveedor y no admiten adjuntos.
- Las conversaciones generales no admiten adjuntos.
- Las conversaciones aisladas en su propia copia y las de diseño, revisión o diagramas no usan planes.
- Los agentes, «Revisar código» y Telegram conservan sus propios permisos.
- `chat.mode` guarda la intención (`ask`/`agent`/`plan`); al apagar la memoria, «Editar» vuelve a ser el modo Agent.
- «Preguntar» deniega las herramientas de edición y terminal del CLI, pero no gestiona los servidores MCP que tengas
  configurados en Claude: si alguno escribe y lo tienes permitido en tus ajustes, sigue disponible.

## Hito 12
Memoria desde el propio chat, veredicto sobre cada resultado y adjuntos como contexto de planes: ver [PERSONAL-AI-HITO-12.md](PERSONAL-AI-HITO-12.md).
