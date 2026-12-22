import { useEffect, useState } from 'react'
import { LOW_POWER } from '../lib/perf'
import { useImgRetry } from '../lib/img'
import { isFast, whenCalm } from '../lib/calm'
import { Check, Pin } from 'lucide-react'
import { Focusable } from './Focusable'
import { CheckMark } from './SelectionBar'
import { useSettings } from '../lib/settings'
import { useItemMenu } from '../lib/itemMenu'
import { backdropPath, episodeLabel, formatLeft, imageUrl, prefetchDetail, isSpoilerRisk, isWatched, posterPath, progressOf, type PlexMedia, type PlexServer } from '../lib/plex'

/** `near`: the cursor is close enough for the picture to be worth fetching. While the cursor is racing along, new pictures wait until it rests. */
function Img({ src, alt, className = '', near = true }: { src: string; alt: string; className?: string; near?: boolean }) {
  const [loaded, setLoaded] = useState(false)
  const [want, setWant] = useState(() => near && !isFast())
  useEffect(() => { if (want || !near) return; return whenCalm(() => setWant(true)) }, [want, near])
  const retry = useImgRetry(want ? src : undefined)
  return (
    <>
      {!loaded && <div className="skeleton absolute inset-0" />}
      {src && want && <img src={retry.src} alt={alt} loading="lazy" decoding="async" draggable={false} onLoad={() => setLoaded(true)} onError={retry.onError}
        className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'} ${className}`} />}
    </>
  )
}

/** Marks a title that's pinned to Continue Watching. */
function PinMark({ m }: { m: PlexMedia }) {
  const { settings } = useSettings()
  if (!settings.pinned[m.ratingKey] && !(m.grandparentRatingKey && settings.pinned[m.grandparentRatingKey])) return null
  return <div className="absolute left-2 top-2 grid size-6 place-items-center rounded-full bg-black/60 text-accent"><Pin size={13} fill="currentColor" /></div>
}

export function Badge({ m }: { m: PlexMedia }) {
  if (isWatched(m)) return <div className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-black/60"><Check size={14} strokeWidth={3} /></div>
  if ((m.type === 'show' || m.type === 'season') && m.leafCount) {
    const left = m.leafCount - (m.viewedLeafCount ?? 0)
    return left > 0 ? <div className="absolute right-2 top-2 min-w-6 rounded-full bg-accent px-1.5 py-0.5 text-center text-xs font-bold text-white [text-shadow:0_1px_2px_rgba(0,0,0,.45)]">{left}</div> : null
  }
  return null
}

function Progress({ p }: { p: number }) {
  return p > 0 ? <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20"><div className="h-full bg-accent" style={{ width: `${p * 100}%` }} /></div> : null
}

// Smaller pictures on weak devices: less to download, decode and hold in memory, and the cards are small on screen anyway.
const POSTER = LOW_POWER ? [240, 360] as const : [360, 540] as const
const LAND = LOW_POWER ? [480, 270] as const : [640, 360] as const

export const focusRing = LOW_POWER
  ? 'transition-transform duration-200 ease-out group-data-[hl=true]/f:scale-[1.07] group-data-[hl=true]/f:shadow-[0_0_0_3px_#fff]'
  : 'transition-[transform,box-shadow] duration-200 ease-out group-data-[hl=true]/f:scale-[1.07] group-data-[hl=true]/f:shadow-[0_18px_40px_-8px_rgba(0,0,0,.8),0_0_0_3px_#fff] group-hover/f:scale-[1.03]'

/** For cards in a row, which works out its own moves and scrolling. */
interface CardNav { onArrow?: (dir: 'left' | 'right' | 'up' | 'down') => boolean | void; plain?: boolean; near?: boolean }

export function PosterCard({ onArrow, plain, near, focusKey, m, server, onEnter, onFocus, leftEdge, fromRecs, fromContinue, onLongPress, onSelect, selecting, checked, extra }: CardNav & { /** Added to the end of the small line under the title (the Watchlist adds a movie's running time). */ extra?: string; m: PlexMedia; server: PlexServer; onEnter: () => void; onFocus: (el: HTMLElement) => void; /** A fixed key, so the cursor can be put back on this title later. */ focusKey?: string; leftEdge?: boolean; fromRecs?: boolean; fromContinue?: boolean; onLongPress?: () => void; /** Adds "Select" to the menu and starts picking several. */ onSelect?: () => void; /** Picking mode: shows a tick, filled when picked. */ selecting?: boolean; checked?: boolean }) {
  const title = m.type === 'episode' ? m.grandparentTitle ?? m.title : m.title
  const sub = (m.type === 'episode' ? `${episodeLabel(m)}` : m.type === 'collection' ? 'Collection' : [m.year, m.type === 'show' ? 'Series' : m.contentRating].filter(Boolean).join(' · ')) + (extra ? ` · ${extra}` : '')
  const openMenu = useItemMenu()
  return (
    <Focusable focusKey={focusKey} onArrow={onArrow} plain={plain} onEnter={onEnter} onLongPress={onLongPress ?? (m.type === 'collection' ? undefined : () => openMenu(m, { fromRecs, fromContinue, onSelect }))} onFocus={(el) => { onFocus(el); prefetchDetail(server, m) }} title={title} leftToRail={leftEdge} className="w-[var(--card-w)] shrink-0">
      <div className={`relative aspect-[2/3] overflow-hidden rounded-xl bg-surface ${focusRing} ${selecting && checked ? 'ring-4 ring-accent' : ''}`}>
        {selecting && <CheckMark checked={!!checked} />}
        <Img key={posterPath(m)} src={imageUrl(server, posterPath(m), POSTER[0], POSTER[1])} alt={title} near={near} />
        <Badge m={m} />
        {m.newSeason && <div className="absolute left-2 top-2 rounded-full bg-accent px-2 py-0.5 text-xs font-extrabold uppercase tracking-wide text-white [text-shadow:0_1px_2px_rgba(0,0,0,.45)]">New · S{m.newSeason.season}</div>}
        <PinMark m={m} />
        <Progress p={progressOf(m)} />
      </div>
      <div className="mt-2.5 px-0.5 opacity-70 transition-opacity group-data-[hl=true]/f:opacity-100 group-hover/f:opacity-100">
        <div className="truncate text-md font-semibold leading-tight">{title}</div>
        <div className="mt-0.5 truncate text-sm text-white/70">{sub}</div>
      </div>
    </Focusable>
  )
}

export function LandscapeCard({ onArrow, plain, near, focusKey, m, server, onEnter, onFocus, leftEdge }: CardNav & { focusKey?: string; m: PlexMedia; server: PlexServer; onEnter: () => void; onFocus: (el: HTMLElement) => void; leftEdge?: boolean }) {
  const isEp = m.type === 'episode'
  const title = isEp ? m.grandparentTitle ?? m.title : m.title
  const sub = isEp ? `${episodeLabel(m)} · ${m.title}` : formatLeft(m) || m.year?.toString()
  const art = isEp ? m.thumb : backdropPath(m) ?? m.thumb
  const { settings } = useSettings()
  const blur = settings.hideSpoilers && isSpoilerRisk(m)
  const openMenu = useItemMenu()
  return (
    <Focusable focusKey={focusKey} onArrow={onArrow} plain={plain} onEnter={onEnter} onLongPress={() => openMenu(m, { fromContinue: true })} onFocus={(el) => { onFocus(el); prefetchDetail(server, m) }} title={title} leftToRail={leftEdge} className="w-[var(--land-w)] shrink-0 snap-start">
      <div className={`relative aspect-video overflow-hidden rounded-xl bg-surface ${focusRing}`}>
        <Img key={art} src={imageUrl(server, art, LAND[0], LAND[1])} alt={title} near={near} className={blur ? 'scale-110 blur-lg brightness-90' : ''} />
        <div className="absolute inset-0 bg-linear-to-t from-black/85 via-black/10 to-transparent" />
        <div className="absolute inset-x-3.5 bottom-3.5">
          <div className="truncate text-md font-bold leading-tight drop-shadow">{title}</div>
          <div className="mt-0.5 truncate text-sm text-white/75">{sub}</div>
        </div>
        <PinMark m={m} />
        <Progress p={progressOf(m)} />
      </div>
      {m.viewOffset ? <div className="mt-2 px-0.5 text-sm text-white/70">{formatLeft(m)}</div> : null}
    </Focusable>
  )
}
