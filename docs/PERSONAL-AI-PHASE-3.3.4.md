# F3.3.4 — Análisis estructural y documental de proyectos (diseño)

Estado: **solo diseño**. No se modificó código, no se aplicaron migraciones, no se abrió ninguna base real (`memoria.db`, `shutoki.db`), no se ejecutó código de repositorios y no se hizo `git add`/commit/reset/clean. Todo lo afirmado como «hallazgo» se comprobó leyendo el código (rutas con línea) o ejecutando sondas de solo lectura sobre `node_modules` y sobre cadenas en memoria.

---

## 1. Estado real de la arquitectura

### 1.1 Tablas PI (`schema.ts` v5 L182-241, v6, v7)

| Tabla | Qué es realmente | Quién escribe |
|---|---|---|
| `pai_pi_repos` | Estado **técnico** de un repo (`state`, `scan_id`, contadores, `purge_pending`). No autoriza nada: la autoridad es `pai_projects` (`repos.ts` L10-14, L55-75). `analyzer_version` existe pero **nadie la escribe** (solo se pone a 0 al registrar, `repos.ts` L155). | `repos.ts`, `scan-runner.ts`, `discovery.ts` (barrido final), `purge.ts` |
| `pai_pi_files` | Catálogo por archivo: `rel_path`, `hash` SHA-256, `size`, `mtime`, `kind` (CHECK `manifest/doc/code/config/other`), `state` (`indexed/skipped/error`), `reason`, `seen_scan`, `discovered_at`. **Ojo:** `analyzer_version`/`analyzed_at` guardan `DISCOVERY_VERSION` y la hora del último hash (`discovery.ts` L147-149), no versión de ningún analizador. | solo `discovery.ts` |
| `pai_pi_items` | `file_id` (nullable), `type`, `name`, `description`, `line`, `provenance` CHECK `code/docs/inferred/proposal/confirmed`, `confidence`, `version`, `detected_at`. Sin versión de analizador, sin hash de entrada, sin marca de validez. | **nadie** |
| `pai_pi_relations` | `file_id`, `kind` CHECK `imports/exports/reexports`, `target`, `resolved`, `line`. | **nadie** |

Comprobado con `grep`: no existe ningún `INSERT INTO pai_pi_items` ni `pai_pi_relations` en `src/`. Solo hay `DELETE`. Por construcción, en producción ambas tablas están vacías (no se abrió la base real para confirmarlo; se asume por el código). Consecuencia: reconstruirlas en una migración v8 no destruye datos, pero **se exige comprobar `COUNT(*) = 0` dentro de la migración** y abortar si no es así.

Sin claves foráneas (v5): todo borrado de hijos es explícito (`deleteFileRows`, `discovery.ts` L155-164; huérfanos en L286-287).

### 1.2 Cómo F3.3.3 registra archivos, hashes, estados y versiones

- `classify()` (`discovery-rules.ts` L62-75) es una lista blanca por nombre/extensión; lo desconocido o ignorado **no genera fila**.
- Hash SHA-256 de los bytes originales, en streaming, con tope 5 MB (`readHashed`, `discovery.ts` L106-127). **El contenido no se conserva**: el catálogo solo guarda el hash.
- Modos de escritura (`persist`, L130-152): `same` (solo marca `seen_scan`), `meta` (mismo hash, solo metadatos), `changed` (borra relaciones e ítems del archivo y actualiza), `new`.
- Lectura incremental: `needsHash()` (`discovery-rules.ts` L116-121) con regla «racy» y `DISCOVERY_VERSION = 1`.

### 1.3 Invalidación de lo derivado hoy

- Archivo con hash distinto → `persist` borra sus `items` y `relations` en la **misma transacción** del lote (L143-146). Correcto pero **solo para lo derivado con `file_id`**.
- Archivo borrado/excluido → `deleteFileRows` + limpieza de huérfanos en el barrido final (L274-287).
- **Brecha:** no hay invalidación por cambio de versión de analizador (`DISCOVERY_VERSION` sube ⇒ el archivo se relee, pero si el hash coincide queda en modo `meta` y **conserva** sus ítems, L344-346). Para analizadores hace falta una versión **propia por analizador**.
- **Brecha:** un ítem de ámbito proyecto (`file_id NULL`, p. ej. «stack») no tiene dependencias registradas: ninguna regla actual lo invalida.

### 1.4 Autorización de lectura

- `repos.ts#evaluate` (L55-75, pura) + `authorize` (L81-89, puede revocar/purgar/lanzar) + `check(projectId, scanId?)` (L118-124, solo lectura, usable dentro de transacción). Comprueba: proyecto vigente en `pai_projects`, `access ≠ none`, ruta canónica idéntica a la guardada y a `pai_pi_repos.root`, `whyForbidden` (ubicaciones sensibles), exclusiones del usuario (carpeta, proyecto) y devuelve `excludedRel` **en minúsculas**.
- F3.3.3 reautoriza **por lote de 200 archivos** (`flush`, L188-206), no antes de cada lectura; entre lotes solo corta el `AbortController`. La revocación (`permissions.ts`) **no aborta** una pasada viva: la barrera real es `check()` en la transacción del lote. Los archivos del lote ya leídos se descartan si el `check` falla, pero la **lectura** de hasta 199 archivos puede ocurrir tras una revocación. Para el análisis se exige más (§7).
- `memory/scope.ts` (`docGate`) es la puerta del **indexador documental heredado**: opera sobre tareas/raíces/notas/chats (`DocScope`, L1-20 y L22-31), **no** sobre `pai_projects`. No se reutiliza para PI; se reutilizan sus ingredientes puros (`listExclusions`, `normFolder`, `within`, `assertAuthorizable`, `forbiddenLocations`) que `repos.ts` ya consume.

### 1.5 Detección de secretos, sensibles y excluidos

| Mecanismo | Dónde | Cobertura / límite |
|---|---|---|
| `SENSITIVE_FILE_GLOBS` + `isSensitiveFile` | `conversations/guard.ts` L103-139 | Por **nombre**: `.env*`, `*.pem/.key/.pfx/.p12/.kdbx`, `id_rsa*`…, `credentials*`, `secrets.*`, `*secret*.json`, `*token*.json`, `.npmrc`, `.aws/`, `.ssh/`. Falsos positivos: `tokens.json` de diseño; `.env.example` queda como sensible (la entrada `.env.example` de `CONFIG_NAMES` es **inalcanzable** porque `preflight` evalúa sensibles antes de clasificar). |
| `EXTRA_SENSITIVE` + `EXCLUDED_DIRS` | `discovery-rules.ts` L31-42 | `.tfvars`, `.tfstate`, `.jks`, `.keystore`, `.ppk`, `.gpg`… y carpetas `.git`, `node_modules`, `bin`, `obj`, `dist`, `build`, `vendor`… |
| `underExcluded` (case-insensitive) | `discovery-rules.ts` L78-83 | Exclusiones del usuario, ya corregidas en la auditoría F3.3.3. |
| `redact()` | `memory/redact.ts` | Tapa tokens con formato conocido, JWT, claves privadas, `password=…`, URLs con credenciales. Es de **contenido** y se usa en la memoria personal como criterio de rechazo (`redact(s) !== s` ⇒ no se guarda). Es heurístico: no es una garantía. |
| `SECRET` regex del indexador heredado | `memory/indexer.ts` L21 | Nombre de archivo solo; se documenta pero **no se reutiliza** (falsos positivos/negativos ya registrados). |

**Brecha:** no existe detección de secretos en **contenido** dentro de PI. Como los analizadores leerán contenido, hace falta una política de «extraer solo estructura, nunca texto libre» (§7.3), con `redact` como segunda red.

### 1.6 Parsers y dependencias disponibles (comprobado)

| Recurso | Estado real | Uso para F3.3.4 |
|---|---|---|
| `@babel/parser` 7.29.12 | **devDependency**, **no importado en `src/`** hoy. Probado: parsea TS+JSX con `errorRecovery` (`ImportDeclaration`, `ExportNamedDeclaration`, `TSInterfaceDeclaration`…). Solo analiza, no ejecuta. | **Recomendado** para JS/TS/JSX/TSX (símbolos, imports/exports). Se bundlea en `main` si electron-vite no lo externaliza (devDependency); **a verificar en S1** inspeccionando `out/main` tras compilar (hoy el recuento de `babel` en `out/main/index.js` es 0 porque nadie lo importa). |
| `typescript` 7.0.2 | Es el port **nativo**: `require('typescript')` solo expone `version`/`versionMajorMinor`; **`createSourceFile` no existe** (probado). La API disponible es asíncrona sobre un binario nativo. | **Descartado**: ejecutaría un proceso externo y no hay AST in-process. |
| `@lezer/python`, `java`, `rust`, `cpp`, `css`, `html`, `xml`, `json`, `markdown`, `javascript`, `lr` | Presentes en `node_modules` (transitivos de `@codemirror/lang-*`, que sí son dependencias directas). Probado en Node sin DOM: `@lezer/python` devuelve `ImportStatement`, `ClassDefinition`, `FunctionDefinition` con posiciones; `@lezer/markdown` devuelve `ATXHeading1/2`; `@lezer/java` carga. Solo `@lezer/highlight` está declarado en `package.json`. | **Recomendado** para Python, Java, Rust, C/C++, Markdown, XML (`pom.xml`, `.csproj`), JSON con posiciones. Hay que **declararlos como dependencias directas** (decisión D4). |
| Go, C#, Kotlin, PHP, Ruby, Swift, Scala | Sin parser in-process (solo modos de resaltado `legacy-modes`, que tokenizan, no analizan). | Fuera del alcance de símbolos en F3.3.4 (solo detección por manifiesto/extensión). |
| TOML | Sin parser. | Decisión D5: `smol-toml` (sin dependencias, puro) o subconjunto propio acotado. |
| YAML | `js-yaml` 4.3.2 es **transitivo** (no declarado). `load` por defecto es seguro en v4. | Decisión D5: declararlo o limitarse a claves conocidas. |
| `marked` 16.4.2 | transitivo, no declarado. | Innecesario: `@lezer/markdown` basta. |
| `package.json`/`tsconfig.json` | JSON; `tsconfig` admite comentarios y comas finales (JSONC). | `JSON.parse` para `package.json`; JSONC con `@lezer/json` o recorte de comentarios por tokenizado, nunca regex sobre el texto completo. |

No se introduce un parser genérico basado en regex para código. Regex solo se admite para **gramáticas de línea realmente regulares** (`requirements.txt` PEP 508 simplificado, `go.mod`) y siempre con `origin = inferred` si la gramática no es completa (Gradle).

### 1.7 Indexador documental heredado (`memory/indexer.ts`, `store.ts`)

Produce **vectores de fragmentos de texto** (`chunks.text/vec`, `files(path,hash,source)`) de archivos de código/docs/infra (≤200 KB, `SKIP_DIRS` propio, `SECRET` por nombre) en `memoria.db`, con autoridad por tareas/raíces. **No extrae estructura**: ni dependencias, ni símbolos, ni relaciones. Relación con PI: ninguna técnica; ambos leen los mismos repos con autoridades distintas. Brechas heredadas ya documentadas (sin cambios): la puerta se calcula una vez antes de leer y no se revalida antes de `putFile`; no hay `enforceDocScope()` final; `purgePrefix` en `purge.ts` usa `LIKE` (ASCII). **No se tocan en esta fase** (§11, riesgo R6: propuesta de fase independiente «F3.3.x-heredado»).

### 1.8 Consumo actual por Context Engine

`context/retriever.ts` y `types.ts` solo manejan hechos, episodios, observaciones y `DocHit` con `source === 'memory'` (L120-131). **Nada lee `pai_pi_*`.** El conocimiento de F3.3.4 no tiene hoy consumidor; la integración es futura (§6).

---

## 2. Componentes reutilizables

- `repos.ts`: `authorize`, `check`, `authorizeForConversation`, `RepoAuth.excludedRel`.
- `scan-runner.ts`: ejecución única por proyecto, `scan_id` monótono, cancelación, recuperación (`recover`), estado para la UI.
- `discovery-rules.ts`: `preflight`, `isSensitivePath`, `underExcluded`, `LIMITS`.
- `discovery.ts`: apertura segura (`O_NOFOLLOW`, `fstat` vs `lstat`), `deleteFileRows`, `inTx` (de `purge.ts`).
- `purge.ts`: purga y fail-closed (`purge_pending`). Se amplía solo si hay columnas nuevas que limpiar (no hay tablas nuevas).
- `memory/redact.ts` como segunda red de saneado.
- Harness de pruebas `tools/test-personal-discovery.js` (colector, BD temporales, centinela `shutoki.db`).

## 3. Brechas detectadas

| # | Brecha | Efecto |
|---|---|---|
| G1 | `discovery.ts#readHashed` no es reutilizable (interna) y descarta el contenido. | Un analizador que releyera el archivo tendría una ventana TOCTOU entre el hash del catálogo y el análisis. |
| G2 | Items/relations sin versión de analizador, hash de entrada, validez ni origen epistémico. | No se puede invalidar por versión ni distinguir `observed/derived/inferred`. |
| G3 | `provenance` CHECK usa otro vocabulario (`code/docs/inferred/proposal/confirmed`). | Se necesita un eje adicional `origin`; `proposal/confirmed` se reservan a acción del usuario. |
| G4 | `relations.kind` solo `imports/exports/reexports`. | Suficiente para código; las dependencias de manifiesto son **ítems**, no relaciones. |
| G5 | Lockfiles ignorados por `classify` (`IGNORED_NAMES`) y tope 5 MB. | Sin versiones resueltas. Requiere decisión y subir `DISCOVERY_VERSION`. |
| G6 | `requirements-dev.txt` (y similares) cae en `doc` (`.txt`); `.env.example` es sensible (inalcanzable como config). | Clasificación incorrecta de manifiestos secundarios. Corrección en reglas puras + subida de `DISCOVERY_VERSION`. |
| G7 | Reautorización por lote de 200, no por lectura. | Insuficiente para el requisito de F3.3.4. |
| G8 | Ítems de ámbito proyecto sin mecanismo de dependencia. | Resuelto en el diseño (§5.4): se reconstruyen enteros. |
| G9 | Sin contenido de secretos en PI. | Política «solo estructura» + `redact` (§7.3). |
| G10 | `@babel/parser`/`@lezer/*` no declarados como dependencias de producción. | D4. |

---

## 4. Diseño propuesto

### 4.1 Principios

1. **El análisis nunca decide la autoridad**: cada lectura la autoriza `repos.ts`.
2. **Leer una vez, hashear lo leído, analizar lo hasheado**: el analizador recibe bytes ya verificados contra `pai_pi_files.hash`; si no coinciden, no se analiza.
3. **Solo estructura**: nombres, versiones declaradas, especificadores, encabezados. Nunca cuerpos, valores de configuración, comentarios ni líneas de código.
4. **Determinista**: misma entrada + misma versión de analizador ⇒ mismas filas (orden y claves estables).
5. **Pasadas separadas de F3.3.3**: el descubrimiento no cambia de comportamiento salvo el refactor G1 y G5/G6.

### 4.2 Módulos nuevos (todos bajo `personal/projects/analysis/`)

```
safe-read.ts        // extraído de discovery (G1): lectura única, tope, hash en memoria, comparación con lstat/fstat
rules.ts            // puro: qué analizador aplica a qué archivo, límites, ANALYZER_VERSIONS
analyzers/
  tech.ts           // package.json, tsconfig, requirements, pyproject, pom, csproj, go.mod, configs reconocibles
  docs.ts           // README/arquitectura/guías: título, encabezados, tipo de documento
  structure.ts      // DERIVED: carpetas/módulos/entradas/capas (a partir del catálogo y de ítems observados)
  symbols.ts        // clases, funciones, interfaces, tipos, componentes, imports/exports
  resolve.ts        // DERIVED: resolución léxica de imports contra el catálogo
analyze.ts          // orquestador por archivo y por lote, transacciones, invalidación
analysis-runner.ts  // integra con scan-runner (mismo ciclo de vida)
```

Cada analizador es una función **pura** `(input: {rel, kind, text, ctx}) → {items, relations}`; sin `fs`, sin base de datos, sin `require` dinámico. Esto permite probarlos sin disco y, si hiciera falta, ejecutarlos en un `worker_threads` sin acceso a nada (D7).

### 4.3 A. Tecnologías (`tech.ts`)

| Archivo | Método | Origen | Salida |
|---|---|---|---|
| `package.json` | `JSON.parse` | observed | `dependency`/`devDependency` (nombre + rango declarado), `engines`, `scripts` (**solo nombres**), `main`, `type`, `workspaces`, `name`/`version` |
| `tsconfig*.json` | JSONC con `@lezer/json` | observed | `target`, `module`, `jsx`, `strict`, `paths` (claves), `extends` |
| `vite.config.*`, `electron.vite.config.*`, `electron-builder.*`, `webpack.config.*`, `next.config.*` | **no se evalúan**; se parsean con Babel y solo se detectan imports de plugins conocidos y claves de nivel superior | observed (imports) / inferred (rol) | `tool: vite`, `plugin: @vitejs/plugin-react`… |
| `requirements*.txt` | gramática de línea PEP 508 (nombre, extras, especificador) | observed | `dependency` (Python) |
| `pyproject.toml` | parser TOML (D5) | observed | `[project] dependencies`, `[tool.poetry]`, `[build-system]` |
| `pom.xml`, `*.csproj` | `@lezer/xml` | observed | `dependency` (groupId:artifactId + versión / `PackageReference`) |
| `go.mod`, `Cargo.toml` | línea / TOML | observed | `module`, `require` |
| `build.gradle*` | patrones de línea (`implementation 'g:a:v'`) | **inferred** (gramática Groovy incompleta) | `dependency` con `confidence < 1` |
| Lockfiles | **diferido** (G5, D3) | — | — |

Derivación (`derived`): «lenguaje principal» = recuento de archivos `code` por extensión del catálogo; «framework» = tabla fija nombre de dependencia → framework (`react`, `electron`, `next`, `spring-boot-starter-*`, `express`, `django`…); cada fila derivada apunta a sus entradas observadas.

### 4.4 B. Documentación (`docs.ts`)

- Archivos `doc` y la raíz: `README*`, `docs/**`, `ARCHITECTURE*`, `CONTRIBUTING*`, `INSTALL*`, `CHANGELOG*`.
- `@lezer/markdown` ⇒ título (`#`), encabezados (nivel, texto ≤120 caracteres, línea), presencia de bloques de código (solo recuento).
- **Se guardan encabezados y metadatos, no párrafos** (D6). Tipo de documento por nombre/ruta (`readme`, `architecture`, `install`, `contributing`, `changelog`, `guide`) = `derived`.
- Cualquier cadena persistida pasa `redact`; si cambia, se descarta esa fila (criterio de la memoria personal).
- `.rst`/`.adoc`/`.txt`: solo título por primera línea no vacía + tipo por nombre (sin parser fiable).

### 4.5 C. Estructura (`structure.ts`, todo `derived`)

A partir del catálogo (`rel_path`, `kind`) y de ítems observados (manifiestos, símbolos):
- árbol de carpetas hasta profundidad N con recuentos por `kind` (sin nombres de archivos excluidos: no existen en el catálogo);
- módulos = carpetas con manifiesto propio (monorepo) o primer nivel bajo `src/`;
- puntos de entrada = `package.json#main/bin`, `index.*`, `main.*`, `app.*`, `Program.cs`, `__main__.py`, clases `@SpringBootApplication` (Java: anotación vista por Lezer), `electron.vite` inputs;
- capas por convención de carpeta (`main/renderer/preload`, `controllers/services/repositories`…): `inferred` (interpretación) con la regla que la produjo en `description`.
Se reconstruye entero por proyecto (§5.4).

### 4.6 D. Símbolos (`symbols.ts`)

| Lenguaje | Parser | Símbolos |
|---|---|---|
| JS/TS/JSX/TSX/MJS/CJS | `@babel/parser` (`typescript`, `jsx`, `errorRecovery`, sin `allowReturnOutsideFunction`, sin plugins de ejecución) | clase, función, interfaz, tipo, enum, componente (función/const con nombre capitalizado que devuelve JSX: **inferred**), imports/exports/reexports |
| Python | `@lezer/python` | clase, función, imports |
| Java | `@lezer/java` | clase, interfaz, enum, método público, imports, anotaciones de clase |
| Rust / C / C++ | `@lezer/rust`, `@lezer/cpp` | funciones, structs/clases, `use`/`#include` |
| Vue/Svelte, Go, C#, Kotlin… | sin parser | solo `file`, sin símbolos (documentado como limitación) |

Salida: `type` ∈ `class|function|interface|type|enum|component|method|const`, `name`, `line`, `exported` en `version`/`description` controlado, **nunca firma ni cuerpo**. Relaciones: `imports/exports/reexports` con `target` = especificador literal (saneado, §7.4) y `resolved` = ruta del catálogo resuelta léxicamente o `''`.

---

## 5. Modelo de datos

Principio: **reutilizar** `pai_pi_items`, `pai_pi_relations`, `pai_pi_files`, `pai_pi_repos`. Sin tablas nuevas. Migración **v8** (aditiva, idempotente, con guarda de existencia de tabla como la v7).

### 5.1 `pai_pi_files` (+columnas)

| Columna | Significado |
|---|---|
| `analysis_state` `'none'\|'done'\|'skipped'\|'error'` (default `none`) | resultado del último análisis |
| `analysis_hash` | hash del contenido que se analizó (= `hash` si está al día) |
| `analysis_version` | versión del analizador aplicado a **ese** archivo |
| `analysis_at` | cuándo |
| `analysis_reason` | código genérico (`parse`, `size`, `minified`, `hash_changed`, `unsupported`…), **nunca** ruta ni contenido |

Regla de actualidad (única fuente de verdad):
`stale ⇔ analysis_state = 'none' OR analysis_hash <> hash OR analysis_version <> ANALYZER_VERSION[analyzerOf(file)]`.
Es auto-reparadora: aunque un camino futuro olvide borrar ítems, el archivo se vuelve a analizar.

### 5.2 `pai_pi_items` (+columnas)

| Columna | Significado |
|---|---|
| `origin` `'observed'\|'derived'\|'inferred'` (CHECK, default `observed`) | estatus epistémico (D2) |
| `analyzer` | `tech`, `docs`, `symbols`, `structure`… |
| `analyzer_version` | versión con la que se produjo |
| `input_hash` | observed: hash del archivo; derived: hash de la lista ordenada de `input_hash` de sus entradas |
| `item_key` | clave estable `type|name|scope` (UNIQUE por proyecto y archivo) para upsert y comparación determinista |
| `data` | JSON acotado (≤512 B) con campos estructurados (p. ej. `{"range":"^1.2.0","dev":true}`) |
| `valid` `0/1` (default 1) | `0` = su entrada cambió y aún no se recalculó (los lectores filtran `valid = 1`) |

`provenance` (existente) se mantiene como **origen de la fuente**: manifiestos y símbolos ⇒ `code`, documentación ⇒ `docs`, `origin = inferred` ⇒ `inferred`. `proposal`/`confirmed` los escribe **solo** una acción del usuario futura; los analizadores no pueden (restricción en código y en prueba).
Mapa: *observed* = `provenance code|docs` + `origin observed`; *derived* = `provenance code` + `origin derived`; *inferred* = `provenance inferred` + `origin inferred`. Una inferencia **no se promueve** a observación: solo cambia con confirmación del usuario (`confirmed`) y conserva su `origin`.

`confidence`: 1.0 para observed/derived; < 1.0 para inferred.

### 5.3 `pai_pi_relations` (+columnas)

`analyzer_version`, `input_hash`, `origin` (`observed` para el especificador; `resolved` es **derived**), `valid`. `kind` no cambia (G4).

### 5.4 Ámbito proyecto

Ítems derivados (`file_id NULL`): se **borran y reconstruyen enteros** en la fase de derivación tras cualquier cambio de archivos de entrada (`DELETE … WHERE project_id = ? AND origin = 'derived' AND file_id IS NULL` + `INSERT`), en una sola transacción con `check()`. Evita grafos de dependencias; es barato (determinista sobre datos ya en SQLite). `input_hash` documenta de qué estado salió.

### 5.5 `pai_pi_repos` (+columnas)

`analysis_state` (`none/partial/complete`), `analysis_at`, `analysis_version` (el máximo/huella de `ANALYZER_VERSIONS`), `pass TEXT` (`discovery|analysis`) para distinguir qué pasada ocupa `indexing`.

---

## 6. Flujo de análisis

1. **Descubrimiento (F3.3.3)** igual que hoy; se refactoriza `readHashed` a `safe-read.ts` (G1) y se ajustan `classify` (G5/G6) + `DISCOVERY_VERSION = 2`.
2. **Pasada de análisis** (`analysis-runner`, mismo `scan-runner`: un solo hilo por proyecto, `scan_id` nuevo, `state='indexing'`, `pass='analysis'`; solo arranca sobre `updated` o `stale`).
3. Selección: `SELECT … FROM pai_pi_files WHERE project_id = ? AND state='indexed' AND (stale)`, ordenado por `rel_path` (determinista), por lotes (`LIMITS.batch`-like: 50).
4. **Por lote**: `authorize()` fuera de transacción → por **cada archivo**: `check(pid, scanId)` (solo lectura) + `underExcluded` + `isSensitivePath` + `preflight` con las exclusiones **vigentes** → `safe-read` (bytes, hash en memoria) → comparar con `files.hash` → analizador puro → resultados en memoria.
5. **Persistir** (transacción corta `BEGIN IMMEDIATE`): `check(pid, scanId)` + reaplicar exclusiones vigentes; por archivo: borrar ítems/relaciones previos del archivo e insertar los nuevos, actualizar `analysis_*`; todo o nada por lote.
6. **Derivación** (al final, solo con recorrido completo): `resolve` (re-resolver `resolved` de todas las relaciones del proyecto contra el catálogo actual) y `structure`; reconstrucción de ítems derivados de ámbito proyecto en una transacción con `check`.
7. Cierre: `analysis_state`, `analysis_at`, estado del repo `updated` (o `stale` si cambió el conjunto de exclusiones durante la pasada, mismo criterio que F3.3.3).

Cancelación y errores: el archivo con error queda `analysis_state='error'` con motivo genérico y se reintenta en la siguiente pasada; los demás no se ven afectados.

## 7. Seguridad

### 7.1 Autorización y revalidación
- **Antes de cada lectura**: `check(pid, scanId)` + reglas de ruta (más estricto que F3.3.3, G7). `authorize()` completo por lote.
- En la transacción de persistencia: `check` + reaplicar exclusiones; lo leído bajo una exclusión añadida durante la pasada se **descarta** sin guardar.
- Una revocación durante la pasada hace fallar el `check` ⇒ la pasada termina `revoked`; la purga (`purge.ts`) ya borra `items/relations/files` por `project_id` (sin cambios).

### 7.2 Lectura segura
`safe-read`: `lstat` (regular, sin enlace, `nlink = 1`), apertura `O_NOFOLLOW` donde exista, `fstat` ≡ `lstat` (tamaño, mtime, `ino`), tope por analizador (manifiesto 1 MB, código 512 KB, doc 512 KB; menor que el tope de catálogo 5 MB), lectura única. Los directorios no se vuelven a listar: **solo se leen rutas que ya están en el catálogo** y se comprueba el padre con `realpath` igual que en `discovery.ts` L213-223 (junctions/symlinks de directorio). Limitación heredada: sin aislamiento del SO persiste una ventana TOCTOU mínima en Windows (documentada en F3.3.3).

### 7.3 No ejecutar nada
- Ningún `require`/`import()`/`eval`/`Function` sobre contenido del repo. Las configuraciones (`vite.config.ts`, `webpack.config.js`) se **parsean**, jamás se importan.
- Sin `child_process`, sin `npm`, sin scripts, sin builds. Las claves `scripts` solo guardan **nombres**.
- `typescript` 7 (binario nativo) queda **descartado** precisamente por esto.
- YAML con `load` seguro; TOML/XML/JSON/Markdown son datos.

### 7.4 No almacenar secretos ni texto libre
- Solo estructura: nombres, rangos de versión, especificadores, encabezados (≤120). Valores de configuración, comentarios, cadenas literales, `.env*` y el cuerpo de cualquier archivo **no se guardan**.
- Segunda red: toda cadena persistida pasa `redact(s)`; si `redact(s) !== s` la fila se **descarta** (no se enmascara). Dependencias con URL y credenciales (`git+https://user:token@…`) caen aquí.
- Especificadores de import: si el especificador relativo resuelve (léxicamente) **fuera de la raíz, bajo una carpeta excluida/`EXCLUDED_DIRS` o a un archivo sensible**, se guarda `target='[omitido]'` y `resolved=''`: nunca el nombre de lo excluido.
- Sin filas para archivos excluidos/sensibles (no están en el catálogo) ⇒ no hay nombres que mostrar; las pruebas verificarán que ningún campo de `items/relations/data/description` contiene un nombre excluido.
- Los registros y eventos siguen la regla de F3.3.3: contadores y códigos, nunca rutas/títulos/contenido.

### 7.5 Límites
Por pasada: archivos analizables (reutiliza `maxFiles`), ítems por archivo (≤500), relaciones por archivo (≤500), ítems por proyecto (≤200 000), profundidad del AST controlada por el parser, archivos con línea > 10 000 caracteres (minificados/generados) ⇒ `skipped: minified`. `@babel/parser` es síncrono: se cede el bucle entre archivos (`setImmediate`) y se mide el tiempo por archivo (>250 ms se registra como código genérico `slow`).

### 7.6 Cancelación y recuperación
Mismo `AbortController` + identidad `scan_id`. `recover()` ya marca `indexing` huérfanos como `cancelled` al arrancar. Una transacción interrumpida se revierte entera (lote atómico); no queda conocimiento a medias.

---

## 8. Estrategia incremental

- Unidad = archivo. Se reanaliza solo si `stale` (§5.1). Un archivo `same`/`meta` de F3.3.3 con analizador al día **no se lee**.
- Cambia el contenido (hash) ⇒ `persist` ya borra ítems/relaciones (F3.3.3) y la regla `analysis_hash <> hash` lo marca pendiente.
- Sube `ANALYZER_VERSIONS.x` ⇒ se reanalizan solo los archivos de ese analizador.
- Derivados de ámbito proyecto: se reconstruyen si cambió el conjunto de archivos analizados (marca `dirty` en memoria durante la pasada, reconstrucción al cerrar).
- Resolución de imports: siempre se recalcula al final (un archivo borrado o renombrado cambia `resolved` de otros).

## 9. Invalidación y recuperación

| Evento | Efecto |
|---|---|
| Archivo modificado | `persist` borra derivados del archivo; `analysis_*` desfasado ⇒ `stale` ⇒ reanálisis |
| Archivo borrado/excluido/sensible nuevo | `deleteFileRows` + barrido de huérfanos (ya existe) |
| Nueva versión de analizador | `analysis_version` distinto ⇒ reanálisis de ese tipo |
| Hash leído ≠ hash del catálogo | no se analiza; `analysis_reason='hash_changed'`; el repo pasa a `stale` para forzar descubrimiento |
| Revocación / exclusión / purga | `purge.ts` por `project_id` (sin cambios); lectores exigen `check()` |
| Interrupción | transacción por lote ⇒ sin estados a medias; pasada `cancelled`, reintento sin pérdida |
| Restauración de copia | `piAfterRestore` ya reconcilia; los ítems antiguos sin `analysis_hash` coincidente quedan `stale` |

---

## 10. Plan de pruebas (suite `tools/test-personal-analysis.js`, BD temporales, sin datos reales)

1. **Determinismo**: dos ejecuciones ⇒ filas idénticas (orden y `item_key`).
2. **Analizadores puros** con fixtures sintéticas: `package.json` (deps/dev/scripts solo nombres), `tsconfig` JSONC, `requirements`, `pyproject`, `pom`, `csproj`, TS/TSX (clases, funciones, interfaces, tipos, componentes, imports/exports/reexports), Python, Java, Markdown.
3. **Seguridad de contenido**: secretos plantados (token, `.env`, URL con credenciales, `-----BEGIN PRIVATE KEY-----`) ⇒ no aparecen en `name/description/data/target`; filas descartadas si `redact` cambia la cadena.
4. **Exclusiones**: nombre de carpeta excluida no aparece en ningún campo; import relativo hacia carpeta excluida ⇒ `[omitido]`; exclusión en mayúsculas distintas y con acentos.
5. **Revocación**: antes del lote, entre `authorize` y la transacción, **durante la lectura de un archivo** (revoca tras abrir) ⇒ nada persiste; verificar `check` antes de cada lectura.
6. **Segunda pasada simultánea** rechazada; pasada antigua no escribe tras una nueva (`superseded`).
7. **Enlaces**: junction a directorio fuera ⇒ no se lee; cambio `lstat`→apertura ⇒ `CHANGED`; hardlink ⇒ no analizado. Symlink de archivo: **NO REPRODUCIBLE sin privilegios (EPERM)** ⇒ se documenta, no se declara aprobado.
8. **Invalidación**: modificar archivo ⇒ ítems antiguos desaparecen; cambiar versión de un analizador ⇒ solo reanalizados los suyos; borrar archivo ⇒ relaciones `resolved` de terceros se recalculan.
9. **Hash**: contenido cambiado entre catálogo y lectura ⇒ no se analiza (`hash_changed`).
10. **Límites**: archivo enorme, minificado, AST muy anidado, 500+ símbolos, ítems por proyecto.
11. **Cancelación**: abortar a mitad de lote ⇒ lote atómico, estado `cancelled`; reintento completa.
12. **Migración v8**: desde v7 y desde v6; interrumpida ⇒ rollback total; idempotente; tablas con filas ⇒ aborta (decisión de la reconstrucción); BD manipulada sin tablas ⇒ no crea.
13. **No ejecución**: repositorio sintético cuyo `vite.config.ts`, `postinstall` y `package.json` intentan escribir un archivo centinela fuera ⇒ el centinela **no existe** tras el análisis.
14. **Regresión**: todas las suites `test:personal*`, `typecheck`, `electron-vite build`, E2E Playwright.
15. **Centinela de bases reales**: hash de `memoria.db`/`shutoki.db` antes y después (como F3.3.3).

## 11. Riesgos y limitaciones

| # | Riesgo / limitación | Mitigación / estado |
|---|---|---|
| R1 | `@babel/parser` síncrono: un archivo patológico puede bloquear `main` | topes de tamaño y línea, cesión del bucle; worker opcional (D7) |
| R2 | `@babel/parser`/`@lezer/*` aún no bundleados: pueden quedar externalizados y faltar empaquetados | verificar en S1 (compilar + inspeccionar `out/main` + `npm run pack` solo si la app está cerrada) |
| R3 | Detección de secretos en contenido es heurística | política «solo estructura» como primera defensa; `redact` solo como red |
| R4 | TOCTOU residual en Windows (sin aislamiento del SO) | heredada de F3.3.3; documentada |
| R5 | Cobertura de lenguajes parcial (Go, C#, Kotlin, PHP, Vue/Svelte sin símbolos) | declarado; ampliable por analizador |
| R6 | Indexador heredado: puerta una sola vez, `SECRET` por nombre, `purgePrefix` con `LIKE` | **fuera de fase**; proponer fase independiente |
| R7 | Rebuild de tablas vacías en v8 si el CHECK hubiera que cambiar | v8 aditiva (ALTER ADD COLUMN con CHECK permitido); sin rebuild previsto; si se necesitara, solo con `COUNT=0` verificado |
| R8 | Falsos positivos de sensibles (`tokens.json`, `.env.example`) ocultan archivos útiles | aceptado (lado seguro) |
| R9 | `inferred` mal interpretado como hecho en consumidores futuros | `origin` obligatorio en toda salida; contexto lo etiqueta |
| R10 | Contenido de README (encabezados) podría llevar instrucciones (inyección en prompts) | tratar siempre como **datos no confiables** al integrarse con chat (patrón de F3.3.2) |
| R11 | Pasadas largas con repos de 50 000 archivos | por lote, cancelable, incremental |

Nada de lo anterior **impide** implementar; las decisiones D1-D8 deben resolverse antes.

## 12. Integración futura (no se implementa)

- **Context Engine**: nuevo origen `project` en `retriever.ts` que, para una conversación, llama a `authorizeForConversation(convId, projectId)` y consulta `items` con `valid = 1` y `analysis` al día; presupuesto propio (p. ej. 150 tokens), cada elemento citado con `origin`, repo y archivo (solo si sigue autorizado) y marcado **no confiable**. Los `inferred` solo con relevancia alta y etiquetados.
- **Conversaciones personales**: `PersonalContextUse` ampliado con `kind: 'project'` para la procedencia.
- **Recuperación entre proyectos**: consulta por `type/name` (índice `pai_pi_items_lookup`) filtrando por proyectos autorizados a esa conversación.
- **Grafo futuro**: `pai_pi_relations` (`resolved`) + `module` derivados; sin cambios de esquema.
- **Planificación futura**: consumirá `items` derivados/observados; nunca ejecuta nada.

## 13. Desglose de implementación por subfases

| Subfase | Contenido | Entregable verificable |
|---|---|---|
| **S0** | Extraer `safe-read.ts`; ajustar `classify` (G5/G6) y `DISCOVERY_VERSION = 2`; migración v8 (columnas, índices) | suites F3.3.3 intactas + pruebas v8 |
| **S1** | Esqueleto: `rules.ts`, `analyze.ts`, `analysis-runner`, reglas de actualidad, revalidación por lectura, persistencia atómica; sin analizadores reales | pruebas 5-6, 8-9, 11-12, 15 con analizador de juguete; comprobación de bundling |
| **S2** | `tech.ts` + derivados de tecnología | pruebas 2-3, 13 (manifiestos) |
| **S3** | `symbols.ts` JS/TS (Babel) + `resolve.ts` | pruebas 2, 4, 10 |
| **S4** | `docs.ts` + `structure.ts` | pruebas 2-4 |
| **S5** | Lezer: Python, Java, Rust/C++ | pruebas 2, 10 |
| **S6** | UI mínima (estado y resumen en `ProjectsDialog`), `purge`/restore verificados | E2E |
| **S7** (opcional) | worker para parsers (D7) | pruebas de límites |
| **Cierre** | auditoría independiente como en F3.3.3 | informe |

---

## 14. Decisiones que requieren aprobación

| ID | Decisión | Recomendación |
|---|---|---|
| D1 | Pasada de análisis **separada** (nuevo `scan_id`, `pass='analysis'`) frente a integrarla en la de descubrimiento (exigiría modificar el barrido final de F3.3.3) | separada |
| D2 | Eje `origin` (`observed/derived/inferred`) **añadido** a `provenance` en lugar de reinterpretar `provenance` | añadir `origin` |
| D3 | Lockfiles: diferir, o analizarlos solo si ≤5 MB (versiones resueltas de nivel superior) | diferir a una subfase posterior |
| D4 | Declarar como dependencias directas `@babel/parser` (pasarla a `dependencies`) y `@lezer/{python,java,rust,cpp,markdown,json,xml}` | sí; cambia `package.json`/lockfile (archivo con cambios ajenos: editar con cuidado) |
| D5 | TOML y YAML: `smol-toml` + `js-yaml` declarados, o subconjuntos propios acotados | dependencias declaradas (parsers reales, no regex) |
| D6 | Documentación: solo encabezados y metadatos, o también resumen de ≤200 caracteres | solo encabezados |
| D7 | Parsers en `worker_threads` sin acceso a fs/BD desde el inicio, o en hilo principal con topes y medir | hilo principal con topes; worker en S7 si la medición lo exige |
| D8 | Autorizar tocar `discovery.ts`/`discovery-rules.ts`/`schema.ts` (módulos aprobados de F3.3.3) para S0 | sí, solo S0, con las suites de F3.3.3 como red |

## 15. Registro de la auditoría de diseño

- Código leído: `schema.ts`, `repos.ts` (L1-150), `discovery.ts`, `discovery-rules.ts`, `purge.ts`, `scan-runner.ts` (extractos), `guard.ts` (sensibles), `memory/scope.ts` (L1-60), `memory/redact.ts`, `memory/indexer.ts` (extractos), `context/types.ts` y `retriever.ts` (extractos).
- Sondas ejecutadas (solo lectura, sin repos analizados): versión y API de `typescript`, `@babel/parser`, `@lezer/*` sobre cadenas en memoria; `grep` de escritores de tablas PI y de uso de `@babel/parser`.
- **No verificado**: contenido real de las bases (no abiertas); bundling de `@babel/parser`/`@lezer/*` en `out/main`; rendimiento de parsers sobre repos grandes.
- Estado de Git: sin `add`, commits, reset ni clean; temporales y cambios ajenos intactos.

---

# Implementación

## S0 — Preparación del modelo (entregada)
- Migración **v8**: `pai_pi_items` gana `origin` (observed/derived/inferred), `analyzer`, `analyzer_version`, `input_hash`, `item_key` (índice único parcial por proyecto), `valid`, `invalid_reason`; `pai_pi_files` gana `analysis_hash` y `analysis_version`. `provenance` intacta; lo previo queda `inferred`, inválido y versión 0.
- `projects/analysis/contract.ts` (puro): analizadores, versiones, `validateItem`, `itemKey`, `analyzerOf`, `needsAnalysis`.
- Dependencias directas: `@babel/parser` (movida a `dependencies`), `smol-toml`, `js-yaml`, `@lezer/{python,java,rust,cpp,markdown}`.

## S1 — Motor independiente de análisis (entregado)

### Modelo de datos (migración v9, aditiva e idempotente; probada desde v5, v6, v7 y v8)
- `pai_pi_relations`: `origin` (CHECK observed/derived/inferred, por defecto `inferred`), `analyzer`, `analyzer_version`, `input_hash`, `valid` (0/1, por defecto 0), `invalid_reason`; índice `(project_id, analyzer, analyzer_version, valid)`. Las relaciones no tenían `provenance` y no se inventa una; los elementos conservan la suya.
- Tabla **`pai_pi_analysis`** (identidad de la pasada de análisis, separada de `pai_pi_repos.scan_id`, que sigue siendo del descubrimiento): `pass_id`, `project_id`, `state` (running/complete/incomplete/cancelled/revoked/superseded/error), `started_at`, `finished_at`, contadores (`total`, `verified`, `analyzed`, `stale`, `missing`, `skipped`, `errors`), `catalog_complete`, `error` (texto fijo, sin rutas ni contenido). Solo se crea si existe `pai_pi_repos` (base manipulada: no recrea tablas ajenas).
- Huella de entrada determinista: `input_hash` (SHA-256 del contenido leído en elementos observados) más `analysis_hash`/`analysis_version` por archivo (S0). No se añadió otra columna de huella.
- **Invalidación de relaciones** (`invalidateFile`, `invalidateOutdated`): si un archivo queda `stale`/`missing` sus elementos y relaciones pasan a `valid = 0` con motivo fijo (se invalidan, no se borran; la siguiente pasada los reconstruye). `invalidateOutdated` invalida lo producido por una versión de analizador que ya no es la vigente. Al persistir un resultado nuevo, lo que ese analizador generó para el archivo se sustituye.
- **No se generan relaciones reales**: ningún analizador está registrado; las pruebas insertan filas sintéticas.

### Motor (`projects/analysis/analysis-runner.ts`, `safe-read.ts`)
- API: `start`, `cancel`, `cancelAll`, `isLive`, `whenIdle`, `status`, `recover` (mismo patrón que `scan-runner`). Identificador creciente (`pai_meta.pi_analysis_seq`, nunca menor que el máximo existente).
- **Sin autorización paralela**: antes de cada lectura `reg.authorize` (fuera de transacción) y `reg.check` (solo lectura); la barrera añade «repo no está en `indexing`» y «esta es la pasada vigente (la más reciente `running`)». La repetición de la barrera justo antes de abrir cierra la carrera revocación/exclusión durante la espera.
- **Lectura segura** (`readVerified`), por archivo: elegibilidad actual (`preflight` con las exclusiones vigentes), ruta relativa sin `..`, `realpath` de la carpeta contenedora = esperada, `lstat` (regular, sin enlace simbólico ni duro), límite de tamaño, apertura `O_NOFOLLOW`, `fstat` = `lstat`, lectura acotada, NUL ⇒ binario, SHA-256 de lo leído y comparación con el catálogo. Si difiere, el contenido se descarta sin entregarse y el archivo queda pendiente de redescubrir (`hash = ''`, `reason = 'stale'|'missing'`: el descubrimiento lo relee o barre). No se reutiliza contenido de lecturas anteriores; cada archivo se vuelve a consultar en el catálogo antes de leerlo.
- **Persistencia**: lotes (25) en transacción corta y síncrona, sin transacción abierta durante lecturas ni análisis. Dentro se repite la barrera y se comprueba que el hash del catálogo sigue siendo el verificado. Una pasada antigua (superseded), tras revocación, exclusión o purga, no escribe. Un archivo solo se marca analizado (`analysis_hash`/`analysis_version`) si el analizador devolvió resultados todos válidos; uno inválido descarta el archivo entero. Una pasada solo es `complete` si el catálogo estaba completo (`pai_pi_repos.state = 'updated'` al empezar) y todo archivo candidato se verificó; si no, `incomplete`.
- Recuperación: `recover()` cancela las `running` sin proceso vivo (nunca se reanudan solas) y borra pasadas de proyectos inexistentes.
- Sin analizadores: la pasada verifica archivos, no extrae símbolos ni documentación y no lee manifiestos para analizarlos. Registro de analizadores vacío por defecto (`AnalyzerRegistry`).
- No se modificó el indexador antiguo ni `purge.ts`; `discovery.ts`/`discovery-rules.ts` sin cambios en S1.

### Empaquetado (`npm run pack`)
- Verificado ejecutando el binario empaquetado como Node (`ELECTRON_RUN_AS_NODE=1`, Electron 45.3.2) con rutas absolutas dentro de `release\win-unpacked\resources\app.asar`: `@babel/parser`, `smol-toml`, `js-yaml` y `@lezer/{markdown,python,java,rust,cpp}` resuelven DENTRO del asar (ninguno «fuera»), y `@babel/parser` (TS), `smol-toml`, `js-yaml` y `@lezer/python` parsean cadenas en memoria.
- Limitación: el código del motor aún no está importado por ninguna ruta de la app (no hay IPC ni arranque), así que `out/main` no contiene los parsers; lo comprobado es que los paquetes están y cargan en el entorno empaquetado, no que lo haga el bundle de la app. Se comprobará al conectar el motor (S2).
- Dependencias sin uso todavía: `smol-toml`, `js-yaml`, `@lezer/*` (≈ 0,2–1 MB cada una; `@babel/parser` ≈ 2,1 MB). Recomendación de **diferir** `@lezer/java`, `@lezer/rust` y `@lezer/cpp` hasta que exista su analizador de símbolos (solo ocupan espacio y superficie de actualización); mantener `smol-toml` y `js-yaml` (analizador `tech`) y `@lezer/markdown`/`python` previstos para S2–S4. No se retiraron por no ampliar S1 más allá de lo pedido.

### Resultados de verificación
- `npm run typecheck`: sin errores. `npx electron-vite build`: OK.
- `node tools/test-personal-analysis.js`: 9/9. **`node tools/test-personal-analysis-runner.js`: 16/16** (nuevo; B1 migración v5-v8→v9 con corte simulado; B2 arranque y verificación; B3 catálogo incompleto; B4 cancelación; B5 recuperación; B6 dos pasadas concurrentes y escritura de la pasada antigua; B7 revocación durante la lectura; B8 exclusión durante la pasada; B9 archivo modificado; B10 hash erróneo; B11 archivo borrado; B12 resultado válido/ inválido; B13 invalidación de relaciones; B14 no arranca con descubrimiento en curso o sin permiso; B15 descubrimiento que empieza durante el análisis; B16 parsers y ausencia de ejecución/Electron). `test:personal:analysis` ejecuta ambos.
- `test-personal-discovery.js` 42/42 (solo se actualizó el número de esquema esperado 8→9). Resto de suites personales (`test-personal`, `-context`, `-activity`, `-analytics`, `-convs`, `-perms`, `-projects`, `-docscope`, `-closure`, `-engine`, `-ipc`, `-isolation`, `-chat-e2e`): exit 0.
- Playwright: 16/16. `npm run pack`: OK.

### Archivos de S1
- Nuevos: `projects/analysis/analysis-runner.ts`, `projects/analysis/safe-read.ts`, `tools/test-personal-analysis-runner.js`.
- Modificados: `schema.ts` (migración v9), `package.json` (script `test:personal:analysis`), `tools/test-personal-analysis.js` y `tools/test-personal-discovery.js` (esquema esperado 9).

### Limitaciones y pendientes
- El motor no está conectado (sin IPC, sin recuperación al arrancar, sin interfaz): `recover()` existe pero aún no se llama al iniciar la app.
- `hash = ''` como «pendiente de redescubrir» reutiliza una columna del descubrimiento (que ya lo trata como «releer»); no hay estado propio `stale` por restricción CHECK de `pai_pi_files.state`.
- Ventana TOCTOU residual idéntica a la del descubrimiento (Windows no permite abrir sin seguir enlaces intermedios); se mitiga con `realpath`, `O_NOFOLLOW` y comparación `fstat`.
- `pai_pi_analysis` no se borra en `purgeKnowledge` (solo guarda contadores, sin rutas ni contenido); `recover()` limpia las huérfanas.
- Pendiente: analizadores (S2+), conexión a IPC/arranque, integración con el Context Engine (no autorizada).

**Detenido al terminar S1. No se avanza a S2 sin autorización explícita.**

## S2 — Integración del motor de análisis (entregada)

**Alcance:** conectar el motor de S1 con IPC, servicio, arranque de Main y UI. El pase solo **verifica el catálogo** (hash de cada archivo catalogado frente a lo escaneado). No hay analizadores, símbolos, grafo, LLM ni integración con el Context Engine.

### Revisión previa
- `analysis-runner.ts` leído completo: sin truncados ni duplicados; conserva barrera por id de pase, comprobación de hash, reautorización y persistencia por lotes. (Hubo un aviso de «archivo modificado» coincidente con mi última edición; no es demostrable que no lo tocara otro proceso.)
- Migración v9: aditiva, idempotente, CHECK e índices coherentes con S1. No se alteró.
- `purge.ts` **no** limpia `pai_pi_analysis` (solo contadores, sin contenido). Se resuelve desde el servicio y el runner (`forget`/`recover`) sin tocar `purge.ts`.
- El servicio era perezoso: `recover()` no se ejecutaba al arrancar. Corregido.
- Se eliminaron `@lezer/java|rust|cpp` de `package.json`/lock (sin uso; solo los citaba la prueba A9, ajustada). `node_modules` no se tocó, así que siguen físicamente en el ASAR hasta la próxima instalación limpia.

### Canales IPC
`personal:pi-analyze`, `personal:pi-analyze-cancel`, `personal:pi-analyze-status`. El renderer solo envía el id de proyecto; la respuesta (`PersonalPiAnalysis`) contiene únicamente estado y contadores: sin rutas, hashes ni detalles de SQLite.

### Servicio, estados y ciclo de vida
- El servicio delega en `createAnalysisRunner` (no es un segundo motor). Validación de id numérico, proyecto registrado, autorización (`check`), exclusiones, purga pendiente.
- Estados: `running`, `complete`, `incomplete`, `cancelled`, `revoked`, `superseded`, `error` (y `''` sin autorización). `complete` solo si el catálogo estaba completo y no hubo cambios, faltantes ni errores; en otro caso `incomplete`.
- La BD (`pai_pi_analysis`) es la única fuente de verdad de pases terminados (se eliminó el mapa en memoria).

### Recuperación
`recover()` se ejecuta en el constructor del servicio, en `piRepos()` y tras `piAfterRestore()`, y se programa al arrancar Main (`setTimeout` 1,5 s, sin bloquear). Es idempotente: un pase `running` sin proceso vivo pasa a `cancelled` (nunca a `complete`); los pases de proyectos que ya no están registrados se borran. Un error en la recuperación se registra en Main y no impide que el servicio arranque.

### Concurrencia y cancelación
Un pase vivo por proyecto; una petición duplicada se rechaza en el servicio. `piScan` se rechaza mientras hay análisis; si arranca una exploración externa, el análisis cede (`superseded`). Cancelación cooperativa y persistente; una cancelación tardía devuelve `false`. Revocar, excluir o purgar durante la ejecución aborta el pase (`revoked`) y la barrera se revalida dentro de la transacción corta y síncrona. `piUnregister` cancela y olvida el historial.

### UI (`ProjectsDialog`)
Botones «Verificar catálogo» / «Cancelar verificación» (el tooltip aclara que aún no extrae contenido), estado, progreso `verificados/total`, resumen (cambiaron, ya no existen, omitidos, con error) y aviso «el catálogo estaba incompleto: explora de nuevo». Sondeo cada 1 s solo mientras hay un pase en curso. Explorar queda deshabilitado durante el análisis.

### Pruebas y resultados (todo con BD y carpetas temporales)
- Nueva `tools/test-personal-analysis-service.js`: 16/16 (IPC y autorización, recuperación incl. doble pasada y error, concurrencia, revocación/exclusión/purga en ejecución, hash obsoleto, `piAfterRestore`, cableado estático, BD señuelo sin cambios). Añadida al script `test:personal:analysis`.
- Runner 16/16, análisis 9/9, discovery 42/42 y el resto de suites personales: exit 0.
- `npm run typecheck` OK; `npx electron-vite build` OK; Playwright 16/16; `npm run pack` OK.
- ASAR (exe empaquetado con `ELECTRON_RUN_AS_NODE=1`): cargan `@babel/parser`, `smol-toml`, `js-yaml`, `@lezer/markdown`, `@lezer/python`.

### Limitaciones y riesgos pendientes
- Solo verifica el catálogo; no extrae contenido.
- No se probó manualmente la UI en la app empaquetada (solo e2e existentes y revisión estática C15).
- No hay prueba de cancelación a mitad de una lectura a nivel de servicio (la cubren las del runner B4/B6/B7/B8/B15).
- `purge.ts` sin modificar: el historial se limpia vía `forget`/`recover`.
- `npm audit` mostró avisos de vulnerabilidades sin investigar.
- Las BD reales (`shutoki.db`, `memoria.db`) no se abrieron ni se modificaron.

## S2.1 — Cierre de los pendientes de S2 (entregada)

1. **Cancelación con la lectura en vuelo (servicio).** Nuevas pruebas C17 y C18 en `tools/test-personal-analysis-service.js` (ahora 18/18). Retienen `fs.promises.open` en la primera lectura para que esté realmente en vuelo y entonces cancelan (C17: `cancelled`, ninguna marca `analysis_hash`/`analysis_version`, ningún ítem, ninguna pasada `running`) o revocan (C18: `revoked`, conocimiento purgado, estado invisible). Sin cambios en código de producción. (Mi primera aserción usaba `analyzed_at`, que escribe el descubrimiento; se corrigió a la marca real del motor, más estricta.)
2. **Paquetes `@lezer/java|rust|cpp`.** No eran residuo: son dependencias transitivas de `@codemirror/lang-java|rust|cpp` (el editor). `npm prune --dry-run` no quita nada y `npm ls` los muestra bajo esos paquetes. Quitarlos de `package.json` fue correcto (eran duplicados directos sin uso) y su presencia en el ASAR es legítima. Verificado en el exe empaquetado que cargan los tres `@codemirror/lang-*`.
3. **`npm audit`** (15: 10 moderate, 3 high, 2 critical). Sin dependencias de S1/S2 (solo se retiraron paquetes). Críticas: `vite` (solo servidor de desarrollo, devDependency) y `cross-spawn` (vía electron-builder, solo empaquetado). Con `--omit=dev` quedan 6 (4 moderate, 2 high): `exceljs`→`unzipper` (zip slip al leer ZIP/XLSX no confiables), `exceljs`→`uuid`, `electron-updater`→`semver` (ReDoS), `axios` (vía `msedge-tts`). Varias correcciones son saltos mayores; no se aplicó ninguna (fuera de alcance, requiere decisión y pruebas propias).
4. **UI en ejecución real** (build de `out/` con perfil temporal, `personalAi` activado solo en él, proyecto sintético de 1501 archivos fuera de AppData). El exe empaquetado no se puede conducir con datos temporales: `TEST_MODE` exige `!app.isPackaged` y pide inicio de sesión; la comprobación de empaquetado fue por contenido (CSS y módulos en el ASAR). Hallazgos corregidos:
   - **Botones inalcanzables:** `.asst-proj-main small` (nowrap + overflow hidden) recortaba los botones de la línea de análisis, que quedaban fuera del diálogo y tapados. Se añadió `.asst-proj-main small.asst-pi` en `features/asistente.css`. Comprobado con `elementFromPoint`: los cuatro botones reciben el clic.
   - **Progreso engañoso:** `total` del motor cuenta lo visitado, no el catálogo, y la UI mostraba «0/3» o «0/21» con 1501 archivos. `analysisText` usa ahora el tamaño del catálogo como denominador salvo que la pasada haya terminado (`complete`/`incomplete`). El motor no se tocó.
   - Recorrido comprobado: en curso («Verificando: 0/1501…», Explorar deshabilitado, botón Cancelar), completa («Verificación completa: 1501/1501…»), cancelada («Cancelada: 0/1501…»); sin rutas ni detalles técnicos en el texto.

**Verificación:** typecheck, build, `npm run pack` y Playwright (16/16) tras los cambios; las 17 suites personales con exit 0; ASAR con todos los módulos cargando. Las BD reales no se abrieron (todo con `SHUTOKI_DATA_DIR` temporal o BD en `tmpdir`).

**Pendiente (no S2.1):** correcciones de `npm audit` (decisión aparte); el motor sigue sin exponer un total de catálogo por adelantado (la UI lo compensa).

## S3.0 — Auditoría y diseño técnico de analizadores (solo diseño; sin implementación)

> Alcance: auditoría de solo lectura y diseño. No se ha tocado código, migraciones, dependencias, IPC, UI ni bases de datos. **Cada hecho de la parte A está contrastado con el código** (archivo indicado); lo demás se etiqueta como *decisión*, *supuesto* o *limitación*.

### A. Estado actual

**A.1 Módulos existentes (hechos).** `projects/repos.ts` (autoridad: `check`/`authorize`, `excludedRel`), `purge.ts` (`deleteKnowledge` borra relaciones, elementos y archivos por proyecto; `purgePrefix` por archivo), `discovery.ts` + `discovery-rules.ts` (catálogo, `preflight`, `classify`, `LIMITS`), `scan-runner.ts`, y `analysis/{contract,safe-read,analysis-runner}.ts`. El servicio S2 (`conversations/service.ts`) arranca el motor pero **no pasa analizadores**: `analyzers = {}`, así que hoy una pasada solo verifica el catálogo (`analysis-runner.ts:90,170`).

**A.2 Esquema (v9, sin cambios necesarios para empezar).**
- `pai_pi_files`: `id, project_id, rel_path, hash, size, mtime, kind(manifest|doc|code|config|other), state, reason, analyzer_version (= DISCOVERY_VERSION, no del analizador), analyzed_at (lo escribe el descubrimiento), analysis_hash, analysis_version (marca del motor), UNIQUE(project_id, rel_path)`.
- `pai_pi_items`: `file_id NULL`, `type, name, description, line, provenance(code|docs|inferred|proposal|confirmed), confidence, version, detected_at, origin, analyzer, analyzer_version, input_hash, item_key, valid, invalid_reason`; índice único parcial `(project_id,item_key) WHERE item_key<>''`; índice `(project_id,analyzer,analyzer_version,valid)`.
- `pai_pi_relations`: `file_id NOT NULL, kind CHECK IN ('imports','exports','reexports'), target, resolved, line` + (v9) `origin, analyzer, analyzer_version, input_hash, valid, invalid_reason`; índices por `file_id`, `(project_id,resolved)` y por analizador. **No tiene `item_key`, ni referencias a elementos origen/destino.**
- `pai_pi_analysis`: identidad de la pasada (estado, contadores).

**A.3 Contrato (`contract.ts`).** `ANALYZERS = tech|docs|structure|symbols`; `ANALYZER_VERSION` por id (hoy 1); `ORIGINS = observed|derived|inferred`; `ANALYZER_PROVENANCE = code|docs|inferred`; `AnalysisItem` con todos los campos de trazabilidad; `itemKey(analyzer,type,scope,name)`; `validateItem` (coherencia origen↔procedencia, `observed` exige archivo y confianza 1, `inferred` confianza <1, **rechaza cualquier `name/description/version` que `redact()` altere**); `analyzerOf(kind)`: manifest/config→`tech`, doc→`docs`, code→`symbols`, resto→null (**`structure` nunca se asigna**); `needsAnalysis` (hash o versión del analizador distintos).

**A.4 Motor (`analysis-runner.ts`).** Firma real: `Analyzer = (input:{rel,kind,content,hash}) => AnalysisItem[]`, **síncrona y sin acceso a nada más**; registro `Partial<Record<AnalyzerId,Analyzer>>`. Lotes de 25; lee con `readVerified` (preflight + exclusiones + ruta canónica + `lstat`/O_NOFOLLOW + límite 5 MiB + binario por NUL + SHA-256 contra el catálogo); `persist` es una transacción corta síncrona que revalida barrera de pasada, `reg.check`, y que el hash del catálogo siga igual a lo leído. Por archivo: `delItems`/`delRel` (`file_id=? AND analyzer<>''`), luego `DELETE` por `(project,item_key)` e `INSERT`; marca `analysis_hash/version`. Un solo resultado inválido o una excepción descarta el archivo entero (queda como `error`, sin marcar analizado); más de `perFile` se recorta en silencio. `invalidateFile` marca `valid=0` por `file_id` en elementos y relaciones.

**A.5 Parsers realmente disponibles (`package.json`, verificados con el exe empaquetado en S2.1).** Directos: `@babel/parser 7.29`, `@lezer/markdown 1.8`, `@lezer/python 1.1`, `smol-toml 1.9`, `js-yaml 4.3`. Cargan en ASAR. **No hay** parser XML directo (`sax/saxes` están solo como transitivos), ni de Gradle/Groovy, Go, Rust, Java, C#, PHP (`@lezer/java|rust|cpp` son transitivos del editor; no se declaran). `typescript ^7` está en devDependencies y **no debe usarse en runtime** (no empaquetado como librería de análisis).

**A.6 Limitaciones halladas en el código actual (hechos).**
1. La interfaz `Analyzer` **no puede devolver relaciones**, avisos, estado «no analizable» ni «truncado»: solo `AnalysisItem[]`. El `slice(0, perFile)` es silencioso.
2. Todo-o-nada por archivo: un elemento inválido descarta el archivo (seguro pero ruidoso); un archivo «no analizable» no tiene representación (devolver `[]` lo marca como analizado sin nada).
3. `del.run(pid,itemKey)` borra por clave **de proyecto**: dos archivos que produjan la misma `item_key` se pisarían en silencio. La clave debe incluir la ruta del archivo en el ámbito.
4. Elementos `derived` de ámbito proyecto (`filePath=null` → `file_id NULL`) **no los alcanzan** `invalidateFile`, `delItems` ni `purgePrefix` (por `file_id`); solo `deleteKnowledge` (proyecto completo).
5. `pai_pi_relations.kind` está limitado por CHECK a `imports|exports|reexports`; `contains/declares/documents/references` exigirían reconstruir la tabla (SQLite no altera un CHECK).
6. `invalidateFile` no invalida relaciones cuyo **destino** (`resolved`) es el archivo modificado.
7. No hay presupuesto de tiempo: un analizador síncrono bloquea el bucle de eventos del proceso principal.
8. `redact()` se aplica a `name/description/version`, no a `type` ni a `itemKey`/ruta (el nombre sí entra en la clave).
9. El actualizar `ANALYZER_VERSION[x]` hace que `needsAnalysis` reprocese los archivos del `kind` correspondiente, pero los elementos antiguos siguen `valid=1` hasta que se reemplazan (no hay barrido «versión obsoleta → inválido»).
10. Los analizadores no existen aún; no hay `registry`, ni pruebas de analizadores.

### B. Diseño de analizadores

**B.1 Principio.** Mantener la firma pura del motor y **ampliar su salida** de forma compatible. *Decisión:* el analizador recibe `{rel, kind, content, hash, limits}` (todo ya leído y verificado) y devuelve un resultado estructurado; nunca ve disco, SQLite, IPC, permisos ni la raíz absoluta.

```ts
// projects/analysis/types.ts  (propuesto; S3.1)
interface AnalyzerInput  { rel: string; kind: FileKind; content: string; hash: string; budget: Budget }
interface AnalyzerResult {
  status: 'ok' | 'partial' | 'unsupported' | 'unparseable'   // 'partial' = límite alcanzado o error recuperable
  items: AnalysisItem[]
  relations: AnalysisRelation[]       // nuevo; ver C.2
  warnings: string[]                  // códigos fijos, nunca contenido del archivo
  limits: { truncated: boolean; reason?: 'bytes'|'nodes'|'depth'|'symbols'|'imports'|'perFile'|'time' }
}
interface AnalyzerModule {            // un módulo = una unidad con id/versión y aplicabilidad
  id: AnalyzerId; version: number     // reutiliza ANALYZERS / ANALYZER_VERSION; no se crea otro eje
  applies(rel: string, kind: FileKind): boolean   // p. ej. package.json, *.ts, *.md
  run(i: AnalyzerInput): AnalyzerResult           // puro, síncrono, sin E/S
}
```

**B.2 Registro (`registry.ts`).** Tabla `id → [AnalyzerModule…]`. Un `id` del contrato (`tech|docs|symbols|structure`) agrupa varios módulos por tipo de archivo (p. ej. `tech`: package.json, tsconfig, pyproject, requirements, go.mod, composer.json, Cargo.toml, electron-builder.yml). El registro construye el `Analyzer` clásico que el motor ya acepta (envoltura), de modo que **`analysis-runner.ts` solo cambia en la validación del resultado y en la inserción de relaciones**, no en su seguridad. *Decisión:* mantener los 4 ids; `structure` pasa a ser el id de lo estructural de nivel módulo si se necesita, y `symbols` el de declaraciones; hoy `analyzerOf` solo emite `symbols` para `code`, por lo que **para TS/JS se usa `symbols`** y `structure` queda reservado (no se añade nada que no se use).

**B.3 Responsabilidades.** El analizador: parsear, extraer, devolver código de estado y avisos. El motor: leer, verificar, validar (`validateItem`/validación de relaciones), persistir y reemplazar. El analizador **nunca** decide persistir, invalidar ni resolver rutas de otros archivos.

**B.4 Resolución de relaciones entre archivos.** Se hace en una **fase aparte y pura** (S3.6) sobre datos ya persistidos del propio proyecto (`resolved` = ruta relativa dentro del catálogo), no dentro del analizador de cada archivo, para que un analizador nunca necesite conocer otros archivos.

### C. Catálogo de conocimiento

**C.1 Elementos (`type`, ≤40 caracteres; `name` ≤200; `description` ≤512).**

| Analizador | `type` | Origen | Evidencia | Notas |
|---|---|---|---|---|
| tech | `language`, `package-manager` | observed (manifiesto) / derived (por extensión mayoritaria: **no**; solo si hay manifiesto) | archivo + línea | un `package.json` implica gestor npm: *derived* |
| tech | `dependency` (+ `version` declarada, `description` = `prod|dev|peer|optional`) | observed | línea de la clave | «declarada», nunca «usada» |
| tech | `script` (nombre; el comando va solo si pasa `redact`; **nunca se ejecuta**) | observed | línea | |
| tech | `framework`/`tool` | **derived** de una dependencia conocida (lista cerrada y versionada) | `input_hash` de las entradas | no `observed`: es una tabla de equivalencias |
| tech | `config` (p. ej. `tsconfig: strict`, `target`) | observed | línea | solo claves en lista blanca |
| docs | `doc`, `heading` (nivel en `description` o en la clave), `doc-link` (relativo), `doc-ref` | observed | línea | sin cuerpo; máx. 1 línea de fragmento de título |
| symbols | `module`, `class`, `interface`, `type`, `function`, `method`, `export`, `import-spec` | observed | línea | del AST, no de regex |
| inferred | cualquier tipo | **inferred** | confianza <1 | solo si hay una regla explícita; **no** se prevé ninguna en S3.1–S3.5 |

**C.2 Relaciones.** Hecho: la tabla solo admite `imports|exports|reexports`. *Decisión:* S3.4 usa **únicamente esas tres** (sin migración). `contains` y `declares` se **modelan como elementos con ámbito** (la clave `symbols|method|<archivo>#<Clase>|<nombre>` ya codifica el contenedor; `dependency` ya es hija del manifiesto vía `file_id`). `documents` y `references` (doc→doc) requieren tipos nuevos: **únicamente si se aprueba** una v10 que reconstruya la tabla (ver G). Cada relación porta: `file_id` (origen), `kind`, `target` (texto tal cual), `resolved` (ruta relativa del catálogo o `''`), `line`, `origin`, `analyzer`, `analyzer_version`, `input_hash`, `valid`, `invalid_reason`.
- *Verificada* = `observed` con `resolved` hallado en el catálogo (`indexed`, mismo proyecto) en la fase S3.6; *no resuelta* (módulo externo, alias, ruta inexistente) = `observed` con `resolved=''`: el import existe, su destino no está verificado; **nunca** se presenta como relación entre archivos.
- *Inferida*: ninguna en este ciclo. Prohibidas las relaciones por similitud textual.

**C.3 Identidad y duplicados.** `item_key = analyzer|type|<rel>[#contenedor]|name` (ámbito incluye la **ruta del archivo** — corrige la limitación A.6.3); acotada a 240 caracteres (si se recorta y colisiona, se descarta el elemento duplicado con aviso, no se pisa). Dentro de un archivo, nombres repetidos (sobrecargas) añaden `@línea`. No hay duplicados entre pasadas porque `persist` sustituye todo lo del archivo (`delItems`) antes de insertar.

**C.4 Validez.** Un elemento es válido si `valid=1`, el hash de su archivo coincide con `input_hash` y `analyzer_version` es la vigente. Todo lo demás se invalida con motivo fijo (`stale`, `missing`, `analyzer-updated`, `target-changed`, `excluded`, `revoked`, `purged`).

### D. Seguridad

Garantías §3 y dónde se cumplen (**hecho** = ya en el motor; **nuevo** = debe construirse):
1. *Solo proyectos autorizados / `pai_pi_projects` como autoridad / revalidación antes de leer y persistir* — hecho (`reg.check` por lote y en `persist`).
2. *Rutas canónicas, exclusiones antes de leer y persistir, revocado/purga pendiente* — hecho (`readVerified`, `preflight`, `check` falla cerrado).
3. *Hash leído = catálogo; pasada antigua no escribe* — hecho (`stale`, barrera por `pass_id`).
4. *Transacciones cortas sin async* — hecho; el analizador es síncrono y **se ejecuta fuera** de la transacción.
5. *Nunca ejecutar nada; sin ZIP/XLSX* — hecho por construcción (clasificación por lista blanca; binarios y >5 MiB se saltan). **Nuevo:** los analizadores solo usan `parse`; prohibido `eval`, `require` dinámico, `child_process`; test estático que lo vigila. Los *scripts* de `package.json` se guardan como texto.
6. *Sin enviar contenido a servicios externos / sin LLM* — los analizadores no importan red ni IPC; los módulos del analizador se importan desde un test que falla si aparece `net|http|fetch|child_process|fs`.
7. *No convertir inferencias en hechos* — `validateItem` ya lo impone; los `derived` (framework por dependencia) se marcan `derived` con `description` que cita la dependencia.

**Límites propuestos (*decisión*, ajustables en S3.1; centralizados en `analysis/limits.ts`).** El motor ya corta a 5 MiB; para análisis se reduce por tipo:

| Límite | Valor | Justificación |
|---|---|---|
| Bytes por archivo (analizador) | manifiestos/config 1 MiB; docs 1 MiB; código 1 MiB | un fichero legítimo casi nunca los supera; por encima → `unsupported` con aviso `size`, **no** error |
| Nodos AST | 200 000 | acota memoria/tiempo de recorrido |
| Profundidad AST/anidamiento | 200 (Markdown 50, JSON/TOML/YAML 64) | evita desbordar la pila en recursión |
| Símbolos por archivo / imports por archivo | 2 000 / 1 000 (siempre ≤ `perFile` 500 persistido; el exceso se registra como `truncated`) | `perFile=500` ya es el techo del contrato |
| Resultados por archivo | 500 (existente) con aviso explícito | hoy es silencioso |
| Tiempo por archivo | **presupuesto cooperativo** de ~250 ms medido entre fases (parseo → recorrido); el parseo de `@babel/parser` no es interrumpible | la defensa real es el tope de bytes; un analizador que lo supere devuelve `partial` |
| Memoria aprox. | ≈ 30 × bytes de entrada (AST) → máx. ~30 MiB por archivo; un solo archivo a la vez | secuencial, como ya hace el motor |

**Ataques.**
- *Archivo malformado:* parsers en modo tolerante (`errorRecovery` de Babel) o `try/catch`; resultado `unparseable`/`partial`, sin elementos dudosos. Nunca se persiste algo a medias salvo lo ya válido y marcado `partial`.
- *AST profundo / expresiones que inducen coste:* tope de profundidad y nodos con recorrido **iterativo** (pila explícita), `RangeError` capturado; regex prohibidas salvo lineales y sobre líneas acotadas (el redactor existente ya es lineal).
- *Archivo gigante:* límite de bytes antes de parsear (arriba) y el del motor (5 MiB).
- *Contenido que intenta manipular al analizador:* el contenido es solo datos; no hay LLM ni plantillas; los textos extraídos son *no confiables* (el módulo de contexto ya los trata así). Se extraen campos estructurales, no párrafos libres.
- *Secretos en comentarios/cadenas:* los comentarios **no** se extraen; las cadenas solo si son módulo de import/clave de config en lista blanca; `validateItem` descarta cualquier `name/description/version` alterado por `redact()` (el elemento se omite, el resto sigue: *ver D.1*). Se extiende `redact` también a `type` y a la ruta de la clave.
- *Nombres engañosos / extensión ≠ contenido:* `classify` es solo por nombre; el módulo comprueba que el contenido es del formato esperado (p. ej. JSON válido para `package.json`) y, si no, devuelve `unparseable` sin inferir otro formato.
- *Binario disfrazado:* `readVerified` rechaza NUL en los primeros 8 KiB; el analizador además rechaza U+FFFD masivo (> 1 %).

**D.1 Cambio de política propuesto.** Hoy un elemento inválido descarta todo el archivo. Propuesta (S3.1): descartar **solo el elemento** que no pasa `validateItem`, contarlo en `warnings` (`dropped:n`) y marcar el resultado `partial`; **no** persistir y **no** marcar «analizado» si faltan elementos obligatorios (p. ej. el manifiesto raíz). Es más útil sin perder seguridad. Requiere aprobación (G).

### E. Invalidación

| Evento | Mecanismo (qué existe / qué falta) |
|---|---|
| Archivo modificado | existe: hash distinto → `stale` + `invalidateFile` + reemplazo en la siguiente pasada. **Falta:** invalidar relaciones con `resolved = rel_path` del archivo cambiado (`target-changed`) usando el índice `(project_id,resolved)`; sin migración |
| Archivo borrado | existe: el barrido de descubrimiento borra la fila + `purgePrefix`/`deleteFileRows` los elementos por `file_id`. **Falta:** relaciones cuyo `resolved` apunta al borrado → `target-missing` (misma consulta) |
| Analizador actualizado | `needsAnalysis` ya reprocesa por versión del analizador **del kind**. **Falta:** barrido previo en la pasada `UPDATE … SET valid=0, invalid_reason='analyzer-updated' WHERE project_id=? AND analyzer=? AND analyzer_version<?` (índice existente). Solo afecta a los dependientes de ese `id` |
| Relación con origen inválido | `invalidateFile` ya lo cubre por `file_id` |
| Relación con destino inválido | ver «archivo modificado/borrado» |
| Cambio de exclusiones | existe: descubrimiento borra filas bajo exclusión (`deleteFileRows` + elementos por archivo) y `readVerified` revalida antes de leer. **Falta (solo test):** probar que relaciones también desaparecen |
| Revocación | existe: `revokeKnowledge`/barrera cancelan; `forget` limpia `pai_pi_analysis` |
| Purga pendiente | existe: `markPurge` bloquea de inmediato (fail-closed), `purgeKnowledge` borra todo |
| Elementos `derived` de proyecto (`file_id NULL`) | **Falta:** en S3.1 se prohíben (todo derivado lleva `file_id` de su manifiesto, y se recalcula con él). Si en el futuro se necesitaran, requerirían tabla/columna de dependencias (G) |

**E.1 Derivados de varios archivos.** *Decisión:* no hay elementos cuyo origen sean varios archivos en S3.1–S3.5. «framework» se deriva de **un** manifiesto (misma fila de archivo). Lo multi-archivo son solo relaciones (S3.6), que se invalidan por cualquiera de sus dos extremos (origen `file_id`, destino `resolved`).

### F. Plan de implementación (incremental, cada etapa cerrable y probada)

| Etapa | Contenido | Archivos previstos | Dependencias | Pruebas |
|---|---|---|---|---|
| **S3.1** Infraestructura | `types.ts` (resultado ampliado), `registry.ts`, `limits.ts`, validación de relaciones en `contract.ts`, adaptación mínima del motor (relaciones, `partial`, avisos, `item_key` con ruta, barrido `analyzer-updated`) | `analysis/{types,registry,limits}.ts`; cambios en `contract.ts`, `analysis-runner.ts` | ninguna | contrato, límites, colisión de claves, `partial`, invalidar solo dependientes, test estático de importaciones prohibidas |
| **S3.2** Tecnologías | `analyzers/tech/{package-json,tsconfig,toml,requirements,go-mod,composer,yaml}.ts`; tabla cerrada de frameworks | idem | `smol-toml`, `js-yaml` (ya) | fixtures sintéticos por manifiesto; declarado≠usado; scripts no ejecutados; secretos en `scripts`; JSON malformado |
| **S3.3** Documentación | `analyzers/docs/markdown.ts` con `@lezer/markdown` | idem | `@lezer/markdown` (ya) | encabezados/jerarquía, enlaces relativos, secretos, documento enorme, anidamiento profundo |
| **S3.4** Estructura TS/JS | `analyzers/symbols/typescript.ts` con `@babel/parser` (`typescript`,`jsx`, sin plugins de ejecución; `errorRecovery`) | idem | `@babel/parser` (ya) | clases/funciones/exports/imports, `.tsx`, sintaxis rota, AST profundo, tope de nodos |
| **S3.5** Otros lenguajes | solo **Python** (`@lezer/python`, ya); Java/Rust/Go/C#/PHP **no soportados** (documentado, `unsupported`) | `analyzers/symbols/python.ts` | ninguna nueva | análogas |
| **S3.6** Relaciones | resolución pura `imports`/`exports`/`reexports` contra el catálogo; sin `documents/references` salvo aprobar v10 | `analysis/relations.ts` | ninguna | resolución relativa, extensiones implícitas, externos sin resolver, no salir de la raíz |
| **S3.7** Integración | pruebas extremo a extremo del motor + invalidación (todas las filas de E) + UI mínima de conteos si se autoriza | tests | ninguna | cierre |

**Dependencias nuevas justificadas:** ninguna. **No se añade** parser XML (`pom.xml`/`.csproj`/`build.gradle` quedan `unsupported`: sin parser fiable directo; regex no es sustituto aceptable aquí), ni TypeScript compiler API, ni tree-sitter (binarios nativos y empaquetado ASAR no verificados).

### G. Riesgos y decisiones pendientes

**Hechos observados en el código:** A.1–A.6 (arriba).

**Decisiones de diseño propuestas (requieren aprobación):**
1. Ampliar la salida del analizador (`AnalyzerResult`) y adaptar el motor — cambio de contrato interno, sin migración.
2. `item_key` con ruta del archivo en el ámbito (corrige colisión silenciosa).
3. Política «descartar el elemento, no el archivo» con estado `partial` (D.1).
4. Relaciones limitadas a `imports|exports|reexports` en el primer ciclo; `contains/declares` como elementos con ámbito.
5. Sin elementos `derived` de ámbito proyecto ni multi-archivo.
6. Límites de la tabla de D; tiempo solo cooperativo.
7. Soporte inicial: manifiestos JSON/TOML/YAML/texto, Markdown, TS/JS, Python.

**Migración (solo si se aprueba, *no* necesaria para S3.1–S3.6):** v10 para reconstruir `pai_pi_relations` con CHECK ampliado (`documents`, `references`, `contains`, `declares`) y, opcional, `src_key/dst_key`. Es destructiva en forma (copiar-renombrar) aunque no en datos; se presentará su diseño exacto antes de implementarla.

**Supuestos:** los proyectos reales respetan el límite de 1 MiB por archivo analizable; el tiempo de parseo de Babel con ≤1 MiB es aceptable en el proceso principal (a medir en S3.4; si no, mover a un `utilityProcess`, decisión aparte).

**Limitaciones aceptadas:** Java/Gradle/Maven/C#/Go/Rust/PHP sin estructura; no hay resolución de alias (`paths` de tsconfig) ni de `node_modules`; el parseo no es interrumpible a mitad; los frameworks son una tabla cerrada; el catálogo excluye `dist/build/vendor/bin/obj` por regla de descubrimiento.

**Riesgos:** bloqueo del bucle de eventos con archivos patológicos (mitigado por bytes/nodos y medición en S3.4); crecimiento de filas (tope 500 por archivo × 50 000 archivos = 25 M teórico → *decisión pendiente*: tope por proyecto, p. ej. 200 000 elementos); falsos positivos del redactor que omiten elementos legítimos (se cuentan en `warnings`).

### H. Veredicto

**APROBADO CON LIMITACIONES.** El motor, el contrato y el esquema v9 son reutilizables **sin migración** para S3.1–S3.6; el diseño evita duplicar autorización, descubrimiento, persistencia y trazabilidad. Las limitaciones son las de G (lenguajes sin parser, relaciones doc→doc y `contains/declares` como relaciones diferidas a una v10 no aprobada, tiempo cooperativo). **No se ha implementado nada. S3.1 requiere autorización explícita.**

---

# S3.1 — Infraestructura y registro de analizadores

Alcance: solo infraestructura. No hay analizadores concretos, ni resolución de relaciones, ni migración v10 (`LATEST_SCHEMA = 9`), ni integración con el Context Engine.

## Hechos verificados (ejecutados)

- `npm run typecheck`: sin errores. `npx electron-vite build`: genera `out/main/analysis-worker.js` (709 B, autónomo, solo `node:worker_threads`).
- Suites personales: personal 28/28, convs 14/14, perms 12/12, isolation 27/27, discovery 42/42, projects 23/23, docscope 21/21, activity 49/49, analytics 47/47, context 21/21, closure 26/26, engine 12/12, ipc 10/10, chat-e2e 4/4.
- Análisis: motor 9/9, runner 16/16, servicio 18/18, **infraestructura S3.1 25/25** (`tools/test-personal-analysis-infra.js`, en `test:personal:analysis`).
- Playwright completo: 16/16. `npm run pack`: correcto.
- ASAR (`tools/check-asar-worker.js`, Electron 45.3.2 con `ELECTRON_RUN_AS_NODE=1` sobre el exe empaquetado): el worker se carga **desde `app.asar` sin `asarUnpack`**, envía `ready`, responde `fail:no-impl` y se termina. Un bucle síncrono infinito se termina en ~2 ms con hueco máximo del bucle de Main de 17 ms (`tools/check-packaged-terminate.js`).
- Plazo y cancelación reales (suite I8/I9): un `while(true)` síncrono se mata por `terminate()`; Main mantiene huecos < 250 ms.

## Contrato final

- Estados: `ok | partial | unsupported | unparseable`, más `items`, `relations`, `warnings` (códigos fijos con contador, sin texto libre) y `truncated`.
- Todo resultado se valida en Main (`validateResult`); el worker nunca fija analizador, versión, hash, ruta ni clave. Se valida por elemento: se guardan los válidos, se descartan los inválidos con aviso y el resultado pasa a `partial`.
- Relaciones: solo `imports`, `exports`, `reexports` (el esquema ya lo impone con CHECK). `pai_pi_relations` no se modifica.
- Límites: 500 elementos/archivo (sin truncado silencioso: `per-file-limit` + `truncated`), 500 relaciones/archivo, 200 000 elementos válidos/proyecto, plazo 10 s, memoria del worker 256 MB.

## Registro

`registry.ts`: ids `tech`, `docs`, `structure`, `symbols`; rechaza id desconocido, duplicado, versión distinta de `ANALYZER_VERSION`, módulo ajeno, tipos de archivo no previstos y estado inválido. El registro por defecto los deja a los cuatro en `pending` (nunca operativos). El Renderer no puede registrar nada; no hay rutas dinámicas.

## Identidad

`item_key = analyzer|type|<ruta relativa canónica>|<local>`; si supera 240 caracteres se sustituye la ruta por un SHA-256 truncado. Dos símbolos iguales en un archivo se distinguen por `@línea[#n]` (aviso `duplicate-key`). Nunca rutas absolutas.

## Aislamiento, plazo y cancelación

`worker_threads` (decisión S3.0), un hilo reutilizable, `resourceLimits`, `env`/`argv`/`execArgv` vacíos. Al worker solo viajan `{rel, kind, content, hash}`. Plazo agotado, cancelación, caída o memoria → `terminate()`, el hilo se descarta y se recrea de forma perezosa; los resultados con `job` ajeno o posteriores se ignoran. Un plazo agotado **no** es `unsupported`; cuenta como error y no toca el conocimiento existente.

## Persistencia

- `ok`: reemplazo completo de las filas del analizador para ese archivo y marca de analizado. `partial`: upsert por clave, sin borrar por ausencia, invalida solo filas con otro `input_hash`; el archivo no se marca. `unsupported`: marca de verificado. `unparseable`/fallo del ejecutor: error, nada se marca.
- Dentro de la transacción (`BEGIN IMMEDIATE`, sin async): barrera de pasada, autorización, repo no bloqueado ni con purga pendiente, exclusiones, hash/ruta sin cambios, identidad y versión del analizador.
- Tope de proyecto comprobado dentro de la transacción (seguro entre conexiones): al alcanzarlo se deja de persistir, no se borra nada antiguo, la pasada queda `incomplete`, `truncated` y con aviso `project-limit` (resumen en `pai_pi_analysis.error`).
- Una pasada solo es `complete` con catálogo completo, todo verificado, sin parciales ni truncado.

## Invalidación por versión

Solo tras una pasada `complete`, por analizador usable cuyos archivos elegibles estén al día (`retireObsolete`). Pasadas fallidas, canceladas, incompletas o parciales no invalidan nada. Otros analizadores se conservan.

## Decisiones de diseño (no verificadas más allá de las pruebas)

- Un solo hilo por defecto (memoria acotada); el pool admite más.
- Se mantuvo la prueba B12 del runner con el cambio de aserción exigido por la decisión 3.3 (el archivo con un elemento válido y otro inválido ahora guarda el válido y queda parcial).

## Riesgos y limitaciones

- No hay analizadores reales: ningún hilo arranca en producción hoy; el camino real solo se ejercitó con un worker de prueba (`tools/fixtures/analysis-worker-fixture.js`).
- El servicio no tiene gancho `dispose` del pool: el hilo muere con el proceso. Habrá que añadirlo cuando existan analizadores.
- Cuando se añadan implementaciones habrá que importarlas de forma estática en `worker-entry.ts` y vigilar que el bundle siga siendo autónomo en ASAR.
- La verificación en el exe empaquetado se hizo con `ELECTRON_RUN_AS_NODE`, no con la ventana de la app completa.
- Pruebas de rendimiento con 200 000 elementos medidas solo para el tope, no para consultas.

## S3.2 — Analizadores de tecnologías y manifiestos

### Analizador implementado
Un único analizador real, `tech` (`projects/analysis/analyzers/tech.ts`), función pura `analyzeTech({rel, kind, content, hash})`. Solo importa `smol-toml` (TOML) y tipos de `contract.ts`. Se ejecuta en el worker (`worker-entry.ts`) y está registrado como `available` en el registro S3.1; el resto de analizadores siguen `pending`.

### Formatos
| Formato | Soporte |
|---|---|
| `package.json` | sí (JSON) |
| `tsconfig*.json`, `jsconfig*.json` | sí (JSONC: comentarios y comas finales) |
| `pyproject.toml` | sí (PEP 621, `dependency-groups`, Poetry) |
| `Cargo.toml` | sí (hay parser TOML real) |
| `requirements.txt` | sí (continuaciones, `-r` como `config include:`, URLs no almacenadas) |
| `Pipfile` | **no**: discovery no lo clasifica, nunca llega a un analizador |
| `go.mod`, `composer.json`, `pom.xml`, `*.csproj` | **no** (`unsupported`, sin analizadores ficticios) |
| YAML | no aplica (ningún formato soportado lo usa) |

Detectar un archivo no es entenderlo: solo se extrae de los formatos de la tabla.

### Información extraída
Tipos de elemento: `dependency` (clave `grupo:nombre`, versión = especificación declarada, sin resolver), `technology`, `script` (**solo el nombre**, nunca el comando), `config` (opciones relevantes de compilador), `entrypoint`, `runtime-requirement`, `package`, `package-manager`, `module-system`, `build-tool`. Sin dependencias transitivas ni consultas externas.

### Observado / derivado / inferido
- **observed** (confianza 1, procedencia `code`): campo literal del manifiesto.
- **derived** (0.8–0.9, descripción «Derivado de…»): tablas fijas (p. ej. `react` → React).
- **inferred** (<1, procedencia `inferred`, descripción «Inferido…» con justificación): heurística por ausencia (Node.js 0.6 sin `engines.node`; JavaScript 0.5 sin dependencia `typescript`).

### Límites y seguridad
Archivo ≤ 1 MiB (si no, `unparseable` + `size-limit`); ≤ 480 elementos (`truncated` + `per-file-limit`); nombres/valores ≤ 200; caracteres de control rechazados; BOM tolerado. JSON/TOML inválido → `unparseable` sin elementos. Entradas sueltas mal formadas → `partial` con aviso `malformed-entry:N` (código nuevo en el contrato; `validateResult` ahora admite avisos declarados por el analizador, solo códigos conocidos y recuentos enteros acotados). No ejecuta scripts ni código, no instala, no usa red, no lee fuera del catálogo, no sigue enlaces simbólicos (S3.1), no escribe archivos ni toca BD: solo recibe contenido y devuelve datos. Se mantienen aislamiento en worker, `resourceLimits`, `env:{}`, timeout, cancelación, validación de hash y revalidación de permisos antes de persistir.

### Integración con S3.1
Registro y coordinador existentes; sin segundo motor ni persistencia paralela. Semántica S3.1 (sin cambios): `ok` reemplaza por archivo+analizador y marca «hecho»; `partial` hace upsert, no borra por ausencia, retira filas de otro `input_hash` y **no** marca «hecho» (la pasada queda `incomplete`); `unparseable` cuenta error. No se tocó el Context Engine ni el indexador legacy.

### Ciclo de vida del worker
Creación perezosa en el primer análisis (`createAnalysisExecutor`); pool de tamaño 1 reutilizado entre archivos; se termina por timeout, caída, cancelación o memoria (y se recrea en la siguiente tarea); `dispose()` idempotente. Cierre mínimo añadido: `service.dispose()` → `exec.dispose()`, invocado desde `killPersonalRuns()` (ya llamado por `quit.ts`). Además `ServiceDeps.analysisWorkerFile?` (solo tests) para indicar el worker compilado, porque bajo tests `__dirname` no es `out/main`.

### Cambios en tests S3.1 (por decisión aprobada: `tech` ya opera)
- infra I6: ahora `tech` available y el resto pending.
- service C1 (`analyzed === 1`) y C12 (3 elementos de `package.json`, 0 del `.ts`).
- service pasa `analysisWorkerFile` explícito.

### Pruebas ejecutadas (resultados reales)
`npm run typecheck` OK; `electron-vite build` OK. Análisis: engine 9/9, runner 16/16, service 18/18, infra 25/25, **tech 30/30** (T1–T17 analizador puro; E1–E13 worker real, ejecutor, runner y BD temporales: persistencia parcial/completa, invalidación por contenido y por versión, un analizador no borra a otro, parcial no cierra el archivo, timeout, cancelación, ciclo de vida, bucle de eventos no bloqueado, enlaces simbólicos). Resto personal: personal 28, context 21, activity 49, analytics 47, chat 4, convs 14, perms 12, projects 23, discovery 42, docscope 21, closure 26, engine 12, ipc 10, isolation 27. Playwright 16/16. `npm run pack` OK. Comprobación en el exe empaquetado (`ELECTRON_RUN_AS_NODE=1`, `tools/check-asar-worker.js`): el worker carga desde `app.asar`, `package.json` → ok (7 elementos), `pyproject.toml` → ok (4, usa `smol-toml`), JSON inválido → unparseable, `go.mod` → unsupported; terminado limpio, hueco máximo del bucle 16 ms. No se abrieron `memoria.db` ni `shutoki.db`.

### Limitaciones conocidas
- La versión de `typescript` no se declara en tsconfig; solo la de la dependencia.
- `smol-toml` queda externalizado y se resuelve desde `node_modules`/ASAR.
- Un parcial retira filas de contenido anterior (hash distinto) y no conserva lo previo.
- Sin transitivas ni lockfiles; `Pipfile`/`go.mod` sin soporte.
- La ruta por defecto del worker depende de `out/main/analysis-worker.js`.

## S3.3 — Análisis estructural de Markdown

Analizador `docs` (`analysis/analyzers/docs.ts`, función pura `analyzeMarkdown`), registrado en el registro y en el worker de S3.1. Sin tablas nuevas, sin migración, sin relaciones entre archivos, sin LLM y sin tocar el Context Engine ni el indexador antiguo.

### Elementos extraídos
Solo para archivos `.md` y `.markdown` (el resto de la categoría `doc` —`.mdx`, `.rst`, `.adoc`, `.txt`, `LICENSE`…— devuelve `unsupported`: no son Markdown estricto y no se «entienden» a medias).

| Tipo | Origen | Contenido |
|---|---|---|
| `document` | derived | recuentos del documento; nombre = primer H1 o nombre del archivo |
| `metadata` | observed | clave y valor escalar de la portada `---`; no se interpreta YAML complejo |
| `heading` | observed | nivel, encabezado superior, rango de líneas de su sección |
| `paragraph` | observed | fragmento (≤100), palabras, saltos duros |
| `list` | observed | ordenada/desordenada, elementos, profundidad (solo la lista de primer nivel) |
| `table` | observed | columnas, filas; el nombre es la cabecera |
| `blockquote` | observed | cita exterior |
| `code-block` | observed | lenguaje declarado (validado), nº de líneas, vista previa ≤300, `sin cierre`, `sangrado` |
| `link` / `image` | observed | destino tal cual, clasificación, ancla, texto/alt, referencia usada |
| `link-definition` | observed | etiqueta y destino de `[x]: url` |
| `path-mention` | inferred | ruta con extensión conocida dentro de código en línea |

### Estructura jerárquica
Documento → encabezados → secciones → subsecciones → contenido de cada sección. Cada elemento lleva la sección que lo contiene (`sección=«A > B»`). Un h3 depende del h2 anterior; un salto de nivel (h1 → h4) no inventa encabezados intermedios; Setext y ATX se tratan igual. El contenido anterior al primer encabezado cuelga de la sección `(raíz)`, así que un documento sin encabezados se analiza igual. Los encabezados repetidos conservan identidades distintas con un ordinal dentro de su padre (`A > Uno`, `A > Uno#2`).

### Identidad y procedencia
- Clave: `docs|tipo|ruta-relativa|local`. El `local` es **ruta de sección + tipo + hash(8) del contenido** (+ `#n` si se repite igual en la misma sección). No usa índices posicionales ni rutas absolutas: insertar un párrafo al principio no cambia ninguna otra clave, y editar una sección solo cambia las claves de lo editado (probado en M20).
- Procedencia: `observed` (confianza 1, procedencia `docs`), `derived` (solo `document`) e `inferred` (`path-mention`, confianza 0,4–0,5, «no verificada»). Cada elemento conserva analizador, versión, `input_hash`, archivo, línea y validez por el contrato de S3.1.

### Parser y limitaciones
Se usa `@lezer/markdown` con GFM (ya presente en el proyecto; sin librerías nuevas). La portada `---` no la entiende Lezer (la convertiría en regla horizontal o encabezado Setext), así que se lee aparte y se enmascara con espacios conservando las líneas. Procesado complementario limitado a lo ya identificado por el parser (clasificación de destinos, recortes, redacción de secretos). Limitaciones del parser: encabezados solo a nivel de documento; párrafos, listas y citas solo de primer nivel; bloques HTML, `<img>` y notas al pie no se interpretan; el código dentro de contenedores incluye sus marcas.

### Referencias
Solo se registra lo observado. **No se resuelven relaciones entre archivos ni se comprueba que el destino exista** (etapa posterior; `relations` va siempre vacío). Distinción: enlace explícito (`link`/`image`, observados) frente a ruta mencionada (`path-mention`, inferida y solo en código en línea con extensión conocida). Una ruta en prosa no se convierte en referencia. `[texto]` sin definición no es un enlace; `[texto][x]` sin definición se registra como `destino=sin-definición`. Las imágenes `data:` no vuelcan su contenido. Clasificación: `externo`, `contacto`, `datos`, `esquema:x`, `ancla`, `relativo`, `ruta-desde-raíz` (`/x`), `ruta-absoluta` (`C:\x`).

### Bloques de código
Se extraen lenguaje, contenido (vista previa), posición y sección. No se ejecutan, no se analizan con otros analizadores y no se deduce ninguna tecnología de ellos; su contenido tampoco se interpreta como Markdown (no genera encabezados ni enlaces). Lenguaje no válido → `(inválido)`.

### Seguridad y límites
- Se conservan todas las protecciones de S3.1: worker aislado, validación de hash, autorización antes de leer y persistir, exclusiones y revocaciones, enlaces simbólicos/junctions y fuera de alcance, plazo, cancelación, límite por archivo (500) y por proyecto.
- Límites propios: 1 MiB de texto (`unparseable` + `size-limit`), 480 elementos por archivo (`partial` + `truncated` + `per-file-limit`, conservando por prioridad: documento, encabezados, bloques y listas, enlaces, párrafos, menciones), profundidad 40 (`depth-limit`), portada de hasta 200 líneas.
- Un byte NUL → `unparseable` sin elementos (los binarios además se descartan antes en el escaneo). Markdown incompleto (bloque sin cerrar, portada con líneas inválidas) → `partial` con `malformed-entry` y lo recuperable; nunca `ok`.
- Los textos con apariencia de secreto se sustituyen por `[contenido omitido: posible secreto]` (el elemento se conserva en lugar de descartarse); caracteres de control saneados; no se parten pares sustitutos.
- Un archivo defectuoso no invalida los resultados de los demás.
- Corregido durante la etapa: `tree.iterate` no llama a `leave` si `enter` devuelve `false`, por lo que la pila de contexto se desincronizaba tras un bloque de código o una definición (el encabezado siguiente se perdía). Ahora se desapila antes de devolver `false`.

### Cambios en pruebas anteriores
Al pasar `docs` a operativo (decisión aprobada de S3.3), cuatro aserciones de suites anteriores describían «docs pendiente» y se adaptaron; ninguna se debilitó:
- `service` C1: `analyzed` 1 → 2 (package.json y README.md); C12: elementos 3 → 5 y archivos cerrados 1 → 2 (los 2 de `docs` son encabezado y resumen de `# Demo`).
- `infra` I6: `docs` pasa a `available` junto con `tech`; `structure` y `symbols` siguen `pending`.
- `tech` E11: el id que debe seguir sin llegar al worker pasa de `docs` a `symbols`.

### Pruebas y resultados
Nueva suite `tools/test-personal-analysis-docs.js` (en `test:personal:analysis`): 24 pruebas del analizador puro (M1–M24) y 13 con el worker compilado (E1–E13) = **37/37**. Cubre los 27 casos exigidos: documento simple, jerarquía, repetidos, sin encabezados, párrafos y saltos, listas, anidadas, tablas, citas, código con y sin lenguaje, enlaces directos, por referencia, imágenes, rutas relativas, Unicode, mal formado, vacío, grande, identidad estable, invalidación por contenido y por versión (filas de versión antigua simuladas), parciales, cancelación y plazo, exclusiones y revocaciones, límite de elementos y aislamiento frente a `tech`.
Resto: typecheck OK; build OK; análisis: motor 9, runner 16, service 18, infra 25, tech 30, docs 37; personales: personal 28, context 21, activity 49, analytics 47, chat 4, convs 14, perms 12, projects 23, discovery 42, docscope 21, closure 26, engine 12, ipc 10, isolation 27; Playwright 16/16; `npm run pack` OK.
ASAR (exe empaquetado, `tools/check-asar-worker.js`): `docs` → `.md` ok (8), `.rst` unsupported, NUL unparseable, bloque sin cerrar partial; terminado limpio, hueco máximo del bucle 16 ms. No se abrieron `memoria.db` ni `shutoki.db`.

### Limitaciones conocidas
- `.mdx`, `.rst`, `.adoc` y `.txt` sin soporte.
- Un parcial ya no retira lo anterior (ver «Corrección: persistencia segura de resultados parciales»). `unparseable` tampoco lo retira desde la «Corrección final: persistencia de `unparseable`» (más abajo; sustituye la semántica de S3.1 que retiraba lo de otro contenido).
- Los secretos se omiten con una marca; no se puede recuperar el texto original desde el análisis.
- `@lezer/markdown` (y sus transitivas) se externaliza y se resuelve desde `node_modules`/ASAR.
- En documentos con más de 480 elementos solo se conservan los prioritarios.

### Corrección: persistencia segura de resultados parciales
**Causa.** Un análisis `partial` provocaba la desaparición de todo el conocimiento previo del archivo, por dos puntos: (1) el descubrimiento (`projects/discovery.ts`, `persist`) borraba *todos* los elementos y relaciones del archivo en cuanto cambiaba su hash, antes de que el análisis corriera; (2) la rama `partial` de `analysis-runner.ts` invalidaba (`valid = 0`, `stale`) lo producido con otro hash. Una ausencia en un resultado parcial no demuestra que el elemento ya no exista (el analizador pudo no llegar a esa parte), así que ambas retiradas eran indebidas. Con un fallo (plazo, caída, cancelación) pasaba lo mismo por el punto 1.

**Comportamiento definitivo (sin migración ni columnas nuevas).**
- `ok`: reemplazo completo del archivo para ese analizador; se retira lo que ya no existe (incluido lo marcado `previous`).
- `partial` (incluido un `ok` degradado por el límite del proyecto): se insertan/actualizan los elementos producidos; no se retira nada por ausencia. El archivo no se marca como analizado y la pasada queda `incomplete` con `partial:N`.
- Distinción actual / anterior: lo actual lleva `input_hash` = hash vigente del archivo y `invalid_reason = ''`; lo anterior conservado sigue con `valid = 1`, su `input_hash`, procedencia, origen y `detected_at` originales, y `invalid_reason = 'previous'` (en filas válidas significa «anterior conservado, no confirmado por el último análisis»). Un parcial que vuelve a producir un elemento lo sustituye por la versión actual (sin marca). Los resultados actuales de un archivo son parciales mientras su `analysis_hash` ≠ `hash`.
- Cambio de hash por el descubrimiento: borra solo lo no producido por analizadores (`analyzer = ''`, como antes); lo de analizadores se marca `previous` en lugar de borrarse.
- Plazo, caída, cancelación y pasada sin analizador operativo: no tocan nada salvo la marca `previous` que ya puso el cambio de hash.
- Siguen retirando (`valid = 0`) lo anterior: una pasada completa con versión nueva (`version`), exclusión o revocación (`excluded`/purga), archivo borrado y `unsupported` (demostrable o sin contenido utilizable). **`unparseable` ya no retira**: conserva lo anterior como `previous` (ver «Corrección final» más abajo; este párrafo recoge el estado previo a esa corrección).
- Aislamiento: las marcas y retiradas se acotan por archivo y analizador; `tech` y otros archivos no se ven afectados.
- Relaciones: mismo trato; una relación nueva equivalente a una anterior conservada la sustituye (el chequeo de duplicados ahora compara el hash).

**Archivos.** `analysis/analysis-runner.ts` (rama `partial`), `projects/discovery.ts` (cambio de hash). Pruebas: `docs` F1–F8 nuevas (escenario completo, confirmación, hashes sucesivos, plazo, cancelación, versión, aislamiento con `tech`, exclusión/revocación); `docs` E4 y `tech` E4 adaptadas (decisión aprobada: lo anterior ya no se retira en un parcial; antes aseguraban lo contrario).

### Corrección final: persistencia de `unparseable`

**Causa.** La rama `unsupported || unparseable` de `analysis-runner.ts` retiraba (`stale`) lo de otro hash, igual que antes lo hacía `partial`. Un archivo que no se puede interpretar no demuestra que el conocimiento anterior haya desaparecido (puede ser una edición a medias).

**Solución.** Solo `unsupported` (demostrable: el archivo ya no es de ese tipo) conserva el retiro y cierra el archivo. `unparseable` marca lo anterior como `previous` (`prevItems`/`prevRel`, mismo mecanismo que `partial`), conserva procedencia, hash y trazabilidad, no marca el archivo como analizado y cuenta como error (la pasada queda `incomplete`). No hay migración. `discovery.ts` ya conservaba filas de analizadores en cambio de hash.

| Estado | Efecto en lo anterior | Archivo analizado | Pasada |
|---|---|---|---|
| `ok` | se sustituye; lo inexistente se retira | sí | puede ser `complete` |
| `partial` | se conserva como `previous`; lo nuevo es actual | no | `incomplete` |
| `unparseable` | se conserva como `previous`; nada nuevo | no | `incomplete` |
| `unsupported` | se retira lo de otro contenido | sí | `complete` |

**Purgas de seguridad intactas** (verificadas con filas `previous`): archivo borrado, exclusión, revocación y versión del analizador siguen retirándolas; fallo del ejecutor (timeout/caída/cancelación) no toca nada.

**Pruebas.** Infra I15 e I25 y tech E5 cambian de expectativa por la decisión aprobada (antes 0 elementos válidos tras `unparseable`; ahora se conservan como `previous` y un `UNSUP`/JSON corregido los retira). Nuevas docs G1–G9: escenario completo de 7 pasos, partial vs unparseable, unsupported, hash sucesivo, timeout/caída/cancelación, versión + aislamiento con tech, borrado/exclusión/revocación, persistencia tras «reinicio» del runner y archivo real >1 MiB.

**Resultados.** typecheck OK; build OK; runner 16, service 18, infra 25, tech 30, docs 54, analysis 9; suites personales con exit 0; Playwright 16/16; `npm run pack` OK; comprobación ASAR «TECH+DOCS OK».

**Limitaciones.** Un archivo que sigue ilegible indefinidamente conserva su conocimiento antiguo como `previous` hasta que se corrija, se borre, se excluya o cambie la versión del analizador. Las suites usan un ejecutor simulado para `unparseable` (el lector descarta los archivos con NUL antes del analizador).

## S3.4 — Análisis estructural de TypeScript y JavaScript

Analizador `symbols` (`analysis/analyzers/symbols.ts`), registrado en el registro existente y ejecutado en el worker existente (`IMPLS` de `worker-entry.ts`). Sin tablas, migraciones, dependencias ni LLM nuevos. No ejecuta ni resuelve nada del código analizado.

**Extensiones.** `.ts .tsx .js .jsx .mjs .cjs .mts .cts` (se añadieron `.mts` y `.cts` a `CODE_EXT` del descubrimiento). Cualquier otro archivo `code` (`.py`, `.css`…) devuelve `unsupported`; el runner ya envía al worker todos los `code` cuando `symbols` está operativo.

**Elementos extraídos** (todos `observed`, procedencia `code`): funciones (parámetros y tipos declarados, tipo de retorno declarado, `async`, generador, exportada), clases (extends, implements, constructor, métodos, propiedades, modificadores), interfaces, alias de tipo, enums, genéricos, uniones/intersecciones tal como están escritas, decoradores (solo nombres), variables y constantes (nunca se imprime el valor), namespaces, componentes (nombre en mayúscula y JSX en el cuerpo) y un resumen de módulo (`(módulo)`). Los hooks no son un tipo: solo llevan la marca «convención de nombre: hook». Importaciones (nombradas, por defecto, namespace, de tipo) y exportaciones (nombradas, por defecto, reexports, declaraciones) se registran como elementos observados; no se resuelven destinos ni se crean relaciones (`relations` siempre vacío; es S3.6). No se infieren tipos.

**Parser.** `@babel/parser` 7.29.21 (ya dependencia de producción, empaquetada) con `errorRecovery`. Por extensión: TS en `.ts/.tsx/.mts/.cts`; JSX en `.tsx/.js/.jsx/.mjs/.cjs`; `sourceType` `module` en `.mjs/.mts`, `unambiguous` en el resto. Decoradores: primero `decorators-legacy`; solo si hay errores y el fuente contiene `@`, se reintenta con decoradores estándar. Flow no se soporta.

**Identidad y procedencia.** Clave `symbols|tipo|ruta relativa|local` donde `local` es el ámbito más el nombre (`K.m`, `NS.z`). Los homónimos se distinguen con `~sha6(firma)` y un ordinal `#n` determinista. No intervienen números de línea ni rutas absolutas, por lo que insertar código ajeno no cambia las claves. La ubicación, hash de entrada, versión del analizador (1) y validez siguen el contrato S3.1.

**Límites.** 1 MiB por archivo (`size-limit` → `unparseable`), profundidad 200 (`RangeError` → `unparseable`, `depth-limit`), 1.500.000 visitas de AST (50.000 por función), 480 elementos por archivo (tope del contrato 500; con prioridad para declaraciones → `partial` con `per-file-limit`), 200.000 por proyecto, plazo de 10 s por trabajo y worker terminable.

**Estados.** `ok` solo con AST completo y sin límites alcanzados. Errores de sintaxis recuperables o truncación → `partial` (aviso `malformed-entry`/`per-file-limit`). Sintaxis irrecuperable, tamaño o profundidad → `unparseable`. No TS/JS → `unsupported`. La política de persistencia no cambia: `partial` y `unparseable` conservan lo anterior como `previous`; `ok` y `unsupported` retiran lo ausente; un fallo del ejecutor (plazo, caída, cancelación) no toca nada.

**Pruebas.** `tools/test-personal-analysis-symbols.js`: 47 (S1–S30 puras; E1–E17 con el worker compilado y bases temporales: persistencia, hash, versión, identidad, partial, unparseable, unsupported, exclusiones/revocaciones, aislamiento, límite de proyecto, fallo, cancelación, plazo, entrada hostil, Main no bloqueado, ciclo de vida). Expectativas anteriores adaptadas por decisión aprobada (`symbols` pasa a operativo): infra I6; tech y docs (`symbols` sobre un manifiesto/documento ahora es `unsupported`, antes no disponible); service C1 (`analyzed` 2→5), C12 (elementos 5→9 y archivos analizados 2→4). Causa demostrada: los tres `src/*.ts` del fixture ahora los analiza `symbols`.

**Empaquetado.** El worker compilado y `@babel/parser` van en el ASAR; `tools/check-asar-worker.js` ejecuta `tech`, `docs` y `symbols` desde `app.asar` (incluye TS, TSX, CommonJS, sintaxis irrecuperable y no soportado).

**Resultados de la verificación.** typecheck OK; build OK; suite symbols 47/47; motor 9, runner 16, service 18, infra 25, tech 30, docs 54, discovery 42; demás suites personales (28, 49, 47, 26, 21, 14, 21, 12, 10, 27, 12, 23, 4) sin fallos; Playwright 16/16; `npm run pack` OK al primer intento (sin ENOENT); comprobación ASAR «TECH+DOCS+SYMBOLS OK» (hueco máximo del bucle 21 ms). Incidencias: el primer Playwright falló 16/16 por variables heredadas del watcher en el shell de trabajo (`ELECTRON_RENDERER_URL`, `NODE_ENV`), que hacían cargar `localhost:5173`; tras retirarlas del shell, 16/16. Antes del build, el service falló 4 (C1, C3, C9, C12) por faltar el worker compilado; tras compilar quedaron C1 y C12 por el cambio de comportamiento descrito.

**Limitaciones.** Los archivos con más de ~480 elementos quedan `partial`. No se extraen declaraciones locales dentro de cuerpos de función. Componentes y hooks son solo evidencia sintáctica. Flow en `.js` no se soporta. El plazo y la cancelación se probaron con el worker compilado (`out/`), no desde el ASAR; el ASAR se verificó con carga, análisis y bucle sin bloqueo. Sin relaciones entre archivos (S3.6).

---

## Hito 1 — Conocimiento estructurado (S3.5 relaciones + S3.6 consultas)

> Nota de numeración: la tabla de hoja de ruta de más arriba reservaba «S3.5/S3.6» para otros lenguajes y relaciones. El Hito 1 fusiona **S3.5 (resolución, persistencia e invalidación de relaciones)** y **S3.6 (consultas y navegación)** sobre TS/JS. Otros lenguajes siguen sin soporte. Esta sección no cambia nada de S3.3/S3.4: amplía `symbols` (v1 → v2) y añade la capa de relaciones y consultas encima del catálogo existente.

### Arquitectura del grafo

```
catálogo (pai_pi_files) ── symbols v2 (worker) ──► filas observadas: elementos + relaciones sin resolver (origin='observed')
                                                    │ afterPass (Main, por trozos)
                                                    ▼
                         relation-runner ► relation-builder ► module-resolver + symbol-matcher
                                                    ▼
                         relation-store (ÚNICO escritor) ► filas derivadas (origin='derived', analyzer='structure')
                                                    ▼
                         query/knowledge-query (solo lectura, SQL acotado) ► service.ts ► ipc.ts ► KnowledgeDialog
```

- Las filas **observadas** (`symbols`) dicen lo que el código declara (`import {b} from './b'`). Las **derivadas** (`structure`) dicen a qué archivo/símbolo del catálogo corresponde, con la evidencia. Las derivadas son una caché reconstruible: nunca sustituyen a las observadas.
- Módulos nuevos en `src/main/features/personal/projects/analysis/relations/`: `types.ts`, `module-resolver.ts`, `symbol-matcher.ts`, `relation-builder.ts`, `relation-store.ts`, `relation-runner.ts`. Consultas en `projects/query/`: `args.ts` (validación) y `knowledge-query.ts`.
- La resolución corre en **Main**, por lotes con plazo, `AbortSignal` y cortes de cesión del bucle; **no** en el worker (solo lee SQLite y no abre archivos del repo). La extracción de `symbols` sigue en el worker.

### Tipos de relación y estados de resolución

Tipos: `imports`, `exports`, `reexports`. Cada relación derivada lleva un `status`:

| status | significado |
|---|---|
| `resolved` | el especificador apunta a un archivo del catálogo (dependencia entre archivos demostrada) |
| `external` | paquete (`react`, `node:fs`…); no se confunde con un módulo interno |
| `not-found` | ruta relativa sin archivo; solo se afirma con el catálogo completo (`repo.state === 'updated'`) |
| `ambiguous` | varios candidatos (p. ej. `./m` con `m.ts` y `m.tsx`); no se elige ninguno |
| `unsupported` | especificador que no se sigue: con esquema (`data:`, `file:`), ruta absoluta, `#imports` de `package.json`, con ``, o que sale del repo |
| `unverifiable` | sin evidencia suficiente: `tsconfig` ilegible o inválido, carpeta excluida/opaca, o catálogo incompleto |

### Resolución de módulos (`module-resolver.ts`)

Rutas relativas con extensión explícita u omitida (`./b`, `./b.js` → `b.ts`), directorios con `index`, TS/JS/TSX/JSX/MTS/CTS, `import type` y reexportaciones. Alias (`paths`/`baseUrl`) solo si el `tsconfig.json` más cercano los declara; con `extends`, `rootDirs` u otras opciones no soportadas el `tsconfig` se trata como no soportado y los alias quedan `unverifiable`. Todo se resuelve contra el **catálogo** (nunca se abre el disco). Nunca se inventa un destino: sin candidato, `not-found`; con varios, `ambiguous`.

### Correspondencia de símbolos (`symbol-matcher.ts`)

Importaciones nombradas, por defecto y reexportaciones se enlazan con la exportación del archivo destino (`target_key`). Se distingue **dependencia de archivo demostrada** (`resolved`, `target_key` vacío) de **símbolo demostrado** (`target_key` presente). `import * as ns` y `export *` quedan solo a nivel de archivo. Nunca se enlaza por nombre únicamente.

### Persistencia e invalidación

- Migración **v10**, aditiva e idempotente sobre `pai_pi_relations`: `relation_key`, `status`, `symbol`, `alias`, `detail`, `form`, `type_only`, `target_key`, `resolver_hash`; índice único `(project_id, relation_key)` (las claves vacías no colisionan) e índices por destino y por archivo. Las filas v9 se conservan.
- Identidad estable: `structure|<clave de la relación observada>`. Sin duplicados al repetir (idempotencia); si nada cambió, `unchanged`.
- Cada lote es una transacción: un fallo no deja relaciones a medias. La cancelación o el plazo cortan entre lotes (cada lote ya confirmado es coherente) y el siguiente pase converge. La revocación se comprueba antes de aplicar cada lote (`beforeApply`); un lote «rancio» se sella (`stale-batch`).
- Semántica de estados del análisis de origen: `ok` reemplaza lo anterior del ámbito; `partial` conserva lo anterior como `previous` (nunca como vigente); `unparseable` conserva lo anterior como `previous`, no añade nada y no marca el archivo como analizado; `unsupported` retira solo lo propio del analizador. La ausencia solo invalida cuando el ámbito se analizó completo. La evidencia más débil nunca sobrescribe a la más fuerte.
- Una fila sin respaldo pasa a `valid=0` con `invalid_reason='source-*'` y solo se compacta en una resolución posterior.
- `afterPass` (en `analysis-runner`): si la resolución falla, solo se avisa (`relations-error`); el análisis no se invalida.

### Vigencia

`current` = `valid=1` y sin motivo; `previous` = `valid=1` con motivo `previous` (resultado de un análisis anterior, sin reconfirmar); `invalid` = `valid=0` (`stale`, `version`, `excluded`, `missing`, `source-*`). Por defecto **solo** se devuelve lo vigente; `include: 'withPrevious'` añade lo previo y `'all'` también lo inválido, siempre etiquetado. Lo no resuelto (`not-found`, `ambiguous`…) se devuelve como tal, nunca como arista del grafo.

### Consultas (S3.6)

Servicio independiente de la UI (`createKnowledgeQuery(conn, gate)`), solo lectura. Operaciones:

| Operación | Qué devuelve |
|---|---|
| `files` | archivos del catálogo por prefijo, extensión, tipo, estado de análisis (`analyzed/stale/pending/outdated/none`), `hasPrevious`, `modifiedSince`; analizadores aplicados con versión |
| `symbols` | símbolos por nombre (exacto/prefijo/contiene), tipo o archivo; **el nombre nunca es identidad**: los duplicados se devuelven separados por clave y archivo; incluye `exportedAs` |
| `relations` | salientes (`out`) o entrantes (`in`) por archivo o símbolo, por tipo, por resolución o solo no resueltas; con evidencia y proveniencia |
| `item` | detalle de un elemento: exportaciones y consumidores demostrados (≤50, con marca de truncado); clave inexistente → `found:false` con motivo |
| `graph` | recorrido por niveles desde un archivo: dependencias (`imports`) o dependientes (`importedBy`), sin ciclos infinitos ni duplicados, orden determinista, con recuento de dependencias sin resolver |

Proveniencia en cada resultado: analizador, versión, origen (`observed/derived`), huella de entrada, vigencia, motivo de invalidez, evidencia observada (analizador y versión) y relación/archivo de origen. Una consulta no resoluble devuelve un `reason` explícito (nunca un vacío mudo).

**Límites** (`QUERY_LIMITS` en `query/args.ts`): página 50 por defecto / 200 máximo; `offset` ≤ 100 000; profundidad 2 por defecto / 8 máxima; aristas 200 por defecto / 500 máximo; cadenas ≤ 300 caracteres; consumidores de un elemento ≤ 50. El recorrido hace como mucho una consulta SQL por nivel (BFS con conjunto de visitados), sin N+1.

### IPC y UI

Canales nuevos (tipo en `IpcChannels` → `api(...)` en `ipc.ts` → `window.api.call`): `personal:pi-files`, `personal:pi-symbols`, `personal:pi-relations`, `personal:pi-item`, `personal:pi-graph`. El preload es genérico y no cambió. Cada canal valida argumentos (`args.ts`: tipos, rangos, rutas relativas sin `..`, sin unidades ni rutas absolutas, sin NUL; los campos desconocidos se ignoran y nunca llegan al SQL), exige proyecto autorizado y repo vigente, y devuelve tipos estructurados. No hay SQL genérico ni rutas arbitrarias ni permisos de escritura nuevos.

UI mínima: botón **Conocimiento** en la línea de análisis de cada carpeta de `ProjectsDialog` → `KnowledgeDialog.tsx` (pestañas Archivos y Símbolos, detalle de archivo con relaciones salientes/entrantes y dependencias a 2 niveles, detalle de símbolo con consumidores, casilla «Incluir resultados previos»). Marca lo previo/inválido/no resuelto, muestra analizador y evidencia, pagina con «Mostrar más» y no dibuja grafos. Si la consulta se deniega (acceso retirado, revocación, purga pendiente) se vacía todo y se avisa; los proyectos sin acceso no ofrecen el botón.

### Seguridad

Toda consulta pasa por `RepoRegistry.check` (solo lectura, sin los efectos laterales de `authorize`): proyecto autorizado, repo registrado, sin revocación ni `purge_pending`, y exclusiones aplicadas en SQL a **ambos extremos** de cada relación y arista. Revocar detiene las consultas nuevas; no se recuperan relaciones de repos revocados. No hay consultas entre repos. El servicio no importa `fs`, no abre archivos del repo, no sigue enlaces simbólicos, no ejecuta código y no escribe (el test comprueba que `total_changes()` no varía). No usa LLM. No se integró con el Context Engine ni con los chats.

### Rendimiento y límites

Las consultas son llamadas SQLite síncronas y acotadas en Main. Con 20 000 archivos y 100 000 relaciones sintéticas: grafo de profundidad 8 y 500 aristas ≈ 200 ms, dependientes ≈ 35 ms, archivos ≈ 3 ms, relaciones ≈ 120 ms, símbolos ≈ 1 ms (máquina de desarrollo; orientativo). Como son síncronas, una consulta pesada ocupa Main esos milisegundos: se acepta porque están acotadas por los límites anteriores. El plan de la consulta de entrantes usa `pai_pi_relations_target`. La resolución de relaciones se hace por lotes con plazo y cesión del bucle.

### Limitaciones conocidas

- Con `tsconfig` que usa `extends`, los especificadores «desnudos» quedan `unverifiable`; solo se usa el `tsconfig.json` más cercano; no se interpretan `exports`/`imports` de `package.json`.
- Los símbolos de módulos CommonJS solo enlazan a nivel de archivo.
- Las claves de relación largas se acortan con hash y no dan evidencia legible.
- La búsqueda por prefijo/contiene no distingue mayúsculas (`LIKE`); la exacta sí.
- Las relaciones derivadas aparecen solo después de que el resolvedor haya corrido tras un análisis.
- Solo TS/JS. No hay semántica de tipos ni resolución de llamadas.

### Cambios en pruebas anteriores (consecuencia de schema 10 y symbols v2, no debilitamientos)

Las suites `analysis`, `analysis-runner`, `analysis-infra`, `analysis-service`, `analysis-symbols` y `discovery` fallaron en la primera ejecución tras el cambio (3, 3, 1, 1, 4 y 4 casos): esperaban `LATEST_SCHEMA = 9`, `symbols` v1 y la ausencia de relaciones. Se ajustaron esas expectativas (versión 10, `symbols` v2, relaciones observadas y derivadas); el resto de aserciones no cambió.

### Pruebas

- `tools/test-personal-analysis-relations.js` (R1–R16): resolución de módulos, correspondencia de símbolos, no inventar destinos, identidad e idempotencia, proveniencia, exportación retirada, archivo borrado, `unparseable`, revocación, cancelación/plazo, rollback por trigger, lote rancio, exclusiones, aislamiento entre repos, migración v9→v10 y worker sin bloquear el bucle.
- `tools/test-personal-queries.js` (Q1–Q16): archivos, previos, símbolos duplicados, tipos y comodines, relaciones, vigencia, grafo directo/indirecto/ciclos/límites, detalle, seguridad (revocado, `purge_pending`, sin acceso), exclusiones, aislamiento, argumentos inválidos, solo lectura, IPC/tipos y rendimiento a escala.
- `tools/pi-test-kit.js`: utilidades comunes (no es una suite). `tests/e2e/personal-knowledge.spec.ts`: UI con datos reales y revocación durante la navegación.

## Hito 1 — S3.5 (relaciones) y S3.6 (consultas y navegación)

Convive con S3.3/S3.4: el analizador `symbols` sigue siendo la única fuente de evidencia **observada**; las relaciones resueltas son **derivadas** (`origin='derived'`, analizador `structure`) y se pueden reconstruir. Sin dependencias nuevas. Sin integración con el Context Engine, sin LLM, sin ejecutar código del repositorio.

### S3.5 — Resolución y persistencia

**Arquitectura.** `symbols` v2 emite relaciones observadas estructuradas (`RawRelation`: especificador, forma, símbolo, alias, solo-tipos). Tras cada pasada, el gancho `afterPass` del runner llama a `relations/relation-runner.ts`, que lee lo observado ya persistido, resuelve y escribe a través de `relation-store.ts` (único escritor; todas sus sentencias filtran `origin='derived' AND analyzer='structure'`). Módulos: `module-resolver.ts` (rutas), `symbol-matcher.ts` (símbolos), `relation-builder.ts` (clave, estado, hash), `relation-runner.ts` (lotes, plazo, cancelación). Un fallo del gancho solo avisa (`relations-error`): el análisis no se pierde.

**Migración v10 (aditiva, idempotente).** `pai_pi_relations` gana `relation_key`, `status`, `symbol`, `alias`, `detail`, `form`, `type_only`, `target_key`, `resolver_hash` e índices (clave única `(project_id, relation_key)` salvo clave vacía, `target_key`, `resolved`, archivo). Las filas anteriores se conservan y no colisionan (clave vacía).

**Tipos de relación.** `imports`, `exports`, `reexports`. Resolución: `resolved` (destino demostrado en el repo), `external` (paquete; nunca se confunde con un módulo interno), `not-found`, `ambiguous`, `unsupported`, `unverifiable`.

**Resolución de módulos.** Rutas relativas con o sin extensión, `.js`→`.ts`, directorios con `index`; alias solo con evidencia suficiente (`tsconfig` más cercano, `paths`/`baseUrl`). Si hay varios candidatos (`m.ts` y `m.tsx`) → `ambiguous`; si no existe y el catálogo está completo (`repo.state='updated'`) → `not-found`; con catálogo incompleto no se afirma. Nunca se inventa un destino.

**Correspondencia de símbolos.** Importaciones con nombre, por defecto y de espacio de nombres; exportaciones y reexportaciones (incluido `export *`, que solo demuestra dependencia entre archivos). `target_key` se rellena solo cuando el símbolo se demuestra; se distingue «dependencia de archivo demostrada» de «símbolo demostrado». Nunca se enlaza por nombre solo.

**Persistencia e invalidación.** Identidad estable `structure|<clave observada>`; reejecutar es idempotente (insertadas/actualizadas/sin cambios), transaccional por lote, con *stale-batch* (si cambió el origen mientras se resolvía, el lote se descarta). Semántica de estado: `ok` reemplaza lo anterior del alcance; `partial` conserva lo anterior como `previous` y no lo presenta como actual; `unparseable` conserva como `previous`, no añade y el archivo no se marca analizado; `unsupported` retira solo lo propio. La ausencia invalida únicamente si el alcance se analizó completo; lo sin respaldo queda `valid=0` (`source-*`) y solo una resolución posterior lo compacta. Evidencia más débil nunca sobrescribe a la más fuerte. Cancelación, plazo y revocación (comprobada antes de cada escritura con `beforeApply`) no dejan escrituras parciales.

### S3.6 — Consultas y navegación

**Servicio** `projects/query/knowledge-query.ts` (+ `args.ts`): independiente de la UI, solo lectura (sin `fs`, sin escrituras, sin procesos). Operaciones: `files`, `symbols`, `relations`, `item`, `graph`.
- **Archivos:** por prefijo de ruta, extensión, tipo, estado de análisis (`analyzed/stale/pending/outdated/none`), con resultados previos, modificados desde; devuelve analizadores aplicados y versión.
- **Símbolos:** por nombre (exacto/prefijo/contiene, los comodines `LIKE` se escapan), tipo, archivo; **el nombre no es identidad**: los homónimos se devuelven separados por clave y archivo. Por defecto sin `import/export/reexport/module`.
- **Relaciones:** salientes/entrantes por archivo o por símbolo, por tipo y resolución, solo no resueltas; con evidencia (`analyzer`, `version`).
- **Detalle de elemento:** símbolo, exportaciones y consumidores demostrados (≤50, marca de truncado).
- **Grafo:** BFS por niveles (≤ `maxDepth` consultas, sin N+1), conjunto de visitados (ciclos sin bucle), orden determinista, límite de aristas, detección de truncado y recuento de dependencias sin resolver del archivo de partida. Solo sigue `imports/reexports` con `status='resolved'`.

**Vigencia.** Por defecto solo `valid=1 AND invalid_reason=''`. `include:'withPrevious'` añade lo `previous`; `'all'`, lo inválido; todo etiquetado en `provenance.vigencia` e `invalidReason`. Cada resultado trae proveniencia (analizador, versión, origen, `inputHash`, vigencia) y, en relaciones, la evidencia. Una consulta sin resultado devuelve un `reason` explícito, nunca vacío mudo.

**Límites** (`QUERY_LIMITS`): página 50 (máx. 200), `offset` ≤ 100 000, profundidad 2 (máx. 8), aristas 200 (máx. 500), cadenas ≤ 300, consumidores 50. Argumentos validados: ids enteros positivos, rutas relativas sin `..`, unidad de disco, ruta absoluta ni NUL; valores fuera de rango o de tipo incorrecto → error. Campos desconocidos se ignoran (nunca se interpretan).

**IPC.** `personal:pi-files`, `pi-symbols`, `pi-relations`, `pi-item`, `pi-graph` (tipos en `IpcChannels`, `api(...)` en `ipc.ts`, servicio en `service.ts`). El preload es genérico: sin cambios. El renderer nunca toca SQLite; no hay SQL ni rutas arbitrarias ni permisos de escritura nuevos.

**Seguridad.** Cada consulta usa `RepoRegistry.check` (solo lectura, sin efectos): proyecto autorizado (acceso ≠ `none`), repo registrado, no revocado, sin `purge_pending`; si falla, lanza `RepoDenied` y no devuelve nada. Las exclusiones se aplican en SQL a **ambos extremos** de cada relación y arista; un archivo excluido se comporta como «no está en el catálogo». Todo se filtra por `project_id`: sin consultas entre repos. La revocación corta la siguiente consulta; las relaciones de un repo revocado no se recuperan.

**UI.** `components/assistant/KnowledgeDialog.tsx`, abierta con «Conocimiento» desde la línea de análisis de cada carpeta en `ProjectsDialog` (habilitada solo con repo autorizado y catálogo no pendiente). Pestañas Archivos y Símbolos, detalle de archivo (relaciones salientes/entrantes y dependencias a 2 niveles) y de símbolo (consumidores). Lo previo, inválido o sin resolver se atenúa y se etiqueta; muestra analizador, versión y evidencia. Si el proyecto deja de estar autorizado se vacía todo y se muestra el motivo. Sin visualización de grafo; listas con «Mostrar más».

**Rendimiento.** Consultas SQLite síncronas y acotadas en Main (índices de relaciones por origen y destino, sin reconstruir el grafo por consulta). Medido con 20 000 archivos y 100 000 relaciones sintéticas: grafo profundidad 8 (500 aristas) ≈ 0,2 s; dependientes ≈ 0,03 s; archivos ≈ 3 ms; relaciones entrantes ≈ 0,12 s; símbolos ≈ 1 ms. Son bloqueos breves del bucle de Main (no hay hueco medible porque no cede entre consultas); la extracción pesada sigue en el worker. La resolución de relaciones corre en Main, por lotes con plazo y cancelación (no en worker).

**Limitaciones.** `tsconfig` con `extends` deja los especificadores de paquete como `unverifiable`; solo se usa el `tsconfig.json` más cercano; sin `exports/imports` de `package.json`; los símbolos de módulos CommonJS son solo dependencia de archivo; `export *` y espacios de nombres no demuestran símbolo; claves de relación largas con *hash* no aportan evidencia; la coincidencia por prefijo/contiene no distingue mayúsculas; solo TS/JS (otros lenguajes `unsupported`); solo se listan archivos `indexed`; las relaciones derivadas aparecen tras la primera resolución.

**Pruebas.** `test-personal-analysis-relations.js` (R1–R16: resolución, símbolos, no inventar, identidad e idempotencia, proveniencia, exportación eliminada, archivo borrado, `unparseable`, revocación, cancelación/plazo, *rollback*, *stale-batch*, exclusiones, aislamiento, migración v9→10, worker y bucle) y `test-personal-queries.js` (Q1–Q16: archivos, homónimos, vigencia, grafo con ciclos y límites, detalle, seguridad —revocado, `purge_pending`, sin acceso—, exclusiones, aislamiento, argumentos inválidos, solo lectura, IPC, rendimiento). Playwright `knowledge.spec.ts` ejecuta la app real: análisis con worker, consultas y corte por retirada de acceso. Ambas suites comparten `tools/pi-test-kit.js` (carpetas y bases temporales; no abre `shutoki.db` ni `memoria.db`). Las suites anteriores se adaptaron solo donde cambió el esquema (10) o `symbols` (v2); no se relajó ninguna comprobación.

### Hito 1 — Resultados de la verificación

typecheck OK; `electron-vite build` OK (`out/main`: `analysis-worker.js`, `chunks`, `index.js`); relaciones 16/16; consultas 16/16; infra 25, tech 30, docs 54, symbols 47, runner 16, service 18, analysis 9, discovery 42; suites personales existentes rc 0; Playwright 17/18 (ver incidencias) y `personal-knowledge.spec.ts` OK; `npm run pack` OK; comprobación ASAR del worker OK (hueco máx. del bucle 16 ms; `exit 1` es el código de terminación del worker, como en fases previas); el ASAR contiene `personal:pi-graph`, `resolver_hash`, `stale-batch`, el worker con `typeOnly` y el renderer con los canales de conocimiento.

Incidencias: (1) `visual-sweep › solarlight` falló una vez con «Unable to preload CSS» porque un watcher ajeno (`electron-vite dev --watch`) reescribió `out/` durante la ejecución; pasa en solitario (1/1) y no se detuvo el proceso. (2) Otra sesión (`nexuworkspace-e6`) afirmó haber escrito `tools/test-personal-analysis-relations.js`; el fichero actual lo creó esta sesión y no hubo canal para aclararlo. (3) Las consultas son llamadas SQLite síncronas y acotadas en Main (~200 ms en el peor caso con 100k relaciones); no hay medida de pausa del bucle significativa.

## Hito 1 — Consolidación técnica y verificación final

### A. Consultas síncronas en Main: perfilado y decisión

Herramienta: `node tools/profile-personal-queries.js --n=1000,10000,50000 [--max-ms=N]` (BD temporales sintéticas, ~100k relaciones, 10 % apuntando a un archivo «hub»; mide mediana, máximo y tiempo SQLite por canal). Como las consultas son síncronas, su duración es el bloqueo de Main.

**Problema hallado.** Con 1.000 archivos × 100 relaciones/archivo: `pi-relations` saliente tardaba **2357 ms** y `pi-graph` ~**429 ms**. Causa: el planificador de SQLite elegía `pai_pi_relations_analyzer` (recorrido de todas las relaciones del proyecto) y el `LEFT JOIN` a la observación usaba `pai_pi_relations_tkey (project_id=?)`, un recorrido completo por cada fila devuelta (coste cuadrático).

**Cambios** (`projects/query/knowledge-query.ts`, sin tocar la API IPC ni los permisos):
- El JOIN de evidencia añade `o.relation_key <> ''` para poder usar el índice único parcial `pai_pi_relations_key`.
- Orden de unión forzado según el modo (`out`/`in`/`sym`/`any`) con `INDEXED BY` (`_file`, `_target`, `_tkey`) y `ff.project_id = r.project_id` para usar el índice único de archivos.
- `pi-graph` hacia delante fuerza `pai_pi_relations_file`; `importedBy` usa `pai_pi_relations_target`.

**Mediciones tras el cambio (mediana, ms):**

| Archivos | files | symbols | item | relations out | relations in (hub) | graph d2/200 | graph d8/500 | graph importedBy d4/500 |
|---|---|---|---|---|---|---|---|---|
| 1.000 | 1,5–2,7 | 0,9 | 0,8 | 0,8 (antes 2357) | 16,5 | 44 (antes 429) | 45 (antes 416) | 53 |
| 10.000 | 0,9–1,9 | 7,5 | 0,8 | 0,6 | 16,9 | 29 | 31 | 50 |
| 50.000 | 0,8–1,7 | 33 | 0,7 | 0,6 | 0,6 (sin hub: 2 rel./archivo) | 29,5 | 34 | 29,5 |

Peor caso medido tras el cambio: **~57 ms** (antes 2,4 s). Los valores «antes» solo se midieron con 1.000 archivos.

**Decisión: los cinco canales siguen en Main.** Justificación: (1) peor caso ~57 ms con 100k relaciones, consultas iniciadas por el usuario y paginadas; (2) el pool de workers existente está diseñado para recibir solo contenido, sin BD, rutas ni permisos; mover las consultas obligaría a abrir otra conexión SQLite con acceso a permisos o a crear una infraestructura nueva (descartado: no se duplica worker, cancelación ni timeout); (3) la comprobación de repo registrado/no revocado/`purge_pending` y las exclusiones se mantienen en un único punto síncrono. Protección contra regresiones: Q17 (plan `EXPLAIN QUERY PLAN` + presupuestos: out <300 ms, graph d8/500 <400 ms, in <300 ms) y `--max-ms` del perfilador.

**Limitaciones:** no hay cancelación de una consulta síncrona en curso; la revocación durante una consulta se cubre porque Main es monocolumna (la consulta termina o ni empieza) y la denegación aplica a la siguiente (Q10 y e2e). `graph` carga niveles completos (hasta 300 archivos frontera) y `symbols` con `contains` hace un LIKE (33 ms con 150k elementos): costes inherentes asumidos.

### B. El «exit 1» tras «ASAR TECH+DOCS+SYMBOLS OK»

Causa: `Worker.terminate()` resuelve con código **1** por definición de Node cuando detiene un hilo en ejecución (un worker que termina solo da 0; verificado con sonda). No es un fallo del worker: `worker-pool.ts` ignora ese valor y el script termina con `process.exit(0)` (RC=0). Cambio en `tools/check-asar-worker.js`: el log lo etiqueta («1 = hilo detenido por terminate, esperado») y el chequeo exige además **sin evento `error`** y **un único evento `exit`**, más el hueco máximo del bucle de eventos. No se convirtió el 1 en éxito a ciegas.

### C. Verificación del empaquetado

- `npm run pack` OK; `out/main` contiene `analysis-worker.js`, `chunks`, `index.js`. El contenido del ASAR incluye `personal:pi-graph`, `resolver_hash`, `stale-batch` (main) y `typeOnly` (worker).
- `node tools/check-asar-worker.js` con el exe empaquetado (`ELECTRON_RUN_AS_NODE=1`): OK, RC=0, hueco máx. del bucle ~16–20 ms.
- Prueba funcional `tests/e2e/personal-knowledge-packaged.spec.ts` (requiere `SHUTOKI_PACKAGED_EXE`; se salta si no): lanza `release/win-unpacked/Umbra Workspace.exe` con `SHUTOKI_DATA_DIR` temporal; comprueba `isPackaged`, ruta `app.asar`, `userData` = dir temporal; registra un proyecto sintético, escanea, analiza (worker), resuelve y persiste relaciones (`resolved`/`not-found`/`external`/`reexports`), consulta entrantes y grafo `importedBy`, símbolos, y tras `project-set-access none` la consulta se rechaza. Resultado: **1/1 correcto** (2 s). Primer intento fallido: el proyecto estaba en `%TEMP%` (bajo AppData) y el guard lo rechazó correctamente; era una expectativa del test, no un fallo de la app (el guard no se tocó); ahora el proyecto sintético se crea en `test-results/`. El mtime de la `shutoki.db` real no cambió (solo `stat`).
- Limitaciones: el actualizador del paquete comprueba a los 30 s (la prueba dura ~2 s); `TEST_MODE` está desactivado en el paquete; el proyecto debe quedar fuera de AppData; Windows solamente.

### D. Pruebas ejecutadas

Todas con BD temporales. 23 suites `tools/test-personal*.js` en verde (activity 49, analysis-docs 54, infra 25, relations 16, runner 16, service 18, symbols 47, tech 30, analysis 9, analytics 47, chat-e2e 4, closure 26, context 21, convs 14, discovery 42, docscope 21, engine 12, ipc 10, isolation 27, perms 12, projects 23, queries 17, personal 28); Playwright `personal-knowledge` + `personal` (2/2) y el empaquetado (1/1); `npm run typecheck` OK. No se ejecutó la batería Playwright completa (hay un `electron-vite dev --watch` ajeno activo que podría reconstruir `out/`).
