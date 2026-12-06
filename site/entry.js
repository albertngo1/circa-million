// Entry drill-down (drawer): rank by week, every pick with its result and how
// many entries were on the same side, and tendencies vs the field.

import { esc, fmt, fmtPts, fmtPct, fmtLine, record, tip, rankText, STATUS_TEXT } from './util.js'
import { entryPicks, playerOf } from './grade.js'
import { rankLine } from './charts.js'

export function render({ season: s }, name) {
  const i = s.nameIdx.get(name)
  const t = s.totals('season')
  const field = t.order.length
  const player = playerOf(name)
  const decided = t.w[i] + t.l[i]

  const hist = s.rankHistory(i).filter(h => h.pts > 0 || h.rank)
  const chart = rankLine(hist.map(h => ({ x: h.week, y: h.rank, tip: `After week ${h.week}: rank ${fmt.format(h.rank)} with ${fmtPts(h.pts)} pts` })), field)

  // tendencies over finished weeks with published picks
  let n = 0, share = 0, dog = 0, home = 0, cover = 0
  let fn = 0, fshare = 0, fdog = 0, fhome = 0
  const weeks = s.d.weeks.map((wk, k) => {
    const g = s.graded[k]
    const played = s.entriesPlayed(k)
    if (wk.final && wk.card.length) {
      for (const c of wk.card) {
        if (!['win', 'loss', 'push'].includes(c.status)) continue
        fn += c.picks; fshare += c.picks * (c.picks / played); fdog += c.line > 0 ? c.picks : 0; fhome += c.home ? c.picks : 0
      }
    }
    const picks = entryPicks(wk, i).map(j => {
      const c = wk.card[j]
      const sh = played ? c.picks / played : 0
      if (wk.final && ['win', 'loss', 'push'].includes(c.status)) {
        n++; share += sh; dog += c.line > 0 ? 1 : 0; home += c.home ? 1 : 0; cover += c.status === 'win' ? 1 : c.status === 'push' ? 0.5 : 0
      }
      return `<span class="pick s-${c.status}" ${tip(`${c.team} ${fmtLine(c.line)} ${c.home ? 'vs' : '@'} ${c.opp ?? ''}${c.score != null ? ` · ${c.score}-${c.oppScore}` : ''}: ${STATUS_TEXT[c.status]} · ${fmtPct(sh, 1)} of entries took it`)}>${esc(c.abbr)} ${fmtLine(c.line)} <small>${Math.round(sh * 100)}%</small></span>`
    }).join('')
    if (!g.played[i]) return `<div class="ewk muted"><span>Wk ${wk.week}</span><span>no picks</span><span></span></div>`
    return `<div class="ewk"><span>Wk ${wk.week}</span><span class="picks">${picks || `<span class="muted">picks not published · ${record(g.w[i], g.l[i], g.p[i])}</span>`}</span><b>${fmtPts(g.live[i])}</b></div>`
  }).reverse().join('')

  const mates = s.players('season').find(g => g.player === player)?.entries.filter(j => j !== i) ?? []
  const vs = (mine, theirs) => `<b>${fmtPct(mine)}</b><em>field ${fmtPct(theirs)}</em>`

  return `
    <h2 id="drawer-title">${esc(name)}</h2>
    <p class="muted">Million ${esc(s.key)} · rank ${rankText(t.rank[i], t.tie[i])} of ${fmt.format(field)}</p>
    <div class="stats">
      <div class="stat"><small>Points</small><b>${fmtPts(t.pts[i])}</b><em>${t.live ? 'live games as if final' : 'season'}</em></div>
      <div class="stat"><small>Record</small><b>${record(t.w[i], t.l[i], t.p[i])}</b><em>${decided ? `${fmtPct(t.w[i] / decided, 1)} hit` : ''}</em></div>
    </div>
    ${hist.length > 1 ? `<h4>Rank after each week <small class="muted">1 at the top, log scale</small></h4>${chart}` : ''}
    ${n ? `<h4>Tendencies <small class="muted">finished weeks</small></h4>
    <div class="stats">
      <div class="stat"><small>Crowd share of picks</small>${vs(share / n, fshare / fn)}</div>
      <div class="stat"><small>Underdogs</small>${vs(dog / n, fdog / fn)}</div>
      <div class="stat"><small>Home teams</small>${vs(home / n, fhome / fn)}</div>
      <div class="stat"><small>Picks covered</small><b>${fmtPct(cover / n, 1)}</b><em>${n} graded picks</em></div>
    </div>` : ''}
    <h4>Picks by week <small class="muted">% = share of entries on that side</small></h4>
    <div class="eweeks">${weeks}</div>
    ${mates.length ? `<h4>Other ${esc(player)} entries</h4><div class="facts">${mates.map(j => `<button class="fact" data-entry="${esc(s.names[j])}">${esc(s.names[j])}<b>${fmtPts(t.pts[j])}</b></button>`).join('')}</div>` : ''}
    <p><button class="btn inline" data-go='${esc(JSON.stringify({ _tab: 'alltime', q: player, e: '', o: '' }))}'>${esc(player)} across all seasons →</button></p>`
}
