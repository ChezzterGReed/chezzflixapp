import { useEffect, useRef, useState } from 'react'
import { reveal } from '../lib/scroll'
import { History, Layers, Search as SearchIcon, X } from 'lucide-react'
import { PosterCard } from '../components/Card'
import { useTitleSelection } from '../components/Bulk'
import { useGridNav } from '../lib/gridNav'
import { RequestCard } from '../components/RequestCard'
import { RequestDetail } from '../components/RequestDetail'
import { getCollections, getGenres, getSectionItems, imageUrl, isOtherSection, search, type PersonHit, type PlexCollectionRef, type PlexMedia, type PlexSection, type PlexServer } from '../lib/plex'
import { Avatar } from '../components/Avatar'
import { mediaFits } from '../lib/ratings'
import { pendingFocus } from '../lib/layout'
import { guidIndex, searchTmdb } from '../lib/tmdb'
import { normalizeBase, type RequestItem } from '../lib/overseerr'
import { useSettings } from '../lib/settings'
import { Focusable } from '../components/Focusable'
import { isAndroid } from '../lib/native'
import { setFocus } from '@noriginmedia/norigin-spatial-navigation'

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim()
/** How close a title is to what was typed: exact, starts with, contains, or just related. */
function closeness(title: string, q: string): number {
  const t = norm(title), n = norm(q)
  if (t === n) return 4
  if (t.startsWith(n)) return 3
  if (t.split(' ').some((w) => w.startsWith(n))) return 2.5
  return t.includes(n) ? 2 : 1
}

// The same title in several libraries (a 1080p copy and a 4K one, say) is listed once: opening it offers every copy when you press Play.
const once = (list: PlexMedia[]) => {
  const seen = new Set<string>()
  return list.filter((m) => { const k = `${m.type}|${m.guid ?? `${norm(m.title)}|${m.year ?? ''}`}`; if (seen.has(k)) return false; seen.add(k); return true })
}

// What was searched for lately, per profile, on this device.
const RECENT_MAX = 8
const recentKey = (who: string) => `chezzflix_recent_search_${who}`
const readRecent = (who: string): string[] => { try { const v = JSON.parse(localStorage.getItem(recentKey(who)) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] } catch { return [] } }
// What was typed when a person, collection or genre was opened from here, so Back returns to the same results.
let left = ''

const chip = 'flex h-11 items-center gap-2 whitespace-nowrap rounded-full bg-white/10 px-5 text-md font-semibold text-white/90 transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black'

export function Search({ server, token, sections, profileKey, onOpen, onActor, onCollection, onGenre }: { server: PlexServer; token: string; sections: PlexSection[]; /** Whose recent searches these are. */ profileKey: string; onOpen: (m: PlexMedia) => void; onActor: (a: { name: string }) => void; onCollection: (c: PlexCollectionRef) => void; onGenre: (g: string) => void }) {
  const { settings } = useSettings()
  const sel = useTitleSelection(server, token)
  const canRequest = settings.requests && !!settings.tmdbKey && !!settings.overseerrUrl
  const [q, setQ] = useState(() => (pendingFocus.key?.startsWith('search-') ? left : ''))
  const [local, setLocal] = useState<PlexMedia[]>()
  const [people, setPeople] = useState<PersonHit[]>([])
  const visible = sections.filter((s) => !settings.hiddenLibraries.includes(s.key) && !isOtherSection(s))
  const visKey = visible.map((s) => s.key).join(',')
  const [recent, setRecent] = useState(() => readRecent(profileKey))
  const saveRecent = (l: string[]) => { setRecent(l); try { localStorage.setItem(recentKey(profileKey), JSON.stringify(l)) } catch { /* full or private mode */ } }
  // Kept once something found is opened (so half-typed words never pile up).
  const keep = () => { const t = q.trim(); if (t.length >= 2) saveRecent([t, ...recent.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, RECENT_MAX)) }
  const leave = (go: () => void) => { left = q; if (q) keep(); go() }

  // For the empty page: genres to browse, and a few unwatched titles picked at random. Collections are matched by name as you type.
  const [genres, setGenres] = useState<string[]>([])
  const [ideas, setIdeas] = useState<PlexMedia[]>([])
  const [collections, setCollections] = useState<PlexCollectionRef[]>([])
  useEffect(() => {
    let alive = true
    Promise.all(visible.map((s) => getGenres(server, s.key).catch(() => []))).then((l) => {
      if (!alive) return
      const n = new Map<string, number>(); l.flat().forEach((g) => n.set(g.title, (n.get(g.title) ?? 0) + 1))
      const mine = settings.genres.filter((g) => n.has(g))
      setGenres([...mine, ...[...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([g]) => g).filter((g) => !mine.includes(g))].slice(0, 16))
    })
    Promise.all(visible.slice(0, 6).map((s) => getSectionItems(server, s.key, 'random', 0, 14, undefined, true, true).then((r) => r.items).catch(() => []))).then((l) => {
      if (!alive) return
      const out: PlexMedia[] = []
      for (let i = 0; i < 14; i++) for (const x of l) if (x[i] && mediaFits(x[i], settings.maxRating)) out.push(x[i])
      setIdeas(once(out).slice(0, 14))
    })
    Promise.all(visible.map((s) => getCollections(server, s.key))).then((l) => alive && setCollections(l.flat()))
    return () => { alive = false }
  }, [server, visKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const [remote, setRemote] = useState<RequestItem[]>([])
  const [requesting, setRequesting] = useState<RequestItem>()
  const input = useRef<HTMLInputElement>(null)
  const page = useRef<HTMLDivElement>(null)
  useGridNav(page)

  // On a computer, start typing right away. On a TV, focus the search bar like any other button: OK opens the on-screen keyboard.
  useEffect(() => { if (pendingFocus.key?.startsWith('search-')) return; if (isAndroid) { const t = setTimeout(() => setFocus('search-field'), 200); return () => clearTimeout(t) } input.current?.focus() }, [])
  useEffect(() => {
    if (q.trim().length < 2) { setLocal(undefined); setPeople([]); setRemote([]); return }
    let alive = true   // (an answer to an earlier word must not replace the newer one's)
    const t = setTimeout(() => {
      const term = q.trim()
      search(server, term).then((r) => { if (alive) { setLocal(r.titles); setPeople(r.people) } }).catch(() => { if (alive) { setLocal([]); setPeople([]) } })
      if (canRequest) {
        // Titles TMDB knows about, minus anything already in the library.
        Promise.all([searchTmdb(settings.tmdbKey, term), guidIndex(server, sections)])
          .then(([hits, idx]) => alive && setRemote(hits.filter((h) => !idx.has(`${h.type}:${h.tmdbId}`))))
          .catch(() => alive && setRemote([]))
      } else setRemote([])
    }, 260)
    return () => { alive = false; clearTimeout(t) }
  }, [q, server, sections, canRequest, settings.tmdbKey])

  const term = q.trim()
  // Two lists: what you can watch right now, then what you could request. Each is ordered by how close the title is to what was typed.
  const rank = <T,>(list: T[], title: (x: T) => string) => list.map((x, i) => ({ x, i, c: closeness(title(x), term) })).sort((p, r) => r.c - p.c || p.i - r.i).map((e) => e.x)
  const available = rank(once(local ?? []), (m) => m.title)
  const words = norm(term).split(' ').filter(Boolean)
  const groups = local ? rank(collections.filter((c) => !c.title.startsWith('_') && words.every((w) => norm(c.title).includes(w))), (c) => c.title).slice(0, 8) : []
  const requestable = rank(remote, (r) => r.title)
  const scroll = (el: HTMLElement) => { input.current?.blur(); reveal(el) }   // moving onto a result releases the text field, so OK opens the title (not the keyboard)
  const grid = 'fade-in grid gap-x-4 gap-y-8 [grid-template-columns:repeat(auto-fill,minmax(var(--card-w),1fr))]'

  return (
    <div ref={page} className="px-[var(--gutter)] pb-24 pt-14">
      <Focusable focusKey="search-field" onEnter={() => input.current?.focus()} title="Search">
        <div className="relative mb-10 max-w-3xl">
          <SearchIcon size={28} className="absolute left-0 top-1/2 -translate-y-1/2 text-white/70" />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Movies, shows, people, collections" enterKeyHint="search"
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') e.currentTarget.blur()   // leave the text field; the remote then moves focus as usual
              else if (e.key === 'Enter' || e.key === 'Escape') { e.currentTarget.blur(); setFocus('search-field') }
            }}
            className="w-full border-b-2 border-white/15 bg-transparent py-4 pl-12 text-[2rem] font-bold tracking-tight outline-none transition-colors placeholder:text-white/25 focus:border-accent group-data-[hl=true]/f:border-accent" />
        </div>
      </Focusable>
      {local === undefined && term.length < 2 && (
        <div className="fade-in space-y-10">
          {recent.length > 0 && (
            <section>
              <h2 className="mb-4 text-row font-bold tracking-tight">Recent searches</h2>
              <div className="flex flex-wrap gap-2.5">
                {recent.map((r, n) => <Focusable key={r} focusKey={`search-recent-${n}`} leftToRail={n === 0} onEnter={() => { setQ(r); setFocus('search-field') }} title={r}><div className={chip}><History size={16} className="opacity-60" />{r}</div></Focusable>)}
                <Focusable focusKey="search-clear" onEnter={() => { saveRecent([]); setFocus('search-field') }} title="Clear recent searches"><div className={chip}><X size={16} />Clear</div></Focusable>
              </div>
            </section>
          )}
          {genres.length > 0 && (
            <section>
              <h2 className="mb-4 text-row font-bold tracking-tight">Browse by genre</h2>
              <div className="flex flex-wrap gap-2.5">
                {genres.map((g, n) => <Focusable key={g} focusKey={`search-genre-${g}`} leftToRail={n === 0} onEnter={() => leave(() => onGenre(g))} title={g}><div className={chip}>{g}</div></Focusable>)}
              </div>
            </section>
          )}
          {ideas.length > 0 && (
            <section>
              <h2 className="mb-5 text-row font-bold tracking-tight">Not watched yet</h2>
              <div className={grid}>{ideas.map((m) => <div key={m.ratingKey} data-grid-cell className="[--card-w:100%]"><PosterCard m={m} server={server} onFocus={scroll} onEnter={() => onOpen(m)} /></div>)}</div>
            </section>
          )}
        </div>
      )}
      {local && available.length === 0 && requestable.length === 0 && people.length === 0 && groups.length === 0 && <p className="text-white/70">Nothing matches “{q}”. Check the spelling or try a shorter title.</p>}
      {available.length > 0 && (
        <section>
          <h2 className="mb-5 text-row font-bold tracking-tight">Available to watch</h2>
          <div className={grid}>
            {available.map((m) => <div key={m.ratingKey} data-grid-cell className="[--card-w:100%]"><PosterCard m={m} server={server} onFocus={scroll} selecting={sel.active} checked={sel.has(m)} onEnter={() => { if (sel.active) sel.toggle(m); else { keep(); onOpen(m) } }} onLongPress={sel.active ? () => sel.toggle(m) : undefined} onSelect={m.type === 'movie' || m.type === 'show' ? () => sel.start(m) : undefined} /></div>)}
          </div>
        </section>
      )}
      {people.length > 0 && (
        <section className={available.length > 0 ? 'mt-14' : ''}>
          <h2 className="mb-5 text-row font-bold tracking-tight">People</h2>
          <div className="flex flex-wrap gap-6">
            {people.map((p) => (
              <Focusable key={p.name} focusKey={`search-person-${p.name}`} onFocus={scroll} onEnter={() => leave(() => onActor({ name: p.name }))} title={`${p.name}: everything with them on your server`} className="w-28">
                <div className="text-center">
                  <div className="relative mx-auto size-24 overflow-hidden rounded-full transition-all duration-200 group-hover/f:ring-2 group-hover/f:ring-white/60 group-data-[hl=true]/f:scale-105 group-data-[hl=true]/f:ring-4 group-data-[hl=true]/f:ring-white">
                    <Avatar name={p.name} size={96} />
                    {p.thumb && <img src={imageUrl(server, p.thumb, 192, 192)} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" onError={(e) => (e.currentTarget.style.display = 'none')} />}
                  </div>
                  <div className="mt-2.5 truncate text-sm font-semibold">{p.name}</div>
                </div>
              </Focusable>
            ))}
          </div>
        </section>
      )}
      {groups.length > 0 && (
        <section className={available.length > 0 || people.length > 0 ? 'mt-14' : ''}>
          <h2 className="mb-5 text-row font-bold tracking-tight">Collections</h2>
          <div className="flex flex-wrap gap-2.5">
            {groups.map((c) => <Focusable key={c.ratingKey} focusKey={`search-coll-${c.ratingKey}`} onFocus={scroll} onEnter={() => leave(() => onCollection(c))} title={c.title}><div className={chip}><Layers size={16} className="text-accent group-data-[hl=true]/f:text-black" />{c.title}</div></Focusable>)}
          </div>
        </section>
      )}
      {requestable.length > 0 && (
        <section className={available.length > 0 || people.length > 0 || groups.length > 0 ? 'mt-14' : ''}>
          <h2 className="text-row font-bold tracking-tight">Request something</h2>
          <p className="mb-5 mt-1 text-sm text-white/70">{available.length === 0 && local ? `Nothing in your library matches “${q}”, but you can request it.` : 'Not in your library yet. Request it and it will be added.'}</p>
          <div className={grid}>
            {requestable.map((r) => <div key={`${r.type}:${r.tmdbId}`} data-grid-cell className="[--card-w:100%]"><RequestCard item={r} onEnter={() => setRequesting(r)} onFocus={scroll} /></div>)}
          </div>
        </section>
      )}
      {sel.bar}
      {requesting && <RequestDetail item={requesting} base={normalizeBase(settings.overseerrUrl)} plexToken={token} tmdbKey={settings.tmdbKey} onClose={() => setRequesting(undefined)} />}
    </div>
  )
}
