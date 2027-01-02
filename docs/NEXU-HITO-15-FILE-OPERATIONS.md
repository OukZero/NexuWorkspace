# Hito 15 — Operaciones de archivos

## A. Edición directa («Editar»)

Crea y modifica archivos y carpetas (una carpeta aparece al escribir un archivo dentro), sin Git y sin ejecutar nada.

- **Existencia**: se comprueba antes de cada escritura.
- **Pérdida de datos**: antes de cambiar un archivo se copia a `userData/edit-backups/<conversación>/<mensaje>/` (conversaciones generales: la carpeta de trabajo del asistente). Si la copia falla, no se escribe.
- **Registro y verificación**: al terminar (también si se cancela) un mensaje de sistema lista lo creado, modificado, sin cambios o no escrito, comprobado en disco, más lo no permitido.
- **Errores de escritura**: llegan al modelo como error de la herramienta y el archivo aparece como «no se escribió».

## B. Cambios coordinados («Planificar»)

Análisis, archivos afectados, riesgos, aprobación, copia aislada, diff y aplicación. Borrar, renombrar o mover archivos se hace **por aquí** (el borrado exige reconocimiento explícito).

Carpetas **sin Git**: la app copia el proyecto a `userData/plan-copias/plan-xxxx` (sin dependencias, salidas, claves ni enlaces; máximo 20.000 archivos o 300 MB) y crea Git solo en esa copia. Al aplicar compara cada archivo con la copia de partida (byte a byte), no sobrescribe uno que apareció después y copia los cambios. En la carpeta del usuario no se crea nada de Git. Git debe estar instalado; si no, se explica y se ofrece «Editar».

Carpetas **con Git**: igual que antes (worktree). Un repositorio sin commits, o una subcarpeta de un repositorio, no se ejecutan: se explica por qué.

## C. Ejecución aislada

Sin cambios: scripts, instalaciones, pruebas, builds y comprobaciones solo dentro del sandbox.

## Limitaciones

- «Editar» no borra, renombra ni mueve: usa «Planificar».
- Las copias previas no se purgan solas.
- En una carpeta sin Git, los planes no detectan cambios ajenos en archivos que el plan no toca.
- Si la aplicación de un plan sin Git falla a mitad (disco lleno, archivo bloqueado), puede quedar parcialmente aplicado; la copia aislada se conserva para reintentar o revisar.
