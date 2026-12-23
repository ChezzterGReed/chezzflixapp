import { useSyncExternalStore } from 'react'
import type { PlexMedia } from './plex'

// The title the cursor is on in Classic Home's rows, for the banner that follows it. Kept outside React state so moving along a row
// redraws the banner only, never Home.
let spot: PlexMedia | undefined
const subs = new Set<() => void>()
const subscribe = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb) } }
export function setSpot(m: PlexMedia | undefined) { if (m !== spot) { spot = m; subs.forEach((f) => f()) } }
export const useSpot = () => useSyncExternalStore(subscribe, () => spot)

/** How much of the screen the banner takes: rows line up just under it. */
export const SPOT_VH = 46
export const spotInset = () => Math.round(window.innerHeight * SPOT_VH / 100)
/** Row ids on Classic Home start with this, so their cards can be told apart from rows on other pages. */
export const HOME_ROW = 'h-'
export const onHomeCard = (k: string | null) => !!k?.startsWith(`ccard-${HOME_ROW}`)
