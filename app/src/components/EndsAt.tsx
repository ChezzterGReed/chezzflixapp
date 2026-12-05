import { useEffect, useState } from 'react'

/** When what's playing will finish by the clock. Moves along while paused, and jumps when you skip. */
export function EndsAt({ left }: { /** Real seconds of playing left. */ left: number }) {
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(t) }, [])
  return <span className="font-semibold text-white">Ends {new Date(Date.now() + left * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
}
