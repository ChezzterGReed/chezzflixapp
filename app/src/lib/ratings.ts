// A profile can cap the age rating of what it is recommended (a kid's profile: nothing above PG, say). The limit lives in the profile's
// settings; this module holds a copy so code outside React (the TV Guide's schedules, the holiday lists) can honour it too.
import { ratingBucket } from './tvguide'
import type { PlexMedia } from './plex'

export const MAX_RATINGS: { id: string; label: string; hint: string }[] = [
  { id: 'all', label: 'Everything', hint: 'No limit' },
  { id: 'G', label: 'G', hint: 'G, TV-Y, TV-G' },
  { id: 'PG', label: 'PG', hint: 'up to PG, TV-PG' },
  { id: 'PG-13', label: 'PG-13', hint: 'up to PG-13, TV-14' },
  { id: 'R', label: 'R', hint: 'up to R, TV-MA (no NC-17)' },
]
const RANK: Record<string, number> = { G: 1, 'TV-Y': 1, PG: 2, 'TV-PG': 2, 'PG-13': 3, 'TV-14': 3, R: 4, 'TV-MA': 4, 'NC-17': 5 }
const LIMIT: Record<string, number> = { G: 1, PG: 2, 'PG-13': 3, R: 4 }

let limit = 'all'
export const setMaxRating = (v: string | undefined) => { limit = v && LIMIT[v] ? v : 'all' }
export const maxRating = () => limit

/** May something with this content rating be recommended under this limit? With a limit set, unrated and unusual ratings are kept out. */
export function ratingFits(raw: string | undefined, max: string = limit): boolean {
  const cap = LIMIT[max]
  if (!cap) return true
  const rank = RANK[ratingBucket(raw)]
  return rank !== undefined && rank <= cap
}

/** Movies and shows are held to the limit; an episode or anything else with no rating of its own is left alone (its show is what carries the rating). */
export function mediaFits(m: Pick<PlexMedia, 'type' | 'contentRating'>, max: string = limit): boolean {
  if (!LIMIT[max]) return true
  if (m.type !== 'movie' && m.type !== 'show' && !m.contentRating) return true
  return ratingFits(m.contentRating, max)
}
