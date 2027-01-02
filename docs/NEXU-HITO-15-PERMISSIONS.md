# Hito 15 — Permisos

Cinco cosas distintas que antes se confundían:

- **Modo**: lo que pides hacer (Preguntar, Editar, Planificar).
- **Permiso de acceso**: qué carpetas se pueden leer o escribir (tarea o conversación). El modo nunca lo amplía.
- **Ruta de trabajo**: dónde arranca el CLI.
- **Herramienta**: cuáles recibe el modelo en ese turno.
- **Aislamiento**: solo hace falta para ejecutar código (planes).

| Modo | Herramientas | Escritura | Ejecución |
| --- | --- | --- | --- |
| Preguntar | Read, Glob, Grep, LS (y web en el chat de tarea si está activada) | Ninguna | Ninguna (Bash y PowerShell denegados) |
| Editar | Lectura + Write/Edit/MultiEdit, cada una autorizada por la app | Carpetas con escritura | Ninguna (`--restricted`) |
| Planificar | Lectura; tras aprobar, edición en copia aislada | Solo lo aprobado | Solo comprobaciones del proyecto, en el sandbox |

## Edición directa

Se lanza con `--restricted --strict-mcp-config --disable-slash-commands --permission-mode default --permission-prompt-tool stdio`. Si el CLI no admite `--restricted`, no se lanza. Ninguna escritura queda preaprobada: la decide `decideWrite`.

| Caso | Resultado |
| --- | --- |
| Archivo nuevo dentro de una carpeta con escritura | Se permite |
| `Edit`/`MultiEdit` de un archivo existente | Se permite tras guardar copia |
| `Write` que reemplaza un archivo existente | Chat de tarea: pide confirmación. Conversación general: se niega y se indica usar `Edit` |
| Fuera de las carpetas, carpeta de solo lectura, enlace o junction que sale | Se niega, se nombra la ruta y cómo autorizarla |
| `.env`, claves, `.git/`, ubicación sensible | Se niega |

Nunca se amplía un permiso solo. Para dar acceso: «Editar tarea» (carpeta, entorno o grupo) o el panel de la conversación.

## Requisitos de cada modo

- «Editar» directo: **solo Claude** (Copilot y Gemini no permiten autorizar cada escritura; se rechaza con el motivo y se ofrece «Planificar»). No está en conversaciones de diseño, revisión, diagramas ni aisladas.
- Planificar: memoria personal activada, análisis del proyecto y permiso de escritura supervisada para aprobar.

## Lo que no cambió

Sandbox AppContainer, comprobaciones, aprobación por hash del plan y reconocimiento de riesgos. No se ejecuta `git init`, commits ni remotos en carpetas del usuario.
