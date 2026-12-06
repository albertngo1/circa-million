// Small formatting + DOM helpers shared by every view.

export const $ = id => document.getElementById(id)
export const fmt = new Intl.NumberFormat('en-US')

export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export function fmtLine(n) {
  if (n === 0) return 'PK'
  const whole = Math.trunc(Math.abs(n))
  const half = Math.abs(n) % 1 ? '½' : ''
  return `${n < 0 ? '−' : '+'}${whole || ''}${half}`
}
export const fmtPts = n => (Math.abs(n % 1) > 1e-9 ? n.toFixed(1) : String(Math.round(n)))
export const fmtPct = (x, digits = 0) => (Number.isFinite(x) ? `${(x * 100).toFixed(digits)}%` : '–')
export const fmtTime = iso => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
export const fmtKick = iso => new Date(iso).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
export const record = (w, l, p) => `${w}-${l}${p ? `-${p}` : ''}`

// hover/tap tooltip text (rendered by the single tooltip in app.js)
export const tip = text => `data-tip="${esc(text)}"`

// Competition ranking (1, 1, 3) over an index order sorted by key desc.
// Returns rank per entry (0 = not ranked) and a tie flag, Circa's "T".
export function rankOrder(order, key, n) {
  const rank = new Int32Array(n)
  const tie = new Uint8Array(n)
  let i = 0
  while (i < order.length) {
    let j = i
    while (j + 1 < order.length && key[order[j + 1]] === key[order[i]]) j++
    for (let k = i; k <= j; k++) { rank[order[k]] = i + 1; tie[order[k]] = j > i ? 1 : 0 }
    i = j + 1
  }
  return { rank, tie }
}
export const rankText = (r, t) => (r ? `${fmt.format(r)}${t ? 'T' : ''}` : '–')

export const STATUS_TEXT = {
  win: 'covered', loss: 'lost', push: 'push',
  covering: 'covering now', trailing: 'not covering now', level: 'on the number now',
  pending: 'not started',
}

// Points 0..5 -> fill for heat cells: one hue (accent), light = few points
export const heat = (pts, max = 5) => `color-mix(in srgb, var(--accent) ${Math.round(10 + (pts / max) * 80)}%, var(--card2))`
