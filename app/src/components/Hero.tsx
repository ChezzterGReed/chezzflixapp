import { useEffect, useRef, useState, type ReactNode } from 'react'
import { holdScroll, scrollTo } from '../lib/scroll'
import { FadeArt } from './FadeArt'
import { TitleSwap, warmImages } from './TitleSwap'
import { BIG_IMAGE } from '../lib/perf'
import { Info, Play } from 'lucide-react'
import { FocusContext, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { Focusable } from './Focusable'
import { MorphLabel } from './MorphLabel'
import { useSettings } from '../lib/settings'
import { useFocusedWhere } from '../lib/input'
import { onHomeCard } from '../lib/spot'
import { backdropPath, episodeLabel, formatRuntime, imageUrl, logoPath, type PlexMedia, type PlexServer } from '../lib/plex'

const ROTATE_MS = 8000
const HOME_HERO = 'h-[66vh] min-h-[540px] max-h-[820px]', TAB_HERO = 'h-[60vh] min-h-[480px] max-h-[760px]'

export function playLabel(m: PlexMedia): string {
  if (m.holidaySlide) return 'Play'
  const next = m.type === 'show' ? m.OnDeck?.Metadata : undefined
  if (next) return `${next.viewOffset ? 'Resume' : 'Play'} ${episodeLabel(next)}`.trim()
  return m.viewOffset ? 'Resume' : 'Play'
}

export function Meta({ m }: { m: PlexMedia }) {
  const score = m.audienceRating ?? m.rating
  const length = m.type === 'show' ? (m.childCount ? `${m.childCount} Season${m.childCount > 1 ? 's' : ''}` : '') : formatRuntime(m.duration)
  const bits = [m.year, length, ...(m.Genre ?? []).slice(0, 3).map((g) => g.tag)].filter(Boolean)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-md font-medium text-white/85">
      {score ? <span className="flex items-center gap-1 font-bold text-white"><span className="text-accent">★</span>{score.toFixed(1)}</span> : null}
      {m.contentRating && <span className="rounded border border-white/40 px-1.5 py-px text-xs font-semibold">{m.contentRating}</span>}
      {bits.map((b, i) => <span key={i} className="flex items-center gap-3">{i > 0 || score || m.contentRating ? <i className="size-1 rounded-full bg-white/40" /> : null}{b}</span>)}
    </div>
  )
}

interface Props { /** The tabs (Movies, For You, …): a line above the title saying what this page is, and a slightly shorter banner. */ heading?: (m: PlexMedia) => ReactNode; items: PlexMedia[]; server: PlexServer; rotate: boolean; /** Focus key of the active tab, so Up from the banner reaches the tab bar. */ tabKey: string; onPlay: (m: PlexMedia) => void; onInfo: (m: PlexMedia) => void }

export function Hero({ heading, items, server, rotate, tabKey, onPlay, onInfo }: Props) {
  const { settings } = useSettings()
  const [i, setI] = useState(0)
  // Pauses only while the pointer rests on the title/buttons (so you can read or click) — never because the Play button happens to hold focus.
  const [hover, setHover] = useState(false)
  const { ref, focusKey } = useFocusable({ trackChildren: true, focusKey: 'HERO', saveLastFocusedChild: true, autoRestoreFocus: false })
  const [onScreen, setOnScreen] = useState(true)
  // No sliding while the banner is scrolled out of view (and its buttons changing mustn't pull the page back up).
  useEffect(() => {
    const el = ref.current as HTMLElement | null
    if (!el) return
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting && e.intersectionRatio > 0.4), { threshold: [0, 0.4, 1] })
    io.observe(el)
    return () => io.disconnect()
  }, [ref])
  const below = useFocusedWhere(onHomeCard)   // the cursor is down in the rows: the banner that follows it covers this one
  const paused = below || hover || !rotate || items.length < 2 || !onScreen
  // Set while the slideshow advances itself: the buttons remount and briefly regain focus, which must not scroll the page.
  const auto = useRef(false)

  useEffect(() => {
    if (paused) return
    if (document.documentElement.dataset.nativeVideo) return   // a video is playing over the page: stay still
    const t = setTimeout(() => { if (document.documentElement.dataset.nativeVideo) return; auto.current = true; holdScroll(1600); setI((x) => (x + 1) % items.length); setTimeout(() => { auto.current = false }, 700) }, ROTATE_MS)
    return () => clearTimeout(t)
  }, [i, paused, items.length])

  const m = items[i] ?? items[0]   // (a remade banner can be shorter than the one before)
  const artOf = (x: PlexMedia) => imageUrl(server, backdropPath(x), BIG_IMAGE.w, BIG_IMAGE.h)
  const logoOf = (x: PlexMedia) => (logoPath(x) ? imageUrl(server, logoPath(x), 800, 300) : undefined)
  // The next picture and logo are fetched ahead, so words and picture change together.
  const next = items.length > 1 ? items[(i + 1) % items.length] : undefined
  const ahead = next && artOf(next), aheadLogo = next && logoOf(next)
  useEffect(() => warmImages(ahead, aheadLogo), [ahead, aheadLogo])
  // Long titles get a smaller size (and a wider column) so they wrap into fewer lines and the banner never grows up under the tab bar.
  const long = m.title.length > 34 ? 2 : m.title.length > 18 ? 1 : 0
  const titleSize = ['text-[clamp(2.6rem,5.6vw,5.4rem)]', 'text-[clamp(2.3rem,4.6vw,4.2rem)]', 'text-[clamp(2rem,3.6vw,3.2rem)]'][long]
  // The tab bar floats over the banner, so spatial navigation can't tell it's "above": go there directly.
  const up = (dir: string) => { if (dir === 'up') { setFocus(tabKey); return false } }
  const toTop = () => { if (!auto.current) scrollTo(window, 'y', 0) }

  return (
    <FocusContext.Provider value={focusKey}>
      <header ref={ref}
        className={`relative w-full overflow-hidden ${heading ? TAB_HERO : HOME_HERO}`}>
        <FadeArt src={artOf(m)} className="object-[50%_20%]" />
        <div className="absolute inset-0 bg-linear-to-r from-bg via-bg/70 via-35% to-transparent to-75%" />
        {m.holidaySlide && <div key={`wash-${m.ratingKey}`} className="fade-up absolute inset-0 bg-[radial-gradient(ellipse_at_15%_85%,color-mix(in_srgb,var(--accent)_38%,transparent),transparent_60%)]" />}
        <div className="absolute inset-0 bg-linear-to-t from-bg via-transparent via-40% to-transparent" />
        <div className="absolute inset-x-0 top-0 h-40 bg-linear-to-b from-black/60 to-transparent" />

        <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} className="absolute bottom-[9%] left-[var(--gutter)] max-w-[min(760px,60vw)]">
          <TitleSwap id={m.ratingKey} logo={logoOf(m)} enter="fade-up">{(logo) => <>
          {heading && <div className="mb-3">{heading(m)}</div>}
          {m.newSeason && <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-accent px-3.5 py-1 text-sm font-extrabold uppercase tracking-[0.04em] text-white shadow-lg [text-shadow:0_1px_2px_rgba(0,0,0,.4)]">New Season<span className="font-semibold normal-case tracking-normal opacity-90">· S{m.newSeason.season}{m.newSeason.count > 1 ? ` · ${m.newSeason.count} new episodes` : ''}</span></div>}
          {m.holidaySlide && <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-accent px-3.5 py-1 text-sm font-extrabold uppercase tracking-[0.04em] text-white shadow-lg [text-shadow:0_1px_2px_rgba(0,0,0,.4)]">{m.holidaySlide.label}</div>}
          {logo
            ? <img src={logo} decoding="sync" alt={m.title} className={`mb-5 ${heading ? 'max-h-28' : 'max-h-36'} max-w-[28rem] object-contain object-left drop-shadow-2xl`} />
            : <h1 className={`mb-4 ${titleSize} text-balance font-extrabold leading-[1] tracking-[-0.035em] drop-shadow-2xl`}>{m.title}</h1>}
          <Meta m={m} />
          {settings.showInfo && <p className={`${long || heading ? 'clamp-2' : 'clamp-3'} mt-4 max-w-[34rem] text-base leading-relaxed text-white/80`}>{m.summary}</p>}
          </>}</TitleSwap>
          <div className="mt-7 flex items-center gap-3">
            <Focusable focusKey="hero-play" onEnter={() => onPlay(m)} onFocus={toTop} onArrow={up} title="Play" leftToRail>
              <div className="flex h-13 items-center gap-2.5 whitespace-nowrap rounded-full prim px-8 text-base font-bold transition-all duration-200 group-hover/f:brightness-110 group-data-[hl=true]/f:scale-105">
                <Play size={20} fill="currentColor" className="shrink-0" /><MorphLabel text={playLabel(m)} />
              </div>
            </Focusable>
            <Focusable focusKey="hero-info" onEnter={() => onInfo(m)} onFocus={toTop} onArrow={up} title="More info">
              <div className="flex h-13 items-center gap-2.5 whitespace-nowrap rounded-full bg-white/15 px-7 text-base font-semibold transition-all duration-200 group-hover/f:bg-white/25 group-data-[hl=true]/f:scale-105 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">
                <Info size={20} className="shrink-0" /><MorphLabel text={m.holidaySlide ? m.holidaySlide.explore : 'More info'} />
              </div>
            </Focusable>
          </div>
        </div>

        {items.length > 1 && (
          <div className="absolute bottom-[11%] right-[var(--gutter)] flex items-center">
            {items.map((it, n) => (
              <Focusable key={it.ratingKey} onEnter={() => setI(n)} onFocus={() => setI(n)} onArrow={up} title={`Show ${it.title}`}>
                <div className="group/dot grid size-8 place-items-center" aria-current={n === i}>
                  <span className={`block rounded-full transition-all duration-300 group-hover/dot:scale-125 group-data-[hl=true]/f:scale-150 group-data-[hl=true]/f:bg-white ${n === i ? 'size-3 bg-accent shadow-[0_0_12px_var(--accent)]' : 'size-2 bg-white/40 group-hover/dot:bg-white/80'}`} />
                </div>
              </Focusable>
            ))}
          </div>
        )}
      </header>
    </FocusContext.Provider>
  )
}

export function HeroSkeleton({ short }: { short?: boolean }) {
  return (
    <div className={`relative w-full ${short ? TAB_HERO : HOME_HERO}`}>
      <div className="skeleton absolute inset-0" />
      <div className="absolute bottom-[12%] left-[var(--gutter)] space-y-4">
        <div className="h-16 w-96 rounded-lg bg-white/5" /><div className="h-4 w-72 rounded bg-white/5" /><div className="h-4 w-[30rem] rounded bg-white/5" />
      </div>
    </div>
  )
}
