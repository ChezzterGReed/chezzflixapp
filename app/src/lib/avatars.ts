import { useSyncExternalStore } from 'react'

// Profile pictures, fetched once and kept for as long as the app is open. Plex tells browsers not to keep them, so an ordinary <img> goes back
// to the internet every time one appears; these are drawn from the copy in memory instead, with nothing to wait for.
const kept = new Map<string, { img: HTMLImageElement; ready: boolean }>()
const subs = new Set<() => void>()
// (The same picture comes with a different "?c=…" stamp depending on who is asking.)
const keyOf = (url: string) => (/plex\.tv\/users\//.test(url) ? url.split('?')[0] : url)

/** Starts fetching a picture, so it is there by the time it is needed. */
export function warmAvatar(url: string | undefined) {
  if (!url || url.startsWith('demo:') || kept.has(keyOf(url))) return
  const k = keyOf(url), it = { img: new Image(), ready: false }
  kept.set(k, it)
  it.img.onload = () => { it.ready = true; subs.forEach((f) => f()) }
  it.img.onerror = () => { kept.delete(k) }   // tried again the next time it is asked for
  it.img.src = url
}
const subscribe = (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb) } }
/** The picture, once it has been fetched. */
export const useAvatar = (url: string) => useSyncExternalStore(subscribe, () => { const it = url ? kept.get(keyOf(url)) : undefined; return it?.ready ? it.img : undefined })
