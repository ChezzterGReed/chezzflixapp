import { useEffect, useRef, useState } from 'react'
import { Meta } from './Hero'
import { useFocusedWhere } from '../lib/input'
import { isFast, whenCalm } from '../lib/calm'
import { useDissolveArt } from '../lib/dissolveArt'
import { BIG_IMAGE } from '../lib/perf'
import { onHomeCard, SPOT_VH, useSpot } from '../lib/spot'
import { useSettings } from '../lib/settings'
import { mediaFits } from '../lib/ratings'
import { backdropPath, episodeLabel, imageUrl, isSpoilerRisk, type PlexMedia, type PlexServer } from '../lib/plex'

const ART_WAIT = 280   // ms the cursor rests on a title before its picture is fetched

const goesAway = (k: string | null) => !!k && /^(hero-|tab-|explore-|HERO)/.test(k)

/** Classic Home: while the cursor is in the rows, the banner shows whatever it is on. Rows slide underneath it. */
export function SpotBanner({ server }: { server: PlexServer }) {
  const { settings } = useSettings()
  const live = useSpot()
  const inRows = useFocusedWhere(onHomeCard), away = useFocusedWhere(goesAway)
  // It stays put while a menu or the side bar has the cursor, and leaves only when the cursor is back up in the banner or down past the rows.
  const [on, setOn] = useState(false)
  useEffect(() => { if (inRows) setOn(true); else if (away) setOn(false) }, [inRows, away])
  // The words follow the cursor (once it isn't racing); the picture follows a moment later, and only once it has been fetched.
  const [m, setM] = useState<PlexMedia>()
  useEffect(() => { if (!live) return; if (!isFast()) { setM(live); return } return whenCalm(() => setM(live)) }, [live])
  const src = m ? imageUrl(server, backdropPath(m) ?? m.art ?? m.thumb, Math.round(BIG_IMAGE.w * 0.75), Math.round(BIG_IMAGE.h * 0.75)) : undefined
  // The picture is taller than the banner: the rest of it carries on behind the row you're in.
  const front = useRef<HTMLDivElement>(null), behind = useRef<HTMLDivElement>(null)
  useDissolveArt([front, behind], src, ART_WAIT, on)
  const show = on && !!m && mediaFits(m, settings.maxRating)
  const isEp = m?.type === 'episode'
  const title = m ? (isEp ? m.grandparentTitle ?? m.title : m.title) : ''
  const hush = !!m && settings.hideSpoilers && isSpoilerRisk(m)
  return (
    <>
    <div ref={behind} aria-hidden className={`pointer-events-none fixed inset-0 z-0 overflow-hidden transition-opacity duration-200 ${show ? 'opacity-100' : 'opacity-0'}`} />
    <div aria-hidden className={`pointer-events-none fixed inset-x-0 top-0 z-20 overflow-hidden bg-bg transition-opacity duration-200 ${show ? 'opacity-100' : 'opacity-0'}`} style={{ height: `${SPOT_VH}vh` }}>
      <div ref={front} className="absolute inset-0" />
      {m && (
        <div className="absolute bottom-5 left-[var(--gutter)] w-[min(34rem,44vw)] [text-shadow:0_1px_10px_rgba(0,0,0,.55)]">
          <div className={`clamp-2 text-balance font-extrabold leading-[1.02] tracking-[-0.035em] ${title.length > 26 ? 'text-[2.2rem]' : 'text-[2.8rem]'}`}>{title}</div>
          <div className="mt-3 flex items-center gap-x-3 overflow-hidden whitespace-nowrap [&>div]:flex-nowrap">
            {isEp && <span className="text-md font-bold">{[episodeLabel(m), hush ? '' : m.title].filter(Boolean).join(' · ')}</span>}
            <Meta m={m} />
          </div>
          {/* (Always two lines tall, whatever there is to say, so nothing moves from one title to the next.) */}
          {settings.showInfo && <p className="clamp-3 mt-3 min-h-[4.875em] text-md leading-relaxed text-white/80">{hush ? '' : m.summary}</p>}
        </div>
      )}
    </div>
    </>
  )
}
