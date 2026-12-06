// Circa Million sweat board.
// Picks + official standings come from data/*.json (built from Circa's PDFs by
// a scheduled GitHub Action). Scores come straight from ESPN in the browser,
// so grading is live without any server.

import { espnScoreboardUrl, parseEspn, buildGames, tally, countPicks, PICKS_PER_WEEK } from './grade.js'

const POLL_LIVE_MS = 60_000          // a game is on or kicks off within the hour
const POLL_IDLE_MS = 10 * 60_000     // games left this week, none close
const SOON_MS = 60 * 60_000
const PAGE_SIZE = 100
const STAR_KEY = 'circa-starred'

const $ = id => document.getElementById(id)
const fmt = new Intl.NumberFormat('en-US')

const state = {
  index: null,
  week: null,
  data: null,
  espn: null,
  espnError: null,
  scoresAt: null,
  view: 'week',
  filter: 'all',
  q: '',
  rot: null,
  limit: PAGE_SIZE,
  starred: new Set(JSON.parse(localStorage.getItem(STAR_KEY) ?? '[]')),
}
let derived = null
let pollTimer = null
let loadSeq = 0

// ── formatting ────────────────────────────────────────────────────────────

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

function fmtLine(n) {
  if (n === 0) return 'PK'
  const whole = Math.trunc(Math.abs(n))
  const half = Math.abs(n) % 1 ? '½' : ''
  return `${n < 0 ? '−' : '+'}${whole || ''}${half}`
}
const fmtPts = n => (n % 1 ? n.toFixed(1) : String(n))
const fmtTime = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const fmtKick = iso => new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const placeNum = p => (p ? Number(String(p).replace(/[,T]/g, '')) : null)

const STATUS_TEXT = {
  win: 'covered', loss: 'lost', push: 'push',
  covering: 'covering now', trailing: 'not covering now', level: 'on the number now',
  pending: 'not started', unknown: 'no score',
}

// ── hash state: #week=13&view=season&q=name ───────────────────────────────

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1))
  return { week: Number(h.get('week')) || null, view: h.get('view'), q: h.get('q') }
}
function writeHash() {
  const h = new URLSearchParams()
  if (state.week !== state.index?.weeks.at(-1)) h.set('week', state.week)
  if (state.view !== 'week') h.set('view', state.view)
  if (state.q) h.set('q', state.q)
  const s = h.toString()
  history.replaceState(null, '', s ? `#${s}` : location.pathname)
}

// ── data ──────────────────────────────────────────────────────────────────

async function getJson(url, opts) {
  const r = await fetch(url, opts)
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}`)
  return r.json()
}

async function fetchScores() {
  try {
    // Plain GET only: any cache option makes the browser send a CORS preflight,
    // which ESPN rejects (403). A per-30s query param defeats stale caches instead.
    const bust = Math.floor(Date.now() / 30_000)
    state.espn = parseEspn(await getJson(`${espnScoreboardUrl(state.data.nflYear, state.week)}&_=${bust}`))
    state.espnError = null
    state.scoresAt = new Date().toISOString()
  } catch (e) {
    state.espnError = e.message
  }
}

async function loadWeek(week) {
  const seq = ++loadSeq
  state.week = week
  state.rot = null
  state.limit = PAGE_SIZE
  $('sub').textContent = `Loading week ${week}…`
  const data = await getJson(`data/week-${week}.json`, { cache: 'no-cache' })
  if (seq !== loadSeq) return
  state.data = data
  state.espn = null
  await fetchScores()
  if (seq !== loadSeq) return
  derive()
  render()
  schedulePoll()
}

function schedulePoll() {
  clearTimeout(pollTimer)
  const games = derived?.games ?? []
  if (games.length && games.every(g => g.state === 'post')) return
  const now = Date.now()
  const hot = games.some(g => g.state === 'in' || (g.state === 'pre' && new Date(g.kickoff) - now < SOON_MS))
  pollTimer = setTimeout(async () => {
    if (document.hidden) return schedulePoll()
    await fetchScores()
    derive()
    render()
    schedulePoll()
  }, hot || state.espnError ? POLL_LIVE_MS : POLL_IDLE_MS)
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && derived) fetchScores().then(() => { derive(); render(); schedulePoll() })
})

// ── derive: grade every entry, rank week + season ─────────────────────────

function rankBy(list, key) {
  // competition ranking (1, 1, 3) with Circa's "T" for ties
  const out = new Map()
  let i = 0
  while (i < list.length) {
    let j = i
    while (j + 1 < list.length && key(list[j + 1]) === key(list[i])) j++
    const label = `${i + 1}${j > i ? 'T' : ''}`
    for (let k = i; k <= j; k++) out.set(list[k], { n: i + 1, label })
    i = j + 1
  }
  return out
}

function derive() {
  const { teams, entries } = state.data
  const counts = countPicks(entries)
  const { games, byRot } = buildGames(teams, counts, state.espn ?? [])
  // Scores unavailable (or a team missing from ESPN): still show the contest
  // card, pairing rotation numbers (odd, odd+1) into games.
  for (const [rot, [team, line]] of Object.entries(teams)) {
    const r = Number(rot)
    if (byRot.has(r)) continue
    byRot.set(r, { rot: r, team, abbr: team, logo: null, line, score: null, status: 'pending', pickCount: counts[r] ?? 0 })
  }
  if (!state.espn) {
    const seen = new Set()
    for (const r of [...byRot.keys()].sort((a, b) => a - b)) {
      const mate = r % 2 ? r + 1 : r - 1
      if (seen.has(r)) continue
      seen.add(r); seen.add(mate)
      const a = byRot.get(r)
      const b = byRot.get(mate) ?? { rot: mate, team: '?', abbr: '?', logo: null, line: -a.line, score: null, status: 'pending', pickCount: 0 }
      games.push({ id: `rot-${r}`, kickoff: '', state: 'pre', detail: 'Score pending', sides: [a, b].sort((x, y) => x.rot - y.rot) })
    }
  }

  const rows = entries.map(([name, rots, before, place, after]) => {
    const t = tally(rots, byRot)
    return { name, rots, before, place, after, ...t, total: before == null ? null : before + t.ptsLive }
  })
  const picked = rows.filter(r => r.rots.length)

  const week = [...picked].sort((a, b) => b.ptsLive - a.ptsLive || b.maxPts - a.maxPts || a.name.localeCompare(b.name))
  const weekRank = rankBy(week, r => r.ptsLive)

  const hasSeason = rows.some(r => r.total != null)
  const season = hasSeason
    ? [...rows].sort((a, b) => b.total - a.total || b.ptsLive - a.ptsLive || a.name.localeCompare(b.name))
    : []
  const seasonRank = rankBy(season, r => r.total)

  const allFinal = games.length > 0 && games.every(g => g.state === 'post')
  let verify = null
  if (allFinal && picked.some(r => r.after != null)) {
    const checkable = picked.filter(r => r.after != null && r.before != null)
    const ok = checkable.filter(r => +(r.after - r.before).toFixed(2) === r.pts).length
    verify = { ok, of: checkable.length }
  }

  derived = { games, byRot, rows, picked, week, weekRank, season, seasonRank, hasSeason, allFinal, verify }
}

// ── render ────────────────────────────────────────────────────────────────

function render() {
  if (!derived) return
  writeHash()
  renderHeader()
  renderStats()
  renderGames()
  renderControls()
  renderTable()
  renderFoot()
}

function renderHeader() {
  const { picked, games } = derived
  $('season').textContent = state.data.season
  $('sub').textContent = `Week ${state.week} · ${fmt.format(picked.length)} entries · ${PICKS_PER_WEEK} picks each against the contest line`
  const live = games.filter(g => g.state === 'in').length
  $('live').innerHTML = state.espnError
    ? `<span class="pill crit">Scores unavailable</span>`
    : live
      ? `<span class="pill live"><i></i>${live} live</span><small>scores ${fmtTime(state.scoresAt)}</small>`
      : state.scoresAt ? `<small>scores ${fmtTime(state.scoresAt)}</small>` : ''
  $('alert').innerHTML = state.espnError
    ? `<div class="callout crit">Couldn't reach ESPN for scores (${esc(state.espnError)}). Picks show as not started; retrying every minute.</div>`
    : ''
}

function renderStats() {
  const { picked, games, week } = derived
  const alive = picked.filter(r => r.maxPts === PICKS_PER_WEEK).length
  const locked = picked.filter(r => r.pts === PICKS_PER_WEEK).length
  const top = week[0]?.ptsLive ?? 0
  const atTop = week.filter(r => r.ptsLive === top).length
  const final = games.filter(g => g.state === 'post').length
  const tile = (label, value, sub = '', tone = '') =>
    `<div class="stat ${tone}"><small>${label}</small><b>${value}</b>${sub ? `<em>${sub}</em>` : ''}</div>`
  $('stats').innerHTML = [
    tile('Alive for 5-0', fmt.format(alive), `of ${fmt.format(picked.length)}`, alive ? 'ok' : ''),
    tile('Locked 5-0', fmt.format(locked), '', locked ? 'ok' : ''),
    tile('Top score now', fmtPts(top), `${fmt.format(atTop)} ${atTop === 1 ? 'entry' : 'entries'}`),
    tile('Games final', `${final}/${games.length}`),
  ].join('')
}

function renderGames() {
  const total = derived.picked.length || 1
  $('games').innerHTML = derived.games.map(g => {
    const when = g.state === 'pre' && g.kickoff ? fmtKick(g.kickoff) : g.detail
    const sides = g.sides.map(s => {
      const pct = Math.round((s.pickCount / total) * 100)
      return `<button class="side s-${s.status}${state.rot === s.rot ? ' sel' : ''}" data-rot="${s.rot ?? ''}" title="${esc(`${s.team} ${fmtLine(s.line)}: ${STATUS_TEXT[s.status]} · ${fmt.format(s.pickCount)} entries`)}">
        <span class="rot">${s.rot ?? ''}</span>
        ${s.logo ? `<img src="${esc(s.logo)}" alt="" loading="lazy" onerror="this.remove()">` : '<span class="nologo"></span>'}
        <span class="abbr">${esc(s.abbr)}</span>
        <span class="ln">${fmtLine(s.line)}</span>
        <span class="sc">${s.score ?? ''}</span>
        <span class="pct">${pct}%</span>
        <i class="bar" style="width:${pct}%"></i>
      </button>`
    }).join('')
    return `<div class="game g-${g.state}"><div class="when">${g.state === 'in' ? '<i class="dot"></i>' : ''}${esc(when)}</div>${sides}</div>`
  }).join('')
}

function renderControls() {
  $('week').innerHTML = state.index.weeks.map(w => `<option value="${w}"${w === state.week ? ' selected' : ''}>Week ${w}</option>`).join('')
  for (const b of $('view').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.view === state.view))
    if (b.dataset.view === 'season') b.disabled = !derived.hasSeason
  }
  for (const b of $('filter').querySelectorAll('button')) {
    b.setAttribute('aria-pressed', String(b.dataset.filter === state.filter))
    if (b.dataset.filter === 'starred') b.innerHTML = `★ Starred${state.starred.size ? ` <em>${state.starred.size}</em>` : ''}`
  }
  if ($('q').value !== state.q) $('q').value = state.q
  const side = state.rot != null ? derived.byRot.get(state.rot) : null
  $('chips').innerHTML = side
    ? `<button class="pill accent" data-clear-rot>On ${esc(side.team)} ${fmtLine(side.line)} · ${fmt.format(side.pickCount ?? 0)} entries <b>✕</b></button>`
    : ''
}

function visibleRows() {
  const season = state.view === 'season' && derived.hasSeason
  let list = season ? derived.season : derived.week
  if (state.filter === 'starred') list = list.filter(r => state.starred.has(r.name))
  if (state.filter === 'alive') list = list.filter(r => r.rots.length && r.maxPts === PICKS_PER_WEEK)
  if (state.rot != null) list = list.filter(r => r.rots.includes(state.rot))
  const q = state.q.trim().toLowerCase()
  if (q) list = list.filter(r => r.name.toLowerCase().includes(q))
  return { list, season }
}

function pickChip(rot) {
  const s = derived.byRot.get(rot)
  if (!s) return `<span class="pick s-unknown">#${rot}</span>`
  const label = `${s.abbr ?? s.team} ${fmtLine(s.line)}`
  return `<span class="pick s-${s.status}${state.rot === rot ? ' sel' : ''}" title="${esc(`${s.team} ${fmtLine(s.line)}: ${STATUS_TEXT[s.status]}`)}">${esc(label)}</span>`
}

function rowHtml(r, season) {
  const rank = (season ? derived.seasonRank : derived.weekRank).get(r)
  const live = r.covering + r.trailing + r.level
  let main, sub, move = ''
  if (season) {
    main = fmtPts(r.total)
    sub = r.rots.length ? `+${fmtPts(r.ptsLive)} this week` : 'no picks this week'
    const before = placeNum(r.place)
    const d = before != null ? before - rank.n : 0
    if (d) move = `<small class="${d > 0 ? 'up' : 'dn'}">${d > 0 ? '▲' : '▼'}${fmt.format(Math.abs(d))}</small>`
  } else {
    main = fmtPts(r.ptsLive)
    const rec = `${r.w}-${r.l}${r.p ? `-${r.p}` : ''}`
    sub = live || r.pending ? `${rec} · max ${fmtPts(r.maxPts)}` : rec
  }
  const starred = state.starred.has(r.name)
  return `<div class="row${starred ? ' starred' : ''}">
    <div class="rank">${rank.label}${move}</div>
    <button class="star" data-star="${esc(r.name)}" aria-pressed="${starred}" title="${starred ? 'Unstar' : 'Star'}">★</button>
    <div class="name">${esc(r.name)}</div>
    <div class="picks">${r.rots.length ? r.rots.map(pickChip).join('') : '<span class="muted">no picks</span>'}</div>
    <div class="score"><b>${main}</b><small>${sub}</small></div>
  </div>`
}

function renderTable() {
  const { list, season } = visibleRows()
  const head = `<div class="row head"><div>${season ? 'Season' : 'Week'}</div><div></div><div>Entry</div><div>Picks</div><div class="score">${season ? 'Points if it ended now' : 'Points'}</div></div>`
  $('table').innerHTML = list.length
    ? head + list.slice(0, state.limit).map(r => rowHtml(r, season)).join('')
    : `<div class="empty muted">${state.filter === 'starred' && !state.starred.size ? 'Star an entry (★) to follow it here.' : 'No entries match.'}</div>`
  const left = list.length - state.limit
  $('more').innerHTML = left > 0
    ? `<button class="btn" data-more>Show ${fmt.format(Math.min(left, PAGE_SIZE))} more <span class="muted">of ${fmt.format(list.length)}</span></button>`
    : ''
}

function renderFoot() {
  const { sources } = state.data
  const link = (href, text) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>` : '')
  const v = derived.verify
  const verify = v
    ? `<p>${v.ok === v.of ? '✓' : '⚠'} Grading matches Circa's official standings for ${fmt.format(v.ok)} of ${fmt.format(v.of)} entries this week.</p>`
    : derived.allFinal ? '<p>Official standings for this week aren\'t posted yet (usually Tuesday).</p>' : ''
  $('foot').innerHTML = `
    ${verify}
    <p>Picks: ${link(sources.selections, `Week ${state.week} selections`)}${sources.standingsBefore ? ` · season points: ${link(sources.standingsBefore, `standings after week ${state.week - 1}`)}` : ''}${sources.standingsAfter ? ` · ${link(sources.standingsAfter, `after week ${state.week}`)}` : ''} · scores: ESPN · data refreshed ${new Date(state.index.generatedAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</p>
    <p>A win is 1 point, a push ½. "Live" points count games in progress as if they ended now. Unofficial fan tool, not affiliated with Circa Sports; Circa's PDFs are the official record.</p>`
}

// ── events ────────────────────────────────────────────────────────────────

document.addEventListener('click', e => {
  const t = e.target.closest('button')
  if (!t) return
  if (t.dataset.view && !t.disabled) { state.view = t.dataset.view; state.limit = PAGE_SIZE; render() }
  else if (t.dataset.filter) { state.filter = t.dataset.filter; state.limit = PAGE_SIZE; render() }
  else if (t.dataset.star != null) {
    const n = t.dataset.star
    state.starred.has(n) ? state.starred.delete(n) : state.starred.add(n)
    localStorage.setItem(STAR_KEY, JSON.stringify([...state.starred]))
    render()
  } else if (t.dataset.rot != null && t.classList.contains('side')) {
    const rot = Number(t.dataset.rot)
    state.rot = state.rot === rot || !t.dataset.rot ? null : rot
    state.limit = PAGE_SIZE
    render()
    if (state.rot != null) $('chips').scrollIntoView({ behavior: 'smooth', block: 'start' })
  } else if (t.hasAttribute('data-clear-rot')) { state.rot = null; render() }
  else if (t.hasAttribute('data-more')) { state.limit += PAGE_SIZE; renderTable() }
})

$('week').addEventListener('change', e => loadWeek(Number(e.target.value)).catch(showFatal))

let qTimer
$('q').addEventListener('input', e => {
  clearTimeout(qTimer)
  qTimer = setTimeout(() => { state.q = e.target.value; state.limit = PAGE_SIZE; render() }, 120)
})

function showFatal(err) {
  $('sub').textContent = ''
  $('alert').innerHTML = `<div class="callout crit">Couldn't load picks: ${esc(err.message)}</div>`
}

// ── boot ──────────────────────────────────────────────────────────────────

;(async () => {
  state.index = await getJson('data/index.json', { cache: 'no-cache' })
  const h = readHash()
  if (h.view === 'season') state.view = 'season'
  if (h.q) state.q = h.q
  const week = state.index.weeks.includes(h.week) ? h.week : state.index.weeks.at(-1)
  await loadWeek(week)
})().catch(showFatal)
