// Keeping a long stream alive without keeping a record of it. A holiday playlist doesn't touch watch progress, but the server drops a long
// stream that nobody reports (an HTTP error part-way through). So after a while it is reported like a normal one, and the title is then put
// back exactly how it was: not started, part-way at the old spot, or watched.
import { listedInContinue, type ContinueRules } from './continueState'
import { getMetadataFresh, reportProgress, undoGuideProgress, DEMO_URI, type PlexMedia, type PlexServer } from './plex'

const KEY = 'chezzflix_keepalive_restore'
const AFTER_MS = 15 * 60_000
const LONG_MS = 25 * 60_000
const CEILING = 0.85   // never reported further than this, so it is never marked watched

interface Held { uri: string; key: string; offset: number; count: number; /** Was in Continue Watching beforehand. */ listed?: boolean }
const read = (): Held[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Held[] } catch { return [] } }
const write = (l: Held[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)) } catch { /* private mode */ } }
const drop = (h: Held) => write(read().filter((x) => !(x.uri === h.uri && x.key === h.key)))
const putBack = async (server: PlexServer, h: Held) => { if (await undoGuideProgress(server, h.key, h.offset, h.count, h.listed ?? true)) drop(h) }

/** Puts back anything left reported (the app was closed mid-way, or the server couldn't be reached then). */
export function restoreHeld(server: PlexServer) { for (const h of read()) if (h.uri === server.uri) void putBack(server, h) }

/** Watches one untracked title; call the returned function when it stops. `now` says where playback is. */
export function keepAlive(server: PlexServer, media: PlexMedia, now: () => { sec: number; paused: boolean }, rules: ContinueRules): () => void {
  const dur = media.duration ?? 0
  if (server.uri === DEMO_URI || dur < LONG_MS) return () => {}
  const since = Date.now()
  let held: Held | undefined, last = 0, busy = false, done = false, sending: Promise<unknown> = Promise.resolve()
  const timer = setInterval(async () => {
    const { sec, paused } = now()
    if (busy || sec <= 0 || Date.now() - since < AFTER_MS) return
    busy = true
    try {
      if (!held) {
        const m = await getMetadataFresh(server, media.ratingKey)   // how it is before the first report
        const listed = await listedInContinue(server, m, rules)
        if (done) return
        held = { uri: server.uri, key: media.ratingKey, offset: m.viewOffset ?? 0, count: m.viewCount ?? 0, listed }
        write([...read().filter((x) => !(x.uri === server.uri && x.key === media.ratingKey)), held])
      }
      last = Math.min(sec * 1000, dur * CEILING)
      sending = reportProgress(server, media, paused ? 'paused' : 'playing', last)
      await sending
    } catch { /* try again shortly */ } finally { busy = false }
  }, 10_000)
  return () => {
    done = true; clearInterval(timer)
    const h = held
    if (h) void sending.catch(() => {}).then(() => reportProgress(server, media, 'stopped', last)).then(() => putBack(server, h))
  }
}
