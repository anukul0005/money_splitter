import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { getGroup, getSettlement, getGroupStats, deleteExpense, deleteGroup, getMonthlySkipped, getStatementCheck, getLoans, groupSetOffOffers, groupSetOff, expenseToGroup } from '../api'
import LoadingSpinner from '../components/LoadingSpinner'
import ExpenseEditModal from '../components/ExpenseEditModal'
import ReceiptInfo from '../components/ReceiptInfo'
import RecordPaymentModal from '../components/RecordPaymentModal'
import StatsPanel from '../components/StatsPanel'
import { useUser } from '../UserContext'
import { dn } from '../utils/displayName'
import { PassOnSheet, passable } from '../components/PassOn'
import GroupTreats from '../components/GroupTreats'
import MoveToLoan from '../components/MoveToLoan'
import StatementCheck from '../components/StatementCheck'
import { ask } from '../components/ConfirmDialog'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

export default function GroupDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const currentUser = useUser()

  const [group, setGroup]               = useState(null)
  const [settlement, setSettlement]     = useState(null)
  const [stats, setStats]               = useState(null)
  const [loading, setLoading]           = useState(true)
  const [tab, setTab]                   = useState('expenses')
  const [editingExpense, setEditingExp] = useState(null)   // expense being edited
  const [editingPayment, setEditingPayment] = useState(null)
  const [skipped, setSkipped]           = useState(null)   // monthly groups: investments / to people
  // Monthly groups: an expense passed on to people (as loans) - expense id -> [{ loan_id, to, amount }]
  const [passedOn, setPassedOn]         = useState({})
  const [passing, setPassing]           = useState(null)   // the expense being passed on
  const [movedTo, setMovedTo]           = useState(null)   // { group, group_id, created } after a spend moved to its date's group
  // Shared groups: a share moved into a loan - expense id -> [{ loan_id, who, amount, due }]
  const [moved, setMoved]               = useState({})
  const [moving, setMoving]             = useState(null)   // { e, people } - the Move to loan sheet
  const loadPassedOn = () => getLoans().then((r) => {
    const me = (currentUser?.name || '').toLowerCase()
    const by = {}
    for (const l of r.data.loans || []) {
      if ((l.lender || '').toLowerCase() !== me) continue
      for (const ref of [l.card_ref, ...(l.also_refs || [])]) {
        const m = /^exp:(\d+)$/.exec(ref || '')
        if (m) (by[m[1]] = by[m[1]] || []).push({ loan_id: l.id, to: l.borrower, amount: l.principal })
      }
    }
    setPassedOn(by)
    const mv = {}
    for (const l of r.data.loans || []) {
      const m = /^mv:(\d+):/.exec(l.card_ref || '')
      if (m) (mv[m[1]] = mv[m[1]] || []).push({ loan_id: l.id, who: l.borrower, amount: l.principal, due: l.due_date, paid: l.paid })
    }
    setMoved(mv)
  }).catch(() => {})

  // Fetched the first time either tab is opened, not on every visit.
  useEffect(() => {
    if ((tab === 'investments' || tab === 'people') && skipped === null) {
      getMonthlySkipped(id)
        .then((r) => setSkipped(r.data))
        .catch(() => setSkipped({ investments: [], people: [], error: true }))
    }
  }, [tab, id, skipped])
  useEffect(() => { setSkipped(null); setTab('expenses') }, [id])

  // Loans with someone here running the other way: settle this group's
  // debt against them (backend loans.py group set-off)
  const [offers, setOffers] = useState([])
  const [offerOpen, setOfferOpen] = useState('')
  const [offerBusy, setOfferBusy] = useState(false)
  const [offerErr, setOfferErr] = useState('')
  const fetchData = () =>
    Promise.all([getGroup(id), getSettlement(id), getGroupStats(id)])
      .then(([g, s, st]) => {
        setGroup(g.data)
        setSettlement(s.data)
        setStats(st.data)
        groupSetOffOffers(id).then((r) => setOffers(r.data || [])).catch(() => setOffers([]))
      })
  const doSetOff = async (o) => {
    setOfferBusy(true); setOfferErr('')
    try { await groupSetOff(id, o.person); setOfferOpen(''); await fetchData() }
    catch (e) { setOfferErr(e.response?.data?.detail || "Couldn't set that off - try again.") }
    finally { setOfferBusy(false) }
  }

  // Silent refresh — no spinner, preserves scroll position
  const reload = () => fetchData()

  useEffect(() => {
    setLoading(true)
    fetchData().finally(() => setLoading(false))
  }, [id])
  // A monthly group's expenses passed on to people, and whether its
  // statement Check has anything open - the Check tab is there only then
  const [checkCount, setCheckCount] = useState(0)
  useEffect(() => {
    setCheckCount(0)
    if (group && group.members.length > 1) loadPassedOn()
    if (group && group.members.length === 1 && /^MONTHLY EXPENSES [A-Z]{3} \d{4}$/.test(group.name.toUpperCase())) {
      loadPassedOn()
      getStatementCheck(group.id).then((r) => setCheckCount(r.data.problems || 0)).catch(() => {})
    }
  }, [group?.id])
  // Everything sorted: a moment to read "All sorted", then the tab goes
  useEffect(() => {
    if (tab !== 'check' || checkCount) return
    const t = setTimeout(() => setTab('expenses'), 1500)
    return () => clearTimeout(t)
  }, [tab, checkCount])

  const handleDeleteExpense = async (expId) => {
    if (!(await ask('Delete this expense?'))) return
    await deleteExpense(expId)
    reload()
  }

  const handleDeleteGroup = async () => {
    if (!(await ask(`Delete group "${group.name}" and all its expenses? This cannot be undone.`))) return
    try {
      await deleteGroup(id)
    } catch (err) {
      // It holds a discussion: say so, and delete only if asked again knowing that
      if (err?.response?.status !== 409) { alert(err?.response?.data?.detail || "Couldn't delete the group"); return }
      if (!(await ask(`${err.response.data.detail}\n\nDelete the group and the discussion anyway?`))) return
      await deleteGroup(id, true)
    }
    nav('/')
  }

  if (loading) return <LoadingSpinner />
  if (!group)  return <p className="p-5 text-gray-500">Group not found.</p>

  // A one-person group has nothing to settle and no per-person split to edit
  const isSolo = group.members.length === 1
  // What each member is called, told apart within this group (utils/displayName)
  const memberNames = group.members.map((m) => m.name)
  const d = (n) => dn(n, memberNames)
  const isMonthly = isSolo && /^MONTHLY EXPENSES [A-Z]{3} \d{4}$/.test(group.name.toUpperCase())


  return (
    <div className="pb-24 md:pb-8">
      {/* Header */}
      <div className="bg-cream border-b border-amber-100/60 px-5 pt-10 md:pt-6 pb-3 sticky top-0 z-10">
        <div className="flex items-start gap-3">
          <button onClick={() => nav(-1)} className="btn-ghost mt-1">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold leading-tight">{group.name}</h1>
            <p className="text-xs text-gray-400 mt-0.5 leading-relaxed">{memberNames.map(d).join(' · ')}</p>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              className="text-gray-400 hover:text-gray-600 transition-colors p-1"
              onClick={() => nav(`/groups/${id}/edit`)}
              title="Edit group"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
            </button>
            <button
              className="text-gray-400 hover:text-red-500 transition-colors p-1"
              onClick={handleDeleteGroup}
              title="Delete group"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
            {/* A handwritten page of several expenses at once (LedgerImport) */}
            {!isMonthly && (
              <button
                className="text-gray-500 hover:text-gray-800 border border-amber-200 bg-cream text-xs font-bold px-2.5 py-1.5 ml-1 rounded-md"
                onClick={() => nav(`/groups/${id}/ledger`)}
                title="Read a notebook page"
                aria-label="Read a notebook page"
              >
                📒
              </button>
            )}
            <button
              className="bg-brand-400 text-white text-xs font-bold px-3 py-1.5 shadow-sm ml-1"
              onClick={() => nav(`/add?group=${id}`)}
            >
              + Add
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 mt-3 overflow-x-auto">
          {/* Stats here is this one group only - a master group's own Stats
              toggle covers every group that shares its exact member set,
              which a solo group like a personal Monthly Expenses tracker
              has no equivalent of to find this in otherwise. */}
          {([['expenses','Expenses'],...(isSolo ? [] : [['settle','Settle Up']]),['stats','Stats'],
             ...(isMonthly ? [['investments','Investments'],['people','To people']] : []),
             ...(isMonthly && (checkCount > 0 || tab === 'check') ? [['check', checkCount ? `Check (${checkCount})` : 'Check']] : [])]).map(([v, label]) => (
            <button
              key={v}
              onClick={() => setTab(v)}
              className={`flex-1 px-2 py-2 text-xs font-bold whitespace-nowrap transition-colors border ${
                tab === v
                  ? 'bg-brand-400 text-white border-brand-400'
                  : 'text-gray-500 border-transparent hover:bg-amber-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary strip */}
      <div className="px-5 py-3 flex gap-2">
        <div className="card flex-1 text-center py-3">
          <p className="text-xs text-gray-400">Total</p>
          <p className="text-base font-black text-brand-600">{INR(stats?.total || 0)}</p>
        </div>
        <div className="card flex-1 text-center py-3">
          <p className="text-xs text-gray-400">Expenses</p>
          <p className="text-base font-black">{group.expenses.length}</p>
        </div>
        <div className="card flex-1 text-center py-3">
          <p className="text-xs text-gray-400">People</p>
          <p className="text-base font-black">{group.members.length}</p>
        </div>
      </div>

      {/* Check - how the month's statement payments were matched */}
      {tab === 'check' && (
        <div className="px-5">
          <StatementCheck groupId={Number(id)} onChanged={fetchData} onCount={setCheckCount} />
        </div>
      )}

      {/* Investments / To people - payments from imported statements that
          aren't spending, so they're not in the group, but are this month's */}
      {(tab === 'investments' || tab === 'people') && (
        <div className="px-5">
          {skipped === null ? <LoadingSpinner /> : (() => {
            const rows = tab === 'investments' ? skipped.investments : skipped.people
            if (skipped.error) return <p className="text-sm text-red-500 py-8 text-center">Couldn't load these.</p>
            if (rows.length === 0) return (
              <p className="text-sm text-gray-400 py-12 text-center">
                {tab === 'investments' ? 'No investments' : 'No payments to people'} this month.
                <br /><span className="text-xs">They appear here after you import a statement.</span>
              </p>
            )
            return (
              <>
                <div className="card py-3 px-4 mb-2 flex justify-between items-center">
                  <p className="text-xs text-gray-500">{rows.length} payment{rows.length === 1 ? '' : 's'}</p>
                  <p className="text-base font-black text-brand-600">{INR(rows.reduce((s, r) => s + r.amount, 0))}</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {rows.map((r) => (
                    <div key={r.id} className="card px-4 py-3 flex justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{r.merchant}</p>
                        <p className="text-xs text-gray-400">
                          {r.date}{r.time ? ` · ${r.time}` : ''}{r.source ? ` · ${r.source}` : ''}
                        </p>
                        {tab === 'people' && r.reason && <p className="text-[11px] text-gray-400 truncate">{r.reason}</p>}
                      </div>
                      <p className="text-sm font-bold whitespace-nowrap">{INR(r.amount)}</p>
                    </div>
                  ))}
                </div>
              </>
            )
          })()}
        </div>
      )}

      {/* Expenses tab */}
      {tab === 'expenses' && (
        <div className="px-5 grid grid-cols-1 md:grid-cols-2 gap-2">
          <GroupTreats groupId={id} members={group.members} />
          {group.expenses.length === 0 && (
            <div className="col-span-2 text-center py-12 text-gray-400">
              <svg className="w-10 h-10 mx-auto mb-2 text-gray-300" fill="none" stroke="currentColor" strokeWidth={1.5} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />
              </svg>
              <p className="text-sm mb-4">No expenses yet</p>
              <button
                onClick={() => nav(`/add?group=${id}`)}
                className="btn-primary px-6 py-3 text-sm"
              >
                + Add First Expense
              </button>
            </div>
          )}
          {(() => {
            const n = group.expenses.filter((e) => !e.title?.trim()).length
            return n > 0 && (
              <p className="md:col-span-2 text-xs font-bold text-amber-800 bg-amber-100 border border-amber-300 rounded-md px-3 py-2">
                {n === 1 ? '1 expense needs' : `${n} expenses need`} a description - tap "Add description" on {n === 1 ? 'it' : 'each'} below.
              </p>
            )
          })()}
          {[...group.expenses]
            .sort((a, b) => {
              // Ones still waiting for a description stay on top until they get one
              const wa = !a.title?.trim(), wb = !b.title?.trim()
              if (wa !== wb) return wa ? -1 : 1
              if (!a.date && !b.date) return 0
              if (!a.date) return 1
              if (!b.date) return -1
              return b.date.localeCompare(a.date)
            })
            .map((e) => {
            const memberCount   = group.members.length
            const isPartialSplit = !e.split_json && e.divider < memberCount && e.divider > 0

            // Parse split_json
            let splitEntries = null
            let splitLabel   = null
            if (e.split_json) {
              try {
                const obj = JSON.parse(e.split_json)
                splitEntries = Object.entries(obj)
                if (splitEntries.length === 2) {
                  const [, a0] = splitEntries[0]
                  const [, a1] = splitEntries[1]
                  const r0 = Math.round((a0 / e.amount) * 100)
                  const r1 = Math.round((a1 / e.amount) * 100)
                  const lo = Math.min(r0, r1), hi = Math.max(r0, r1)
                  splitLabel = (lo === 35 && hi === 65) ? "Gentleman's 65/35" : `Custom ${r0}/${r1}`
                } else {
                  splitLabel = 'Custom split'
                }
              } catch { /* ignore */ }
            }

            // Settlement helpers
            const actualParticipants = e.participants
              ? e.participants.split(',').map((s) => s.trim()).filter(Boolean)
              : group.members.map((m) => m.name)
            const debtors = actualParticipants.filter(
              (n) => n.toLowerCase() !== e.paid_by?.toLowerCase()
            )
            const getOwed = (name) => {
              if (e.split_json) {
                try { const obj = JSON.parse(e.split_json); return obj[name] ?? 0 }
                catch { return 0 }
              }
              return e.individual_amount || (e.amount / (e.divider || 1))
            }

            return (
              <div key={e.id} className={`card ${!e.title?.trim() ? 'ring-2 ring-amber-400 bg-amber-50' : ''}`}>
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 bg-amber-50 border border-amber-100 flex items-center justify-center flex-shrink-0 mt-0.5">
                    <svg className="w-4 h-4 text-amber-500" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />
                    </svg>
                  </div>

                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-gray-900 leading-tight" style={{ wordBreak: 'break-word' }}>
                      {e.title || e.category || 'Expense'}
                    </p>
                    {!e.title?.trim() && (
                      <button onClick={() => setEditingExp(e)}
                        className="mt-1 text-[11px] font-black text-amber-800 bg-amber-200 border border-amber-400 rounded px-2 py-0.5 animate-pulse">
                        ✎ Add description
                      </button>
                    )}
                    <p className="text-xs text-gray-400 mt-0.5">
                      {d(e.paid_by)} · {e.date || '—'}{e.txn_time ? ` · ${e.txn_time}` : ''}
                      {e.payment_mode && (
                        <span className="ml-1.5 inline-block bg-amber-50 border border-amber-200 rounded-md px-1.5 py-px text-[10px] font-bold text-amber-700 tracking-wide">
                          {e.payment_mode.replace('_', ' ').toUpperCase()}
                        </span>
                      )}
                    </p>

                    <ReceiptInfo json={e.receipt_json} className="mt-1.5" />

                    {/* Custom / gentleman's split — per-member breakdown */}
                    {splitEntries && (
                      <div className="mt-1.5 border border-amber-300 rounded-md bg-amber-50/60 px-2 py-1.5 space-y-1">
                        <p className="text-[10px] font-black text-amber-700 tracking-widest mb-0.5">
                          {splitLabel}
                        </p>
                        {splitEntries.map(([name, amt]) => {
                          const pct = Math.round((amt / e.amount) * 100)
                          return (
                            <div key={name} className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-gray-700">{d(name)}</span>
                              <span className="text-xs text-gray-400">{pct}%</span>
                              <span className="text-xs font-black text-gray-900">{INR(amt)}</span>
                            </div>
                          )
                        })}
                      </div>
                    )}

                    {/* Guests: people there who aren't in the group */}
                    {(() => {
                      let gs = []
                      try { gs = JSON.parse(e.guests || '[]') || [] } catch { /* ignore */ }
                      if (!gs.length) return null
                      return (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="text-[10px] font-bold text-gray-400">With</span>
                          {gs.map((g) => g.charge ? (
                            <button key={g.name} onClick={() => g.loan_id && nav(`/loans?tab=loans&loan=${g.loan_id}`)}
                              className="text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 px-1.5 py-px"
                              title={`${g.name} owes ${e.paid_by} this - on the Loans page`}>
                              {g.name} · {INR(g.amount)} charged
                            </button>
                          ) : (
                            <span key={g.name} className="text-[10px] font-bold text-gray-600 bg-gray-50 border border-gray-200 px-1.5 py-px">
                              {g.name}
                            </span>
                          ))}
                        </div>
                      )
                    })()}

                    {/* Monthly: pass a spend on to people (each share a loan to them) */}
                    {isMonthly && (() => {
                      const sent = passedOn[String(e.id)] || []
                      const sentTotal = sent.reduce((t, x) => t + x.amount, 0)
                      const x = { description: e.title || e.category || 'Expense', amount: e.amount, date: (e.date || '').slice(0, 10), type: 'debit' }
                      return (
                        <div className="mt-1">
                          {sent.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {sent.map((t) => (
                                <button key={t.loan_id} onClick={() => nav(`/loans?tab=loans&loan=${t.loan_id}`)}
                                  className="text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 rounded px-1.5 py-px">
                                  → {t.to} {INR(t.amount)}
                                </button>
                              ))}
                            </div>
                          )}
                          {sentTotal < passable(x) - 0.5 && (
                            <button onClick={() => setPassing({ x, id: e.id, already: sentTotal })}
                              className="text-[11px] font-bold text-brand-500 mt-0.5">{sent.length ? '+ pass on more' : 'Split / pass on'}</button>
                          )}
                        </div>
                      )
                    })()}

                    {/* Shared group: a share moved into a loan with a due date */}
                    {!isMonthly && (() => {
                      const meL = (currentUser?.name || '').toLowerCase()
                      const iPaid = (e.paid_by || '').toLowerCase() === meL
                      const shareOf = (iPaid ? debtors : debtors.filter((n) => n.toLowerCase() === meL))
                        .map((n) => ({ name: n, share: Math.round(getOwed(n) * 100) / 100 }))
                      const done = moved[String(e.id)] || []
                      // what's left of each share once moved into loans
                      const people = shareOf
                        .map((p) => ({ ...p, share: Math.round((p.share - done.filter((t) => t.who.toLowerCase() === p.name.toLowerCase()).reduce((x, t) => x + t.amount, 0)) * 100) / 100 }))
                        .filter((p) => p.share >= 0.5)
                      if (!people.length && !done.length) return null
                      return (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {done.map((t) => (
                            <button key={t.loan_id} onClick={() => nav(`/loans?tab=loans&loan=${t.loan_id}`)}
                              className="text-[10px] font-bold text-green-700 bg-green-50 border border-green-200 rounded px-1.5 py-px">
                              → loan · {d(t.who)} {INR(t.amount)} · {t.paid ? 'paid' : `due ${t.due}`}
                            </button>
                          ))}
                          {people.length > 0 && (
                            <button onClick={() => setMoving({ e, people })} className="text-[11px] font-bold text-brand-500">
                              Move to loan
                            </button>
                          )}
                        </div>
                      )
                    })()}

                    {/* Partial equal split badge */}
                    {isPartialSplit && (
                      <span className="inline-block mt-1 text-[10px] font-bold text-orange-600 bg-orange-50 border border-orange-200 px-1.5 py-0.5 tracking-wide">
                        {e.divider}/{memberCount} split
                      </span>
                    )}
                  </div>

                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-black text-gray-900">{INR(e.amount)}</p>
                    {!e.split_json && !isSolo && (
                      <p className="text-xs text-brand-600">{INR(e.individual_amount)}/ea</p>
                    )}
                  </div>

                  {/* Action buttons — row layout with generous tap targets for mobile */}
                  <div className="flex items-center ml-1 flex-shrink-0">
                    <button
                      onClick={() => setEditingExp(e)}
                      className="p-2 text-gray-300 hover:text-brand-500 transition-colors"
                      title="Edit expense"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </button>
                    <button
                      onClick={() => handleDeleteExpense(e.id)}
                      className="p-2 text-gray-300 hover:text-red-400 transition-colors"
                      title="Delete expense"
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                </div>

                {/* Who owes what for this expense. Clearing a debt happens in
                    the Settle Up tab by recording a payment, not per expense. */}
                {debtors.length > 0 && (
                  <div className="mt-2.5 border-t border-amber-100 pt-2.5 space-y-1.5">
                    {debtors.map((name) => (
                      <div key={name} className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-gray-600 flex-1 min-w-0 truncate">{d(name)}</span>
                        <span className="text-[10px] font-bold text-gray-500 bg-amber-50 border border-amber-200 rounded-md px-1.5 py-0.5 flex-shrink-0">
                          share {INR(getOwed(name))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}


      {/* Settle Up tab */}
      {tab === 'settle' && settlement && (
        <div className="px-5 mt-2 md:grid md:grid-cols-2 md:gap-4 space-y-3 md:space-y-0">
          {/* Balances */}
          <div className="card">
            <h3 className="text-xs font-bold text-gray-500 mb-3">Individual balances</h3>
            <div className="space-y-3">
              {settlement.balances.map((b) => (
                <div key={b.member} className="flex items-center gap-3">
                  <div className="w-8 h-8 bg-gray-100 flex items-center justify-center font-black text-gray-600 text-sm flex-shrink-0">
                    {d(b.member)[0].toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold truncate">{d(b.member)}</p>
                    <p className="text-xs text-gray-400">Paid {INR(b.paid)} · Share {INR(b.share)}</p>
                  </div>
                  <div className={`text-sm font-black flex-shrink-0 ${b.net >= 0 ? 'text-brand-600' : 'text-red-500'}`}>
                    {b.net >= 0 ? `+${INR(b.net)}` : `-${INR(Math.abs(b.net))}`}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Transactions */}
          <div className="card">
            <h3 className="text-xs font-bold text-gray-500 mb-3">Who pays whom?</h3>
            {settlement.transactions.length === 0 && (!settlement.past_payments || settlement.past_payments.length === 0) ? (
              <p className="text-sm text-brand-600 font-black text-center py-4">All settled</p>
            ) : (
              <div className="space-y-2">
                {/* Past (settled) payments */}
                {settlement.past_payments && settlement.past_payments.map((p, i) => (
                  <div key={`past-${i}`} className="flex items-center gap-2 bg-green-50 border border-green-200 rounded-md px-3 py-2.5">
                    <svg className="w-4 h-4 text-green-500 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    <span className="font-bold text-sm text-green-700 flex-shrink-0">{d(p.from_member)}</span>
                    <span className="text-xs text-green-600 flex-shrink-0">paid</span>
                    <span className="font-bold text-sm text-green-700 flex-1 min-w-0 truncate">{d(p.to_member)}</span>
                    <div className="text-right flex-shrink-0">
                      <span className="font-black text-green-700 text-sm">{INR(p.settled_amount)}</span>
                      {p.total_owed > p.settled_amount + 0.5 && (
                        <p className="text-xs text-gray-400">of {INR(p.total_owed)}</p>
                      )}
                    </div>
                  </div>
                ))}
                {/* Still outstanding — tap one to pre-fill the payment form */}
                {settlement.transactions.map((t, i) => (
                  <div
                    key={`pending-${i}`}
                    className="w-full text-left flex items-center gap-2 bg-red-50 border border-red-100 rounded-md px-3 py-2.5"
                  >
                    <span className="font-bold text-sm text-red-700 flex-shrink-0">{d(t.from_member)}</span>
                    <svg className="w-4 h-4 text-red-400 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M17 8l4 4m0 0l-4 4m4-4H3" />
                    </svg>
                    <span className="font-bold text-sm text-red-700 flex-1 min-w-0 truncate">{d(t.to_member)}</span>
                    <span className="font-black text-brand-700 text-sm flex-shrink-0">{INR(t.amount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {offers.length > 0 && (
            <div className="card md:col-span-2 border border-amber-200">
              <h4 className="text-xs font-bold text-gray-500 mb-2">Settle up against loans</h4>
              <div className="space-y-2">
                {offers.map((o) => {
                  const theyOwe = o.payer.toLowerCase() !== (currentUser?.name || '').toLowerCase()
                  return (
                    <div key={o.person} className="border border-amber-200 bg-amber-50/60 rounded-md p-3 text-xs space-y-2">
                      <p className="text-gray-800">
                        {theyOwe ? <><b>{d(o.person)}</b> owes you {INR(o.group_owed)} here, and you owe them on a loan.</>
                          : <>You owe <b>{d(o.person)}</b> {INR(o.group_owed)} here, and they owe you on a loan.</>}
                      </p>
                      {offerOpen === o.person ? (
                        <>
                          <p className="text-gray-600">
                            Setting off {INR(o.amount)} squares that much here and takes it off the loan{o.loans.length > 1 ? 's' : ''}
                            {' '}({o.loans.map((x) => `${INR(x.principal)}${x.start_date ? ` from ${x.start_date}` : ''}: ${INR(x.amount)}`).join('; ')}) - no money changes hands.
                            {o.amount < o.group_owed - 0.01 && ` ${INR(o.group_owed - o.amount)} stays owed here.`}
                          </p>
                          <div className="flex gap-3 items-center">
                            <button onClick={() => doSetOff(o)} disabled={offerBusy}
                              className="px-3 py-1.5 font-bold bg-amber-600 text-white rounded-md disabled:opacity-50">{offerBusy ? 'Setting off…' : `Set off ${INR(o.amount)}`}</button>
                            <button onClick={() => setOfferOpen('')} className="font-bold text-gray-500">Cancel</button>
                          </div>
                          {offerErr && <p className="text-red-600">{offerErr}</p>}
                          <p className="text-[10px] text-gray-500">To undo it, tap the set-off in Recorded payments and delete it.</p>
                        </>
                      ) : (
                        <button onClick={() => { setOfferOpen(o.person); setOfferErr('') }}
                          className="px-3 py-1.5 font-bold border border-amber-300 bg-white text-gray-700 rounded-md">
                          Settle up against loan · {INR(o.amount)}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Recorded payments. Recording happens from the Friends page, which
              covers every group in one place; tap a row here to correct one. */}
          {settlement.payments?.length > 0 && (
            <div className="card md:col-span-2">
              <h4 className="text-xs font-bold text-gray-500 mb-2">Recorded payments</h4>
              <div className="space-y-2">
                {settlement.payments.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setEditingPayment(p)}
                    title="Edit this payment"
                    className="w-full text-left flex items-center gap-2 bg-green-50 border border-green-200 rounded-md px-3 py-2 hover:bg-green-100 active:scale-[0.99] transition-all"
                  >
                    <svg className="w-4 h-4 text-green-500 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                    <span className="text-sm text-green-800 flex-1 min-w-0 truncate">
                      <span className="font-bold">{d(p.from_member)}</span>
                      <span className="text-green-600"> paid </span>
                      <span className="font-bold">{d(p.to_member)}</span>
                      {p.note && <span className="text-xs text-green-600"> · {p.note}</span>}
                    </span>
                    <span className="text-xs text-gray-400 flex-shrink-0 hidden sm:inline">{p.date || ''}</span>
                    <span className="font-black text-green-700 text-sm flex-shrink-0">{INR(p.amount)}</span>
                    <svg className="w-3.5 h-3.5 text-green-400 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                    </svg>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Stats tab */}
      {tab === 'stats' && (
        <StatsPanel
          stats={stats}
          expenses={group.expenses.map((e) => ({ id: e.id, date: e.date, amount: e.amount, category: e.category, title: e.title, paid_by: e.paid_by }))}
          isSolo={isSolo}
        />
      )}

      {/* Payment Edit Modal */}
      {editingPayment && (
        <RecordPaymentModal
          payment={editingPayment}
          onClose={() => setEditingPayment(null)}
          onSaved={() => { setEditingPayment(null); reload() }}
        />
      )}

      {moving && (
        <MoveToLoan expense={moving.e} payer={moving.e.paid_by} people={moving.people} me={currentUser?.name}
          onClose={() => setMoving(null)} onDone={(res) => {
            setMoving(null)
            // the expense was all loans now - and the group, empty, is gone
            if (res?.group_deleted) return nav('/', { replace: true })
            reload(); loadPassedOn()
          }} />
      )}
      {passing && (
        <PassOnSheet x={passing.x} refKey={`exp:${passing.id}`} already={passing.already} source={group.name}
          // a monthly spend shared with someone can move, whole, into the group for its date
          onGroup={isMonthly && /^\d{4}-\d{2}-\d{2}$/.test(passing.x.date || '')
            ? (data) => expenseToGroup(passing.id, data).then((r) => setMovedTo(r.data)) : null}
          onClose={() => setPassing(null)} onDone={() => { setPassing(null); loadPassedOn(); reload() }} />
      )}
      {movedTo && (
        <div className="fixed left-4 right-4 bottom-24 md:bottom-6 md:left-auto md:w-96 z-40 card flex items-center gap-3 py-2.5">
          <p className="flex-1 text-xs text-gray-700">
            Moved to <b>{movedTo.group}</b>{movedTo.created ? ' - a new group' : ''}.
          </p>
          <button onClick={() => nav(`/groups/${movedTo.group_id}`)} className="text-xs font-bold text-brand-600">Open</button>
          <button onClick={() => setMovedTo(null)} className="text-xs font-bold text-gray-400" aria-label="Close">✕</button>
        </div>
      )}

      {/* Expense Edit Modal */}
      {editingExpense && (
        <ExpenseEditModal
          expense={editingExpense}
          group={group}
          onSave={() => { setEditingExp(null); reload() }}
          onClose={() => setEditingExp(null)}
        />
      )}
    </div>
  )
}
