// Ayudas para usar GitHub Copilot sin tropezar: estado del CLI, elección de proveedor, explicación del modo,
// permisos con un clic, etiquetas de modelo y cuota mensual.
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { Chat, ChatMode, Provider } from '../../../../shared/types'
import { commandRule } from '../../../../shared/provider'
import { useDB } from '../../store'
import { useUi } from '../../ui'
import { copilotMonth } from '../hours/Usage'

type Status = { installed: boolean; version?: string; loggedIn: boolean | null }

/** Indicador del CLI de Copilot: instalado, con sesión o sin ella, con los botones para arreglarlo. */
export function CopilotStatus(): ReactNode {
  const ui = useUi()
  const [st, setSt] = useState<Status | null>(null)
  const [busy, setBusy] = useState(false)
  const check = useCallback(async () => {
    setBusy(true)
    const r = await window.api.call('copilot:status').catch(() => null)
    setSt(r)
    setBusy(false)
  }, [])
  useEffect(() => {
    void check()
  }, [check])

  let tone = 'chk'
  let text = 'Comprobando Copilot…'
  let tip = 'Comprobando que el comando de Copilot responde'
  if (st) {
    if (!st.installed) {
      tone = 'bad'
      text = 'Copilot no está instalado'
      tip = 'El comando de Copilot no responde. Instálalo (npm i -g @github/copilot) o corrige el comando en Ajustes → Chat e IA.'
    } else if (st.loggedIn === false) {
      tone = 'warn'
      text = `Copilot ${st.version ?? ''} · sin sesión`.replace('  ', ' ')
      tip = 'No hay sesión iniciada en GitHub Copilot'
    } else {
      tone = 'ok'
      text = `Copilot ${st.version ?? ''} · ${st.loggedIn ? 'sesión iniciada' : 'listo'}`.replace('  ', ' ')
      tip = st.loggedIn ? 'El CLI responde y hay sesión iniciada' : 'El CLI responde. Si falla al enviar, inicia sesión con el botón.'
    }
  }
  const needLogin = !!st && st.installed && st.loggedIn !== true
  return (
    <div className={`cop-status ${tone}`} title={tip}>
      <i aria-hidden />
      <span>{text}</span>
      {needLogin && (
        <button
          className="btn sm"
          onClick={async () => {
            await ui.run('copilot:login')
            ui.toast('Terminal abierta: completa el código en el navegador y pulsa «Comprobar»')
          }}
        >
          Iniciar sesión
        </button>
      )}
      <button className="btn sm" disabled={busy} onClick={() => void check()}>
        Comprobar
      </button>
    </div>
  )
}

const PROVIDERS: Array<{ id: Provider; name: string; sub: string }> = [
  { id: 'claude', name: 'Claude', sub: 'Todas las funciones' },
  { id: 'copilot', name: 'GitHub Copilot', sub: 'Usa tus solicitudes premium' },
  { id: 'gemini', name: 'Gemini', sub: 'Con clave de API' }
]

/**
 * Chat vacío: dos o tres botones grandes para elegir con qué IA se trabaja. Con la conversación ya iniciada el proveedor
 * no cambia; se ofrece abrir una nueva con el otro proveedor.
 */
export function ProviderPicker({ convId, taskId, provider, locked, compact, onNew }: { convId: string; taskId: string; provider: Provider; locked: boolean; compact?: boolean; onNew?: (id: string) => void }): ReactNode {
  const ui = useUi()
  if (locked) {
    const other = provider === 'copilot' ? 'claude' : 'copilot'
    return (
      <div className={`prov-pick locked${compact ? ' compact' : ''}`}>
        {!compact && <span>Esta conversación usa {provider === 'copilot' ? 'GitHub Copilot' : provider === 'gemini' ? 'Gemini' : 'Claude'}.</span>}
        <button
          className="btn sm"
          title={`El proveedor no se puede cambiar en una conversación iniciada. Abre una nueva con ${other === 'copilot' ? 'Copilot' : 'Claude'}.`}
          onClick={async () => {
            const id = await ui.run('chat:new', taskId)
            if (!id) return
            await ui.run('chat:config', id, { provider: other })
            onNew?.(id)
          }}
        >
          Nueva conversación con {other === 'copilot' ? 'Copilot' : 'Claude'}
        </button>
      </div>
    )
  }
  return (
    <div className="prov-pick" role="radiogroup" aria-label="Proveedor de IA">
      {PROVIDERS.map((p) => (
        <button key={p.id} role="radio" aria-checked={provider === p.id} className={`prov-card${provider === p.id ? ' on' : ''}`} onClick={() => void ui.run('chat:config', convId, { provider: p.id })}>
          <b>{p.name}</b>
          <small>{p.sub}</small>
        </button>
      ))}
    </div>
  )
}

/** Frase que explica qué hace el modo elegido con el proveedor activo. */
export function ModeHint({ provider, mode }: { provider: Provider; mode?: ChatMode }): ReactNode {
  const db = useDB()
  const ask = (mode ?? 'default') === 'ask' || ((mode ?? 'default') === 'default' && db.settings.commandPolicy !== 'all')
  if (provider === 'gemini') return null
  let t: string
  if (mode === 'plan') t = '🧭 Planificar: revisa en solo lectura y propone un plan, sin editar.'
  else if (!ask) t = '⚡ Agent: edita archivos y ejecuta comandos sin preguntar.'
  else if (provider === 'copilot') t = '🔐 Ask: Copilot no puede preguntar, así que solo ejecuta los comandos permitidos. Si rechaza uno, aparecerá abajo para permitirlo.'
  else t = '🔐 Ask: Claude pregunta antes de editar o ejecutar.'
  return <div className="mode-hint">{t}</div>
}

/** Comandos que Copilot ejecutó (o intentó) en esta conversación y no están permitidos: botón para permitirlos. */
export function AllowChips({ chat, provider }: { chat: Chat | undefined; provider: Provider }): ReactNode {
  const db = useDB()
  const ui = useUi()
  const s = db.settings
  const todo = useMemo(() => {
    if (provider !== 'copilot' || !chat || s.commandPolicy === 'all' || chat.mode === 'agent') return []
    const allowed = s.allowedCommands.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    const seen = new Set<string>()
    for (const a of chat.activity.slice(-30)) {
      if (a.kind !== 'run' || !a.target) continue
      for (const part of a.target.split(/&&|\|\||[;|\r\n]/)) {
        const r = commandRule(part)
        if (r && !allowed.some((x) => x === r || r.startsWith(x + ' ')) && !seen.has(r)) seen.add(r)
      }
    }
    return [...seen].slice(0, 4)
  }, [chat, provider, s.allowedCommands, s.commandPolicy])
  if (!todo.length) return null
  return (
    <div className="allow-chips" title="Con Copilot en modo Ask, los comandos que no están en la lista permitida se rechazan">
      <span>¿Rechazado por permisos?</span>
      {todo.map((r) => (
        <button
          key={r}
          className="btn sm"
          onClick={async () => {
            await window.api.call('settings:save', { allowedCommands: `${s.allowedCommands.trimEnd()}\n${r}` })
            ui.toast(`«${r}» permitido. Reenvía el mensaje para que Copilot lo use.`)
          }}
        >
          Permitir «{r}»
        </button>
      ))}
    </div>
  )
}

/** Barra de solicitudes premium del mes (solo cuenta lo hecho desde Nexu). */
export function CopilotQuota(): ReactNode {
  const db = useDB()
  const quota = db.settings.copilotQuota
  const m = useMemo(() => copilotMonth(db.usage), [db.usage])
  const used = Math.round(m.used * 10) / 10
  const pct = quota > 0 ? Math.min(100, (m.used / quota) * 100) : 0
  const left = quota > 0 ? Math.max(0, quota - m.used) : null
  const tone = quota > 0 ? (pct >= 95 ? 'bad' : pct >= 80 ? 'warn' : 'ok') : 'ok'
  return (
    <div className={`cop-quota ${tone}`} title={`Solicitudes premium de este mes desde Nexu${quota ? ` · se reinician el ${m.next.getUTCDate()}/${m.next.getUTCMonth() + 1}` : '. Define tu cuota en Ajustes → Chat e IA para ver el restante'}`}>
      <span>{quota > 0 ? `${used} / ${quota} premium` : `${used} premium este mes`}</span>
      {quota > 0 && (
        <span className="cq-bar" aria-hidden>
          <i style={{ width: `${pct}%` }} />
        </span>
      )}
      {left !== null && left <= quota * 0.2 && <b>{left <= 0 ? 'Sin solicitudes' : `Quedan ${Math.round(left)}`}</b>}
    </div>
  )
}

/** Pista de coste para un nombre de modelo de Copilot (heurística por nombre). */
export function modelHint(name: string): string {
  const n = name.toLowerCase()
  if (/mini|flash|haiku|nano|lite/.test(n)) return 'barato y rápido'
  if (/opus|o1|o3|gpt-5(?!.*mini)|pro|fable/.test(n)) return 'premium · gasta más'
  return 'equilibrado'
}

const LAST_MODEL = 'copilotLastModel'
export const readCopilotModel = (): string => localStorage.getItem(LAST_MODEL) ?? ''
export const saveCopilotModel = (m: string): void => (m ? localStorage.setItem(LAST_MODEL, m) : localStorage.removeItem(LAST_MODEL))
