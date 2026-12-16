import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { adminSpeed } from '../api'

/** /admin/speed - how long each endpoint takes on the server (backend timings.py), slowest first. */
export default function AdminSpeed() {
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const load = () => adminSpeed().then((r) => { setD(r.data); setErr('') }).catch((e) => setErr(e?.response?.data?.detail || "Couldn't load"))
  useEffect(() => { load() }, [])
  const s = (v) => (v >= 1 ? `${v.toFixed(2)}s` : `${Math.round(v * 1000)}ms`)
  const tone = (v) => (v > (d?.slow_over || 2.5) ? 'text-red-600 font-black' : v > 1 ? 'text-amber-600 font-bold' : 'text-gray-700')
  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-3">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-black tracking-tight flex-1">Server speed</h1>
          <button onClick={load} className="px-2.5 py-1 text-[11px] font-semibold border border-amber-300 bg-white rounded">Refresh</button>
        </div>
        {d && <p className="text-xs text-gray-400 mt-1">Since the server started ({d.since}) · red is over {d.slow_over}s · times on the server, not counting the network</p>}
      </div>
      <div className="px-4 md:px-5 max-w-3xl">
        {err && <p className="text-sm text-red-600">{err}</p>}
        {d && (
          <div className="card p-0 overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-amber-200 text-[10px] font-black text-gray-400 uppercase tracking-wider">
                <th className="px-2 py-2 text-left">Endpoint</th><th className="px-2 py-2 text-right">Calls</th>
                <th className="px-2 py-2 text-right">Median</th><th className="px-2 py-2 text-right">95%</th>
                <th className="px-2 py-2 text-right">Worst</th><th className="px-2 py-2 text-right">&gt;{d.slow_over}s</th>
              </tr></thead>
              <tbody>
                {d.routes.map((r) => (
                  <tr key={r.route} className="border-b border-amber-50">
                    <td className="px-2 py-1.5 font-mono text-[11px] text-gray-800 break-all">{r.route}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-gray-500">{r.calls}</td>
                    <td className={`px-2 py-1.5 text-right tabular-nums ${tone(r.median)}`}>{s(r.median)}</td>
                    <td className={`px-2 py-1.5 text-right tabular-nums ${tone(r.p95)}`}>{s(r.p95)}</td>
                    <td className={`px-2 py-1.5 text-right tabular-nums ${tone(r.worst)}`}>{s(r.worst)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-gray-500">{r.slow || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
