// The loading screen's backdrop: a muted wall of posters from the library. The pictures themselves are kept on the device, so a launch never has to
// wait for the server to have them; each visit then fetches a different set for the launch after it.
import { readKept, saveKept } from './diskCache'
import { POSTER_SIZE } from './perf'
import { getRandomItems, imageUrl, posterPath, type PlexMedia, type PlexServer } from './plex'
import { shuffled } from './session'
import type { HomeRow } from './homeData'

const KEY = 'load_wall'
/** Three lanes of this many: a lane is wider than the screen, so nothing comes round twice while the wall is up. */
export const PER_LANE = 12
const WANT = PER_LANE * 3
/** Enough different posters that none is on screen twice. */
const PLENTY = 24
/** `data` is the picture; `src` stands in for it if it could only be shown, not read. */
interface Kept { title: string; data?: ArrayBuffer; type?: string; src?: string }
let run = 0, done = false

const within = <T,>(p: Promise<T>, ms: number) => new Promise<T>((resolve, reject) => { const t = setTimeout(() => reject(new Error('slow')), ms); p.then(resolve, reject).finally(() => clearTimeout(t)) })
async function fetchPoster(title: string, src: string): Promise<Kept | undefined> {
  try {
    const r = await within(fetch(src), 20_000)
    if (!r.ok) return
    const data = await within(r.arrayBuffer(), 20_000)
    return data.byteLength ? { title, data, type: r.headers.get('content-type') ?? 'image/jpeg' } : undefined
  } catch {
    const i = new Image(); i.src = src
    return within(i.decode(), 20_000).then(() => ({ title, src }), () => undefined)
  }
}

/** Fetch a new set of posters for the next launch, preferring ones that weren't up this time. The old set stays until the new one is complete. Once per visit. */
export async function rememberPosters(server: PlexServer, rows: HomeRow[], sectionKeys: string[], allowed: (m: PlexMedia) => boolean) {
  if (done) return
  done = true
  const mine = ++run
  try {
    const last = new Set(((await readKept<Kept[]>(KEY)) ?? []).map((k) => k.title))
    const more = (await Promise.all(sectionKeys.map((k) => getRandomItems(server, k, 40).catch(() => [] as PlexMedia[])))).flat().filter(allowed)
    const all = new Map<string, string>(), paths = new Set<string>()
    for (const m of [...rows.flatMap((r) => r.items), ...more]) {
      const path = posterPath(m), title = (m.grandparentTitle ?? m.parentTitle ?? m.title).toLowerCase()
      if (!path || paths.has(path) || all.has(title)) continue   // (the same film in two libraries has two paths but one title)
      paths.add(path); all.set(title, imageUrl(server, path, ...POSTER_SIZE))
    }
    const mixed = shuffled([...all], all.size)
    const queue = [...mixed.filter(([t]) => !last.has(t)), ...mixed.filter(([t]) => last.has(t))]
    const out: Kept[] = []
    const lane = async () => {   // (one that can't be had is replaced by the next in line)
      while (mine === run && out.length < WANT && queue.length) { const [t, src] = queue.shift()!; const k = await fetchPoster(t, src); if (k && out.length < WANT) out.push(k) }
    }
    await Promise.all([lane(), lane(), lane()])
    if (mine !== run || !out.length) return   // (the profile was switched meanwhile)
    if (out.length < PLENTY && out.length < last.size) return   // the server went away part-way: the full set from before is better
    await saveKept(KEY, out)
  } catch { /* no storage: no wall */ }
}

/** Every poster kept for this launch, ready to use as picture addresses. */
export async function readPosters(): Promise<string[]> {
  try { localStorage.removeItem('chezzflix_load_posters') } catch { /* ignore */ }   // (how it was kept up to 0.9.27)
  const kept = (await readKept<Kept[]>(KEY).catch(() => undefined)) ?? []
  return kept.map((k) => (k.data ? URL.createObjectURL(new Blob([k.data], { type: k.type })) : k.src ?? '')).filter(Boolean)
}

/** Lay the posters out in three full lanes, whatever there is of them. Only a very small library shows the same one twice. */
export function wallLanes(posters: string[]): string[][] {
  const n = posters.length
  if (n < 6) return []
  const step = Math.max(1, Math.floor(n / 3))
  return [0, 1, 2].map((k) => Array.from({ length: PER_LANE }, (_, i) => posters[(k * step + i) % n]))
}

/** A new connection: a new set may be fetched, and one being fetched for the last profile is dropped. What is already kept stays for the next launch. */
export const renewPosters = () => { run++; done = false }
/** Another person, or signed out: the kept ones go too. */
export const forgetPosters = () => { renewPosters(); void saveKept(KEY, []) }
