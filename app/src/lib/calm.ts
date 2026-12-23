// Is the cursor being run along quickly (a direction held down)? While it is, nothing new needs loading or swapping in: the cursor keeps
// up with the finger, and pictures / the banner catch up once it has been still for half a second.
const FAST_GAP = 300   // ms between presses that counts as holding / mashing
const SETTLE = 500     // ms of stillness before it counts as stopped
let last = 0, streak = 0, fast = false, timer = 0
const waiting = new Set<() => void>()

/** True while the cursor is being moved quickly. */
export const isFast = () => fast

/** Runs `cb` now if the cursor is calm, otherwise as soon as it has been still long enough. Returns a cancel function. */
export function whenCalm(cb: () => void): () => void {
  if (!fast) { cb(); return () => {} }
  waiting.add(cb)
  return () => { waiting.delete(cb) }
}

// Any key at all, for work that should wait until nobody is using the remote (swapping in fresh rows, writing a big snapshot).
let lastKey = 0
/** Runs `cb` once no key has been pressed for `ms`. Returns a cancel function. */
export function whenQuiet(cb: () => void, ms = 2500): () => void {
  let t = 0
  const check = () => { const left = ms - (performance.now() - lastKey); if (lastKey && left > 0) t = window.setTimeout(check, left + 20); else cb() }
  check()
  return () => clearTimeout(t)
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', () => { lastKey = performance.now() }, true)
  window.addEventListener('keydown', (e) => {
    if (!e.key.startsWith('Arrow')) return
    const now = performance.now()
    // Holding the button (its repeats), or a real run of quick presses. Two quick presses are just two moves, and glide like any other.
    streak = now - last < FAST_GAP ? streak + 1 : 0
    fast = e.repeat || streak >= 3
    last = now
    clearTimeout(timer)
    if (waiting.size || fast) timer = window.setTimeout(() => { fast = false; const run = [...waiting]; waiting.clear(); run.forEach((f) => { try { f() } catch { /* one failing mustn't stop the rest */ } }) }, SETTLE)
  }, true)
}
