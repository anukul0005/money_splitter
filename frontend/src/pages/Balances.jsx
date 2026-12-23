import { nameDate } from '../utils/nameDate'
import { Fragment, useEffect, useState } from 'react'
import PaymentList from '../components/PaymentList'
import { useNavigate, useParams } from 'react-router-dom'
import {
  getFriends, getGroups, getLoans, paymentsBetween, listUpiIdsFor, listMyUpiIds, createPaymentClaim,
  sendNudge, getRecentNudges, listOnMe, setLoanCard,
} from '../api'
import { MONEY_CHANGED } from '../components/PaymentClaimsInbox'
import { useUser } from '../UserContext'
import { owes, owed } from '../utils/money'
import { combinedBalances } from '../utils/balances'
import LoadingSpinner from '../components/LoadingSpinner'
import RecordPaymentModal from '../components/RecordPaymentModal'
import PayViaUpi from '../components/PayViaUpi'
import { dn } from '../utils/displayName'
import BankBadge, { BANK_NAMES, cardFromText } from '../components/BankBadge'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const same = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase()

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


/** The next EMI across someone's loans: {date, amount} (every EMI on that date added up), or null. */
// The next date money is due from loans, and everything due by then: EMIs
// (what's left of each) and loans with a single due date (what's left of
// the loan) - anything overdue included. "EMI" only when it's all EMIs.
const nextEmi = (items, owing) => {
  const today = new Date().toISOString().slice(0, 10)
  // Only what's due in the card's direction: on "Utkarsh owes you", his loans
  // to repay - your own loan from him (due 1 Dec) mixed in made the line read
  // "some overdue" and took it off his total.
  const dues = items.filter((it) => it.positive !== owing).flatMap((it) => {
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

/** "What makes up" as one table - what, details, amount - each row
 *  coloured by kind: groups green (owed to you) or red (you owe), loans and
 *  bills orange. + adds to the figure, − takes off. */
function BreakdownTable({ owing, row, nav, groups, older }) {
  const sign = (plus, v) => `${plus ? '+' : '−'}${INR(Math.abs(v))}`
  // Picking the card a loan you gave went out on: your cards, then any bank
  const [picking, setPicking] = useState(null)     // loan id
  const [myCards, setMyCards] = useState(null)
  const [picked, setPicked] = useState({})         // loan id -> card (or null), saved this visit
  const [pickErr, setPickErr] = useState('')
  const openPick = (ev, id) => {
    ev.stopPropagation(); setPickErr('')
    setPicking((p) => (p === id ? null : id))
    if (!myCards) listOnMe().then((r) => setMyCards(r.data.cards || [])).catch(() => setMyCards([]))
  }
  const pick = async (id, c) => {
    try {
      await setLoanCard(id, c ? { bank: c.bank, last4: c.last4 || null } : { bank: null })
      setPicked((m) => ({ ...m, [id]: c ? { bank: c.bank, last4: c.last4 || null, name: c.last4 ? `${c.bank} ••${c.last4}` : c.bank } : null }))
      setPicking(null)
    } catch (e) { setPickErr(e.response?.data?.detail || 'Could not save.') }
  }
  const cardOf = (it, id) => (id in picked ? picked[id]
    : it.cardBank ? { bank: it.cardBank, last4: it.cardLast4, name: it.cardLast4 ? `${it.cardBank} ••${it.cardLast4}` : it.cardBank }
    : cardFromText(it.about))
  const go = (it) => {
    const [, kind, id] = it.key.match(/^(bill|loan)(\d+)$/) || []
    nav(kind ? `/loans?tab=${kind === 'bill' ? 'bills' : 'loans'}&${kind}=${id}` : '/loans')
  }
  const loanDetail = (it) => {
    if (it.emis?.length) return it.about || ''        // the schedule is its own row underneath
    if (it.tag === 'Bill') return (it.months || []).map((m) => (m.due ? `due ${shortDate(m.due)}` : `billed ${shortDate(m.billed)}`)).join(', ')
    return [it.about, it.dueDate && `due ${shortDate(it.dueDate)}`].filter(Boolean).join(' · ')
  }
  const loanRow = (it) => ({ key: it.key, cls: 'bg-orange-100/70',
    what: `${it.emis?.length ? 'EMI loan' : 'Loan'} · ${it.label}`, detail: loanDetail(it),
    loanId: Number(it.key.replace(/^loan/, '')) || null,
    card: cardOf(it, Number(it.key.replace(/^loan/, ''))),   // picked by hand, or named in the note
    canPick: !!it.positive,          // they owe you: you lent it, so it was your card
    amt: sign(it.positive !== owing, it.amount), onClick: () => go(it),
    // the EMI schedule, as on the cards: every instalment, paid ones struck through
    emis: it.emis?.length ? (it.allEmis?.length ? it.allEmis : it.emis) : null, positive: it.positive })
  const loans = row.loanItems.filter((it) => it.tag !== 'Bill')
  // In the order a payment settles them: subscriptions (bills), EMI loans,
  // other loans, then groups.
  const rows = [
    ...row.loanItems.filter((it) => it.tag === 'Bill').map((it) => ({ key: it.key, cls: 'bg-orange-50', what: `Bill · ${it.label}`,
      detail: loanDetail(it), amt: sign(it.positive !== owing, it.amount), onClick: () => go(it) })),
    ...loans.filter((it) => it.emis?.length).map(loanRow),
    ...loans.filter((it) => !it.emis?.length).map(loanRow),
    ...groups.map((g) => ({ key: `g${g.group_id}`, cls: g.net < 0 ? 'bg-red-50' : 'bg-green-50', what: g.name,
      detail: g.net < 0 ? `you owe ${dn(row.name)} here` : `${dn(row.name)} owes you here`, amt: sign((g.net < 0) === owing, g.net),
      onClick: () => nav(`/groups/${g.group_id}`) })),
    ...(older.count ? [{ key: 'older', cls: 'bg-gray-50', what: `${older.count} older groups`, detail: 'see each in the running balance ›',
      amt: sign(older.amt >= 0, older.amt), onClick: () => nav(`/friends/${encodeURIComponent(row.name)}`) }] : []),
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
        {rows.map((r) => (<Fragment key={r.key}>
          <tr onClick={r.onClick} className={`${r.cls} cursor-pointer align-top border-t-2 border-white`}>
            <td className="py-1.5 px-2 font-semibold text-gray-800 break-words">
              {r.card ? (
                r.canPick && r.loanId
                  ? <button type="button" onClick={(ev) => openPick(ev, r.loanId)} className="block mb-1" title="Change the card"><BankBadge card={r.card} /></button>
                  : <BankBadge card={r.card} className="mb-1" />
              ) : r.canPick && r.loanId ? (
                <button type="button" onClick={(ev) => openPick(ev, r.loanId)}
                  className="block mb-1 px-1.5 h-5 rounded-[3px] border border-dashed border-gray-400 text-[9px] font-bold text-gray-500">+ card</button>
              ) : null}
              <div>{r.what}</div>
            </td>
            <td className="py-1.5 px-2 text-gray-500 break-words">{r.detail}</td>
            <td className={`py-1.5 px-2 text-right font-black whitespace-nowrap ${r.amt.startsWith('+') === !owing ? 'text-green-700' : 'text-red-700'}`}>{r.amt}</td>
          </tr>
          {picking && picking === r.loanId && (
            <tr className={r.cls}>
              <td colSpan={3} className="px-2 pb-2">
                <div className="bg-white border border-amber-200 p-2 space-y-2">
                  <p className="text-[10px] font-bold text-gray-500">Which card did it go out on?</p>
                  {myCards === null ? <p className="text-[10px] text-gray-400">Loading…</p> : myCards.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {myCards.map((c) => (
                        <button key={c.id} type="button" onClick={() => pick(r.loanId, c)} title={c.name}><BankBadge card={c} size="md" /></button>
                      ))}
                    </div>
                  )}
                  <p className="text-[10px] font-bold text-gray-500">{myCards?.length ? 'Or just the bank' : 'The bank'}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {BANK_NAMES.map((b) => (
                      <button key={b} type="button" onClick={() => pick(r.loanId, { bank: b })} title={b}><BankBadge card={{ bank: b, name: b }} size="md" /></button>
                    ))}
                  </div>
                  {pickErr && <p className="text-[10px] text-red-600">{pickErr}</p>}
                  <div className="flex gap-3">
                    {r.card && <button type="button" onClick={() => pick(r.loanId, null)} className="text-[11px] font-bold text-red-500">No card</button>}
                    <button type="button" onClick={() => setPicking(null)} className="text-[11px] font-bold text-gray-400">Cancel</button>
                  </div>
                </div>
              </td>
            </tr>
          )}
          {r.emis && (
            <tr onClick={r.onClick} className={`${r.cls} cursor-pointer`}>
              <td colSpan={3} className="px-2 pb-1.5"><DueBy emis={r.emis} positive={r.positive} /></td>
            </tr>
          )}
        </Fragment>))}
        <tr className="bg-white">
          <td className="py-1.5 px-2 border-t-2 border-gray-300 font-bold text-gray-700" colSpan={2}>{owing ? `You owe ${dn(row.name)}` : `${dn(row.name)} owes you`}</td>
          <td className={`py-1.5 px-2 border-t-2 border-gray-300 text-right font-black whitespace-nowrap ${owing ? 'text-red-700' : 'text-green-700'}`}>= {INR(Math.abs(row.net))}</td>
        </tr>
      </tbody>
    </table>
  )
}

function PersonCard({ row, owing, expanded, onToggle, nav, me, groupDates, lastNudge, onNudged }) {
  const [payments, setPayments] = useState(null)
  const [payFailed, setPayFailed] = useState(false)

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
  const next = nextEmi(row.loanItems, owing)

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
        .catch(() => { setPayFailed(true); setPayments([]) })
    }
  }, [expanded])

  // What makes up the figure now: every group with something still open
  // between you after payments (liveGroups), whichever way it goes, newest
  // first - they, the loans and the bills add up to the number on the card.
  // Past 8, the older ones are one line; each is on the person's own page.
  const dir = owing ? -1 : 1
  const groupDay = (g) => nameDate(g.name) || g.since || groupDates[g.group_id] || ''
  const open = (row.liveGroups ?? row.groups).filter((g) => Math.abs(g.net) >= 1)   // paisa residue isn't a debt
    .sort((a, b) => groupDay(b).localeCompare(groupDay(a)) || b.group_id - a.group_id)
  const shownGroups = open.length > 8 ? open.slice(0, 6) : open
  const groupsNet = row.net - row.loanItems.reduce((s, it) => s + (it.positive ? it.amount : -it.amount), 0)
  const older = { count: open.length - shownGroups.length, amt: (groupsNet - shownGroups.reduce((s, g) => s + g.net, 0)) * dir }
  // Repayments recorded on a loan or a bill itself, not from the dashboard:
  // no payment stands for them, so each is a line of its own. Waits for `payments`, to count none twice.
  const payRefs = new Set((payments || []).map((p) => p.ref).filter(Boolean))
  const own = (x) => payments !== null && !(x.ref && payRefs.has(x.ref)) && x.amount >= 0.5
  const who = (iOwe) => ({ from_member: iOwe ? me : row.name, to_member: iOwe ? row.name : me })
  const loanPays = (row.loanHistory || []).flatMap((h) => h.payments.filter(own).map((lp) => ({
    key: `lp${lp.id}`, at: (lp.date || '').slice(0, 10),
    data: { ...lp, ...who(h.iOwe), paid_for: [{ kind: 'loan', id: h.id, date: h.date, note: h.note, amount: lp.amount,
                                               left: lp.left, emis: lp.emis, set_off: false }] } })))
  const billPays = (row.billPays || []).filter(own).map((bp) => ({
    key: `b${bp.id}`, at: (bp.date || '').slice(0, 10),
    data: { ...bp, ...who(bp.iOwe), paid_for: [{ kind: 'bill', id: bp.bill, title: bp.title, period: bp.period,
                                                amount: bp.amount, share: bp.share, set_off: false }] } }))
  // Every payment with them, latest first. How the groups went from the start
  // is on their own page (the name opens it).
  const pays = [...loanPays, ...billPays,
    ...(payments || []).filter((p) => p.amount >= 0.5).map((p) => ({ key: `p${p.id}`, at: (p.date || p.recorded_at || '').slice(0, 10), data: p })),
  ].sort((a, b) => b.at.localeCompare(a.at))
  const [history, setHistory] = useState(false)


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
          <p className="text-[9.85px] font-bold text-gray-400 uppercase tracking-widest">
            What makes up {INR(Math.abs(row.net))}
          </p>
          <BreakdownTable owing={owing} row={row} nav={nav} groups={shownGroups} older={older} />

          {pays.length > 0 && payments !== null && (
            <button onClick={() => setHistory((h) => !h)} className="w-full text-left text-[10.84px] pt-2 font-bold text-brand-600">
              {history ? 'Hide' : 'Show'} payments
            </button>
          )}
          {payments !== null && (payFailed || !pays.length) && (
            <p className="text-[10.84px] text-gray-400 pt-1">{payFailed ? "Couldn't load the payments just now." : `No payments recorded with ${dn(row.name)} yet.`}</p>
          )}
          {payments === null && <p className="text-[10.84px] text-gray-300 pt-2">Loading payment history…</p>}
          {history && payments !== null && pays.length > 0 && (
            <PaymentList pays={pays} name={dn(row.name)} person={row.name} byMe={(p) => same(p.from_member, me)} nav={nav} />
          )}

          {open.length === 0 && row.loanItems.length === 0 && payments?.length === 0 && (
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
  const [onMe, setOnMe] = useState(null)          // the On me page's spends - what's on your cards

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
  useEffect(() => { if (owing) listOnMe().then((r) => setOnMe(r.data)).catch(() => setOnMe(null)) }, [user?.name, owing])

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
  // On your cards (the On me page): EMIs apart from one-off spends
  const open = (onMe?.entries || []).filter((e) => !e.paid_on)
  const emiTotal = open.filter((e) => e.emi_group).reduce((s, e) => s + e.amount, 0)
  const cards = owing && onMe && onMe.total > 0.5
    ? { total: onMe.total, emi: emiTotal, card: Math.max(onMe.total - emiTotal, 0),
        emis: open.filter((e) => e.emi_group).length,
        next: open.filter((e) => e.emi_group).sort((a, b) => a.day.localeCompare(b.day))[0] }
    : null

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
        {cards && (
          <p className="text-white/70 text-[0.739rem] mt-0.5 font-semibold">
            with your cards: {INR(total + cards.total)} in all
          </p>
        )}
      </div>

      <div className="px-5 mt-5 space-y-3 max-w-2xl">
        {rows.length === 0 && !cards && (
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

        {/* What's on your cards - the On me page, EMIs apart */}
        {cards && (
          <button onClick={() => nav('/on-me')} className="card w-full text-left active:scale-[0.99] transition-transform">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[0.887rem] font-bold text-gray-900">Cards →</p>
                <p className="text-[0.739rem] text-gray-500 mt-1">
                  Card <b className="text-gray-800">{INR(cards.card)}</b> · EMIs <b className="text-gray-800">{INR(cards.emi)}</b>
                  {cards.emis > 0 && <span className="text-gray-400"> ({cards.emis} left)</span>}
                </p>
                {cards.next && (
                  <p className="text-[0.739rem] text-gray-700 font-semibold mt-1">
                    Next EMI {shortDate(cards.next.day)}: {INR(cards.next.amount)}
                    <span className="font-normal text-gray-400"> · {cards.next.title}</span>
                  </p>
                )}
              </div>
              <span className="text-[1.108rem] font-black text-red-600 shrink-0">{INR(cards.total)}</span>
            </div>
          </button>
        )}
      </div>

      {payOpen && (
        <RecordPaymentModal onClose={() => setPayOpen(false)} onSaved={load} />
      )}
    </div>
  )
}
