// Detección de conocimiento nuevo en lo que ESCRIBE EL USUARIO (Hito 2). Puro y determinista.
// Nunca se analiza la salida del modelo: una respuesta del asistente no es una fuente de conocimiento confirmado.
import { redact } from '../../../memory/redact'
import { norm } from '../retriever'

export type CandidateKind =
  | 'structural-correction'
  | 'architectural-decision'
  | 'project-convention'
  | 'personal-preference'
  | 'contextual-observation'
  | 'episodic'
  | 'unconfirmed-proposal'
  | 'skill'
  | 'goal'
  | 'restriction'
  | 'methodology'
  | 'learning'
export type Scope = 'project' | 'personal'
export interface Candidate {
  kind: CandidateKind
  scope: Scope
  /** Frase del usuario, recortada. */
  text: string
  /** `user` = el usuario lo afirma sin ambigüedad; `inference` = hipótesis o pista débil (se marca como tal). */
  origin: 'user' | 'inference'
  confidence: number
  /** Firma normalizada para deduplicar (y para recordar lo rechazado). */
  dedupe: string
}

interface Rule {
  kind: CandidateKind
  re: RegExp
  /** Peso de confianza si coincide. */
  c: number
  /** Para reglas ambiguas entre proyecto y persona. */
  scope?: Scope
}
// Texto normalizado (sin tildes, minúsculas).
const RULES: Rule[] = [
  { kind: 'structural-correction', re: /\b(te equivocas|eso (esta|es) (mal|incorrecto|falso)|no es (asi|correcto|cierto)|en realidad\b|corrijo|correccion:|no,? (eso )?no (es|esta|se))\b/, c: 0.9 },
  { kind: 'architectural-decision', re: /\b(decidimos|hemos decidido|he decidido|decidi|acordamos|optamos por|elegimos|vamos a (usar|migrar|adoptar)|usaremos|migramos a|adoptamos)\b/, c: 0.85 },
  { kind: 'project-convention', re: /\b(en este (proyecto|repo|repositorio) (se |siempre |nunca )?(usa|usamos|seguimos|nombramos|escribimos|ponemos|hacemos)|la convencion (es|del proyecto)|por convencion|nuestra convencion|esta prohibido|no (podemos|se puede) usar|debemos usar|hay que usar siempre|nunca (usamos|usar|uses))\b/, c: 0.85 },
  { kind: 'personal-preference', re: /\b(recuerda que|acuerdate de que|ten en cuenta que|prefiero|me gusta que|quiero que (siempre|nunca)|no me gusta que|a mi me gusta|mi preferencia)\b/, c: 0.85 },
  { kind: 'goal', re: /\b(mi (objetivo|meta|proposito) (es|de)|quiero (lograr|aprender|dominar|llegar a)|me he propuesto|mi plan es)\b/, c: 0.8, scope: 'personal' },
  { kind: 'skill', re: /\b(domino|se (programar|usar|trabajar con)|tengo (\d+ anos de )?experiencia (en|con)|soy (bueno|buena) (en|con)|soy (desarrollador|desarrolladora|ingeniero|ingeniera|disenador|disenadora))\b/, c: 0.8, scope: 'personal' },
  { kind: 'restriction', re: /\b(no puedo (usar|instalar|trabajar|acceder)|no tengo (acceso|permiso)|solo puedo|en mi (equipo|trabajo|empresa) no (se )?(puede|permite))\b/, c: 0.75, scope: 'personal' },
  { kind: 'methodology', re: /\b(mi (forma|manera|metodo) de trabajar|siempre (primero|empiezo por)|antes de [a-z ]{3,40} siempre|trabajo con (tdd|scrum|kanban|pomodoro))\b/, c: 0.75, scope: 'personal' },
  { kind: 'learning', re: /\b(aprendi que|he aprendido que|me di cuenta de que|descubri que)\b/, c: 0.7, scope: 'personal' },
  { kind: 'contextual-observation', re: /\b(suelo|normalmente trabajo|mi costumbre es|trabajo mejor|me cuesta|siempre (olvido|dejo|termino))\b/, c: 0.6, scope: 'personal' },
  { kind: 'episodic', re: /\b(arregle|solucione|resolvi|corregi|el (error|bug|fallo) (era|fue|se debia)|se arreglo (cambiando|con|usando)|lo (arregle|resolvi|solucione) (cambiando|con|usando))\b/, c: 0.7 },
  { kind: 'unconfirmed-proposal', re: /\b(creo que (el|la|los|las|este|esta|aqui|en este)|tal vez (deberiamos|usemos|habria que)|quiza (deberiamos|usemos)|podriamos (usar|migrar|cambiar)|propongo)\b/, c: 0.4 }
]
const TEMPORARY = /\b(hoy|ahora mismo|por ahora|esta vez|por esta vez|de momento|temporalmente|en este momento)\b/
const QUESTION = /^(\W*)(que|como|cual|cuales|donde|cuando|quien|por que|porque|cuanto|puedes|podrias|sabes|existe|hay)\b/
/** Se habla del proyecto (no de la persona): ancla una frase ambigua al proyecto activo. */
const ABOUT_PROJECT = /\b(proyecto|repo|repositorio|codigo|modulo|servicio|api|base de datos|backend|frontend|aqui|aca|este)\b/

const MAX = 280
const sigOf = (s: string): string => norm(s).replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 100)

/** Divide en frases y descarta preguntas, comandos y texto demasiado corto/largo. */
function sentences(message: string): string[] {
  return message
    .replace(/```[\s\S]*?```/g, ' ') // el código pegado no es una afirmación del usuario
    .split(/(?<=[.!;\n])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 15 && s.length <= 600 && !s.endsWith('?') && !QUESTION.test(norm(s)))
}

/**
 * Candidatos de un mensaje del usuario. `hasProject`: hay un proyecto activo resuelto; sin él NO se generan candidatos de proyecto
 * (no se asigna conocimiento a un proyecto «por si acaso»). Un texto con aspecto de credencial se descarta siempre.
 */
export function detectCandidates(message: string, hasProject: boolean): Candidate[] {
  if (!message || message.trim().startsWith('/')) return []
  const out: Candidate[] = []
  const seen = new Set<string>()
  for (const s of sentences(message)) {
    if (redact(s) !== s) continue // dato sensible: no entra en ninguna memoria
    const n = norm(s)
    const rule = RULES.find((r) => r.re.test(n))
    if (!rule) continue
    // lo puntual («hoy», «por esta vez») no es conocimiento persistente
    if (rule.scope === 'personal' || rule.kind === 'personal-preference') if (TEMPORARY.test(n)) continue
    let scope: Scope = rule.kind === 'personal-preference' ? 'personal' : (rule.scope ?? 'project')
    // una preferencia «en este proyecto» es una convención del proyecto, no un rasgo de la persona
    let kind = rule.kind
    if (kind === 'personal-preference' && hasProject && /\b(en este (proyecto|repo|repositorio)|aqui|en el (proyecto|repo))\b/.test(n)) {
      kind = 'project-convention'
      scope = 'project'
    }
    if (scope === 'project' && !hasProject) continue
    if (scope === 'project' && kind === 'unconfirmed-proposal' && !ABOUT_PROJECT.test(n)) continue
    const text = s.length > MAX ? s.slice(0, MAX - 1).trimEnd() + '…' : s
    const dedupe = sigOf(text)
    if (!dedupe || seen.has(dedupe)) continue
    seen.add(dedupe)
    const origin: Candidate['origin'] = kind === 'unconfirmed-proposal' || kind === 'contextual-observation' ? 'inference' : 'user'
    out.push({ kind, scope, text, origin, confidence: rule.c, dedupe })
    if (out.length >= 3) break
  }
  return out
}

/** Tema normalizado de un texto (palabras con significado) para detectar entradas que hablan de lo mismo. */
const STOP = new Set(['para', 'como', 'esto', 'esta', 'este', 'esos', 'estos', 'pero', 'porque', 'cuando', 'donde', 'desde', 'hasta', 'sobre', 'entre', 'siempre', 'nunca', 'usar', 'usamos', 'proyecto', 'decidimos', 'vamos', 'tiene', 'hacer', 'debe', 'hemos', 'tambien', 'todos', 'todas', 'estamos', 'somos'])
export const topicTokens = (s: string): string[] => [...new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w)))]

/** Similitud de tema (Jaccard) entre dos textos. */
export function topicSimilarity(a: string, b: string): number {
  const A = new Set(topicTokens(a))
  const B = new Set(topicTokens(b))
  if (!A.size || !B.size) return 0
  let i = 0
  for (const x of A) if (B.has(x)) i++
  return i / (A.size + B.size - i)
}
