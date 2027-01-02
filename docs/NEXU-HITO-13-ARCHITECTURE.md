# Hito 13 — Arquitectura objetivo

Fecha: 02-01-2027. Diseño, no implementación: nada de lo descrito aquí se ha creado ni migrado.
Etiquetas: **[C]** comprobado en el código · **[I]** inferido · **[R]** recomendado.

## 1. Punto de partida

- Un solo paquete npm, un `package.json`, un instalador. Tres destinos de compilación (main, preload, renderer). **[C]**
- `src/shared/types.ts` (3.056 líneas) es el contrato de todo: 372 canales IPC, modelos de todas las funciones. **[C]**
- Estado central: un objeto `DB` en memoria, persistido en `shutoki.db` como filas JSON, y reenviado entero a las ventanas con `push()`. **[C]**
- Segunda base, `memoria.db`: memoria documental y tablas `pai_*` del asistente. **[C]**
- Dos identidades separadas contra el mismo proyecto Supabase: la de acceso a la app (`session.bin`) y la de Social (`social-session.bin`). **[C]**

La separación actual es sobre todo de carpetas (`features/<dominio>`), no de arquitectura: las features se importan entre sí y leen `getDb()` directamente. **[C]**

## 2. Dependencias reales entre features (proceso principal)

Número de importaciones de una feature hacia otra. **[C]**

| Feature | Líneas | Depende de |
|---|---|---|
| personal | 15.269 | memory (39), ai (4), calendar, meetings, notes, tasks |
| ai | 2.786 | dev (6), web (3), tasks (2), personal, time |
| dev | 1.747 | ai (6), tasks (4), memory, time |
| memory | 1.430 | personal (4), ai |
| time | 879 | ai, calendar, dev, tasks |
| social | 555 | ai, meetings, time |
| tasks | 247 | ai, calendar, dev, memory, notes, time |

Ciclos entre features: `ai ↔ dev`, `ai ↔ personal`, `memory ↔ personal`, `tasks ↔ time`, `tasks ↔ dev`. **[C]** No he comprobado si alguno es un ciclo de archivos que afecte la carga.

Consecuencia: antes de extraer paquetes hay que cortar esos ciclos con interfaces. Empezar por mover carpetas no serviría.

## 3. Estructura propuesta

```
nexu/
  apps/
    workspace/        Electron: todo lo actual menos la plaza
    social/           Electron: plaza, novedades, tareas compartidas
  packages/
    contracts/        tipos y esquemas de lo que cruza un límite (sin Electron ni Node)
    identity/         sesión Supabase (hoy src/main/authSupabase.ts, ya sin Electron)
    domain-tasks/     reglas de tareas y proyectos (puro)
    sync/             cola de cambios y resolución de conflictos (puro + adaptador)
    social-core/      presencia, sala, mapa (shared/plazaMap.ts) y protocolo en tiempo real
    social-ui/        componentes de la plaza, con sus imágenes
    ui/               piezas genéricas (ui/, glyphs, theme)
    desktop-kit/      lo común de Electron: ventana sin marco, splash, actualizador, datadir, IPC `api()`
  services/
    supabase/         SQL versionado y Edge Functions
```

Cambios frente a la estructura de referencia, y por qué:

- **Sin `account-service`, `sync-service` ni `social-realtime` propios.** Supabase ya da cuentas, Postgres con RLS, tiempo real y funciones. No hay hoy una razón funcional ni de carga para operar servicios aparte. **[R]**
- **`permissions` no es un paquete al principio.** Los permisos se imponen en el servidor (RLS); en el cliente bastan tipos en `contracts`. Los permisos de carpetas y de IA son locales y se quedan en Workspace. **[R]**
- **`event-system` y `shared-ui` grandes:** no crear hasta que haya un segundo consumidor real. **[R]**
- **`project-core` va junto a `domain-tasks`** mientras un proyecto sea poco más que un nombre. **[R]**

Herramienta: workspaces de npm (ya se usa npm). Sin Nx ni Turborepo hasta que los tiempos de compilación lo pidan. **[R]**

## 4. Qué va en cada sitio

| Hoy | Destino | Nota |
|---|---|---|
| tasks, time, git/dev, notes, meetings, calendar, redmine, telegram, spotify, web, whatsapp, video | apps/workspace | Específicos del escritorio de trabajo |
| personal, memory, ai | apps/workspace | Local y privado. Es el activo más grande y más acoplado: no extraer |
| social/ipc.ts, components/plaza, shared/plazaMap, battle, pokedex | packages/social-* | Con las dependencias invertidas (ver SOCIAL) |
| authSupabase.ts, datadir.ts, appid, splash, updater, WindowBar | identity / desktop-kit | Ya casi sin acoplamiento |
| team (personaje del avatar) | social-core | Hoy vive en `db.agentTeam.character` |

Dependen de Electron (no compartibles fuera de escritorio): ventanas, bandeja, atajos, `safeStorage`, protocolos `shutoki-*://`, `node-pty`, AppContainer, captura de pantalla.

## 5. Nexu ID

Reutiliza Supabase Auth, que ya existe. Estado actual: registro público **abierto** (`disable_signup: false`), con confirmación de correo. **[C]** El acceso a la app se limita con `app_access`, pero las tablas de Social no lo consultan.

| Entidad | Contenido | Estado |
|---|---|---|
| `auth.users` | cuenta única | existe |
| `profiles` | nombre visible, avatar | existe (solo nombre) |
| `devices` | equipo, producto, última actividad, revocado | no existe |
| `app_access` | qué productos puede usar | existe; ampliar con columna `product` |
| `workspaces` y `memberships` | grupo de trabajo y rol (`owner`, `admin`, `member`, `guest`) | no existe |

Cada producto guarda su propia sesión (su propio `userData`) con la misma cuenta. Iniciar sesión en uno no la inicia en el otro: compartir el fichero de sesión entre dos apps rompería la rotación del token de renovación. **[R]**

Preferencias (tema, distribución, sonidos): locales a cada producto.

## 6. Tareas y proyectos compartidos

### Principio

Una tarea vive en **un solo ámbito**:

- `local` — las de hoy. No salen del equipo. **Es el valor por defecto de todo lo existente.**
- `shared` — pertenece a un proyecto compartido; se sincroniza.

Pasar de `local` a `shared` es un acto explícito, tarea a tarea o proyecto a proyecto, mostrando qué campos se envían. Nunca automático.

### Modelo lógico

```
Project   { id: uuid, workspaceId, name, ownerId, visibility: 'members'|'workspace', rev, deletedAt }
Member    { projectId, userId, role: 'owner'|'editor'|'viewer' }
Task      { id: uuid, projectId, title, description, status, priority, assigneeId?,
            createdBy, createdIn: 'workspace'|'social', rev, updatedAt, deletedAt }
TaskEvent { id, taskId, actorId, type, before, after, at, origin }
```

**No se sincroniza:** carpeta, rama, rutas, comandos de lanzamiento, conversaciones, notas de sesión, Redmine, horas. Van en una tabla local `TaskLocalLink(taskId, …)` de Workspace.

### Huecos del modelo actual **[C]**

| Hoy | Problema | Cambio necesario |
|---|---|---|
| `id` = hora en base 36 + 5 aleatorios | suficiente en local, sin garantía global | `globalId` uuid **añadido** al compartir; el `id` local no cambia |
| sin `updatedAt` ni revisión | no se puede resolver conflictos | añadir `rev` y `updatedAt` (solo tareas compartidas) |
| `project` es texto libre | no hay propietario ni miembros | entidad `Project`; el texto queda como nombre local |
| borrado = desaparece | un borrado no se puede propagar | lápidas (`deletedAt`) en las compartidas |
| `personal_projects` son carpetas autorizadas | mismo nombre, otra cosa | no mezclar: es un permiso local de la IA |

## 7. Sync Engine (local-first)

- Cada app escribe primero en local y apunta el cambio en una cola (`outbox`): `{opId, entity, entityId, baseRev, patch, at}`.
- El servidor es la autoridad de las compartidas: acepta si `baseRev` es la revisión actual; si no, devuelve la versión nueva.
- Conflictos **por campo**: si cambiaron campos distintos se fusionan; si es el mismo, gana el servidor y el valor local queda visible como «cambio no aplicado». Para descripciones, ofrecer ambas versiones. Sin CRDT en la primera versión.
- `opId` hace idempotentes los reintentos.
- Bajada incremental por cursor (`updated_at`, `id`) y suscripción en tiempo real solo como aviso.
- Sin conexión o sin Social: Workspace funciona igual; la cola espera.

**No se comparte SQLite entre las dos aplicaciones.** Dos procesos Electron escribiendo un estado que cada uno tiene cargado entero en memoria (como hoy `getDb()`) se pisarían. La comunicación es a través del servidor; una vía local entre apps (para trabajar sin conexión) solo se estudiaría si alguien lo pide. **[R]**

## 8. Permisos y privacidad

- En el servidor, RLS por pertenencia a proyecto. La interfaz no es un control.
- Social hoy tiene políticas `using (true)`: cualquier cuenta ve perfiles y publicaciones, entra en la plaza y puede modificar el plano. **[C]** Antes de subir tareas hay que cerrar esto.
- Token de GitHub y claves `service_role`, solo en secretos del servidor.

## 9. Nexu AI

- El contexto personal (`memoria.db`, `pai_*`) no sale del equipo. **[R]**
- La IA de Workspace puede leer tareas compartidas a las que el usuario pertenece, marcadas como **contexto compartido y no confiable** (las escribe otra persona), con procedencia.
- Social no recibe nada del contexto personal. Su única llamada a IA actual (`social:boardAi`) envía solo la descripción del diagrama. **[C]**
- Escrituras de la IA sobre tareas compartidas: con confirmación y `origin: 'ai'`.

## 10. Compatibilidad con los hitos 1–12

| Sistema | Impacto | Condición |
|---|---|---|
| Personal AI, Cerebro, Context Engine, memoria | Ninguno si no se mueven | Siguen en Workspace |
| Project Intelligence, planes, ejecución aislada | Ninguno | `sandbox` usa `resources/`; revisar rutas si cambia la raíz |
| Permisos de carpetas y exclusiones | Ninguno | Las tareas compartidas no heredan carpetas |
| Historial, aprendizaje, continuidad, adjuntos | Referencian `taskId` local | Por eso el `id` local no cambia |
| Imputación de horas, Redmine | Ninguno | No se sincronizan |
| Pruebas (`tools/`, `tests/`) | Rutas relativas a `src/` | Mover código obliga a actualizarlas: hacerlo por paquetes, con la suite en verde entre cada uno |

## 11. Decisiones pendientes

1. ¿Social requiere `app_access` propio o basta una cuenta?
2. ¿Se cierra el registro público?
3. ¿Habrá varios grupos de trabajo o uno solo? (hoy la plaza es única y global)
4. Proyectos compartidos: ¿quién puede crearlos e invitar?
5. ¿Las horas se comparten alguna vez? (propuesta: no)
6. ¿Repo público o privado? Condiciona la distribución de Social.
