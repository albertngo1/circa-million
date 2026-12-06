// Minimal charts in HTML/SVG. One series each, one hue (accent); labels in
// text colors; every mark has a hover/tap tooltip via data-tip.

import { esc, tip } from './util.js'

// Vertical bars. items: [{ label, value, tip }]. Labels only the extremes.
export function vbars(items, { max, ref, format = v => String(v), height = 150 } = {}) {
  if (!items.length) return ''
  const top = max ?? Math.max(...items.map(i => i.value)) * 1.1
  const hi = items.reduce((a, b) => (b.value > a.value ? b : a))
  const lo = items.reduce((a, b) => (b.value < a.value ? b : a))
  const bars = items.map(i => {
    const h = Math.max(1, (i.value / top) * 100)
    const lab = i === hi || i === lo ? `<b>${esc(format(i.value))}</b>` : ''
    return `<div class="vbar" ${tip(i.tip)}><span class="vfill" style="height:${h}%">${lab}</span><em>${esc(i.label)}</em></div>`
  }).join('')
  const refLine = ref ? `<div class="vref" style="bottom:${(ref.value / top) * 100}%"><span>${esc(ref.label)}</span></div>` : ''
  return `<div class="vbars" style="--h:${height}px">${refLine}${bars}</div>`
}

// Horizontal bars on a 0..1 scale with a reference mark (e.g. 50%).
// rows: [{ label, value, text, tip }]
export function hbars(rows, { ref = 0.5, refLabel = '50%', lo = 0.3, hi = 0.7 } = {}) {
  const pos = v => `${Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100))}%`
  return `<div class="hbars">${rows.map(r => `
    <div class="hrow" ${tip(r.tip)}>
      <span class="hlab">${esc(r.label)}</span>
      <span class="htrack"><i class="href" style="left:${pos(ref)}"></i><i class="hfill" style="width:${pos(r.value)}"></i></span>
      <span class="hval">${esc(r.text)}</span>
    </div>`).join('')}
    <div class="hrow axis"><span></span><span class="htrack"><em style="left:0">${Math.round(lo * 100)}%</em><em style="left:${pos(ref)}">${esc(refLabel)}</em><em style="left:100%">${Math.round(hi * 100)}%</em></span><span></span></div>
  </div>`
}

// Rank over time, best at the top. points: [{ x, y (rank), tip }], yMax = field size
export function rankLine(points, yMax, { width = 560, height = 150 } = {}) {
  if (!points.length) return ''
  const pad = { l: 44, r: 12, t: 10, b: 22 }
  const W = width - pad.l - pad.r, H = height - pad.t - pad.b
  const xs = points.map(p => p.x)
  const x0 = Math.min(...xs), x1 = Math.max(...xs)
  const X = x => pad.l + (x1 === x0 ? W / 2 : ((x - x0) / (x1 - x0)) * W)
  // log scale: moving from 500th to 50th matters as much as 50th to 5th
  const Y = y => pad.t + (Math.log(Math.max(1, y)) / Math.log(Math.max(2, yMax))) * H
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('')
  const gridVals = [1, 10, 100, 1000, 10000].filter(v => v < yMax * 0.7).concat(yMax)
  const grid = gridVals.map(v => `<line x1="${pad.l}" x2="${width - pad.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${pad.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v.toLocaleString()}</text>`).join('')
  const last = points.at(-1).x
  const ticks = points.filter((p, i) => i === 0 || i === points.length - 1 || (p.x % 4 === 0 && last - p.x >= 2))
    .map(p => `<text x="${X(p.x)}" y="${height - 6}" text-anchor="middle">wk ${p.x}</text>`).join('')
  const dots = points.map(p => `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="4" class="dot" ${tip(p.tip)}/><circle cx="${X(p.x)}" cy="${Y(p.y)}" r="12" class="hit" ${tip(p.tip)}/>`).join('')
  return `<svg class="rankline" viewBox="0 0 ${width} ${height}" role="img" aria-label="Rank by week">${grid}${ticks}<path d="${path}" class="line"/>${dots}</svg>`
}
