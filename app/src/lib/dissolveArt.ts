import { useEffect, useRef, type RefObject } from 'react'
import { LOW_POWER } from './perf'


/** A gradient that eases in and out (a straight two-stop one shows a visible edge where it starts and ends). `a` to `b` is how solid it gets. */
function eased(g: CanvasGradient, from: number, to: number, a: number, b: number) {
  for (let i = 0; i <= 14; i++) { const t = i / 14, k = t * t * t * (t * (t * 6 - 15) + 10); g.addColorStop(from + (to - from) * t, `rgba(0,0,0,${a + (b - a) * k})`) }
  return g
}
const sheet = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return [c, c.getContext('2d')!] as const }
/** Fills a box with the picture (like object-fit: cover), keeping a little more of the top than the bottom. */
function cover(x: CanvasRenderingContext2D, img: HTMLImageElement, dx: number, dy: number, w: number, h: number) {
  const iw = img.naturalWidth || 1280, ih = img.naturalHeight || 720, s = Math.max(w / iw, h / ih), sw = w / s, sh = h / s
  x.drawImage(img, (iw - sw) / 2, (ih - sh) * 0.25, sw, sh, dx, dy, w, h)
}

/** Where the picture goes: whole (16:9, nothing cropped), in the top right corner, two thirds of the screen high. */
const place = () => { const W = window.innerWidth, w = Math.min(window.innerHeight * 0.66 * 16 / 9, W * 0.74); return { W, w: Math.round(w), h: Math.round(w * 9 / 16) } }

/**
 * Paints the picture once, already blended into the page: clear over nearly all of it, with a short soft edge on the left (over a faint wash of
 * its own colours) and at the very bottom, where the posters are in front of it anyway. One flat image, so nothing to work out while scrolling.
 */
function paint(img: HTMLImageElement) {
  const { W: cssW, w, h } = place()
  // One canvas pixel per screen pixel. (On Android the page is laid out 1440 wide and then stretched to the screen, so the screen's width is what counts.)
  const dpr = window.devicePixelRatio || 1
  const scale = Math.max(1, Math.min(dpr, (window.screen.width * dpr) / cssW, LOW_POWER ? 1.5 : 2))
  const W = Math.round(cssW * scale), H = Math.round(h * scale), aw = Math.round(w * scale), left = W - aw
  const [c, x] = sheet(W, H)
  c.className = 'absolute left-0 top-0 w-full'
  c.style.height = `${h}px`
  // A faint wash of the picture's left-edge colours behind the words: a few dots, blown up.
  const [a, ax] = sheet(16, 5)
  ax.imageSmoothingQuality = 'high'; ax.drawImage(img, 0, 0, (img.naturalWidth || 1280) * 0.12, img.naturalHeight || 720, 0, 0, 16, 5)
  const [m, mx] = sheet(96, 30)
  mx.imageSmoothingQuality = 'high'; mx.drawImage(a, 0, 0, 96, 30)
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'
  x.drawImage(m, 0, 0, W, H)
  x.globalCompositeOperation = 'destination-in'
  x.fillStyle = eased(x.createLinearGradient(0, 0, left + aw * 0.2, 0), 0, 1, 0.04, 0.3); x.fillRect(0, 0, W, H)
  const [p, px] = sheet(aw, H)
  px.imageSmoothingQuality = 'high'
  cover(px, img, 0, 0, aw, H)
  px.globalCompositeOperation = 'destination-in'
  px.fillStyle = eased(px.createLinearGradient(0, 0, aw, 0), 0, 0.34, 0, 1); px.fillRect(0, 0, aw, H)
  x.globalCompositeOperation = 'source-over'
  x.drawImage(p, left, 0)
  x.globalCompositeOperation = 'destination-in'
  x.fillStyle = eased(x.createLinearGradient(0, 0, 0, H), 0.58, 1, 1, 0); x.fillRect(0, 0, W, H)
  return c
}

/**
 * The picture, drawn into every box in `boxes` (the banner, and the layer behind the rows that it runs on into, so the two line up exactly).
 * A new one crossfades in once it has been fetched (after `wait` ms, so racing past titles fetches nothing).
 */
export function useDissolveArt(boxes: RefObject<HTMLDivElement | null>[], src: string | undefined, wait: number, active: boolean) {
  const shown = useRef<{ src: string; img: HTMLImageElement } | undefined>(undefined)
  const all = useRef(boxes); all.current = boxes
  useEffect(() => {
    if (!src || !active || shown.current?.src === src) return
    let img: HTMLImageElement | undefined
    const t = setTimeout(() => {
      img = new Image(); img.decoding = 'async'
      img.onload = () => { if (img) { put(all.current, img, true); shown.current = { src, img } } }
      img.src = src
    }, wait)
    return () => { clearTimeout(t); if (img) img.onload = null }
  }, [src, wait, active])
  useEffect(() => {
    let t = 0
    const h = () => { clearTimeout(t); t = window.setTimeout(() => { if (shown.current) put(all.current, shown.current.img, false) }, 150) }
    window.addEventListener('resize', h)
    return () => { clearTimeout(t); window.removeEventListener('resize', h) }
  }, [])
}
function put(boxes: RefObject<HTMLDivElement | null>[], img: HTMLImageElement, fade: boolean) {
  const first = paint(img)
  boxes.forEach((b, n) => {
    const el = b.current
    if (!el) return
    let c = first
    if (n) { const [copy, x] = sheet(first.width, first.height); x.drawImage(first, 0, 0); copy.className = first.className; copy.style.height = first.style.height; c = copy }
    const old = [...el.children] as HTMLElement[]
    if (!fade) { el.replaceChildren(c); return }
    c.style.opacity = '0'; c.style.transition = 'opacity .35s ease-out'
    el.appendChild(c); void c.offsetWidth
    c.style.opacity = '1'
    for (const o of old) { o.style.opacity = '0'; setTimeout(() => o.remove(), 400) }
  })
}
