// Intención de un mensaje a Nexu (Hito 11). El selector manda; el texto puede RESTRINGIR lo que se autoriza, nunca ampliarlo:
// ante la duda entre responder y modificar, se responde.
export type Intent = 'ask' | 'edit' | 'plan'

export interface ResolvedIntent {
  intent: Intent
  /** Por qué se cambió respecto al selector ('' si se respetó). */
  note: string
}

const PLAN_REQUEST = /\b(prep[aá]ra(me)?|h[aá]z(me)?|prop[oó]n(me)?|dame|arma(me)?|quiero|necesito)\s+(un\s+|el\s+)?plan\b|\bplanif[ií]ca(lo|r)?\b/i
const NO_CHANGES = /\bno\s+(hagas|realices|apliques)\s+(\S+\s+)?cambios?\b|\bno\s+(lo\s+|la\s+)?(modifiques|cambies|edites|toques|ejecutes|implementes)\b|\bsin\s+(hacer\s+cambios|modificar|cambiar|editar|tocar)\b|\bs[oó]lo\s+(analiza|explica|revisa|dime)|\b(primero|antes)\s+(analiza|revisa|expl[ií]ca)/i
const ACTION = /\b(arregl|corr[ie]g|implement|agreg|añad|cambi[ae]|modific|cre[ae]|elimin|borr|quit[ae]|refactor|actualiz|renombr|mueve|mover|instal|haz|pon(er)?|sub[ei]|baj[ae]|mejor[ae])/i
const QUESTION = /^\s*(¿\s*)?(qu[eé]|c[oó]mo|por\s*qu[eé]|cu[aá]l(es)?|cu[aá]nt[oa]s?|d[oó]nde|cu[aá]ndo|qui[eé]n|expl[ií]ca(me)?|analiza|revisa|res[uú]me(me)?|mu[eé]stra(me)?|dime|es\s+posible|hay)\b/i
const POLITE = /^\s*¿?\s*(me\s+)?(puedes|podr[ií]as)\b/i

/** «Recuerda que…» o «prefiero que me respondas…» hablan de cómo tratarte, no de cambiar archivos. */
const ABOUT_ME = /^\s*(por favor,?\s*)?((recuerda|ten en cuenta)\s+que|acu[eé]rdate de que)\b|^\s*(prefiero|quiero que|me gusta que)\b[^.]*\b(me\s+(respondas|contestes|hables|expliques)|tus respuestas)\b/i

export function resolveIntent(selected: Intent, text: string): ResolvedIntent {
  const keep = (intent: Intent, note = ''): ResolvedIntent => ({ intent, note: intent === selected ? '' : note })
  if (selected === 'plan') return keep('plan')
  if (ABOUT_ME.test(text) && !PLAN_REQUEST.test(text)) return keep('ask', 'Es sobre cómo quieres que te trate: no se modifica nada.')
  if (PLAN_REQUEST.test(text)) return keep('plan', 'Pediste un plan: no se ejecuta nada hasta que lo apruebes.')
  if (selected === 'ask') return keep('ask')
  if (NO_CHANGES.test(text)) return keep('ask', 'Pediste no hacer cambios: se responde en solo lectura.')
  // «¿puedes arreglar…?» es un encargo; «¿cómo se arregla…?» es una pregunta
  if (QUESTION.test(text) && !(POLITE.test(text) && ACTION.test(text))) return keep('ask', 'Parece una pregunta: se responde sin modificar nada.')
  return keep('edit')
}
