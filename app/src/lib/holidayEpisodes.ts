// Holiday episode channels: every episode on the server that belongs to a holiday (Thanksgiving, Christmas, Halloween), from any show,
// played in release order. An episode counts when it is on a known list (lib/lists/holidayEpisodes.ts), when its title names the holiday,
// or when its description does. The lists and title search are quick; reading every show's descriptions takes longer, so it runs in the
// background and the channels update when it finishes (and the result is remembered for half a day).
import { getAllLeaves, getAllSectionItems, getWatchedShowKeys, isOtherSection, searchEpisodesByTitle, type PlexMedia, type PlexSection, type PlexServer } from './plex'
import type { Channel } from './tvguide'
import { HOLIDAY_EPISODES, type HolidayId } from './lists/holidayEpisodes'
export type { HolidayId }
import { HOLIDAY_BLOCKED, HOLIDAY_SHOW_NAMES } from './lists/holidayShows'

// ---- Testing switches. For now every holiday channel is on all year, counts any show, and appears with a single episode. ----
// Later: ALWAYS_ON = false (only in season, see `season`), ONLY_WATCHED = true (shows with something watched), MIN_EPISODES = 6.
const ALWAYS_ON = true
const ONLY_WATCHED = false
const MIN_EPISODES = 1

interface Holiday { id: HolidayId; name: string; row: string; season: string; titleTerms: string[]; re: RegExp; accent: string }
const HOLIDAYS: Holiday[] = [
  { id: 'thanksgiving', name: 'Thanksgiving Episodes', row: 'Giving Thanks: Thanksgiving Episodes', season: 'thanksgiving', titleTerms: ['thanksgiving'], re: /thanksgiving/i, accent: '#d9822b' },
  { id: 'christmas', name: 'Holiday Episodes', row: 'Deck the Halls: Holiday Episodes', season: 'christmas', titleTerms: ['christmas', 'xmas'], re: /christmas|xmas|secret santa|santa claus/i, accent: '#e0463b' },
  { id: 'halloween', name: 'Halloween Episodes', row: 'Tricks & Treats: Halloween Episodes', season: 'halloween', titleTerms: ['halloween', 'trick or treat', 'trick-or-treat'], re: /halloween|trick[- ]or[- ]treat/i, accent: '#ff7a1a' },
]

const norm = (t: string) => t.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/\((us|usa|american|\d{4})\)/g, '').replace(/^(the|a|an) /, '').replace(/[^a-z0-9]/g, '')
const ALLOWED = new Set([...HOLIDAY_SHOW_NAMES, ...Object.values(HOLIDAY_EPISODES).flat().map((e) => e[0])].map((n) => norm(n)))
const BLOCKED = new Set(HOLIDAY_BLOCKED.map((n) => norm(n)))
// How alike two (normalised) names are: 1 = identical. Used so a minor tweak to a show's name on the server still matches, without letting a different show in.
function sim(a: string, b: string): number {
  if (a === b) return 1
  const m = a.length, n = b.length
  if (!m || !n) return 0
  let prev = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    const cur = [i]
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return 1 - prev[n] / Math.max(m, n)
}
const ALLOWED_LIST = [...ALLOWED]
const canonMemo = new Map<string, string | undefined>()
/** The listed show a server show is (by name: exact, or a close match of a longer name, e.g. a stray word or a typo), if it is one. */
function canonOf(title: string): string | undefined {
  const n = norm(title)
  if (canonMemo.has(n)) return canonMemo.get(n)
  let out: string | undefined
  if (BLOCKED.has(n)) out = undefined
  else if (ALLOWED.has(n)) out = n
  else if (n.length >= 8) {   // short names must match exactly: they're too easy to confuse
    let best = 0
    for (const a of ALLOWED_LIST) {
      if (a.length < 8 || Math.abs(a.length - n.length) > 3 || a[0] !== n[0]) continue
      const sc = sim(a, n)
      if (sc >= 0.88 && sc > best) { best = sc; out = a }
    }
  }
  canonMemo.set(n, out)
  return out
}
const counts = (title: string) => !!canonOf(title)
/** A looser "is this the same show?" than canonOf, for a show that was found through one of its episode titles. */
const looseSame = (a: string, b: string) => { const x = norm(a), y = norm(b); return (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) || sim(x, y) >= 0.6 }
const tvLibs = (sections: PlexSection[]) => sections.filter((s) => s.type === 'show' && !isOtherSection(s))

const leavesMemo = new Map<string, Promise<PlexMedia[]>>()
const leavesOf = (server: PlexServer, showKey: string) => {
  const k = server.uri + showKey
  let p = leavesMemo.get(k)
  if (!p) { p = getAllLeaves(server, showKey).then((l) => l.filter((m) => m.type === 'episode')).catch(() => [] as PlexMedia[]); leavesMemo.set(k, p); setTimeout(() => leavesMemo.delete(k), 10 * 60_000) }
  return p
}

interface Show { key: string; title: string; /** Which listed show this is (see canonOf). */ canon?: string }
const showMeta = new Map<string, { pop: number }>()   // per show: how well liked
async function showsOf(server: PlexServer, libs: PlexSection[]): Promise<Show[]> {
  const out: Show[] = [], seen = new Set<string>()
  for (const l of await Promise.all(libs.map((s) => getAllSectionItems(server, s.key, 'titleAsc', undefined, 5000, false, true).catch(() => [] as PlexMedia[])))) {
    for (const m of l) if (m.type === 'show' && counts(m.title) && !seen.has(m.ratingKey)) { seen.add(m.ratingKey); out.push({ key: m.ratingKey, title: m.title, canon: canonOf(m.title) }); showMeta.set(m.ratingKey, { pop: m.audienceRating ?? m.rating ?? 0 }) }
  }
  return out
}

type Found = Record<HolidayId, Map<string, PlexMedia>>
const emptyFound = (): Found => ({ thanksgiving: new Map(), christmas: new Map(), halloween: new Map() })
/** Which holidays' lists each episode was found on (per search). */
const listedOn = new WeakMap<Found, Map<string, Set<HolidayId>>>()

/** An episode on one holiday's list stays out of the others, even when its title or description mentions them
 *  (Friends' "Chandler in a Box" is Thanksgiving, though its description brings up Christmas). */
function tidy(found: Found) {
  const listed = listedOn.get(found)
  if (!listed) return
  for (const h of HOLIDAYS) for (const key of [...found[h.id].keys()]) { const on = listed.get(key); if (on && !on.has(h.id)) found[h.id].delete(key) }
}

/** Episodes from the known lists: only shows that are on this server are looked at. */
async function fromLists(server: PlexServer, shows: Show[], found: Found) {
  const byName = new Map<string, string[]>()
  for (const s of shows) { const k = s.canon ?? norm(s.title); byName.set(k, [...(byName.get(k) ?? []), s.key]) }
  for (const h of HOLIDAYS) {
    const wanted = new Map<string, typeof HOLIDAY_EPISODES.christmas>()
    for (const e of HOLIDAY_EPISODES[h.id]) { const k = norm(e[0]); if (byName.has(k)) wanted.set(k, [...(wanted.get(k) ?? []), e]) }
    await Promise.all([...wanted].map(async ([name, entries]) => {
      for (const key of byName.get(name) ?? []) {
        const eps = await leavesOf(server, key)
        for (const [, s, n, title] of entries) {
          // By title: exact, or (for a distinctive title) the same start, so "The Final Page" also finds its "Part One" and "Part Two".
          const nt = title ? norm(title) : ''
          const byTitle = nt ? eps.filter((m) => { const t = norm(m.title); return t === nt || (nt.length >= 9 && t.startsWith(nt)) }) : []
          const byNumber = s > 0 ? eps.find((m) => m.parentIndex === s && m.index === n) : undefined
          for (const hit of byTitle.length ? byTitle : byNumber ? [byNumber] : []) {
            found[h.id].set(hit.ratingKey, hit)
            let l = listedOn.get(found); if (!l) listedOn.set(found, (l = new Map()))
            l.set(hit.ratingKey, (l.get(hit.ratingKey) ?? new Set<HolidayId>()).add(h.id))
          }
        }
      }
    }))
  }
}

const GENERIC = new Set(['christmas', 'halloween', 'thanksgiving', 'santaclaus', 'holidayspecial'])
/**
 * Listed shows that weren't found by name: look for one of their (distinctive) episode titles on the server, and if an episode with that
 * title turns up under a show whose name is close enough to the listed one, that show is the one (it's just named a little differently).
 */
async function fromTitleCheck(server: PlexServer, libs: PlexSection[], have: Show[]): Promise<Show[]> {
  const haveCanon = new Set(have.map((s) => s.canon))
  const todo = new Map<string, { name: string; titles: Set<string> }>()
  for (const entries of Object.values(HOLIDAY_EPISODES)) for (const [name, , , title] of entries) {
    const k = norm(name)
    if (haveCanon.has(k) || BLOCKED.has(k) || !title) continue
    const t = norm(title)
    if (t.length < 9 || GENERIC.has(t)) continue
    const cur = todo.get(k) ?? { name, titles: new Set<string>() }
    if (cur.titles.size < 2) cur.titles.add(title)
    todo.set(k, cur)
  }
  const jobs = [...todo.entries()]
  const out: Show[] = [], seen = new Set<string>()
  let next = 0
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < jobs.length) {
      const [canon, { name, titles }] = jobs[next++]
      search: for (const title of titles) for (const lib of libs) {
        for (const m of await searchEpisodesByTitle(server, lib.key, title, 60)) {
          if (m.type !== 'episode' || !m.grandparentRatingKey || norm(m.title) !== norm(title) || !looseSame(m.grandparentTitle ?? '', name)) continue
          if (BLOCKED.has(norm(m.grandparentTitle ?? '')) || seen.has(m.grandparentRatingKey)) continue
          seen.add(m.grandparentRatingKey)
          out.push({ key: m.grandparentRatingKey, title: m.grandparentTitle ?? name, canon })
          break search
        }
      }
    }
  }))
  return out
}

/** Episodes whose title names the holiday (the server does the searching). */
async function fromTitles(server: PlexServer, libs: PlexSection[], found: Found) {
  for (const h of HOLIDAYS) for (const lib of libs) for (const term of h.titleTerms) {
    for (const m of await searchEpisodesByTitle(server, lib.key, term)) if (m.type === 'episode' && h.re.test(m.title) && counts(m.grandparentTitle ?? '')) found[h.id].set(m.ratingKey, m)
  }
}

/** Episodes whose description mentions the holiday: reads every show's episodes, a few at a time. */
async function fromSummaries(server: PlexServer, shows: Show[], found: Found) {
  let next = 0
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < shows.length) {
      for (const m of await leavesOf(server, shows[next++].key)) {
        const text = `${m.title} ${m.summary ?? ''}`
        for (const h of HOLIDAYS) if (h.re.test(text)) found[h.id].set(m.ratingKey, m)
      }
    }
  }))
}

function build(found: Found, watched: Set<string> | undefined, season: string | null): Channel[] {
  const out: Channel[] = []
  let n = -10
  for (const h of HOLIDAYS) {
    if (!ALWAYS_ON && h.season !== season) continue
    const eps = [...found[h.id].values()].filter((m) => !watched || (m.grandparentRatingKey && watched.has(m.grandparentRatingKey)))
    if (eps.length < MIN_EPISODES) continue
    const items = eps.map((m) => ({
      key: m.ratingKey, title: `${m.grandparentTitle ?? ''}${m.grandparentTitle ? ': ' : ''}${m.title}`, year: m.year, dur: m.duration && m.duration > 60_000 ? m.duration : 30 * 60_000,
      date: m.originallyAvailableAt, thumb: m.grandparentThumb ?? m.thumb, art: m.grandparentArt ?? m.art,
      ep: m.grandparentRatingKey ? { show: m.grandparentRatingKey, showTitle: m.grandparentTitle ?? '', label: `S${String(m.parentIndex ?? 0).padStart(2, '0')}E${String(m.index ?? 0).padStart(2, '0')}`, title: m.title, still: m.thumb, w: (m.viewCount ?? 0) > 0, pop: showMeta.get(m.grandparentRatingKey)?.pop } : undefined,
    }))
    out.push({ id: `seasonal:eps:${h.id}`, number: n++, name: h.name, kind: 'movies', genres: [], movieItems: items, movieOrder: 'shows', seasonal: true, accent: h.accent })
  }
  return out
}

const KEEP = 12 * 60 * 60_000
const LS = 'chezzflix_holiday_eps_v8'
const LIST_SIG = `2:${HOLIDAY_SHOW_NAMES.length}:${Object.values(HOLIDAY_EPISODES).reduce((n, l) => n + l.length, 0)}`   // changes whenever the lists do, so a remembered result made from older lists isn't reused
/** The last result for this server, however old; `fresh` says whether it still counts as current. */
const readSaved = (server: PlexServer): { chans: Channel[]; fresh: boolean } | undefined => { try { const s = JSON.parse(localStorage.getItem(LS) ?? 'null'); if (s && s.uri === server.uri && s.always === ALWAYS_ON && s.watched === ONLY_WATCHED && s.chans?.length) return { chans: s.chans, fresh: s.sig === LIST_SIG && Date.now() - s.at < KEEP } } catch { /* ignore */ } }
const save = (server: PlexServer, chans: Channel[]) => { try { localStorage.setItem(LS, JSON.stringify({ uri: server.uri, sig: LIST_SIG, at: Date.now(), always: ALWAYS_ON, watched: ONLY_WATCHED, chans })) } catch { /* ignore */ } }

let running: Promise<void> | undefined
let lateCb: ((c: Channel[]) => void) | undefined   // (the newest listener: the guide may have been reopened while the scan runs)

/**
 * The holiday episode channels. Returns what the lists and episode titles give right away; the descriptions are read in the background,
 * and `onLate` gets the complete set when that is done. `season` is the app's current season (only used once ALWAYS_ON is off).
 */
const memo = new Map<string, Promise<Channel[]>>()   // what was worked out this session (replaced by the complete set when the scan finishes)
export function holidayEpisodeChannels(server: PlexServer, sections: PlexSection[], season: string | null, onLate?: (c: Channel[]) => void): Promise<Channel[]> {
  const k = server.uri + '|' + (ALWAYS_ON ? '' : season)
  lateCb = onLate ?? lateCb
  let p = memo.get(k)
  if (!p) {
    p = work(server, sections, season, (all) => { memo.set(k, Promise.resolve(all)); lateCb?.(all) }); memo.set(k, p); setTimeout(() => memo.delete(k), 20 * 60_000)
    p.catch(() => memo.delete(k))   // (a failed read, say before the network is up, is tried again next time)
  }
  return p
}

/** The quick part: the shows that count, with the episodes found from the lists and from episode titles. */
async function gather(server: PlexServer, libs: PlexSection[]) {
  const shows = await showsOf(server, libs)
  const watched = ONLY_WATCHED ? new Set((await Promise.all(libs.map((l) => getWatchedShowKeys(server, l.key).catch(() => new Set<string>())))).flatMap((s) => [...s])) : undefined
  const found = emptyFound()
  await Promise.all([fromLists(server, shows, found), fromTitles(server, libs, found)])
  tidy(found)
  return { shows, watched, found }
}

/** The thorough part, in the background: when it's done, the result is saved and everyone is told. */
function scan(server: PlexServer, libs: PlexSection[], season: string | null, done: (c: Channel[]) => void, quick?: Awaited<ReturnType<typeof gather>>) {
  if (running) return
  let told = false
  running = (async () => {
    const { shows, watched, found } = quick ?? await gather(server, libs)
    if (!shows.length) return   // (nothing could be read: what was saved stays)
    const extra = await fromTitleCheck(server, libs, shows).catch(() => [] as Show[])   // listed shows that are named a little differently here
    if (extra.length) { shows.push(...extra); await fromLists(server, extra, found) }
    await fromSummaries(server, ONLY_WATCHED ? shows.filter((s) => watched?.has(s.key)) : shows, found)
    tidy(found)
    const all = build(found, watched, season)
    if (!all.length) return
    save(server, all); done(all); told = true; window.dispatchEvent(new Event('chezz-holiday'))
  })()
    .catch(() => {})
    .finally(() => { running = undefined; if (!told) window.dispatchEvent(new Event('chezz-holiday')) })   // (a first scan that found nothing: a waiting placeholder is taken down)
}

async function work(server: PlexServer, sections: PlexSection[], season: string | null, done: (c: Channel[]) => void): Promise<Channel[]> {
  const saved = readSaved(server)
  const libs = tvLibs(sections)
  if (saved) {
    if (!saved.fresh && libs.length) scan(server, libs, season, done)   // an older result stays in use while a new one is worked out, so the row never drops out meanwhile
    return saved.chans.filter((c) => ALWAYS_ON || c.id === `seasonal:eps:${season}`)
  }
  if (!libs.length) return []
  const quick = await gather(server, libs)
  const first = build(quick.found, quick.watched, season)
  scan(server, libs, season, done, quick)
  return first
}

// ---------- The Home row and its screens ----------
export interface HolidayShow { key: string; title: string; thumb?: string; art?: string; still?: string; keys: string[]; count: number; /** Some of this show's holiday episodes are marked watched on this profile. */ watched: boolean; /** How many. */ seen: number; pop: number }
export interface HolidayRowData { id: HolidayId; title: string; channelId: string; /** The shows to put in the row (at most four). */ shows: HolidayShow[]; /** Every show that qualifies, for "Explore all". */ all: HolidayShow[]; /** Still being worked out: the row holds a placeholder. */ loading?: boolean }
export const holidayTitle = (id: HolidayId) => HOLIDAYS.find((h) => h.id === id)?.row ?? ''
export const holidayAccent = (id: HolidayId) => HOLIDAYS.find((h) => h.id === id)?.accent ?? '#ff7a1a'
export const holidayName = (id: HolidayId) => HOLIDAYS.find((h) => h.id === id)?.name ?? ''
const SHOW_MIN = 3, ROW_MAX = 4

/** One holiday's episodes, grouped by show; the Home row only counts shows with at least three of them (the full list and playlists take any). Shows with holiday episodes you've watched come first, then the best liked. */
export function holidayShows(chan: Channel | undefined, min = SHOW_MIN): HolidayShow[] {
  const by = new Map<string, HolidayShow>()
  for (const m of chan?.movieItems ?? []) {
    if (!m.ep) continue
    const g = by.get(m.ep.show) ?? { key: m.ep.show, title: m.ep.showTitle, thumb: m.thumb, art: m.art, still: m.ep.still, keys: [], count: 0, watched: false, seen: 0, pop: m.ep.pop ?? 0 }
    g.keys.push(m.key); g.count++
    if (m.ep.w) { g.watched = true; g.seen++ }
    if (!g.still && m.ep.still) g.still = m.ep.still
    by.set(m.ep.show, g)
  }
  return [...by.values()].filter((g) => g.count >= min).sort((a, b) => Number(b.watched) - Number(a.watched) || b.seen - a.seen || b.pop - a.pop || b.count - a.count)
}

/** The Home row for the holiday that's on, if it has a show with enough episodes. */
export async function holidayRows(server: PlexServer, sections: PlexSection[], season: string | null = null): Promise<HolidayRowData[]> {
  if (!season) return []   // only in season
  const chans = await holidayEpisodeChannels(server, sections, season)
  const out: HolidayRowData[] = []
  for (const h of HOLIDAYS) {
    if (h.season !== season) continue
    const chan = chans.find((c) => c.id === `seasonal:eps:${h.id}`)
    const all = holidayShows(chan)
    if (all.length) out.push({ id: h.id, title: h.row, channelId: `seasonal:eps:${h.id}`, shows: all.slice(0, ROW_MAX), all })
  }
  return out
}

const WAIT_MS = 2500
/**
 * What Home shows for the holiday row without waiting long: the row itself, or (while the server is still being checked) a placeholder in its
 * place, so the row is there from the start. Home reads again when the answer arrives.
 */
export async function holidayHomeRows(server: PlexServer, sections: PlexSection[], season: string | null): Promise<HolidayRowData[]> {
  const holiday = HOLIDAYS.find((h) => h.season === season)
  if (!holiday) return []
  const placeholder: HolidayRowData = { id: holiday.id, title: holiday.row, channelId: `seasonal:eps:${holiday.id}`, shows: [], all: [], loading: true }
  const asked = holidayRows(server, sections, season)
  const got = await Promise.race([asked.catch(() => [] as HolidayRowData[]), new Promise<null>((r) => setTimeout(() => r(null), WAIT_MS))])
  if (got === null) { asked.then(() => window.dispatchEvent(new Event('chezz-holiday')), () => {}); return [placeholder] }
  return got.length || !running ? got : [placeholder]   // (nothing yet, but the thorough scan is still going)
}

/** One show's holiday episodes for a holiday, oldest first (the order they play as a playlist). */
export async function holidayEpisodesOf(server: PlexServer, sections: PlexSection[], id: HolidayId, showKey: string): Promise<PlexMedia[]> {
  const chan = (await holidayEpisodeChannels(server, sections, null)).find((c) => c.id === `seasonal:eps:${id}`)
  const want = new Set(holidayShows(chan, 1).find((g) => g.key === showKey)?.keys ?? [])
  const eps = (await leavesOf(server, showKey)).filter((m) => want.has(m.ratingKey))
  return eps.sort((a, b) => (a.originallyAvailableAt ?? '').localeCompare(b.originallyAvailableAt ?? '') || (a.parentIndex ?? 0) - (b.parentIndex ?? 0) || (a.index ?? 0) - (b.index ?? 0))
}

/** The fewest holiday episodes a guide channel needs before it appears. */
const GUIDE_MIN = 6
/**
 * What the TV Guide (and the Home banner) use: only shows you've watched holiday episodes of (all of that show's holiday episodes then play),
 * and only if there are enough of them to fill a channel. The Home row is more generous: it can also show shows you haven't watched.
 */
export function forGuide(c: Channel): Channel | undefined {
  const seen = new Set((c.movieItems ?? []).filter((m) => m.ep?.w).map((m) => m.ep!.show))
  const items = (c.movieItems ?? []).filter((m) => m.ep && seen.has(m.ep.show))
  return items.length >= GUIDE_MIN ? { ...c, movieItems: items } : undefined
}
