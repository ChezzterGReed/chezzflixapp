import { useEffect, useRef, useState, type ReactNode } from 'react'

const WAIT = 4000   // a logo that takes longer than this gives way to the plain name
const kept: HTMLImageElement[] = []
/** Fetch pictures that are about to be needed, and hold on to the last few so they are still there when they are. */
export function warmImages(...urls: (string | undefined | false)[]) {
  for (const u of urls) {
    if (!u || kept.some((k) => k.src === u)) continue
    const i = new Image(); i.src = u; kept.push(i)
    if (kept.length > 8) kept.shift()
  }
}

/**
 * The name and details of the title on show. The last title's stay up until the next one's logo is ready to draw, then one fades into the other.
 * `children` draws them, given the logo to use (nothing: write the name out, because there is no logo or it couldn't be had).
 */
export function TitleSwap({ id, logo, enter, children }: { id: string; logo?: string; /** How a new one arrives. */ enter: string; children: (logo?: string) => ReactNode }) {
  const key = `${id}|${logo ?? ''}`
  const [ready, setReady] = useState<{ key: string; logo?: string }>()
  const [old, setOld] = useState<{ key: string; node: ReactNode }>()
  const last = useRef<{ key: string; node: ReactNode } | undefined>(undefined)
  if (ready?.key === key) last.current = { key, node: children(ready.logo) }   // (otherwise what was there stays exactly as it was)
  useEffect(() => {
    let over = false
    const show = (l?: string) => {
      if (over) return
      over = true
      if (last.current && last.current.key !== key) setOld(last.current)
      setReady({ key, logo: l })
    }
    if (!logo) { show(); return }
    const i = new Image(); i.src = logo
    i.decode().then(() => show(logo), () => show())
    const t = setTimeout(show, WAIT)
    return () => { over = true; clearTimeout(t) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!old) return; const t = setTimeout(() => setOld(undefined), 350); return () => clearTimeout(t) }, [old])
  const now = last.current
  return (
    <div className="relative">
      {old && old.key !== now?.key && <div key={old.key} aria-hidden className="title-out pointer-events-none absolute inset-x-0 bottom-0">{old.node}</div>}
      {now && <div key={now.key} className={enter}>{now.node}</div>}
    </div>
  )
}

/** A title's logo in a space kept for it, fading in when it is ready. The written name takes its place if it can't be had. */
export function FadeLogo({ src, alt, className, children }: { src: string; alt: string; className: string; children: ReactNode }) {
  const [state, setState] = useState<'wait' | 'ready' | 'none'>('wait')
  useEffect(() => {
    let live = true
    const i = new Image(); i.src = src
    i.decode().then(() => live && setState('ready'), () => live && setState('none'))
    return () => { live = false }
  }, [src])
  if (state === 'none') return <>{children}</>
  return <img src={src} alt={alt} decoding="sync" className={className} style={{ opacity: state === 'ready' ? 1 : 0, transition: 'opacity .45s ease' }} />
}
