import { useState, useEffect } from 'react'
import SuggestInput from './SuggestInput'
import { updateExpense, expenseToMonthly } from '../api'
import { ask } from './ConfirmDialog'
import { useUser } from '../UserContext'
import ReceiptInfo from './ReceiptInfo'
import Dropdown from './Dropdown'
import DatePicker from './DatePicker'
import { dn } from '../utils/displayName'
import GuestsEditor, { chargedTotal, guestsJson, parseGuests } from './GuestsEditor'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const r2  = (n) => Math.round(n * 100) / 100
const SOURCE_LABEL = {
  llm: 'Categorised by AI from the description and notes',
  rules: 'Categorised from the description (AI was unavailable)',
  import: 'From your bank statement',
  user: 'Set by hand',
}

const PAYMENT_MODES = [
  { value: 'cash',        label: 'Cash' },
  { value: 'upi',         label: 'UPI' },
  { value: 'credit_card', label: 'Credit Card' },
  { value: 'debit_card',  label: 'Debit Card' },
]

/**
 * Modal for editing an existing expense.
 * Amount is editable. Custom split uses % inputs; amounts are derived.
 */
export default function ExpenseEditModal({ expense, group, onSave, onClose }) {
  const currentUser = useUser()
  const members = group.members.map((m) => m.name)

  // Parse existing split_json to derive initial percentages
  const parsedSplit = (() => {
    try { return expense.split_json ? JSON.parse(expense.split_json) : null }
    catch { return null }
  })()

  // What the members split when it was saved: the expense less its charged guests
  const savedGuests = parseGuests(expense.guests)
  const savedBase = r2(expense.amount - chargedTotal(savedGuests, 0))

  const initPcts = () => {
    const baseAmt = savedBase
    if (parsedSplit && baseAmt > 0) {
      const base = Object.fromEntries(members.map((m) => [m, '0']))
      Object.entries(parsedSplit).forEach(([k, v]) => {
        if (Object.prototype.hasOwnProperty.call(base, k)) {
          base[k] = String(r2((parseFloat(v) / baseAmt) * 100))
        }
      })
      return base
    }
    // Default: equal percentages
    const ea = r2(100 / members.length)
    return Object.fromEntries(members.map((m) => [m, String(ea)]))
  }

  // Lock body scroll — position:fixed + html overflow:hidden is the most robust iOS Safari fix
  useEffect(() => {
    const scrollY = window.scrollY
    const body = document.body
    const html = document.documentElement
    body.style.position = 'fixed'
    body.style.top = `-${scrollY}px`
    body.style.width = '100%'
    body.style.overflow = 'hidden'
    html.style.overflow = 'hidden'

    // Prevent elastic-scroll / bounce from moving the modal on iOS
    const preventBounce = (e) => {
      if (!e.target.closest('[data-modal-scroll]')) e.preventDefault()
    }
    document.addEventListener('touchmove', preventBounce, { passive: false })

    return () => {
      body.style.position = ''
      body.style.top = ''
      body.style.width = ''
      body.style.overflow = ''
      html.style.overflow = ''
      document.removeEventListener('touchmove', preventBounce)
      window.scrollTo(0, scrollY)
    }
  }, [])

  const [amount,      setAmount]      = useState(String(expense.amount))
  const [title,       setTitle]       = useState(expense.title || '')
  const [date,        setDate]        = useState(expense.date || '')
  const [paidBy,      setPaidBy]      = useState(expense.paid_by)
  const [paymentMode, setPaymentMode] = useState(expense.payment_mode || 'cash')
  const [notes,       setNotes]       = useState(expense.notes || '')
  const [splitMode,   setSplitMode]   = useState(parsedSplit ? 'custom' : 'equal')
  const [customPcts,  setCustomPcts]  = useState(initPcts)
  const [customAmts,  setCustomAmts]  = useState(() => {
    const base = savedBase
    if (parsedSplit && base > 0) {
      return Object.fromEntries(members.map((m) => [m, String(r2(parsedSplit[m] ?? 0))]))
    }
    return Object.fromEntries(members.map((m) => [m, String(r2(base / members.length))]))
  })
  const [saving,      setSaving]      = useState(false)
  const norm = (v) => (v || '').trim().toLowerCase()
  const textChanged = norm(title) !== norm(expense.title) || norm(notes) !== norm(expense.notes)
  // A whole-day expense's category slices (backend ExpensePart) - shown
  // for information; the expense itself stays one entry.
  const breakdown = expense.parts ?? []
  const [error,       setError]       = useState('')
  // Track which pct fields the user has explicitly typed (vs auto-filled)
  const [touchedPcts, setTouchedPcts] = useState(() =>
    parsedSplit ? Object.fromEntries(members.map((m) => [m, true])) : {}
  )

  const [guests,      setGuests]      = useState(savedGuests)
  const totalNum    = parseFloat(amount) || 0
  const nCharged    = guests.filter((g) => g.charge).length
  const perHead     = totalNum && nCharged ? totalNum / ((members.length || 1) + nCharged) : 0
  const guestOff    = chargedTotal(guests, perHead, totalNum)
  // What the members split: the expense less what charged guests pay
  const amtNum      = r2(totalNum - guestOff)
  const pctTotal    = members.reduce((s, m) => s + parseFloat(customPcts[m] || 0), 0)
  const pctBalanced = Math.abs(pctTotal - 100) <= 0.5

  const getSplitLabel = () => {
    if (splitMode === 'equal') return `Equal · ${INR(r2(amtNum / members.length))} each`
    if (members.length === 2) {
      const p0 = parseFloat(customPcts[members[0]] || 0)
      const p1 = parseFloat(customPcts[members[1]] || 0)
      const lo = Math.min(Math.round(p0), Math.round(p1))
      const hi = Math.max(Math.round(p0), Math.round(p1))
      if (lo === 35 && hi === 65) return "Gentleman's 65/35"
      return `Custom ${Math.round(p0)}/${Math.round(p1)}`
    }
    return 'Custom split'
  }

  const handleSplitModeChange = (mode) => {
    setSplitMode(mode)
    // customPcts are already initialised correctly from the expense's split_json
    // (or as equal % if no custom split existed). Don't reset them here.
  }

  const onPctChange = (name, pctStr) => {
    const pctNum = parseFloat(pctStr)
    const isEmpty = pctStr === ''
    const newTouched = { ...touchedPcts, [name]: !isEmpty }
    setTouchedPcts(newTouched)

    const newPcts = { ...customPcts, [name]: pctStr }

    if (!isEmpty && !isNaN(pctNum)) {
      const unlockedNames = members.filter((n) => n !== name && !newTouched[n])
      if (unlockedNames.length > 0) {
        const lockedSum = members
          .filter((n) => n === name || newTouched[n])
          .reduce((s, n) => s + parseFloat(n === name ? pctStr : (customPcts[n] || 0)), 0)
        const share = r2(Math.max(0, (100 - lockedSum) / unlockedNames.length))
        unlockedNames.forEach((n) => { newPcts[n] = String(share) })
      }
    }

    setCustomPcts(newPcts)
    if (!isNaN(amtNum) && amtNum > 0) {
      const newAmts = { ...customAmts }
      members.forEach((n) => {
        const p = parseFloat(newPcts[n])
        if (!isNaN(p)) newAmts[n] = String(r2(amtNum * p / 100))
      })
      setCustomAmts(newAmts)
    }
  }

  const onAmtChange = (name, amtStr) => {
    const av = parseFloat(amtStr)
    const isEmpty = amtStr === ''
    const pctNum = (!isEmpty && !isNaN(av) && amtNum > 0) ? r2(av / amtNum * 100) : NaN
    const pctStr = isNaN(pctNum) ? '' : String(pctNum)

    const newTouched = { ...touchedPcts, [name]: !isEmpty }
    setTouchedPcts(newTouched)

    const newPcts = { ...customPcts, [name]: pctStr }
    const newAmts = { ...customAmts, [name]: amtStr }

    if (!isEmpty && !isNaN(pctNum) && amtNum > 0) {
      const unlockedNames = members.filter((n) => n !== name && !newTouched[n])
      if (unlockedNames.length > 0) {
        const lockedSum = members
          .filter((n) => n === name || newTouched[n])
          .reduce((s, n) => s + parseFloat(n === name ? pctStr : (customPcts[n] || 0)), 0)
        const share = r2(Math.max(0, (100 - lockedSum) / unlockedNames.length))
        unlockedNames.forEach((n) => {
          newPcts[n] = String(share)
          newAmts[n] = String(r2(amtNum * share / 100))
        })
      }
    }

    setCustomPcts(newPcts)
    setCustomAmts(newAmts)
  }

  const handleSave = async () => {
    setError('')

    if (!totalNum || totalNum <= 0) {
      setError('Amount must be a positive number.')
      return
    }
    if (amtNum <= 0) {
      setError("Guests' shares must come to less than the whole amount.")
      return
    }
    let payload
    if (splitMode === 'equal') {
      payload = {
        group_id:          group.id,
        date:              date || null,
        title:             title.trim() || null,
        amount:            r2(totalNum),
        guests:            guestsJson(guests, perHead, totalNum),
        paid_by:           paidBy,
        payment_mode:      paymentMode || null,
        divider:           members.length,
        individual_amount: r2(amtNum / members.length),
        split_json:        null,
        participants:      expense.participants,
        notes:             notes.trim() || null,
      }
    } else {
      if (!pctBalanced) {
        setError(`Percentages must add up to 100%. Current total: ${pctTotal.toFixed(2)}%`)
        return
      }
      payload = {
        group_id:          group.id,
        date:              date || null,
        title:             title.trim() || null,
        amount:            r2(totalNum),
        guests:            guestsJson(guests, perHead, totalNum),
        paid_by:           paidBy,
        payment_mode:      paymentMode || null,
        divider:           members.length,
        individual_amount: null,
        split_json:        JSON.stringify(
          Object.fromEntries(
            members.map((m) => [m, r2(amtNum * parseFloat(customPcts[m] || 0) / 100)])
          )
        ),
        participants:      expense.participants,
        notes:             notes.trim() || null,
      }
    }

    setSaving(true)
    try {
      await updateExpense(expense.id, { ...payload, recorded_by: currentUser?.name || null })
      onSave()
    } catch {
      setError('Failed to save. Please try again.')
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end md:items-center justify-center bg-black/50 overflow-hidden"
      style={{ touchAction: 'none' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="bg-cream w-full md:max-w-lg h-[90svh] md:h-auto md:max-h-[92vh] overflow-hidden flex flex-col border-t border-x border-amber-100/60 md:border shadow-2xl"
           style={{ willChange: 'transform' }}>

        {/* Header */}
        <div className="px-5 py-4 border-b border-amber-100/60 flex items-center justify-between flex-shrink-0 bg-cream">
          <h2 className="font-black text-sm tracking-widest">Edit Expense</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 p-1">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Body */}
        <div data-modal-scroll className="overflow-y-auto overscroll-y-contain flex-1 min-h-0 px-5 py-4 space-y-4" style={{ touchAction: 'pan-y' }}>

          {/* Amount — editable */}
          <div>
            <label className="label">Total Amount</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-gray-500">₹</span>
              <input
                type="number"
                inputMode="decimal"
                className="input pl-7"
                value={amount}
                min="0.01"
                step="any"
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
              />
            </div>
          </div>

          {/* Title */}
          <div>
            <label className="label">Description</label>
            <SuggestInput
              className={`input ${!title.trim() ? 'ring-2 ring-amber-400' : ''}`}
              autoFocus={!expense.title}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Dinner, Taxi"
            />
          </div>

          {/* Date */}
          <div>
            <label className="label">Date</label>
            <DatePicker value={date} onChange={setDate} />
          </div>

          {expense.receipt_json && (
            <div className="border border-amber-200 rounded-md px-3 py-2">
              <ReceiptInfo json={expense.receipt_json} />
            </div>
          )}

          {/* Category - set by the LLM from the description and notes
              (backend expense_classifier), not picked here. Editing either
              text field has it worked out again on save. */}
          <div>
            <label className="label">Category</label>
            <div className="border border-amber-200 rounded-md bg-amber-50/50 px-3 py-2.5">
              {textChanged ? (
                <p className="text-xs text-gray-600">Will be re-categorised by AI from the new text when you save.</p>
              ) : expense.category_source === 'pending' ? (
                <p className="text-xs text-gray-500">AI is categorising this… reopen in a moment.</p>
              ) : expense.category ? (
                <>
                  <p className="text-sm font-bold text-gray-800">
                    {expense.category}
                    {expense.subcategory && <span className="text-gray-500 font-semibold"> › {expense.subcategory}</span>}
                  </p>
                  <p className="text-[10px] text-gray-400 mt-0.5">
                    {SOURCE_LABEL[expense.category_source] || 'Set earlier'} · changes if you edit the description or notes
                  </p>
                  {breakdown.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-amber-200">
                      <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1">Counted in analysis as</p>
                      {breakdown.map((p, i) => (
                        <div key={i} className="flex justify-between gap-2 text-[11px] text-gray-600">
                          <span className="truncate">
                            {p.label || p.category} <span className="text-gray-400">· {p.category}{p.subcategory ? ` › ${p.subcategory}` : ''}</span>
                          </span>
                          <span className="font-bold text-gray-800 shrink-0">{INR(p.amount)}</span>
                        </div>
                      ))}
                      <p className="text-[10px] text-gray-400 mt-1">Estimated from your average spend on each. History counts these parts under their own categories.</p>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-xs text-gray-500">Not categorised yet - saving will have AI categorise it.</p>
              )}
            </div>
          </div>

          {/* Paid by — hidden for solo groups (only one possible payer) */}
          {members.length > 1 && (
            <div>
              <label className="label">Paid By</label>
              <Dropdown value={paidBy} onChange={setPaidBy} options={members.map((m) => ({ value: m, label: dn(m, members) }))} />
            </div>
          )}

          {/* Payment mode */}
          <div>
            <label className="label">Payment Mode</label>
            <div className="flex gap-2 flex-wrap">
              {PAYMENT_MODES.map((pm) => (
                <button
                  key={pm.value}
                  type="button"
                  onClick={() => setPaymentMode(pm.value)}
                  className={`px-3 py-1.5 text-xs font-bold transition-colors border ${
                    paymentMode === pm.value
                      ? 'bg-brand-400 text-white border-brand-400'
                      : 'bg-cream text-gray-400 border-amber-200 hover:text-gray-700'
                  }`}
                >
                  {pm.label}
                </button>
              ))}
            </div>
          </div>

          {/* Optional, and the only place an existing note can be read: the
              add form has always had one, but edit passed it through unseen. */}
          <div>
            <label className="label">Notes (optional)</label>
            <textarea
              className="input resize-none"
              rows={2}
              placeholder="Any extra notes…"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <GuestsEditor guests={guests} setGuests={setGuests} perHead={perHead} total={totalNum} memberNames={members} payer={paidBy} />

          {/* Split type toggle — hidden for solo groups */}
          {members.length > 1 && (
          <div>
            <label className="label">Split</label>
            <div className="flex border border-amber-200 rounded-md">
              {['equal', 'custom'].map((mode) => (
                <button
                  key={mode}
                  onClick={() => handleSplitModeChange(mode)}
                  className={`flex-1 py-2.5 text-xs font-bold tracking-widest transition-colors border-r last:border-r-0 border-amber-200 ${
                    splitMode === mode
                      ? 'bg-brand-400 text-white'
                      : 'bg-cream text-gray-400 hover:text-gray-700'
                  }`}
                >
                  {mode === 'equal' ? 'Equal' : 'Custom %'}
                </button>
              ))}
            </div>
          </div>
          )}

          {/* Equal split preview */}
          {members.length > 1 && splitMode === 'equal' && (
            <div className="border border-amber-200 rounded-md bg-amber-50/50 px-3 py-2.5 space-y-1.5">
              <p className="text-[10px] font-black text-amber-700 tracking-widest mb-1">Equal split</p>
              {members.map((m) => (
                <div key={m} className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-700">{dn(m, members)}</span>
                  <span className="text-xs font-black text-gray-900">{INR(r2(amtNum / members.length))}</span>
                </div>
              ))}
            </div>
          )}

          {/* Custom split — % and ₹ linked bidirectionally */}
          {members.length > 1 && splitMode === 'custom' && (
            <div className="border border-amber-200 rounded-md bg-amber-50/50 px-3 py-3 space-y-2">
              <p className="text-[10px] font-black text-amber-700 tracking-widest mb-1">{getSplitLabel()}</p>
              {members.map((m) => {
                const pct = customPcts[m] ?? ''
                const amt = customAmts[m] ?? ''
                return (
                  <div key={m} className="flex items-center gap-2">
                    <span className="text-xs font-bold text-gray-700 w-20 truncate">{dn(m, members)}</span>
                    <div className="relative flex-1">
                      <input
                        type="number" inputMode="decimal" min="0" max="100" step="any"
                        className="input w-full text-right pr-6 py-1.5"
                        placeholder="0"
                        value={pct}
                        onChange={(e) => onPctChange(m, e.target.value)}
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 font-bold pointer-events-none">%</span>
                    </div>
                    <div className="relative flex-1">
                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-400 font-bold pointer-events-none">₹</span>
                      <input
                        type="number" inputMode="decimal" min="0" step="any"
                        className="input w-full text-right pl-6 py-1.5"
                        placeholder="0"
                        value={amt}
                        onChange={(e) => onAmtChange(m, e.target.value)}
                      />
                    </div>
                  </div>
                )
              })}
              <div className={`flex items-center justify-between pt-2 border-t border-amber-200 text-xs font-black ${pctBalanced ? 'text-green-600' : 'text-red-500'}`}>
                <span>{pctBalanced ? 'Balanced' : 'Total'}</span>
                <span>{pctBalanced ? '✓ 100%' : `${pctTotal.toFixed(2)}%`}</span>
              </div>
            </div>
          )}

          {error && (
            <p className="text-xs text-red-500 bg-red-50 border border-red-100 rounded-md px-3 py-2">{error}</p>
          )}

          {/* A spend you paid, in a shared group: take it back onto your own monthly sheet (undoes a move into the wrong group) */}
          {members.length > 1 && (expense.paid_by || '').toLowerCase() === (currentUser?.name || '').toLowerCase() && (
            <button type="button" disabled={saving}
              onClick={async () => {
                if (!(await ask(`Move "${expense.title || 'this expense'}" back to your monthly sheet? It comes out of ${group.name} - all on you again, not split.`, { ok: 'Move back' }))) return
                setSaving(true); setError('')
                try { await expenseToMonthly(expense.id); onSave() } catch (e) {
                  setError(e.response?.data?.detail || 'Could not move it.')
                } finally { setSaving(false) }
              }}
              className="w-full text-xs font-bold text-brand-600 border border-dashed border-amber-200 rounded-md py-2.5 disabled:opacity-50">
              Move back to my monthly sheet
            </button>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex-shrink-0 px-5 pt-3 flex gap-3 border-t border-amber-100/60 bg-cream"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1.25rem)' }}
        >
          <button
            className="flex-1 py-3 text-xs font-bold text-gray-500 border border-amber-200 rounded-md hover:bg-amber-50 active:scale-95 transition-all"
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            className="flex-1 btn-primary py-3 text-xs"
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  )
}
