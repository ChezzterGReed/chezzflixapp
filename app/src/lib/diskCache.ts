// Keeps the slow, rarely-changing reads (the whole-library lists the banner and recommendations are built from) on the device, so the next
// launch has them at once. The first time each is asked for in a launch the saved copy is handed over, and a new one is read a little later,
// once the app has settled; after that everything behaves as before.
const DB = 'chezzflix_cache', STORE = 'kv'
const MAX_AGE = 7 * 86400_000
const REFRESH_AFTER = 30_000   // (reading and unpacking a big library is work: not while someone is just starting to move around)

let db: Promise<IDBDatabase | undefined> | undefined
const open = () => (db ??= new Promise<IDBDatabase | undefined>((resolve) => {
  try {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE) }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => resolve(undefined)
  } catch { resolve(undefined) }
}))
const request = <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> => open().then((d) => d && new Promise<T | undefined>((resolve) => {
  try { const r = f(d.transaction(STORE, mode).objectStore(STORE)); r.onsuccess = () => resolve(r.result as T); r.onerror = () => resolve(undefined) } catch { resolve(undefined) }
}))
const write = (key: string, data: unknown) => { void request('readwrite', (s) => s.put({ at: Date.now(), data }, key)) }

/** One thing kept on the device as it is (no expiry; gone when signing out). */
export const saveKept = (key: string, data: unknown) => request('readwrite', (s) => s.put(data, key))
export const readKept = <T,>(key: string) => request<T>('readonly', (s) => s.get(key))

const used = new Set<string>()
export async function remembered<T>(key: string, load: () => Promise<T>, onFresh?: (data: T) => void): Promise<T> {
  if (!used.has(key)) {
    used.add(key)
    const saved = await request<{ at: number; data: T }>('readonly', (s) => s.get(key))
    if (saved && Date.now() - saved.at < MAX_AGE) {
      setTimeout(() => { load().then((d) => { write(key, d); onFresh?.(d) }).catch(() => {}) }, REFRESH_AFTER)
      return saved.data
    }
  }
  const data = await load()
  write(key, data)
  return data
}
/** Signing out: nothing of this account stays behind. */
export const clearRemembered = () => { used.clear(); void request('readwrite', (s) => s.clear()) }
