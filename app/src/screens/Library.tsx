import { useTitleSelection } from '../components/Bulk'
import { AlphaRail, alphaOf } from '../components/AlphaRail'
import { useGridNav } from '../lib/gridNav'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { reveal } from '../lib/scroll'
import { Layers, Loader2, Shuffle, SlidersHorizontal } from 'lucide-react'
import { PosterCard } from '../components/Card'
import { BarButton, FilterChip, SortButton } from '../components/SortBar'
import { FilterPanel, type LibGenre } from '../components/FilterPanel'
import { orderByNewestEpisode } from '../lib/newSeason'
import { getAllSectionItems, getCollections, getFirstCharacters, getGenres, getSectionItems, getYears, isWatched, type PlexCollectionRef, type PlexGenre, type PlexMedia, type PlexSection, type PlexServer, type SortKey } from '../lib/plex'
import { useSettings } from '../lib/settings'
import { pendingFocus } from '../lib/layout'
import { doesFocusableExist, setFocus } from '@noriginmedia/norigin-spatial-navigation'

const PAGE = 120

/** Collapse a library into collection tiles: one tile per collection, plus every title that isn't in one. */
const stripArticle = (t: string) => t.replace(/^(the|a|an)\s+/i, '')
const sortKey = (m: PlexMedia) => ((m as { titleSort?: string }).titleSort || stripArticle(m.title)).toLowerCase()
function groupByCollection(items: PlexMedia[], cols: PlexCollectionRef[], sort?: string): PlexMedia[] {
  // Collections named with a leading underscore (e.g. "_Trending Movies") are housekeeping lists, not groupings.
  const real = new Map(cols.filter((c) => !c.title.startsWith('_')).map((c) => [c.title, c]))
  const seen = new Set<string>()
  const out: PlexMedia[] = []
  for (const m of items) {
    const tag = (m.Collection ?? []).map((t) => t.tag).find((t) => real.has(t))
    if (!tag) { out.push(m); continue }
    if (seen.has(tag)) continue
    seen.add(tag)
    const c = real.get(tag)!
    // The tile is filed under the collection's own name (a "Sex and the City" collection goes among the S's, not under its first show).
    out.push({ ratingKey: c.ratingKey, type: 'collection', title: c.title, thumb: c.thumb, titleSort: stripArticle(c.title) } as PlexMedia)
  }
  // In an A-Z (or Z-A) order the tiles are put in their place by name (the titles keep the server's order); in the other orders a tile sits where its first title falls.
  if (sort === 'titleAsc' || sort === 'titleDesc') {
    const dir = sort === 'titleAsc' ? 1 : -1
    const cmp = (a: PlexMedia, b: PlexMedia) => dir * sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true, sensitivity: 'base' })
    const titles = out.filter((m) => m.type !== 'collection'), tiles = out.filter((m) => m.type === 'collection').sort(cmp)
    const merged: PlexMedia[] = []
    let t = 0
    for (const m of titles) { while (t < tiles.length && cmp(tiles[t], m) <= 0) merged.push(tiles[t++]); merged.push(m) }
    while (t < tiles.length) merged.push(tiles[t++])
    return merged
  }
  return out
}

interface Props {
  server: PlexServer; token: string; section: PlexSection
  onOpen: (m: PlexMedia) => void
  /** Play everything in the list (with its filters) in a random order. */
  onShuffle: (items: PlexMedia[]) => void
  onBrowse: (kind: 'collections') => void
  onCollection: (c: { ratingKey: string; title: string }) => void
  /** Bumped when a library scan finishes: what's listed is read again in place. */
  scanned?: number
}

export function Library({ server, token, section, onOpen, onShuffle, onBrowse, onCollection, scanned = 0 }: Props) {
  const { settings, update } = useSettings()
  const sel = useTitleSelection(server, token)
  const collapse = !!settings.collapseCollections[section.key]
  const unwatched = !!settings.unwatchedOnly[section.key]
  // The sort order and year are kept per library, for next time (and on the person's other devices).
  const saved = settings.libView?.[section.key]
  const [sort, setSortState] = useState<SortKey>((saved?.sort as SortKey) ?? 'titleAsc')
  const [year, setYearState] = useState<number | undefined>(saved?.year)
  const [genre, setGenreState] = useState<LibGenre | undefined>(saved?.genre)
  const view = { sort, year, genre }
  const remember = (v: Partial<typeof view>) => ({ libView: { ...settings.libView, [section.key]: { ...view, ...v } } })
  const setSort = (s: SortKey) => { setSortState(s); update(remember({ sort: s })) }
  const setYear = (y?: number) => { setYearState(y); update(remember({ year: y })) }
  const setGenre = (g?: LibGenre) => { setGenreState(g); update(remember({ genre: g })) }
  const setUnwatched = (v: boolean) => update({ unwatchedOnly: { ...settings.unwatchedOnly, [section.key]: v } })
  const active = (unwatched ? 1 : 0) + (genre ? 1 : 0) + (year !== undefined ? 1 : 0)
  const clearFilters = () => { setYearState(undefined); setGenreState(undefined); update({ ...remember({ year: undefined, genre: undefined }), unwatchedOnly: { ...settings.unwatchedOnly, [section.key]: false } }) }
  const [filtering, setFiltering] = useState(false)
  const [genres, setGenres] = useState<PlexGenre[]>([])
  useEffect(() => { getGenres(server, section.key).then(setGenres).catch(() => {}) }, [server, section.key, scanned])
  const [years, setYears] = useState<number[]>([])
  const [items, setItems] = useState<PlexMedia[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  // Only the rows near the screen exist in the page (a big library is thousands of posters; drawing them all makes every key press slow).
  // The rows above and below are empty space of the right height, so the scroll bar, scrolling and the letter jump all behave as if everything were there.
  const grid = useRef<HTMLDivElement>(null)
  const [geo, setGeo] = useState({ cols: 6, pitch: 340 })   // columns, and the height of a row including the gap below it (measured once rows exist)
  const [win, setWin] = useState({ first: 0, last: 7 })      // the rows that are drawn
  const focusRow = useRef(-1)
  const rowsTotal = Math.ceil(items.length / geo.cols)
  const place = useCallback(() => {
    const g = grid.current
    if (!g) return
    const top = g.getBoundingClientRect().top + window.scrollY
    const buf = window.innerHeight * 1.1
    let first = Math.floor((window.scrollY - buf - top) / geo.pitch), last = Math.ceil((window.scrollY + window.innerHeight + buf - top) / geo.pitch)
    const f = focusRow.current   // the cursor's neighbours are always there (if the scrolling hasn't caught up with the cursor yet, draw around the cursor)
    if (f >= 0) { if (f >= first + 1 && f <= last - 1) { first = Math.min(first, f - 4); last = Math.max(last, f + 4) } else { first = f - 8; last = f + 8 } }
    first = Math.max(0, first); last = Math.max(first + 1, last)
    setWin((w) => (w.first === first && w.last === last ? w : { first, last }))
  }, [geo.pitch])
  useEffect(() => {
    let raf = 0
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place) }
    window.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on)
    place()
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', on); window.removeEventListener('resize', on) }
  }, [place])
  // Measure the real number of columns and row height from what is drawn.
  const measure = useCallback(() => {
    const g = grid.current
    const cell = g?.querySelector<HTMLElement>('[data-grid-cell]')
    if (!g || !cell) return
    const cs = getComputedStyle(g)
    const cols = Math.max(1, cs.gridTemplateColumns.split(' ').filter(Boolean).length)
    const pitch = Math.round(cell.offsetHeight + (parseFloat(cs.rowGap) || 0))
    setGeo((o) => (o.cols === cols && Math.abs(o.pitch - pitch) < 2 ? o : { cols, pitch }))
  }, [])
  useLayoutEffect(() => { measure() }, [measure, items.length, win.first, win.last])
  useEffect(() => { const g = grid.current; if (!g) return; const ro = new ResizeObserver(measure); ro.observe(g); return () => ro.disconnect() }, [measure])
  useEffect(() => { setWin({ first: 0, last: 7 }); focusRow.current = -1; window.scrollTo({ top: 0, behavior: 'instant' }) }, [section.key, sort, year, collapse, unwatched, genre?.key])
  /** Scroll so the title at `index` is in the middle of the screen and drawn (the cursor can then be put on it). */
  const showIndex = useCallback((index: number) => {
    const g = grid.current
    if (!g || index < 0) return
    const row = Math.floor(index / geo.cols)
    focusRow.current = row
    window.scrollTo({ top: Math.max(0, g.getBoundingClientRect().top + window.scrollY + row * geo.pitch - window.innerHeight / 3), behavior: 'instant' })
    place()
  }, [geo, place])
  const focusItem = useCallback((m: PlexMedia, tries = 0) => {
    const k = `card-${m.ratingKey}`
    if (doesFocusableExist(k)) setFocus(k)
    else if (tries < 10) setTimeout(() => focusItem(m, tries + 1), 80)
  }, [])
  // Coming back to the library: the title the cursor was on has to be drawn again.
  useEffect(() => {
    const k = pendingFocus.key
    if (!k?.startsWith('card-') || !items.length) return
    const at = items.findIndex((m) => `card-${m.ratingKey}` === k)
    if (at >= 0) showIndex(at)
  }, [items.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const sentinel = useRef<HTMLDivElement>(null)
  const busy = useRef(false)    // a "load more" read is under way
  const reset = useRef(0)       // bumped whenever the list starts over (a new sort, year or library), so an old read is ignored
  const page = useRef<HTMLDivElement>(null)
  useGridNav(page)
  // Jump-to-letter strip: whenever the list is in A-Z (or Z-A) order and long enough to need it, with any filter on (it then lists the letters that are left).
  const [serverLetters, setServerLetters] = useState<{ l: string; n: number }[]>([])
  const [jumping, setJumping] = useState(false)
  const jumpTo = useRef<string | null>(null)
  useEffect(() => { if (collapse) return; let alive = true; getFirstCharacters(server, section.key, year, unwatched, genre?.key).then((l) => alive && setServerLetters(l)).catch(() => {}); return () => { alive = false } }, [server, section.key, year, unwatched, genre?.key, collapse, scanned])
  // Grouped collections: everything is already loaded, so the letters come straight from the tiles on screen.
  const letters = useMemo(() => (collapse ? [...new Set(items.map((m) => alphaOf((m as { titleSort?: string }).titleSort || m.title)))].sort((a, b) => (a === '#' ? -1 : b === '#' ? 1 : a.localeCompare(b))) : serverLetters.map((x) => x.l)), [collapse, items, serverLetters])
  const railOn = (sort === 'titleAsc' || sort === 'titleDesc') && total > 60
  const sortedLetters = sort === 'titleDesc' ? [...letters].reverse() : letters
  const focusLetter = (l: string) => {
    // Where the letter starts is counted from how many titles the server files under each letter before it (its sort order, not the shown title); grouped collections only have what's on screen.
    let at = -1
    if (!collapse && serverLetters.length) {
      const order = sort === 'titleDesc' ? [...serverLetters].reverse() : serverLetters
      let n = 0
      for (const x of order) { if (x.l === l) { at = n; break } n += x.n }
    }
    const hit = at >= 0 ? items[at] : items.find((m) => alphaOf((m as { titleSort?: string }).titleSort || m.title) === l)
    if (!hit) return
    showIndex(items.indexOf(hit))   // draw that part of the list, then land on the title
    setTimeout(() => focusItem(hit), 60)
  }
  const pickLetter = async (l: string) => {
    if (items.length < total) {   // not every title is loaded yet: load the lot (once), then jump
      setJumping(true)
      const all = await getAllSectionItems(server, section.key, sort, year, 8000, unwatched, true, genre?.key).catch(() => items)
      setItems(all); setTotal(all.length); setJumping(false)
      jumpTo.current = l
    } else focusLetter(l)
  }
  useEffect(() => { if (jumpTo.current && items.length >= total) { const l = jumpTo.current; jumpTo.current = null; setTimeout(() => focusLetter(l), 120) } }, [items]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { getYears(server, section.key).then(setYears) }, [server, section.key, scanned])

  // Expanded: page through the server list. Collapsed: load everything once and group it here.
  useEffect(() => {
    let alive = true
    reset.current++; busy.current = false
    setLoading(true); setItems([])
    // "New episodes": the shows are ordered by their newest episode here (the server can't do that for us).
    const arrange = (list: PlexMedia[]) => (sort === 'newEpisodes' ? orderByNewestEpisode(server, section.key, list) : Promise.resolve(list))
    if (collapse) {
      Promise.all([getAllSectionItems(server, section.key, sort, year, 5000, unwatched, true, genre?.key).then(arrange), getCollections(server, section.key)]).then(([all, cols]) => {
        if (!alive) return
        const grouped = groupByCollection(all, cols, sort).filter((m) => !unwatched || m.type === 'collection' || !isWatched(m))
        setItems(grouped); setTotal(grouped.length); setLoading(false)
      })
    } else if (sort === 'newEpisodes') {
      getAllSectionItems(server, section.key, sort, year, 5000, unwatched, true, genre?.key).then(arrange).then((list) => { if (alive) { setItems(list); setTotal(list.length); setLoading(false) } })
    } else {
      getSectionItems(server, section.key, sort, 0, PAGE, year, unwatched, true, genre?.key).then((r) => { if (alive) { setItems(r.items); setTotal(r.total); setLoading(false) } })
    }
    return () => { alive = false }
  }, [server, section.key, sort, year, collapse, unwatched, genre?.key])

  // A scan finished: read what's listed again without emptying the screen first, so the new titles just appear where they belong.
  const seenScan = useRef(scanned)
  useEffect(() => {
    if (scanned === seenScan.current) return
    seenScan.current = scanned
    const gen = ++reset.current; busy.current = false
    const arrange = (list: PlexMedia[]) => (sort === 'newEpisodes' ? orderByNewestEpisode(server, section.key, list) : Promise.resolve(list))
    const all = () => getAllSectionItems(server, section.key, sort, year, 5000, unwatched, true, genre?.key).then(arrange)
    const read = collapse ? Promise.all([all(), getCollections(server, section.key)]).then(([l, cols]) => { const g = groupByCollection(l, cols, sort).filter((m) => !unwatched || m.type === 'collection' || !isWatched(m)); return { items: g, total: g.length } })
      : sort === 'newEpisodes' ? all().then((l) => ({ items: l, total: l.length }))
      : getSectionItems(server, section.key, sort, 0, Math.max(PAGE, items.length), year, unwatched, true, genre?.key)
    read.then((r) => { if (gen === reset.current) { setItems(r.items); setTotal(r.total); setLoading(false) } }).catch(() => {})
  }, [scanned]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = sentinel.current
    if (!el || collapse) return
    // One page at a time, and only ever appended at the offset it was asked for: scroll events can fire many times before the list updates,
    // and a second request for the same offset must not add the same titles again.
    const more = () => {
      if (busy.current || loading || items.length >= total) return
      busy.current = true
      const start = items.length, gen = reset.current
      getSectionItems(server, section.key, sort, start, PAGE, year, unwatched, true, genre?.key)
        .then((r) => { if (gen !== reset.current) return; if (r.items.length) setItems((x) => (x.length === start ? [...x, ...r.items] : x)); else setTotal(start) })
        .catch(() => {})
        .finally(() => { busy.current = false; if (gen === reset.current) setLoading(false) })   // (a failed read must never leave loading stuck on)
      setLoading(true)
    }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) more() }, { rootMargin: '1400px' })
    io.observe(el)
    return () => io.disconnect()
  }, [items.length, total, loading, server, section.key, sort, year, collapse, unwatched, genre?.key])

  const noun = section.type === 'movie' ? 'movies' : 'shows'
  const count = useMemo(() => (collapse ? `${total.toLocaleString()} tiles · collections grouped` : `${total.toLocaleString()} ${unwatched ? 'unwatched ' : ''}${total === 1 ? noun.slice(0, -1) : noun}`) + (year ? ` from ${year}` : ''), [collapse, total, noun, year, unwatched])
  const [shuffling, setShuffling] = useState(false)
  // Everything the filters leave (not only what has scrolled into view), as movies: collections are only groupings.
  const shuffleAll = async () => {
    if (shuffling) return
    setShuffling(true)
    try {
      const all = items.length >= total && !collapse ? items : await getAllSectionItems(server, section.key, sort, year, 8000, unwatched, true, genre?.key)
      onShuffle(all.filter((m) => m.type === 'movie'))
    } catch { onShuffle([]) } finally { setShuffling(false) }
  }

  return (
    <div ref={page} className="px-[var(--gutter)] pb-24 pt-14">
      {railOn && <AlphaRail letters={sortedLetters} onPick={pickLetter} busy={jumping} />}
      <div className={`fade-up mb-8 ${railOn ? 'mr-12' : ''}`}>
        <div className="flex items-baseline gap-4">
          <h1 className="text-[2.6rem] font-extrabold tracking-[-0.03em]">{section.title}</h1>
          <p className="text-md text-white/70">{loading && !items.length ? '\u00a0' : count}</p>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <SortButton sort={sort} onSort={setSort} tv={section.type === 'show'} leftToRail />
          <BarButton focusKey="list-filter" onEnter={() => setFiltering(true)} title="Filter"><SlidersHorizontal size={16} />Filter{active > 0 && ` · ${active}`}</BarButton>
          {unwatched && <FilterChip label="Unwatched" onClear={() => setUnwatched(false)} backTo="list-filter" />}
          {genre && <FilterChip label={genre.title} onClear={() => setGenre(undefined)} backTo="list-filter" />}
          {year !== undefined && <FilterChip label={String(year)} onClear={() => setYear(undefined)} backTo="list-filter" />}
          <span className="mx-1 h-5 w-px bg-white/15" />
          <BarButton focusKey="list-collections" onEnter={() => onBrowse('collections')} title="Browse collections"><Layers size={16} />Collections</BarButton>
          {section.type === 'movie' && <BarButton focusKey="list-shuffle" onEnter={shuffleAll} title="Shuffle these movies">{shuffling ? <Loader2 size={16} className="animate-spin" /> : <Shuffle size={16} />}Shuffle</BarButton>}
        </div>
      </div>
      {filtering && <FilterPanel noun={noun} unwatched={unwatched} onUnwatched={setUnwatched} genres={genres} genre={genre} onGenre={setGenre} years={years} year={year} onYear={setYear}
        grouped={collapse} onGrouped={(v) => update({ collapseCollections: { ...settings.collapseCollections, [section.key]: v } })} any={active > 0} onClear={() => { clearFilters(); setFocus('flt-done') }}
        onClose={() => { setFiltering(false); setTimeout(() => setFocus('list-filter'), 30) }} />}
      <div ref={grid} className="grid gap-x-4 gap-y-8 [grid-template-columns:repeat(auto-fill,minmax(var(--card-w),1fr))]"
        style={{ paddingTop: Math.min(win.first, rowsTotal) * geo.pitch, paddingBottom: Math.max(0, rowsTotal - 1 - win.last) * geo.pitch }}>
        {items.slice(win.first * geo.cols, (win.last + 1) * geo.cols).map((m) => (
          <div key={m.ratingKey} data-grid-cell data-rk={m.ratingKey} className="[--card-w:100%]">
            {(() => {
              const pickable = m.type === 'movie' || m.type === 'show'
              return <PosterCard focusKey={`card-${m.ratingKey}`} m={m} server={server} onFocus={(el) => { focusRow.current = Math.floor(items.indexOf(m) / geo.cols); place(); reveal(el) }} selecting={sel.active && pickable} checked={sel.has(m)}
                onEnter={() => (sel.active ? pickable && sel.toggle(m) : m.type === 'collection' ? onCollection(m) : onOpen(m))}
                onLongPress={sel.active ? () => pickable && sel.toggle(m) : undefined} onSelect={pickable ? () => sel.start(m) : undefined} />
            })()}
          </div>
        ))}
        {loading && win.last >= rowsTotal - 1 && Array.from({ length: items.length ? 6 : 18 }, (_, i) => <div key={'s' + i} className="skeleton aspect-[2/3] rounded-xl" />)}
      </div>
      {!loading && items.length === 0 && <p className="py-16 text-white/70">{active > 1 || genre ? 'Nothing matches these filters. Take one off to see more.' : year ? `Nothing from ${year} here. Try another year.` : unwatched ? 'Nothing unwatched here. You\'ve seen it all!' : 'This library is empty.'}</p>}
      <div ref={sentinel} className="h-px" />
      {sel.bar}
    </div>
  )
}
