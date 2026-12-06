// Who to follow (one season): what the best pickers so far are on this week,
// whether copying anyone would have paid this season, and whether early
// leaders keep winning. Field and team trends sit collapsed at the bottom.

import { esc, fmt, fmtPts, fmtPct, fmtLine, record, tip, heat, rankOrder, rankText, STATUS_TEXT } from './util.js'
import { vbars, hbars } from './charts.js'
import { PICKS_PER_WEEK, PICK_ALPHABET, entryPicks } from './grade.js'

const COHORTS = {
  top10: { label: 'Top 10', k: 10, by: 'season' },
  top25: { label: 'Top 25', k: 25, by: 'season' },
  top100: { label: 'Top 100', k: 100, by: 'season' },
  hot25: { label: 'Hot 25', k: 25, by: 'hot' },
  starred: { label: '★ My follows', k: Infinity, by: 'starred' },
}
const HOT_WEEKS = 4
const coverOf = st => (st === 'win' ? 1 : st === 'push' ? 0.5 : st === 'loss' ? 0 : null)
const isFinal = wk => wk.final

// ── shared per-season numbers ─────────────────────────────────────────────

// Points/record before week index k (finished weeks only) and in the last
// HOT_WEEKS finished weeks before it.
function priorTo(s, k) {
  return s._m(`prior:${k}`, () => {
    const n = s.n
    const cum = new Float64Array(n), hot = new Float64Array(n), w = new Int32Array(n), l = new Int32Array(n), p = new Int32Array(n)
    const done = s.d.weeks.map((wk, j) => j).filter(j => j < k && isFinal(s.d.weeks[j]))
    const hotKs = new Set(done.slice(-HOT_WEEKS))
    for (const j of done) {
      const g = s.graded[j]
      for (let i = 0; i < n; i++) {
        if (!g.played[i]) continue
        cum[i] += g.pts[i]; w[i] += g.w[i]; l[i] += g.l[i]; p[i] += g.p[i]
        if (hotKs.has(j)) hot[i] += g.pts[i]
      }
    }
    const everyone = Int32Array.from({ length: n }, (_, i) => i).sort((a, b) => cum[b] - cum[a])
    const { rank, tie } = rankOrder(everyone, cum, n)
    const hotFrom = done.length ? s.d.weeks[[...hotKs][0]].week : null
    return { cum, hot, w, l, p, rank, tie, weeks: done.length, hotFrom, hotTo: done.length ? s.d.weeks[done.at(-1)].week : null }
  })
}

// Average share of the field on each entry's picks (low = contrarian), finished weeks.
function crowdShare(s) {
  return s._m('crowd', () => {
    const n = s.n
    const sum = new Float64Array(n), cnt = new Int32Array(n)
    s.d.weeks.forEach((wk, k) => {
      if (!isFinal(wk) || !wk.picks) return
      const played = s.entriesPlayed(k)
      const share = wk.card.map(c => c.picks / played)
      for (let i = 0; i < n; i++) for (let c = 0; c < PICKS_PER_WEEK; c++) {
        const j = PICK_ALPHABET.indexOf(wk.picks[i * PICKS_PER_WEEK + c])
        if (j >= 0) { sum[i] += share[j]; cnt[i]++ }
      }
    })
    return Float64Array.from(sum, (v, i) => (cnt[i] ? v / cnt[i] : NaN))
  })
}

// The cohort for week index k: entries with picks that week, ranked by
// season points (or recent points) before it, or the reader's starred list.
function cohortFor(s, k, key, starred) {
  const def = COHORTS[key]
  const pr = priorTo(s, k)
  const g = s.graded[k]
  let list = Array.from({ length: s.n }, (_, i) => i).filter(i => g.played[i])
  if (def.by === 'starred') return list.filter(i => starred.has(s.names[i])).sort((a, b) => pr.cum[b] - pr.cum[a])
  const key2 = def.by === 'hot' ? pr.hot : pr.cum
  list.sort((a, b) => key2[b] - key2[a] || pr.cum[b] - pr.cum[a] || s.names[a].localeCompare(s.names[b]))
  return list.slice(0, def.k)
}

// Five sides a group would play: most-picked within the group, ties to the
// side the whole field liked more.
function groupCard(wk, members, s) {
  const count = new Array(wk.card.length).fill(0)
  for (const i of members) for (const j of entryPicks(wk, i)) count[j]++
  const order = wk.card.map((_, j) => j).sort((a, b) => count[b] - count[a] || wk.card[b].picks - wk.card[a].picks || wk.card[a].rot - wk.card[b].rot)
  return { count, order, five: order.slice(0, PICKS_PER_WEEK) }
}

// ── 1. who to follow this week ────────────────────────────────────────────

// The group whose consensus would have scored most this season if copied
// every week (ties go to the bigger group: less noise).
const FOLLOWABLE = ['top10', 'top25', 'top100', 'hot25']
function recommended(s) {
  const b = backtest(s)
  if (!b.weeks.length) return { key: 'top25', why: null, b }
  const cands = b.out.filter(o => FOLLOWABLE.includes(o.key))
  const best = cands.reduce((a, o) => (o.total > a.total || (o.total === a.total && COHORTS[o.key].k > COHORTS[a.key].k) ? o : a))
  return { key: best.key, why: best, b }
}

function followThisWeek(s, p, starred, limit) {
  const weeks = s.d.weeks.map((wk, k) => ({ wk, k })).filter(x => x.wk.picks)
  if (!weeks.length) return '<div class="view-head"><h2>Who to follow</h2></div><p class="muted">No picks posted yet.</p>'
  const sel = weeks.find(x => String(x.wk.week) === p.w) ?? weeks.at(-1)
  const { wk, k } = sel
  const rec = recommended(s)
  const cohortKey = COHORTS[p.c] ? p.c : rec.key
  const isRec = cohortKey === rec.key
  const pr = priorTo(s, k)
  const members = cohortFor(s, k, cohortKey, starred)
  const played = s.entriesPlayed(k)
  const g = s.graded[k]
  const crowd = crowdShare(s)
  const per = persistence(s)

  const weekSel = `<select data-param="w" aria-label="Week">${weeks.map(x => `<option value="${x.wk.week}"${x === sel ? ' selected' : ''}>Week ${x.wk.week}</option>`).join('')}</select>`
  const seg = Object.entries(COHORTS).map(([key, d]) => `<button data-go='{"c":"${key === rec.key ? '' : key}"}' aria-pressed="${cohortKey === key}">${d.label}${key === rec.key ? ' <em>best</em>' : ''}${key === 'starred' && starred.size ? ` <em>${starred.size}</em>` : ''}</button>`).join('')
  const who = cohortKey === 'hot25' ? `the hottest 25 (most points in weeks ${pr.hotFrom}–${pr.hotTo})`
    : cohortKey === 'starred' ? 'your follows (★)'
    : `the season's ${COHORTS[cohortKey].label.toLowerCase()}`

  // why this group: its replayed record this season
  const w = rec.why
  const fade = rec.b.out.find(o => o.key === 'fade')
  const why = !w ? `No finished weeks before week ${wk.week} yet, so there's no track record to choose by: showing the top 25 so far.`
    : isRec
      ? `Copying the 5 sides ${who} picked most has been the best way to follow anyone this season: <b>${fmtPts(w.total)} pts</b> over weeks ${rec.b.weeks[0]}–${rec.b.weeks.at(-1)}, which would rank ${fmt.format(w.rank)} of ${fmt.format(rec.b.field)} (the average entry: ${fmtPts(rec.b.fieldAvg)}).${fade && fade.total > w.total ? ` Fading the field (its 5 least-picked sides) did a bit better, ${fmtPts(fade.total)}.` : ''}`
      : `You're looking at ${who}. The best group to follow this season is the ${COHORTS[rec.key].label} (${fmtPts(w.total)} pts if copied weekly). <button class="link accent" data-go='{"c":""}'>Show it</button>`
  const top10 = per?.groups[1]
  const caution = per && top10 && Math.abs(top10.hit - per.fieldHit) < 0.015
    ? `<p class="caution">Keep expectations low: this season, early leaders haven't kept an edge (top 10% after week ${per.A[1]} hit ${fmtPct(top10.hit, 1)} afterward vs ${fmtPct(per.fieldHit, 1)} for everyone).</p>` : ''

  if (!members.length) {
    return `<div class="view-head"><div><h2>Who to follow · week ${wk.week}</h2></div>${weekSel}</div>
      <div class="controls"><span class="muted">Other groups</span><div class="seg small" role="group">${seg}</div></div>
      <div class="card"><p class="muted">${cohortKey === 'starred' ? 'You haven’t starred anyone this season. Star (★) entries below or in Standings to build your own follow list.' : 'Nobody to show yet.'}</p></div>`
      + memberTable(s, k, wk, topOf(s, k), pr, crowd, g, starred, limit, 'Season leaders')
  }

  const gc = groupCard(wk, members, s)
  const five = gc.five.map(j => ({ c: wk.card[j], share: gc.count[j] / members.length }))
  const live = five.reduce((a, { c }) => a + (c.status === 'win' || c.status === 'covering' ? 1 : c.status === 'push' || c.status === 'level' ? 0.5 : 0), 0)
  const decided = five.filter(({ c }) => ['win', 'loss', 'push'].includes(c.status)).length
  const started = five.filter(({ c }) => c.status !== 'pending').length
  const chips = five.map(({ c, share }) => `<div class="play s-${c.status}" ${tip(`${c.team} ${fmtLine(c.line)}${c.opp ? ` ${c.home ? 'vs' : '@'} ${c.opp}` : ''}: ${STATUS_TEXT[c.status]}${c.score != null ? ` (${c.score}-${c.oppScore})` : ''}`)}>
      ${c.logo ? `<img src="${esc(c.logo)}" alt="" onerror="this.remove()">` : ''}
      <b>${esc(c.abbr)} ${fmtLine(c.line)}</b>
      <small>${fmtPct(share)} of them · ${fmtPct(c.picks / played)} of field</small>
      <em>${c.status === 'pending' ? 'not started' : STATUS_TEXT[c.status]}</em>
    </div>`).join('')

  const rows = gc.order.filter(j => gc.count[j] > 0).slice(0, 10).map((j, n) => {
    const c = wk.card[j]
    const mine = gc.count[j] / members.length
    const field = played ? c.picks / played : 0
    return `<div class="frow${n < PICKS_PER_WEEK ? ' five' : ''}" ${tip(`${c.team} ${fmtLine(c.line)}: ${gc.count[j]} of ${members.length} in this group (${fmtPct(mine)}) vs ${fmtPct(field)} of all ${fmt.format(played)} entries · ${STATUS_TEXT[c.status]}`)}>
      <span class="pick s-${c.status}">${esc(c.abbr)} ${fmtLine(c.line)}</span>
      <span class="ftrack"><i class="fgroup" style="width:${(mine * 100).toFixed(1)}%"></i><i class="ffield" style="left:${(field * 100).toFixed(1)}%"></i></span>
      <span class="fval"><b>${fmtPct(mine)}</b> <small>field ${fmtPct(field)}</small></span>
    </div>`
  }).join('')

  return `
    <section class="hero">
      <div class="hero-top"><small class="muted">Week ${wk.week} · Million ${esc(s.key)}</small>${weekSel}</div>
      <h2>Follow ${cohortKey === 'starred' ? 'your ★ list' : `the ${esc(COHORTS[cohortKey].label)}`}</h2>
      <p class="why">${why}</p>
      ${caution}
      <h3>Play these 5 <small class="muted">${started ? `${fmtPts(live)} pts so far · ${decided} of 5 final${started > decided ? ', live as if final' : ''}` : 'none started yet'}</small></h3>
      <div class="plays">${chips}</div>
      <div class="controls"><span class="muted">Other groups</span><div class="seg small" role="group" aria-label="Group">${seg}</div></div>
    </section>
    ${memberTable(s, k, wk, members, pr, crowd, g, starred, limit, `Follow these ${fmt.format(members.length)}`)}
    <section class="card">
      <h3>How they split this week <small class="muted">bar = share of this group · tick = share of all entries · top 5 highlighted</small></h3>
      <div class="frows">${rows}</div>
    </section>`
}

const topOf = (s, k) => cohortFor(s, k, 'top100', new Set())

function memberTable(s, k, wk, members, pr, crowd, g, starred, limit, title) {
  const rows = members.slice(0, limit).map(i => {
    const decided = pr.w[i] + pr.l[i]
    const picks = entryPicks(wk, i).map(j => { const c = wk.card[j]; return `<span class="pick s-${c.status}" ${tip(`${c.team} ${fmtLine(c.line)}: ${STATUS_TEXT[c.status]}`)}>${esc(c.abbr)} ${fmtLine(c.line)}</span>` }).join('')
    const star = starred.has(s.names[i])
    return `<div class="mrow${star ? ' starred' : ''}">
      <div class="rank">${rankText(pr.rank[i], pr.tie[i])}</div>
      <button class="star" data-star="${esc(s.names[i])}" aria-pressed="${star}" title="${star ? 'Unfollow' : 'Follow'}">★</button>
      <button class="name link" data-entry="${esc(s.names[i])}">${esc(s.names[i])}</button>
      <div class="mstats">
        <div class="num">${fmtPts(pr.cum[i])}<small>${decided ? fmtPct(pr.w[i] / decided) : '–'} hit</small></div>
        <div class="num">${fmtPts(pr.hot[i])}<small>last ${HOT_WEEKS}</small></div>
        <div class="num">${fmtPct(crowd[i])}<small>crowd</small></div>
      </div>
      <div class="picks">${picks}</div>
      <div class="score"><b>${fmtPts(g.live[i])}</b><small>${record(g.w[i], g.l[i], g.p[i])}</small></div>
    </div>`
  }).join('')
  const more = members.length > limit ? `<button class="btn" data-more>Show more <span class="muted">${fmt.format(limit)} of ${fmt.format(members.length)}</span></button>` : ''
  return `<h3>${esc(title)} <small class="muted">ranked by season points before this week · ★ adds to “My follows” for this season · crowd = average share of the field on their picks (lower = more contrarian)</small></h3>
    <div class="table"><div class="mrow head"><div>Rank</div><div></div><div>Entry</div><div class="mstats"><div class="num">Season</div><div class="num">Hot</div><div class="num">Crowd</div></div><div>Week ${wk.week} picks</div><div class="score">Wk pts</div></div>${rows}</div>${more}`
}

// ── 2. would following have paid this season? ─────────────────────────────

function backtest(s) {
  return s._m('backtest', () => {
    const weeks = s.d.weeks.map((wk, k) => ({ wk, k })).filter(x => isFinal(x.wk) && x.wk.picks && x.wk.card.length)
    const strategies = [
      { key: 'leader', label: 'Copy the season leader', pick: (wk, k) => groupCard(wk, cohortFor(s, k, 'top10', new Set()).slice(0, 1), s).five },
      { key: 'top10', label: 'Top 10 consensus', pick: (wk, k) => groupCard(wk, cohortFor(s, k, 'top10', new Set()), s).five },
      { key: 'top25', label: 'Top 25 consensus', pick: (wk, k) => groupCard(wk, cohortFor(s, k, 'top25', new Set()), s).five },
      { key: 'top100', label: 'Top 100 consensus', pick: (wk, k) => groupCard(wk, cohortFor(s, k, 'top100', new Set()), s).five },
      { key: 'hot25', label: `Hot 25 consensus (last ${HOT_WEEKS} wks)`, pick: (wk, k) => groupCard(wk, cohortFor(s, k, 'hot25', new Set()), s).five },
      { key: 'field', label: 'Whole field consensus', pick: wk => wk.card.map((_, j) => j).sort((a, b) => wk.card[b].picks - wk.card[a].picks).slice(0, PICKS_PER_WEEK) },
      { key: 'fade', label: 'Least-picked 5 (fade the field)', pick: wk => wk.card.map((_, j) => j).filter(j => coverOf(wk.card[j].status) != null).sort((a, b) => wk.card[a].picks - wk.card[b].picks).slice(0, PICKS_PER_WEEK) },
    ]
    // start once there is a ranking to follow: skip the first finished week
    const scored = weeks.filter(x => priorTo(s, x.k).weeks > 0)
    const out = strategies.map(st => {
      const per = scored.map(({ wk, k }) => ({ week: wk.week, pts: st.pick(wk, k).reduce((a, j) => a + (coverOf(wk.card[j].status) ?? 0), 0) }))
      return { ...st, per, total: per.reduce((a, x) => a + x.pts, 0) }
    })
    // where each would rank among real entries over the same weeks
    const n = s.n
    const tot = new Float64Array(n)
    let fieldSum = 0, fieldCnt = 0
    for (const { k } of scored) { const g = s.graded[k]; for (let i = 0; i < n; i++) if (g.played[i]) { tot[i] += g.pts[i]; fieldSum += g.pts[i]; fieldCnt++ } }
    const active = Array.from({ length: n }, (_, i) => i).filter(i => tot[i] > 0 || scored.some(({ k }) => s.graded[k].played[i]))
    for (const o of out) o.rank = active.filter(i => tot[i] > o.total).length + 1
    return { out, weeks: scored.map(x => x.wk.week), field: active.length, fieldAvg: fieldCnt ? (fieldSum / fieldCnt) * scored.length : 0 }
  })
}

function backtestSection(s) {
  const b = backtest(s)
  if (!b.weeks.length) return ''
  const best = b.out.reduce((a, x) => (x.total > a.total ? x : a))
  const rows = b.out.map(o => `<div class="brow${o === best ? ' best' : ''}">
      <span>${esc(o.label)}</span>
      <span class="num"><b>${fmtPts(o.total)}</b><small>${(o.total / b.weeks.length).toFixed(2)}/wk</small></span>
      <span class="num">${fmt.format(o.rank)}<small>top ${Math.max(1, Math.round((o.rank / b.field) * 100))}%</small></span>
      <span class="strip">${o.per.map(x => `<i class="cell" style="background:${heat(x.pts)}" ${tip(`Week ${x.week}: ${fmtPts(x.pts)} of 5`)}></i>`).join('')}</span>
    </div>`).join('')
  return `<section class="card">
    <h3 id="trust">How much to trust this: would following have paid this season?</h3>
    <p class="muted">Each week ${b.weeks[0]}–${b.weeks.at(-1)}, play the 5 sides a group picked most, choosing the group from standings before that week. The average entry scored ${fmtPts(b.fieldAvg)} over these ${b.weeks.length} weeks; a coin flip scores ${fmtPts(2.5 * b.weeks.length)}.</p>
    <div class="ttable"><div class="brow head"><span>Copy…</span><span class="num">Points</span><span class="num">Would rank</span><span>By week (0 → 5)</span></div>${rows}</div>
  </section>`
}

// ── 3. do early leaders keep winning? ─────────────────────────────────────

function persistence(s) {
  return s._m('persist', () => {
    const fin = s.d.weeks.map((wk, k) => ({ wk, k })).filter(x => isFinal(x.wk))
    if (fin.length < 4) return null
    const half = Math.floor(fin.length / 2)
    const A = fin.slice(0, half), B = fin.slice(half)
    const n = s.n
    const a = new Float64Array(n), bw = new Int32Array(n), bl = new Int32Array(n), bp = new Float64Array(n)
    const all = i => fin.every(({ k }) => s.graded[k].played[i])
    const ids = []
    for (let i = 0; i < n; i++) {
      if (!all(i)) continue
      ids.push(i)
      for (const { k } of A) a[i] += s.graded[k].pts[i]
      for (const { k } of B) { const g = s.graded[k]; bp[i] += g.pts[i]; bw[i] += g.w[i]; bl[i] += g.l[i] }
    }
    ids.sort((x, y) => a[y] - a[x])
    const N = ids.length
    const groups = [['Top 1%', 0, 0.01], ['Top 10%', 0, 0.1], ['Top 25%', 0, 0.25], ['Middle 50%', 0.25, 0.75], ['Bottom 25%', 0.75, 1]].map(([label, lo, hi]) => {
      const g = ids.slice(Math.floor(N * lo), Math.max(Math.floor(N * lo) + 1, Math.floor(N * hi)))
      const w = g.reduce((x, i) => x + bw[i], 0), l = g.reduce((x, i) => x + bl[i], 0)
      return { label, n: g.length, hit: w + l ? w / (w + l) : NaN, ptsWk: g.reduce((x, i) => x + bp[i], 0) / g.length / B.length, firstWk: g.reduce((x, i) => x + a[i], 0) / g.length / A.length }
    })
    const w = ids.reduce((x, i) => x + bw[i], 0), l = ids.reduce((x, i) => x + bl[i], 0)
    return { A: [A[0].wk.week, A.at(-1).wk.week], B: [B[0].wk.week, B.at(-1).wk.week], N, groups, fieldHit: w + l ? w / (w + l) : NaN }
  })
}

function persistenceSection(s) {
  const r = persistence(s)
  if (!r) return '<section class="card"><h3>Do early leaders keep winning?</h3><p class="muted">Needs at least 4 finished weeks.</p></section>'
  const top10 = r.groups[1]
  const edge = top10.hit - r.fieldHit
  const verdict = Math.abs(edge) < 0.015
    ? `The top 10% after weeks ${r.A[0]}–${r.A[1]} hit ${fmtPct(top10.hit, 1)} afterward, about the same as everyone (${fmtPct(r.fieldHit, 1)}). This season, a strong start hasn't predicted the rest: treat the standings as mostly luck and don't expect followed picks to beat a coin flip.`
    : edge > 0
      ? `The top 10% after weeks ${r.A[0]}–${r.A[1]} kept an edge afterward: ${fmtPct(top10.hit, 1)} vs ${fmtPct(r.fieldHit, 1)} for everyone. Some of the early lead looks like skill this season.`
      : `The top 10% after weeks ${r.A[0]}–${r.A[1]} did worse afterward (${fmtPct(top10.hit, 1)} vs ${fmtPct(r.fieldHit, 1)}). Early leaders fell back toward the pack.`
  return `<section class="card">
    <h3>Do early leaders keep winning?</h3>
    <p class="muted">Entries who played every finished week (${fmt.format(r.N)}), grouped by points in weeks ${r.A[0]}–${r.A[1]}, then graded on weeks ${r.B[0]}–${r.B[1]}.</p>
    ${hbars(r.groups.map(g => ({ label: g.label, value: g.hit, text: `${fmtPct(g.hit, 1)} · ${g.ptsWk.toFixed(2)} pts/wk`, tip: `${g.label} in weeks ${r.A[0]}–${r.A[1]} (${fmt.format(g.n)} entries, ${g.firstWk.toFixed(2)} pts/wk then): ${fmtPct(g.hit, 1)} hit, ${g.ptsWk.toFixed(2)} pts/wk in weeks ${r.B[0]}–${r.B[1]}` })), { lo: 0.4, hi: 0.6, refLabel: '50%' })}
    <p class="verdict">${verdict}</p>
  </section>`
}

// ── 4. field + game trends (collapsed; not per picker) ────────────────────

const SHARE_BUCKETS = [[0, 0.05, 'Under 5% of entries'], [0.05, 0.1, '5–10%'], [0.1, 0.2, '10–20%'], [0.2, 0.3, '20–30%'], [0.3, 1.01, '30% or more']]
const LINE_BUCKETS = [[0.5, 3, '½ to 3'], [3.5, 6.5, '3½ to 6½'], [7, 9.5, '7 to 9½'], [10, 99, '10 or more']]

function trends(s, sort) {
  const t = s._m('trends', () => {
    const n = s.n
    const done = s.d.weeks.map((wk, k) => ({ wk, k })).filter(x => isFinal(x.wk))
    const perWeek = done.map(({ wk, k }) => {
      const g = s.graded[k]
      let cnt = 0, sum = 0
      const dist = new Array(11).fill(0)
      for (let i = 0; i < n; i++) if (g.played[i]) { cnt++; sum += g.pts[i]; dist[Math.round(g.pts[i] * 2)]++ }
      return { week: wk.week, cnt, avg: cnt ? sum / cnt : 0, dist }
    })
    const sides = [], games = []
    for (const { wk, k } of done) {
      if (!wk.card.length) continue
      const played = s.entriesPlayed(k)
      for (const gm of wk.games) { const [a, b] = gm.sides.map(j => wk.card[j]); if (coverOf(a.status) != null) games.push({ a, b }) }
      wk.card.forEach(c => { const cv = coverOf(c.status); if (cv != null) sides.push({ abbr: c.abbr, line: c.line, home: c.home, picks: c.picks, share: played ? c.picks / played : 0, cover: cv }) })
    }
    const avg = b => (b.length ? b.reduce((a, x) => a + x.cover, 0) / b.length : NaN)
    const buckets = SHARE_BUCKETS.map(([lo, hi, label]) => { const b = sides.filter(x => x.share >= lo && x.share < hi); return { label, n: b.length, cover: avg(b) } })
    const allPicks = sides.reduce((a, x) => a + x.picks, 0)
    const situ = [['Home underdogs', x => x.line > 0 && x.home], ['Road underdogs', x => x.line > 0 && !x.home], ['Home favorites', x => x.line < 0 && x.home], ['Road favorites', x => x.line < 0 && !x.home]]
      .map(([label, f]) => { const b = sides.filter(f); return { label, n: b.length, cover: avg(b), picks: b.reduce((a, x) => a + x.picks, 0) } })
    const dogGames = games.map(({ a, b }) => (a.line > 0 ? [a, b] : b.line > 0 ? [b, a] : null)).filter(Boolean)
      .map(([dog, fav]) => ({ line: dog.line, cover: coverOf(dog.status), share: dog.picks + fav.picks ? dog.picks / (dog.picks + fav.picks) : NaN }))
    const lines = LINE_BUCKETS.map(([lo, hi, label]) => { const b = dogGames.filter(x => x.line >= lo && x.line <= hi); const sh = b.map(x => x.share).filter(Number.isFinite); return { label, n: b.length, cover: avg(b), dogShare: sh.length ? sh.reduce((a, v) => a + v, 0) / sh.length : NaN } })
    const teams = new Map()
    for (const x of sides) {
      const tm = teams.get(x.abbr) ?? { abbr: x.abbr, w: 0, l: 0, p: 0, picks: 0, pts: 0 }
      if (x.cover === 1) tm.w++; else if (x.cover === 0) tm.l++; else tm.p++
      tm.picks += x.picks; tm.pts += x.picks * x.cover
      teams.set(x.abbr, tm)
    }
    const teamList = [...teams.values()].map(tm => ({ ...tm, cover: tm.w + tm.l ? tm.w / (tm.w + tm.l) : NaN, yield: tm.picks ? tm.pts / tm.picks : NaN }))
    return { perWeek, buckets, situ, lines, teamList, allPicks, sides: sides.length }
  })
  if (!t.perWeek.length) return ''
  const weekBars = vbars(t.perWeek.map(w => ({ label: String(w.week), value: w.avg, tip: `Week ${w.week}: average ${w.avg.toFixed(2)} pts · ${fmt.format(w.dist[10])} perfect 5-0` })), { max: 5, ref: { value: 2.5, label: 'coin flip 2.5' }, format: v => v.toFixed(2) })
  const teams = [...t.teamList].sort(sort === 'picks' ? (x, y) => y.picks - x.picks : sort === 'yield' ? (x, y) => y.yield - x.yield : (x, y) => y.cover - x.cover || y.w - x.w)
  const sortBtn = (k, label) => `<button data-go='{"o":"${k === 'cover' ? '' : k}"}' aria-pressed="${sort === k}">${label}</button>`
  return `<details class="card trends"${sort !== 'cover' ? ' open' : ''}>
    <summary><h3>Field &amp; game trends <small class="muted">the whole field, not individual pickers</small></h3></summary>
    <h4>Average points per entry, by week</h4>${weekBars}
    <h4>Cover rate by how popular a side was</h4>
    ${hbars(t.buckets.map(b => ({ label: b.label, value: b.cover, text: `${fmtPct(b.cover, 1)} · ${fmt.format(b.n)} sides`, tip: `${b.label}: ${fmt.format(b.n)} sides covered ${fmtPct(b.cover, 1)}` })))}
    <h4>Favorites, underdogs, home and road</h4>
    <div class="stats">${t.situ.map(x => `<div class="stat"><small>${x.label}</small><b>${fmtPct(x.cover, 1)}</b><em>covered · ${fmt.format(x.n)} sides · ${fmtPct(x.picks / t.allPicks)} of picks</em></div>`).join('')}</div>
    <div class="ttable"><div class="trow head"><span>Dog getting</span><span class="num">Games</span><span class="num">Dog covered</span><span class="num">Field on the dog</span><span></span></div>${t.lines.map(x => `<div class="trow"><span>${x.label}</span><span class="num">${fmt.format(x.n)}</span><span class="num">${fmtPct(x.cover, 1)}</span><span class="num">${fmtPct(x.dogShare)}</span><span></span></div>`).join('')}</div>
    <h4>Teams against the contest line</h4>
    <div class="seg small" role="group" aria-label="Sort teams">${sortBtn('cover', 'Cover %')}${sortBtn('picks', 'Most picked')}${sortBtn('yield', 'Points per pick')}</div>
    <div class="ttable"><div class="trow team head"><span>Team</span><span class="num">ATS</span><span class="num">Cover %</span><span class="num">Picks</span><span class="num">Pts/pick</span><span></span></div>${teams.map(tm => `<div class="trow team"><span>${esc(tm.abbr)}</span><span class="num">${record(tm.w, tm.l, tm.p)}</span><span class="num">${fmtPct(tm.cover)}</span><span class="num">${fmt.format(tm.picks)}</span><span class="num">${tm.yield.toFixed(2)}</span><span></span></div>`).join('')}</div>
  </details>`
}

export function render({ st, season: s, starred, limit }) {
  // the group list starts at 25 rows so the sections below stay in reach
  return followThisWeek(s, st.p, starred, limit - 75)
    + backtestSection(s)
    + persistenceSection(s)
    + trends(s, st.p.o ?? 'cover')
}
