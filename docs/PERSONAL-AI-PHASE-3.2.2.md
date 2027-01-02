# Personal AI · F3.2.2 — Aislamiento de lectura

Estado: implementado, pendiente de revisión. No incluye F3.3 ni el servidor MCP (solo su diseño, §4).

## 1. Qué se hizo

- **Modo restringido obligatorio.** Cada turno se lanza con `--restricted --strict-mcp-config --disable-slash-commands`.
  - Antes de lanzar, un *preflight* ejecuta `claude --help` y exige ver `--restricted`.
  - Si no lo ve, o no puede ejecutarlo, el turno no arranca y no se reintenta sin el modo (falla cerrado).
  - `--setting-sources ""` se descartó: el CLI 2.1.337 lo rechaza (rc=1) y `--restricted` ya ignora los ajustes de usuario, proyecto y locales.
- **Ubicaciones sensibles** (`conversations/guard.ts`, único punto de validación en main):
  - No se pueden autorizar: userData, la carpeta de trabajo del asistente, `~/.claude`, `.ssh`, `.aws`, `.azure`, `.gnupg`, `.kube`, `.docker`, `.config`, `.gcloud`, `.npm`, `.nuget`, `.vscode`, `AppData` (y Temp, que está dentro), Windows, Program Files, ProgramData, el home, el padre del home y raíces de unidad.
  - También se rechaza cualquier carpeta que *contenga* una de ellas.
  - Las subcarpetas legítimas siguen siendo autorizables.
- **Ficheros sensibles**: reglas `Read(...)` de denegación en todo permiso efectivo (aunque no haya carpetas): `.env`, `.env.*`, `*.pem`, `*.key`, `*.pfx`, `*.p12`, `*.kdbx`, `id_rsa*`, `id_dsa*`, `id_ecdsa*`, `id_ed25519*`, `.git/config`, `.git-credentials`, `.netrc`, `.npmrc`, `.pypirc`, `.aws/**`, `.ssh/**`, `credentials*`, `secrets.*`, `*secret*.json`, `*token*.json`, `service-account*.json`. Las exclusiones del usuario siguen mandando.
- **Carpeta de trabajo independiente**: `%LOCALAPPDATA%\NexuWorkspace\asistente-personal` (fuera de userData y de cualquier proyecto). La antigua `userData\asistente-personal` no se toca ni se borra.
- **Conversaciones antiguas**: se conservan como historial. Si el CLI ya no encuentra la sesión, el mensaje es «Esta conversación antigua no se puede reanudar… crea una conversación nueva». Una conversación reanudada siempre lleva las restricciones actuales.

## 2. Sesiones y cwd (verificado con el CLI 2.1.337)

Una sesión creada en un cwd se reanudó con `--resume` desde otro cwd distinto: mismo id, el transcript se añadió al directorio de proyecto original y no se creó ninguno nuevo. Cambiar la carpeta de trabajo no rompe la reanudación. `~/.claude/projects` no tenía directorio `asistente-personal`, así que no había sesiones legacy reales. No hizo falta migrar ni transformar datos de sesión, por lo que no se pidió autorización para ello.

## 3. Limitaciones conocidas

- `--restricted` lo aplica el código del CLI, no un sandbox del sistema operativo, y depende de la versión instalada.
- TOCTOU: entre la validación y la lectura del CLI una ruta podría cambiar. Solo se revalida en cada turno.
- Formas exóticas (`\\?\`, UNC, 8.3, ADS) se validan en `canonicalDir` y `guard`, no a través del modelo (que deforma las rutas).
- La denegación de ficheros sensibles es por nombre: un secreto en un fichero con otro nombre no se detecta.
- Un hook roto falla abierto, así que los hooks son solo una capa extra.
- La UI no tiene aún insignias propias para «restringida correctamente» ni «archivo bloqueado por seguridad»; hay textos en el diálogo de carpetas y mensajes del sistema en la conversación.

## 4. Arquitectura MCP futura (solo diseño)

- Lanzar con `--tools ""` y `--strict-mcp-config --mcp-config <fichero>`, de modo que el modelo solo vea herramientas `mcp__pai__*`.
- Un servidor stdio mínimo (JSON-RPC, una línea por mensaje) servido desde main. Se probó un prototipo con solo `leer_archivo`: el validador denegó rutas externas, relativas y por junction.
- **Una sola capa de autorización**: cada herramienta llama a `permissions.effectivePermissions` + `paths.resolveInside` + `guard.isSensitiveFile`. No se escribe una segunda implementación de permisos.
- Límites por herramienta: tamaño máximo, filtrado de binarios, redacción de secretos, exclusiones del usuario aplicadas siempre.
- Solo lectura; sin escritura ni ejecución. F3.3 reutilizará las mismas herramientas.

## 5. Pruebas

`npm run test:personal:isolation` (27 pruebas): guard, rutas Windows, motor con CLI falso y 7 sondas reales. Las sondas reales solo se ejecutan con `PAI_REAL_CLI=1`; sin esa variable se marcan «NO VERIFICADA». Solo se usan ficheros falsos en un banco temporal.
