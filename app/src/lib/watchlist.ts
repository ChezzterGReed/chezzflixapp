// Plex Watchlist: the account-wide list kept on Plex's cloud (not on your server). Titles on it may or may not be in your library.
import { clientId, DEMO_URI, getMetadata, getSectionWithGuids, guidsRequest, peekSectionWithGuids, type PlexMedia, type PlexSection, type PlexServer } from './plex'
import { matchTitles } from './matchTitles'
import MatchWorker from './match.worker?worker&inline'

const DISCOVER = 'https://discover.provider.plex.tv'

export interface WatchItem { key: string; title: string; year?: number; type: 'movie' | 'show'; poster?: string; summary?: string; genres?: string[]; released?: string; /** Running time in ms (movies), when Plex says. */ duration?: number }

const headers = (token: string) => ({ Accept: 'application/json', 'X-Plex-Token': token, 'X-Plex-Client-Identifier': clientId(), 'X-Plex-Product': 'Chezzflix' })

/** Plex's id for a title: the last part of its plex:// guid. The same value identifies it in your library and on the Watchlist. */
export function watchKey(server: PlexServer, m: PlexMedia): string | undefined {
  if (m.guid?.startsWith('plex://')) return m.guid.split('/').pop()
  return server.uri === DEMO_URI ? `demo-local:${m.ratingKey}` : undefined
}
export const watchItemOf = (key: string, m: PlexMedia): WatchItem => ({ key, title: m.title, year: m.year, type: m.type === 'show' ? 'show' : 'movie' })

let cache: { token: string; at: number; items: WatchItem[] } | undefined
let demo: WatchItem[] = [
  { key: 'demo-remote:1', title: 'The Last Frontier', year: 2024, type: 'show', genres: ['Sci-Fi', 'Drama'], released: '2024-02-10' },
  { key: 'demo-remote:2', title: 'Echoes of Mars', year: 2023, type: 'movie', genres: ['Sci-Fi'], released: '2023-06-01' },
  { key: 'demo-remote:3', title: 'Paper Lanterns', year: 2022, type: 'movie', genres: ['Drama'], released: '2022-11-18' },
]
// `?demo&biglist` previews a long Watchlist.
if (typeof location !== 'undefined' && location.search.includes('biglist')) demo = [...demo, ...Array.from({ length: 400 }, (_, n): WatchItem => (n % 2 ? { key: `demo-local:${1001 + (n % 19)}`, title: `Title ${n}`, year: 2000 + (n % 25), type: 'movie' } : { key: `demo-remote:x${n}`, title: `Title ${n}`, year: 2000 + (n % 25), type: n % 3 ? 'movie' : 'show', genres: ['Drama'] }))].filter((x, n, l) => l.findIndex((y) => y.key === x.key) === n)

export async function getWatchlist(token: string, fresh = false): Promise<WatchItem[]> {
  if (token === 'demo') return [...demo]
  if (!fresh && cache && cache.token === token && Date.now() - cache.at < 60_000) return cache.items
  const items: WatchItem[] = []
  for (let start = 0; ;) {
    const r = await fetch(`${DISCOVER}/library/sections/watchlist/all?includeCollections=1&includeExternalMedia=1&X-Plex-Container-Start=${start}&X-Plex-Container-Size=100`, { headers: headers(token) })
    if (!r.ok) throw new Error(`Plex ${r.status}`)
    const c = (await r.json()).MediaContainer as { Metadata?: (PlexMedia & { ratingKey: string })[]; totalSize?: number }
    const md = c.Metadata ?? []
    items.push(...md.filter((m) => m.type === 'movie' || m.type === 'show').map((m) => ({
      key: m.ratingKey, title: m.title, year: m.year, type: m.type as 'movie' | 'show', summary: m.summary,
      genres: m.Genre?.map((g) => g.tag), released: m.originallyAvailableAt, duration: m.duration,
      poster: m.thumb?.startsWith('http') ? m.thumb : undefined,
    })))
    start += md.length
    if (!md.length || start >= (c.totalSize ?? 0)) break
  }
  cache = { token, at: Date.now(), items }
  return items
}

/** Tells the rest of the app the Watchlist changed (the Minimal layout shows its tab only while there's something on it). */
const changed = () => { try { window.dispatchEvent(new Event('chezz-watchlist')) } catch { /* not in a window */ } }
export async function setOnWatchlist(token: string, item: WatchItem, on: boolean): Promise<void> {
  if (token === 'demo') { demo = on ? [item, ...demo.filter((x) => x.key !== item.key)] : demo.filter((x) => x.key !== item.key); changed(); return }
  const r = await fetch(`${DISCOVER}/actions/${on ? 'addToWatchlist' : 'removeFromWatchlist'}?ratingKey=${encodeURIComponent(item.key)}`, { method: 'PUT', headers: headers(token) })
  if (!r.ok) throw new Error(`Plex ${r.status}`)
  if (cache?.token === token) cache = { ...cache, items: on ? [item, ...cache.items.filter((x) => x.key !== item.key)] : cache.items.filter((x) => x.key !== item.key) }
  changed()
}

/** Which Watchlist titles are in your libraries (matched by Plex id, then by title and year), so they open directly. */
export async function matchLibrary(server: PlexServer, sections: PlexSection[], items: WatchItem[], /** Read the library away from the screen if it has to be read (the Watchlist page). */ background = false): Promise<Map<string, PlexMedia>> {
  const out = new Map<string, PlexMedia>()
  if (server.uri === DEMO_URI) {
    await Promise.all(items.filter((i) => i.key.startsWith('demo-local:')).map(async (i) => { const m = await getMetadata(server, i.key.slice(11)).catch(() => null); if (m) out.set(i.key, m) }))
    return out
  }
  const read = sections.map((x) => peekSectionWithGuids(server, x.key))
  if (background && read.some((l) => !l)) { try { return await matchAside(server, sections, items) } catch { /* no workers here, or the server refused: do it the ordinary way */ } }
  return matchTitles((await Promise.all(sections.map((x) => getSectionWithGuids(server, x.key).catch(() => [])))).flat(), items)
}

/** The same, in a worker: the library is read and compared without the screen ever stopping. */
function matchAside(server: PlexServer, sections: PlexSection[], items: WatchItem[]): Promise<Map<string, PlexMedia>> {
  return new Promise((resolve, reject) => {
    const w = new MatchWorker()
    const end = () => { clearTimeout(t); w.terminate() }
    const t = setTimeout(() => { end(); reject(new Error('timed out')) }, 60_000)
    w.onmessage = (e: MessageEvent<{ ok: boolean; found: [string, PlexMedia][] }>) => { end(); if (e.data.ok) resolve(new Map(e.data.found)); else reject(new Error('failed')) }
    w.onerror = () => { end(); reject(new Error('failed')) }
    w.postMessage({ ...guidsRequest(server, sections.map((x) => x.key)), items })
  })
}
