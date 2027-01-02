# Hito 13 — Rendimiento

Fecha: 02-01-2027 · commit `8b005e3` · Windows 11. **[M]** medido · **[C]** comprobado en el código · **[I]** inferido · **[P]** pendiente.

## 1. Método (reproducible)

- Copia del código en `test-results/h13`, con marcas de tiempo añadidas solo en la copia y el acceso desactivado.
- Datos **sintéticos** en una carpeta temporal (`SHUTOKI_DATA_DIR`): vacío, y «grande» (`shutoki.db` 5,5 MB: 300 tareas, 2.000 horas, 4.800 mensajes; `memoria.db` 141 MB: 36.000 fragmentos). Como referencia, los ficheros reales pesan 6 MB y 113 MB (solo se leyó su tamaño).
- 5 arranques por escenario con `playwright-core`; se da la **mediana de los arranques 2–5** y el primero aparte.
- No hay arranque «en frío» real (no se vació la caché del sistema). El primero de cada serie es lo más parecido.
- La instrumentación de Playwright añade algo de sobrecarga. Una sola máquina, pocas repeticiones: las diferencias de menos de ~150 ms no son significativas.

## 2. Arranque (ms desde que se lanza el proceso) [M]

| Escenario | Primera ventana (splash) | Interfaz lista | Ventana principal visible | Primer arranque (visible) | Cierre |
|---|---|---|---|---|---|
| Datos vacíos | 1.293 | 1.702 | **2.283** | 2.690 | 169 |
| Datos grandes | 1.145 | 1.495 | **2.151** | 4.315 | 146 |
| Grandes, sin espera mínima del splash | 1.150 | 1.504 | **1.507** | 3.498 | 149 |
| Empaquetada 1.0.51, pantalla de acceso, vacíos | 952 | 1.120 | **1.891** | 2.114 | 149 |

Tramos internos (datos vacíos, mediana):

| Tramo | ms |
|---|---|
| Lanzamiento → primera línea de la app (Electron + `require`) | ~1.030 |
| `ready` → splash | ~50 |
| `initDb` | 4–85 |
| IPC, webviews, menús, reuniones, acceso | < 10 |
| Crear la ventana | ~50 |
| `createWindows` → `dom-ready` | ~250 |
| `ready-to-show` → ventana visible | **~550–800** |

En el primer arranque con datos grandes, el observador de actividad tardó 1.730 ms (3 ms después). La base sintética no traía un índice que la app creó en ese momento, así que **no lo atribuyo** a datos reales. **[P]** repetir con una copia autorizada.

## 3. El «recuadro» inicial [C][M]

Es `src/main/splash.ts`: ventana de 360×300 sin marco, siempre encima, fuera de la barra de tareas, con el logo y una barra animada.

- Aparece cuando Electron está listo, **~1,0–1,2 s** después de lanzar: hasta entonces no se ve nada.
- Se cierra cuando la ventana principal está lista **y** lleva al menos **900 ms** dibujado (`MIN_VISIBLE_MS`).
- La ventana principal está oculta hasta entonces: **el splash retrasa la interfaz entre 550 y 800 ms**. Quitando la espera, visible baja de 2.151 a 1.507 ms. **[M]**
- Resguardos: 20 s (splash) y 15 s (ventana) por si la carga falla.
- Tras actualizar muestra «Actualizado a la versión X».
- No espera a la base de datos ni a la IA.

Otros recuadros posibles: el selector «¿Cómo quieres usar Nexu?» (solo sin perfil elegido o si se pide siempre) y, en desarrollo, la consola del lanzador de PowerShell (se abre minimizada).

## 4. Causas identificadas

### P1. Librerías pesadas cargadas al arrancar — la mayor **[M]**

Electron mínimo hasta `ready`, mediana de 7:

| Carga | `require` | Hasta `ready` |
|---|---|---|
| Nada | 0 | 110 ms |
| `exceljs` + `playwright-core` + `msedge-tts` | 546 ms | 646 ms |
| + `electron-updater` + `supabase-js` | 664 ms | 765 ms |

`out/main/index.js` los requiere en su cabecera. Excel, automatización de navegador y voz solo se usan a demanda. Cargarlos con `import()` ahorraría **hasta ~0,5 s**. **[I]** hasta medirlo en la app.

### P2. Espera mínima del splash **[M]** — ~0,6–0,8 s (ver §3).

### P3. Ventana flotante creada al inicio **[C]**
`createWindows()` llama a `createMini()` aunque no se vaya a minimizar: un renderer más, de ~100 MB.

### P4. Reinicio en desarrollo **[M]**
El acceso directo de desarrollo ejecuta `launch.ps1`: ~440 ms de PowerShell y comprobación de cambios, más **1,9–2,1 s de compilación** si el código cambió, más el arranque. Total ~5 s. No afecta a la app instalada.

### P5. Reinicio desde la app **[C]**
`app:restart` espera 200 ms, cierra y la instancia nueva espera el bloqueo con `Atomics.wait` en pasos de 200 ms (hasta 10 s, bloqueando el proceso). Duración real no medida. **[P]**

## 5. Uso normal

Respuesta al cambiar de sección (clic → dos fotogramas), datos grandes: 13–135 ms. **[M]** En una serie anterior «Social» e «Inicio» tardaron 1,3–1,7 s; no se repitió: lo anoto sin darlo por defecto.

Persistencia, con datos grandes **[M]**:

| Operación | ms | Cuándo |
|---|---|---|
| Leer `shutoki.db` | 19 | arranque |
| Serializar todo | 3 | cada guardado |
| Clonar el estado | 8 por ventana | cada difusión |
| `VACUUM INTO shutoki.db` | 34 | primer guardado del día |
| `VACUUM INTO memoria.db` | **493** | copia diaria, ~3 min tras arrancar, **en el hilo principal** |

Con este volumen el guardado completo **no** es un cuello de botella (medido en Node, sin el envío por IPC ni el repintado). Crece con el historial: conviene vigilarlo, sobre todo porque durante una respuesta de IA se difunde el estado entero varias veces (`push()` en `chat.ts`). **[C]** El repintado que provoca no se midió. **[P]**

La congelación de ~0,5 s una vez al día sí es real.

## 6. Recursos [M]

| | Procesos | RAM (suma de *working set*) | CPU en reposo |
|---|---|---|---|
| Desarrollo, datos grandes | 6 | 796–903 MB | 0,3–7 % |
| Empaquetada, pantalla de acceso | 5 | 764 MB | 8 % |

La suma de *working set* cuenta memoria compartida más de una vez. La CPU en reposo varía mucho entre series; en la pantalla de acceso hay animaciones continuas.

## 7. Carga, servicios y conexiones

| Qué | Carga código | Inicializa | Conecta / trabaja |
|---|---|---|---|
| Vistas (diagramas, git, social…) | bajo demanda (25 `lazy`) | al abrir | — |
| Índice principal de la interfaz | 2,6 MB de JS + 0,9 MB de CSS al inicio | — | — |
| Features del proceso principal | todas al arrancar | registro de IPC | — |
| Social | interfaz bajo demanda | al visitarla | solo al entrar en la plaza |
| Telegram | arranque | con sesión | sondeo si está configurado |
| Memoria / asistente | arranque | 1,5 s después | recuperación de análisis |
| Modelo de *embeddings* | — | primera búsqueda o indexado | no medido **[P]** |
| Vigía de noticias | arranque | 90 s, cada 30 min | internet si está activo |
| Sondeos (timer, CI, calendario) | — | cada 30 s | según configuración |

## 8. Procesos que pueden quedar vivos

`quit.ts` importa `killPersonalRuns` (motor del asistente, planes y *worker* de análisis) pero **`cleanup()` no la llama**. **[C]** Al cerrar o actualizar, un `claude` lanzado por el asistente podría seguir en marcha. **[I]** No lo reproduje. **Corregir pronto**: es una línea, pero este hito no cambia código.

Con «cerrar a la bandeja» activado la app sigue viva a propósito.

## 9. Optimizaciones, por rendimiento/esfuerzo

1. Splash sin espera mínima (o mostrar la ventana y desvanecer el splash encima). ~0,6 s.
2. `import()` para `exceljs`, `playwright-core`, `msedge-tts`. hasta ~0,5 s.
3. Llamar a `killPersonalRuns()` al salir.
4. Crear la ventana flotante al minimizar. ~100 MB.
5. Copia de `memoria.db` en un *worker*.
6. Difundir cambios en lugar del estado completo.
7. Reducir el índice de la interfaz y el CSS.
8. No animar la plaza cuando está oculta.

## 10. No medido

Arranque en frío real, datos reales, sesión iniciada contra Supabase, tiempo de IA (requiere consumir cuenta), Social con usuarios, memoria tras horas de uso, fugas de *listeners*, equipos más lentos.
