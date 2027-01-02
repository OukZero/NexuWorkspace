# Hito 12 — Consolidación: ejecución segura, continuidad y validación

Validado el 2027-01-02 en Windows 11 Pro (10.0.26300). Sustituye a la versión anterior de este documento y, en lo que toca a
comprobaciones, a lo descrito en los Hitos 4 y 11 (ya no hay `npm ci` ni ejecución directa en el equipo).

## Comprobaciones aisladas

### Alternativas evaluadas
| Opción | En este equipo |
|---|---|
| Docker, Podman, nerdctl | No instalados |
| WSL2 | `wsl.exe` existe, WSL no está instalado |
| Windows Sandbox | No disponible |
| AppContainer + Job Object | Incluido en Windows, sin instalación ni administrador. **Elegida** |

### Cómo funciona (`plans/sandbox.ts`, `resources/sandbox/`)
1. Carpeta temporal nueva y contenedor con nombre aleatorio; solo la subcarpeta `box` se concede al contenedor.
2. Se copia `node.exe` y la copia del plan (sin `.git`, enlaces, `.env`, archivos sensibles ni carpetas excluidas) y,
   si el proyecto las declara, sus dependencias ya instaladas.
3. Antes de ejecutar nada se **demuestra** en esa ejecución que no se puede leer un archivo de fuera ni abrir red. Si no
   se demuestra, no se comprueba nada.
4. El script de `package.json` se ejecuta con `cmd` (sin npm), con un entorno construido desde cero, dentro de un Job
   Object: tiempo límite (10 min), 2 GB de memoria, 48 procesos; al terminar se mata todo.
5. Se recogen el código de salida y el final de la salida (sin secretos) y se borran carpeta y contenedor.

No existe ninguna ruta que ejecute comprobaciones en el equipo. La aplicación empaquetada lleva los scripts en
`resources/sandbox` (`extraResources`).

### Qué garantiza y qué no
- Sin red (ni internet ni local). Sin acceso al perfil del usuario, a otros proyectos ni a las credenciales del equipo.
- **Sí puede leer** lo que Windows permite a cualquier AppContainer: archivos del sistema y, en general, `C:\Windows` y
  `Program Files`, además de cualquier carpeta cuyos permisos incluyan «ALL APPLICATION PACKAGES».
- No hay límite de CPU ni de disco (solo el de tiempo).
- Es aislamiento de proceso de Windows, no una máquina virtual.

### Qué queda «sin comprobar» (nunca «superado» ni «fallado»)
- Herramientas que lanzan procesos con tuberías: Vitest, Jest con procesos, servidores de desarrollo y similares.
- Scripts que llaman a `npm`, `npx`, `yarn`, `pnpm`, `git` u otra herramienta que no esté en el proyecto.
- Comprobaciones de .NET, Cargo y Go.
- El plan cambió dependencias o los scripts de `package.json`, o el proyecto no las tiene instaladas.
- Falta `node.exe` en el PATH o el contenedor no se puede crear o verificar.

Con alguna comprobación sin ejecutar, el plan queda como **no verificado** y no se aplica solo: se revisa el diff y se
aplica a mano. `tsc` y `electron-vite build` de este repositorio sí se ejecutan aislados.

### Diagnóstico
- La tarjeta del plan muestra el motivo de cada comprobación no ejecutada; los eventos, cada paso.
- `node tools/test-personal-sandbox.js` ejecuta 11 pruebas contra el aislamiento real.
- Si Nexu se cierra a la fuerza a mitad de una comprobación pueden quedar `%TEMP%\nexu-check-*` y un perfil
  `nexu.check.*` en `%LOCALAPPDATA%\Packages`; se pueden borrar.

## Adjuntos de un plan
- Tabla `pai_plan_attachments` (creada sin cadena de migraciones): nombre, original, tamaño, tipo, SHA-256, estado y el
  extracto usado (máx. 100 KB por archivo, 12 000 caracteres en total, sin credenciales). Los sensibles y las imágenes no
  se leen ni se guardan.
- Sobreviven al reinicio; una revisión del plan usa **la versión adjuntada** y avisa si el original cambió o ya no está.
- El original solo se conoce para archivos elegidos con el selector; si llegaron pegados o arrastrados, «desconocido».
- Rechazar el plan borra el contenido; borrar la conversación borra las filas. No entran en la exportación.
- Adjuntar no autoriza modificar nada. Las conversaciones generales siguen sin admitir adjuntos en planes.
- Un plan **nuevo** no hereda los adjuntos de otro: hay que volver a adjuntarlos.

## Continuidad y cerebro
| Etapa | Dónde consta |
|---|---|
| Propuesta | plan, estado `awaiting` |
| Aprobada | `approved_at`, evento `approved` |
| Ejecutada | `result.changed`, eventos `step` |
| Correcciones | `result.attempts`, evento `fix` |
| Comprobación superada o fallida | `result.checks` |
| Confirmada o cuestionada por ti | `result.verdict`, eventos `confirmed` / `questioned` |

- Todo lo derivado entra **pendiente**; lo confirmado no se reescribe. Si luego falla, queda la relación `contradicts` y
  el contexto lo marca «CUESTIONADO, ya no vigente».
- Una conversación nueva de la misma tarea recibe sus planes y tu veredicto (antes no los veía).
- Un proyecto excluido no aparece en la continuidad.
- Nunca se afirma una causa que no conste.

## Proveedores
| Proveedor | Estado |
|---|---|
| Claude CLI 2.1.337 | Validado de extremo a extremo en la app, con datos temporales |
| Gemini CLI | Solo pruebas simuladas en esta entrega (una ejecución real previa, antes del aislamiento) |
| Copilot CLI | No instalado: solo pruebas simuladas |

Validación con Claude (modelos que reportó el CLI: `claude-haiku-5-5` y `claude-opus-5-5`, permisos de Nexu): Preguntar;
planificar con adjunto y memoria; reinicio y revisión sin volver a adjuntar; ejecución, comprobación aislada y aplicación;
propuestas al cerebro, confirmación, cuestionamiento y preferencia; reinicio; recuerdo en otra conversación, comprobando
el texto enviado al modelo y no solo la respuesta.

Observado: con un plan que prohibía el arreglo necesario, Claude agotó 2 correcciones, no aplicó nada y lo explicó. Con el
plan corregido resolvió a la primera; **una corrección automática que termine bien con Claude real no se ha demostrado**
(sí con proveedor simulado). El modelo descodificó una regla en base64 leyendo el proyecto.

## Ejecución aislada de la aplicación
Con `SHUTOKI_DATA_DIR` apuntando fuera de los datos reales, Nexu no toca el acceso directo del menú Inicio, la identidad
de avisos, el arranque con Windows ni las actualizaciones. Antes, abrir el ejecutable así sobrescribía el acceso directo.

## Pruebas
- Unitarias: todas las suites `tools/test-personal*.js`. Única falla: prueba 15 de `test-personal-context.js`, anterior
  a este trabajo (compara `chat.ts` con HEAD).
- Cambio en una prueba existente: en `test-personal-plans.js` (E5) «sin dependencias instaladas» ahora declara una
  dependencia; sin dependencias declaradas la comprobación sí puede ejecutarse aislada. Los arneses de planes, ciclo y
  Nexu usan el aislamiento real.
- E2E en copia aislada: suite completa y `plan-isolation.spec.ts` (nuevo).
- Empaquetada (`electron-builder --dir` en carpeta aparte): `plan-isolation` y `personal-knowledge-packaged`.

## Riesgos pendientes
- Ejecutar comprobaciones sigue ejecutando código del proyecto, incluido el que modificó el plan; el aislamiento limita
  qué puede alcanzar, no lo que haga dentro de su copia.
- Al aplicar, los archivos modificados llegan a tu proyecto y los ejecutarás tú fuera del aislamiento: revisa el diff.
- Copiar `node_modules` añade segundos a cada comprobación.
- El extracto de un adjunto queda en `memoria.db` y en sus copias de seguridad.
