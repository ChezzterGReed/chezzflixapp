// Plex API layer. Direct play is the default; transcode is an explicit fallback.
import { artUrl, mockGet } from './mock'
import { reportFail, reportOk } from './serverStatus'
import { remembered } from './diskCache'
const PRODUCT = 'Chezzflix'
export const DEMO_URI = 'demo://'

export function clientId(): string {
  let id = localStorage.getItem('plex_client_id')
  if (!id) {
    id = 'chezzflix-' + crypto.randomUUID()
    localStorage.setItem('plex_client_id', id)
  }
  return id
}

/** What Plex shows in its dashboard for this player: the device's name and platform (not just "Web"). */
function deviceInfo() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  if (/Android/i.test(ua)) {
    const model = /Android[^;)]*;\s*([^;)]+?)\s*(?:Build\/|\))/i.exec(ua)?.[1]?.trim()
    return { name: model || 'Android TV', platform: 'Android', device: model || 'Android TV' }
  }
  if (/Mac/i.test(ua)) return { name: 'Mac', platform: 'macOS', device: 'Mac' }
  return { name: 'Web browser', platform: 'Web', device: 'Browser' }
}
const DEVICE = deviceInfo()

function baseHeaders(token?: string): Record<string, string> {
  const h: Record<string, string> = {
    Accept: 'application/json',
    'X-Plex-Product': PRODUCT,
    'X-Plex-Version': '0.9.26',
    'X-Plex-Client-Identifier': clientId(),
    'X-Plex-Platform': DEVICE.platform,
    'X-Plex-Device': DEVICE.device,
    'X-Plex-Device-Name': DEVICE.name,
  }
  if (token) h['X-Plex-Token'] = token
  return h
}

export interface PlexServer {
  name: string
  /** The server's machine identifier (stable, only visible to people with access to it). */
  id?: string
  uri: string
  accessToken: string
  local: boolean
  /** This account owns the server (so it may see the dashboard). */
  owned?: boolean
  /** Connected through Plex's relay (bandwidth-limited) because no direct route was reachable. */
  relay?: boolean
}

export interface PlexTag { id?: number | string; tag: string; role?: string; thumb?: string }

/** A holiday slide in the Home banner (see holidayHero.ts). */
export interface HolidaySlide { kind: 'movie' | 'show'; holiday: 'halloween' | 'christmas' | 'thanksgiving'; label: string; headline?: string; /** The second button's wording. */ explore: string; /** Movies: the seasonal list to open. */ listId?: string; /** Shows: the show whose holiday episodes play. */ showKey?: string }
export interface PlexMedia {
  holidaySlide?: HolidaySlide
  ratingKey: string
  title: string
  type: 'movie' | 'show' | 'season' | 'episode' | string
  summary?: string
  tagline?: string
  year?: number
  rating?: number
  audienceRating?: number
  contentRating?: string
  thumb?: string
  art?: string
  duration?: number
  viewOffset?: number
  lastViewedAt?: number
  /** Plex's own id for the title (plex://movie/…): the same everywhere, so it links a library item to the Watchlist. */
  guid?: string
  Guid?: { id: string }[]
  viewCount?: number
  leafCount?: number
  viewedLeafCount?: number
  childCount?: number
  addedAt?: number
  originallyAvailableAt?: string
  studio?: string
  grandparentTitle?: string
  grandparentThumb?: string
  grandparentArt?: string
  grandparentRatingKey?: string
  parentTitle?: string
  parentRatingKey?: string
  parentThumb?: string
  index?: number
  parentIndex?: number
  Genre?: PlexTag[]
  Collection?: PlexTag[]
  Role?: PlexTag[]
  Director?: PlexTag[]
  Label?: PlexTag[]
  /** Extras (trailers, behind the scenes...): what kind. */
  subtype?: string
  titleSort?: string
  userRating?: number
  Image?: { type: string; url: string }[]
  OnDeck?: { Metadata?: PlexMedia }
  librarySectionID?: number | string
  Marker?: PlexMarker[]
  Media?: PlexMediaInfo[]
  /** Client-side: which of the file versions was picked (that one has been moved to Media[0]); used when asking Plex to transcode it. */
  versionIndex?: number
  /** Client-side: a show with a new season (or new episodes in a later season than you've watched) out in the last 90 days. */
  newSeason?: { season: number; count: number }
  /** Client-side: opened again after the app was closed behind your back; it was paused when you left. */
  resumePaused?: boolean
  grandparentGuid?: string
}

export interface PlexMarker { type: string; startTimeOffset: number; endTimeOffset: number }
export interface PlexStream { id: number; /** Video: frames per second. */ frameRate?: number; colorTrc?: string; DOVIPresent?: boolean; extendedDisplayTitle?: string; streamType: 1 | 2 | 3 | number; codec?: string; language?: string; languageCode?: string; displayTitle?: string; selected?: boolean; key?: string; format?: string; forced?: boolean; default?: boolean; channels?: number }
export interface PlexMediaInfo { Part: { key: string; file?: string; size?: number; Stream?: PlexStream[] }[]; container?: string; videoCodec?: string; audioCodec?: string; videoResolution?: string; bitrate?: number }

export interface PlexHub {
  title: string
  hubIdentifier: string
  type?: string
  Metadata?: PlexMedia[]
  /** Search results for people come as tags. */
  Directory?: { tag?: string; title?: string; id?: number | string; thumb?: string }[]
}

export interface PlexSection { key: string; title: string; type: string; agent?: string; scanner?: string }
/** "Other Videos" / personal-media libraries (home videos, concerts, clips): Plex files them under movies but they have no metadata agent. */
export const isOtherSection = (s: PlexSection) => /\.none$/i.test(s.agent ?? '') || /video files/i.test(s.scanner ?? '')
export interface PlexProfile { id: number; uuid: string; title: string; thumb?: string; protected?: boolean; admin?: boolean }

// ---------- Auth (PIN flow) ----------
/** strong=false -> short 4-char code for plex.tv/link; strong=true -> long code for the browser auth URL. */
export async function requestPin(strong = false) {
  const r = await fetch(`https://plex.tv/api/v2/pins?strong=${strong}`, { method: 'POST', headers: baseHeaders() })
  if (!r.ok) throw new Error(`Plex returned ${r.status}`)
  return (await r.json()) as { id: number; code: string; expiresIn?: number; expiresAt?: string }
}

export function authUrl(code: string) {
  const p = new URLSearchParams({ clientID: clientId(), code })
  return `https://app.plex.tv/auth#?${p}&context[device][product]=${PRODUCT}`
}

export async function checkPin(id: number): Promise<string | null> {
  const r = await fetch(`https://plex.tv/api/v2/pins/${id}`, { headers: baseHeaders() })
  return (await r.json()).authToken ?? null
}

// ---------- Profiles ----------
export async function getProfiles(token: string): Promise<PlexProfile[]> {
  if (token === 'demo') return mockGet('/profiles') as PlexProfile[]
  const r = await fetch('https://clients.plex.tv/api/v2/home/users', { headers: baseHeaders(token) })
  if (!r.ok) return []
  const j = await r.json()
  return (j.users ?? j) as PlexProfile[]
}

/** Returns the new profile's auth token. Throws on wrong PIN. */
export async function switchProfile(token: string, uuid: string, pin?: string): Promise<string> {
  return (await switchProfileFull(token, uuid, pin)).authToken
}
/** Switching answers with the new profile's token and who they are, so asking again who is signed in is not needed. */
export async function switchProfileFull(token: string, uuid: string, pin?: string): Promise<{ authToken: string; title?: string; thumb?: string; uuid?: string }> {
  const q = pin ? `?pin=${encodeURIComponent(pin)}` : ''
  const r = await fetch(`https://clients.plex.tv/api/v2/home/users/${uuid}/switch${q}`, { method: 'POST', headers: baseHeaders(token) })
  if (!r.ok) throw new Error(r.status === 403 ? 'Incorrect PIN' : `Could not switch profile (${r.status})`)
  return r.json()
}

export async function getCurrentUser(token: string): Promise<{ title: string; thumb?: string; uuid?: string }> {
  if (token === 'demo') return { title: 'Chezz', thumb: 'demo:avatar:Chezz', uuid: 'u1' }
  const r = await fetch('https://clients.plex.tv/api/v2/user', { headers: baseHeaders(token) })
  return r.json()
}

// ---------- Servers ----------
export function demoServer(): PlexServer {
  return { id: 'demo-server', owned: true, name: 'Demo Server', uri: DEMO_URI, accessToken: 'demo', local: true }
}

interface PlexConnection { uri: string; local: boolean; relay: boolean }

/** Asks a connection who it is, and only accepts it if it's really *this* server (guards against another device on the same LAN address). */
async function probe(uri: string, token: string, machineId: string | undefined, timeoutMs: number): Promise<boolean> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(`${uri}/identity`, { headers: baseHeaders(token), signal: ctrl.signal })
    if (!r.ok) return false
    const id = (await r.json())?.MediaContainer?.machineIdentifier
    return !machineId || !id || id === machineId
  } catch { return false } finally { clearTimeout(timer) }
}

/**
 * Picks the best working way to reach a server: your home network if you're on it, otherwise your server's
 * direct remote address, otherwise Plex's relay (slow, capped). All connections are tried at once.
 */
async function pickConnection(conns: PlexConnection[], token: string, machineId?: string): Promise<PlexConnection | null> {
  const probes = conns.map((c) => ({ c, ok: probe(c.uri, token, machineId, c.local ? 1200 : c.relay ? 6000 : 4500) }))
  const firstOf = (pred: (c: PlexConnection) => boolean) =>
    Promise.any(probes.filter((p) => pred(p.c)).map((p) => p.ok.then((ok) => (ok ? p.c : Promise.reject(new Error('unreachable'))))))
  for (const tier of [(c: PlexConnection) => c.local, (c: PlexConnection) => !c.local && !c.relay, (c: PlexConnection) => c.relay]) {
    try { return await firstOf(tier) } catch { /* nothing in this tier answered; try the next */ }
  }
  return null
}

/** The servers this account can reach. `reuse`: a server we were just connected to (switching profile): its route is kept without testing the connections again. */
export async function getServers(token: string, reuse?: PlexServer): Promise<PlexServer[]> {
  if (token === 'demo') return [demoServer()]
  const r = await fetch('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1', { headers: baseHeaders(token) })
  const resources = await r.json()
  const out: PlexServer[] = []
  for (const res of resources) {
    if (!res.provides?.includes('server')) continue
    if (reuse && reuse.id === res.clientIdentifier) {
      // The same server, a different profile's token: the route that worked a moment ago still does, so skip testing every connection.
      out.push({ id: res.clientIdentifier, owned: !!res.owned, name: res.name, uri: reuse.uri, accessToken: res.accessToken, local: reuse.local, relay: reuse.relay })
      continue
    }
    const conns: PlexConnection[] = res.connections ?? []
    const chosen = (await pickConnection(conns, res.accessToken, res.clientIdentifier)) ?? conns.find((c) => !c.relay) ?? conns[0]
    if (chosen) out.push({ id: res.clientIdentifier, owned: !!res.owned, name: res.name, uri: chosen.uri, accessToken: res.accessToken, local: chosen.local, relay: chosen.relay })
  }
  return out
}

// ---------- Requests (cached; stale-while-revalidate keeps navigation instant) ----------
const cache = new Map<string, { at: number; data: unknown }>()
const inflight = new Map<string, Promise<unknown>>()
/** The big library reads that hold up a launch and barely change between two. (Nothing about what's in progress: that is always read fresh.) */
const SLOW = /[?&]includeGuids=1|[?&]unwatched=1&sort=addedAt|\/sections\/[^/]+\/(genre|collections)$/

async function get<T>(server: PlexServer, path: string, ttl = 60_000): Promise<T> {
  // (The token is part of the key: two profiles must never share cached answers, whatever the order they were asked in.)
  const key = `${server.uri}|${server.accessToken.slice(-8)}|${path}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < ttl) return hit.data as T
  if (inflight.has(key)) return inflight.get(key) as Promise<T>
  const fetchIt = async () => {
    let data: unknown
    if (server.uri === DEMO_URI) {
      await new Promise((r) => setTimeout(r, 120)) // feel real latency in demo
      data = mockGet(path)
    } else {
      let r: Response
      try { r = await fetch(`${server.uri}${path}`, { headers: baseHeaders(server.accessToken) }) } catch (e) { reportFail(); throw e }   // (couldn't reach the server at all)
      if (r.status >= 502 && r.status <= 504) reportFail(); else reportOk()
      if (!r.ok) throw new Error(`Plex ${r.status} on ${path}`)
      data = (await r.json()).MediaContainer
    }
    return data
  }
  const keep = server.uri !== DEMO_URI && SLOW.test(path)   // (saved on the device for the next launch: see diskCache.ts)
  const p = (keep ? remembered(key, fetchIt, (data) => cache.set(key, { at: Date.now(), data })) : fetchIt())
    .then((data) => { cache.set(key, { at: Date.now(), data }); return data })
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p as Promise<T>
}

export function invalidateCache() { cache.clear() }
/** After watching something: forget only what depends on watch progress (item details, Continue Watching, hubs); keep the big library lists. */
export function invalidateWatchState() {
  for (const k of [...cache.keys()]) if (/\/library\/metadata\/|\/library\/onDeck|\/hubs|\/status\/|type=4/.test(k)) cache.delete(k)
}

/** The newest episodes in a TV library, newest release first: the basis for "sort by new episodes" and "New Season Available". */
export async function getRecentEpisodes(server: PlexServer, sectionKey: string, size = 600): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/all?type=4&sort=originallyAvailableAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`, 120_000)
  return c.Metadata ?? []
}

/** The episodes this profile watched most recently (newest first), for working out where each show was left off. */
export async function getRecentlyViewedEpisodes(server: PlexServer, sectionKey: string, size = 80): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/all?type=4&sort=lastViewedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`, 20_000)
  return (c.Metadata ?? []).filter((m) => m.lastViewedAt)
}

/** Asks the server to scan a library for new, changed or removed files (what "Scan Library Files" does in Plex). Needs a server admin account. */
export async function scanSection(server: PlexServer, sectionKey: string): Promise<'started' | 'denied' | 'failed'> {
  if (server.uri === DEMO_URI) return 'started'
  try {
    const r = await fetch(`${server.uri}/library/sections/${encodeURIComponent(sectionKey)}/refresh`, { headers: baseHeaders(server.accessToken) })
    if (r.status === 401 || r.status === 403) return 'denied'
    return r.ok ? 'started' : 'failed'
  } catch { return 'failed' }
}

/** Is any library scan still running? (The server lists running work as "activities".) */
export async function isScanning(server: PlexServer): Promise<boolean> {
  if (server.uri === DEMO_URI) return false
  try {
    const r = await fetch(`${server.uri}/activities`, { headers: baseHeaders(server.accessToken) })
    if (!r.ok) return false
    const c = (await r.json()).MediaContainer as { Activity?: { type?: string }[] }
    return (c.Activity ?? []).some((a) => /library\.(update|refresh)/.test(a.type ?? ''))
  } catch { return false }
}

/** Best-effort: ask the server to drop an item from Continue Watching. (Hiding is also done locally, per profile.) */
export async function removeFromContinueWatching(server: PlexServer, ratingKey: string) {
  if (server.uri === DEMO_URI) return
  await fetch(`${server.uri}/actions/removeFromContinueWatching?ratingKey=${encodeURIComponent(ratingKey)}`, { method: 'PUT', headers: baseHeaders(server.accessToken) }).catch(() => {})
  invalidateCache()
}

const guidsPath = (sectionKey: string) => `/library/sections/${sectionKey}/all?includeGuids=1&X-Plex-Container-Start=0&X-Plex-Container-Size=10000`
/** Every item in a library with its external ids (tmdb://…), for matching against TMDB lists. */
export async function getSectionWithGuids(server: PlexServer, sectionKey: string): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, guidsPath(sectionKey), 300_000)
  return c.Metadata ?? []
}

/** The same list, only if it has been read in the last few minutes (nothing is fetched). */
export function peekSectionWithGuids(server: PlexServer, sectionKey: string): PlexMedia[] | undefined {
  const hit = cache.get(`${server.uri}|${server.accessToken.slice(-8)}|${guidsPath(sectionKey)}`)
  return hit && Date.now() - hit.at < 10 * 60_000 ? ((hit.data as { Metadata?: PlexMedia[] }).Metadata ?? []) : undefined
}
/** Where a worker reads the same list from. */
export const guidsRequest = (server: PlexServer, sectionKeys: string[]) => ({ urls: sectionKeys.map((k) => `${server.uri}${guidsPath(k)}`), headers: baseHeaders(server.accessToken) })

/** Look for a title (or an episode: `type=4`) in one library by its Plex guid, or by a plain query like `title=…`. */
export async function findInSection(server: PlexServer, sectionKey: string, query: string): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/all?${query}&X-Plex-Container-Start=0&X-Plex-Container-Size=50`, 120_000)
  return c.Metadata ?? []
}

// ---------- Library ----------
export async function getSections(server: PlexServer): Promise<PlexSection[]> {
  const c = await get<{ Directory?: PlexSection[] }>(server, '/library/sections')
  return (c.Directory ?? []).filter((d) => d.type === 'movie' || d.type === 'show')
}

export async function getHubs(server: PlexServer): Promise<PlexHub[]> {
  const c = await get<{ Hub?: PlexHub[] }>(server, '/hubs?count=24')
  return (c.Hub ?? []).filter((h) => h.Metadata?.length)
}

export async function getSectionHubs(server: PlexServer, key: string): Promise<PlexHub[]> {
  const c = await get<{ Hub?: PlexHub[] }>(server, `/hubs/sections/${key}?count=24`)
  return (c.Hub ?? []).filter((h) => h.Metadata?.length)
}

export interface PlexGenre { key: string; title: string }
export async function getGenres(server: PlexServer, sectionKey: string): Promise<PlexGenre[]> {
  const c = await get<{ Directory?: PlexGenre[] }>(server, `/library/sections/${sectionKey}/genre`)
  return c.Directory ?? []
}

/** The tags (your own labels) already in use in a library. */
export async function getLabels(server: PlexServer, sectionKey: string): Promise<string[]> {
  const c = await get<{ Directory?: { title?: string }[] }>(server, `/library/sections/${sectionKey}/label`).catch(() => ({ Directory: [] as { title?: string }[] }))
  return (c.Directory ?? []).map((d) => d.title ?? '').filter(Boolean)
}

export async function getGenreItems(server: PlexServer, sectionKey: string, genreKey: string, size = 30): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/all?genre=${encodeURIComponent(genreKey)}&sort=addedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`)
  return c.Metadata ?? []
}

export async function getGenreRandom(server: PlexServer, sectionKey: string, genreKey: string, size = 14): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/all?genre=${encodeURIComponent(genreKey)}&sort=random&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`, 0)
  return c.Metadata ?? []
}

export async function getRandomItems(server: PlexServer, sectionKey: string, size = 12): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/all?sort=random&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`, 0)
  return c.Metadata ?? []
}

export interface PlexCollectionRef { ratingKey: string; title: string; thumb?: string; sectionKey?: string }
export async function getPlaylists(server: PlexServer): Promise<PlexCollectionRef[]> {
  try {
    const c = await get<{ Metadata?: PlexCollectionRef[] }>(server, '/playlists?playlistType=video')
    return c.Metadata ?? []
  } catch { return [] }
}
export async function getPlaylistItems(server: PlexServer, id: string): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/playlists/${id}/items`)
  return c.Metadata ?? []
}
export async function getCollections(server: PlexServer, sectionKey: string): Promise<PlexCollectionRef[]> {
  try {
    const c = await get<{ Metadata?: PlexCollectionRef[] }>(server, `/library/sections/${sectionKey}/collections`)
    return (c.Metadata ?? []).map((m) => ({ ...m, sectionKey }))
  } catch { return [] }
}
export async function getCollectionItems(server: PlexServer, id: string, slim = false): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/collections/${id}/children${slim ? '?' + SLIM.slice(1) : ''}`)
  return c.Metadata ?? []
}

/** The episode before `ep` (rolls back into the previous season's last episode). */
export async function getPreviousEpisode(server: PlexServer, ep: PlexMedia): Promise<PlexMedia | null> {
  if (ep.type !== 'episode' || !ep.parentRatingKey) return null
  const siblings = await getChildren(server, ep.parentRatingKey)
  const i = siblings.findIndex((e) => e.ratingKey === ep.ratingKey)
  if (i > 0) return siblings[i - 1]
  if (!ep.grandparentRatingKey) return null
  const seasons = (await getChildren(server, ep.grandparentRatingKey)).filter((s) => s.index !== 0)
  const si = seasons.findIndex((s) => s.ratingKey === ep.parentRatingKey)
  const before = si > 0 ? seasons[si - 1] : undefined
  if (!before) return null
  const eps = await getChildren(server, before.ratingKey)
  return eps[eps.length - 1] ?? null
}

/** The episode that follows `ep` (rolls over into the next season). */
export async function getNextEpisode(server: PlexServer, ep: PlexMedia): Promise<PlexMedia | null> {
  if (ep.type !== 'episode' || !ep.parentRatingKey) return null
  const siblings = await getChildren(server, ep.parentRatingKey)
  const i = siblings.findIndex((e) => e.ratingKey === ep.ratingKey)
  if (i >= 0 && siblings[i + 1]) return siblings[i + 1]
  if (!ep.grandparentRatingKey) return null
  const seasons = (await getChildren(server, ep.grandparentRatingKey)).filter((s) => s.index !== 0)
  const si = seasons.findIndex((s) => s.ratingKey === ep.parentRatingKey)
  const next = seasons[si + 1]
  return next ? (await getChildren(server, next.ratingKey))[0] ?? null : null
}

export async function getOnDeck(server: PlexServer): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, '/library/onDeck')
  return c.Metadata ?? []
}

export async function getMetadata(server: PlexServer, ratingKey: string): Promise<PlexMedia> {
  const c = await get<{ Metadata: PlexMedia[] }>(server, `/library/metadata/${ratingKey}?includeOnDeck=1&includeMarkers=1`, 30_000)
  return c.Metadata[0]
}

/** The letters a library's titles are filed under (by sort title: "The Accountant" is under A), with how many titles each holds. A-Z, and # for the rest. */
export async function getFirstCharacters(server: PlexServer, sectionKey: string, year?: number, unwatched = false, genre?: string): Promise<{ l: string; n: number }[]> {
  const norm = (t: string) => { const c = t.trim().charAt(0).toUpperCase(); return c >= 'A' && c <= 'Z' ? c : '#' }
  const fold = (pairs: [string, number][]) => {
    const m = new Map<string, number>()
    for (const [k, n] of pairs) m.set(norm(k), (m.get(norm(k)) ?? 0) + n)
    return [...m].map(([l, n]) => ({ l, n })).sort((a, b) => (a.l === '#' ? -1 : b.l === '#' ? 1 : a.l.localeCompare(b.l)))
  }
  try {
    if (server.uri === DEMO_URI) {
      const all = await getAllSectionItems(server, sectionKey, 'titleAsc', year, 5000, unwatched, false, genre)
      return fold(all.map((m) => [(m as { titleSort?: string }).titleSort || m.title, 1]))
    }
    const c = await get<{ Directory?: { key: string; title?: string; size?: number }[] }>(server, `/library/sections/${sectionKey}/firstCharacter${year || unwatched || genre ? `?${[year ? `year=${year}` : '', unwatched ? 'unwatched=1' : '', genre ? `genre=${encodeURIComponent(genre)}` : ''].filter(Boolean).join('&')}` : ''}`, year || unwatched || genre ? 60_000 : 600_000)
    return fold((c.Directory ?? []).map((d) => [d.title || d.key, d.size ?? 0]))
  } catch { return [] }
}

/** Every episode of a show in one request (season and episode numbers included). */
export async function getAllLeaves(server: PlexServer, ratingKey: string): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/metadata/${ratingKey}/allLeaves`, 300_000)
  return c.Metadata ?? []
}
export async function getChildren(server: PlexServer, ratingKey: string): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/metadata/${ratingKey}/children`)
  return c.Metadata ?? []
}

/** Rests on a title for a moment? Its details are read ahead, so opening it shows them at once. (Only after a pause, never while scrolling past.) */
let prefetchTimer = 0
export function prefetchDetail(server: PlexServer, m: PlexMedia) {
  clearTimeout(prefetchTimer)
  if (server.uri === DEMO_URI) return
  const id = m.type === 'episode' ? m.grandparentRatingKey : m.type === 'movie' || m.type === 'show' ? m.ratingKey : undefined
  if (!id) return
  prefetchTimer = window.setTimeout(() => { getMetadata(server, id).catch(() => {}); if (m.type !== 'movie') getChildren(server, id).catch(() => {}) }, 350)
}

export async function getRelated(server: PlexServer, ratingKey: string): Promise<PlexMedia[]> {
  try {
    const c = await get<{ Hub?: PlexHub[] }>(server, `/hubs/metadata/${ratingKey}/related`)
    return (c.Hub ?? []).flatMap((h) => h.Metadata ?? []).slice(0, 20)
  } catch { return [] }
}

export const SORTS = {
  titleAsc: { label: 'A – Z', q: 'titleSort' },
  titleDesc: { label: 'Z – A', q: 'titleSort:desc' },
  added: { label: 'Recently added', q: 'addedAt:desc' },
  released: { label: 'Release date', q: 'originallyAvailableAt:desc' },
  /** TV libraries only: shows ordered by the release date of their newest episode (worked out in the app, see getRecentEpisodes). */
  newEpisodes: { label: 'New episodes', q: 'originallyAvailableAt:desc' },
} as const
export type SortKey = keyof typeof SORTS

/** For poster grids: leave out the parts of each title a poster never shows (file and stream details, cast, summary…), so a page is much smaller. Open a title and it loads in full. */
export const SLIM = '&excludeFields=summary,tagline&excludeElements=Media,Genre,Country,Role,Director,Writer,Producer,Label,Guid,Rating,Image,Similar,Chapter,Marker'

export async function getSectionItems(server: PlexServer, key: string, sort: SortKey | string, start = 0, size = 120, year?: number, unwatched = false, slim = false, genre?: string) {
  const sortQ = (SORTS as Record<string, { q: string }>)[sort]?.q ?? sort
  const q = `sort=${encodeURIComponent(sortQ)}&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${size}${year ? `&year=${year}` : ''}${unwatched ? '&unwatched=1' : ''}${genre ? `&genre=${encodeURIComponent(genre)}` : ''}${slim ? SLIM : ''}`
  const c = await get<{ Metadata?: PlexMedia[]; totalSize?: number }>(server, `/library/sections/${key}/all?${q}`)
  return { items: c.Metadata ?? [], total: c.totalSize ?? c.Metadata?.length ?? 0 }
}

/** The whole library (paged in chunks) — used when collections are grouped client-side. */
export async function getAllSectionItems(server: PlexServer, key: string, sort: SortKey | string, year?: number, cap = 5000, unwatched = false, slim = false, genre?: string): Promise<PlexMedia[]> {
  const out: PlexMedia[] = []
  for (let start = 0; start < cap; start += 500) {
    const r = await getSectionItems(server, key, sort, start, 500, year, unwatched, slim, genre)
    out.push(...r.items)
    if (out.length >= r.total || r.items.length === 0) break
  }
  return out
}

/** Episodes in a TV library whose title contains `term` (the server does the matching). */
export async function searchEpisodesByTitle(server: PlexServer, sectionKey: string, term: string, size = 400): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/all?type=4&title=${encodeURIComponent(term)}&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`, 600_000).catch(() => ({ Metadata: [] as PlexMedia[] }))
  return c.Metadata ?? []
}
/** Ids of the shows in a TV library with at least one watched episode (for this profile). */
export async function getWatchedShowKeys(server: PlexServer, sectionKey: string): Promise<Set<string>> {
  const out = new Set<string>()
  for (let start = 0; start < 5000; start += 500) {
    const c = await get<{ Metadata?: PlexMedia[]; totalSize?: number }>(server, `/library/sections/${sectionKey}/all?type=2&X-Plex-Container-Start=${start}&X-Plex-Container-Size=500${SLIM}`, 600_000).catch(() => ({ Metadata: [] as PlexMedia[], totalSize: 0 }))
    for (const m of c.Metadata ?? []) if ((m.viewedLeafCount ?? 0) > 0) out.add(m.ratingKey)
    if (start + 500 >= (c.totalSize ?? 0)) break
  }
  return out
}

/** What this profile has watched or is watching, newest first (movies with a play or progress, shows with any episode watched). */
export async function getWatchedItems(server: PlexServer, sectionKey: string, size = 160): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/all?sort=lastViewedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`, 300_000)
  return (c.Metadata ?? []).filter((m) => (m.type === 'movie' ? (m.viewCount ?? 0) > 0 || (m.viewOffset ?? 0) > 0 : (m.viewedLeafCount ?? 0) > 0))
}

/** Titles this profile hasn't started (up to `cap`, newest added first). */
export async function getUnwatchedItems(server: PlexServer, sectionKey: string, cap = 1500): Promise<PlexMedia[]> {
  const out: PlexMedia[] = []
  for (let start = 0; start < cap; start += 500) {
    const c = await get<{ Metadata?: PlexMedia[]; totalSize?: number }>(server, `/library/sections/${sectionKey}/all?unwatched=1&sort=addedAt:desc&X-Plex-Container-Start=${start}&X-Plex-Container-Size=500`, 300_000)
    out.push(...(c.Metadata ?? []))
    if (out.length >= (c.totalSize ?? 0) || !(c.Metadata ?? []).length) break
  }
  return out.filter((m) => m.type === 'movie' ? (m.viewOffset ?? 0) === 0 : (m.viewedLeafCount ?? 0) === 0)
}

/** Years that have content in a library (for the year filter). */
export async function getYears(server: PlexServer, sectionKey: string): Promise<number[]> {
  try {
    const c = await get<{ Directory?: { title: string }[] }>(server, `/library/sections/${sectionKey}/year`)
    return (c.Directory ?? []).map((d) => parseInt(d.title)).filter((n) => n > 1800).sort((a, b) => b - a)
  } catch { return [] }
}

/** Shows only: newest by latest episode added (what Plex's own "Recently Added" shows). */
export async function getRecentShows(server: PlexServer, sectionKey: string, size = 30): Promise<PlexMedia[]> {
  try {
    const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/sections/${sectionKey}/recentlyAdded?type=2&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`)
    return c.Metadata ?? []
  } catch { return [] }
}

export interface PersonHit { name: string; thumb?: string }
export async function search(server: PlexServer, query: string): Promise<{ titles: PlexMedia[]; people: PersonHit[] }> {
  const c = await get<{ Hub?: PlexHub[] }>(server, `/hubs/search?query=${encodeURIComponent(query)}&limit=24`, 15_000)
  const people = new Map<string, PersonHit>()   // (one person can be listed once per library)
  for (const h of c.Hub ?? []) if (h.type === 'actor') for (const d of h.Directory ?? []) { const name = d.tag ?? d.title; if (name && !people.get(name)?.thumb) people.set(name, { name, thumb: d.thumb }) }
  return { titles: (c.Hub ?? []).filter((h) => ['movie', 'show'].includes(h.type ?? '')).flatMap((h) => h.Metadata ?? []), people: [...people.values()].slice(0, 12) }
}

export async function setWatched(server: PlexServer, ratingKey: string, watched: boolean) {
  if (server.uri === DEMO_URI) return
  const p = new URLSearchParams({ key: ratingKey, identifier: 'com.plexapp.plugins.library' })
  await fetch(`${server.uri}/:/${watched ? 'scrobble' : 'unscrobble'}?${p}`, { headers: baseHeaders(server.accessToken) })
  invalidateCache()
}

// ---------- Display helpers ----------
export function imageUrl(server: PlexServer, path: string | undefined, w = 300, h = 450) {
  if (!path) return ''
  if (server.uri === DEMO_URI) return artUrl(path, w, h)
  const p = new URLSearchParams({ width: String(w), height: String(h), minSize: '1', upscale: '1', url: path, 'X-Plex-Token': server.accessToken })
  return `${server.uri}/photo/:/transcode?${p}`
}

/** Poster for display: episodes show their series poster, not the episode still. */
export function posterPath(m: PlexMedia): string | undefined {
  if (m.type === 'episode') return m.grandparentThumb ?? m.thumb
  if (m.type === 'season') return m.thumb ?? m.parentThumb
  return m.thumb
}

export function backdropPath(m: PlexMedia): string | undefined {
  return m.art ?? m.grandparentArt
}

export function logoPath(m: PlexMedia): string | undefined {
  return m.Image?.find((i) => i.type === 'clearLogo')?.url
}

export function progressOf(m: PlexMedia): number {
  if (m.viewOffset && m.duration) return Math.min(1, m.viewOffset / m.duration)
  return 0
}

export function isWatched(m: PlexMedia): boolean {
  if (m.type === 'show' || m.type === 'season') return !!m.leafCount && m.viewedLeafCount === m.leafCount
  return (m.viewCount ?? 0) > 0 && !m.viewOffset
}

/** An episode you haven't started: its still and description could spoil the story. */
export function isSpoilerRisk(m: PlexMedia): boolean {
  return m.type === 'episode' && !isWatched(m) && !m.viewOffset
}

export function formatRuntime(ms?: number): string {
  if (!ms) return ''
  const m = Math.round(ms / 60000)
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

export function formatLeft(m: PlexMedia): string {
  if (!m.duration || !m.viewOffset) return ''
  return `${formatRuntime(m.duration - m.viewOffset)} left`
}

export function episodeLabel(m: PlexMedia): string {
  return m.parentIndex != null && m.index != null ? `S${m.parentIndex} · E${m.index}` : ''
}

/** Resolve what "Play" should actually start for any item (show -> next up episode). */
export async function resolvePlayable(server: PlexServer, item: PlexMedia): Promise<PlexMedia | null> {
  if (item.type === 'clip') return item.Media?.[0]?.Part?.[0]?.key ? item : getMetadata(server, item.ratingKey)   // a trailer or extra
  if (item.type === 'movie' || item.type === 'episode') return getMetadata(server, item.ratingKey)
  if (item.type === 'show') {
    const full = await getMetadata(server, item.ratingKey)
    const next = full.OnDeck?.Metadata
    if (next) return getMetadata(server, next.ratingKey)
    const seasons = await getChildren(server, item.ratingKey)
    const first = seasons.find((s) => s.index !== 0) ?? seasons[0]
    if (!first) return null
    const eps = await getChildren(server, first.ratingKey)
    return eps[0] ? getMetadata(server, eps[0].ratingKey) : null
  }
  if (item.type === 'season') {
    const eps = await getChildren(server, item.ratingKey)
    return eps[0] ? getMetadata(server, eps[0].ratingKey) : null
  }
  return null
}

/** Trailers and extras for a movie or show: the ones saved with it on the server, and the online ones Plex adds. */
export async function getExtras(server: PlexServer, ratingKey: string): Promise<PlexMedia[]> {
  const c = await get<{ Metadata?: PlexMedia[] }>(server, `/library/metadata/${ratingKey}/extras`, 300_000)
  const rank = (m: PlexMedia) => (m.subtype === 'trailer' ? 0 : 1)
  return (c.Metadata ?? []).filter((m) => m.Media?.[0]?.Part?.[0]?.key).map((m) => ({ ...m, type: 'clip' })).sort((a, b) => rank(a) - rank(b))
}

// ---------- Playback ----------
/** Original file, untouched. This is true direct play — no server work. */
export const DEMO_VIDEO: string = import.meta.env.VITE_DEMO_VIDEO || 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4'
export function directPlayUrl(server: PlexServer, media: PlexMedia): string | null {
  if (server.uri === DEMO_URI) return DEMO_VIDEO // (the in-app player picks its own demo clip)
  const key = media.Media?.[0]?.Part?.[0]?.key
  if (key?.startsWith('http')) return key   // (an online extra is hosted elsewhere)
  return key ? `${server.uri}${key}?X-Plex-Token=${server.accessToken}` : null
}

/** The picture size that goes with a bitrate cap: 3000 kbps is 1080p, 1500 is 720p, 700 is 360p, 350 is 240p. */
export const resolutionFor = (kbps: number) => (kbps >= 2500 ? '1920x1080' : kbps >= 1200 ? '1280x720' : kbps >= 500 ? '640x360' : '426x240')

/** An HLS transcode (a lower quality picked on purpose, or a last resort). `maxKbps` caps the video bitrate (and picks a matching size). */
export function transcodeUrl(server: PlexServer, media: PlexMedia, offsetSec = 0, maxKbps?: number): string {
  const p = new URLSearchParams({
    path: `/library/metadata/${media.ratingKey}`, mediaIndex: String(media.versionIndex ?? 0), partIndex: '0', fastSeek: '1',
    protocol: 'hls', directPlay: '0', directStream: maxKbps ? '0' : '1', directStreamAudio: '1',
    offset: String(offsetSec), session: crypto.randomUUID(),
    'X-Plex-Client-Identifier': clientId(), 'X-Plex-Product': PRODUCT, 'X-Plex-Token': server.accessToken,
  })
  if (maxKbps) {
    p.set('maxVideoBitrate', String(maxKbps)); p.set('videoBitrate', String(maxKbps))
    p.set('videoResolution', resolutionFor(maxKbps))
  }
  return `${server.uri}/video/:/transcode/universal/start.m3u8?${p}`
}

/** The transcode session a stream URL belongs to (so the server's dashboard ties what is playing to that stream), if it is a transcode. */
export function sessionOf(url?: string): string | undefined {
  if (!url || !url.includes('/transcode/universal/')) return undefined
  try { return new URL(url).searchParams.get('session') ?? undefined } catch { return undefined }
}
/** Tells the server to stop a transcode we are done with (replaced by another quality, or the player closed), so it doesn't keep encoding and showing on its dashboard. */
export function stopTranscode(server: PlexServer, url?: string) {
  const session = sessionOf(url)
  if (!session || server.uri === DEMO_URI) return
  fetch(`${server.uri}/video/:/transcode/universal/stop?session=${encodeURIComponent(session)}`, { headers: baseHeaders(server.accessToken) }).catch(() => {})
}

export async function reportProgress(server: PlexServer, m: PlexMedia, state: 'playing' | 'paused' | 'stopped', timeMs: number): Promise<boolean> {
  if (server.uri === DEMO_URI) return false
  const p = new URLSearchParams({
    ratingKey: m.ratingKey, key: `/library/metadata/${m.ratingKey}`, state,
    time: String(Math.round(timeMs)), duration: String(m.duration ?? 0),
  })
  const r = await fetch(`${server.uri}/:/timeline?${p}`, { headers: baseHeaders(server.accessToken) }).catch(() => null)
  invalidateCache()
  return !!r?.ok
}

/**
 * Undoes what reporting a guide stream leaves behind: the title goes back to how it was (not started, part-way at the old position, or watched).
 * Each step is checked against what the server then says, and the next, firmer one is tried if the entry is still there.
 * `listed` is whether it was in Continue Watching beforehand: if not, it is taken off again (the saved position stays).
 */
export async function undoGuideProgress(server: PlexServer, ratingKey: string, wasOffset: number, wasCount: number, listed = true): Promise<boolean> {
  if (server.uri === DEMO_URI) return false
  const ok = await restoreProgress(server, ratingKey, wasOffset, wasCount)
  if (!listed) await takeOffContinue(server, ratingKey)
  return ok
}

/** Takes a title off Continue Watching, along with anything else from its show that the report put there (the next episode, say). */
async function takeOffContinue(server: PlexServer, ratingKey: string) {
  await removeFromContinueWatching(server, ratingKey)
  try {
    const show = (await getMetadataFresh(server, ratingKey)).grandparentRatingKey
    if (!show) return
    invalidateWatchState()
    const [hubs, deck] = await Promise.all([getHubs(server), getOnDeck(server)])
    const left = [...(hubs.find((h) => /continue/i.test(h.hubIdentifier))?.Metadata ?? []), ...deck].filter((x) => x.grandparentRatingKey === show)
    for (const key of new Set(left.map((x) => x.ratingKey))) await removeFromContinueWatching(server, key)
  } catch { /* the title itself is off; that's the main thing */ }
}

async function restoreProgress(server: PlexServer, ratingKey: string, wasOffset: number, wasCount: number): Promise<boolean> {
  const call = (path: string, p: Record<string, string>, method = 'GET') => fetch(`${server.uri}${path}?${new URLSearchParams(p)}`, { method, headers: baseHeaders(server.accessToken) }).then((r) => r.ok).catch(() => false)
  const base = { key: ratingKey, identifier: 'com.plexapp.plugins.library' }
  const left = async () => { invalidateCache(); invalidateWatchState(); try { return (await getMetadataFresh(server, ratingKey)).viewOffset ?? 0 } catch { return -1 } }
  const done = (o: number) => (wasOffset > 0 ? Math.abs(o - wasOffset) < 5000 : o === 0)
  await call('/:/progress', { ...base, time: String(Math.round(wasOffset)) })
  if (done(await left())) return true
  if (wasOffset <= 0 && wasCount === 0) {
    // Never watched before: marking it unwatched clears the position and the Continue Watching entry together.
    await call('/:/unscrobble', base)
    if (done(await left())) { await call('/actions/removeFromContinueWatching', { ratingKey }, 'PUT'); return true }
  } else if (wasOffset <= 0) {
    // Watched before: marking it watched again clears the position and keeps it watched.
    await call('/:/scrobble', base)
    if (done(await left())) return true
  }
  await call('/actions/removeFromContinueWatching', { ratingKey }, 'PUT')   // last resort: at least off the Continue Watching row
  console.warn('[tv guide] could not fully restore', ratingKey, await left())
  invalidateCache(); invalidateWatchState()
  return false
}

// ---------- Server dashboard (owner) ----------
export type StreamKind = 'direct' | 'stream' | 'transcode'
export interface PlexSession {
  id: string; ratingKey: string; type: string; title: string; subtitle: string; thumb?: string
  user: { name: string; thumb?: string }
  device: { name: string; product?: string; platform?: string; state: 'playing' | 'paused' | 'buffering' | string; local: boolean }
  bandwidth: number            // kbps
  location: string             // 'lan' | 'wan'
  kind: StreamKind
  detail: string               // e.g. "1080p · 8.2 Mbps"
  progress: number             // 0..1
  offsetMs: number; durationMs: number   // where it is now, and how long it is (so a screen can keep counting between refreshes)
}
export interface PlexHistoryEntry { key: string; ratingKey?: string; title: string; subtitle: string; type: string; viewedAt: number; user: string; userThumb?: string; thumb?: string }
export interface ServerInfo { version?: string; platform?: string; name?: string; cpu?: number; memory?: number }

export async function getSessions(server: PlexServer): Promise<PlexSession[]> {
  const c = await get<{ Metadata?: any[] }>(server, '/status/sessions', 0) // eslint-disable-line @typescript-eslint/no-explicit-any
  return (c.Metadata ?? []).map((m) => {
    const t = m.TranscodeSession
    const kind: StreamKind = t ? (t.videoDecision === 'transcode' ? 'transcode' : 'stream') : 'direct'
    const media = m.Media?.[0]
    const res = media?.videoResolution ? (/^\d+$/.test(media.videoResolution) ? `${media.videoResolution}p` : String(media.videoResolution).toUpperCase()) : ''
    const bw: number = m.Session?.bandwidth ?? media?.bitrate ?? 0
    const ep = m.type === 'episode'
    return {
      id: String(m.Session?.id ?? m.sessionKey ?? m.ratingKey), ratingKey: String(ep ? m.grandparentRatingKey ?? m.ratingKey : m.ratingKey), type: ep ? 'show' : m.type,
      title: ep ? m.grandparentTitle ?? m.title : m.title,
      subtitle: ep ? `S${m.parentIndex} · E${m.index} · ${m.title}` : [m.year, m.type === 'movie' ? 'Movie' : ''].filter(Boolean).join(' · '),
      thumb: ep ? m.grandparentThumb ?? m.thumb : m.thumb,
      user: { name: m.User?.title ?? 'Someone', thumb: m.User?.thumb },
      device: { name: m.Player?.title ?? 'Unknown device', product: m.Player?.product, platform: m.Player?.platform, state: m.Player?.state ?? 'playing', local: m.Player?.local ?? m.Session?.location === 'lan' },
      bandwidth: bw, location: m.Session?.location ?? 'lan', kind,
      detail: [res, bw ? `${(bw / 1000).toFixed(1)} Mbps` : ''].filter(Boolean).join(' · '),
      progress: m.duration ? Math.min(1, (m.viewOffset ?? 0) / m.duration) : 0,
      offsetMs: m.viewOffset ?? 0, durationMs: m.duration ?? 0,
    }
  })
}

export async function getHistory(server: PlexServer, size = 30): Promise<PlexHistoryEntry[]> {
  const [h, a] = await Promise.all([
    get<{ Metadata?: any[] }>(server, `/status/sessions/history/all?sort=viewedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=${size}`, 20_000), // eslint-disable-line @typescript-eslint/no-explicit-any
    get<{ Account?: { id: number; name: string; thumb?: string }[] }>(server, '/accounts', 300_000).catch(() => ({ Account: [] as { id: number; name: string; thumb?: string }[] })),
  ])
  const who = new Map((a.Account ?? []).map((x) => [x.id, x]))
  return (h.Metadata ?? []).map((m) => {
    const ep = m.type === 'episode'
    const acct = who.get(m.accountID)
    return { key: `${m.historyKey ?? m.ratingKey}-${m.viewedAt}`, ratingKey: m.ratingKey != null ? String(ep ? m.grandparentRatingKey ?? m.ratingKey : m.ratingKey) : undefined, title: ep ? m.grandparentTitle ?? m.title : m.title, subtitle: ep ? `S${m.parentIndex} · E${m.index} · ${m.title}` : String(m.year ?? ''), type: m.type, viewedAt: m.viewedAt, user: acct?.name || 'Someone', userThumb: acct?.thumb, thumb: ep ? m.grandparentThumb ?? m.thumb : m.thumb }
  })
}

/**
 * What other people on this server have watched lately (last `days` days) plus what's streaming right now, most-watched first: the title's key, how many
 * different people, how many plays. Only the server owner's account can read this; for anyone else it throws (and the row stays empty).
 */
export async function serverTrending(server: PlexServer, excludeUser = '', days = 7): Promise<{ key: string; users: number; plays: number }[]> {
  const me = excludeUser.trim().toLowerCase()
  const [history, live] = await Promise.all([getHistory(server, 400), getSessions(server).catch(() => [] as PlexSession[])])
  const since = Date.now() / 1000 - days * 86400
  const tally = new Map<string, { users: Set<string>; plays: number; last: number }>()
  const bump = (key: string | undefined, user: string, at: number) => {
    if (!key || (me && user.trim().toLowerCase() === me)) return
    const t = tally.get(key) ?? { users: new Set<string>(), plays: 0, last: 0 }
    t.users.add(user); t.plays++; t.last = Math.max(t.last, at); tally.set(key, t)
  }
  for (const h of history) if (h.viewedAt >= since && (h.type === 'movie' || h.type === 'episode' || h.type === 'show')) bump(h.ratingKey, h.user, h.viewedAt)
  for (const s of live) bump(s.ratingKey, s.user.name, Date.now() / 1000)
  return [...tally.entries()].map(([key, t]) => ({ key, users: t.users.size, plays: t.plays, last: t.last })).sort((a, b) => b.users - a.users || b.plays - a.plays || b.last - a.last).map(({ key, users, plays }) => ({ key, users, plays }))
}

export async function getServerInfo(server: PlexServer): Promise<ServerInfo> {
  const [id, res] = await Promise.all([
    get<{ version?: string; platform?: string; friendlyName?: string }>(server, '/', 60_000).catch(() => ({}) as { version?: string; platform?: string; friendlyName?: string }),
    get<{ StatisticsResources?: { hostCpuUtilization?: number; hostMemoryUtilization?: number }[] }>(server, '/statistics/resources?timespan=6', 0).catch(() => ({}) as { StatisticsResources?: { hostCpuUtilization?: number; hostMemoryUtilization?: number }[] }),
  ])
  const last = res.StatisticsResources?.[res.StatisticsResources.length - 1]
  return { version: id.version, platform: id.platform, name: id.friendlyName, cpu: last?.hostCpuUtilization, memory: last?.hostMemoryUtilization }
}

// ---------- Editing (server owner, desktop): details, tags and artwork, like Plex's own "Edit" ----------
/** A change sent to the server (editing details, choosing artwork). Only the owner's token is allowed; the demo server just says yes. */
export async function plexWrite(server: PlexServer, method: 'PUT' | 'POST', path: string, body?: BodyInit, contentType?: string): Promise<void> {
  if (server.uri === DEMO_URI) { await new Promise((r) => setTimeout(r, 250)); return }
  const headers = baseHeaders(server.accessToken)
  if (contentType) headers['Content-Type'] = contentType
  const r = await fetch(`${server.uri}${path}`, { method, headers, body })
  if (r.status === 401 || r.status === 403) throw new Error('This account isn’t allowed to edit this server.')
  if (!r.ok) throw new Error(`Plex answered ${r.status}`)
  invalidateCache()
}

/** A possible match for a movie or show (Plex's "Fix Match"). */
export interface MatchChoice { guid: string; name: string; year?: number; score?: number; thumb?: string; matched?: boolean }
/** What Plex's agent finds for this title and year (the library's own agent and language are used). */
export async function getMatches(server: PlexServer, m: PlexMedia, title: string, year?: string): Promise<MatchChoice[]> {
  if (server.uri === DEMO_URI) { await new Promise((r) => setTimeout(r, 400)); return [{ guid: 'demo://1', name: title || m.title, year: Number(year) || m.year, score: 100, thumb: undefined, matched: true }, { guid: 'demo://2', name: `${title || m.title} (Remake)`, year: (Number(year) || m.year || 2000) + 12, score: 74 }] }
  const secs = await get<{ Directory?: { key: string; agent?: string; language?: string }[] }>(server, '/library/sections', 5 * 60_000).catch(() => ({ Directory: [] as { key: string; agent?: string; language?: string }[] }))
  const sec = (secs.Directory ?? []).find((d) => String(d.key) === String(m.librarySectionID))
  const p = new URLSearchParams({ manual: '1', title })
  if (year) p.set('year', year)
  if (sec?.agent) p.set('agent', sec.agent)
  if (sec?.language) p.set('language', sec.language)
  const r = await fetch(`${server.uri}/library/metadata/${m.ratingKey}/matches?${p}`, { headers: baseHeaders(server.accessToken) })
  if (!r.ok) throw new Error(`Plex answered ${r.status}`)
  const c = (await r.json()).MediaContainer ?? {}
  return ((c.SearchResult ?? []) as MatchChoice[]).filter((x) => x.guid).map((x) => ({ guid: x.guid, name: x.name, year: x.year, score: x.score, thumb: x.thumb, matched: x.matched }))
}
/** Re-match a movie or show to the chosen result; Plex then refreshes its details and artwork in the background. */
export const applyMatch = (server: PlexServer, m: PlexMedia, c: MatchChoice) =>
  plexWrite(server, 'PUT', `/library/metadata/${m.ratingKey}/match?${new URLSearchParams({ guid: c.guid, name: c.name, ...(c.year ? { year: String(c.year) } : {}) })}`)

/** An item's details read fresh (an edit may have just changed them). */
export async function getMetadataFresh(server: PlexServer, ratingKey: string): Promise<PlexMedia> {
  const c = await get<{ Metadata: PlexMedia[] }>(server, `/library/metadata/${ratingKey}?includeOnDeck=1&includeMarkers=1`, 0)
  return c.Metadata[0]
}

export interface ImageChoice { key: string; thumb: string; selected: boolean; provider?: string }
/** The posters (or backgrounds) Plex has for an item: what it found online, and anything uploaded. */
export async function getImageChoices(server: PlexServer, ratingKey: string, kind: 'posters' | 'arts'): Promise<ImageChoice[]> {
  const c = await get<{ Metadata?: { key?: string; ratingKey?: string; thumb?: string; selected?: boolean; provider?: string }[] }>(server, `/library/metadata/${ratingKey}/${kind}`, 0)
  return (c.Metadata ?? []).map((m) => ({ key: m.ratingKey ?? m.key ?? '', thumb: m.thumb ?? '', selected: !!m.selected, provider: m.provider })).filter((m) => m.key)
}
