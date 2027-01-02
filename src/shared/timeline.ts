// Secuencia única de una conversación (Hito 15): mensajes y planes en el orden en que ocurrieron. La usan el chat de tarea y el
// asistente. El plan no se copia al historial: cada elemento es una REFERENCIA a su mensaje o a su plan.
export interface TimelineMessage {
  ts: number
  role: string
  text: string
  /** Plan que originó este mensaje: su tarjeta va justo debajo y ya no se mueve, cambie lo que cambie su estado. */
  planId?: string
}
export interface TimelinePlan {
  id: string
  createdAt: number
  request: string
}
export type TimelineItem<M, P> = { type: 'message'; message: M; index: number } | { type: 'plan'; plan: P }

/** Margen entre crear un plan y guardar su mensaje, para los planes anteriores al vínculo `planId`. */
const LEGACY_GAP_MS = 2000

/**
 * `from` = primer mensaje cargado o visible. Un plan anterior a él no se muestra todavía (aparece al cargar lo anterior) en
 * lugar de amontonarse arriba o abajo.
 */
export function timeline<M extends TimelineMessage, P extends TimelinePlan>(messages: M[], plans: P[], from = 0): TimelineItem<M, P>[] {
  const linked = new Map<string, number>()
  messages.forEach((m, i) => m.planId && linked.set(m.planId, i))

  const indexOf = (p: P): number => {
    const own = linked.get(p.id)
    if (own !== undefined) return own
    // sin vínculo (planes antiguos o cuyo mensaje se borró): después del último mensaje que ya existía al crearlo
    let at = -1
    while (at + 1 < messages.length && messages[at + 1].ts <= p.createdAt) at++
    const next = messages[at + 1]
    return next && next.role === 'user' && !next.planId && next.ts - p.createdAt < LEGACY_GAP_MS && next.text === p.request ? at + 1 : at
  }

  const after = new Map<number, P[]>()
  for (const p of [...plans].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
    const i = indexOf(p)
    after.set(i, [...(after.get(i) ?? []), p])
  }

  const out: TimelineItem<M, P>[] = []
  const put = (i: number): void => void after.get(i)?.forEach((plan) => out.push({ type: 'plan', plan }))
  if (from === 0) put(-1)
  for (let i = from; i < messages.length; i++) {
    out.push({ type: 'message', message: messages[i], index: i })
    put(i)
  }
  return out
}
