# Hito 16 — Portabilidad de proyectos y reconstrucción

> La especificación recibida se cortaba en el punto 11.10. Lo posterior (resto de pruebas, documentación y criterios de cierre) no se conocía.

## Auditoría: qué había

`nexu.knowledge` v1 (Hito 6) exportaba **conocimiento y metadatos**: por cada archivo, ruta, huella y tipo, pero nunca el contenido. Por eso el paquete de `productos-api-integracion-fintoc` permitía conocer la estructura y no recuperar el código. Además, el contenedor estaba limitado a 200 entradas y 40 MB, y la lista de archivos salía del catálogo de Project Intelligence, que ignora binarios, lockfiles y formatos desconocidos.

Se conserva y reutiliza: contenedor ZIP, cifrado, cuarentena `pai_kx_*`, Cerebro Central, conocimiento confirmado, permisos de repositorio y Project Intelligence. No hay un segundo sistema de memoria ni de proyectos.

## Formato

| | v1 (conocimiento) | v2 (proyecto completo) |
| --- | --- | --- |
| `schemaVersion` / `minReaderVersion` | 1 / 1 (sin cambios) | 2 / 2: una instalación anterior lo rechaza con aviso |
| Conocimiento (`knowledge/`, `project/`, `operations/`, `history/`) | sí | sí |
| `project/files.json` | no | ruta, estado, motivo, tamaño, SHA-256, fecha, clasificación y si es binario |
| `blobs/<sha256>` | no | contenido original; dos archivos iguales se guardan una vez |
| `integrity/checksums.json` | sí | sí |
| `manifest.previous` | opcional | exportación anterior y archivos nuevos, modificados y eliminados |

Estados de archivo: `included`, `excluded` (con motivo) y `unreadable` (no recuperable). Un paquete v1 es «solo metadatos». No existe el estado «pendiente de resolver».

Límites v2: 20.000 archivos, 50 MB por archivo, 400 MB de contenido, 30 niveles. Todo se procesa en memoria.

## Qué se excluye

- **Siempre, sin excepción**: `.git`, `.ssh`, `.aws`, `.gnupg`, `.azure`, `.kube`; archivos sensibles por nombre (`.env*`, claves, certificados, credenciales); enlaces simbólicos, uniones y enlaces duros; lo excluido por privacidad.
- **Por defecto, admite excepción**: dependencias, compilación y cachés (`node_modules`, `bin`, `obj`, `dist`, `build`, `vendor`…), temporales y registros, bases de datos locales y archivos con un posible secreto en el contenido.

El detector de contenido busca formatos de token conocidos y valores literales; en YAML, INI o TOML, también valores sin comillas. **Es por patrones: no garantiza que no quede ningún secreto.** No hay mecanismo para exportar credenciales.

## Reconstrucción

1. Se valida el paquete entero antes de mostrar nada: sumas, huella y tamaño de cada archivo, y todas las rutas (sin `..`, rutas absolutas, `.git`, flujos alternativos, nombres reservados de Windows ni rutas repetidas).
2. El destino sale de un diálogo del sistema y lo guarda el proceso principal. No puede ser una ubicación sensible ni pasar por un enlace. Si la carpeta tiene otras cosas, se usa una subcarpeta con el nombre del proyecto.
3. Se muestra qué es nuevo, igual, distinto o bloqueado. Lo distinto se conserva salvo que se marque; se puede comparar antes.
4. Se escribe en una carpeta de preparación, se verifica y se coloca. Un fallo deshace lo creado y repone lo reemplazado (copia en `userData/restore-backups`).
5. Se registra en **solo lectura**, se explora y se analiza.
6. Se importa el conocimiento. Con la casilla marcada se confirman solo los hechos y decisiones que ya estaban confirmados por una persona y no chocan con nada.

No usa Git, no ejecuta código, no instala dependencias, no borra archivos y no genera contenido. Repetirlo sobre el mismo destino no cambia nada.

## Conocimiento y continuidad

Viajan hechos, decisiones, resúmenes, observaciones, historial, planes, propuestas (como no confirmadas) y el Cerebro (soluciones, decisiones y correcciones, que entran **pendientes de revisar**). La procedencia se conserva. Lo confirmado en el destino queda disponible para el contexto del chat; estructura, dependencias y comandos los recupera el análisis de los archivos reconstruidos.

Solo se puede contar cómo se desarrolló el proyecto en la medida en que quedó registrado: no se extrae conocimiento nuevo de las conversaciones.

## Archivos

Nuevos: `portability/files.ts`, `portability/restore.ts`, `components/assistant/KxProject.tsx`, `tools/test-portable-project.js`, `tests/e2e/portable-project.spec.ts`.

Modificados: `portability/{bundle,container,service,ipc}.ts`, `personal/ipc.ts`, `preload/index.ts`, `shared/types.ts`, `PortabilityDialog.tsx`, `composer.css`, `tools/test-personal-portability.js` (la versión futura que se rechaza pasa de 2 a 3).

Base de datos: una tabla nueva, `pai_kx_exports` (huellas de la última exportación), creada con `IF NOT EXISTS`.

## Limitaciones

- No hay reconstrucción asistida de lo que falta ni importación del historial de Git.
- No hay exportación incremental; solo se informa qué cambió respecto a la última guardada (el envío por correo no cuenta).
- La selección es por carpetas de primer nivel y tipos, no por módulos lógicos; el historial y el conocimiento se eligen con las casillas existentes.
- Las dependencias rotas solo se detectan entre importaciones que el análisis resuelve (no referencias de proyecto de C#).
- Comprimir y descomprimir es síncrono: con cientos de MB la ventana puede quedarse sin responder unos segundos.
- No se restauran permisos de archivo, carpetas vacías ni la fecha de creación.
- El envío por correo admite 3 MB; un proyecto completo se comparte como archivo.
- Una decisión importada no se relaciona con módulos concretos más allá de lo que ya guardaba el Cerebro.

## Pruebas (2027-01-02)

| Comprobación | Resultado |
| --- | --- |
| `npm run typecheck` | correcto |
| `node tools/test-portable-project.js` (nuevo, 14 casos) | 14/14 |
| `node tools/run-tests.js` | 43/44 archivos. Falla solo `test-personal-context.js` 15, que compara con HEAD y falla mientras haya cambios sin confirmar |
| Suite E2E completa (incluye `portable-project.spec.ts`) | 37 pasan, 1 omitida, 0 fallan |

## No verificado

- El proyecto real `productos-api-integracion-fintoc`: las pruebas usan proyectos sintéticos. Su paquete anterior solo tiene metadatos, así que hay que volver a exportarlo desde el equipo que tiene los archivos, como «Proyecto completo».
- Dos equipos físicos distintos (se probó con dos instalaciones de datos separados en el mismo).
- Proyectos cercanos a los límites de tamaño y el ejecutable empaquetado.
- Que el modelo responda bien las preguntas de continuidad sobre el proyecto importado.
- Rendimiento con bloqueos de archivo o disco lleno reales (el fallo a mitad se simuló).
