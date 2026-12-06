// Circa Million: two views.
//   #/<SEASON>/<tab>   one season, fully self-contained: standings, week, who to follow
//   #/seasons          season by season: seasons side by side, players across seasons
// Data: data/index.json, data/season-<ROMAN>.json, data/alltime.json, built by a
// scheduled GitHub Action from Circa's PDFs. Live scores: ESPN, in the browser.

import { Season } from './model.js'
import { $, esc, fmtTime } from './util.js'
import * as standings from './standings.js'
import * as week from './week.js'
import * as analysis from './analysis.js'
import * as seasons from './seasons.js'
import * as entry from './entry.js'

const POLL_LIVE_MS = 60_000
const POLL_IDLE_MS = 10 * 60_000
const SOON_MS = 60 * 60_000
export const PAGE_SIZE = 100
const STAR_KEY = 'circa-starred-v2'     // "VIII|NAME": stars belong to one season
const SEASON_TABS = { follow: analysis, standings, week }
const TAB_ALIAS = { analysis: 'follow' }
// a live season opens on who to follow this week; finished ones on standings
const defaultTab = key => (st.index.seasons.find(s => s.season === key)?.complete ? 'standings' : 'follow')

const st = {
  index: null,
  alltime: null,
  seasons: new Map(),          // key -> Season
  mode: 'season',              // 'season' | 'compare'
  season: null,                // e.g. 'VIII'
  tab: 'standings',
  p: {},                       // view params: r range, m mode, q search, f filter, o sort, w week, side, c cohort, e entry
  limit: PAGE_SIZE,
  stars: new Set(JSON.parse(localStorage.getItem(STAR_KEY) ?? '[]')),
}
let pollTimer = null

// stars for the season on screen, as plain names
const starredIn = key => new Set([...st.stars].filter(k => k.startsWith(`${key}|`)).map(k => k.slice(key.length + 1)))

// ── routing ───────────────────────────────────────────────────────────────

const isSeason = k => st.index.seasons.some(s => s.season === k)

function parseHash() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?')
  const parts = path.split('/').filter(Boolean)
  const p = Object.fromEntries(new URLSearchParams(query))
  if (parts[0] === 'seasons' || parts[0] === 'alltime') {
    st.mode = 'compare'
  } else {
    st.mode = 'season'
    const first = parts[0]?.toUpperCase()
    const tabOf = t => (SEASON_TABS[t] ? t : TAB_ALIAS[t])
    if (first && isSeason(first)) {
      st.season = first
      st.tab = tabOf(parts[1]) ?? defaultTab(first)
    } else {
      // older links: #/standings?s=VII
      st.season = isSeason(p.s) ? p.s : st.index.current
      st.tab = tabOf(parts[0]) ?? defaultTab(st.season)
    }
  }
  delete p.s
  st.p = p
}

function writeHash() {
  const q = new URLSearchParams(Object.entries(st.p).filter(([, v]) => v != null && v !== ''))
  const path = st.mode === 'compare' ? 'seasons' : `${st.season}/${st.tab}`
  const h = `#/${path}${q.toString() ? `?${q}` : ''}`
  if (location.hash !== h) history.replaceState(null, '', h)
}

// Navigate. Switching season or view starts clean: nothing carries over
// from one season to another except what the patch sets explicitly.
export function go(patch = {}, { tab, season, mode } = {}) {
  const nextMode = mode ?? (season || tab ? 'season' : st.mode)
  const nextSeason = season ?? st.season
  const fresh = nextMode !== st.mode || nextSeason !== st.season || (tab && tab !== st.tab)
  if (fresh) st.p = {}
  st.mode = nextMode
  st.season = nextSeason
  if (tab) st.tab = tab
  st.p = { ...st.p, ...patch }
  for (const k of Object.keys(st.p)) if (st.p[k] == null || st.p[k] === '') delete st.p[k]
  if (fresh || ['r', 'm', 'q', 'f', 'o', 'w', 'c'].some(k => k in patch)) st.limit = PAGE_SIZE
  writeHash()
  render()
}

// ── data ──────────────────────────────────────────────────────────────────

async function getJson(url) {
  const r = await fetch(url, { cache: 'no-cache' })
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return r.json()
}

async function loadSeason(key) {
  if (st.seasons.has(key)) return st.seasons.get(key)
  const s = new Season(await getJson(`data/season-${key}.json`))
  st.seasons.set(key, s)
  if (s.openWeeks.length) { await s.refreshLive(); schedulePoll(s) }
  return s
}

async function loadAlltime() {
  if (!st.alltime) st.alltime = await getJson('data/alltime.json')
  return st.alltime
}

function schedulePoll(s) {
  clearTimeout(pollTimer)
  if (!s.openWeeks.length) return
  const now = Date.now()
  const games = s.openWeeks.flatMap(w => w.games)
  const hot = games.some(g => g.state === 'in' || (g.state === 'pre' && new Date(g.kickoff) - now < SOON_MS))
  pollTimer = setTimeout(async () => {
    if (!document.hidden) { await s.refreshLive(); if (st.mode === 'season' && st.season === s.key) render() }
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
  for (const a of $('modes').querySelectorAll('a')) a.setAttribute('aria-current', String(a.dataset.mode === st.mode))
  $('seasonbar').hidden = st.mode !== 'season'

  if (st.mode === 'compare') {
    try { await loadAlltime() } catch (e) { return fail(e) }
    if (seq !== renderSeq) return
    $('view').innerHTML = seasons.render({ st, limit: st.limit })
    $('live').innerHTML = ''
    $('alert').innerHTML = ''
    $('drawer').hidden = true
    document.body.classList.remove('drawer-open')
    $('foot').innerHTML = footNote()
    return
  }

  const key = st.season
  $('season').innerHTML = st.index.seasons.map(s => `<option value="${s.season}"${s.season === key ? ' selected' : ''}>Million ${s.season} · ${s.nflYear}${s.complete ? '' : ' (live)'}</option>`).join('')
  for (const a of $('tabs').querySelectorAll('a')) {
    a.href = `#/${key}/${a.dataset.tab}`
    a.setAttribute('aria-current', String(a.dataset.tab === st.tab))
  }

  let season
  try {
    if (!st.seasons.has(key)) $('view').innerHTML = `<p class="muted loading">Loading Million ${esc(key)}…</p>`
    season = await loadSeason(key)
  } catch (e) { return fail(e) }
  if (seq !== renderSeq) return

  const ctx = { st, season, go, starred: starredIn(key), limit: st.limit }
  $('view').innerHTML = SEASON_TABS[st.tab].render(ctx)
  renderLive(season)
  renderDrawer(ctx)
  $('foot').innerHTML = `<p>${verifyNote(season)} Data refreshed ${new Date(season.d.generatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${season.scoresAt ? ` · live scores ${fmtTime(season.scoresAt)}` : ''}.</p>${footNote()}`
}

function fail(e) {
  $('alert').innerHTML = `<div class="callout crit">Couldn't load data: ${esc(e.message)}</div>`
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

function verifyNote(s) {
  const v = s.d.verify
  if (!v) return ''
  const ok = v.checked - v.mismatches
  return `Grading matches Circa's official standings after week ${v.throughWeek} for ${ok === v.checked ? 'all' : ok.toLocaleString()} of ${v.checked.toLocaleString()} entries${v.mismatches ? ' (the rest were renamed mid-season)' : ''}.`
}

const footNote = () => `<p>Picks from <a href="https://www.circasports.com/circa-million" target="_blank" rel="noopener">Circa's posted PDFs</a>, scores from ESPN. A win is 1 point, a push ½; games in progress count as if they ended now. Unofficial fan tool, not affiliated with Circa Sports.</p>`

// ── events ────────────────────────────────────────────────────────────────

document.addEventListener('click', e => {
  const t = e.target.closest('[data-go],[data-star],[data-entry],[data-more],[data-close],[data-tab],[data-mode]')
  if (!t) return
  if (t.dataset.star != null) {
    e.preventDefault()
    const k = `${st.season}|${t.dataset.star}`
    st.stars.has(k) ? st.stars.delete(k) : st.stars.add(k)
    localStorage.setItem(STAR_KEY, JSON.stringify([...st.stars]))
    render()
  } else if (t.dataset.entry != null) {
    e.preventDefault()
    go({ e: t.dataset.entry })
  } else if (t.hasAttribute('data-close')) {
    go({ e: null })
  } else if (t.hasAttribute('data-more')) {
    st.limit += PAGE_SIZE
    render()
  } else if (t.dataset.tab) {
    e.preventDefault()
    go({}, { tab: t.dataset.tab, season: st.season })
  } else if (t.dataset.mode) {
    e.preventDefault()
    if (t.dataset.mode === 'compare') go({}, { mode: 'compare' })
    else go({}, { mode: 'season', season: st.season ?? st.index.current, tab: st.tab })
  } else if (t.dataset.go) {
    e.preventDefault()
    const patch = JSON.parse(t.dataset.go)
    const nav = {}
    if (patch._season) { nav.season = patch._season; nav.mode = 'season'; nav.tab = patch._tab ?? (patch.q || patch.e ? 'standings' : defaultTab(patch._season)) }
    if (patch._mode) nav.mode = patch._mode
    delete patch._season; delete patch._tab; delete patch._mode
    if (t.hasAttribute('data-toggle')) for (const [k, v] of Object.entries(patch)) if (st.p[k] === String(v)) patch[k] = null
    go(patch, nav)
  }
})

$('season').addEventListener('change', e => go({}, { season: e.target.value, tab: st.tab }))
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
  // stars from before they were per-season belonged to the then-current season
  const old = localStorage.getItem('circa-starred')
  if (old) {
    for (const n of JSON.parse(old)) st.stars.add(`${st.index.current}|${n}`)
    localStorage.setItem(STAR_KEY, JSON.stringify([...st.stars]))
    localStorage.removeItem('circa-starred')
  }
  parseHash()
  writeHash()
  await render()
})().catch(fail)
