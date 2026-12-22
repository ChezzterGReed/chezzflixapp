import { useEffect, useState } from 'react'
import { Meta } from './Hero'
import { useFocusedWhere } from '../lib/input'
import { isFast, whenCalm } from '../lib/calm'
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
  const [art, setArt] = useState<{ now?: string; old?: string }>({})
  useEffect(() => {
    if (!src || !on) return
    let img: HTMLImageElement | undefined
    const t = setTimeout(() => { img = new Image(); img.onload = () => setArt((a) => (a.now === src ? a : { now: src, old: a.now })); img.src = src }, ART_WAIT)
    return () => { clearTimeout(t); if (img) img.onload = null }
  }, [src, on])
  const show = on && !!m && mediaFits(m, settings.maxRating)
  const isEp = m?.type === 'episode'
  const title = m ? (isEp ? m.grandparentTitle ?? m.title : m.title) : ''
  const hush = !!m && settings.hideSpoilers && isSpoilerRisk(m)
  return (
    <div aria-hidden className={`pointer-events-none fixed inset-x-0 top-0 z-20 overflow-hidden bg-bg transition-opacity duration-200 ${show ? 'opacity-100' : 'opacity-0'}`} style={{ height: `${SPOT_VH}vh` }}>
      <div className="absolute inset-y-0 right-0 w-[64%]">
        {art.old && <img src={art.old} alt="" className="absolute inset-0 size-full object-cover object-[50%_25%]" />}
        {art.now && <img key={art.now} src={art.now} alt="" className="fade-in absolute inset-0 size-full object-cover object-[50%_25%]" />}
        <div className="absolute inset-0 bg-linear-to-r from-bg via-bg/45 via-35% to-transparent to-75%" />
        <div className="absolute inset-0 bg-linear-to-t from-bg via-transparent via-45% to-transparent" />
      </div>
      {m && (
        <div className="absolute bottom-5 left-[var(--gutter)] w-[min(44rem,56vw)]">
          <div className={`clamp-2 text-balance font-extrabold leading-[1.02] tracking-[-0.035em] ${title.length > 26 ? 'text-[2.2rem]' : 'text-[2.8rem]'}`}>{title}</div>
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
            {isEp && <span className="text-md font-bold">{[episodeLabel(m), hush ? '' : m.title].filter(Boolean).join(' · ')}</span>}
            <Meta m={m} />
          </div>
          {settings.showInfo && m.summary && !hush && <p className="clamp-2 mt-3 max-w-[40rem] text-md leading-relaxed text-white/80">{m.summary}</p>}
        </div>
      )}
    </div>
  )
}
