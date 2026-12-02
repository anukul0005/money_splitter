import { useEffect, useState } from 'react'
import { getUnknownMerchants, answerUnknownMerchant } from '../api'
import Dropdown from './Dropdown'

const INR = (n) => `₹${Math.round(Number(n)).toLocaleString('en-IN')}`
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '')

// The answers people give most - one tap each; anything else from the full list
const QUICK = [
  ['🍽️', 'Food & Dining', 'Restaurants'],
  ['🛵', 'Food & Dining', 'Food delivery'],
  ['🛒', 'Groceries', 'Kirana & supermarket'],
  ['⛽', 'Transport', 'Fuel'],
  ['🛍️', 'Shopping', 'Online shopping'],
  ['👕', 'Shopping', 'Clothing & footwear'],
  ['💊', 'Health', 'Pharmacy'],
  ['📺', 'Entertainment', 'Subscriptions'],
  ['🍺', 'Alcohol', 'Liquor store'],
  ['🧾', 'Bills & Utilities', 'Other bills'],
]
const FOOD = new Set(['Food & Dining', 'Alcohol'])

/**
 * The card merchants the app couldn't identify, across every card - asked
 * one at a time ("What is SRI SAI FILLING STN?"). An answer files every
 * spend at that merchant on every bill, and teaches the shared merchant
 * memory so later bills (and everyone's imports) know it. "Not sure" stops
 * asking about it. Shown by itself whenever there's something to ask.
 */
export default function MerchantQuiz({ onAnswered }) {
  const [list, setList] = useState(null)
  const [cats, setCats] = useState({})
  const [open, setOpen] = useState(true)
  const [more, setMore] = useState(false)
  const [pick, setPick] = useState({ category: '', subcategory: '' })
  const [venue, setVenue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(0)

  useEffect(() => {
    getUnknownMerchants().then((r) => { setList(r.data.merchants); setCats(r.data.categories) }).catch(() => setList([]))
  }, [])

  if (!list || (list.length === 0 && done === 0)) return null
  const m = list[0]

  const send = async (body) => {
    setBusy(true); setError('')
    try {
      await answerUnknownMerchant({ key: m.key, ...body })
      setList((l) => l.slice(1))
      setPick({ category: '', subcategory: '' }); setVenue(''); setMore(false)
      if (!body.skip) { setDone((n) => n + 1); onAnswered?.() }
    } catch (e) {
      setError(e.response?.data?.detail || 'Could not save that - try again.')
    } finally { setBusy(false) }
  }
  const file = (category, subcategory) => send({ category, subcategory: subcategory || null, venue: FOOD.has(category) ? venue.trim() || null : null })

  if (!m) {
    return (
      <div className="card bg-green-50 border-green-200 text-xs text-green-800 font-semibold">
        All caught up - {done} merchant{done === 1 ? '' : 's'} identified. Your bills and spending charts now use them.
      </div>
    )
  }

  return (
    <div className="card border-brand-400 bg-amber-50/60 space-y-3">
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center gap-2 text-left">
        <span className="text-lg">🕵️</span>
        <span className="flex-1 min-w-0">
          <span className="block text-xs font-black text-gray-900">Help identify {list.length} merchant{list.length === 1 ? '' : 's'}</span>
          <span className="block text-[10px] text-gray-500">The app couldn't tell what these are · biggest first{done ? ` · ${done} done` : ''}</span>
        </span>
        <span className="text-brand-600 font-black text-sm">{open ? '–' : '+'}</span>
      </button>

      {open && (
        <>
          <div className="rounded-lg bg-white border border-amber-100 px-3 py-2.5">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">What is</p>
            <p className="text-base font-black text-gray-900 leading-tight break-words">{m.name}?</p>
            <p className="text-[11px] text-gray-600 mt-1">
              {INR(m.amount)} · {m.count} spend{m.count === 1 ? '' : 's'}{m.last ? ` · last ${day(m.last)}` : ''} · {m.cards.join(', ')}
            </p>
            {m.examples.map((x) => (
              <p key={x} className="text-[10px] text-gray-400 font-mono break-all mt-0.5">{x}</p>
            ))}
          </div>

          <input className="input text-sm" placeholder="Name of the place, if it's somewhere to eat or drink (optional)"
            value={venue} onChange={(e) => setVenue(e.target.value)} maxLength={120} autoComplete="off" />

          <div className="grid grid-cols-2 gap-1.5">
            {QUICK.map(([icon, c, s]) => (
              <button key={`${c}/${s}`} disabled={busy} onClick={() => file(c, s)}
                className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-white px-2 py-2 text-left text-[11px] font-bold text-gray-700 active:scale-[0.98] disabled:opacity-50">
                <span>{icon}</span><span className="min-w-0 truncate">{s}</span>
              </button>
            ))}
          </div>

          {!more ? (
            <button onClick={() => setMore(true)} className="text-[11px] font-bold text-brand-500">Something else…</button>
          ) : (
            <div className="space-y-2">
              <div className="flex gap-2">
                <Dropdown size="sm" className="flex-1 min-w-0" value={pick.category} placeholder="Category"
                  onChange={(v) => setPick({ category: v, subcategory: '' })}
                  options={Object.keys(cats).map((c) => ({ value: c, label: c }))} />
                {(cats[pick.category] || []).length > 0 && (
                  <Dropdown size="sm" className="flex-1 min-w-0" value={pick.subcategory} placeholder="Sub (optional)"
                    onChange={(v) => setPick((p) => ({ ...p, subcategory: v }))}
                    options={cats[pick.category].map((c) => ({ value: c, label: c }))} />
                )}
              </div>
              <button disabled={busy || !pick.category} onClick={() => file(pick.category, pick.subcategory)}
                className="btn-primary py-2 text-xs disabled:opacity-50">Save</button>
            </div>
          )}

          {error && <p className="text-[11px] text-red-600">{error}</p>}

          <div className="flex items-center justify-between pt-1">
            <button disabled={busy} onClick={() => send({ skip: true })} className="text-[11px] font-bold text-gray-500 disabled:opacity-50">
              Not sure - don't ask again
            </button>
            {list.length > 1 && (
              <button disabled={busy} onClick={() => setList((l) => [...l.slice(1), l[0]])} className="text-[11px] font-bold text-gray-500 disabled:opacity-50">
                Later ›
              </button>
            )}
          </div>
          <p className="text-[10px] text-gray-400 leading-relaxed">
            Your answer files every spend at this merchant on all your cards, and the app remembers it for future bills.
          </p>
        </>
      )}
    </div>
  )
}
