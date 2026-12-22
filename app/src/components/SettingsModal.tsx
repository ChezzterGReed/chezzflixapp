import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Check, Download, Eye, Film, Home, Inbox, Info, Loader2, MonitorPlay, Palette, Radio, Sparkles, Play, Plus, RotateCcw, Trash2, Type, X } from 'lucide-react'
import { MAX_RATINGS } from '../lib/ratings'
import { FocusContext, getCurrentFocusKey, setFocus, useFocusable } from '@noriginmedia/norigin-spatial-navigation'
import { Layer } from './Layer'
import { resetGuide } from '../lib/tvguide'
import { Focusable } from './Focusable'
import { Avatar } from './Avatar'
import { ACCENTS, brandName, cleanBrand, currentSeason, hidesWatched, useSettings, useSync, type HomeRowCfg, type HomeTab } from '../lib/settings'
import { getCollections, getGenres, getPlaylists, type PlexSection, type PlexServer } from '../lib/plex'
import { mergeRows, rowCatalog } from '../lib/homeData'
import { inTauri } from '../lib/player'
import { isAndroid } from '../lib/native'
import { isTvDevice } from '../lib/layout'
import { trendingIds } from '../lib/tmdb'
import { SeasonIcon } from './SeasonIcon'
import { RECAP_GAP_MAX, RECAP_GAP_MIN } from '../lib/recapNudge'
import { UpdateDot, useUpdatePending } from './UpdateDot'
import { checkForUpdate, fetchReleases, installUpdate, setChannel, useUpdater, type ReleaseInfo } from '../lib/updater'
import { normalizeBase, testConnection } from '../lib/overseerr'
import { getLive, loadEpg, loadLive, useLive } from '../lib/live'

const ring = 'group-data-[hl=true]/f:ring-2 group-data-[hl=true]/f:ring-white'

function Row({ label, hint, children, onEnter, focusKey, onArrow }: { label: ReactNode; hint?: string; children: ReactNode; onEnter?: () => void; focusKey?: string; onArrow?: (d: 'left' | 'right' | 'up' | 'down') => boolean | void }) {
  const inner = (
    <div className={`flex items-center gap-4 rounded-xl px-4 py-3.5 transition-colors ${onEnter ? `group-hover/f:bg-white/8 group-data-[hl=true]/f:bg-white/15 ${ring}` : ''}`}>
      <div className="min-w-0 flex-1"><div className="font-semibold">{label}</div>{hint && <div className="text-sm text-white/70">{hint}</div>}</div>
      {children}
    </div>
  )
  return onEnter ? <Focusable focusKey={focusKey} onArrow={onArrow} onEnter={onEnter}>{inner}</Focusable> : inner
}

function Switch({ on }: { on: boolean }) {
  return <div className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-white/20'}`}><i className={`absolute top-1 size-5 rounded-full bg-white shadow transition-all ${on ? 'left-6' : 'left-1'}`} /></div>
}
function Toggle({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return <Row label={label} hint={hint} onEnter={() => onChange(!on)}><Switch on={on} /></Row>
}

function Pill({ active, onEnter, children, title }: { active?: boolean; onEnter: () => void; children: ReactNode; title?: string }) {
  return (
    <Focusable onEnter={onEnter} title={title}>
      <div className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${active ? 'bg-accent text-black' : 'bg-white/8 text-white/75'}`}>{children}</div>
    </Focusable>
  )
}

function IconBtn({ onEnter, label, children, disabled, focusKey, onArrow }: { onEnter: () => void; label: string; children: ReactNode; disabled?: boolean; focusKey?: string; onArrow?: (d: 'left' | 'right' | 'up' | 'down') => boolean | void }) {
  // A button that can't do anything here (the top row's "move up") is only drawn, never landed on.
  if (disabled) return <div className="grid size-9 place-items-center rounded-lg text-white/70 opacity-25">{children}</div>
  return (
    <Focusable focusKey={focusKey} onArrow={onArrow} onEnter={onEnter} title={label}>
      <div className="grid size-9 place-items-center rounded-lg text-white/70 transition-colors group-hover/f:bg-white/15 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">{children}</div>
    </Focusable>
  )
}

/** Text input that still works with a D-pad: Enter on the field starts typing, Enter/Esc finishes. */
function TextField({ value, onChange, placeholder, suffix }: { value: string; onChange: (v: string) => void; placeholder: string; suffix?: string }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <Focusable onEnter={() => input.current?.focus()}>
      <div className={`flex items-center rounded-xl bg-white/8 px-4 py-3 transition-colors focus-within:bg-white/12 group-hover/f:bg-white/12 group-data-[hl=true]/f:bg-white/15 ${ring}`}>
        <span className="relative inline-block min-w-[3ch] text-xl font-extrabold tracking-[0.04em]">
          <span aria-hidden className="invisible whitespace-pre">{value || placeholder}</span>
          <input ref={input} value={value} maxLength={12} placeholder={placeholder} spellCheck={false} autoCapitalize="characters"
            onChange={(e) => onChange(cleanBrand(e.target.value))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur() } else if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') e.stopPropagation() }}
            className="absolute inset-0 w-full bg-transparent outline-none placeholder:text-white/25" />
        </span>
        {suffix && <span className="text-xl font-extrabold tracking-[0.04em] text-white/65">{suffix}</span>}
      </div>
    </Focusable>
  )
}

const Heading = ({ children }: { children: ReactNode }) => <div className="mb-1 mt-5 px-4 text-xs font-bold uppercase tracking-[0.06em] text-white/65 first:mt-0">{children}</div>

// ---------------- panels ----------------
function Appearance({ profileName, profileThumb }: { profileName: string; profileThumb?: string }) {
  const { settings, update } = useSettings()
  return (
    <>
      <Heading>Service name — only for {profileName}</Heading>
      <div className="px-4 py-2">
        <TextField value={settings.brand} onChange={(v) => update({ brand: v })} placeholder="CHEZZ" suffix="FLIX" />
        <p className="mt-2 text-sm text-white/70">Your profile will see the app as <b className="tracking-widest text-white">{brandName(settings)}</b>.</p>
      </div>
      {isTvDevice && (
        <>
          <Heading>Layout</Heading>
          <div className="flex gap-2 px-4 py-2">
            <Pill active={settings.layout !== 'minimal'} onEnter={() => update({ layout: 'classic' })}>Classic</Pill>
            <Pill active={settings.layout === 'minimal'} onEnter={() => update({ layout: 'minimal' })}>Minimal</Pill>
          </div>
          <p className="px-4 pb-3 text-sm text-white/70">{settings.layout === 'minimal' ? 'Made for TVs: the artwork fills the screen, one row of titles along the bottom, and tabs across the top. Move onto a title to see its details.' : 'The full layout: a side menu, a banner, and rows of titles.'}</p>
          {settings.layout === 'minimal' && (
            <>
              <Toggle label="Movies, TV Shows and Anime rows" hint="A short row of each at the end of Home. Select the row's name to open that whole section" on={settings.minimalTypeRows} onChange={(v) => update({ minimalTypeRows: v })} />
            </>
          )}
        </>
      )}
      <Toggle label="Show descriptions" hint="A short summary under the title on the banner as you move over things" on={settings.showInfo} onChange={(v) => update({ showInfo: v })} />
      <Heading>Info screen</Heading>
      <div className="flex gap-2 px-4 py-2">
        <Pill active={settings.infoStyle === 'full'} onEnter={() => update({ infoStyle: 'full' })}>Full</Pill>
        <Pill active={settings.infoStyle === 'minimal'} onEnter={() => update({ infoStyle: 'minimal' })}>Minimal</Pill>
      </div>
      <p className="px-4 pb-3 text-sm text-white/70">{settings.infoStyle === 'minimal' ? 'The poster, with the play button, description and details beside it. No big background picture.' : 'A cinematic page with a large background picture and the title logo.'} Applies to movies and shows.</p>
      <Toggle label="Use my profile picture as the logo" hint="Shown at the top of the menu instead of the letter tile" on={settings.avatarLogo} onChange={(v) => update({ avatarLogo: v })} />
      <div className="flex items-center gap-3 px-4 pb-2 text-sm text-white/70"><Avatar name={profileName} thumb={profileThumb} size={28} />Preview of the logo style on the menu</div>
      <Toggle label="Navigation sounds" hint="A small blip as you move around the screen" on={settings.navSounds} onChange={(v) => update({ navSounds: v })} />
      <Toggle label="Screensaver" hint="After a few quiet minutes (and nothing playing), drift through backgrounds from your server. Any button brings the app back" on={settings.screensaver} onChange={(v) => update({ screensaver: v })} />
      {settings.screensaver && (
        <>
          <div className="px-4 pt-2 text-sm font-semibold text-white/70">Start after</div>
          <div className="flex flex-wrap gap-2 px-4 py-2">{[5, 10, 15, 30].map((n) => <Pill key={n} active={settings.screensaverMins === n} onEnter={() => update({ screensaverMins: n })}>{n} min</Pill>)}</div>
        </>
      )}
      <Toggle label="Lighter effects" hint="Turns off blur and drifting backgrounds. Uses much less of the graphics chip and battery" on={settings.lightEffects} onChange={(v) => update({ lightEffects: v })} />
      <Toggle label="Seasonal themes" hint={currentSeason() === 'halloween' ? 'It\'s spooky season: a little fog, embers and a Spooky Season row. Turn off for the plain look.' : currentSeason() === 'thanksgiving' ? 'It\'s Thanksgiving: warm autumn colours, drifting leaves, and holiday episodes on Home and in the TV Guide. Turn off for the plain look.' : currentSeason() === 'christmas' ? 'It\'s the holiday season: a seasonal look, holiday movie rows and TV Guide channels. Turn off for the plain look.' : 'Subtle touches for holidays and seasons, when one is on. Season options appear here while the season is on'} on={settings.seasonal} onChange={(v) => update({ seasonal: v })} />
      {/* Options that belong to one season only show while that season is on (add future ones the same way). */}
      {settings.seasonal && currentSeason() === 'christmas' && (
        <>
          <div className="px-4 pt-2 text-sm font-semibold text-white/70">December look</div>
          <div className="flex flex-wrap gap-2 px-4 py-2">
            <Pill active={settings.holidayStyle === 'frost'} onEnter={() => update({ holidayStyle: 'frost' })}>Icy · snowflakes and frost</Pill>
            <Pill active={settings.holidayStyle === 'festive'} onEnter={() => update({ holidayStyle: 'festive' })}>Festive · red and green</Pill>
          </div>
        </>
      )}
      <Heading>Accent colour</Heading>
      {settings.seasonal && currentSeason() && (
        <div className="mx-4 mb-2 flex items-center gap-2.5 rounded-xl bg-accent/12 px-3.5 py-2.5 text-sm text-white/80"><SeasonIcon size={22} />{currentSeason() === 'halloween' ? 'Spooky season is using pumpkin orange.' : currentSeason() === 'thanksgiving' ? 'Thanksgiving is using autumn orange.' : settings.holidayStyle === 'frost' ? 'The holiday season is using icy blue.' : 'The holiday season is using festive red.'} Turn off Seasonal themes above to use your own colour.</div>
      )}
      <div className="flex flex-wrap gap-3 px-4 py-3">
        {ACCENTS.map((a) => (
          <Focusable key={a.value} onEnter={() => update({ accent: a.value })} title={a.name}>
            <div className="grid size-10 place-items-center rounded-full text-black transition-transform group-hover/f:scale-110 group-data-[hl=true]/f:scale-125 group-data-[hl=true]/f:ring-2 group-data-[hl=true]/f:ring-white group-data-[hl=true]/f:ring-offset-2 group-data-[hl=true]/f:ring-offset-surface" style={{ background: a.value }}>
              {settings.accent === a.value && <Check size={20} strokeWidth={3} />}
            </div>
          </Focusable>
        ))}
      </div>
    </>
  )
}

const SEEK_BACK = [5, 10, 15, 30]
const SEEK_FWD = [10, 15, 30, 60]

function Playback() {
  const { settings, update } = useSettings()
  return (
    <>
      {isAndroid ? (
        <>
          <Heading>Player</Heading>
          <p className="px-4 pb-2 text-sm text-white/70">Chezzflix plays your original files directly with Android's own player, using your device's hardware decoders. If something can't play that way, it falls back to Plex repackaging it and says so in the corner.</p>
        </>
      ) : (
        <>
          <Heading>Player</Heading>
          <div className="flex gap-2 px-4 py-2">
            <Pill active={settings.player === 'app'} onEnter={() => update({ player: 'app' })}>Built-in player</Pill>
            {inTauri && <Pill active={settings.player === 'mpv'} onEnter={() => update({ player: 'mpv' })}>mpv (separate window)</Pill>}
          </div>
          <p className="px-4 pb-2 text-sm text-white/70">{inTauri ? 'In the desktop app, the built-in mpv engine plays your original files inside the window — MKV, DTS, TrueHD and image subtitles included — with no transcoding.' : 'In a browser, the player direct-plays what it can and falls back to Direct Stream or Transcoding, and says which in the corner.'} {inTauri ? 'The external option opens mpv in its own window instead.' : ''}</p>
        </>
      )}
      <Heading>Skipping</Heading>
      <div className="px-4 pt-2 text-sm font-semibold text-white/70">Skip back</div>
      <div className="flex flex-wrap gap-2 px-4 py-2">{SEEK_BACK.map((n) => <Pill key={n} active={settings.seekBack === n} onEnter={() => update({ seekBack: n })}>{n} sec</Pill>)}</div>
      <div className="px-4 pt-2 text-sm font-semibold text-white/70">Skip forward</div>
      <div className="flex flex-wrap gap-2 px-4 py-2">{SEEK_FWD.map((n) => <Pill key={n} active={settings.seekForward === n} onEnter={() => update({ seekForward: n })}>{n} sec</Pill>)}</div>
      <p className="px-4 pb-2 text-sm text-white/70">Used by the back and forward buttons and by Left and Right on the remote while the controls are hidden.</p>
      {inTauri && <>
        <Heading>Volume</Heading>
        <Toggle label="Auto volume leveling" hint="Measures how loud each title is and applies one steady boost to all of it, so quiet movies don't need the TV turned way up. Remembered per movie and show." on={settings.autoLevel} onChange={(v) => update({ autoLevel: v })} />
        <Toggle label="Offer to fix loud or quiet titles" hint="With auto leveling off, it still listens in the background; if a title needs more than 5 dB of change, a small prompt asks if you'd like it adjusted" on={!settings.quietHintOff} onChange={(v) => update({ quietHintOff: !v })} />
        {!isAndroid && <Toggle label="Dialogue boost for surround" hint="On 5.1 and 7.1 audio, lifts the center channel where dialogue lives, so voices stand out from effects." on={settings.dialogueBoost} onChange={(v) => update({ dialogueBoost: v })} />}
        <p className="px-4 pb-2 text-sm text-white/70">{isAndroid ? 'Auto leveling can be switched on or off while watching, and you can set the boost amount yourself, from the player\'s volume button. Dolby and DTS sent straight to a receiver can\'t be adjusted.' : 'Both can be switched on or off while watching, and you can set the boost amount yourself, from the player\'s volume button.'}</p>
      </>}
      <Heading>Episodes</Heading>
      <Toggle label="Offer a recap after a long break" hint="Before an episode you haven't seen, if it's been a while since the one before it, offer a quick recap of that episode. Never for rewatches" on={settings.recapNudge} onChange={(v) => update({ recapNudge: v })} />
      {settings.recapNudge && (
        <>
          <div className="px-4 pt-2 text-sm font-semibold text-white/70">Counts as a long break after</div>
          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            <Pill onEnter={() => update({ recapNudgeDays: Math.max(RECAP_GAP_MIN, settings.recapNudgeDays - 1) })} title="One day less">−</Pill>
            <span className="min-w-[5.5rem] text-center text-sm font-bold tabular-nums">{settings.recapNudgeDays} day{settings.recapNudgeDays === 1 ? '' : 's'}</span>
            <Pill onEnter={() => update({ recapNudgeDays: Math.min(RECAP_GAP_MAX, settings.recapNudgeDays + 1) })} title="One day more">+</Pill>
          </div>
        </>
      )}
      {isAndroid && <Toggle label="Match the TV’s refresh rate" hint="Switches the TV to suit each movie or episode, so slow camera moves stay smooth. The screen may go black for a second as it starts." on={settings.matchRate} onChange={(v) => update({ matchRate: v })} />}
      <Toggle label="Autoplay next episode" hint="Continue to the next episode after a short countdown" on={settings.autoplayNext} onChange={(v) => update({ autoplayNext: v })} />
      {settings.autoplayNext && (
        <>
          <div className="px-4 pt-2 text-sm font-semibold text-white/70">Next episode countdown</div>
          <div className="flex flex-wrap gap-2 px-4 py-2">{[10, 5, 3, 0].map((n) => <Pill key={n} active={settings.nextCountdown === n} onEnter={() => update({ nextCountdown: n })}>{n === 0 ? 'Instant' : `${n} sec`}</Pill>)}</div>
        </>
      )}
      <Toggle label="Ask where to resume" hint="When you play something you have partly watched (from anywhere except Continue Watching), ask whether to continue from where you stopped or start from the beginning" on={settings.resumePrompt} onChange={(v) => update({ resumePrompt: v })} />
      <Toggle label="Wait for after-credits scenes" hint="When Plex shows a scene comes after the credits, Skip credits jumps to it, and the next episode waits until it has played. Needs credits markers from Plex" on={settings.waitForScenes} onChange={(v) => update({ waitForScenes: v })} />
      <div className="px-4 pt-2 text-sm font-semibold text-white/70">“Ends” time in the player</div>
      <div className="flex flex-wrap gap-2 px-4 py-2">{([['file', 'When the file ends'], ['credits', 'When the credits start']] as const).map(([v, label]) => <Pill key={v} active={settings.endsAt === v} onEnter={() => update({ endsAt: v })}>{label}</Pill>)}</div>
      <Toggle label="Suggest what to watch after a movie" hint="When a movie ends (or you skip its credits), show sequels and similar movies to start next" on={settings.movieSuggestions} onChange={(v) => update({ movieSuggestions: v })} />
      <Toggle label="Skip intros automatically" hint="Jump past the intro whenever Plex has marked one" on={settings.autoSkipIntro} onChange={(v) => update({ autoSkipIntro: v })} />
      <SubtitleStyle />
    </>
  )
}

const SUB_PREVIEW_SIZE = { small: 0.75, medium: 1, large: 1.3, huge: 1.7 }
function SubtitleStyle() {
  const { settings: s, update } = useSettings()
  const font = s.subFont === 'serif' ? 'Georgia, serif' : s.subFont === 'mono' ? 'Menlo, ui-monospace, monospace' : 'inherit'
  const shadow = s.subEdge === 'outline' ? '-2px -2px 0 #000, 2px -2px 0 #000, -2px 2px 0 #000, 2px 2px 0 #000, 0 0 6px #000' : s.subEdge === 'shadow' ? '3px 3px 4px rgba(0,0,0,.9)' : 'none'
  const row = (label: string, opts: [string, string][], key: 'subSize' | 'subFont' | 'subColor' | 'subEdge') => (
    <>
      <div className="px-4 pt-1 text-sm font-semibold text-white/80">{label}</div>
      <div className="flex flex-wrap gap-2 px-4 py-2">{opts.map(([v, l]) => <Pill key={v} active={s[key] === v} onEnter={() => update({ [key]: v } as Partial<typeof s>)}>{l}</Pill>)}</div>
    </>
  )
  return (
    <>
      <Heading>Subtitles</Heading>
      <div className="mx-4 mb-2 grid h-24 place-items-center overflow-hidden rounded-xl bg-[linear-gradient(135deg,#2b2f3a,#12141a)]">
        <span className="px-3 py-1 text-center font-semibold leading-tight transition-transform" style={{ transform: `translateY(${-(s.subLift ?? 0) * 1.6}px)`, fontFamily: font, fontSize: `${1.15 * SUB_PREVIEW_SIZE[s.subSize]}rem`, color: s.subColor === 'yellow' ? '#ffe600' : '#fff', textShadow: shadow, background: s.subBackground ? 'rgba(0,0,0,.75)' : 'transparent' }}>Sample subtitle text</span>
      </div>
      {row('Size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['huge', 'Huge']], 'subSize')}
      {row('Font', [['sans', 'Sans'], ['serif', 'Serif'], ['mono', 'Mono']], 'subFont')}
      {row('Colour', [['white', 'White'], ['yellow', 'Yellow']], 'subColor')}
      {row('Edge', [['outline', 'Outline'], ['shadow', 'Shadow'], ['none', 'None']], 'subEdge')}
      <Toggle label="Background box" hint="A dark box behind the text, easier to read over bright scenes" on={s.subBackground} onChange={(v) => update({ subBackground: v })} />
      <div className="px-4 pt-1 text-sm font-semibold text-white/80">Position</div>
      <div className="flex flex-wrap gap-2 px-4 py-2">{([[-4, 'Lowest'], [-2, 'Lower'], [0, 'Default'], [3, 'Higher'], [6, 'High'], [10, 'Higher still'], [15, 'Highest']] as [number, string][]).map(([v, l]) => <Pill key={v} active={s.subLift === v} onEnter={() => update({ subLift: v })}>{l}</Pill>)}</div>
      <p className="px-4 pb-3 text-sm text-white/70">Applies to plain-text subtitles (.srt and similar). Styled subtitles (.ass) and picture-based ones keep the look they were made with.</p>
    </>
  )
}

function GuideSettings() {
  const { settings, update } = useSettings()
  const [done, setDone] = useState(false)
  return (
    <>
      <Toggle label="TV Guide" hint="Channels built from your library that are always on, like live TV. Switch off to hide it everywhere" on={settings.tvGuide} onChange={(v) => update({ tvGuide: v })} />
      <Heading>Guide length</Heading>
      <div className="flex gap-2 px-4 py-2">
        {[12, 18, 24].map((h) => <Pill key={h} active={settings.guideHours === h} onEnter={() => update({ guideHours: h })}>{h} hours</Pill>)}
      </div>
      <p className="px-4 pb-3 text-sm text-white/70">How far ahead the guide is built. It is created when you open the TV Guide and topped up as you watch, never in the background.</p>
      <Heading>Channels</Heading>
      <p className="px-4 pb-2 text-sm text-white/70">{settings.channels.length ? `${settings.channels.length} channel${settings.channels.length === 1 ? '' : 's'} on this device. Add, rename or delete them from the TV Guide.` : 'No channels yet. Open the TV Guide to add some.'}</p>
      <Row label="Reset the guide" hint="Forget the current schedule; the next time you open the guide it builds a fresh one" onEnter={() => { resetGuide(); setDone(true); setTimeout(() => setDone(false), 3000) }}>
        <span className={`rounded-full px-5 py-2.5 text-sm font-semibold ${done ? 'bg-accent text-black' : 'bg-white/12'}`}>{done ? 'Done ✓' : 'Reset'}</span>
      </Row>
    </>
  )
}

/** A line for an address: Enter on it starts typing, Enter / Esc finishes (works with a remote). */
function AddressField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <Focusable onEnter={() => input.current?.focus()} title={placeholder}>
      <div className={`flex items-center gap-3 rounded-xl bg-white/8 px-4 py-3 transition-colors focus-within:bg-white/12 group-hover/f:bg-white/12 group-data-[hl=true]/f:bg-white/15 ${ring}`}>
        <input ref={input} value={value} placeholder={placeholder} spellCheck={false} autoCapitalize="off" autoCorrect="off" inputMode="url"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur() } else if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') e.stopPropagation() }}
          className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none placeholder:text-white/30" />
      </div>
    </Focusable>
  )
}

function LiveSettings() {
  const { settings, update } = useSettings()
  const live = useLive()
  const [url, setUrl] = useState(settings.liveUrl)
  const [epg, setEpg] = useState(settings.liveEpgUrl)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>()
  const has = !!settings.liveUrl
  const changed = url.trim() !== settings.liveUrl || epg.trim() !== settings.liveEpgUrl
  // Added only once it works: the address is read first, and Live TV appears only if there were channels in it.
  const save = async () => {
    const u = url.trim()
    if (!u) return
    setBusy(true); setMsg(undefined)
    await loadLive(u, true)
    const r = getLive()
    if (r.url === u && r.status === 'ready' && r.channels.length) {
      update({ liveUrl: u, liveEpgUrl: epg.trim() })
      void loadEpg(epg.trim(), true)
      setMsg({ ok: true, text: `${r.channels.length} channels added.` })
    } else setMsg({ ok: false, text: r.error ?? 'That playlist couldn’t be read.' })
    setBusy(false)
  }
  const remove = () => { update({ liveUrl: '', liveEpgUrl: '' }); setUrl(''); setEpg(''); setMsg(undefined); void loadLive('') }
  return (
    <>
      <p className="px-4 pb-3 text-sm text-white/70">Watch channels from an M3U playlist you already have. Live TV appears in the menu once one is added, and goes away if you remove it. Chezzflix doesn’t provide any channels.</p>
      <Heading>Playlist address</Heading>
      <div className="px-4 py-2"><AddressField value={url} onChange={(v) => { setUrl(v); setMsg(undefined) }} placeholder="https://example.com/channels.m3u" /></div>
      <Heading>Guide addresses (optional)</Heading>
      <div className="px-4 py-2"><AddressField value={epg} onChange={(v) => { setEpg(v); setMsg(undefined) }} placeholder={live.epgUrl && has ? 'Using the guides named in the playlist' : 'XMLTV guides, separated by spaces, e.g. https://example.com/guide.xml.gz'} /></div>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <Focusable onEnter={() => { if (!busy && url.trim() && (changed || !has)) void save() }} title="Add playlist">
          <div className={`flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-bold transition-colors group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${url.trim() && (changed || !has) ? 'bg-accent text-black' : 'bg-white/12 text-white/70'}`}>{busy && <Loader2 size={16} className="animate-spin" />}{has && !changed ? 'Saved' : has ? 'Save changes' : 'Add playlist'}</div>
        </Focusable>
        {has && (
          <Focusable onEnter={() => { void loadLive(settings.liveUrl, true).then(() => loadEpg(settings.liveEpgUrl, true)); setMsg({ ok: true, text: 'Refreshing…' }) }} title="Refresh now">
            <div className="rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">Refresh now</div>
          </Focusable>
        )}
        {has && (
          <Focusable onEnter={remove} title="Remove playlist">
            <div className="flex items-center gap-2 rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold text-red-300 transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-red-700"><Trash2 size={15} />Remove</div>
          </Focusable>
        )}
        <span className={`min-w-0 text-sm ${msg ? (msg.ok ? 'text-emerald-300' : 'text-red-300') : 'text-white/65'}`}>{msg?.text ?? (has && live.status === 'ready' ? `${live.channels.length} channels${live.epgStatus === 'ready' ? ', guide loaded' : live.epgStatus === 'none' ? ', no guide' : ''}` : '')}</span>
      </div>
      <p className="px-4 pb-3 text-sm text-white/70">The address is saved with your settings, so it follows you to your other devices when settings sync is on. The playlist is read by the app itself and refreshed every 12 hours. Channels play straight from their own sources; nothing goes through your Plex server.</p>
    </>
  )
}

function ContinueStyle() {
  const { settings, update } = useSettings()
  return (
    <>
      <Heading>Continue Watching</Heading>
      <div className="flex gap-2 px-4 py-2">
        <Pill active={settings.continueStyle === 'episode'} onEnter={() => update({ continueStyle: 'episode' })}>Episode thumbnail</Pill>
        <Pill active={settings.continueStyle === 'poster'} onEnter={() => update({ continueStyle: 'poster' })}>Show poster</Pill>
      </div>
      <div className="px-4 pt-1 text-sm font-semibold text-white/80">When you click an episode</div>
      <div className="flex flex-wrap gap-2 px-4 py-2">
        <Pill active={settings.continueOpen !== 'episode'} onEnter={() => update({ continueOpen: 'play' })}>Start playing it</Pill>
        <Pill active={settings.continueOpen === 'episode'} onEnter={() => update({ continueOpen: 'episode' })}>Open the show at that episode</Pill>
      </div>
      <p className="px-4 pb-3 text-sm text-white/70">{settings.continueStyle === 'poster' ? 'Shows appear as their poster, with the season and episode underneath.' : 'Each tile is a wide picture from the episode or movie you were watching.'}</p>
      <div className="px-4 pt-1 text-sm font-semibold text-white/80">How far back to look</div>
      <div className="flex flex-wrap gap-2 px-4 py-2">
        {([[30, '1 month'], [90, '3 months'], [180, '6 months'], [365, '1 year']] as const).map(([d, label]) => <Pill key={d} active={settings.continueDays === d} onEnter={() => update({ continueDays: d })}>{label}</Pill>)}
      </div>
      <p className="px-4 pb-3 text-sm text-white/70">Titles you haven't watched within this time drop off Continue Watching. Pinned titles always stay.</p>
    </>
  )
}

function Libraries({ sections }: { sections: PlexSection[] }) {
  const { settings, update } = useSettings()
  const hidden = new Set(settings.hiddenLibraries)
  const toggle = (k: string) => update({ hiddenLibraries: hidden.has(k) ? settings.hiddenLibraries.filter((x) => x !== k) : [...settings.hiddenLibraries, k] })
  return (
    <>
      <p className="px-4 pb-3 text-sm text-white/70">Choose which libraries show up in the menu and on Home. Hidden libraries stay on your server and can be turned back on any time.</p>
      {sections.map((s) => <Toggle key={s.key} label={s.title} hint={s.type === 'movie' ? 'Movies' : 'TV shows'} on={!hidden.has(s.key)} onChange={() => toggle(s.key)} />)}
    </>
  )
}

const TAB_LABEL: Record<HomeTab, string> = { all: 'Home', foryou: 'For You', trending: 'Trending', movie: 'Movies', show: 'Shows', anime: 'Anime' }

function HomeEditor({ server, sections }: { server: PlexServer; sections: PlexSection[] }) {
  const { settings, update } = useSettings()
  const [tab, setTab] = useState<HomeTab>('all')
  const [genres, setGenres] = useState<string[]>([])
  const [playlists, setPlaylists] = useState<{ id: string; title: string }[]>([])
  const [collections, setCollections] = useState<{ id: string; title: string }[]>([])
  const [adding, setAdding] = useState<'genre' | 'playlist' | 'collection' | null>(null)

  useEffect(() => {
    Promise.all(sections.map((s) => getGenres(server, s.key))).then((g) => setGenres([...new Set(g.flat().map((x) => x.title))].sort()))
    getPlaylists(server).then((p) => setPlaylists(p.map((x) => ({ id: x.ratingKey, title: x.title }))))
    Promise.all(sections.map((s) => getCollections(server, s.key))).then((c) => setCollections(c.flat().map((x) => ({ id: x.ratingKey, title: x.title }))))
  }, [server, sections])

  const saved = settings.homeRows[tab]
  // (Plex's own rows are gone; the Trending tab keeps to its own few rows and lets you add no others.)
  const own = tab === 'trending' ? new Set(rowCatalog('trending').map((c) => c.id)) : undefined
  const rows = mergeRows(saved, rowCatalog(tab, settings.genres)).filter((r) => r.kind !== 'hub' && (!own || own.has(r.id)))
  const save = (next: HomeRowCfg[]) => update({ homeRows: { ...settings.homeRows, [tab]: next } })
  const reset = () => { const { [tab]: _drop, ...rest } = settings.homeRows; void _drop; update({ homeRows: rest }) }
  const move = (i: number, d: -1 | 1) => {
    const n = [...rows]; [n[i], n[i + d]] = [n[i + d], n[i]]; save(n)
    // The cursor follows the row it just moved (on the same arrow, or the other one when it has reached an end).
    const to = i + d
    setTimeout(() => setFocus(`hr-${to}-${d < 0 ? (to === 0 ? 'd' : 'u') : (to === rows.length - 1 ? 'u' : 'd')}`), 60)
  }
  const add = (kind: HomeRowCfg['kind'], ref: string, title: string) => {
    const id = `${kind}:${ref}`
    save(rows.some((r) => r.id === id) ? rows.map((r) => (r.id === id ? { ...r, enabled: true } : r)) : [...rows, { id, kind, ref, title, enabled: true }])
    setAdding(null)
  }
  const choices = adding === 'genre' ? genres.map((g) => ({ ref: g, title: g })) : adding === 'playlist' ? playlists.map((p) => ({ ref: p.id, title: p.title })) : adding === 'collection' ? collections.map((c) => ({ ref: c.id, title: c.title })) : []
  const kindLabel = (r: HomeRowCfg) => (r.kind === 'builtin' ? undefined : r.kind[0].toUpperCase() + r.kind.slice(1))
  // Moving about the row list follows straight lines: Up / Down keep to the same column (the switch, the arrows, the bin), Left / Right step along the row.
  const COLS = ['t', 'u', 'd', 'x'] as const
  const removable = (r: HomeRowCfg) => ['genre', 'playlist', 'collection'].includes(r.kind) && !defaultIds(tab, settings.genres).has(r.id)
  const colsOf = (i: number): string[] => COLS.filter((c) => c === 't' || (c === 'u' && i > 0) || (c === 'd' && i < rows.length - 1) || (c === 'x' && removable(rows[i])))
  const hk = (i: number, c: string) => `hr-${i}-${c}`
  const rowArrow = (i: number, c: string) => (d: 'left' | 'right' | 'up' | 'down') => {
    const mine = colsOf(i), at = mine.indexOf(c)
    if (d === 'left') { if (at > 0) { setFocus(hk(i, mine[at - 1])); return false } return }   // (the first column goes on to the side menu)
    if (d === 'right') { if (at < mine.length - 1) setFocus(hk(i, mine[at + 1])); return false }
    const j = i + (d === 'up' ? -1 : 1)
    if (j < 0 || j >= rows.length) return
    const there = colsOf(j)
    const target = hk(j, there.includes(c) ? c : [...COLS].slice(0, COLS.indexOf(c as typeof COLS[number])).reverse().find((x) => there.includes(x)) ?? 't')
    setFocus(target)
    return false
  }

  return (
    <>
      <p className="px-4 pb-3 text-sm text-white/70">Each tab has its own layout. Turn rows on or off, reorder them, and add your own from genres, playlists and collections.</p>
      <div className="flex flex-wrap gap-2 px-4 pb-3">
        {(Object.keys(TAB_LABEL) as HomeTab[]).filter((t) => t !== 'foryou').map((t) => <Pill key={t} active={tab === t} onEnter={() => setTab(t)}>{TAB_LABEL[t]}</Pill>)}
      </div>
      <Toggle label={`Only show titles I haven't watched on ${TAB_LABEL[tab]}`} hint="Keeps finished movies and shows out of this tab's rows (Continue Watching is unaffected)" on={hidesWatched(settings, tab)} onChange={(v) => update({ hideWatchedTabs: { ...settings.hideWatchedTabs, [tab]: v } })} />
      <div className="space-y-0.5">
        {rows.map((r, i) => (
          <div key={r.id} className="flex items-center gap-1 rounded-xl pr-2 transition-colors hover:bg-white/5">
            <div className="min-w-0 flex-1"><Row focusKey={hk(i, 't')} onArrow={rowArrow(i, 't')} label={r.title} hint={kindLabel(r)} onEnter={() => save(rows.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x)))}><Switch on={r.enabled} /></Row></div>
            <IconBtn focusKey={hk(i, 'u')} onArrow={rowArrow(i, 'u')} label="Move up" disabled={i === 0} onEnter={() => move(i, -1)}><ArrowUp size={18} /></IconBtn>
            <IconBtn focusKey={hk(i, 'd')} onArrow={rowArrow(i, 'd')} label="Move down" disabled={i === rows.length - 1} onEnter={() => move(i, 1)}><ArrowDown size={18} /></IconBtn>
            {removable(r) && <IconBtn focusKey={hk(i, 'x')} onArrow={rowArrow(i, 'x')} label="Remove" onEnter={() => save(rows.filter((x) => x.id !== r.id))}><Trash2 size={18} /></IconBtn>}
          </div>
        ))}
      </div>

      {tab !== 'trending' && <Heading>Add a row</Heading>}
      <div className="flex flex-wrap gap-2 px-4 py-2">
        {tab !== 'trending' && <>
        <Pill active={adding === 'genre'} onEnter={() => setAdding(adding === 'genre' ? null : 'genre')}><Plus size={15} />Genre</Pill>
        <Pill active={adding === 'playlist'} onEnter={() => setAdding(adding === 'playlist' ? null : 'playlist')}><Plus size={15} />Playlist</Pill>
        <Pill active={adding === 'collection'} onEnter={() => setAdding(adding === 'collection' ? null : 'collection')}><Plus size={15} />Collection</Pill>
        </>}
        {saved && <Pill onEnter={reset}><RotateCcw size={15} />Reset {TAB_LABEL[tab]} to default</Pill>}
      </div>
      {adding && (
        <div className="fade-in flex flex-wrap gap-2 rounded-2xl bg-white/5 p-4">
          {choices.length === 0 ? <span className="text-sm text-white/70">Nothing found on your server for this.</span>
            : choices.map((c) => <Pill key={c.ref} onEnter={() => add(adding, c.ref, c.title)}>{c.title}</Pill>)}
        </div>
      )}
    </>
  )
}
const defaultIds = (tab: HomeTab, genres: string[]) => new Set(rowCatalog(tab, genres).map((r) => r.id))

/** TMDB key entry for the Trending tab, with a quick check and the attribution TMDB's terms require. */
function TmdbKey() {
  const { settings, update, ownTmdbKey, tmdbShared } = useSettings()
  const [status, setStatus] = useState<'idle' | 'checking' | 'ok' | 'bad'>('idle')
  const input = useRef<HTMLInputElement>(null)
  const check = async () => {
    if (!settings.tmdbKey) return setStatus('idle')
    setStatus('checking')
    try { await trendingIds(settings.tmdbKey, 'movie'); setStatus('ok') } catch { setStatus('bad') }
  }
  return (
    <div className="px-4 py-2">
      <Focusable onEnter={() => input.current?.focus()}>
        <div className={`flex items-center gap-3 rounded-xl bg-white/8 px-4 py-3 transition-colors focus-within:bg-white/12 group-hover/f:bg-white/12 group-data-[hl=true]/f:bg-white/15 ${ring}`}>
          <input ref={input} value={ownTmdbKey} placeholder={tmdbShared ? "Using the key shared by this server" : "Paste your TMDB API key"} spellCheck={false} autoCapitalize="off" autoCorrect="off"
            onChange={(e) => { update({ tmdbKey: e.target.value.trim() }); setStatus('idle') }}
            onBlur={check}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur() } else if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') e.stopPropagation() }}
            className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none placeholder:text-white/30" />
          <span className={`shrink-0 text-xs font-bold ${status === 'ok' ? 'text-emerald-300' : status === 'bad' ? 'text-red-300' : 'text-white/65'}`}>
            {status === 'checking' ? 'Checking…' : status === 'ok' ? 'Connected' : status === 'bad' ? 'Key not accepted' : tmdbShared ? 'Shared' : settings.tmdbKey ? '' : 'Not set'}
          </span>
        </div>
      </Focusable>
      <p className="mt-2 text-sm text-white/70">The Trending tab uses TMDB's weekly trending lists, then shows only titles that are in your library. Get a free key at themoviedb.org → Settings → API.</p>
      <p className="mt-2 text-xs text-white/65">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    </div>
  )
}

function Content() {
  const { settings, update } = useSettings()
  return (
    <>
      <Toggle label="Hide spoilers" hint="Blur thumbnails and descriptions of episodes you haven't watched. You can reveal one at a time." on={settings.hideSpoilers} onChange={(v) => update({ hideSpoilers: v })} />
      <Heading>Age rating</Heading>
      <p className="px-4 pb-2 text-sm text-white/70">The highest rating this profile is recommended: Home rows, the banner, holiday lists and the TV Guide leave out anything above it (and anything unrated). Browsing a library or searching still shows everything.</p>
      <div className="flex flex-wrap gap-2 px-4 pb-2">
        {MAX_RATINGS.map((r) => <Pill key={r.id} active={(settings.maxRating ?? 'all') === r.id} onEnter={() => update({ maxRating: r.id })} title={r.hint}>{r.label}</Pill>)}
      </div>
      <p className="px-4 pb-3 text-sm text-white/70">{MAX_RATINGS.find((r) => r.id === (settings.maxRating ?? 'all'))?.hint}</p>
      <Heading>Trending</Heading>
      <TmdbKey />
      <Heading>Home</Heading>
      <Toggle label="Show the featured banner" hint="The large banner at the top of Home. Turn it off for a plain, rows-first Home." on={settings.hero} onChange={(v) => update({ hero: v })} />
      {settings.hero && <Toggle label="Rotate featured titles" hint="Cycle through the banner automatically" on={settings.heroRotate} onChange={(v) => update({ heroRotate: v })} />}
    </>
  )
}

function Recommendations() {
  const { settings, update } = useSettings()
  const hidden = Object.keys(settings.notInterested).length
  return (
    <>
      <Toggle label="Personalized recommendations" hint="Adds Recommended for you and Because you watched… to Home, and a For You tab" on={settings.recs} onChange={(v) => update({ recs: v })} />
      <div className="mx-4 mt-3 rounded-2xl bg-white/5 p-5 text-md leading-relaxed text-white/75 ring-1 ring-white/10">
        <div className="mb-1.5 font-bold text-white">How it works</div>
        Chezzflix looks at what <b className="text-white">this profile</b> has watched or is watching, and notices the genres, release years, people and ratings you gravitate to. Things you're partway through and things you watched lately count the most. It then picks unwatched titles from your own library that fit.
        <div className="mt-2">It's worked out on this device from your Plex watch history. Nothing extra is sent anywhere. Hold OK or right-click a recommended title and choose <b className="text-white">Not interested</b> to tune it.</div>
      </div>
      <Heading>Tuning</Heading>
      <Row label="Hidden from recommendations" hint={hidden ? `${hidden} title${hidden === 1 ? '' : 's'} you marked "Not interested"` : 'Nothing hidden'} onEnter={hidden ? () => update({ notInterested: {} }) : undefined}>
        {hidden > 0 && <span className="rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold">Show again</span>}
      </Row>
      <p className="px-4 pt-2 text-sm text-white/65">New profiles start from the genres picked during setup, then learn from what's watched.</p>
    </>
  )
}

function Requests({ token }: { token: string }) {
  const { settings, update, ownOverseerrUrl, overseerrShared } = useSettings()
  const [status, setStatus] = useState<{ kind: 'idle' | 'checking' | 'ok' | 'bad'; text?: string }>({ kind: 'idle' })
  const input = useRef<HTMLInputElement>(null)
  const test = async () => {
    if (!settings.overseerrUrl) return setStatus({ kind: 'idle' })
    setStatus({ kind: 'checking' })
    try { setStatus({ kind: 'ok', text: `Signed in as ${await testConnection(settings.overseerrUrl, token)}` }) } catch (e) { setStatus({ kind: 'bad', text: (e as Error).message }) }
  }
  return (
    <>
      <Toggle label="Find titles to request" hint="Search also shows movies and shows that aren't in your library, with a Request button" on={settings.requests} onChange={(v) => update({ requests: v })} />
      <Heading>Request service</Heading>
      <div className="px-4 py-2">
        <Focusable onEnter={() => input.current?.focus()}>
          <div className={`flex items-center gap-3 rounded-xl bg-white/8 px-4 py-3 transition-colors focus-within:bg-white/12 group-hover/f:bg-white/12 group-data-[hl=true]/f:bg-white/15 ${ring}`}>
            <input ref={input} value={ownOverseerrUrl} placeholder={overseerrShared ? 'Using the address shared by this server' : 'Overseerr address, e.g. requests.example.com'} spellCheck={false} autoCapitalize="off" autoCorrect="off"
              onChange={(e) => { update({ overseerrUrl: e.target.value.trim() }); setStatus({ kind: 'idle' }) }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur() } else if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') e.stopPropagation() }}
              className="min-w-0 flex-1 bg-transparent font-mono text-sm outline-none placeholder:text-white/30" />
            <span className="shrink-0 text-xs font-bold text-white/65">{overseerrShared && !ownOverseerrUrl ? 'Shared' : settings.overseerrUrl ? '' : 'Not set'}</span>
          </div>
        </Focusable>
        <div className="mt-3 flex items-center gap-4">
          <Focusable onEnter={() => status.kind !== 'checking' && test()} title="Test connection">
            <div className="flex items-center gap-2 rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">{status.kind === 'checking' && <Loader2 size={16} className="animate-spin" />}Test connection</div>
          </Focusable>
          <span className={`min-w-0 text-sm ${status.kind === 'ok' ? 'text-emerald-300' : status.kind === 'bad' ? 'text-red-300' : 'text-white/65'}`}>{status.text}</span>
        </div>
        <p className="mt-3 text-sm text-white/70">Requests are sent with your own Plex sign-in, so they count as yours. If that isn't possible, Chezzflix shows a QR code that opens the title on {settings.overseerrUrl ? new URL(normalizeBase(settings.overseerrUrl)).host : 'the request page'} instead.</p>
        {!settings.tmdbKey && <p className="mt-2 text-sm text-amber-200/80">Finding titles to request also needs a TMDB key (Settings → Content).</p>}
      </div>
    </>
  )
}

/** What's included in the latest updates, newest first. */
function WhatsNew({ current, onClose }: { current: string; onClose: () => void }) {
  const [list, setList] = useState<ReleaseInfo[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => { let alive = true; fetchReleases(6).then((l) => alive && setList(l)).catch(() => alive && setFailed(true)); return () => { alive = false } }, [])
  useEffect(() => { const t = setTimeout(() => setFocus('wn-close'), 200); return () => clearTimeout(t) }, [])
  const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)
  return (
    <Layer onClose={onClose} scrim="bg-black/70 backdrop-blur-sm" className="absolute left-1/2 top-1/2 w-[min(700px,94vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop flex max-h-[86vh] flex-col overflow-hidden rounded-3xl bg-[#17171c]/95 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
        <div className="flex shrink-0 items-center gap-3 border-b border-white/8 px-6 py-4">
          <h2 className="flex-1 text-xl font-extrabold tracking-tight">What’s new</h2>
          <Focusable focusKey="wn-close" onEnter={onClose} title="Close"><div className="grid size-9 place-items-center rounded-full transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><X size={18} /></div></Focusable>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          {!list && !failed && <div className="grid place-items-center py-12"><Loader2 className="animate-spin text-white/70" size={30} /></div>}
          {failed && <p className="text-white/70">Couldn’t load the release notes right now. Check your connection and try again.</p>}
          {list?.map((r, n) => (
            <div key={r.version} className={n ? 'mt-7 border-t border-white/8 pt-6' : ''}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-lg font-extrabold">Version {r.version}</span>
                {r.name && <span className="font-semibold text-accent">{r.name}</span>}
                {r.version === current && <span className="rounded-full bg-white/12 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-white/70">Installed</span>}
                {r.date && <span className="text-sm text-white/65">{new Date(r.date).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</span>}
              </div>
              <div className="mt-2 space-y-1.5 text-md leading-relaxed text-white/70">
                {lines(r.details).map((l, i) => /^[-*•]\s/.test(l) ? <div key={i} className="flex gap-2.5"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" /><span>{l.replace(/^[-*•]\s+/, '')}</span></div> : <p key={i}>{l}</p>)}
                {!r.details && <p className="text-white/65">No notes for this version.</p>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Layer>
  )
}

function About({ server }: { server: PlexServer }) {
  const u = useUpdater()
  const { settings, update } = useSettings()
  const sync = useSync()
  const [copied, setCopied] = useState(false)
  const [notes, setNotes] = useState(false)
  const copyId = () => { if (server.id) navigator.clipboard?.writeText(server.id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => {}) }
  useEffect(() => { checkForUpdate() }, [])
  const busy = u.status === 'checking' || u.status === 'downloading' || u.status === 'installing'
  const line = {
    idle: '', checking: 'Checking for updates…', uptodate: "You're up to date.", available: `Version ${u.version} is available.`,
    downloading: `Downloading ${u.version}… ${Math.round(u.progress * 100)}%`, installing: 'Installing and restarting…', error: `Couldn't check for updates. ${u.error ?? ''}`,
  }[u.status]
  return (
    <>
      <Row label="Chezzflix" hint={u.current ? `Version ${u.current} · see what’s new` : inTauri ? '' : 'Running in a browser'} onEnter={() => setNotes(true)}>
        <span className="rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold">What’s new</span>
      </Row>
      {notes && <WhatsNew current={u.current} onClose={() => setNotes(false)} />}
      {sync.enabled && (
        <>
          <Toggle label="Sync my settings across devices" hint="Keeps your colours, home layout, TV Guide channels and other preferences the same on every device you use on this server. Your Plex login, TMDB key and Overseerr address are never sent" on={settings.syncSettings} onChange={(v) => update({ syncSettings: v })} />
          {settings.syncSettings && (
            <Row label="Sync status" hint={sync.status === 'syncing' ? 'Syncing…' : sync.status === 'error' ? 'Couldn’t reach the sync service. It will try again.' : sync.at ? `Last synced ${new Date(sync.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Waiting to sync'} onEnter={sync.now}>
              <span className="rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold">Sync now</span>
            </Row>
          )}
        </>
      )}
      <Row label="Update channel" hint={u.channel === 'beta' ? 'This device gets beta builds first, before they go live. They may be rough. If you switch back, you stay on the beta until the live version catches up.' : 'Live updates only. Switch to Beta to get new features early; this is for this device only.'}>
        <span className="flex gap-2">
          <Pill active={u.channel === 'stable'} onEnter={() => u.channel !== 'stable' && setChannel('stable')}>Live</Pill>
          <Pill active={u.channel === 'beta'} onEnter={() => u.channel !== 'beta' && setChannel('beta')}>Beta</Pill>
        </span>
      </Row>
      <Row label={<span className="flex items-center gap-2">Updates{u.status === 'available' && <UpdateDot />}</span>} hint={line}>
        {u.status === 'available'
          ? <Focusable onEnter={installUpdate} title="Update now"><div className="flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 text-sm font-bold text-black transition-transform group-hover/f:scale-105 group-data-[hl=true]/f:scale-105 group-data-[hl=true]/f:ring-2 group-data-[hl=true]/f:ring-white"><Download size={16} />Update now</div></Focusable>
          : <Focusable onEnter={() => !busy && checkForUpdate()} title="Check for updates"><div className="flex items-center gap-2 rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">{busy && <Loader2 size={16} className="animate-spin" />}Check now</div></Focusable>}
      </Row>
      {server.id && (
        <Row label="Server ID" hint={`${server.name} · ${server.id.slice(0, 8)}…${server.id.slice(-4)}`} onEnter={copyId}>
          <span className="rounded-full bg-white/12 px-5 py-2.5 text-sm font-semibold">{copied ? 'Copied' : 'Copy'}</span>
        </Row>
      )}
      <Row label="Install on another TV" hint="Open the Downloader app on a Fire TV, Shield or Onn and type this code"><span className="rounded-xl bg-white/10 px-4 py-2 font-mono text-lg font-extrabold tracking-[0.06em]">2090862</span></Row>
      <p className="px-4 pt-2 text-sm text-white/65">Chezzflix checks for updates when it opens and installs them only when you say so.</p>
    </>
  )
}

const PANELS = [
  { id: 'appearance', label: 'Appearance', icon: Palette }, { id: 'playback', label: 'Playback', icon: Play },
  { id: 'libraries', label: 'Libraries', icon: Film }, { id: 'home', label: 'Home', icon: Home }, { id: 'content', label: 'Content', icon: Eye },
  { id: 'recs', label: 'Recommendations', icon: Sparkles },
  { id: 'guide', label: 'TV Guide', icon: Radio },
  { id: 'live', label: 'Live TV', icon: MonitorPlay },
  { id: 'requests', label: 'Requests', icon: Inbox },
  { id: 'about', label: 'About', icon: Info },
] as const

/** The settings page itself: the cursor stays inside it going up and down (only Left goes back to the list of sections). */
function PanelBox({ children, elRef }: { children: ReactNode; elRef: React.MutableRefObject<HTMLElement | null> }) {
  const { ref, focusKey } = useFocusable({ isFocusBoundary: true, focusBoundaryDirections: ['up', 'down', 'right'] })
  return <FocusContext.Provider value={focusKey}><section ref={(el) => { (ref as React.MutableRefObject<HTMLElement | null>).current = el; elRef.current = el }} className="min-w-0 flex-1 overflow-y-auto p-6">{children}</section></FocusContext.Provider>
}

interface Props { server: PlexServer; token: string; sections: PlexSection[]; profileName: string; profileThumb?: string; onClose: () => void }

export function SettingsModal({ server, token, sections, profileName, profileThumb, onClose }: Props) {
  const [panel, setPanel] = useState<(typeof PANELS)[number]['id']>('appearance')
  const panelEl = useRef<HTMLElement | null>(null)
  const panelRef = useRef(panel); panelRef.current = panel
  // Remote navigation inside the settings, row by row (the default picks by distance, which could skip a short row of buttons under a long row, or land
  // on the wrong section tab): Down / Up go to the next row, Right from the section list lands at the top of the page, and Left from the page goes back to the
  // section you are in.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const section = panelEl.current, key = getCurrentFocusKey()
      const cur = section && key ? document.querySelector<HTMLElement>(`[data-fk="${key}"]`) : null
      if (!section || !cur) return
      const stop = () => { e.preventDefault(); e.stopPropagation() }
      if (cur.closest('aside')) {
        if (e.key === 'ArrowRight') { stop(); section.scrollTop = 0; const first = section.querySelector<HTMLElement>('[data-fk]')?.getAttribute('data-fk'); if (first) setFocus(first) }
        return
      }
      if (!section.contains(cur)) return   // (a pop-up on top of the settings handles its own keys)
      const r = cur.getBoundingClientRect(), cx = r.left + r.width / 2
      const others = [...section.querySelectorAll<HTMLElement>('[data-fk]')].filter((el) => el !== cur).map((el) => ({ el, r: el.getBoundingClientRect() })).filter((o) => o.r.width > 0)
      if (e.key === 'ArrowLeft') {
        const toTheLeft = others.some((o) => Math.abs(o.r.top - r.top) < 10 && o.r.left + o.r.width / 2 < cx - 1)
        if (!toTheLeft) { stop(); setFocus(`set-${panelRef.current}`) }
        return
      }
      if (e.key === 'ArrowRight') return
      const down = e.key === 'ArrowDown'
      const next = others.filter((o) => (down ? o.r.top > r.top + 10 : o.r.top < r.top - 10))
      if (!next.length) return
      const rowTop = down ? Math.min(...next.map((o) => o.r.top)) : Math.max(...next.map((o) => o.r.top))
      const row = next.filter((o) => Math.abs(o.r.top - rowTop) < 10)
      const best = row.reduce((a, b) => (Math.abs(a.r.left + a.r.width / 2 - cx) <= Math.abs(b.r.left + b.r.width / 2 - cx) ? a : b))
      const fk = best.el.getAttribute('data-fk')
      if (fk) { stop(); setFocus(fk) }
    }
    window.addEventListener('keydown', h, true)
    return () => window.removeEventListener('keydown', h, true)
  }, [])
  const updatePending = useUpdatePending()
  return (
    <Layer onClose={onClose} className="absolute left-1/2 top-1/2 h-[min(680px,90vh)] w-[min(980px,95vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop flex h-full overflow-hidden rounded-3xl bg-surface shadow-2xl ring-1 ring-white/10">
        <aside className="flex w-60 shrink-0 flex-col border-r border-white/8 bg-black/20 p-4 max-sm:w-16">
          <div className="mb-5 flex items-center gap-3 px-2 pt-1"><Avatar name={profileName} thumb={profileThumb} size={40} /><div className="min-w-0 max-sm:hidden"><div className="truncate font-bold">{profileName}</div><div className="text-xs text-white/65">Settings</div></div></div>
          <div className="space-y-1">
            {PANELS.map((p) => (
              <Focusable key={p.id} focusKey={`set-${p.id}`} onEnter={() => setPanel(p.id)} title={p.label}>
                <div className={`flex items-center gap-3 rounded-xl px-3.5 py-3 text-md font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${panel === p.id ? 'bg-accent/20 text-accent' : 'text-white/70'}`}><p.icon size={20} /><span className="max-sm:hidden">{p.label}</span>{p.id === 'about' && updatePending && <UpdateDot className="ml-auto" />}</div>
              </Focusable>
            ))}
          </div>
          <div className="mt-auto max-sm:hidden"><Focusable onEnter={onClose} title="Close"><div className="flex items-center gap-3 rounded-xl px-3.5 py-3 text-md font-semibold text-white/70 transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><X size={20} />Close</div></Focusable></div>
        </aside>
        <PanelBox key={panel} elRef={panelEl}>
          <h2 className="mb-5 flex items-center gap-2.5 px-4 text-2xl font-extrabold tracking-tight"><Type className="hidden" />{PANELS.find((p) => p.id === panel)!.label}</h2>
          {panel === 'appearance' && <Appearance profileName={profileName} profileThumb={profileThumb} />}
          {panel === 'playback' && <Playback />}
          {panel === 'libraries' && <Libraries sections={sections} />}
          {panel === 'home' && <><ContinueStyle /><HomeEditor server={server} sections={sections} /></>}
          {panel === 'content' && <Content />}
          {panel === 'recs' && <Recommendations />}
          {panel === 'guide' && <GuideSettings />}
          {panel === 'live' && <LiveSettings />}
          {panel === 'requests' && <Requests token={token} />}
          {panel === 'about' && <About server={server} />}
          <div className="mt-6 rounded-xl bg-white/5 px-4 py-3 text-sm text-white/70">Connected to <b className="text-white">{server.name}</b>. These settings belong to <b className="text-white">{profileName}</b>.</div>
        </PanelBox>
      </div>
    </Layer>
  )
}
