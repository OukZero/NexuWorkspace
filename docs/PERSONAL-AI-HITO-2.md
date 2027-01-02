# Hito 2 — Inteligencia contextual y comprensión de proyectos

Integra Project Intelligence (PI) con el Context Engine **existente** (`src/main/features/personal/context/`). No hay un segundo motor de recuperación, ni modelos nuevos, ni dependencias nuevas. Todo es determinista y local.

## 1. Auditoría (resumen)

**Camino de la información.** Todas las rutas de chat pasan por un único punto: `personalForChat(message, task?, scope?)` en `context/runtime.ts`. Lo llaman `ai/ipc.ts` (`chat:send`), el callback `memory` del motor de conversaciones personales y `personal:context-preview`. El bloque resultante se envuelve en un preámbulo «NO CONFIABLE» y viaja en el cuerpo `model` de `chat.send`, por lo que es independiente del proveedor (Claude, Copilot, Gemini).

**Duplicaciones evitadas.** No se crea otro retriever: el contexto de proyecto se añade tras `personalForChatBase` mediante `withProject`, y solo si Personal AI está activa, el mensaje no está vacío y no es un comando `/`. Cualquier fallo devuelve el contexto base.

**Puntos de extensión usados.** `PersonalContextUse` (nuevo `kind: 'project'`), `PersonalContextReport.project`, el registro `pi.check(projectId)` para permisos, y `knowledge-query` para leer PI.

**Límite descubierto.** `knowledge-query.symbols` filtra por `analyzer='symbols'`: las tecnologías, dependencias, scripts y puntos de entrada (analizador `tech`) no eran alcanzables. Se añadió, de forma aditiva, la consulta `manifest` (misma puerta de permisos y mismas exclusiones; `symbols` no cambia).

**Riesgos de mezcla.** Cada ítem lleva `projectId`; el selector descarta lo que no pertenece al proyecto activo. El conocimiento de proyecto nunca se escribe en la memoria personal.

**Cachés existentes / invalidación.** Los resúmenes se persisten con `evidence_hash`; cambia la evidencia → el resumen se reconstruye. Además hay una memoización por mensaje en memoria.

## 2. Arquitectura

```
chat:send / conversación personal / vista previa
  → personalForChat → personalForChatBase (memoria personal, episódica, documentos)
                    → withProject (solo si Personal AI activa)
        resolver.ts   → proyecto activo (o ninguno)
        intent.ts     → categoría de intención
        architecture.ts → resumen acumulativo (consulta PI)
        selector.ts   → selección con presupuesto
        learning.ts   → candidatos de aprendizaje (solo mensajes del usuario)
        store.ts      → tablas pai_pk_*
        service.ts    → fachada (createProjectIntelligence)
```

Persistencia: migración **v11** (`LATEST_SCHEMA = 11`, solo `CREATE … IF NOT EXISTS`): `pai_pk_active`, `pai_pk_summaries`, `pai_pk_proposals`, `pai_pk_entries`, `pai_pk_history`. Se usan tablas propias porque `pi-symbols` solo excluye `NON_DECL` y nuevos tipos en `pai_pi_items` se habrían filtrado como símbolos. `purge.ts` no se modifica: las lecturas pasan por `pi.check` y `sweep()` limpia los restos.

## 3. Selección de proyecto activo

Orden estricto (`resolver.ts`):
1. proyecto elegido explícitamente por el usuario;
2. proyecto asociado a la conversación;
3. proyecto que contiene la carpeta de trabajo (en el chat de tareas, `branchDir || folder`);
4. referencia explícita en el mensaje;
5. ninguno si la evidencia no basta (con varios candidatos no se asume; se devuelven como `candidates`).

Se consulta siempre el registro PI; proyectos revocados, `purge_pending` o sin acceso no se resuelven.

## 4. Clasificación de intención

`intent.ts`: reglas léxicas deterministas. Categorías: personal, episódica, documental, estructural, dependencias/relaciones, decisiones arquitectónicas, combinada y ninguna. Ante ambigüedad (empate con margen `TIE = 0.55`) cae a `combined` o a «ninguna» con presupuesto reducido.

## 5. Selección de conocimiento y presupuesto

`selector.ts` puntúa relevancia, proyecto activo, proximidad en el grafo, recencia, confianza, procedencia e importancia. Elimina duplicados y símbolos repetidos, descarta información obsoleta (`stale`) o no probada presentada como hecho, y respeta un presupuesto (700 tokens; 350 si hay ambigüedad). Cada ítem conserva su procedencia. Sin nada relevante, el chat funciona sin bloque.

## 6. Comprensión arquitectónica

`architecture.ts` distingue siempre **evidencia directa / derivado / inferencia / desconocido**. Las inferencias llevan evidencia y confianza; las responsabilidades no se deducen solo de nombres. Cada resumen guarda proyecto, fecha de análisis, hash de evidencia, frescura, confianza y procedencia. Si el estado del repositorio es `error|pending|indexing|cancelled|no_access` no se emite texto; `stale` se etiqueta como obsoleto.

## 7. Aprendizaje supervisado

`learning.ts` detecta, **solo en mensajes del usuario**: correcciones, decisiones, convenciones, preferencias, restricciones, patrones, soluciones y errores corregidos. Los clasifica (corrección estructural, decisión arquitectónica, convención de proyecto, preferencia personal, observación contextual, episódica, propuesta sin confirmar). Flujo: detectar → ámbito → procedencia → contradicciones → propuesta `pending` → confirmar/modificar/rechazar → persistir → historial. Las respuestas del modelo no se guardan como confirmadas; un hecho confirmado no se sobrescribe sin resolver el conflicto (`conflict_with`). El conocimiento de proyecto queda asociado a su proyecto.

## 8. Seguridad

- Solo proyectos autorizados; se respetan revocaciones, `purge_pending` y exclusiones (prueba con carpeta excluida que contiene un manifiesto).
- Con Personal AI desactivada: sin recuperación, sin propuestas, sin escrituras; las lecturas devuelven vacío y las escrituras fallan con «La memoria personal está desactivada.»; el chat normal sigue.
- Los permisos de las conversaciones personales no se han ampliado: el conjunto de candidatos se limita a los proyectos de la conversación.
- Los ámbitos aceptados por IPC son `conv:<id>` / `chat:<id>`.

## 9. Interfaz

`ProjectContextPanel.tsx` (dentro de `ConversationPane`): proyecto activo, selector, fuentes, contexto recuperado, propuestas con confirmar/rechazar. No duplica `ProjectsDialog` ni `KnowledgeDialog` y no visualiza el grafo. 8 canales IPC `personal:pk-*`.

## 10. Rendimiento (medido en proyecto sintético de 300 archivos)

| Medida | Valor |
|---|---|
| Primer contexto | ≈ 14–18 ms (resumen ≈ 10–13 ms, selección ≈ 4,5 ms) |
| Contexto repetido (memo/resumen) | ≈ 0,8 ms |
| Consultas estructuradas | 6 |
| Ítems recuperados / seleccionados | 1 / 4–7 |
| Aristas de grafo expandidas | 1 |
| Contexto añadido | ≈ 340–384 tokens |

Son cifras de un único entorno y datos sintéticos; no hay medición en repositorios reales grandes.

## 11. Pruebas

| Suite | Resultado |
|---|---|
| `test-personal-intelligence.js` (puras: intención, resolución, aprendizaje) | 28/28 |
| `test-personal-project-context.js` (BD temporal + kit PI) | 25/25 |
| `test-personal-project-e2e.js` (`chat:send` real; CLI simulado de Claude, Copilot y Gemini) | 9/9 |
| Resto de `tools/test-personal*.js` (regresión) | todas con código 0 |
| Playwright `personal-knowledge` + `personal` | 2/2 (sobre el `out/` previo, no reconstruido) |
| `npm run typecheck` | OK |

El e2e usa CLI simulados, no los CLI reales. Copilot necesita un envoltorio `.ps1` porque su comando se cita como un único ejecutable.

## 12. Limitaciones

- Fue necesaria la consulta aditiva `manifest` en `knowledge-query`.
- El bloque de proyecto cuenta dentro de «Memoria personal (n)».
- El chat de tareas no tiene selector de proyecto en la interfaz (ámbito `chat:<convId>`); se identifica por la carpeta de la tarea.
- En conversaciones personales los candidatos se limitan a los proyectos de la conversación.
- La confirmación de propuestas personales usa un stub de `facts`.
- La clasificación léxica puede fallar con formulaciones inusuales; entonces se usa el respaldo seguro.
- No se probó con los CLI reales ni con proyectos grandes reales.
