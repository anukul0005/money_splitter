import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  getCardBillDetails, readCardBillDetails, listCards, fetchCardMonth, getCardCategories, setCardLineCategory,
  getCardPassword, setCardPassword, setCardNumber, scanCardEmis, setPassOnGap, listCardBanks, setCardBankPassword, deleteCardBank, revealBankPassword,
} from '../api'
import Dropdown from '../components/Dropdown'
import { PassOnSheet, emiOf, passable } from '../components/PassOn'
import { cardLineToGroup, renameMerchant, addOnMe } from '../api'
import { useUser } from '../UserContext'
import { dn } from '../utils/displayName'
import { ask } from '../components/ConfirmDialog'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '')
const longDay = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : 'No date')
const monthName = (period) => (period ? new Date(`${period}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : '')
const Label = ({ children }) => <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">{children}</p>

const FILTERS = [['all', 'All'], ['spends', 'Spends'], ['credits', 'Payments & refunds'], ['fees', 'Fees']]

const isSpend = (x) => x.type === 'debit' && x.category !== 'Card fees & interest'
const addDays = (iso, n) => {
  const t = new Date(`${iso}T00:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000)

/**
 * The bill period cut into its first 10 days, middle 10 and the rest
 * (a 30-day bill: 10/10/10, a 31-day one: 10/10/11), with what was spent
 * in each. Spends only - payments, refunds and fees don't count. A
 * transaction dated a day outside the period (banks post a few that way)
 * goes in the nearest window.
 */
function billWindows(summary, transactions) {
  const dated = transactions.filter((x) => x.date)
  let from = summary.period_from, to = summary.period_to
  if (!from || !to) {
    if (!dated.length) return null
    const ds = dated.map((x) => x.date).sort()
    from = from || ds[0]
    to = to || ds[ds.length - 1]
  }
  const length = daysBetween(from, to) + 1
  if (length < 15) return null      // too short a period to split in three
  const bounds = [[0, 9], [10, 19], [20, length - 1]]
  const names = ['First 10 days', 'Middle 10 days', `Last ${length - 20} days`]
  const wins = bounds.map(([a, b], i) => ({
    key: i, name: names[i], from: addDays(from, a), to: addDays(from, b),
    days: b - a + 1, amount: 0, count: 0,
  }))
  for (const x of dated) {
    if (!isSpend(x)) continue
    const off = daysBetween(from, x.date)
    const w = wins[off < 10 ? 0 : off < 20 ? 1 : 2]
    w.amount += x.amount
    w.count += 1
  }
  const total = wins.reduce((t, w) => t + w.amount, 0)
  return total > 0 ? { wins, total } : null
}

function windowOf(win, x) {
  if (!win || !x.date) return false
  const { key, from, to } = win
  // the outer windows also take the stray day or two outside the period
  return (key === 0 || x.date >= from) && (key === 2 || x.date <= to)
}

function SpendWindows({ data, selected, onSelect }) {
  const { wins, total } = data
  const max = Math.max(...wins.map((w) => w.amount), 1)
  const top = wins.reduce((a, b) => (b.amount > a.amount ? b : a))
  const share = (w) => Math.round((w.amount / total) * 100)
  return (
    <div className="card space-y-3">
      <div className="flex items-baseline justify-between">
        <Label>When in the bill</Label>
        <span className="text-[11px] text-gray-500">{INR(total)} spent</span>
      </div>
      <p className="text-xs text-gray-700">
        <b>{share(top)}%</b> of this bill was spent in the <b>{top.name.toLowerCase()}</b>
        {` (${day(top.from)} – ${day(top.to)}).`}
      </p>
      <div className="grid grid-cols-3 gap-3 pt-1" role="list">
        {wins.map((w) => {
          const on = selected === w.key
          const dim = selected != null && !on
          return (
            <button
              key={w.key}
              role="listitem"
              onClick={() => onSelect(on ? null : w.key)}
              aria-pressed={on}
              title={`${w.name}: ${INR(w.amount)} over ${w.count} transaction${w.count === 1 ? '' : 's'}, ${INR(Math.round(w.amount / w.days))} a day`}
              className={`text-left transition-opacity ${dim ? 'opacity-40' : ''}`}
            >
              <p className="text-sm font-black text-gray-900 tabular-nums">{INR(Math.round(w.amount))}</p>
              <p className="text-[10px] text-gray-500 tabular-nums">{share(w)}%</p>
              {/* bar area: a fixed-height track, the bar anchored to its floor */}
              <div className="h-28 mt-1.5 flex items-end border-b border-amber-200">
                <div
                  className={`w-full rounded-t ${on ? 'bg-brand-500' : 'bg-brand-400'}`}
                  style={{ height: `${Math.max((w.amount / max) * 100, w.amount > 0 ? 3 : 0)}%` }}
                />
              </div>
              <p className="text-[11px] font-bold text-gray-800 mt-1.5 leading-tight">{w.name}</p>
              <p className="text-[10px] text-gray-500">{day(w.from)} – {day(w.to)}</p>
              <p className="text-[10px] text-gray-400 mt-0.5 tabular-nums">
                {w.count} txn{w.count === 1 ? '' : 's'} · {INR(Math.round(w.amount / w.days))}/day
              </p>
            </button>
          )
        })}
      </div>
      {selected != null && (
        <p className="text-[11px] text-brand-500 font-bold">
          Showing {wins[selected].name.toLowerCase()} below · tap it again for all
        </p>
      )}
    </div>
  )
}

/**
 * One credit card bill's detailed breakup, read from its statement PDF
 * (backend card_details.py): the summary, spending by category, the
 * biggest merchants and every transaction. Read once in the background,
 * then saved - this polls while it's being read.
 */
/**
 * A bill's spending by the day: the average over every day of the billing
 * period (days with nothing spent count too), how many days had any spend,
 * and the typical spend - the average of the middle of the amounts (25th to
 * 80th percentile), so a one-off big buy or a run of tiny ones don't skew it.
 */
function SpendStats({ spends, from, to }) {
  if (!spends.length) return null
  const dated = spends.filter((x) => x.date).map((x) => x.date).sort()
  const start = from || dated[0], end = to || dated[dated.length - 1]
  const days = start && end ? Math.max(1, daysBetween(start, end) + 1) : 0
  const total = spends.reduce((s, x) => s + x.amount, 0)
  const active = new Set(dated).size
  const amounts = spends.map((x) => x.amount).sort((a, b) => a - b)
  const at = (q) => amounts[Math.min(amounts.length - 1, Math.max(0, Math.round(q * (amounts.length - 1))))]
  const lo = at(0.25), hi = at(0.8)
  const mid = amounts.filter((a) => a >= lo && a <= hi)
  const typical = mid.reduce((s, a) => s + a, 0) / Math.max(mid.length, 1)
  return (
    // Two small cards on one line: per day (with the days that had any spend),
    // and the typical spend (with how many of the spends it's the middle of)
    <div className="grid grid-cols-2 gap-2">
      <div className="card !p-3">
        <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Average per day</p>
        <p className="text-lg font-black text-gray-900 mt-0.5 tracking-tight">{days > 0 ? INR(Math.round(total / days)) : '—'}</p>
        <p className="text-[10px] text-gray-400"><b className="text-brand-600">{active} / {days}</b> days with spending</p>
      </div>
      <div className="card !p-3">
        <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Typical spend</p>
        <p className="text-lg font-black text-gray-900 mt-0.5 tracking-tight">{INR(Math.round(typical))}</p>
        <p className="text-[10px] text-gray-400" title={`${INR(Math.round(lo))} – ${INR(Math.round(hi))}, outliers left out`}>
          middle {mid.length} of {amounts.length} spends
        </p>
      </div>
    </div>
  )
}

// People's colours on the "who pays" bar - fixed order, yours always orange
const WHO_COLORS = ['#0284c7', '#7c3aed', '#059669', '#d97706', '#db2777', '#475569']

/**
 * What of this bill's spends is whose: passed on to someone (a loan - their
 * EMI instalments included), their share of a spend put in a group, and the
 * rest - yours. A purchase that went on EMI counts only what this bill
 * charges; what's passed on of it beyond that comes in later bills.
 */
function WhoPays({ d, kept, me }) {
  const lc = (n) => (n || '').toLowerCase()
  const people = {}     // name -> { loans, groups, later, lines }
  const P = (n) => (people[n] ||= { loans: 0, groups: 0, later: 0, lines: 0 })
  let alone = 0, inGroups = 0, fees = 0
  for (const x of kept) {
    if (x.type !== 'debit') continue
    const line = String(d.transactions.indexOf(x))
    const eff = Math.max(0, x.amount - (x.on_emi || 0))
    if (x.category === 'Card fees & interest') { fees += eff; continue }
    const sent = d.transfers?.[line] || []
    const covered = d.emi_covered?.[line]
    const grp = d.in_groups?.[line]
    if (sent.length) {
      const total = sent.reduce((a, t) => a + t.amount, 0)
      const onBill = Math.min(total, eff)
      for (const t of sent) {
        const p = P(t.to)
        const here = total ? onBill * (t.amount / total) : 0
        p.loans += here; p.later += t.amount - here; p.lines += 1
      }
      alone += eff - onBill
    } else if (covered) {
      const p = P(covered.to); p.loans += eff; p.lines += 1
    } else if (grp?.shares && Object.keys(grp.shares).length) {
      const sum = Object.values(grp.shares).reduce((a, v) => a + v, 0) || 1
      for (const [n, v] of Object.entries(grp.shares)) {
        const part = eff * (v / sum)
        if (lc(n) === lc(me)) inGroups += part
        else { const p = P(n); p.groups += part; p.lines += 1 }
      }
    } else {
      alone += eff
    }
  }
  const rows = Object.entries(people).map(([name, v]) => ({ name, ...v, total: v.loans + v.groups }))
    .filter((r) => r.total > 0.5 || r.later > 0.5).sort((a, b) => b.total - a.total)
  const theirs = rows.reduce((a, r) => a + r.total, 0)
  const mine = alone + inGroups + fees
  const all = theirs + mine
  if (!rows.length || all < 1) return null
  const pct = (v) => (all ? Math.round((v / all) * 100) : 0)
  const color = (i) => WHO_COLORS[i % WHO_COLORS.length]
  return (
    <div className="card space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <Label>Who pays this bill</Label>
        <span className="text-[11px] text-gray-500">{INR(Math.round(all))} of spends</span>
      </div>
      <div className="flex h-3 w-full overflow-hidden rounded-sm bg-gray-100 gap-[2px]">
        <div style={{ width: `${(mine / all) * 100}%`, background: '#ea580c' }} title={`You ${INR(Math.round(mine))}`} />
        {rows.map((r, i) => r.total > 0.5 && (
          <div key={r.name} style={{ width: `${(r.total / all) * 100}%`, background: color(i) }} title={`${dn(r.name)} ${INR(Math.round(r.total))}`} />
        ))}
      </div>
      <div className="divide-y divide-amber-100 border border-amber-100 rounded-md">
        <div className="flex items-start justify-between gap-3 px-3 py-2">
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: '#ea580c' }} />Your share
            </span>
            <span className="block text-[10px] text-gray-500 mt-0.5">
              {[alone > 0.5 && `${INR(Math.round(alone))} just yours`, inGroups > 0.5 && `${INR(Math.round(inGroups))} your share in groups`,
                fees > 0.5 && `${INR(Math.round(fees))} fees & interest`].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className="text-right shrink-0">
            <span className="block text-sm font-black text-gray-900">{INR(Math.round(mine))}</span>
            <span className="block text-[10px] text-gray-400">{pct(mine)}%</span>
          </span>
        </div>
        {rows.map((r, i) => (
          <div key={r.name} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-sm font-bold text-gray-900">
                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: color(i) }} />{dn(r.name)}
              </span>
              <span className="block text-[10px] text-gray-500 mt-0.5">
                {[r.loans > 0.5 && `${INR(Math.round(r.loans))} passed on`, r.groups > 0.5 && `${INR(Math.round(r.groups))} share in groups`,
                  r.later > 0.5 && `+ ${INR(Math.round(r.later))} in EMIs on later bills`].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="text-right shrink-0">
              <span className="block text-sm font-black text-gray-900">{INR(Math.round(r.total))}</span>
              <span className="block text-[10px] text-gray-400">{pct(r.total)}%</span>
            </span>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-gray-400">
        Others owe you {INR(Math.round(theirs))} of this bill - through the loans you passed on and their shares of spends in groups.
        Payments and refunds on the bill aren't part of this.
      </p>
    </div>
  )
}

function BillBreakup({ billId: id }) {
  const me = useUser()?.name
  const nav = useNavigate()
  const [passing, setPassing] = useState(null)     // { x, line } - the spend being passed on
  // Filing a spend yourself: the line being re-filed, and the list to pick from
  const [filing, setFiling] = useState(null)       // { line, category, subcategory }
  const [taxonomy, setTaxonomy] = useState(null)
  const startFiling = (line, x) => {
    setFiling({ line, category: x.category, subcategory: x.subcategory || '' })
    if (!taxonomy) getCardCategories().then((r) => setTaxonomy(r.data.categories)).catch(() => setTaxonomy({}))
  }
  const saveFiling = async () => {
    try {
      await setCardLineCategory(id, filing.line, { category: filing.category, subcategory: filing.subcategory || null })
      setFiling(null)
      setD((await getCardBillDetails(id)).data)
    } catch (e) { setError(e.response?.data?.detail || 'Could not save the category.') }
  }
  // Renaming a merchant: shared with everyone and final (MerchantName)
  const [naming, setNaming] = useState(null)       // { line, description, name }
  const saveName = async (name) => {
    try {
      await renameMerchant(naming.description, name)
      setNaming(null)
      setD((await getCardBillDetails(id)).data)
    } catch (e) { setError(e.response?.data?.detail || 'Could not rename the merchant.') }
  }
  // A line you bear yourself: onto the On me page (what's not passed on of it)
  const keepingRef = useRef(false)
  const keepOnMe = async (x, line, amount) => {
    if (keepingRef.current || amount < 0.01) return
    keepingRef.current = true
    try {
      await addOnMe({ title: x.name || x.venue || x.description, amount: Number(amount.toFixed(2)), day: x.date,
        card_ref: `bill:${id}:${line}`, source: d?.bill?.card || null })
      setD((await getCardBillDetails(id)).data)
    } catch (e) { setError(e.response?.data?.detail || 'Could not keep it on you.') }
    finally { keepingRef.current = false }
  }
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [category, setCategory] = useState(null)
  const [windowKey, setWindowKey] = useState(null)   // a "When in the bill" column, tapped
  const started = useRef(false)

  // Each bill shown gets a generation number; a poll from a bill the
  // month picker has since moved away from (or a closed page) is dropped.
  const gen = useRef(0)
  const poll = async (g) => {
    if (g !== gen.current) return
    try {
      let r = (await getCardBillDetails(id)).data
      if (g !== gen.current) return
      if (r.status === 'none' && !started.current) {
        started.current = true
        await readCardBillDetails(id)
        r = { ...r, status: 'reading', step: 'Opening the statement email…', progress: 0.01 }
      }
      setD(r)
      if (r.status === 'reading') setTimeout(() => poll(g), 2000)
    } catch (e) {
      if (g === gen.current) setError(e.response?.data?.detail || 'Could not load this bill.')
    }
  }
  useEffect(() => {
    const g = ++gen.current
    started.current = false
    setD(null); setError(''); setFilter('all'); setCategory(null)
    poll(g)
    return () => { gen.current++ }
  }, [id])

  // EMI bookings: looked for in Gmail only when you tap "Find EMI bookings"
  const [emiBusy, setEmiBusy] = useState(false)
  const findEmis = async () => {
    setEmiBusy(true); setError('')
    try {
      const r = await scanCardEmis()
      const fresh = await getCardBillDetails(id)
      setD(fresh.data)
      if (!r.data.added && !Object.keys(fresh.data.emi_bookings || {}).length) setError('No EMI booking emails found for this bill.')
    } catch (e) { setError(e.response?.data?.detail || 'Could not look for EMI bookings.') }
    finally { setEmiBusy(false) }
  }
  const readAgain = async () => {
    setError('')
    try {
      await readCardBillDetails(id)
      setD((x) => ({ ...x, status: 'reading', step: 'Opening the statement email…', progress: 0.01 }))
      const g = gen.current
      setTimeout(() => poll(g), 2000)
    } catch (e) { setError(e.response?.data?.detail || 'Could not start reading.') }
  }

  const b = d?.bill
  if (error && !d) return <p className="text-sm text-red-600">{error}</p>
  // an already-read bill: a quiet placeholder for the moment it takes, no 0%
  if (!d) return (
    <div className="space-y-3 animate-pulse" aria-label="Loading the bill">
      <div className="card h-40" />
      <div className="card h-28" />
      <div className="card h-56" />
    </div>
  )
  if (d.status === 'reading') return (
    <div>
      {/* A progress bar with the step it's on (the server reports how far along it is) */}
      <div className="card py-6 px-5 space-y-2">
        <div className="flex items-baseline justify-between text-[11px]">
          <span className="text-gray-700 font-semibold">{d?.step || 'Loading…'}</span>
          <span className="font-black text-gray-900 tabular-nums">{Math.round((d?.progress || 0) * 100)}%</span>
        </div>
        <div className="h-2 bg-amber-100 overflow-hidden">
          <div className="h-full bg-brand-400 transition-all duration-700" style={{ width: `${Math.max(2, (d?.progress || 0) * 100)}%` }} />
        </div>
        <p className="text-[10px] text-gray-400">The first read of a statement takes up to a minute. After that it opens instantly.</p>
      </div>
    </div>
  )
  if (d.status === 'error') return (
    <div>
      <div className="space-y-3">
        <p className="text-sm text-red-600">{d.error}</p>
        {/password/i.test(d.error || '') && (
          <p className="text-[11px] text-gray-500">Set this card's PDF password in the section below, then try again.</p>
        )}
        <button onClick={readAgain} className="btn-primary py-2.5 text-xs w-full">Try again</button>
      </div>
    </div>
  )

  const s = d.summary || {}
  const t = d.totals
  // Lines that aren't this bill's (a statement's worked example, a line dated
  // outside it) are kept on the server, marked - shown only behind a note here
  const kept = d.transactions.filter((x) => !x.excluded)
  const leftOut = d.transactions.filter((x) => x.excluded)
  const windows = billWindows(s, kept)
  const win = windows && windowKey != null ? windows.wins[windowKey] : null
  const txns = kept.filter((x) => {
    if (win) return isSpend(x) && windowOf(win, x)
    if (category) return x.category === category && x.type === 'debit'
    if (filter === 'spends') return x.type === 'debit' && x.category !== 'Card fees & interest'
    if (filter === 'credits') return x.type === 'credit'
    if (filter === 'fees') return x.category === 'Card fees & interest'
    return true
  })
  // What the lines shown add up to: debits less credits (a CR line is money back)
  const shownDebits = txns.filter((x) => x.type === 'debit').reduce((a, x) => a + Math.max(x.amount - (x.on_emi || 0), 0), 0)
  const shownCredits = txns.filter((x) => x.type === 'credit').reduce((a, x) => a + x.amount, 0)
  const nDebits = txns.filter((x) => x.type === 'debit').length
  const nCredits = txns.length - nDebits
  const maxCat = Math.max(...d.by_category.map((c) => c.amount), 1)
  const rows = [
    ['Previous balance', s.previous_balance, ''],
    ['Payments & credits', s.payments_credits, '−'],
    ['Purchases & debits', s.purchases_debits, '+'],
    ['Fees & charges', s.fees_charges, '+'],
    ['Interest', s.interest, '+'],
    ['Taxes', s.taxes, '+'],
  ].filter((r) => r[1] != null)

  return (
    <div>
      <div className="space-y-4">

        {/* Summary */}
        <div className="card space-y-2">
          <Label>Statement summary</Label>
          {s.period_from && s.period_to && (
            <p className="text-[11px] text-gray-400">{day(s.period_from)} – {day(s.period_to)}</p>
          )}
          <div className="space-y-1.5 pt-1">
            {rows.map(([label, v, sign]) => (
              <div key={label} className="flex items-center justify-between text-xs">
                <span className="text-gray-600">{label}</span>
                <span className={`font-bold ${sign === '−' ? 'text-green-700' : 'text-gray-800'}`}>{sign}{INR(v)}</span>
              </div>
            ))}
            {/* SBI: what's outstanding, less the EMI principal billed in later months, is what's due now */}
            {s.total_outstanding != null && s.total_due != null && s.total_outstanding - s.total_due >= 1 && (
              <>
                <div className="flex items-center justify-between text-xs pt-1.5 border-t border-dashed border-amber-200">
                  <span className="text-gray-600">Total outstanding</span>
                  <span className="font-bold text-gray-800">{INR(s.total_outstanding)}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-gray-600">On EMI - billed in later months</span>
                  <span className="font-bold text-green-700">−{INR(s.total_outstanding - s.total_due)}</span>
                </div>
              </>
            )}
            <div className="flex items-center justify-between text-sm pt-1.5 border-t border-dashed border-amber-200">
              <span className="font-bold text-gray-900">Total due</span>
              <span className="font-black text-gray-900">{INR(s.total_due ?? b.total_due ?? 0)}</span>
            </div>
            {s.minimum_due != null && (
              <div className="flex items-center justify-between text-[11px] text-gray-500">
                <span>Minimum due</span><span>{INR(s.minimum_due)}</span>
              </div>
            )}
          </div>
          {d.check && (
            <p className={`text-[11px] font-bold pt-1 ${d.check.ok ? 'text-green-700' : 'text-amber-700'}`}>
              {d.check.ok
                ? (d.check.view === 'due'
                  ? `✓ The transactions below add up to the amount due${d.check.on_emi ? ` - ${INR(d.check.on_emi)} of purchases went on EMI and counts as this month's instalments` : ''}`
                  : d.check.on_emi ? '✓ The transactions below add up to the total outstanding' : '✓ The transactions below add up to this bill')
                : `The transactions add up to ${INR(d.check.expected)}, the bill says ${INR(d.check.total_due)} - a line or two may not have been read`}
            </p>
          )}
          {(s.credit_limit != null || s.reward_points != null) && (
            <p className="text-[11px] text-gray-400">
              {s.credit_limit != null ? `Limit ${INR(s.credit_limit)}` : ''}
              {s.available_limit != null ? ` · available ${INR(s.available_limit)}` : ''}
              {s.reward_points != null ? ` · ${Number(s.reward_points).toLocaleString('en-IN')} reward points` : ''}
            </p>
          )}
        </div>

        <WhoPays d={d} kept={kept} me={me} />

        <SpendStats spends={kept.filter(isSpend)} from={s.period_from} to={s.period_to} />

        {/* By category */}
        <div className="card space-y-2.5">
          <div className="flex items-baseline justify-between">
            <Label>Where it went</Label>
            <span className="text-[11px] text-gray-500">{INR(t.spent)} spent{t.fees > 0 ? ` + ${INR(t.fees)} fees` : ''}</span>
          </div>
          {d.by_category.length === 0 && <p className="text-xs text-gray-500">No spends on this bill.</p>}
          {d.by_category.map((c) => (
            <button key={c.category} onClick={() => { setCategory(category === c.category ? null : c.category); setFilter('all'); setWindowKey(null) }}
              className={`w-full text-left ${category && category !== c.category ? 'opacity-40' : ''}`}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-gray-800">{c.category}</span>
                <span className="text-gray-600"><b className="text-gray-900">{INR(c.amount)}</b> · {c.share}%</span>
              </div>
              <div className="h-1.5 bg-amber-100 mt-1">
                <div className="h-1.5 bg-brand-400" style={{ width: `${(c.amount / maxCat) * 100}%` }} />
              </div>
              <p className="text-[10px] text-gray-400 mt-0.5">{c.count} transaction{c.count === 1 ? '' : 's'}</p>
            </button>
          ))}
          {category && <p className="text-[11px] text-brand-500 font-bold">Showing {category} below · tap it again for all</p>}
        </div>

        {/* First / middle / last 10 days */}
        {windows && (
          <SpendWindows
            data={windows}
            selected={windowKey}
            onSelect={(k) => { setWindowKey(k); setCategory(null); setFilter('all') }}
          />
        )}

        {/* Merchants */}
        {d.top_merchants.length > 0 && (
          <div className="card space-y-1.5">
            <Label>Biggest merchants</Label>
            {d.top_merchants.map((m, i) => (
              <div key={m.name} className="flex items-center justify-between text-xs py-0.5">
                <span className="text-gray-700"><span className="text-gray-300 mr-1.5">{i + 1}</span>{m.name}
                  {m.count > 1 && <span className="text-gray-400"> · {m.count}×</span>}</span>
                <span className="font-bold text-gray-900">{INR(m.amount)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Transactions */}
        <div className="card space-y-3">
          <div className="flex items-baseline justify-between">
            <Label>Transactions</Label>
            <span className="text-[11px] text-gray-400">{txns.length} of {t.count}</span>
          </div>
          {!category && !win && (
            <div className="flex gap-1.5 flex-wrap">
              {FILTERS.map(([k, l]) => (
                <button key={k} onClick={() => setFilter(k)}
                  className={`px-2.5 py-1 text-[11px] font-bold border rounded-md ${filter === k ? 'bg-brand-400 border-brand-400 text-white' : 'border-amber-200 text-gray-600'}`}>
                  {l}
                </button>
              ))}
            </div>
          )}
          {txns.length > 0 && (
          <table className="w-full text-xs table-fixed">
            <colgroup><col className="w-[3.25rem]" /><col /><col className="w-[5.75rem]" /></colgroup>
            <thead>
              <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                <th className="text-left font-bold pb-1">Date</th>
                <th className="text-left font-bold pb-1">Merchant</th>
                <th className="text-right font-bold pb-1">Amount</th>
              </tr>
            </thead>
            <tbody>
              {txns.map((x, i) => {
                const line = d.transactions.indexOf(x)
                const sent = d.transfers?.[String(line)] || []
                const sentTotal = sent.reduce((s, t) => s + t.amount, 0)
                const covered = d.emi_covered?.[String(line)]   // a later instalment of an EMI already passed on
                const booking = d.emi_bookings?.[String(line)]  // the bank turned this purchase into an EMI (card_emi.py)
                return (
                <tr key={i} className={`align-top border-t border-amber-100 ${x.type === 'credit' ? 'bg-green-50/60' : ''}`}>
                  <td className="py-1.5 pr-1.5 text-[10px] font-semibold text-gray-500 whitespace-nowrap" title={longDay(x.date)}>
                    {x.date ? day(x.date) : '-'}
                  </td>
                  <td className="py-1.5 pr-2 min-w-0 break-words">
                    <p className="text-xs font-semibold text-gray-800 leading-snug">
                      {/* the merchant's name is the link: tap to rename it (shared, final) */}
                      <button onClick={() => setNaming({ line, description: x.description, name: x.name || x.venue || '' })}
                        title="Rename this merchant"
                        className="text-left underline decoration-dotted decoration-gray-400 underline-offset-2 hover:text-brand-600">
                        {x.name || x.description}
                      </button>
                      {x.venue && !x.name && <span className="text-brand-600"> · {x.venue}</span>}
                    </p>
                    {x.name && <p className="text-[10px] text-gray-400 truncate">on the statement: {x.description}</p>}
                    {naming?.line === line && (
                      <form onSubmit={(e) => { e.preventDefault(); saveName(naming.name) }}
                        className="mt-1 p-1.5 bg-amber-50 border border-amber-200 rounded-md space-y-1">
                        <div className="flex items-center gap-1.5">
                          <input autoFocus value={naming.name} maxLength={120} placeholder="What this merchant is called"
                            onChange={(e) => setNaming((n) => ({ ...n, name: e.target.value }))}
                            className="flex-1 min-w-0 text-xs border border-amber-200 rounded px-2 py-1 bg-white" />
                          <button type="submit" disabled={!naming.name.trim()} className="text-[11px] font-black text-brand-600 px-1 disabled:opacity-40">Save</button>
                          <button type="button" onClick={() => setNaming(null)} className="text-[11px] font-bold text-gray-400">✕</button>
                        </div>
                        <p className="text-[10px] text-gray-500">
                          Every line of this merchant, on every bill - everyone's - will show and be passed on under this name.
                          {x.name && <> <button type="button" onClick={() => saveName('')} className="font-bold text-gray-500 underline">Use the statement's name</button></>}
                        </p>
                      </form>
                    )}
                    <p className="text-[10px] text-gray-400">
                      {x.time ? `${x.time} · ` : ''}
                      {/* a spend's category: tap to file it yourself (kept for the merchant, every bill) */}
                      {x.type === 'debit' && x.category !== 'Card fees & interest' ? (
                        <button onClick={() => startFiling(line, x)} className="underline decoration-dotted underline-offset-2 hover:text-brand-500">
                          {x.category}{x.subcategory ? ` · ${x.subcategory}` : ''}
                        </button>
                      ) : <>{x.category}{x.subcategory ? ` · ${x.subcategory}` : ''}</>}
                      {x.category_by === 'you' ? ' · filed by you' : x.category_by === 'shared' ? ' · known merchant' : ''}
                      {x.kind === 'refund' ? ' · refund' : x.kind === 'cashback' ? ' · cashback' : ''}
                      {x.foreign_amount ? ` · ${x.currency} ${Number(x.foreign_amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : ''}
                    </p>
                    {filing?.line === line && (
                      <div className="mt-1 p-1.5 bg-amber-50 border border-amber-200 rounded-md">
                        {!taxonomy ? <p className="text-[10px] text-gray-400">Loading…</p> : (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Dropdown size="sm" className="flex-1 min-w-[7rem]" value={filing.category} placeholder="Category"
                              onChange={(v) => setFiling((f) => ({ ...f, category: v, subcategory: '' }))}
                              options={Object.keys(taxonomy).map((c) => ({ value: c, label: c }))} />
                            {(taxonomy[filing.category] || []).length > 0 && (
                              <Dropdown size="sm" className="flex-1 min-w-[7rem]" value={filing.subcategory} placeholder="Sub (optional)"
                                onChange={(v) => setFiling((f) => ({ ...f, subcategory: v }))}
                                options={taxonomy[filing.category].map((c) => ({ value: c, label: c }))} />
                            )}
                            <button onClick={saveFiling} className="text-[11px] font-black text-brand-600 px-1">Save</button>
                            <button onClick={() => setFiling(null)} className="text-[11px] font-bold text-gray-400">✕</button>
                          </div>
                        )}
                      </div>
                    )}
                    {x.on_emi > 0 && (
                      <p className="text-[10px] text-gray-500 mt-0.5">
                        {x.on_emi >= x.amount - 0.5 ? 'All' : `${INR(x.on_emi)} of it`} went on EMI - billed as monthly instalments, not counted here
                      </p>
                    )}
                    {booking && (
                      <p className="text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-px mt-0.5 inline-block">
                        On EMI{booking.bank ? ` with ${booking.bank}` : ''} · {booking.tenure} × {INR(booking.instalments[1]?.emi ?? booking.instalments[0]?.emi ?? 0)}
                        {booking.rate_pct != null ? ` · ${booking.rate_pct}% a year` : ''} · costs {INR(booking.total)} in all
                      </p>
                    )}
                    {sent.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-0.5">
                        {sent.map((t) => (
                          <button key={t.loan_id} onClick={() => nav(`/loans?tab=loans&loan=${t.loan_id}`)}
                            className="text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 rounded px-1.5 py-px">
                            → {t.to} {INR(t.amount)}
                          </button>
                        ))}
                      </div>
                    )}
                    {covered && (
                      <button onClick={() => nav(`/loans?tab=loans&loan=${covered.loan_id}`)}
                        className="text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 rounded px-1.5 py-px mt-0.5">
                        → {covered.to} · EMI {covered.at} of {covered.of}, in the loan already
                      </button>
                    )}
                    {d.in_groups?.[String(line)] && (
                      <button onClick={() => nav(`/groups/${d.in_groups[String(line)].group_id}`)}
                        className="text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 rounded px-1.5 py-px mt-0.5">
                        → {d.in_groups[String(line)].matched ? `already in ${d.in_groups[String(line)].group} as "${d.in_groups[String(line)].matched}"` : `in ${d.in_groups[String(line)].group}`}
                      </button>
                    )}
                    {d.on_me?.[String(line)] && (
                      <button onClick={() => nav('/on-me')}
                        className="text-[10px] font-bold text-brand-700 bg-amber-50 border border-amber-200 px-1.5 py-px mt-0.5">
                        → on me {INR(d.on_me[String(line)].amount)}{d.on_me[String(line)].paid_on ? ' · paid' : ''}
                      </button>
                    )}
                    {!d.on_me?.[String(line)] && !covered && !d.in_groups?.[String(line)] && x.category !== 'Card fees & interest' && (x.type === 'debit' || emiOf(x)) && sentTotal < (booking ? booking.total : passable(x)) - 0.5 && (
                      <span className="flex gap-3 mt-0.5">
                        <button onClick={() => setPassing({ x, line, already: sentTotal })}
                          className="text-[10px] font-bold text-brand-500">{sent.length ? '+ pass on more' : 'Split / pass on'}</button>
                        {/* what's left of it is yours: onto the On me page */}
                        <button onClick={() => keepOnMe(x, line, Math.max(x.amount - (x.on_emi || 0), 0) - sentTotal)}
                          className="text-[10px] font-bold text-gray-500">Keep on me</button>
                      </span>
                    )}
                  </td>
                  <td className={`py-1.5 text-xs font-bold text-right whitespace-nowrap tabular-nums ${x.type === 'credit' ? 'text-green-700' : 'text-gray-900'}`}>
                    {x.on_emi > 0 ? (
                      <>
                        {INR(Math.max(x.amount - x.on_emi, 0))}
                        <span className="block text-[10px] font-normal text-gray-400 line-through">{INR(x.amount)}</span>
                      </>
                    ) : <>{INR(x.amount)}{x.type === 'credit' && <span className="text-[10px] font-black"> CR</span>}</>}
                  </td>
                </tr>
                )
              })}
            </tbody>
            {/* The lines shown, summed - CR lines are money back, so they come off */}
            <tfoot className="text-xs tabular-nums">
              <tr className="border-t-2 border-amber-200">
                <td />
                <td className="pt-2 text-gray-600">Debits <span className="text-gray-400">· {nDebits}</span></td>
                <td className="pt-2 text-right font-bold text-gray-900">{INR(shownDebits.toFixed(2))}</td>
              </tr>
              {nCredits > 0 && (
                <tr>
                  <td />
                  <td className="pt-0.5 text-gray-600">Credits <span className="text-gray-400">· {nCredits}</span></td>
                  <td className="pt-0.5 text-right font-bold text-green-700">{INR(shownCredits.toFixed(2))}<span className="text-[10px] font-black"> CR</span></td>
                </tr>
              )}
              <tr>
                <td />
                <td className="pt-1 font-bold text-gray-900">{nCredits > 0 ? 'Net (debits − credits)' : 'Total'}</td>
                <td className={`pt-1 text-right font-black ${shownDebits - shownCredits < 0 ? 'text-green-700' : 'text-gray-900'}`}>
                  {INR(Math.abs(shownDebits - shownCredits).toFixed(2))}{shownDebits - shownCredits < -0.005 && <span className="text-[10px]"> CR</span>}
                </td>
              </tr>
            </tfoot>
          </table>
          )}
          {txns.length === 0 && <p className="text-xs text-gray-500">Nothing here.</p>}
          {leftOut.length > 0 && (
            <details className="text-[11px] text-gray-500">
              <summary className="cursor-pointer font-bold">{leftOut.length} line{leftOut.length === 1 ? '' : 's'} left out - not part of this bill</summary>
              <p className="text-[10px] text-gray-400 mt-1">Lines on the statement that aren't counted - each says why.</p>
              {leftOut.map((x, k) => (
                <div key={k} className="flex justify-between gap-3 py-1 border-b border-amber-50 text-gray-400">
                  <span className="min-w-0">
                    <span className="block truncate">{x.date ? `${day(x.date)} · ` : ''}{x.description}</span>
                    <span className="block text-[10px] text-gray-400/80">{x.excluded}</span>
                  </span>
                  <span className="shrink-0 line-through">{INR(x.amount)}</span>
                </div>
              ))}
            </details>
          )}
        </div>

        <p className="text-[10px] text-gray-400 text-center">
          Read from the statement PDF
          {d.pages ? ` (pages 1–${d.pages.read} of ${d.pages.total}${d.pages.read < d.pages.total ? ' - the rest are terms and offers' : ''})` : ''}
          {d.read_at ? ` on ${new Date(d.read_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}
          {t.categorised ? ` · ${t.categorised_by_ai} of ${t.categorised} spends categorised by AI` : ''} ·{' '}
          <button onClick={readAgain} className="font-bold text-brand-500">Read again</button> ·{' '}
          <button onClick={findEmis} disabled={emiBusy} className="font-bold text-brand-500 disabled:opacity-50">{emiBusy ? 'Looking…' : 'Find EMI bookings'}</button>
        </p>
        {error && <p className="text-xs text-red-600 text-center">{error}</p>}
      </div>
      {passing && (
        <PassOnSheet x={passing.x} all={d.transactions} refKey={`bill:${id}:${passing.line}`} already={passing.already} source={b?.card || ''} dueDate={b?.due_date}
          booking={d.emi_bookings?.[String(passing.line)]}
          onGroup={passing.x.type === 'debit' && !emiOf(passing.x) ? (data) => cardLineToGroup(id, passing.line, data) : null}
          onClose={() => setPassing(null)}
          onDone={() => { setPassing(null); getCardBillDetails(id).then((r) => setD(r.data)).catch(() => {}) }} />
      )}
    </div>
  )
}

// One saved password: hidden until "Show" (fetched then, never kept in
// the card list), editable in place, removable.
function PasswordRow({ name, reveal, save, remove, empty }) {
  const [shown, setShown] = useState(null)       // the password, while shown
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const act = async (fn) => {
    setBusy(true); setErr('')
    try { await fn() } catch (e) { setErr(e.response?.data?.detail || 'Something went wrong.') } finally { setBusy(false) }
  }
  const toggleShow = () => (shown != null ? setShown(null) : act(async () => setShown((await reveal()) || '')))
  return (
    <div className="py-2 border-b border-amber-100 last:border-0">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-gray-800 truncate">{name}</p>
          {!editing && (
            <p className="text-xs text-gray-500 mt-0.5 font-mono break-all">
              {empty ? <span className="font-sans text-gray-400">No password set</span> : shown != null ? (shown || '(empty)') : '••••••••'}
            </p>
          )}
        </div>
        {!editing && (
          <div className="flex gap-3 shrink-0 text-[11px] font-bold">
            {!empty && <button onClick={toggleShow} disabled={busy} className="text-gray-400 hover:text-brand-500">{shown != null ? 'Hide' : 'Show'}</button>}
            <button onClick={() => { setEditing(true); setValue(shown || ''); setShown(null) }} className="text-gray-400 hover:text-brand-500">
              {empty ? 'Set' : 'Edit'}
            </button>
            {!empty && remove && (
              <button onClick={async () => (await ask(`Remove the saved password for ${name}?`)) && act(remove)} disabled={busy}
                className="text-gray-400 hover:text-red-500">Remove</button>
            )}
          </div>
        )}
      </div>
      {editing && (
        <form className="flex gap-2 mt-2" onSubmit={(e) => { e.preventDefault(); act(async () => { await save(value); setEditing(false) }) }}>
          <input className="input text-sm flex-1 min-w-0" value={value} onChange={(e) => setValue(e.target.value)} autoFocus
            placeholder="PDF password" autoComplete="off" autoCapitalize="none" spellCheck={false} name="statement-pdf-password" />
          <button type="submit" disabled={busy || !value} className="btn-primary text-xs py-2 px-3 w-auto disabled:opacity-50">Save</button>
          <button type="button" onClick={() => setEditing(false)} className="text-xs font-bold text-gray-500 px-1">Cancel</button>
        </form>
      )}
      {err && <p className="text-[11px] text-red-600 mt-1">{err}</p>}
    </div>
  )
}

/**
 * The passwords that open statement PDFs: this card's own (tried first),
 * and the older ones saved by bank name, which are still tried on every
 * card. Shown only on request; the server decrypts for the owner alone.
 */
/** The card's last 4 digits - change them when the card is reissued; the
 *  bill search matches statements on them. Saved bills stay. */
function CardNumberRow({ card, onChanged }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async (e) => {
    e.preventDefault()
    setBusy(true); setErr('')
    try { await setCardNumber(card.id, value); setEditing(false); onChanged() }
    catch (x) { setErr(x.response?.data?.detail || 'Could not save that.') }
    finally { setBusy(false) }
  }
  return (
    <div className="card space-y-1">
      <Label>Card number</Label>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-bold text-gray-800 tabular-nums">{card.last4 ? `•••• ${card.last4}` : 'Not set'}</span>
        {!editing && (
          <button onClick={() => { setEditing(true); setValue(card.last4 || ''); setErr('') }}
            className="text-[11px] font-bold text-gray-400 hover:text-brand-500">{card.last4 ? 'Edit' : 'Set'}</button>
        )}
      </div>
      {editing && (
        <form className="flex gap-2 mt-2" onSubmit={save}>
          <input className="input text-sm flex-1 min-w-0 tabular-nums" value={value} autoFocus inputMode="numeric" maxLength={4}
            placeholder="Last 4 digits" autoComplete="off" onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} />
          <button type="submit" disabled={busy || (value && value.length !== 4)} className="btn-primary text-xs py-2 px-3 w-auto disabled:opacity-50">Save</button>
          <button type="button" onClick={() => setEditing(false)} className="text-xs font-bold text-gray-500 px-1">Cancel</button>
        </form>
      )}
      <p className="text-[11px] text-gray-400 leading-relaxed">
        The last 4 digits printed on the statement - bills are matched to this card by them. Your saved bills stay when you change it.
      </p>
      {err && <p className="text-[11px] text-red-600">{err}</p>}
      <PassOnGapRow card={card} onChanged={onChanged} />
    </div>
  )
}

/** An EMI passed on to someone: each instalment due this many days before the card's own due date. */
function PassOnGapRow({ card, onChanged }) {
  const [v, setV] = useState(String(card.pass_on_gap ?? 2))
  const [msg, setMsg] = useState('')
  useEffect(() => { setV(String(card.pass_on_gap ?? 2)) }, [card.pass_on_gap])
  const save = async () => {
    const n = parseInt(v, 10)
    if (Number.isNaN(n) || n === card.pass_on_gap) return
    try { await setPassOnGap(card.id, n); setMsg('Saved'); onChanged() } catch (x) { setMsg(x.response?.data?.detail || 'Could not save.') }
  }
  return (
    <div className="pt-3 mt-2 border-t border-amber-100">
      <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">EMIs passed on</p>
      <div className="flex items-center gap-2 mt-1 text-xs text-gray-600">
        <span>Due</span>
        <input className="input w-14 text-center text-sm py-1" inputMode="numeric" value={v} maxLength={2}
          onChange={(e) => { setV(e.target.value.replace(/\D/g, '')); setMsg('') }} onBlur={save}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
        <span>days before this card's due date</span>
        {msg && <span className="text-[10px] text-green-700 font-bold">{msg}</span>}
      </div>
    </div>
  )
}

function PasswordsPanel({ card, onChanged }) {
  const [others, setOthers] = useState([])
  const loadOthers = () => listCardBanks().then((r) => setOthers(r.data)).catch(() => {})
  useEffect(() => { loadOthers() }, [])
  return (
    <div className="card space-y-1">
      <Label>Statement PDF password</Label>
      <p className="text-[11px] text-gray-400 leading-relaxed">
        Opens this card's statement PDF for the breakup. Usually a fixed formula from the bank - e.g. part of your name and date of birth.
      </p>
      <PasswordRow name={`This card${card.last4 ? ` (•••• ${card.last4})` : ''}`} empty={!card.has_password}
        reveal={async () => (await getCardPassword(card.id)).data.password}
        save={async (v) => { await setCardPassword(card.id, v); onChanged() }}
        remove={async () => { await setCardPassword(card.id, ''); onChanged() }} />
      {others.length > 0 && (
        <>
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest pt-3">Saved earlier · tried on every card</p>
          {others.map((b) => (
            <PasswordRow key={b.bank} name={b.bank}
              reveal={async () => (await revealBankPassword(b.bank)).data.password}
              save={async (v) => { await setCardBankPassword({ bank: b.bank, password: v }); loadOthers() }}
              remove={async () => { await deleteCardBank(b.bank); loadOthers() }} />
          ))}
        </>
      )}
    </div>
  )
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad = (n) => String(n).padStart(2, '0')

/**
 * /credit-cards/card/:id - one credit card, opened by tapping it on the
 * Credit Cards tab. Month and year pickers choose the bill; a month with a
 * saved bill shows its breakup, one without can be looked up in Gmail.
 */
export default function CardPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [card, setCard] = useState(null)
  const [error, setError] = useState('')
  const [finding, setFinding] = useState(false)
  const [notFound, setNotFound] = useState('')

  const load = () => listCards().then((r) => {
    const c = r.data.find((x) => String(x.id) === String(id))
    if (!c) setError('Card not found.')
    setCard(c || null)
    return c
  }).catch(() => setError('Could not load this card.'))

  useEffect(() => { load() }, [id])

  // A bill goes by the month its spending is from (spend_month: ICICI's 6 Oct
  // bill, 6 Sep - 5 Oct, is September's), not the month it was generated in.
  // A bill generated by the 15th covers mostly the month before.
  const shift = (ym, n) => {
    const [y, m] = ym.split('-').map(Number)
    const d = new Date(y, m - 1 + n, 1)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
  }
  const spendOf = (b) => b.spend_month || b.period
  const genOf = (sm) => (card?.bill_day <= 15 ? shift(sm, 1) : sm)       // the bill (generation) month for a spend month
  const fromLink = params.get('period') && card?.bills.find((b) => b.period === params.get('period'))
  const spend = params.get('month') || (fromLink && spendOf(fromLink)) || (card?.bills[0] && spendOf(card.bills[0]))
    || (card?.last_bill ? (card.bill_day <= 15 ? shift(card.last_bill.slice(0, 7), -1) : card.last_bill.slice(0, 7)) : '')
  const period = spend ? genOf(spend) : ''
  const [year, month] = spend ? spend.split('-').map(Number) : [new Date().getFullYear(), new Date().getMonth() + 1]
  const setPeriod = (y, m) => { setNotFound(''); setParams({ month: `${y}-${pad(m)}` }, { replace: true }) }
  const bill = card?.bills.find((b) => spendOf(b) === spend)

  const now = new Date()
  const firstYear = Math.min(now.getFullYear() - 1, ...(card?.bills || []).map((b) => Number(spendOf(b).slice(0, 4))))
  const years = []
  for (let y = now.getFullYear(); y >= firstYear; y--) years.push({ value: y, label: String(y) })
  const saved = Object.fromEntries((card?.bills || []).map((b) => [spendOf(b), b]))
  const monthOptions = MONTHS.map((name, i) => {
    const b = saved[`${year}-${pad(i + 1)}`]
    return { value: i + 1, label: b && b.total_due != null ? `${name} · ${INR(b.total_due)}` : name }
  })

  const findInGmail = async () => {
    setFinding(true); setNotFound('')
    try {
      const r = (await fetchCardMonth(id, period)).data
      if (r.status === 'not_found') setNotFound(r.why || 'No bill found for this month.')
      await load()
    } catch (e) {
      setNotFound(e.response?.data?.detail || 'Could not search Gmail just now.')
    } finally { setFinding(false) }
  }

  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream border-b border-amber-100/60">
        <button onClick={() => nav('/cards')} className="text-xs font-bold text-gray-400 mb-2">← Credit cards</button>
        <h1 className="text-xl font-black tracking-tight">
          {card ? `${card.bank}${card.label ? ` ${card.label}` : ''}` : 'Credit card'}
        </h1>
        {card && (
          <p className="text-xs text-gray-500 mt-1">
            {card.last4 ? `•••• ${card.last4} · ` : ''}bill generated on the {card.bill_day}{[1, 21, 31].includes(card.bill_day) ? 'st' : [2, 22].includes(card.bill_day) ? 'nd' : [3, 23].includes(card.bill_day) ? 'rd' : 'th'}
          </p>
        )}
        {card && (
          <div className="flex gap-2 mt-3">
            <Dropdown className="flex-1" value={month} onChange={(m) => setPeriod(year, Number(m))} options={monthOptions} />
            <Dropdown className="w-28" value={year} onChange={(y) => setPeriod(Number(y), month)} options={years} />
          </div>
        )}
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!card && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}

        {card && bill && (
          <>
            <div className="card mb-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-gray-900">{MONTHS[month - 1]} {year} bill</p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {bill.due_date ? `Due ${day(bill.due_date)}` : ''}{bill.minimum_due != null ? ` · minimum ${INR(bill.minimum_due)}` : ''}
                  </p>
                </div>
                <p className="text-base font-black text-gray-900 shrink-0">{bill.total_due != null ? INR(bill.total_due) : '—'}</p>
              </div>
              {bill.paid > 0 && (
                <p className={`text-[11px] font-bold mt-1.5 ${bill.remaining <= 0.01 ? 'text-green-700' : 'text-red-600'}`}>
                  Paid {INR(bill.paid)}{bill.remaining <= 0.01 ? ' · paid in full ✓' : ` · ${INR(bill.remaining)} left`}
                </p>
              )}
            </div>
            <BillBreakup billId={bill.id} />
          </>
        )}

        {card && !bill && period && (
          <div className="card text-center space-y-3 py-6">
            <p className="text-sm text-gray-600">No {MONTHS[month - 1]} {year} bill saved for this card.</p>
            {notFound && <p className="text-[11px] text-gray-400 leading-relaxed">{notFound}</p>}
            <button onClick={findInGmail} disabled={finding} className="btn-primary py-2.5 text-xs w-full disabled:opacity-50">
              {finding ? 'Searching Gmail…' : `Find the ${MONTHS[month - 1]} bill in Gmail`}
            </button>
          </div>
        )}

        {card && <div className="mt-4 space-y-4"><CardNumberRow card={card} onChanged={load} /><PasswordsPanel card={card} onChanged={load} /></div>}
      </div>
    </div>
  )
}
