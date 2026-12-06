// Grading, shared by the page (browser) and scripts/verify.mjs (Node).
//
// A pick covers when its team's score plus the contest line beats the
// opponent's score; landing exactly on the number is a push. Circa scores a
// win 1 point and a push half a point.

export const PUSH_POINTS = 0.5
export const PICKS_PER_WEEK = 5

// Circa abbreviates one nickname; every other team is ESPN's `name` upper-cased.
const TEAM_ALIAS = { BUCS: 'BUCCANEERS' }

export function espnScoreboardUrl(nflYear, week) {
  return `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=${nflYear}&seasontype=2&week=${week}`
}

// ESPN scoreboard JSON -> [{ id, kickoff, state: pre|in|post, detail, sides: [{ team, abbr, logo, score }] }]
export function parseEspn(body) {
  return (body.events ?? []).map(e => {
    const st = e.status.type
    // postponed/canceled games report 'post' with no real result: hold them as not started
    const voided = /POSTPONED|CANCELED|SUSPENDED/.test(st.name)
    return {
      id: e.id,
      kickoff: e.date,
      state: voided ? 'pre' : st.state,
      detail: st.shortDetail,
      sides: e.competitions[0].competitors.map(c => ({
        team: c.team.name.toUpperCase(),
        abbr: c.team.abbreviation,
        logo: c.team.logo ?? null,
        score: Number(c.score ?? 0),
      })),
    }
  })
}

// win/loss/push final · covering/trailing/level in progress · pending not started
function gradeSide(state, margin) {
  if (state === 'pre') return 'pending'
  if (state === 'post') return margin > 0 ? 'win' : margin < 0 ? 'loss' : 'push'
  return margin > 0 ? 'covering' : margin < 0 ? 'trailing' : 'level'
}

// teams: { rot: [TEAM, line] } from the selections PDF; pickCounts: { rot: n }
// Returns contest games in kickoff order and a rot -> side lookup.
export function buildGames(teams, pickCounts, espnGames) {
  const byTeam = new Map()
  for (const [rot, [team, line]] of Object.entries(teams)) {
    byTeam.set(TEAM_ALIAS[team] ?? team, { rot: Number(rot), line, label: team })
  }

  const byRot = new Map()
  const games = []
  for (const g of espnGames) {
    const known = g.sides.map(s => byTeam.get(s.team))
    if (known.every(k => !k)) continue   // not on the contest card
    const sides = g.sides.map((s, i) => {
      const mine = known[i]
      const other = known[1 - i]
      const line = mine ? mine.line : -(other?.line ?? 0)
      // rotation numbers pair as (odd, odd+1): infer the unpicked side's number
      const rot = mine ? mine.rot : other ? (other.rot % 2 ? other.rot + 1 : other.rot - 1) : null
      const opp = g.sides[1 - i]
      return {
        rot,
        team: mine?.label ?? s.team,
        abbr: s.abbr,
        logo: s.logo,
        line,
        score: g.state === 'pre' ? null : s.score,
        status: gradeSide(g.state, s.score + line - opp.score),
        pickCount: (rot != null && pickCounts[rot]) || 0,
      }
    })
    sides.sort((a, b) => (a.rot ?? 0) - (b.rot ?? 0))
    for (const s of sides) if (s.rot != null) byRot.set(s.rot, s)
    games.push({ id: g.id, kickoff: g.kickoff, state: g.state, detail: g.detail, sides })
  }
  games.sort((a, b) => a.kickoff.localeCompare(b.kickoff) || (a.sides[0].rot ?? 0) - (b.sides[0].rot ?? 0))
  return { games, byRot }
}

export function tally(rots, byRot) {
  const t = { w: 0, l: 0, p: 0, covering: 0, trailing: 0, level: 0, pending: 0 }
  for (const rot of rots) {
    const st = byRot.get(rot)?.status ?? 'pending'
    if (st === 'win') t.w++
    else if (st === 'loss') t.l++
    else if (st === 'push') t.p++
    else if (st === 'covering') t.covering++
    else if (st === 'trailing') t.trailing++
    else if (st === 'level') t.level++
    else t.pending++
  }
  const pts = t.w + PUSH_POINTS * t.p
  return {
    ...t,
    pts,
    ptsLive: pts + t.covering + PUSH_POINTS * t.level,       // if every game ended now
    maxPts: pts + t.covering + t.trailing + t.level + t.pending, // nothing more lost
  }
}

export function countPicks(entries) {
  const counts = {}
  for (const [, rots] of entries) for (const r of rots) counts[r] = (counts[r] ?? 0) + 1
  return counts
}
