// Season by season: the only view that looks across seasons. Each season is
// summarized on its own terms, then lined up; players are matched across
// seasons by entry name minus "-N".

import { esc, fmt, fmtPts, fmtPct, tip, heat } from './util.js'
import { vbars } from './charts.js'

const SORTS = { best: 'Best finish', avg: 'Most consistent', top1: 'Top-1% finishes', seasons: 'Most seasons' }
const MIN_SEASONS_FOR_AVG = 3

const topPct = pct => (pct <= 0.01 ? `top ${Math.max(0.1, pct * 100).toFixed(1)}%` : `top ${Math.ceil(pct * 100)}%`)
const toSeason = (season, extra = {}) => esc(JSON.stringify({ _season: season, ...extra }))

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
    }
  })
  return at._players
}

function seasonTable(index) {
  const rows = index.seasons.map(s => {
    const x = s.stats ?? {}
    const weeks = s.complete ? `${s.lastFinalWeek}` : `${s.lastFinalWeek} of ${s.totalWeeks}`
    return `<div class="crow">
      <button class="name link" data-go='${toSeason(s.season)}'>Million ${esc(s.season)} <small class="muted">${s.nflYear}${s.complete ? '' : ' · in progress'}</small></button>
      <span class="num">${fmt.format(s.entries)}<small>${fmt.format(x.players ?? 0)} players</small></span>
      <span class="num">${weeks}</span>
      <span class="num">${s.leader ? fmtPts(s.leader.pts) : '–'}<small>${s.leader ? `${(s.leader.pts / Math.max(1, s.lastFinalWeek)).toFixed(2)}/wk` : ''}</small></span>
      <button class="link leader" data-go='${toSeason(s.season, { e: s.leader?.name })}'>${s.leader ? esc(s.leader.name) : ''}${s.complete ? ' 🏆' : ' <small class="muted">leading</small>'}</button>
      <span class="num">${x.avgPts?.toFixed(2) ?? '–'}</span>
      <span class="num">${fmtPct(x.hit, 1)}</span>
      <span class="num">${fmtPct(x.perfectRate, 1)}</span>
      <span class="num">${fmtPct(x.dogCover, 1)}<small>field took ${fmtPct(x.dogShare)}</small></span>
    </div>`
  }).join('')
  return `<div class="table ctable"><div class="crow head"><span>Season</span><span class="num">Entries</span><span class="num">Weeks</span><span class="num">Winner pts</span><span>Winner</span><span class="num">Avg entry / wk</span><span class="num">Picks hit</span><span class="num">5-0 weeks</span><span class="num">Dogs covered</span></div>${rows}</div>`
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
  const growth = vbars(oldestFirst.map(s => ({ label: s.season, value: s.entries, tip: `Million ${s.season} (${s.nflYear}): ${fmt.format(s.entries)} entries` })), { format: v => fmt.format(v), height: 110 })

  const rows = list.slice(0, limit).map((x, n) => {
    const cells = oldestFirst.map(s => {
      const r = x.rows.find(row => row[0] === s.si)
      if (!r) return `<i class="cell none" ${tip(`Million ${s.season}: didn't play`)}></i>`
      const pct = r[3] / s.entries
      return `<i class="cell${s.complete ? '' : ' open'}" data-go='${toSeason(s.season, { q: x.player })}' style="background:${heat(5 * (1 - pct))}" ${tip(`Million ${s.season} (${s.nflYear}): best entry ranked ${fmt.format(r[3])} of ${fmt.format(s.entries)} (${topPct(pct)}) with ${fmtPts(r[2])} pts${s.complete ? '' : ' so far'} · ${r[1]} ${r[1] === 1 ? 'entry' : 'entries'}`)}></i>`
    }).join('')
    const [bsi, , bpts, brank] = x.bestRow
    const bs = at.seasons[bsi]
    return `<div class="arow">
      <div class="rank">${n + 1}</div>
      <span class="name">${esc(x.player)}</span>
      <div class="num">${x.seasons}<small>${x.entries} ${x.entries === 1 ? 'entry' : 'entries'}</small></div>
      <div class="num">#${fmt.format(brank)}${brank === 1 && bs.complete ? ' 🏆' : ''}<small>${esc(bs.season)}${bs.complete ? '' : ' so far'} · ${fmtPts(bpts)} pts · ${topPct(x.best)}</small></div>
      <div class="num">${topPct(x.avg)}<small>${x.top1 ? `${x.top1}× top 1%` : 'average'}</small></div>
      <div class="strip">${cells}</div>
    </div>`
  }).join('')
  const more = list.length > limit ? `<button class="btn" data-more>Show more <span class="muted">${fmt.format(limit)} of ${fmt.format(list.length)}</span></button>` : ''

  return `
    <div class="view-head"><div><h2>Season by season</h2><p class="muted">Every other view looks at one season on its own. This one lines the ${at.seasons.length} seasons up.</p></div></div>
    <h3>The seasons</h3>
    ${seasonTable(st.index)}
    <h4>Entries per season</h4>
    ${growth}

    <h3>Players across seasons <small class="muted">${fmt.format(at.players.length)} players · a player is every entry sharing a name before the “-N”; each season counts their best entry</small></h3>
    <div class="controls">
      <div class="seg" role="group" aria-label="Sort">${Object.entries(SORTS).map(([k, label]) => `<button data-go='{"o":"${k === 'best' ? '' : k}"}' aria-pressed="${sort === k}">${label}</button>`).join('')}</div>
      <input type="search" data-search placeholder="Find a player" value="${esc(p.q ?? '')}" autocomplete="off" spellcheck="false">
    </div>
    ${sort === 'avg' ? `<p class="muted note">Players with ${MIN_SEASONS_FOR_AVG}+ seasons, by their average finish.</p>` : ''}
    <div class="legend muted">Best finish each season <span class="heat-scale">${[1, 2, 3, 4, 5].map(v => `<i style="background:${heat(v)}"></i>`).join('')}</span> bottom → top · columns ${oldestFirst.map(s => s.season).join(' · ')} · click a cell to open that season</div>
    <div class="table">${list.length ? `<div class="arow head"><div>#</div><div>Player</div><div class="num">Seasons</div><div class="num">Best finish</div><div class="num">Avg finish</div><div>By season</div></div>${rows}` : '<div class="empty muted">No players match.</div>'}</div>
    ${more}`
}
