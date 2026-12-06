// Circa Million: season standings, live week, analysis, all-time.
// Data: data/index.json, data/season-<ROMAN>.json, data/alltime.json, built by a
// scheduled GitHub Action from Circa's PDFs. Live scores: ESPN, in the browser.

import { Season } from './model.js'
import { $, esc, fmtTime } from './util.js'
import * as standings from './standings.js'
import * as week from './week.js'
import * as analysis from './analysis.js'
import * as alltime from './alltime.js'
import * as entry from './entry.js'

const POLL_LIVE_MS = 60_000
const POLL_IDLE_MS = 10 * 60_000
const SOON_MS = 60 * 60_000
export const PAGE_SIZE = 100
const STAR_KEY = 'circa-starred'
const VIEWS = { standings, week, analysis, alltime }

const st = {
  index: null,
  alltime: null,
  seasons: new Map(),          // key -> Season
  tab: 'standings',
  p: {},                       // hash params: s season, r range, m mode, q search, f filter, o sort, w week, e entry
  limit: PAGE_SIZE,
  starred: new Set(JSON.parse(localStorage.getItem(STAR_KEY) ?? '[]')),
}
let pollTimer = null

// ── routing: #/tab?s=VIII&r=Q3&q=name ─────────────────────────────────────

function parseHash() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?')
  st.tab = VIEWS[path] ? path : 'standings'
  st.p = Object.fromEntries(new URLSearchParams(query))
}
function writeHash() {
  const q = new URLSearchParams(Object.entries(st.p).filter(([, v]) => v != null && v !== ''))
  const h = `#/${st.tab}${q.toString() ? `?${q}` : ''}`
  if (location.hash !== h) history.replaceState(null, '', h)
}
// change params (and optionally tab), then re-render
export function go(patch = {}, tab = st.tab) {
  const tabChanged = tab !== st.tab
  st.tab = tab
  st.p = { ...st.p, ...patch }
  for (const k of Object.keys(st.p)) if (st.p[k] == null || st.p[k] === '') delete st.p[k]
  if (tabChanged || 'r' in patch || 'm' in patch || 'q' in patch || 'f' in patch || 'o' in patch || 's' in patch || 'w' in patch) st.limit = PAGE_SIZE
  writeHash()
  render()
}

// ── data ──────────────────────────────────────────────────────────────────

async function getJson(url) {
  const r = await fetch(url, { cache: 'no-cache' })
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return r.json()
}

const seasonKey = () => (st.index.seasons.some(s => s.season === st.p.s) ? st.p.s : st.index.current)

async function loadSeason(key) {
  if (st.seasons.has(key)) return st.seasons.get(key)
  const s = new Season(await getJson(`data/season-${key}.json`))
  st.seasons.set(key, s)
  if (s.openWeeks.length) { await s.refreshLive(); schedulePoll(s) }
  return s
}

export async function loadAlltime() {
  if (!st.alltime) st.alltime = await getJson('data/alltime.json')
  return st.alltime
}

function schedulePoll(s) {
  clearTimeout(pollTimer)
  const open = s.openWeeks
  if (!open.length) return
  const now = Date.now()
  const games = open.flatMap(w => w.games)
  const hot = games.some(g => g.state === 'in' || (g.state === 'pre' && new Date(g.kickoff) - now < SOON_MS))
  pollTimer = setTimeout(async () => {
    if (!document.hidden) { await s.refreshLive(); if (seasonKey() === s.key) render() }
    schedulePoll(s)
  }, hot || s.scoresError ? POLL_LIVE_MS : POLL_IDLE_MS)
}
document.addEventListener('visibilitychange', () => {
  const s = st.seasons.get(st.index?.current)
  if (!document.hidden && s?.openWeeks.length) s.refreshLive().then(() => { render(); schedulePoll(s) })
})

// ── render ────────────────────────────────────────────────────────────────

let renderSeq = 0
async function render() {
  const seq = ++renderSeq
  const key = seasonKey()
  $('season').innerHTML = st.index.seasons.map(s => `<option value="${s.season}"${s.season === key ? ' selected' : ''}>${s.season} · ${s.nflYear}</option>`).join('')
  for (const a of $('tabs').querySelectorAll('a')) a.setAttribute('aria-current', String(a.dataset.tab === st.tab))

  let season
  try {
    if (!st.seasons.has(key)) $('view').innerHTML = `<p class="muted loading">Loading Million ${esc(key)}…</p>`
    season = await loadSeason(key)
    if (st.tab === 'alltime') await loadAlltime()
  } catch (e) {
    $('alert').innerHTML = `<div class="callout crit">Couldn't load data: ${esc(e.message)}</div>`
    return
  }
  if (seq !== renderSeq) return

  const ctx = { st, season, go, starred: st.starred, limit: st.limit }
  $('view').innerHTML = VIEWS[st.tab].render(ctx)
  renderLive(season)
  renderDrawer(ctx)
  renderFoot(season)
}

function renderLive(s) {
  const live = s.liveGames
  $('live').innerHTML = s.scoresError
    ? '<span class="pill crit">Scores unavailable</span>'
    : live ? `<span class="pill live"><i></i>${live} live</span>` : ''
  $('alert').innerHTML = s.scoresError
    ? `<div class="callout crit">Couldn't reach ESPN for live scores (${esc(s.scoresError)}). Unfinished games count as not started; retrying every minute.</div>`
    : ''
}

function renderDrawer(ctx) {
  const name = st.p.e
  const open = name && ctx.season.nameIdx.has(name)
  $('drawer').hidden = !open
  document.body.classList.toggle('drawer-open', !!open)
  if (open) $('drawer-body').innerHTML = entry.render(ctx, name)
}

function renderFoot(s) {
  const v = s.d.verify
  const verify = v
    ? `Grading matches Circa's official standings after week ${v.throughWeek} for ${v.checked - v.mismatches === v.checked ? 'all' : (v.checked - v.mismatches).toLocaleString()} of ${v.checked.toLocaleString()} entries${v.mismatches ? ' (the rest were renamed mid-season)' : ''}.`
    : ''
  $('foot').innerHTML = `
    <p>${verify} Data refreshed ${new Date(s.d.generatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${s.scoresAt ? ` · live scores ${fmtTime(s.scoresAt)}` : ''}.</p>
    <p>Picks from <a href="https://www.circasports.com/circa-million" target="_blank" rel="noopener">Circa's posted PDFs</a>, scores from ESPN. A win is 1 point, a push ½; games in progress count as if they ended now. Unofficial fan tool, not affiliated with Circa Sports.</p>`
}

// ── events ────────────────────────────────────────────────────────────────

document.addEventListener('click', e => {
  const t = e.target.closest('[data-go],[data-star],[data-entry],[data-more],[data-close],[data-act]')
  if (!t) return
  if (t.dataset.star != null) {
    e.preventDefault()
    const n = t.dataset.star
    st.starred.has(n) ? st.starred.delete(n) : st.starred.add(n)
    localStorage.setItem(STAR_KEY, JSON.stringify([...st.starred]))
    render()
  } else if (t.dataset.entry != null) {
    e.preventDefault()
    go({ e: t.dataset.entry, ...(t.dataset.season ? { s: t.dataset.season } : {}) }, t.dataset.tab ?? st.tab)
  } else if (t.hasAttribute('data-close')) {
    go({ e: null })
  } else if (t.hasAttribute('data-more')) {
    st.limit += PAGE_SIZE
    render()
  } else if (t.dataset.go) {
    e.preventDefault()
    const patch = JSON.parse(t.dataset.go)
    const tab = patch._tab ?? st.tab
    delete patch._tab
    // toggles: clicking the active value clears it
    for (const [k, v] of Object.entries(patch)) if (t.hasAttribute('data-toggle') && st.p[k] === String(v)) patch[k] = null
    go(patch, tab)
  }
})

$('season').addEventListener('change', e => go({ s: e.target.value, e: null, w: null, side: null }))
$('tabs').addEventListener('click', e => {
  const a = e.target.closest('a[data-tab]')
  if (!a) return
  e.preventDefault()
  go({ e: null }, a.dataset.tab)
})
document.addEventListener('change', e => {
  if (e.target.matches('[data-param]')) go({ [e.target.dataset.param]: e.target.value, side: null })
})
let qTimer
document.addEventListener('input', e => {
  if (!e.target.matches('input[data-search]')) return
  clearTimeout(qTimer)
  const v = e.target.value
  qTimer = setTimeout(() => {
    go({ q: v })
    const el = document.querySelector('input[data-search]')
    if (el) { el.focus(); el.setSelectionRange(v.length, v.length) }
  }, 200)
})
document.addEventListener('keydown', e => { if (e.key === 'Escape' && st.p.e) go({ e: null }) })
window.addEventListener('hashchange', () => { parseHash(); render() })

// one tooltip for every [data-tip] (bars, heat cells, chart points)
const tipEl = $('tip')
function showTip(el) {
  tipEl.textContent = el.dataset.tip
  tipEl.hidden = false
  const r = el.getBoundingClientRect()
  const tw = tipEl.offsetWidth, th = tipEl.offsetHeight
  const x = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), innerWidth - tw - 8)
  const y = r.top - th - 8 < 8 ? r.bottom + 8 : r.top - th - 8
  tipEl.style.transform = `translate(${x}px, ${y + scrollY}px)`
}
document.addEventListener('pointerover', e => { const el = e.target.closest('[data-tip]'); if (el) showTip(el) })
document.addEventListener('pointerout', e => { if (e.target.closest('[data-tip]')) tipEl.hidden = true })
document.addEventListener('scroll', () => { tipEl.hidden = true }, { passive: true })

// ── boot ──────────────────────────────────────────────────────────────────

;(async () => {
  st.index = await getJson('data/index.json')
  parseHash()
  writeHash()
  await render()
})().catch(e => { $('alert').innerHTML = `<div class="callout crit">Couldn't load: ${esc(e.message)}</div>` })
