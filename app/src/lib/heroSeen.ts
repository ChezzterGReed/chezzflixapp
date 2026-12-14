// What the Home banner has shown lately, on this device, so it moves on to something else instead of featuring the same titles launch after launch.
const KEY = 'chezzflix_hero_seen'
const KEEP = 60
const read = (): string[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }

export function rememberShown(keys: string[]) {
  try { localStorage.setItem(KEY, JSON.stringify([...read().filter((k) => !keys.includes(k)), ...keys].slice(-KEEP))) } catch { /* private mode */ }
}

/** A new random order each time, with what the banner showed recently moved to the back (longest ago first). */
export function freshFirst<T>(list: T[], keyOf: (x: T) => string): T[] {
  const seen = read(), a = [...list]
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a.sort((x, y) => seen.indexOf(keyOf(x)) - seen.indexOf(keyOf(y)))
}

/** Watched (or started) in the last six weeks: the banner leaves it alone for a while. */
export const watchedLately = (m: { lastViewedAt?: number }) => !!m.lastViewedAt && Date.now() / 1000 - m.lastViewedAt < 45 * 86400
