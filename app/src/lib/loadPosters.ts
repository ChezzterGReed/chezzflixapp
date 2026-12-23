// The loading screen's backdrop: a muted wall of posters from the library as it was last time (there is nothing else to show yet at launch).
import { POSTER_SIZE } from './perf'
import { imageUrl, posterPath, type PlexServer } from './plex'
import type { HomeRow } from './homeData'

const KEY = 'chezzflix_load_posters'

/** Remember a handful of posters from Home's rows, for the next launch's loading screen. */
export function rememberPosters(server: PlexServer, rows: HomeRow[]) {
  try {
    const seen = new Set<string>(), out: string[] = []
    for (let n = 0; out.length < 18; n++) {
      let any = false
      for (const r of rows) {   // one from each row in turn, so the wall isn't all one shelf
        const m = r.items[n]
        if (!m) continue
        any = true
        const path = posterPath(m)
        if (path && !seen.has(path)) { seen.add(path); out.push(imageUrl(server, path, ...POSTER_SIZE)) }
        if (out.length >= 18) break
      }
      if (!any) break
    }
    if (out.length >= 6) localStorage.setItem(KEY, JSON.stringify(out))
  } catch { /* full or private mode */ }
}

export const readPosters = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
export const forgetPosters = () => { try { localStorage.removeItem(KEY) } catch { /* ignore */ } }
