// A laptop job's progress the way tqdm shows it: the real percentage (not
// rounded down to 0% for the first thousand sentences), done/total, the speed
// it's actually going at and the time the rest will take
// (backend/routers/laptop.py _pace).

export const pct = (done, total) => {
  if (!total) return '0'
  const p = (done / total) * 100
  if (done >= total) return '100'
  return p < 1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : String(Math.floor(p))
}

export const eta = (s) => {
  if (s == null) return ''
  if (s < 90) return '~1 min'
  const m = Math.round(s / 60)
  if (m < 60) return `~${m} min`
  const h = Math.floor(m / 60)
  if (h < 48) return `~${h} h${m % 60 ? ` ${m % 60} min` : ''}`
  const d = Math.floor(h / 24)
  return `~${d} d${h % 24 ? ` ${h % 24} h` : ''}`
}

const BAR = 12
export const bar = (done, total) => {
  const f = total ? Math.min(1, done / total) * BAR : 0
  const full = Math.floor(f)
  const part = ' ▏▎▍▌▋▊▉'[Math.floor((f - full) * 8)]
  return '█'.repeat(full) + (full < BAR ? part : '') + ' '.repeat(Math.max(0, BAR - full - 1))
}

// "0.88% |▏           | 190/21563 · 2.9 sentences/min · ~5 d 2 h left"
export const paceLine = (j) => {
  const parts = [`${pct(j.done, j.total)}%`, `${j.done}/${j.total}`]
  if (j.per_min) parts.push(`${j.per_min < 10 ? j.per_min.toFixed(1) : Math.round(j.per_min)} sentences/min`)
  if (j.eta_s != null && j.done < j.total) parts.push(`${eta(j.eta_s)} left`)
  return parts.join(' · ')
}
