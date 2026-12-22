import { useCallback, useEffect, useRef, useState } from 'react'
import { Captions, Check, Loader2, Play, RotateCw, TriangleAlert } from 'lucide-react'
import { useInputMode } from '../lib/input'
import { askStill, useStillWatching } from '../lib/stillWatching'
import { Layer } from './Layer'
import { SeasonIcon } from './SeasonIcon'
import { Focusable } from './Focusable'
import { Clock } from './Clock'
import { DEMO_URI, directPlayUrl, getMetadataFresh, reportProgress, undoGuideProgress, type PlexMedia, type PlexServer } from '../lib/plex'
import { planPlayback, streamsOf } from '../lib/playback'
import { applySubStyle, keepAwake, isAndroid, mpvCmd, mpvGet, mpvSet, mpvTracks, nativeStart, nativeSwap, onMpv, setExternalSubs, setNativeVideoActive, trackName, type MpvTrack } from '../lib/native'
import { useSettings } from '../lib/settings'
import { hexA } from '../lib/seasonal'
import { setNowPlaying, setPlayback, startNowPlaying } from '../lib/nowPlaying'
import { dbLabel, useLevelEngine } from '../lib/leveling'
import { VolumePill } from './VolumePill'
import { getTrackPref, pickTracks, saveTrackPref } from '../lib/trackPrefs'
import { listedInContinue } from '../lib/continueState'
import { chooseTracks, slotAt, useGuide, type Channel, type Slot } from '../lib/tvguide'

interface Props { server: PlexServer; channels: Channel[]; start: number; /** Closed; `idx` is the channel that was on screen. */ onClose: (idx: number) => void; /** Nobody answered "Are you still watching?" */ onIdle?: (idx: number) => void; /** Carry on watching this program the normal way, from where it is now (the guide closes first). */ onWatch?: (m: PlexMedia, offsetMs: number) => void }

const RESTORE_KEY = 'chezzflix_guide_restore'
const REFRESH_MS = 25 * 60_000   // how often the stream is quietly asked for again
const TUNE_DELAY = 350   // wait for the remote to settle before loading, so flipping through channels doesn't hammer the server
/** Subtitle files that sit beside the movie (Plex lists them as external streams): the player has to be given them, they aren't inside the video file. */
const sidecarSubs = (server: PlexServer, m: PlexMedia) => streamsOf(m, 3).filter((s) => s.key).map((s) => ({ url: `${server.uri}${s.key}?X-Plex-Token=${server.accessToken}`, lang: s.languageCode, name: s.displayTitle && !/X-Plex-Token|[?&=]|^\d+$/.test(s.displayTitle) ? s.displayTitle : undefined }))
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/**
 * Full-screen live-TV viewing: tunes a channel to whatever is "on" right now (part-way through, like cable) and flips channels with Up / Down.
 * Back returns to the guide. No pausing or seeking, and nothing is reported to Plex: no watch history, no Continue Watching.
 */
export function ChannelPlayer({ server, channels, start, onClose, onIdle, onWatch }: Props) {
  const { settings, update } = useSettings()
  const guide = useGuide()
  const [mode, setMode] = useState<'pending' | 'native' | 'web'>('pending')
  const [idx, setIdx] = useState(start)
  const [status, setStatus] = useState<'tuning' | 'playing' | 'error'>('tuning')
  const [slot, setSlot] = useState<Slot>()
  const [media, setMedia] = useState<PlexMedia>()
  const mediaRef = useRef<PlexMedia | undefined>(undefined)
  const [loadedTick, setLoadedTick] = useState(0)
  const [banner, setBanner] = useState(true)
  const [leaving, setLeaving] = useState(false)
  const seq = useRef(0)
  const gone = useRef(false)   // Back was pressed (or the screen closed): nothing may start playing again
  const awaitFrame = useRef<{ first: number | null; timer: number } | null>(null)   // desktop: the cover stays up until the new channel's own picture is moving
  const idxRef = useRef(idx); idxRef.current = idx
  const slotsRef = useRef(guide.slots); slotsRef.current = guide.slots
  const nativeOn = useRef(false)
  const bannerTimer = useRef<number>(0)
  const advance = useRef<number>(0)
  const video = useRef<HTMLVideoElement>(null)
  const hls = useRef<{ destroy: () => void } | null>(null)
  const modeRef = useRef(mode); modeRef.current = mode
  const settingsRef = useRef(settings); settingsRef.current = settings

  // A stream that drops (the server closed the connection, the network blinked, a transcode was reaped) is rejoined quietly at the live position
  // instead of showing an error: a few tries with growing pauses, and the count starts over once it has played steadily again.
  const tuneRef = useRef<(i: number, quiet?: boolean, auto?: boolean) => void>(() => {})
  const fails = useRef(0)
  const recovering = useRef(0)
  const warming = useRef(false)   // another channel's picture is being fetched for a moment (silently); the engine's events are not for the screen
  const [why, setWhy] = useState('')
  const [softHold, setSoftHold] = useState(false)   // a quiet rejoin: the Tuning cover stays away for the first few seconds, so a quick recovery isn't seen at all
  const softTimer = useRef(0)
  const channelsRef = useRef(channels); channelsRef.current = channels
  const serverRef = useRef(server); serverRef.current = server
  // Starting over. From the third attempt it does what flipping to another channel and back does: the server is asked for a different channel's
  // program for a moment (silently), and then for this one again.
  const retune = useCallback(async (n: number) => {
    if (gone.current) return
    if (modeRef.current === 'native') {
      if (n >= 2) await mpvCmd('stop').catch(() => {})   // (the first tries load straight over what's there, so the last picture stays up meanwhile)
      const chs = channelsRef.current
      if (n >= 2 && chs.length > 1) {
        try {
          warming.current = true
          const o = (idxRef.current + 1) % chs.length
          const s = slotAt(slotsRef.current[chs[o].id], Date.now())
          if (s) {
            const m = await getMetadataFresh(serverRef.current, s.key)
            const url = directPlayUrl(serverRef.current, m)
            if (url) { await mpvSet('volume', 0).catch(() => {}); await mpvCmd('loadfile', url, 'replace', '-1', 'start=20,pause=no'); await new Promise((r) => setTimeout(r, 1600)) }
          }
        } catch { /* it was only a nudge */ } finally { warming.current = false }
      }
    }
    if (!gone.current) tuneRef.current(idxRef.current)
  }, [])
  const recover = useCallback((reason: string) => {
    if (recovering.current || warming.current) return   // (an error usually arrives as two events)
    setWhy(reason)
    const n = fails.current++
    const wait = [600, 1500, 3000, 6000, 10000][Math.min(n, 4)] ?? 20000
    console.warn('[tv guide] stream lost, rejoining', reason, n + 1)
    if (n < 2) { setSoftHold(true); clearTimeout(softTimer.current); softTimer.current = window.setTimeout(() => setSoftHold(false), 3500) }
    setStatus(n >= 3 ? 'error' : 'tuning')   // after a few tries it says so, and carries on trying
    recovering.current = window.setTimeout(() => { recovering.current = 0; void retune(n) }, wait)
  }, [retune])

  // Audio and subtitle choices: this channel's own, else the guide's defaults.
  const applyTracks = useCallback(async (tries = 0): Promise<void> => {
    try {
      const tracks = await mpvTracks()
      if (!tracks.length && tries < 3) { await new Promise((r) => setTimeout(r, 600)); return applyTracks(tries + 1) }
      const s = settingsRef.current
      // What was picked for this show (or movie) while watching it elsewhere comes first; else this channel's own choice, else the guide's defaults.
      const saved = mediaRef.current ? getTrackPref(mediaRef.current) : undefined
      const pick = saved ? pickTracks(tracks, saved) : chooseTracks(tracks, channels[idxRef.current]?.prefs, { subs: s.guideSubs, subLang: s.guideSubLang, audioLang: s.guideAudioLang })
      if (pick.aid !== undefined) await mpvSet('aid', pick.aid)
      if (pick.sid === 'no') await mpvSet('sid', 'no')
      else if (pick.sid !== undefined) await mpvSet('sid', pick.sid)
    } catch { /* keep the file's own defaults */ }
  }, [channels])

  // Sidecar subtitles on the desktop engine: added once the file has loaded, then the guide's subtitle choice is applied again.
  const addSidecars = useCallback(() => {
    if (isAndroid || !sidecars.current.length) return
    sidecars.current.forEach((x) => mpvCmd('sub-add', x.url, 'auto', x.name ?? '', x.lang ?? '').catch(() => {}))
    setTimeout(() => { void applyTracks() }, 900)
  }, [applyTracks])
  useEffect(() => { nativeStart().then((ok) => setMode(ok ? 'native' : 'web')) }, [])
  useEffect(() => { keepAwake(true); return () => { keepAwake(false) } }, [])
  useEffect(() => { if (mode === 'native') applySubStyle(settings).catch(() => {}) }, [mode, status, settings.subSize, settings.subFont, settings.subColor, settings.subEdge, settings.subBackground, settings.subLift])

  const [tracksOpen, setTracksOpen] = useState(false)
  const [tracks, setTracks] = useState<MpvTrack[]>([])
  const tracksOpenRef = useRef(false); tracksOpenRef.current = tracksOpen
  const inputMode = useInputMode()
  // The controls pair of arrows (Left / Right or Up / Down, per the Guide setting) brings up the controls (the info banner, with its Audio & subtitles button highlighted, and the volume pill above it); the other pair changes channel.
  const [ctl, setCtl] = useState(false)
  const ctlRef = useRef(false); ctlRef.current = ctl
  const [ctlSel, setCtlSel] = useState(0)   // which control is lit while they are showing: 0 audio & subtitles, 1 watch normally
  const ctlSelRef = useRef(0); ctlSelRef.current = ctlSel
  useEffect(() => { if (!ctl) setCtlSel(0) }, [ctl])
  const handoff = useRef(false)
  // The info banner (channel, title, episode, and the audio & subtitles button): it goes away 5 seconds after the last button press or mouse move,
  // and takes the audio & subtitles menu with it if that was left open.
  const bannerOn = useRef(true)
  const flash = useCallback(() => { bannerOn.current = true; setBanner(true); clearTimeout(bannerTimer.current); bannerTimer.current = window.setTimeout(() => { bannerOn.current = false; setBanner(false); setCtl(false); setTracksOpen(false) }, 5000) }, [])
  // Any key or click while the info is up (moving about the audio menu, say) counts as being used: the 5 seconds start over.
  useEffect(() => {
    const touch = () => { if (bannerOn.current) flash() }
    window.addEventListener('keydown', touch, true); window.addEventListener('pointerdown', touch, true)
    return () => { window.removeEventListener('keydown', touch, true); window.removeEventListener('pointerdown', touch, true) }
  }, [flash])
  const lastMove = useRef(0)
  const ptr = useRef({ x: -1, y: -1 })   // (the web view repeats a mouse move when the picture behind it changes: only a real move shows the info)
  const openTracks = useCallback(() => {
    setCtl(false)
    flash()
    mpvTracks().then((t) => { setTracks(t.filter((x) => x.type === 'audio' || x.type === 'sub')); setTracksOpen(true) }).catch(() => {})
  }, [flash])
  const pickTrack = (t: MpvTrack | 'off') => {
    if (t === 'off') mpvSet('sid', 'no').catch(() => {})
    else mpvSet(t.type === 'audio' ? 'aid' : 'sid', t.id).catch(() => {})
    // Remembered for this show (or movie), so it carries over to watching it outside the guide, and back.
    const m = mediaRef.current
    if (m) {
      if (t === 'off') saveTrackPref(m, { sub: 'off' })
      else if (t.type === 'audio') saveTrackPref(m, { audio: { lang: t.lang, title: t.title } })
      else {
        const side = t.external ? sidecars.current.find((x) => x.name && x.name === t.title) ?? sidecars.current[0] : undefined
        saveTrackPref(m, { sub: { lang: t.lang ?? side?.lang, title: t.title, forced: t.forced, codec: t.codec, ext: !!t.external } })
      }
    }
    setTracksOpen(false); flash()
  }
  const trackLabel = (t: MpvTrack) => trackName(t)

  // Tune: find what's on now, jump into it part-way through, and line up the next switch for when it ends.
  const loadWatch = useRef(0)   // a load that never answers (a dead connection that doesn't even report an error) is treated as a failure too
  const sidecars = useRef<ReturnType<typeof sidecarSubs>>([])   // the sidecar subtitle files of what's loading
  const quietLoad = useRef(false)   // the next 'loaded' is a refresh of what's already playing: no fade-up, nothing else to redo
  // `auto`: the program simply ended and the next one follows: no "Tuning" cover and no info banner, it just carries on (they come with a channel change or a button press).
  const autoLoad = useRef(false)
  const tune = useCallback(async (i: number, quiet = false, auto = false) => {
    if (gone.current) return
    const my = ++seq.current
    autoLoad.current = auto && !quiet
    clearTimeout(advance.current)
    const ch = channels[i]
    quietLoad.current = quiet
    clearTimeout(loadWatch.current)
    loadWatch.current = window.setTimeout(() => { if (my === seq.current) recover('no response') }, 15_000)
    if (!quiet && !auto) { setStatus('tuning'); flash() }
    const now = Date.now()
    const list = slotsRef.current[ch.id]
    // Whatever is on now; if the schedule has a gap (it was being rebuilt, or ran out), the next program, else the last one, rather than an error.
    const s = slotAt(list, now) ?? list?.find((x) => x.start > now) ?? list?.[list.length - 1]
    setSlot(s)
    if (!s) { recover('no schedule'); return }
    try {
      const media: PlexMedia = await getMetadataFresh(server, s.key)
      if (my !== seq.current) return
      mediaRef.current = media
      setMedia(media)
      const dur = (media.duration ?? s.end - s.start) / 1000
      const offset = Math.max(0, Math.min(Math.max(0, Date.now() - s.start) / 1000, Math.max(0, dur - 8)))
      advance.current = window.setTimeout(() => { if (my === seq.current) tune(idxRef.current, false, true) }, Math.max(1000, s.end - Date.now()))
      if (modeRef.current === 'native') {
        const url = directPlayUrl(server, media)
        if (!url) throw new Error('no file')
        sidecars.current = sidecarSubs(server, media)
        setExternalSubs(sidecars.current)   // (Android needs them as the file loads; the others add them once it has)
        if (gone.current) return
        await mpvCmd('loadfile', url, 'replace', '-1', `start=${offset.toFixed(1)},pause=no`)
      } else {
        const v = video.current
        if (!v) return
        hls.current?.destroy(); hls.current = null
        const plan = planPlayback(server, media)
        const begin = () => { v.removeEventListener('loadedmetadata', begin); if (server.uri !== DEMO_URI) v.currentTime = offset; v.play().catch(() => {}) }
        v.addEventListener('loadedmetadata', begin)
        if (plan.hls && !v.canPlayType('application/vnd.apple.mpegurl')) {
          const Hls = (await import('hls.js')).default
          if (!Hls.isSupported()) throw new Error('unsupported')
          let netTries = 0, mediaTries = 0
          const h = new Hls({ startPosition: offset, maxBufferLength: 20 }); hls.current = h
          h.on(Hls.Events.ERROR, (_e, d) => {
            if (!d.fatal || my !== seq.current) return
            if (d.type === Hls.ErrorTypes.NETWORK_ERROR && netTries++ < 2) h.startLoad()
            else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && mediaTries++ < 2) h.recoverMediaError()
            else recover('hls')
          })
          h.loadSource(plan.url); h.attachMedia(v)
        } else v.src = plan.url
      }
    } catch (e) { console.warn('[tv guide] tune failed', e); if (my === seq.current) recover('tune') }
  }, [channels, server, flash, recover])
  tuneRef.current = tune

  // A short fade-up on each tune, so the first moments of a louder program don't jolt, while the level evens out.
  const fade = useRef<number>(0)
  const fadeIn = useCallback(() => {
    clearInterval(fade.current)
    mpvSet('volume', 0).catch(() => {})
    let i = 0
    fade.current = window.setInterval(() => { i++; mpvSet('volume', Math.min(100, Math.round((i / 8) * 100))).catch(() => {}); if (i >= 8) clearInterval(fade.current) }, 80)
  }, [])
  useEffect(() => () => { clearInterval(fade.current) }, [])

  // With leveling off, the guide plays at normal volume: clear any gain left over from earlier (and clean up on the way out).
  useEffect(() => {
    if (mode !== 'native') return
    if (!settings.guideLeveling) mpvSet('af', '').catch(() => {})
    return () => { mpvSet('af', '').catch(() => {}) }
  }, [mode, settings.guideLeveling])

  // Even out loudness between channels and programs (measures a few seconds, then holds one steady gain; remembered per show / movie).
  const level = useLevelEngine({ active: mode === 'native' && settings.guideLeveling && !!media, loaded: loadedTick, media: media ?? ({ ratingKey: 'none', type: 'movie', title: '' } as PlexMedia), autoLevel: true, dialogueBoost: false, fast: true, ask: true })
  // The current boost for this program, adjustable by hand from the audio menu (a hand-set level is remembered for the program).
  const boostNow = typeof level.boost === 'number' ? level.boost : Math.round(level.gain)
  const nudge = (d: number) => level.setBoost(Math.max(-10, Math.min(15, boostNow + d)))
  const noteShown = useRef(level.note); if (level.note) noteShown.current = level.note   // keeps the last text while it fades out
  const pillIds = level.note?.kind === 'offer' ? ['yes', 'no'] : level.note?.kind === 'applied' ? ['dismiss', 'disable'] : []
  // With the remote: Up / Down move onto the volume pill while it shows (then Left / Right choose, OK presses); Back closes it.
  const [pill, setPill] = useState(-1)
  const pillRef = useRef(-1); pillRef.current = pill
  const pillIdsRef = useRef<string[]>([]); pillIdsRef.current = pillIds
  useEffect(() => { setPill(-1) }, [level.note?.kind])
  const pillAct = (id: string) => {
    if (id === 'yes') level.acceptOffer()
    else if (id === 'no') level.declineOffer()
    else if (id === 'disable') { update({ guideLeveling: false }); level.closeNote() }
    else level.closeNote()
    setPill(-1)
  }

  // Native engine events (loaded / ended / failed).
  useEffect(() => {
    if (mode !== 'native') return
    let off: (() => void) | undefined, dead = false
    // The desktop engine says "loaded" when the file opens, before its first picture is drawn: until then the last channel's frame is still behind
    // the cover. So the cover lifts only once this channel's playback clock has moved on (its own frames are showing), or after a few seconds regardless.
    const shown = () => { const a = awaitFrame.current; if (!a) return; clearTimeout(a.timer); awaitFrame.current = null; setStatus('playing') }
    onMpv((p) => {
      if (warming.current) return
      if (p.name === 'eof-reached' && p.value === true) tune(idxRef.current, false, true)
      const a = awaitFrame.current
      if (a && p.name === 'time-pos' && typeof p.value === 'number') { if (a.first === null) a.first = p.value; else if (p.value - a.first >= 0.25) shown() }
    }, (e) => {
      if (warming.current) return
      if (e.event === 'loaded') { addSidecars(); clearTimeout(loadWatch.current); if (!nativeOn.current) { nativeOn.current = true; setNativeVideoActive(true) }
        if (isAndroid || quietLoad.current) setStatus('playing')   // (Android reports "loaded" only once the first frame is on screen)
        else { if (awaitFrame.current) clearTimeout(awaitFrame.current.timer); awaitFrame.current = { first: null, timer: window.setTimeout(shown, 4000) } }
        if (quietLoad.current) { quietLoad.current = false; applyTracks() } else { if (!autoLoad.current) flash(); autoLoad.current = false; applyTracks(); setLoadedTick((n) => n + 1); fadeIn() } }
      if ((e.event === 'end' && e.reason === 4) || e.event === 'error') recover(`player ${e.message ?? ''}`.trim())
    }).then((u) => { if (dead) u(); else off = u })
    mpvSet('volume', 100).catch(() => {}); mpvSet('mute', false).catch(() => {})
    return () => {
      dead = true; off?.(); if (awaitFrame.current) clearTimeout(awaitFrame.current.timer); awaitFrame.current = null
      mpvSet('volume', 100).catch(() => {})   // leave things audible for whatever plays next
      mpvCmd('stop').catch(() => {})
      setNativeVideoActive(false)
      document.documentElement.classList.add('ui-fade')
      setTimeout(() => document.documentElement.classList.remove('ui-fade'), 900)
    }
  }, [mode, tune, flash, applyTracks, recover])
  // The seamless way to ask for the program again (Android): a second player loads it out of sight and takes over. False = it couldn't; reload the usual way.
  const swapping = useRef(false)
  const swapStream = useCallback(async (): Promise<boolean> => {
    if (!isAndroid || modeRef.current !== 'native' || swapping.current) return false
    swapping.current = true
    try {
      const ch = channelsRef.current[idxRef.current]
      const now = Date.now()
      const s = ch && slotAt(slotsRef.current[ch.id], now)
      if (!s) return false
      const m = await getMetadataFresh(serverRef.current, s.key)
      const url = directPlayUrl(serverRef.current, m)
      if (!url) return false
      const dur = (m.duration ?? s.end - s.start) / 1000
      const offset = Math.max(0, Math.min(Math.max(0, now - s.start) / 1000, Math.max(0, dur - 8)))
      sidecars.current = sidecarSubs(serverRef.current, m)
      const ok = await nativeSwap(url, Math.round(offset * 1000), sidecars.current)
      if (ok) applyTracks()
      return ok
    } catch { return false } finally { swapping.current = false }
  }, [applyTracks])

  // Every 25 minutes, quietly ask the server for the same program again, at the live position, and swap to it: to the server it is a fresh request,
  // on screen a very brief blip. Skipped while a menu is open when the program is about to end anyway, and for programs of 30 minutes or less.
  useEffect(() => {
    if (status !== 'playing') return
    const t = setInterval(() => {
      if (settingsRef.current.guideSession && slot && slot.end - slot.start > 35 * 60_000) return   // (reporting to Plex replaces the periodic reload while that experiment is on)
      if (!slot || slot.end - slot.start <= 30 * 60_000) return   // shorter programs are swapped when the next one starts anyway
      if (tracksOpenRef.current || pillRef.current >= 0 || slot.end - Date.now() < 120_000) return
      void swapStream().then((ok) => { if (!ok) tuneRef.current(idxRef.current, true) })
    }, REFRESH_MS)
    return () => clearInterval(t)
  }, [status, slot?.key, idx, swapStream]) // eslint-disable-line react-hooks/exhaustive-deps
  // Experimental: after 15 minutes on a program longer than 35, tell Plex we are watching it (like a normal stream); stop reporting at 85% so it is never marked watched.
  const watchSince = useRef({ key: '', at: 0 })
  // If the app was closed while a guide stream was being reported, put that title's resume position back now.
  useEffect(() => {
    try {
      const r = JSON.parse(localStorage.getItem(RESTORE_KEY) ?? 'null') as { uri: string; key: string; offset: number; count?: number; listed?: boolean } | null
      if (r && r.uri === server.uri) void undoGuideProgress(server, r.key, r.offset, r.count ?? 1, r.listed ?? true).then((ok) => { if (ok) localStorage.removeItem(RESTORE_KEY) })
    } catch { /* nothing saved */ }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const orig = useRef<{ key: string; offset: number; count: number; listed: boolean }>({ key: '', offset: 0, count: 0, listed: true })   // how a title was before the first report (later reloads of its details already include our own)
  const [reported, setReported] = useState(false)   // Plex has accepted the playing reports (shown on the banner)
  useEffect(() => {
    if (!settings.guideSession || mode !== 'native' || status !== 'playing' || !slot || !media || media.ratingKey !== slot.key) return
    const dur = media.duration ?? 0
    if (dur < 35 * 60_000) return
    if (watchSince.current.key !== slot.key) watchSince.current = { key: slot.key, at: Date.now() }
    let last = 0, sent = false, busy = false, over = false
    const t = setInterval(async () => {
      if (Date.now() - watchSince.current.at < 15 * 60_000) return
      const pos = Number(await mpvGet('time-pos').catch(() => null))
      if (!isFinite(pos) || pos * 1000 > dur * 0.85) return
      if (orig.current.key !== media.ratingKey) {
        // How it was before the first report, including whether it was in Continue Watching at all.
        if (busy) return
        busy = true
        const listed = await listedInContinue(server, media, settingsRef.current)
        busy = false
        if (over) return
        orig.current = { key: media.ratingKey, offset: media.viewOffset ?? 0, count: media.viewCount ?? 0, listed }
      }
      if (!sent) { try { localStorage.setItem(RESTORE_KEY, JSON.stringify({ uri: server.uri, key: orig.current.key, offset: orig.current.offset, count: orig.current.count, listed: orig.current.listed })) } catch { /* private mode */ } }   // what to put back, kept in case the app is closed first
      last = pos * 1000; sent = true
      void reportProgress(server, media, 'playing', last).then((ok) => setReported(ok))
    }, 10_000)
    return () => {
      over = true; clearInterval(t); setReported(false)
      if (!sent || handoff.current) return
      // Done reporting: end the stream, then put the resume position back to what it was, so it doesn't sit in Continue Watching.
      void (async () => {
        await reportProgress(server, media, 'stopped', last)
        await undoGuideProgress(server, orig.current.key, orig.current.offset, orig.current.count, orig.current.listed)
        try { if (JSON.parse(localStorage.getItem(RESTORE_KEY) ?? '{}').key === media.ratingKey) localStorage.removeItem(RESTORE_KEY) } catch { /* nothing to clear */ }
      })()
    }
  }, [settings.guideSession, mode, status, slot, media, server])
  // A picture that has silently stopped moving (the connection died without an error) is treated the same way.
  useEffect(() => {
    if (mode !== 'native' || status !== 'playing') return
    let last = '', still = 0, steady = 0
    const t = setInterval(async () => {
      const now = await mpvGet('time-pos').catch(() => null)
      if (now !== null && now !== last) { last = now; still = 0; if (++steady >= 4) fails.current = 0 }
      else if (now !== null && ++still >= 6) { still = 0; steady = 0; void swapStream().then((ok) => { if (!ok) recover('stalled') }) }
    }, 5000)
    return () => clearInterval(t)
  }, [mode, status, recover, swapStream])
  useEffect(() => { gone.current = false; return () => { gone.current = true; clearTimeout(loadWatch.current); clearTimeout(recovering.current); clearTimeout(advance.current); clearTimeout(bannerTimer.current); hls.current?.destroy(); seq.current++ } }, [])

  // Tune whenever the channel changes (after a short settle), once the engine is chosen.
  useEffect(() => {
    if (mode === 'pending') return
    clearTimeout(recovering.current); recovering.current = 0; fails.current = 0   // a channel change starts clean
    if (awaitFrame.current) { clearTimeout(awaitFrame.current.timer); awaitFrame.current = null }
    if (mode === 'native' && seq.current > 0) { clearInterval(fade.current); mpvSet('volume', 0).catch(() => {}) }   // the last channel goes quiet behind the cover (the new one fades up once it plays)
    setStatus('tuning'); flash()
    { setSoftHold(false); const c = channelsRef.current[idx], n = Date.now(), l = c && slotsRef.current[c.id]; const first = l && (slotAt(l, n) ?? l.find((x) => x.start > n) ?? l[l.length - 1]); if (first) setSlot(first) }   // the name of what's on shows right away, while the picture loads
    const t = setTimeout(() => tune(idx), idx === start && seq.current === 0 ? 0 : TUNE_DELAY)
    return () => clearTimeout(t)
  }, [idx, mode, tune, start, flash])

  const flip = (d: 1 | -1) => setIdx((i) => (i + d + channels.length) % channels.length)
  // Now Playing / media keys: the channel and program show in the system's controls; Next / Previous change channel.
  const flipRef = useRef(flip); flipRef.current = flip
  useEffect(() => {
    let stop: (() => void) | undefined, dead = false
    startNowPlaying((k) => { if (k.key === 'next') flipRef.current(1); else if (k.key === 'previous') flipRef.current(-1) }).then((f) => { if (dead) f(); else stop = f })
    return () => { dead = true; stop?.() }
  }, [])
  useEffect(() => {
    if (!slot) return
    setNowPlaying({ title: slot.title, subtitle: [channels[idx]?.name, slot.sub].filter(Boolean).join(' · ') })
    setPlayback('playing')
  }, [slot?.key, idx]) // eslint-disable-line react-hooks/exhaustive-deps
  const close = (idle = false) => {
    if (leaving) return
    // Silence and stop at once, not when the screen finally goes: anything still loading is cancelled so it can't start playing behind the guide.
    gone.current = true; seq.current++
    clearTimeout(loadWatch.current); clearTimeout(recovering.current); clearTimeout(advance.current)
    if (modeRef.current === 'native') { clearInterval(fade.current); mpvSet('volume', 0).catch(() => {}); mpvCmd('stop').catch(() => {}) }
    else { video.current?.pause(); hls.current?.destroy(); hls.current = null }
    setLeaving(true); const at = idxRef.current; setTimeout(() => (idle && onIdle ? onIdle(at) : onClose(at)), 300) }
  // Carry on watching this program as if it had been started from the library, from the same spot: Back, skip, Plex's own progress and next / previous episode all work as usual.
  const watchNormally = async () => {
    const m = mediaRef.current
    if (!m || !onWatch || leaving) return
    let pos = NaN
    if (modeRef.current === 'native') pos = Number(await mpvGet('time-pos').catch(() => null))
    else pos = video.current?.currentTime ?? NaN
    if (!isFinite(pos) || pos < 0) pos = Math.max(0, (Date.now() - (slot?.start ?? Date.now())) / 1000)
    handoff.current = true   // the usual player reports from here: nothing of the guide's own reporting is put back afterwards
    try { localStorage.removeItem(RESTORE_KEY) } catch { /* nothing saved */ }
    gone.current = true; seq.current++
    clearTimeout(loadWatch.current); clearTimeout(recovering.current); clearTimeout(advance.current)
    if (modeRef.current === 'native') { clearInterval(fade.current); mpvSet('volume', 0).catch(() => {}); mpvCmd('stop').catch(() => {}) }
    else { video.current?.pause(); hls.current?.destroy(); hls.current = null }
    setLeaving(true)
    setTimeout(() => onWatch(m, Math.round(pos * 1000)), 300)
  }
  const { asking: askingStill, confirm: stillHere } = useStillWatching(status === 'playing' && !leaving)
  // Four hours of watching: leave the channel as Back would, and let the guide ask "Are you still watching?" (Resume tunes back in).
  useEffect(() => {
    if (!askingStill || leaving || !slot) return
    const c = channelsRef.current[idxRef.current]
    askStill({ item: { ratingKey: slot.key, type: slot.show ? 'episode' : 'movie', title: slot.title, thumb: slot.th, grandparentThumb: slot.th } as PlexMedia, title: slot.title, sub: slot.sub ? `${c?.name ?? ''} · ${slot.sub}` : c?.name, channelId: c?.id })
    stillHere(); close()
  }, [askingStill]) // eslint-disable-line react-hooks/exhaustive-deps

  const ch = channels[idx]
  const now = Date.now()
  return (
    <Layer player onClose={() => { if (level.note?.kind === 'offer') level.declineOffer(); else if (level.note) level.closeNote(); else if (ctlRef.current) { setCtl(false); setBanner(false) } else close() }} scrim="bg-transparent">
      <div className="absolute inset-0" onMouseMove={(e) => { const t = Date.now(), d = Math.abs(e.clientX - ptr.current.x) + Math.abs(e.clientY - ptr.current.y); ptr.current = { x: e.clientX, y: e.clientY }; if (d > 4 && t - lastMove.current > 500) { lastMove.current = t; flash() } }}>
        {mode === 'web' && <video ref={video} playsInline className="absolute inset-0 size-full bg-black object-contain" onPlaying={() => { clearTimeout(loadWatch.current); setStatus('playing'); if (!autoLoad.current) flash(); autoLoad.current = false }} onEnded={() => tune(idxRef.current)} onError={() => recover('video')} />}
        {/* Receives the remote: Up / Down (or Left / Right, per the Guide setting) flip channels, OK shows the banner */}
        <Focusable focusKey="channel-surface" title="Channel"
          onEnter={() => { if (pillRef.current >= 0 && pillIdsRef.current[pillRef.current]) { pillAct(pillIdsRef.current[pillRef.current]); return } if (level.note?.kind === 'offer') { level.acceptOffer(); return } if (ctlRef.current && ctlSelRef.current === 1 && onWatch) { void watchNormally(); return } if (banner && status === 'playing' && mode === 'native' && inputMode === 'key') openTracks(); else flash() }}   // OK shows the info; OK again, with it showing, opens audio & subtitles
          onArrow={(raw) => {
            // Two of the arrows flip channels and the other two work the controls: which pair is which is a Guide setting (Up / Down by default).
            const vert = settings.guideZap !== 'sides'
            const ids = pillIdsRef.current
            const ctlAxis = vert ? raw === 'left' || raw === 'right' : raw === 'up' || raw === 'down'
            const toward = vert ? raw === 'left' : raw === 'up'
            const prev = vert ? raw === 'up' : raw === 'left'
            if (pillRef.current >= 0) {   // on the volume pill: one pair of arrows chooses, the other goes back to the controls
              if (!ctlAxis) { if (prev) setPill(Math.max(0, pillRef.current - 1)); else setPill(Math.min(ids.length - 1, pillRef.current + 1)) } else if (!toward) { setPill(-1); setCtl(true) }
              level.holdNote(); flash(); return false
            }
            if (ctlAxis) {
              flash()
              if (ctlRef.current) {
                if (toward) { if (ctlSelRef.current === 1) setCtlSel(0); else if (ids.length) { setPill(0); level.holdNote() } }
                else if (ctlSelRef.current === 0 && onWatch && mediaRef.current) setCtlSel(1)
                else setCtl(false)
              }   // controls up: toward reaches the pill (when one is showing), away puts them away
              else if (ids.length) { setPill(0); level.holdNote() }   // a volume question is waiting: straight to it
              else setCtl(true)
              return false
            }
            setCtl(false); flip(prev ? -1 : 1); return false   // the other pair: the previous / next channel
          }}
          className="absolute inset-0">
          <div className="size-full" />
        </Focusable>

        {/* Tuning / error cover: just the word in the middle; the program's details stay in the banner below, the same before and after the picture loads */}
        <div className={`pointer-events-none absolute inset-0 grid place-items-center bg-black transition-opacity duration-300 ${(status === 'playing' || softHold) && !leaving ? 'opacity-0' : 'opacity-100'}`}>
          {status === 'tuning' && !leaving && (
            <div className="text-center"><Loader2 className="mx-auto animate-spin text-white/70" size={44} /><div className="mt-4 text-sm uppercase tracking-[0.06em] text-white/70">Tuning</div></div>
          )}
          {status === 'error' && !leaving && (
            <div className="max-w-md -translate-y-10 text-center"><TriangleAlert className="mx-auto text-amber-300" size={44} />
              <p className="mt-3 text-white/70">This channel isn’t working right now. Still trying; or pick another channel.</p>{why && <p className="mt-2 text-xs text-white/65">{why}</p>}</div>
          )}
        </div>

        {/* The time, top right, whenever the info is up (as in the normal player) */}
        <div className={`pointer-events-none absolute inset-x-0 top-0 flex justify-end bg-linear-to-b from-black/70 to-transparent px-8 pb-14 pt-6 transition-opacity duration-500 ${banner || status !== 'playing' ? 'opacity-100' : 'opacity-0'}`}>
          <Clock className="text-xl font-semibold text-white/90" />
        </div>

        {/* Banner: channel, title, episode */}
        <div className={`pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 via-black/50 to-transparent px-12 pb-10 pt-28 transition-opacity duration-500 ${banner || status !== 'playing' ? 'opacity-100' : 'opacity-0'}`}>
          <div className="flex items-end gap-6">
            <div className="grid min-w-[5.5rem] place-items-center rounded-2xl px-4 py-3 text-center" style={{ background: ch.accent ? hexA(ch.accent, 0.3) : 'rgba(255,255,255,.15)' }}>{ch.seasonal ? <SeasonIcon size={34} /> : <div className="text-3xl font-extrabold leading-none tabular-nums">{ch.number}</div>}</div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold uppercase tracking-[0.06em] text-white/70">{ch.name}</div>
              <div className="truncate text-3xl font-extrabold tracking-tight">{slot?.title ?? '—'}</div>
              {slot?.sub && <div className="truncate text-lg text-white/70">{slot.sub}</div>}
            </div>
            {mode === 'native' && status === 'playing' && (
              <button onClick={openTracks} className={`${banner ? 'pointer-events-auto' : 'pointer-events-none'} flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition ${inputMode === 'key' && ctl && ctlSel === 0 ? 'scale-105 bg-white text-black' : 'bg-white/15 hover:bg-white/25'}`}><Captions size={18} />Audio & subtitles{inputMode === 'key' && ctl && ctlSel === 0 && <span className="rounded bg-black/10 px-1.5 text-xs font-bold">OK</span>}</button>
            )}
            {onWatch && media && status === 'playing' && (
              <button onClick={() => void watchNormally()} className={`${banner ? 'pointer-events-auto' : 'pointer-events-none'} flex shrink-0 items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition ${inputMode === 'key' && ctl && ctlSel === 1 ? 'scale-105 bg-white text-black' : 'bg-white/15 hover:bg-white/25'}`}><Play size={18} fill="currentColor" />Watch normally</button>
            )}
            {slot && <div className="shrink-0 text-right text-sm text-white/70">{clock(slot.start)} – {clock(slot.end)}<div className="text-xs">{Math.max(0, Math.round((slot.end - now) / 60000))} min left</div>{reported && <div className="mt-0.5 text-xs text-accent">● Reported to Plex</div>}</div>}
          </div>
        </div>

        {/* Volume: the offer to adjust a loud or quiet program, the adjustment easing in, and "complete" */}
        <div aria-live="polite" className={`absolute bottom-52 left-1/2 z-40 -translate-x-1/2 transition-all duration-700 ${level.note ? 'pointer-events-auto opacity-100' : 'pointer-events-none translate-y-2 opacity-0'}`}>
          {noteShown.current && <VolumePill note={noteShown.current} gain={level.gain} ids={pillIds} active={pill} hint="You can turn this off in Guide settings." onAct={(id) => pillAct(id)} />}
        </div>
        {tracksOpen && (
          <Layer player z="z-[85]" onClose={() => setTracksOpen(false)} scrim="bg-transparent" className="absolute bottom-40 left-1/2 w-[min(640px,94vw)] -translate-x-1/2">
            <div data-nopause className="pop flex gap-2 rounded-2xl bg-[#17171c]/95 p-3 shadow-2xl ring-1 ring-white/10 backdrop-blur-xl">
              {([['Audio', tracks.filter((t) => t.type === 'audio')], ['Subtitles', tracks.filter((t) => t.type === 'sub')]] as const).map(([name, list]) => (
                <div key={name} className="min-w-0 flex-1">
                  <div className="px-3 pb-1 pt-1 text-[0.68rem] font-bold uppercase tracking-[0.06em] text-white/65">{name}</div>
                  <div className="max-h-[40vh] overflow-y-auto overscroll-contain">
                    {name === 'Subtitles' && (
                      <Focusable onEnter={() => pickTrack('off')} title="Subtitles off">
                        <div className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><span className="flex-1">Off</span>{!list.some((t) => t.selected) && <Check size={16} />}</div>
                      </Focusable>
                    )}
                    {list.length === 0 && name === 'Audio' && <div className="px-3 py-2.5 text-sm text-white/65">Nothing to choose</div>}
                    {list.map((t) => (
                      <Focusable key={`${t.type}-${t.id}`} onEnter={() => pickTrack(t)} title={trackLabel(t)}>
                        <div className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><span className="flex-1 truncate">{trackLabel(t)}</span>{t.selected && <Check size={16} />}</div>
                      </Focusable>
                    ))}
                  </div>
                </div>
              ))}
              <div className="w-48 shrink-0">
                <div className="px-3 pb-1 pt-1 text-[0.68rem] font-bold uppercase tracking-[0.06em] text-white/65">Volume</div>
                <Focusable onEnter={() => { if (!settings.guideLeveling) level.rescan(); update({ guideLeveling: !settings.guideLeveling }); setTracksOpen(false); flash() }} title="Audio scan">
                  <div className="rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><div className="flex items-center gap-2"><span className="flex-1">Audio scan</span><span className="text-xs font-bold">{settings.guideLeveling ? 'On' : 'Off'}</span></div><div className="mt-0.5 text-[0.7rem] font-medium opacity-60">{settings.guideLeveling ? 'OK turns it off' : 'OK scans this program'}</div></div>
                </Focusable>
                {settings.guideLeveling && (
                  <div className="px-3 pt-2.5">
                    <Focusable onEnter={() => { level.rescan(); if (typeof level.boost === 'number') level.setBoost('auto'); level.remeasure(); setTracksOpen(false); flash() }} title="Redo scan"><div className="mb-2 flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><RotateCw size={15} />Redo scan</div></Focusable>
                    <div className="pb-1 text-[0.68rem] font-bold uppercase tracking-[0.06em] text-white/65">Boost</div>
                    <div className="flex items-center gap-1.5">
                      <Focusable onEnter={() => nudge(-1)} title="Quieter by 1 dB"><div className="grid size-9 place-items-center rounded-full bg-white/12 text-lg font-bold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">−</div></Focusable>
                      <span className="min-w-[3.6rem] text-center text-sm font-bold tabular-nums">{dbLabel(boostNow)}</span>
                      <Focusable onEnter={() => nudge(1)} title="Louder by 1 dB"><div className="grid size-9 place-items-center rounded-full bg-white/12 text-lg font-bold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">+</div></Focusable>
                    </div>
                    <div className="mt-1.5 text-center text-[0.7rem] font-medium text-white/70">{level.rec !== undefined ? `Recommended: ${dbLabel(Math.round(level.rec))}` : 'Not scanned yet'}</div>
                    {typeof level.boost === 'number' && <div className="mt-1.5"><Focusable onEnter={() => level.setBoost('auto')} title="Back to automatic"><div className="rounded-full px-3 py-1.5 text-xs font-semibold text-white/70 transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">Back to automatic</div></Focusable></div>}
                  </div>
                )}
              </div>
            </div>
          </Layer>
        )}

      </div>
    </Layer>
  )
}
