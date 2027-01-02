# Hito 13 — Auditoría de Social

**[C]** comprobado en el código · **[I]** inferido · **[P]** pendiente de validar en ejecución.
Social **no se ejecutó con usuarios reales**: no hay cuentas de prueba y no se crean cuentas externas.

## 1. Arquitectura actual

| Capa | Archivos |
|---|---|
| Proceso principal | `src/main/features/social/ipc.ts` (555 líneas, 33 canales) |
| Interfaz | `src/renderer/src/components/plaza/` (PlazaRoom 3.168 líneas, PlazaScene 2.351, Duel, Pixel, Walker, Pet, Board, Call…) |
| Compartido | `shared/plazaMap.ts`, `battle.ts`, `pokedex.ts`, `plazaRtc`, `plazaMedia` |
| Servidor | `supabase/schema.sql`: `profiles`, `posts`, `plaza_layout`, `plaza_admins`, `plaza_offices`, canal `plaza` |

- Sesión propia en `social-session.bin` (cifrada con `safeStorage` si está disponible). **[C]**
- URL y clave publicable escritas en el código (`ipc.ts`), duplicadas con `resources/auth.config.json`. **[C]**
- Presencia, movimiento, chat, emotes, llamadas y pizarra viajan por un canal en tiempo real; audio y vídeo por WebRTC con señalización en el mismo canal. **[C]**
- Persisten: publicaciones, perfiles, plano, luces y oficinas. El chat de la plaza no se guarda. **[C]**
- Ya puede abrirse en su propia ventana (`window:social`), pero es el mismo proceso y los mismos datos. **[C]**

## 2. Carga y ciclo de vida

- La interfaz se carga bajo demanda (`lazy`), un fragmento de unos 531 KB. **[C]**
- El código del proceso principal se carga siempre, junto con `@supabase/supabase-js` (43 ms medidos al requerirlo). **[C]**
- La conexión no se abre hasta entrar en la plaza. **[C]**
- Tras visitar Social una vez, la vista queda montada y oculta al cambiar de sección. **[C]** Su bucle `requestAnimationFrame` y los intervalos de 500 ms no se detienen al ocultarse. **[I]** Mantener la presencia es intencionado; seguir animando no hace falta. **[P]** medir CPU con sesión real.

## 3. Qué la ata a Workspace **[C]**

| Dependencia | Para qué | Cómo cortarla |
|---|---|---|
| `db.getDb()` | personaje (`agentTeam.character`), ajustes | almacén propio de perfil |
| `time/timer.activeEntry` | mostrar la tarea en curso | interfaz `presenceSource.currentActivity()` que Workspace implementa |
| `ai/summary.askClaude` | generar diagramas de la pizarra | proveedor opcional; sin él se oculta el botón |
| `meetings.setShareSource` | compartir pantalla (manejador de `getDisplayMedia`) | mover el manejador a `desktop-kit` |
| `windows`, `notify`, `api()` | ventana, avisos, IPC | `desktop-kit` |
| `store`, `ui`, `theme` (renderer) | estado y diálogos | contexto propio mínimo |
| `Companion`, `DiagramCanvas`, `spotify` | compañero, pizarra, escuchar juntos | `DiagramCanvas` a paquete; Spotify opcional |

Dependencia inversa: ~40 componentes ajenos importan `plaza/glyphs` (los iconos) y el compañero importa `PlazaPet`. **Los iconos deben salir de `plaza/` antes de separar nada.**

## 4. Qué impide que funcione sola hoy

1. No tiene punto de entrada, ventana principal, datos ni instalador propios.
2. Lee el estado de Workspace (`getDb()`) para perfil y actividad.
3. Su registro y acceso dependen de canales IPC de la app.
4. No tiene tareas propias: de Workspace solo muestra el título de la tarea en curso, si el usuario lo activa. No hay integración de tareas ni proyectos.
5. Imágenes, iconos y estilos mezclados con los de la app.

## 5. Seguridad y privacidad (antes de distribuirla aparte)

| Hallazgo | Severidad |
|---|---|
| Registro público abierto (`social:signUp`, `disable_signup:false`) | Alta |
| Perfiles y publicaciones visibles para cualquier cuenta (`using (true)`) | Alta |
| Cualquier cuenta entra en el canal `plaza` y puede escribir en él | Alta |
| Cualquier cuenta puede modificar el plano (`plaza_layout`) | Media |
| No hay grupos: una sola plaza global | Media (condiciona el producto) |

Fuente: `supabase/schema.sql` y la respuesta pública de `/auth/v1/settings`. No sé si la base en producción coincide exactamente con el archivo. **[P]**

## 6. Requisitos para ser un producto

- `apps/social` con su `appId`, `userData`, icono, instalador y canal de actualización.
- `social-core` sin Electron (protocolo, presencia, mapa) y `social-ui`.
- Identidad compartida (`packages/identity`) y grupos con RLS.
- Tareas compartidas a través de `domain-tasks` + `sync`, no leyendo Workspace.
- Pruebas: hoy no hay ninguna específica de Social. **[C]**

## 7. Reparto

- **Compartido:** identidad, perfil y avatar, presencia, tareas y proyectos compartidos, iconos, diagramas.
- **Solo Social:** plaza, movimiento, mascotas, duelos, decoración, llamadas.
- **Integrada en Workspace (opcional):** `social-ui` cargada bajo demanda, con los puertos `presenceSource`, `aiProvider` y `mediaShare`. Con el ajuste desactivado no se requiere ni el código del proceso principal.
