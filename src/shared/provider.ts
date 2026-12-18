import type { Provider } from './types'

/** Nombre visible de cada proveedor de IA (se muestra en la interfaz). */
const NAMES: Record<Provider, string> = { claude: 'Claude Code', copilot: 'GitHub Copilot', gemini: 'Gemini' }

/** Proveedor activo de la aplicación (el que fija Ajustes; por defecto Claude). */
export function activeProvider(settings: { defaultProvider?: Provider }): Provider {
  return settings.defaultProvider ?? 'claude'
}

export function providerName(p?: Provider): string {
  return NAMES[p ?? 'claude']
}

// programas cuyo subcomando importa: «git checkout» se aprueba aparte de «git push»
const SUBCOMMAND = new Set(['git', 'npm', 'npx', 'pnpm', 'yarn', 'dotnet', 'docker', 'kubectl', 'gh', 'az', 'aws'])

/** Regla que «Permitir siempre» agrega para un comando: el programa y, si procede, su subcomando. */
export function commandRule(command: string): string | undefined {
  const [first, second] = command.trim().split(/\s+/)
  if (!first) return undefined
  return SUBCOMMAND.has(first) && second && !second.startsWith('-') ? `${first} ${second}` : first
}

/** Texto del tooltip de las funciones que solo existen con Claude. */
export const NO_COPILOT = 'No es posible utilizar esta funcionalidad con GitHub Copilot por defecto'

/**
 * Con Copilot no se lanzan llamadas automáticas a la IA (resúmenes, notas, propuestas):
 * solo las que pide el usuario con una acción explícita.
 */
export function autoAiAllowed(settings: { defaultProvider?: Provider }): boolean {
  return activeProvider(settings) !== 'copilot'
}

/** Guarda de proceso principal: lanza el error de bloqueo si la acción solo existe con Claude. */
export function claudeOnly(settings: { defaultProvider?: Provider }): void {
  if (!autoAiAllowed(settings)) throw new Error(NO_COPILOT)
}
