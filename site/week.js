// One week: the contest card with live scores and the field's split on each
// side, and every entry's 5 picks ranked by points (live games as if final).

import { esc, fmt, fmtPts, fmtPct, fmtLine, fmtKick, record, tip, rankOrder, rankText, STATUS_TEXT } from './util.js'
import { entryPicks, PICKS_PER_WEEK } from './grade.js'

export function render({ st, season: s, starred, limit }) {
  const p = st.p
  const weeks = s.d.weeks
  const k = Math.max(0, weeks.findIndex(w => String(w.week) === p.w) >= 0 ? weeks.findIndex(w => String(w.week) === p.w) : weeks.length - 1)
  const wk = weeks[k]
  const g = s.graded[k]
  const played = s.entriesPlayed(k)
  const sel = p.side != null && wk.card[+p.side] ? +p.side : null

  const weekSelect = `<select data-param="w" aria-label="Week">${weeks.map(w => `<option value="${w.week}"${w === wk ? ' selected' : ''}>Week ${w.week}</option>`).join('')}</select>`

  if (wk.official) {
    return `<div class="view-head"><div><h2>Week ${wk.week}</h2><p class="muted">${esc(wk.note)}</p></div>${weekSelect}</div>` +
      leaderboard(s, k, g, wk, null, p, starred, limit)
  }

  const final = wk.games.filter(x => x.state === 'post').length
  let alive = 0, locked = 0, top = 0, atTop = 0
  for (let i = 0; i < s.n; i++) {
    if (!g.played[i]) continue
    if (g.max[i] === PICKS_PER_WEEK) alive++
    if (g.pts[i] === PICKS_PER_WEEK) locked++
    if (g.live[i] > top) { top = g.live[i]; atTop = 0 }
    if (g.live[i] === top) atTop++
  }
  const tile = (label, value, sub = '', tone = '') => `<div class="stat ${tone}"><small>${label}</small><b>${value}</b>${sub ? `<em>${sub}</em>` : ''}</div>`

  const games = wk.games.map(gm => {
    const when = gm.state === 'pre' ? fmtKick(gm.kickoff) : gm.detail
    const sides = gm.sides.map(j => {
      const c = wk.card[j]
      const share = played ? c.picks / played : 0
      return `<button class="side s-${c.status}${sel === j ? ' sel' : ''}" data-go='{"side":"${j}"}' data-toggle ${tip(`${c.team} ${fmtLine(c.line)}: ${STATUS_TEXT[c.status]} · picked by ${fmt.format(c.picks)} (${fmtPct(share, 1)})`)}>
        <span class="rot">${c.rot}</span>
        ${c.logo ? `<img src="${esc(c.logo)}" alt="" loading="lazy" onerror="this.remove()">` : '<span class="nologo"></span>'}
        <span class="abbr">${esc(c.abbr)}</span>
        <span class="ln">${fmtLine(c.line)}</span>
        <span class="sc">${c.score ?? ''}</span>
        <span class="pct">${Math.round(share * 100)}%</span>
        <i class="bar" style="width:${(share * 100).toFixed(1)}%"></i>
      </button>`
    }).join('')
    return `<div class="game g-${gm.state}"><div class="when">${gm.state === 'in' ? '<i class="dot"></i>' : ''}${esc(when)}</div>${sides}</div>`
  }).join('')

  return `
    <div class="view-head">
      <div><h2>Week ${wk.week}</h2><p class="muted">${fmt.format(played)} entries · ${PICKS_PER_WEEK} picks each against the contest line</p></div>
      ${weekSelect}
    </div>
    <div class="stats">
      ${tile('Alive for 5-0', fmt.format(alive), `of ${fmt.format(played)}`, alive && !wk.final ? 'ok' : '')}
      ${tile('Locked 5-0', fmt.format(locked), '', locked ? 'ok' : '')}
      ${tile('Top score', fmtPts(top), `${fmt.format(atTop)} ${atTop === 1 ? 'entry' : 'entries'}`)}
      ${tile('Games final', `${final}/${wk.games.length}`)}
    </div>
    <h3>Games <small class="muted">tap a side to see who's on it · bar = share of entries</small></h3>
    <div class="games">${games}</div>
    ${leaderboard(s, k, g, wk, sel, p, starred, limit)}`
}

function leaderboard(s, k, g, wk, sel, p, starred, limit) {
  const n = s.n
  const order = Int32Array.from({ length: n }, (_, i) => i).filter(i => g.played[i])
  order.sort((a, b) => g.live[b] - g.live[a] || g.max[b] - g.max[a] || s.names[a].localeCompare(s.names[b]))
  const { rank, tie } = rankOrder(order, g.live, n)
  const q = (p.q ?? '').trim().toLowerCase()
  const sideLetter = sel != null ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[sel] : null
  let list = Array.from(order)
  if (p.f === 'starred') list = list.filter(i => starred.has(s.names[i]))
  if (p.f === 'alive') list = list.filter(i => g.max[i] === PICKS_PER_WEEK)
  if (sideLetter) list = list.filter(i => wk.picks.slice(i * PICKS_PER_WEEK, i * PICKS_PER_WEEK + PICKS_PER_WEEK).includes(sideLetter))
  if (q) list = list.filter(i => s.names[i].toLowerCase().includes(q))

  const c = sel != null ? wk.card[sel] : null
  const controls = `<div class="controls">
      <div class="seg" role="group" aria-label="Filter">
        <button data-go='{"f":""}' aria-pressed="${!p.f}">All</button>
        <button data-go='{"f":"starred"}' aria-pressed="${p.f === 'starred'}">★ Starred${starred.size ? ` <em>${starred.size}</em>` : ''}</button>
        ${wk.official ? '' : `<button data-go='{"f":"alive"}' aria-pressed="${p.f === 'alive'}">Alive for 5-0</button>`}
      </div>
      <input type="search" data-search placeholder="Find an entry" value="${esc(p.q ?? '')}" autocomplete="off" spellcheck="false">
      ${c ? `<button class="pill accent" data-go='{"side":""}'>On ${esc(c.team)} ${fmtLine(c.line)} · ${fmt.format(c.picks)} entries <b>✕</b></button>` : ''}
    </div>`

  const rows = list.slice(0, limit).map(i => {
    const picks = entryPicks(wk, i).map(j => {
      const x = wk.card[j]
      return `<span class="pick s-${x.status}${sel === j ? ' sel' : ''}" ${tip(`${x.team} ${fmtLine(x.line)}: ${STATUS_TEXT[x.status]}`)}>${esc(x.abbr)} ${fmtLine(x.line)}</span>`
    }).join('')
    const open = g.inplay[i] + g.pending[i]
    const star = starred.has(s.names[i])
    return `<div class="row${star ? ' starred' : ''}">
      <div class="rank">${rankText(rank[i], tie[i])}</div>
      <button class="star" data-star="${esc(s.names[i])}" aria-pressed="${star}" title="${star ? 'Unstar' : 'Star'}">★</button>
      <button class="name link" data-entry="${esc(s.names[i])}">${esc(s.names[i])}</button>
      <div class="picks">${picks || '<span class="muted">picks not published</span>'}</div>
      <div class="score"><b>${fmtPts(g.live[i])}</b><small>${record(g.w[i], g.l[i], g.p[i])}${open ? ` · max ${fmtPts(g.max[i])}` : ''}</small></div>
    </div>`
  }).join('')
  const more = list.length > limit ? `<button class="btn" data-more>Show more <span class="muted">${fmt.format(limit)} of ${fmt.format(list.length)}</span></button>` : ''
  return `${controls}<div class="table">${list.length ? `<div class="row head"><div>Week</div><div></div><div>Entry</div><div>Picks</div><div class="score">Points</div></div>${rows}` : '<div class="empty muted">No entries match.</div>'}</div>${more}`
}
