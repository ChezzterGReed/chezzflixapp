// The loading screen's backdrop: a muted wall of posters from the library as it was last time (there is nothing else to show yet at launch).
import { POSTER_SIZE } from './perf'
import { getRandomItems, imageUrl, posterPath, type PlexMedia, type PlexServer } from './plex'
import type { HomeRow } from './homeData'

const KEY = 'chezzflix_load_posters'
/** Three lanes of this many, every one different: a lane is wider than the screen, so nothing comes round twice while the wall is up. */
export const PER_LANE = 12
const WANT = PER_LANE * 3
let run = 0, done = false

/** Remember enough different posters for the next launch's loading screen: Home's own first, then more from the libraries. Once per visit is plenty. */
export async function rememberPosters(server: PlexServer, rows: HomeRow[], sectionKeys: string[], allowed: (m: PlexMedia) => boolean) {
  if (done) return
  done = true
  const mine = ++run
  try {
    const seen = new Set<string>(), out: string[] = []
    const add = (m: PlexMedia) => {
      const path = posterPath(m), title = (m.grandparentTitle ?? m.parentTitle ?? m.title).toLowerCase()
      if (!path || out.length >= WANT || seen.has(path) || seen.has(title)) return   // (the same film in two libraries has two paths but one title)
      seen.add(path); seen.add(title)
      out.push(imageUrl(server, path, ...POSTER_SIZE))
    }
    const deepest = Math.max(0, ...rows.map((r) => r.items.length))
    for (let n = 0; n < deepest && out.length < WANT; n++) for (const r of rows) if (r.items[n]) add(r.items[n])   // one from each row in turn, so the wall isn't all one shelf
    if (out.length < WANT) {
      const more = await Promise.all(sectionKeys.map((k) => getRandomItems(server, k, 40).catch(() => [] as PlexMedia[])))
      for (let n = 0; n < 40; n++) for (const l of more) if (l[n] && allowed(l[n])) add(l[n])
    }
    if (mine !== run || out.length < 10) return   // (the profile was switched meanwhile)
    localStorage.setItem(KEY, JSON.stringify(out))
    for (const src of out) { const i = new Image(); i.src = src }   // fetched now, so the next launch has them to hand
  } catch { /* full or private mode */ }
}

export const readPosters = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? [...new Set<string>(v)] : [] } catch { return [] } }
export const forgetPosters = () => { run++; done = false; try { localStorage.removeItem(KEY) } catch { /* ignore */ } }
