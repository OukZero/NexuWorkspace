import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { GitStatus } from '../../../../shared/types'
import { readLastRepo } from '../../gitRepo'

/** Fecha y hora fijas a la derecha de la barra inferior; se refrescan cada 15 s (sin llamadas externas). */
function Clock(): ReactNode {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000)
    return () => clearInterval(t)
  }, [])
  const date = now.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' })
  return (
    <span className="sb-clock" title={now.toLocaleDateString('es', { dateStyle: 'full' })}>
      <span>{date}</span>
      <b>{now.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</b>
    </span>
  )
}

/** Barra inferior (como la de VS Code): rama de Git de la tarea activa, cambios pendientes y sincronización. */
export function StatusBar({ taskId, onOpenGit }: { taskId: string; onOpenGit: () => void }): ReactNode {
  const [st, setSt] = useState<GitStatus | null>(null)
  const [repoName, setRepoName] = useState('')
  const dirRef = useRef('')

  useEffect(() => {
    let alive = true
    setSt(null)
    dirRef.current = ''
    if (!taskId) return () => undefined

    const refresh = async (): Promise<void> => {
      try {
        if (!dirRef.current) {
          const repos = await window.api.call('git:repos', taskId)
          const last = readLastRepo()
          const r = repos.find((x) => x.isRepo && x.dir === last) ?? repos.find((x) => x.isRepo)
          if (!alive) return
          if (!r) return setSt(null)
          dirRef.current = r.dir
          setRepoName(r.name)
        }
        const s = await window.api.call('git:status', dirRef.current)
        if (alive) setSt(s)
      } catch {
        if (alive) setSt(null)
      }
    }

    void refresh()
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 5000)
    const onFocus = (): void => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      alive = false
      clearInterval(id)
      window.removeEventListener('focus', onFocus)
    }
  }, [taskId])

  const dirty = st?.files.length ?? 0

  return (
    <div className="statusbar">
      {st && (<>
      <button className="sb-branch" onClick={onOpenGit} title={`Rama «${st.branch}» en ${repoName}${st.upstream ? ` · sigue a ${st.upstream}` : ''}\nClic para abrir Git`}>
        <span aria-hidden>⎇</span> {st.branch || 'HEAD'}
        {dirty > 0 && (
          <span className="sb-dirty" title={`${dirty} archivo${dirty === 1 ? '' : 's'} con cambios`}>
            ●
          </span>
        )}
      </button>
      {(st.ahead > 0 || st.behind > 0) && (
        <span className="sb-sync" title={`${st.ahead} por subir · ${st.behind} por bajar`}>
          {st.behind > 0 && `↓${st.behind} `}
          {st.ahead > 0 && `↑${st.ahead}`}
        </span>
      )}
      <span className="sb-repo">{repoName}</span>
      </>)}
      <Clock />
    </div>
  )
}
