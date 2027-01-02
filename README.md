# Umbra Workspace

Gestor local de tareas con timer, horas en Excel, imputación en Redmine y chat con Claude / Copilot / Gemini.

## Instalación (Windows)

No hace falta clonar el repositorio ni compilar nada.

1. Abre la página de [**Releases**](https://github.com/OukZero/NexuWorkspace/releases/latest).
2. En **Assets**, descarga `Umbra-Workspace-Setup-<versión>.exe`.
3. Ejecuta el instalador y sigue los pasos. Al terminar se crea el acceso directo **Umbra Workspace**.

> Windows puede mostrar «SmartScreen protegió su PC» porque el instalador no está firmado. Pulsa **Más información → Ejecutar de todas formas**.

### Actualizaciones

La app busca versiones nuevas sola (cada pocas horas) y avisa con un botón en la barra superior. Cada cambio que llega a `main` genera una Release nueva automáticamente, así que no tienes que volver a descargar nada a mano.

### Requisitos para el chat con IA

- **Claude:** tener instalado [Claude Code](https://claude.com/claude-code) e iniciada la sesión (`claude`).
- **Copilot / Gemini:** su CLI correspondiente, si quieres usar esos proveedores.

Sin ellos la app funciona igual (tareas, horas, notas, reuniones…); solo el chat con IA quedará sin responder.

### Dónde se guardan tus datos

En `%APPDATA%\mis-tareas` (base de datos `shutoki.db` y copias de seguridad diarias). Desinstalar la app no los borra.

## Fintoc: credenciales y seguridad

La vista Fintoc usa la API de [Fintoc](https://docs.fintoc.com/api/fintoc-api/introduction). Hay dos secretos:

- **Secret key** (`sk_live_…` / `sk_test_…`): la pega el usuario en la propia vista Fintoc. Se guarda cifrada con `safeStorage` (DPAPI de Windows) en `%APPDATA%\mis-tareas\fintoc.bin`. Solo la usa el proceso principal y se envía a Fintoc en la cabecera `Authorization`.
- **`link_token`** (`link_…`): uno por link bancario. Fintoc solo lo entrega al crear o intercambiar el link, así que hay que pegarlo a mano en el detalle del link. Se guarda cifrado en `%APPDATA%\mis-tareas\fintoc-tokens.bin`.

> **Importante:** la API de Fintoc **no admite el `link_token` en cabeceras ni en el cuerpo**. Va siempre en la URL: en la ruta de `GET /v1/links/{id}` y en la query de `refresh_intents` y `movements`. Por eso puede quedar registrado en logs de proxies corporativos con inspección TLS o en telemetría de red. La app no escribe URLs ni cabeceras en sus logs ni en los mensajes de error; el riesgo que queda es el de la red. Mientras Fintoc no ofrezca otro método, trata el `link_token` como una credencial y no lo pegues en lugares compartidos.

Otras notas:

- Los archivos cifrados se escriben de forma atómica (temporal + renombrado), para que un corte a mitad no los deje corruptos.
- Borrar la secret key también borra los `link_token`, porque pertenecen a la organización de esa key.
- Las alertas (`/v2/events`) se paginan por cursor hasta agotar los resultados del periodo pedido (30 días en el listado, 90 en el detalle de cada link). No requieren `link_token`.
- Fintoc limita el refresh: como mucho un `only_last` cada 5 minutos por link, y requiere tener activado el refresh bajo demanda en la organización.

## Desarrollo en vivo

`iniciar-dev.bat` (o `npm run live`) abre la app en modo en vivo: los cambios en `src/renderer` se ven al instante sin recargar y los de `src/main` o `src/preload` reinician la app solos. Hay que cerrar antes la app normal (usan los mismos datos). `iniciar.bat` abre la versión compilada.

Desde el código fuente: `npm ci`, `npm run dev` para desarrollar y `npm run pack` para generar el instalador en local.

## Licencia

© 2026 Martin Escobedo. Todos los derechos reservados. Software propietario: ver [LICENSE](LICENSE).
