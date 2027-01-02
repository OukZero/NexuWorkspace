# Hito 14 — Rendimiento

## 1. Método

- Windows 11, una sola máquina, 02-01-2027. «Antes» = código de `8b005e3`; «después» = árbol de trabajo. Ambos medidos en la misma sesión.
- Datos sintéticos en carpeta temporal: vacío y «grande» (`shutoki.db` 5,5 MB, `memoria.db` 141 MB).
- 7 arranques por serie (`playwright-core`). Se da la **mediana de los arranques 2–7** y su rango; el primero, aparte.
- No hay arranque en frío real (no se vació la caché del sistema).
- En desarrollo se usó una copia con el acceso desactivado; empaquetado, la pantalla de acceso.

## 2. Ventana principal visible (ms)

| Escenario | Antes | Después | 1.er arranque antes → después |
|---|---|---|---|
| Desarrollo, vacío | 1.910 [1.852–1.930] | **678** [652–697] | 2.289 → 1.725 |
| Desarrollo, grande | 1.990 [1.959–1.999] | **723** [715–811] | 3.258 → 2.642 |
| Empaquetada, acceso | 1.884 [1.812–1.893] | **627** [621–639] | 1.908 → 702 |

| Otros (mediana) | Antes | Después |
|---|---|---|
| Primera ventana, empaquetada | 927 | 433 |
| Cierre, empaquetada | 146 | 106 |
| Procesos / RAM en reposo, empaquetada | 5 / 721 MB | 4 / 512 MB |
| Procesos / RAM, desarrollo grande | 6 / 1.017 MB | 5 / 673 MB |
| CPU en reposo | 4–8 % | 4–8 % (sin cambio) |

La «antes» empaquetada es la compilación local 1.0.51. La RAM es la suma de *working set* (cuenta memoria compartida más de una vez).

Navegación entre secciones: sin cambios apreciables (11–107 ms).

## 3. Qué se cambió

| Cambio | Efecto |
|---|---|
| El splash solo espera cuando anuncia una actualización | quita ~0,6 s de espera fija |
| `exceljs`, `playwright-core`, `msedge-tts`, `electron-updater`, `supabase-js` se cargan al usarse | primera ventana ~0,5 s antes |
| La ventana flotante se crea la primera vez que hace falta | un proceso menos |
| Copia diaria de la memoria en un hilo aparte | ver §4 |

La ganancia total es conjunta; no se midió cada cambio por separado (salvo el splash y las librerías, en el Hito 13).

Social no carga su SDK ni abre conexiones si no se usa.

## 4. Copia de seguridad

Con 123 MB, la mayor pausa del hilo principal es de **17 ms** (antes, ~500 ms solo el `VACUUM`, más la verificación). Misma política: una al día, 7 copias, solo se publica tras `integrity_check`. Nunca dos a la vez. La de `shutoki.db` (34 ms) no se tocó.

Restaurar justo durante la copia (dura menos de 1 s, 3 min tras arrancar) podría fallar y habría que repetirlo. No probado.

## 5. No cambiado ni medido

- Con sesión guardada, la ventana sigue esperando la validación en red: crearla antes mostraría una pantalla vacía. Su duración real **no se midió**.
- La primera minimización ahora crea la ventana flotante en ese momento (no medido).
- Reinicio desde la app, primer arranque tras actualizar, datos reales y equipos más lentos: no medidos.
- El guardado completo del estado no se tocó.
