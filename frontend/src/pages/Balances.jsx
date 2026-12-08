import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  getFriends, getGroups, getLoans, paymentsBetween, listUpiIdsFor, listMyUpiIds, createPaymentClaim,
  sendNudge, getRecentNudges,
} from '../api'
import { MONEY_CHANGED } from '../components/PaymentClaimsInbox'
import { useUser } from '../UserContext'
import { owes, owed } from '../utils/money'
import { combinedBalances } from '../utils/balances'
import LoadingSpinner from '../components/LoadingSpinner'
import RecordPaymentModal from '../components/RecordPaymentModal'
import PayViaUpi from '../components/PayViaUpi'
import { dn } from '../utils/displayName'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const same = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase()

/** "28 Aug 2026, 6:20 pm" — when the payment was actually entered. */
function stamp(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}


/** "just now", "3 h ago", "2 days ago" */
function ago(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (mins < 2) return 'just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 48 * 60) return `${Math.round(mins / 60)} h ago`
  return `${Math.round(mins / 1440)} days ago`
}

/** "8 Nov 26" from "2026-11-08" */
const shortDate = (iso) => {
  const d = iso ? new Date(`${iso}T00:00:00`) : null
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : iso || ''
}

/** A group named for its day ("27 oct 26", "05 Jun 26", "17 November 2026")
 *  as "2026-10-27"; null for any other name. Such a group sits in the
 *  history on that day - the day people know it by. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
function nameDate(name) {
  const m = /^\s*(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{2}|\d{4})\s*$/i.exec(name || '')
  const mon = m && MONTHS.indexOf(m[2].toLowerCase())
  if (!m || mon < 0) return null
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  return `${y}-${String(mon + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
}

/** 1st, 2nd, 3rd, 23rd */
const ordinal = (n) => `${n}${[11, 12, 13].includes(n % 100) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`

/** "Groups ₹X · Loans ₹Y · Bills ₹Z" - what the person's figure is made of,
 *  each part in the figure's direction (− when it pulls the other way). */
function Parts({ row, owing }) {
  const dir = owing ? -1 : 1
  const signed = (it) => (it.positive ? it.amount : -it.amount)
  const loans = row.loanItems.filter((it) => it.tag !== 'Bill').reduce((s, it) => s + signed(it), 0)
  const bills = row.loanItems.filter((it) => it.tag === 'Bill').reduce((s, it) => s + signed(it), 0)
  const groups = row.net - loans - bills
  // All three always, ₹0 included - so it's plain nothing else is owed
  const parts = [['Groups', groups], ['Loans', loans], ['Bills', bills]].map(([k, v]) => [k, Math.abs(v) < 1 ? 0 : v])
  return (
    <p className="text-[10px] text-gray-500 mt-0.5 pl-5 tabular-nums">
      {parts.map(([k, v], i) => (
        <span key={k}>
          {i > 0 && ' · '}{k} <b className={v * dir > 0 ? 'text-gray-700' : 'text-gray-400 font-semibold'}>{v * dir < 0 ? '−' : ''}{INR(Math.abs(v))}</b>
        </span>
      ))}
    </p>
  )
}

/** An EMI loan's open instalments, soonest first: each date, that EMI, and the total to be paid by then. */
function DueBy({ emis, positive }) {
  let run = 0
  return (
    <span className="block mt-1.5 space-y-0.5">
      <span className="flex text-[8.87px] font-bold uppercase tracking-widest text-gray-400">
        <span className="flex-1">Due by</span><span className="w-20 text-right">EMI</span><span className="w-20 text-right">Total by then</span>
      </span>
      {emis.map((i, k) => {
        if (i.paid || i.balance <= 0.01) {
          // Cleared: struck through, out of the running total
          return (
            <span key={k} className="flex text-[0.68rem] tabular-nums text-gray-400">
              <span className="flex-1 line-through">{shortDate(i.date)}</span>
              <span className="w-20 text-right line-through">{INR(i.amount)}</span>
              <span className="w-20 text-right font-bold text-green-600">paid ✓</span>
            </span>
          )
        }
        run += i.balance
        return (
          <span key={k} className="flex text-[0.68rem] tabular-nums">
            <span className={`flex-1 font-semibold ${i.overdue ? 'text-red-600' : 'text-gray-600'}`}>
              {shortDate(i.date)}{i.overdue ? ' · overdue' : ''}
            </span>
            <span className="w-20 text-right font-bold text-gray-700">{INR(i.balance)}</span>
            <span className={`w-20 text-right font-black ${positive ? 'text-green-700' : 'text-red-700'}`}>{INR(run)}</span>
          </span>
        )
      })}
    </span>
  )
}

/** The next EMI across someone's loans: {date, amount} (every EMI on that date added up), or null. */
// The next date money is due from loans, and everything due by then: EMIs
// (what's left of each) and loans with a single due date (what's left of
// the loan) - anything overdue included. "EMI" only when it's all EMIs.
const nextEmi = (items) => {
  const today = new Date().toISOString().slice(0, 10)
  const dues = items.flatMap((it) => {
    const sign = it.positive ? 1 : -1
    if (it.emis?.length) return it.emis.map((i) => ({ date: i.date, amount: sign * i.balance, emi: true, overdue: !!i.overdue || i.date < today }))
    if (it.tag === 'Loan' && it.dueDate) return [{ date: it.dueDate, amount: sign * it.amount, emi: false, overdue: it.dueDate < today }]
    return []
  }).filter((x) => x.date)
  if (!dues.length) return null
  const upcoming = dues.filter((x) => !x.overdue).map((x) => x.date).sort()
  const date = upcoming[0] || dues.map((x) => x.date).sort().reverse()[0]
  const by = dues.filter((x) => x.date <= date)
  return { date, amount: Math.abs(by.reduce((s, x) => s + x.amount, 0)), overdue: by.some((x) => x.overdue),
           allEmi: by.every((x) => x.emi), count: by.length }
}

/** A loan or recurring bill in a balance breakdown. */
function LoanItem({ it, nav, owing }) {
  // + adds to the card's figure, − takes off it
  const plus = it.positive !== owing
  return (
    // Straight to that bill or loan, on its own tab: "bill7" -> /loans?tab=bills&bill=7
    <button onClick={() => {
      const [, kind, id] = it.key.match(/^(bill|loan)(\d+)$/) || []
      nav(kind ? `/loans?tab=${kind === 'bill' ? 'bills' : 'loans'}&${kind}=${id}` : '/loans')
    }}
      className="w-full text-left block px-3 py-2 border border-orange-200 bg-orange-50 hover:bg-orange-100 transition-colors">
      <span className="flex items-center gap-2">
        <span className="text-[8.87px] font-bold uppercase tracking-widest text-orange-600 flex-shrink-0">{it.emis?.length ? 'EMI loan' : it.tag}</span>
        <span className="text-[0.739rem] font-semibold text-gray-700 flex-1 min-w-0 truncate">{it.label}</span>
        <span className={`text-[0.739rem] font-black flex-shrink-0 ${it.positive ? 'text-green-700' : 'text-red-700'}`}>
          {plus ? '+' : '−'}{INR(it.amount)}
        </span>
      </span>
      {it.about && <span className="block text-[9.85px] text-gray-600 mt-0.5 truncate">{it.about}</span>}
      {it.emis?.length > 0
        ? <DueBy emis={it.allEmis?.length ? it.allEmis : it.emis} positive={it.positive} />
        : it.tag === 'Loan' && it.dueDate && <span className="block text-[9.85px] text-gray-500 mt-0.5">Due by {shortDate(it.dueDate)}</span>}
      {it.tag === 'Bill' && (
        <span className="block mt-0.5 space-y-0.5">
          {(it.months || []).map((m) => {
            const late = m.due && m.due < new Date().toISOString().slice(0, 10)
            return (
              <span key={m.period} className={`flex text-[9.85px] tabular-nums ${late ? 'text-red-600 font-bold' : 'text-gray-500'}`}>
                <span className="flex-1">
                  {m.due ? `Due by ${shortDate(m.due)}` : `Billed ${shortDate(m.billed)}`}{late ? ' · overdue' : ''}
                </span>
                {it.months.length > 1 && <span className="font-bold">{INR(m.amount)}</span>}
              </span>
            )
          })}
        </span>
      )}
    </button>
  )
}

/** "What makes up" as one table - what, details, amount - each row
 *  coloured by kind: groups green (owed to you) or red (you owe), loans and
 *  bills orange, groups taken off amber. + adds to the figure, − takes off. */
function BreakdownTable({ owing, row, nav, owedNow, takenOff }) {
  const sign = (plus, v) => `${plus ? '+' : '−'}${INR(Math.abs(v))}`
  const go = (it) => {
    const [, kind, id] = it.key.match(/^(bill|loan)(\d+)$/) || []
    nav(kind ? `/loans?tab=${kind === 'bill' ? 'bills' : 'loans'}&${kind}=${id}` : '/loans')
  }
  const loanDetail = (it) => {
    if (it.emis?.length) {
      const next = it.emis[0]
      return `next ${INR(next.balance ?? next.emi ?? 0)} on ${shortDate(next.date)} · ${it.emis.length} EMI${it.emis.length > 1 ? 's' : ''} left`
    }
    if (it.tag === 'Bill') return (it.months || []).map((m) => (m.due ? `due ${shortDate(m.due)}` : `billed ${shortDate(m.billed)}`)).join(', ')
    return [it.about, it.dueDate && `due ${shortDate(it.dueDate)}`].filter(Boolean).join(' · ')
  }
  const rows = [
    ...row.loanItems.filter((it) => it.tag === 'Bill').map((it) => ({ key: it.key, cls: 'bg-orange-50', what: `Bill · ${it.label}`,
      detail: loanDetail(it), amt: sign(it.positive !== owing, it.amount), onClick: () => go(it) })),
    ...owedNow.map(({ g, part, full }) => ({ key: `g${g.group_id}`, cls: owing ? 'bg-red-50' : 'bg-green-50', what: g.name,
      detail: full - part >= 1 ? `${INR(part)} of ${INR(full)} still owed` : 'group', amt: sign(true, part),
      onClick: () => nav(`/groups/${g.group_id}`) })),
    ...row.loanItems.filter((it) => it.tag !== 'Bill').map((it) => ({ key: it.key, cls: 'bg-orange-100/70',
      what: `${it.emis?.length ? 'EMI loan' : 'Loan'} · ${it.label}`, detail: loanDetail(it),
      amt: sign(it.positive !== owing, it.amount), onClick: () => go(it) })),
    ...takenOff.map(({ g, part, full }) => ({ key: `t${g.group_id}`, cls: 'bg-amber-50', what: g.name,
      detail: `${owing ? `${dn(row.name)} owes you here` : `you owe ${dn(row.name)} here`}${full - part >= 1 ? ` (${INR(part)} of ${INR(full)})` : ''}`,
      amt: sign(false, part), onClick: () => nav(`/groups/${g.group_id}`) })),
  ]
  return (
    <table className="w-full table-fixed border-collapse text-[10.84px] tabular-nums">
      <colgroup><col className="w-[38%]" /><col /><col className="w-[24%]" /></colgroup>
      <thead>
        <tr className="text-[8.87px] uppercase tracking-widest text-gray-400 text-left">
          <th className="font-bold py-1 px-2 border-b border-gray-200">What</th>
          <th className="font-bold py-1 px-2 border-b border-gray-200">Details</th>
          <th className="font-bold py-1 px-2 border-b border-gray-200 text-right">Amount</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} onClick={r.onClick} className={`${r.cls} cursor-pointer align-top border-b border-white`}>
            <td className="py-1.5 px-2 font-semibold text-gray-800 break-words">{r.what}</td>
            <td className="py-1.5 px-2 text-gray-500 break-words">{r.detail}</td>
            <td className={`py-1.5 px-2 text-right font-black whitespace-nowrap ${r.amt.startsWith('+') === !owing ? 'text-green-700' : 'text-red-700'}`}>{r.amt}</td>
          </tr>
        ))}
        <tr className="border-t-2 border-gray-300">
          <td className="py-1.5 px-2 font-bold text-gray-700" colSpan={2}>{owing ? `You owe ${dn(row.name)}` : `${dn(row.name)} owes you`}</td>
          <td className={`py-1.5 px-2 text-right font-black whitespace-nowrap ${owing ? 'text-red-700' : 'text-green-700'}`}>= {INR(Math.abs(row.net))}</td>
        </tr>
      </tbody>
    </table>
  )
}

function PersonCard({ row, owing, expanded, onToggle, nav, me, groupDates, lastNudge, onNudged }) {
  const [payments, setPayments] = useState(null)

  // The bell: a "settle up" reminder by email + app push. A confirm step
  // first - it reaches a real person - then the server works out the
  // amount itself (routers/nudges.py) and says how it was delivered.
  const [bellOpen, setBellOpen] = useState(false)
  const [nudge, setNudge] = useState({ busy: false, msg: '', err: '' })
  const remind = async (e) => {
    e.stopPropagation()
    setNudge({ busy: true, msg: '', err: '' })
    try {
      const r = (await sendNudge(row.name)).data
      const via = r.channels.map((c) => (c === 'push' ? 'app notification' : 'email')).join(' and ')
      setNudge({ busy: false, msg: `Sent to ${dn(r.name)} by ${via}.`, err: '' })
      setBellOpen(false)
      onNudged(row.name, r.sent_at)
    } catch (err) {
      setNudge({ busy: false, msg: '', err: err.response?.data?.detail || 'Could not send the reminder.' })
    }
  }
  const loanOnly = row.groups.length === 0 && row.loanItems.length > 0
  const next = nextEmi(row.loanItems)

  // "Pay via UPI" - on a "you owe" row this is their saved UPI ID, to
  // actually pay them; on an "owed to you" row there's nothing of theirs to
  // pay into, so it shows your own saved UPI ID/QR instead, to hand to them
  // so they can pay you. Fetched once per card, on first expand.
  const [upiOpen, setUpiOpen] = useState(false)
  const [upiEntry, setUpiEntry] = useState(null)   // null (not fetched) | 'loading' | 'none' | [{upi_id, ...}]

  const toggleUpi = async (e) => {
    e.stopPropagation()
    setUpiOpen((o) => !o)
    if (upiEntry) return
    setUpiEntry('loading')
    try {
      const r = owing ? await listUpiIdsFor(row.name) : await listMyUpiIds()
      setUpiEntry(r.data.length > 0 ? r.data : 'none')
    } catch {
      setUpiEntry('none')
    }
  }

  useEffect(() => {
    if (expanded && payments === null) {
      // paymentsBetween also returns payments elsewhere in a shared group
      // that don't touch me at all (it explains group-wide settlement
      // context on the friend page) - here it's specifically "how did I
      // get to this number with them", so keep only the ones I'm actually
      // a side of.
      paymentsBetween(me, row.name)
        .then((r) => setPayments(r.data.filter((p) => same(p.from_member, me) || same(p.to_member, me))))
        .catch(() => setPayments([]))
    }
  }, [expanded])

  // What makes up the figure now: what's still owed in each group after
  // payments (liveGroups), newest group first. A group a payment has
  // cleared drops out, so these rows plus the loans & bills below add up
  // to the number on the card. Payments are listed after, as history.
  const groups = (row.liveGroups ?? row.groups).filter((g) => Math.abs(g.net) >= 1)   // paisa residue isn't a debt
  // Oldest group first - the order a payment pays them in (settle_up.py).
  const since = (g) => g.since || groupDates[g.group_id] || ''
  const byDate = (a, b) => (since(a) > since(b) ? 1 : -1)
  const same_ = groups.filter((g) => (owing ? g.net < 0 : g.net > 0)).sort(byDate)
  const opposite = groups.filter((g) => (owing ? g.net > 0 : g.net < 0)).sort(byDate)
  // One dated timeline, worked out oldest first (so each "Then:" is what was left at that point) and shown newest first -
  // adding up to the figure on the card: each group at what its expenses
  // came to (before any payment), on the day it began; each loan on the day
  // it was taken; each payment on its day, counted once for all it did - in
  // groups (in_groups) and on loans (its loan repayments share its ref);
  // loan repayments of their own (by hand, set off loan against loan) on
  // their day. After each payment, what was left. Amounts are in the card's
  // direction: + adds to the figure, − takes off.
  const debtor = owing ? me : row.name
  const histGroups = (row.groups || []).filter((g) => Math.abs(g.net) >= 1)
  const loanHist = row.loanHistory || []
  const loanSign = (h) => (h.iOwe === owing ? 1 : -1)
  const byRef = {}
  const loansByRef = {}            // ref -> [{ h, amount }]: which loans a payment paid
  for (const h of loanHist) for (const lp of h.payments || []) {
    if (!lp.ref) continue
    byRef[lp.ref] = (byRef[lp.ref] || 0) - lp.amount * loanSign(h)
    ;(loansByRef[lp.ref] ||= []).push({ h, amount: lp.amount, netted: lp.netted })
  }
  const loanName = (h) => `${h.overpaid ? 'extra from a payment' : h.iOwe ? 'loan you took' : 'loan to them'} on ${shortDate((h.date || '').slice(0, 10))}`
  const payRefs = new Set((payments || []).map((p) => p.ref).filter(Boolean))
  const timeline = [
    ...histGroups.map((g) => ({ kind: 'group', key: `g${g.group_id}`, at: nameDate(g.name) || since(g), named: !!nameDate(g.name), data: g,
                                amt: g.net * (owing ? -1 : 1) })),
    ...(payments || []).map((p) => {
      const g = p.in_groups ?? p.amount
      const amt = same(p.from_member, debtor) ? -g : g      // groups only: loans are above, not here
      return { kind: 'payment', key: `p${p.id}`, at: (p.date || p.recorded_at || '').slice(0, 10), data: p, amt }
    }).filter((t) => t.data.amount >= 0.5),
  ].sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? -1 : 1
    const order = { group: 0, loan: 1, loanpay: 2, payment: 3 }
    return order[a.kind] - order[b.kind]
  })
  let runningTotal = 0
  for (const t of timeline) { runningTotal = Math.round((runningTotal + t.amt) * 100) / 100; t.after = runningTotal }
  // Where things stood after a payment, said plainly: who owes whom
  const youOwe = (v) => `you owe ${dn(row.name)} ${INR(v)}`
  const theyOwe = (v) => `${dn(row.name)} owes you ${INR(v)}`
  const leftTxt = (v) => (Math.abs(v) < 0.5 ? 'square' : (v > 0) === owing ? youOwe(Math.abs(v)) : theyOwe(Math.abs(v)))
  // What the figure is made of: payments and the other-way groups clear the
  // oldest groups first, so only the newest groups make up what's owed now -
  // walk back from the newest until the loans/bills plus these reach the
  // card's figure. The oldest one kept may be only partly owed.
  const dir = owing ? -1 : 1
  const fromLoans = row.loanItems.reduce((s, it) => s + (it.positive ? it.amount : -it.amount) * dir, 0)
  let left = Math.max(0, Math.abs(row.net) - fromLoans)
  const owedNow = []
  for (const g of [...same_].reverse()) {
    if (left < 1) break
    const full = Math.abs(g.net)
    const part = Math.min(full, left)
    owedNow.push({ g, part, full })            // newest first, as shown
    left -= part
  }
  const cleared = same_.length - owedNow.length
  // Groups pulling the other way (they owe you in groups while you owe them
  // a loan): newest first, up to what the groups part of the figure is, shown
  // as "−" so the rows still add up to the card.
  const groupsNet = (row.net - row.loanItems.reduce((s, it) => s + (it.positive ? it.amount : -it.amount), 0)) * dir
  let back = groupsNet < -1 ? -groupsNet : 0
  const takenOff = []
  for (const g of [...opposite].reverse()) {
    if (back < 1) break
    const part = Math.min(Math.abs(g.net), back)
    takenOff.push({ g, part, full: Math.abs(g.net) })
    back -= part
  }
  const [history, setHistory] = useState(false)
  // "What makes up" as a table or as cards - a preview, remembered per phone
  const [asTable, setAsTable] = useState(() => { try { return localStorage.getItem('balances_table') === '1' } catch { return false } })
  const flipView = () => setAsTable((v) => { try { localStorage.setItem('balances_table', v ? '0' : '1') } catch { /* private mode */ } return !v })

  return (
    <div className={`card ${loanOnly ? 'border-l-4 border-l-orange-400' : ''}`}>
      <div className="w-full flex items-center justify-between gap-3">
        <button onClick={onToggle} className="flex items-center gap-2 min-w-0 flex-1 text-left">
          <svg className={`w-3.5 h-3.5 text-gray-300 flex-shrink-0 transition-transform ${expanded ? 'rotate-90' : ''}`}
            fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
          <span
            onClick={(e) => { e.stopPropagation(); nav(`/friends/${encodeURIComponent(row.name)}`) }}
            className="text-[0.764rem] font-bold text-gray-900 hover:text-brand-600 truncate"
          >
            {dn(row.name)} →
          </span>
          {loanOnly && (
            <span className="text-[7.87px] font-bold uppercase tracking-widest text-orange-600 bg-orange-50 border border-orange-200 px-1.5 py-0.5 flex-shrink-0">
              Loan only
            </span>
          )}
        </button>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            onClick={(e) => { e.stopPropagation(); setBellOpen((o) => !o); setNudge({ busy: false, msg: '', err: '' }) }}
            title={owing ? `Let ${dn(row.name)} know` : `Remind ${dn(row.name)}`} aria-label="Send a reminder"
            className={`flex items-center justify-center w-6 h-6 rounded-md border transition-all active:scale-95 ${
              bellOpen ? 'bg-brand-400 border-brand-400 text-white' : 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={2.2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
            </svg>
          </button>
          <button
            onClick={toggleUpi}
            title="Pay via UPI" aria-label="Pay via UPI"
            className={`flex items-center justify-center w-6 h-6 rounded-md border text-[10px] font-black transition-all active:scale-95 ${
              upiOpen ? 'bg-brand-400 border-brand-400 text-white' : 'bg-amber-50 border-amber-300 text-amber-700 hover:bg-amber-100'
            }`}
          >
            ₹
          </button>
          <span className={`text-[0.982rem] font-black ${owing ? 'text-red-600' : 'text-green-600'}`}>
            {INR(Math.abs(row.net))}
          </span>
        </div>
      </div>

      <Parts row={row} owing={owing} />
      {next && (
        <button onClick={onToggle} className={`block text-left text-[10.84px] font-bold mt-1 pl-5 ${next.overdue ? 'text-red-600' : 'text-gray-600'}`}>
          {next.allEmi && next.count === 1
            ? <>{next.overdue ? 'EMI overdue' : 'Next EMI'}: {INR(next.amount)} by {shortDate(next.date)}</>
            : <>Due by {shortDate(next.date)}: {INR(next.amount)}{next.overdue ? ' · some overdue' : ''}</>}
          <span className="font-normal text-gray-400"> · tap for the schedule</span>
        </button>
      )}
      {lastNudge && !bellOpen && !nudge.msg && (
        <p className="text-[10px] text-gray-400 mt-1 pl-5">Reminded {ago(lastNudge)}</p>
      )}
      {nudge.msg && <p className="text-[10.84px] font-bold text-green-700 mt-2 pl-5">✓ {nudge.msg}</p>}
      {bellOpen && (
        <div className="mt-3 border border-amber-200 bg-amber-50 px-3 py-2.5">
          <p className="text-[0.739rem] text-gray-700">
            {owing
              ? <>Let <b>{dn(row.name)}</b> know you owe {INR(Math.abs(row.net))} and will settle it?</>
              : <>Remind <b>{dn(row.name)}</b> to pay you {INR(Math.abs(row.net))}?</>}
          </p>
          <p className="text-[10px] text-gray-500 mt-0.5">
            Sent by email and app notification, with the breakdown{owing ? '' : ' and your UPI ID'}.
            {lastNudge && ` Last reminded ${ago(lastNudge)}.`}
          </p>
          {nudge.err && <p className="text-[10.84px] text-red-600 mt-1">{nudge.err}</p>}
          <div className="flex gap-2 mt-2">
            <button onClick={remind} disabled={nudge.busy}
              className="btn-primary text-[0.739rem] py-1.5 px-3 w-auto disabled:opacity-50">
              {nudge.busy ? 'Sending…' : 'Send reminder'}
            </button>
            <button onClick={(e) => { e.stopPropagation(); setBellOpen(false) }}
              className="text-[0.739rem] font-bold text-gray-500 px-2">Cancel</button>
          </div>
        </div>
      )}

      {upiOpen && (
        <div className="mt-3">
          {upiEntry === 'loading' && <p className="text-xs text-gray-400 text-center py-2">Loading…</p>}
          {upiEntry === 'none' && (
            <p className="text-xs text-gray-400 text-center py-2">
              {owing ? `${dn(row.name)} hasn't added a UPI ID yet.` : "You haven't added a UPI ID yet - add one in Account."}
            </p>
          )}
          {Array.isArray(upiEntry) && (
            <PayViaUpi
              upiId={upiEntry[0].upi_id}
              payeeName={owing ? row.name : me}
              amount={Math.abs(row.net)}
              note={owing ? `Settling up with ${dn(row.name)}` : `${dn(row.name)} paying ${dn(me)}`}
              showAppButtons={owing}
              onClaim={owing
                ? (amt) => createPaymentClaim({ payee: row.name, amount: amt, kind: 'balance', note: `Settling up with ${row.name}` })
                : undefined}
            />
          )}
        </div>
      )}

      {expanded && (
        <div className="space-y-1.5 mt-3">
          <p className="flex items-center text-[9.85px] font-bold text-gray-400 uppercase tracking-widest">
            <span className="flex-1">What makes up {INR(Math.abs(row.net))}</span>
            <button onClick={flipView} className="normal-case tracking-normal font-bold text-brand-600">{asTable ? 'Cards' : 'Table'} view</button>
          </p>
          {asTable && (
            <BreakdownTable owing={owing} row={row} nav={nav} owedNow={owedNow} takenOff={takenOff} />
          )}
          {!asTable && (<>
          {/* Only what's still owed - these add up to the figure. Bills,
              then groups newest first, then loans; loans & bills keep their
              dashed orange outline. */}
          {row.loanItems.filter((it) => it.tag === 'Bill').map((it) => <LoanItem key={it.key} it={it} nav={nav} owing={owing} />)}
          {owedNow.map(({ g, part, full }) => (
            <button key={g.group_id} onClick={() => nav(`/groups/${g.group_id}`)}
              className={`w-full text-left px-3 py-2 border transition-colors ${
                owing ? 'bg-red-50 border-red-100 hover:bg-red-100' : 'bg-green-50 border-green-200 hover:bg-green-100'
              }`}>
              <span className="flex items-center gap-2">
                <span className="text-[0.739rem] font-semibold text-gray-700 flex-1 min-w-0 truncate">{g.name}</span>
                <span className={`text-[0.739rem] font-black flex-shrink-0 ${owing ? 'text-red-700' : 'text-green-700'}`}>
                  +{INR(part)}
                </span>
              </span>
              {full - part >= 1 && (
                <span className="block text-[9.85px] text-gray-500 mt-0.5">
                  {INR(part)} of {INR(full)} still owed - the rest is cleared
                </span>
              )}
            </button>
          ))}
          {row.loanItems.filter((it) => it.tag !== 'Bill').map((it) => <LoanItem key={it.key} it={it} nav={nav} owing={owing} />)}
          {takenOff.map(({ g, part, full }) => (
            <button key={g.group_id} onClick={() => nav(`/groups/${g.group_id}`)}
              className="w-full text-left px-3 py-2 border border-amber-200 bg-amber-50 hover:bg-amber-100 transition-colors">
              <span className="flex items-center gap-2">
                <span className="text-[8.87px] font-bold uppercase tracking-widest text-amber-700 flex-shrink-0">Group</span>
                <span className="text-[0.739rem] font-semibold text-gray-700 flex-1 min-w-0 truncate">{g.name}</span>
                <span className="text-[0.739rem] font-black text-gray-600 flex-shrink-0">−{INR(part)}</span>
              </span>
              <span className="block text-[9.85px] text-gray-500 mt-0.5">
                {owing ? `${dn(row.name)} owes you here` : `You owe ${dn(row.name)} here`} - taken off{full - part >= 1 ? ` (${INR(part)} of ${INR(full)})` : ''}
              </span>
            </button>
          ))}
          {/* Every loan with them, oldest first, adding up to what the loans
              come to now: each loan's amount (+ adds to the card's figure,
              − takes off), what's been paid back or set off since, and the
              total - the loan cards above, in their history. */}
          {loanHist.length > 0 && (() => {
            const sg = (h) => (h.iOwe === owing ? 1 : -1)
            const fmt = (v) => `${v < 0 ? '−' : '+'}${INR(Math.abs(v))}`
            const loansNow = loanHist.reduce((t, h) => t + sg(h) * h.left, 0)
            return (
              <div className="px-3 py-2 border border-orange-200 bg-orange-50 text-[9.85px] space-y-0.5 tabular-nums">
                <p className="text-[8.87px] font-bold uppercase tracking-widest text-orange-600 mb-1">Loans with {dn(row.name)} · oldest first</p>
                {[...loanHist].sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : 1)).map((h) => {
                  const back = Math.round((h.principal - h.left) * 100) / 100      // repaid or set off (less any interest)
                  return (
                    <div key={h.id}>
                      <p className="flex gap-2 text-gray-700">
                        <span className="flex-1 min-w-0">
                          {h.overpaid ? (h.iOwe ? `Extra from ${dn(row.name)}'s payment` : 'Extra from your payment')
                            : h.iOwe ? `You borrowed from ${dn(row.name)}` : `You lent ${dn(row.name)}`}
                          <span className="text-gray-400"> · {shortDate((h.date || '').slice(0, 10))}</span>
                        </span>
                        <span className="shrink-0 font-semibold">{fmt(sg(h) * h.principal)}</span>
                      </p>
                      {Math.abs(back) >= 0.5 && (
                        <p className="flex gap-2 text-gray-500 pl-3">
                          <span className="flex-1 min-w-0">
                            {h.left <= 0.01 ? 'repaid in full' : 'paid back so far'}
                            {h.netted > 0.01 && h.cash > 0.01 ? ` (${INR(h.cash)} paid, ${INR(h.netted)} set off against groups)`
                              : h.netted > 0.01 ? ' (set off against groups)' : ''}
                          </span>
                          <span className="shrink-0">{fmt(-sg(h) * back)}</span>
                        </p>
                      )}
                    </div>
                  )
                })}
                <p className="flex gap-2 font-black text-gray-800 border-t border-orange-200 pt-0.5 mt-0.5">
                  <span className="flex-1">Loans now</span><span className="shrink-0">{fmt(loansNow)}</span>
                </p>
              </div>
            )
          })()}

          {/* The cards above, added up: the figure on the card */}
          {(owedNow.length + takenOff.length + row.loanItems.length) > 1 && (
            <div className="flex items-center justify-between px-3 py-1.5 border-t-2 border-gray-300 text-[0.739rem]">
              <span className="font-bold text-gray-600">{owing ? `You owe ${dn(row.name)}` : `${dn(row.name)} owes you`}</span>
              <span className={`font-black ${owing ? 'text-red-700' : 'text-green-700'}`}>= {INR(Math.abs(row.net))}</span>
            </div>
          )}

          </>)}

          {(cleared > 0 || opposite.length > 0 || payments?.length > 0) && (
            <button onClick={() => setHistory((h) => !h)} className="w-full text-left text-[10.84px] text-gray-500 pt-2">
              {cleared > 0 && <>{cleared} older group{cleared > 1 ? 's' : ''} already cleared · </>}
              <span className="font-bold text-brand-600">{history ? 'Hide' : 'Show'} payments & history</span>
              {history && <span className="text-gray-400"> · groups only, newest first</span>}
            </button>
          )}
          {payments === null && history && <p className="text-[10.84px] text-gray-300 pt-2">Loading payment history…</p>}
          {history && [...timeline].reverse().map((row2) => {
            if (row2.kind === 'payment' || row2.kind === 'loanpay') {
              const p = row2.data
              // A plain line rather than a boxed row: money that moved, not
              // another debt. Wraps on a narrow screen.
              const what = row2.kind === 'payment'
                ? `${dn(p.from_member)} paid ${dn(p.to_member)} ${INR(p.amount)}`
                : `${p.netted ? 'Loan set off' : 'Loan repaid'} ${INR(p.amount)}`
              return (
                <div key={row2.key} className="flex items-start gap-1.5 py-1 px-1 text-[10.84px] border-l-2 border-green-300 pl-2">
                  <svg className="w-3 h-3 flex-shrink-0 mt-0.5 text-green-700" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                  </svg>
                  <span className="min-w-0">
                    <span className="block">
                      <span className="font-bold text-green-700">{what}</span>
                      <span className="text-gray-400"> · {stamp(p.date || p.recorded_at)}</span>
                    </span>
                    {row2.kind === 'payment' && p.ref && loansByRef[p.ref]?.length > 0 && (
                      <span className="block text-gray-500">
                        {Math.abs(p.in_groups ?? 0) >= 0.5 && <>{INR(Math.abs(p.in_groups))} in groups · </>}
                        {loansByRef[p.ref].map((x, i) => (
                          <span key={i}>{i ? ' · ' : ''}{INR(x.amount)} {x.netted ? 'set off against the' : 'paid on the'} {loanName(x.h)}</span>
                        ))}
                      </span>
                    )}
                    {row2.kind === 'loanpay' && <span className="block text-gray-500">On the {loanName(p.h)}</span>}
                    <span className="block text-gray-500">Then, in groups: <b className="text-gray-700">{leftTxt(row2.after)}</b></span>
                  </span>
                </div>
              )
            }
            if (row2.kind === 'loan') {
              const h = row2.data
              return (
                <div key={row2.key} className="w-full flex items-center gap-2 px-3 py-1.5 border border-orange-200 bg-orange-50">
                  <span className="text-[0.739rem] text-gray-600 flex-1 min-w-0">
                    <span className="block truncate">
                      {h.overpaid ? (h.iOwe ? `Extra from ${dn(row.name)}'s payment` : 'Extra from your payment')
                        : h.iOwe ? `You borrowed from ${dn(row.name)}` : `Lent to ${dn(row.name)}`}
                      <span className="text-gray-400"> · {shortDate(row2.at)}</span>
                    </span>
                    <span className={`block text-[9.85px] ${h.left > 0.01 ? 'text-orange-700 font-semibold' : 'text-gray-400'}`}>
                      {h.left > 0.01 ? `${INR(h.left)} of ${INR(h.principal)} still owed` : 'repaid in full'}
                      {(h.cash > 0.01 || h.netted > 0.01) && ` · ${[h.cash > 0.01 && `${INR(h.cash)} paid back`, h.netted > 0.01 && `${INR(h.netted)} set off against groups`].filter(Boolean).join(', ')}`}
                    </span>
                  </span>
                  <span className="text-[0.739rem] font-semibold text-gray-600 flex-shrink-0">{row2.amt < 0 ? '−' : '+'}{INR(Math.abs(row2.amt))}</span>
                </div>
              )
            }
            // History: grey, so it doesn't read as part of the figure.
            return (
              <button key={row2.key} onClick={() => nav(`/groups/${row2.data.group_id}`)}
                className="w-full text-left flex items-center gap-2 px-3 py-1.5 border border-gray-200 bg-gray-50 hover:bg-gray-100 transition-colors">
                <span className="text-[0.739rem] text-gray-500 flex-1 min-w-0 truncate">{row2.data.name}
                  {!row2.named && <span className="text-gray-400"> · {shortDate(row2.at)}</span>}</span>
                <span className="text-[0.739rem] font-semibold text-gray-500 flex-shrink-0">{row2.amt < 0 ? '−' : '+'}{INR(Math.abs(row2.amt))}</span>
              </button>
            )
          })}

          {owedNow.length === 0 && same_.length === 0 && opposite.length === 0 && row.loanItems.length === 0 && payments?.length === 0 && (
            <p className="text-[0.739rem] text-gray-400 text-center py-2">No shared groups — only Loans & bills</p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * /balances/owe and /balances/owed — what makes up the two Home figures.
 *
 * Balances are netted per person across every group AND every loan/recurring
 * bill with them, which is what you'd actually hand over - so a loan-only
 * relationship (someone you've never shared a group with) still shows up
 * here. Each person is collapsed to just their net by default; tap it to see
 * the groups, loans/bills and payment record behind that number.
 */
export default function Balances() {
  const nav  = useNavigate()
  const user = useUser()
  const { kind } = useParams()             // 'owe' | 'owed'
  const owing = kind !== 'owed'

  const [friends, setFriends] = useState([])
  const [loansData, setLoansData] = useState(null)
  const [groupDates, setGroupDates] = useState({})
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState(new Set())
  const [payOpen, setPayOpen] = useState(false)
  const [nudges, setNudges] = useState({})        // lower-cased name -> last reminder sent

  const load = () => {
    if (!user?.name) { setLoading(false); return }
    return Promise.all([getFriends(user.name), getLoans(), getGroups()])
      .then(([f, l, g]) => {
        setFriends(f.data)
        setLoansData(l.data)
        setGroupDates(Object.fromEntries(g.data.map((x) => [x.id, x.last_activity])))
      })
      .catch(() => { setFriends([]); setLoansData({ loans: [], bills: [] }) })
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [user?.name])
  useEffect(() => { getRecentNudges().then((r) => setNudges(r.data)).catch(() => {}) }, [user?.name])

  useEffect(() => {
    const onChanged = () => load()
    window.addEventListener(MONEY_CHANGED, onChanged)
    return () => window.removeEventListener(MONEY_CHANGED, onChanged)
  }, [user?.name])

  if (loading || !loansData) return <LoadingSpinner />

  const me = user?.name
  // Same helper Home's headline uses - see utils/balances.js.
  const rows = combinedBalances(friends, loansData, me)
    .filter((r) => (owing ? owes(r.net) : owed(r.net)))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))

  const total = rows.reduce((s, r) => s + Math.abs(r.net), 0)

  const toggle = (name) => setExpanded((s) => {
    const next = new Set(s)
    next.has(name) ? next.delete(name) : next.add(name)
    return next
  })

  return (
    <div className="pb-24 md:pb-8">
      <div
        className={`px-5 pt-10 md:pt-8 pb-6 md:rounded-b-3xl border-b text-white ${
          owing
            ? 'bg-gradient-to-br from-red-700 to-field-950 border-red-900'
            : 'bg-gradient-to-br from-green-700 to-field-950 border-green-900'
        }`}
      >
        <div className="flex items-center justify-between mb-2">
          <button onClick={() => nav('/')} className="text-[0.887rem] font-bold text-white/50">← Home</button>
          <button
            onClick={() => setPayOpen(true)}
            title="Record a payment"
            aria-label="Record a payment"
            className="flex items-center justify-center w-7 h-7 rounded-md bg-white/10 hover:bg-white/20 text-white font-black text-sm active:scale-95 transition-all"
          >
            ₹
          </button>
        </div>
        <p className="text-white/60 text-[0.739rem] font-bold uppercase tracking-widest">
          {owing ? 'You owe' : 'Owed to you'}
        </p>
        <h1 className="text-[2.216rem] font-black mt-1 tracking-tight">{INR(total)}</h1>
        <p className="text-white/50 text-[0.739rem] mt-1 font-medium">
          across {rows.length} {rows.length === 1 ? 'person' : 'people'} · groups + loans & bills
        </p>
      </div>

      <div className="px-5 mt-5 space-y-3 max-w-2xl">
        {rows.length === 0 && (
          <div className="text-center py-20">
            <p className="text-3xl mb-2">✅</p>
            <p className="text-[0.862rem] text-gray-400">
              {owing ? "You don't owe anyone right now." : 'Nobody owes you right now.'}
            </p>
          </div>
        )}

        {rows.map((row) => (
          <PersonCard
            key={row.name}
            row={row}
            owing={owing}
            expanded={expanded.has(row.name)}
            onToggle={() => toggle(row.name)}
            nav={nav}
            me={me}
            groupDates={groupDates}
            lastNudge={nudges[row.name.trim().toLowerCase()]}
            onNudged={(name, at) => setNudges((n) => ({ ...n, [name.trim().toLowerCase()]: at }))}
          />
        ))}
      </div>

      {payOpen && (
        <RecordPaymentModal onClose={() => setPayOpen(false)} onSaved={load} />
      )}
    </div>
  )
}
