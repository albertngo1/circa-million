// Season (or quarter) standings: every entry's total, record and week-by-week
// points, or the same rolled up by player.

import { esc, fmt, fmtPts, fmtPct, record, tip, rankText, heat } from './util.js'
import { playerOf } from './grade.js'

const RANGES = ['season', 'Q1', 'Q2', 'Q3', 'Q4']

export function render({ st, season: s, starred, limit }) {
  const p = st.p
  const range = RANGES.includes(p.r) ? p.r : 'season'
  const mode = p.m === 'players' ? 'players' : 'entries'
  const t = s.totals(range)
  const q = (p.q ?? '').trim().toLowerCase()
  const weeksIn = t.ks.map(k => s.d.weeks[k])
  const through = weeksIn.at(-1)?.week
  const availableQ = RANGES.filter(r => r === 'season' || s.weekIdxIn(r).length)

  const lead = t.order[0]
  const field = t.order.length
  let fieldPts = 0, fieldWeeks = 0, perfect = 0
  for (const k of t.ks) {
    const g = s.graded[k]
    if (!s.d.weeks[k].final) continue
    for (let i = 0; i < s.n; i++) if (g.played[i]) { fieldPts += g.pts[i]; fieldWeeks++; if (g.pts[i] === 5) perfect++ }
  }

  const head = `
    <div class="view-head">
      <div>
        <h2>Million ${esc(s.key)} ${range === 'season' ? 'standings' : `${range} standings`}</h2>
        <p class="muted">${through ? `Weeks ${s.range(range)[0]}–${through}${t.live ? ' · live games count as if final' : ''}` : 'No weeks played yet'} · ${fmt.format(field)} entries</p>
      </div>
    </div>
    <div class="stats">
      ${lead != null ? `<button class="stat clickable" data-entry="${esc(s.names[lead])}"><small>Leader</small><b>${fmtPts(t.pts[lead])}</b><em>${esc(s.names[lead])}${t.tie[lead] ? ' + ties' : ''}</em></button>` : ''}
      <div class="stat"><small>Avg points / week</small><b>${fieldWeeks ? (fieldPts / fieldWeeks).toFixed(2) : '–'}</b><em>coin flip ≈ 2.5</em></div>
      <div class="stat"><small>Perfect 5-0 weeks</small><b>${fmt.format(perfect)}</b><em>${fieldWeeks ? fmtPct(perfect / fieldWeeks, 1) : ''} of entry-weeks</em></div>
      <div class="stat"><small>Players</small><b>${fmt.format(s.players(range).length)}</b><em>entries grouped by name</em></div>
    </div>
    <div class="controls">
      <div class="seg" role="group" aria-label="Range">
        ${availableQ.map(r => `<button data-go='{"r":"${r === 'season' ? '' : r}"}' aria-pressed="${r === range}">${r === 'season' ? 'Season' : r}</button>`).join('')}
      </div>
      <div class="seg" role="group" aria-label="Group">
        <button data-go='{"m":""}' aria-pressed="${mode === 'entries'}">Entries</button>
        <button data-go='{"m":"players"}' aria-pressed="${mode === 'players'}">Players</button>
      </div>
      ${mode === 'entries' ? `<div class="seg" role="group" aria-label="Filter">
        <button data-go='{"f":""}' aria-pressed="${p.f !== 'starred'}">All</button>
        <button data-go='{"f":"starred"}' aria-pressed="${p.f === 'starred'}">★ Starred${starred.size ? ` <em>${starred.size}</em>` : ''}</button>
      </div>` : ''}
      <input type="search" data-search placeholder="Find an entry or player" value="${esc(p.q ?? '')}" autocomplete="off" spellcheck="false">
    </div>`

  return head + (mode === 'players' ? players(s, range, q, limit) : entries(s, t, weeksIn, q, p.f === 'starred', starred, limit))
}

function entries(s, t, weeksIn, q, onlyStarred, starred, limit) {
  let list = Array.from(t.order)
  if (onlyStarred) list = list.filter(i => starred.has(s.names[i]))
  if (q) list = list.filter(i => s.names[i].toLowerCase().includes(q))
  if (!list.length) return `<div class="table"><div class="empty muted">${onlyStarred && !starred.size ? 'Star an entry (★) to follow it here.' : 'No entries match.'}</div></div>`

  const legend = `<div class="legend muted">Weekly points <span class="heat-scale">${[0, 1, 2, 3, 4, 5].map(v => `<i style="background:${heat(v)}"></i>`).join('')}</span> 0 → 5 · dashed = in progress · blank = no picks</div>`
  const rows = list.slice(0, limit).map(i => {
    const move = t.prevRank[i] && t.ks.length > 1 ? t.prevRank[i] - t.rank[i] : 0
    const decided = t.w[i] + t.l[i]
    const cells = t.ks.map((k, j) => {
      const g = s.graded[k], wk = weeksIn[j]
      if (!g.played[i]) return `<i class="cell none" ${tip(`Week ${wk.week}: no picks`)}></i>`
      const open = !wk.final && wk.card.length
      return `<i class="cell${open ? ' open' : ''}" style="background:${heat(g.live[i])}" ${tip(`Week ${wk.week}: ${fmtPts(g.live[i])} pts (${record(g.w[i], g.l[i], g.p[i])})${open ? ' so far' : ''}`)}></i>`
    }).join('')
    const star = starred.has(s.names[i])
    return `<div class="srow${star ? ' starred' : ''}">
      <div class="rank">${rankText(t.rank[i], t.tie[i])}${move ? `<small class="${move > 0 ? 'up' : 'dn'}">${move > 0 ? '▲' : '▼'}${fmt.format(Math.abs(move))}</small>` : ''}</div>
      <button class="star" data-star="${esc(s.names[i])}" aria-pressed="${star}" title="${star ? 'Unstar' : 'Star'}">★</button>
      <button class="name link" data-entry="${esc(s.names[i])}">${esc(s.names[i])}</button>
      <div class="pts"><b>${fmtPts(t.pts[i])}</b><small>${record(t.w[i], t.l[i], t.p[i])} · ${decided ? fmtPct(t.w[i] / decided) : '–'}</small></div>
      <div class="strip">${cells}</div>
    </div>`
  }).join('')
  const more = list.length > limit ? `<button class="btn" data-more>Show more <span class="muted">${fmt.format(limit)} of ${fmt.format(list.length)}</span></button>` : ''
  return `${legend}<div class="table">
    <div class="srow head"><div>Rank</div><div></div><div>Entry</div><div class="pts">Pts · W-L-P · hit %</div><div>By week</div></div>
    ${rows}</div>${more}`
}

function players(s, range, q, limit) {
  let list = s.players(range)
  if (q) list = list.filter(g => g.player.toLowerCase().includes(q) || g.entries.some(i => s.names[i].toLowerCase().includes(q)))
  if (!list.length) return '<div class="table"><div class="empty muted">No players match.</div></div>'
  const t = s.totals(range)
  const rows = list.slice(0, limit).map(g => `<div class="prow">
      <div class="rank">${rankText(g.bestRank, g.bestTie)}</div>
      <button class="name link" data-go='${esc(JSON.stringify({ m: '', q: g.player }))}'>${esc(g.player)}</button>
      <div class="num">${g.entries.length}</div>
      <div class="pts"><b>${fmtPts(g.best)}</b><small>avg ${g.avg.toFixed(1)}</small></div>
      <div class="dots">${g.entries.slice(0, 12).map(i => `<i ${tip(`${s.names[i]}: ${fmtPts(t.pts[i])} pts, rank ${rankText(t.rank[i], t.tie[i])}`)} style="background:${heat(Math.min(5, Math.max(0, (t.pts[i] / Math.max(1, t.pts[t.order[0]])) * 5)))}"></i>`).join('')}${g.entries.length > 12 ? `<em>+${g.entries.length - 12}</em>` : ''}</div>
    </div>`).join('')
  const more = list.length > limit ? `<button class="btn" data-more>Show more <span class="muted">${fmt.format(limit)} of ${fmt.format(list.length)}</span></button>` : ''
  return `<p class="muted note">A player is every entry sharing a name before the “-N”. Ranked by their best entry; click a player to see all their entries.</p>
    <div class="table"><div class="prow head"><div>Best rank</div><div>Player</div><div class="num">Entries</div><div class="pts">Best · avg</div><div>Each entry vs the leader</div></div>${rows}</div>${more}`
}

export { playerOf }
