// Is the cursor being run along quickly (a direction held down)? While it is, nothing new needs loading or swapping in: the cursor keeps
// up with the finger, and pictures / the banner catch up once it has been still for half a second.
const FAST_GAP = 300   // ms between presses that counts as holding / mashing
const SETTLE = 500     // ms of stillness before it counts as stopped
let last = 0, fast = false, timer = 0
const waiting = new Set<() => void>()

/** True while the cursor is being moved quickly. */
export const isFast = () => fast

/** Runs `cb` now if the cursor is calm, otherwise as soon as it has been still long enough. Returns a cancel function. */
export function whenCalm(cb: () => void): () => void {
  if (!fast) { cb(); return () => {} }
  waiting.add(cb)
  return () => { waiting.delete(cb) }
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (!e.key.startsWith('Arrow')) return
    const now = performance.now()
    if (now - last < FAST_GAP) fast = true
    last = now
    clearTimeout(timer)
    if (fast) timer = window.setTimeout(() => { fast = false; const run = [...waiting]; waiting.clear(); run.forEach((f) => { try { f() } catch { /* one failing mustn't stop the rest */ } }) }, SETTLE)
  }, true)
}
