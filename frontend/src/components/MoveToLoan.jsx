import { useState } from 'react'
import { createPortal } from 'react-dom'
import { loanFromExpense } from '../api'
import DatePicker from './DatePicker'
import { dn } from '../utils/displayName'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }

/**
 * Move someone's share of a group expense into a loan with a due date
 * (POST /loans/from-expense): the loan is from whoever paid to them, and
 * the group records the share as paid ("moved to a loan"), so it's owed in
 * one place only. Deleting the loan makes it owed in the group again.
 *   people: [{ name, share }] - whose share can move (between you and them)
 */
export default function MoveToLoan({ expense, payer, people, me, onClose, onDone }) {
  // Several shares: all of them by default ('*'), each its own loan - then the
  // expense leaves the group
  const [who, setWho] = useState(people.length > 1 ? '*' : people[0]?.name || '')
  const all = who === '*'
  const share = all ? people.reduce((t, p) => t + p.share, 0) : people.find((p) => p.name === who)?.share || 0
  const [amount, setAmount] = useState('')
  const [due, setDue] = useState(inDays(30))
  const [interest, setInterest] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const iPaid = (payer || '').toLowerCase() === (me || '').toLowerCase()

  const save = async () => {
    if (!who) return setErr('Pick whose share it is.')
    if (!due) return setErr('Give a due date.')
    setBusy(true); setErr('')
    try {
      let last = null
      for (const p of all ? people : [{ name: who }]) {
        last = (await loanFromExpense({ expense_id: expense.id, member: p.name, due_date: due, interest,
                                        amount: !all && amount ? Number(amount) : null, note: note.trim() || null })).data
      }
      onDone(last)
    } catch (e) {
      setErr(e.response?.data?.detail || 'Could not move it.')
      setBusy(false)
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end md:items-center justify-center" onClick={onClose}>
      <div className="bg-white w-full md:max-w-md max-h-[90vh] overflow-y-auto p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
        <div>
          <p className="text-base font-black text-gray-900">Move to a loan</p>
          <p className="text-xs text-gray-500 mt-0.5">{expense.title || expense.category || 'Expense'} · {INR(expense.amount)}</p>
        </div>
        {people.length > 1 && (
          <div>
            <label className="label">Whose share</label>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setWho('*')}
                className={`px-3 py-1.5 text-xs font-bold border rounded-md ${all ? 'bg-brand-400 text-white border-brand-400' : 'bg-amber-50 text-gray-600 border-amber-200'}`}>
                Everyone · {INR(people.reduce((t, p) => t + p.share, 0))}
              </button>
              {people.map((p) => (
                <button key={p.name} type="button" onClick={() => setWho(p.name)}
                  className={`px-3 py-1.5 text-xs font-bold border rounded-md ${who === p.name ? 'bg-brand-400 text-white border-brand-400' : 'bg-amber-50 text-gray-600 border-amber-200'}`}>
                  {dn(p.name)} · {INR(p.share)}
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="text-xs text-gray-700 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
          {iPaid ? <><b>{all ? 'Each of them' : dn(who)}</b> will owe you {all ? 'their share' : 'this'}</> : <>You will owe <b>{dn(payer)}</b> this</>} as a loan with this due date.
          {' '}Once every share of it is a loan, the expense is removed from this group - and the group is deleted too if nothing else is left in it.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Amount (₹)</label>
            <input className="input disabled:bg-gray-50" type="number" inputMode="decimal" min="1" step="0.01" placeholder={String(share)} value={all ? '' : amount}
              disabled={all} onChange={(e) => setAmount(e.target.value)} />
            <p className="text-[10px] text-gray-400 mt-1">Blank: all still owed for it</p>
          </div>
          <div>
            <label className="label">Due date *</label>
            <DatePicker value={due} onChange={setDue} />
          </div>
        </div>
        <label className="flex items-start gap-2 text-xs text-gray-600">
          <input type="checkbox" checked={interest} className="mt-0.5" onChange={(e) => setInterest(e.target.checked)} />
          <span>Charge interest if it is late: 3.6% a month, compounding, after the due date</span>
        </label>
        <div>
          <label className="label">Description (optional)</label>
          <input className="input" placeholder={`${expense.title || 'Expense'} · from this group`} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {err && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{err}</p>}
        <div className="flex gap-2">
          <button onClick={save} disabled={busy} className="flex-1 btn-primary py-2.5 text-xs disabled:opacity-50">{busy ? 'Moving…' : 'Move to loan'}</button>
          <button onClick={onClose} className="px-4 py-2.5 text-xs font-bold bg-white border border-gray-300 text-gray-600 rounded-md">Cancel</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
