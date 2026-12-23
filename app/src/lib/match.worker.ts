// Reads the whole library and compares it with the Watchlist away from the screen: unpacking thousands of titles would otherwise freeze the app.
import { matchTitles } from './matchTitles'
import type { PlexMedia } from './plex'
import type { WatchItem } from './watchlist'

self.onmessage = async (e: MessageEvent<{ urls: string[]; headers: Record<string, string>; items: WatchItem[] }>) => {
  try {
    const out = new Map<string, PlexMedia>()
    for (const url of e.data.urls) {   // one library at a time, so memory never holds them all
      const r = await fetch(url, { headers: e.data.headers })
      if (!r.ok) throw new Error(`Plex ${r.status}`)
      const all = ((await r.json()).MediaContainer.Metadata ?? []) as PlexMedia[]
      for (const [k, m] of matchTitles(all, e.data.items)) if (!out.has(k)) out.set(k, m)
    }
    self.postMessage({ ok: true, found: [...out] })
  } catch (err) { self.postMessage({ ok: false, error: String(err) }) }
}
