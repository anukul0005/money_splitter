import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { onexView, onexAddBalance, onexDeleteBalance, onexSetTargets } from '../api'
import LoadingSpinner from '../components/LoadingSpinner'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const signed = (n) => `${n >= 0 ? '+' : '−'}${INR(Math.abs(n))}`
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

/** One period (today / this month): what it's gained against its target. */
function Progress({ title, p, unit, target, extra }) {
  const has = p.gained != null
  const frac = p.goal ? Math.max(0, Math.min(1, (p.gained || 0) / p.goal)) : 0
  const hit = p.goal != null && has && p.gained >= p.goal
  return (
    <div className="card space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{title}</p>
        {target != null && <p className="text-[10px] text-gray-400">target {unit === 'pct' ? `${target}%` : INR(target)}</p>}
      </div>
      <p className={`text-2xl font-black tabular-nums ${!has ? 'text-gray-300' : p.gained >= 0 ? 'text-green-600' : 'text-red-600'}`}>
        {has ? signed(p.gained) : '—'}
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
      {p.start != null && <p className="text-[10px] text-gray-400">Started at {INR(p.start)}</p>}
      {extra}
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
    const v = Number(String(amount).replace(/[,₹\s]/g, ''))
    if (!amount || Number.isNaN(v)) return
    if (await run(() => onexAddBalance({ amount: v, note: note.trim() || null }))) { setAmount(''); setNote('') }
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
                  <input className="input text-sm flex-1 min-w-0" inputMode="decimal" placeholder="Balance right now, ₹"
                    value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" />
                  <button type="submit" disabled={busy || !amount} className="btn-primary !w-auto px-4 py-2 text-xs disabled:opacity-50">Save</button>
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
                        value={tg[k] ?? ''} onChange={(e) => setTg((x) => ({ ...x, [k]: e.target.value.replace(/[^\d.]/g, '') }))} />
                      <Unit value={tg[`${k}_unit`]} onChange={(u) => setTg((x) => ({ ...x, [`${k}_unit`]: u }))} />
                    </div>
                  </div>
                ))}
                <p className="text-[10px] text-gray-400">A % target is of the balance the day (or month) started with. Leave one empty for no target.</p>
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
                      : [t.daily != null && `${t.daily_unit === 'pct' ? `${t.daily}%` : INR(t.daily)} a day`,
                         t.monthly != null && `${t.monthly_unit === 'pct' ? `${t.monthly}%` : INR(t.monthly)} a month`].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="text-brand-600 font-black text-xs">Edit</span>
              </button>
            )}

            {d.current != null && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Progress title="Today" p={d.today} unit={t.daily_unit} target={t.daily} />
                <Progress title={d.month.name} p={d.month} unit={t.monthly_unit} target={t.monthly}
                  extra={d.month.projected != null && (
                    <p className="text-[11px] text-gray-600 border-t border-amber-50 pt-2">
                      Hit the daily target every day and you end {d.month.name} at <b>{INR(d.month.projected)}</b>
                      {' '}({d.month.days_left} day{d.month.days_left === 1 ? '' : 's'} left)
                    </p>
                  )} />
              </div>
            )}

            {/* Day by day */}
            {d.days.length > 0 && (
              <div className="card">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Day by day</p>
                {(showAll ? d.days : d.days.slice(0, 10)).map((x) => {
                  const hit = x.goal != null && x.change >= x.goal
                  return (
                    <div key={x.day} className="flex items-center gap-2 py-1.5 text-[11px] border-b border-amber-50 last:border-0">
                      <span className="flex-1 min-w-0 font-semibold text-gray-700">{dayLabel(x.day)}</span>
                      <span className={`w-20 text-right font-bold tabular-nums ${x.change >= 0 ? 'text-green-600' : 'text-red-600'}`}>{signed(x.change)}</span>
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
