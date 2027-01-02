// Modo de un mensaje a Nexu (Hito 11/15). El selector es la fuente de verdad de cada petición. El texto solo puede RESTRINGIR lo
// que se autoriza cuando lo pide expresamente («no cambies nada», «prepara un plan»): nunca lo amplía ni adivina por la forma de la frase.
export type Intent = 'ask' | 'edit' | 'plan'

export interface ResolvedIntent {
  intent: Intent
  /** Por qué se cambió respecto al selector ('' si se respetó). */
  note: string
}

const PLAN_REQUEST = /\b(prep[aá]ra(me)?|h[aá]z(me)?|prop[oó]n(me)?|dame|arma(me)?|quiero|necesito)\s+(un\s+|el\s+)?plan\b|\bplanif[ií]ca(lo|r)?\b/i
// solo negaciones sobre TODO el encargo: «reconstruye sin modificar los contratos» sigue siendo un encargo de edición
const NO_CHANGES = /\bno\s+(hagas|realices|apliques)\s+(ning[uú]n\s+)?cambios?\b|\bno\s+(lo\s+|la\s+)?(modifiques|cambies|edites|toques|ejecutes|implementes)(?=\s+(nada|todav[ií]a|a[uú]n)\b|\s*(?:[.,;!?]|$))|\bsin\s+(hacer\s+cambios|(modificar|cambiar|editar|tocar)\s+nada)\b|\bs[oó]lo\s+(analiza|explica|revisa|dime)\b/i

/** «Recuerda que…» o «prefiero que me respondas…» hablan de cómo tratarte, no de cambiar archivos. */
const ABOUT_ME = /^\s*(por favor,?\s*)?((recuerda|ten en cuenta)\s+que|acu[eé]rdate de que)\b|^\s*(prefiero|quiero que|me gusta que)\b[^.]*\b(me\s+(respondas|contestes|hables|expliques)|tus respuestas)\b/i

export function resolveIntent(selected: Intent, text: string): ResolvedIntent {
  const keep = (intent: Intent, note = ''): ResolvedIntent => ({ intent, note: intent === selected ? '' : note })
  if (selected === 'plan') return keep('plan')
  if (ABOUT_ME.test(text) && !PLAN_REQUEST.test(text)) return keep('ask', 'Es sobre cómo quieres que te trate: no se modifica nada.')
  if (PLAN_REQUEST.test(text)) return keep('plan', 'Pediste un plan: no se ejecuta nada hasta que lo apruebes.')
  if (selected === 'ask') return keep('ask')
  if (NO_CHANGES.test(text)) return keep('ask', 'Pediste no hacer cambios: se responde en solo lectura.')
  return keep('edit')
}
