// The holiday slides at the front of the Home banner: a few of the season's movies (mixed each time, leaving out what you've just watched), then one of your
// shows that has holiday episodes, worded for the occasion. Only while a season is on (Settings can pretend one is).
import { getMetadata, type HolidaySlide, type PlexMedia, type PlexSection, type PlexServer } from './plex'
import { holidayRows, type HolidayId } from './holidayEpisodes'
import { listsFor, matchList } from './seasonal'
import { freshFirst, watchedLately } from './heroSeen'
import type { Season } from './settings'

const WORDS: Record<HolidayId, { label: string; lead: string; movieLabel: string; moviesExplore: string; showsExplore: string }> = {
  halloween: { label: 'Spooky Season', lead: 'Celebrate spooky season with', movieLabel: 'Spooky Season pick', moviesExplore: 'Explore', showsExplore: 'Explore' },
  christmas: { label: 'Holiday Season', lead: 'Unwrap the holidays with', movieLabel: 'Holiday pick', moviesExplore: 'Explore', showsExplore: 'Explore' },
  thanksgiving: { label: 'Thanksgiving', lead: 'Give thanks with', movieLabel: 'Thanksgiving pick', moviesExplore: 'Explore', showsExplore: 'Explore' },
}

export async function holidaySlides(server: PlexServer, sections: PlexSection[], season: Season): Promise<PlexMedia[]> {
  if (!season) return []
  const holiday: HolidayId = season
  const w = WORDS[holiday]
  const out: PlexMedia[] = []

  // Movies for the season: one you've watched before (an old favourite), then any of them; never one watched lately, and what the banner showed last goes to the back.
  if (season === 'halloween' || season === 'christmas') {   // (Thanksgiving has no movie list yet)
    const found = new Map<string, { m: PlexMedia; list: string }>()
    for (const list of listsFor(season)) for (const m of await matchList(server, sections, list).catch(() => [] as PlexMedia[])) if (!found.has(m.ratingKey)) found.set(m.ratingKey, { m, list: list.id })
    const all = [...found.values()].filter((x) => x.m.art && !watchedLately(x.m))
    const mixed = freshFirst(all, (x) => x.m.ratingKey)
    const favourite = mixed.filter((x) => (x.m.viewCount ?? 0) > 0).slice(0, 1)
    // One film per series: "Harry Potter" and its sequels count once (the same first two words, or a shared collection).
    const stem = (m: PlexMedia) => m.title.toLowerCase().replace(/^(the|a|an) /, '').replace(/[^a-z0-9 ]/g, '').split(/\s+/).slice(0, 2).join(' ')
    const taken = new Set<string>(), picks: typeof all = []
    for (const x of [...favourite, ...mixed]) {
      const keys = [stem(x.m), ...(x.m.Collection ?? []).map((c) => 'c:' + c.tag)]
      if (keys.some((k) => taken.has(k))) continue
      keys.forEach((k) => taken.add(k)); picks.push(x)
      if (picks.length === 6) break   // (spares: the full record can show one was watched since the list was read)
    }
    const full = await Promise.all(picks.map((p) => getMetadata(server, p.m.ratingKey).then((m): PlexMedia => ({ ...m, holidaySlide: { kind: 'movie', holiday, label: w.movieLabel, explore: w.moviesExplore, listId: p.list } as HolidaySlide })).catch(() => null)))
    out.push(...full.filter((m): m is PlexMedia => !!m && !watchedLately(m)).slice(0, 3))
  }

  // One show with holiday episodes: one you've watched if there is one.
  const rows = await holidayRows(server, sections, season).catch(() => [])
  const shows = rows.find((r) => r.id === holiday)?.all ?? []
  const pool = freshFirst(shows.filter((s) => s.watched), (s) => s.key)   // only a show you've watched holiday episodes of (and enough of them)
  const pick = pool[0]
  if (pick) {
    const m = await getMetadata(server, pick.key).catch(() => null)
    if (m) out.push({ ...m, holidaySlide: { kind: 'show', holiday, label: w.lead, explore: w.showsExplore, showKey: pick.key } })
  }
  return out
}
