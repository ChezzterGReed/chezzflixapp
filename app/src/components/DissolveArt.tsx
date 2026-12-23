import { useEffect, useRef } from 'react'
import { LOW_POWER } from '../lib/perf'

const ART = 0.7   // the picture takes this much of the width, on the right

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

/**
 * Paints the picture once, already melted into the page: its own edge colours, heavily blurred, run on to the left behind the words, the
 * picture fades into them, and all of it fades out at the bottom. One flat image, so there is no seam to see and nothing to work out while scrolling.
 */
function paint(c: HTMLCanvasElement, img: HTMLImageElement, cssW: number, cssH: number) {
  const scale = LOW_POWER ? 0.75 : Math.min(window.devicePixelRatio || 1, 1.5)
  const W = Math.round(cssW * scale), H = Math.round(cssH * scale), left = Math.round(W * (1 - ART))
  c.width = W; c.height = H
  const x = c.getContext('2d')!
  // The colours: the picture shrunk to a few dots, its left edge stretched across the rest, then blown up again.
  const [a, ax] = sheet(80, 20)
  cover(ax, img, 24, 0, 56, 20)
  ax.drawImage(a, 24, 0, 6, 20, 0, 0, 24, 20)
  const [b, bx] = sheet(16, 5)
  bx.imageSmoothingQuality = 'high'; bx.drawImage(a, 0, 0, 16, 5)
  const [m, mx] = sheet(96, 30)
  mx.imageSmoothingQuality = 'high'; mx.drawImage(b, 0, 0, 96, 30)
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'
  x.drawImage(m, 0, 0, W, H)
  x.globalCompositeOperation = 'destination-in'
  x.fillStyle = eased(x.createLinearGradient(0, 0, W * 0.75, 0), 0, 1, 0.16, 0.46); x.fillRect(0, 0, W, H)
  // The picture itself, fading in from its left edge.
  const [p, px] = sheet(W - left, H)
  px.imageSmoothingQuality = 'high'
  cover(px, img, 0, 0, W - left, H)
  px.globalCompositeOperation = 'destination-in'
  px.fillStyle = eased(px.createLinearGradient(0, 0, W - left, 0), 0.06, 0.78, 0, 1); px.fillRect(0, 0, W - left, H)
  x.globalCompositeOperation = 'source-over'
  x.drawImage(p, left, 0)
  // Everything fades out well before the bottom edge.
  x.globalCompositeOperation = 'destination-in'
  x.fillStyle = eased(x.createLinearGradient(0, 0, 0, H), 0.28, 0.97, 1, 0); x.fillRect(0, 0, W, H)
}

/** A wide picture on the right that melts into the page. A new one crossfades in once it has been fetched (after `wait` ms, so racing past titles fetches nothing). */
export function DissolveArt({ src, wait = 0, active = true }: { src?: string; wait?: number; active?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const shown = useRef<{ src: string; img: HTMLImageElement } | undefined>(undefined)
  useEffect(() => {
    if (!src || !active || shown.current?.src === src) return
    let img: HTMLImageElement | undefined
    const t = setTimeout(() => {
      img = new Image(); img.decoding = 'async'
      img.onload = () => {
        const el = box.current
        if (!el || !img || !el.clientWidth) return
        const c = document.createElement('canvas')
        c.className = 'absolute inset-0 size-full'
        c.style.cssText = 'opacity:0;transition:opacity .35s ease-out'
        paint(c, img, el.clientWidth, el.clientHeight)
        const old = [...el.children] as HTMLElement[]
        el.appendChild(c); void c.offsetWidth
        c.style.opacity = '1'
        for (const o of old) { o.style.opacity = '0'; setTimeout(() => o.remove(), 400) }
        shown.current = { src, img }
      }
      img.src = src
    }, wait)
    return () => { clearTimeout(t); if (img) img.onload = null }
  }, [src, wait, active])
  useEffect(() => {
    let t = 0
    const h = () => { clearTimeout(t); t = window.setTimeout(() => { const el = box.current, c = el?.lastElementChild; if (el && shown.current && c instanceof HTMLCanvasElement) paint(c, shown.current.img, el.clientWidth, el.clientHeight) }, 150) }
    window.addEventListener('resize', h)
    return () => { clearTimeout(t); window.removeEventListener('resize', h) }
  }, [])
  return <div ref={box} aria-hidden className="absolute inset-0" />
}
