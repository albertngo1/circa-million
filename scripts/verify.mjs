#!/usr/bin/env node
// Re-grade every finished week with site/grade.js against ESPN final scores and
// compare each entry's points to Circa's official standings. Exit 1 on any
// mismatch, so a grading bug can't hide behind a green build.
//
//   node scripts/verify.mjs --data _site/data

import fs from 'node:fs'
import path from 'node:path'
import { espnScoreboardUrl, parseEspn, buildGames, tally, countPicks } from '../site/grade.js'

const dataDir = process.argv[process.argv.indexOf('--data') + 1] ?? '_site/data'
const index = JSON.parse(fs.readFileSync(path.join(dataDir, 'index.json'), 'utf8'))

let bad = 0
for (const week of index.weeks) {
  const d = JSON.parse(fs.readFileSync(path.join(dataDir, `week-${week}.json`), 'utf8'))
  const res = await fetch(espnScoreboardUrl(d.nflYear, week))
  if (!res.ok) throw new Error(`espn ${res.status}`)
  const { games, byRot } = buildGames(d.teams, countPicks(d.entries), parseEspn(await res.json()))

  const missing = Object.keys(d.teams).filter(r => !byRot.has(Number(r)))
  if (missing.length) { console.log(`week ${week}: rot ${missing.join(',')} not found on ESPN`); bad++ }

  let checked = 0, mismatches = 0
  for (const [name, rots, before, , after] of d.entries) {
    if (before == null || after == null || rots.length === 0) continue
    checked++
    const official = +(after - before).toFixed(2)
    const mine = tally(rots, byRot).pts
    if (official !== mine) {
      mismatches++
      if (mismatches <= 3) console.log(`  ${name}: official ${official}, graded ${mine}`)
    }
  }
  const final = games.filter(g => g.state === 'post').length
  console.log(`week ${week}: ${final}/${games.length} final · ${checked ? `${checked - mismatches}/${checked} entries match official standings` : 'no official standings yet'}`)
  bad += mismatches
}
process.exit(bad ? 1 : 0)
