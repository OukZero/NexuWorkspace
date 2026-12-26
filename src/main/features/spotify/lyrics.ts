import type { SpotifyLyrics } from '../../../shared/types'

// Spotify no ofrece letras en su API pública: se piden a LRCLIB (gratuito, sin clave), que además trae la letra sincronizada.
const cache = new Map<string, SpotifyLyrics | null>()

interface Lrc { plainLyrics?: string | null; syncedLyrics?: string | null; instrumental?: boolean; duration?: number }

function parseSynced(lrc: string): { t: number; text: string }[] {
  const out: { t: number; text: string }[] = []
  for (const line of lrc.split(/\r?\n/)) {
    const m = /^((?:\[\d+:\d+(?:\.\d+)?\])+)\s*(.*)$/.exec(line)
    if (!m) continue
    for (const ts of m[1]!.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)) out.push({ t: Math.round((Number(ts[1]) * 60 + Number(ts[2])) * 1000), text: m[2]! })
  }
  return out.sort((a, b) => a.t - b.t)
}

async function get(url: string): Promise<Response | null> {
  try {
    const r = await fetch(url, { headers: { 'user-agent': 'ShutokiAIWorkspace/1.0' }, signal: AbortSignal.timeout(8000) })
    return r.ok ? r : null
  } catch {
    return null
  }
}

const clean = (t: string): string => t.replace(/\s*[([-]\s*(remaster(ed)?|live|version|feat\.?|with|from)\b.*$/i, '').trim()

export async function getLyrics(title: string, artist: string, durationMs?: number): Promise<SpotifyLyrics | null> {
  const key = `${artist}|${title}`.toLowerCase()
  if (cache.has(key)) return cache.get(key) ?? null
  const a = artist.split(',')[0]!.trim()
  const q = (t: string): string => `track_name=${encodeURIComponent(t)}&artist_name=${encodeURIComponent(a)}`
  const dur = durationMs ? `&duration=${Math.round(durationMs / 1000)}` : ''
  let hit: Lrc | null = null
  for (const t of [title, clean(title)]) {
    const r = await get(`https://lrclib.net/api/get?${q(t)}${dur}`)
    if (r) { hit = (await r.json()) as Lrc; break }
  }
  if (!hit) {
    const r = await get(`https://lrclib.net/api/search?q=${encodeURIComponent(`${clean(title)} ${a}`)}`)
    const list = r ? ((await r.json()) as Lrc[]) : []
    hit = list.find((x) => x.syncedLyrics && (!durationMs || Math.abs((x.duration ?? 0) * 1000 - durationMs) < 5000)) ?? list.find((x) => x.syncedLyrics || x.plainLyrics) ?? null
  }
  let res: SpotifyLyrics | null = null
  if (hit && !hit.instrumental) {
    const synced = hit.syncedLyrics ? parseSynced(hit.syncedLyrics) : []
    if (synced.length) res = { synced }
    else if (hit.plainLyrics?.trim()) res = { plain: hit.plainLyrics.trim() }
  }
  if (cache.size > 200) cache.clear()
  cache.set(key, res)
  return res
}
