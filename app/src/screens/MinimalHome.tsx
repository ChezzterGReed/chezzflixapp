import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { Film, Info, Play, Tv } from 'lucide-react'
import { FocusContext, doesFocusableExist, getCurrentFocusKey, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { Badge } from '../components/Card'
import { Focusable } from '../components/Focusable'
import { useItemMenu } from '../lib/itemMenu'
import { useFocusedKey } from '../lib/input'
import { scrollTo } from '../lib/scroll'
import { useArtStack } from '../lib/artStack'
import { BIG_IMAGE, LOW_POWER, POSTER_SIZE } from '../lib/perf'
import { useSeason, useSettings } from '../lib/settings'
import { SeasonIcon } from '../components/SeasonIcon'
import { backdropPath, episodeLabel, formatRuntime, getSectionItems, imageUrl, logoPath, posterPath, progressOf, type PlexMedia, type PlexSection, type PlexServer } from '../lib/plex'
import type { AnimeInfo, HomeRow, Tab } from '../lib/homeData'
import { TitleSwap, warmImages } from '../components/TitleSwap'
import { playLabel } from '../components/Hero'
import { MorphLabel } from '../components/MorphLabel'
import { useImgRetry } from '../lib/img'
import { isFast, whenCalm } from '../lib/calm'
import { HolidayCard, holidayEntries, type HolidayAction } from '../components/HolidayCards'
import { pendingFocus, tabDown } from '../lib/layout'

type MRowData = HomeRow & { recs?: boolean; typeTab?: Tab }

const POSTER = POSTER_SIZE
const WIDE = LOW_POWER ? [480, 270] as const : [640, 360] as const
const ROTATE_MS = 8000
const IDLE_MS = 2500   // rows read again in the background wait for the remote to be quiet this long before they're swapped in

// The cursor is kept by row and place in the row (not by which title is there): when Home is read again, you stay where you are.
const cardKey = (row: string, n: number) => `mcard-${row}~${n}`
const titleKey = (row: string) => `mtitle-${row}`
function parseKey(k: string | null | undefined): { row: string; n: number; title: boolean } | undefined {
  if (k?.startsWith('mtitle-')) return { row: k.slice(7), n: 0, title: true }
  if (!k?.startsWith('mcard-')) return undefined
  const at = k.lastIndexOf('~')
  return at < 0 ? undefined : { row: k.slice(6, at), n: Number(k.slice(at + 1)), title: false }
}
const places = new Map<string, number>()   // where the cursor was in each row
const countOf = (r: MRowData) => (r.holiday ? holidayEntries(r.holiday).length : r.items.length)
const hasTitle = (r: MRowData) => !!(r.typeTab || r.seasonal)
const cardIn = (r: MRowData) => cardKey(r.id, Math.max(0, Math.min(places.get(r.id) ?? 0, countOf(r) - 1)))
type Dir = 'left' | 'right' | 'up' | 'down'
const sigOf = (rows: MRowData[]) => rows.map((r) => `${r.id}:${r.title}:${r.seasonal?.total ?? ''}:${r.holiday ? holidayEntries(r.holiday).map((e) => e.key + (e.show?.count ?? '')).join() : ''}:${r.items.map((m) => `${m.ratingKey}.${m.viewOffset ?? 0}.${m.viewCount ?? 0}.${m.newSeason ? 1 : 0}`).join()}`).join('|')

/** Short Movies / TV Shows / Anime rows for the end of Home (the row's name opens the whole section). */
function useTypeRows(server: PlexServer, sections: PlexSection[], anime: AnimeInfo | undefined, enabled: boolean): MRowData[] {
  const [rows, setRows] = useState<MRowData[]>([])
  const sig = sections.map((s) => s.key).join(',') + '|' + (anime?.items.length ?? 0)
  useEffect(() => {
    if (!enabled) { setRows([]); return }
    let alive = true
    const recent = async (type: 'movie' | 'show') => {
      const lists = await Promise.all(sections.filter((s) => s.type === type).map((s) => getSectionItems(server, s.key, 'addedAt:desc', 0, 18).then((r) => r.items).catch(() => [] as PlexMedia[])))
      return lists.flat().sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).slice(0, 18)
    }
    Promise.all([recent('movie'), recent('show')]).then(([movies, shows]) => {
      if (!alive) return
      const out: MRowData[] = []
      if (movies.length) out.push({ id: 'type:movie', title: 'Movies', items: movies, typeTab: 'movie' })
      if (shows.length) out.push({ id: 'type:show', title: 'TV Shows', items: shows, typeTab: 'show' })
      const a = (anime?.items ?? []).slice(0, 18)
      if (a.length) out.push({ id: 'type:anime', title: 'Anime', items: a, typeTab: 'anime' })
      setRows(out)
    })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, sig, enabled])
  return rows
}

function Meta({ m }: { m: PlexMedia }) {
  const score = m.audienceRating ?? m.rating
  const isEp = m.type === 'episode'
  const length = m.type === 'show' ? (m.childCount ? `${m.childCount} Season${m.childCount > 1 ? 's' : ''}` : '') : formatRuntime(m.duration)
  const bits = [m.year, length].filter(Boolean)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-base font-medium text-white/85">
      {isEp && <span className="font-bold text-white">{episodeLabel(m)}</span>}
      {score ? <span className="flex items-center gap-1 font-bold text-white"><span className="text-accent">★</span>{score.toFixed(1)}</span> : null}
      {m.contentRating && <span className="rounded border border-white/40 px-1.5 py-px text-xs font-semibold">{m.contentRating}</span>}
      {bits.map((b, i) => <span key={i} className="flex items-center gap-3">{i > 0 || isEp || score || m.contentRating ? <i className="size-1 rounded-full bg-white/40" /> : null}{b}</span>)}
    </div>
  )
}

/** A full-screen picture that fades in; the bottom fifth is the same picture blurred, so its colours run on past the edge. */
function Backdrop({ src }: { src: string }) {
  return (
    <div className="m-fade absolute inset-0 bg-bg">
      {src && <img src={src} alt="" decoding="sync" draggable={false} className="absolute inset-0 size-full object-cover object-[50%_25%]" />}
      {src && !LOW_POWER && (
        <div className="absolute inset-x-0 bottom-0 h-[26vh] overflow-hidden" style={{ WebkitMaskImage: 'linear-gradient(to top, #000 50%, transparent)', maskImage: 'linear-gradient(to top, #000 50%, transparent)' }}>
          <img src={src} alt="" draggable={false} className="absolute bottom-0 left-0 h-screen w-full object-cover object-[50%_25%]" style={{ filter: 'blur(36px) saturate(1.15)', transform: 'scale(1.12)', transformOrigin: 'bottom' }} />
        </div>
      )}
    </div>
  )
}

// Only as far as needed to keep the card (and a hint of the next one) in view. Racing along a row, the row follows the cursor at once.
function keepInView(t: HTMLElement | null, el: HTMLElement) {
  if (!t) return
  const left = el.offsetLeft - t.scrollLeft, right = left + el.offsetWidth
  const fast = isFast()
  if (left < 56) scrollTo(t, 'x', el.offsetLeft - 56, fast)
  else if (right > t.clientWidth - 140) scrollTo(t, 'x', t.scrollLeft + right - (t.clientWidth - 140), fast)
}

// Memoised: moving the cursor re-draws only the cards whose own props changed (a handful), never the whole screen.
const MCard = memo(function MCard({ m, server, rowId, n, track, wide, near, fromContinue, fromRecs, onPick, onAt, onArrow }: { m: PlexMedia; server: PlexServer; rowId: string; n: number; track: React.RefObject<HTMLDivElement | null>; wide: boolean; near: boolean; fromContinue?: boolean; fromRecs?: boolean; onPick: (m: PlexMedia, fromContinue?: boolean) => void; onAt: (row: string, n: number, title: boolean) => void; onArrow: (row: string, n: number, title: boolean, d: Dir) => boolean }) {
  const openMenu = useItemMenu()
  const art = wide ? (m.type === 'episode' ? m.thumb : backdropPath(m) ?? m.thumb) : posterPath(m)
  const [w, h] = wide ? WIDE : POSTER
  const p = progressOf(m)
  const [loadedArt, setLoaded] = useState<string>()
  const loaded = !!art && loadedArt === art
  // A picture is only asked for once the cursor is close to it, and (while the cursor is racing along) once it has been still for a moment;
  // until then the card is a placeholder you can still land on.
  const [want, setWant] = useState(() => near && !isFast())
  useEffect(() => { if (want || !near) return; return whenCalm(() => setWant(true)) }, [want, near])
  const retry = useImgRetry(art && want ? imageUrl(server, art, w, h) : undefined)
  return (
    <Focusable focusKey={cardKey(rowId, n)} plain onEnter={() => onPick(m, fromContinue)} onFocus={(el) => { onAt(rowId, n, false); keepInView(track.current, el) }} title={m.title} className="shrink-0"
      onLongPress={m.type === 'collection' ? undefined : () => openMenu(m, { fromContinue, fromRecs })}
      onArrow={(d) => onArrow(rowId, n, false, d)}>
      <div className={`relative h-[var(--mh)] overflow-hidden rounded-xl bg-white/8 transition-[transform,box-shadow] duration-200 ease-out group-data-[hl=true]/f:scale-[1.07] group-data-[hl=true]/f:shadow-[0_0_0_3px_#fff,0_18px_40px_-8px_rgba(0,0,0,.8)] ${wide ? 'aspect-video' : 'aspect-[2/3]'}`}>
        {!loaded && <div className="absolute inset-0 grid place-items-center text-white/25">{m.type === 'movie' ? <Film size={40} /> : <Tv size={40} />}</div>}
        {art && want && <img key={art} src={retry.src} alt="" loading="lazy" decoding="async" draggable={false} onLoad={() => setLoaded(art)} onError={retry.onError} className={`absolute inset-0 size-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`} />}
        {m.newSeason && <div className="absolute left-2 top-2 rounded-full bg-accent px-2 py-0.5 text-xs font-extrabold uppercase tracking-wide text-white">New</div>}
        <Badge m={m} />
        {p > 0 && <div className="absolute inset-x-0 bottom-0 h-1.5 bg-white/25"><div className="h-full bg-accent" style={{ width: `${p * 100}%` }} /></div>}
      </div>
    </Focusable>
  )
})

const MRow = memo(function MRow({ row, cur, opacity, server, continueWide, onAt, onArrow, onOpenRow, onPick, onHoliday, themed }: { onHoliday: (a: HolidayAction) => void; themed?: boolean; onPick: (m: PlexMedia, fromContinue?: boolean) => void; row: MRowData; /** Where the cursor is (or last was) in this row. */ cur: number; /** 1 for the row in view, fainter for the one peeking up behind it. */ opacity: number; server: PlexServer; continueWide: boolean; /** The cursor arrived at place `n` of this row. */ onAt: (row: string, n: number, title: boolean) => void; onArrow: (row: string, n: number, title: boolean, d: Dir) => boolean; onOpenRow: (r: MRowData) => void }) {
  const onTitle = row.typeTab || row.seasonal ? () => onOpenRow(row) : undefined
  const { ref, focusKey } = useFocusable({ focusKey: `mrow-${row.id}`, saveLastFocusedChild: true, autoRestoreFocus: false })
  const track = useRef<HTMLDivElement>(null)
  const wide = !!row.continue && continueWide
  return (
    <FocusContext.Provider value={focusKey}>
      <section ref={ref} className="h-[var(--mrow)] shrink-0 transition-opacity duration-300 ease-out" style={{ opacity }}>
        <div className="flex h-[2.7rem] items-center px-[var(--mg)]">
          {onTitle
            ? <Focusable focusKey={titleKey(row.id)} plain onEnter={onTitle} title={row.title} onFocus={() => onAt(row.id, 0, true)} onArrow={(d) => onArrow(row.id, 0, true, d)}>
                <div className="-ml-4 flex items-center gap-1.5 rounded-full px-4 py-1 text-xl font-bold tracking-tight transition-colors group-hover/f:bg-white/15 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">{themed && <SeasonIcon size={24} className="-translate-y-px" />}<span className={themed ? 'text-accent group-data-[hl=true]/f:text-black' : ''}>{row.title}</span>{row.seasonal && <span className="ml-1 text-sm font-semibold text-white/70 group-data-[hl=true]/f:text-black/60">See all {row.seasonal.total}</span>}<span className="text-white/70 group-data-[hl=true]/f:text-black/60">›</span></div>
              </Focusable>
            : <h2 className={`flex items-center gap-1.5 text-xl font-bold tracking-tight ${themed ? 'text-accent' : 'text-white/90'}`}>{themed && <SeasonIcon size={24} className="-translate-y-px" />}{row.title}</h2>}
        </div>
        <div ref={track} className="m-hide-scroll flex gap-4 overflow-x-auto px-[var(--mg)] py-4 -my-1">
          {row.holiday && holidayEntries(row.holiday).map((e, n) => (
            <HolidayCard key={n} entry={e} row={row.holiday!} server={server} minimal focusKey={cardKey(row.id, n)}
              onArrow={(d) => onArrow(row.id, n, false, d)}
              onEnter={() => onHoliday(e.action)}
              onFocus={(el) => { onAt(row.id, n, false); keepInView(track.current, el) }} />
          ))}
          {!row.holiday && row.items.map((m, n) => (
            <MCard key={n} m={m} server={server} rowId={row.id} n={n} track={track} wide={wide} near={Math.abs(n - cur) <= 8} fromContinue={row.continue} fromRecs={row.recs} onPick={onPick} onAt={onAt} onArrow={onArrow} />
          ))}
        </div>
      </section>
    </FocusContext.Provider>
  )
})

interface Props {
  server: PlexServer
  /** Libraries switched on for this profile (for the Movies / TV Shows rows). */
  sections: PlexSection[]
  anime?: AnimeInfo
  tab: Tab
  hero?: PlexMedia[]
  rows: MRowData[] | undefined
  rotate: boolean
  onPlay: (m: PlexMedia, fromContinue?: boolean) => void
  onOpen: (m: PlexMedia) => void
  onType: (tab: Tab) => void
  /** Opens a seasonal list in full. */
  onSeasonal: (id: string) => void
  onHoliday: (a: HolidayAction) => void
  continueWide: boolean
}

/** The Minimal look: the picture fills the screen, the title and details sit over it, and one row at a time runs along the bottom. */
export function MinimalHome({ server, sections, anime, tab, hero, rows, rotate, onPlay, onOpen, onType, onSeasonal, onHoliday, continueWide }: Props) {
  const { settings } = useSettings()
  const season = useSeason()
  const key = useFocusedKey()
  const typeRows = useTypeRows(server, sections, anime, tab === 'all' && settings.minimalTypeRows)
  const incoming: MRowData[] = rows ? [...rows, ...typeRows] : []
  const incomingRef = useRef(incoming); incomingRef.current = incoming
  const [held, setHeld] = useState<MRowData[]>(incoming)   // the rows on screen
  const [hi, setHi] = useState(0)
  const [at, setAt] = useState<{ row: string; n: number }>()   // where the cursor is (or last was) in the rows
  const [toHero, setToHero] = useState(false)   // heading up to the banner: its buttons are put back on screen first
  // Whether the view is down in the rows. The tabs don't change it: going up to them leaves the screen as it was.
  const [rowsMode, setRowsMode] = useState(false)
  const lastRow = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!key) return
    if (key.startsWith('mcard-') || key.startsWith('mtitle-') || key === 'mprofile') { setRowsMode(true); if (key !== 'mprofile') lastRow.current = key }
    else if (key.startsWith('hero-')) setRowsMode(false)
  }, [key])
  const lastPress = useRef(0)
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key.startsWith('Arrow')) lastPress.current = Date.now() }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [])
  // Home is read again behind your back (and fills in bit by bit at start): while you're moving through the rows, the new version waits until the remote is quiet.
  const sig = sigOf(incoming)
  const inRowsRef = useRef(false); inRowsRef.current = !!parseKey(key)
  useEffect(() => {
    let t = 0
    const apply = () => {
      const wait = IDLE_MS - (Date.now() - lastPress.current)
      if (inRowsRef.current && wait > 0) { t = window.setTimeout(apply, wait); return }
      setHeld(incomingRef.current)
    }
    apply()
    return () => clearTimeout(t)
  }, [sig])
  const all = held.length ? held : incoming
  const allRef = useRef(all); allRef.current = all
  const lastActive = useRef(0)
  const found = at ? all.findIndex((r) => r.id === at.row) : -1
  const active = !at ? 0 : found >= 0 ? found : Math.max(0, Math.min(lastActive.current, all.length - 1))
  lastActive.current = active
  const seenRow = at ? all[active] : undefined
  const seenNow = seenRow?.items[Math.min(at!.n, seenRow.items.length - 1)]   // the title under the cursor
  // While the cursor is racing along, the picture and details stay on the last title it rested on; they follow once it has been still for half a second.
  const [settled, setSettled] = useState<PlexMedia>()
  useEffect(() => { if (seenNow) return whenCalm(() => setSettled(seenNow)) }, [seenNow])
  const seen = isFast() && settled ? settled : seenNow
  // The row in view always follows the cursor, even if that card's own focus callback didn't run in time.
  useEffect(() => { const p = parseKey(key); if (p) setAt((a) => (a?.row === p.row && (p.title || a.n === p.n) ? a : { row: p.row, n: p.title ? places.get(p.row) ?? 0 : p.n })) }, [key])
  // A re-read that moves the title you're on along its row takes the cursor with it (it follows the title, not the position).
  const under = useRef<{ row: string; id: string } | undefined>(undefined)
  useEffect(() => { const p = parseKey(key); const r = p && !p.title ? allRef.current.find((x) => x.id === p.row) : undefined; const id = r && !r.holiday ? r.items[p!.n]?.ratingKey : undefined; if (p) under.current = id ? { row: p.row, id } : undefined }, [key])
  useEffect(() => {
    const u = under.current, p = parseKey(getCurrentFocusKey())
    if (!u || !p || p.title || p.row !== u.row) return
    const r = all.find((x) => x.id === u.row)
    if (!r || r.holiday || r.items[p.n]?.ratingKey === u.id) return
    const to = r.items.findIndex((m) => m.ratingKey === u.id)
    if (to < 0) return
    const t = setTimeout(() => setFocus(cardKey(u.row, to)), 30)
    return () => clearTimeout(t)
  }, [held]) // eslint-disable-line react-hooks/exhaustive-deps
  // If the spot the cursor was on is gone after a re-read (a shorter row, a row that left), it moves to the nearest one.
  useEffect(() => {
    const p = parseKey(lastRow.current)
    const k = getCurrentFocusKey()
    if (!p || !all.length || (k && k !== 'SN:ROOT' && !parseKey(k))) return
    const r = all.find((x) => x.id === p.row)
    if (r && (p.title ? hasTitle(r) : p.n < countOf(r))) return
    const to = r ?? all[Math.min(lastActive.current, all.length - 1)]
    const t = setTimeout(() => setFocus(cardKey(to.id, Math.max(0, Math.min(p.n, countOf(to) - 1)))), 60)
    return () => clearTimeout(t)
  }, [held]) // eslint-disable-line react-hooks/exhaustive-deps
  const onAt = useCallback((row: string, n: number, title: boolean) => { if (!title) places.set(row, n); setAt({ row, n: title ? places.get(row) ?? 0 : n }) }, [])
  // What the rows are handed never changes identity, so moving the cursor doesn't re-draw rows that haven't changed.
  const live = useRef({ onType, onSeasonal, onHoliday })
  live.current = { onType, onSeasonal, onHoliday }
  const stableHoliday = useCallback((a: HolidayAction) => live.current.onHoliday(a), [])
  const openRow = useCallback((r: MRowData) => { if (r.typeTab) live.current.onType(r.typeTab); else if (r.seasonal) live.current.onSeasonal(r.seasonal.id) }, [])
  const inRows = !toHero && rowsMode
  const hasHero = !!hero?.length
  const heroItem = hasHero ? hero![hi % hero!.length] : undefined
  const shown = inRows ? seen ?? heroItem : heroItem ?? seen ?? all[0]?.items[0]
  const heroMode = !inRows && hasHero
  function firstCard() { const r = allRef.current[0]; return r && doesFocusableExist(cardIn(r)) ? cardIn(r) : undefined }
  const pick = (m: PlexMedia, c?: boolean) => (m.type === 'collection' ? onOpen(m) : onPlay(m, c))
  const pickRef = useRef(pick); pickRef.current = pick
  const stablePick = useCallback((m: PlexMedia, c?: boolean) => pickRef.current(m, c), [])

  // Back at the top (banner, tabs): the first row is the one in view again.
  useEffect(() => { if (key && key.startsWith('hero-')) setToHero(false) }, [key])
  useEffect(() => { if (key && key.startsWith('hero-')) setAt(undefined) }, [key])
  // Down from a tab: back to where the cursor was (the banner's button, or the card it was on).
  useEffect(() => {
    tabDown.fn = () => {
      if (rowsMode && lastRow.current && doesFocusableExist(lastRow.current)) return lastRow.current
      return doesFocusableExist('hero-play') ? 'hero-play' : firstCard()
    }
    return () => { tabDown.fn = null }
  }, [rowsMode, hero])

  // The recommended titles take turns while the cursor isn't down in the rows.
  useEffect(() => {
    if (!hasHero || hero!.length < 2 || !rotate || inRows) return
    const t = setTimeout(() => { if (!document.documentElement.dataset.nativeVideo) setHi((n) => (n + 1) % hero!.length) }, ROTATE_MS)
    return () => clearTimeout(t)
  }, [hi, hasHero, hero, rotate, inRows])

  // The picture crossfades, once the new one is ready.
  const stack = useArtStack(shown ? imageUrl(server, backdropPath(shown) ?? shown.thumb, BIG_IMAGE.w, BIG_IMAGE.h) : undefined)

  // What is likely to be shown next is fetched ahead: the next recommended title, or the names either side of the cursor.
  const logoOf = (x?: PlexMedia) => (x && x.type !== 'episode' && logoPath(x) ? imageUrl(server, logoPath(x), 800, 300) : undefined)
  const nextHero = heroMode && hero!.length > 1 ? hero![(hi + 1) % hero!.length] : undefined
  const near = heroMode
    ? [nextHero && imageUrl(server, backdropPath(nextHero) ?? nextHero.thumb, BIG_IMAGE.w, BIG_IMAGE.h), logoOf(nextHero)]
    : [logoOf(seenRow?.items[(at?.n ?? 0) + 1]), logoOf(seenRow?.items[(at?.n ?? 0) - 1])]
  useEffect(() => whenCalm(() => warmImages(...near)), near) // eslint-disable-line react-hooks/exhaustive-deps

  // Land the cursor on something once there's something to land on (the banner's Play button when there is one, so it has been worked out first).
  const readyRows = !!rows, heroKnown = hero !== undefined
  useEffect(() => {
    if (!readyRows) return
    const land = () => {
      if (pendingFocus.key) { setTimeout(land, 2600); return }   // coming back to this screen: the cursor is being put back where it was
      const k = getCurrentFocusKey()
      if (k && k !== 'SN:ROOT' && k !== 'MAIN' && doesFocusableExist(k)) return
      setFocus(doesFocusableExist('hero-play') ? 'hero-play' : firstCard() ?? 'MAIN')
    }
    const t = setTimeout(land, heroKnown ? 120 : 3000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyRows, heroKnown, tab])

  const toTop = () => { setFocus(tab === 'trending' ? 'mtab-trending' : 'mtab-home'); return false }
  const toRows = () => { const k = firstCard(); if (k) setFocus(k); return false }
  const upFromFirstRow = () => {
    if (!hasHero) return toTop()
    setToHero(true); setTimeout(() => setFocus('hero-play'), 40)
    return false
  }
  // Moving about the rows follows fixed rules (not "whatever is nearest", which goes astray while rows slide and scroll):
  // Left / Right step along the row; Down goes to the next row; Up goes to the row's own name when it opens something, otherwise to the row above.
  const onArrow = (rowId: string, n: number, title: boolean, d: Dir) => {
    const list = allRef.current, i = list.findIndex((r) => r.id === rowId), r = list[i]
    if (!r) return false
    const go = (k: string) => { if (doesFocusableExist(k)) setFocus(k) }
    const above = () => { if (i === 0) upFromFirstRow(); else go(cardIn(list[i - 1])) }
    if (title) { if (d === 'down') go(cardIn(r)); else if (d === 'up') above() }
    else if (d === 'left') { if (n > 0) go(cardKey(rowId, n - 1)) }
    else if (d === 'right') { if (n < countOf(r) - 1) go(cardKey(rowId, n + 1)) }
    else if (d === 'down') { if (i < list.length - 1) go(cardIn(list[i + 1])) }
    else if (hasTitle(r)) go(titleKey(rowId))
    else above()
    return false
  }

  const arrowRef = useRef(onArrow); arrowRef.current = onArrow
  const stableArrow = useCallback((r: string, n: number, t: boolean, d: Dir) => arrowRef.current(r, n, t, d), [])

  const m = shown
  const isEp = m?.type === 'episode'
  const title = m ? (isEp ? m.grandparentTitle ?? m.title : m.title) : ''
  const long = title.length > 28 ? 1 : 0

  return (
    <div className="fixed inset-0 overflow-hidden bg-bg" style={{ ['--mh' as string]: 'clamp(150px, 22vh, 240px)', ['--mrow' as string]: 'calc(clamp(150px, 22vh, 240px) + 4.3rem)', ['--mg' as string]: '56px' }}>
      {stack.map((s) => <Backdrop key={s} src={s} />)}
      <div className="absolute inset-0 bg-linear-to-r from-black/75 via-black/25 via-45% to-transparent" />
      {heroMode && m?.holidaySlide && <div key={`wash-${m.ratingKey}`} className="m-fade absolute inset-0 bg-[radial-gradient(ellipse_at_15%_85%,color-mix(in_srgb,var(--accent)_38%,transparent),transparent_60%)]" />}
      <div className="absolute inset-x-0 bottom-0 h-[34vh] bg-linear-to-t from-black/60 to-transparent" />
      <div className="absolute inset-x-0 top-0 h-36 bg-linear-to-b from-black/55 to-transparent" />

      <div className="relative flex h-full flex-col justify-end">
        <div className="flex-1" />
        {m && (
          <div className="mb-7 max-w-[min(820px,62vw)] px-[var(--mg)]">
           <TitleSwap id={m.ratingKey} logo={logoOf(m)} enter="m-fade">{(logo) => <>
            {heroMode && m.newSeason && <div className="mb-3 inline-flex rounded-full bg-accent px-3.5 py-1 text-sm font-extrabold uppercase tracking-[0.04em] text-white">New Season</div>}
            {heroMode && m.holidaySlide && <div className="mb-3 inline-flex rounded-full bg-accent px-3.5 py-1 text-sm font-extrabold uppercase tracking-[0.04em] text-white [text-shadow:0_1px_2px_rgba(0,0,0,.4)]">{m.holidaySlide.label}</div>}
            {logo
              ? <img src={logo} decoding="sync" alt={title} className={`mb-4 object-contain drop-shadow-2xl ${heroMode && (m.newSeason || m.holidaySlide) ? 'max-h-32 max-w-[26rem] object-left' : 'h-32 w-[26rem] object-left-bottom'}`} />
              : <h1 className={`mb-3 text-balance font-extrabold leading-[1.02] tracking-[-0.03em] drop-shadow-2xl ${long ? 'text-[clamp(2rem,3.6vw,3.4rem)]' : 'text-[clamp(2.4rem,4.6vw,4.4rem)]'}`}>{title}</h1>}
            {isEp && <div className="mb-1.5 text-lg font-semibold text-white/90">{m.title}</div>}
            <Meta m={m} />
            {settings.showInfo && <p className="clamp-2 mt-3 min-h-[3.25em] max-w-[36rem] text-base leading-relaxed text-white/75">{m.summary}</p>}
           </>}</TitleSwap>
            {heroMode && (
              <div className="mt-6 flex items-center gap-3">
                <Focusable focusKey="hero-play" onEnter={() => onPlay(m)} title="Play" onArrow={(d) => { if (d === 'up') return toTop(); if (d === 'down') return toRows(); if (d === 'left') return false }}>
                  <div className="flex h-13 items-center gap-2.5 whitespace-nowrap rounded-full prim px-8 text-base font-bold transition-all duration-200 group-data-[hl=true]/f:scale-105"><Play size={20} fill="currentColor" className="shrink-0" /><MorphLabel text={playLabel(m)} /></div>
                </Focusable>
                <Focusable focusKey="hero-info" onEnter={() => onOpen(m)} title="More info" onArrow={(d) => { if (d === 'up') return toTop(); if (d === 'down') return toRows() }}>
                  <div className="flex h-13 items-center gap-2.5 whitespace-nowrap rounded-full bg-white/18 px-7 text-base font-semibold transition-all duration-200 group-data-[hl=true]/f:scale-105 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Info size={20} className="shrink-0" /><MorphLabel text={m.holidaySlide ? m.holidaySlide.explore : 'More info'} /></div>
                </Focusable>
                {hero!.length > 1 && (
                  <div className="ml-3 flex items-center">
                    {hero!.map((it, n) => (
                      <Focusable key={it.ratingKey} focusKey={`hero-dot-${n}`} onEnter={() => setHi(n)} onFocus={() => setHi(n)} title={`Show ${it.title}`} onArrow={(d) => { if (d === 'up') return toTop(); if (d === 'down') return toRows() }}>
                        <div className="grid size-8 place-items-center" aria-current={n === hi % hero!.length}>
                          <span className={`block rounded-full transition-all duration-300 group-data-[hl=true]/f:scale-150 group-data-[hl=true]/f:bg-white ${n === hi % hero!.length ? 'size-3 bg-accent shadow-[0_0_12px_var(--accent)]' : 'size-2 bg-white/45'}`} />
                        </div>
                      </Focusable>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* One row in full, the top of the next peeking up behind it */}
        <div className="h-[calc(var(--mrow)+4.2rem)] shrink-0 overflow-hidden">
          {!rows
            ? <div className="flex gap-4 px-[var(--mg)] pt-12">{Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton h-[var(--mh)] aspect-[2/3] shrink-0 rounded-xl" />)}</div>
            : (
              <div className="ease-out" style={{ transform: `translateY(calc(var(--mrow) * ${-active}))`, transition: `transform ${isFast() ? 90 : LOW_POWER ? 240 : 380}ms ease-out` }}>
                {all.length === 0 && <p className="px-[var(--mg)] pt-10 text-white/70">Nothing to show here yet.</p>}
                {all.map((r, i) => {
                  const rel = i - active
                  return <MRow key={r.id} onHoliday={stableHoliday} row={r} cur={at?.row === r.id ? at.n : places.get(r.id) ?? 0} opacity={rel < 0 ? 0 : rel === 0 ? 1 : rel === 1 ? 0.5 : 0} server={server} continueWide={continueWide}
                    onPick={stablePick} onAt={onAt} onArrow={stableArrow} onOpenRow={openRow}
                    themed={!!r.holiday || !!r.seasonal || (season === 'halloween' && r.title === 'Spooky Season')} />
                })}
              </div>
            )}
        </div>
      </div>
    </div>
  )
}
