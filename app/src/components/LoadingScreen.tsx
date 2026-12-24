import { useEffect, useMemo, useRef, useState } from 'react'
import { useSeason } from '../lib/settings'
import { shuffled } from '../lib/session'
import { useLastBrand } from '../lib/brand'
import { SwapText } from './SwapText'
import { readPosters, wallLanes } from '../lib/loadPosters'

const MIN_SHOW_MS = 1200, FIRST_SHOW_MS = 3000   // (opening the app: long enough to see the posters)
const PLAIN_MESSAGES = ['Connecting to your server…', 'Gathering your libraries…', 'Dimming the lights…', 'Cueing up something good…']

// October: spookier status lines (in a different order each launch).
// December: festive ones.
const HOLIDAY_MESSAGES = [
  'Waking up your server…', 'Hanging the stockings…', 'Checking the list twice…', 'Wrapping the presents…', 'Warming up the hot cocoa…', 'Untangling the string lights…',
  'Leaving cookies out for Santa…', 'Decking the halls…', 'Stringing the popcorn…', 'Brushing the snow off your libraries…', 'Waiting for the sleigh bells…', 'Tuning the carols…',
  'Feeding the reindeer…', 'Hunting for the good scissors…', 'Building a snowman in the cloud…', 'Fluffing up the tree…', 'Keeping the fireplace crackling…', 'Sorting naughty from nice…',
  'Finding the missing wrapping paper…', 'Putting the star on top…', 'Peeking at the gifts…', 'Jingling all the way…', 'Warming up the elves…', 'Cueing up a holiday classic…',
]

// October: spookier status lines (in a different order each launch).
const SPOOKY_MESSAGES = [
  'Waking up your server…', 'Carving the pumpkins…', 'Checking under the bed…', 'Stirring the cauldron…', 'Dusting off the cobwebs…', 'Counting the candy…',
  'Leaving the porch light on…', 'Rattling some chains…', 'Summoning the popcorn…', 'Haunting your libraries…', 'Waiting for the full moon…', 'Don’t look behind you…',
  'Sharpening the pitchforks…', 'Befriending the neighbourhood bats…', 'Whispering to the ghosts in the machine…', 'Trick or treating on your server…',
  'Warning: may contain jump scares…', 'Looking for the Great Pumpkin…', 'Locating the nearest graveyard…', 'Brewing a fresh batch of fog…', 'Guarding the candy bowl…', 'Gathering the coven…',
]

const HARVEST_MESSAGES = ['Basting the turkey…', 'Passing the potatoes…', 'Raking up the leaves…', 'Saving room for pie…', 'Counting our blessings…', 'Warming the stuffing…', 'Setting a place at the table…', 'Whisking the gravy…', 'Gathering the harvest…', 'Cooling the pies on the sill…', 'Finding the good tablecloth…', 'Waiting for the oven timer…']

/** The posters kept from last time. They come up together once all are ready to draw; if some are slow, the full wall comes up anyway and those fade in as they arrive. */
function useWall() {
  const [wall, setWall] = useState<string[]>([])
  useEffect(() => {
    let live = true, t = 0
    void readPosters().then((all) => {
      if (!live || !all.length) return
      const show = () => { if (live) setWall(all) }
      t = window.setTimeout(show, 1200)
      void Promise.all(all.map((src) => { const i = new Image(); i.src = src; return i.decode().catch(() => {}) })).then(show)
    })
    return () => { live = false; clearTimeout(t) }
  }, [])
  return wall
}

/** Full-screen loading scene: the aurora backdrop, a ringed logo, the service name easing in, and rotating status lines. */
export function LoadingScreen({ visible }: { visible: boolean }) {
  const [mounted, setMounted] = useState(visible)
  // Whenever the loading screen appears it stays for at least a moment, even if everything is ready at once: the name has time to arrive and be seen.
  const [held, setHeld] = useState(visible)
  const startedAt = useRef(Date.now()), first = useRef(true)
  useEffect(() => { if (visible) { startedAt.current = Date.now(); setHeld(true) } }, [visible])
  // Once the app says it's ready, hold on for whatever is left of the minimum (the timer must survive `visible` changing, so it is its own effect).
  useEffect(() => {
    if (visible || !held) return
    const least = first.current ? FIRST_SHOW_MS : MIN_SHOW_MS
    const t = setTimeout(() => { first.current = false; setHeld(false) }, Math.max(0, least - (Date.now() - startedAt.current)))
    return () => clearTimeout(t)
  }, [visible, held])
  const shown = visible || held
  // The page underneath is ready but still covered: a button press must not move a cursor nobody can see.
  useEffect(() => {
    if (visible || !held) return
    const h = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation() }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [visible, held])
  const [i, setI] = useState(0)
  const season = useSeason()
  const MESSAGES = season === 'halloween' ? ['Connecting to your server…', ...shuffled(SPOOKY_MESSAGES, 12)] : season === 'thanksgiving' ? ['Connecting to your server…', ...shuffled(HARVEST_MESSAGES, 12)] : season === 'christmas' ? ['Connecting to your server…', ...shuffled(HOLIDAY_MESSAGES, 12)] : PLAIN_MESSAGES
  useEffect(() => {
    if (shown) { setMounted(true); return }
    const t = setTimeout(() => setMounted(false), 800)
    return () => clearTimeout(t)
  }, [shown])
  useEffect(() => { if (!shown) return; const t = setInterval(() => setI((x) => (x + 1) % MESSAGES.length), 2300); return () => clearInterval(t) }, [shown])

  const brand = useLastBrand()
  // Posters from last time, drifting slowly behind everything, so the wait has something to look at.
  const posters = useWall()
  // (Each lane is doubled so it can loop; the second copy is well off screen while this is up.)
  const lanes = useMemo(() => wallLanes(posters).map((r) => [...r, ...r]), [posters])

  if (!mounted) return null
  return (
    <div aria-live="polite" className={`fixed inset-0 z-[90] overflow-hidden transition-opacity duration-700 ease-in-out ${shown ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
      <div className="absolute inset-0 bg-[#07070a]" />
      {lanes.length > 0 && (
        <div aria-hidden className="fade-in absolute inset-0" style={{ animationDuration: '.9s' }}><div className="absolute -inset-[8%] flex -rotate-6 flex-col justify-center gap-[2.2vw] opacity-[0.2]">
          {lanes.map((lane, k) => (
            <div key={k} className="wall-row flex w-max gap-[2.2vw]" style={{ ['--dur' as string]: `${150 + k * 40}s`, animationDirection: k % 2 ? 'reverse' : 'normal' }}>
              {lane.map((src, n) => <img key={n} src={src} alt="" draggable={false} onLoad={(e) => { e.currentTarget.style.opacity = '1' }} style={{ opacity: 0, transition: 'opacity .7s ease' }} className="aspect-[2/3] w-[12vw] min-w-[96px] shrink-0 rounded-xl object-cover" />)}
            </div>
          ))}
        </div></div>
      )}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(7,7,10,.82)_0%,rgba(7,7,10,.45)_45%,rgba(7,7,10,.7)_100%)]" />
      {/* just a reminder of the theme colour: a soft glow rising from the bottom edge */}
      <div className="load-glow absolute inset-x-0 bottom-0 h-[78%]" />
      <div className="relative z-10 grid h-full place-items-center">
        <div className="px-6 text-center">
          <div className="mb-5 flex justify-center font-display text-[clamp(3rem,10vw,8rem)] uppercase leading-none tracking-[0.04em] [-webkit-text-stroke:0.035em_currentColor] [paint-order:stroke_fill]">
            <SwapText text={brand} id="loading" intro stagger={70} />
          </div>
          <div key={i} className="fade-in h-9 text-xl font-medium tracking-wide text-white/90">{MESSAGES[i]}</div>
        </div>
      </div>
    </div>
  )
}
