# Personal AI — Hito 6: continuidad y portabilidad del conocimiento (informe de cierre)

Fecha: 2026-12-31. **Veredicto: APROBADO CON OBSERVACIONES** (§19). Sin commits ni staging.

## 1. Auditoría inicial

Todo lo de Personal AI vive en `memoria.db` (tablas `pai_*`), no en `shutoki.db`.

| Fuente | Tablas | Se exporta | Cómo |
|---|---|---|---|
| Conocimiento confirmado y decisiones | `pai_pk_entries` | Sí | Vigentes y reemplazados |
| Propuestas pendientes | `pai_pk_proposals` | Opcional | Marcadas como pendientes |
| Historial de decisiones | `pai_pk_history` | Opcional | Proponer y rechazar nunca constan como confirmados |
| Resúmenes de arquitectura | `pai_pk_summaries` | Sí | Con su nivel de evidencia |
| Estructura, símbolos, dependencias, importaciones | `pai_pi_*` | Sí | Síntesis determinista de elementos válidos |
| Comandos de scripts | no se almacenan | Solo continuidad | Se releen los `package.json` verificando el hash |
| Planes | `pai_plans` | Opcional | Petición, estado y error (no constan como hechos) |
| Observaciones | `pai_observations` | Opcional | Solo las ligadas a la carpeta del proyecto |
| Hechos, episodios y conversaciones | `pai_facts`, `pai_episodes`, `pai_conv_*` | **No** | Personales o sin vínculo verificable con el proyecto |

No había utilidades de compresión en `src/main`; sí redacción de secretos, reglas de archivos sensibles, autorización de repositorios y OAuth PKCE con `safeStorage`.

## 2. Arquitectura verificada

`src/main/features/personal/portability/`: `collect.ts` (lectura y redacción), `bundle.ts` (documentos y validación), `container.ts` (ZIP y cifrado), `match.ts` (V1/V2), `service.ts` (operaciones y registro), `mail.ts` (Graph), `ipc.ts` (diálogos, sesión y canales). Interfaz: `PortabilityDialog.tsx` en el Asistente.

Comprobado contra el código:

- No hay un segundo motor de aprendizaje: se usan `createRepoRegistry().check`, `createPkStore`, `redact`, `isSensitivePath`, `readVerified` e `inTx`.
- Solo el módulo de portabilidad lee las tablas `pai_kx_*`; lo importado no llega al contexto del chat.
- El renderer no pasa rutas: guardar y abrir usan diálogos de main. Ningún modelo de IA interviene.
- Los paquetes nunca se extraen a disco.
- Importar, adoptar, proponer, asociar, comparar y revertir son transaccionales.

Esquema: sin migración de la cadena. Tablas `pai_kx_imports`, `pai_kx_items`, `pai_kx_log`, creadas de forma idempotente; la columna `source_updated_at` se añade si falta. La restauración de copias ya copia todas las tablas presentes (no probado con estas tablas).

## 3. Archivos revisados

Los ocho archivos del §2, `context/project/store.ts`, `personal/ipc.ts`, `AssistantView.tsx`, `shared/types.ts`, `asistente.css` y las pruebas del hito.

## 4. Defectos encontrados

Se escribieron pruebas para reproducirlos antes de corregir; la validación anterior no los había detectado.

| # | Gravedad | Defecto |
|---|---|---|
| D1 | Alta (integridad) | El historial exportaba propuestas sin confirmar **e incluso rechazadas** como «confirmado por el usuario», aun sin pedir las propuestas |
| D2 | Alta (seguridad) | Solo se tapaban la raíz del proyecto y la carpeta del usuario: otras rutas absolutas salían |
| D3 | Media (seguridad) | La vista previa seguía legible tras revocar el permiso y guardable tras añadir exclusiones |
| D4 | Alta (integridad) | Adoptar no era atómico: un fallo dejaba una propuesta huérfana que impedía reintentar |
| D5 | Media (integridad) | Revertir borraba propuestas que el usuario había confirmado por su cuenta |
| D6 | Media | Adoptar recortaba el texto a 600 caracteres; no se guardaba la fecha de actualización del origen |
| D7 | Media | Más de 2000 elementos producían un paquete que ninguna instalación podía importar |
| D8 | Baja | El inventario y los recuentos del manifiesto no se comprobaban |
| D9 | Media (V1/V2) | Un símbolo trasladado a otro archivo salía «Vigente»; citar `src/a.tsx` casaba con `src/a.ts` |
| D10 | Alta (rendimiento) | Comparar 6000 archivos y 20 000 símbolos bloqueaba el proceso principal 27 s |
| D11 | Baja | El modo «Conocimiento» incluía scripts, entradas y encabezados de continuidad |

Además: un proyecto asociado sin permiso aparecía como «Sin asociar».

## 5. Correcciones realizadas

- D1: el historial distingue «propuesta (sin confirmar)» y «propuesta rechazada», sin confianza, y se omiten si no se piden. Los planes tampoco constan como hechos.
- D2: se tapa cualquier ruta de unidad, de red o de `/home`, `/Users`, `/etc`, etc.; las URL se conservan.
- D3: cada vista previa revalida permiso y exclusiones.
- D4: una sola transacción (`createPkStore` admite participar en la del llamador).
- D5: solo se borran las propuestas pendientes y las que respaldan lo adoptado.
- D6: texto íntegro y columna `source_updated_at`.
- D7: vínculos filtrados, aviso de elementos omitidos y **autoverificación de cada paquete** antes de entregarlo.
- D8: se comprueban inventario y recuentos.
- D9 y D10: el clasificador trabaja por palabras del texto contra índices y sigue en qué archivo está cada símbolo; la misma prueba baja de 27 714 ms a 79 ms.
- D11: en «Conocimiento», `structure.json` lleva solo lo necesario para comparar.

## 6–9. Pruebas

### Comandos y resultados

| Comando | Resultado |
|---|---|
| `npm run typecheck` | correcto |
| `npm run build` | correcto |
| `node tools/test-personal-portability.js` | 39/39 |
| cada `tools/test-personal*.js` (29 archivos) | los 29 sin fallos |
| `npx playwright test` | 21 pasan, 1 omitida |
| `npm run pack` | correcto |
| `SHUTOKI_PACKAGED_EXE=<exe> npx playwright test personal-knowledge-packaged` | 1/1 |
| `SHUTOKI_E2E_EXE=<exe> npx playwright test personal-portability` | 2/2 |

`app.asar`: los 572 archivos de `out/` idénticos; 19 canales `personal:kx-*`. SHA-256 del ejecutable `c93fb0f74dcfec5d5323f025c09b3ec66713d0f978befd274aa3ed61e2573d64`; de `app.asar` `9a7a204b6b65a8ab1a26a302d82e8e086a3d9720f3168871822bb2eceb8414f3`.

`SHUTOKI_E2E_EXE` es nueva (`tests/e2e/app.ts`): lanza las pruebas contra un ejecutable.

### Pruebas omitidas o no hechas

- La única omitida en la pasada E2E es la empaquetada, ejecutada aparte.
- No se generó el instalador NSIS (`npm run dist`).
- `npm run test:app` y los vídeos de guía no forman parte de esta validación.

### Cómo se verificó cada cosa

- **Automáticamente:** todo lo de las tablas anteriores.
- **Manualmente:** solo inspección visual de capturas del diálogo (exportar, comparar, conflicto, ventana 900×560).
- **Con mocks o sustitutos:** Microsoft (token, perfil y envío), el navegador en el inicio OAuth, y los diálogos nativos de guardar, abrir y confirmar. `safeStorage` es el real.
- **No verificado:** ver §17.

## 10. Exportación

Verificado: las dos modalidades; decisiones, hechos, propuestas, relaciones, historial, procedencia, confianza e identificadores estables; exclusión de secretos, `.env`, rutas y datos personales; proyecto sin analizar (con avisos); cancelación; error de escritura; escritura atómica; la vista previa son los bytes que se guardan (cifrado aparte). Observaciones y resúmenes se exportan por el mismo camino, sin una prueba con datos reales de cada uno.

Formato `nexu.knowledge` v1: `manifest.json` (formato, versiones, `exportId`, fecha, modo, generador, identidad lógica, huella, procedencia, cifrado, inventario, recuentos), `project/`, `knowledge/`, `history/`, `operations/` (solo continuidad) e `integrity/` (`checksums.json` SHA-256 de todo lo demás y `export-report.md`). Procedencias: `verified-code`, `user-confirmed`, `derived`, `inferred`, `unknown`, `outdated`.

Contenedor y límites probados: 40 MB por paquete, 200 entradas, 16 MB por entrada, 64 MB en total, bomba de compresión, truncado, rutas absolutas y `..`, duplicados, método y cifrado ZIP no admitidos, cabeceras inválidas, sumas, archivos de más o de menos.

Cifrado probado: AES-256-GCM con scrypt (N=2¹⁵, r=8, p=1), sal e IV aleatorios, cabecera autenticada, parámetros acotados, mínimo 10 caracteres, contraseña errónea, datos y cabecera alterados, ida y vuelta exacta. La contraseña no se guarda ni se registra; no se escriben temporales sin cifrar.

## 11. Importación

Verificado: selección → descifrado → validación → duplicado y candidatos → resumen → confirmar o cancelar → transacción → registro. Rechazo de paquetes corruptos, ajenos o de versión posterior sin guardar nada; fallo a mitad sin restos; `uid`, relaciones, fechas y procedencia conservados; cuarentena; conflictos (reemplazar o conservar ambos, sin perder el anterior); propuestas que siguen siendo propuestas; el historial no se aplica.

## 12. Reversión

Verificado: retira lo adoptado, restaura lo reemplazado, borra lo importado y sus propuestas, es atómica, conserva lo que el usuario confirmó por su cuenta y el conocimiento ajeno, y deja el historial y el registro.

Lo que se **propuso** desde un paquete y el usuario confirmó después permanece: fue una decisión suya.

## 13. Continuidad V1 → V2

| Señal | Resultado | Confianza |
|---|---|---|
| Misma ruta y hash | sin cambios | — |
| Misma ruta, otro hash | modificado | — |
| Otra ruta, mismo contenido | movido | 0,95 |
| Otra ruta, ≥ 50 % de símbolos comunes | movido | 0,85 × similitud |
| Varios candidatos | ambiguo, no se decide | — |
| Símbolo que desaparece y otro del mismo tipo aparece | posible renombrado | 0,7 o 0,45 |

Estados (probados todos): **Vigente**, **Modificado** (incluye movido y símbolo trasladado), **Obsoleto**, **No encontrado**, **Contradictorio**, **Pendiente de revisión**, con evidencias. Con fotos parciales la confianza se multiplica por 0,6; con referencias mezcladas baja. Comparar no cambia el conocimiento.

Es una comparación **estática**: no entiende semántica. No reconoce como referencia los nombres de una sola palabra en minúsculas (`login`) salvo entre comillas invertidas o seguidos de `(`. Si la información original no estaba en el origen, no se puede reconstruir.

## 14. Seguridad

Probado: redacción de secretos y rutas, archivos sensibles, paquetes hostiles, importaciones repetidas, revocación, proyectos no autorizados, argumentos IPC manipulados, memoria personal desactivada, fallos en transacciones y ausencia de contraseñas y contenido en el registro. El registro guarda operación, fecha, proyecto, resultado y destino (nombre de archivo o dirección de correo).

No quedan defectos críticos conocidos.

## 15. Correo opcional

Solo **Microsoft Graph**, con el identificador de aplicación de Outlook; permisos `offline_access Mail.Send User.Read`; PKCE; refresh token cifrado; destinatario único y manual; adjunto ≤ 3 MB; confirmación en diálogo nativo de main; nunca se envía al exportar.

Verificado **solo con mocks**: inicio PKCE, recuperación de sesión sin llamar al proveedor, desconexión (borra las credenciales locales; **no revoca el consentimiento en Microsoft**), error y éxito, cancelación, límite y registro. Sin cuenta configurada, exportar e importar funcionan y no hay llamadas al proveedor. **La integración real con Microsoft no está validada.** Gmail no está implementado.

Interfaz probada: pestañas, selección, revisión, cifrado, guardado, correo, importación, conflictos, comparación, historial, cancelación, paquete no válido, sin permisos y sin correo. Sin prueba específica: los textos de carga y el aviso de versión incompatible en pantalla (sí en el servicio).

## 16. Typecheck, build y empaquetado

Correctos. `release/win-unpacked` queda regenerado con este hito (y con el resto de cambios sin commit del árbol de trabajo).

## 17. Limitaciones reales

- Sin verificar: envío y consentimiento con una cuenta real; diálogos nativos reales; instalador; restauración de una copia con tablas `pai_kx_*`; dos ventanas operando a la vez.
- La detección de secretos es **por patrones** y no es infalible; las rutas Unix fuera de los prefijos conocidos no se tapan. Hay que revisar antes de exportar.
- Sin firma digital: las sumas detectan daños, no autoría.
- «Convenciones», «integraciones» y «flujos» se eligen por palabras clave del texto confirmado; la lógica de negocio solo está si el usuario la confirmó.
- Quitar una carpeta deja sus importaciones sin asociar.
- No se incluye código fuente; no hay Gmail, varios destinatarios, adjuntos mayores ni ayuda de IA.

## 18. Riesgos residuales

- Un paquete sin cifrar expone nombres de archivos, símbolos y decisiones.
- Quien adopte conocimiento de un paquete ajeno lo lleva a su contexto de chat: conviene leerlo.
- `out/preview/` (304 archivos, 29 MB, del 9 y 27 de diciembre, ajenos al hito) se empaqueta en `app.asar` por el patrón `out/**/*`. No se borró.
- Durante el desarrollo, `npm run dev:live` estuvo abierto con los datos reales y código intermedio; si se abrió el diálogo, `memoria.db` puede tener ya las tablas `pai_kx_*`. No se ha abierto la base para comprobarlo.

## 19. Veredicto

**Aprobado con observaciones.** Los criterios de cierre se cumplen con bases temporales. Observaciones: Microsoft Graph y los diálogos nativos solo se probaron con sustitutos, y las limitaciones del §17.

## Archivos del hito

Nuevos: `src/main/features/personal/portability/{container,collect,bundle,match,service,mail,ipc}.ts`, `PortabilityDialog.tsx`, `tools/test-personal-portability.js`, `tests/e2e/personal-portability.spec.ts`, este documento.

Modificados: `src/shared/types.ts`, `src/main/features/personal/ipc.ts`, `context/project/store.ts`, `AssistantView.tsx`, `asistente.css`, `tests/e2e/app.ts`, `tests/e2e/personal-knowledge.spec.ts`.

Bases reales: ninguna prueba las abrió. Tamaño y fecha de `memoria.db` (03:16:51) y `shutoki.db` (03:16:48), sin cambios entre el inicio y el final de este cierre.
