import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  getLoans, createLoan, repayLoan, deleteLoan, editLoan, setLoanSetOff, setOffLoans, setOffLoanGroups,
  createBill, stopBill, stopBillMember, repayBill, updateBillDay, getFriends,
  listUpiIdsFor, createPaymentClaim, setLoanCard,
} from '../api'
import { MONEY_CHANGED } from '../components/PaymentClaimsInbox'
import LoadingSpinner from '../components/LoadingSpinner'
import PeoplePicker from '../components/PeoplePicker'
import Dropdown from '../components/Dropdown'
import DatePicker from '../components/DatePicker'
import PayViaUpi from '../components/PayViaUpi'
import CreditCards from '../components/CreditCards'
import { useUser } from '../UserContext'
import { dn } from '../utils/displayName'
import { combinedBalances } from '../utils/balances'
import { pairKey } from '../utils/masterGroups'
import { ask } from '../components/ConfirmDialog'
import BankBadge, { cardFromText } from '../components/BankBadge'
import CardPicker, { cardLabel } from '../components/CardPicker'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const same = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase()
const r2 = (n) => Math.round(n * 100) / 100
/** 1st, 2nd, 3rd, 23rd */
const ord = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`


// The people other than me in `names` are exactly `others`
export const samePeople = (names, others, me) => {
  const a = [...new Set(names.filter((n) => !same(n, me)).map((n) => n.trim().toLowerCase()))].sort()
  const b = [...new Set(others.map((n) => n.trim().toLowerCase()))].sort()
  return a.length === b.length && a.every((x, i) => x === b[i])
}

// The "With X" page for the people a loan or bill is with - where both now live
export const personPage = (me, other) => `/master/${encodeURIComponent(pairKey([me, other].filter(Boolean)))}`

/**
 * /loans - only a redirect now. Loans and recurring bills live on each
 * person's "With X" page (MasterGroupDetail's Loans / Recurring tabs) and
 * credit cards on /cards. A link to one loan or bill (?loan=3 / ?bill=7)
 * opens the page of the person it's with, scrolled to it.
 */
export default function Loans() {
  const nav  = useNavigate()
  const user = useUser()
  const [params] = useSearchParams()
  useEffect(() => {
    const tab = params.get('tab'), loanId = params.get('loan'), billId = params.get('bill')
    if (tab === 'cards') return nav(`/cards${window.location.search}`, { replace: true })
    if (!loanId && !billId) return nav('/', { replace: true })
    const me = user?.name
    getLoans().then((r) => {
      let other = null, names = null
      if (loanId) {
        const l = r.data.loans.find((x) => String(x.id) === loanId)
        if (l) other = same(l.borrower, me) ? l.lender : l.borrower
      } else {
        const b = r.data.bills.find((x) => String(x.id) === billId)
        // a bill's page is the one with all its people
        if (b) { names = [...new Set([b.payer, ...b.members])]; other = names.find((m) => !same(m, me)) }
      }
      if (!other) return nav('/', { replace: true })
      names = names || [me, other]
      nav(`/master/${encodeURIComponent(pairKey(names))}?tab=${loanId ? 'loans' : 'bills'}&${loanId ? `loan=${loanId}` : `bill=${billId}`}`,
        { replace: true, state: { names } })
    }).catch(() => nav('/', { replace: true }))
  }, [])
  return <LoadingSpinner />
}

/** /cards - credit cards (Gmail bills), and the way to "On me". */
export function CardsPage() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [msg] = useState(params.get('gmail') === 'connected' ? 'Gmail connected.'
    : params.get('gmail') === 'error' ? `Couldn't connect Gmail (${params.get('reason') || 'unknown error'}).` : '')
  // Clearing the query keeps a later refresh from re-showing "Gmail connected."
  useEffect(() => { if (params.get('gmail')) setParams({}, { replace: true }) }, [])
  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <div className="flex items-start justify-between gap-2">
          <button onClick={() => nav('/')} className="text-xs font-bold text-gray-400 mb-2">← Home</button>
          {/* Spends you bear yourself, with a running total - /on-me */}
          <button onClick={() => nav('/on-me')} className="text-[11px] font-bold text-brand-600 border border-brand-300 px-2 py-1 bg-white">On me →</button>
        </div>
        <h1 className="text-xl font-black tracking-tight">Credit cards</h1>
      </div>
      <div className="px-5 mt-4 space-y-3 max-w-2xl">
        <CreditCards initialMsg={msg} />
      </div>
    </div>
  )
}

/**
 * Loans (tab 'loans') or recurring bills (tab 'bills') with the given
 * people - a tab of their "With X" page. Loans are money lent and borrowed
 * outside any group; interest, when a loan has it, only appears once it's
 * overdue. Bills (Netflix, rent...) bill everyone on the same day every
 * month; new ones are made from New expense ("Repeat every month").
 */
export function LoansBills({ tab, others }) {
  const nav  = useNavigate()
  const user = useUser()
  const [params] = useSearchParams()

  const [all, setData]        = useState(null)
  const [people, setPeople]   = useState([])
  // Arriving from a balance breakdown's loan or bill row (?bill=7 / ?loan=3):
  // that one is scrolled to and briefly highlighted.
  const focus = params.get('bill') ? `bill-${params.get('bill')}` : params.get('loan') ? `loan-${params.get('loan')}` : null
  const [flash, setFlash] = useState(focus)
  useEffect(() => {
    if (!all || !focus) return
    const el = document.getElementById(focus)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    const t = setTimeout(() => setFlash(null), 2500)
    return () => clearTimeout(t)
  }, [all])   // eslint-disable-line react-hooks/exhaustive-deps
  const [error, setError]     = useState('')
  const [showForm, setShowForm] = useState(false)

  const blankLoan = { role: 'lent', other: others.length === 1 ? others[0] : '', amount: '', start_date: '', due_date: '', interest: false, note: '',
                      emi: false, emiCount: 3, emiFirst: '', emiRows: [], emiAmt: '' }
  const [loan, setLoan] = useState(blankLoan)
  const [setOff, setSetOff] = useState(null)   // loan id whose set-off-against-groups panel is open
  const [editing, setEditing] = useState(null) // { id, amount, note } - the loan being edited
  const [cardPick, setCardPick] = useState(null) // loan id whose card is being picked
  const [cardErr, setCardErr] = useState("")

  const load = () => getLoans().then((r) => setData(r.data)).catch(() => setError('Could not load.'))
  // Group balances per person (/stats/friends): a loan's card shows what's
  // owed overall with that person, groups and settle-ups included - the same
  // net Home shows
  const [friends, setFriends] = useState(null)
  const loadFriends = () => others.length ? Promise.resolve() : getFriends().then((r) => { setFriends(r.data); setPeople(r.data.map((f) => f.name)) }).catch(() => {})

  useEffect(() => {
    load()
    loadFriends()
  }, [])

  useEffect(() => {
    const onChanged = () => { load(); loadFriends() }
    window.addEventListener(MONEY_CHANGED, onChanged)
    return () => window.removeEventListener(MONEY_CHANGED, onChanged)
  }, [])

  const run = async (fn) => {
    setError('')
    try { await fn(); await load(); return true }
    catch (e) { setError(e.response?.data?.detail || 'Something went wrong.'); return false }
  }

  // "N equal EMIs, one a month from <first date>" - a starting point the
  // rows below stay editable from (shares are % of the principal).
  const addMonthsIso = (iso, n) => {
    const d = new Date(iso + 'T00:00:00')
    const day = d.getDate()
    d.setDate(1); d.setMonth(d.getMonth() + n)
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  const buildRows = (count, first) => {
    const n = Math.max(1, Math.min(60, Number(count) || 1))
    const each = Math.floor((100 / n) * 100) / 100
    return Array.from({ length: n }, (_, i) => ({
      pct: i === n - 1 ? String(Math.round((100 - each * (n - 1)) * 100) / 100) : String(each),
      date: first ? addMonthsIso(first, i) : '',
    }))
  }
  // A date typed into an EMI row: kept as typed, and every later EMI not set
  // by hand follows on, a month apart on the same day (23 Dec -> 23 Jan,
  // 23 Feb..., into the next year). The first row is the first EMI date.
  const setEmiDate = (i, v) => setLoan((f) => ({
    ...f,
    emiFirst: i === 0 ? v : f.emiFirst,
    emiRows: f.emiRows.map((x, j) => j === i ? { ...x, date: v, manual: j > 0 }
      : j > i && !x.manual && v ? { ...x, date: addMonthsIso(v, j - i) } : x),
  }))
  const emiSum = loan.emiRows.reduce((s, r) => s + (parseFloat(r.pct) || 0), 0)

  const submitLoan = (e) => {
    e.preventDefault()
    if (!loan.other || !loan.amount) return setError('Person and amount are required.')
    if (!loan.emi && !loan.due_date) return setError('Give a due date, or convert it to EMIs.')
    if (loan.emi) {
      if (loan.emiRows.length === 0 || loan.emiRows.some((r) => !r.date || !(parseFloat(r.pct) > 0)))
        return setError('Each EMI needs a share and a date.')
      if (Math.abs(emiSum - 100) > 0.01) return setError('EMI shares must add up to 100%.')
    }
    run(async () => {
      await createLoan({
        role: loan.role, other: loan.other, amount: parseFloat(loan.amount),
        start_date: loan.start_date || null,
        due_date: loan.emi ? null : loan.due_date,
        interest: loan.interest, note: loan.note || null,
        emi: loan.emi ? loan.emiRows.map((r) => ({ pct: parseFloat(r.pct), date: r.date })) : null,
      })
      setLoan(blankLoan)
      setShowForm(false)
    })
  }

  const repay = (l) => {
    const raw = window.prompt(`Amount paid back (outstanding ${INR(l.total_due)}):`, String(l.total_due))
    const amt = parseFloat(raw)
    if (!raw || isNaN(amt) || amt <= 0) return
    run(() => repayLoan(l.id, { amount: amt }))
  }

  // "Pay via UPI" panel, toggled open per loan/bill-debtor row - keyed by a
  // string unique to that row so a loan and a bill owed to the same person
  // don't fight over one open/closed state. UPI IDs are fetched once per
  // person and cached, since the same friend can show up in several rows.
  const [openPayKey, setOpenPayKey] = useState(null)
  const [upiCache, setUpiCache] = useState({})   // { [personName]: 'loading' | 'none' | [{id, upi_id, label}] }

  const togglePay = async (key, personName) => {
    if (openPayKey === key) { setOpenPayKey(null); return }
    setOpenPayKey(key)
    if (upiCache[personName]) return
    setUpiCache((c) => ({ ...c, [personName]: 'loading' }))
    try {
      const r = await listUpiIdsFor(personName)
      setUpiCache((c) => ({ ...c, [personName]: r.data.length > 0 ? r.data : 'none' }))
    } catch {
      setUpiCache((c) => ({ ...c, [personName]: 'none' }))
    }
  }

  const PayPanel = ({ personName, amount, note, kind, refId }) => {
    const entry = upiCache[personName]
    if (entry === 'loading') return <p className="text-xs text-gray-400 text-center py-3">Loading…</p>
    if (entry === 'none' || !entry) {
      return <p className="text-xs text-gray-400 text-center py-3">{personName} hasn't added a UPI ID yet.</p>
    }
    return (
      <PayViaUpi
        upiId={entry[0].upi_id} payeeName={personName} amount={amount} note={note} className="mt-3"
        onClaim={(amt) => createPaymentClaim({ payee: personName, amount: amt, kind, ref_id: refId, note })}
      />
    )
  }

  const repayBillMember = (billId, member, due) => {
    const raw = window.prompt(`Amount paid back by ${member} (outstanding ${INR(due)}):`, String(due))
    const amt = parseFloat(raw)
    if (!raw || isNaN(amt) || amt <= 0) return
    run(() => repayBill(billId, { member, amount: amt }))
  }

  const editBillDay = (bill) => {
    const raw = window.prompt('Bill on which day of the month? (1-28)', String(bill.day_of_month))
    const day = parseInt(raw, 10)
    if (!raw || isNaN(day) || day < 1 || day > 28) return
    run(() => updateBillDay(bill.id, { day_of_month: day }))
  }

  const editDueDay = (bill) => {
    const raw = window.prompt('Each share is due by which day of the month? (1-28, blank for none)\n'
      + 'If it is before the billing day, it means the next month.', bill.due_day ? String(bill.due_day) : '')
    if (raw === null) return
    const day = raw.trim() === '' ? 0 : parseInt(raw, 10)
    if (isNaN(day) || day < 0 || day > 28) return
    run(() => updateBillDay(bill.id, { due_day: day }))
  }

  if (!all) return <LoadingSpinner />

  const me = user?.name
  // Only what's with these people: loans with one of them, bills they share
  // (and on a bill you pay, only their cards)
  const inv = (n) => others.some((o) => same(o, n))
  const data = {
    ...all,
    loans: all.loans.filter((l) => inv(same(l.borrower, me) ? l.lender : l.borrower)),
    // a bill shows only on the page of exactly its people
    bills: all.bills.filter((b) => samePeople([b.payer, ...b.members], others, me)),
    both_ways: (all.both_ways || []).filter((b) => inv(b.person)),
  }
  return (
    <div>
      <div className="px-5 mt-4 space-y-3 max-w-2xl">
        {error && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{error}</p>}

        {tab === 'loans' ? (
          <button onClick={() => setShowForm((v) => !v)} className="btn-primary py-2.5 text-xs w-full">
            {showForm ? 'Cancel' : '+ New loan'}
          </button>
        ) : (
          // New recurring bills are made in New expense ("Repeat every month")
          <button onClick={() => nav(`/groups/new?recurring=1&people=${encodeURIComponent(others.join(','))}`)}
            className="btn-primary py-2.5 text-xs w-full">
            + New recurring expense
          </button>
        )}

        {/* loans running both ways with one person: kept separate unless set off here */}
        {tab === 'loans' && (data.both_ways || []).map((b) => (
          <div key={b.person} className="card border border-amber-200 bg-amber-50/50">
            <p className="text-xs text-gray-700">
              <b>{b.person}</b>: you owe {INR(b.i_owe)} · {b.person} owes you {INR(b.they_owe)}.
              <span className="text-gray-500"> The loans stay separate - set them off to cancel {INR(b.set_off)} on both sides.</span>
            </p>
            <button type="button"
              onClick={async () => {
                if (!(await ask(`Mark ${INR(b.set_off)} as repaid on both sides with ${b.person}?`))) return
                setOffLoans(b.person).then(load).catch(() => setError('Could not set off.'))
              }}
              className="mt-2 px-3 py-1.5 text-xs font-bold rounded-md border border-amber-300 bg-white text-gray-700">
              Set off {INR(b.set_off)}
            </button>
          </div>
        ))}

        {/* ── New loan ── */}
        {showForm && tab === 'loans' && (
          <form onSubmit={submitLoan} className="card space-y-3">
            <div className="flex gap-1">
              {[['lent', 'I lent'], ['borrowed', 'I borrowed']].map(([v, l]) => (
                <button type="button" key={v} onClick={() => setLoan((f) => ({ ...f, role: v }))}
                  className={`flex-1 py-2 text-xs font-bold border ${loan.role === v ? 'bg-brand-400 text-white border-brand-400' : 'bg-amber-50 text-gray-600 border-amber-200'}`}>
                  {l}
                </button>
              ))}
            </div>
            <div>
              <label className="label">{loan.role === 'lent' ? 'Lent to' : 'Borrowed from'} *</label>
              {/* Single pick: choosing again replaces the previous one.
                  allowNew - the person needn't be in any group yet. */}
              <PeoplePicker
                options={others.length ? others : people.filter((n) => !same(n, me))}
                selected={loan.other ? [loan.other] : []}
                onChange={(list) => setLoan((f) => ({ ...f, other: list.length ? list[list.length - 1] : '' }))}
                placeholder="Type a name"
                allowNew
              />
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <label className="label">Amount (₹) *</label>
                <input className="input" type="number" min="1" step="0.01" value={loan.amount}
                  onChange={(e) => setLoan((f) => ({ ...f, amount: e.target.value, emiAmt: '' }))} />
                {loan.emi && loan.emiAmt && <p className="text-[10px] text-gray-400 mt-1">{loan.emiCount} × {INR(loan.emiAmt)} EMI</p>}
              </div>
              <div className="flex-1">
                <label className="label">Loan taken on (optional)</label>
                <DatePicker clearable value={loan.start_date} placeholder="Not set"
                  onChange={(v) => setLoan((f) => ({ ...f, start_date: v }))} />
              </div>
            </div>

            {!loan.emi && (
              <div>
                <label className="label">Due date *</label>
                <DatePicker value={loan.due_date}
                  onChange={(v) => setLoan((f) => ({ ...f, due_date: v }))} />
              </div>
            )}

            <label className="flex items-start gap-2 text-xs text-gray-600">
              <input type="checkbox" checked={loan.emi} className="mt-0.5"
                onChange={(e) => setLoan((f) => ({ ...f, emi: e.target.checked, emiRows: e.target.checked ? buildRows(f.emiCount, f.emiFirst) : [] }))} />
              <span>Convert to EMIs — repay in instalments, each a share of the principal</span>
            </label>

            {loan.emi && (
              <div className="bg-amber-50 border border-amber-200 rounded-md p-3 space-y-2">
                <div className="flex gap-2">
                  <div className="w-24">
                    <label className="label">No. of EMIs</label>
                    <input className="input" type="number" min="1" max="60" value={loan.emiCount}
                      onChange={(e) => setLoan((f) => ({ ...f, emiCount: e.target.value, emiRows: buildRows(e.target.value, f.emiFirst || f.emiRows[0]?.date),
                        ...(f.emiAmt ? { amount: String(r2(parseFloat(f.emiAmt) * (Number(e.target.value) || 0))) } : {}) }))} />
                  </div>
                  <div className="flex-1">
                    <label className="label">First EMI date</label>
                    <DatePicker value={loan.emiFirst}
                      onChange={(v) => setLoan((f) => ({ ...f, emiFirst: v, emiRows: buildRows(f.emiCount, v) }))} />
                  </div>
                </div>
                {/* Or give the EMI itself: the total is EMIs x EMI amount, split equally */}
                <div>
                  <label className="label">EMI amount (₹) - optional</label>
                  <input className="input" type="number" inputMode="decimal" min="1" step="0.01" placeholder="fills the total for you" value={loan.emiAmt}
                    onChange={(e) => setLoan((f) => {
                      const v = e.target.value, n = Number(f.emiCount) || 0
                      if (!v) return { ...f, emiAmt: '' }
                      return { ...f, emiAmt: v, amount: String(r2(parseFloat(v) * n)),
                               emiRows: buildRows(n, f.emiFirst || f.emiRows[0]?.date).map((x, j) => ({ ...x, date: f.emiRows[j]?.date || x.date, manual: f.emiRows[j]?.manual })) }
                    })} />
                  {loan.emiAmt && <p className="text-[11px] text-gray-600 mt-1">Total: {loan.emiCount} × {INR(loan.emiAmt)} = <b>{INR(parseFloat(loan.amount) || 0)}</b></p>}
                </div>
                <p className="text-[11px] text-gray-500">Pick the first EMI date - the rest follow monthly on the same day. Change any date below to set it yourself.</p>
                {loan.emiRows.map((r, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-xs font-bold text-gray-500 w-8">#{i + 1}</span>
                    <div className="relative w-24">
                      <input className="input pr-6 text-right" type="number" min="0" step="any" value={r.pct}
                        onChange={(e) => setLoan((f) => ({ ...f, emiRows: f.emiRows.map((x, j) => j === i ? { ...x, pct: e.target.value } : x) }))} />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 pointer-events-none">%</span>
                    </div>
                    <DatePicker className="flex-1" value={r.date}
                      onChange={(v) => setEmiDate(i, v)} />
                    {parseFloat(loan.amount) > 0 && (
                      <span className="text-[11px] font-bold text-gray-600 tabular-nums w-16 text-right">{INR(r2(parseFloat(loan.amount) * (parseFloat(r.pct) || 0) / 100))}</span>
                    )}
                  </div>
                ))}
                <p className={`text-xs font-bold ${Math.abs(emiSum - 100) <= 0.01 ? 'text-green-700' : 'text-red-600'}`}>
                  Total {Math.round(emiSum * 100) / 100}% {Math.abs(emiSum - 100) <= 0.01 ? '✓' : '— must be 100%'}
                </p>
              </div>
            )}

            <label className="flex items-start gap-2 text-xs text-gray-600">
              <input type="checkbox" checked={loan.interest} className="mt-0.5"
                onChange={(e) => setLoan((f) => ({ ...f, interest: e.target.checked }))} />
              <span>
                {loan.emi
                  ? 'Charge interest on any EMI left unpaid after its date: 3.6% a month (x1.036), compounding, for every full month since that EMI date.'
                  : 'Charge interest if it is late: nothing if repaid by the due date, then 3.6% a month, compounding, for each month it stays unpaid.'}
              </span>
            </label>

            <div>
              <label className="label">Note (optional)</label>
              <input className="input" value={loan.note} onChange={(e) => setLoan((f) => ({ ...f, note: e.target.value }))} />
            </div>
            <button type="submit" className="btn-primary py-2.5 text-xs w-full">Save loan</button>
          </form>
        )}

        {/* ── Loans list ── */}
        {tab === 'loans' && (
          data.loans.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">No loans yet</p>
          ) : <>
          {/* What's owed overall with them - groups, loans and bills - is the
              statement table in Settle up (MasterSettleUp) */}
          {data.loans.map((l) => {
            const iOwe = same(l.borrower, me)
            const other = iOwe ? l.lender : l.borrower
            // the card it went out on: picked by hand, else named in the note
            const card = l.card_bank ? cardLabel(l.card_bank, l.card_last4) : cardFromText(l.note)
            return (
              <div key={l.id} id={`loan-${l.id}`}
                className={`card scroll-mt-4 transition-shadow ${flash === `loan-${l.id}` ? 'ring-2 ring-brand-400' : ''}`}>
                <div className="flex items-start justify-between gap-2">
                  {card ? (
                    !iOwe
                      ? <button type="button" onClick={() => { setCardErr(''); setCardPick(cardPick === l.id ? null : l.id) }} title="Change the card"><BankBadge card={card} size="md" /></button>
                      : <BankBadge card={card} size="md" />
                  ) : !iOwe && (
                    <button type="button" onClick={() => { setCardErr(''); setCardPick(cardPick === l.id ? null : l.id) }}
                      className="shrink-0 w-12 h-8 rounded-[4px] border border-dashed border-gray-300 text-[9px] font-bold text-gray-400">+ card</button>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-gray-900">
                      {iOwe ? `You owe ${dn(other)}` : `${dn(other)} owes you`}
                    </p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {iOwe ? 'Borrowed' : 'Lent'} {INR(l.principal)}{l.start_date ? ` on ${l.start_date}` : ''} · {l.emi ? `last EMI ${l.due_date}` : `due ${l.due_date}`}
                      {l.has_interest ? ' · interest if late' : ' · no interest'}
                    </p>
                    {l.note && <p className="mt-1.5 px-2 py-1 text-xs font-semibold text-amber-900 bg-amber-50 border-l-4 border-amber-400 rounded-r">{l.note}</p>}
                  </div>
                  <div className="text-right shrink-0">
                    {l.paid ? (
                      <p className="flex items-center justify-end gap-1 text-sm font-black text-green-600">
                        <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-green-600 text-white" aria-hidden>
                          <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>
                        </span>
                        Paid
                      </p>
                    ) : (
                      <p className={`text-base font-black ${iOwe ? 'text-red-600' : 'text-green-600'}`}>{INR(l.total_due)}</p>
                    )}
                    {!l.paid && <p className="text-[10px] text-gray-400">this loan</p>}
                  </div>
                </div>
                {cardPick === l.id && (
                  <div className="mt-2">
                    <CardPicker hasCard={!!card} error={cardErr} onCancel={() => setCardPick(null)}
                      onPick={(c) => setLoanCard(l.id, c || { bank: null }).then(() => { setCardPick(null); load() })
                        .catch((e) => setCardErr(e.response?.data?.detail || 'Could not save.'))} />
                  </div>
                )}
                {l.interest > 0 && (
                  <p className="text-xs text-amber-700 mt-1">
                    Includes {INR(l.interest)} interest · {l.months_overdue} month{l.months_overdue !== 1 ? 's' : ''} overdue
                  </p>
                )}
                {l.installments?.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {l.installments.map((i, k) => (
                      <div key={k} className="flex items-center justify-between text-[11px]">
                        <span className={i.paid ? 'text-gray-400 line-through' : 'text-gray-500'}>EMI {k + 1} · {i.pct}% · {i.date}</span>
                        <span className={i.paid ? 'text-green-600 font-bold' : i.overdue ? 'text-red-600 font-bold' : 'text-gray-700 font-bold'}>
                          {i.paid ? 'Paid ✓' : `${INR(i.balance)}${i.overdue ? ' overdue' : ''}`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {l.payments.length > 0 && (
                  <p className="text-[11px] text-gray-400 mt-1">
                    Repaid: {l.payments.map((p) => `${INR(p.amount)} on ${p.date}${p.set_off ? ' (set off against the other loan)' : p.netted ? ' (set off against groups)' : ''}`).join(', ')}
                  </p>
                )}
                {editing?.id === l.id ? (
                  <form onSubmit={(e) => {
                      e.preventDefault()
                      run(() => editLoan(l.id, { principal: Number(editing.amount), note: editing.note }))
                        .then((ok) => ok && setEditing(null))
                    }}
                    className="mt-3 space-y-2 bg-amber-50 border border-amber-200 rounded-md p-3">
                    <div>
                      <label className="label">Amount (₹)</label>
                      <input autoFocus className="input" type="number" inputMode="decimal" min="0" step="0.01" value={editing.amount}
                        onChange={(e) => setEditing((x) => ({ ...x, amount: e.target.value }))} />
                    </div>
                    <div>
                      <label className="label">Description</label>
                      <textarea className="input" rows={2} maxLength={500} placeholder="e.g. Grocery amount - as directed by mom" value={editing.note}
                        onChange={(e) => setEditing((x) => ({ ...x, note: e.target.value }))} />
                    </div>
                    <div className="flex gap-2">
                      <button type="submit" disabled={!(Number(editing.amount) > 0)}
                        className="flex-1 py-2 text-xs font-bold bg-brand-400 text-white rounded-md disabled:opacity-40">Save</button>
                      <button type="button" onClick={() => setEditing(null)}
                        className="px-4 py-2 text-xs font-bold bg-white border border-gray-300 text-gray-600 rounded-md">Cancel</button>
                    </div>
                  </form>
                ) : (
                  <div className="flex gap-2 mt-2">
                    <button onClick={() => setEditing({ id: l.id, amount: String(l.principal), note: l.note || '' })}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-amber-50 border border-amber-300 text-amber-800 rounded">
                      Edit loan
                    </button>
                    <button onClick={async () => (await ask('Delete this loan?')) && run(() => deleteLoan(l.id))}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-gray-300 text-gray-600 rounded hover:text-red-600">
                      Delete loan
                    </button>
                  </div>
                )}
                {!l.paid && (
                  <button onClick={() => run(() => setLoanSetOff(l.id, !l.no_setoff))}
                    className="flex items-center gap-2 mt-2 text-[11px] text-gray-600 text-left">
                    <span className={`w-7 h-4 rounded-full p-0.5 transition-colors shrink-0 ${l.no_setoff ? 'bg-gray-300' : 'bg-green-500'}`}>
                      <span className={`block w-3 h-3 rounded-full bg-white transition-transform ${l.no_setoff ? '' : 'translate-x-3'}`} />
                    </span>
                    {l.no_setoff
                      ? "Kept apart from groups - settling up won't cancel it against what's owed in groups"
                      : 'Set off against groups when settling up'}
                  </button>
                )}
              </div>
            )
          })}
          </>
        )}

        {/* ── Bills list ── */}
        {tab === 'bills' && (
          data.bills.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">No recurring bills yet</p>
          ) : data.bills.map((b) => {
            const iPay = same(b.payer, me)
            const share = b.amount / b.members.length
            // One card per debtor (like a loan card) - each owes their own
            // running total across every unpaid period of this bill. Every
            // other member gets a card even before their first charge
            // exists (e.g. a bill day that hasn't come around yet).
            const debtors = iPay
              ? [...new Set([...b.members.filter((m) => !same(m, me)), ...b.charges.map((c) => c.member)])].filter(inv)
              : [me]
            return (
              <div key={b.id} id={`bill-${b.id}`}
                className={`space-y-2 scroll-mt-4 rounded-lg transition-shadow ${flash === `bill-${b.id}` ? 'ring-2 ring-brand-400 ring-offset-4' : ''}`}>
                <div className="flex items-center justify-between px-1">
                  <p className="text-xs font-bold text-gray-500">
                    {b.title} · {INR(share)} each · billed on the{' '}
                    {iPay ? (
                      <button onClick={() => editBillDay(b)} className="underline decoration-dotted">
                        {ord(b.day_of_month)}
                      </button>
                    ) : (
                      <>{ord(b.day_of_month)}</>
                    )}
                    {' · '}
                    {iPay ? (
                      <button onClick={() => editDueDay(b)} className="underline decoration-dotted">
                        {b.due_day ? `due by the ${ord(b.due_day)}` : 'set a due day'}
                      </button>
                    ) : b.due_day ? <>due by the {ord(b.due_day)}</> : null}
                  </p>
                  {iPay && (
                    <button onClick={async () => (await ask('Stop billing this every month?')) && run(() => stopBill(b.id))}
                      className="text-xs font-bold text-gray-400 hover:text-red-500 shrink-0">Stop</button>
                  )}
                </div>
                {debtors.map((m) => {
                  const charges = b.charges.filter((c) => same(c.member, m))
                  const due = charges.filter((c) => !c.paid).reduce((s, c) => s + (c.due ?? c.share), 0)
                  const notBilledYet = charges.length === 0
                  const paidOff = !notBilledYet && due <= 0.01
                  const stopped = !b.members.some((x) => same(x, m))
                  const left = b.members.length - (stopped ? 0 : 1)
                  const stopFor = async () => {
                    const who = iPay ? dn(m) : 'you'
                    const after = left > 1 ? ` ${b.title} will then be split ${left} ways (${INR(b.amount / left)} each).` : ''
                    const owing = due > 0.01 ? ` The ${INR(due)} already due stays owed.` : ''
                    if ((await ask(`Stop ${b.title} for ${who}? No more monthly charges from next month.${after}${owing}`))) {
                      run(() => stopBillMember(b.id, m))
                    }
                  }
                  return (
                    <div key={m} className={`card ${paidOff ? 'opacity-60' : ''}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-gray-900">
                            {iPay ? `${dn(m)} owes you` : `You owe ${dn(b.payer)}`}
                            {stopped && <span className="ml-2 text-[10px] font-bold uppercase tracking-wider text-gray-400">Stopped</span>}
                          </p>
                          <p className="text-xs text-gray-400 mt-0.5">{b.title} · {stopped ? 'no longer billed' : `${INR(share)}/month`}</p>
                        </div>
                        <p className={`text-base font-black shrink-0 ${notBilledYet ? 'text-gray-400' : paidOff ? 'text-gray-400' : iPay ? 'text-green-600' : 'text-red-600'}`}>
                          {notBilledYet ? 'Not billed yet' : paidOff ? 'Paid' : INR(due)}
                        </p>
                      </div>
                      {charges.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {charges.slice(0, 12).map((c) => (
                            <div key={c.id} className="flex items-center justify-between text-[11px]">
                              <span className="text-gray-500">{c.period}</span>
                              <span className={c.paid ? 'text-green-600 font-bold' : 'text-red-600 font-bold'}>
                                {c.paid ? 'Paid ✓' : `${INR(c.due ?? c.share)} due`}
                                {!c.paid && c.paid_so_far > 0.01 && (
                                  <span className="font-normal text-gray-400"> · {INR(c.paid_so_far)} of {INR(c.share)} paid</span>
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      {!stopped && (
                        <div className="flex justify-end mt-2">
                          <button onClick={stopFor} className="text-[11px] font-bold text-gray-400 hover:text-red-500">
                            {iPay ? `Stop for ${dn(m)}` : 'Stop my subscription'}
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })
        )}

      </div>
    </div>
  )
}
