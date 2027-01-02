# Hito 17 — Exportar, importar y reconstruir de forma guiada

Se apoya en el formato y los servicios del Hito 16 (ver `NEXU-HITO-16-PORTABILITY.md`). **El formato v1 y v2 no cambia.**

## Problemas que había

- La exportación mostraba recuentos técnicos y nombres de archivos internos, sin explicar para qué servía cada cosa.
- Reconstruir pedía elegir carpeta y no proponía ninguna; no había progreso con cifras ni cancelación.
- Comprimir, validar y escribir corrían en el proceso principal y podían congelar la ventana.
- El texto preparado para el chat se borraba al montarse el panel (afectaba también a «preguntar» desde Inicio).

## Exportar

1. «Exportar proyecto»: eliges proyecto (por defecto, completo). Los otros tipos quedan en «Opciones».
2. «Revisar contenido»: cuatro categorías calculadas del paquete real, cada una como Incluida, Parcial o No incluida:

| Categoría | Contenido | Para qué sirve |
| --- | --- | --- |
| Archivos del proyecto | originales permitidos | reconstruirlos |
| Conocimiento del proyecto | tecnologías, dependencias, análisis | entender el proyecto |
| Memoria y decisiones | hechos, decisiones, observaciones, resúmenes, Cerebro | no empezar de cero |
| Información operativa | historial, planes, propuestas | referencia y revisión; no se re-ejecuta nada |

3. Las exclusiones se agrupan por motivo, con su consecuencia.
4. «Exportar proyecto» guarda el archivo y muestra ruta, tamaño, fecha, contenido y «Abrir ubicación».

Los proyectos completos se guardan como `.nexu` (cifrados, `.nxkx`; solo conocimiento, `.zip`). Se siguen abriendo `.zip` y `.nxkx` anteriores.

## Importar y reconstruir

1. «Importar proyecto» o soltar el archivo. La validación completa es automática.
2. Se explica qué se recupera y se **propone el destino**: la carpeta de la reconstrucción anterior de ese proyecto o `Documentos\Proyectos Nexu\<nombre>` (con sufijo si está ocupada). Se puede cambiar.
3. **«Reconstruir proyecto»** hace todo: revalida, escribe en preparación, verifica, coloca, registra en solo lectura, explora, analiza e incorpora el conocimiento.
4. Informe: completada, con advertencias o incompleta; qué falta; «Abrir en el asistente» (conversación nueva con el proyecto en lectura y la pregunta escrita sin enviar) y «Abrir carpeta».

Las únicas decisiones que se piden:

- **Archivos distintos**: se conservan salvo que se marquen.
- **«Confío en el origen»** (desmarcada): confirma lo que allí estaba confirmado. Un paquete no demuestra quién lo creó, y lo confirmado entra en el contexto del asistente.

Los conflictos de conocimiento no se sobrescriben: quedan para revisar.

## Rendimiento y cancelación

Leer archivos, comprimir, validar y escribir corren en un hilo aparte (`portability-worker.js`), con avance real y «Cancelar». Cancelar al reconstruir deshace lo escrito. Siguen en el proceso principal: cifrado, guardado del archivo, comparación con el destino y base de datos.

## Seguridad

Sin cambios respecto al Hito 16 (validación previa, rutas, huellas, preparación, reversión, copias, registro). Añadido:

- Arrastrar y soltar es el único caso en que la ruta llega de la ventana: el proceso principal solo acepta `.nexu`, `.zip` o `.nxkx` que sean un paquete válido. Escribir sigue exigiendo un destino calculado o elegido por el proceso principal.
- Antes de reconstruir se comprueba el espacio libre, cuando la unidad lo permite.

## Archivos

Nuevos: `portability/heavy.ts`, `portability/worker-entry.ts`, `assistant/KxSummary.tsx`.

Modificados: `portability/{bundle,container,files,restore,service,ipc}.ts`, `electron.vite.config.ts`, `preload/index.ts`, `shared/types.ts`, `assistant/{PortabilityDialog,KxProject,AssistantView,ConversationPane}.tsx`, `composer.css`, `tools/test-portable-project.js`, `tests/e2e/{portable-project,personal-portability}.spec.ts` (selectores de la nueva interfaz).

Base de datos: tabla nueva `pai_kx_restores`, con `IF NOT EXISTS`.

## Limitaciones y riesgos

- No hay «abrir proyecto» como editor: se abre la carpeta o una conversación sobre él.
- El asistente usa una nota confirmada solo cuando la pregunta se relaciona con ella (recuperación existente, sin cambios).
- El paquete entero se mantiene en memoria y se copia entre hilos: con el máximo (400 MB) puede necesitar más de 1 GB.
- Cancelar solo actúa entre archivos; no interrumpe un archivo en curso ni la parte de base de datos.
- Cerrar el diálogo no cancela una reconstrucción en marcha: termina en segundo plano.
- Repetir en otra carpeta crea un segundo proyecto (se avisa antes); su conocimiento sigue asociado al primero.
- Continúan los límites del Hito 16 (tamaño, detección de secretos por patrones, sin reconstrucción asistida ni historial de Git).

## Pruebas (2027-01-02)

| Comprobación | Resultado |
| --- | --- |
| `npm run typecheck` | correcto |
| `node tools/test-portable-project.js` | 19/19 |
| `node tools/test-personal-portability.js` (v1) | 40/40 |
| `node tools/run-tests.js` | 43/44 archivos. Falla solo `test-personal-context.js` 15, que compara con HEAD y falla mientras haya cambios sin confirmar |
| Suite E2E completa, copia aislada | 37 pasan, 1 omitida, 0 fallan |

El recorrido E2E exporta, reconstruye en una instalación limpia con un solo botón, repite sin duplicar, abre el proyecto en el asistente y comprueba (proveedor simulado) que la nota confirmada llega en el contexto.

## No verificado

- Proyectos cercanos a los límites: lo mayor probado son 8 MB; no se midió la fluidez con cientos de MB.
- Arrastrar y soltar con el ratón (se probó el canal que usa, no el gesto).
- Cancelar desde la interfaz (la reversión por cancelación se probó a nivel de servicio).
- Dos equipos físicos, el ejecutable empaquetado y el proyecto real.
- Claude real respondiendo sobre el proyecto importado.
