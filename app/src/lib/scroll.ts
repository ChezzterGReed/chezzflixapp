import { isFast } from './calm'

// One scroller for "keep the focused thing in view". The old approach asked the browser for a smooth scroll on every focus change; hold a
// direction and those animations restart over and over, which looks jittery and lags behind the cursor. Here each scrollable area has a
// single animation that glides toward the LATEST target (exponential easing), so rapid moves feel continuous and always catch up.

interface Anim { target: number; raf: number; last: number }
const anims = new Map<Element | Window, { x?: Anim; y?: Anim }>()
const TAU = 85   // ms: how quickly it closes in on the target

const isRoot = (s: Element | Window): s is Window => s === window
const pos = (s: Element | Window, axis: 'x' | 'y') => (isRoot(s) ? (axis === 'y' ? window.scrollY : window.scrollX) : axis === 'y' ? (s as Element).scrollTop : (s as Element).scrollLeft)
const maxPos = (s: Element | Window, axis: 'x' | 'y') => {
  if (isRoot(s)) { const d = document.documentElement; return axis === 'y' ? d.scrollHeight - window.innerHeight : d.scrollWidth - window.innerWidth }
  const e = s as Element; return axis === 'y' ? e.scrollHeight - e.clientHeight : e.scrollWidth - e.clientWidth
}
const set = (s: Element | Window, axis: 'x' | 'y', v: number) => {
  if (isRoot(s)) window.scrollTo({ [axis === 'y' ? 'top' : 'left']: v, behavior: 'instant' } as ScrollToOptions)
  else (s as Element).scrollTo({ [axis === 'y' ? 'top' : 'left']: v, behavior: 'instant' } as ScrollToOptions)
}

/** Glide a scroller toward `target` along one axis. Calling again just moves the target; the motion stays smooth. */
export function scrollTo(s: Element | Window, axis: 'x' | 'y', target: number, instant = false) {
  if (isFast()) instant = true   // holding a direction: the view stays exactly with the cursor instead of gliding behind it
  const t = Math.max(0, Math.min(maxPos(s, axis), target))
  const entry = anims.get(s) ?? {}; anims.set(s, entry)
  const cur = entry[axis]
  if (instant || Math.abs(t - pos(s, axis)) < 1) { if (cur) cancelAnimationFrame(cur.raf); entry[axis] = undefined; set(s, axis, t); return }
  if (cur) { cur.target = t; return }
  const a: Anim = { target: t, raf: 0, last: performance.now() }
  entry[axis] = a
  const tick = (now: number) => {
    const dt = Math.min(64, now - a.last); a.last = now
    const p = pos(s, axis), diff = a.target - p
    if (Math.abs(diff) < 0.6) { set(s, axis, a.target); entry[axis] = undefined; return }
    set(s, axis, p + diff * (1 - Math.exp(-dt / TAU)))
    a.raf = requestAnimationFrame(tick)
  }
  a.raf = requestAnimationFrame(tick)
}

// Which ancestors can scroll is worked out once per element and remembered: asking the browser for styles on every step of the cursor, for
// every ancestor, was most of the work of moving around. (Whether one has anything to scroll right now is still checked each time.)
type Chain = { x: Element[]; y: Element[] }
const chains = new WeakMap<Element, Chain>()
const NONE: Chain = { x: [], y: [] }
function chainOf(n: Element | null): Chain {
  if (!n || n === document.body || n === document.documentElement) return NONE
  const known = chains.get(n)
  if (known) return known
  const up = chainOf(n.parentElement)
  const st = getComputedStyle(n)
  const can = (o: string) => o === 'auto' || o === 'scroll'
  const mine: Chain = { x: can(st.overflowX) ? [n, ...up.x] : up.x, y: can(st.overflowY) ? [n, ...up.y] : up.y }
  if (n.isConnected) chains.set(n, mine)
  return mine
}
function scroller(el: HTMLElement, axis: 'x' | 'y'): Element | Window {
  for (const n of chainOf(el.parentElement)[axis]) if (axis === 'y' ? n.scrollHeight > n.clientHeight + 1 : n.scrollWidth > n.clientWidth + 1) return n
  return window
}

/**
 * The cursor landed on a card in a row: centre the card along the row and bring the row into place. One measurement of the row and nothing
 * else, so it costs the same on every step. `inset`: something is pinned over the top of the page (the banner that follows the cursor), so the row sits just under it.
 */
export function revealRow(section: HTMLElement, track: HTMLElement, card: HTMLElement, inset = 0) {
  scrollTo(track, 'x', card.offsetLeft + card.offsetWidth / 2 - track.clientWidth / 2)
  const s = scroller(section, 'y')
  const r = section.getBoundingClientRect()
  const cur = pos(s, 'y')
  const box = isRoot(s) ? { top: 0, h: window.innerHeight } : { top: (s as Element).getBoundingClientRect().top, h: (s as Element).clientHeight }
  const top = r.top - box.top + cur
  if (inset) { scrollTo(s, 'y', top - inset); return }
  const max = maxPos(s, 'y')
  scrollTo(s, 'y', top + r.height <= box.h - 12 ? 0 : top - max >= 32 ? max : top + r.height / 2 - box.h / 2)
}

/** Scroll so `el` sits `gap` from the top of whatever scrolls it. */
export function toTopEdge(el: HTMLElement, gap = 72) {
  const s = scroller(el, 'y')
  const box = isRoot(s) ? 0 : (s as Element).getBoundingClientRect().top
  scrollTo(s, 'y', pos(s, 'y') + el.getBoundingClientRect().top - box - gap)
}

export interface RevealOpts { block?: 'center' | 'nearest' | 'none'; inline?: 'center' | 'nearest' | 'none'; margin?: number }

/** Bring `el` into view inside whatever scrolls around it, gliding smoothly. */
export function reveal(el: HTMLElement, { block = 'center', inline = 'none', margin = 24 }: RevealOpts = {}) {
  const r = el.getBoundingClientRect()
  for (const axis of ['y', 'x'] as const) {
    const mode = axis === 'y' ? block : inline
    if (mode === 'none') continue
    const s = scroller(el, axis)
    const box = isRoot(s) ? { start: 0, end: axis === 'y' ? window.innerHeight : window.innerWidth } : (() => { const b = (s as Element).getBoundingClientRect(); return axis === 'y' ? { start: b.top, end: b.bottom } : { start: b.left, end: b.right } })()
    const a0 = axis === 'y' ? r.top : r.left, a1 = axis === 'y' ? r.bottom : r.right
    const cur = pos(s, axis)
    if (mode === 'center') scrollTo(s, axis, cur + ((a0 + a1) / 2 - (box.start + box.end) / 2))
    else if (a0 < box.start + margin) scrollTo(s, axis, cur - (box.start + margin - a0))
    else if (a1 > box.end - margin) scrollTo(s, axis, cur + (a1 - (box.end - margin)))
  }
}

/** If `el` sits inside a scrolling panel (Settings, a popup, the side menu's library list), keep it visible there. Does nothing for the page itself. */
export function revealInPanel(el: HTMLElement) {
  if (scroller(el, 'y') !== window) reveal(el, { block: 'nearest', inline: 'none', margin: 56 })
}

/** Scroll the panel or page that contains `el` back to its top (used when focus returns to the top of a long screen). */
export function scrollToTopOf(el: HTMLElement) { scrollTo(scroller(el, 'y'), 'y', 0) }

/**
 * When the cursor lands on something near the top (or bottom) of a page or panel, scroll all the way to that end, so the title or other
 * content above (or below) it is visible too, rather than stopping at the item itself. "Near" = it would still be fully on screen there.
 */
let heldUntil = 0
/** Briefly stops focus changes from scrolling the page (used when something swaps its own buttons, like the banner changing slide). */
export const holdScroll = (ms: number) => { heldUntil = performance.now() + ms }

export function edgeSnap(el: HTMLElement) {
  if (performance.now() < heldUntil) return
  const s = scroller(el, 'y')
  if (isRoot(s) && el.closest('nav, [data-layer]')) return   // fixed things (side menu, popups) don't move with the page
  const max = maxPos(s, 'y'), cur = pos(s, 'y')
  if (max <= 1) return
  const r = el.getBoundingClientRect()
  const box = isRoot(s) ? { top: 0, h: window.innerHeight } : (() => { const b = (s as Element).getBoundingClientRect(); return { top: b.top, h: b.height } })()
  // Measured from the item's centre and its layout height: a focused card is scaled up for a moment, which would otherwise make the
  // answer flip for neighbours in the same row.
  const half = (el.offsetHeight || r.height) / 2, mid = (r.top + r.bottom) / 2 - box.top + cur
  const absTop = mid - half, absBot = mid + half, M = 32
  // Decide by position alone, and always say so (even when already there): the item's own reveal may have just started scrolling somewhere
  // else, and without this the page would swing between the two as you move along a row.
  if (absBot <= box.h - M) scrollTo(s, 'y', 0)
  else if (absTop - max >= M) scrollTo(s, 'y', max)
}

// Taking over with the wheel, trackpad or a touch/click ends any glide still running, so it can't pull the view back to where the keyboard was.
if (typeof window !== 'undefined') {
  const stop = () => { for (const e of anims.values()) { for (const a of [e.x, e.y]) if (a) cancelAnimationFrame(a.raf); e.x = e.y = undefined } }
  for (const ev of ['wheel', 'touchstart', 'pointerdown']) window.addEventListener(ev, stop, { capture: true, passive: true })
}
