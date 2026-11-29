import { useEffect, useState, type ReactNode } from 'react'
import { reveal } from '../lib/scroll'
import { UpdateDot, useUpdatePending } from './UpdateDot'
import { SwapText } from './SwapText'
import { useBooted } from '../lib/boot'
import { Bookmark, Film, MonitorPlay, Radio, RefreshCw, Library as LibraryIcon, Home, LayoutDashboard, Search, Tv } from 'lucide-react'
import { FocusContext, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { Focusable } from './Focusable'
import { useFocusedKey, useInputMode, useTyping } from '../lib/input'
import { useSeason } from '../lib/settings'
import { SeasonIcon } from './SeasonIcon'
import { Layer } from './Layer'
import { Logo } from './Logo'
import { Avatar } from './Avatar'
import type { PlexSection } from '../lib/plex'
import type { HomeTab } from '../lib/settings'

export type ListSource = { kind: 'genre'; tab: HomeTab; genre: string; sectionKey?: string } | { kind: 'collection'; id: string } | { kind: 'seasonal'; id: string } | { kind: 'actor'; name: string; id?: string }
import type { HolidayId } from '../lib/holidayEpisodes'
export type View =
  | { type: 'home'; tab?: HomeTab } | { type: 'libraries' } | { type: 'search' } | { type: 'watchlist' } | { type: 'guide'; /** Start watching this channel as the guide opens. */ tune?: string } | { type: 'live' } | { type: 'dashboard' } | { type: 'holiday'; id: HolidayId; show?: string } | { type: 'library'; section: PlexSection }
  | { type: 'browse'; kind: 'genres' | 'collections'; tab: HomeTab; section?: PlexSection }
  | { type: 'list'; title: string; subtitle?: string; source: ListSource }

function CountBadge({ n }: { n: number }) {
  return <span className="absolute right-[9px] top-[-3px] grid h-[17px] min-w-[17px] place-items-center rounded-full bg-accent px-1 text-[0.66rem] font-extrabold leading-none text-black ring-2 ring-black/60">{n > 9 ? '9+' : n}</span>
}

function NavItem({ icon, label, active, onEnter, onLongPress, focusKey, badge }: { icon: ReactNode; label: string; active?: boolean; onEnter: () => void; onLongPress?: () => void; focusKey?: string; /** A small count on the icon. */ badge?: number }) {
  return (
    <Focusable focusKey={focusKey} onEnter={onEnter} onLongPress={onLongPress} title={label} rightToContent onFocus={(el) => reveal(el, { block: 'nearest' })}>
      <div className={`relative flex h-12 items-center overflow-hidden rounded-xl transition-colors duration-200 group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${active ? 'text-white' : 'text-white/70'}`}>
        {active && <i className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r bg-accent group-data-[hl=true]/f:bg-black" />}
        <span className="relative grid w-[52px] shrink-0 place-items-center">{icon}{!!badge && <CountBadge n={badge} />}</span>
        <span className="whitespace-nowrap pr-5 text-[0.95rem] font-semibold opacity-0 transition-opacity duration-200 group-data-[open=true]/nav:opacity-100">{label}</span>
      </div>
    </Focusable>
  )
}

interface Props {
  sections: PlexSection[]
  /** Every library on the server, including ones switched off in Settings (for "View all libraries"). */
  everySection: PlexSection[]
  view: View
  onNavigate: (v: View) => void
  profileName: string
  profileThumb?: string
  brand: string
  avatarLogo: boolean
  onProfile: () => void
  /** Server owner only. */
  showDashboard?: boolean
  /** Streams playing on the server right now (shown on the Dashboard icon). */
  streams?: number
  /** The TV Guide is switched on in Settings. */
  tvGuide?: boolean
  /** A Live TV playlist has been added in Settings. */
  live?: boolean
  /** Ask the server to scan a library for new content. */
  onScan?: (s: PlexSection) => void
}

export function Sidebar({ sections, everySection, view, onNavigate, profileName, profileThumb, brand, avatarLogo, onProfile, showDashboard, streams, tvGuide, live, onScan }: Props) {
  const mode = useInputMode()
  const update = useUpdatePending()
  const booted = useBooted()
  const typing = useTyping()
  const season = useSeason()
  const [hover, setHover] = useState(false)
  const { ref, focusKey, hasFocusedChild } = useFocusable({ focusKey: 'SIDEBAR', trackChildren: true, saveLastFocusedChild: true })
  // With a mouse, the rail follows the pointer; with a remote/keyboard it follows focus. (Fixes it staying open after you click away.)
  // With a remote or keyboard it follows focus only: a pointer that merely rests over the rail (or a TV that reports a phantom hover) must
  // never hold it open once you've moved off it. With a mouse it follows the pointer.
  const focusedKey = useFocusedKey()
  const railFocused = !!focusedKey && (focusedKey.startsWith('nav-') || focusedKey === 'SIDEBAR')   // where the cursor really is, not a cached flag
  const open = mode === 'mouse' ? hover : (hasFocusedChild || railFocused) && railFocused && !typing
  useEffect(() => { if (mode === 'key') setHover(false) }, [mode])
  const isLib = (k: string) => view.type === 'library' && view.section.key === k
  // Only the first few libraries are listed; "View all" opens a scrollable picker with every one.
  const LIMIT = 5
  const [picker, setPicker] = useState(false)
  const [scanMenu, setScanMenu] = useState<PlexSection>()   // long-press / right-click on a library

  const listed = sections.slice(0, LIMIT)

  return (
    <FocusContext.Provider value={focusKey}>
      <nav ref={ref} data-open={open} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        className={`group/nav fixed inset-y-0 left-0 z-[45] flex flex-col px-3 py-6 transition-[width] duration-300 ease-out-expo max-md:hidden ${open ? 'w-[264px]' : 'w-[var(--rail)]'}`}>
        {/* Soft scrim instead of a hard panel, so the artwork behind stays part of the page */}
        <div aria-hidden className={`pointer-events-none absolute inset-y-0 left-0 -z-10 bg-linear-to-r transition-all duration-500 ease-out-expo ${open ? 'w-[520px] from-black/95 via-black/80 via-45% to-transparent' : 'w-[160px] from-black/60 to-transparent'}`} />
        <div className="mb-6 flex h-14 items-center overflow-hidden">
          <span className="grid w-[52px] shrink-0 place-items-center">
            <span className="relative">
              {avatarLogo ? <Avatar name={profileName} thumb={profileThumb} size={34} /> : <Logo size={52} />}
              {season && avatarLogo && <SeasonIcon size={21} className="absolute right-0.5 top-0 drop-shadow" />}
            </span>
          </span>
          <span className={`whitespace-nowrap font-display text-[1.4rem] leading-none tracking-[0.01em] [-webkit-text-stroke:0.035em_currentColor] transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`}><SwapText text={brand} id="sidebar" hold={!booted} /></span>
        </div>

        <div className="space-y-1">
          <NavItem focusKey="nav-home" icon={<Home size={22} />} label="Home" active={view.type === 'home'} onEnter={() => onNavigate({ type: 'home' })} />
          <NavItem focusKey="nav-search" icon={<Search size={22} />} label="Search" active={view.type === 'search'} onEnter={() => onNavigate({ type: 'search' })} />
          <NavItem focusKey="nav-watchlist" icon={<Bookmark size={22} />} label="Watchlist" active={view.type === 'watchlist'} onEnter={() => onNavigate({ type: 'watchlist' })} />
          {tvGuide && <NavItem focusKey="nav-guide" icon={<Radio size={22} />} label="TV Guide" active={view.type === 'guide'} onEnter={() => onNavigate({ type: 'guide' })} />}
          {live && <NavItem focusKey="nav-live" icon={<MonitorPlay size={22} />} label="Live TV" active={view.type === 'live'} onEnter={() => onNavigate({ type: 'live' })} />}
        </div>

        {/* Libraries scroll on their own so a long list never pushes the profile button off screen */}
        <div className="mt-6 flex min-h-0 flex-1 flex-col">
          <div className={`mb-2 h-4 shrink-0 overflow-hidden whitespace-nowrap px-[18px] font-display text-[0.95rem] uppercase leading-4 tracking-[0.01em] text-white/85 transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`}>Libraries</div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain py-1">
            {listed.map((s) => (
              <NavItem key={s.key} focusKey={`nav-lib-${s.key}`} icon={s.type === 'movie' ? <Film size={22} /> : <Tv size={22} />} label={s.title} active={isLib(s.key)} onEnter={() => onNavigate({ type: 'library', section: s })} onLongPress={() => setScanMenu(s)} />
            ))}
          </div>
        </div>

        {scanMenu && (
          <Layer onClose={() => setScanMenu(undefined)} scrim="bg-black/55 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(360px,92vw)] -translate-x-1/2 -translate-y-1/2">
            <div className="pop overflow-hidden rounded-3xl bg-[#17171c]/95 p-2 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
              <div className="px-3.5 pb-2 pt-3"><div className="truncate text-[1.02rem] font-bold">{scanMenu.title}</div><div className="text-sm text-white/70">Library</div></div>
              <Focusable onEnter={() => { const s = scanMenu; setScanMenu(undefined); onScan?.(s) }} title="Scan library">
                <div className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><RefreshCw size={20} /><span><span className="block">Scan library</span><span className="block text-xs font-normal opacity-60">Look for new, changed or removed files</span></span></div>
              </Focusable>
              <Focusable onEnter={() => { const s = scanMenu; setScanMenu(undefined); onNavigate({ type: 'library', section: s }) }} title="Open library">
                <div className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">{scanMenu.type === 'movie' ? <Film size={20} /> : <Tv size={20} />}Open</div>
              </Focusable>
            </div>
          </Layer>
        )}
        {picker && <LibraryPicker sections={everySection} shown={sections} activeKey={view.type === 'library' ? view.section.key : undefined} onClose={() => setPicker(false)} onPick={(x) => { setPicker(false); onNavigate({ type: 'library', section: x }) }} />}

        <div className="mt-3 shrink-0">
          {sections.length > 0 && <div className="mb-1"><NavItem focusKey="nav-lib-more" icon={<LibraryIcon size={22} />} label="View all libraries" active={view.type === 'library' && sections.findIndex((x) => isLib(x.key)) >= LIMIT} onEnter={() => setPicker(true)} /></div>}
          {showDashboard && <div className="mb-1"><NavItem focusKey="nav-dashboard" icon={<LayoutDashboard size={22} />} label="Dashboard" badge={streams} active={view.type === 'dashboard'} onEnter={() => onNavigate({ type: 'dashboard' })} /></div>}
          <Focusable focusKey="nav-profile" onEnter={onProfile} title="Profile" rightToContent>
            <div className="flex h-14 items-center overflow-hidden rounded-xl transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">
              <span className="relative grid w-[52px] shrink-0 place-items-center"><Avatar name={profileName} thumb={profileThumb} size={32} />{update && <UpdateDot className="absolute right-[7px] top-[-2px]" />}</span>
              <span className="whitespace-nowrap pr-5 text-[0.95rem] font-semibold opacity-0 transition-opacity duration-200 group-data-[open=true]/nav:opacity-100">{profileName}</span>
            </div>
          </Focusable>
        </div>
      </nav>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-stretch justify-around border-t border-white/10 bg-[#0d0d11]/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
        {([
          { label: 'Home', icon: <Home size={22} />, active: view.type === 'home', go: () => onNavigate({ type: 'home' }) },
          { label: 'Search', icon: <Search size={22} />, active: view.type === 'search', go: () => onNavigate({ type: 'search' }) },
          { label: 'Watchlist', icon: <Bookmark size={22} />, active: view.type === 'watchlist', go: () => onNavigate({ type: 'watchlist' }) },
          ...(tvGuide ? [{ label: 'TV Guide', icon: <Radio size={22} />, active: view.type === 'guide', go: () => onNavigate({ type: 'guide' }) }] : []),
          ...(live ? [{ label: 'Live TV', icon: <MonitorPlay size={22} />, active: view.type === 'live', go: () => onNavigate({ type: 'live' }) }] : []),
          ...sections.map((s) => ({ label: s.title, icon: s.type === 'movie' ? <Film size={22} /> : <Tv size={22} />, active: isLib(s.key), go: () => onNavigate({ type: 'library', section: s }) })),
          ...(showDashboard ? [{ label: 'Dashboard', icon: <span className="relative"><LayoutDashboard size={22} />{!!streams && <CountBadge n={streams} />}</span>, active: view.type === 'dashboard', go: () => onNavigate({ type: 'dashboard' }) }] : []),
          { label: 'You', icon: <span className="relative"><Avatar name={profileName} thumb={profileThumb} size={24} />{update && <UpdateDot className="absolute -right-1.5 -top-1.5" />}</span>, active: false, go: onProfile },
        ]).map((t) => (
          <button key={t.label} onClick={t.go} className={`flex flex-1 flex-col items-center gap-1 py-2.5 text-[0.68rem] font-semibold ${t.active ? 'text-white' : 'text-white/70'}`}>
            {t.icon}{t.label}
          </button>
        ))}
      </nav>
    </FocusContext.Provider>
  )
}

/** Every library in a scrollable popup: pick one to open it. */
function LibraryPicker({ sections, shown, activeKey, onClose, onPick }: { sections: PlexSection[]; shown: PlexSection[]; activeKey?: string; onClose: () => void; onPick: (s: PlexSection) => void }) {
  return (
    <Layer onClose={onClose} scrim="bg-black/60 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(420px,92vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop overflow-hidden rounded-3xl bg-[#17171c]/95 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10 backdrop-blur-2xl">
        <div className="px-5 pb-2 pt-5 font-display text-[1.4rem] tracking-[0.01em]">LIBRARIES</div>
        <div className="max-h-[min(60vh,520px)] space-y-0.5 overflow-y-auto overscroll-contain p-2 pt-1">
          {sections.map((s) => (
            <Focusable key={s.key} focusKey={`pick-lib-${s.key}`} onEnter={() => onPick(s)} title={s.title}>
              <div className={`flex h-12 items-center gap-3 rounded-xl px-3.5 text-[0.98rem] font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${s.key === activeKey ? 'text-accent' : ''}`}>
                {s.type === 'movie' ? <Film size={20} /> : <Tv size={20} />}<span className="min-w-0 flex-1 truncate">{s.title}</span>{!shown.some((x) => x.key === s.key) && <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[0.7rem] font-bold uppercase tracking-wide text-white/70 group-data-[hl=true]/f:bg-black/10 group-data-[hl=true]/f:text-black/60">Hidden</span>}
              </div>
            </Focusable>
          ))}
        </div>
      </div>
    </Layer>
  )
}
