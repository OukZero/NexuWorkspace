/** Mapa de la plaza (oficina): lo comparten el proceso principal (aparición) y la vista (dibujo y colisiones).
 *  Son dos capas del mismo tamaño:
 *  - objetos (PLAZA_MAP): . vacío · paredes: # lisa, E ladrillo, G cristal, N ventana, Q pizarra, R cuadro, O puerta ·
 *    escritorios: T doble pantalla, U portátil, W gaming, V pantalla de pie · S sofá · B estantería · M mesa ·
 *    K mostrador · L lámpara · plantas: P monstera, F helecho, Y cactus, A ficus, Z flores (bloquean el paso) ·
 *    sillas: C oficina, H gamer, J taburete (se pueden pisar).
 *  - suelo (PLAZA_FLOOR): . moqueta · w madera · t baldosa · g césped · r alfombra. */
export const PLAZA_COLS = 28
export const PLAZA_ROWS = 16

export interface PlazaLayout {
  obj: string[]
  floor: string[]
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
  put(2, 0, 'Q', 4)
  put(7, 0, 'R')
  for (const x of [14, 19, 23]) put(x, 0, 'R')
  for (const x of [11, 16, 21, 25]) put(x, 0, 'N', 2)
  // tabique entre la sala y la oficina: cristal arriba, puerta de dos celdas y pared abajo
  for (let y = 1; y < PLAZA_ROWS; y++) put(9, y, y < 7 ? 'G' : y < 9 ? 'O' : '#')

  // sala de reuniones
  floor(0, 1, 9, 15, 'w')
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

  // zona de descanso con alfombra, sofá y mesa baja
  floor(20, 4, 6, 3, 'r')
  put(22, 4, 'S', 2)
  put(22, 5, 'M', 2)
  put(24, 4, 'L')
  put(20, 3, 'A')
  put(25, 6, 'Z')
  put(10, 13, 'S', 2)

  // cocina con baldosa, mostrador y taburetes
  floor(21, 11, 7, 5, 't')
  put(22, 14, 'K', 5)
  put(23, 13, 'J', 3)
  put(27, 11, 'A')

  // rincón verde
  floor(10, 14, 3, 2, 'g')
  put(10, 15, 'F')
  put(12, 15, 'A')
  put(27, 7, 'L')

  return { obj: o.map((r) => r.join('')), floor: f.map((r) => r.join('')) }
}

export const DEFAULT_PLAZA_LAYOUT: PlazaLayout = build()

/** Capas en uso: se modifican en el sitio al editar la oficina, así las colisiones siempre ven el diseño actual. */
export const PLAZA_MAP: string[] = [...DEFAULT_PLAZA_LAYOUT.obj]
export const PLAZA_FLOOR: string[] = [...DEFAULT_PLAZA_LAYOUT.floor]

/** Dónde aparece quien entra (el pasillo central, que el editor deja siempre libre). */
export const PLAZA_SPAWN = { x: 14, y: 7.5 }
/** Hasta dónde se oye un mensaje (en celdas). */
export const PLAZA_HEARING = 6

export const PLAZA_ZONES = [
  { name: 'Sala de reuniones', x: 1, y: 2.3 },
  { name: 'Oficina', x: 10, y: 1 },
  { name: 'Cocina', x: 21, y: 11 }
]

/** Todo lo que cierra el paso; la puerta O solo en la fila 0 (en el tabique se cruza). */
export const PLAZA_BLOCKERS = '#NQEGRTUWSBMKLPFYAZV'
export const PLAZA_WALLS = '#NQEGRO'

const okRows = (rows: unknown, re: RegExp): rows is string[] => Array.isArray(rows) && rows.length === PLAZA_ROWS && rows.every((r) => typeof r === 'string' && r.length === PLAZA_COLS && re.test(r))

/** Valida un diseño guardado (tamaño, caracteres conocidos y pared del fondo) y lo aplica; si no vale, no toca nada. */
export function applyPlazaLayout(l: unknown): PlazaLayout | null {
  const { obj, floor } = (l ?? {}) as Partial<PlazaLayout>
  if (!okRows(obj, /^[#NQEGROTUWPFYAZSBMKLCHJV.]+$/) || !okRows(floor, /^[.wtgr]+$/)) return null
  if (!/^[#NQEGRO]+$/.test(obj[0]!)) return null
  PLAZA_MAP.splice(0, PLAZA_MAP.length, ...obj)
  PLAZA_FLOOR.splice(0, PLAZA_FLOOR.length, ...floor)
  return { obj: [...obj], floor: [...floor] }
}

export function plazaTile(x: number, y: number): string {
  return PLAZA_MAP[Math.floor(y)]?.[Math.floor(x)] ?? '#'
}

export const plazaBlocked = (x: number, y: number): boolean => {
  const t = plazaTile(x, y)
  return PLAZA_BLOCKERS.includes(t) || (t === 'O' && Math.floor(y) === 0)
}

/** Hacia dónde mira quien se sienta en (x, y): al escritorio o la mesa que tenga delante ('u' = de espaldas a la cámara); por defecto, de frente. */
export function chairFacing(rows: readonly string[], x: number, y: number): 'u' | 'd' {
  const at = (yy: number): string => rows[yy]?.[x] ?? '#'
  if ('TUWMK'.includes(at(y + 1))) return 'd'
  if ('TUWMK'.includes(at(y - 1))) return 'u'
  return 'd'
}
