import { memo, useEffect, useId, useRef, useState } from 'react'
import { revealRow, scrollTo } from '../lib/scroll'
import { LOW_POWER } from '../lib/perf'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { doesFocusableExist, FocusContext, getCurrentFocusKey, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { LandscapeCard, PosterCard } from './Card'
import { Focusable } from './Focusable'
import { setSpot, spotInset } from '../lib/spot'
import { SeasonIcon } from './SeasonIcon'
import type { PlexMedia, PlexServer } from '../lib/plex'
import type { HolidayRowData } from '../lib/holidayEpisodes'
import { HolidayCard, holidayEntries, type HolidayAction } from './HolidayCards'

interface Props {
  title: string
  items: PlexMedia[]
  server: PlexServer
  variant?: 'poster' | 'landscape'
  onSelect: (m: PlexMedia) => void
  /** Seasonal styling for the title (e.g. Spooky Season). */
  themed?: boolean
  /** A short line under the title saying why these are here. */
  subtitle?: string
  /** Personalized row: titles can be dismissed with "Not interested". */
  fromRecs?: boolean
  /** Continue Watching row (gives titles the "Remove from Continue Watching" menu). */
  fromContinue?: boolean
  /** A last tile that opens the full list ("See all 42"). */
  onMore?: () => void
  moreLabel?: string
  /** Focus key that Up jumps to (the top tabs, for the first row on a page). */
  upKey?: string
  /** Focus key that Down jumps to from the last row on a page. */
  downKey?: string
  /** A holiday episodes row: shows with holiday episodes, then Tune In and Explore all. */
  holiday?: HolidayRowData
  /** A lasting name for the row, so the cursor can be put back on the same card after leaving and returning. */
  rowId?: string
  /** The banner at the top follows the cursor: tell it what the cursor is on, and line the row up beneath it. */
  spotlight?: boolean
  onHoliday?: (a: HolidayAction) => void
}

type Dir = 'left' | 'right' | 'up' | 'down'
const cardKey = (row: string, n: number) => `ccard-${row}~${n}`
const PRELOAD = 8   // cards either side of what's on screen whose pictures are fetched ahead

/** What a card asks of its row. One object for the life of the row, so a card is only redrawn when its own title changes. */
interface RowApi { pick: (n: number) => void; at: (n: number, el: HTMLElement) => void; arrow: (n: number, d: Dir) => boolean | void }

const RowCard = memo(function RowCard({ m, n, rowId, near, landscape, server, api, fromRecs, fromContinue }: { m: PlexMedia; n: number; rowId: string; near: boolean; landscape: boolean; server: PlexServer; api: RowApi; fromRecs?: boolean; fromContinue?: boolean }) {
  const nav = { plain: true, near, focusKey: cardKey(rowId, n), onArrow: (d: Dir) => api.arrow(n, d), onEnter: () => api.pick(n), onFocus: (el: HTMLElement) => api.at(n, el), leftEdge: n === 0 }
  return landscape ? <LandscapeCard {...nav} m={m} server={server} /> : <PosterCard {...nav} m={m} server={server} fromRecs={fromRecs} fromContinue={fromContinue} />
})

export function Row({ title, items, server, variant = 'poster', onSelect, themed, subtitle, fromRecs, fromContinue, onMore, moreLabel, upKey, downKey, holiday, onHoliday, rowId: givenId, spotlight }: Props) {
  const auto = useId()
  const rowId = (givenId ?? auto).replace(/["\\~]/g, '')
  const { ref, focusKey } = useFocusable({ saveLastFocusedChild: true, autoRestoreFocus: false })
  const track = useRef<HTMLDivElement>(null)
  const last = useRef(0)   // the card the cursor was last on: coming back to the row lands there

  // On TV boxes a row starts with a dozen cards and grows as you move along it: far less to lay out and paint when moving around Home.
  const [limit, setLimit] = useState(LOW_POWER ? 12 : Infinity)
  const more = () => setLimit((n) => n + 12)
  const landscape = variant === 'landscape'
  const entries = holiday ? holidayEntries(holiday) : undefined
  const hasMore = !!onMore && limit >= items.length
  const count = entries ? entries.length : Math.min(items.length, limit) + (hasMore ? 1 : 0)

  // Which cards are close enough to fetch pictures for. It only changes every few cards, so scrolling a row hardly ever redraws it.
  const [from, setFrom] = useState(0)
  const onScroll = () => {
    const t = track.current; if (!t) return
    const step = (t.children.length > 1 ? (t.children[1] as HTMLElement).offsetLeft - (t.children[0] as HTMLElement).offsetLeft : 0) || 200
    setFrom(Math.floor(t.scrollLeft / step / 4) * 4)
    if (limit < items.length && t.scrollLeft + t.clientWidth * 2 > t.scrollWidth) more()
  }

  // The latest of everything the cards' handlers need, so the handlers themselves never change.
  const now = { items, entries, count, limit, onSelect, onHoliday, onMore, upKey, downKey, spotlight }
  const live = useRef(now); live.current = now
  const held = useRef<{ id?: string; top: number }>({ top: 0 })   // the title under the cursor, and where on the page its row was
  const [api] = useState<RowApi>(() => ({
    pick: (n) => { const { items, entries, onSelect, onHoliday, onMore } = live.current; if (entries) { const e = entries[n]; if (e && !e.loading) onHoliday?.(e.action) } else if (items[n]) onSelect(items[n]); else onMore?.() },
    at: (n, el) => {
      const { items, entries, limit, spotlight } = live.current
      last.current = n
      held.current.id = entries ? undefined : items[n]?.ratingKey
      const section = ref.current as HTMLElement | null
      if (section) section.dataset.last = String(n)
      if (spotlight && !entries && items[n]) setSpot(items[n])
      if (section && track.current) { held.current.top = section.getBoundingClientRect().top + window.scrollY; revealRow(section, track.current, el, spotlight ? spotInset() : 0) }
      if (n >= limit - 5 && limit < items.length) more()
    },
    // The next card is known, so go straight to it instead of having every card on the page measured to find what's nearest.
    arrow: (n, d) => {
      const { count, upKey, downKey } = live.current
      if (d === 'right') { if (n + 1 < count) setFocus(cardKey(rowId, n + 1)); return false }
      if (d === 'left') { if (n === 0) return; setFocus(cardKey(rowId, n - 1)); return false }
      const section = ref.current as HTMLElement | null
      const next = (d === 'up' ? section?.previousElementSibling : section?.nextElementSibling) as HTMLElement | null | undefined
      if (next?.dataset.crow) {
        const id = next.dataset.crow, k = cardKey(id, Number(next.dataset.last ?? 0))
        const go = doesFocusableExist(k) ? k : cardKey(id, 0)
        if (doesFocusableExist(go)) { setFocus(go); return false }
      }
      if (d === 'up' && upKey && doesFocusableExist(upKey)) { setFocus(upKey); return false }
      if (d === 'down' && downKey && doesFocusableExist(downKey)) { setFocus(downKey); return false }
    },
  }))

  // Home is read again behind your back. If that moves the title you're on along its row, the cursor goes with it; if rows appear above, the page does.
  useEffect(() => {
    const n = last.current, id = held.current.id, section = ref.current as HTMLElement | null
    if (!section || getCurrentFocusKey() !== cardKey(rowId, n)) return
    if (id && items[n]?.ratingKey !== id) {
      const to = items.findIndex((m) => m.ratingKey === id)
      if (to >= 0) { if (to >= limit) setLimit(to + 6); else setFocus(cardKey(rowId, to)); return }
      held.current.id = items[n]?.ratingKey   // (it left the row altogether: the one now in its place)
      if (spotlight && items[n]) setSpot(items[n])
    }
    const top = section.getBoundingClientRect().top + window.scrollY
    const card = track.current?.children[n] as HTMLElement | undefined
    if (Math.abs(top - held.current.top) > 2 && card && track.current) { held.current.top = top; revealRow(section, track.current, card, spotlight ? spotInset() : 0) }
  })

  // The row got shorter while the cursor was on its last card (a title was finished or taken off): step back onto what is now the last one.
  useEffect(() => { if (count > 0 && last.current >= count) { const was = cardKey(rowId, last.current); last.current = count - 1; const s = ref.current as HTMLElement | null; if (s) s.dataset.last = String(count - 1); const k = getCurrentFocusKey(); if (k === was || k === focusKey) setFocus(cardKey(rowId, count - 1)) } }, [count]) // eslint-disable-line react-hooks/exhaustive-deps

  const nudge = (dir: -1 | 1) => { const t = track.current; if (t) scrollTo(t, 'x', t.scrollLeft + dir * t.clientWidth * 0.8) }
  const nav = (n: number) => ({ plain: true, focusKey: cardKey(rowId, n), onArrow: (d: Dir) => api.arrow(n, d), onEnter: () => api.pick(n), onFocus: (el: HTMLElement) => api.at(n, el) })
  const visible = landscape ? 6 : 10

  return (
    <FocusContext.Provider value={focusKey}>
      <section ref={ref} data-crow={count ? rowId : undefined} className="group/row relative mb-9">
        <h2 className={`${subtitle ? 'mb-0.5' : 'mb-3'} px-[var(--gutter)] text-row font-bold tracking-tight ${themed ? 'text-accent drop-shadow-[0_0_14px_var(--accent)]' : ''}`}>{themed && <SeasonIcon size={26} className="mr-2 inline-block -translate-y-0.5" />}{title}</h2>
        {subtitle && <p className="mb-3 px-[var(--gutter)] text-sm text-white/65">{subtitle}</p>}
        <div className="relative">
          <div ref={track} onScroll={onScroll} className="relative flex gap-4 overflow-x-auto px-[var(--gutter)] py-5 -my-5">
            {entries?.map((e, n) => <HolidayCard key={e.key} entry={e} row={holiday!} server={server} leftEdge={n === 0} {...nav(n)} />)}
            {!entries && items.slice(0, limit).map((m, n) => <RowCard key={n} m={m} n={n} rowId={rowId} near={n >= from - PRELOAD && n <= from + visible + PRELOAD} landscape={landscape} server={server} api={api} fromRecs={fromRecs} fromContinue={fromContinue} />)}
            {!entries && hasMore && (
              <Focusable {...nav(items.length)} title={moreLabel ?? 'See all'} className="w-[var(--card-w)] shrink-0">
                <div className="grid aspect-[2/3] place-items-center rounded-xl bg-white/[0.06] p-4 text-center ring-1 ring-white/10 transition-all group-hover/f:bg-white/12 group-data-[hl=true]/f:scale-[1.07] group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">
                  <div><div className="text-3xl font-extrabold">→</div><div className="mt-2 font-bold">{moreLabel ?? 'See all'}</div></div>
                </div>
              </Focusable>
            )}
          </div>
          {([-1, 1] as const).map((d) => (
            <button key={d} aria-label={d < 0 ? 'Scroll left' : 'Scroll right'} onClick={() => nudge(d)} tabIndex={-1}
              className={`absolute top-0 z-10 hidden h-[calc(100%-2.6rem)] w-12 items-center justify-center ${d < 0 ? 'bg-linear-to-r' : 'bg-linear-to-l'} from-black/70 to-transparent opacity-0 transition-opacity group-hover/row:opacity-100 md:flex ${d < 0 ? 'left-[var(--rail)]' : 'right-0'}`}>
              {d < 0 ? <ChevronLeft size={30} /> : <ChevronRight size={30} />}
            </button>
          ))}
        </div>
      </section>
    </FocusContext.Provider>
  )
}

export function RowSkeleton({ landscape }: { landscape?: boolean }) {
  return (
    <div className="mb-9">
      <div className="skeleton mb-3 ml-[var(--gutter)] h-6 w-52 rounded" />
      <div className="flex gap-4 overflow-hidden px-[var(--gutter)]">
        {Array.from({ length: 9 }, (_, i) => <div key={i} className={`skeleton shrink-0 rounded-xl ${landscape ? 'aspect-video w-[var(--land-w)]' : 'aspect-[2/3] w-[var(--card-w)]'}`} />)}
      </div>
    </div>
  )
}
