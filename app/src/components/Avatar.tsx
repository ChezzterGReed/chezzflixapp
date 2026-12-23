import { useEffect, useLayoutEffect, useRef } from 'react'
import { useAvatar, warmAvatar } from '../lib/avatars'
import { artUrl } from '../lib/mock'

const COLORS = ['#ff4b3e', '#ffa21f', '#2ed1b4', '#43a8ff', '#7a7bff', '#b06bff', '#ff5c99']

/** Plex profile picture, falling back to a coloured initial if there isn't one (or it fails to load). */
export function Avatar({ name, thumb, size = 36, className = '' }: { name: string; thumb?: string; size?: number; className?: string }) {
  const c = COLORS[[...name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORS.length]
  const src = thumb ? (thumb.startsWith('demo:') ? artUrl(thumb, 200, 200) : thumb) : ''
  const img = useAvatar(src)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => { warmAvatar(src) }, [src])
  useLayoutEffect(() => {
    const el = canvas.current, x = el?.getContext('2d')
    if (!el || !x || !img) return
    const px = Math.round(size * Math.max(2, window.devicePixelRatio || 1))
    el.width = px; el.height = px
    const w = img.naturalWidth || 200, h = img.naturalHeight || 200, s = Math.min(w, h)
    x.imageSmoothingQuality = 'high'
    x.drawImage(img, (w - s) / 2, (h - s) / 2, s, s, 0, 0, px, px)
  }, [img, size])
  return (
    <div className={`relative shrink-0 overflow-hidden rounded-full ${className}`} style={{ width: size, height: size, background: c }}>
      {img ? <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />
        : <span className="absolute inset-0 grid place-items-center font-bold text-black" style={{ fontSize: size * 0.42 }}>{name.trim()[0]?.toUpperCase() ?? '?'}</span>}
    </div>
  )
}
