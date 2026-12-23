import type { PlexMedia } from './plex'
import type { WatchItem } from './watchlist'

const norm = (title: string, year?: number, type?: string) => `${type}:${title.toLowerCase().replace(/[^a-z0-9]/g, '')}:${year ?? ''}`

/** Which Watchlist titles are among these library titles: by Plex id, then (for the ones left over) by title and year. */
export function matchTitles(all: PlexMedia[], items: WatchItem[]): Map<string, PlexMedia> {
  const out = new Map<string, PlexMedia>()
  const want = new Set(items.map((i) => i.key))
  for (const m of all) if (m.guid?.startsWith('plex://')) { const k = m.guid.slice(m.guid.lastIndexOf('/') + 1); if (want.has(k)) out.set(k, m) }
  const rest = items.filter((i) => !out.has(i.key))
  if (rest.length) {
    const names = new Map(rest.map((i) => [norm(i.title, i.year, i.type), i.key]))
    const years = new Set(rest.map((i) => i.year))
    for (const m of all) if (years.has(m.year)) { const k = names.get(norm(m.title, m.year, m.type)); if (k) out.set(k, m) }
  }
  return out
}
