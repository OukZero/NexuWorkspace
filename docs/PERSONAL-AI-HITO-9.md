# Personal AI · Hito 9 — Continuidad, aprendizaje verificable e inteligencia tecnológica

**Veredicto: APROBADO CON OBSERVACIONES.** Los tres frentes funcionan sobre el Cerebro Central del Hito 8. Varios puntos quedan parciales (§9 y §12) y durante el hito se incumplió una restricción operativa (§1).

## 1. Resumen ejecutivo

- Nexu distingue ahora propuesta, decisión, ejecución, comprobación y verificación, con evidencia de la actividad real de los chats de tarea.
- Decisiones y correcciones son conocimiento propio, siempre pendiente hasta que el usuario lo confirma.
- La recuperación usa señales justificables (misma tarea, proyecto, tecnología, archivo, términos) y responde «¿dónde quedamos?».
- El stack se lee de Maven, Gradle, .NET, Node (npm, pnpm, Yarn) y Python, con versión pedida, resuelta y transitivas separadas.
- Las vulnerabilidades se consultan en OSV.dev solo cuando el usuario lo pide.

### Incidente: la base real se migró

Con `npm run dev:live` abierto, editar `src/main` recompiló y reinició la app con los datos reales, y esta aplicó las migraciones nuevas a la `memoria.db` real. Se deduce de las instantáneas previas a migrar en `%APPDATA%\mis-tareas\backups`:

| Migración | Instantánea anterior a migrar |
|---|---|
| v12 (Hito 8) | `memoria-instantanea-1798765574415.db` (31-12-2026 22:06) |
| v13 (Hito 9) | `memoria-instantanea-1798778664611.db` (01-01-2027 1:44) |

- El informe del Hito 8 afirmaba que no se habían tocado las bases reales; no era correcto.
- La base no se abrió ni se restauró. Su contenido tras migrar **no está verificado**.
- Una versión de Nexu anterior a este código rechazará la memoria personal por ser «más nueva».
- La v13 que se aplicó usaba `ALTER TABLE … RENAME`; la definitiva no. El esquema resultante es equivalente.
- Detectado a mitad del hito, se paró hasta que el usuario cerró el modo desarrollo.

## 2. Auditoría inicial

| Pieza existente | Uso en este hito |
|---|---|
| `brain/*` (Hito 8) | Se amplía; no hay otro motor |
| `personalForChat` | Sigue siendo la única entrada de contexto; no cambia |
| `db.chats[].activity` | Fuente de la traza de ejecución |
| Planes del Hito 4 | Revisión y comprobaciones; no cambian |
| Project Intelligence | Aporta dependencias declaradas y la lista de manifiestos autorizados |
| Novedades | Única fuente de noticias; no cambia |
| `pai_pk_entries` | Preferencias y restricciones ya confirmadas |

Limitaciones de partida: decisiones por frases fijas, «tarea terminada» como única señal, dependencias solo de npm y pip.

## 3. Arquitectura implementada

```
manifiestos y lockfiles ─ stack.ts / manifest.ts ─┐
actividad de los chats  ─ trace.ts ───────────────┤
chats y sesiones        ─ decide.ts ──────────────┼─ service.ts ─ store.ts (memoria.db)
Novedades               ─ tech.ts ────────────────┤        │
OSV (a petición)        ─ osv.ts ─────────────────┘        └─ personalForChat → asistente y chats de tarea
```

Todo es determinista salvo la extracción de decisiones con IA, que es bajo demanda. No hay procesos periódicos nuevos.

## 4. Cambios por frente

### A. Continuidad contextual
- Asistente y chats de tarea siguen separados; el asistente no hereda tarea.
- Puntuación por señales; cada elemento lleva su motivo (`used[].reason`) y cada línea su estado, proyecto, tipo, tarea de origen y nivel de evidencia.
- Lo pendiente solo entra sin pedirlo si es del mismo proyecto y la señal es fuerte, marcado «sin confirmar».
- Preguntas de continuidad: tareas activas con pendientes, planes aplicados y aprendizajes de los últimos 14 días.

### B. Aprendizaje verificable

| Nivel | Exige |
|---|---|
| Solo propuesta | texto del modelo |
| Decidida | declaración del usuario |
| Ejecutada | edición correcta registrada |
| Con fallos | última comprobación fallida |
| Comprobada | compilación, tipos o lint correctos después del último cambio |
| Pruebas superadas | pruebas correctas después del último cambio |
| Verificada | pruebas superadas y además confirmación del usuario o plan aplicado |

- Un comando con tubería, `;` o `||` no demuestra nada. Un cambio posterior invalida la comprobación.
- Corrección: fallo, cambio y acierto de la misma comprobación. Un error suelto no se guarda.
- Decisiones: frases del usuario (lista ampliada), aceptación de una propuesta (inferencia), resumen de sesión y extracción con IA (Claude Haiku), que exige cita literal y decide la app quién la dijo. Descarta lo que cita algo ya registrado (incluido lo rechazado) y las órdenes de ejecutar comandos que no se fijen como norma.
- Confirmar, corregir, rechazar, obsoletar, historial y evidencia se mantienen.

### C. Inteligencia tecnológica

| Ecosistema | Declaradas | Resueltas y transitivas |
|---|---|---|
| Maven | `pom.xml`, propiedades, `dependencyManagement`, padre Spring Boot | no |
| Gradle | `build.gradle(.kts)` por patrones, `libs.versions.toml` | `gradle.lockfile` |
| .NET | `*.csproj`, `Directory.Packages.props`, `TargetFramework` | `packages.lock.json` |
| Node | `package.json` | `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` |
| Python | `requirements*.txt`, `pyproject.toml` | `poetry.lock`, `uv.lock`, `pdm.lock` |

- Solo se leen manifiestos que el descubrimiento indexó y sus lockfiles vecinos; sin enlaces ni rutas fuera de la raíz. No se instala ni ejecuta nada. Caché por fecha y tamaño.
- Las recomendaciones añaden preferencias confirmadas, uso en otros proyectos, alcance y un coste rotulado como estimación.
- OSV: gravedad, versión corregida, directa o transitiva y aviso de que estar afectado no demuestra que el código use la parte vulnerable. «Sin avisos» no significa seguro.

### D. Integración
Nuevos tipos `decision`, `correction` y `vulnerability` en `pai_knowledge`. Se reutilizan las relaciones: `derived_from` (solución → decisión o corrección), `verified_by` (solución → conversación), `used_in` (tecnología → conocimiento, marcada como inferida), `affects` y `recommends`. No hay tipos de relación nuevos.

### E. Experiencia
En «Cerebro central»: tipo y nivel de evidencia en cada tarjeta, bloque «Evidencia», «Buscar vulnerabilidades» (con confirmación de lo que sale del equipo), «Buscar decisiones con IA» y notas de lo que no se pudo leer.

## 5. Archivos

Nuevos: `brain/stack.ts`, `brain/trace.ts`, `brain/decide.ts`, `brain/osv.ts`, `tools/test-personal-stack.js`, `tests/e2e/personal-continuity.spec.ts`, este documento.

Modificados: `brain/{store,derive,service,tech,manifest,runtime}.ts`, `personal/schema.ts`, `personal/ipc.ts` (`personal:brain-vulns`, `personal:brain-extract`), `shared/types.ts`, `BrainDialog.tsx`, `tests/e2e/personal-brain.spec.ts`, `tests/e2e/fixtures/fake-cli.js`, `tools/test-personal-brain.js` y, solo por el número de esquema, `tools/test-personal-analysis{,-relations,-runner}.js` y `tools/test-personal-discovery.js`.

Cambios de comportamiento en pruebas anteriores: «Por revisar» incluye decisiones, así que el E2E del cerebro confirma cada elemento por separado; `withInstalled` se sustituyó por `repoStack` + `mergeStack`.

## 6. Migraciones

**v13** reconstruye `pai_knowledge` para admitir los tipos nuevos, conservando filas, identificadores y contador; historial y relaciones no se tocan. Probada v12 → v13 en base temporal, dos veces seguidas, sin dejar tablas auxiliares ni base temporal abierta.

## 7. Seguridad

- Nada se confirma solo, ningún plan se aprueba y no se actualiza ninguna dependencia.
- Exclusiones aplicadas también a lo nuevo, con comprobación adicional por tarea.
- Lo que contiene credenciales no se guarda; la conversación se censura antes de la extracción con IA.
- La prosa externa no entra en las peticiones de plan.
- Salidas nuevas, ambas por acción explícita: nombres y versiones a `api.osv.dev`; la conversación de una tarea a Claude (aunque esa tarea usara Copilot o Gemini).
- El Renderer no accede a SQL; la validación está en Main.

## 8. Rendimiento (datos sintéticos: 2000 tareas, 600 dependencias, 200 noticias)

| Operación | Tiempo |
|---|---|
| Primer refresco | ~1,0–1,4 s |
| Refresco sin cambios | ~260 ms |
| Consulta de novedades | ~270 ms |
| Mensaje corriente | 7 ms |

El refresco sigue siendo síncrono en el proceso principal. La medición no incluye la lectura de lockfiles grandes ni muchas trazas de actividad.

## 9. Pruebas

| Prueba | Resultado |
|---|---|
| `npm run typecheck` | sin errores |
| `test-personal-stack.js` (nueva) | 16/16 |
| `test-personal-brain.js` | 17/17 |
| 32 suites unitarias | 31 correctas; `test-personal-context.js` 20/21 |
| E2E completa en copia aislada | 28 superadas, 1 omitida |
| Ejecutable empaquetado (subconjunto) | 6/6 |
| Cliente OSV contra el servicio real (paquetes públicos) | 13 avisos en `lodash` y `log4j-core` |

- El fallo de `test-personal-context.js` es anterior: la prueba 15 compara `chat.ts` con HEAD y el archivo ya tenía cambios.
- Tras la E2E completa y el empaquetado hubo un último cambio de puntuación en el texto de las soluciones; se repitieron los tipos, las suites de cerebro y stack y los dos E2E del cerebro.
- Las suites de planes usan proveedores **simulados**; los E2E usan un CLI simulado.

**No ejecutado:** proveedores reales (incluida la extracción de decisiones con un modelo real), Novedades reales, la consulta de vulnerabilidades desde la interfaz contra OSV, proyectos reales del usuario y `npm run pack` en el repositorio.

### Prueba con Claude real (posterior, datos y proyecto desechables)

- Chat de tarea: función y prueba creadas, `npm test` correcto, solución en «Pruebas superadas».
- Continuidad entre dos tareas y consulta real a OSV desde la pantalla (1 versión, 5 avisos): correctas.
- «Buscar decisiones con IA» propuso una decisión repetida y una orden como decisión. Corregido con pruebas sintéticas; **la corrección no se ha repetido con Claude real**.
- En un primer intento el chat quedó detenido en un comando de exploración, probablemente esperando permiso.
- Esta prueba sustituye, para Claude, lo que arriba consta como «no ejecutado» en extracción de decisiones y vulnerabilidades desde la interfaz. Copilot, Gemini, Novedades reales y Java o .NET con un proveedor real siguen sin probar.

## 10. Limitaciones

- Project Intelligence sigue declarando `pom.xml` y `csproj` como no soportados: Java y .NET los lee el cerebro, no la vista de análisis.
- Maven: no se resuelven versiones heredadas de padres o BOM externos, ni perfiles ni herencia entre módulos. Sin transitivas.
- Gradle: lectura por patrones. pnpm y Yarn: lectura por líneas, probada con muestras sintéticas.
- Compatibilidad: solo por número de versión y texto de la fuente; no se analizan requisitos cruzados entre dependencias.
- Preferencias: coincidencia por el nombre de la tecnología. Coste: estimación por tipo de versión.
- La traza solo ve lo que registran los chats de tarea (con tope de actividad); no ve la terminal del usuario ni revisiones de diff fuera de los planes.
- Las conversaciones del asistente no alimentan decisiones del cerebro.
- La recuperación es léxica y estructural, sin embeddings.
- Las vulnerabilidades no se vuelven a consultar solas; tope de 1000 versiones y 150 avisos con detalle.
- La exportación de portabilidad sigue sin incluir las tablas del cerebro.

## 11. Riesgos pendientes

- Verificar el estado de la `memoria.db` real tras las migraciones (al abrir la app: que la memoria personal cargue y conserve lo anterior).
- Falsos positivos en decisiones detectadas y en «aceptaciones» de propuestas. El filtro de órdenes solo cubre las de ejecutar comandos.
- Un comando que devuelve 0 sin ejecutar pruebas contaría como superado.
- Con muchas tareas, la bandeja «Por revisar» puede crecer (hasta 5 decisiones por tarea).

## 12. Comparación con los criterios

| Criterio | Estado |
|---|---|
| Continuidad: separación, recuperación, justificación, exclusiones | Cumplido; las conversaciones del asistente no aportan decisiones |
| Aprendizaje: niveles, resultados reales, sin depender solo de frases, control humano | Cumplido; extracción con IA sin probar con un modelo real |
| Tecnología: Java, .NET, lockfiles, directas y transitivas, fuentes | Cumplido con las limitaciones de Maven y Gradle |
| Compatibilidad, preferencias y coste | Parcial |
| Integración sin motores paralelos | Cumplido |
| Calidad: pruebas, migración, tipos, build | Cumplido salvo el fallo anterior |
| Restricción de no migrar bases reales | **Incumplida** (§1) |

## 13. Trabajo pendiente

Llevar Java y .NET al analizador de Project Intelligence, resolver padres y BOM de Maven, analizar requisitos cruzados y alimentar decisiones desde las conversaciones del asistente. No se inicia el Hito 10.
