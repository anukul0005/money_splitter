import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getSettlement, getGroup, getLoans, getFriends, setOffLoans, setOffLoanGroups } from '../api'
import RecordPaymentModal from './RecordPaymentModal'
import LoadingSpinner from './LoadingSpinner'
import { isSettled } from '../utils/money'
import { dn } from '../utils/displayName'
import { samePeople } from '../pages/Loans'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const day = (iso) => {
  if (!iso) return ''
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}
const same = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase()
const INR2 = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

/** One person's statement, as a table: every open group, loan and recurring
 *  bill with them - each in the column of who owes - and the totals. */
function Statement({ person, me, friends, loans, nav, onRecord, onChanged, others, groupIds }) {
  const solo = others.length === 1   // just you and them: every group with them, and loans
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const rows = []
  // Every group with them, not only this page's (the same per-person
  // balances Home's total uses - /stats/friends live_groups, > 0 they owe you)
  const f = (friends || []).find((x) => same(x.name, person))
  for (const g of f?.live_groups || []) {
    if (!solo && !groupIds.has(g.group_id)) continue   // several people: only this page's groups
    if (Math.abs(g.net) >= 0.5) rows.push({ key: `g${g.group_id}`, what: g.name, detail: 'Group', v: g.net, go: () => nav(`/groups/${g.group_id}`) })
  }
  for (const l of (solo ? loans?.loans : null) || []) {
    if (l.paid) continue
    const iOwe = same(l.borrower, me)
    if (!same(iOwe ? l.lender : l.borrower, person)) continue
    const detail = [`${iOwe ? 'Borrowed' : 'Lent'} ${INR2(l.principal)}${l.start_date ? ` on ${day(l.start_date)}` : ''}`,
      l.emi ? `last EMI ${day(l.due_date)}` : `due ${day(l.due_date)}`,
      l.interest > 0 ? `incl. ${INR2(l.interest)} interest` : ''].filter(Boolean).join(' · ')
    rows.push({ key: `l${l.id}`, loan: l, what: l.note || 'Loan', detail, v: iOwe ? -l.total_due : l.total_due, go: () => nav(`?tab=loans&loan=${l.id}`) })
  }
  for (const b of loans?.bills || []) {
    if (!samePeople([b.payer, ...b.members], others, me)) continue
    const iPay = same(b.payer, me)
    const who = iPay ? person : me
    if (!iPay && !same(b.payer, person)) continue
    const open = b.charges.filter((c) => same(c.member, who) && !c.paid)
    const due = open.reduce((t, c) => t + (c.due ?? c.share), 0)
    if (due < 0.5) continue
    rows.push({ key: `b${b.id}`, what: b.title, detail: `Recurring · ${open.map((c) => c.period).join(', ')}`,
      v: iPay ? due : -due, go: () => nav(`?tab=bills&bill=${b.id}`) })
  }
  const net = rows.reduce((t, x) => t + x.v, 0)
  // Set-offs done so far with them (paid-off loans too): each loan repayment
  // that was no cash - against a loan the other way, or against the groups
  const history = []
  for (const l of (solo ? loans?.loans : null) || []) {
    const iOwe = same(l.borrower, me)
    if (!same(iOwe ? l.lender : l.borrower, person)) continue
    for (const p of l.payments || []) {
      if (!p.set_off && !p.netted) continue
      history.push({ key: `${l.id}-${p.id}`, date: p.date, amount: p.amount, loanId: l.id,
        what: `${l.note || 'Loan'} · ${iOwe ? 'borrowed' : 'lent'} ${INR2(l.principal)}`,
        how: p.set_off ? 'against the loan the other way' : 'against the groups' })
    }
  }
  history.sort((a, b) => (b.date || '').localeCompare(a.date || ''))
  // Set off: loans count as repaid by what runs the other way - loans in
  // both directions against each other, then each loan (oldest first)
  // against the groups. No money moves; whatever's left is the Net.
  const loanRows = rows.filter((x) => x.loan)
  const groupRows = rows.filter((x) => x.key.startsWith('g'))
  const canSetOff = loanRows.some((x) => groupRows.some((g) => Math.sign(g.v) !== Math.sign(x.v)))
    || (loanRows.some((x) => x.v > 0) && loanRows.some((x) => x.v < 0))
  const setOff = async () => {
    if (!window.confirm(`Set off the loans with ${dn(person)} against what runs the other way (other loans, then groups)? `
      + 'They count as repaid by that much and the groups record it as paid - no money moves. Whatever is left stays owed.')) return
    setBusy(true); setMsg('')
    let done = 0
    try {
      if (loanRows.some((x) => x.v > 0) && loanRows.some((x) => x.v < 0)) { await setOffLoans(person); done++ }
      const oldest = [...loanRows].sort((a, b) => (a.loan.start_date || a.loan.due_date || '').localeCompare(b.loan.start_date || b.loan.due_date || ''))
      for (const x of oldest) {
        try { const r = await setOffLoanGroups(x.loan.id); if (r.data?.amount) done++ } catch { /* nothing to set off for this one */ }
      }
      setMsg(done ? 'Set off ✓' : 'Nothing to set off.')
    } catch (e) {
      setMsg(e.response?.data?.detail || "Couldn't set off.")
    }
    setBusy(false)
    onChanged()
  }
  const signed = (v) => `${v > 0 ? '+' : '−'}${INR2(Math.abs(v))}`
  const th = 'px-2 py-1.5 text-[10px] font-black text-gray-500 uppercase tracking-wider'
  const historyTable = history.length > 0 && (
    <div className="mt-3 border-t border-amber-200">
      <p className="px-3 pt-2.5 pb-1.5 text-[10px] font-black text-gray-500 uppercase tracking-widest">Set-off history</p>
      <table className="w-full text-xs">
        <thead className="bg-amber-50 border-y border-amber-200">
          <tr>
            <th className={`${th} text-left`}>Date</th>
            <th className={`${th} text-left`}>Set off</th>
            <th className={`${th} text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {history.map((h) => (
            <tr key={h.key} onClick={() => nav(`?tab=loans&loan=${h.loanId}`)} className="border-b border-amber-100 last:border-0 cursor-pointer hover:bg-amber-50/60 align-top">
              <td className="px-2 py-1.5 whitespace-nowrap text-gray-600">{day(h.date)}</td>
              <td className="px-2 py-1.5">
                <span className="block font-bold text-gray-800">{h.what}</span>
                <span className="block text-[10px] text-gray-400">{h.how}</span>
              </td>
              <td className="px-2 py-1.5 text-right font-bold tabular-nums whitespace-nowrap text-gray-700">{INR2(h.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
  return (
    <div className="card p-0 overflow-hidden pb-3">
      <p className="px-3 pt-3 pb-2 text-[10px] font-black text-gray-500 uppercase tracking-widest">Statement with {dn(person)}</p>
      {rows.length === 0 ? (
        <p className="px-3 text-sm font-bold text-green-700">Nothing open ✓</p>
      ) : (<>
        <table className="w-full text-xs">
          <thead className="bg-amber-50 border-y border-amber-200">
            <tr>
              <th className={`${th} text-left`}>Item</th>
              <th className={`${th} text-right`}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.key} onClick={x.go} className="border-b border-amber-100 cursor-pointer hover:bg-amber-50/60 align-top">
                <td className="px-2 py-1.5">
                  <span className="block font-bold text-gray-800">{x.what}</span>
                  <span className="block text-[10px] text-gray-400">{x.detail}</span>
                </td>
                <td className={`px-2 py-1.5 text-right font-bold tabular-nums whitespace-nowrap ${x.v > 0 ? 'text-green-700' : 'text-red-600'}`}>{signed(x.v)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-amber-50">
              <td className="px-2 py-2 font-black text-gray-900">Net</td>
              <td className={`px-2 py-2 text-right font-black tabular-nums whitespace-nowrap ${Math.abs(net) < 0.5 ? 'text-gray-500' : net > 0 ? 'text-green-700' : 'text-red-600'}`}>
                {Math.abs(net) < 0.5 ? '₹0' : signed(net)}
              </td>
            </tr>
          </tfoot>
        </table>
        <div className="flex gap-2 px-3 pt-2">
          {canSetOff && (
            <button onClick={setOff} disabled={busy}
              className="flex-1 py-2 text-xs font-bold rounded-md border border-amber-300 bg-amber-100 text-amber-800 disabled:opacity-50">
              {busy ? 'Setting off…' : 'Set off loans'}
            </button>
          )}
          <button onClick={() => onRecord(Math.abs(net) < 0.5 ? null
              : net > 0 ? { from: person, to: me, amount: net } : { from: me, to: person, amount: -net })}
            className="flex-1 py-2 text-xs font-bold rounded-md bg-brand-400 text-white">
            Record payment
          </button>
        </div>
        {msg && <p className="px-3 pt-1.5 text-[11px] font-bold text-gray-600">{msg}</p>}
        <p className="px-3 pt-2 text-[10px] text-gray-400">+ {dn(person)} owes you · − you owe {dn(person)}</p>
      </>)}
      {historyTable}
    </div>
  )
}

/** A page with several people: one statement for all of them, as the groups
 *  themselves have it - each open group (and recurring bill of exactly these
 *  people) a row, everyone's balance in it a column (+ gets back, − owes),
 *  the totals, then who pays whom across them all. */
function CombinedStatement({ me, people, data, loans, others, plan, onRecord, nav }) {
  const col = (n) => people.find((x) => same(x, n))
  const rows = []
  for (const { g, s } of data) {
    const v = {}
    for (const b of s.balances || []) { const k = col(b.member); if (k) v[k] = (v[k] || 0) + b.net }
    if (Object.values(v).some((x) => Math.abs(x) >= 0.5)) rows.push({ key: `g${g.id}`, what: g.name, detail: 'Group', v, go: () => nav(`/groups/${g.id}`) })
  }
  for (const b of loans?.bills || []) {
    if (!samePeople([b.payer, ...b.members], others, me)) continue
    const v = {}
    for (const c of b.charges.filter((c) => !c.paid)) {
      const due = c.due ?? c.share, m = col(c.member), pay = col(b.payer)
      if (!m || !pay || same(m, pay)) continue
      v[m] = (v[m] || 0) - due; v[pay] = (v[pay] || 0) + due
    }
    if (Object.values(v).some((x) => Math.abs(x) >= 0.5)) rows.push({ key: `b${b.id}`, what: b.title, detail: 'Recurring', v, go: () => nav(`?tab=bills&bill=${b.id}`) })
  }
  const total = {}
  for (const x of rows) for (const [k, a] of Object.entries(x.v)) total[k] = (total[k] || 0) + a
  const cell = (a) => (a == null || Math.abs(a) < 0.5 ? '' : `${a > 0 ? '+' : '−'}${INR2(Math.abs(a))}`)
  const tone = (a) => (a == null || Math.abs(a) < 0.5 ? 'text-gray-300' : a > 0 ? 'text-green-700' : 'text-red-600')
  const name = (n) => (same(n, me) ? 'You' : dn(n))
  const th = 'px-2 py-1.5 text-[10px] font-black text-gray-500 uppercase tracking-wider'
  return (
    <div className="card p-0 overflow-hidden pb-3">
      <p className="px-3 pt-3 pb-2 text-[10px] font-black text-gray-500 uppercase tracking-widest">Statement · {people.map(name).join(', ')}</p>
      {rows.length === 0 ? (
        <p className="px-3 text-sm font-bold text-green-700">All settled up ✓</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-amber-50 border-y border-amber-200">
              <tr>
                <th className={`${th} text-left`}>Item</th>
                {people.map((n) => <th key={n} className={`${th} text-right`}>{name(n)}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.key} onClick={x.go} className="border-b border-amber-100 cursor-pointer hover:bg-amber-50/60 align-top">
                  <td className="px-2 py-1.5">
                    <span className="block font-bold text-gray-800">{x.what}</span>
                    <span className="block text-[10px] text-gray-400">{x.detail}</span>
                  </td>
                  {people.map((n) => <td key={n} className={`px-2 py-1.5 text-right font-bold tabular-nums whitespace-nowrap ${tone(x.v[n])}`}>{cell(x.v[n])}</td>)}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-amber-50">
                <td className="px-2 py-2 font-black text-gray-900">Net</td>
                {people.map((n) => <td key={n} className={`px-2 py-2 text-right font-black tabular-nums whitespace-nowrap ${tone(total[n])}`}>{cell(total[n]) || '₹0'}</td>)}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {plan.length > 0 && (
        <div className="px-3 pt-3 space-y-2">
          <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Who pays whom</p>
          {plan.map((t) => {
            const mine = same(t.from, me) || same(t.to, me)
            return (
              <div key={`${t.from}>${t.to}`} className="flex items-center gap-2">
                <p className="flex-1 min-w-0 text-sm"><b>{name(t.from)}</b><span className="text-gray-400"> pay{same(t.from, me) ? '' : 's'} </span><b>{same(t.to, me) ? 'you' : dn(t.to)}</b></p>
                <span className={`text-sm font-black tabular-nums ${same(t.from, me) ? 'text-red-600' : same(t.to, me) ? 'text-green-700' : 'text-gray-800'}`}>{INR2(t.amount)}</span>
                {mine && (
                  <button onClick={() => onRecord(same(t.from, me) ? t.to : t.from, { from: t.from, to: t.to, amount: t.amount })}
                    className="px-2.5 py-1 rounded-md bg-brand-400 text-white text-[11px] font-bold active:scale-95">Record</button>
                )}
              </div>
            )
          })}
        </div>
      )}
      <p className="px-3 pt-2 text-[10px] text-gray-400">+ gets money back · − owes</p>
    </div>
  )
}

const monthOf = (iso) => {
  const d = new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso)
  return Number.isNaN(d.getTime()) ? 'Undated' : d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}

/** Person to person: each group's "who pays whom", added up across the
 *  groups and netted within each pair only - a debt is never moved onto
 *  someone else (A owes B, B owes C stays two payments, not A paying C). */
function pairwise(groupTx) {
  const pair = {}                              // "a|b" (a < b) -> what a owes b, net
  for (const tx of groupTx) {
    for (const t of tx) {
      const [a, b] = [t.from_member, t.to_member]
      const k = a < b ? `${a}|${b}` : `${b}|${a}`
      pair[k] = (pair[k] || 0) + (a < b ? t.amount : -t.amount)
    }
  }
  return Object.entries(pair)
    .map(([k, v]) => { const [a, b] = k.split('|'); return v > 0 ? { from: a, to: b, amount: v } : { from: b, to: a, amount: -v } })
    .filter((t) => t.amount >= 1)
    .sort((x, y) => y.amount - x.amount)
}

/**
 * Settle up across every group of a master ("With Anubhav"): what each
 * person owes each other person across all its groups (pairwise), a Record
 * button, and every payment made in these groups as one timeline by month.
 * Recording uses the app's "Record a payment" (payments/auto), which pays
 * down what's owed between the two wherever it sits.
 */
export default function MasterSettleUp({ master, me }) {
  const nav = useNavigate()
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [loans, setLoans] = useState(null)       // /loans/ - loans and recurring bills, for the statement
  const [record, setRecord] = useState(null)      // { friend } - the Record form open
  const [editing, setEditing] = useState(null)    // a payment being corrected
  const load = () => {
    setErr('')
    Promise.all(master.groups.map((g) => Promise.all([getSettlement(g.id), getGroup(g.id).catch(() => null)])
      .then(([r, full]) => ({ g, s: r.data, exps: full?.data?.expenses || [] })).catch(() => null)))
      .then((rows) => setData(rows.filter(Boolean)))
      .catch(() => setErr("Couldn't load the balances."))
  }
  useEffect(() => { setData(null); load() }, [master.key])
  const [friends, setFriends] = useState(null)   // /stats/friends - each person's open groups
  const loadStatement = () => {
    getLoans().then((r) => setLoans(r.data)).catch(() => setLoans({ loans: [], bills: [] }))
    getFriends().then((r) => setFriends(r.data)).catch(() => setFriends([]))
  }
  useEffect(loadStatement, [master.key])

  if (err) return <p className="text-xs text-red-600 px-5 mt-4">{err}</p>
  if (!data) return <LoadingSpinner />

  const lower = (me || '').toLowerCase()
  // A group in a line: how many expenses, what they came to, when, who paid, the biggest ones
  const summary = (exps) => {
    const total = exps.reduce((t, e) => t + e.amount, 0)
    const days = exps.map((e) => (e.date || '').slice(0, 10)).filter(Boolean).sort()
    const fmt = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
    const when = days.length ? (days[0] === days[days.length - 1] ? fmt(days[0]) : `${fmt(days[0])} – ${fmt(days[days.length - 1])}`) : ''
    const paid = {}
    for (const e of exps) paid[e.paid_by] = (paid[e.paid_by] || 0) + e.amount
    const payers = Object.entries(paid).sort((a, b) => b[1] - a[1])
      .map(([n, v]) => `${n.toLowerCase() === lower ? 'You' : dn(n)} ${INR(v)}`).join(', ')
    const top = [...exps].sort((a, b) => b.amount - a.amount).slice(0, 2)
      .map((e) => `${(e.title || e.category || 'Expense').replace(/^\W+/, '').slice(0, 24)} ${INR(e.amount)}`).join(', ')
    return { line1: [`${exps.length} expense${exps.length === 1 ? '' : 's'} · ${INR(total)}`, when].filter(Boolean).join(' · '),
             line2: payers ? `Paid: ${payers}` : '', line3: top ? `Biggest: ${top}` : '' }
  }
  const perGroup = []
  for (const { g, s, exps } of data) {
    if (s.balances.some((b) => !isSettled(b.net))) perGroup.push({ g, tx: s.transactions, sum: summary(exps) })
  }
  // Pairs between the others only - yours with each of them is the
  // statement above (every group, loans and bills together)
  const fullPlan = pairwise(data.map(({ s }) => s.transactions || []))
  const plan = fullPlan.filter((t) => !same(t.from, me) && !same(t.to, me))
  const others = (master.names || []).filter((n) => n.toLowerCase() !== lower)

  // One payment as it was given: a transfer recorded once but spread over
  // many groups (pieces sharing settlement_ref, some netting debts the other
  // way) shows once, at the amount actually paid and in its real direction
  const pieces = data.flatMap(({ g, s }) => (s.payments || []).map((p) => ({ ...p, groupName: g.name, groupId: g.id })))
  const byRef = new Map()
  const single = []
  for (const p of pieces) {
    if (!p.settlement_ref) { single.push(p); continue }
    if (!byRef.has(p.settlement_ref)) byRef.set(p.settlement_ref, [])
    byRef.get(p.settlement_ref).push(p)
  }
  const merged = [...byRef.values()].map((list) => {
    const main = list.find((p) => p.settlement_amount != null)
    const groupsN = new Set(list.map((p) => p.groupId)).size
    const spread = `spread over ${groupsN} group${groupsN === 1 ? '' : 's'}`
    if (main) return { ...main, amount: main.settlement_amount, groupName: groupsN > 1 ? spread : main.groupName }
    // only netting pieces here: the transfer is named in their note
    const m = /Netted in (.+)'s ₹([\d,]+) payment to (.+)$/.exec(list[0].note || '')
    return m
      ? { ...list[0], from_member: m[1], to_member: m[3], amount: Number(m[2].replace(/,/g, '')), note: null, groupName: spread }
      : { ...list[0], amount: list.reduce((t, p) => t + p.amount, 0), groupName: spread }
  })
  const payments = [...single, ...merged]
    .map((p) => ({ ...p, when: p.date || (p.created_at || '').slice(0, 10) }))
    .sort((a, b) => (a.when < b.when ? 1 : a.when > b.when ? -1 : b.id - a.id))
  const totalPaid = payments.reduce((n, p) => n + p.amount, 0)
  const months = []
  for (const p of payments) {
    const m = p.when ? monthOf(p.when) : 'Undated'
    if (!months.length || months[months.length - 1].m !== m) months.push({ m, list: [] })
    months[months.length - 1].list.push(p)
  }
  const reload = () => { setData(null); load(); loadStatement() }

  return (
    <div className="px-5 mt-4 space-y-4">
      {/* per person: groups, loans and recurring bills as one table */}
      {others.length > 1 ? (
        <CombinedStatement me={me} people={[...(master.names || []).filter((n) => same(n, me)), ...others]} data={data} loans={loans} others={others} plan={fullPlan} nav={nav}
          onRecord={(friend, prefill) => setRecord({ friend, prefill })} />
      ) : others.map((p) => <Statement key={p} person={p} me={me} friends={friends} loans={loans} nav={nav}
        others={others} groupIds={new Set(master.groups.map((g) => g.id))}
        onRecord={(prefill) => setRecord({ friend: p, prefill: prefill || undefined })} onChanged={reload} />)}

      {/* on a page with several people: what they owe each other */}
      {others.length === 1 && plan.length > 0 && (
        <div className="card">
          <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Between the others · {master.groups.length} groups</p>
          <div className="mt-2 space-y-2">
            {plan.map((t) => (
              <div key={`${t.from}>${t.to}`} className="flex items-center gap-2">
                <p className="flex-1 min-w-0 text-sm"><b>{dn(t.from)}</b><span className="text-gray-400"> pays </span><b>{dn(t.to)}</b></p>
                <span className="text-base font-black tabular-nums text-gray-800">{INR(t.amount)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* every payment, newest first, by month */}
      <div>
        <div className="flex items-baseline justify-between">
          <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Payment history</p>
          {payments.length > 0 && <p className="text-[11px] text-gray-400">{payments.length} payment{payments.length > 1 ? 's' : ''} · {INR(totalPaid)}</p>}
        </div>
        {payments.length === 0 && <p className="text-sm text-gray-400 text-center py-8">No payments recorded in these groups yet.</p>}
        {months.map(({ m, list }) => (
          <div key={m} className="mt-3">
            <p className="text-[11px] font-bold text-gray-500 mb-1">{m}</p>
            <div className="border-l-2 border-green-200 ml-1.5 pl-3 space-y-2">
              {list.map((p) => (
                <button key={p.id} onClick={() => setEditing(p)} title="Edit this payment"
                  className="relative w-full text-left card py-2 hover:bg-amber-50/50">
                  <span className="absolute -left-[19px] top-3 w-2.5 h-2.5 rounded-full bg-green-500 ring-2 ring-white" />
                  <span className="flex items-baseline gap-2">
                    <span className="flex-1 min-w-0 text-[13px]">
                      <b>{p.from_member.toLowerCase() === lower ? 'You' : dn(p.from_member)}</b>
                      <span className="text-gray-400"> paid </span>
                      <b>{p.to_member.toLowerCase() === lower ? 'you' : dn(p.to_member)}</b>
                    </span>
                    <span className="text-sm font-black tabular-nums text-green-700">{INR(p.amount)}</span>
                  </span>
                  <span className="block text-[10px] text-gray-400 mt-0.5 truncate">
                    {day(p.when)} · {p.groupName}{p.note ? ` · ${p.note}` : ''}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {record && (
        <RecordPaymentModal prefillFriend={record.friend || undefined} prefill={record.prefill} onClose={() => setRecord(null)} onSaved={reload} />
      )}
      {editing && (
        <RecordPaymentModal payment={editing} onClose={() => setEditing(null)} onSaved={reload} />
      )}
    </div>
  )
}
