import { clearRemembered } from './lib/diskCache'
import { forgetPosters } from './lib/loadPosters'
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FocusContext, GetBoundingClientRectAdapter, doesFocusableExist, getCurrentFocusKey, init, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import {
  directPlayUrl, getCollectionItems, getCollections, getCurrentUser, getGenreItems, getGenres, getMetadata, getMetadataFresh, getProfiles, getSections, getServers, invalidateCache, invalidateWatchState,
  isScanning, isWatched, removeFromContinueWatching, resolvePlayable, scanSection, setWatched, switchProfile, switchProfileFull, type PlexCollectionRef, type PlexMedia, type PlexProfile, type PlexSection, type PlexServer,
} from './lib/plex'
import { loadAnime, tabOk } from './lib/homeData'
import { setBooted, useBooted } from './lib/boot'
import { useBack } from './lib/back'
import { warmAvatar } from './lib/avatars'
import { restoreHeld } from './lib/keepAlive'
import { forgetLibraryIndex, matchList, missingFromList, seasonalList } from './lib/seasonal'
import { forgetGuidIndex } from './lib/tmdb'
import { justMoved, moveCount, settleMs } from './lib/input'
import { ensureFocus, rescueSoon } from './lib/focusRescue'
import { exitApp, isAndroid, mpvCmd, setNativeVideoActive } from './lib/native'
import { getWatchlist } from './lib/watchlist'
import { MinimalAccountMenu } from './components/MinimalAccountMenu'
import { inTauri, startPlayback } from './lib/player'
import { brandName, SettingsProvider, useSettings } from './lib/settings'
import { Login } from './screens/Login'
import { unseal, type Sealed } from './lib/sealed'
import sealedKeys from './lib/sealed-keys.json'
import { useStreamCount } from './lib/streams'
import { ResumePrompt } from './components/ResumePrompt'
import { StillWatching } from './components/StillWatching'
import { clearStill, usePendingStill } from './lib/stillWatching'
import { Screensaver } from './components/Screensaver'
import { UpdatePrompt } from './components/UpdatePrompt'
import { GenreSetup, LibrarySetup, ProfilePicker } from './screens/Onboarding'
import { Home, clearHomeCache } from './screens/Home'
import { clearRecsCache } from './lib/recsData'
import { clearBoot, clearResume, loadBoot, loadResume, saveBoot } from './lib/resume'
import { resetNewSeason } from './lib/newSeason'
import { withActor } from './lib/similar'
import { recapNudgeFor, type RecapNudge as NudgeInfo } from './lib/recapNudge'
import { RecapNudge } from './components/RecapNudge'
import { Library } from './screens/Library'
import { clearQueue, inQueue, setQueue, startQueue } from './lib/shuffleQueue'
import { Search } from './screens/Search'
import { Watchlist } from './screens/Watchlist'
const LiveTV = lazy(() => import('./screens/LiveTV').then((m) => ({ default: m.LiveTV })))
const TVGuide = lazy(() => import('./screens/TVGuide').then((m) => ({ default: m.TVGuide })))
import { Dashboard } from './screens/Dashboard'
import { BrowseIndex } from './screens/BrowseIndex'
import { ListView } from './screens/ListView'
import { HolidayScreen } from './screens/HolidayScreen'
import { holidayEpisodesOf } from './lib/holidayEpisodes'
import type { HolidayAction } from './components/HolidayCards'
import { Detail } from './screens/Detail'
import { Sidebar, type View } from './components/Sidebar'
import { ExitConfirm } from './components/ExitConfirm'
import { MinimalProfile, TopBar, tabOf } from './components/TopBar'
import { Libraries } from './screens/Libraries'
import { restoreFocus, useMinimal } from './lib/layout'
import { reportOk, useServerDown } from './lib/serverStatus'
import { Loader2 } from 'lucide-react'
import { ProfileMenu } from './components/ProfileMenu'
const SettingsModal = lazy(() => import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })))
const Player = lazy(() => import('./components/Player').then((m) => ({ default: m.Player })))
import { ItemMenu } from './components/ItemMenu'
const EditInfo = lazy(() => import('./components/EditInfo').then((m) => ({ default: m.EditInfo })))
import { canEdit } from './lib/edit'
import { ItemMenuContext } from './lib/itemMenu'
import { LoadingScreen } from './components/LoadingScreen'
import { SeasonalAmbient } from './components/SeasonalAmbient'

// Measure true on-screen positions: by default the library ignores that a list (like the side menu's libraries) has scrolled, so the
// last item looked like it was BELOW the Dashboard button and "down" could never reach it.
init({
  debug: false, visualDebug: false,
  layoutAdapter: GetBoundingClientRectAdapter,
})
if (import.meta.env.DEV) (window as unknown as { __nav: unknown }).__nav = { getCurrentFocusKey }

const DEMO = new URLSearchParams(location.search).has('demo') || import.meta.env.VITE_DEMO === '1'   // VITE_DEMO=1 builds a demo-mode app (for testing without a Plex account)
const CHOSEN_KEY = 'plex_profile_chosen'
const store = DEMO ? sessionStorage : localStorage
const isChosen = () => store.getItem(CHOSEN_KEY) === '1'
const markChosen = () => store.setItem(CHOSEN_KEY, '1')
// `?demo&fresh` replays first-run (profile + library steps) in the demo.
if (DEMO && new URLSearchParams(location.search).has('fresh') && !sessionStorage.getItem('chezzflix_fresh_done')) {
  Object.keys(localStorage).filter((k) => k.startsWith('chezzflix_settings')).forEach((k) => localStorage.removeItem(k))
  sessionStorage.removeItem(CHOSEN_KEY); sessionStorage.setItem('chezzflix_fresh_done', '1')
}

interface Me { name: string; thumb?: string; key: string }

/** Progress shorter than this isn't worth asking about (an accidental start). */
const RESUME_MIN_MS = 15_000

function Main({ token, server, allSections, profiles, me, onSwitch, onSignOut }: {
  token: string; server: PlexServer; allSections: PlexSection[]; profiles: PlexProfile[]; me: Me
  onSwitch: (p: PlexProfile, pin?: string) => Promise<void>; onSignOut: () => void
}) {
  const { settings, update } = useSettings()
  const minimal = useMinimal()
  const [exitAsk, setExitAsk] = useState(false)
  const [hasWatch, setHasWatch] = useState(false)
  const [menu, setMenu] = useState<{ item: PlexMedia; fromContinue?: boolean; fromRecs?: boolean; onSelect?: () => void }>()
  const [view, setView] = useState<View>({ type: 'home' })
  const [epFocus, setEpFocus] = useState<{ show: string; season?: string; ep: string }>()   // open a show's page and land on this episode
  const [history, setHistory] = useState<View[]>([])
  const [details, setDetails] = useState<string[]>([])
  const [layer, setLayer] = useState<'profile' | 'account' | 'settings' | null>(null)
  // The settings, the player and the editor load as separate pieces: fetch them quietly while the loading screen is up, so opening one is instant (otherwise the whole screen blanks while it arrives).
  useEffect(() => { const t = setTimeout(() => { void import('./components/SettingsModal'); void import('./components/Player'); void import('./components/EditInfo'); if (settings.tvGuide) void import('./screens/TVGuide') }, 0); return () => clearTimeout(t) }, [])
  const [playing, setPlaying] = useState<PlexMedia>()
  const streams = useStreamCount(server, !!server.owned)
  const [refreshKey, setRefreshKey] = useState(0)
  const [scanTick, setScanTick] = useState(0)   // bumped when a library scan finishes: the places new titles can show up are read again, in place
  useEffect(() => { restoreHeld(server) }, [server.uri])
  useEffect(() => { const f = () => { invalidateWatchState(); setWatchKey((k) => k + 1) }; window.addEventListener('chezz-watchstate', f); return () => window.removeEventListener('chezz-watchstate', f) }, [])   // eslint-disable-line react-hooks/exhaustive-deps   // (anything a long holiday episode left reported when the app closed is put back)
  const [returnKey, setReturnKey] = useState(0)
  // (the Minimal layout only gives the Watchlist a tab when there's something on it)
  useEffect(() => { if (minimal) getWatchlist(token, view.type === 'watchlist').then((l) => setHasWatch(l.length > 0)).catch(() => {}) }, [minimal, token, returnKey, view.type]) // eslint-disable-line react-hooks/exhaustive-deps   // bumped when you come back to the app (or it sits open a while): only the Continue Watching row is read again
  useEffect(() => {
    const h = () => { getWatchlist(token).then((l) => setHasWatch(l.length > 0)).catch(() => {}) }
    window.addEventListener('chezz-watchlist', h)
    return () => window.removeEventListener('chezz-watchlist', h)
  }, [token])
  useEffect(() => {
    if (token === 'demo') return
    let away = 0, lastRead = Date.now()
    const bump = () => { lastRead = Date.now(); invalidateWatchState(); setReturnKey((k) => k + 1) }
    const onHide = () => { if (document.hidden) away = Date.now() }
    const onBack = () => { if (!document.hidden && (!away || Date.now() - away > 15_000) && Date.now() - lastRead > 15_000) { away = 0; bump() } }
    const tick = setInterval(() => { if (!document.hidden && Date.now() - lastRead > 5 * 60_000) bump() }, 60_000)
    document.addEventListener('visibilitychange', onHide); document.addEventListener('visibilitychange', onBack); window.addEventListener('focus', onBack)
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', onHide); document.removeEventListener('visibilitychange', onBack); window.removeEventListener('focus', onBack) }
  }, [token])
  const [watchKey, setWatchKey] = useState(0)   // bumped after playback: Continue Watching and open detail pages re-read, nothing else
  const [toast, setToast] = useState<string>()
  const toastTimer = useRef<number>(0)
  const { ref: mainRef, focusKey: mainKey } = useFocusable({ focusKey: 'MAIN', saveLastFocusedChild: true, autoRestoreFocus: false })

  const sections = useMemo(() => allSections.filter((s) => !settings.hiddenLibraries.includes(s.key)), [allSections, settings.hiddenLibraries])
  const say = (msg: string) => { setToast(msg); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(undefined), 3500) }

  // Switching the TV Guide off while you're in it returns Home.
  useEffect(() => { if (view.type === 'guide' && !settings.tvGuide) setView({ type: 'home' }) }, [settings.tvGuide, view])
  // Live TV exists only while a playlist is set up in Settings: remove it and the screen goes away with it.
  useEffect(() => { if (view.type === 'live' && !settings.liveUrl) setView({ type: 'home' }) }, [settings.liveUrl, view])
  // If the library you're viewing gets hidden, fall back to Home.
  useEffect(() => { if (view.type === 'library' && !allSections.some((s) => s.key === (view as { section: PlexSection }).section.key)) setView({ type: 'home' }) }, [allSections, view])

  // Rail navigation starts fresh; drilling in (browse -> genre -> title) keeps a back stack.
  const spots = useRef<string[]>([])   // where the cursor was on each screen we drilled in from, so Back puts it there again
  const beforeGuide = useRef<View | null>(null)    // the same for the TV Guide
  const beforeSearch = useRef<View | null>(null)   // the screen you were on before opening Search, so Back from Search returns there
  const navigate = (v: View) => { if (v.type === 'search' && view.type !== 'search') beforeSearch.current = view; if (v.type === 'guide' && view.type !== 'guide') beforeGuide.current = view.type === 'search' ? null : view; spots.current = []; setView(v); setHistory([]); setDetails([]); window.scrollTo({ top: 0 }) }
  const push = (v: View) => { spots.current.push(getCurrentFocusKey() ?? ''); setHistory((h) => [...h, view]); setView(v); setDetails([]); window.scrollTo({ top: 0 }) }
  // A holiday playlist: these episodes in order, so Next goes to the next holiday episode (not the show's next episode).
  const playList = (items: PlexMedia[], from: PlexMedia) => { setQueue(items, true); play(from) }   // (untracked: like the TV Guide, it doesn't change where you are in the show)
  const playHoliday = async (id: HolidayAction['id'], showKey: string) => {
    const eps = await holidayEpisodesOf(server, sections, id, showKey).catch(() => [] as PlexMedia[])
    if (!eps.length) return say('No holiday episodes found for that show.')
    playList(eps, eps.find((m) => !isWatched(m)) ?? eps[0])
  }
  const holiday = (a: HolidayAction) => {
    if (a.kind === 'play') { playHoliday(a.id, a.show); return }
    if (a.kind === 'tune') { if (!settings.tvGuide) say('Turn on the TV Guide in Settings to tune in.'); else navigate({ type: 'guide', tune: `seasonal:eps:${a.id}` }) }
    else push({ type: 'holiday', id: a.id, show: a.kind === 'show' ? a.show : undefined })
  }
  const back = () => { const k = spots.current.pop(); setView(history[history.length - 1]); setHistory((h) => h.slice(0, -1)); window.scrollTo({ top: 0 }); restoreFocus(k) }
  // Back: go back a screen; with nothing to go back to, a TV remote's Back goes Home, and from Home it opens/closes the side menu.
  const railKey = () => (view.type === 'library' ? `nav-lib-${view.section.key}` : view.type === 'search' ? 'nav-search' : view.type === 'watchlist' ? 'nav-watchlist' : view.type === 'guide' ? 'nav-guide' : view.type === 'live' ? 'nav-live' : view.type === 'dashboard' ? 'nav-dashboard' : 'nav-home')
  const toggleRail = () => { const k = getCurrentFocusKey() ?? ''; if (k.startsWith('nav-')) setFocus('MAIN'); else setFocus(doesFocusableExist(railKey()) ? railKey() : 'SIDEBAR') }
  useBack(() => {
    if (history.length > 0) return back()
    if (view.type === 'search' && !String(getCurrentFocusKey() ?? '').startsWith('nav-')) { navigate(beforeSearch.current ?? { type: 'home' }); return }   // Search: Back returns to whatever you were on before
    // The TV Guide: from the channels, up to the buttons along the top (however far down you are); from there, back to where you were.
    if (view.type === 'guide') { if (getCurrentFocusKey() === 'guide-grid') setFocus('guide-home'); else navigate(beforeGuide.current ?? { type: 'home' }); return }
    if (view.type === 'live') { navigate({ type: 'home' }); return }
    if (minimal) {
      // Nothing further back: first the cursor goes up to the tabs; from the tabs, Home; from Home's tabs, a question about closing the app.
      const k = getCurrentFocusKey() ?? ''
      const here = tabOf(view)
      if (!(k === 'TOPBAR' || k.startsWith('mtab-'))) { setFocus(here && doesFocusableExist(`mtab-${here}`) ? `mtab-${here}` : 'TOPBAR'); return }
      if (view.type !== 'home' || view.tab) { navigate({ type: 'home' }); setTimeout(() => setFocus('mtab-home'), 200); return }
      setExitAsk(true); return
    }
    if (!isAndroid) return
    // Nothing to go back to (TV remote): first the side menu; from the menu, Home; from Home's menu entry, a question about closing the app.
    const k = getCurrentFocusKey() ?? ''
    if (!k.startsWith('nav-')) { toggleRail(); return }
    if (view.type !== 'home' || view.tab) { navigate({ type: 'home' }); setTimeout(() => setFocus(doesFocusableExist('nav-home') ? 'nav-home' : 'SIDEBAR'), 200); return }
    setExitAsk(true)
  })
  // Left with nothing further left to select always opens the side menu.
  const railKeyRef = useRef(railKey()); railKeyRef.current = railKey()
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (minimal || e.key !== 'ArrowLeft' || e.repeat || justMoved() || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const before = getCurrentFocusKey(), m0 = moveCount()
      if (!before || before === 'SN:ROOT' || before.startsWith('nav-')) return
      setTimeout(() => {
        if (getCurrentFocusKey() !== before || moveCount() !== m0 || document.querySelector('[data-layer], [data-player]')) return   // it moved, or a popup / the player owns the keys
        const k = railKeyRef.current
        setFocus(doesFocusableExist(k) ? k : 'SIDEBAR')
      }, settleMs())
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [minimal])
  // The focused button can vanish when a screen changes or reloads; put focus back so the remote never goes dead.
  useEffect(() => { rescueSoon() }, [view])
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(e.key) && !ensureFocus()) { e.preventDefault(); e.stopPropagation() } }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [])

  // Content for a genre / collection list.
  const listLoader = useMemo(() => {
    if (view.type !== 'list') return undefined
    const src = view.source
    return async (): Promise<PlexMedia[]> => {
      if (src.kind === 'collection') return getCollectionItems(server, src.id, true)
      if (src.kind === 'seasonal') { const l = seasonalList(src.id); return l ? matchList(server, sections, l) : [] }
      if (src.kind === 'actor') return withActor(server, allSections, settings.hiddenLibraries, { name: src.name, id: src.id })   // everything with this person, from every library
      const anime = await loadAnime(server, sections, 0).catch(() => undefined)
      const secs = sections.filter((x) => (src.sectionKey ? x.key === src.sectionKey : src.tab === 'all' || src.tab === 'anime' || src.tab === 'trending' || x.type === src.tab))
      if (src.tab === 'anime') return (anime?.items ?? []).filter((m) => m.Genre?.some((g) => g.tag === src.genre))
      const lists = await Promise.all(secs.map(async (x) => {
        const g = (await getGenres(server, x.key)).find((y) => y.title === src.genre)
        return g ? getGenreItems(server, x.key, g.key, 300) : []
      }))
      return lists.flat().filter((m) => tabOk(src.tab, m, anime))
    }
  }, [view, server, sections, allSections, settings.hiddenLibraries])

  // A list the app built from a pre-made list of titles: anything on it that the server lacks can be offered as a request.
  const missingLoader = useMemo(() => {
    if (view.type !== 'list' || view.source.kind !== 'seasonal' || !settings.requests || !settings.tmdbKey || !settings.overseerrUrl) return undefined
    const l = seasonalList(view.source.id)
    return l ? () => missingFromList(server, allSections, l, settings.tmdbKey) : undefined
  }, [view, server, allSections, settings.requests, settings.tmdbKey, settings.overseerrUrl])

  const openActor = (a: { name: string; id?: string }) => push({ type: 'list', title: a.name, subtitle: 'On your server', source: { kind: 'actor', name: a.name, id: a.id } })
  const openCollection = async (title: string, sectionId?: string | number) => {
    const secs = sectionId != null ? sections.filter((x) => x.key === String(sectionId)) : sections
    const found: PlexCollectionRef | undefined = (await Promise.all((secs.length ? secs : sections).map((x) => getCollections(server, x.key)))).flat().find((c) => c.title === title)
    if (!found) return say(`Couldn't find the “${title.replace(/^_+/, '')}” collection.`)
    push({ type: 'list', title: found.title.replace(/^_+/, ''), subtitle: 'Collection', source: { kind: 'collection', id: found.ratingKey } })
  }

  // After a long break between episodes: offer a recap first (see lib/recapNudge.ts).
  const [nudge, setNudge] = useState<{ target: PlexMedia; info: NudgeInfo }>()
  // Something partly watched, started from anywhere except Continue Watching: ask whether to continue or start over.
  const [resumeAsk, setResumeAsk] = useState<PlexMedia>()
  const stillAsk = usePendingStill()   // "Are you still watching?": shown here, on the screen the player closed back to
  /** `how`: true = from Continue Watching (just resume, no question); 'beginning' = start over. */
  const play = async (m: PlexMedia, how?: boolean | 'beginning') => {
    const fromContinue = how === true || how === 'beginning'
    if (!inQueue(m)) clearQueue()   // playing something on its own ends any shuffle
    try {
      const resolved = m.versionIndex !== undefined ? m : await resolvePlayable(server, m)   // a version picked from the list is already complete
      if (!resolved) return say('No playable file found for ' + m.title)
      const target = how === 'beginning' ? { ...resolved, viewOffset: 0 } : resolved
      if (settings.resumePrompt && !fromContinue && !inQueue(m) && (target.type === 'movie' || target.type === 'episode') && (target.viewOffset ?? 0) >= RESUME_MIN_MS) { setResumeAsk(target); return }
      const info = inQueue(m) || how === 'beginning' ? null : await recapNudgeFor(server, target, settings).catch(() => null)   // (no "welcome back" recap in a shuffle: the order is random)
      if (info) { setNudge({ target, info }); return }
      await startNow(target)
    } catch (e) { say('Could not start playback: ' + (e as Error).message) }
  }
  // Shuffle: play these in a random order (Next / Previous in the player follow it).
  const shuffle = (items: PlexMedia[]) => { const first = startQueue(items); if (first) play(first); else say('Nothing to shuffle here.') }
  const startNow = async (target: PlexMedia) => {
    try {
      if (settings.player === 'mpv' && inTauri) {
        const url = directPlayUrl(server, target)
        if (!url) return say('No playable file found for ' + target.title)
        await startPlayback(server, target, url)
        return
      }
      setPlaying(target)
    } catch (e) { say('Could not start playback: ' + (e as Error).message) }
  }

  // Opened again after the app was closed while something was playing: put that back up, at the same spot (if it was within half an hour).
  const resumed = useRef(false)
  useEffect(() => {
    if (resumed.current || token === 'demo') return
    resumed.current = true
    const r = loadResume(me.key)
    if (!r) return
    getMetadata(server, r.ratingKey).then((full) => {
      const media = full.Media ?? []
      const m = r.versionIndex !== undefined && media[r.versionIndex] ? { ...full, Media: [media[r.versionIndex], ...media.filter((_, i) => i !== r.versionIndex)], versionIndex: r.versionIndex } : full
      setBooted(true)
      setPlaying({ ...m, viewOffset: r.offsetMs, resumePaused: r.paused })
    }).catch(() => clearResume())
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Something was changed on the server (details, tags, artwork): forget what we had and reload what's on screen.
  const [editing, setEditing] = useState<PlexMedia>()
  const edited = () => { invalidateCache(); setRefreshKey((k) => k + 1) }
  const closePlayer = (home?: boolean) => {
    // Played from a show's page (a season's episode list)? Coming back lands on the episode you got to, which may be further along than the one you started.
    const last = playing
    if (home !== true && last?.type === 'episode' && last.grandparentRatingKey && details[details.length - 1] === last.grandparentRatingKey) setEpFocus({ show: last.grandparentRatingKey, season: last.parentRatingKey, ep: last.ratingKey })
    clearResume(); setPlaying(undefined); invalidateWatchState(); resetNewSeason(); setWatchKey((k) => k + 1); if (home === true) navigate({ type: 'home' })
  }
  const playNext = async (m: PlexMedia) => { const full = await resolvePlayable(server, m); if (full) setPlaying({ ...full, viewOffset: 0 }) }   // (next / previous episode: always from the start, even if it was partly watched before)

  const open = (m: PlexMedia) => {
    const key = m.type === 'episode' ? m.grandparentRatingKey ?? m.ratingKey : m.type === 'season' ? m.parentRatingKey ?? m.ratingKey : m.ratingKey
    setDetails((d) => d[d.length - 1] === key ? d : [...d, key])
  }

  // ----- scan a library for new content (the Plex "Scan Library Files"), then refresh what's on screen -----
  const scanLibrary = async (s: PlexSection) => {
    say(`Scanning ${s.title}…`)
    const r = await scanSection(server, s.key)
    if (r === 'denied') return say('Your account can’t scan libraries. Ask the server owner.')
    if (r === 'failed') return say('Couldn’t start the scan. Is the server reachable?')
    // Wait for the server to finish (it lists running scans), then reload so new titles show up.
    const t0 = Date.now()
    await new Promise((res) => setTimeout(res, 1500))
    while (Date.now() - t0 < 5 * 60_000 && (await isScanning(server))) await new Promise((res) => setTimeout(res, 3000))
    // Forget every list that could be missing the new titles, then have Home, the open library and any open show read theirs again.
    invalidateCache(); clearRemembered(); clearRecsCache(); forgetGuidIndex(); forgetLibraryIndex(); resetNewSeason()
    setScanTick((k) => k + 1)
    say(`Finished scanning ${s.title}`)
  }

  // ----- per-title menu (right-click / long-press) -----
  const notInterested = (m: PlexMedia) => {
    update({ notInterested: { ...settings.notInterested, [m.ratingKey]: Math.floor(Date.now() / 1000) } })
    say("Got it. We'll show fewer titles like this.")
  }
  const toggleWatched = async (m: PlexMedia) => {
    const next = !isWatched(m)
    await setWatched(server, m.ratingKey, next)
    invalidateCache(); setRefreshKey((k) => k + 1)
    say(next ? 'Marked as watched' : 'Marked as unwatched')
  }
  const removeContinue = (m: PlexMedia) => {
    // Hidden on our side (per profile) until you watch more; also asks the server to drop it.
    const pinned = { ...settings.pinned }
    delete pinned[m.ratingKey]; if (m.grandparentRatingKey) delete pinned[m.grandparentRatingKey]   // removing a pinned title unpins it
    update({ pinned, dismissedContinue: { ...settings.dismissedContinue, [m.ratingKey]: Math.floor(Date.now() / 1000) } })
    removeFromContinueWatching(server, m.ratingKey)
    say('Removed from Continue Watching')
  }

  // Connected the long way round? Say so once, so slow playback isn't a mystery.
  useEffect(() => { if (server.relay) say('Connected through Plex’s relay, which can limit video quality. Allow direct connections on your server for the best playback.') }, [server.uri])  // eslint-disable-line react-hooks/exhaustive-deps

  // The server can't be reached: say so, keep knocking in the background, and reload the screens when it answers.
  const serverDown = useServerDown()
  useEffect(() => {
    if (!serverDown || token === 'demo') return
    const t = setInterval(async () => {
      try { const r = await fetch(`${server.uri}/identity`, { headers: { Accept: 'application/json' } }); if (r.ok) { reportOk(); invalidateCache(); setRefreshKey((k) => k + 1) } } catch { /* still down */ }
    }, 5000)
    return () => clearInterval(t)
  }, [serverDown, server.uri, token])

  void token
  return (
    <ItemMenuContext.Provider value={(item, opts) => setMenu({ item, fromContinue: opts?.fromContinue, fromRecs: opts?.fromRecs, onSelect: opts?.onSelect })}>
      <SeasonalAmbient />
      {serverDown && !playing && (
        <div className="pointer-events-none fixed inset-x-0 top-24 z-[70] flex justify-center">
          <div className="flex items-center gap-3 rounded-full bg-black/80 px-5 py-2.5 text-md font-semibold shadow-2xl ring-1 ring-white/15 backdrop-blur-xl"><Loader2 size={17} className="animate-spin text-accent" />Can’t reach your server. Trying again…</div>
        </div>
      )}
      <Screensaver server={server} sections={sections} enabled={settings.screensaver && !playing} minutes={settings.screensaverMins} />
      {minimal
        ? <>
            {view.type !== 'guide' && <TopBar view={view} tvGuide={settings.tvGuide} live={!!settings.liveUrl} trending={!!settings.tmdbKey} watchlist={hasWatch || view.type === 'watchlist'} onGo={navigate} onSettings={() => setLayer('settings')} />}
            {view.type !== 'guide' && <MinimalProfile name={me.name} thumb={me.thumb} onOpen={() => setLayer(server.owned ? 'account' : 'profile')} />}
          </>
        : <Sidebar tvGuide={settings.tvGuide} live={!!settings.liveUrl} sections={sections} everySection={allSections} view={view} onNavigate={navigate} profileName={me.name} profileThumb={me.thumb}
        brand={brandName(settings)} avatarLogo={settings.avatarLogo} onProfile={() => setLayer('profile')} showDashboard={!!server.owned} streams={streams} onScan={scanLibrary} />}
      <FocusContext.Provider value={mainKey}>
        <main ref={mainRef} key={view.type + (view.type === 'home' ? view.tab ?? '' : '') + (view.type === 'holiday' ? view.id + (view.show ?? '') : view.type === 'library' ? view.section.key : view.type === 'browse' ? view.kind + view.tab : view.type === 'list' ? view.title : '')} className={`fade-in min-h-screen ${minimal ? '' : 'md:pl-[var(--rail)]'}`}
          style={minimal ? (['search', 'browse', 'list', 'watchlist', 'dashboard', 'library', 'holiday', 'live'].includes(view.type) ? { paddingTop: 96 } : undefined) : view.type === 'home' ? { paddingLeft: 0, ['--gutter' as string]: 'calc(var(--rail) + 44px)' } : undefined}>
          {view.type === 'home' && <Home server={server} sections={allSections} token={token} profileName={me.name} refreshKey={refreshKey + scanTick} watchKey={watchKey} returnKey={returnKey} tabOverride={view.tab} onType={(t) => push({ type: 'home', tab: t })} onPlay={play} onOpen={open} onBrowse={(kind, tab) => push({ type: 'browse', kind, tab })} onOpenEpisode={(m) => { const show = m.grandparentRatingKey ?? m.ratingKey; setEpFocus({ show, season: m.parentRatingKey, ep: m.ratingKey }); setDetails((d) => (d[d.length - 1] === show ? d : [...d, show])) }} onSeasonal={(id) => { const l = seasonalList(id); if (l) push({ type: 'list', title: l.title, subtitle: l.subtitle, source: { kind: 'seasonal', id } }) }} onOpenSettings={() => setLayer('settings')} onHoliday={holiday} />}
          {view.type === 'browse' && <BrowseIndex server={server} sections={sections} tab={view.tab} kind={view.kind} section={view.section} onBack={back}
            onGenre={(genre) => push({ type: 'list', title: genre, subtitle: view.section ? view.section.title : view.tab === 'all' ? undefined : ({ movie: 'Movies', show: 'TV Shows', anime: 'Anime' } as Record<string, string>)[view.tab], source: { kind: 'genre', tab: view.tab, genre, sectionKey: view.section?.key } })}
            onCollection={(c) => push({ type: 'list', title: c.title.replace(/^_+/, ''), subtitle: 'Collection', source: { kind: 'collection', id: c.ratingKey } })} />}
          {view.type === 'holiday' && <HolidayScreen server={server} sections={sections} id={view.id} show={view.show} onBack={back} onPlay={play} onPlayList={playList} onShuffle={(items) => { const first = startQueue(items, true); if (first) play(first) }} onShow={(k) => push({ type: 'holiday', id: view.id, show: k })} onTune={() => holiday({ kind: 'tune', id: view.id })} />}
          {view.type === 'list' && listLoader && <ListView server={server} token={token} title={view.title} subtitle={view.subtitle} load={listLoader} missing={missingLoader} onOpen={open} onBack={back} />}
          {view.type === 'library' && <Library scanned={scanTick} server={server} token={token} section={view.section} onOpen={open} onShuffle={shuffle}
            onBrowse={(kind) => push({ type: 'browse', kind, tab: view.section.type === 'movie' ? 'movie' : 'show', section: view.section })}
            onCollection={(c) => push({ type: 'list', title: c.title.replace(/^_+/, ''), subtitle: 'Collection', source: { kind: 'collection', id: c.ratingKey } })} />}
          {view.type === 'libraries' && <Libraries server={server} token={token} all={allSections} onOpen={open} onShuffle={shuffle} onScan={scanLibrary}
            onBrowse={(sec, kind) => push({ type: 'browse', kind, tab: sec.type === 'movie' ? 'movie' : 'show', section: sec })}
            onCollection={(c) => push({ type: 'list', title: c.title.replace(/^_+/, ''), subtitle: 'Collection', source: { kind: 'collection', id: c.ratingKey } })} />}
          {view.type === 'dashboard' && server.owned && <Suspense fallback={null}><Dashboard server={server} onOpen={open} /></Suspense>}
          {view.type === 'live' && settings.liveUrl && <Suspense fallback={null}><LiveTV onHome={() => navigate({ type: 'home' })} /></Suspense>}
          {view.type === 'guide' && settings.tvGuide && <Suspense fallback={null}><TVGuide server={server} sections={sections} scope={me.key} tune={view.tune} onLeave={() => navigate({ type: 'home' })} onWatch={async (m, ms) => { const full = m.versionIndex !== undefined ? m : await resolvePlayable(server, m); if (full) await startNow({ ...full, viewOffset: ms }) }} onOpenInfo={async (slot) => { if (slot.show) { setEpFocus({ show: slot.show, ep: slot.key }); setDetails((d) => (d[d.length - 1] === slot.show ? d : [...d, slot.show!])) } else { try { const m = await getMetadata(server, slot.key); if (m.type === 'episode') { const show = m.grandparentRatingKey ?? m.ratingKey; setEpFocus({ show, season: m.parentRatingKey, ep: m.ratingKey }); setDetails((d) => (d[d.length - 1] === show ? d : [...d, show])) } else open(m) } catch { setDetails((d) => (d[d.length - 1] === slot.key ? d : [...d, slot.key])) } } }} /></Suspense>}
          {view.type === 'watchlist' && <Watchlist server={server} token={token} sections={allSections} onOpen={open} />}
          {view.type === 'search' && <Search server={server} token={token} sections={allSections} profileKey={me.key} onOpen={open} onActor={openActor}
            onCollection={(c) => push({ type: 'list', title: c.title, subtitle: 'Collection', source: { kind: 'collection', id: c.ratingKey } })}
            onGenre={(genre) => push({ type: 'list', title: genre, source: { kind: 'genre', tab: 'all', genre } })} />}
        </main>
      </FocusContext.Provider>

      {details.length > 0 && <Detail key={`${details[details.length - 1]}.${refreshKey}`} watchKey={watchKey + scanTick} ratingKey={details[details.length - 1]} server={server} token={token}
        focusEpisode={epFocus && epFocus.show === details[details.length - 1] ? epFocus : undefined}
        onClose={() => { setDetails((d) => d.slice(0, -1)); setEpFocus(undefined) }} onPlay={play} onShuffle={shuffle} onEdited={edited} onOpen={open} onCollection={openCollection} onActor={openActor} />}
      {layer === 'account' && <MinimalAccountMenu streams={streams} onClose={() => setLayer(null)} onDashboard={() => { setLayer(null); navigate({ type: 'dashboard' }) }} onProfiles={() => setLayer('profile')} />}
      {layer === 'profile' && <ProfileMenu right={minimal} profiles={profiles} currentName={me.name} onClose={() => setLayer(null)} onSwitch={onSwitch}
        onSettings={() => setLayer('settings')} onSignOut={onSignOut} />}
      {layer === 'settings' && <Suspense fallback={null}><SettingsModal server={server} token={token} sections={allSections} profileName={me.name} profileThumb={me.thumb} onClose={() => setLayer(null)} /></Suspense>}
      {menu && <ItemMenu item={menu.item} server={server} token={token} say={say} fromContinue={menu.fromContinue} fromRecs={menu.fromRecs} onNotInterested={() => notInterested(menu.item)} onSelect={menu.onSelect} onClose={() => setMenu(undefined)}
        onPlay={() => play(menu.item, !!menu.fromContinue)} onInfo={() => open(menu.item)} onToggleWatched={() => toggleWatched(menu.item)} onRemoveContinue={() => removeContinue(menu.item)}
        onEdit={canEdit(server) && ['movie', 'show', 'episode'].includes(menu.item.type) ? () => setEditing(menu.item) : undefined} />}
      {editing && <Suspense fallback={null}><EditInfo server={server} item={editing} onClose={() => setEditing(undefined)} onSaved={edited} /></Suspense>}
      {stillAsk && !playing && (
        <StillWatching server={server} ask={stillAsk} onClose={clearStill}
          onResume={async () => {
            const t = stillAsk; clearStill()
            if (t.channelId) { navigate({ type: 'guide', tune: t.channelId }); return }   // a guide channel: tune back in
            // After a long wait the TV may have dropped the old video surface: start from a clean native player (the same state a first play finds).
            setNativeVideoActive(false); await mpvCmd('stop').catch(() => {}); await new Promise((r) => setTimeout(r, 250))
            let fresh = t.item; try { fresh = await getMetadataFresh(server, t.item.ratingKey) } catch { /* use what we have */ }   // (the stop was just reported: ask for the new position)
            void play(fresh, true)   // the same as pressing Resume on the title itself
          }} />
      )}
      {resumeAsk && <ResumePrompt server={server} item={resumeAsk} onClose={() => setResumeAsk(undefined)}
        onContinue={() => { const t = resumeAsk; setResumeAsk(undefined); void startNow(t) }}
        onRestart={() => { const t = { ...resumeAsk, viewOffset: 0 }; setResumeAsk(undefined); void startNow(t) }} />}
      {nudge && <RecapNudge server={server} target={nudge.target} prev={nudge.info.prev} days={nudge.info.days}
        onSkip={() => update({ recapNudgeSkipped: { ...settings.recapNudgeSkipped, [nudge.target.grandparentRatingKey!]: nudge.info.prev.lastViewedAt! } })}
        onNever={() => update({ recapNudgeOff: { ...settings.recapNudgeOff, [nudge.target.grandparentRatingKey!]: true } })}
        onPlay={() => { void startNow(nudge.target) }} onDone={() => setNudge(undefined)} />}
      {playing && <Suspense fallback={null}><Player key={`${playing.ratingKey}:${playing.versionIndex ?? 0}`} server={server} media={playing} onClose={closePlayer} onPlayNext={playNext} onSwitch={setPlaying} /></Suspense>}

      {exitAsk && <ExitConfirm onStay={() => setExitAsk(false)} onExit={() => { setExitAsk(false); void exitApp() }} />}
      {toast && <div className="pop fixed bottom-8 left-1/2 z-[80] -translate-x-1/2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-black shadow-2xl">{toast}</div>}
    </ItemMenuContext.Provider>
  )
}

/** First run for a profile: choose libraries, then favourite genres, then the app. */
function Gate(props: Parameters<typeof Main>[0]) {
  const { settings, update } = useSettings()
  const [step, setStep] = useState<'libraries' | 'genres'>(props.allSections.length > 1 ? 'libraries' : 'genres')
  const need = !settings.setupDone
  useEffect(() => { if (need) setBooted(true) }, [need]) // let the setup screens show instead of the loading screen
  if (need && step === 'libraries') return <LibrarySetup sections={props.allSections} hidden={settings.hiddenLibraries} name={props.me.name} thumb={props.me.thumb}
    onDone={(hiddenKeys) => { update({ hiddenLibraries: hiddenKeys }); setStep('genres') }} />
  if (need) return <GenreSetup server={props.server} sections={props.allSections.filter((s) => !settings.hiddenLibraries.includes(s.key))} name={props.me.name} thumb={props.me.thumb}
    onDone={(genres) => { update({ genres, setupDone: true }); setBooted(false) }} />
  return <Main {...props} />
}

function Session({ token, onToken, onSignOut }: { token: string; onToken: (t: string) => void; onSignOut: () => void }) {
  // Reopened soon after it was last used (a TV may have dropped the app from memory): open straight away on the last connection, and check it quietly.
  const [snap] = useState(() => (token === 'demo' ? undefined : loadBoot(token)))
  const warm = useRef(!!snap)
  const [server, setServer] = useState<PlexServer | undefined>(snap?.server)
  const [sections, setSections] = useState<PlexSection[]>(snap?.sections ?? [])
  const [profiles, setProfiles] = useState<PlexProfile[]>(snap?.profiles ?? [])
  const [me, setMe] = useState<Me | undefined>(snap?.me)
  const [error, setError] = useState<string>()
  const [needsPick, setNeedsPick] = useState(false)
  const [shared, setShared] = useState<{ tmdbKey?: string; overseerrUrl?: string }>({})
  const demoPick = useRef<PlexProfile | undefined>(undefined)
  // Switching profile on the same server: what is already known (the route to the server, the list of profiles, who the new profile is), so it isn't looked up again.
  const hint = useRef<{ server: PlexServer; profiles: PlexProfile[]; user?: { title: string; thumb?: string; uuid?: string } } | undefined>(undefined)

  // A TMDB key sealed for this particular server unlocks only when you're connected to it.
  const serverId = server?.id
  useEffect(() => {
    let alive = true
    const sealed = sealedKeys as { tmdb?: Sealed; overseerr?: Sealed }
    // `?demo&requests` previews the request flow with a fake service.
    if (serverId === 'demo-server' && location.search.includes('requests')) { setShared({ tmdbKey: 'demo', overseerrUrl: 'https://requests.demo' }); return }
    Promise.all([unseal(sealed.tmdb, serverId, 'tmdb'), unseal(sealed.overseerr, serverId, 'overseerr')])
      .then(([tmdbKey, overseerrUrl]) => alive && setShared({ tmdbKey: tmdbKey ?? undefined, overseerrUrl: overseerrUrl ?? undefined }))
    return () => { alive = false }
  }, [serverId])

  const connect = useCallback(async (): Promise<void> => {
    const quiet = warm.current; warm.current = false   // the first connect after a quick reopen runs behind the screen that's already up
    // A new connection (switching profile, or a token that changed): forget everything read with the previous one.
    if (!quiet) { invalidateCache(); clearHomeCache(); clearRecsCache(); setError(undefined); setServer(undefined); setBooted(false) }
    try {
      // First sign-in on this device with more than one profile: ask who's watching before anything else.
      const known = hint.current; hint.current = undefined
      // (The server and the account are looked up alongside the profile list rather than after it; it only costs a wasted call when the profile picker comes first.)
      const serversP = getServers(token, known?.server)
      const userP = token === 'demo' && demoPick.current ? Promise.resolve({ title: demoPick.current.title, thumb: demoPick.current.thumb, uuid: demoPick.current.uuid }) : known?.user ? Promise.resolve(known.user) : getCurrentUser(token)
      serversP.catch(() => {}); userP.catch(() => {})
      const ps = known ? known.profiles : await getProfiles(token)
      if (ps.length > 1 && !isChosen()) { setProfiles(ps); setNeedsPick(true); setBooted(true); return }
      setNeedsPick(false)
      const [servers, user] = await Promise.all([serversP, userP])
      if (!servers[0]) return setError('No Plex servers found on this account.')
      const secs = await getSections(servers[0])
      const next = servers[0], who = { name: user.title, thumb: user.thumb, key: user.uuid ?? user.title }
      // Only swap things that actually changed, so a quiet check never reloads a screen that's fine.
      setServer((cur) => (cur && cur.uri === next.uri && cur.accessToken === next.accessToken ? cur : next))
      setSections((cur) => (cur.length === secs.length && cur.every((x, i) => x.key === secs[i].key && x.title === secs[i].title) ? cur : secs))
      setProfiles(ps)
      setMe((cur) => (cur && cur.key === who.key && cur.name === who.name && cur.thumb === who.thumb ? cur : who))
      if (token !== 'demo') saveBoot({ token, server: next, sections: secs, profiles: ps, me: who, at: Date.now() })
    } catch (e) {
      if (quiet) { clearBoot(); await connect(); return }   // the quick start didn't hold up (offline? token expired?): do it the normal way, with the proper error screen
      setError(String(e)); setBooted(true)
    }
  }, [token])
  useEffect(() => { connect() }, [connect])
  // Everyone's profile picture is fetched as soon as it is known who there is, so the profile list never has to wait for them.
  useEffect(() => { for (const p of profiles) warmAvatar(p.thumb); warmAvatar(me?.thumb) }, [profiles, me?.thumb])

  // Moved to a different network (home -> away)? Re-pick the best route to the server: local, then direct remote, then relay.
  useEffect(() => {
    if (!server || token === 'demo') return
    let busy = false, last = Date.now()
    const recheck = async (force: boolean) => {
      if (busy || (!force && Date.now() - last < 60_000)) return
      busy = true; last = Date.now()
      try { const s = (await getServers(token))[0]; if (s && s.uri !== server.uri) { invalidateCache(); setServer(s) } } catch { /* offline: keep what we have */ } finally { busy = false }
    }
    const onOnline = () => recheck(true), onFocus = () => recheck(false)
    window.addEventListener('online', onOnline); window.addEventListener('focus', onFocus)
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('focus', onFocus) }
  }, [server, token])

  const pick = async (p: PlexProfile, pin?: string) => {
    const t = token === 'demo' ? 'demo' : await switchProfile(token, p.uuid, pin) // a wrong PIN throws here, before anything is remembered
    markChosen(); demoPick.current = p
    setNeedsPick(false)
    if (t !== token) onToken(t); else connect()
  }

  const switchTo = async (p: PlexProfile, pin?: string) => {
    const sw = token === 'demo' ? undefined : await switchProfileFull(token, p.uuid, pin)
    const t = sw ? sw.authToken : 'demo'
    if (sw && server) hint.current = { server, profiles, user: sw.title ? { title: sw.title, thumb: sw.thumb, uuid: sw.uuid } : undefined }
    // The new profile gets a completely fresh start: the loading screen, then its own Continue Watching, hero and recommendations. (connect() clears everything read for the last profile.)
    demoPick.current = p; clearResume(); forgetPosters()
    if (t !== token) onToken(t); else connect()
  }

  if (error) return (
    <div className="grid h-screen place-items-center px-8 text-center">
      <div><p className="mb-6 text-lg text-white/70">{error}</p>
        <button onClick={connect} className="rounded-full bg-white px-6 py-2.5 font-bold text-black">Try again</button>
        <button onClick={onSignOut} className="ml-3 rounded-full bg-white/10 px-6 py-2.5 font-semibold">Sign out</button></div>
    </div>
  )
  if (needsPick) return <ProfilePicker profiles={profiles} onPick={pick} onSignOut={onSignOut} />
  if (!server || !me) return null // the animated loading screen (rendered by App) covers this

  return (
    <SettingsProvider profileKey={me.key} shared={shared} syncAuth={token === 'demo' ? (import.meta.env.DEV ? { token: `tok-demo-${me.key}`, serverId: 'srv1' } : undefined) : server.id ? { token, serverId: server.id } : undefined}>
      <Gate key={me.key} token={token} server={server} allSections={sections} profiles={profiles} me={me} onSwitch={switchTo} onSignOut={onSignOut} />
    </SettingsProvider>
  )
}

export default function App() {
  const [token, setToken] = useState(() => (DEMO ? 'demo' : localStorage.getItem('plex_token')))
  const onToken = useCallback((t: string) => { if (!DEMO) localStorage.setItem('plex_token', t); setToken(t) }, [])
  const signOut = () => { localStorage.removeItem('plex_token'); store.removeItem(CHOSEN_KEY); invalidateCache(); clearHomeCache(); clearRecsCache(); forgetPosters(); clearRemembered(); clearBoot(); clearResume(); setToken(null) }
  const booted = useBooted()
  // The loading screen never lasts past 15 seconds, however slow or stuck the server is: whatever is ready by then is shown.
  useEffect(() => { if (booted || !token) return; const t = setTimeout(() => setBooted(true), 15_000); return () => clearTimeout(t) }, [booted, token])
  return (
    <>
      <Suspense fallback={null}>{token ? <Session token={token} onToken={onToken} onSignOut={signOut} /> : <Login onToken={onToken} />}</Suspense>
      <LoadingScreen visible={!!token && !booted} />
      <UpdatePrompt />
    </>
  )
}
