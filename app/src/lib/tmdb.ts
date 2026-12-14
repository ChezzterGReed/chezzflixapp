// Trending lists come from TMDB (free API key, non-commercial use; attribution shown in Settings).
// We only ever show titles that exist in the user's own Plex library, matched through Plex's stored tmdb:// ids.
import { remembered } from './diskCache'
import { getSectionWithGuids, type PlexMedia, type PlexSection, type PlexServer } from './plex'
import type { RequestItem, SeasonInfo } from './overseerr'

export type TmdbKind = 'movie' | 'tv'
export const DEMO_TMDB_KEY = 'demo'

/** TMDB ids in trending order (up to ~60). */
export async function trendingIds(key: string, kind: TmdbKind, window: 'day' | 'week' = 'week'): Promise<number[]> {
  if (key === DEMO_TMDB_KEY) return kind === 'movie' ? [1005, 1016, 1001, 1007, 1012, 1003, 9999] : [1011, 1002, 1019, 1004, 8888]
  return remembered(`tmdb-trending|${kind}|${window}`, () => readTrending(key, kind, window))
}
async function readTrending(key: string, kind: TmdbKind, window: 'day' | 'week'): Promise<number[]> {
  const bearer = key.length > 40
  const pages = await Promise.all([1, 2, 3].map(async (page) => {
    const url = `https://api.themoviedb.org/3/trending/${kind}/${window}?page=${page}${bearer ? '' : `&api_key=${encodeURIComponent(key)}`}`
    const r = await fetch(url, bearer ? { headers: { Authorization: `Bearer ${key}` } } : undefined)
    if (!r.ok) { if (page === 1) throw new Error(r.status === 401 ? 'TMDB rejected the key.' : `TMDB error ${r.status}`); return [] }
    return (await r.json()).results.map((x: { id: number }) => x.id) as number[]
  }))
  return pages.flat()
}

const indexCache = new Map<string, Promise<Map<string, PlexMedia>>>()
/** After a library scan: the index is read again. */
export const forgetGuidIndex = () => indexCache.clear()
/** "movie:603" / "tv:1396" -> the matching item in the library. */
export function guidIndex(server: PlexServer, sections: PlexSection[]): Promise<Map<string, PlexMedia>> {
  const sig = server.uri + sections.map((s) => s.key).join(',')
  let p = indexCache.get(sig)
  if (!p) {
    p = Promise.all(sections.map((s) => getSectionWithGuids(server, s.key).catch(() => []))).then((lists) => {
      const map = new Map<string, PlexMedia>()
      for (const m of lists.flat()) {
        const id = m.Guid?.find((g) => g.id.startsWith('tmdb://'))?.id.slice(7)
        if (id) map.set(`${m.type === 'movie' ? 'movie' : 'tv'}:${id}`, m)
      }
      return map
    })
    indexCache.set(sig, p)
  }
  return p
}

/** This week's trending titles that you actually own, in trending order. */
export async function trendingInLibrary(server: PlexServer, sections: PlexSection[], key: string, kind: TmdbKind, window: 'day' | 'week' = 'week'): Promise<PlexMedia[]> {
  const [ids, index] = await Promise.all([trendingIds(key, kind, window), guidIndex(server, sections)])
  return ids.map((id) => index.get(`${kind}:${id}`)).filter((m): m is PlexMedia => !!m)
}

// ---------- Search beyond the library (titles you can request) ----------
const IMG = 'https://image.tmdb.org/t/p'
const yearOf = (d?: string) => (d && d.length >= 4 ? Number(d.slice(0, 4)) : undefined)

interface TmdbHit { id: number; media_type?: string; title?: string; name?: string; release_date?: string; first_air_date?: string; overview?: string; poster_path?: string | null; backdrop_path?: string | null; vote_average?: number }
const toItem = (x: TmdbHit, type: 'movie' | 'tv'): RequestItem => ({
  tmdbId: x.id, type, title: (type === 'movie' ? x.title : x.name) ?? '', year: yearOf(type === 'movie' ? x.release_date : x.first_air_date), overview: x.overview || undefined,
  poster: x.poster_path ? `${IMG}/w500${x.poster_path}` : undefined, backdrop: x.backdrop_path ? `${IMG}/w1280${x.backdrop_path}` : undefined, rating: x.vote_average || undefined,
})

async function tmdbGet<T>(key: string, path: string, params: Record<string, string> = {}): Promise<T> {
  const bearer = key.length > 40
  const q = new URLSearchParams({ ...params, ...(bearer ? {} : { api_key: key }) })
  const r = await fetch(`https://api.themoviedb.org/3${path}?${q}`, bearer ? { headers: { Authorization: `Bearer ${key}` } } : undefined)
  if (!r.ok) throw new Error(r.status === 401 ? 'TMDB rejected the key.' : `TMDB error ${r.status}`)
  return r.json()
}

const DEMO_HITS: RequestItem[] = [
  { tmdbId: 9999, type: 'movie', title: 'Midnight Express Lane', year: 2023, overview: 'A night-shift train conductor finds one passenger who was never on the manifest, and the route stops matching the map.', rating: 7.6 },
  { tmdbId: 8888, type: 'tv', title: 'The Understudies: Abroad', year: 2025, overview: 'The second-string cast takes the show on the road, where nobody has heard of the first string.', rating: 8.1 },
  { tmdbId: 7777, type: 'movie', title: 'Harbor Lights II', year: 2026, overview: 'The ferry pilot and the island doctor get a second crossing, and a lot more to say.', rating: 6.8 },
  { tmdbId: 7776, type: 'movie', title: 'Static: Reception', year: 2026, overview: 'The late-night host is back on air, and so are the callers.', rating: 6.4 },
]

export async function searchTmdb(key: string, query: string): Promise<RequestItem[]> {
  if (key === DEMO_TMDB_KEY) { const q = query.toLowerCase(); return DEMO_HITS.filter((h) => h.title.toLowerCase().includes(q.slice(0, 4)) || q.length < 5).slice(0, 6) }
  const r = await tmdbGet<{ results: TmdbHit[] }>(key, '/search/multi', { query, include_adult: 'false' })
  return r.results.filter((x) => x.media_type === 'movie' || x.media_type === 'tv').map((x) => toItem(x, x.media_type as 'movie' | 'tv')).filter((x) => x.title)
}

export interface MovieMeta { item: RequestItem; cert?: string; genres: string[] }
const META_KEY = 'chezzflix_tmdb_meta'
const META_TTL = 30 * 86_400_000
const metaMem = new Map<string, Promise<MovieMeta | null>>()
const readMeta = (): Record<string, { at: number; v: MovieMeta | null }> => { try { return JSON.parse(localStorage.getItem(META_KEY) ?? '{}') } catch { return {} } }
const writeMeta = (k: string, v: MovieMeta | null) => { try { const all = readMeta(); all[k] = { at: Date.now(), v }; localStorage.setItem(META_KEY, JSON.stringify(all)) } catch { /* private mode / full */ } }

/** Finds a movie on TMDB by title and year (a year either side is fine), with its US age rating and genres. Remembered for a month. */
export function tmdbMovieMeta(key: string, title: string, year: number): Promise<MovieMeta | null> {
  const k = `${title.toLowerCase()}|${year}`
  let p = metaMem.get(k)
  if (!p) {
    const hit = readMeta()[k]
    p = hit && Date.now() - hit.at < META_TTL ? Promise.resolve(hit.v) : lookupMovie(key, title, year).then((v) => { writeMeta(k, v); return v }).catch(() => null)
    metaMem.set(k, p)
  }
  return p
}
async function lookupMovie(key: string, title: string, year: number): Promise<MovieMeta | null> {
  if (key === DEMO_TMDB_KEY) { const d = DEMO_HITS.find((h) => h.type === 'movie' && h.year && Math.abs(h.year - year) < 3) ?? DEMO_HITS[0]; return { item: { ...d, tmdbId: 6000 + (title.length * 37 + year) % 900, title, year }, cert: 'PG', genres: ['Family'] } }
  let found = (await tmdbGet<{ results: TmdbHit[] }>(key, '/search/movie', { query: title, year: String(year), include_adult: 'false' })).results[0]
  if (!found) found = (await tmdbGet<{ results: TmdbHit[] }>(key, '/search/movie', { query: title, include_adult: 'false' })).results.find((x) => { const y = yearOf(x.release_date); return y != null && Math.abs(y - year) <= 1 })!
  if (!found) return null
  const d = await tmdbGet<{ genres?: { name: string }[]; release_dates?: { results: { iso_3166_1: string; release_dates: { certification: string }[] }[] } }>(key, `/movie/${found.id}`, { append_to_response: 'release_dates' })
  const cert = d.release_dates?.results.find((r) => r.iso_3166_1 === 'US')?.release_dates.map((x) => x.certification).find(Boolean)
  return { item: toItem(found, 'movie'), cert, genres: (d.genres ?? []).map((g) => g.name) }
}

/** A show's seasons (without specials), for the request picker. */
export async function tmdbSeasons(key: string, tmdbId: number): Promise<SeasonInfo[]> {
  if (key === DEMO_TMDB_KEY) return [1, 2, 3].map((n) => ({ n, name: `Season ${n}`, episodes: 8, state: 'none' as const }))
  const r = await tmdbGet<{ seasons?: { season_number: number; name: string; episode_count: number }[] }>(key, `/tv/${tmdbId}`)
  return (r.seasons ?? []).filter((s) => s.season_number > 0).map((s) => ({ n: s.season_number, name: s.name, episodes: s.episode_count, state: 'none' as const }))
}
