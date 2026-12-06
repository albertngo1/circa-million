#!/usr/bin/env node
// Scrape the Circa Sports Million PDFs into static JSON for the page.
//
//   node scripts/build-data.mjs --out _site/data [--cache .cache]
//
// Circa posts every contest document to its WordPress uploads, and the media
// REST API lists them all, so discovery needs no page scraping:
//   Week-N-Selections.pdf              every entry's 5 picks + contest line
//   Full-Season-...-After-Week-N.pdf   official cumulative standings
// The point-spreads PDF is an image, but each pick in the selections PDF
// already carries its line, so it isn't needed.
//
// Needs `pdftotext` (poppler). PDFs never change once posted (a re-upload gets
// a new URL), so extracted text is cached in --cache and reused across runs.

import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'

const execFileP = promisify(execFile)

const SEASON = process.env.CIRCA_SEASON ?? 'VIII'     // Million VIII = 2026 NFL season
const NFL_YEAR = Number(process.env.NFL_YEAR ?? 2026)
const MEDIA_API = 'https://www.circasports.com/wp-json/wp/v2/media'
const UA = 'Mozilla/5.0 (circa-million static site builder)'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
)
const OUT = args.out ?? '_site/data'
const CACHE = args.cache ?? '.cache'

// ── Discovery ─────────────────────────────────────────────────────────────

const SELECTIONS_RE = new RegExp(`Million-${SEASON}-Week-(\\d+)-Selections\\.pdf$`, 'i')
// Full-season standings have taken three file names this season; last-place
// ("booby prize") and quarter-only files are different contests.
const STANDINGS_RE = new RegExp(`Million-${SEASON}-(?:Full-Season.*Standings.*Week-(\\d+)|Week-(\\d+)-Standings-Update)\\.pdf$`, 'i')
const STANDINGS_SKIP_RE = /Last-Place|Booby/i

async function discover() {
  const media = []
  for (let page = 1; ; page++) {
    const url = `${MEDIA_API}?search=Million-${SEASON}&per_page=100&page=${page}&orderby=date&order=asc&_fields=date,source_url`
    const res = await fetch(url, { headers: { 'User-Agent': UA } })
    if (!res.ok) throw new Error(`circa media api ${res.status}`)
    media.push(...(await res.json()))
    if (page >= Number(res.headers.get('x-wp-totalpages') ?? 1)) break
  }
  const selections = {}, standings = {}
  for (const { source_url: u } of media) {   // ascending date: a re-upload wins
    const sel = u.match(SELECTIONS_RE)
    if (sel) { selections[Number(sel[1])] = u; continue }
    const st = u.match(STANDINGS_RE)
    if (st && !STANDINGS_SKIP_RE.test(u)) standings[Number(st[1] ?? st[2])] = u
  }
  return { selections, standings }
}

// ── PDF -> text ───────────────────────────────────────────────────────────

async function pdfText(url) {
  fs.mkdirSync(CACHE, { recursive: true })
  const base = path.basename(new URL(url).pathname, '.pdf')
  const txt = path.join(CACHE, `${base}.txt`)
  if (fs.existsSync(txt)) return fs.readFileSync(txt, 'utf8')
  const res = await fetch(url, { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`circa pdf ${res.status}: ${url}`)
  const pdf = path.join(CACHE, `${base}.pdf`)
  fs.writeFileSync(pdf, Buffer.from(await res.arrayBuffer()))
  try {
    await execFileP('pdftotext', ['-layout', pdf, txt])
  } finally {
    fs.rmSync(pdf, { force: true })
  }
  console.log(`  fetched ${base}`)
  return fs.readFileSync(txt, 'utf8')
}

// ── Parsers ───────────────────────────────────────────────────────────────

// "7. BEARS -3"   "4. CHARGERS +6"   "12. FALCONS +5½"   "2. RAMS PK"   "9. JETS +½"
const PICK_RE = /(?<!\S)(\d{1,2})\. ([A-Z0-9][A-Z0-9 .]*?) ([+-]\d*½?|PK|EVEN)(?=\s|$)/g

function parseLine(s) {
  if (s === 'PK' || s === 'EVEN') return 0
  const sign = s.startsWith('-') ? -1 : 1
  const body = s.replace(/^[+-]/, '')
  const whole = body.replace('½', '')
  return sign * ((whole ? Number(whole) : 0) + (body.endsWith('½') ? 0.5 : 0))
}

function parseSelections(text) {
  const entries = []
  for (const raw of text.split('\n')) {
    const m = [...raw.matchAll(PICK_RE)]
    if (m.length === 0) continue
    const name = raw.slice(0, m[0].index).trim()
    if (!/-\d+$/.test(name)) continue
    entries.push({ name, picks: m.map(x => ({ rot: Number(x[1]), team: x[2].trim(), line: parseLine(x[3]) })) })
  }
  return entries
}

// "1T    SWAN BFLO-3      60   40-16-4-0   42.00"  (+ an optional "$150,000.00" prize column)
const STANDING_RE = /^([\d,]+T?)\s+(.+?)\s+(\d+)\s+(\d+)-(\d+)-(\d+)-(\d+)\s+([\d.]+)(?:\s+\$[\d,.]+)?\s*$/

function parseStandings(text) {
  const rows = new Map()
  for (const raw of text.split('\n')) {
    const m = raw.trim().match(STANDING_RE)
    if (m) rows.set(m[2].trim(), { place: m[1], points: Number(m[8]) })
  }
  return rows
}

// ── Build ─────────────────────────────────────────────────────────────────

async function buildWeek(week, docs) {
  const selUrl = docs.selections[week]
  const beforeUrl = docs.standings[week - 1] ?? null
  const afterUrl = docs.standings[week] ?? null
  const sel = parseSelections(await pdfText(selUrl))
  const before = beforeUrl ? parseStandings(await pdfText(beforeUrl)) : null
  const after = afterUrl ? parseStandings(await pdfText(afterUrl)) : null

  if (sel.length === 0) throw new Error(`week ${week}: parsed 0 entries from ${selUrl}`)
  const short = sel.filter(e => e.picks.length !== 5)
  if (short.length) console.warn(`  week ${week}: ${short.length} entries without exactly 5 picks`)

  // contest card: rot -> [TEAM, line]; every pick of a team must carry the same line
  const teams = {}
  for (const e of sel) for (const p of e.picks) {
    const cur = teams[p.rot]
    if (!cur) teams[p.rot] = [p.team, p.line]
    else if (cur[0] !== p.team || cur[1] !== p.line) throw new Error(`week ${week}: rot ${p.rot} is ${cur} and ${p.team} ${p.line}`)
  }

  // missing from posted standings = no picks yet that season = 0 points
  const seasonBefore = name => (week === 1 ? 0 : before ? (before.get(name)?.points ?? 0) : null)
  const entries = sel.map(e => [
    e.name,
    e.picks.map(p => p.rot),
    seasonBefore(e.name),
    before?.get(e.name)?.place ?? null,
    after?.get(e.name)?.points ?? null,
  ])
  // Entries that skipped this week still hold season points: keep them (no
  // picks) so live season ranks count everyone.
  if (before) {
    const picked = new Set(sel.map(e => e.name))
    for (const [name, row] of before) {
      if (!picked.has(name)) entries.push([name, [], row.points, row.place, after?.get(name)?.points ?? null])
    }
  }

  return {
    season: SEASON,
    nflYear: NFL_YEAR,
    week,
    sources: { selections: selUrl, standingsBefore: beforeUrl, standingsAfter: afterUrl },
    teams,
    // [name, picked rotation numbers, season points before this week, place before, season points after (once posted)]
    entries,
  }
}

const docs = await discover()
const weeks = Object.keys(docs.selections).map(Number).sort((a, b) => a - b)
if (weeks.length === 0) throw new Error(`no ${SEASON} selections found`)
fs.mkdirSync(OUT, { recursive: true })
for (const week of weeks) {
  const data = await buildWeek(week, docs)
  fs.writeFileSync(path.join(OUT, `week-${week}.json`), JSON.stringify(data))
  console.log(`week ${week}: ${data.entries.length} entries, ${Object.keys(data.teams).length} teams picked`)
}
const index = {
  season: SEASON,
  nflYear: NFL_YEAR,
  weeks,
  standingsWeeks: Object.keys(docs.standings).map(Number).sort((a, b) => a - b),
  generatedAt: new Date().toISOString(),
  // changes only when Circa posts a new document; the scheduled workflow skips
  // the deploy when the live site already has this fingerprint
  fingerprint: createHash('sha256').update(JSON.stringify(docs)).digest('hex').slice(0, 16),
}
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index))
console.log(`wrote ${OUT}/index.json (weeks ${weeks.join(', ')})`)
