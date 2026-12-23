import { useState, type ReactNode } from 'react'
import { ArrowDownAZ, CalendarDays, Check, ChevronDown, X } from 'lucide-react'
import { getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation'
import { Focusable } from './Focusable'
import { Layer } from './Layer'
import { SORTS, type SortKey } from '../lib/plex'

/** The one button style of a list's toolbar: accent when it is switched on, white when the cursor is on it. */
export function BarButton({ active, onEnter, children, title, focusKey, leftToRail }: { active?: boolean; onEnter: () => void; children: ReactNode; title?: string; focusKey?: string; leftToRail?: boolean }) {
  return (
    <Focusable focusKey={focusKey} onEnter={onEnter} title={title} leftToRail={leftToRail}
      onArrow={(d) => { if (d === 'right' && !document.querySelector(`[data-fk="${CSS.escape(getCurrentFocusKey() ?? '')}"]`)?.nextElementSibling) return false }}   /* the last button: Right stays put instead of dropping onto a poster */>
      <div className={`flex h-10 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${active ? 'bg-accent text-black' : 'bg-white/10 text-white/80'}`}>{children}</div>
    </Focusable>
  )
}

/** Sort: a button showing the current order; it opens the list of orders. */
export function SortButton({ sort, onSort, tv, leftToRail }: { sort: SortKey; onSort: (s: SortKey) => void; /** TV libraries also get "New episodes" (shows ordered by their newest episode). */ tv?: boolean; leftToRail?: boolean }) {
  const [open, setOpen] = useState(false)
  const close = () => { setOpen(false); setTimeout(() => setFocus('list-sort'), 30) }
  const keys = (Object.keys(SORTS) as SortKey[]).filter((k) => k !== 'newEpisodes' || tv)
  return (
    <>
      <BarButton focusKey="list-sort" leftToRail={leftToRail} onEnter={() => { setOpen(true); setTimeout(() => setFocus(`sort-${sort}`), 60) }} title="Sort"><ArrowDownAZ size={16} />{SORTS[sort]?.label ?? 'Sort'}<ChevronDown size={14} /></BarButton>
      {open && (
        <Layer onClose={close} className="absolute left-1/2 top-1/2 w-[min(340px,92vw)] -translate-x-1/2 -translate-y-1/2">
          <div className="pop rounded-3xl bg-[#17171c]/95 p-2 shadow-[0_30px_80px_-10px_rgba(0,0,0,.9)] ring-1 ring-white/10">
            <div className="px-3.5 pb-2 pt-3 text-lg font-bold">Sort by</div>
            {keys.map((k) => (
              <Focusable key={k} focusKey={`sort-${k}`} onEnter={() => { onSort(k); close() }} title={SORTS[k].label}>
                <div className="flex h-12 items-center rounded-xl px-3.5 text-md font-semibold transition-colors group-hover/f:bg-white/10 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black"><span className="flex-1">{SORTS[k].label}</span>{k === sort && <Check size={18} className="text-accent group-data-[hl=true]/f:text-black" />}</div>
              </Focusable>
            ))}
          </div>
        </Layer>
      )}
    </>
  )
}

export function YearPicker({ years, year, onPick, onClose }: { years: number[]; year?: number; onPick: (y?: number) => void; onClose: () => void }) {
  return (
    <Layer onClose={onClose} className="absolute left-1/2 top-1/2 max-h-[80vh] w-[min(560px,92vw)] -translate-x-1/2 -translate-y-1/2">
      <div className="pop flex max-h-[80vh] flex-col rounded-3xl bg-[#17171c] p-6 shadow-2xl ring-1 ring-white/10">
        <h2 className="mb-4 text-xl font-extrabold tracking-tight">Release year</h2>
        <div className="grid grid-cols-4 gap-2 overflow-y-auto p-1 sm:grid-cols-5">
          <Focusable onEnter={() => { onPick(undefined); onClose() }}>
            <div className={`grid h-11 place-items-center rounded-xl text-sm font-bold transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${!year ? 'bg-accent text-black' : 'bg-white/8'}`}>Any</div>
          </Focusable>
          {years.map((y) => (
            <Focusable key={y} onEnter={() => { onPick(y); onClose() }}>
              <div className={`grid h-11 place-items-center rounded-xl text-sm font-bold tabular-nums transition-colors group-hover/f:bg-white/20 group-data-[hl=true]/f:bg-white group-data-[hl=true]/f:text-black ${year === y ? 'bg-accent text-black' : 'bg-white/8'}`}>{y}</div>
            </Focusable>
          ))}
        </div>
      </div>
    </Layer>
  )
}

/** A filter that is on, shown in the bar: OK takes it off. */
export function FilterChip({ label, onClear, backTo }: { label: string; onClear: () => void; /** Where the cursor goes once the chip is gone. */ backTo: string }) {
  return <BarButton active title={`Remove filter: ${label}`} onEnter={() => { onClear(); setFocus(backTo) }}>{label}<X size={14} /></BarButton>
}

interface Props { sort: SortKey; onSort: (s: SortKey) => void; years: number[]; year?: number; onYear: (y?: number) => void; tv?: boolean }

/** The toolbar of a plain list of titles: sort, and a release-year filter. */
export function SortBar({ sort, onSort, years, year, onYear, tv }: Props) {
  const [picking, setPicking] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SortButton sort={sort} onSort={onSort} tv={tv} />
      {years.length > 1 && <BarButton focusKey="list-year" onEnter={() => setPicking(true)} title="Filter by release year"><CalendarDays size={16} />Year<ChevronDown size={14} /></BarButton>}
      {year && <FilterChip label={String(year)} onClear={() => onYear(undefined)} backTo="list-year" />}
      {picking && <YearPicker years={years} year={year} onPick={onYear} onClose={() => setPicking(false)} />}
    </div>
  )
}
