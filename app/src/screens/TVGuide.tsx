import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isTvDevice } from '../lib/layout'
import { Home, ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, Copy, Info as InfoIcon, Languages, ListChecks, Play as PlayIcon, RefreshCw, Loader2, Pencil, Plus, Radio, SlidersHorizontal, Sparkles, Trash2 } from 'lucide-react'
import { setFocus } from '@noriginmedia/norigin-spatial-navigation'
import { AddChannel, Btn, CheckRow, NameField, Pill } from '../components/AddChannel'
import { ChannelEditor } from '../components/ChannelEditor'
import { ChannelPlayer } from '../components/ChannelPlayer'
import { Focusable } from '../components/Focusable'
import { Layer } from '../components/Layer'
import { getMetadata, getWatchedItems, imageUrl, type PlexMedia, type PlexSection, type PlexServer } from '../lib/plex'
import { reveal } from '../lib/scroll'
import { noteMove, useFocusedWhere } from '../lib/input'
import { useSettings, useSeason, useTheme } from '../lib/settings'
import { hexA, seasonalChannels } from '../lib/seasonal'
import { SeasonIcon } from '../components/SeasonIcon'
import { cloneChannel, ensureGuide, HOUR, LANGS, resetGuide, newChannel, slotAt, suggestChannels, topUp, uniqueName, useGuide, type Channel, type ChannelDraft, type Slot, type Suggestion } from '../lib/tvguide'

const MIN = 60_000
const PPM = 10       // pixels per minute (so 30 minutes = 300px)
// (TVs use larger text, so the rows and the channel column are larger there too.)
const ROW_H = isTvDevice ? 76 : 66
const CH_W = isTvDevice ? 178 : 150
const SLOW_MS = 8000 // after this long, offer to leave while the guide keeps building

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const until = (ms: number) => { const m = Math.max(0, Math.round(ms / MIN)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min` }

interface Props { server: PlexServer; sections: PlexSection[]; scope: string; /** Start watching this channel (by id) as soon as the guide is ready. */ tune?: string; onLeave: () => void; /** Open a scheduled program's page (a movie, or the show at that episode). */ onOpenInfo: (slot: Slot) => void; /** Carry on with a program the normal way (as if started from the library), from this point. */ onWatch: (m: PlexMedia, offsetMs: number) => void }

/** The TV Guide: channels built from your library, an endless schedule, and a classic grid to browse it. */
export function TVGuide({ server, sections, scope, tune, onLeave, onOpenInfo, onWatch }: Props) {
  const { settings, update } = useSettings()
  const guide = useGuide()
  const season = useSeason()
  const { accent: seasonColour } = useTheme()
  const [seasonalBase, setSeasonalBase] = useState<Channel[]>([])
  const [seasonalReady, setSeasonalReady] = useState(false)
  // In season, the app's own channels (e.g. Spooky Season) come first, in the season's colour; the guide waits until they're worked out.
  useEffect(() => {
    let alive = true
    setSeasonalReady(false)
    seasonalChannels(server, sections, season, seasonColour ?? undefined, (late) => { if (alive) setSeasonalBase((b) => [...b.filter((c) => !c.id.startsWith('seasonal:eps:')), ...late]) }).then((c) => { if (alive) { setSeasonalBase(c); setSeasonalReady(true) } }).catch(() => alive && setSeasonalReady(true))
    return () => { alive = false }
  }, [server, sections, season, seasonColour])
  const seasonalChans = useMemo(() => seasonalBase.map((c) => ({ ...c, prefs: settings.seasonalPrefs[c.id] })), [seasonalBase, settings.seasonalPrefs])
  const userChannels = useMemo(() => [...settings.channels].sort((a, b) => a.number - b.number), [settings.channels])
  const channels = useMemo(() => [...seasonalChans, ...userChannels], [seasonalChans, userChannels])
  const [origin, setOrigin] = useState(() => Math.floor(Date.now() / (30 * MIN)) * 30 * MIN)   // the grid starts at the last half hour, so the "now" line sits inside it (and moves along as time passes)
  const [now, setNow] = useState(Date.now())
  const [sel, setSel] = useState(() => ({ row: 0, t: Date.now() }))
  const selRef = useRef(sel); selRef.current = sel
  const [chan, setChanState] = useState(false)   // the cursor is on a channel's name cell (Left from its first block) rather than a program
  const chanRef = useRef(false)
  const setChan = (v: boolean) => { chanRef.current = v; setChanState(v) }
  const [adding, setAdding] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const [menu, setMenu] = useState<Channel>()
  const [info, setInfo] = useState<{ slot: Slot; row: number }>()   // long-press on a block
  const [refreshTick, setRefreshTick] = useState(0)
  const [renaming, setRenaming] = useState<Channel>()
  const [prefsFor, setPrefsFor] = useState<Channel>()
  const [editing, setEditing] = useState<string>()   // id of the channel whose content is being edited
  const [guideSettings, setGuideSettings] = useState(false)
  const [reorder, setReorder] = useState<string | true>()   // choosing the channel order (the id of the channel to start on, if opened from its menu)
  const [watching, setWatching] = useState<number>()
  const [slow, setSlow] = useState(false)
  const track = useRef<HTMLDivElement>(null)

  // Build (or top up) the guide when this screen opens, and keep it from running dry while it's open.
  const hours = settings.guideHours
  useEffect(() => {
    if (!channels.length || !seasonalReady) return
    ensureGuide(server, sections, scope, channels, hours).catch(() => {})
  }, [server, sections, scope, channels, hours, seasonalReady, refreshTick])
  // Every minute, and straight away when the screen comes back (e.g. the TV was off): the grid moves along with the time,
  // a cursor left on what has aired comes up to now, and any channel running low gets more schedule.
  useEffect(() => {
    const tick = () => {
      const t = Date.now()
      setNow(t)
      const o = Math.floor(t / (30 * MIN)) * 30 * MIN
      setOrigin((cur) => (o - cur >= HOUR ? o : cur))
      setSel((s) => (s.t < t - HOUR ? { ...s, t } : s))
      topUp(server, sections, scope, channels, hours)
    }
    const t = setInterval(tick, 60_000)
    const back = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', back); window.addEventListener('focus', back)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back) }
  }, [server, sections, scope, channels, hours])
  // When the grid moves along, keep what's on screen where it was (rather than jumping by the hour that dropped off the start).
  const shownOrigin = useRef(origin)
  useLayoutEffect(() => {
    const shift = ((origin - shownOrigin.current) / MIN) * PPM
    shownOrigin.current = origin
    if (shift && track.current) track.current.scrollLeft = Math.max(0, track.current.scrollLeft - shift)
  }, [origin])

  const tuned = useRef(false)
  useEffect(() => { tuned.current = false }, [tune])   // (a new tune request, e.g. Resume from "Are you still watching?", starts over)
  useEffect(() => {
    if (!tune || tuned.current || !seasonalReady || !guide.ready) return
    tuned.current = true
    const r = channels.findIndex((c) => c.id === tune)
    if (r >= 0) { setSel({ row: r, t: Date.now() }); setWatching(r) }
  }, [tune, seasonalReady, guide.ready, channels])
  const loading = !seasonalReady || (channels.length > 0 && !guide.ready)
  useEffect(() => {
    if (!loading) { setSlow(false); return }
    const t = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(t)
  }, [loading])

  // First time with no channels: offer some.
  useEffect(() => { if (!userChannels.length && !settings.guideOffered) setSuggesting(true) }, [userChannels.length, settings.guideOffered])

  useEffect(() => { if (guide.ready && channels.length && watching === undefined && !adding && !suggesting) { const t = setTimeout(() => setFocus('guide-grid'), 150); return () => clearTimeout(t) } }, [guide.ready, channels.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const rowSlots = (row: number): Slot[] => (channels[row] ? guide.slots[channels[row].id] ?? [] : [])
  const cur = slotAt(rowSlots(sel.row), sel.t) ?? rowSlots(sel.row).find((s) => s.end > sel.t)
  const aired = (s: Slot) => s.end > origin

  const away = useFocusedWhere((k) => !!k && k !== 'guide-grid' && /^(guide-|nav-)/.test(k))   // the cursor is up on the buttons (or in the side menu): the program it left is only marked, not lit

  // ----- grid navigation (one focus target; the cursor is ours) -----
  const axis = useRef<'h' | 'v'>('h')   // which way the cursor last moved: going up or down never slides the timeline sideways
  const move = (dir: 'left' | 'right' | 'up' | 'down'): boolean | void => {
    axis.current = dir === 'up' || dir === 'down' ? 'v' : 'h'
    const { row, t } = selRef.current
    const slots = rowSlots(row).filter(aired)
    const c = slotAt(slots, t) ?? slots.find((s) => s.end > t)
    if (chanRef.current) {
      if (dir === 'left') return   // channel cell is the far left: Left opens the side menu
      noteMove()
      if (dir === 'right') { setChan(false); return false }
      if (dir === 'up') { if (row === 0) { setFocus('guide-add'); return false } setSel({ row: row - 1, t }); return false }
      if (row < channels.length - 1) setSel({ row: row + 1, t })
      return false
    }
    if (!c) return false
    const anchor = Math.max(c.start, origin) + 1
    if (dir === 'right') { const n = slots[slots.indexOf(c) + 1]; if (n) { noteMove(); setSel({ row, t: n.start + 1 }) } return false }
    if (dir === 'left') {
      // The start of this block has scrolled out of view to the left: Left brings it back before moving on.
      const el = document.getElementById(`cell-${row}-${c.start}`), tr = track.current
      if (el && tr) { const d = el.getBoundingClientRect().left - (tr.getBoundingClientRect().left + CH_W + 20); if (d < -4) { tr.scrollBy({ left: d, behavior: 'smooth' }); return false } }
      const p = slots[slots.indexOf(c) - 1]; if (p) { noteMove(); setSel({ row, t: Math.max(p.start, origin) + 1 }); return false } noteMove(); setChan(true); return false   // at the first one: Left selects the channel itself
    }
    if (dir === 'up') { if (row === 0) { setFocus('guide-add'); return false } noteMove(); setSel({ row: row - 1, t: anchor }); return false }
    if (row < channels.length - 1) { noteMove(); setSel({ row: row + 1, t: anchor }) }
    return false
  }

  // Keep the highlighted cell in view (the track scrolls sideways, the page scrolls up and down).
  useEffect(() => {
    if (!cur) return
    const el = document.getElementById(`cell-${sel.row}-${cur.start}`)
    if (el) { if (axis.current === 'h') reveal(el, { block: 'none', inline: 'nearest', margin: CH_W + 30 }); reveal(el, { block: 'nearest', inline: 'none', margin: 56 }) }
  }, [sel.row, cur?.start, guide.ready]) // eslint-disable-line react-hooks/exhaustive-deps

  // Details for the highlighted program (its summary comes from Plex, a moment after you stop moving).
  const [summary, setSummary] = useState('')
  const summaries = useRef(new Map<string, string>())
  useEffect(() => {
    if (!cur) { setSummary(''); return }
    const hit = summaries.current.get(cur.key)
    if (hit !== undefined) { setSummary(hit); return }
    setSummary('')
    const t = setTimeout(() => getMetadata(server, cur.key).then((m) => { summaries.current.set(cur.key, m.summary ?? ''); setSummary(m.summary ?? '') }).catch(() => {}), 250)
    return () => clearTimeout(t)
  }, [cur?.key, server]) // eslint-disable-line react-hooks/exhaustive-deps

  // ----- channel changes -----
  const create = (drafts: ChannelDraft[]) => {
    let list = [...settings.channels]
    for (const d of drafts) { if (list.length >= 40) break; list = [...list, newChannel(d, list)] }
    update({ channels: list, guideOffered: true })
  }
  // Throw the saved schedule away and build a new one.
  const refreshGuide = () => { resetGuide(); setSel({ row: 0, t: Date.now() }); setRefreshTick((n) => n + 1) }
  const patchChannel = (id: string, patch: Partial<Channel>) => update({ channels: settings.channels.map((x) => (x.id === id ? { ...x, ...patch } : x)) })
  // The copy takes the next number, right under the channel it was made from (later channels move down one).
  const clone = (c: Channel) => {
    if (settings.channels.length >= 40) return
    const at = c.seasonal ? 0 : c.number
    const copy = cloneChannel(c, settings.channels)
    update({ channels: [...settings.channels.map((x) => (x.number > at ? { ...x, number: x.number + 1 } : x)), { ...copy, number: at + 1 }] })
    setSel({ row: seasonalChans.length + (c.seasonal ? 0 : userChannels.findIndex((x) => x.id === c.id) + 1), t: Date.now() })   // (the highlight follows to the copy)
  }
  const setPrefs = (c: Channel, prefs: Channel['prefs']) => (c.seasonal ? update({ seasonalPrefs: { ...settings.seasonalPrefs, [c.id]: prefs ?? {} } }) : update({ channels: settings.channels.map((x) => (x.id === c.id ? { ...x, prefs } : x)) }))
  const remove = (c: Channel) => { update({ channels: settings.channels.filter((x) => x.id !== c.id) }); setMenu(undefined); setSel({ row: 0, t: Date.now() }) }
  // Channel numbers are the order: saving a new order renumbers them 1, 2, 3...
  const saveOrder = (ids: string[]) => { update({ channels: ids.map((id, i) => ({ ...settings.channels.find((c) => c.id === id)!, number: i + 1 })) }); setReorder(undefined); setSel({ row: seasonalChans.length, t: Date.now() }) }
  const rename = (c: Channel, name: string) => { update({ channels: settings.channels.map((x) => (x.id === c.id ? { ...x, name: uniqueName(name, settings.channels.filter((y) => y.id !== c.id).map((y) => y.name)) } : x)) }); setRenaming(undefined) }

  const span = hours * 60 * PPM
  const ticks = useMemo(() => { const out: number[] = []; for (let t = Math.ceil(origin / (30 * MIN)) * 30 * MIN; t < origin + hours * HOUR; t += 30 * MIN) out.push(t); return out }, [origin, hours])

  // ----- render -----
  const header = (
    <div className="mb-3 flex shrink-0 items-center gap-2">
      <div className="flex items-center gap-2.5 whitespace-nowrap text-[1.6rem] font-extrabold tracking-[-0.03em]"><Radio size={26} className="text-accent" />TV Guide</div>
      <div className="flex-1" />
      <Focusable focusKey="guide-home" onEnter={onLeave} title="Home" leftToRail onArrow={(d) => { if (d === 'down' && guide.ready && channels.length) { setFocus('guide-grid'); return false } if (d === 'up') return false }}>
        <div className="grid size-11 place-items-center rounded-full bg-white/12 transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Home size={19} /></div>
      </Focusable>
      <Focusable focusKey="guide-add" onEnter={() => setAdding(true)} title="Add channel" onArrow={(d) => { if (d === 'down' && guide.ready && channels.length) { setFocus('guide-grid'); return false } if (d === 'up') return false }}>
        <div className="flex h-11 items-center gap-2 rounded-full prim px-3.5 text-sm whitespace-nowrap font-bold transition-transform group-data-[hl=true]/f:scale-105"><Plus size={18} />Add channel</div>
      </Focusable>
      {channels.length > 0 && (
        <Focusable focusKey="guide-options" onEnter={() => { const c = channels[selRef.current.row]; if (c) setMenu(c) }} title="Edit the highlighted channel" onArrow={(d) => { if (d === 'down' && guide.ready && channels.length) { setFocus('guide-grid'); return false } if (d === 'up') return false }}>
          <div className="flex h-11 items-center gap-2 rounded-full bg-white/12 px-3.5 text-sm whitespace-nowrap font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><ListChecks size={17} />Edit</div>
        </Focusable>
      )}
      {userChannels.length > 1 && (
        <Focusable focusKey="guide-reorder" onEnter={() => setReorder(true)} title="Change channel order" onArrow={(d) => { if (d === 'down' && guide.ready && channels.length) { setFocus('guide-grid'); return false } if (d === 'up') return false }}>
          <div className="flex h-11 items-center gap-2 rounded-full bg-white/12 px-3.5 text-sm whitespace-nowrap font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><ArrowUpDown size={17} />Order</div>
        </Focusable>
      )}
      <Focusable focusKey="guide-refresh" onEnter={refreshGuide} title="Refresh guide" onArrow={(d) => { if (d === 'down' && guide.ready && channels.length) { setFocus('guide-grid'); return false } if (d === 'up') return false }}>
        <div className="flex h-11 items-center gap-2 rounded-full bg-white/12 px-3.5 text-sm whitespace-nowrap font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><RefreshCw size={17} />Refresh</div>
      </Focusable>
      <Focusable focusKey="guide-settings" onEnter={() => setGuideSettings(true)} title="Guide settings" onArrow={(d) => { if (d === 'down' && guide.ready && channels.length) { setFocus('guide-grid'); return false } if (d === 'up') return false }}>
        <div className="flex h-11 items-center gap-2 rounded-full bg-white/12 px-3.5 text-sm whitespace-nowrap font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><SlidersHorizontal size={17} />Settings</div>
      </Focusable>
      <Focusable focusKey="guide-suggest" onEnter={() => setSuggesting(true)} title="Suggested channels" onArrow={(d) => { if (d === 'down' && guide.ready && channels.length) { setFocus('guide-grid'); return false } if (d === 'up') return false }}>
        <div className="flex h-11 items-center gap-2 rounded-full bg-white/12 px-3.5 text-sm whitespace-nowrap font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><Sparkles size={17} />Suggested</div>
      </Focusable>
    </div>
  )

  let body
  if (!channels.length) {
    body = (
      <div className="mx-auto mt-16 max-w-xl text-center">
        <Radio size={46} className="mx-auto text-white/65" />
        <h2 className="mt-5 text-2xl font-extrabold">No channels yet</h2>
        <p className="mt-2 text-white/70">Turn your library into live TV: channels of shows or movies that are always on, so you can jump in wherever they are.</p>
      </div>
    )
  } else if (loading) {
    body = (
      <div className="mx-auto mt-20 max-w-md text-center">
        <Loader2 className="mx-auto animate-spin text-accent" size={42} />
        <h2 className="mt-6 text-2xl font-extrabold">Building your guide…</h2>
        <p className="mt-2 text-white/70">{guide.total ? `Channel ${Math.min(guide.done + 1, guide.total)} of ${guide.total}` : 'Getting started'}</p>
        {slow && (
          <div className="fade-in mt-8">
            <p className="text-white/70">This is taking longer than expected. You can leave and come back: the guide keeps building in the background.</p>
            <div className="mt-4 flex justify-center"><Btn primary focusKey="guide-leave" onEnter={onLeave}><ArrowLeft size={16} />Back to Home</Btn></div>
          </div>
        )}
      </div>
    )
  } else {
    const heroArt = cur?.ar ?? cur?.th
    body = (
      <>
        {/* What's highlighted: artwork and details */}
        <div className="mb-3 flex shrink-0 gap-5 rounded-2xl bg-white/[0.05] p-3 ring-1 ring-white/10">
          <div className="relative aspect-video w-[min(250px,28vw)] shrink-0 overflow-hidden rounded-xl bg-surface">
            {heroArt && <img src={imageUrl(server, heroArt, 640, 360)} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />}
            <div className="absolute inset-0 bg-linear-to-t from-black/70 to-transparent" />
            <div className="absolute bottom-2 left-3 text-sm font-bold">{channels[sel.row]?.seasonal ? '' : `${channels[sel.row]?.number} · `}{channels[sel.row]?.name}</div>
          </div>
          <div className="min-w-0 flex-1 py-1">
            {cur ? <>
              <div className="truncate text-[1.45rem] font-extrabold leading-tight">{cur.title}</div>
              {/* Every line keeps its place whether or not there is anything in it yet, so the panel (and the grid under it) never changes height. */}
              <div className="h-[1.5em] truncate leading-normal text-white/70">{cur.sub}</div>
              <p className="clamp-2 mt-1.5 h-[2.75em] text-sm leading-snug text-white/75">{summary}</p>
              <div className="mt-2 truncate text-sm font-semibold text-white/70">
                {clock(cur.start)} – {clock(cur.end)} · {cur.start <= now && now < cur.end ? <span className="text-accent">On now · {until(cur.end - now)} left</span> : cur.start > now ? `Starts in ${until(cur.start - now)}` : 'Aired'}
              </div>
            </> : <div className="text-white/70">Nothing scheduled.</div>}
          </div>
        </div>

        {/* The grid */}
        <Focusable focusKey="guide-grid" title="Guide" className="min-h-0 flex-1" leftToRail onArrow={move} onEnter={() => { const r = selRef.current.row; if (r >= channels.length) return; if (chanRef.current) setMenu(channels[r]); else setWatching(r) }}
          onLongPress={() => { const { row, t } = selRef.current; if (chanRef.current) { if (channels[row]) setMenu(channels[row]); return } const s = slotAt(rowSlots(row), t) ?? rowSlots(row).find((x) => x.end > t); if (s) setInfo({ slot: s, row }); else if (channels[row]) setMenu(channels[row]) }}>
          <div className="h-full overflow-hidden rounded-2xl bg-[#101016] ring-1 ring-white/10">
            <div ref={track} className="h-full overflow-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              <div className="relative" style={{ width: CH_W + span }}>
                {/* "Now": a line down the whole guide */}
                {now >= origin && now < origin + hours * HOUR && <div className="pointer-events-none absolute inset-y-0 z-[4] w-[2px] bg-accent/80 shadow-[0_0_10px_var(--accent)]" style={{ left: CH_W + ((now - origin) / MIN) * PPM }}><i className="absolute -left-[5px] top-0 size-3 rounded-full bg-accent" /></div>}
                {/* Time ruler */}
                <div className="sticky top-0 z-[8] flex h-11 border-b border-white/10 bg-[#1a1a22]" style={{ width: CH_W + span }}>
                  <div className="sticky left-0 z-[9] flex shrink-0 items-center bg-[#16161d] px-4 text-sm font-bold text-white/70" style={{ width: CH_W }}>{new Date(origin).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</div>
                  <div className="relative" style={{ width: span }}>
                    {ticks.map((t) => <span key={t} className="absolute border-l border-white/15 pl-2 text-sm font-semibold text-white/70" style={{ left: ((t - origin) / MIN) * PPM, height: 44, lineHeight: '44px', top: 0 }}>{clock(t)}</span>)}
                  </div>
                </div>
                {channels.map((ch, row) => {
                  const slots = (guide.slots[ch.id] ?? []).filter(aired)
                  return (
                    <div key={ch.id} className="relative flex border-b border-white/[0.07]" style={{ height: ROW_H, width: CH_W + span }}>
                      <div onPointerDown={() => { selRef.current = { row, t: selRef.current.t }; setSel(selRef.current); setChan(true) }} onContextMenu={() => { selRef.current = { row, t: selRef.current.t }; setChan(true) }}
                        className={`sticky left-0 z-[6] flex shrink-0 items-center gap-3 px-4 transition-colors ${sel.row === row && chan && !away ? 'bg-white text-black' : sel.row === row ? 'bg-[#26262f]' : 'bg-[#16161d]'}`} style={{ width: CH_W, boxShadow: ch.accent ? `inset 3px 0 0 ${ch.accent}` : undefined }}>
                        {ch.seasonal ? <SeasonIcon size={26} /> : <span className={`text-xl font-extrabold tabular-nums ${sel.row === row && chan && !away ? 'text-black' : 'text-white/90'}`}>{ch.number}</span>}
                        <span className="min-w-0 flex-1 text-sm font-semibold leading-tight" style={{ color: ch.accent }}><span className={ch.accent ? '' : sel.row === row && chan && !away ? 'text-black' : 'text-white/75'}>{ch.name}</span></span>
                      </div>
                      <div className="relative" style={{ width: span }}>
                        {slots.length === 0 && <div className="absolute inset-y-0 left-4 flex items-center text-sm text-white/65">Nothing to schedule: this channel has no playable content.</div>}
                        {slots.map((s) => {
                          const left = Math.max(0, ((s.start - origin) / MIN) * PPM)
                          const right = Math.min(span, ((s.end - origin) / MIN) * PPM)
                          const here = !chan && sel.row === row && cur?.start === s.start, on = here && !away
                          return (
                            <div key={s.start} id={`cell-${row}-${s.start}`} onPointerDown={() => { selRef.current = { row, t: s.start + 1 }; setSel(selRef.current); setChan(false) }} onContextMenu={() => { selRef.current = { row, t: s.start + 1 }; setSel(selRef.current); setChan(false) }}
                              className={`absolute inset-y-[3px] rounded-lg py-1.5 ring-1 transition-colors ${on ? 'bg-white text-black ring-white' : here ? 'bg-white/20 ring-white/60' : ch.accent ? '' : 'bg-white/[0.07] ring-white/10'}`}
                              style={{ left: left + 2, width: Math.max(8, right - left - 4), background: !here && ch.accent ? hexA(ch.accent, 0.16) : undefined, ...(!here && ch.accent ? { ['--tw-ring-color' as string]: hexA(ch.accent, 0.4) } : {}) }}>
                              {/* The text stays pinned to the left edge of the visible guide while the block scrolls past, until the block is gone */}
                              <div className="sticky w-fit px-3" style={{ left: CH_W + 2, maxWidth: Math.min(Math.max(8, right - left - 4), 380) }}>
                                <div className="flex items-center gap-1.5 truncate text-md font-bold">{s.start < origin && <span className="opacity-60">◂</span>}<span className="truncate">{s.title}</span></div>
                                <div className={`truncate text-xs ${on ? 'text-black/60' : 'text-white/70'}`}>{s.sub}</div>
                              </div>
                              {s.start <= now && now < s.end && <div className={`absolute inset-x-0 bottom-0 h-[3px] overflow-hidden rounded-b-lg ${on ? 'bg-black/20' : 'bg-white/10'}`}><div className="h-full bg-accent" style={{ width: `${((now - s.start) / (s.end - s.start)) * 100}%` }} /></div>}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </Focusable>
        <p className="mt-2 shrink-0 px-1 text-xs text-white/65">OK tunes a channel · hold OK for channel options · {settings.guideZap === 'sides' ? 'Left and Right change channels while watching · Up or Down for audio and volume' : 'Up and Down change channels while watching · Left or Right for audio and volume'}</p>
      </>
    )
  }

  const draftsDone = useCallback((d: ChannelDraft) => { create([d]); setAdding(false) }, [settings.channels]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex h-screen flex-col px-[var(--gutter)] pb-4 pt-6">
      {header}
      {body}

      {info && <ProgramInfo server={server} slot={info.slot} channel={channels[info.row]} now={now} onClose={() => setInfo(undefined)}
        onOpen={() => { const s = info.slot; setInfo(undefined); onOpenInfo(s) }} onTune={() => { const r = info.row; setInfo(undefined); setWatching(r) }} onOptions={() => { const c = channels[info.row]; setInfo(undefined); if (c) setMenu(c) }} />}
      {adding && <AddChannel server={server} sections={sections} existing={settings.channels} onClose={() => setAdding(false)} onCreate={draftsDone} />}
      {suggesting && <Suggestions server={server} sections={sections} existing={settings.channels} genres={settings.genres} onClose={() => { setSuggesting(false); if (!settings.guideOffered) update({ guideOffered: true }) }} onAdd={(d) => { create(d); setSuggesting(false) }} />}
      {watching !== undefined && <ChannelPlayer server={server} channels={channels} start={watching} onClose={(at) => { setWatching(undefined); setSel({ row: at, t: Date.now() }); setTimeout(() => setFocus('guide-grid'), 150) }} onIdle={() => { setWatching(undefined); onLeave() }} onWatch={(m, ms) => { setWatching(undefined); onWatch(m, ms) }} />}

      {menu && (
        <Layer onClose={() => setMenu(undefined)} scrim="bg-black/55 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(380px,92vw)] -translate-x-1/2 -translate-y-1/2">
          <div className="pop overflow-hidden rounded-3xl bg-[#17171c]/95 p-2 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
            <div className="px-3.5 pb-2 pt-3"><div className="truncate text-base font-bold">{menu.seasonal ? '' : `${menu.number} · `}{menu.name}</div><div className="text-sm text-white/70">{menu.seasonal ? 'Seasonal channel · built from this season’s list' : 'Channel options'}</div></div>
            {!menu.seasonal && <MenuItem icon={<ListChecks size={20} />} label="Edit content" onEnter={() => { setEditing(menu.id); setMenu(undefined) }} />}
            {!menu.seasonal && userChannels.length > 1 && <MenuItem icon={<ArrowUpDown size={20} />} label="Change order" onEnter={() => { setReorder(menu.id); setMenu(undefined) }} />}
            <MenuItem icon={<Languages size={20} />} label="Preferences" onEnter={() => { setPrefsFor(menu); setMenu(undefined) }} />
            <MenuItem icon={<Copy size={20} />} label="Clone channel" onEnter={() => { clone(menu); setMenu(undefined) }} />
            {!menu.seasonal && <MenuItem icon={<Pencil size={20} />} label="Rename" onEnter={() => { setRenaming(menu); setMenu(undefined) }} />}
            {!menu.seasonal && <MenuItem danger icon={<Trash2 size={20} />} label="Delete channel" onEnter={() => remove(menu)} />}
          </div>
        </Layer>
      )}
      {editing && settings.channels.find((c) => c.id === editing) && <ChannelEditor channel={settings.channels.find((c) => c.id === editing)!} server={server} sections={sections} onChange={(patch) => patchChannel(editing, patch)} onClose={() => setEditing(undefined)} />}
      {prefsFor && <Prefs channel={prefsFor.seasonal ? (seasonalChans.find((c) => c.id === prefsFor.id) ?? prefsFor) : (settings.channels.find((c) => c.id === prefsFor.id) ?? prefsFor)} onChange={(p) => setPrefs(prefsFor, p)} onClose={() => setPrefsFor(undefined)} />}
      {reorder && <ReorderChannels channels={userChannels} start={typeof reorder === 'string' ? reorder : undefined} onClose={() => setReorder(undefined)} onSave={saveOrder} />}
      {guideSettings && <GuideDefaults onClose={() => setGuideSettings(false)} />}
      {renaming && <Rename channel={renaming} onClose={() => setRenaming(undefined)} onSave={(n) => rename(renaming, n)} />}
    </div>
  )
}

function MenuItem({ icon, label, onEnter, danger }: { icon: React.ReactNode; label: string; onEnter: () => void; danger?: boolean }) {
  return (
    <Focusable onEnter={onEnter} title={label}>
      <div className={`flex h-12 items-center gap-3 rounded-xl px-3.5 text-md font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${danger ? 'text-red-300 group-data-[hl=true]/f:text-red-700' : ''}`}>{icon}{label}</div>
    </Focusable>
  )
}

/** Move channels up and down, then save: nothing changes until you do. */
function ReorderChannels({ channels, start, onClose, onSave }: { channels: Channel[]; start?: string; onClose: () => void; onSave: (ids: string[]) => void }) {
  const [ids, setIds] = useState(() => channels.map((c) => c.id))
  const byId = (id: string) => channels.find((c) => c.id === id)!
  const changed = ids.some((id, i) => id !== channels[i].id)
  const move = (i: number, d: -1 | 1) => setIds((l) => { const j = i + d; if (j < 0 || j >= l.length) return l; const n = [...l]; [n[i], n[j]] = [n[j], n[i]]; return n })
  useEffect(() => { const t = setTimeout(() => setFocus(`ro-down-${start ?? ids[0]}`), 80); return () => clearTimeout(t) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const arrow = (key: string, icon: React.ReactNode, label: string, off: boolean, onEnter: () => void) => (
    <Focusable focusKey={key} onEnter={off ? undefined : onEnter} title={label}>
      <div className={`grid size-11 place-items-center rounded-full transition-colors ${off ? 'bg-white/5 text-white/65' : 'bg-white/12 group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black'}`}>{icon}</div>
    </Focusable>
  )
  return (
    <Layer onClose={onClose} scrim="bg-black/60 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(520px,94vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop rounded-3xl bg-[#17171c]/95 p-5 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
        <div className="text-lg font-bold">Change channel order</div>
        <p className="mb-3 text-sm text-white/70">Use the arrows to move a channel, then save. Channels are numbered in this order.</p>
        <div className="max-h-[56vh] space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:none]">
          {ids.map((id, i) => (
            <div key={id} className="flex items-center gap-3 rounded-2xl bg-white/[0.06] py-1.5 pl-4 pr-2">
              <span className="w-7 text-xl font-extrabold tabular-nums text-white/90">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate font-semibold">{byId(id).name}</span>
              {arrow(`ro-up-${id}`, <ArrowUp size={20} />, 'Move up', i === 0, () => { move(i, -1); if (i === 1) setTimeout(() => setFocus(`ro-down-${id}`), 0) })}
              {arrow(`ro-down-${id}`, <ArrowDown size={20} />, 'Move down', i === ids.length - 1, () => { move(i, 1); if (i === ids.length - 2) setTimeout(() => setFocus(`ro-up-${id}`), 0) })}
            </div>
          ))}
        </div>
        <div className="mt-4 flex gap-2.5"><Btn onEnter={onClose}>Cancel</Btn><Btn primary disabled={!changed} onEnter={() => onSave(ids)}>Save order</Btn></div>
      </div>
    </Layer>
  )
}

function Rename({ channel, onClose, onSave }: { channel: Channel; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(channel.name)
  return (
    <Layer onClose={onClose} scrim="bg-black/60 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(440px,92vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop rounded-3xl bg-[#17171c]/95 p-6 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
        <div className="mb-4 text-lg font-bold">Rename channel</div>
        <NameField value={name} onChange={setName} placeholder="Channel name" />
        <div className="mt-5 flex gap-2.5"><Btn onEnter={onClose}>Cancel</Btn><Btn primary onEnter={() => name.trim() && onSave(name)}>Save</Btn></div>
      </div>
    </Layer>
  )
}

/** "Want some channels to start with?" A checklist, all ticked: shows you've been watching, and genre channels. */
function Suggestions({ server, sections, existing, genres, onClose, onAdd }: { server: PlexServer; sections: PlexSection[]; existing: Channel[]; genres: string[]; onClose: () => void; onAdd: (d: ChannelDraft[]) => void }) {
  const [list, setList] = useState<Suggestion[]>()
  const [on, setOn] = useState<Set<string>>(new Set())
  useEffect(() => {
    let alive = true
    suggestChannels(server, sections, genres, (k) => getWatchedItems(server, k, 60)).then((l) => {
      if (!alive) return
      const names = new Set(existing.map((c) => c.name.toLowerCase()))
      const fresh = l.filter((s) => !names.has(s.label.toLowerCase()))
      setList(fresh); setOn(new Set(fresh.map((s) => s.id)))
    }).catch(() => alive && setList([]))
    return () => { alive = false }
  }, [server, sections, genres]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (list) { const t = setTimeout(() => setFocus('sug-add'), 150); return () => clearTimeout(t) } }, [list])
  const toggle = (id: string) => setOn((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <Layer onClose={onClose} scrim="bg-black/70 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(720px,94vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop max-h-[88vh] overflow-y-auto rounded-3xl bg-[#17171c]/95 p-6 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
        <div className="flex items-center gap-3 text-xl font-extrabold"><Sparkles className="text-accent" size={22} />Want some channels to start with?</div>
        <p className="mt-1 text-sm text-white/70">Based on what you watch and the genres you picked. Untick any you don’t want.</p>
        <div className="mt-4">
          {!list ? <div className="grid place-items-center py-10"><Loader2 className="animate-spin text-white/70" size={28} /></div>
            : list.length === 0 ? <p className="py-8 text-center text-white/70">Nothing to suggest right now. You can add channels yourself.</p>
            : list.map((s) => <CheckRow key={s.id} label={s.label} sub={s.hint} below on={on.has(s.id)} onEnter={() => toggle(s.id)} />)}
        </div>
        <div className="mt-5 flex gap-2.5">
          <Btn onEnter={onClose}>Not now</Btn>
          <Btn primary focusKey="sug-add" disabled={!list || on.size === 0} onEnter={() => onAdd((list ?? []).filter((s) => on.has(s.id)).map((s) => s.draft))}>Add {on.size || ''} channel{on.size === 1 ? '' : 's'}</Btn>
        </div>
      </div>
    </Layer>
  )
}

const langPills = (value: string | undefined, onPick: (v: string) => void, defaultLabel: string) => (
  <div className="flex flex-wrap gap-2">
    <Pill active={!value} onEnter={() => onPick('')}>{defaultLabel}</Pill>
    {LANGS.map((l) => <Pill key={l.id} active={value === l.id} onEnter={() => onPick(l.id)}>{l.name}</Pill>)}
  </div>
)

/** Guide-wide defaults for audio and subtitles (each channel can override them in its Preferences). */
function GuideDefaults({ onClose }: { onClose: () => void }) {
  const { settings, update } = useSettings()
  return (
    <Layer onClose={onClose} scrim="bg-black/70 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(720px,94vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop max-h-[88vh] overflow-y-auto rounded-3xl bg-[#17171c]/95 p-6 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
        <div className="flex items-center gap-3 text-xl font-extrabold"><SlidersHorizontal className="text-accent" size={22} />Guide settings</div>
        <p className="mt-1 text-sm text-white/70">Defaults for every channel. Each channel can override them from its options (hold OK on a channel).</p>
        <div className="mt-5 space-y-5">
          <div><div className="mb-2 font-bold">Subtitles</div><div className="flex gap-2"><Pill active={settings.guideSubs === 'off'} onEnter={() => update({ guideSubs: 'off' })}>Off</Pill><Pill active={settings.guideSubs === 'on'} onEnter={() => update({ guideSubs: 'on' })}>On</Pill></div></div>
          {settings.guideSubs === 'on' && <div><div className="mb-2 font-bold">Subtitle language</div>{langPills(settings.guideSubLang, (v) => update({ guideSubLang: v || 'en' }), 'English')}</div>}
          <div><div className="mb-2 font-bold">Offer to fix loud or quiet programs</div><div className="flex gap-2"><Pill active={settings.guideLeveling} onEnter={() => update({ guideLeveling: true })}>On</Pill><Pill active={!settings.guideLeveling} onEnter={() => update({ guideLeveling: false })}>Off</Pill></div><p className="mt-2 text-sm text-white/70">Listens to each program in the background. If one needs more than 5 dB of change to sound right, a small prompt asks whether to adjust it; say Yes and that program keeps its new level. Nothing changes without asking. Turn it off and everything plays at its normal volume. Dolby and DTS sent straight to a receiver can’t be adjusted.</p></div>
          <div><div className="mb-2 font-bold">Report long viewing to Plex (experimental)</div><div className="flex gap-2"><Pill active={settings.guideSession} onEnter={() => update({ guideSession: true })}>On</Pill><Pill active={!settings.guideSession} onEnter={() => update({ guideSession: false })}>Off</Pill></div><p className="mt-2 text-sm text-white/70">After 15 minutes on a program longer than 35 minutes, the guide tells Plex you are watching it, like any normal stream, in case the connection is being dropped for looking idle. Plex will show it as playing and may keep a resume position or history entry for that title. Off by default.</p></div>
          <div><div className="mb-2 font-bold">Remote while watching</div><div className="flex gap-2"><Pill active={settings.guideZap !== 'sides'} onEnter={() => update({ guideZap: 'updown' })}>Up / Down change channel</Pill><Pill active={settings.guideZap === 'sides'} onEnter={() => update({ guideZap: 'sides' })}>Left / Right change channel</Pill></div><p className="mt-2 text-sm text-white/70">The other two arrows bring up the player controls.</p></div>
          <div><div className="mb-2 font-bold">Audio language</div>{langPills(settings.guideAudioLang, (v) => update({ guideAudioLang: v }), 'Whatever the file plays by default')}</div>
        </div>
        <div className="mt-6"><Btn primary focusKey="gd-done" onEnter={onClose}>Done</Btn></div>
      </div>
    </Layer>
  )
}

/** One channel's audio and subtitle choices. "Default" follows the guide settings. */
function Prefs({ channel, onChange, onClose }: { channel: Channel; onChange: (p: Channel['prefs']) => void; onClose: () => void }) {
  const p = channel.prefs ?? {}
  const set = (patch: NonNullable<Channel['prefs']>) => onChange({ ...p, ...patch })
  return (
    <Layer onClose={onClose} scrim="bg-black/70 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(720px,94vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop max-h-[88vh] overflow-y-auto rounded-3xl bg-[#17171c]/95 p-6 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
        <div className="flex items-center gap-3 text-xl font-extrabold"><Languages className="text-accent" size={22} />{channel.seasonal ? '' : `${channel.number} · `}{channel.name}: preferences</div>
        <p className="mt-1 text-sm text-white/70">For example: an anime channel with Japanese audio and English subtitles, another with English audio and no subtitles. “Default” uses the guide settings.</p>
        <div className="mt-5 space-y-5">
          <div><div className="mb-2 font-bold">Audio language</div>{langPills(p.audioLang, (v) => set({ audioLang: v }), 'Default')}</div>
          <div><div className="mb-2 font-bold">Subtitles</div>
            <div className="flex gap-2">{(['default', 'off', 'on'] as const).map((m) => <Pill key={m} active={(p.subs ?? 'default') === m} onEnter={() => set({ subs: m })}>{m === 'default' ? 'Default' : m === 'off' ? 'Off' : 'On'}</Pill>)}</div></div>
          {p.subs === 'on' && <div><div className="mb-2 font-bold">Subtitle language</div>{langPills(p.subLang, (v) => set({ subLang: v }), 'Default')}</div>}
        </div>
        <div className="mt-6"><Btn primary focusKey="pf-done" onEnter={onClose}>Done</Btn></div>
      </div>
    </Layer>
  )
}

/** What a long-press on a block shows: the program, and where to go from it. */
function ProgramInfo({ server, slot, channel, now, onClose, onOpen, onTune, onOptions }: { server: PlexServer; slot: Slot; channel?: Channel; now: number; onClose: () => void; onOpen: () => void; onTune: () => void; onOptions: () => void }) {
  const [summary, setSummary] = useState('')
  useEffect(() => { let alive = true; getMetadata(server, slot.key).then((m) => alive && setSummary(m.summary ?? '')).catch(() => {}); return () => { alive = false } }, [server, slot.key])
  const airing = slot.start <= now && now < slot.end
  return (
    <Layer onClose={onClose} scrim="bg-black/65 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(640px,94vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop max-h-[88vh] overflow-y-auto rounded-3xl bg-[#17171c]/95 p-6 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
        <div className="flex gap-5">
          {slot.th && <img src={imageUrl(server, slot.th, 240, 360)} alt="" draggable={false} className="h-40 w-[6.6rem] shrink-0 rounded-xl bg-surface object-cover" />}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold uppercase tracking-[0.06em] text-white/65">{channel ? `${channel.seasonal ? '' : `${channel.number} · `}${channel.name}` : ''}</div>
            <div className="mt-1 text-2xl font-extrabold leading-tight">{slot.title}</div>
            {slot.sub && <div className="mt-0.5 text-white/70">{slot.sub}</div>}
            <div className="mt-2 text-sm font-semibold text-white/70">{clock(slot.start)} – {clock(slot.end)} · {airing ? <span className="text-accent">On now · {until(slot.end - now)} left</span> : slot.start > now ? `Starts in ${until(slot.start - now)}` : 'Aired'}</div>
            <p className="clamp-3 mt-3 text-md leading-relaxed text-white/75">{summary}</p>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2.5">
          <Btn primary focusKey="pi-open" onEnter={onOpen}><InfoIcon size={16} />{slot.show ? 'Go to the show' : 'Go to the movie'}</Btn>
          {airing && <Btn onEnter={onTune}><PlayIcon size={16} />Tune in</Btn>}
          <Btn onEnter={onOptions}><ListChecks size={16} />Channel options</Btn>
          <Btn onEnter={onClose}>Close</Btn>
        </div>
      </div>
    </Layer>
  )
}
