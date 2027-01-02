# Hito 13 — Auditoría integral

Fecha: 02-01-2027 · commit auditado `8b005e3` (publicado como v1.0.52).
Sin cambios de código, sin tocar las bases reales, sin operaciones de Git.

Documentos: [Rendimiento](NEXU-HITO-13-PERFORMANCE.md) · [Actualizador](NEXU-HITO-13-UPDATER.md) · [Social](NEXU-HITO-13-SOCIAL.md) · [Arquitectura](NEXU-HITO-13-ARCHITECTURE.md) · [Roadmap](NEXU-HITO-13-ROADMAP.md)

## 1. Resumen ejecutivo

Nexu funciona como **una sola aplicación** organizada por carpetas, con un estado central y un contrato IPC único. Se puede evolucionar a monorepo sin reescribir, pero antes hay que invertir dependencias: mover carpetas no separaría nada.

Lo más urgente no es la arquitectura:

1. **Social está abierta**: registro público y datos visibles para cualquier cuenta.
2. **Publicación sin red de seguridad**: cada unión a `main` genera una versión que se instala sola, sin pruebas previas ni firma.
3. **El asistente puede dejar procesos vivos** al cerrar.
4. **El arranque pierde ~1 s** de forma evitable.

## 2. Hallazgos

| # | Hallazgo | Severidad | Evidencia |
|---|---|---|---|
| H1 | Registro abierto y políticas `using (true)` en Social | Crítica | `supabase/schema.sql`; `disable_signup:false` |
| H2 | `killPersonalRuns()` importada y nunca llamada | Alta | `src/main/quit.ts` |
| H3 | Publicación automática sin `typecheck` ni pruebas, sin firma y sin vuelta atrás | Alta | `release.yml`; instalador `NotSigned` |
| H4 | Instalador de 311 MB (antes 204), descarga completa en cada versión | Alta | publicaciones de GitHub; análisis de `app.asar` |
| H5 | El splash retrasa la ventana 550–800 ms | Media | medición con y sin espera |
| H6 | Librerías pesadas cargadas al arrancar (~0,5 s) | Media | experimento con Electron mínimo |
| H7 | Ventana flotante creada siempre (~100 MB) | Media | `windows.ts` |
| H8 | Copia diaria de `memoria.db` bloquea ~0,5 s | Media | 493 ms medidos |
| H9 | El acceso a la app es solo del lado cliente; Social no consulta `app_access` | Media | `auth.ts`, `schema.sql` |
| H10 | Dos sesiones distintas y URL/clave de Supabase duplicadas | Baja | `social/ipc.ts`, `auth.config.json` |
| H11 | `npm run dev` y la app instalada comparten el acceso directo `Nexu.lnk` | Baja | `index.ts` |

## 3. Arquitectura existente

- Electron con tres capas; 372 canales IPC en `types.ts`; 18 features en el proceso principal (`personal`, la mayor, con 15.269 líneas).
- Ciclos entre features (`ai↔dev`, `ai↔personal`, `memory↔personal`, `tasks↔time`, `tasks↔dev`).
- Almacenamiento: `shutoki.db` (estado JSON por filas) y `memoria.db` (memoria y `pai_*`); Supabase para Social y acceso.
- Detalle y mapa de dependencias en el documento de arquitectura.

## 4. Compatibilidad con los hitos 1–12

El diseño propuesto **no mueve** Personal AI, Cerebro, Context Engine, memoria, Project Intelligence, planes ni ejecución aislada; no cambia los `id` de tareas y no sincroniza nada que hoy sea local. No se han vuelto a ejecutar sus pruebas en este hito (no se cambió código); siguen vigentes las observaciones del informe del Hito 12, incluido el fallo previo de `test-personal-context.js`.

## 5. Qué se comprobó y qué no

**Medido:** arranque en cuatro escenarios, coste de `require`, persistencia y copias, memoria y CPU, navegación, tamaños, compilación.
**Comprobado en código o en servicios públicos:** actualizador, splash, cierre, dependencias, esquema de Social, registro abierto, publicaciones de GitHub.
**No comprobado:** Social con usuarios reales; políticas realmente desplegadas en Supabase; descarga de la actualización por la Edge Function; instalación de una actualización de principio a fin; datos reales; arranque en frío; tiempos de IA; uso prolongado.

## 6. Riesgos y limitaciones

- Mediciones en una sola máquina, con datos sintéticos y 5 repeticiones.
- La severidad de H2 es inferida: no se reprodujo un proceso huérfano.
- El estado de Supabase en producción puede diferir de los SQL del repositorio.

## 7. Estado del árbol de trabajo

Nuevos: los seis documentos `docs/NEXU-HITO-13-*.md`. La copia de medición `test-results/h13` y las carpetas temporales se borran al terminar. Los datos sintéticos vivieron solo en carpetas temporales.

## 8. Decisiones pendientes

Ver §11 de la arquitectura. Las dos que bloquean el siguiente hito: **si se cierra el registro público** y **si publicar pasa a hacerse con tag**.

## 9. Próximo hito recomendado

**Hito 14 — rendimiento, seguridad de Social y publicación controlada** (criterios en el roadmap). La migración a monorepo queda para el Hito 17.
