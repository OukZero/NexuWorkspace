/** Último repositorio elegido en Git: se recuerda entre tareas y sesiones (también lo usa la barra inferior). */
const KEY = 'gitLastRepo'

export function readLastRepo(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveLastRepo(dir: string): void {
  try {
    localStorage.setItem(KEY, dir)
  } catch {
    /* sin storage */
  }
}
