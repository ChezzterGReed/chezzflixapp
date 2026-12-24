import { useEffect, useState } from 'react'

/**
 * Which big pictures to draw, oldest first: the one showing and, during a change, the new one fading in over it. A picture only joins once it has
 * been fetched and decoded, so the one before stays up until then and every change is a smooth fade. (One that can't be fetched still takes its
 * turn, as a plain background, so the last title's picture never lingers behind another title.)
 */
export function useArtStack(src: string | undefined): string[] {
  const [stack, setStack] = useState<string[]>([])
  useEffect(() => {
    if (src === undefined) return
    let live = true, t = 0
    const show = () => {
      if (!live) return
      setStack((s) => (s[s.length - 1] === src ? s : [...s.filter((x) => x !== src).slice(-1), src]))
      t = window.setTimeout(() => setStack((s) => (s.length > 1 ? s.slice(-1) : s)), 900)   // covered by now
    }
    if (!src) show()
    else { const i = new Image(); i.src = src; i.decode().then(show, show) }
    return () => { live = false; clearTimeout(t) }
  }, [src])
  return stack
}
