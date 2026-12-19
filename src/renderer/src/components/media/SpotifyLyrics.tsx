import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { SpotifyLyrics as Lyrics } from '../../../../shared/types'

/** Letra de la canción que suena (LRCLIB). Si es sincronizada, resalta la línea actual y la mantiene centrada. */
/** Letra de la canción (undefined = cargando, null = no hay). `on` permite no pedirla cuando nadie la va a mostrar. */
export function useLyrics(title: string | undefined, artist: string | undefined, durationMs?: number, on = true): Lyrics | null | undefined {
  const [lyr, setLyr] = useState<Lyrics | null | undefined>(undefined)
  useEffect(() => {
    if (!on || !title || !artist) return
    let live = true
    setLyr(undefined)
    window.api.call('spotify:lyrics', title, artist, durationMs).then((l) => live && setLyr(l), () => live && setLyr(null))
    return () => { live = false }
  }, [title, artist, durationMs, on])
  return lyr
}

/** Índice de la línea que suena en `pos` ms (-1 antes de la primera). */
export const lineAt = (lines: { t: number }[], pos: number): number => {
  let cur = -1
  for (let i = 0; i < lines.length && lines[i]!.t <= pos + 250; i++) cur = i
  return cur
}

export function SpotifyLyrics({ title, artist, durationMs, pos }: { title: string; artist: string; durationMs?: number; pos: number }): ReactNode {
  const lyr = useLyrics(title, artist, durationMs)
  const box = useRef<HTMLDivElement>(null)

  const lines = lyr?.synced
  const cur = lines ? lineAt(lines, pos) : -1
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>('.on')
    const b = box.current
    if (el && b) b.scrollTo({ top: el.offsetTop - b.clientHeight / 2 + el.clientHeight / 2, behavior: 'smooth' })
  }, [cur])

  return (
    <section className="mu-card mu-lyrics">
      <div className="mu-eyebrow mu-k">Letra</div>
      {lyr === undefined && <div className="mu-ly-empty">Buscando la letra…</div>}
      {lyr === null && <div className="mu-ly-empty">No se encontró la letra de esta canción.</div>}
      {lyr && (
        <div className="mu-ly" ref={box}>
          {lines ? lines.map((l, i) => <p key={i} className={i === cur ? 'on' : i < cur ? 'past' : ''}>{l.text || '♪'}</p>) : <pre>{lyr.plain}</pre>}
        </div>
      )}
      <div className="mu-ly-src">Fuente: lrclib.net</div>
    </section>
  )
}
