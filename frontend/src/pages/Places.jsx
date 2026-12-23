import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getMyMerchant, getMyMerchants } from '../api'
import Dropdown from '../components/Dropdown'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const fmtDate = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '')
const fmtMonth = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
const SORTS = [
  { value: 'spent', label: 'Most spent' },
  { value: 'payments', label: 'Most payments' },
  { value: 'recent', label: 'Most recent' },
]

let cache = null      // the list, kept while the app is open, so coming back is instant

function Merchant({ m, nav }) {
  const [open, setOpen] = useState(false)
  const [d, setD] = useState(null)
  const [all, setAll] = useState(false)
  const toggle = () => {
    setOpen((o) => !o)
    if (!d) getMyMerchant(m.key).then((r) => setD(r.data)).catch(() => setD({ list: [], months: [] }))
  }
  const top = d ? Math.max(...d.months.map((x) => x.spent), 1) : 1
  const list = d ? (all ? d.list : d.list.slice(0, 8)) : []
  return (
    <div className="card">
      <button onClick={toggle} className="w-full text-left flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-900 break-words">{m.name}</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            {m.category ? `${m.category} · ` : ''}{m.payments} payment{m.payments === 1 ? '' : 's'}{m.last ? ` · last ${fmtDate(m.last)}` : ''}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-sm font-black text-brand-600">{INR(m.spent)}</p>
          <p className="text-[10px] text-gray-400">{m.payments > 1 ? `avg ${INR(m.avg)}` : 'your share'}</p>
        </div>
      </button>
      {open && (
        <div className="mt-3 pt-2 border-t border-amber-100">
          {!d && <p className="text-[11px] text-gray-400">Loading payments…</p>}
          {d?.months?.length > 1 && (
            <div className="mb-3">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1">By month</p>
              <div className="space-y-1">
                {d.months.slice(-6).reverse().map((x) => (
                  <div key={x.month} className="flex items-center gap-2 text-[11px]">
                    <span className="w-12 text-gray-500 shrink-0">{fmtMonth(x.month)}</span>
                    <span className="flex-1 h-2 bg-amber-50">
                      <span className="block h-2 bg-brand-400" style={{ width: `${(x.spent / top) * 100}%` }} />
                    </span>
                    <span className="w-16 text-right font-bold text-gray-800 tabular-nums">{INR(x.spent)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            {list.map((v) => (
              <button key={v.id} onClick={() => nav(v.group_id ? `/groups/${v.group_id}` : '/cards')} className="w-full text-left flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-gray-800 break-words">{v.title || 'No description'}</p>
                  <p className="text-[10px] text-gray-400">{fmtDate(v.date)} · {v.group}{v.category ? ` · ${v.category}` : ''}</p>
                </div>
                <p className="text-xs font-bold text-gray-900 shrink-0">
                  {INR(v.share)}{Math.round(v.share) !== Math.round(v.amount) && <span className="font-normal text-gray-400"> of {INR(v.amount)}</span>}
                </p>
              </button>
            ))}
            {d && d.list.length > 8 && (
              <button onClick={() => setAll((a) => !a)} className="text-[11px] font-bold text-brand-600">
                {all ? 'Show fewer' : `All ${d.list.length} payments`}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * /places - every shop, service and business you've paid that isn't food or
 * drink (that's "Places I've eaten at", under F&B), from your expenses
 * (backend routers/merchants.py): your total, payments, average and last
 * date; tap one for its months and payments.
 */
export default function Places() {
  const nav = useNavigate()
  const [rows, setRows] = useState(cache)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('spent')
  useEffect(() => {
    getMyMerchants().then((r) => { cache = r.data; setRows(r.data) })
      .catch(() => setError('Could not load your places.'))
  }, [])

  const shown = (rows || [])
    .filter((m) => !q.trim() || `${m.name} ${m.category || ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => sort === 'recent' ? (b.last || '').localeCompare(a.last || '')
      : sort === 'payments' ? b.payments - a.payments
      : b.spent - a.spent)
  const total = (rows || []).reduce((s, m) => s + m.spent, 0)

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <h1 className="text-xl font-black tracking-tight">Places I've paid at</h1>
        <p className="text-xs text-gray-400 mt-1">
          {rows ? `${rows.length} shops & services · ${INR(total)} your share` : 'From your expenses'} · food & drink are under{' '}
          <button onClick={() => nav('/food/places')} className="font-bold text-brand-600">F&B</button>
        </p>
        {rows && rows.length > 0 && (
          <div className="flex gap-2 mt-3">
            <input className="input text-sm flex-1 min-w-0" placeholder="Search a place or kind" value={q}
              onChange={(e) => setQ(e.target.value)} autoComplete="off" />
            <Dropdown className="w-40" size="sm" value={sort} onChange={setSort} options={SORTS} />
          </div>
        )}
      </div>

      <div className="px-5 mt-4 space-y-3 max-w-2xl">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!rows && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}
        {rows?.length === 0 && (
          <p className="text-sm text-gray-400 text-center py-10">
            No shops yet. Statement imports and expenses named after a shop or service show up here.
          </p>
        )}
        {rows?.length > 0 && shown.length === 0 && <p className="text-sm text-gray-400 text-center py-6">Nothing matches “{q}”.</p>}
        {shown.map((m) => <Merchant key={m.key} m={m} nav={nav} />)}
        {rows?.length > 0 && (
          <p className="text-[10px] text-gray-400 text-center pt-2">
            Your own share of each payment. A place is the payee on your statement, or a description that names a shop or a known brand; payments to friends aren't counted.
          </p>
        )}
      </div>
    </div>
  )
}
