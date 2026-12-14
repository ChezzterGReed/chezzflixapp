// Whether a title is in Continue Watching right now, asked BEFORE anything is reported to Plex for a stream that shouldn't leave a trace.
// If it wasn't there (removed by hand, or too old to show), putting its old position back must not bring it back to the row.
import { getHubs, getMetadataFresh, getOnDeck, invalidateWatchState, type PlexMedia, type PlexServer } from './plex'
import type { Settings } from './settings'

export type ContinueRules = Pick<Settings, 'continueDays' | 'dismissedContinue' | 'pinned'>

/** True if this title (or, for an episode, its show) is shown in Continue Watching. When it can't be told, true: nothing gets removed on a guess. */
export async function listedInContinue(server: PlexServer, media: PlexMedia, rules: ContinueRules): Promise<boolean> {
  try {
    const show = media.grandparentRatingKey
    if (rules.pinned[media.ratingKey] || (show && rules.pinned[show])) return true
    invalidateWatchState()
    const [hubs, deck] = await Promise.all([getHubs(server), getOnDeck(server)])
    const entry = [...(hubs.find((h) => /continue/i.test(h.hubIdentifier))?.Metadata ?? []), ...deck].find((x) => x.ratingKey === media.ratingKey || (!!show && x.grandparentRatingKey === show))
    if (!entry) return false
    // The app's own rules on top of the server's list: taken off by hand and not watched since, or not touched in too long.
    const at = entry.lastViewedAt ?? (show ? (await getMetadataFresh(server, show)).lastViewedAt : 0) ?? 0
    const removed = [entry.ratingKey, media.ratingKey, show].reduce<number | undefined>((v, k) => (k && rules.dismissedContinue[k] != null ? Math.max(v ?? 0, rules.dismissedContinue[k]) : v), undefined)
    if (removed != null && at <= removed) return false
    return !(at && Date.now() / 1000 - at > rules.continueDays * 86400)
  } catch { return true }
}
