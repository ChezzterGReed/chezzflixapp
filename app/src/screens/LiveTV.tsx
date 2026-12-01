import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownAZ, ArrowUpToLine, ChevronDown, ListOrdered, Loader2, Search as SearchIcon, Star, TriangleAlert, Tv } from 'lucide-react'
import { doesFocusableExist, getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation'
import { Focusable } from '../components/Focusable'
import { Layer } from '../components/Layer'
import { LivePlayer } from '../components/LivePlayer'
import { getLive, groupsOf, lastWatched, loadEpg, loadLive, useLive, type LiveChannel } from '../lib/live'
import { useMinimal } from '../lib/layout'
import { reveal } from '../lib/scroll'
import { useBack } from '../lib/back'
import { useSettings } from '../lib/settings'

const FAV = '★ Favorites'
const safe = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '_')
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

function Option({ label, count, active, focusKey, onEnter }: { label: string; count: number; active: boolean; focusKey: string; onEnter: () => void }) {
  return (
    <Focusable focusKey={focusKey} onEnter={onEnter} title={label}>
      <div className={`flex items-center justify-between gap-3 rounded-xl px-4 py-3 text-[1.02rem] font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${active ? 'bg-accent text-black' : 'bg-white/10 text-white'}`}>
        <span className="truncate">{label}</span><span className="shrink-0 text-sm opacity-70">{count}</span>
      </div>
    </Focusable>
  )
}

/** The category picker: one list to choose from, instead of a row of buttons. */
function CategoryMenu({ options, current, onPick, onClose }: { options: { name: string; label: string; count: number }[]; current: string; onPick: (g: string) => void; onClose: () => void }) {
  useEffect(() => { const t = setTimeout(() => setFocus(`live-cat-${safe(current || 'all')}`), 80); return () => clearTimeout(t) }, [current])
  return (
    <Layer onClose={onClose} className="mx-auto mt-[10vh] max-h-[78vh] w-[min(46rem,92vw)] overflow-y-auto rounded-3xl bg-[#14141a] p-5 ring-1 ring-white/10">
      <div className="mb-3 px-1 text-lg font-bold">Category</div>
      <div className="grid grid-cols-2 gap-2">
        {options.map((o) => <Option key={o.name} label={o.label} count={o.count} active={current === o.name} focusKey={`live-cat-${safe(o.name || 'all')}`} onEnter={() => { onPick(o.name); onClose() }} />)}
      </div>
    </Layer>
  )
}

const SPAN = 150 * 60_000   // the guide shows two and a half hours at a time
const LEFT = 'w-[17rem]'   // (the channel column; the time header lines up with it)

function Pill({ k, title, onEnter, children }: { k: string; title: string; onEnter: () => void; children: React.ReactNode }) {
  return (
    <Focusable focusKey={k} onEnter={onEnter} title={title} className="shrink-0">
      <div className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-[0.95rem] font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">{children}</div>
    </Focusable>
  )
}

const PITCH = 70   // a row (4rem) and the gap under it (0.375rem): rows are all the same height, so only the ones near the cursor need to exist
const BUF = 14

// (`tick` and `epgAt` are only here so a row draws again when the clock or the guide moves.)
const Row = memo(function Row({ c, i, fav, start, onPlay, onFav, onFocus }: { c: LiveChannel; i: number; fav: boolean; start: number; tick: number; epgAt: number; onPlay: (i: number) => void; onFav: (c: LiveChannel) => void; onFocus: (i: number, el: HTMLElement) => void }) {
  const [bad, setBad] = useState(false)
  const epg = getLive().epg
  const progs = (c.epg ? epg.get(c.epg) : undefined)?.length ? epg.get(c.epg!)! : (c.epgAlt ? epg.get(c.epgAlt) : undefined) ?? []
  const end = start + SPAN, at = Date.now()
  const blocks = progs.filter((p) => p.e > start && p.s < end)
  return (
    <div className="mb-1.5 flex h-16 items-stretch gap-2">
      <Focusable focusKey={`live-ch-${safe(c.id)}`} onEnter={() => onPlay(i)} onLongPress={() => onFav(c)} onFocus={(el) => onFocus(i, el)} title={c.name} className="min-w-0 flex-1">
        <div className="flex h-16 items-stretch overflow-hidden rounded-xl bg-white/[0.05] ring-1 ring-white/8 transition-all group-hover/f:bg-white/12 group-data-[hl=true]/f:scale-[1.01] group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">
          <div className={`flex ${LEFT} shrink-0 items-center gap-3 px-3`}>
            <span className="w-7 shrink-0 text-right text-xs font-bold tabular-nums opacity-45">{i + 1}</span>
            <span className="grid h-10 w-14 shrink-0 place-items-center overflow-hidden rounded-md bg-black/30 p-1">
              {c.logo && !bad ? <img src={c.logo} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBad(true)} className="max-h-full max-w-full object-contain" /> : <Tv size={18} className="opacity-40" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.98rem] font-bold leading-tight">{c.name}</span>
              <span className="mt-0.5 flex items-center gap-1.5">
                {c.quality && <span className="rounded bg-white/15 px-1 py-px text-[0.58rem] font-bold tracking-wider opacity-70 group-data-[hl=true]/f:bg-black/10">{c.quality.toUpperCase()}</span>}
                {c.notes?.map((t) => <span key={t} className="rounded bg-amber-400/20 px-1 py-px text-[0.58rem] font-bold text-amber-200 group-data-[hl=true]/f:bg-amber-600/20 group-data-[hl=true]/f:text-amber-900">{t}</span>)}
                {fav && <Star size={13} className="fill-accent text-accent group-data-[hl=true]/f:fill-black group-data-[hl=true]/f:text-black" />}
              </span>
            </span>
          </div>
          <div className="relative my-1.5 mr-1.5 min-w-0 flex-1">
            {blocks.length
              ? blocks.map((p) => {
                  const l = (Math.max(p.s, start) - start) / SPAN * 100, w = (Math.min(p.e, end) - Math.max(p.s, start)) / SPAN * 100, on = p.s <= at && p.e > at
                  return (
                    <div key={p.s} className="absolute inset-y-0 px-px" style={{ left: `${l}%`, width: `${w}%` }}>
                      <div className={`relative h-full overflow-hidden rounded-lg px-2.5 py-1 ${on ? 'bg-accent/25 ring-1 ring-accent/60' : p.e <= at ? 'bg-white/[0.04] opacity-60' : 'bg-white/10'} group-data-[hl=true]/f:bg-black/10`}>
                        <span className="block truncate text-[0.88rem] font-semibold leading-tight">{p.t}</span>
                        <span className="block truncate text-[0.7rem] opacity-60">{clock(p.s)} – {clock(p.e)}</span>
                        {on && <span className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15"><span className="block h-full bg-accent" style={{ width: `${Math.max(0, Math.min(100, (at - p.s) / (p.e - p.s) * 100))}%` }} /></span>}
                      </div>
                    </div>
                  )
                })
              : <div className="flex h-full items-center rounded-lg bg-white/[0.04] px-3 text-sm opacity-50 group-data-[hl=true]/f:bg-black/5"><span className="truncate">{c.groups.join(' · ')}</span></div>}
          </div>
        </div>
      </Focusable>
      <Focusable focusKey={`live-fav-${safe(c.id)}`} onEnter={() => onFav(c)} onFocus={(el) => onFocus(i, el)} title={fav ? 'Remove from favorites' : 'Add to favorites'}>
        <div className="grid h-full w-12 place-items-center rounded-xl bg-white/[0.05] ring-1 ring-white/8 transition-colors group-hover/f:bg-white/15 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Star size={18} className={fav ? 'fill-current' : 'opacity-55'} /></div>
      </Focusable>
    </div>
  )
})

/** Live TV: the channels of the playlist added in Settings, by group, with search and favorites, and what's on now when there is a guide. */
export function LiveTV({ onHome }: { onHome: () => void }) {
  const { settings, update } = useSettings()
  const live = useLive()
  const minimal = useMinimal()
  const [group, setGroup] = useState('')
  const [q, setQ] = useState('')
  const [menu, setMenu] = useState(false)
  const [watching, setWatching] = useState<{ list: LiveChannel[]; idx: number }>()
  const [pinned, setPinned] = useState(() => new Set(settings.liveFavs))   // (favorites sit first; the order is settled when the screen opens or the view changes, so a star you press doesn't make the row run away from under the cursor)
  const [range, setRange] = useState({ lo: 0, hi: 30 })
  const input = useRef<HTMLInputElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  const landed = useRef(false)
  const focusAt = useRef(-1)
  const want = useRef<string | undefined>(undefined)   // a channel the cursor should be put on once the list is drawn
  const [tick, setTick] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setTick(Date.now()), 60_000); return () => clearInterval(t) }, [])
  const start = Math.floor(tick / 1_800_000) * 1_800_000   // (the guide's left edge: the last half hour)

  useEffect(() => { void loadLive(settings.liveUrl).then(() => loadEpg(settings.liveEpgUrl)) }, [settings.liveUrl, settings.liveEpgUrl])
  useEffect(() => { const t = setInterval(() => { void loadEpg(settings.liveEpgUrl) }, 10 * 60_000); return () => clearInterval(t) }, [settings.liveEpgUrl])

  const favs = useMemo(() => new Set(settings.liveFavs), [settings.liveFavs])
  const groups = useMemo(() => groupsOf(live.channels), [live.channels])
  const favCount = useMemo(() => settings.liveFavs.filter((id) => live.channels.some((c) => c.id === id)).length, [settings.liveFavs, live.channels])
  const options = useMemo(() => [{ name: '', label: 'All channels', count: live.channels.length }, ...(favCount ? [{ name: FAV, label: FAV, count: favCount }] : []), ...groups.map((g) => ({ name: g.name, label: g.name, count: g.count }))], [live.channels.length, favCount, groups])
  const sort = settings.liveSort ?? 'number'
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    let l = live.channels.filter((c) => (!group ? true : group === FAV ? favs.has(c.id) : c.groups.includes(group)) && (!needle || c.name.toLowerCase().includes(needle) || c.groups.some((g) => g.toLowerCase().includes(needle))))
    if (sort === 'name') l = [...l].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    return group === FAV ? l : [...l.filter((c) => pinned.has(c.id)), ...l.filter((c) => !pinned.has(c.id))]
  }, [live.channels, group, q, favs, pinned, sort])
  const listRef = useRef(list); listRef.current = list

  // Only the rows near what's on screen (and near the cursor) exist; the rest of the list is empty space of the right height.
  const measure = useCallback(() => {
    const el = pane.current
    if (!el) return
    const n = listRef.current.length, first = Math.floor(el.scrollTop / PITCH), vis = Math.ceil(el.clientHeight / PITCH)
    let lo = first - BUF, hi = first + vis + BUF
    const f = focusAt.current
    if (f >= 0 && f > lo - 40 && f < hi + 40) { lo = Math.min(lo, f - 8); hi = Math.max(hi, f + 8) }
    lo = Math.max(0, lo); hi = Math.max(lo, Math.min(n - 1, hi))
    setRange((r) => (r.lo === lo && r.hi === hi ? r : { lo, hi }))
  }, [])
  useEffect(() => {
    const el = pane.current
    if (!el) return
    let raf = 0
    const h = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; measure() }) }
    el.addEventListener('scroll', h, { passive: true })
    return () => { el.removeEventListener('scroll', h); cancelAnimationFrame(raf) }
  }, [measure, live.channels.length])
  /** Scrolls so row `i` is in the middle, draws it, and (when asked) puts the cursor on it. */
  const jumpTo = useCallback((i: number, focus: boolean) => {
    const el = pane.current, l = listRef.current
    if (!el || !l.length) return
    i = Math.max(0, Math.min(l.length - 1, i))
    el.scrollTop = Math.max(0, i * PITCH - el.clientHeight / 2 + 32)
    focusAt.current = i
    measure()
    if (focus) setTimeout(() => setFocus(`live-ch-${safe(listRef.current[i]?.id ?? '')}`), 120)
  }, [measure])
  // Whenever the list is a different one (category, search, sort), it starts from the top; or from the channel we were asked to return to.
  useEffect(() => {
    if (want.current) { const at = list.findIndex((c) => c.id === want.current); want.current = undefined; if (at >= 0) { jumpTo(at, true); return } }
    if (pane.current) pane.current.scrollTop = 0
    focusAt.current = -1
    measure()
  }, [list]) // eslint-disable-line react-hooks/exhaustive-deps

  // The cursor starts on the channel you watched last (or the first one).
  useEffect(() => {
    if (landed.current || !list.length) return
    landed.current = true
    const last = lastWatched(), at = last ? list.findIndex((c) => c.id === last) : -1
    // (Arriving from a tab or the side menu, the cursor stays there until you move down.)
    const from = getCurrentFocusKey() ?? ''
    if (from.startsWith('mtab-') || from.startsWith('nav-') || from === 'TOPBAR' || from === 'SIDEBAR') { if (at > 0) { if (pane.current) pane.current.scrollTop = 0 } return }
    setTimeout(() => jumpTo(Math.max(0, at), true), 150)
  }, [list]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleFav = useCallback((c: LiveChannel) => update({ liveFavs: settings.liveFavs.includes(c.id) ? settings.liveFavs.filter((x) => x !== c.id) : [...settings.liveFavs, c.id] }), [settings.liveFavs, update])
  const toggleRef = useRef(toggleFav); toggleRef.current = toggleFav
  const onFav = useCallback((c: LiveChannel) => toggleRef.current(c), [])
  const onPlay = useCallback((i: number) => setWatching({ list: listRef.current, idx: i }), [])
  const onFocus = useCallback((i: number, el: HTMLElement) => { focusAt.current = i; reveal(el); measure() }, [measure])
  const back = (i: number) => {
    const at = watching?.list[i]
    setWatching(undefined)
    if (at) { want.current = at.id; setPinned(new Set(settings.liveFavs)); setTimeout(() => { if (want.current) { const k = want.current; want.current = undefined; const j = listRef.current.findIndex((c) => c.id === k); if (j >= 0) jumpTo(j, true) } }, 220) }
  }
  const pick = (g: string) => { setGroup(g); setPinned(new Set(settings.liveFavs)) }

  // Back: first to the filters button, then up to the tabs (or the side menu), then Home.
  useBack(() => {
    const k = getCurrentFocusKey() ?? ''
    if (k.startsWith('mtab-') || k.startsWith('nav-') || k === 'TOPBAR' || k === 'SIDEBAR' || k === 'mprofile') { onHome(); return }
    if (k !== 'live-category' && doesFocusableExist('live-category')) { setFocus('live-category'); return }
    const t = minimal ? 'mtab-live' : 'nav-live'
    setFocus(doesFocusableExist(t) ? t : minimal ? 'TOPBAR' : 'SIDEBAR')
  })

  const note = live.status === 'ready' ? `${list.length === live.channels.length ? live.channels.length : `${list.length} of ${live.channels.length}`} channels${live.epgStatus === 'loading' ? ' · loading the guide…' : live.epgStatus === 'error' ? ' · guide unavailable' : ''}` : ''
  const nowPct = Math.max(0, Math.min(100, (tick - start) / SPAN * 100))
  const hi = Math.min(range.hi, list.length - 1), lo = Math.min(range.lo, hi)
  return (
    <div className={`flex flex-col px-[var(--gutter)] ${minimal ? 'h-[calc(100dvh-96px)] pt-1' : 'h-dvh pt-8'}`}>
      <div className="mb-3 flex shrink-0 items-center gap-3">
        <div className="mr-auto flex items-baseline gap-3"><h1 className="font-display text-[1.7rem] uppercase leading-none tracking-[0.01em]">Live TV</h1><span className="whitespace-nowrap text-sm text-white/65">{note}</span></div>
        {live.channels.length > 0 && (
          <>
            <Pill k="live-category" title="Choose a category" onEnter={() => setMenu(true)}><span className="max-w-[12rem] truncate">{group || 'All channels'}</span><ChevronDown size={17} /></Pill>
            <Pill k="live-sort" title="Sort the channels" onEnter={() => { update({ liveSort: sort === 'name' ? 'number' : 'name' }); setPinned(new Set(settings.liveFavs)) }}>{sort === 'name' ? <ArrowDownAZ size={17} /> : <ListOrdered size={17} />}{sort === 'name' ? 'A–Z' : 'Number'}</Pill>
            <Pill k="live-top" title="Back to the top of the guide" onEnter={() => { if (pane.current) { pane.current.scrollTop = 0; focusAt.current = -1; measure() } }}><ArrowUpToLine size={17} />Top</Pill>
            <Focusable focusKey="live-search" onEnter={() => input.current?.focus()} title="Search channels" className="w-56 shrink-0">
              <div className="relative">
                <SearchIcon size={17} className="absolute left-0 top-1/2 -translate-y-1/2 text-white/65" />
                <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setPinned(new Set(settings.liveFavs)) }} placeholder="Search channels" enterKeyHint="search" spellCheck={false}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') e.currentTarget.blur()
                    else if (e.key === 'Enter' || e.key === 'Escape') { e.currentTarget.blur(); setFocus('live-search') }
                    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') e.stopPropagation()
                  }}
                  className="w-full border-b-2 border-white/15 bg-transparent py-1.5 pl-7 text-base font-semibold outline-none transition-colors placeholder:text-white/25 focus:border-accent group-data-[hl=true]/f:border-accent" />
              </div>
            </Focusable>
          </>
        )}
      </div>

      {live.status === 'loading' && !live.channels.length && <div className="flex items-center gap-3 py-16 text-white/70"><Loader2 className="animate-spin" size={22} />Loading your channels…</div>}
      {live.status === 'error' && !live.channels.length && (
        <div className="max-w-xl py-12">
          <div className="flex items-center gap-3 text-amber-200"><TriangleAlert size={24} /><span className="text-lg font-bold">The playlist couldn’t be loaded</span></div>
          <p className="mt-2 text-white/75">{live.error}</p><p className="mt-1 text-sm text-white/65">Check the address in Settings → Live TV.</p>
          <div className="mt-5"><Focusable focusKey="live-retry" onEnter={() => { void loadLive(settings.liveUrl, true) }} title="Try again"><div className="inline-block rounded-full bg-white/12 px-6 py-2.5 font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">Try again</div></Focusable></div>
        </div>
      )}

      {live.channels.length > 0 && (
        <>
          <div className="mb-1.5 flex shrink-0 text-xs font-semibold text-white/70" aria-hidden>
            <div className={`${LEFT} shrink-0 px-3`}>Channel</div>
            <div className="relative mr-[calc(0.375rem+3.5rem)] h-5 min-w-0 flex-1">
              {[0, 1, 2, 3, 4].filter((i) => Math.abs(i * 20 - nowPct) > 11).map((i) => <span key={i} className="absolute top-0 whitespace-nowrap border-l border-white/20 pl-1.5 leading-5" style={{ left: `${i * 20}%` }}>{clock(start + i * 1_800_000)}</span>)}
              <span className="absolute -top-0.5 bottom-0 border-l-2 border-accent" style={{ left: `${nowPct}%` }}><span className="absolute -top-0.5 left-1 whitespace-nowrap rounded bg-accent px-1.5 text-[0.62rem] font-bold leading-4 text-black">{clock(tick)}</span></span>
            </div>
          </div>
          <div ref={pane} className="-mx-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-6 [scrollbar-width:none]">
            {list.length > 0 && (
              <div style={{ paddingTop: lo * PITCH, paddingBottom: Math.max(0, list.length - 1 - hi) * PITCH }}>
                {list.slice(lo, hi + 1).map((c, k) => <Row key={c.id} c={c} i={lo + k} fav={favs.has(c.id)} start={start} tick={tick} epgAt={live.epgAt} onPlay={onPlay} onFav={onFav} onFocus={onFocus} />)}
              </div>
            )}
            {list.length === 0 && <p className="py-12 text-white/70">{group === FAV ? 'No favorites yet. Hold OK on a channel to add one.' : `No channels match “${q}”.`}</p>}
          </div>
        </>
      )}
      {menu && <CategoryMenu options={options} current={group} onPick={pick} onClose={() => { setMenu(false); setTimeout(() => setFocus('live-category'), 120) }} />}
      {watching && <LivePlayer channels={watching.list} start={watching.idx} onClose={(i) => back(i)} />}
    </div>
  )
}
