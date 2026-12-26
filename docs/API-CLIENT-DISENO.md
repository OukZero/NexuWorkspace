# Módulo API (cliente HTTP tipo Postman): diseño visual

Issue: #103 PostmanNexu · Rama: `feat/api-client-postman`

Referencia: capturas adjuntas (versión oscura y clara del mismo estado: colección «Tareas Nexu», pestañas, parámetros y respuesta JSON).

## 1. Principios

1. **Usar tokens, no colores fijos.** Hoy `apiclient.css` usa `var(--ln)`, `var(--muted)`, `var(--accent)`, pero los métodos HTTP tienen colores hexadecimales fijos. Eso rompe el tema claro. Todo color nuevo sale de una variable del tema.
2. **Acento = variable.** El botón «Enviar», la pestaña activa y el ítem seleccionado usan `var(--accent)`. Así funcionan los 10 acentos de `theme.ts` (en las capturas es «rosa»: `#ff7ab6` en oscuro, `#d6336c` en claro).
3. **Densidad de herramienta.** Es una vista de trabajo: texto de 12–13 px, filas de 28–32 px, separadores de 1 px. Sin sombras decorativas dentro del módulo.
4. **Texto siempre legible.** Cuerpo y datos ≥ 4,5:1; texto secundario ≥ 4,5:1 también (en este módulo no usamos «muted» más claro que eso).
5. **Heredar el tema global.** El módulo sigue `data-theme` de la app. No tiene conmutador propio: el «Claro / Oscuro» de las capturas se elimina del diseño (en el código no existía; el único conmutador es el global de la barra de usuario).

## 2. Tokens de color

Ambos temas usan las mismas variables que ya define `styles/base/style.css`. Solo se añaden las que faltan para el módulo.

### 2.1 Superficies y texto (valores reales de `style.css`)

| Rol | Variable | Oscuro | Claro | Uso |
|---|---|---|---|---|
| Fondo de la app | `--bg` | `#0c0d10` | `#fbfbfa` | Fondo general, barra superior |
| Panel (sidebar, editor) | `--panel` | `#131519` | `#ffffff` | Columna de colecciones, área de petición |
| Panel secundario | `--panel2` | `#1a1d23` | `#f2f2f0` | Pestañas inactivas, fondo de cabeceras de tabla, campos de respuesta |
| Línea | `--ln` / `--line` | `#22252c` | `#e8e8e5` | Separadores, bordes de campos |
| Línea fuerte | `--line2` | `#31353e` | `#d6d6d2` | Bordes de inputs en foco o campos de tabla |
| Texto principal | `--text` | `#e9eaee` | `#17181b` | Nombres, URL, valores |
| Texto secundario | `--muted` | `#80858f` | `#6b6e75` | Etiquetas (CLAVE, VALOR), contadores, tiempos |

Contraste medido (WCAG):

| Par | Oscuro | Claro |
|---|---|---|
| Texto / fondo app | 16,2:1 | 17,2:1 |
| Texto / panel | 15,2:1 | — |
| Texto / panel2 | 14,0:1 | 15,8:1 |
| Secundario / panel | 4,9:1 | 5,1:1 |
| Secundario / panel2 | 4,6:1 | 4,6:1 |

El secundario es el punto más justo en ambos temas. **No** bajar `--muted` más oscuro en oscuro ni más claro en claro.

### 2.2 Acento y texto sobre acento

| Rol | Variable | Oscuro | Claro | Contraste |
|---|---|---|---|---|
| Acento (ejemplo «rosa») | `--accent` | `#ff7ab6` | `#d6336c` | 7,6:1 / 4,6:1 sobre panel |
| Texto sobre acento | `--on-accent` | `#0c0d10` | `#ffffff` | 8,1:1 / 4,6:1 |
| Fondo de selección (ítem activo) | `color-mix(var(--accent) 16%, transparent)` | | | Solo fondo, el texto sigue en `--text` |
| Fondo de hover | `color-mix(var(--accent) 10%, transparent)` | | | |

El botón «Enviar» es el único elemento con acento sólido. El resto del acento se usa en línea (pestaña activa, borde de foco, casilla marcada).

### 2.3 Métodos HTTP (decisión: acento)

Los métodos usan **`var(--accent)`**, no colores fijos. Así la etiqueta se adapta a cualquier acento de `theme.ts` y a claro/oscuro sin tokens extra. Se muestran como texto del acento sobre fondo al 13 %. El texto del método (GET, POST, PUT…) es lo que los distingue, no el color.

Consecuencia: los seis métodos tienen el mismo color. Si más adelante se quiere distinguirlos, sería una variante opcional, no el valor por defecto.

Los estados HTTP (2xx/3xx/4xx/5xx) no son métodos y siguen con colores semánticos del tema: `--accent2` (éxito), `--warn`, `--danger`. Los hexadecimales fijos del módulo se han quitado.

### 2.4 Estados de respuesta

| Estado | Variable | Oscuro | Claro |
|---|---|---|---|
| 2xx (éxito) | `--accent2` | `#4fd8a6` | `#0c7553` |
| 3xx / 4xx leve | `--warn` | `#f5b04c` | `#9a5a00` |
| 4xx / 5xx / error de red | `--danger` | `#ff6b7a` | `#c4223a` |

Las píldoras de estado usan borde del mismo color y fondo al 12 %. Nunca solo color: el texto dice «200 OK», «404 Not Found».

### 2.5 Código JSON (cuerpo de respuesta)

El cuerpo de respuesta usa tipografía monoespaciada y colores de sintaxis. Se reutiliza `--code-bg` de `style.css` y se añaden cuatro tokens:

| Token | Oscuro | Claro | Uso |
|---|---|---|---|
| `--json-key` | `#ff9ec4` | `#8a1f5a` | Claves |
| `--json-str` | `#9be3a6` | `#1f6b3a` | Cadenas |
| `--json-num` | `#f5b04c` | `#8a4f00` | Números, booleanos |
| `--json-punc` | `#80858f` | `#6b6e75` | Llaves, comas, dos puntos |

Fondo del visor: `--code-bg` (`#090a0c` oscuro · `#f4f4f2` claro). Números de línea en `--muted` con `--line` a la derecha.

## 3. Estructura y medidas

```
┌──────────┬───────────────────────────────────────────────────────────┐
│ Cabecera API · Entorno (select) · Variables            [ Heredar ] │  44 px
├──────────┬───────────────────────────────────────────────────────────┤
│ Buscar   │ Pestañas de petición (+)                                 │  34 px
│ + Nueva  ├───────────────────────────────────────────────────────────┤
│ Importar │ [MÉTODO ▾] [ URL ………………………………………… ] [Guardar] [Enviar ▾] │  40 px
│ Exportar ├───────────────────────────────────────────────────────────┤
│          │ Parámetros · Cabeceras · Cuerpo · Auth · Scripts          │  34 px
│ ▸ Colec. │ CLAVE         VALOR                                       │
│   ▸ peti │ ☑ estado      activa                               ✕      │  28 px/fila
│ RECIENTES│ ☐ Clave       Valor                                       │
├──────────┴───────────────────────────────────────────────────────────┤
│ Respuesta 200 OK · 142 ms · 1,8 KB    [Guardar ejemplo] [Copiar]     │  34 px
│ Cuerpo · Cabeceras (7) · Cookies · Pruebas                  JSON UTF-8│
│ 1 { 2   "total": 2, …                                              │
└───────────────────────────────────────────────────────────────────────┘
```

| Elemento | Medida |
|---|---|
| Sidebar de colecciones | 250 px (ya en `.apic-side`) |
| Fila de petición en la sidebar | 28 px, `padding 5px 6px`, radio 6 px |
| Barra de URL | 40 px; campo con radio 6 px, borde `--ln`, foco `--accent` |
| Botón «Enviar» | Alto 34 px, fondo `--accent`, texto `--on-accent`, peso 600 |
| Pestañas | Alto 34 px; activa con subrayado 2 px `--accent` y texto `--text`; inactiva `--muted` |
| Filas de tabla clave/valor | 28 px; cuadrícula `20px 1fr 1.5fr 26px` (ya existe) |
| Cabeceras de tabla | Fondo `--panel2`, texto `--muted`, 11 px, mayúsculas, peso 600 |
| Separador de respuesta | Arrastrable, 4 px, con indicador de 40 px centrado |

Tipografía: UI `var(--fs-*)` del tema (13 px base en este módulo); URL, valores y JSON en `var(--mono)`.

## 4. Estados de interacción

| Estado | Oscuro | Claro |
|---|---|---|
| Hover fila de colección | `color-mix(accent 10 %)` | igual |
| Ítem seleccionado | `color-mix(accent 16 %)` + texto `--text` | igual |
| Pestaña activa | Subrayado `--accent`, texto `--text` | igual |
| Pestaña con cambios sin guardar | Punto 6 px `--accent` antes del nombre | igual |
| Foco (teclado) | Contorno 2 px `--accent`, offset 1 px | igual |
| Campo deshabilitado / fila desactivada | Texto `--muted`, opacidad 0,5 en la fila | igual |
| Error de petición | Borde y texto `--danger`, fondo `--danger` al 8 % | igual, con sus valores de claro |
| Placeholder | `--muted` | `--muted` (ya cumple 4,6:1) |

## 5. Ejemplo de tokens CSS

Esto va en `styles/base/style.css` (variables de cada tema) o en `styles/features/apiclient.css` si solo afecta al módulo. Recomiendo lo segundo y declararlos en `.apic` para no tocar la base:

```css
/* styles/features/apiclient.css — métodos con el acento del tema */
.m-GET, .m-POST, .m-PUT, .m-PATCH, .m-DELETE {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 13%, transparent);
  border-radius: 4px; padding: 1px 5px; font-weight: 700;
}
.m-HEAD, .m-OPTIONS {
  color: var(--muted);
  background: color-mix(in srgb, var(--muted) 13%, transparent);
  border-radius: 4px; padding: 1px 5px; font-weight: 700;
}
/* Estados: colores del tema, sin hexadecimales fijos */
.apic-stat .ok { color: var(--accent2) }
.apic-stat .warn { color: var(--warn) }
.apic-stat .bad { color: var(--danger) }
```

Todas las variables usadas (`--accent`, `--accent2`, `--warn`, `--danger`, `--muted`) existen en cada tema de `style.css`, por eso no hace falta declarar nada en `.apic`.

## 6. Decisiones

1. **Conmutador Claro / Oscuro del módulo: eliminado.** El módulo hereda el tema global. (En el código no existía; solo estaba en la captura.)
2. **Métodos HTTP con el acento** (`var(--accent)`), para que se adapten a cualquier color y a claro/oscuro. Consecuencia: los métodos no se distinguen por color, solo por el texto.
3. **Estados HTTP** con `--accent2`, `--warn` y `--danger`: son semánticos y también se adaptan al tema.
4. **Abierto:** los colores de sintaxis JSON (§2.5) siguen fijos. Si quieres que también usen el acento, se cambian las cuatro claves por `var(--accent)` y variantes.
5. **Densidad:** filas de 28 px en ambos temas.

## 7. Checklist

- [x] Quitar colores fijos de `.m-*` → `var(--accent)`.
- [x] Estados `.apic-stat`, `.apic-err`, `.apic-warn` → variables del tema.
- [ ] Probar con los 10 acentos de `ACCENTS` en ambos temas (en claro, «ámbar» y «lima» sobre fondo blanco: revisar el contraste del texto del método).
- [ ] Probar modo `system` y el tema «glass» si aplica.
