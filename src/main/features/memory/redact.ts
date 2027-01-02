/**
 * Tapa credenciales evidentes antes de vectorizar: el texto se guarda y se puede exportar. Solo patrones (formatos de
 * token conocidos y «palabra sensible + valor»): no es un detector perfecto. La memoria personal lo usa además como
 * criterio de rechazo (`redact(s) !== s` → no se guarda nada). Reglas idempotentes y de coste lineal.
 *
 * Contra falsos positivos, las palabras genéricas en español (clave, secreto, token…) solo cuentan si el valor tiene
 * algún dígito o símbolo: «clave primaria: id» o «la contraseña es obligatoria» se quedan como están.
 */
const MIXED = '(?=[^\\s\'",]*[\\d!@#$%^&*+/\\\\])' // el valor lleva un dígito o un símbolo (el «_» no cuenta)
const W = '[\\wáéíóúñ]'

const rules: [RegExp, string][] = [
  // claves privadas (con y sin cierre: un bloque cortado también se tapa)
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[clave privada oculta]'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g, '[clave privada oculta]'],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, '[clave AWS oculta]'],
  // formatos de token con prefijo propio
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[token oculto]'], // JWT
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[token oculto]'], // GitHub
  [/\bsk-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}/g, '[token oculto]'], // OpenAI / Anthropic (sk-, sk-ant-, sk-proj-)
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[token oculto]'], // Slack
  [/\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g, '[token oculto]'], // Stripe
  [/\bAIza[0-9A-Za-z_-]{35}/g, '[token oculto]'], // Google API
  [/\bya29\.[0-9A-Za-z_-]{20,}/g, '[token oculto]'], // Google OAuth
  [/\bnpm_[A-Za-z0-9]{36}/g, '[token oculto]'], // npm
  [/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g, '[token oculto]'], // bot de Telegram
  // cabeceras HTTP
  [/\b(Authorization\s*[:=]\s*)(?:Basic|Bearer|Token)\s+[^\s'",]{8,}/gi, '$1[oculto]'],
  [new RegExp(`\\b(Bearer\\s+)(?=[A-Za-z0-9._~+/=-]*\\d)[A-Za-z0-9._~+/=-]{20,}`, 'g'), '$1[oculto]'],
  // usuario:contraseña@host dentro de una URL (postgres://, mongodb+srv://, https://…)
  [/\b([a-z][a-z0-9+.-]{1,19}:\/\/[^\s:/@'"]+:)[^\s@/'"]+(@)/gi, '$1[oculto]$2'],
  // palabra sensible + valor (inglés)
  [/(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|shared[_-]?access[_-]?key)(\w*)(\s*[:=]\s*)(['"]?)[^\s'",]{6,}/gi, '$1$2$3$4[oculto]'],
  // español, palabras que casi siempre acompañan a un secreto: basta un valor de 4 caracteres
  [new RegExp(`\\b(contraseñas?|contrasenas?|credencial(?:es)?|passphrase)((?:\\s+de\\s+${W}+)?)(\\s*[:=]\\s*)(['"]?)[^\\s'",]{4,}`, 'gi'), '$1$2$3$4[oculto]'],
  // español, palabras genéricas: valor de 6+ con dígito o símbolo
  [new RegExp(`\\b(claves?|secretos?|llaves?\\s+(?:privada|secreta|de\\s+api)|tokens?)((?:\\s+(?:de\\s+(?:acceso|api|sesi[oó]n|usuario)|secreta|privada|api))?)(\\s*[:=]\\s*)(['"]?)${MIXED}[^\\s'",]{6,}`, 'gi'), '$1$2$3$4[oculto]'],
  // español en prosa: «mi contraseña de wifi es hunter2»
  [new RegExp(`\\b(contraseñas?|contrasenas?|claves?|credencial(?:es)?|secretos?|tokens?)((?:\\s+(?:de|del)\\s+${W}+)?\\s+(?:es|son|ser[aá]|era|fue)\\s+)(['"]?)${MIXED}[^\\s'",]{4,}`, 'gi'), '$1$2$3[oculto]']
]

export function redact(text: string): string {
  let out = text
  for (const [re, to] of rules) out = out.replace(re, to)
  return out
}
