# Personal AI — Hito 5: coherencia de la experiencia e integración

Fecha: 2026-12-31. Veredicto: **aprobado con observaciones** (§9). Proveedores **simulados**: ningún CLI real se probó.

## 1. Estado inicial

Observaciones del Hito 4 (§16.5): «Planificar cambio» habilitado sin proyecto analizado; chat estrecho y títulos partidos letra a letra con el panel abierto; texto «Lectura y escritura (reservado: hoy solo se lee)».

**Hallazgo adicional de esta auditoría:** desde la interfaz **no se podía aprobar ningún plan**. «Nueva conversación» asignaba siempre las carpetas en solo lectura, no había forma de cambiarlo y aprobar exige escritura. La validación del Hito 4 no lo detectó porque creó esa conversación por IPC. Se corrigió con un permiso explícito y opcional, **aprobado por el usuario** antes de implementarlo.

## 2. Auditoría y causas

| Problema | Causa raíz |
|---|---|
| Botón habilitado | El renderer solo miraba «hay alguna carpeta»; `plan-create` solo exigía registro, no un análisis utilizable. |
| Sin aprobación posible | `NewConversationDialog` fijaba `read`; nada llamaba a `conv-update`. |
| Chat estrecho | Columna de conversaciones (hasta 320 px) y panel (hasta 270 px) no cedían; caja y dos botones en una sola fila; media queries por ancho de ventana, no del contenedor. |
| Título letra a letra | En la cabecera de la tarjeta, el título (`flex:1; min-width:0; overflow-wrap:anywhere`) absorbía todo el recorte que no cedía la insignia. |
| Textos | `ACCESS_LABEL`, ayudas de autonomía y diálogos escritos antes del Hito 4. |
| Datos desfasados en pantalla | El permiso efectivo solo se releía al cambiar de conversación o el número de carpetas. |

## 3. Cambios

**Main**
- `projects/repos.ts`: `analysisUsable` (única regla de «análisis utilizable») y `readiness(projectId)`, de solo consulta (no bloquea ni purga).
- `context/project/service.ts`: el resumen usa la misma `analysisUsable`.
- `plans/service.ts`: `availability(convId)`; `create` y `revise` lo revalidan antes de llamar al proveedor; el proyecto activo elegido manda; texto de «no se puede aprobar».
- `ipc.ts` y `shared/types.ts`: canal nuevo `personal:plan-availability` y sus tipos.

**Renderer** (`components/assistant/`)
- `ConversationPane`: botón según `plan-availability`, motivo visible, «Abrir carpetas autorizadas», «Reintentar»; casilla «Permitir aplicar planes»; sección «Qué puede hacer aquí».
- `NewConversationDialog`: la misma casilla, desactivada por defecto; textos de autonomía.
- `AssistantView`, `ProjectContextPanel`, `PlanPanel`: se refrescan permisos y disponibilidad (diálogo de carpetas, foco, proyecto activo, exploración en curso) sin vaciar las tarjetas ni perder el diff revisado.
- `ProjectsDialog`: etiqueta «Lectura y cambios supervisados» y explicación.
- `styles/features/asistente.css`: consultas de contenedor.

**Pruebas**: `tools/test-personal-plans.js` (H1–H7) y `tests/e2e/personal-planning-ux.spec.ts`.

## 4. Decisiones

- **La regla vive en main**; el renderer solo la pinta. Sin migraciones ni cambios de esquema.
- **«Analizado» = explorado** (`updated` o `stale` con fecha), igual que el resumen de proyecto. «Verificar catálogo» no es requisito. Con `stale` se permite planificar y se avisa.
- **Permiso de escritura**: solo se ofrece si la carpeta admite cambios a nivel global; desactivado por defecto; se guarda por conversación. El chat sigue en modo plan y `--restricted`. Aprobar y aplicar siguen siendo acciones separadas.
- El registro y la exploración reutilizan el diálogo existente; no hay flujo nuevo.

## 5. Comportamiento final

| Estado | Qué se ve / se puede |
|---|---|
| Personal AI desactivada | Pantalla de desactivado; `plan-create` rechazado. |
| Sin preparar / sin explorar / explorando / cancelado / con error | Botón deshabilitado con el motivo; acceso a carpetas; `plan-create` rechazado. |
| Listo (o desactualizado) | Botón habilitado (con aviso si está desactualizado). |
| Plan sin permiso de escritura | Se puede revisar, pedir cambios o rechazar; «Aprobar» deshabilitado con explicación. |
| Aprobado → ejecución → pendiente de aplicar → aplicado / error | Sin cambios respecto al Hito 4. |
| Acceso revocado | Botón deshabilitado; `plan-create` rechazado. |

Textos del panel: «Leer y comprender», «Planificar cambios» (disponible o no) y «Ejecutar con tu autorización» (permitido o no, copia aislada, sin commits ni staging).

## 6. Distribución

| Ventana (contenido) | Panel | Hilo | Caja | Título del plan |
|---|---|---|---|---|
| 1200×780 (defecto) | abierto | 467 | 431 | 235 |
| 1200×780 | cerrado | 708 | 454 | 475 |
| 900×560 (mínima) | abierto | 366 | 342 | 306 |
| 900×560 | cerrado | 586 | 333 | 353 |
| 1700×950 | abierto | 808 | 554 | 575 |
| 1700×950 | cerrado | 1098 | 844 | 865 |

Anchos en px, sin desbordamiento horizontal. Por debajo de 520 px de área principal el panel pasa debajo del hilo (no se alcanza con la ventana mínima actual: esa rama **no está probada**). Capturas en `test-results/h5/` (ignoradas por Git).

## 7. Pruebas ejecutadas

| Prueba | Tipo | Resultado |
|---|---|---|
| `npm run typecheck` | regresión | correcto |
| `tools/test-personal*.js` (28 suites) | regresión + nuevas | 28/28; planes 45/45 (7 nuevas) |
| `npx playwright test` (suite E2E completa) | regresión + nueva | 19 correctas, 1 omitida (empaquetado) |
| `npm run pack` | build | correcto, sin firma |
| `personal-knowledge-packaged` sobre el `.exe` | regresión | 1/1 |
| Flujo de planes del Hito 4 sobre el `.exe` (script temporal) | regresión | correcto |
| Revisión de capturas | manual | detectó botones descolocados e hilo bajo en ventana mínima; corregidos |

Ejecutable: `release/win-unpacked/Umbra Workspace.exe` (02:22:10, SHA-256 `2b17ff48…3102`); `app.asar` `a731f91c…25d5`, sus 268 archivos de `out/` idénticos a la compilación.

## 8. Limitaciones

- Claude, Copilot y Gemini **reales sin probar**.
- El flujo nuevo por interfaz se probó sobre `out/`, no sobre el `.exe` (el script del Hito 4 sobre el `.exe` crea la conversación con escritura por IPC).
- El chat del Asistente **no tiene selector de modelo ni adjuntos**: no había nada que verificar ni se añadió.
- La «autonomía» de la conversación es informativa: no activa ni bloquea la planificación.
- Las carpetas de una conversación no se pueden añadir ni quitar después de crearla.
- Un cambio de permisos hecho fuera de la pantalla se refleja al volver a ella o al enfocar la ventana; main valida siempre.

## 9. Riesgos y mejoras futuras (no implementadas)

- Añadir y quitar carpetas de una conversación existente.
- Decidir si la autonomía debe gobernar algo o desaparecer.
- Probar con los CLI reales.

**Veredicto: aprobado con observaciones**: las tres observaciones y el hueco de aprobación están resueltos y probados; quedan las limitaciones de §8.
