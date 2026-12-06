#!/usr/bin/env node
// Scrape one Circa Sports Million season into a single graded JSON file.
//
//   node scripts/build-season.mjs --season VIII --out _site/data [--cache .cache]
//
// Writes <out>/season-<SEASON>.json: every week's contest card (team, line,
// ESPN score and cover status) and every entry's picks, packed as one
// character per pick. Grading happens with site/grade.js, the same code the
// page runs, and the result is checked against Circa's official standings.
//
// Discovery: Circa uploads every contest PDF to WordPress, and the media REST
// API lists them, so no page scraping. Needs `pdftotext` (poppler). PDF text is
// cached in --cache; a posted PDF never changes (re-uploads get a new URL).

import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  TEAM_ABBR, PICK_ALPHABET, NO_PICK, PICKS_PER_WEEK, PUSH_POINTS,
  espnScoreboardUrl, parseEspn, applyScores, gradeWeek,
} from '../site/grade.js'

const execFileP = promisify(execFile)
const MEDIA_API = 'https://www.circasports.com/wp-json/wp/v2/media'
const UA = 'Mozilla/5.0 (circa-million static site builder)'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]] : acc), []),
)
const SEASON = (args.season ?? 'VIII').toUpperCase()
const OUT = args.out ?? '_site/data'
const CACHE = args.cache ?? '.cache'

const ROMAN = { I: 1, V: 5, X: 10 }
const romanValue = s => [...s].reduce((acc, c, i, a) => acc + (ROMAN[c] < (ROMAN[a[i + 1]] ?? 0) ? -ROMAN[c] : ROMAN[c]), 0)
const NFL_YEAR = 2018 + romanValue(SEASON)          // Million II = 2020
const TOTAL_WEEKS = NFL_YEAR <= 2020 ? 17 : 18
// Last week of each prize quarter. II from its PDF names (after weeks 4/8/12/17);
// later seasons' Q1/Q2/Q3 PDFs end at weeks 4/9/13.
const QUARTER_ENDS = NFL_YEAR <= 2020 ? [4, 8, 12, 17] : [4, 9, 13, 18]

// ── Discovery ─────────────────────────────────────────────────────────────

async function discover() {
  const urls = []
  for (let page = 1; ; page++) {
    const url = `${MEDIA_API}?search=Million-${SEASON}&per_page=100&page=${page}&orderby=date&order=asc&_fields=source_url`
    const res = await fetch(url, { headers: { 'User-Agent': UA } })
    if (!res.ok) throw new Error(`circa media api ${res.status}`)
    urls.push(...(await res.json()).map(m => m.source_url))
    if (page >= Number(res.headers.get('x-wp-totalpages') ?? 1)) break
  }
  // the search is fuzzy (VII also finds VIII): keep exact-season files only
  const mine = urls.filter(u => new RegExp(`Million-${SEASON}-`, 'i').test(u))
  const selections = {}, standings = {}
  let final = null
  for (const u of mine) {   // ascending upload date: a re-upload (-v2, _1) wins
    // "Week-4-Selections", "Week_2-Selections", "-v2", "_1"; quarter-leader files are a subset
    const sel = u.match(/-Week[-_](\d+)-Selections[^/]*\.pdf$/i)
    if (sel && !/Leader/i.test(u)) { selections[Number(sel[1])] = u; continue }
    if (/Selections/i.test(u)) continue
    if (/Last-Place|Booby|Point-Spreads|Rules/i.test(u)) continue
    const st = u.match(/Full-Season.*Week-(\d+)[^/]*\.pdf$/i) ?? u.match(/-Week-(\d+)-Standings-Update[^/]*\.pdf$/i)
    if (st) { standings[Number(st[1])] = u; continue }
    if (/Final-Standings|Final-Full-Season|Full-Season-Winners|Full-Season-Standings-and-Prizes/i.test(u) && !/Quarter/i.test(u)) final = u
  }
  if (final) standings[TOTAL_WEEKS] ??= final
  return { selections, standings, files: mine.length }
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

// "7. BEARS -3"   "4. CHARGERS +6"   "12. FALCONS +5½"   "2. RAMS PK"   "14. WASHINGTON +5½"
const PICK_RE = /(?<!\S)(\d{1,3})\. ([A-Z0-9][A-Z0-9 .]*?) ([+-]\d*½?|PK|EVEN)(?=\s|$)/g

function parseLine(s) {
  if (s === 'PK' || s === 'EVEN') return 0
  const sign = s.startsWith('-') ? -1 : 1
  const body = s.replace(/^[+-]/, '')
  const whole = body.replace('½', '')
  return sign * ((whole ? Number(whole) : 0) + (body.endsWith('½') ? 0.5 : 0))
}

const cleanName = n => n.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()

// A long name glued to its first pick: "5DUDESFROMSANDIEGO-11. SEAHAWKS -3"
// is entry "-1" + pick "1."; the split is resolved against the week's card.
const GLUED_RE = /^(.*?-)(\d+)\. ([A-Z0-9][A-Z0-9 .]*?) ([+-]\d*½?|PK|EVEN)$/

// Layouts seen in the PDFs since 2020:
//   NAME-1   7. BEARS -3   9. PACKERS -5½  ...         one line per entry
//   NAME-1   3. BROWNS -3  9. PATRIOTS -2  15. WASHINGTON -1½
//                          20. COWBOYS +7  26. JETS +8½   picks wrap onto the next line
//   VERYLONGENTRYNAME-1
//            9. COWBOYS -5½ ...                         name alone, picks below
//   LONGNAME-11. SEAHAWKS -3 ...                         name glued to the first pick
function parseSelections(text, label = '') {
  const rows = []
  let pendingName = null
  let unparsed = 0
  for (let raw of text.split('\n')) {
    // long picks can run into the next column: "+2½28. JAGUARS"
    raw = raw.replace(/(½|PK|EVEN)(?=\d{1,3}\. )/g, '$1 ')
    const m = [...raw.matchAll(PICK_RE)]
    const lead = cleanName(m.length ? raw.slice(0, m[0].index) : raw)
    if (m.length === 0) {
      pendingName = /-\d+$/.test(lead) && !/Selections|Million/i.test(lead) ? lead : null
      continue
    }
    const picks = m.map(x => ({ rot: Number(x[1]), team: x[2].trim(), line: parseLine(x[3]) }))
    const glued = lead.match(GLUED_RE)
    if (glued) rows.push({ glued, picks })
    else if (/-\d+$/.test(lead)) rows.push({ name: lead, picks })
    else if (!lead && pendingName) rows.push({ name: pendingName, picks })
    else if (!lead && rows.length && rows.at(-1).picks.length < PICKS_PER_WEEK) rows.at(-1).picks.push(...picks)
    else unparsed++
    pendingName = null
  }

  const rotTeam = new Map()
  for (const r of rows) for (const p of r.picks) rotTeam.set(p.rot, p.team)
  for (const r of rows) {
    if (!r.glued) continue
    const [, prefix, digits, team, line] = r.glued
    for (let k = 1; k < digits.length; k++) {
      const rot = Number(digits.slice(k))
      if (rotTeam.get(rot) === team.trim()) {
        r.name = prefix + digits.slice(0, k)
        r.picks.unshift({ rot, team: team.trim(), line: parseLine(line) })
        break
      }
    }
    if (!r.name) unparsed++
  }

  // the same name listed twice in one week: keep the first listing
  const seen = new Set()
  const entries = []
  let dupes = 0
  for (const r of rows) {
    if (!r.name) continue
    if (seen.has(r.name)) { dupes++; continue }
    seen.add(r.name)
    entries.push({ name: r.name, picks: r.picks })
  }
  const odd = entries.filter(e => e.picks.length !== PICKS_PER_WEEK)
  if (odd.length || unparsed || dupes) {
    console.warn(`  ${label}: ${odd.length} entries without ${PICKS_PER_WEEK} picks${odd.length ? ` (e.g. ${odd.slice(0, 2).map(e => `${e.name}: ${e.picks.length}`).join(', ')})` : ''}, ${unparsed} unparsed lines, ${dupes} duplicate names`)
  }
  return entries
}

// "1T    SWAN BFLO-3      60   40-16-4-0   42.00"  (+ an optional "$150,000.00" prize column)
const STANDING_RE = /^([\d,]+T?)\s+(.+?)\s+(\d+)\s+(\d+)-(\d+)-(\d+)-(\d+)\s+([\d.]+)(?:\s+\$[\d,.]+)?\s*$/

function parseStandings(text) {
  const rows = new Map()
  for (const raw of text.split('\n')) {
    const m = raw.trim().match(STANDING_RE)
    if (!m) continue
    const row = { w: +m[4], l: +m[5], p: +m[6], points: +m[8] }
    // Some files append a last-place ("booby prize") table where points count
    // losses: keep only rows scored win = 1, push = ½, and the first per name.
    if (Math.abs(row.points - (row.w + PUSH_POINTS * row.p)) > 1e-6) continue
    const name = cleanName(m[2])
    if (!rows.has(name)) rows.set(name, row)
  }
  return rows
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
  }
  return d[a.length][b.length]
}

// ── Build ─────────────────────────────────────────────────────────────────

async function scores(week) {
  const res = await fetch(espnScoreboardUrl(NFL_YEAR, week), { headers: { 'User-Agent': UA } })
  if (!res.ok) throw new Error(`espn ${res.status} for ${NFL_YEAR} week ${week}`)
  return parseEspn(await res.json())
}

async function buildCard(week, sel) {
  // rot -> { team, line } from the picks; every pick of a rot must agree
  const byRot = new Map()
  for (const e of sel) for (const p of e.picks) {
    const cur = byRot.get(p.rot)
    if (!cur) byRot.set(p.rot, { team: p.team, line: p.line })
    else if (cur.team !== p.team || cur.line !== p.line) throw new Error(`week ${week}: rot ${p.rot} is ${cur.team} ${cur.line} and ${p.team} ${p.line}`)
  }
  const card = [...byRot].map(([rot, { team, line }]) => {
    const abbr = TEAM_ABBR[team]
    if (!abbr) throw new Error(`week ${week}: unknown team name "${team}" (add it to TEAM_ABBR in site/grade.js)`)
    return { rot, team, abbr, line }
  })

  // add the unpicked side of each contest game so every game has both teams
  const espn = await scores(week)
  const onCard = new Set(card.map(c => c.abbr))
  for (const g of espn) {
    const [a, b] = g.sides
    const have = onCard.has(a.abbr) ? a : onCard.has(b.abbr) ? b : null
    if (!have) continue
    const other = have === a ? b : a
    if (onCard.has(other.abbr)) continue
    const mate = card.find(c => c.abbr === have.abbr)
    card.push({ rot: mate.rot % 2 ? mate.rot + 1 : mate.rot - 1, team: other.name.toUpperCase(), abbr: other.abbr, line: -mate.line })
    onCard.add(other.abbr)
  }
  card.sort((x, y) => x.rot - y.rot)
  // A game postponed out of its week (2020 NE-DEN) shows up in a later ESPN
  // week: find the matchup there and grade it on the real result.
  const listed = new Set(espn.flatMap(g => g.sides.map(s => s.abbr)))
  const lost = card.filter(c => !listed.has(c.abbr)).map(c => c.abbr)
  for (const near of lost.length ? [week + 1, week + 2, week - 1] : []) {
    if (near < 1) continue
    for (const g of await scores(near)) {
      const ab = g.sides.map(s => s.abbr)
      if (ab.every(a => lost.includes(a))) { espn.push({ ...g, detail: `${g.detail} (played wk ${near})` }); console.log(`  week ${week}: ${ab.join('-')} found in ESPN week ${near}`) }
    }
  }
  const { games, missing } = applyScores(card, espn)
  if (missing.length) throw new Error(`week ${week}: no ESPN game for ${missing.join(', ')}`)
  return { card, games }
}

async function main() {
  const docs = await discover()
  const weekNums = [...new Set([...Object.keys(docs.selections), ...Object.keys(docs.standings)].map(Number))]
    .filter(w => w >= 1 && w <= TOTAL_WEEKS).sort((a, b) => a - b)
  const lastPicked = Math.max(...Object.keys(docs.selections).map(Number))
  console.log(`Million ${SEASON} (${NFL_YEAR}): ${docs.files} files, selections for weeks ${Object.keys(docs.selections).join(',')}`)

  // parse everything first so the entry list covers the whole season
  const parsed = {}
  for (const w of weekNums) {
    if (w > lastPicked) continue
    const sel = docs.selections[w] ? parseSelections(await pdfText(docs.selections[w]), `week ${w}`) : []
    if (sel.length) parsed[w] = { sel }
    else {
      // picks never posted: take points + record from consecutive official standings
      const cur = docs.standings[w] && parseStandings(await pdfText(docs.standings[w]))
      const prev = w === 1 ? new Map() : docs.standings[w - 1] && parseStandings(await pdfText(docs.standings[w - 1]))
      if (!cur || !prev) { console.warn(`  week ${w}: no selections and no standings pair, skipped`); continue }
      parsed[w] = { cur, prev }
    }
  }

  // Circa sometimes fixes a typo in an entry name mid-season (GMABLINGGROCER-1
  // -> GAMBLINGGROCER-1). Fold a picks-only name into a standings-only name
  // when they are within 2 edits and share the "-N" suffix.
  const latestStandings = Object.keys(docs.standings).map(Number).filter(w => w <= lastPicked).sort((a, b) => b - a)[0]
  const rename = new Map()
  if (latestStandings) {
    const official = parseStandings(await pdfText(docs.standings[latestStandings]))
    const weeksOf = new Map()   // name -> set of weeks it has picks
    for (const [w, p] of Object.entries(parsed)) if (p.sel) for (const e of p.sel) {
      if (!weeksOf.has(e.name)) weeksOf.set(e.name, new Set())
      weeksOf.get(e.name).add(w)
    }
    const orphanPicked = [...weeksOf.keys()].filter(n => !official.has(n))
    for (const a of orphanPicked) {
      const suffix = a.match(/-\d+$/)[0]
      const aw = weeksOf.get(a)
      // same entry = similar name, same suffix, never both picking in one week
      const hits = [...official.keys()].filter(b => b !== a && b.endsWith(suffix)
        && editDistance(a.toUpperCase(), b.toUpperCase()) <= 2
        && ![...(weeksOf.get(b) ?? [])].some(w => aw.has(w)))
      if (hits.length === 1) { rename.set(a, hits[0]); console.log(`  rename: ${a} -> ${hits[0]}`) }
    }
    for (const p of Object.values(parsed)) if (p.sel) for (const e of p.sel) e.name = rename.get(e.name) ?? e.name
  }

  const names = new Set()
  for (const p of Object.values(parsed)) {
    if (p.sel) p.sel.forEach(e => names.add(e.name))
    else p.cur.forEach((_, n) => names.add(n))
  }
  const entries = [...names].sort((a, b) => a.localeCompare(b))
  const indexOf = new Map(entries.map((n, i) => [n, i]))

  const weeks = []
  for (const w of Object.keys(parsed).map(Number).sort((a, b) => a - b)) {
    const p = parsed[w]
    if (p.sel) {
      if (p.sel.length === 0) throw new Error(`week ${w}: parsed 0 entries`)
      const { card, games } = await buildCard(w, p.sel)
      const idxOfRot = new Map(card.map((c, i) => [c.rot, i]))
      const chars = new Array(entries.length).fill(NO_PICK.repeat(PICKS_PER_WEEK))
      for (const e of p.sel) {
        const s = e.picks.map(pk => PICK_ALPHABET[idxOfRot.get(pk.rot)]).join('')
        chars[indexOf.get(e.name)] = s.padEnd(PICKS_PER_WEEK, NO_PICK).slice(0, PICKS_PER_WEEK)
      }
      // field size on each side, for popularity analysis
      for (const e of p.sel) for (const pk of e.picks) { const c = card[idxOfRot.get(pk.rot)]; c.picks = (c.picks ?? 0) + 1 }
      for (const c of card) c.picks ??= 0
      weeks.push({ week: w, source: docs.selections[w], final: games.every(g => g.state === 'post'), card, games, picks: chars.join('') })
      console.log(`week ${w}: ${p.sel.length} entries, ${games.length} games, ${games.filter(g => g.state === 'post').length} final`)
    } else {
      const official = entries.map(n => {
        const c = p.cur.get(n)
        if (!c) return null
        const b = p.prev.get(n) ?? { w: 0, l: 0, p: 0 }
        const d = [c.w - b.w, c.l - b.l, c.p - b.p]
        return d[0] + d[1] + d[2] > 0 ? d : null
      })
      weeks.push({ week: w, source: docs.standings[w], final: true, card: [], games: [], official, note: 'Circa never posted this week\'s picks; points and record come from its standings.' })
      console.log(`week ${w}: no picks posted, using standings diff`)
    }
  }

  // ── verify against the latest official standings ───────────────────────
  const graded = weeks.map(wk => gradeWeek(wk, entries.length))
  // Cumulative points vs every posted standings file: a mismatch shows up first
  // in the week that caused it. --verify-all checks every week; default is the
  // latest only (one PDF instead of ~18 on a fresh cache).
  const officialWeeks = Object.keys(docs.standings).map(Number).filter(w => weeks.some(x => x.week === w && x.final)).sort((a, b) => a - b)
  let verify = null
  for (const L of args['verify-all'] ? officialWeeks : officialWeeks.slice(-1)) {
    const official = parseStandings(await pdfText(docs.standings[L]))
    let checked = 0, mismatches = 0
    const samples = []
    entries.forEach((name, i) => {
      const o = official.get(name)
      if (!o) return
      let total = 0
      weeks.forEach((wk, k) => { if (wk.week <= L) total += graded[k].pts[i] })
      checked++
      if (Math.abs(total - o.points) > 1e-6) { mismatches++; if (samples.length < 3) samples.push(`${name}: official ${o.points}, graded ${total}`) }
    })
    const missingNames = [...official.keys()].filter(nm => !indexOf.has(nm)).length
    verify = { throughWeek: L, source: docs.standings[L], checked, mismatches, unmatchedNames: missingNames }
    console.log(`verify through week ${L}: ${checked - mismatches}/${checked} match${missingNames ? ` · ${missingNames} official names not in any selections` : ''}`)
    samples.forEach(s => console.log(`  ${s}`))
  }

  const out = {
    season: SEASON,
    nflYear: NFL_YEAR,
    totalWeeks: TOTAL_WEEKS,
    quarterEnds: QUARTER_ENDS,
    pushPoints: PUSH_POINTS,
    generatedAt: new Date().toISOString(),
    complete: weeks.length > 0 && weeks.at(-1).week === TOTAL_WEEKS && weeks.every(w => w.final),
    verify,
    entries,
    weeks,
  }
  fs.mkdirSync(OUT, { recursive: true })
  const file = path.join(OUT, `season-${SEASON}.json`)
  fs.writeFileSync(file, JSON.stringify(out))
  console.log(`wrote ${file} (${(fs.statSync(file).size / 1e6).toFixed(2)} MB)`)
  if (verify && verify.mismatches > Math.max(5, verify.checked * 0.001)) process.exitCode = 1
}

await main()
