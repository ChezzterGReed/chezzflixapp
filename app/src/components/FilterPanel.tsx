import { useState, type ReactNode } from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { Focusable } from './Focusable'
import { Layer } from './Layer'
import { YearPicker } from './SortBar'
import type { PlexGenre } from '../lib/plex'

export interface LibGenre { key: string; title: string }

function Choice({ on, onEnter, children, focusKey }: { on: boolean; onEnter: () => void; children: ReactNode; focusKey?: string }) {
  return (
    <Focusable focusKey={focusKey} onEnter={onEnter}>
      <div className={`flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${on ? 'bg-accent text-black' : 'bg-white/8 text-white/80'}`}>{on && <Check size={14} />}{children}</div>
    </Focusable>
  )
}
const Head = ({ children }: { children: ReactNode }) => <div className="mb-2.5 mt-6 text-md font-bold">{children}</div>

/** Every way to narrow a library, in one place. They combine, and each takes effect straight away. */
export function FilterPanel({ noun, unwatched, onUnwatched, genres, genre, onGenre, years, year, onYear, grouped, onGrouped, any, onClear, onClose }: {
  noun: string; unwatched: boolean; onUnwatched: (v: boolean) => void
  genres: PlexGenre[]; genre?: LibGenre; onGenre: (g?: LibGenre) => void
  years: number[]; year?: number; onYear: (y?: number) => void
  grouped: boolean; onGrouped: (v: boolean) => void
  any: boolean; onClear: () => void; onClose: () => void
}) {
  const [picking, setPicking] = useState(false)
  return (
    <Layer onClose={onClose} className="absolute left-1/2 top-1/2 w-[min(760px,92vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop flex max-h-[84vh] flex-col rounded-3xl bg-[#17171c]/95 p-6 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
        <h2 className="text-xl font-extrabold tracking-tight">Filter</h2>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1 [scrollbar-width:none]">
          <Head>Show</Head>
          <div className="flex flex-wrap gap-2">
            <Choice focusKey="flt-all" on={!unwatched} onEnter={() => onUnwatched(false)}>All {noun}</Choice>
            <Choice on={unwatched} onEnter={() => onUnwatched(true)}>Unwatched</Choice>
          </div>
          {genres.length > 0 && <>
            <Head>Genre</Head>
            <div className="flex flex-wrap gap-2">
              <Choice on={!genre} onEnter={() => onGenre(undefined)}>Any</Choice>
              {genres.map((g) => <Choice key={g.key} on={genre?.title === g.title} onEnter={() => onGenre(genre?.title === g.title ? undefined : { key: g.key, title: g.title })}>{g.title}</Choice>)}
            </div>
          </>}
          <Head>More</Head>
          <div className="flex flex-wrap gap-2">
            {years.length > 1 && <Focusable focusKey="flt-year" onEnter={() => setPicking(true)} title="Release year"><div className={`flex h-10 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${year ? 'bg-accent text-black' : 'bg-white/8 text-white/80'}`}>Year: {year ?? 'Any'}<ChevronRight size={14} /></div></Focusable>}
            <Choice on={grouped} onEnter={() => onGrouped(!grouped)}>Group collections</Choice>
          </div>
        </div>
        <div className="mt-6 flex gap-3">
          <Focusable focusKey="flt-done" onEnter={onClose} title="Done"><div className="rounded-full prim px-8 py-2.5 font-bold">Done</div></Focusable>
          {any && <Focusable onEnter={onClear} title="Clear filters"><div className="rounded-full bg-white/15 px-6 py-2.5 font-semibold transition-colors group-hover/f:bg-white/25 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black">Clear filters</div></Focusable>}
        </div>
      </div>
      {picking && <YearPicker years={years} year={year} onPick={onYear} onClose={() => setPicking(false)} />}
    </Layer>
  )
}
