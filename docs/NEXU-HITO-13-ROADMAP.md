# Hito 13 — Roadmap

Complejidad: S (pequeña), M (media), L (grande). El orden importa: primero lo que duele y lo que expone datos; la separación, después.

| Hito | Contenido | Depende de | Riesgo | Tam. |
|---|---|---|---|---|
| **14. Rendimiento, seguridad de Social y publicación** | ver abajo | — | Bajo–medio | M |
| 15. Guardado y estado incrementales | enviar cambios en vez de todo el `DB`; guardar sin serializar todo; copias fuera del hilo principal | 14 | Medio: toca el núcleo | L |
| 16. Desacoplar sin mover | iconos fuera de `plaza/`; puertos de Social; cortar ciclos entre features; `types.ts` por dominios | 14 | Medio | M |
| 17. Monorepo | workspaces, `apps/workspace` primero, paquetes puros (`contracts`, `identity`, `desktop-kit`) | 16 | Medio: rutas, CI, pruebas | M |
| 18. Nexu ID y permisos | grupos, roles, dispositivos, RLS por pertenencia, registro por invitación | 14 | Medio | M |
| 19. Nexu Social independiente | `apps/social`, instalador y canal propios; integrada opcional en Workspace | 16, 17, 18 | Medio–alto | L |
| 20. Tareas y proyectos compartidos | modelo, cola de cambios, conflictos, compartir explícito | 18, 19 | Alto: datos | L |

## Hito 14 — recomendado

1. No hacer esperar la ventana por el splash (quitar o reducir los 900 ms mínimos).
2. Cargar bajo demanda `exceljs`, `playwright-core`, `msedge-tts`.
3. Reducir el instalador.
4. Cerrar Social: registro, políticas `using (true)`, plano.
5. Publicar solo con tag y con `typecheck` y pruebas en verde.

Criterios de aceptación:

- Ventana principal visible en menos de 1,8 s con el mismo método de medición (hoy 2,2–2,7 s).
- Instalador por debajo de 220 MB con todas las funciones probadas en la versión empaquetada.
- Una cuenta sin `app_access` no lee ni escribe nada de Social (prueba contra un proyecto de pruebas).
- Un push a `main` sin tag no publica.

## Criterios de los siguientes

- **15:** coste de un cambio pequeño independiente del tamaño del historial; ninguna pausa de más de 100 ms por copias.
- **16:** `social` no importa nada de Workspace salvo puertos; sin ciclos entre features (comprobado en CI).
- **17:** mismo instalador y mismos datos que antes; suites en verde.
- **18:** matriz de permisos probada con RLS, incluidos los casos negativos.
- **19:** Social instala, abre, actualiza y cierra sin Workspace; Workspace sin Social no carga su código.
- **20:** dos equipos, sin conexión y con conflictos, convergen sin pérdida; ninguna tarea local sale sin acción explícita; las bases actuales se conservan (migración probada sobre copias).
