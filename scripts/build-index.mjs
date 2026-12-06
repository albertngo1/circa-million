#!/usr/bin/env node
// Summarize every season-*.json in a directory into the two small files the
// page loads first:
//   index.json    seasons list (newest first), current season, fingerprint
//   alltime.json  per player (entry name minus "-N"), their best entry each season
//
//   node scripts/build-index.mjs --dir _site/data --current VIII

import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gradeWeek, playerOf } from '../site/grade.js'

const arg = k => process.argv[process.argv.indexOf(`--${k}`) + 1]
const DIR = arg('dir') ?? '_site/data'
const CURRENT = arg('current') ?? 'VIII'

const files = fs.readdirSync(DIR).filter(f => /^season-[IVX]+\.json$/.test(f))
const seasons = files.map(f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))).sort((a, b) => b.nflYear - a.nflYear)

const meta = []
const players = new Map()   // player -> [[seasonIdx, entries, bestPts, bestRank, avgPts]]
seasons.forEach((d, si) => {
  const n = d.entries.length
  const pts = new Float64Array(n)
  const played = new Uint8Array(n)
  for (const wk of d.weeks) {
    if (!wk.final) continue   // all-time counts finished weeks only
    const g = gradeWeek(wk, n)
    for (let i = 0; i < n; i++) if (g.played[i]) { pts[i] += g.pts[i]; played[i] = 1 }
  }
  // season-level stats for the season-by-season view (finished weeks only)
  let ew = 0, sumPts = 0, w = 0, l = 0, perfect = 0, dogN = 0, dogCov = 0, dogPicks = 0, allPicks = 0
  for (const wk of d.weeks) {
    if (!wk.final) continue
    const g = gradeWeek(wk, n)
    for (let i = 0; i < n; i++) if (g.played[i]) { ew++; sumPts += g.pts[i]; w += g.w[i]; l += g.l[i]; if (g.pts[i] === 5) perfect++ }
    for (const c of wk.card) {
      if (!['win', 'loss', 'push'].includes(c.status)) continue
      allPicks += c.picks
      if (c.line > 0) { dogN++; dogCov += c.status === 'win' ? 1 : c.status === 'push' ? 0.5 : 0; dogPicks += c.picks }
    }
  }
  const stats = {
    avgPts: ew ? +(sumPts / ew).toFixed(3) : null,
    hit: w + l ? +(w / (w + l)).toFixed(4) : null,
    perfectRate: ew ? +(perfect / ew).toFixed(4) : null,
    dogCover: dogN ? +(dogCov / dogN).toFixed(4) : null,
    dogShare: allPicks ? +(dogPicks / allPicks).toFixed(4) : null,
    players: new Set(d.entries.map(playerOf)).size,
  }
  const order = [...Array(n).keys()].filter(i => played[i]).sort((a, b) => pts[b] - pts[a])
  const rank = new Int32Array(n)
  order.forEach((i, k) => { rank[i] = k > 0 && pts[i] === pts[order[k - 1]] ? rank[order[k - 1]] : k + 1 })
  const finalWeeks = d.weeks.filter(w => w.final)
  meta.push({
    season: d.season,
    nflYear: d.nflYear,
    totalWeeks: d.totalWeeks,
    weeksPosted: d.weeks.length,
    lastFinalWeek: finalWeeks.at(-1)?.week ?? 0,
    complete: d.complete,
    entries: order.length,
    leader: order.length ? { name: d.entries[order[0]], pts: pts[order[0]] } : null,
    stats,
    verify: d.verify,
    generatedAt: d.generatedAt,
  })
  const by = new Map()
  for (const i of order) {
    const pl = playerOf(d.entries[i])
    const g = by.get(pl) ?? { n: 0, best: -1, bestRank: 0, sum: 0 }
    g.n++; g.sum += pts[i]
    if (pts[i] > g.best) { g.best = pts[i]; g.bestRank = rank[i] }
    by.set(pl, g)
  }
  for (const [pl, g] of by) {
    if (!players.has(pl)) players.set(pl, [])
    players.get(pl).push([si, g.n, g.best, g.bestRank, +(g.sum / g.n).toFixed(2)])
  }
})

const current = seasons.find(s => s.season === CURRENT)
const fingerprint = createHash('sha256')
  .update(JSON.stringify(current ? [current.weeks.map(w => w.source), current.verify?.source] : []))
  .digest('hex').slice(0, 16)

fs.writeFileSync(path.join(DIR, 'index.json'), JSON.stringify({
  current: CURRENT,
  seasons: meta,
  generatedAt: new Date().toISOString(),
  fingerprint,
}))
fs.writeFileSync(path.join(DIR, 'alltime.json'), JSON.stringify({
  seasons: meta.map(m => ({ season: m.season, nflYear: m.nflYear, entries: m.entries, lastFinalWeek: m.lastFinalWeek, complete: m.complete })),
  players: [...players].map(([pl, rows]) => [pl, rows]),
}))
const size = f => (fs.statSync(path.join(DIR, f)).size / 1e6).toFixed(2)
console.log(`index.json + alltime.json (${size('alltime.json')} MB, ${players.size} players across ${seasons.length} seasons)`)
