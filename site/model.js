// One season's data plus everything derived from it, memoized until live
// scores change (version bump).

import { gradeWeek, applyScores, parseEspn, espnScoreboardUrl, entryPicks, playerOf, PICKS_PER_WEEK } from './grade.js'
import { rankOrder } from './util.js'

export class Season {
  constructor(data) {
    this.d = data
    this.key = data.season
    this.n = data.entries.length
    this.names = data.entries
    this.nameIdx = new Map(data.entries.map((n, i) => [n, i]))
    this.graded = data.weeks.map(w => gradeWeek(w, this.n))
    this.version = 0
    this.memo = new Map()
    this.scoresAt = null
    this.scoresError = null
  }

  // ── live ────────────────────────────────────────────────────────────────

  get openWeeks() { return this.d.weeks.filter(w => !w.final && w.card.length) }

  async refreshLive() {
    const open = this.openWeeks
    if (!open.length) return
    try {
      for (const wk of open) {
        // Plain GET only: any cache option or header makes the browser send a CORS
        // preflight, which ESPN rejects (403). A per-30s param defeats stale caches.
        const bust = Math.floor(Date.now() / 30_000)
        const r = await fetch(`${espnScoreboardUrl(this.d.nflYear, wk.week)}&_=${bust}`)
        if (!r.ok) throw new Error(`ESPN ${r.status}`)
        const { games } = applyScores(wk.card, parseEspn(await r.json()))
        wk.games = games
        wk.final = games.length > 0 && games.every(g => g.state === 'post')
        this.graded[this.d.weeks.indexOf(wk)] = gradeWeek(wk, this.n)
      }
      this.scoresError = null
      this.scoresAt = new Date().toISOString()
      this.version++
      this.memo.clear()
    } catch (e) {
      this.scoresError = e.message
    }
  }

  get liveGames() { return this.d.weeks.flatMap(w => w.games).filter(g => g.state === 'in').length }

  // ── ranges ──────────────────────────────────────────────────────────────

  // 'season' | 'Q1'..'Q4' -> [first, last] week numbers (inclusive)
  range(r) {
    if (r === 'season' || !r) return [1, this.d.totalWeeks]
    const q = Number(r.slice(1)) - 1
    const ends = this.d.quarterEnds
    return [q === 0 ? 1 : ends[q - 1] + 1, ends[q]]
  }
  weekIdxIn(r) {
    const [a, b] = this.range(r)
    return this.d.weeks.map((w, k) => (w.week >= a && w.week <= b ? k : -1)).filter(k => k >= 0)
  }

  _m(key, fn) {
    if (!this.memo.has(key)) this.memo.set(key, fn())
    return this.memo.get(key)
  }

  // Season (or quarter) totals for every entry, live games counted as if final.
  totals(r = 'season') {
    return this._m(`totals:${r}`, () => {
      const n = this.n
      const ks = this.weekIdxIn(r)
      const pts = new Float64Array(n), prev = new Float64Array(n)
      const w = new Int32Array(n), l = new Int32Array(n), p = new Int32Array(n), weeks = new Int32Array(n)
      const lastK = ks.at(-1)
      for (const k of ks) {
        const g = this.graded[k]
        for (let i = 0; i < n; i++) {
          if (!g.played[i]) continue
          pts[i] += g.live[i]
          if (k !== lastK) prev[i] += g.live[i]
          w[i] += g.w[i]; l[i] += g.l[i]; p[i] += g.p[i]; weeks[i]++
        }
      }
      const order = Int32Array.from({ length: n }, (_, i) => i).filter(i => weeks[i] > 0)
      order.sort((a, b) => pts[b] - pts[a] || this.names[a].localeCompare(this.names[b]))
      const { rank, tie } = rankOrder(order, pts, n)
      const prevOrder = [...order].sort((a, b) => prev[b] - prev[a])
      const { rank: prevRank } = rankOrder(prevOrder, prev, n)
      const live = ks.some(k => !this.d.weeks[k].final && this.d.weeks[k].card.length)
      return { ks, pts, prev, w, l, p, weeks, order, rank, tie, prevRank, live, lastWeek: lastK != null ? this.d.weeks[lastK].week : null }
    })
  }

  // Players: entries grouped by name minus the "-N" suffix.
  players(r = 'season') {
    return this._m(`players:${r}`, () => {
      const t = this.totals(r)
      const by = new Map()
      for (const i of t.order) {
        const pl = playerOf(this.names[i])
        const g = by.get(pl) ?? { player: pl, entries: [], best: -1, sum: 0 }
        g.entries.push(i)
        g.sum += t.pts[i]
        if (t.pts[i] > g.best) g.best = t.pts[i]
        by.set(pl, g)
      }
      const list = [...by.values()].map(g => ({ ...g, avg: g.sum / g.entries.length, bestRank: t.rank[g.entries[0]], bestTie: t.tie[g.entries[0]] }))
      list.sort((a, b) => b.best - a.best || b.avg - a.avg || a.player.localeCompare(b.player))
      return list
    })
  }

  // Cumulative rank after each week (for one entry's history chart)
  rankHistory(i) {
    const cum = this._m('cumRanks', () => {
      const n = this.n
      const run = new Float64Array(n)
      const out = []
      this.d.weeks.forEach((wk, k) => {
        const g = this.graded[k]
        for (let j = 0; j < n; j++) run[j] += g.played[j] ? g.live[j] : 0
        const order = Int32Array.from({ length: n }, (_, j) => j).sort((a, b) => run[b] - run[a])
        const { rank } = rankOrder(order, run, n)
        out.push({ week: wk.week, rank, pts: Float64Array.from(run) })
      })
      return out
    })
    return cum.map(c => ({ week: c.week, rank: c.rank[i], pts: c.pts[i] }))
  }

  picksOf(k, i) { return entryPicks(this.d.weeks[k], i) }
  entriesPlayed(k) { const g = this.graded[k]; let c = 0; for (let i = 0; i < this.n; i++) c += g.played[i]; return c }
}

export const PICKS = PICKS_PER_WEEK
