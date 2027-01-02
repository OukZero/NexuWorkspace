# Hito 13 — Auditoría del actualizador

**[C]** comprobado · **[M]** medido · **[I]** inferido · **[P]** pendiente. No se cambió nada.

## 1. Flujo actual **[C]**

1. Push a `main` → `.github/workflows/release.yml`: `npm ci`, versión = `1.0.<nº de ejecución>`, tag, compila, publica `exe`, `blockmap` y `latest.yml`.
2. En la app instalada, `initUpdater()` comprueba a los 30 s y cada 4 h.
3. Origen: con acceso activado, la Edge Function `updates` con el token de sesión (proveedor `generic`, descarga completa); sin él, GitHub (con token opcional de Ajustes).
4. Descarga automática salvo que esté desactivada. Integridad: SHA-512 de `latest.yml`.
5. Instalar: para el timer, guarda, mata procesos hijo, pantalla «Actualizando…» 2,2 s, NSIS silencioso y reapertura. También se instala al cerrar (`autoInstallOnAppQuit`).
6. En desarrollo o con datos aislados no hace nada.

## 2. Estado a 02-01-2027

- Última publicación: **v1.0.52**, del commit de unión `f4bbd70` (PR #105). **[C]**
- El repositorio sigue **público**. **[C]**
- Copia instalada en este equipo: **1.0.51**, generada localmente. Comparte número con la 1.0.51 publicada, que contiene código anterior. **[C]** No repetir números de versión en compilaciones locales.
- Que la 1.0.52 descargue a través de la Edge Function **no está comprobado**: requiere sesión real y el secreto `GITHUB_TOKEN`. **[P]**

## 3. Tamaño **[M]**

| Artefacto | Tamaño |
|---|---|
| Instalador 0.2.1 (local, antiguo) | 197 MB |
| 1.0.50 y 1.0.51 publicados | 204 MB |
| 1.0.52 publicado | 311 MB |
| 1.0.51 compilado localmente | 322 MB |
| `app.asar` / desempaquetado | 482 MB / 394 MB |

Mayores: `onnxruntime-node` 287 MB, `onnxruntime-web` 138 MB, `mermaid` 117 MB, `ffmpeg-static` 79 MB, `out/preview` 28 MB (restos locales), `exceljs` 21 MB.

Causa: electron-builder mete todas las `dependencies`, aunque Vite ya haya empaquetado las del renderer dentro de `out/renderer`; y `files: out/**/*` recoge carpetas sueltas. **[C]**

## 4. Riesgos

| # | Riesgo | Severidad | Base |
|---|---|---|---|
| U1 | Cada push a `main` publica sin comprobar tipos ni pruebas | Alta | [C] |
| U2 | Con la función, se descarga entero (311 MB) en cada versión, y hay versiones por cada unión | Alta | [C] |
| U3 | Instalador sin firma de código: SmartScreen, y la integridad depende solo de quien publica en GitHub | Alta | [M] `NotSigned` |
| U4 | Sin vuelta atrás: no hay versión anterior instalable desde la app; las migraciones de `memoria.db` solo avanzan | Alta | [C] |
| U5 | No se hace copia de los datos antes de instalar (solo la diaria) | Media | [C] |
| U6 | Si la función falla o caduca el token de GitHub, nadie se actualiza y no hay vía alternativa con el repo privado | Alta | [I] |
| U7 | Los mensajes de error 401/403 hablan del token de Ajustes aunque el origen sea la función | Baja | [C] |
| U8 | Quien no inicia sesión no recibe actualizaciones, tampoco una que arregle el acceso | Media | [C] |
| U9 | Un estado `ready` impide buscar versiones posteriores hasta reiniciar | Baja | [C] |
| U10 | Se descarga e instala al cerrar sin avisar del tamaño | Baja | [C] |

No provoca lentitud de arranque: la primera comprobación es a los 30 s. **[C]** La descarga en segundo plano sí compite por red y disco. **[I]**

Accesos directos: la app reescribe el del menú Inicio en cada arranque; ejecutar en desarrollo lo redirige al código. El instalado y el de desarrollo comparten nombre (`Nexu.lnk`). **[C]**

## 5. Diseño recomendado

1. **Publicar por decisión, no por cada push:** disparar con tag `workspace-v*` o `social-v*`, con `typecheck` y pruebas como requisito.
2. **Dos canales independientes:** un `appId`, `latest-*.yml` y prefijo de tag por producto. La función recibe el producto en la ruta (`/updates/workspace/latest.yml`) y comprueba el acceso a ese producto.
3. **Reducir tamaño** (sin cambiar funciones): mover a `devDependencies` lo que Vite ya empaqueta; excluir `out/preview`; quitar `onnxruntime-web` si no se usa en el proceso principal **[P]**; dejar solo la plataforma x64 de onnxruntime.
4. **Descarga diferencial** a través de la función (peticiones con `Range`) **[P]**.
5. **Firma de código.**
6. **Copia de datos previa** a instalar y versión mínima de esquema: una versión antigua debe negarse a abrir datos más nuevos.
7. **Despliegue gradual** (`stagingPercentage`) y posibilidad de retirar una versión.
8. Vía de emergencia sin sesión para un instalador firmado.
