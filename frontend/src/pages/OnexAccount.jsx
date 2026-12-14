import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { onexView, onexAddBalance, onexDeleteBalance, onexSetTargets } from '../api'
import LoadingSpinner from '../components/LoadingSpinner'
import DatePicker from '../components/DatePicker'
import { Chart, LineElement, LineController, PointElement, CategoryScale, LinearScale, Tooltip, Filler } from 'chart.js'
import { Line } from 'react-chartjs-2'

Chart.register(LineElement, LineController, PointElement, CategoryScale, LinearScale, Tooltip, Filler)
const TICK_FONT = { size: 10, family: "Num, 'IBM Plex Sans', system-ui, sans-serif" }
const kInr = (v) => (Math.abs(v) >= 100000 ? `₹${(v / 100000).toFixed(1)}L` : Math.abs(v) >= 1000 ? `₹${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `₹${v}`)
const RANGES = [['7', '7D'], ['30', '30D'], ['90', '90D'], ['all', 'All']]
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/** The balance day by day (a day nobody wrote one keeps the day before's),
 *  with the daily target's pace from the start of the range, dashed. */
function BalanceChart({ days, targets }) {
  const [range, setRange] = useState('30')
  if (days.length < 2) return null
  const close = Object.fromEntries(days.map((x) => [x.day, x.close]))
  const first = new Date(`${days[days.length - 1].day}T00:00:00`)
  const last = new Date(`${days[0].day}T00:00:00`)
  const series = []
  let carry = null
  for (let d = new Date(first); d <= last; d.setDate(d.getDate() + 1)) {
    const k = iso(d)
    if (close[k] != null) carry = close[k]
    series.push({ day: k, v: carry })
  }
  const shown = range === 'all' ? series : series.slice(-Number(range))
  const start = shown[0].v
  const pace = targets.daily == null ? null : shown.map((_, i) => Math.round(
    targets.daily_unit === 'pct' ? start * (1 + targets.daily / 100) ** i : start + targets.daily * i))
  const labels = shown.map((x) => new Date(`${x.day}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }))
  const change = shown[shown.length - 1].v - start

  return (
    <div className="card space-y-2">
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Balance over time</p>
          <p className={`text-[11px] font-bold ${change >= 0 ? 'text-green-600' : 'text-red-600'}`}>
            {signed(change)} over {shown.length === series.length && range === 'all' ? 'all time' : `${shown.length} days`}
          </p>
        </div>
        <div className="flex rounded-lg border border-amber-200 overflow-hidden shrink-0">
          {RANGES.map(([v, l]) => (
            <button key={v} onClick={() => setRange(v)}
              className={`px-2 py-1 text-[10px] font-black ${range === v ? 'bg-brand-400 text-white' : 'bg-white text-gray-500'}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="relative h-48">
        <Line
          data={{
            labels,
            datasets: [
              { label: 'Balance', data: shown.map((x) => x.v), borderColor: '#f97316', borderWidth: 2, tension: 0.25,
                backgroundColor: 'rgba(249,115,22,0.08)', fill: true,
                pointRadius: shown.length > 31 ? 0 : 2.5, pointHoverRadius: 4, pointBackgroundColor: '#f97316' },
              ...(pace ? [{ label: 'Target pace', data: pace, borderColor: '#94a3b8', borderWidth: 1.5, borderDash: [4, 4],
                pointRadius: 0, pointHoverRadius: 3, fill: false, tension: 0 }] : []),
            ],
          }}
          options={{
            responsive: true, maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
              legend: { display: false },
              tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${INR(c.raw)}` } },
            },
            scales: {
              x: { grid: { display: false }, ticks: { font: TICK_FONT, maxTicksLimit: 6, maxRotation: 0 } },
              y: { grid: { color: '#f1f5f9' }, border: { display: false }, ticks: { font: TICK_FONT, maxTicksLimit: 5, callback: (v) => kInr(v) } },
            },
          }}
        />
      </div>
      {pace && (
        <div className="flex gap-3 text-[10px] font-semibold text-gray-500">
          <span className="flex items-center gap-1"><span className="w-3 h-0.5 bg-brand-400" />Balance</span>
          <span className="flex items-center gap-1"><span className="w-3 border-t border-dashed border-gray-400" />Daily target pace</span>
        </div>
      )}
    </div>
  )
}

const INR = (n) => `${Number(n) < 0 ? '−' : ''}₹${Math.abs(Number(n)).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const signed = (n) => `${n >= 0 ? '+' : '−'}${INR(Math.abs(n))}`
const pctTxt = (p) => (p == null ? '' : `${p >= 0 ? '+' : '−'}${Math.abs(p).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`)
const r2 = (n) => Math.round(n * 100) / 100
// A target both ways: "₹7 (1.41%)" / "2% (₹10)" - the % of `base`, the balance its period starts at
const bothWays = (v, unit, base) => {
  if (v == null) return ''
  if (unit === 'pct') return `${v}%${base ? ` (${INR(base * v / 100)})` : ''}`
  return `${INR(v)}${base ? ` (${r2(v / base * 100)}%)` : ''}`
}
const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** ₹ or % - a two-button switch (no native select) */
function Unit({ value, onChange }) {
  return (
    <div className="flex rounded-lg border border-amber-200 overflow-hidden shrink-0">
      {[['inr', '₹'], ['pct', '%']].map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)}
          className={`px-3 py-2 text-xs font-black ${value === v ? 'bg-brand-400 text-white' : 'bg-white text-gray-500'}`}>{l}</button>
      ))}
    </div>
  )
}

/** The targets with the monthly one worked out from the daily: every day of
 *  this month hitting it - rupees add up, a % compounds - in the monthly
 *  target's own unit (% of the month's starting balance). */
function withMonthly(x, d) {
  const v = x.daily === '' || x.daily == null ? null : Number(x.daily)
  if (v == null || Number.isNaN(v)) return x
  const now = new Date()
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const base = d.month.start ?? d.current
  const growth = x.daily_unit === 'pct' ? (1 + v / 100) ** days - 1 : null      // as a fraction
  if (x.monthly_unit === 'pct') {
    if (growth != null) return { ...x, monthly: String(r2(growth * 100)) }
    return base ? { ...x, monthly: String(r2((v * days) / base * 100)) } : x
  }
  if (growth != null) return base ? { ...x, monthly: String(Math.round(base * growth)) } : x
  return { ...x, monthly: String(r2(v * days)) }
}

/** One period (today / this month): what it's gained against its target. */
function Progress({ title, p, unit, target, extra, endLabel }) {
  const has = p.gained != null
  const frac = p.goal ? Math.max(0, Math.min(1, (p.gained || 0) / p.goal)) : 0
  const hit = p.goal != null && has && p.gained >= p.goal
  return (
    <div className="card space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{title}</p>
        {target != null && <p className="text-[10px] text-gray-400">target {bothWays(target, unit, p.start)}</p>}
      </div>
      <p className={`text-2xl font-black tabular-nums ${!has ? 'text-gray-300' : p.gained >= 0 ? 'text-green-600' : 'text-red-600'}`}>
        {has ? signed(p.gained) : '—'}
        {p.pct != null && <span className="text-sm font-black ml-2">{pctTxt(p.pct)}</span>}
      </p>
      {p.goal != null && (
        <>
          <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
            <div className={`h-full rounded-full ${hit ? 'bg-green-500' : 'bg-brand-400'}`} style={{ width: `${frac * 100}%` }} />
          </div>
          <p className="text-[11px] text-gray-600">
            {hit ? `Target hit ✓ (${INR(p.goal)})` : `${INR(Math.max(0, p.goal - (p.gained || 0)))} to go of ${INR(p.goal)}`}
            {p.target_balance != null && <> · reach {INR(p.target_balance)}</>}
          </p>
        </>
      )}
      {p.start != null && (
        <p className="text-[10px] text-gray-400">
          Started at {INR(p.start)}
          {endLabel && p.target_balance != null && <> → target {endLabel} <b className="text-gray-600">{INR(p.target_balance)}</b> ({pctTxt(p.goal_pct)})</>}
        </p>
      )}
      {extra}
    </div>
  )
}

/** Expected today: where the balance should be by tonight had every day hit
 *  its target - the main figure since this target began, then the same since
 *  the 1st and since the first target - and how far ahead or behind it is. */
function Expected({ list, current }) {
  const [main, ...rest] = list
  const gap = (e) => (
    <span className={`font-black tabular-nums ${e.diff >= 0 ? 'text-green-600' : 'text-red-600'}`}>
      {e.diff >= 0 ? 'ahead ' : 'behind '}{INR(Math.abs(e.diff))}
    </span>
  )
  return (
    <div className="card space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Expected today</p>
        <p className="text-[10px] text-gray-400">as per your targets</p>
      </div>
      <p className="text-2xl font-black text-gray-900 tabular-nums">{INR(main.expected)}</p>
      <p className="text-[11px] text-gray-600">
        You're at <b className="tabular-nums">{INR(current)}</b> · {gap(main)}
      </p>
      <p className="text-[10px] text-gray-400">
        {main.label} ({dayLabel(main.from)}):{' '}
        {INR(main.start)} + {INR(main.gain)} over {main.days} day{main.days === 1 ? '' : 's'}
      </p>
      {rest.map((e) => (
        <div key={e.key} className="flex items-center gap-2 pt-2 border-t border-amber-50 text-[11px]">
          <span className="flex-1 min-w-0">
            <span className="block font-semibold text-gray-700">{e.label}</span>
            <span className="block text-[10px] text-gray-400">{dayLabel(e.from)} · {INR(e.start)} → {INR(e.expected)} · {e.days} day{e.days === 1 ? '' : 's'}</span>
          </span>
          <span className="text-right text-[11px]">{gap(e)}</span>
        </div>
      ))}
    </div>
  )
}

const PJ_KEY = 'onex.projector'
const PJ_MONTHS = [1, 3, 6, 9, 12, 24]
const num = (s) => (s === '' || s === '-' || s == null || Number.isNaN(Number(s)) ? null : Number(s))

/** Projector: a what-if of your own - any starting amount, growing by a ₹
 *  amount or a % every month (a % compounds) - and where that leads. Kept on
 *  this device only; it never touches the real balance or targets. */
function Projector({ current }) {
  const saved = (() => { try { return JSON.parse(localStorage.getItem(PJ_KEY)) || {} } catch { return {} } })()
  const [start, setStart] = useState(saved.start ?? (current != null ? String(Math.round(current)) : ''))
  const [grow, setGrow] = useState(saved.grow ?? '10')
  const [unit, setUnit] = useState(saved.unit ?? 'pct')
  useEffect(() => {
    try { localStorage.setItem(PJ_KEY, JSON.stringify({ start, grow, unit })) } catch { /* private mode */ }
  }, [start, grow, unit])

  const s = num(start)
  const g = num(grow)
  const at = (m) => (unit === 'pct' ? s * (1 + g / 100) ** m : s + g * m)
  const ok = s != null && g != null
  const clean = (v) => v.replace(/[^\d.-]/g, '').replace(/(?!^)-/g, '')
  const curve = ok ? Array.from({ length: 25 }, (_, m) => Math.round(at(m))) : []

  return (
    <div className="card space-y-2">
      <div>
        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Projector</p>
        <p className="text-[10px] text-gray-400">Try your own numbers - nothing here changes your balance or targets</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="block text-[10px] font-bold text-gray-500">Start with (₹)</span>
          <input className="input text-sm w-full" inputMode="decimal" value={start} placeholder="e.g. 500"
            onChange={(e) => setStart(clean(e.target.value))} />
        </label>
        <label className="space-y-1">
          <span className="block text-[10px] font-bold text-gray-500">Grow every month by</span>
          <span className="flex gap-1.5">
            <input className="input text-sm flex-1 min-w-0" inputMode="decimal" value={grow} placeholder={unit === 'pct' ? '10' : '200'}
              onChange={(e) => setGrow(clean(e.target.value))} />
            <Unit value={unit} onChange={setUnit} />
          </span>
        </label>
      </div>
      {current != null && num(start) !== Math.round(current) && (
        <button type="button" className="text-[10px] font-bold text-brand-500" onClick={() => setStart(String(Math.round(current)))}>
          Use my balance now ({INR(current)})
        </button>
      )}
      {ok ? (
        <>
          <p className="text-[10px] text-gray-400">
            {INR(s)} {unit === 'pct' ? `growing ${g}% a month, compounding` : `${g >= 0 ? '+' : '−'} ${INR(Math.abs(g))} a month`}
          </p>
          {PJ_MONTHS.map((m) => {
            const v = at(m)
            const pct = s ? (v - s) / Math.abs(s) * 100 : null
            return (
              <div key={m} className="flex items-center gap-2 py-1.5 text-[11px] border-b border-amber-50 last:border-0">
                <span className="flex-1 font-semibold text-gray-700">In {m === 12 ? '1 year' : m === 24 ? '2 years' : `${m} month${m === 1 ? '' : 's'}`}</span>
                <span className={`w-24 text-right font-bold tabular-nums ${pct == null || pct >= 0 ? 'text-green-600' : 'text-red-600'}`}>{pctTxt(pct)}</span>
                <span className="w-28 text-right font-black text-gray-900 tabular-nums">{INR(v)}</span>
              </div>
            )
          })}
          <div className="relative h-40 pt-1">
            <Line
              data={{
                labels: curve.map((_, m) => (m === 0 ? 'Now' : `M${m}`)),
                datasets: [{ label: 'Projected', data: curve, borderColor: '#f97316', borderWidth: 2, tension: 0.2,
                  backgroundColor: 'rgba(249,115,22,0.08)', fill: true, pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: '#f97316' }],
              }}
              options={{
                responsive: true, maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                  legend: { display: false },
                  tooltip: { callbacks: { title: (c) => (c[0].dataIndex === 0 ? 'Now' : `In ${c[0].dataIndex} month${c[0].dataIndex === 1 ? '' : 's'}`),
                    label: (c) => ` ${INR(c.raw)}` } },
                },
                scales: {
                  x: { grid: { display: false }, ticks: { font: TICK_FONT, maxTicksLimit: 7, maxRotation: 0 } },
                  y: { grid: { color: '#f1f5f9' }, border: { display: false }, ticks: { font: TICK_FONT, maxTicksLimit: 5, callback: (v) => kInr(v) } },
                },
              }}
            />
          </div>
        </>
      ) : (
        <p className="text-[11px] text-gray-400">Enter a starting amount and a monthly growth to see the projection.</p>
      )}
    </div>
  )
}

/**
 * /1x - the 1xbet account: write the balance as it is now, set how much it
 * should grow each day and each month (₹ or % of where the period started),
 * and see today, this month and every day against those targets.
 */
export default function OnexAccount() {
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [on, setOn] = useState(iso(new Date()))   // the day the balance is for
  const [tg, setTg] = useState(null)          // the targets being edited, or null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showAll, setShowAll] = useState(false)

  useEffect(() => { onexView().then((r) => setD(r.data)).catch(() => setError('Could not load your 1x account.')) }, [])

  const run = async (fn) => {
    setBusy(true); setError('')
    try { setD((await fn()).data); return true } catch (e) { setError(e.response?.data?.detail || 'Could not save - try again.'); return false } finally { setBusy(false) }
  }
  const save = async (e) => {
    e.preventDefault()
    const v = Number(String(amount).replace(/[−–]/g, '-').replace(/[,₹\s]/g, ''))
    if (!amount || Number.isNaN(v)) return
    if (await run(() => onexAddBalance({ amount: v, note: note.trim() || null, on: on === iso(new Date()) ? null : on }))) { setAmount(''); setNote(''); setOn(iso(new Date())) }
  }
  const saveTargets = async () => {
    const num = (x) => (x === '' || x == null ? null : Number(x))
    if (await run(() => onexSetTargets({ daily: num(tg.daily), daily_unit: tg.daily_unit, monthly: num(tg.monthly), monthly_unit: tg.monthly_unit }))) setTg(null)
  }

  if (!d && !error) return <LoadingSpinner />
  const t = d?.targets
  const noTargets = t && t.daily == null && t.monthly == null

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-3 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <h1 className="text-xl font-black tracking-tight">1x account</h1>
        <p className="text-[11px] text-gray-400 mt-0.5">Your 1xbet balance and how fast you want it to grow</p>
      </div>

      <div className="px-5 mt-4 max-w-2xl space-y-3">
        {error && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{error}</p>}

        {d && (
          <>
            {/* The balance now */}
            <div className="card space-y-3">
              <div>
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Balance</p>
                <p className="text-3xl font-black text-gray-900 tabular-nums">{d.current != null ? INR(d.current) : '—'}</p>
                <p className="text-[10px] text-gray-400">{d.updated_at ? `Updated ${when(d.updated_at)}` : 'Write your balance to start'}</p>
              </div>
              <form onSubmit={save} className="space-y-2">
                <div className="flex gap-2">
                  {/* the phone's number pad has no minus key: this flips the sign */}
                  <button type="button" aria-label="Make it negative or positive"
                    onClick={() => setAmount((a) => (/^\s*[-−–]/.test(a) ? a.replace(/^\s*[-−–]\s*/, '') : `-${a.trim()}`))}
                    className={`shrink-0 w-10 rounded-md border text-base font-black ${/^\s*[-−–]/.test(amount) ? 'bg-red-50 border-red-300 text-red-600' : 'bg-white border-gray-200 text-gray-600'}`}>±</button>
                  <input className="input text-sm flex-1 min-w-0" inputMode="decimal"
                    placeholder={on === iso(new Date()) ? 'Balance right now, ₹' : 'Balance that day, ₹'}
                    value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" />
                  <button type="submit" disabled={busy || !amount || /^\s*[-−–]?\s*$/.test(amount)} className="btn-primary !w-auto px-4 py-2 text-xs disabled:opacity-50">Save</button>
                </div>
                <div>
                  <DatePicker value={on} onChange={(v) => setOn(v && v <= iso(new Date()) ? v : iso(new Date()))} />
                  {on !== iso(new Date()) && (
                    <p className="text-[10px] text-gray-400 mt-1">Saved as {dayLabel(on)}'s closing balance ·{' '}
                      <button type="button" onClick={() => setOn(iso(new Date()))} className="font-bold text-brand-500">today instead</button></p>
                  )}
                </div>
                <input className="input text-sm" placeholder="Note (optional) - e.g. after Arsenal win" maxLength={200}
                  value={note} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
              </form>
            </div>

            {/* Targets */}
            {tg ? (
              <div className="card space-y-3">
                <p className="text-xs font-black text-gray-800">Growth targets</p>
                {[['daily', 'Every day'], ['monthly', 'Every month']].map(([k, l]) => (
                  <div key={k}>
                    <p className="text-[11px] font-bold text-gray-500 mb-1">{l}</p>
                    <div className="flex gap-2">
                      <input className="input text-sm flex-1 min-w-0" inputMode="decimal"
                        placeholder={tg[`${k}_unit`] === 'pct' ? 'e.g. 2 (% of the starting balance)' : 'e.g. 500'}
                        value={tg[k] ?? ''} onChange={(e) => {
                          const v = e.target.value.replace(/[^\d.]/g, '')
                          setTg((x) => (k === 'daily' ? withMonthly({ ...x, daily: v }, d) : { ...x, [k]: v }))
                        }} />
                      <Unit value={tg[`${k}_unit`]} onChange={(u) => setTg((x) => {
                        // the same target the other way, of the balance its period starts at
                        const base = (k === 'daily' ? d.today.start : d.month.start) ?? d.current
                        const v = x[k] === '' || x[k] == null ? null : Number(x[k])
                        if (u === x[`${k}_unit`] || v == null || !base) return { ...x, [`${k}_unit`]: u }
                        const next = { ...x, [`${k}_unit`]: u, [k]: String(u === 'pct' ? r2(v / base * 100) : Math.round(base * v / 100)) }
                        return k === 'daily' ? withMonthly(next, d) : next
                      })} />
                    </div>
                    {(() => {
                      // what the number is the other way, live, and what it adds up to
                      const base = (k === 'daily' ? d.today.start : d.month.start) ?? d.current
                      const v = tg[k] === '' || tg[k] == null ? null : Number(tg[k])
                      if (v == null || Number.isNaN(v) || !base) return null
                      const inr = tg[`${k}_unit`] === 'pct' ? base * v / 100 : v
                      const pct = tg[`${k}_unit`] === 'pct' ? v : r2(v / base * 100)
                      const days = k === 'daily' ? Math.round((new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0)).getDate()) : null
                      return (
                        <p className="text-[10px] text-gray-500 mt-1">
                          = {tg[`${k}_unit`] === 'pct' ? INR(inr) : `${pct}%`} of {INR(base)} ({k === 'daily' ? "today's" : `${d.month.name}'s`} start)
                          {' '}→ {INR(base + inr)}
                          {days && <> · every day this month ≈ {INR(tg.daily_unit === 'pct' ? base * ((1 + v / 100) ** days - 1) : v * days)} a month</>}
                        </p>
                      )
                    })()}
                  </div>
                ))}
                <p className="text-[10px] font-semibold text-gray-600">Saving steps your targets up from today - the ones you have now are kept in Target history, with the growth you made under them.</p>
                <p className="text-[10px] text-gray-400">A % target is of the balance the day (or month) started with - switching ₹ / % converts the number. The monthly target follows the daily one (every day of the month hit) - change it after if you like. Leave one empty for no target.</p>
                <div className="flex gap-2">
                  <button onClick={saveTargets} disabled={busy} className="btn-primary py-2 text-xs flex-1 disabled:opacity-50">Save targets</button>
                  <button onClick={() => setTg(null)} className="text-xs font-bold text-gray-500 px-3">Cancel</button>
                </div>
              </div>
            ) : (
              <button onClick={() => setTg({ ...t })}
                className="w-full card text-left flex items-center gap-3 active:scale-[0.99] transition-transform">
                <span className="text-xl">🎯</span>
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-black text-gray-900">{noTargets ? 'Set a growth target' : 'Growth targets'}</span>
                  <span className="block text-[11px] text-gray-500">
                    {noTargets ? 'How much the balance should grow each day and each month'
                      : [t.daily != null && `${bothWays(t.daily, t.daily_unit, d.today.start ?? d.current)} a day`,
                         t.monthly != null && `${bothWays(t.monthly, t.monthly_unit, d.month.start ?? d.current)} a month`].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="text-brand-600 font-black text-xs">Edit</span>
              </button>
            )}

            {/* Each step of the targets, newest first, with the growth under it */}
            {d.target_history?.length > 0 && (
              <div className="card space-y-2">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Target history</p>
                {d.target_history.map((h) => {
                  const tgt = (v, u) => (v == null ? null : u === 'pct' ? `${v}%` : INR(v))
                  const both = [tgt(h.daily, h.daily_unit) && `${tgt(h.daily, h.daily_unit)} a day`,
                                tgt(h.monthly, h.monthly_unit) && `${tgt(h.monthly, h.monthly_unit)} a month`].filter(Boolean).join(' · ')
                  const span = h.from === h.to ? dayLabel(h.from) : `${dayLabel(h.from)} – ${h.current ? 'now' : dayLabel(h.to)}`
                  return (
                    <div key={h.from} className={`px-3 py-2 border ${h.current ? 'border-brand-300 bg-brand-50/40' : 'border-gray-200 bg-gray-50'}`}>
                      <div className="flex items-baseline gap-2">
                        <span className="text-xs font-black text-gray-800 flex-1 min-w-0">{both || 'No target'}</span>
                        {h.current && <span className="text-[9px] font-black uppercase tracking-widest text-brand-600">now</span>}
                      </div>
                      <p className="text-[10px] text-gray-500">{span} · {h.days} day{h.days === 1 ? '' : 's'}</p>
                      {h.gained != null && (
                        <p className="text-[11px] text-gray-700 mt-0.5">
                          {INR(h.start)} → {INR(h.end)}:{' '}
                          <b className={h.gained >= 0 ? 'text-green-700' : 'text-red-600'}>{h.gained >= 0 ? '+' : '−'}{INR(Math.abs(h.gained))}</b>
                          {h.pct != null && <> ({pctTxt(h.pct)})</>}
                          {h.per_day != null && <span className="text-gray-500"> · {h.per_day >= 0 ? '+' : '−'}{INR(Math.abs(h.per_day))} a day</span>}
                        </p>
                      )}
                      {h.logged_days > 0 && h.daily != null && (
                        <p className="text-[10px] text-gray-500">Daily target hit on {h.hit_days} of {h.logged_days} day{h.logged_days === 1 ? '' : 's'} with a balance</p>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {d.current != null && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Progress title="Today" p={d.today} unit={t.daily_unit} target={t.daily} />
                <Progress title={d.month.name} p={d.month} unit={t.monthly_unit} target={t.monthly} endLabel={`end of ${d.month.name}`}
                  extra={d.month.projected != null && (
                    <p className="text-[11px] text-gray-600 border-t border-amber-50 pt-2">
                      Hit the daily target every day and you end {d.month.name} at <b>{INR(d.month.projected)}</b>
                      {d.month.projected_pct != null && <> ({pctTxt(d.month.projected_pct)} on the month)</>}
                      {' '}({d.month.days_left} day{d.month.days_left === 1 ? '' : 's'} left)
                    </p>
                  )} />
              </div>
            )}

            {d.expected?.length > 0 && <Expected list={d.expected} current={d.current} />}

            {d.projections?.length > 0 && (
              <div className="card">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">If you hit your targets</p>
                <p className="text-[10px] text-gray-400 mb-1.5">
                  From {INR(d.current)} now, {t.monthly != null ? `${bothWays(t.monthly, t.monthly_unit, d.current)} every month` : `${bothWays(t.daily, t.daily_unit, d.current)} every day`}
                  {(t.monthly != null ? t.monthly_unit : t.daily_unit) === 'pct' ? ', compounding' : ''}
                </p>
                {d.projections.map((x) => (
                  <div key={x.months} className="flex items-center gap-2 py-1.5 text-[11px] border-b border-amber-50 last:border-0">
                    <span className="flex-1 font-semibold text-gray-700">In {x.label}</span>
                    <span className="w-20 text-right font-bold text-green-600 tabular-nums">{pctTxt(x.pct)}</span>
                    <span className="w-24 text-right font-black text-gray-900 tabular-nums">{INR(x.balance)}</span>
                  </div>
                ))}
              </div>
            )}

            <Projector current={d.current} />

            <BalanceChart days={d.days} targets={t} />

            {/* Day by day */}
            {d.days.length > 0 && (
              <div className="card">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Day by day</p>
                {(showAll ? d.days : d.days.slice(0, 10)).map((x) => {
                  const hit = x.goal != null && x.change >= x.goal
                  return (
                    <div key={x.day} className="flex items-center gap-2 py-1.5 text-[11px] border-b border-amber-50 last:border-0">
                      <span className="flex-1 min-w-0 font-semibold text-gray-700">{dayLabel(x.day)}</span>
                      <span className={`w-14 text-right font-bold tabular-nums ${x.change >= 0 ? 'text-green-600' : 'text-red-600'}`}>{signed(x.change)}</span>
                      <span className={`w-14 text-right text-[10px] font-bold tabular-nums ${x.change >= 0 ? 'text-green-600' : 'text-red-600'}`}>{pctTxt(x.pct)}</span>
                      <span className="w-20 text-right font-black text-gray-900 tabular-nums">{INR(x.close)}</span>
                      <span className={`w-12 text-right text-[10px] font-bold ${x.goal == null ? 'text-gray-300' : hit ? 'text-green-600' : 'text-gray-400'}`}>
                        {x.goal == null ? '' : hit ? 'hit ✓' : 'missed'}
                      </span>
                    </div>
                  )
                })}
                {d.days.length > 10 && (
                  <button onClick={() => setShowAll((v) => !v)} className="mt-1 text-[11px] font-bold text-brand-500">
                    {showAll ? 'Show fewer' : `Show all ${d.days.length} days`}
                  </button>
                )}
              </div>
            )}

            {/* Every balance written */}
            {d.entries.length > 0 && (
              <div className="card">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Balances written</p>
                {d.entries.slice(0, 15).map((e) => (
                  <div key={e.id} className="flex items-center gap-2 py-1.5 text-[11px] border-b border-amber-50 last:border-0">
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold text-gray-700">{when(e.at)}</span>
                      {e.note && <span className="block text-gray-400 truncate">{e.note}</span>}
                    </span>
                    <span className="font-black text-gray-900 tabular-nums">{INR(e.amount)}</span>
                    <button disabled={busy} onClick={() => run(() => onexDeleteBalance(e.id))}
                      className="text-gray-300 hover:text-red-500 px-1 text-sm disabled:opacity-50" aria-label="Delete">×</button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
