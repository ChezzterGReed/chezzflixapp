import { useEffect, useRef, useState } from 'react'

/** Button text that never wraps. When the words change, the old ones fade out while the button eases to the new width, then the new ones fade in. */
export function MorphLabel({ text }: { text: string }) {
  const [shown, setShown] = useState(text)
  const [vis, setVis] = useState(true)
  const [w, setW] = useState<number>()
  const probe = useRef<HTMLSpanElement>(null)
  // The width the new words need, measured off-screen (and again if the font finishes loading).
  useEffect(() => {
    const el = probe.current
    if (!el) return
    const read = () => setW(el.offsetWidth)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read); ro.observe(el)
    return () => ro.disconnect()
  }, [text])
  useEffect(() => {
    if (text === shown) return
    setVis(false)
    const t = setTimeout(() => { setShown(text); setVis(true) }, 170)
    return () => clearTimeout(t)
  }, [text, shown])
  return (
    <span className="relative inline-block overflow-hidden whitespace-nowrap py-1 -my-1 transition-[width] duration-300 ease-out" style={{ width: w }}>
      <span className={`inline-block whitespace-nowrap transition-opacity duration-200 ${vis ? 'opacity-100' : 'opacity-0'}`}>{shown}</span>
      <span ref={probe} aria-hidden className="invisible absolute left-0 top-0 whitespace-nowrap">{text}</span>
    </span>
  )
}
