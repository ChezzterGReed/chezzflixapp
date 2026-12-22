import { useEffect, useMemo, useRef, useState } from 'react'
import { setFocus, getCurrentFocusKey } from '@noriginmedia/norigin-spatial-navigation'
import { Hero, HeroSkeleton } from '../components/Hero'
import { MinimalHome } from './MinimalHome'
import { mediaFits } from '../lib/ratings'
import { forgetPosters, rememberPosters } from '../lib/loadPosters'
import { useMinimal } from '../lib/layout'
import { Clock } from '../components/Clock'
import type { HolidayAction } from '../components/HolidayCards'
import { TrendingBanner } from '../components/TrendingBanner'
import { TabBanner, hasTabBanner } from '../components/TabBanner'
import { Row, RowSkeleton } from '../components/Row'
import { Layers, Settings as Cog, Tags, TrendingUp } from 'lucide-react'
import { Focusable } from '../components/Focusable'
import { setBooted, useBooted } from '../lib/boot'
import { animeEnabled, loadAnime, loadHero, loadRows, refreshContinue, type AnimeInfo, type HomeNotice, type HomeRow, type Tab } from '../lib/homeData'
import { loadRecs } from '../lib/recsData'
import type { PlexMedia, PlexSection, PlexServer } from '../lib/plex'
import { hidesWatched, useSeason, useSettings } from '../lib/settings'

interface Props { server: PlexServer; sections: PlexSection[]; /** The person's Plex token (for their Watchlist). */ token: string; /** Their profile name (so "trending with others" leaves out their own viewing). */ profileName: string; refreshKey: number; /** Bumped after something was watched: only Continue Watching needs re-reading. */ watchKey: number; /** Bumped when you come back to the app: Continue Watching is read again. */ returnKey: number; /** Show this tab (the Minimal layout opens Movies / TV Shows / Anime / Trending directly). */ tabOverride?: Tab; onType: (t: Tab) => void; onPlay: (m: PlexMedia, fromContinue?: boolean) => void; onOpen: (m: PlexMedia) => void; onBrowse: (kind: 'genres' | 'collections', tab: Tab) => void; onSeasonal: (id: string) => void; onOpenEpisode: (m: PlexMedia) => void; onOpenSettings: () => void; /** A holiday row's card was chosen (a show, Tune In, or Explore all). */ onHoliday: (a: HolidayAction) => void }

const TABS: { id: Tab; label: string }[] = [{ id: 'all', label: 'Home' }, { id: 'foryou', label: 'For You' }, { id: 'trending', label: 'Trending' }, { id: 'movie', label: 'Movies' }, { id: 'show', label: 'Shows' }, { id: 'anime', label: 'Anime' }]
const TAB_KEY = 'chezzflix_home_tab'

// What Home last showed, per profile / tab / settings. Coming back to Home shows this straight away; only Continue Watching is re-read (and
// everything, quietly in the background, once it's a few minutes old), so returning to Home never starts from a blank screen.
interface Cached { rows: HomeRow[]; notices: HomeNotice[]; rowsAnime?: AnimeInfo; anime?: AnimeInfo; hero?: PlexMedia[]; recRows: (HomeRow & { subtitle?: string })[]; heroSig: string; at: number; refreshKey: number; watchKey: number }
const homeCache = new Map<string, Cached>()
const FRESH_MS = 60 * 60_000   // Home rows read again after an hour away (Continue Watching is brought up to date on its own, every time)
/** Forget what Home last showed (switching profile or signing out: the next Home is read fresh, never the previous person's). */
export const clearHomeCache = () => { homeCache.clear(); forgetPosters(); try { localStorage.removeItem(SNAP_KEY) } catch { /* ignore */ } }

// The last fully loaded Home also survives closing the app: the next launch paints it at once (rows, banner) and brings it up to date behind it.
const SNAP_KEY = 'chezzflix_home_snap'
const SNAP_MAX_AGE_MS = 7 * 24 * 3600_000
const readSnap = (sig: string): Cached | undefined => {
  try {
    const v = JSON.parse(localStorage.getItem(SNAP_KEY) || 'null') as { sig: string; saved: number; c: Cached } | null
    return v && v.sig === sig && Date.now() - v.saved < SNAP_MAX_AGE_MS ? { ...v.c, at: 0, hero: undefined, heroSig: '' } : undefined   // at: 0 = old enough to be read again straight away; the banner is always picked anew
  } catch { return undefined }
}
const writeSnap = (sig: string, c: Cached) => {
  const cut = (rs: HomeRow[]) => rs.map((r) => ({ ...r, items: r.items.slice(0, 24) }))
  try { localStorage.setItem(SNAP_KEY, JSON.stringify({ sig, saved: Date.now(), c: { ...c, rows: cut(c.rows), recRows: cut(c.recRows) as Cached['recRows'] } })) } catch { /* full or private mode */ }
}

export function Home({ server, sections, token, profileName, refreshKey, watchKey, returnKey, tabOverride, onType, onPlay, onOpen, onBrowse, onSeasonal, onOpenEpisode, onOpenSettings, onHoliday }: Props) {
  const { settings } = useSettings()
  const season = useSeason()
  const minimal = useMinimal()
  const [tabState, setTab] = useState<Tab>(() => (sessionStorage.getItem(TAB_KEY) as Tab) || 'all')
  const tab: Tab = tabOverride ?? (minimal ? 'all' : tabState)
  const [rows, setRows] = useState<HomeRow[]>()
  const [hero, setHero] = useState<PlexMedia[]>()
  const [anime, setAnime] = useState<AnimeInfo>()
  const [error, setError] = useState<string>()
  const [rowsAnime, setRowsAnime] = useState<AnimeInfo>()
  const [notices, setNotices] = useState<HomeNotice[]>([])
  const [recRows, setRecRows] = useState<(HomeRow & { subtitle?: string })[]>([])
  const [recsReady, setRecsReady] = useState(false)
  const [fresh, setFresh] = useState(false)   // the rows on screen have been read this time round (not just restored from last launch)
  const [heroReady, setHeroReady] = useState(false)
  const booted = useBooted()
  const focusedOnce = useRef(false)
  const heroFor = useRef('')
  const [holidayTick, setHolidayTick] = useState(0)   // bumped when the holiday scan finishes, so the banner is made again with its holiday slides
  const rowsRef = useRef<HomeRow[] | undefined>(undefined)
  const meta = useRef({ at: 0, refreshKey, watchKey })   // when the rows on screen were fully loaded
  const skipRecs = useRef(false)
  const [fullTick, setFullTick] = useState(0)   // bumped when Continue Watching can't be patched in place and everything has to be read again
  const putRows = (r: HomeRow[] | undefined) => { rowsRef.current = r; setRows(r) }

  useEffect(() => { if (!tabOverride && !minimal) try { sessionStorage.setItem(TAB_KEY, tab) } catch { /* ignore */ } }, [tab])

  // Only this profile's visible libraries count towards the anime tab.
  const visible = sections.filter((s) => !settings.hiddenLibraries.includes(s.key))
  const showAnime = animeEnabled(anime)
  const activeTab: Tab = tab === 'anime' && anime && !showAnime ? 'all' : tab === 'foryou' && !settings.recs ? 'all' : tab === 'trending' && !settings.tmdbKey ? 'all' : tab

  // What identifies this view for the cache: who, which tab, and every setting that changes what the rows contain.
  const cacheSig = [server.uri, server.accessToken, activeTab, season, settings.hiddenLibraries.join(','), settings.tmdbKey, hidesWatched(settings, activeTab), JSON.stringify(settings.homeRows[activeTab] ?? null), settings.genres.join(','), settings.hero].join('|')

  // Rows
  useEffect(() => {
    let alive = true
    setError(undefined)
    const hit = homeCache.get(cacheSig) ?? readSnap(cacheSig)
    if (hit) {   // back at a place we've already been: show what was there at once
      rowsRef.current = hit.rows
      setRows(hit.rows); setNotices(hit.notices); setRowsAnime(hit.rowsAnime); setAnime(hit.anime); setRecRows(hit.recRows); setRecsReady(true); setHero(hit.hero)
      heroFor.current = hit.heroSig; meta.current = { at: hit.at, refreshKey: hit.refreshKey, watchKey: hit.watchKey }
      if (hit.hero) setHeroReady(true)
    }
    setFresh(!!homeCache.get(cacheSig))
    const needFull = !hit || Date.now() - hit.at > FRESH_MS || hit.refreshKey !== refreshKey
    skipRecs.current = !needFull && !!hit && hit.watchKey === watchKey   // (after watching something, the recommendations are worked out again from the new history)
    if (!needFull) { setFresh(true); return () => { alive = false } }   // fresh enough: the Continue Watching effect below brings that row up to date
    const animeP = loadAnime(server, visible, refreshKey)
    animeP.then((a) => alive && setAnime(a)).catch(() => {})
    ;(activeTab === 'all' || activeTab === 'trending' ? Promise.resolve(undefined) : animeP.catch(() => undefined))
      .then(async (a) => { const r = await loadRows(server, sections, activeTab, settings, a, season, token, profileName); if (alive) { if (hit && Date.now() - hit.at > FRESH_MS) heroFor.current = ''; meta.current = { at: Date.now(), refreshKey, watchKey }; setRowsAnime(a); setNotices(r.notices); putRows(r.rows); setFresh(true) } })
      .catch((e) => { if (!alive) return; if (hit) setFresh(true); else { setError(String(e)); setBooted(true) } })
    return () => { alive = false }
  }, [cacheSig, server, sections, refreshKey, season, fullTick]) // eslint-disable-line react-hooks/exhaustive-deps

  // The holiday episode scan finishes in the background (the first time): read the rows again so the new shows appear.
  useEffect(() => {
    const h = () => { homeCache.delete(cacheSig); setFullTick((n) => n + 1); setHolidayTick((n) => n + 1) }
    window.addEventListener('chezz-holiday', h)
    return () => window.removeEventListener('chezz-holiday', h)
  }, [cacheSig])

  // Continue Watching is the one row that changes as you watch: re-read just that when something was watched or its settings changed.
  const contSig = `${watchKey}|${returnKey}|${cacheSig}|${JSON.stringify(settings.dismissedContinue)}|${JSON.stringify(settings.pinned)}|${settings.continueDays}`
  const contSeen = useRef('')
  useEffect(() => {
    const base = rowsRef.current
    if (!base) { contSeen.current = contSig; return }
    if (contSeen.current === contSig && meta.current.watchKey === watchKey) return
    contSeen.current = contSig
    let alive = true
    refreshContinue(server, visible, activeTab, settings, rowsAnime ?? anime, base)
      .then((r) => { if (!alive) return; meta.current.watchKey = watchKey; if (r) putRows(r); else { homeCache.delete(cacheSig); setFullTick((n) => n + 1) } })
      .catch(() => {})
    return () => { alive = false }
  }, [contSig, rows]) // eslint-disable-line react-hooks/exhaustive-deps

  // Remember what's on screen (the time stamp is when it was fully loaded, not when it last changed).
  useEffect(() => {
    if (!rows) return
    const c: Cached = { rows, notices, rowsAnime, anime, hero, recRows, heroSig: heroFor.current, at: meta.current.at, refreshKey: meta.current.refreshKey, watchKey: meta.current.watchKey }
    homeCache.set(cacheSig, c)
    if (c.at > 0) { const t = setTimeout(() => { writeSnap(cacheSig, c); rememberPosters(server, c.rows) }, 1500); return () => clearTimeout(t) }
  }, [rows, notices, rowsAnime, anime, hero, recRows]) // eslint-disable-line react-hooks/exhaustive-deps

  // Personalized rows: built on this device from the profile's watch history (shown after Continue Watching).
  const wantsRecs = settings.recs && (activeTab === 'all' || activeTab === 'movie' || activeTab === 'show' || activeTab === 'foryou')
  useEffect(() => {
    if (!wantsRecs) { setRecRows([]); setRecsReady(true); return }
    if (skipRecs.current) { skipRecs.current = false; return }   // restored from the cache: those are still good
    let alive = true
    setRecsReady(false)
    loadRecs(server, visible, { tab: activeTab, anime, seedGenres: settings.genres, notInterested: settings.notInterested, bust: refreshKey, watchBust: watchKey, maxRows: 12 })
      .then((r) => { if (alive) { setRecRows(r.map((x) => ({ id: x.id, title: x.title, subtitle: x.subtitle, items: x.items }))); setRecsReady(true) } })
      .catch(() => { if (alive) { setRecRows([]); setRecsReady(true) } })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, sections, wantsRecs, activeTab, anime, settings.genres, settings.notInterested, settings.hiddenLibraries, refreshKey, watchKey])

  // Hero: picked once the rows (and recommendations) are in, and again when the tab or libraries change, after an hour away, and after watching something.
  const recItems = recRows.flatMap((r) => r.items)
  useEffect(() => {
    if (!rows || !fresh) return
    if (!settings.hero || activeTab === 'trending') { setHero([]); return }   // Trending has a banner instead of a hero
    if (wantsRecs && !recsReady) return
    const sig = `${activeTab}|${settings.hiddenLibraries.join(',')}|${refreshKey}|${watchKey}|${season}|${holidayTick}`
    if (heroFor.current === sig) return
    heroFor.current = sig
    loadHero(server, sections, activeTab, settings, rows, rowsAnime, recItems, true, season)
      .then((h) => { if (heroFor.current === sig) { setHero(h); setHeroReady(true) } })
      .catch(() => { if (heroFor.current === sig) { setHero([]); setHeroReady(true) } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, fresh, recsReady, settings.hero, holidayTick, season, watchKey])

  useEffect(() => {
    if (activeTab === 'trending' && rows && !focusedOnce.current) { focusedOnce.current = true; setTimeout(() => setFocus(minimal ? 'mtab-trending' : 'tab-trending'), 60) }
  }, [rows, activeTab])

  useEffect(() => {
    // (The banner can arrive after you've already started moving: it never pulls the cursor back to itself then.)
    if (hero?.length && !focusedOnce.current) { focusedOnce.current = true; setTimeout(() => { if (!/^(mcard-|mtitle-|mtab-|mprofile)/.test(getCurrentFocusKey() ?? '')) setFocus('hero-play') }, 60) }
  }, [hero])
  useEffect(() => {
    if (!settings.hero && rows && !focusedOnce.current) { focusedOnce.current = true; setTimeout(() => setFocus(`tab-${activeTab}`), 60) }
  }, [settings.hero, rows, activeTab])

  // The profile's age-rating limit: what is shown (rows, recommendations, banner) leaves out anything above it. (The data itself stays whole, so changing the limit takes effect at once.)
  const lim = settings.maxRating
  const heroV = useMemo(() => (lim === 'all' || !hero ? hero : hero.filter((m) => mediaFits(m, lim))), [hero, lim])
  const rowsV = useMemo(() => {
    if (lim === 'all' || !rows) return rows
    return rows.map((r) => { const items = r.items.filter((m) => mediaFits(m, lim)); return items.length === r.items.length ? r : { ...r, items } }).filter((r) => r.items.length || r.holiday)
  }, [rows, lim])
  const recRowsV = useMemo(() => {
    if (lim === 'all') return recRows
    return recRows.map((r) => { const items = r.items.filter((m) => mediaFits(m, lim)); return items.length === r.items.length ? r : { ...r, items } }).filter((r) => r.items.length)
  }, [recRows, lim])
  // For You: the genres your picks lean towards.
  const topGenres = useMemo(() => { const n = new Map<string, number>(); for (const m of heroV ?? []) for (const g of m.Genre ?? []) n.set(g.tag, (n.get(g.tag) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1]).map(([g]) => g) }, [heroV])
  const switchTab = (t: Tab) => { if (t === activeTab) return; setRows(undefined); setHero(undefined); heroFor.current = ''; setTab(t) }

  // Home shows the first couple of personalized rows under Continue Watching; the For You tab shows them all.
  const shownRecs = wantsRecs ? (recRowsV ?? []).slice(0, activeTab === 'foryou' ? 12 : 2) : []
  const ci = (rowsV ?? []).findIndex((r) => r.continue)
  let after = ci + 1   // the holiday and seasonal rows (and New Season) sit right under Continue Watching, ahead of the recommendations
  while ((rows ?? [])[after] && ((rows ?? [])[after].holiday || (rows ?? [])[after].seasonal || (rows ?? [])[after].newSeason)) after++
  // The first rows appear at once and the rest are added a few at a time right behind them, so a big Home never holds up the first screen.
  const [shown, setShown] = useState(5)
  useEffect(() => { setShown(5) }, [activeTab])
  const rowCount = (rows?.length ?? 0) + recRows.length
  useEffect(() => {
    if (shown >= rowCount) return
    if (!booted) { setShown(rowCount); return }
    const t = setTimeout(() => setShown((n) => n + 3), 140)
    return () => clearTimeout(t)
  }, [shown, rowCount, booted])

  // The loading screen lifts only when Home has finished arriving: rows read, recommendations and banner in, every row drawn, and the pictures
  // on the first screen loaded. So the first button press lands on a page that has stopped moving.
  const settled = !!rows && fresh && (!wantsRecs || recsReady) && (heroReady || !settings.hero || activeTab === 'trending') && shown >= rowCount
  useEffect(() => {
    if (booted || !settled) return
    const from = Date.now()
    let calm = 0
    const t = setInterval(() => {
      const waiting = [...document.querySelectorAll<HTMLImageElement>('main img')].some((img) => { if (img.complete) return false; const r = img.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth })
      calm = waiting ? 0 : calm + 1
      if (calm >= 3 || Date.now() - from > 5000) { clearInterval(t); setBooted(true) }
    }, 150)
    return () => clearInterval(t)
  }, [booted, settled])
  const merged: (HomeRow & { subtitle?: string; recs?: boolean })[] = rowsV ? [...rowsV.slice(0, after), ...shownRecs.map((r) => ({ ...r, recs: true })), ...rowsV.slice(after)] : []

  // Holiday slides: Play, and the second button (the season's movie list, or the shows with holiday episodes).
  const slidePlay = (m: PlexMedia) => { const h = m.holidaySlide; if (h?.kind === 'show' && h.showKey) onHoliday({ kind: 'play', id: h.holiday, show: h.showKey }); else onPlay(m) }
  const slideMore = (m: PlexMedia) => { const h = m.holidaySlide; if (!h) return onOpen(m); if (h.kind === 'show') onHoliday({ kind: 'all', id: h.holiday }); else if (h.listId) onSeasonal(h.listId); else onOpen(m) }

  if (error) return <div className="grid h-screen place-items-center px-8 text-center text-white/70">Couldn't load your library.<br />{error}</div>

  if (minimal && activeTab !== 'trending') return (
    <MinimalHome server={server} sections={visible} anime={rowsAnime ?? anime} tab={activeTab} hero={heroV} rows={rows ? merged : undefined} rotate={settings.heroRotate}
      onPlay={(m, c) => (m.holidaySlide ? slidePlay(m) : onPlay(m, c))} onOpen={(m) => (m.holidaySlide ? slideMore(m) : onOpen(m))} onType={onType} onSeasonal={onSeasonal} onHoliday={onHoliday} continueWide={settings.continueStyle === 'episode'} />
  )

  return (
    <div className={`relative pb-24 ${minimal && activeTab !== 'trending' ? 'pt-20' : ''}`}>
      {!minimal && <Clock className="pointer-events-none absolute right-[var(--gutter)] top-8 z-20 text-xl font-semibold text-white/85 drop-shadow" />}
      {!minimal && <div className="absolute left-[var(--gutter)] top-7 z-20 flex items-center gap-3">
        <div data-tabs className="flex gap-1 rounded-full bg-black/50 p-1">
          {TABS.filter((t) => (t.id !== 'anime' || showAnime) && (t.id !== 'foryou' || settings.recs) && (t.id !== 'trending' || !!settings.tmdbKey)).map((t) => (
            <Focusable key={t.id} focusKey={`tab-${t.id}`} onEnter={() => switchTab(t.id)} title={t.label} leftToRail={t.id === 'all'} onArrow={(d) => { if (d === 'down' && heroV?.length && activeTab !== 'trending') { setFocus('hero-play'); return false } }}>
              <div className={`rounded-full px-5 py-2 text-[0.92rem] font-semibold transition-colors group-hover/f:bg-white/15 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${activeTab === t.id ? 'bg-accent text-black' : 'text-white/75'}`}>{t.label}</div>
            </Focusable>
          ))}
        </div>
      </div>}

      {activeTab === 'trending'
        ? <TrendingBanner server={server} posters={(rows ?? []).filter((r) => r.id.startsWith('builtin:tmdb')).flatMap((r) => r.items)} count={(rows ?? []).filter((r) => r.id.startsWith('builtin:tmdb')).reduce((n, r) => n + r.items.length, 0)} loading={!rows} />
        : hasTabBanner(activeTab) ? <TabBanner tab={activeTab} server={server} visible={visible} anime={rowsAnime ?? anime} picks={heroV ?? []} rotate={settings.heroRotate} topGenres={topGenres} count={recRows.reduce((n, r) => n + r.items.length, 0)} profileName={profileName} tabKey={`tab-${activeTab}`} onPlay={onPlay} onInfo={onOpen} />
        : !settings.hero ? <div className="h-28" />
        : heroV?.length ? <Hero key={activeTab} tabKey={`tab-${activeTab}`} items={heroV} server={server} rotate={settings.heroRotate} onPlay={slidePlay} onInfo={slideMore} />
          : heroV ? <div className="h-28" /> : <HeroSkeleton />}
      <div className="relative z-10 pt-2">
        {!rows
          ? <><RowSkeleton landscape /><RowSkeleton /><RowSkeleton /></>
          : <>
              {merged.length === 0 && recsReady && <p className="px-[var(--gutter)] py-16 text-white/70">Nothing to show here yet. Try another tab, or turn rows back on in Settings → Home.</p>}
              {merged.slice(0, shown).map((r, ri) => <Row key={r.id} holiday={r.holiday} onHoliday={onHoliday} upKey={activeTab === 'trending' && ri === 0 ? (minimal ? 'mtab-trending' : 'tab-trending') : undefined} title={r.title} subtitle={r.subtitle} fromRecs={r.recs} fromContinue={r.continue} items={r.items} server={server} variant={r.continue && settings.continueStyle === 'episode' ? 'landscape' : 'poster'} themed={!!r.holiday || !!r.seasonal || (season === 'halloween' && r.title === 'Spooky Season')} onMore={r.seasonal ? () => onSeasonal(r.seasonal!.id) : undefined} moreLabel={r.seasonal ? `See all ${r.seasonal.total}` : undefined} onSelect={(m) => r.continue ? (settings.continueOpen === 'episode' && m.type === 'episode' ? onOpenEpisode(m) : onPlay(m, true)) : onOpen(m)} />)}
              {wantsRecs && !recsReady && (activeTab === 'foryou' || shownRecs.length === 0) && <RowSkeleton />}
              {activeTab === 'foryou' && recsReady && recRows.length === 0 && (
                <div className="mx-[var(--gutter)] mb-8 max-w-3xl rounded-2xl bg-white/6 p-6 ring-1 ring-white/10">
                  <div className="text-lg font-bold">Your recommendations are warming up</div>
                  <p className="mt-1.5 text-white/70">Watch a few movies or episodes and this page fills with picks based on what you enjoy: the genres, eras and people you keep coming back to. It all happens on this device.</p>
                </div>
              )}
            </>}

        {rows && activeTab === 'trending' && notices.map((n) => (
          <div key={n.kind} className="mx-[var(--gutter)] mb-8 flex max-w-3xl items-center gap-5 rounded-2xl bg-white/6 p-5 ring-1 ring-white/10">
            <div className="grid size-12 shrink-0 place-items-center rounded-xl bg-accent/20 text-accent"><TrendingUp size={24} /></div>
            <div className="min-w-0 flex-1 text-[0.95rem] leading-relaxed text-white/75">
              {n.kind === 'tmdb-key' && <>See what's trending this week, filtered to what's in your library. It uses TMDB (free) — add your key to turn it on.</>}
              {n.kind === 'tmdb-error' && <>Couldn't load trending: {n.message} Check your TMDB key in Settings.</>}
              {n.kind === 'tmdb-empty' && <>None of this week's trending titles are in your library right now.</>}
            </div>
            {n.kind !== 'tmdb-empty' && (
              <Focusable onEnter={onOpenSettings} title="Open settings">
                <div className="flex shrink-0 items-center gap-2 rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Cog size={16} />Open settings</div>
              </Focusable>
            )}
          </div>
        ))}

        {/* Explore: under the last row of content */}
        {rows && activeTab !== 'trending' && activeTab !== 'foryou' && (
          <div className="mt-4 flex flex-wrap gap-3 px-[var(--gutter)]">
            <Focusable focusKey="explore-genres" onEnter={() => onBrowse('genres', activeTab)} title="Explore genres" leftToRail>
              <div className="flex items-center gap-2.5 rounded-2xl bg-white/8 px-6 py-4 text-[1.02rem] font-bold transition-all group-hover/f:bg-white/16 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black group-data-[hl=true]/f:scale-105"><Tags size={20} className="text-accent group-data-[hl=true]/f:text-black" />Explore Genres</div>
            </Focusable>
            <Focusable focusKey="explore-collections" onEnter={() => onBrowse('collections', activeTab)} title="Explore collections">
              <div className="flex items-center gap-2.5 rounded-2xl bg-white/8 px-6 py-4 text-[1.02rem] font-bold transition-all group-hover/f:bg-white/16 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black group-data-[hl=true]/f:scale-105"><Layers size={20} className="text-accent group-data-[hl=true]/f:text-black" />Explore Collections</div>
            </Focusable>
          </div>
        )}
      </div>
    </div>
  )
}
