import { useEffect, useState } from 'react'
import { Line } from 'react-chartjs-2'
import { waterCompare, shareWater } from '../api'
import { dn } from '../utils/displayName'

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const day = (iso) => `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}`
const L = (ml) => (ml >= 1000 ? `${(ml / 1000).toFixed(1).replace(/\.0$/, '')} L` : `${ml} ml`)
const FONT = { size: 10, family: "Num, 'IBM Plex Sans'" }
// you always orange; others in a fixed order
const ME = '#ea580c'
const OTHERS = ['#0284c7', '#7c3aed', '#059669', '#db2777', '#475569']

/**
 * Your water next to the people who share theirs with you (backend
 * wellness /compare) - a line each over the last days, and how each is
 * doing - plus who you share yours with. Water only; drinks stay private.
 */
export default function WaterCompare({ refreshKey }) {
  const [c, setC] = useState(null)
  const [span, setSpan] = useState(14)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')

  useEffect(() => { waterCompare().then((r) => setC(r.data)).catch(() => {}) }, [refreshKey])
  if (!c) return null

  const flip = async (p) => {
    setBusy(p.name); setErr('')
    try { setC((await shareWater(p.name, !p.sharing_with_them)).data) }
    catch (e) { setErr(e.response?.data?.detail || 'Could not change that.') }
    finally { setBusy('') }
  }

  const all = [{ ...c.me, color: ME, label: 'You' }, ...c.others.map((o, i) => ({ ...o, color: OTHERS[i % OTHERS.length], label: dn(o.name) }))]
  const days = c.me.days.slice(-span)
  const data = {
    labels: days.map((x) => day(x.day)),
    datasets: [
      { label: 'Good (2.5 L)', data: days.map(() => 2500), borderColor: '#94a3b8', borderDash: [4, 4], borderWidth: 1.5,
        pointRadius: 0, pointHitRadius: 0 },
      ...all.map((p) => ({
        label: p.label, data: p.days.slice(-span).map((x) => x.ml), borderColor: p.color, backgroundColor: p.color,
        borderWidth: 2, pointRadius: span > 14 ? 0 : 3, pointHoverRadius: 5, tension: 0.25,
      })),
    ],
  }
  const opts = {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        filter: (i) => i.datasetIndex > 0,
        callbacks: { label: (i) => ` ${i.dataset.label}: ${L(i.raw)}` },
      },
    },
    scales: {
      x: { ticks: { font: FONT, maxRotation: 0, autoSkip: true, maxTicksLimit: 7 }, grid: { display: false } },
      y: { beginAtZero: true, suggestedMax: 3000,
           ticks: { maxTicksLimit: 5, font: FONT, callback: (v) => (v >= 1000 ? `${v / 1000}L` : v) }, grid: { color: '#f1f5f9' } },
    },
  }

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-gray-500">Compare</h3>
        {c.others.length > 0 && (
          <div className="flex gap-1">
            {[7, 14, 30].map((n) => (
              <button key={n} onClick={() => setSpan(n)}
                className={`px-2 py-0.5 text-[11px] font-bold border rounded ${span === n ? 'border-sky-600 bg-sky-600 text-white' : 'border-gray-300 text-gray-600 bg-white'}`}>
                {n} days
              </button>
            ))}
          </div>
        )}
      </div>

      {c.others.length === 0 ? (
        <p className="text-xs text-gray-500">No one shares their water with you yet. Share yours below - they can share back from their page.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-600">
            {all.map((p) => (
              <span key={p.name} className="flex items-center gap-1.5"><span className="w-3 h-0.5" style={{ background: p.color }} /><b>{p.label}</b></span>
            ))}
            <span className="flex items-center gap-1.5"><span className="w-3 border-t border-dashed border-slate-400" />Good, 2.5 L</span>
          </div>
          <div className="h-48"><Line data={data} options={opts} /></div>

          <div className="border border-gray-200 rounded-md divide-y divide-gray-100">
            <div className="grid grid-cols-[1fr_repeat(3,minmax(0,auto))] gap-x-3 px-3 py-1.5 text-[10px] font-bold text-gray-400 uppercase tracking-wider">
              <span /> <span className="text-right">Today</span><span className="text-right">7-day avg</span><span className="text-right">Good days</span>
            </div>
            {all.map((p) => {
              const pct = Math.min(1, p.today_ml / (p.goal_ml || 2500))
              return (
                <div key={p.name} className="grid grid-cols-[1fr_repeat(3,minmax(0,auto))] gap-x-3 items-center px-3 py-2 text-xs">
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 font-bold text-gray-800 truncate">
                      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: p.color }} />{p.label}
                    </span>
                    <span className="block h-1.5 bg-gray-100 rounded-sm mt-1 overflow-hidden">
                      <span className="block h-full rounded-sm" style={{ width: `${pct * 100}%`, background: p.color }} />
                    </span>
                  </span>
                  <span className="text-right font-black text-gray-900 num">{L(p.today_ml)}</span>
                  <span className="text-right text-gray-700 num">{L(p.avg7_ml)}</span>
                  <span className="text-right text-gray-700 num">{p.good_days}/30</span>
                </div>
              )
            })}
          </div>
          <p className="text-[10px] text-gray-400">The bar under each name is today against their own goal. Good days: 2.5 L or more, in the last 30.</p>
        </>
      )}

      <div className="pt-2 border-t border-gray-100">
        <p className="text-[11px] font-bold text-gray-700 mb-1.5">Share my water with</p>
        {c.people.length === 0 ? <p className="text-[11px] text-gray-400">No one else has Water & alcohol yet.</p> : (
          <div className="flex flex-wrap gap-1.5">
            {c.people.map((p) => (
              <button key={p.name} disabled={busy === p.name} onClick={() => flip(p)}
                className={`px-2.5 py-1 text-[11px] font-bold border rounded-md disabled:opacity-50 ${p.sharing_with_them ? 'border-sky-600 bg-sky-50 text-sky-800' : 'border-gray-300 bg-white text-gray-600'}`}>
                {p.sharing_with_them ? '✓ ' : ''}{dn(p.name)}{p.they_share ? ' · shares with you' : ''}
              </button>
            ))}
          </div>
        )}
        <p className="text-[10px] text-gray-400 mt-1.5">They see your water days only - never your drinks. Tap again to stop.</p>
        {err && <p className="text-[11px] text-red-600 mt-1">{err}</p>}
      </div>
    </div>
  )
}
