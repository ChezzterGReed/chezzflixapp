import { useEffect, useRef, useState } from 'react'
import { FadeLogo } from '../components/TitleSwap'
import { FadeArt } from '../components/FadeArt'
import { BIG_IMAGE } from '../lib/perf'
import { reveal, scrollToTopOf, toTopEdge } from '../lib/scroll'
import { VersionRows, focusFirstVersion } from '../components/VersionPicker'
import { findVersions, type Version } from '../lib/versions'
import { useBack } from '../lib/back'
import { ArrowLeft, BookmarkCheck, BookmarkPlus, Check, Clapperboard, Ellipsis, Eye, EyeOff, History, Layers, Loader2, Pin, PinOff, Play, Pencil, Radio, Shuffle, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { useSettings } from '../lib/settings'
import { AddToChannel } from '../components/AddToChannel'
import { getWatchlist, setOnWatchlist, watchItemOf, watchKey } from '../lib/watchlist'
import { doesFocusableExist, setFocus } from '@noriginmedia/norigin-spatial-navigation'
import { Layer } from '../components/Layer'
import { EditInfo } from '../components/EditInfo'
import { EpisodeMenu } from '../components/EpisodeMenu'
import { canEdit } from '../lib/edit'
import { Focusable } from '../components/Focusable'
import { Avatar } from '../components/Avatar'
import { Row } from '../components/Row'
import { moreLikeThis } from '../lib/similar'
import { ExtrasRow } from '../components/ExtrasRow'
import { ClipPopup } from '../components/ClipPopup'
import { firstEpisode, previewSegments, recapSegments, withFile, type Segment } from '../lib/clips'
import {
  backdropPath, posterPath, episodeLabel, getExtras, formatLeft, formatRuntime, getAllLeaves, getChildren, getMetadata, getRelated, getSections, imageUrl, isSpoilerRisk, isWatched, logoPath,
  progressOf, setWatched, type PlexMedia, type PlexServer,
  resolvePlayable,
} from '../lib/plex'

/** On the season buttons, the Episodes heading goes to the top of the screen and the episodes stay underneath it (not the buttons sliding to the bottom). */
const toSeasons = (el: HTMLElement) => { const sec = el.closest('section'); if (sec) toTopEdge(sec) }

function Pill({ children, onEnter, active, focusKey, onArrow }: { children: React.ReactNode; onEnter: () => void; active?: boolean; focusKey?: string; onArrow?: (d: 'left' | 'right' | 'up' | 'down') => boolean | void }) {
  return (
    <Focusable plain focusKey={focusKey} onEnter={onEnter} onArrow={onArrow} onFocus={toSeasons}>
      <div className={`whitespace-nowrap rounded-full px-5 py-2 text-md font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${active ? 'bg-accent text-black' : 'bg-white/8 text-white/70'}`}>{children}</div>
    </Focusable>
  )
}

/** A round button on the page's main row; its name appears underneath while the cursor (or pointer) is on it. */
function IconButton({ focusKey, label, icon, on, onEnter, onArrow }: { focusKey: string; label: string; icon: React.ReactNode; /** Switched on (e.g. it's on your Watchlist). */ on?: boolean; onEnter: () => void; onArrow?: (d: 'left' | 'right' | 'up' | 'down') => boolean | void }) {
  return (
    <Focusable focusKey={focusKey} onEnter={onEnter} onArrow={onArrow} title={label} onFocus={scrollToTopOf} className="relative">
      <div className={`grid size-13 place-items-center rounded-full bg-white/15 transition-all duration-200 group-hover/f:bg-white/25 group-data-[hl=true]/f:scale-105 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${on ? 'text-accent' : ''}`}>{icon}</div>
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-full mt-2 -translate-x-1/2 whitespace-nowrap text-sm font-semibold text-white opacity-0 transition-opacity duration-200 [text-shadow:0_1px_4px_rgba(0,0,0,.9)] group-hover/f:opacity-100 group-data-[hl=true]/f:opacity-100">{label}</div>
    </Focusable>
  )
}

/** A long show (more than 8 seasons) gets one season button that opens a list, with arrows to step to the previous or next season. */
const MANY_SEASONS = 8
function SeasonSelect({ seasons, season, onPick, onArrow }: { seasons: PlexMedia[]; season?: string; onPick: (key: string) => void; onArrow: (d: 'left' | 'right' | 'up' | 'down') => boolean | void }) {
  const [open, setOpen] = useState(false)
  const at = seasons.findIndex((x) => x.ratingKey === season)
  const cur = seasons[at]
  const step = (d: -1 | 1) => { const n = seasons[at + d]; if (n) onPick(n.ratingKey) }
  useEffect(() => { if (open && season) { const t = setTimeout(() => setFocus(`smenu-${season}`), 60); return () => clearTimeout(t) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const round = 'grid size-10 place-items-center rounded-full transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black'
  return (
    <>
      <Focusable plain focusKey="season-prev" onFocus={toSeasons} onEnter={() => step(-1)} onArrow={onArrow} title="Previous season"><div className={`${round} ${at > 0 ? 'bg-white/10' : 'bg-white/5 text-white/65'}`}><ChevronLeft size={20} /></div></Focusable>
      <Focusable plain focusKey="season-select" onFocus={toSeasons} onEnter={() => setOpen(true)} onArrow={onArrow} title="Choose a season">
        <div className="flex items-center gap-2 whitespace-nowrap rounded-full bg-accent px-5 py-2 text-md font-semibold text-black transition-colors group-hover/f:bg-accent/85 group-data-[hl=true]/f:bg-white">{cur?.title ?? 'Seasons'}<ChevronDown size={16} /></div>
      </Focusable>
      <Focusable plain focusKey="season-next" onFocus={toSeasons} onEnter={() => step(1)} onArrow={onArrow} title="Next season"><div className={`${round} ${at >= 0 && at < seasons.length - 1 ? 'bg-white/10' : 'bg-white/5 text-white/65'}`}><ChevronRight size={20} /></div></Focusable>
      {open && (
        <Layer onClose={() => { setOpen(false); setTimeout(() => setFocus('season-select'), 30) }} scrim="bg-black/60 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(360px,92vw)] -translate-x-1/2 -translate-y-1/2">
          <div className="pop rounded-3xl bg-[#17171c]/95 p-2 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
            <div className="px-3.5 pb-2 pt-3 text-lg font-bold">Seasons</div>
            <div className="max-h-[56vh] overflow-y-auto overscroll-contain [scrollbar-width:none]">
              {seasons.map((x) => (
                <Focusable key={x.ratingKey} focusKey={`smenu-${x.ratingKey}`} onEnter={() => { onPick(x.ratingKey); setOpen(false); setTimeout(() => setFocus('season-select'), 30) }} title={x.title}>
                  <div className="flex h-12 items-center gap-3 rounded-xl px-3.5 text-md font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><span className="flex-1">{x.title}</span>{x.ratingKey === season && <Check size={18} />}</div>
                </Focusable>
              ))}
            </div>
          </div>
        </Layer>
      )}
    </>
  )
}

function Episode({ ep, server, spoiler, onReveal, onRevealShow, onPlay, onRecap, onEdit, onMenu, upTo }: { ep: PlexMedia; server: PlexServer; spoiler: boolean; onReveal: () => void; /** Set once this episode has been revealed by hand: offers to unblur the whole show. */ onRevealShow?: () => void; onPlay: (m: PlexMedia) => void; onRecap: (m: PlexMedia) => void; /** Desktop owner only: open the edit window. */ onEdit?: (m: PlexMedia) => void; /** Hold OK / right-click: the episode's menu. */ onMenu: (m: PlexMedia) => void; /** First episode only: where Up goes (the season buttons). */ upTo?: string }) {
  const p = progressOf(ep)
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <Focusable focusKey={`ep-${ep.ratingKey}`} onEnter={() => onPlay(ep)} onLongPress={() => onMenu(ep)} onFocus={(el) => reveal(el)} onArrow={(d) => { if (d === 'up' && upTo) { setFocus(upTo); return false } }}>
          <div className="flex gap-5 rounded-2xl p-3 transition-all duration-200 group-hover/f:bg-white/6 group-data-[hl=true]/f:bg-white/12 group-data-[hl=true]/f:ring-2 group-data-[hl=true]/f:ring-white">
            <div className="relative aspect-video w-[min(280px,32vw)] shrink-0 overflow-hidden rounded-xl bg-surface-2">
              <img src={imageUrl(server, ep.thumb, 560, 315)} alt="" loading="lazy" draggable={false} className={`h-full w-full object-cover transition-all duration-500 ${spoiler ? 'scale-110 blur-lg brightness-90' : ''}`} />
              <div className="absolute inset-0 grid place-items-center bg-black/30 opacity-0 transition-opacity group-hover/f:opacity-100 group-data-[hl=true]/f:opacity-100"><Play size={34} fill="white" /></div>
              {p > 0 && <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25"><div className="h-full bg-accent" style={{ width: `${p * 100}%` }} /></div>}
            </div>
            <div className="min-w-0 flex-1 py-1">
              <div className="flex items-baseline gap-3">
                <span className="text-sm font-bold tabular-nums text-white/65">{ep.index}</span>
                <h4 className="truncate text-base font-bold">{ep.title}</h4>
                {isWatched(ep) && <Check size={16} className="shrink-0 text-accent" />}
                <span className="ml-auto shrink-0 text-sm text-white/70">{p > 0 ? formatLeft(ep) : formatRuntime(ep.duration)}</span>
              </div>
              <p className={`clamp-3 mt-1.5 text-md leading-relaxed text-white/70 transition-all duration-500 ${spoiler ? 'select-none blur-[6px]' : ''}`}>{ep.summary}</p>
            </div>
          </div>
        </Focusable>
      </div>
      {onEdit && (
        <Focusable focusKey={`edit-${ep.ratingKey}`} onEnter={() => onEdit(ep)} title="Edit this episode">
          <div className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Pencil size={16} /></div>
        </Focusable>
      )}
      {!spoiler && (
        <Focusable focusKey={`recap-${ep.ratingKey}`} onEnter={() => onRecap(ep)} title="Recap">
          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-white/10 px-4 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><History size={16} />Recap</div>
        </Focusable>
      )}
      {!spoiler && onRevealShow && (
        <Focusable focusKey={`revealshow-${ep.ratingKey}`} onEnter={onRevealShow} title="Reveal whole show?">
          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-white/12 px-4 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Eye size={16} />Reveal whole show?</div>
        </Focusable>
      )}
      {spoiler && (
        <Focusable onEnter={() => { onReveal(); setTimeout(() => setFocus(`ep-${ep.ratingKey}`), 0) }} title="Click to reveal">
          <div className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-white/12 px-4 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Eye size={16} />Click to reveal</div>
        </Focusable>
      )}
    </div>
  )
}

interface Props { ratingKey: string; server: PlexServer; token: string; /** Land on this episode (its season selected) instead of the Play button. */ focusEpisode?: { season?: string; ep: string }; onClose: () => void; onPlay: (m: PlexMedia, how?: boolean | 'beginning') => void; /** Play a show's episodes in a random order. */ onShuffle: (items: PlexMedia[]) => void; /** Something was edited on the server: reload. */ onEdited: () => void; onOpen: (m: PlexMedia) => void; /** Opens everything on the server with this person. */ onActor: (a: { name: string; id?: string }) => void; onCollection: (title: string, sectionId?: string | number) => void; /** Bumped after playback: watched marks and progress are read again in place (no reload, no flash). */ watchKey?: number }

export function Detail({ ratingKey, server, token, focusEpisode, onClose, onPlay, onShuffle, onEdited, onOpen, onActor, onCollection, watchKey: watchTick = 0 }: Props) {
  const [m, setM] = useState<PlexMedia>()
  const [seasons, setSeasons] = useState<PlexMedia[]>([])
  const [season, setSeason] = useState<string>()
  const [episodes, setEpisodes] = useState<PlexMedia[]>([])
  const [related, setRelated] = useState<PlexMedia[]>([])
  const [watched, setWatchedState] = useState(false)
  const { settings, update } = useSettings()
  const [addToChannel, setAddToChannel] = useState(false)
  const [onList, setOnList] = useState<boolean>()   // undefined until we know (or when this title can't be on a Watchlist)
  const [revealed, setRevealed] = useState<Set<string>>(new Set())
  const [clip, setClip] = useState<{ media: PlexMedia; segments: Segment[]; heading: string; subheading?: string }>()
  const [busy, setBusy] = useState(false)
  // Choosing a quality when a title exists in several versions / libraries.
  const [confirmShow, setConfirmShow] = useState(false)   // "reveal the whole show?" question
  const [ask, setAsk] = useState<'pin' | 'watched'>()   // a yes / no question before pinning or marking watched
  const [toast, setToast] = useState<string>()
  const toastTimer = useRef(0)
  const flash = (msg: string) => { setToast(msg); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(undefined), 3200) }
  useEffect(() => () => clearTimeout(toastTimer.current), [])
  const showKey = m?.type === 'show' ? m.ratingKey : undefined
  const showUnblurred = !!showKey && !!settings.spoilerFreeShows[showKey]   // chosen by you: this show's episodes are never blurred
  const [picker, setPicker] = useState<{ anchor: 'button' | 'modal'; versions: Version[]; title: string }>()
  const closePicker = () => { const a = picker?.anchor; setPicker(undefined); if (a === 'button') setTimeout(() => setFocus('detail-play'), 30) }
  useBack(closePicker, picker?.anchor === 'button')
  // `how`: undefined = the usual (asks about continuing if it is partly watched); true = continue; 'beginning' = start over.
  const pickHow = useRef<boolean | 'beginning' | undefined>(undefined)
  const requestPlay = async (item: PlexMedia, anchor: 'button' | 'modal', how?: boolean | 'beginning') => {
    pickHow.current = how
    const target = await resolvePlayable(server, item).catch(() => null)
    const vs = target ? await findVersions(server, target) : []
    if (vs.length > 1) { setPicker({ anchor, versions: vs, title: target?.title ?? item.title }); if (anchor === 'button') focusFirstVersion('ver') }
    else onPlay(item, how)
  }
  const [epMenu, setEpMenu] = useState<PlexMedia>()   // the episode whose menu is open
  const markEpisode = async (ep: PlexMedia) => {
    const next = !isWatched(ep)
    setEpisodes((l) => l.map((e) => (e.ratingKey === ep.ratingKey ? { ...e, viewCount: next ? Math.max(1, e.viewCount ?? 0) : 0, viewOffset: undefined } : e)))
    await setWatched(server, ep.ratingKey, next).catch(() => {})
    flash(next ? `Marked ${ep.title} as watched` : `Marked ${ep.title} as unwatched`)
  }
  const [extras, setExtras] = useState<PlexMedia[]>([])   // trailers and extras
  const [editing, setEditing] = useState<PlexMedia>()   // the title (or episode) whose details are being edited
  const [shuffleBusy, setShuffleBusy] = useState(false)
  // Every episode of the show (not the specials), in a random order.
  const shuffleShow = async () => {
    if (shuffleBusy) return
    setShuffleBusy(true)
    try { onShuffle((await getAllLeaves(server, ratingKey)).filter((e) => e.parentIndex !== 0)) } catch { onShuffle([]) } finally { setShuffleBusy(false) }
  }
  const pickVersion = (v: Version) => { setPicker(undefined); onPlay(v.media, pickHow.current) }

  useEffect(() => {
    let alive = true
    getMetadata(server, ratingKey).then(async (full) => {
      if (!alive) return
      setM(full); setWatchedState(isWatched(full))
      if (full.type === 'show') {
        const ss = (await getChildren(server, ratingKey)).filter((s) => s.index !== 0 || (full.childCount ?? 0) === 1)
        if (!alive) return
        setSeasons(ss)
        const current = full.OnDeck?.Metadata?.parentRatingKey
        setSeason((ss.find((s) => s.ratingKey === focusEpisode?.season) ?? ss.find((s) => s.ratingKey === current) ?? ss[0])?.ratingKey)
      }
    })
    // ("More like this" is worked out once the title itself has loaded; see below)
    return () => { alive = false }
  }, [ratingKey, server])

  // "More like this": the same collection or series first, then the closest matches, drawn from ALL your libraries of this kind (Plex's own list is the fallback).
  useEffect(() => {
    if (!m || (m.type !== 'movie' && m.type !== 'show')) return
    let alive = true
    const fallback = () => getRelated(server, m.ratingKey)
    getSections(server).then((secs) => moreLikeThis(server, secs, settings.hiddenLibraries, m)).then((r) => (r.length ? r : fallback())).catch(fallback).then((r) => alive && setRelated(r))
    return () => { alive = false }
  }, [m?.ratingKey, server]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!season) return
    let alive = true
    getChildren(server, season).then((e) => alive && setEpisodes(e))
    return () => { alive = false }
  }, [season, server])

  // Back from watching: the page stays as it is while its watched marks and progress are read again behind it.
  const seenTick = useRef(watchTick)
  const seasonRef = useRef(season); seasonRef.current = season
  useEffect(() => {
    if (watchTick === seenTick.current) return
    seenTick.current = watchTick
    let alive = true
    getMetadata(server, ratingKey).then(async (full) => {
      if (!alive) return
      setM(full); setWatchedState(isWatched(full))
      if (full.type === 'show') { const ss = (await getChildren(server, ratingKey)).filter((s) => s.index !== 0 || (full.childCount ?? 0) === 1); if (alive) setSeasons(ss) }   // (a library scan may have added a season)
    }).catch(() => {})
    const s = seasonRef.current
    if (s) getChildren(server, s).then((e) => { if (alive && seasonRef.current === s) setEpisodes(e) }).catch(() => {})
    return () => { alive = false }
  }, [watchTick, server, ratingKey])
  // Asked to land on another episode (the one playback got to): its season, then the episode itself.
  const lastFocusEp = useRef(focusEpisode?.ep)
  useEffect(() => {
    if (!focusEpisode || focusEpisode.ep === lastFocusEp.current) return
    lastFocusEp.current = focusEpisode.ep
    landed.current = false
    if (focusEpisode.season && focusEpisode.season !== seasonRef.current && seasons.some((x) => x.ratingKey === focusEpisode.season)) setSeason(focusEpisode.season)
  }, [focusEpisode, seasons])

  // Land on Play as soon as the page has content — the fastest path to watching.
  useEffect(() => { if (m && !focusEpisode) setTimeout(() => setFocus('detail-play'), 80) }, [m?.ratingKey]) // eslint-disable-line react-hooks/exhaustive-deps -- once: a refresh after watching leaves focus where it is
  // Opened from Continue Watching with "open at that episode": go straight to it once its season's list is in.
  const landed = useRef(false)
  useEffect(() => {
    if (!focusEpisode || landed.current || !episodes.some((e) => e.ratingKey === focusEpisode.ep)) return
    landed.current = true
    setTimeout(() => setFocus(`ep-${focusEpisode.ep}`), 150)
  }, [episodes, focusEpisode])

  useEffect(() => {
    if (!m || (m.type !== 'movie' && m.type !== 'show')) { setExtras([]); return }
    let alive = true
    getExtras(server, m.ratingKey).then((x) => alive && setExtras(x)).catch(() => alive && setExtras([]))
    return () => { alive = false }
  }, [m?.ratingKey, server]) // eslint-disable-line react-hooks/exhaustive-deps
  // Pin to Continue Watching: stays there, started or not, until unpinned.
  const pinned = !!(m && settings.pinned[m.ratingKey])
  const togglePin = () => {
    if (!m) return
    const pins = { ...settings.pinned }
    if (pinned) delete pins[m.ratingKey]; else pins[m.ratingKey] = Math.floor(Date.now() / 1000)
    update({ pinned: pins })
    flash(pinned ? `Unpinned ${m.title} from Continue Watching` : `Pinned ${m.title} to Continue Watching`)
  }
  // Plex Watchlist (kept on Plex's cloud, per account).
  const wKey = m ? watchKey(server, m) : undefined
  useEffect(() => {
    if (!wKey) { setOnList(undefined); return }
    let alive = true
    getWatchlist(token).then((l) => alive && setOnList(l.some((x) => x.key === wKey))).catch(() => alive && setOnList(undefined))
    return () => { alive = false }
  }, [wKey, token])
  const toggleList = async () => {
    if (!m || !wKey) return
    if (onList === undefined) { flash('Couldn’t reach your Watchlist right now.'); return }
    const next = !onList
    setOnList(next)
    try { await setOnWatchlist(token, watchItemOf(wKey, m), next); flash(next ? `Added ${m.title} to your Watchlist` : `Removed ${m.title} from your Watchlist`) }
    catch { setOnList(!next); flash('Couldn’t update your Watchlist. Try again.') }
  }

  const toggleWatched = async () => {
    if (!m) return
    const next = !watched
    setWatchedState(next)
    await setWatched(server, m.ratingKey, next)
    flash(next ? `Marked ${m.title} as watched` : `Marked ${m.title} as unwatched`)
  }

  // Preview: 10s from a random point a few minutes in (a movie, or episode 1 of a show).
  const preview = async () => {
    if (!m || busy) return
    setBusy(true)
    try {
      const target = m.type === 'show' ? await firstEpisode(server, m) : await withFile(server, m)
      if (target) setClip({ media: target, segments: previewSegments(target), heading: m.title, subheading: m.type === 'show' ? `Preview · ${episodeLabel(target) || 'Episode 1'}` : 'Preview' })
    } finally { setBusy(false) }
  }
  // Recap: short snippets spread across one episode (see recapPlan).
  const recap = async (ep: PlexMedia) => {
    const full = await getMetadata(server, ep.ratingKey)   // the full record carries the credits marker the last clip needs
    const segments = recapSegments(full)
    if (segments.length) setClip({ media: full, segments, heading: `${m?.title ?? full.grandparentTitle ?? ''}`, subheading: `Recap · ${episodeLabel(full)} · ${full.title}` })
  }

  const next = m?.type === 'show' ? m.OnDeck?.Metadata : undefined
  const resumeTarget = next ?? (m?.viewOffset ? m : undefined)
  const playLabel = resumeTarget?.viewOffset ? 'Resume' : 'Play'
  // Look for other versions in the background so the picker appears instantly when Play is pressed.
  const playKey = (resumeTarget ?? m)?.ratingKey
  useEffect(() => {
    const it = resumeTarget ?? m
    if (it) resolvePlayable(server, it).then((t) => t && findVersions(server, t)).catch(() => {})
  }, [playKey, server]) // eslint-disable-line react-hooks/exhaustive-deps
  const sub = next ? episodeLabel(next) : ''
  const score = m?.audienceRating ?? m?.rating
  const cast = (m?.Role ?? []).slice(0, 14)
  const minimal = settings.infoStyle === 'minimal'
  const [moreMenu, setMoreMenu] = useState(false)
  // The less-used actions sit behind "More".
  const extraActions = !m ? [] : [
    { id: 'pin', label: pinned ? 'Unpin from Continue Watching' : 'Pin to Continue Watching', icon: pinned ? <PinOff size={20} /> : <Pin size={20} />, run: () => setAsk('pin') },
    ...(settings.tvGuide && (m.type === 'show' || m.type === 'movie') ? [{ id: 'channel', label: 'Add to a TV Guide channel', icon: <Radio size={20} />, run: () => setAddToChannel(true) }] : []),
    ...(canEdit(server) ? [{ id: 'edit', label: 'Edit info', icon: <Pencil size={20} />, run: () => setEditing(m) }] : []),
  ]
  // Down from the buttons goes to the season you're on, and down again to the episode you're up to. (Up from the seasons passes "Part of" on the way back.)
  const seasonKey = seasons.length > MANY_SEASONS ? 'season-select' : `season-${season}`
  const toEpisodes = (d: string) => { if (d === 'down' && m?.type === 'show' && season && doesFocusableExist(seasonKey)) { setFocus(seasonKey); return false } }
  const upNext = episodes.find((e) => e.ratingKey === next?.ratingKey) ?? episodes.find((e) => !isWatched(e)) ?? episodes[0]

  return (
    <Layer onClose={onClose} scrim="bg-bg" className="absolute inset-0 overflow-y-auto overflow-x-hidden">
      {!m ? <div className="grid h-full place-items-center"><div className="skeleton size-14 rounded-full" /></div> : (
        <div className="relative pb-24">
          {minimal
            ? <div aria-hidden className="absolute inset-x-0 top-0 h-[70vh] bg-[radial-gradient(900px_420px_at_18%_0%,color-mix(in_oklab,var(--accent)_16%,transparent),transparent_70%)]" />
            : (
              <div className="absolute inset-x-0 top-0 h-[78vh] min-h-[560px] overflow-hidden">
                <FadeArt src={imageUrl(server, backdropPath(m), BIG_IMAGE.w, BIG_IMAGE.h)} className="object-[50%_20%]" />
                <div className="absolute inset-0 bg-linear-to-r from-bg via-bg/75 via-40% to-bg/10" />
                <div className="absolute inset-0 bg-linear-to-t from-bg via-bg/30 via-45% to-transparent" />
              </div>
            )}

          <div className="relative px-[var(--gutter)] pt-8">
            <Focusable focusKey="detail-back" onEnter={onClose} title="Back" onFocus={scrollToTopOf}>
              <div className="inline-flex h-11 items-center gap-2 rounded-full bg-black/35 pl-3 pr-5 text-sm font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><ArrowLeft size={18} />Back</div>
            </Focusable>

            <div className={minimal ? 'fade-up mt-8 flex items-start gap-10 max-md:flex-col' : 'fade-up mt-[12vh] max-w-[46rem]'}>
              {minimal && <img src={imageUrl(server, posterPath(m), 640, 960)} alt={m.title} draggable={false} className="w-[min(300px,26vw)] shrink-0 rounded-2xl bg-surface object-cover shadow-[0_24px_60px_-20px_rgba(0,0,0,.9)] max-md:w-48" />}
              <div className={minimal ? 'min-w-0 max-w-[50rem] flex-1' : ''}>
              {(() => {
                const name = <h1 className="mb-4 text-[clamp(2.6rem,5.2vw,5rem)] font-extrabold leading-[0.98] tracking-[-0.035em]">{m.title}</h1>
                return logoPath(m) && !minimal
                  ? <FadeLogo key={logoPath(m)} src={imageUrl(server, logoPath(m), 800, 300)} alt={m.title} className="mb-5 h-40 w-[30rem] max-w-full object-contain object-left-bottom">{name}</FadeLogo>
                  : name
              })()}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-md font-medium text-white/85">
                {score ? <span className="flex items-center gap-1 font-bold"><span className="text-accent">★</span>{score.toFixed(1)}</span> : null}
                {m.contentRating && <span className="rounded border border-white/40 px-1.5 py-px text-xs font-semibold">{m.contentRating}</span>}
                {[m.year, m.type === 'show' ? `${m.childCount ?? seasons.length} Season${(m.childCount ?? seasons.length) === 1 ? '' : 's'}` : formatRuntime(m.duration)].filter(Boolean).map((b, i) => <span key={i} className="flex items-center gap-3"><i className="size-1 rounded-full bg-white/40" />{b}</span>)}
              </div>
              {m.tagline && <p className="mt-4 text-lg font-semibold italic text-white/70">{m.tagline}</p>}
              <p className="mt-4 max-w-[40rem] text-base leading-relaxed text-white/80">{m.summary}</p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <div className="relative">
                <Focusable focusKey="detail-play" onEnter={() => (picker ? closePicker() : requestPlay(resumeTarget ?? m, 'button'))} title="Play" onFocus={scrollToTopOf} onArrow={picker ? undefined : toEpisodes}>
                  <div className="flex h-13 items-center gap-2.5 rounded-full prim px-8 text-base font-bold transition-all duration-200 group-hover/f:brightness-110 group-data-[hl=true]/f:scale-105">
                    <Play size={20} fill="currentColor" />{playLabel}{sub && <span className="font-semibold text-black/60">{sub}</span>}
                  </div>
                </Focusable>
                {picker?.anchor === 'button' && (
                  <div data-nopause className="pop absolute left-0 top-full z-30 mt-2 w-[min(24rem,86vw)] rounded-2xl bg-[#17171c]/95 p-1.5 shadow-[0_20px_60px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10 backdrop-blur-xl">
                    <VersionRows prefix="ver" versions={picker.versions} onPick={pickVersion} onUp={closePicker} />
                  </div>
                )}
                </div>
                {m.type === 'show' && <IconButton focusKey="detail-shuffle" label="Shuffle" icon={shuffleBusy ? <Loader2 size={20} className="animate-spin" /> : <Shuffle size={20} />} onEnter={shuffleShow} onArrow={toEpisodes} />}
                {wKey && <IconButton focusKey="detail-watchlist" label={onList ? 'On your Watchlist' : 'Add to Watchlist'} icon={onList ? <BookmarkCheck size={20} /> : <BookmarkPlus size={20} />} on={onList} onEnter={toggleList} onArrow={toEpisodes} />}
                <IconButton focusKey="detail-watched" label={watched ? 'Mark unwatched' : 'Mark watched'} icon={watched ? <EyeOff size={20} /> : <Eye size={20} />} onEnter={() => setAsk('watched')} onArrow={toEpisodes} />
                <IconButton focusKey="detail-preview" label="Preview" icon={busy ? <Loader2 size={20} className="animate-spin" /> : <Clapperboard size={20} />} onEnter={preview} onArrow={toEpisodes} />
                {extraActions.length === 1
                  ? <IconButton focusKey="detail-more" label={extraActions[0].label} icon={extraActions[0].icon} onEnter={extraActions[0].run} onArrow={toEpisodes} />
                  : <IconButton focusKey="detail-more" label="More" icon={<Ellipsis size={22} />} onEnter={() => setMoreMenu(true)} onArrow={toEpisodes} />}
              </div>

              <dl className="mt-12 grid max-w-[40rem] grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                {cast.length > 0 && <><dt className="text-white/65">Starring</dt><dd className="text-white/80">{cast.slice(0, 4).map((c) => c.tag).join(', ')}</dd></>}
                {(m.Genre?.length ?? 0) > 0 && <><dt className="text-white/65">Genres</dt><dd className="text-white/80">{m.Genre!.map((g) => g.tag).join(', ')}</dd></>}
                {m.studio && <><dt className="text-white/65">Studio</dt><dd className="text-white/80">{m.studio}</dd></>}
                {(m.Collection?.length ?? 0) > 0 && (
                  <>
                    <dt className="pt-1.5 text-white/65">Part of</dt>
                    <dd className="flex flex-wrap gap-2">
                      {m.Collection!.map((c, i) => (
                        <Focusable key={c.tag} focusKey={i === 0 ? 'detail-partof' : undefined} onArrow={toEpisodes} onEnter={() => onCollection(c.tag, m.librarySectionID)} title={c.tag}>
                          <div className="flex items-center gap-1.5 rounded-full bg-white/10 px-3.5 py-1.5 text-sm font-semibold text-white/90 transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Layers size={14} className="text-accent group-data-[hl=true]/f:text-black" />{c.tag.replace(/^_+/, '')}</div>
                        </Focusable>
                      ))}
                    </dd>
                  </>
                )}
              </dl>
              </div>
            </div>
          </div>

          {m.type === 'show' && (
            <section className="relative mt-16 px-[var(--gutter)]">
              <div className="mb-5 flex flex-wrap items-center gap-3">
                <h2 className="mr-3 text-row font-bold tracking-tight">Episodes</h2>
                {(() => {
                  const seasonArrow = (d: 'left' | 'right' | 'up' | 'down') => { if (d === 'down' && upNext) { setFocus(`ep-${upNext.ratingKey}`); return false } if (d === 'up') { setFocus(doesFocusableExist('detail-partof') ? 'detail-partof' : 'detail-play'); return false } }
                  return seasons.length > MANY_SEASONS
                    ? <SeasonSelect seasons={seasons} season={season} onPick={setSeason} onArrow={seasonArrow} />
                    : seasons.map((s) => <Pill key={s.ratingKey} focusKey={`season-${s.ratingKey}`} active={s.ratingKey === season} onEnter={() => setSeason(s.ratingKey)} onArrow={seasonArrow}>{s.title}</Pill>)
                })()}
              </div>
              <div className="space-y-1.5">
                {episodes.length === 0 ? Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton h-[130px] rounded-2xl" />)
                  : episodes.map((ep, n) => <Episode key={ep.ratingKey} ep={ep} server={server} onPlay={(e) => requestPlay(e, 'modal')} onRecap={recap} onMenu={setEpMenu} onEdit={canEdit(server) ? setEditing : undefined} upTo={n === 0 && season ? (seasons.length > MANY_SEASONS ? 'season-select' : `season-${season}`) : undefined}
                    spoiler={settings.hideSpoilers && !showUnblurred && isSpoilerRisk(ep) && !revealed.has(ep.ratingKey)}
                    onReveal={() => setRevealed((r) => new Set(r).add(ep.ratingKey))}
                    onRevealShow={settings.hideSpoilers && !showUnblurred && isSpoilerRisk(ep) && revealed.has(ep.ratingKey) ? () => setConfirmShow(true) : undefined} />)}
              </div>
            </section>
          )}

          {cast.length > 0 && (
            <section className="relative mt-14">
              <h2 className="mb-4 px-[var(--gutter)] text-row font-bold tracking-tight">Cast</h2>
              <div className="flex gap-6 overflow-x-auto px-[var(--gutter)] pb-2">
                {cast.map((c) => (
                  <Focusable key={c.tag} onEnter={() => onActor({ name: c.tag, id: c.id != null ? String(c.id) : undefined })} onFocus={(el) => reveal(el, { block: 'center', inline: 'center' })} title={`${c.tag}: everything with them on your server`} className="w-24 shrink-0">
                  <div className="text-center">
                    <div className="relative mx-auto size-20 overflow-hidden rounded-full transition-all group-hover/f:ring-2 group-hover/f:ring-white/60 group-data-[hl=true]/f:scale-105 group-data-[hl=true]/f:ring-4 group-data-[hl=true]/f:ring-white">
                      <Avatar name={c.tag} size={80} />
                      {c.thumb && <img src={imageUrl(server, c.thumb, 160, 160)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" onError={(e) => (e.currentTarget.style.display = 'none')} />}
                    </div>
                    <div className="mt-2 truncate text-sm font-semibold">{c.tag}</div>
                    <div className="truncate text-xs text-white/65">{c.role}</div>
                  </div>
                  </Focusable>
                ))}
              </div>
            </section>
          )}

          {extras.length > 0 && <div className="relative mt-14"><ExtrasRow items={extras} server={server} onPlay={onPlay} /></div>}
          {related.length > 0 && <div className="relative mt-14"><Row title="More like this" items={related} server={server} onSelect={onOpen} /></div>}
        </div>
      )}
      {moreMenu && (
        <Layer onClose={() => { setMoreMenu(false); setTimeout(() => setFocus('detail-more'), 30) }} scrim="bg-black/60" className="absolute left-1/2 top-1/2 w-[min(400px,92vw)] -translate-x-1/2 -translate-y-1/2">
          <div className="pop rounded-3xl bg-[#17171c]/95 p-2 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
            <div className="truncate px-3.5 pb-2 pt-3 text-lg font-bold">{m?.title}</div>
            {extraActions.map((a) => (
              <Focusable key={a.id} focusKey={`more-${a.id}`} onEnter={() => { setMoreMenu(false); setTimeout(a.run, 60) }} title={a.label}>
                <div className="flex h-12 items-center gap-3.5 rounded-xl px-3.5 text-md font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">{a.icon}{a.label}</div>
              </Focusable>
            ))}
          </div>
        </Layer>
      )}
      {ask && m && (() => {
        const yes = ask === 'pin' ? togglePin : toggleWatched
        const q = ask === 'pin'
          ? (pinned ? `Would you like to unpin ${m.title} from your Continue Watching?` : `Would you like to pin ${m.title} to your Continue Watching?`)
          : (watched ? `Would you like to mark ${m.title} as unwatched?` : `Would you like to mark ${m.title} as watched?`)
        const detail = ask === 'pin'
          ? (pinned ? 'It will leave your Continue Watching row unless you are partway through it.' : 'It stays in your Continue Watching row, even if you have not started it, until you unpin it.')
          : (m.type === 'show' ? (watched ? 'Every episode will be marked as unwatched.' : 'Every episode will be marked as watched.') : (watched ? 'Your progress and watch history for it are cleared.' : 'It will show as watched, and leave Continue Watching.'))
        return (
          <Layer onClose={() => setAsk(undefined)} className="absolute left-1/2 top-1/2 w-[min(460px,92vw)] -translate-x-1/2 -translate-y-1/2">
            <div className="pop rounded-3xl bg-[#17171c]/95 p-6 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
              <div className="text-xl font-extrabold leading-snug tracking-tight">{q}</div>
              <div className="mt-2 text-sm text-white/75">{detail}</div>
              <div className="mt-5 flex gap-3">
                <Focusable focusKey="ask-yes" onEnter={() => { setAsk(undefined); void yes() }} title="Yes">
                  <div className="rounded-full prim px-8 py-2.5 font-bold transition-all group-data-[hl=true]/f:scale-105">Yes</div>
                </Focusable>
                <Focusable focusKey="ask-no" onEnter={() => setAsk(undefined)} title="No">
                  <div className="rounded-full bg-white/15 px-8 py-2.5 font-semibold transition-all group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">No</div>
                </Focusable>
              </div>
            </div>
          </Layer>
        )
      })()}
      {toast && <div role="status" className="pop pointer-events-none fixed bottom-10 left-1/2 z-[95] max-w-[min(560px,92vw)] -translate-x-1/2 rounded-full bg-white px-6 py-3 text-center text-sm font-semibold text-black shadow-2xl">{toast}</div>}
      {confirmShow && showKey && (
        <Layer onClose={() => setConfirmShow(false)} className="absolute left-1/2 top-1/2 w-[min(440px,92vw)] -translate-x-1/2 -translate-y-1/2">
          <div className="pop rounded-3xl bg-[#17171c]/95 p-6 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
            <div className="text-xl font-extrabold tracking-tight">Reveal the whole show?</div>
            <div className="mt-2 text-sm text-white/75">This removes the spoiler blur from every episode of {m?.title}, for good. Other shows keep their blur.</div>
            <div className="mt-5 flex gap-3">
              <Focusable onEnter={() => { update({ spoilerFreeShows: { ...settings.spoilerFreeShows, [showKey]: true } }); setConfirmShow(false) }} title="Yes, reveal it all">
                <div className="rounded-full prim px-6 py-2.5 font-bold transition-all group-data-[hl=true]/f:scale-105">Yes, reveal it all</div>
              </Focusable>
              <Focusable onEnter={() => setConfirmShow(false)} title="No">
                <div className="rounded-full bg-white/15 px-6 py-2.5 font-semibold transition-all group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">No</div>
              </Focusable>
            </div>
          </div>
        </Layer>
      )}
      {picker?.anchor === 'modal' && (
        <Layer onClose={() => setPicker(undefined)} className="absolute left-1/2 top-1/2 w-[min(420px,92vw)] -translate-x-1/2 -translate-y-1/2">
          <div className="pop overflow-hidden rounded-3xl bg-[#17171c]/95 p-2 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
            <div className="px-3.5 pb-2 pt-3"><div className="truncate text-base font-bold">{picker.title}</div><div className="text-sm text-white/70">Choose a version to play</div></div>
            <VersionRows prefix="vermodal" versions={picker.versions} onPick={pickVersion} />
          </div>
        </Layer>
      )}
      {epMenu && <EpisodeMenu server={server} ep={epMenu} onClose={() => { const k = epMenu.ratingKey; setEpMenu(undefined); setTimeout(() => setFocus(`ep-${k}`), 60) }} onContinue={() => requestPlay(epMenu, 'modal', true)} onPlay={() => requestPlay(epMenu, 'modal', (epMenu.viewOffset ?? 0) >= 15_000 ? 'beginning' : undefined)} onToggleWatched={() => markEpisode(epMenu)} />}
      {editing && <EditInfo server={server} item={editing} onClose={() => { setEditing(undefined); setTimeout(() => setFocus(editing.type === 'episode' ? `edit-${editing.ratingKey}` : 'detail-more'), 60) }} onSaved={onEdited} />}
      {addToChannel && m && <AddToChannel server={server} items={[m]} channels={settings.channels} onSave={(channels) => update({ channels })} onClose={() => setAddToChannel(false)} />}
      {clip && <ClipPopup key={clip.media.ratingKey + clip.segments.length} server={server} media={clip.media} segments={clip.segments} heading={clip.heading} subheading={clip.subheading} onClose={() => setClip(undefined)} />}
    </Layer>
  )
}
