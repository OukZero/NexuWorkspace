# Hito 3 — Experiencia visual, consolidación y optimización

Alcance: Personal AI / Project Intelligence. Todo el trabajo está sin confirmar en git (sin commits ni staging).

## 1. Auditoría inicial

| Área | Hallazgo | Tratamiento |
|---|---|---|
| ProjectsDialog | Mostraba «Actualizado» con `repo.state==='updated'` aunque la última verificación fuera incompleta o con error. Sin fecha del último análisis (solo la de registro). | `piStatus.ts`: estado derivado de repo + verificación; «Al día» solo con verificación completa, catálogo completo y sin cambios/ausentes. |
| ProjectsDialog | N+1 secuencial de `pi-analyze-status` (una llamada tras otra) en cada refresco, cada segundo mientras hay análisis/exploración. | Llamadas en paralelo (una ronda en vez de N). |
| KnowledgeDialog | Solo Archivos/Símbolos. Sin resumen, tecnologías, grafo visual ni conocimiento confirmado. | Pestañas Resumen (por defecto), Archivos, Símbolos, Grafo, Aprendido. |
| KnowledgeDialog | El grafo era una lista de texto. | `GraphView.tsx` (SVG propio, sin dependencias) + lista accesible. |
| ProjectContextPanel | Códigos de razón internos sin traducir; no explicaba candidatos vs elegidos vs descartados; ignoraba `context-last`; sin «por qué» de las propuestas. | Razones traducidas, recuento elegidos/recuperados/descartados por presupuesto, último contexto realmente enviado por tipo, motivo y fecha de cada propuesta, acceso al conocimiento. |
| Consultas | Índices: todas las consultas de PI usan índice (ver §5). | Sin cambios de esquema. |
| Seguridad | Los canales de lectura ya reautorizan en Main. | El nuevo canal reutiliza `pi.check` en cada llamada. |

## 2. Arquitectura final

**Nuevo (Main, aditivo)**
- `PersonalPkOverview` (+ `PersonalPkFact`, `PersonalPkAvailability`) en `src/shared/types.ts`; canal `personal:pk-overview` (`personal/ipc.ts`).
- `pk.overview(projectId)` en `context/project/service.ts`: reutiliza `d.pi.check`, `evidenceHash` y el resumen cacheado por huella (`summary()`); no hay segunda capa de consultas.
  - Mapeo: `updated`→`available`; `stale`→`stale`; `pending`→`not-analyzed`; `indexing`/`cancelled`→`partial`; `error`→`error`; fallo de la puerta (revocado, `purge_pending`, `no_access`, inexistente)→`unavailable`; Personal AI apagada→`disabled`. Solo `available` y `stale` llevan hechos.
  - Es solo lectura (no crea propuestas, entradas ni historial). Un fallo interno devuelve `unavailable` sin datos parciales.

**Nuevo (Renderer)**
- `assistant/piStatus.ts` — estado del proyecto (lógica pura, probada) y traducción de códigos de razón del contexto.
- `assistant/GraphView.tsx` — vecindad de dependencias en SVG.
- Modificados: `ProjectsDialog.tsx`, `KnowledgeDialog.tsx`, `ProjectContextPanel.tsx`, `styles/features/asistente.css` (bloque «Hito 3» al final).

### Estados de proyecto (ProjectsDialog)
Autorizado sin analizar · Pendiente · Explorando · Verificando · Catalogado sin verificar · Verificación incompleta · Desactualizado · Con error · Al día · Revocado (purga pendiente / sin acceso). Cada estado lleva texto (el color nunca es el único indicador) y una explicación en `title`.

### KnowledgeDialog
- **Resumen**: estado de disponibilidad, fecha de análisis, hechos agrupados por tema (tecnologías, puntos de entrada, scripts, …) con nivel (leído/derivado/inferencia/desconocido) y evidencia. Se declara cobertura y si es una muestra. Los «huecos» del análisis se muestran como tales; lo ausente no se convierte en afirmación negativa.
- **Archivos / Símbolos**: como antes (límite 50 + «Mostrar más»); detalle con relaciones, resolución y vigencia.
- **Grafo**: ver abajo.
- **Aprendido**: entradas confirmadas, historial y «Retirar» (confirmación previa). Las propuestas pendientes siguen en el panel del chat.
- Una denegación (revocación mientras se navega) vacía todo el estado, incluido resumen, grafo y aprendido, con un único `role="alert"`.

### Grafo
- Reutiliza `personal:pi-graph` (dos llamadas: `imports` e `importedBy`), sin motor propio de resolución.
- Exploración progresiva: vecindad directa (profundidad 1) → «Profundizar» (2 niveles) → clic en un nodo recentra (detalle del archivo en «Archivos», o «Ver en el grafo»).
- Límites: consulta `limit` 80 aristas, profundidad ≤ 2 en la UI (el Main admite 8/500); se dibujan **≤ 24 nodos por lado** con «+N más» y lista accesible con todo lo devuelto. Sin miles de nodos por defecto; el diseño es por capas (sin simulación de fuerzas), sin cómputo pesado.
- Flecha «A → B» = A importa B. Línea discontinua = relación previa/no vigente. Externas y sin resolver se **cuentan aparte** y no se dibujan como relaciones internas.
- Caché por (proyecto, archivo, vigencia, profundidad) dentro de la vista; se descarta al cambiar de proyecto o ante una denegación, y al cerrar el diálogo.

### ProjectContextPanel
- Qué proyecto está activo y por qué (`BY`), razones traducidas (incluida «no se incorporó información de proyecto»).
- «Se incorporan X de Y recuperados (N quedaron fuera por el presupuesto y no se envían)»: los descartados no se presentan como recuperados.
- «Último mensaje»: recuento por tipo (memoria personal, episodios, observaciones, documentación, conocimiento del proyecto) desde `personal:context-last`; no se muestra contenido personal.
- Presupuesto del Hito 2 sin cambios; selección de proyecto sin cambios.

### Aprendizaje supervisado
Sin cambios de reglas de confianza. Cada propuesta muestra tipo, ámbito, origen, fecha, el motivo (texto fijo por tipo; no generado por el modelo) y conflicto con lo confirmado; confirmar / modificar / reemplazar / conservar ambas / rechazar como antes. El historial se consulta en «Aprendido».

## 3. Seguridad
- `pk-overview` reautoriza en cada llamada (`pi.check`): revocado, `purge_pending`, `no_access` o inexistente ⇒ `unavailable` sin datos; exclusiones aplicadas al resumen; Personal AI apagada ⇒ `disabled` sin consultar. Sin acceso directo a SQLite desde el Renderer; sin escrituras al repositorio del usuario. `purge.ts`, `learning.ts` y el indexador heredado no se tocaron.
- Al ser lectura, no hay escritura posible con Personal AI desactivada; las escrituras (`pk-resolve`, `pk-retract`) conservan su comprobación.

## 4. Rendimiento (suite `tools/test-personal-ux.js`, sintético, esta máquina)

| Tamaño | Exploración | Análisis (worker) | `overview` 1.ª (reconstruye) | `overview` repetida (hit) | archivos(50) | grafo(d2, 80) |
|---|---|---|---|---|---|---|
| 40 archivos | 117 ms | 194 ms | 6,7 ms | 0,7 ms | 0,9 ms | 1,4 ms |
| 400 archivos | 609 ms | 1 582 ms | 15,3 ms | 1,0 ms | 0,9 ms | 1,1 ms |
| 3 000 archivos | 4 230 ms | 37 708 ms | 106,6 ms | 3,8 ms | 1,1 ms | 5,3 ms |

- **Antes → después**: el refresco de ProjectsDialog hacía 2 + N llamadas IPC secuenciales por tick (N = proyectos registrados); ahora 2 + N llamadas con una sola espera (paralelo). No se midió en tiempo la mejora de interfaz (no hay arnés de IPC cronometrado); es una reducción estructural de latencia. El resumen cacheado ya existía (Hito 2): el overview lo reutiliza (hit 15–30× más rápido que reconstruir).
- **EXPLAIN QUERY PLAN** (temp DB): relaciones por `target_key` → `pai_pi_relations_tkey`; por archivo → `pai_pi_relations_file`; símbolos → `pai_pi_items_lookup`; archivos (`ORDER BY rel_path`) → índice único `(project_id, rel_path)` sin ordenación temporal; entradas activas → `pai_pk_entries_project`; propuestas pendientes → `pai_pk_proposals_status` (+ orden temporal sobre muy pocas filas). No hay escaneos completos: **no se añadió ningún índice ni migración**.
- Todo el trabajo del grafo es O(nodos dibujados ≤ 48); las consultas son acotadas por límites existentes.
- El análisis de 3 000 archivos (≈ 38 s) corre en el worker, no en el Renderer; es previo a este hito y no se optimizó.

## 5. Pruebas
- Nueva `tools/test-personal-ux.js` (14): overview (disponible, caché hit/rebuilt, estados nunca vigentes, revocación/`purge_pending`/`no_access`, exclusiones, cambio de evidencia, aislamiento entre proyectos, solo lectura, fallo interno), lógica pura `piStatus`, rendimiento en 3 tamaños.
- Ampliado `tests/e2e/personal-knowledge.spec.ts`: pestaña Resumen por defecto (se añadió el clic en «Archivos», sin relajar aserciones), grafo SVG y pestaña Aprendido.

## 6. Limitaciones
- Sin pruebas de componentes React aisladas (no hay jsdom en el repo y no se añadió dependencia): la UI se valida con typecheck, Playwright y la lógica pura probada. La caché del grafo y los casos de «+N más» no tienen prueba automatizada propia.
- El grafo muestra la vecindad de un archivo, no el grafo global del proyecto; los símbolos se exploran como detalle, no como nodos del grafo.
- La edición de propuestas con conflicto y el historial no se midieron en rendimiento con miles de entradas.
- El análisis inicial de proyectos muy grandes es lento (≈ 38 s para 3 000 archivos); no es regresión de este hito.
- Contraste y accesibilidad revisados por inspección (texto + color, `role="img"` con etiqueta, lista alternativa, foco por teclado en botones); sin auditoría automatizada.
