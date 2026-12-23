import { useEffect, useState } from 'react'
import { Clapperboard, Sparkles, TrendingUp, Tv, Wand2 } from 'lucide-react'
import { Hero, HeroSkeleton } from './Hero'
import { tabStats, type AnimeInfo, type Tab, type TabStat } from '../lib/homeData'
import type { PlexMedia, PlexSection, PlexServer } from '../lib/plex'

const LOOKS: Partial<Record<Tab, { title: string; icon: React.ReactNode }>> = {
  foryou: { title: 'Picked for you', icon: <Wand2 size={17} /> },
  trending: { title: 'Trending this week', icon: <TrendingUp size={17} /> },
  movie: { title: 'Movies', icon: <Clapperboard size={17} /> },
  show: { title: 'Shows', icon: <Tv size={17} /> },
  anime: { title: 'Anime', icon: <Sparkles size={17} /> },
}
export const hasTabBanner = (t: Tab) => !!LOOKS[t]
const MAX_PICKS = 10

/** The top of the For You, Trending, Movies, Shows and Anime tabs: the same banner as Home, with a line saying which page this is and a little about it. */
export function TabBanner({ tab, server, visible, anime, picks, hero, rotate, topGenres, count, profileName, tabKey, note, onPlay, onInfo }: {
  tab: Tab; server: PlexServer; visible: PlexSection[]; anime?: AnimeInfo; /** The banner's titles; not there yet while they are being picked. */ picks?: PlexMedia[]; /** The banner is switched on in Settings. */ hero: boolean; rotate: boolean
  /** For You: the genres the picks lean towards. */ topGenres: string[]; /** For You and Trending: how many titles the page has. */ count: number; profileName: string; tabKey: string
  /** Something about the title on show ("#3 in movies"). */ note?: (m: PlexMedia) => string | undefined; onPlay: (m: PlexMedia) => void; onInfo: (m: PlexMedia) => void
}) {
  const look = LOOKS[tab]!
  const [stats, setStats] = useState<TabStat[]>([])
  const counted = tab !== 'foryou' && tab !== 'trending'
  useEffect(() => {
    let alive = true
    setStats([])
    if (counted) tabStats(server, visible, tab, anime).then((s) => alive && setStats(s)).catch(() => {})
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, tab, visible.map((s) => s.key).join(','), anime])
  const title = tab === 'foryou' && profileName ? `Picked for ${profileName}` : look.title
  const facts = tab === 'foryou' ? topGenres.slice(0, 3) : tab === 'trending' ? (count > 0 ? [`${count} on your server`] : []) : stats.filter((s) => s.value > 0).map((s) => `${s.value.toLocaleString()} ${s.label}`)

  const line = (m?: PlexMedia) => {
    const extra = m && note?.(m)
    return (
      <div className="flex items-center gap-x-3 whitespace-nowrap text-md font-semibold text-white/80">
        <span className="flex items-center gap-2 font-extrabold text-white"><span className="text-accent">{look.icon}</span>{title}</span>
        {(extra ? [extra] : facts).map((f) => <span key={f} className="flex items-center gap-3"><i className="size-1 rounded-full bg-white/50" />{f}</span>)}
      </div>
    )
  }
  if (hero && !picks) return <HeroSkeleton short />
  if (hero && picks?.length) return <Hero heading={line} items={picks.slice(0, MAX_PICKS)} server={server} rotate={rotate} tabKey={tabKey} onPlay={onPlay} onInfo={onInfo} />
  return (
    <div className="px-[var(--gutter)] pb-8 pt-28">
      <h1 className="text-[2.4rem] font-extrabold leading-tight tracking-[-0.03em]">{title}</h1>
      {facts.length > 0 && <p className="mt-1 text-md text-white/75">{facts.join(' · ')}</p>}
    </div>
  )
}
