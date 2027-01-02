# Hito 14 — Tamaño y distribución

## 1. Medidas

| | Publicado 1.0.52 | Local 1.0.51 | Ahora (local) |
|---|---|---|---|
| Instalador | 311 MB | 337 MB | **201 MB** |
| `app.asar` | — | 511 MB | **111 MB** |
| `app.asar.unpacked` | — | 394 MB | **170 MB** |

Compilación local en esta máquina; la de GitHub puede variar algo.

## 2. Qué sobraba

- `onnxruntime-web` (~140 MB): la variante de Node de `transformers` no lo importa.
- Binarios de ONNX para macOS, Linux y Windows ARM (~230 MB sin comprimir).
- Bibliotecas de la interfaz (mermaid, bpmn, CodeMirror, React…): ya van compiladas en `out/renderer`.
- `out/preview`: capturas sueltas de desarrollo.

## 3. Cómo se mantiene

`tools/package-deps.js` calcula las exclusiones a partir de lo que el proceso principal importa. Si cambian las dependencias: `node tools/package-deps.js --write`. `test-package-deps.js` falla si la lista queda desfasada.

Límite: un `require` construido con una variable no se detecta. `tools/check-packaged-deps.js` carga todo desde dentro del paquete.

## 4. Comprobado sobre el paquete

- Carga de las 11 dependencias desde `app.asar`; ffmpeg presente, Excel y terminal funcionando.
- Worker de análisis dentro de asar.
- Extremo a extremo (copia de prueba con el acceso apagado): 7 + 1 correctas.
- **No probado:** inferencia de *embeddings* (requiere el modelo descargado), dictado con whisper, grabación de vídeo e instalación/actualización completa.

## 5. Actualizaciones

Siguen siendo **descargas completas**. La app desactiva la diferencial (`disableDifferentialDownload`) porque la Edge Function solo entrega archivos de la última versión y el actualizador necesita además el `.blockmap` anterior. Para activarla habría que:

1. servir en la función el blockmap de versiones anteriores;
2. usar `useMultipleRangeRequest: false` y quitar la desactivación;
3. probarlo de extremo a extremo con una sesión real.

No se cambió: no puedo desplegar ni probar la función, y un fallo dejaría a los equipos sin actualizar. La integridad sigue verificándose con el sha512 de `latest.yml`.

Quedan como candidatos: `ffmpeg-static` (~80 MB sin comprimir) descargable a demanda.
