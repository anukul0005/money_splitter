import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { narratorUsage } from '../api'

// About 15 characters a second of narration - 54,000 an hour.
const PER_HOUR = 54000
const n = (x) => Math.round(x).toLocaleString('en-IN')
const k = (x) => x >= 1e6 ? `${+(x / 1e6).toFixed(2)}M` : x >= 1000 ? `${+(x / 1000).toFixed(1)}k` : `${Math.round(x)}`
const span = (hours) => {
  const m = Math.round(hours * 60)
  if (m < 60) return `${m} min`
  if (m < 48 * 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
  return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`
}

// A progress bar drawn the way tqdm draws one: 20 cells of eighths.
const CELLS = 20
const PART = ' ▏▎▍▌▋▊▉'
function bar(frac) {
  const eighths = Math.round(Math.min(1, Math.max(0, frac)) * CELLS * 8)
  const full = Math.floor(eighths / 8)
  return '█'.repeat(full) + (full < CELLS ? PART[eighths % 8] + ' '.repeat(CELLS - full - 1) : '')
}

function Allowance({ b }) {
  const frac = b.used / b.cap
  const pct = Math.floor(frac * 100)
  const tone = frac >= 0.95 ? 'text-red-400' : frac >= 0.75 ? 'text-amber-300' : 'text-emerald-300'
  const eta = b.rate > 0 ? b.left / b.rate / 60 : null     // hours at this pace
  return (
    <div className={b.ready ? '' : 'opacity-40'}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-gray-100 font-bold">{b.name}</span>
        <span className="text-gray-500">{b.voices} voice{b.voices === 1 ? '' : 's'}</span>
      </div>
      {b.ready ? (
        <>
          <div className="whitespace-pre overflow-hidden">
            <span className={tone}>{String(pct).padStart(3)}%|{bar(frac)}|</span>
            <span className="text-gray-300"> {k(b.used)}/{k(b.cap)}</span>
            {b.rate > 0 && <span className="text-sky-300"> {k(b.rate)}/min</span>}
          </div>
          <div className="text-gray-400">
            {b.left > 0 ? <>{n(b.left)} left ≈ <span className="text-gray-200">{span(b.left / PER_HOUR)}</span> of listening</>
              : <span className="text-red-400">used up - its voices read with the app's own until the 1st</span>}
            {b.mine > 0 && <> · you {k(b.mine)}</>}
            {eta != null && b.left > 0 && <> · ETA <span className="text-sky-300">{span(eta)}</span> at this pace</>}
          </div>
        </>
      ) : <div className="text-gray-500">not set up - its key isn't on the server</div>}
    </div>
  )
}

export default function NarratorUsage() {
  const nav = useNavigate()
  const [u, setU] = useState(null)
  const [error, setError] = useState('')
  const [at, setAt] = useState(null)

  useEffect(() => {
    let alive = true, t
    const tick = async () => {
      if (document.visibilityState === 'visible') {
        try { const r = await narratorUsage(); if (alive) { setU(r.data); setAt(new Date()); setError('') } }
        catch (e) { if (alive) setError(e?.response?.data?.detail || 'Could not load usage.') }
      }
      if (alive) t = setTimeout(tick, 3000)
    }
    tick()
    return () => { alive = false; clearTimeout(t) }
  }, [])

  const buckets = u ? [...u.buckets].sort((a, b) => b.ready - a.ready) : []
  const ready = buckets.filter((b) => b.ready)
  const freeLeft = ready.reduce((s, b) => s + b.left, 0)
  const name = Object.fromEntries(buckets.map((b) => [b.id, b.name]))
  const heard = u ? Object.entries(u.heard) : []
  const heardAll = heard.reduce((s, [, x]) => s + x, 0)
  const groups = [
    ['New from the cloud voices', heard.filter(([s]) => name[s])],
    ['Played again from saved audio (uses no allowance)', heard.filter(([s]) => s.startsWith('saved:'))],
    ["The app's own voices (free, no limit)", heard.filter(([s]) => s === 'settle')],
  ].filter(([, rows]) => rows.length)
  const resets = u && new Date(u.resets).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <h1 className="text-xl font-black tracking-tight">Narrator usage</h1>
        <p className="text-xs text-gray-400 mt-1">
          Each service's free allowance this month, live. The app stops each one at 90% of what's free, so nothing is ever billed;
          {resets ? ` they start again on ${resets}.` : ''}
        </p>
      </div>

      <div className="px-5 mt-4 space-y-4 max-w-2xl">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!u && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}

        {u && (
          <div className="bg-white border border-amber-200 rounded-md p-4">
            <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">You this month</p>
            <p className="text-2xl font-black text-gray-900 mt-1">{span(heardAll / PER_HOUR)} <span className="text-sm font-bold text-gray-500">listened</span></p>
            <p className="text-xs text-gray-500">{n(heardAll)} characters read to you · {span(freeLeft / PER_HOUR)} of free cloud listening left in all</p>
            {groups.map(([title, rows]) => (
              <div key={title} className="mt-3">
                <p className="text-[11px] font-bold text-gray-600">{title}</p>
                {rows.sort((a, b) => b[1] - a[1]).map(([s, x]) => (
                  <div key={s} className="flex justify-between text-xs text-gray-600">
                    <span>{s === 'settle' ? 'Settle voices' : name[s.replace('saved:', '')] || s}</span>
                    <span className="tabular-nums">{k(x)} · {span(x / PER_HOUR)}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {u && (
          <div className="bg-[#14161a] rounded-md p-4 font-mono text-[11px] leading-5 space-y-3">
            <div className="flex flex-wrap justify-between gap-x-3 text-gray-500">
              <span>free allowances · {new Date(`${u.month}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</span>
              <span>
                {u.rate > 0 ? <span className="text-sky-300">● {k(u.rate)} chars/min now</span> : 'idle'}
                {at && ` · ${at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`}
              </span>
            </div>
            {buckets.map((b) => <Allowance key={b.id} b={b} />)}
          </div>
        )}
        {u && <p className="text-[10px] text-gray-400">
          Counts are for everyone using the app's narrator (one allowance each); "you" is your share. A sentence is
          counted once - played again, it comes from saved audio. Hours assume about {n(PER_HOUR)} characters an hour.
        </p>}
      </div>
    </div>
  )
}
