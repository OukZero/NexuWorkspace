# Hito 14 — Ciclo de vida de procesos

## 1. Problema, reproducido

Con el código anterior, `tests/e2e/lifecycle.spec.ts` dejaba **procesos vivos en 2 de 3 escenarios** (el CLI simulado y su hijo). Causas:

- Lo lanzado con `shell: true` cuelga de `cmd.exe`: al morir la app, los nietos sobreviven.
- Los `taskkill` eran asíncronos y competían con la salida.
- `killPersonalRuns()` no se llamaba.

Al corregirlo apareció otro: cerrar durante una comprobación aislada dejaba en `%TEMP%` **la copia del proyecto** y un perfil de AppContainer.

## 2. Diseño

- Registro único en `src/main/lifecycle.ts` (`trackChild`, `trackPid`). Registrados: chat de tarea (Claude, Gemini, Copilot), asistente, planes, resúmenes, consulta de uso, comprobaciones, aislamiento, whisper y terminales.
- Al salir (`cleanup()`): se marca «cerrando» → **`taskkill /T /F` síncrono** (máx. 5 s) sobre el registro → cada módulo cancela lo suyo → Telegram, atajos, bandeja. Cada paso va aislado.
- Cerrando, un proceso nuevo se termina al registrarse (no arrancan colas).
- No se termina nada por nombre. Los programas que abres con «Abrir proyecto» **no** se registran. Las operaciones de git tampoco (cortarlas puede dejar el repositorio a medias).
- Sirve también antes de instalar una actualización.

No hay cierre «suave»: los CLI se terminan directamente, como ya hacía «Cancelar».

## 3. Recuperación del aislamiento

Cada entorno anota su dueño (`owner.json`). Unos segundos después de arrancar, y solo si el dueño ya no existe, se elimina el contenedor y la carpeta. Si el borrado del contenedor falla, se borra la copia del proyecto y se reintenta en otro arranque.

## 4. Pruebas

`tests/e2e/lifecycle.spec.ts` compara los descendientes de la app antes y después de «Salir»:

1. Conversación del asistente + chat de tarea + terminal abiertos; luego la app vuelve a arrancar.
2. Plan ejecutándose.
3. Comprobación aislada en marcha; además verifica que el siguiente arranque no deja carpetas ni contenedores.

Resultado: 3/3, en desarrollo y contra el paquete. Proveedor **simulado**: no se probó con Claude, Gemini ni Copilot reales.

## 5. No cubierto

- Cierre forzado (Administrador de tareas, fallo del proceso): no se ejecuta `cleanup()` y los nietos de `cmd` pueden sobrevivir.
- Entornos creados por versiones anteriores (sin `owner.json`): no se borran solos.
- `usage.ts` sigue usando `child.kill()` al vencer su tiempo (termina el `cmd`, no el CLI hasta que cierras la app).
