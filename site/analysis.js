// Season analysis: how the field scores, whether the crowd is right, favorites
// vs underdogs, teams, and what the leaders do differently. Finished games only.

import { esc, fmt, fmtPts, fmtPct, fmtLine, record, tip, heat } from './util.js'
import { vbars, hbars } from './charts.js'
import { PICKS_PER_WEEK, PICK_ALPHABET } from './grade.js'

const SHARE_BUCKETS = [[0, 0.05, 'Under 5% of entries'], [0.05, 0.1, '5–10%'], [0.1, 0.2, '10–20%'], [0.2, 0.3, '20–30%'], [0.3, 1.01, '30% or more']]
const LINE_BUCKETS = [[0.5, 3, '½ to 3'], [3.5, 6.5, '3½ to 6½'], [7, 9.5, '7 to 9½'], [10, 99, '10 or more']]
const coverOf = st => (st === 'win' ? 1 : st === 'push' ? 0.5 : st === 'loss' ? 0 : null)

function compute(s) {
  const n = s.n
  const done = s.d.weeks.map((wk, k) => ({ wk, k })).filter(x => x.wk.final)

  // field by week
  const perWeek = done.map(({ wk, k }) => {
    const g = s.graded[k]
    let cnt = 0, sum = 0, w = 0, l = 0
    const dist = new Array(11).fill(0)
    for (let i = 0; i < n; i++) if (g.played[i]) { cnt++; sum += g.pts[i]; w += g.w[i]; l += g.l[i]; dist[Math.round(g.pts[i] * 2)]++ }
    return { week: wk.week, cnt, avg: cnt ? sum / cnt : 0, dist, hit: w + l ? w / (w + l) : 0 }
  })

  // every graded side of every finished contest game
  const sides = []
  const games = []
  for (const { wk, k } of done) {
    if (!wk.card.length) continue
    const played = s.entriesPlayed(k)
    for (const gm of wk.games) {
      const [a, b] = gm.sides.map(j => wk.card[j])
      if (coverOf(a.status) == null) continue
      games.push({ week: wk.week, a, b })
    }
    wk.card.forEach((c, j) => {
      const cover = coverOf(c.status)
      if (cover == null) return
      sides.push({ k, j, week: wk.week, abbr: c.abbr, line: c.line, home: c.home, picks: c.picks, share: played ? c.picks / played : 0, cover })
    })
  }

  // popularity buckets
  const buckets = SHARE_BUCKETS.map(([lo, hi, label]) => {
    const b = sides.filter(x => x.share >= lo && x.share < hi)
    const picks = b.reduce((a, x) => a + x.picks, 0)
    return { label, n: b.length, cover: b.length ? b.reduce((a, x) => a + x.cover, 0) / b.length : NaN, picks, pickCover: picks ? b.reduce((a, x) => a + x.cover * x.picks, 0) / picks : NaN }
  })

  // finished-week totals for every entry (for "where would this card rank")
  const tot = new Float64Array(n)
  for (const { k } of done) { const g = s.graded[k]; for (let i = 0; i < n; i++) tot[i] += g.played[i] ? g.pts[i] : 0 }
  const rankOf = pts => { let above = 0, field = 0; for (let i = 0; i < n; i++) { if (tot[i] > 0 || s.graded.some(g => g.played[i])) field++; if (tot[i] > pts) above++ } return { rank: above + 1, field } }

  // consensus (5 most-picked sides) vs contrarian (5 least-picked) each week
  const cards = { consensus: 0, contrarian: 0, weeks: 0 }
  for (const { wk } of done) {
    const graded = wk.card.filter(c => coverOf(c.status) != null)
    if (graded.length < PICKS_PER_WEEK * 2) continue
    const byPicks = [...graded].sort((x, y) => y.picks - x.picks || x.rot - y.rot)
    cards.consensus += byPicks.slice(0, PICKS_PER_WEEK).reduce((a, c) => a + coverOf(c.status), 0)
    cards.contrarian += byPicks.slice(-PICKS_PER_WEEK).reduce((a, c) => a + coverOf(c.status), 0)
    cards.weeks++
  }
  cards.consensusRank = rankOf(cards.consensus)
  cards.contrarianRank = rankOf(cards.contrarian)

  // favorites / underdogs / home / road
  const group = f => {
    const b = sides.filter(f)
    const picks = b.reduce((a, x) => a + x.picks, 0)
    return { n: b.length, cover: b.length ? b.reduce((a, x) => a + x.cover, 0) / b.length : NaN, picks, pickCover: picks ? b.reduce((a, x) => a + x.cover * x.picks, 0) / picks : NaN }
  }
  const allPicks = sides.reduce((a, x) => a + x.picks, 0)
  const situ = [
    ['Home underdogs', x => x.line > 0 && x.home],
    ['Road underdogs', x => x.line > 0 && !x.home],
    ['Home favorites', x => x.line < 0 && x.home],
    ['Road favorites', x => x.line < 0 && !x.home],
  ].map(([label, f]) => ({ label, ...group(f) }))
  const dogs = group(x => x.line > 0), favs = group(x => x.line < 0)

  // per game: the underdog side, its result, and its share of that game's picks
  const dogGames = games.map(({ a, b }) => (a.line > 0 ? [a, b] : b.line > 0 ? [b, a] : null)).filter(Boolean)
    .map(([dog, fav]) => ({ line: dog.line, cover: coverOf(dog.status), share: dog.picks + fav.picks ? dog.picks / (dog.picks + fav.picks) : NaN }))
  const lines = LINE_BUCKETS.map(([lo, hi, label]) => {
    const b = dogGames.filter(x => x.line >= lo && x.line <= hi)
    const shares = b.map(x => x.share).filter(Number.isFinite)
    return { label, n: b.length, cover: b.length ? b.reduce((a, x) => a + x.cover, 0) / b.length : NaN, dogShare: shares.length ? shares.reduce((a, v) => a + v, 0) / shares.length : NaN }
  })

  // teams
  const teams = new Map()
  for (const x of sides) {
    const t = teams.get(x.abbr) ?? { abbr: x.abbr, w: 0, l: 0, p: 0, picks: 0, pts: 0 }
    if (x.cover === 1) t.w++; else if (x.cover === 0) t.l++; else t.p++
    t.picks += x.picks; t.pts += x.picks * x.cover
    teams.set(x.abbr, t)
  }
  const teamList = [...teams.values()].map(t => ({ ...t, cover: t.w + t.l ? t.w / (t.w + t.l) : NaN, share: allPicks ? t.picks / allPicks : 0, yield: t.picks ? t.pts / t.picks : NaN }))

  // leaders vs field: tendencies of the top 1% / 10% by finished-week points
  const order = Int32Array.from({ length: n }, (_, i) => i).filter(i => s.graded.some(g => g.played[i])).sort((a, b) => tot[b] - tot[a])
  const sideOf = new Map(sides.map(x => [`${x.k}:${x.j}`, x]))
  const profile = idx => {
    let picks = 0, cover = 0, share = 0, dog = 0, home = 0
    for (const i of idx) for (const { wk, k } of done) {
      if (!wk.picks) continue
      for (let c = 0; c < PICKS_PER_WEEK; c++) {
        const j = PICK_ALPHABET.indexOf(wk.picks[i * PICKS_PER_WEEK + c])
        const x = j >= 0 ? sideOf.get(`${k}:${j}`) : null
        if (!x) continue
        picks++; cover += x.cover; share += x.share; dog += x.line > 0 ? 1 : 0; home += x.home ? 1 : 0
      }
    }
    return { n: idx.length, picks, hit: picks ? cover / picks : NaN, share: picks ? share / picks : NaN, dog: picks ? dog / picks : NaN, home: picks ? home / picks : NaN }
  }
  const leaders = [
    ['Top 1%', order.slice(0, Math.max(1, Math.round(order.length * 0.01)))],
    ['Top 10%', order.slice(0, Math.max(1, Math.round(order.length * 0.1)))],
    ['Bottom half', order.slice(Math.round(order.length / 2))],
    ['Everyone', order],
  ].map(([label, idx]) => ({ label, ...profile(idx) }))

  return { perWeek, sides, buckets, cards, situ, dogs, favs, lines, teamList, leaders, weeksDone: done.length, allPicks }
}

export function render({ st, season: s }) {
  const a = s._m('analysis', () => compute(s))
  if (!a.weeksDone) return '<div class="view-head"><h2>Analysis</h2></div><p class="muted">No finished weeks yet.</p>'
  const sort = st.p.o ?? 'cover'

  const avgAll = a.perWeek.reduce((x, w) => x + w.avg * w.cnt, 0) / a.perWeek.reduce((x, w) => x + w.cnt, 0)
  const hitAll = a.sides.length ? a.sides.reduce((x, y) => x + y.cover * y.picks, 0) / a.allPicks : NaN

  // 1. field by week
  const weekBars = vbars(a.perWeek.map(w => ({ label: String(w.week), value: w.avg, tip: `Week ${w.week}: average ${w.avg.toFixed(2)} pts · picks covered ${fmtPct(w.hit, 1)} · ${fmt.format(w.dist[10])} perfect 5-0` })),
    { max: 5, ref: { value: 2.5, label: 'coin flip 2.5' }, format: v => v.toFixed(2) })
  const distHead = ['0', '½', '1', '1½', '2', '2½', '3', '3½', '4', '4½', '5']
  const distTable = `<div class="dist"><div class="drow head"><span>Wk</span>${distHead.map(h => `<span>${h}</span>`).join('')}</div>${a.perWeek.map(w => `<div class="drow"><span>${w.week}</span>${w.dist.map((c, b) => { const sh = w.cnt ? c / w.cnt : 0; return `<i style="background:${heat(Math.min(5, sh * 5 / 0.35))}" ${tip(`Week ${w.week}: ${fmt.format(c)} entries (${fmtPct(sh, 1)}) scored ${distHead[b]}`)}>${sh >= 0.005 ? Math.round(sh * 100) : ''}</i>` }).join('')}</div>`).join('')}</div>`

  // 2. crowd
  const crowd = hbars(a.buckets.map(b => ({ label: b.label, value: b.cover, text: `${fmtPct(b.cover, 1)} · ${fmt.format(b.n)} sides`, tip: `${b.label}: ${fmt.format(b.n)} sides covered ${fmtPct(b.cover, 1)}; weighted by picks ${fmtPct(b.pickCover, 1)} (${fmt.format(b.picks)} picks)` })))
  const c = a.cards

  // 3. situations
  const situ = a.situ.map(x => `<div class="stat"><small>${x.label}</small><b>${fmtPct(x.cover, 1)}</b><em>covered · ${fmt.format(x.n)} sides · ${fmtPct(x.picks / a.allPicks)} of picks</em></div>`).join('')
  const lineRows = a.lines.map(x => `<div class="trow"><span>${x.label}</span><span class="num">${fmt.format(x.n)}</span><span class="num">${fmtPct(x.cover, 1)}</span><span class="num">${fmtPct(x.dogShare)}</span></div>`).join('')

  // 4. teams
  const teams = [...a.teamList].sort(sort === 'picks' ? (x, y) => y.picks - x.picks : sort === 'yield' ? (x, y) => y.yield - x.yield : (x, y) => y.cover - x.cover || y.w - x.w)
  const teamRows = teams.map(t => `<div class="trow team"><span>${esc(t.abbr)}</span><span class="num">${record(t.w, t.l, t.p)}</span><span class="num">${fmtPct(t.cover)}</span><span class="num">${fmt.format(t.picks)}</span><span class="num">${fmtPct(t.share, 1)}</span><span class="num">${t.yield.toFixed(2)}</span></div>`).join('')
  const sortBtn = (k, label) => `<button data-go='{"o":"${k === 'cover' ? '' : k}"}' aria-pressed="${sort === k}">${label}</button>`

  // 5. leaders
  const leaderRows = a.leaders.map(x => `<div class="trow"><span>${x.label} <small class="muted">${fmt.format(x.n)}</small></span><span class="num">${fmtPct(x.hit, 1)}</span><span class="num">${fmtPct(x.share, 1)}</span><span class="num">${fmtPct(x.dog)}</span><span class="num">${fmtPct(x.home)}</span></div>`).join('')

  return `
  <div class="view-head"><div><h2>Million ${esc(s.key)} analysis</h2><p class="muted">${a.weeksDone} finished weeks · ${fmt.format(a.sides.length)} graded sides · ${fmt.format(a.allPicks)} picks</p></div></div>

  <section class="card">
    <h3>How the field scores</h3>
    <div class="stats">
      <div class="stat"><small>Average entry</small><b>${avgAll.toFixed(2)}</b><em>points per week of 5</em></div>
      <div class="stat"><small>Picks that covered</small><b>${fmtPct(hitAll, 1)}</b><em>pushes count half</em></div>
      <div class="stat"><small>Best week for the field</small><b>Wk ${a.perWeek.reduce((x, y) => (y.avg > x.avg ? y : x)).week}</b><em>${a.perWeek.reduce((x, y) => (y.avg > x.avg ? y : x)).avg.toFixed(2)} avg</em></div>
      <div class="stat"><small>Worst week</small><b>Wk ${a.perWeek.reduce((x, y) => (y.avg < x.avg ? y : x)).week}</b><em>${a.perWeek.reduce((x, y) => (y.avg < x.avg ? y : x)).avg.toFixed(2)} avg</em></div>
    </div>
    <h4>Average points per entry, by week</h4>
    ${weekBars}
    <h4>Share of entries at each score, by week <small class="muted">% of entries; darker = more</small></h4>
    ${distTable}
  </section>

  <section class="card">
    <h3>Does following the crowd pay?</h3>
    <p class="muted">Each side of each game, grouped by how many entries took it. ${fmtPct(0.5)} is a coin flip against the line.</p>
    ${crowd}
    <div class="stats two">
      <div class="stat"><small>Consensus card</small><b>${fmtPts(c.consensus)}</b><em>the 5 most-picked sides every week · would rank ${fmt.format(c.consensusRank.rank)} of ${fmt.format(c.consensusRank.field)}</em></div>
      <div class="stat"><small>Contrarian card</small><b>${fmtPts(c.contrarian)}</b><em>the 5 least-picked sides every week · would rank ${fmt.format(c.contrarianRank.rank)} of ${fmt.format(c.contrarianRank.field)}</em></div>
    </div>
  </section>

  <section class="card">
    <h3>Favorites, underdogs, home and road</h3>
    <p class="muted">Underdogs covered ${fmtPct(a.dogs.cover, 1)} of the time (${fmt.format(a.dogs.n)} sides); the field put ${fmtPct(a.dogs.picks / a.allPicks)} of its picks on them.</p>
    <div class="stats">${situ}</div>
    <h4>Underdogs by size of the line</h4>
    <div class="ttable"><div class="trow head"><span>Dog getting</span><span class="num">Games</span><span class="num">Dog covered</span><span class="num">Field on the dog</span></div>${lineRows}</div>
  </section>

  <section class="card">
    <h3>Teams</h3>
    <p class="muted">Each team's record against the contest line, and how the field did when it took them. Points per pick: 1 = always covered, 0.5 = coin flip.</p>
    <div class="seg small" role="group" aria-label="Sort teams">${sortBtn('cover', 'Cover %')}${sortBtn('picks', 'Most picked')}${sortBtn('yield', 'Points per pick')}</div>
    <div class="ttable"><div class="trow team head"><span>Team</span><span class="num">ATS</span><span class="num">Cover %</span><span class="num">Picks</span><span class="num">Share</span><span class="num">Pts/pick</span></div>${teamRows}</div>
  </section>

  <section class="card">
    <h3>What the leaders do differently</h3>
    <p class="muted">Entries ranked by points in finished weeks. “Crowd share” = average share of the field on the sides they picked; lower is more contrarian.</p>
    <div class="ttable"><div class="trow head"><span>Group</span><span class="num">Hit %</span><span class="num">Crowd share</span><span class="num">Underdogs</span><span class="num">Home</span></div>${leaderRows}</div>
  </section>`
}

export { fmtLine }
