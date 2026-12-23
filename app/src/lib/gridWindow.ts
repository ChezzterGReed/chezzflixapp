import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/**
 * Long grids of cards: only the rows on and near the screen are drawn; the rest is empty space of the right height. Put `ref` and `style` on the
 * grid, mark each card's wrapper with `data-grid-cell`, draw items `from` to `to`, and call `onCursor(index)` when a card gets the cursor.
 */
export function useGridWindow(count: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [geo, setGeo] = useState({ cols: 6, pitch: 340 })
  const [win, setWin] = useState({ first: 0, last: 5 })
  const row = useRef(-1)
  const total = Math.ceil(count / geo.cols)
  const place = useCallback(() => {
    const g = ref.current
    if (!g) return
    const top = g.getBoundingClientRect().top, h = window.innerHeight, buf = h * 0.9
    let first = Math.floor((-buf - top) / geo.pitch), last = Math.ceil((h + buf - top) / geo.pitch)
    const f = row.current   // the cursor's neighbours are always there, even if the scrolling hasn't caught up with it yet
    if (f >= 0) { if (f > first && f < last) { first = Math.min(first, f - 3); last = Math.max(last, f + 3) } else { first = f - 6; last = f + 6 } }
    first = Math.max(0, first); last = Math.max(first + 1, last)
    setWin((w) => (w.first === first && w.last === last ? w : { first, last }))
  }, [geo.pitch])
  useEffect(() => {
    let raf = 0
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place) }
    window.addEventListener('scroll', on, { passive: true }); window.addEventListener('resize', on)
    place()
    return () => { cancelAnimationFrame(raf); window.removeEventListener('scroll', on); window.removeEventListener('resize', on) }
  }, [place, count])
  const measure = useCallback(() => {
    const g = ref.current, cell = g?.querySelector<HTMLElement>('[data-grid-cell]')
    if (!g || !cell) return
    const cs = getComputedStyle(g)
    const cols = Math.max(1, cs.gridTemplateColumns.split(' ').filter(Boolean).length), pitch = Math.round(cell.offsetHeight + (parseFloat(cs.rowGap) || 0))
    setGeo((o) => (o.cols === cols && Math.abs(o.pitch - pitch) < 2 ? o : { cols, pitch }))
  }, [])
  useLayoutEffect(() => { measure() }, [measure, count, win.first, win.last])
  useEffect(() => { const g = ref.current; if (!g) return; const ro = new ResizeObserver(measure); ro.observe(g); return () => ro.disconnect() }, [measure])
  const onCursor = (index: number) => { row.current = Math.floor(index / geo.cols); place() }
  /** The list was reordered or filtered: start from the top again. */
  const reset = useCallback(() => { row.current = -1; place() }, [place])
  const style = { paddingTop: Math.min(win.first, total) * geo.pitch, paddingBottom: Math.max(0, total - 1 - win.last) * geo.pitch }
  return { ref, style, from: win.first * geo.cols, to: (win.last + 1) * geo.cols, onCursor, reset }
}
