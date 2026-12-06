// Grading, shared by the page (browser) and the build scripts (Node).
//
// A pick covers when its team's score plus the contest line beats the
// opponent's score; landing exactly on the number is a push. Circa scores a
// win 1 point and a push half a point.

export const PUSH_POINTS = 0.5
export const PICKS_PER_WEEK = 5

// Picks are stored as one character per pick: the index into that week's
// contest card. '.' = no pick (entry skipped the week).
export const PICK_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
export const NO_PICK = '.'

// Circa nickname -> ESPN abbreviation (ESPN names change; abbreviations don't)
export const TEAM_ABBR = {
  CARDINALS: 'ARI', FALCONS: 'ATL', RAVENS: 'BAL', BILLS: 'BUF', PANTHERS: 'CAR',
  BEARS: 'CHI', BENGALS: 'CIN', BROWNS: 'CLE', COWBOYS: 'DAL', BRONCOS: 'DEN',
  LIONS: 'DET', PACKERS: 'GB', TEXANS: 'HOU', COLTS: 'IND', JAGUARS: 'JAX',
  CHIEFS: 'KC', RAIDERS: 'LV', CHARGERS: 'LAC', RAMS: 'LAR', DOLPHINS: 'MIA',
  VIKINGS: 'MIN', PATRIOTS: 'NE', SAINTS: 'NO', GIANTS: 'NYG', JETS: 'NYJ',
  EAGLES: 'PHI', STEELERS: 'PIT', '49ERS': 'SF', SEAHAWKS: 'SEA', BUCS: 'TB',
  BUCCANEERS: 'TB', TITANS: 'TEN', COMMANDERS: 'WSH', WASHINGTON: 'WSH', 'WASHINGTON FT': 'WSH', 'FOOTBALL TEAM': 'WSH',
}

// status codes (compact in the per-entry loops)
export const S = { pending: 0, win: 1, loss: 2, push: 3, covering: 4, trailing: 5, level: 6 }
export const STATUS_NAMES = ['pending', 'win', 'loss', 'push', 'covering', 'trailing', 'level']

export function espnScoreboardUrl(nflYear, week) {
  return `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${nflYear}&seasontype=2&week=${week}`
}

// ESPN scoreboard JSON -> [{ id, kickoff, state: pre|in|post, detail, sides: [{ abbr, name, logo, score, home }] }]
export function parseEspn(body) {
  return (body.events ?? []).map(e => {
    const st = e.status.type
    // Canceled = never played (2022 BUF-CIN): Circa grades it a push. Postponed
    // games get played in a later ESPN week; hold them as not started here.
    const canceled = /CANCELED/.test(st.name)
    const postponed = /POSTPONED|SUSPENDED/.test(st.name)
    return {
      id: e.id,
      kickoff: e.date,
      state: canceled ? 'post' : postponed ? 'pre' : st.state,
      canceled,
      detail: canceled ? 'Canceled (push)' : st.shortDetail,
      sides: e.competitions[0].competitors.map(c => ({
        abbr: c.team.abbreviation,
        name: c.team.name,
        logo: c.team.logo ?? null,
        score: Number(c.score ?? 0),
        home: c.homeAway === 'home',
      })),
    }
  })
}

function gradeSide(state, margin) {
  if (state === 'pre') return 'pending'
  if (state === 'post') return margin > 0 ? 'win' : margin < 0 ? 'loss' : 'push'
  return margin > 0 ? 'covering' : margin < 0 ? 'trailing' : 'level'
}

// Fill each card side's score/status from ESPN and return the week's games.
// card: [{ rot, team, abbr, line, ... }]; mutated in place.
// Returns { games: [{ sides: [cardIdx, cardIdx], kickoff, state, detail }], missing: [abbr] }
export function applyScores(card, espnGames) {
  const byAbbr = new Map(card.map((c, i) => [c.abbr, i]))
  const games = []
  const seen = new Set()
  for (const g of espnGames) {
    const idx = g.sides.map(s => byAbbr.get(s.abbr))
    if (idx.every(i => i === undefined)) continue
    if (idx.some(i => i === undefined)) continue   // build always adds both sides
    for (let k = 0; k < 2; k++) {
      const c = card[idx[k]], me = g.sides[k], opp = g.sides[1 - k]
      c.home = me.home
      c.logo = me.logo
      c.opp = opp.abbr
      c.score = g.state === 'pre' ? null : me.score
      c.oppScore = g.state === 'pre' ? null : opp.score
      c.status = g.canceled ? 'push' : gradeSide(g.state, me.score + c.line - opp.score)
      seen.add(idx[k])
    }
    const sides = card[idx[0]].rot < card[idx[1]].rot ? idx : [idx[1], idx[0]]
    games.push({ sides, kickoff: g.kickoff, state: g.state, detail: g.detail })
  }
  games.sort((a, b) => a.kickoff.localeCompare(b.kickoff) || card[a.sides[0]].rot - card[b.sides[0]].rot)
  const missing = card.filter((_, i) => !seen.has(i)).map(c => c.abbr)
  return { games, missing }
}

// Grade one week for every entry. picks: string of 5 chars per entry.
// Returns typed arrays indexed by entry: pts (final), live (if it ended now),
// max (nothing more lost), w/l/p/inplay/pending counts, played (had picks).
export function gradeWeek(week, entryCount) {
  const n = entryCount
  const r = {
    pts: new Float32Array(n), live: new Float32Array(n), max: new Float32Array(n),
    w: new Uint8Array(n), l: new Uint8Array(n), p: new Uint8Array(n),
    inplay: new Uint8Array(n), pending: new Uint8Array(n), played: new Uint8Array(n),
  }
  if (week.official) {
    // picks not published: points + record from official standings diffs
    for (let i = 0; i < n; i++) {
      const o = week.official[i]
      if (!o) continue
      const [w, l, p] = o
      r.w[i] = w; r.l[i] = l; r.p[i] = p
      r.pts[i] = r.live[i] = r.max[i] = w + PUSH_POINTS * p
      r.played[i] = 1
    }
    return r
  }
  const code = week.card.map(c => S[c.status] ?? 0)
  const lookup = new Int8Array(128).fill(-1)
  for (let k = 0; k < PICK_ALPHABET.length; k++) lookup[PICK_ALPHABET.charCodeAt(k)] = k
  const s = week.picks
  for (let i = 0; i < n; i++) {
    const base = i * PICKS_PER_WEEK
    if (s.charCodeAt(base) === 46) continue   // '.'
    r.played[i] = 1
    let w = 0, l = 0, p = 0, cov = 0, tr = 0, lv = 0, pend = 0
    for (let k = 0; k < PICKS_PER_WEEK; k++) {
      const idx = lookup[s.charCodeAt(base + k)]
      if (idx < 0) continue
      switch (code[idx]) {
        case 1: w++; break
        case 2: l++; break
        case 3: p++; break
        case 4: cov++; break
        case 5: tr++; break
        case 6: lv++; break
        default: pend++
      }
    }
    const pts = w + PUSH_POINTS * p
    r.w[i] = w; r.l[i] = l; r.p[i] = p
    r.inplay[i] = cov + tr + lv; r.pending[i] = pend
    r.pts[i] = pts
    r.live[i] = pts + cov + PUSH_POINTS * lv
    r.max[i] = pts + cov + tr + lv + pend
  }
  return r
}

// Card indices an entry picked in a week ([] if none)
export function entryPicks(week, i) {
  if (!week.picks) return []
  const out = []
  for (let k = 0; k < PICKS_PER_WEEK; k++) {
    const idx = PICK_ALPHABET.indexOf(week.picks[i * PICKS_PER_WEEK + k])
    if (idx >= 0) out.push(idx)
  }
  return out
}

// "SWAN BFLO-3" -> "SWAN BFLO": one player, several entries
export const playerOf = name => name.replace(/-\d+$/, '')
