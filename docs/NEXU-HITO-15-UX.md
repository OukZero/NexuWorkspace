# Hito 15 — Selectores del asistente

Sin librerías nuevas (Radix Popover y los glifos ya estaban).

## Modo

Control segmentado dentro del compositor: icono y nombre, activo con color propio, explicación en tooltip. Una sola parada de tabulación; flechas para cambiar. Si el texto restringe lo elegido, se ve «Se enviará como…» antes de enviar. Cada mensaje enviado lleva su etiqueta de modo.

## Proveedor y modelo (`ModelPicker`)

Un botón con punto de color, proveedor y modelo activos. El desplegable muestra proveedores con su estado (activo, listo, sin sesión, no instalado, con clave de API, no disponible aquí) y los modelos del proveedor, más «Otro modelo». Flechas, Inicio, Fin, Escape y foco visible. Con la conversación iniciada, elegir otro proveedor abre una nueva. Un chat nuevo recupera el último modelo usado con ese proveedor. Cambiar proveedor o modelo no cambia el modo.

En conversaciones generales solo Claude está disponible, y el desplegable dice por qué.

## Ventana baja (≤ 640 px de alto)

Cabecera y compositor compactos y sin la fila de atajos (siguen con «/»). A 900×560 el hilo queda muy bajo, sobre todo con un aviso visible: nada se sale de la columna, pero es el límite de ese tamaño.

## No cambiado

Adjuntos, menú «Más» (perfil, agentes, skills, contexto) y los indicadores de carga y ejecución.
