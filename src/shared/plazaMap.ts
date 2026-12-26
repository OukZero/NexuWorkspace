/** Mapa de la plaza (oficina): lo comparten el proceso principal (aparición) y la vista (dibujo y colisiones).
 *  Son dos capas del mismo tamaño:
 *  - objetos (PLAZA_MAP): . vacío · paredes: # lisa, E ladrillo, G cristal, N ventana, Q pizarra, R cuadro, O puerta ·
 *    escritorios: T doble pantalla, U portátil, W gaming, V pantalla de pie · S sofá · B estantería · M mesa ·
 *    K mostrador · L lámpara · plantas: P monstera, F helecho, Y cactus, A ficus, Z flores (bloquean el paso) ·
 *    sillas: C oficina, H gamer, J taburete (se pueden pisar) ·
 *    nuevos: p palmera, b bambú, u suculenta · m mesa redonda, n mesita · l lámpara de mesa · i impresora ·
 *    y teclado, o alfombrilla (se pisan) · en la pared: r reloj, j póster, f guirnalda ·
 *    Navidad: a árbol, e muñeco de nieve, s cascanueces (bloquean) · c bastones, g regalos, h muérdago (se pisan).
 *  - suelo (PLAZA_FLOOR): . moqueta · w madera · t baldosa · g césped · r alfombra · c cocina · d comedor · s sala ·
 *    alfombras u roja, v azul, y verde, o crema. En paredes: w panel de madera, t azulejo. */
export const PLAZA_COLS = 34
export const PLAZA_ROWS = 28
/** Primera fila de las salas privadas (bajo la oficina). */
export const PLAZA_ROOMS_Y = 22
/** Tamaño anterior del mapa (22 filas, salas desde la 16): los diseños guardados con él se amplían al cargarlos. */
const OLD_ROWS = 22
const OLD_ROOMS_Y = 16
/** Cuál sala privada ocupa el punto (1–3), o 0 si está en la oficina abierta. Se usa para que la voz no atraviese las paredes. */
/** Despachos individuales (uno por integrante): x de la primera celda y ancho; entre ellos hay un tabique de una celda. */
export const PLAZA_DESK_ROOMS = [{ x: 0, w: 4 }, { x: 5, w: 4 }, { x: 10, w: 4 }, { x: 15, w: 3 }, { x: 19, w: 4 }, { x: 24, w: 4 }]
/** Código de un escritorio en la capa `rot`: diseño de pantalla (0 de serie, 1 p, 2 m, 3 g, 4 e) + accesorios (bit 1 teclado, bit 2 alfombrilla, bit 4 espejado). */
const DESK_CODES = ['.pmge', 'abcfh', 'ijknq', 'stvwx', 'ABCDE', 'FGHIJ', 'KLMNO', 'PQRST', ...Array.from({ length: 8 }, (_, r) => Array.from({ length: 5 }, (_, d) => String.fromCharCode(0x200 + r * 5 + d)).join(''))]
export const PLAZA_DESK_CHARS = DESK_CODES.join('') + Array.from({ length: 160 }, (_, i) => String.fromCharCode(0x230 + i)).join('')
/** Escritorios tumbados 90° (r=1) o 270° (r=3): un bloque de 80 códigos cada uno (accesorios × diseño). */
const ROT1 = 0x230
const ROT3 = 0x280
export function deskDecode(c: string): { d: number; a: number; r: number } {
  const code = c.length === 1 ? c.charCodeAt(0) : 0
  if (code >= ROT1 && code < ROT3 + 80) {
    const r = code >= ROT3 ? 3 : 1
    const i = code - (r === 3 ? ROT3 : ROT1)
    return { d: i % 5, a: Math.floor(i / 5), r }
  }
  for (let a = 0; a < 16; a++) {
    const d = DESK_CODES[a]!.indexOf(c)
    if (d >= 0) return { d, a, r: 0 }
  }
  return { d: 0, a: 0, r: 0 }
}
export const deskEncode = (d: number, a: number, r = 0): string => (r === 1 || r === 3 ? String.fromCharCode((r === 3 ? ROT3 : ROT1) + (a & 15) * 5 + (d % 5)) : DESK_CODES[a & 15]![d % 5]!)

/** Escritorios sin nada (D horizontal, I vertical): su código añade el monitor (0 ninguno · 1 monitor · 2 doble · 3 portátil) a diseño y accesorios, con caracteres a partir de U+00C0. */
const EXT0 = 0xc0
export const PLAZA_EXT_RE = '\u00c0-\u02cf'
const EXT_MAX = 0x1ff
export const PLAZA_BARE_DESKS = 'DI'
export interface DeskInfo { d: number; a: number; mon: number; r?: number }
export const isDeskChar = (ch: string): boolean => ch.length === 1 && 'TUWVDI'.includes(ch)
export function deskGet(ch: string, c: string): DeskInfo {
  if (PLAZA_BARE_DESKS.includes(ch) && ch.length === 1) {
    const code = c.length === 1 ? c.charCodeAt(0) : 0
    const i = code >= EXT0 && code <= EXT_MAX ? code - EXT0 + 1 : 0
    // desde 160 el escritorio lleva planta (bit 8); por debajo es la codificación de siempre
    const j = i % 160
    return { d: j % 5, a: (Math.floor(j / 5) % 8) | (i >= 160 ? 8 : 0), mon: Math.floor(j / 40) }
  }
  return { ...deskDecode(c), mon: 0 }
}
/** Giro (0–3) de un escritorio con pantalla o portátil: 1 y 3 son verticales. */
export function deskRot(ch: string, c: string): number {
  return 'TUWV'.includes(ch) && ch.length === 1 ? deskDecode(c).r : 0
}
export function deskSet(ch: string, v: DeskInfo): string {
  if (PLAZA_BARE_DESKS.includes(ch) && ch.length === 1) {
    const i = ((v.mon % 4) * 8 + (v.a & 7)) * 5 + (v.d % 5) + (v.a & 8 ? 160 : 0)
    return i === 0 ? '.' : String.fromCharCode(EXT0 + i - 1)
  }
  return deskEncode(v.d, v.a, v.r ?? 0)
}

/** Zonas con luz propia: los 6 despachos (1–6), la sala de reuniones (7), la oficina abierta (8) y las estancias cerradas de dentro de ella:
 *  sala de estar (9), cocina (10) los 4 cubículos del norte (11–14) y los pasillos norte (15) y sur (16). 0 = sin interruptor. */
export const PLAZA_LIGHT_MEETING = 7
export const PLAZA_LIGHT_OFFICE = 8
export const PLAZA_LIGHT_ZONES = 16
/** Las zonas de siempre (1–8): solo ellas reciben la lámpara de sala del diseño de serie. */
export const PLAZA_BASE_ZONES = 8
/** Estancias con luz propia dentro de la oficina (zona → rectángulo, x1/y1 excluidos). Se miden sobre sus paredes. */
const SUBROOMS: Record<number, { x0: number; y0: number; x1: number; y1: number }> = {
  9: { x0: 10, y0: 9, x1: 20, y1: 20 },
  10: { x0: 20, y0: 9, x1: 28, y1: 20 },
  11: { x0: 10, y0: 0, x1: 14, y1: 4 },
  12: { x0: 15, y0: 0, x1: 19, y1: 4 },
  13: { x0: 20, y0: 0, x1: 24, y1: 4 },
  14: { x0: 25, y0: 0, x1: 28, y1: 4 },
  // pasillos de la oficina: cada uno es un espacio aparte, su lámpara no alumbra el otro
  15: { x0: 10, y0: 4, x1: 28, y1: 9 },
  16: { x0: 10, y0: 21, x1: 28, y1: 22 }
}
/** Rectángulos de las estancias que quedan dentro de una zona (se descuentan al oscurecerla). */
export const plazaLightHoles = (z: number): { x0: number; y0: number; x1: number; y1: number }[] => (z === PLAZA_LIGHT_OFFICE ? Object.keys(SUBROOMS).map((k) => plazaDarkRect(Number(k))) : [])
/** Piezas que dan luz: L lámpara de pie, l lámpara de mesa, k aplique de pared (alumbran solo a su alrededor) y X lámpara de sala (alumbra toda la sala). */
export const PLAZA_LAMPS = 'LlkX'
/** Radio de luz, en celdas, de las lámparas locales. La X solo lo usa en la oficina abierta, que es demasiado grande para alumbrarla entera. */
export const PLAZA_LAMP_RADIUS: Record<string, number> = { L: 7, l: 5, k: 6.5, X: 8 }
/** Límite entre la oficina y la terraza (pared exterior). */
export const PLAZA_OUTSIDE_X = 28
export function plazaLightZone(x: number, y: number): number {
  const r = plazaPrivateRoom(x, y)
  if (r > 0) return r
  if (y < 0 || y >= PLAZA_ROOMS_Y) return 0
  for (const k in SUBROOMS) {
    const q = SUBROOMS[k]!
    if (x >= q.x0 && x < q.x1 && y >= q.y0 && y < q.y1) return Number(k)
  }
  if (x < 9) return PLAZA_LIGHT_MEETING
  return x >= 10 && x < PLAZA_OUTSIDE_X ? PLAZA_LIGHT_OFFICE : 0
}
/** Las salas empiezan encendidas salvo los despachos (se apagan solos al quedar vacíos). */
export const plazaLightDefault = (z: number): boolean => z > 6
/** Rectángulo (en celdas) que se oscurece cuando la zona `z` (1–8) está apagada. */
export function plazaLightRect(z: number): { x0: number; y0: number; x1: number; y1: number } {
  if (z === PLAZA_LIGHT_MEETING) return { x0: 0, y0: 0, x1: 9, y1: PLAZA_ROOMS_Y }
  if (z === PLAZA_LIGHT_OFFICE) return { x0: 10, y0: 0, x1: PLAZA_OUTSIDE_X, y1: PLAZA_ROOMS_Y }
  if (z > PLAZA_LIGHT_OFFICE) return SUBROOMS[z]!
  const i = z - 1
  const r = PLAZA_DESK_ROOMS[i]!
  return { x0: i === 0 ? 0 : PLAZA_DESK_ROOMS[i - 1]!.x + PLAZA_DESK_ROOMS[i - 1]!.w + 1, y0: PLAZA_ROOMS_Y + 1, x1: r.x + r.w, y1: PLAZA_ROWS }
}

/** Rectángulo que se oscurece al dibujar la zona `z`: como plazaLightRect pero incluye las paredes que la rodean
 *  (si no, la columna 9, la 28 y la fila 22 quedaban siempre iluminadas y resaltaban sobre el suelo en penumbra). */
export function plazaDarkRect(z: number): { x0: number; y0: number; x1: number; y1: number } {
  const r = { ...plazaLightRect(z) }
  if (z === PLAZA_LIGHT_MEETING) r.x1 = 10
  else if (z === PLAZA_LIGHT_OFFICE) r.x1 = PLAZA_OUTSIDE_X + 1
  else if (z === 9 || z === 10) r.y1 = 21 // pared sur con la puerta
  else if (z <= PLAZA_DESK_ROOMS.length) {
    r.y0 = PLAZA_ROOMS_Y
    if (z > 1) r.x0 = PLAZA_DESK_ROOMS[z - 2]!.x + PLAZA_DESK_ROOMS[z - 2]!.w
    if (z === PLAZA_DESK_ROOMS.length) r.x1 = PLAZA_OUTSIDE_X + 1
  }
  return r
}

/** Cubículos de la pared norte, reclamables como despachos 7–10 (x de la primera celda y ancho; el tabique queda fuera). */
export const PLAZA_CUBICLES = [{ x: 10, w: 4 }, { x: 15, w: 4 }, { x: 20, w: 4 }, { x: 25, w: 4 }]
/** Total de despachos reclamables: los de abajo (1–6) y los cubículos (7–10). */
export const PLAZA_OFFICE_COUNT = PLAZA_DESK_ROOMS.length + PLAZA_CUBICLES.length
/** Rectángulo (en celdas) de un despacho 1–10; los cubículos no tienen zona de luz propia (comparten la de la oficina). */
export function plazaOfficeRect(r: number): { x0: number; y0: number; x1: number; y1: number } {
  if (r <= PLAZA_DESK_ROOMS.length) return plazaLightRect(r)
  const c = PLAZA_CUBICLES[r - PLAZA_DESK_ROOMS.length - 1]!
  return { x0: c.x, y0: 1, x1: c.x + c.w, y1: 3 }
}

export function plazaPrivateRoom(x: number, y: number): number {
  if (y < PLAZA_ROOMS_Y + 1) return 0
  const i = PLAZA_DESK_ROOMS.findIndex((r) => x < r.x + r.w + 1)
  return i < 0 ? 0 : i + 1
}

export interface PlazaLayout {
  obj: string[]
  floor: string[]
  /** orientación elegida a mano para las sillas: . automática · u d l r. Opcional: los diseños antiguos no la traen. */
  rot?: string[]
}

function build(): PlazaLayout {
  const o = Array.from({ length: PLAZA_ROWS }, () => Array.from({ length: PLAZA_COLS }, () => '.'))
  const f = Array.from({ length: PLAZA_ROWS }, () => Array.from({ length: PLAZA_COLS }, () => '.'))
  const put = (x: number, y: number, c: string, w = 1): void => {
    for (let i = 0; i < w; i++) o[y]![x + i] = c
  }
  const floor = (x: number, y: number, w: number, h: number, c: string): void => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) f[y + j]![x + i] = c
  }

  // pared del fondo: lisa, con ladrillo en la sala, cuadros, pizarra y ventanas sobre los escritorios
  put(0, 0, '#', PLAZA_COLS)
  put(0, 0, 'E', 9)
  put(6, 0, 'k')
  for (const x of [13, 18]) put(x, 0, 'k')
  put(2, 0, 'Q', 4)
  put(7, 0, 'R')
  for (const x of [14, 19, 23]) put(x, 0, 'R')
  for (const x of [11, 16, 21, 25]) put(x, 0, 'N', 2)
  // tabique entre la sala y la oficina: cristal arriba, puerta de dos celdas y pared abajo
  for (let y = 1; y < PLAZA_ROWS; y++) put(9, y, y < 7 ? 'G' : y < 9 ? 'O' : '#')
  // pared exterior: la terraza queda fuera de la oficina, a la que se sale por una puerta
  for (let y = 1; y < PLAZA_ROWS; y++) put(PLAZA_OUTSIDE_X, y, y < 7 || (y > 8 && y < PLAZA_ROOMS_Y) ? 'G' : y < 9 ? 'O' : '#')

  // sala de reuniones
  floor(0, 1, 9, PLAZA_ROOMS_Y - 1, 'w')
  floor(2, 3, 5, 5, 'r')
  put(3, 5, 'M', 3)
  put(3, 4, 'C', 3)
  put(3, 6, 'C', 3)
  put(6, 1, 'B', 2)
  put(8, 1, 'A')
  put(1, 1, 'F')
  put(1, 5, 'Z')
  put(8, 3, 'V')
  put(2, 11, 'W', 2)
  put(2, 12, 'H', 2)
  put(5, 11, 'U', 2)
  put(5, 12, 'J', 2)
  put(8, 14, 'L')
  put(1, 14, 'A')
  // segunda mesa de reuniones en el ala ampliada
  floor(2, 17, 5, 5, 'r')
  put(3, 19, 'M', 3)
  put(3, 18, 'C', 3)
  put(3, 20, 'C', 3)
  put(7, 21, 'F')
  put(1, 17, 'Z')
  put(7, 17, 'B', 2)

  // oficina: escritorios con sillas bajo las ventanas y otros dos en el centro
  const row = [['T', 'C'], ['U', 'C'], ['T', 'C'], ['W', 'H']] as const
  ;[11, 16, 21, 25].forEach((x, i) => {
    put(x, 1, row[i]![0], 2)
    put(x, 2, row[i]![1], 2)
  })
  put(13, 10, 'U', 2)
  put(13, 11, 'C', 2)
  put(18, 10, 'W', 2)
  put(18, 11, 'H', 2)
  put(14, 5, 'P')
  put(15, 5, 'Y')
  // tabiques de cubículo entre los escritorios de la pared norte (como en una oficina corporativa)
  for (const x of [14, 19, 24]) for (let y = 1; y <= 3; y++) put(x, y, '#')
  // frente acristalado de cada cubículo, con puerta (abierta por defecto) frente a su silla
  for (const x of [10, 13, 15, 18, 20, 23, 27]) put(x, 3, 'G')
  for (const x of [11, 16, 21, 25]) put(x, 3, 'O', 2)

  // ala ampliada de la oficina (filas 16–21): una fila más de escritorios con su silla, plantas y un sofá
  ;([['U', 'C'], ['T', 'C'], ['W', 'H'], ['T', 'C']] as const).forEach(([desk, chair], i) => {
    const x = [11, 16, 21, 25][i]!
    put(x, 18, chair, 2)
    put(x, 19, desk, 2)
  })
  put(10, 17, 'A')
  put(14, 17, 'F')
  put(19, 17, 'Y')
  put(27, 17, 'P')
  put(10, 21, 'S', 2)
  put(14, 21, 'n', 2)
  put(19, 21, 'F')
  put(27, 21, 'A')

  // zona de descanso con alfombra, sofá y mesa baja
  floor(20, 4, 6, 3, 'r')
  put(22, 4, 'S', 2)
  put(22, 5, 'M', 2)
  put(24, 4, 'L')
  put(20, 4, 'A')
  put(25, 6, 'Z')
  put(10, 13, 'S', 2)

  // cocina con baldosa, mostrador y taburetes
  floor(21, 11, 7, 5, 't')
  put(22, 14, 'K', 5)
  put(23, 13, 'C', 3)
  put(27, 11, 'A')
  put(22, 11, 'M', 2)
  put(22, 12, 'C', 2)
  // la cocina queda como sala acristalada, con puerta hacia la zona de espera
  for (let y = 11; y <= 15; y++) put(20, y, y === 13 || y === 14 ? 'O' : 'G')

  // zona de espera con alfombra, sofá y mesa baja
  floor(14, 12, 6, 4, 'r')
  put(15, 13, 'S', 2)
  put(15, 14, 'M', 2)
  put(14, 15, 'F')
  put(19, 12, 'A')
  put(19, 15, 'Z')

  // terraza exterior, fuera de la oficina: césped, una cubierta de madera con mesas y plantas
  const tx = PLAZA_OUTSIDE_X + 1
  floor(tx, 1, PLAZA_COLS - tx, PLAZA_ROWS - 1, 'g')
  floor(tx, 2, PLAZA_COLS - tx, 14, 'w')
  put(tx + 2, 4, 'M', 2)
  put(tx + 2, 3, 'C', 2)
  put(tx + 2, 5, 'C', 2)
  put(tx + 2, 11, 'M', 2)
  put(tx + 2, 10, 'C', 2)
  put(tx + 2, 12, 'C', 2)
  put(tx, 1, 'p')
  put(PLAZA_COLS - 1, 1, 'b')
  put(PLAZA_COLS - 1, 14, 'A')
  put(tx, 14, 'Z')
  put(PLAZA_COLS - 1, 18, 'p')
  put(tx, 18, 'u')
  put(tx + 2, 19, 'Z')
  put(PLAZA_COLS - 1, 7, 'L')

  // rincón verde
  floor(10, 14, 3, 2, 'g')
  put(10, 15, 'F')
  put(12, 15, 'A')
  put(27, 6, 'L')

  // seis despachos individuales, uno por integrante: puerta hacia la oficina y un escritorio con su silla
  put(0, PLAZA_ROOMS_Y, '#', PLAZA_OUTSIDE_X)
  for (let y = PLAZA_ROOMS_Y + 1; y < PLAZA_ROWS; y++) for (const r of PLAZA_DESK_ROOMS.slice(1)) put(r.x - 1, y, '#')
  PLAZA_DESK_ROOMS.forEach((r, i) => {
    floor(r.x, PLAZA_ROOMS_Y + 1, r.w, 5, i % 2 ? 'r' : 'w')
    const dx = r.w > 3 ? 1 : 0
    put(r.x + dx, PLAZA_ROOMS_Y, 'O', 2)
    // un solo escritorio con su silla, a un lado para dejar libre el paso desde la puerta
    const kind = i % 3
    put(r.x + r.w - 1, PLAZA_ROOMS_Y + 3, ['T', 'U', 'W'][kind]!)
    put(r.x + r.w - 1, PLAZA_ROOMS_Y + 4, kind === 2 ? 'H' : 'C')
  })

  // una lámpara de sala en cada sala, en la celda libre más cercana a su centro
  for (let z = 1; z <= PLAZA_BASE_ZONES; z++) {
    const r = plazaLightRect(z)
    const cx = (r.x0 + r.x1 - 1) / 2
    const cy = (r.y0 + r.y1 - 1) / 2
    let best: [number, number] | null = z <= PLAZA_DESK_ROOMS.length ? [r.x0, PLAZA_ROWS - 1] : null
    let bd = Infinity
    if (best && o[best[1]]![best[0]] !== '.') best = null
    for (let y = z <= PLAZA_DESK_ROOMS.length ? PLAZA_ROWS : Math.max(1, r.y0); y < r.y1; y++)
      for (let x = r.x0; x < r.x1; x++) {
        const d = Math.hypot(x - cx, y - cy)
        if (o[y]![x] === '.' && f[y]![x] !== 'g' && Math.abs(y - 7) > 1 && y !== PLAZA_ROOMS_Y - 1 && plazaLightZone(x, y) === z && d < bd) { bd = d; best = [x, y] }
      }
    if (best) o[best[1]]![best[0]] = 'X'
  }
  return { obj: o.map((r) => r.join('')), floor: f.map((r) => r.join('')), rot: o.map(() => '.'.repeat(PLAZA_COLS)) }
}

export const DEFAULT_PLAZA_LAYOUT: PlazaLayout = build()

/** Capas en uso: se modifican en el sitio al editar la oficina, así las colisiones siempre ven el diseño actual. */
export const PLAZA_MAP: string[] = [...DEFAULT_PLAZA_LAYOUT.obj]
export const PLAZA_FLOOR: string[] = [...DEFAULT_PLAZA_LAYOUT.floor]
export const PLAZA_ROT: string[] = [...DEFAULT_PLAZA_LAYOUT.rot!]

/** Dónde aparece quien entra (el pasillo central, que el editor deja siempre libre). */
export const PLAZA_SPAWN = { x: 14, y: 7.5 }
/** Hasta dónde se oye un mensaje (en celdas). */
export const PLAZA_HEARING = 6

export const PLAZA_ZONES = [
  { name: 'Sala de reuniones', x: 1, y: 2.3 },
  { name: 'Oficina', x: 10, y: 1 },
  { name: 'Cocina', x: 21, y: 11 },
  { name: 'Terraza', x: 29.2, y: 1.2 },
  ...Array.from({ length: 6 }, (_, i) => ({ name: `Despacho ${i + 1}`, x: [0.2, 5.2, 10.2, 15.2, 19.2, 24.2][i]!, y: PLAZA_ROOMS_Y + 0.3 }))
]

/** Todo lo que cierra el paso; la puerta O solo en la fila 0 (en el tabique se cruza). */
export const PLAZA_BLOCKERS = '#NQEGRrjfkwtTUWSBMKLPFYAZVXDIpbumnliaesdvx1234567890%&=+@$'
export const PLAZA_WALLS = '#NQEGROrjfkwt'
/** Adornos que cuelgan de una pared base (# E w t): se guardan en la capa rot de esa celda, así no sustituyen la pared. */
export const PLAZA_DECOR = 'QRrjfk'

const okRows = (rows: unknown, re: RegExp): rows is string[] => Array.isArray(rows) && rows.length === PLAZA_ROWS && rows.every((r) => typeof r === 'string' && r.length === PLAZA_COLS && re.test(r))

/** Valida un diseño guardado (tamaño, caracteres conocidos y pared del fondo) y lo aplica; si no vale, no toca nada. */
export function applyPlazaLayout(l: unknown): PlazaLayout | null {
  let { obj, floor, rot } = (l ?? {}) as Partial<PlazaLayout>
  // diseño del tamaño anterior: se insertan las filas nuevas (las del diseño de serie) entre la oficina y los despachos
  const grow = (rows: unknown, base: readonly string[] | undefined, blank = false): string[] | undefined => {
    if (!Array.isArray(rows) || rows.length !== OLD_ROWS) return rows as string[] | undefined
    const extra = Array.from({ length: PLAZA_ROWS - OLD_ROWS }, (_, i) => (blank ? '.'.repeat(PLAZA_COLS) : base![OLD_ROOMS_Y + i]!))
    return [...rows.slice(0, OLD_ROOMS_Y), ...extra, ...rows.slice(OLD_ROOMS_Y)] as string[]
  }
  obj = grow(obj, DEFAULT_PLAZA_LAYOUT.obj)
  floor = grow(floor, DEFAULT_PLAZA_LAYOUT.floor)
  rot = grow(rot, undefined, true)
  if (!okRows(obj, /^[#NQEGROrjfkwtTUWPFYAZSBMKLCHJVXDIpbumnliyoqacegshdvxz1234567890%&=+@$^.]+$/) || !okRows(floor, /^[.wtgrcdsuvyo]+$/)) return null
  if (!/^[#NQEGROrjfkwt]+$/.test(obj[0]!)) return null
  // sin `rot` válido se conservan las orientaciones actuales; las que ya no tienen silla debajo se limpian
  const keep = okRows(rot, new RegExp(`^[.udlrpmgeabcfhijknqstvwxA-T123${PLAZA_EXT_RE}]+$`)) ? rot : PLAZA_ROT
  // sillas (C, H): u d l r · pantallas de los escritorios (T, U, W, V): p programador, m marketing, g diseño, e correo
  const clean = keep.map((r, y) =>
    [...r]
      .map((c, x) => {
        const o = obj[y]![x]!
        if ('CH'.includes(o)) return 'udlr'.includes(c) ? c : '.'
        if ('TUWV'.includes(o)) return PLAZA_DESK_CHARS.includes(c) ? c : '.'
        if ('DI'.includes(o)) return c.length === 1 && c.charCodeAt(0) >= EXT0 && c.charCodeAt(0) <= EXT_MAX ? c : '.'
        // puerta: c madera cerrada · g cristal · m metálica · b blanca · ventana: a amanecer, b atardecer, d día, g persiana
        if (o === 'O') return c.length === 1 && 'cgmbGMB'.includes(c) ? c : '.'
        if (o === 'N') return 'abdgvt'.includes(c) && c.length === 1 ? c : '.'
        // pared base: la capa rot guarda su adorno (cuadro, reloj, pizarra…), que se pinta encima
        if ('#Ewt'.includes(o)) return c.length === 1 && PLAZA_DECOR.includes(c) ? c : '.'
        // el resto de muebles guarda su giro: 1 = 90°, 2 = 180° (x, espejado, es lo mismo), 3 = 270°
        return '123x'.includes(c) && c.length === 1 && !PLAZA_WALLS.includes(o) && o !== '.' ? (c === 'x' ? '2' : c) : '.'
      })
      .join('')
  )
  PLAZA_MAP.splice(0, PLAZA_MAP.length, ...obj)
  PLAZA_FLOOR.splice(0, PLAZA_FLOOR.length, ...floor)
  PLAZA_ROT.splice(0, PLAZA_ROT.length, ...clean)
  return { obj: [...obj], floor: [...floor], rot: [...clean] }
}

export function plazaTile(x: number, y: number): string {
  return PLAZA_MAP[Math.floor(y)]?.[Math.floor(x)] ?? '#'
}

export const plazaBlocked = (x: number, y: number): boolean => {
  const t = plazaTile(x, y)
  // la puerta cierra el paso en la pared del fondo o cuando está cerrada (marca c en `rot`)
  return PLAZA_BLOCKERS.includes(t) || (t === 'O' && (Math.floor(y) === 0 || 'cgmb'.includes(PLAZA_ROT[Math.floor(y)]?.[Math.floor(x)] ?? '.')))
}

/** Hacia dónde mira quien se sienta en (x, y): al escritorio o la mesa que tenga delante ('u' = de espaldas a la cámara); por defecto, de frente. */
export type ChairFace = 'u' | 'd' | 'l' | 'r'
export function chairFacing(rows: readonly string[], x: number, y: number, rot: readonly string[] = PLAZA_ROT): ChairFace {
  // la orientación elegida a mano manda sobre la automática (solo sillas)
  const manual = rot[y]?.[x]
  if (manual && 'udlr'.includes(manual) && 'CH'.includes(rows[y]?.[x] ?? '')) return manual as ChairFace
  // sofás y taburetes girados a mano: 90° mira a la izquierda, 180° de espaldas, 270° a la derecha
  const here = rows[y]?.[x] ?? ''
  if (here === 'S' || here === 'J') {
    if (manual === '1') return 'l'
    if (manual === '2' || manual === 'x') return 'u'
    if (manual === '3') return 'r'
    if (here === 'S') return 'd'
  }
  const at = (yy: number): string => rows[yy]?.[x] ?? '#'
  const side = (xx: number): string => rows[y]?.[xx] ?? '#'
  if ('TUWMKD'.includes(at(y + 1))) return 'd'
  if ('TUWMKD'.includes(at(y - 1))) return 'u'
  // sin mesa delante ni detrás pero con una al costado: se sienta de lado, mirándola (los sofás no)
  if (rows[y]?.[x] !== 'S') {
    if ('TUWMKDI'.includes(side(x + 1))) return 'r'
    if ('TUWMKDI'.includes(side(x - 1))) return 'l'
  }
  return 'd'
}

/** Pieza efectiva de una celda: un adorno sobre pared cuenta como el adorno (para las luces de los apliques). */
export function plazaEff(x: number, y: number): string {
  const c = PLAZA_MAP[y]?.[x] ?? '#'
  const q = PLAZA_ROT[y]?.[x] ?? '.'
  return '#Ewt'.includes(c) && q.length === 1 && PLAZA_DECOR.includes(q) ? q : c
}
