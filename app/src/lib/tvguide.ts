// TV Guide engine: turns "channels" (a set of shows, or a set of movie genres) into an endless schedule, like cable TV.
// The guide is built only when the TV Guide screen is opened, never at startup. It is kept on this device and reused: what has aired is
// dropped and the future is topped up, so leaving and coming back finds the same channels still "on". Nothing here reports watch progress.
import { useSyncExternalStore } from 'react'
import {
  DEMO_URI, getAllLeaves, getAllSectionItems, getChildren, getGenreItems, getGenres, isOtherSection, type PlexMedia, type PlexSection, type PlexServer,
} from './plex'
import { shuffled } from './session'
import { maxRating, ratingFits } from './ratings'

// ---------- Channels ----------
export interface Channel {
  id: string
  number: number
  name: string
  kind: 'shows' | 'movies'
  /** Show channels: the shows (local ratingKey + title + artwork paths), how many episodes per turn, and the order. */
  shows?: { key: string; title: string; thumb?: string; art?: string; /** Only these seasons play (season numbers; 0 = specials). Missing = every season except specials. */ seasons?: number[] }[]
  perBlock?: number
  episodeOrder?: 'ordered' | 'random'
  /** Movie channels: genre names (all movies in any of them), movies added one by one, and the order. */
  genres?: string[]
  movieItems?: { key: string; title: string; year?: number; dur: number; date?: string; thumb?: string; art?: string; rating?: string; /** An episode (holiday channels): its show, so it reads and opens as an episode. */ ep?: EpInfo }[]
  /** Movie channels: only these ratings play (see RATING_OPTIONS). Empty or missing = every rating. */
  ratings?: string[]
  /** 'shows': holiday channels, one episode of each show in turn (the show order is shuffled once), each show's own episodes in airing order. */
  movieOrder?: 'release' | 'random' | 'shows'
  /** Movie channels: only films from this time: 'recent' (the past year, counted from when the guide is built) or a decade's first year (1990 = the 90s). Missing = any year. */
  years?: 'recent' | number
  /** Audio and subtitle choices for this channel (they override the guide's defaults). */
  prefs?: ChannelPrefs
  /** A seasonal channel (built by the app for a time of year, not stored with your channels), and the colour it's drawn in. */
  seasonal?: boolean
  accent?: string
}
export interface EpInfo { show: string; showTitle: string; label: string; title: string; /** The episode's own picture. */ still?: string; /** The show has something watched on this profile. */ w?: boolean; /** How well liked the show is (0-10), to rank shows. */ pop?: number }
export interface ChannelPrefs { subs?: 'default' | 'on' | 'off'; subLang?: string; audioLang?: string }

// ---------- Content ratings for movie channels ----------
export const RATING_OPTIONS: { id: string; label: string; hint?: string }[] = [
  { id: 'G', label: 'G' }, { id: 'PG', label: 'PG' }, { id: 'PG-13', label: 'PG-13' }, { id: 'R', label: 'R' }, { id: 'NC-17', label: 'NC-17' },
  { id: 'Unrated', label: 'Unrated / Not Rated' },
  { id: 'TV-Y', label: 'TV-Y, TV-Y7, TV-G', hint: 'kids and family TV movies' }, { id: 'TV-PG', label: 'TV-PG' }, { id: 'TV-14', label: 'TV-14' }, { id: 'TV-MA', label: 'TV-MA' },
  { id: 'none', label: 'No rating', hint: 'nothing listed on the server' }, { id: 'other', label: 'Other', hint: 'international or unusual ratings' },
]
/** Which of the options a movie's content rating falls under. */
export function ratingBucket(raw?: string): string {
  const r = (raw ?? '').replace(/^[a-z]{2}\//i, '').trim().toUpperCase()
  if (!r) return 'none'
  if (r === 'G' || r === 'PG' || r === 'PG-13' || r === 'R') return r === 'G' ? 'G' : r === 'PG' ? 'PG' : r === 'PG-13' ? 'PG-13' : 'R'
  if (r === 'NC-17' || r === 'X') return 'NC-17'
  if (['NR', 'NOT RATED', 'UNRATED', 'UR', 'APPROVED', 'PASSED'].includes(r)) return 'Unrated'
  if (['TV-Y', 'TV-Y7', 'TV-Y7-FV', 'TV-G'].includes(r)) return 'TV-Y'
  if (r === 'TV-PG') return 'TV-PG'
  if (r === 'TV-14') return 'TV-14'
  if (r === 'TV-MA') return 'TV-MA'
  return 'other'
}
/** Is a movie with this content rating allowed on the channel? (Titles with no rating field at all, from older channels, always are.) */
export const ratingAllowed = (picked: string[] | undefined, raw: string | undefined) => !picked?.length || raw === undefined || picked.includes(ratingBucket(raw))

// ---------- Languages for audio / subtitle preferences ----------
export const LANGS: { id: string; name: string; codes: string[] }[] = [
  { id: 'en', name: 'English', codes: ['en', 'eng'] }, { id: 'ja', name: 'Japanese', codes: ['ja', 'jpn'] }, { id: 'es', name: 'Spanish', codes: ['es', 'spa'] },
  { id: 'fr', name: 'French', codes: ['fr', 'fra', 'fre'] }, { id: 'de', name: 'German', codes: ['de', 'deu', 'ger'] }, { id: 'it', name: 'Italian', codes: ['it', 'ita'] },
  { id: 'pt', name: 'Portuguese', codes: ['pt', 'por'] }, { id: 'ko', name: 'Korean', codes: ['ko', 'kor'] }, { id: 'zh', name: 'Chinese', codes: ['zh', 'zho', 'chi'] },
  { id: 'ru', name: 'Russian', codes: ['ru', 'rus'] }, { id: 'hi', name: 'Hindi', codes: ['hi', 'hin'] },
]
export const langName = (id?: string) => LANGS.find((l) => l.id === id)?.name ?? 'Default'
/** Does a track (language code or title) match a language choice? */
export function trackIs(t: { lang?: string; title?: string }, id?: string): boolean {
  const l = LANGS.find((x) => x.id === id)
  if (!l) return false
  const code = (t.lang ?? '').toLowerCase()
  return l.codes.some((c) => code === c || code.startsWith(c + '-')) || (t.title ?? '').toLowerCase().includes(l.name.toLowerCase())
}
/** Which audio / subtitle track to switch to: a channel's own choice, else the guide's default. Returns undefined to leave things alone. */
export function chooseTracks(tracks: { id: number; type: string; lang?: string; title?: string; forced: boolean }[], channel: ChannelPrefs | undefined, defaults: { subs: 'on' | 'off'; subLang: string; audioLang: string }) {
  const audioLang = channel?.audioLang || defaults.audioLang
  const subsMode = channel?.subs && channel.subs !== 'default' ? channel.subs : defaults.subs
  const subLang = channel?.subLang || defaults.subLang
  const audio = audioLang ? tracks.filter((t) => t.type === 'audio').find((t) => trackIs(t, audioLang)) : undefined
  let sid: number | 'no' | undefined
  if (subsMode === 'off') sid = 'no'
  else {
    const subs = tracks.filter((t) => t.type === 'sub' && trackIs(t, subLang || 'en'))
    const full = subs.find((t) => !t.forced) ?? subs[0]
    sid = full?.id
  }
  return { aid: audio?.id, sid }
}
export type ChannelDraft = Omit<Channel, 'id' | 'number'>

export const MAX_CHANNELS = 40
export const HOUR = 3_600_000
const MIN = 60_000

/** Two channels with the same name get (1), (2)... */
export function uniqueName(name: string, others: string[]): string {
  const base = name.trim() || 'Channel'
  const taken = new Set(others.map((n) => n.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let i = 1; ; i++) { const c = `${base} (${i})`; if (!taken.has(c.toLowerCase())) return c }
}
export function newChannel(draft: ChannelDraft, existing: Channel[]): Channel {
  const used = new Set(existing.map((c) => c.number))
  let number = 1; while (used.has(number)) number++
  return { ...draft, id: `ch-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`, number, name: uniqueName(draft.name, existing.map((c) => c.name)) }
}
/** A copy of a channel (new number, name with (1), (2)...). */
export function cloneChannel(c: Channel, existing: Channel[]): Channel {
  const { id: _id, number: _n, seasonal: _s, accent: _a, ...draft } = JSON.parse(JSON.stringify(c)) as Channel
  void _id; void _n; void _s; void _a
  return newChannel({ ...draft, name: c.name }, existing)
}
/** What the schedule depends on: when this changes, the channel's schedule is rebuilt. */
/** Bump when how schedules are built changes, so every device rebuilds its guide once instead of keeping an out-of-date one. */
export const GUIDE_VERSION = 5
const signature = (c: Channel) => JSON.stringify([GUIDE_VERSION, c.kind, c.shows?.map((s) => `${s.key}:${s.seasons?.join('.') ?? ''}`), c.perBlock, c.episodeOrder, c.genres, c.movieItems?.map((m) => m.key + (m.ep ? 'e' : '')), c.movieOrder, c.ratings, c.years, maxRating()])

// ---------- Schedule ----------
export interface Slot {
  key: string          // ratingKey of the episode / movie to play
  start: number        // epoch ms
  end: number
  title: string        // show or movie title
  sub?: string         // "S02E04 · Episode title" or the movie's year
  th?: string          // poster path
  ar?: string          // backdrop path
  show?: string        // ratingKey of the show, for episodes (to open its page)
}
interface ShowState { start: number; seed: number; pos: number }
interface ChanState { rot: number; inBlock: number; shows: Record<string, ShowState>; movie?: ShowState }
interface Stored { sig: string; slots: Slot[]; st: ChanState; /** What the channel could play when this schedule was last built (see fingerprint). */ fp?: string }
interface Source { eps?: Record<string, Ep[]>; movies?: Movie[] }
interface Ep { key: string; dur: number; label: string; title: string; season: number; /** Air date (yyyy-mm-dd) when known. */ date?: string }
interface Movie { key: string; dur: number; title: string; year?: number; date: string; th?: string; ar?: string; rating?: string; ep?: EpInfo }

// ---------- Seeded randomness (so a saved position can be resumed exactly) ----------
function mulberry32(a: number) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
function permutation(n: number, seed: number): number[] {
  const r = mulberry32(seed), a = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}
const permCache = new Map<string, number[]>()
function perm(n: number, seed: number) { const k = `${n}:${seed}`; let p = permCache.get(k); if (!p) { if (permCache.size > 200) permCache.clear(); p = permutation(n, seed); permCache.set(k, p) } return p }
/** The index of the pos-th item: every item is used once per cycle (in order, or in a fresh shuffle each cycle) before any repeats. */
function pick(n: number, st: ShowState, random: boolean): number {
  const t = st.start + st.pos
  return random ? perm(n, st.seed + Math.floor(t / n))[t % n] : t % n
}
const freshState = (n: number): ShowState => ({ start: Math.floor(Math.random() * Math.max(1, n)), seed: Math.floor(Math.random() * 2 ** 30), pos: 0 })

// ---------- Seasons ----------
export interface SeasonInfo { index: number; title: string; episodes: number }
/** A show's seasons, specials (season 0) first. */
export async function loadSeasons(server: PlexServer, showKey: string): Promise<SeasonInfo[]> {
  const list = await getChildren(server, showKey).catch(() => [] as PlexMedia[])
  return list.filter((s) => s.index != null).map((s) => ({ index: s.index!, title: s.index === 0 ? 'Specials' : `Season ${s.index}`, episodes: s.leafCount ?? 0 })).sort((a, b) => a.index - b.index)
}
/** "All seasons", "Season 2", "Seasons 1–3, 5", "Specials". */
export function describeSeasons(seasons?: number[]): string {
  if (!seasons) return 'All seasons'
  const s = [...seasons].sort((a, b) => a - b)
  const parts: string[] = []
  for (let i = 0; i < s.length;) { let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1 && s[j + 1] !== 0) j++; parts.push(s[i] === 0 ? 'Specials' : i === j ? `${s[i]}` : `${s[i]}–${s[j]}`); i = j + 1 }
  const nums = parts.filter((p) => p !== 'Specials')
  const label = nums.length ? `${nums.length === 1 && !nums[0].includes('–') ? 'Season' : 'Seasons'} ${nums.join(', ')}` : ''
  return [label, parts.includes('Specials') ? 'Specials' : ''].filter(Boolean).join(' + ')
}

// ---------- Loading what a channel plays ----------
// What the guide knows about the library is remembered for a while (not for as long as the app stays open), so new episodes and movies get noticed.
const CACHE_MS = 10 * 60_000
const episodeCache = new Map<string, { at: number; eps: Ep[] }>()
async function loadEpisodes(server: PlexServer, showKey: string): Promise<Ep[]> {
  const hit = episodeCache.get(server.uri + showKey)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.eps
  let leaves: PlexMedia[] = []
  if (server.uri !== DEMO_URI) leaves = await getAllLeaves(server, showKey).catch(() => [])
  if (!leaves.length) {   // (also how the demo works) walk the seasons
    const seasons = await getChildren(server, showKey).catch(() => [] as PlexMedia[])
    leaves = (await Promise.all(seasons.map((s) => getChildren(server, s.ratingKey).catch(() => [] as PlexMedia[])))).flat()
  }
  const toEp = (e: PlexMedia): Ep => ({
    key: e.ratingKey, dur: e.duration && e.duration > 60_000 ? e.duration : 30 * MIN, title: e.title, season: e.parentIndex ?? 1, date: e.originallyAvailableAt,
    label: `S${String(e.parentIndex ?? 0).padStart(2, '0')}E${String(e.index ?? 0).padStart(2, '0')}`,
  })
  const all = leaves.filter((e) => e.type === 'episode')   // (every season incl. specials; which of them play is decided per show, see sources())
  const regular = all.filter((e) => (e.parentIndex ?? 1) !== 0).sort((a, b) => (a.parentIndex ?? 0) - (b.parentIndex ?? 0) || (a.index ?? 0) - (b.index ?? 0)).map(toEp)
  // Specials go where they aired: after the last regular episode that aired before them (a special between seasons 1 and 2 plays between them).
  // One with no air date has no place to go, so it follows the last episode.
  const eps = [...regular]
  const specials = all.filter((e) => e.parentIndex === 0).sort((a, b) => (a.originallyAvailableAt ?? '9999').localeCompare(b.originallyAvailableAt ?? '9999') || (a.index ?? 0) - (b.index ?? 0)).map(toEp)
  for (const sp of specials) {
    let at = eps.length
    if (sp.date) for (let i = 0; i < eps.length; i++) if (eps[i].date && eps[i].date! > sp.date) { at = i; break }
    eps.splice(at, 0, sp)
  }
  episodeCache.set(server.uri + showKey, { at: Date.now(), eps })
  return eps
}

/** Does a movie fall in the channel's chosen time? "Recent" is the past 12 months from today, by release date (or the year, when there's no date). */
export function yearAllowed(years: Channel['years'], m: { year?: number; date: string }): boolean {
  if (!years) return true
  if (years === 'recent') {
    const from = new Date(); from.setFullYear(from.getFullYear() - 1)
    return /^\d{4}-\d{2}-\d{2}/.test(m.date) ? m.date.slice(0, 10) >= from.toISOString().slice(0, 10) : (m.year ?? 0) >= from.getFullYear()
  }
  return (m.year ?? 0) >= years && (m.year ?? 0) < years + 10
}
export const yearsLabel = (y: Channel['years']) => y === 'recent' ? 'Recently released' : y ? `${y}s` : ''

const movieCache = new Map<string, { at: number; list: Movie[] }>()
const lower = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
export async function loadMovies(server: PlexServer, sections: PlexSection[], genres: string[]): Promise<Movie[]> {
  const ck = server.uri + '|' + sections.map((s) => s.key).join(',') + '|' + [...genres].sort().join(',')
  const hit = movieCache.get(ck)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.list
  const want = new Set(genres.map(lower))
  const libs = sections.filter((s) => s.type === 'movie' && !isOtherSection(s))
  const best = new Map<string, { m: PlexMedia; rank: number }>()
  await Promise.all(libs.map(async (sec) => {
    const rank = /4k|uhd/i.test(sec.title) ? 1 : 0   // prefer the regular copy over a 4K one
    if (!genres.length) {   // no genre chosen (a year-only channel): every movie in the library
      for (const m of await getAllSectionItems(server, sec.key, 'titleAsc', undefined, 5000, false, true).catch(() => [] as PlexMedia[])) {
        if (m.type !== 'movie') continue
        const id = m.guid || `${lower(m.title)}:${m.year ?? ''}`
        const cur = best.get(id)
        if (!cur || rank < cur.rank) best.set(id, { m, rank })
      }
      return
    }
    const gs = (await getGenres(server, sec.key).catch(() => [])).filter((g) => want.has(lower(g.title)))
    for (const g of gs) {
      for (const m of await getGenreItems(server, sec.key, g.key, 4000).catch(() => [] as PlexMedia[])) {
        const id = m.guid || `${lower(m.title)}:${m.year ?? ''}`
        const cur = best.get(id)
        if (!cur || rank < cur.rank) best.set(id, { m, rank })
      }
    }
  }))
  const list = [...best.values()].map(({ m }): Movie => ({
    key: m.ratingKey, dur: m.duration && m.duration > 10 * MIN ? m.duration : 100 * MIN, title: m.title, year: m.year,
    date: m.originallyAvailableAt ?? `${m.year ?? 0}`, th: m.thumb, ar: m.art, rating: m.contentRating ?? '',
  }))
  movieCache.set(ck, { at: Date.now(), list })
  return list
}

// ---------- Building one channel's schedule ----------
async function sources(server: PlexServer, sections: PlexSection[], ch: Channel): Promise<Source> {
  if (ch.kind === 'shows') {
    const eps: Record<string, Ep[]> = {}
    await Promise.all((ch.shows ?? []).map(async (s) => {
      const all = await loadEpisodes(server, s.key)
      eps[s.key] = all.filter((e) => (s.seasons ? s.seasons.includes(e.season) : e.season !== 0))   // the seasons chosen for this show, else all but specials
    }))
    return { eps }
  }
  const own: Movie[] = (ch.movieItems ?? []).map((m) => ({ key: m.key, dur: m.dur > 10 * MIN ? m.dur : 100 * MIN, title: m.title, year: m.year, date: m.date ?? `${m.year ?? 0}`, th: m.thumb, ar: m.art, rating: m.rating, ep: m.ep }))
  const fromGenres = (ch.genres ?? []).length || ch.years ? await loadMovies(server, sections, ch.genres ?? []) : []
  const seen = new Set(own.map((m) => m.key))
  // One copy of each film: the same title and year from two libraries (say regular and 4K) counts once.
  const byName = new Set<string>()
  const movies = [...own, ...fromGenres.filter((m) => !seen.has(m.key))].filter((m) => ratingAllowed(ch.ratings, m.rating)).filter((m) => m.rating === undefined || ratingFits(m.rating)).filter((m) => yearAllowed(ch.years, m)).filter((m) => { const k = `${lower(m.title)}:${m.year ?? ''}`; if (byName.has(k)) return false; byName.add(k); return true })
  return { movies: ch.movieOrder === 'release' ? [...movies].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)) : ch.movieOrder === 'shows' ? rotateByShow(movies, ch.id) : movies }
}

/** One episode of a show, then the next show, and so on around; each show's episodes in airing order. The show order is shuffled, but the same way each time (so the schedule is stable). */
function rotateByShow(movies: Movie[], seed: string): Movie[] {
  const by = new Map<string, Movie[]>()
  for (const m of movies) { const k = m.ep?.show ?? m.key; by.set(k, [...(by.get(k) ?? []), m]) }
  const lists = [...by.values()].map((l) => l.sort((a, b) => a.date.localeCompare(b.date) || (a.ep?.label ?? '').localeCompare(b.ep?.label ?? '')))
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  const rnd = mulberry32(h >>> 0)
  for (let i = lists.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [lists[i], lists[j]] = [lists[j], lists[i]] }
  const out: Movie[] = []
  for (let round = 0; lists.some((l) => l.length > round); round++) for (const l of lists) if (l[round]) out.push(l[round])
  return out
}

/** A short fingerprint of everything a channel could play right now: it changes when episodes or movies are added to (or removed from) what the channel draws on. */
function fingerprint(src: Source): string {
  const keys = [...Object.entries(src.eps ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([show, eps]) => `${show}:${eps.map((e) => e.key).join(',')}`), (src.movies ?? []).map((m) => m.key).sort().join(',')].join('|')
  let h = 5381
  for (let i = 0; i < keys.length; i++) h = ((h << 5) + h + keys.charCodeAt(i)) | 0
  return `${keys.length}:${h >>> 0}`
}
const KEEP_AHEAD = 2 * HOUR   // when something new turns up, what is airing now and over the next two hours stays as scheduled

/** Adds programs to the end of a channel's schedule until it reaches `until`. The first program of a fresh schedule is already part-way through. */
/** Whether another channel already has this program on during these hours (a program is never put on two channels at once when it can be helped). */
type Clash = (key: string, from: number, to: number) => boolean
const clashWith = (others: () => Record<string, Slot[]>, self: string): Clash => (key, from, to) => Object.entries(others()).some(([id, l]) => id !== self && l.some((s) => s.key === key && s.start < to && s.end > from))
const TRIES = 12   // how many candidates are looked at before giving in (a small library may have no choice)

function fill(ch: Channel, src: Source, stored: Stored, now: number, until: number, clash: Clash = () => false) {
  const { slots, st } = stored
  const add = (s: Omit<Slot, 'start' | 'end'>, dur: number) => {
    let start = slots.length ? slots[slots.length - 1].end : now
    if (!slots.length) start = now - Math.round(dur * (0.1 + Math.random() * 0.7))   // usually join part-way through
    slots.push({ ...s, start, end: start + dur })
  }
  let guard = 0
  const last = () => (slots.length ? slots[slots.length - 1].end : -1)
  if (ch.kind === 'shows') {
    const shows = (ch.shows ?? []).filter((s) => (src.eps?.[s.key]?.length ?? 0) > 0)
    if (!shows.length) return
    const block = Math.max(1, Math.min(5, ch.perBlock ?? 1))
    while ((last() < until) && guard++ < 5000) {
      const show = shows[st.rot % shows.length]
      const eps = src.eps![show.key]
      const ss = (st.shows[show.key] ??= freshState(eps.length))
      const from = last() < 0 ? now : last()
      let ep = eps[pick(eps.length, ss, ch.episodeOrder === 'random')]
      ss.pos++
      for (let t = 1; t < Math.min(TRIES, eps.length) && clash(ep.key, from, from + ep.dur); t++) { ep = eps[pick(eps.length, ss, ch.episodeOrder === 'random')]; ss.pos++ }   // already on elsewhere: the next one
      add({ key: ep.key, show: show.key, title: show.title, sub: `${ep.label} · ${ep.title}`, th: show.thumb, ar: show.art }, ep.dur)
      if (++st.inBlock >= block) { st.inBlock = 0; st.rot++ }
    }
  } else {
    const movies = src.movies ?? []
    if (!movies.length) return
    const ms = (st.movie ??= freshState(movies.length))
    while ((last() < until) && guard++ < 5000) {
      const rnd = ch.movieOrder !== 'release' && ch.movieOrder !== 'shows', from = last() < 0 ? now : last()
      let m = movies[pick(movies.length, ms, rnd)]
      ms.pos++
      for (let t = 1; t < Math.min(TRIES, movies.length) && clash(m.key, from, from + m.dur); t++) { m = movies[pick(movies.length, ms, rnd)]; ms.pos++ }
      add(m.ep ? { key: m.key, show: m.ep.show, title: m.ep.showTitle, sub: `${m.ep.label} · ${m.ep.title}`, th: m.th, ar: m.ar } : { key: m.key, title: m.title, sub: m.year ? String(m.year) : undefined, th: m.th, ar: m.ar }, m.dur)
    }
  }
}

// ---------- The guide (module-level, so building carries on if you leave the screen) ----------
interface GuideState { slots: Record<string, Slot[]>; building: boolean; done: number; total: number; ready: boolean; error?: string }
let state: GuideState = { slots: {}, building: false, done: 0, total: 0, ready: false }
const subs = new Set<() => void>()
const set = (p: Partial<GuideState>) => { state = { ...state, ...p }; subs.forEach((f) => f()) }
export const useGuide = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb) } }, () => state)

const storeKey = (scope: string) => `chezzflix_guide_${scope}`
function readStore(scope: string): Record<string, Stored> { try { return JSON.parse(localStorage.getItem(storeKey(scope)) ?? '{}') } catch { return {} } }
function writeStore(scope: string, all: Record<string, Stored>) { try { localStorage.setItem(storeKey(scope), JSON.stringify(all)) } catch { /* storage full: the guide just rebuilds next time */ } }

let running: Promise<void> | null = null
let runKey = ''
let jobId = 0

/**
 * Builds (or tops up) the schedule for every channel. Safe to call again: if a build is already running it just waits for it.
 * Channels appear in `useGuide().slots` as they finish.
 */
export function ensureGuide(server: PlexServer, sections: PlexSection[], scope: string, channels: Channel[], hours: number): Promise<void> {
  const key = scope + '|' + channels.map((c) => c.id + signature(c)).join('') + '|' + hours
  if (running && runKey === key) return running
  runKey = key
  const job = (async () => {
    const me = ++jobId, live = () => me === jobId   // a newer build (channels changed) supersedes this one
    const now = Date.now()
    const until = now + hours * HOUR
    const all = readStore(scope)
    // If every channel already has a saved schedule that's still running, show it straight away and top it up behind the scenes.
    const cached: Record<string, Slot[]> = {}
    const haveAll = channels.every((c) => { const p = all[c.id]; const s = p && p.sig === signature(c) ? p.slots.filter((x) => x.end > now) : []; if (s.length) cached[c.id] = s; return s.length > 0 })
    if (haveAll) set({ building: true, done: channels.length, total: channels.length, ready: true, error: undefined, slots: cached })
    else set({ building: true, done: 0, total: channels.length, ready: false, error: undefined, slots: {} })
    const planned: Record<string, Slot[]> = { ...cached }
    let done = 0
    const queue = [...channels]
    const worker = async () => {
      for (let ch = queue.shift(); ch; ch = queue.shift()) {
        try {
          const prev = all[ch.id]
          const same = prev && prev.sig === signature(ch)
          const stored: Stored = same ? { ...prev, slots: prev.slots.filter((s) => s.end > now) } : { sig: signature(ch), slots: [], st: { rot: 0, inBlock: 0, shows: {} } }
          if (!stored.slots.length) stored.st = { rot: Math.floor(Math.random() * 1000), inBlock: 0, shows: stored.st.shows ?? {} }   // everything aired: start fresh somewhere else
          const src = await sources(server, sections, ch)
          const fp = fingerprint(src)
          // Something was added (or taken away) since this schedule was built: keep the next couple of hours as they are and plan the rest again, so it can air soon.
          const hasContent = (src.movies?.length ?? 0) > 0 || Object.values(src.eps ?? {}).some((e) => e.length > 0)   // (a failed read must not wipe the plan)
          if (same && stored.fp && stored.fp !== fp && hasContent) stored.slots = stored.slots.filter((s) => s.start < now + KEEP_AHEAD)
          stored.fp = fp
          planned[ch.id] = stored.slots   // (from here on, the channels filled after this one see what it airs)
          fill(ch, src, stored, now, until, clashWith(() => planned, ch.id))
          all[ch.id] = stored
          if (live()) set({ slots: { ...state.slots, [ch.id]: stored.slots } })
        } catch (e) { console.warn('[guide]', ch.name, e); if (live()) set({ slots: { ...state.slots, [ch.id]: [] } }) }
        done++
        if (live() && !haveAll) set({ done })
      }
    }
    await Promise.all([worker(), worker(), worker()])
    for (const id of Object.keys(all)) if (!channels.some((c) => c.id === id)) delete all[id]   // forget deleted channels
    if (!live()) return
    writeStore(scope, all)
    set({ building: false, ready: true })
  })().finally(() => { if (runKey === key) running = null })
  running = job
  return job
}

/** Forgets every saved schedule (on this device) and the one in memory; the next time the guide opens it builds a fresh one. */
export function resetGuide() {
  try { Object.keys(localStorage).filter((k) => k.startsWith('chezzflix_guide_')).forEach((k) => localStorage.removeItem(k)) } catch { /* ignore */ }
  episodeCache.clear(); movieCache.clear()
  jobId++; running = null; runKey = ''
  set({ slots: {}, ready: false, building: false, done: 0, total: 0 })
}

/** Keeps the schedule from running dry while the guide or a channel is on screen: tops up any channel with under six hours left. */
export async function topUp(server: PlexServer, sections: PlexSection[], scope: string, channels: Channel[], hours: number) {
  if (state.building) return
  const now = Date.now()
  const low = channels.filter((c) => { const s = state.slots[c.id]; return !s || !s.length || s[s.length - 1].end < now + 6 * HOUR })   // (including one that ran dry altogether)
  if (!low.length) return
  const all = readStore(scope)
  for (const ch of low) {
    const stored = all[ch.id]
    if (!stored) continue
    try {
      const src = await sources(server, sections, ch)
      stored.slots = stored.slots.filter((s) => s.end > now - HOUR)
      fill(ch, src, stored, now, now + hours * HOUR, clashWith(() => state.slots, ch.id))
      set({ slots: { ...state.slots, [ch.id]: stored.slots } })
    } catch { /* try again next time */ }
  }
  writeStore(scope, all)
}

export function slotAt(slots: Slot[] | undefined, t: number): Slot | undefined {
  return slots?.find((s) => s.start <= t && t < s.end)
}

// ---------- Suggested channels ----------
export const DEFAULT_GENRES = ['Action', 'Horror', 'Comedy', 'Thriller', 'Family']
export interface Suggestion { id: string; label: string; hint: string; draft: ChannelDraft }

/** One or two 24/7 channels for shows you've been watching, and up to five genre channels. */
export async function suggestChannels(server: PlexServer, sections: PlexSection[], pickedGenres: string[], getWatched: (key: string) => Promise<PlexMedia[]>): Promise<Suggestion[]> {
  const out: Suggestion[] = []
  const shows = sections.filter((s) => s.type === 'show' && !isOtherSection(s))
  const recent = (await Promise.all(shows.map((s) => getWatched(s.key).catch(() => [] as PlexMedia[])))).flat()
    .filter((m) => m.type === 'show').sort((a, b) => (b.lastViewedAt ?? 0) - (a.lastViewedAt ?? 0))
  const seen = new Set<string>()
  for (const m of recent) {
    if (seen.has(m.ratingKey) || seen.size >= 2) continue
    seen.add(m.ratingKey)
    out.push({ id: `show:${m.ratingKey}`, label: `${m.title} 24/7`, hint: 'A show you’ve been watching, on a loop',
      draft: { name: `${m.title} 24/7`, kind: 'shows', shows: [{ key: m.ratingKey, title: m.title, thumb: m.thumb, art: m.art }], perBlock: 1, episodeOrder: 'random' } })
  }
  const movies = sections.filter((s) => s.type === 'movie' && !isOtherSection(s))
  const have = new Map<string, string>()
  for (const g of (await Promise.all(movies.map((s) => getGenres(server, s.key).catch(() => [])))).flat()) have.set(lower(g.title), g.title)
  const chosen: string[] = []
  for (const g of [...pickedGenres, ...DEFAULT_GENRES]) {
    const real = have.get(lower(g)) ?? [...have.entries()].find(([k]) => k.startsWith(lower(g)))?.[1]
    if (real && !chosen.includes(real)) chosen.push(real)
    if (chosen.length >= 5) break
  }
  for (const g of chosen) out.push({ id: `genre:${g}`, label: g, hint: `Movies in ${g}`, draft: { name: g, kind: 'movies', genres: [g], movieOrder: 'random' } })
  return out
}

export { shuffled }
