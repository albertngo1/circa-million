// All-time: every player (entry name minus "-N") across every season, by how
// their best entry finished relative to the field.

import { esc, fmt, fmtPts, tip, heat } from './util.js'

const SORTS = { best: 'Best finish', avg: 'Most consistent', top1: 'Top-1% finishes', seasons: 'Most seasons' }
const MIN_SEASONS_FOR_AVG = 3

const topPct = pct => (pct <= 0.01 ? `top ${Math.max(0.1, pct * 100).toFixed(1)}%` : `top ${Math.ceil(pct * 100)}%`)

function derive(at) {
  if (at._players) return at._players
  const field = at.seasons.map(s => s.entries)
  at._players = at.players.map(([player, rows]) => {
    const pcts = rows.map(([si, , , rank]) => rank / field[si])
    const bestK = pcts.indexOf(Math.min(...pcts))
    return {
      player, rows,
      seasons: rows.length,
      entries: rows.reduce((a, r) => a + r[1], 0),
      best: pcts[bestK], bestRow: rows[bestK],
      avg: pcts.reduce((a, v) => a + v, 0) / pcts.length,
      top1: pcts.filter(p => p <= 0.01).length,
      wins: rows.filter(r => r[3] === 1 && at.seasons[r[0]].complete).length,
    }
  })
  return at._players
}

export function render({ st, limit }) {
  const at = st.alltime
  const p = st.p
  const sort = SORTS[p.o] ? p.o : 'best'
  const q = (p.q ?? '').trim().toLowerCase()
  let list = derive(at)
  if (sort === 'avg') list = list.filter(x => x.seasons >= MIN_SEASONS_FOR_AVG)
  if (q) list = list.filter(x => x.player.toLowerCase().includes(q))
  const cmp = {
    best: (a, b) => a.best - b.best || a.avg - b.avg,
    avg: (a, b) => a.avg - b.avg,
    top1: (a, b) => b.top1 - a.top1 || a.avg - b.avg,
    seasons: (a, b) => b.seasons - a.seasons || a.avg - b.avg,
  }[sort]
  list = [...list].sort(cmp)

  const oldestFirst = at.seasons.map((s, si) => ({ ...s, si })).reverse()
  const cards = st.index.seasons.map(s => `<button class="stat clickable" data-go='${esc(JSON.stringify({ _tab: 'standings', s: s.season, q: '', m: '' }))}'>
      <small>Million ${esc(s.season)} · ${s.nflYear}${s.complete ? '' : ` · thru wk ${s.lastFinalWeek}`}</small>
      <b>${s.leader ? fmtPts(s.leader.pts) : '–'}</b>
      <em>${s.leader ? esc(s.leader.name) : ''} · ${fmt.format(s.entries)} entries</em></button>`).join('')

  const rows = list.slice(0, limit).map((x, n) => {
    const cells = oldestFirst.map(s => {
      const r = x.rows.find(row => row[0] === s.si)
      if (!r) return `<i class="cell none" ${tip(`Million ${s.season}: didn't play`)}></i>`
      const pct = r[3] / s.entries
      return `<i class="cell${s.complete ? '' : ' open'}" data-go='${esc(JSON.stringify({ _tab: 'standings', s: s.season, q: x.player, m: '' }))}' style="background:${heat(5 * (1 - pct))}" ${tip(`Million ${s.season} (${s.nflYear}): best entry ranked ${fmt.format(r[3])} of ${fmt.format(s.entries)} (${topPct(pct)}) with ${fmtPts(r[2])} pts${s.complete ? '' : ' so far'} · ${r[1]} ${r[1] === 1 ? 'entry' : 'entries'}`)}></i>`
    }).join('')
    const [bsi, , bpts, brank] = x.bestRow
    return `<div class="arow">
      <div class="rank">${n + 1}</div>
      <button class="name link" data-go='${esc(JSON.stringify({ _tab: 'standings', s: at.seasons[bsi].season, q: x.player, m: '' }))}'>${esc(x.player)}</button>
      <div class="num">${x.seasons}<small>${x.entries} ${x.entries === 1 ? 'entry' : 'entries'}</small></div>
      <div class="num">#${fmt.format(brank)}${brank === 1 && at.seasons[bsi].complete ? ' 🏆' : ''}<small>${esc(at.seasons[bsi].season)}${at.seasons[bsi].complete ? '' : ' so far'} · ${fmtPts(bpts)} pts · ${topPct(x.best)}</small></div>
      <div class="num">${topPct(x.avg)}<small>${x.top1 ? `${x.top1}× top 1%` : 'average'}</small></div>
      <div class="strip">${cells}</div>
    </div>`
  }).join('')
  const more = list.length > limit ? `<button class="btn" data-more>Show more <span class="muted">${fmt.format(limit)} of ${fmt.format(list.length)}</span></button>` : ''

  return `
    <div class="view-head"><div><h2>All-time</h2><p class="muted">${at.seasons.length} seasons · ${fmt.format(at.players.length)} players. A player is every entry sharing a name before the “-N”; each season counts their best entry.</p></div></div>
    <div class="stats seasons">${cards}</div>
    <div class="controls">
      <div class="seg" role="group" aria-label="Sort">${Object.entries(SORTS).map(([k, label]) => `<button data-go='{"o":"${k === 'best' ? '' : k}"}' aria-pressed="${sort === k}">${label}</button>`).join('')}</div>
      <input type="search" data-search placeholder="Find a player" value="${esc(p.q ?? '')}" autocomplete="off" spellcheck="false">
    </div>
    ${sort === 'avg' ? `<p class="muted note">Players with ${MIN_SEASONS_FOR_AVG}+ seasons, by their average finish.</p>` : ''}
    <div class="legend muted">Each season's best finish <span class="heat-scale">${[1, 2, 3, 4, 5].map(v => `<i style="background:${heat(v)}"></i>`).join('')}</span> bottom → top · columns ${oldestFirst.map(s => s.season).join(' · ')}</div>
    <div class="table">${list.length ? `<div class="arow head"><div>#</div><div>Player</div><div class="num">Seasons</div><div class="num">Best finish</div><div class="num">Avg finish</div><div>By season</div></div>${rows}` : '<div class="empty muted">No players match.</div>'}</div>
    ${more}`
}
