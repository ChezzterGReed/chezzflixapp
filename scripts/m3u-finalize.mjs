#!/usr/bin/env node
// Trims a playlist to a list of channels you want, and finds what's-on guide ids for them by channel NAME across several public guides.
//   node scripts/m3u-finalize.mjs <in.m3u> <keep.txt> <out.m3u> [--guides <cache dir>] [--report <file>]
// keep.txt: "== Group (n) ==" lines, then one channel name per line (quality tags like "(720p)" are ignored when matching; the channel must be in that group).
// Each kept channel gets an extra epg-id="..." attribute when a guide has its name (the channel's own tvg-id stays, so favorites keep working).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const args = process.argv.slice(2)
const opt = (n, d) => { const i = args.indexOf(`--${n}`); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v }
const cache = opt('guides', '/tmp/chezz-guides'), reportFile = opt('report', '')
const [inFile, keepFile, outFile] = args
if (!outFile) { console.error('usage: m3u-finalize.mjs <in.m3u> <keep.txt> <out.m3u> [--guides dir] [--report file]'); process.exit(1) }
mkdirSync(cache, { recursive: true })

// ---- guides (names -> ids, and which ids really have programmes) ----
const GUIDES = [
  ['kanya', 'https://epg.kanya.io/us/guide.xml.gz'],
  ['samsung', 'https://i.mjh.nz/SamsungTVPlus/us.xml.gz'],
  ['roku', 'https://i.mjh.nz/Roku/all.xml.gz'],
  ['pluto', 'https://i.mjh.nz/PlutoTV/us.xml.gz'],
]
const norm = (s) => s.toLowerCase().replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/&amp;/g, 'and').replace(/&/g, 'and').replace(/\b(the|channel|tv|network|hd|fhd|sd|us|usa|united states|24\/7)\b/g, ' ').replace(/[^a-z0-9]+/g, '')
const guides = {}
for (const [k, url] of GUIDES) {
  const f = join(cache, `${k}.xml.gz`)
  if (!existsSync(f) || process.argv.includes('--refresh')) execFileSync('curl', ['-fsSL', '-m', '180', '-o', f, url])
  const x = gunzipSync(readFileSync(f)).toString('utf8')
  const names = new Map(), withProg = new Set([...x.matchAll(/<programme [^>]*channel="([^"]+)"/g)].map((p) => p[1]))
  for (const c of x.matchAll(/<channel id="([^"]+)">([\s\S]*?)<\/channel>/g)) for (const d of c[2].matchAll(/<display-name[^>]*>([^<]*)</g)) { const n = norm(d[1].replace(/&amp;/g, '&')); if (n && !names.has(n)) names.set(n, c[1]) }
  guides[k] = { names, withProg, ids: new Set([...x.matchAll(/<channel id="([^"]+)"/g)].map((c) => c[1])) }
  console.log(`${k}: ${guides[k].ids.size} channels, ${withProg.size} with programmes`)
}

// ---- keep list ----
const keep = new Map(); let grp = ''
for (const l of readFileSync(keepFile, 'utf8').split('\n')) {
  const g = /^==\s*(.+?)\s*\(\d+\)\s*==$/.exec(l.trim()); if (g) { grp = g[1]; keep.set(grp, new Map()); continue }
  if (l.trim() && grp) keep.get(grp).set(l.trim().toLowerCase(), false)
}

// ---- playlist ----
const lines = readFileSync(inFile, 'utf8').split('\n')
const head = lines.find((l) => l.startsWith('#EXTM3U')) ?? '#EXTM3U'
const guideUrls = GUIDES.map(([, u]) => u).join(',')
const out = [`#EXTM3U x-tvg-url="${guideUrls}"`]
let kept = 0, matched = 0
const stripTags = (n) => n.replace(/\s*\[[^\]]*\]/g, '').replace(/\s*\(\d{3,4}p\)\s*$/i, '').trim()
const seen = new Map()
for (let i = 0; i < lines.length; i++) {
  if (!lines[i].startsWith('#EXTINF')) continue
  const url = lines.slice(i + 1).find((l) => l.trim() && !l.startsWith('#'))
  const raw = lines[i].slice(lines[i].lastIndexOf(',') + 1).trim()
  const group = /group-title="([^"]*)"/.exec(lines[i])?.[1] ?? ''
  const want = keep.get(group); if (!want) continue
  const base = stripTags(raw).toLowerCase()
  if (!want.has(base)) continue
  want.set(base, true)
  let line = lines[i], block = [line]
  // extras between EXTINF and the url (#EXTVLCOPT ...)
  for (let j = i + 1; j < lines.length && lines[j] !== url; j++) block.push(lines[j])
  const tvg = /tvg-id="([^"]*)"/.exec(line)?.[1] ?? ''
  const pluto = /jmp2\.uk\/plu-/.test(url)
  let epg = ''
  if (!pluto && !(tvg && guides.kanya.withProg.has(tvg))) {
    for (const k of ['samsung', 'roku', 'pluto']) { const id = guides[k].names.get(norm(raw)); if (id && guides[k].withProg.has(id)) { epg = id; break } }
  }
  if (epg) { matched++; block[0] = line.replace(/^#EXTINF:(-?\d+)/, `#EXTINF:$1 epg-id="${epg.replace(/"/g, '')}"`) }
  out.push(...block, url); kept++
}
writeFileSync(outFile, out.join('\n') + '\n')
const missing = []
for (const [g, m] of keep) for (const [n, hit] of m) if (!hit) missing.push(`${g}: ${n}`)
const covered = (() => { let c = 0; for (let i = 1; i < out.length; i++) if (out[i].startsWith('#EXTINF')) { const l = out[i], url = out.slice(i + 1).find((x) => !x.startsWith('#')); const tvg = /tvg-id="([^"]*)"/.exec(l)?.[1] ?? ''; if (/epg-id=/.test(l) || /jmp2\.uk\/plu-/.test(url) || guides.kanya.withProg.has(tvg)) c++ } return c })()
const rep = [`kept ${kept} channels; ${matched} got a name-matched guide id; ${covered} should show what's on`, `not found in the playlist (${missing.length}):`, ...missing].join('\n')
console.log(rep.split('\n').slice(0, 3).join('\n'), missing.length ? `\n(${missing.length} names from the list weren't found)` : '')
if (reportFile) writeFileSync(reportFile, rep + '\n')
