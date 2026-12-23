import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { listOnMe, addOnMe, editOnMe, deleteOnMe, payOnMe, undoOnMePayment } from '../api'
import DatePicker from '../components/DatePicker'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '')
const today = () => new Date().toLocaleDateString('en-CA')
const BLANK = { title: '', amount: '', day: '' }

/**
 * /on-me - spends you bear yourself, not split or passed on: added here by
 * hand or from a card bill's line ("Keep on me"). A running total of what's
 * still on you; one paid off is marked paid and stays, struck through.
 * "Pay part" records part of one paid (a bill paid short of the whole):
 * only what's left of it counts, and paying the rest marks it paid.
 */
export default function OnMe() {
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState(null)          // the add form, open
  const [editing, setEditing] = useState(null)    // { id, title, amount, day }
  const [paying, setPaying] = useState(null)      // { id, amount, day } - a part payment being entered
  const [busy, setBusy] = useState(false)
  const load = () => listOnMe().then((r) => setD(r.data)).catch(() => setError('Could not load.'))
  useEffect(() => { load() }, [])

  const run = async (fn) => {
    if (busy) return false
    setBusy(true); setError('')
    try { await fn(); await load(); return true } catch (e) {
      setError(e.response?.data?.detail || 'Could not save.'); return false
    } finally { setBusy(false) }
  }
  const add = async (e) => {
    e.preventDefault()
    if (await run(() => addOnMe({ title: form.title, amount: Number(form.amount), day: form.day || today() }))) setForm(null)
  }
  const savePay = async () => {
    if (await run(() => payOnMe(paying.id, { amount: Number(paying.amount), day: paying.day || today() }))) setPaying(null)
  }
  const saveEdit = async () => {
    if (await run(() => editOnMe(editing.id, { title: editing.title, amount: Number(editing.amount), day: editing.day }))) setEditing(null)
  }

  // Newest first on screen; the running total is worked out oldest first (server)
  const rows = d ? [...d.entries].reverse() : []

  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream border-b border-amber-100/60">
        <button onClick={() => nav('/cards')} className="text-xs font-bold text-gray-400 mb-2">← Credit cards</button>
        <h1 className="text-xl font-black tracking-tight">On me</h1>
        <p className="text-xs text-gray-400 mt-1">Spends you bear yourself - from card bills or added here</p>
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-4">
        {error && <p className="text-xs text-red-600 bg-red-50 border border-red-100 px-3 py-2">{error}</p>}
        {!d && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}

        {d && (
          <div className="card">
            <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">On you now</p>
            <p className="text-3xl font-black text-gray-900 tabular-nums mt-1">{INR(d.total)}</p>
            <p className="text-[11px] text-gray-500 mt-1">
              {d.open} open{d.paid > 0 ? ` · ${INR(d.paid)} paid off` : ''} · {d.count} in all
            </p>
          </div>
        )}

        {d && !form && (
          <button onClick={() => setForm({ ...BLANK, day: today() })} className="btn-primary py-2.5 text-xs w-full">+ Add a spend</button>
        )}
        {form && (
          <form onSubmit={add} className="card space-y-2">
            <input autoFocus value={form.title} maxLength={200} placeholder="What it was"
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} className="input text-sm" />
            <div className="flex gap-2">
              <input value={form.amount} inputMode="decimal" placeholder="Amount"
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') }))} className="input text-sm flex-1 min-w-0" />
              <DatePicker className="flex-1" value={form.day} onChange={(v) => setForm((f) => ({ ...f, day: v }))} />
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy || !form.title.trim() || !(Number(form.amount) > 0)} className="btn-primary py-2 text-xs flex-1 disabled:opacity-50">Add</button>
              <button type="button" onClick={() => setForm(null)} className="text-xs font-bold text-gray-400 px-3">Cancel</button>
            </div>
          </form>
        )}

        {d && d.entries.length === 0 && (
          <p className="text-xs text-gray-400 text-center py-6">
            Nothing on you yet. Add a spend here, or tap "Keep on me" on a card bill's line.
          </p>
        )}

        {d && d.entries.length > 0 && (
          <div className="card">
            <table className="w-full text-xs table-fixed">
              <colgroup><col className="w-[3.75rem]" /><col /><col className="w-[5.25rem]" /><col className="w-[5.75rem]" /></colgroup>
              <thead>
                <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                  <th className="text-left font-bold pb-1">Date</th>
                  <th className="text-left font-bold pb-1">What</th>
                  <th className="text-right font-bold pb-1">Amount</th>
                  <th className="text-right font-bold pb-1">Running</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className={`align-top border-t border-amber-100 ${e.paid_on ? 'text-gray-400' : ''}`}>
                    <td className="py-1.5 pr-1 text-[10px] font-semibold text-gray-500 whitespace-nowrap">{day(e.day)}</td>
                    <td className="py-1.5 pr-2 break-words">
                      {editing?.id === e.id ? (
                        <div className="space-y-1.5">
                          <input value={editing.title} onChange={(ev) => setEditing((x) => ({ ...x, title: ev.target.value }))} className="input text-xs" />
                          <input value={editing.amount} inputMode="decimal"
                            onChange={(ev) => setEditing((x) => ({ ...x, amount: ev.target.value.replace(/[^\d.]/g, '') }))} className="input text-xs" />
                          <DatePicker value={editing.day} onChange={(v) => setEditing((x) => ({ ...x, day: v }))} />
                          <div className="flex gap-3">
                            <button onClick={saveEdit} disabled={busy} className="text-[11px] font-black text-brand-600">Save</button>
                            <button onClick={() => setEditing(null)} className="text-[11px] font-bold text-gray-400">Cancel</button>
                            <button onClick={() => window.confirm(`Delete "${e.title}"?`) && run(() => deleteOnMe(e.id)).then(() => setEditing(null))}
                              className="text-[11px] font-bold text-red-500 ml-auto">Delete</button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className={`font-semibold ${e.paid_on ? 'line-through' : 'text-gray-800'}`}>{e.title}</p>
                          {e.payments?.length > 0 && (
                            <div className="mt-0.5 space-y-0.5">
                              {e.payments.map((p, i) => (
                                <p key={i} className="text-[10px] text-green-700">
                                  Paid {INR(p.amount)} on {day(p.day)}
                                  <button onClick={() => window.confirm(`Take back the ${INR(p.amount)} paid on ${day(p.day)}?`) && run(() => undoOnMePayment(e.id, i))}
                                    className="ml-1.5 text-gray-400 font-bold" aria-label="Remove this payment">✕</button>
                                </p>
                              ))}
                              {!e.paid_on && <p className="text-[10px] font-bold text-gray-700">{INR(e.left)} left of {INR(e.amount)}</p>}
                            </div>
                          )}
                          <p className="text-[10px] text-gray-400">
                            {e.source ? `${e.source} · ` : e.card_ref ? 'card bill · ' : 'added by hand · '}
                            {e.paid_on ? `paid ${day(e.paid_on)} · ` : ''}
                            <button onClick={() => run(() => editOnMe(e.id, { paid: !e.paid_on, paid_on: today() }))}
                              className="font-bold text-brand-500">{e.paid_on ? 'Not paid' : 'Mark paid'}</button>
                            {!e.paid_on && (
                              <>
                                {' · '}
                                <button onClick={() => setPaying({ id: e.id, amount: '', day: today() })}
                                  className="font-bold text-brand-500">Pay part</button>
                              </>
                            )}
                            {' · '}
                            <button onClick={() => setEditing({ id: e.id, title: e.title, amount: String(e.amount), day: e.day })}
                              className="font-bold text-gray-500">Edit</button>
                          </p>
                          {paying?.id === e.id && (
                            <div className="mt-1.5 space-y-1.5">
                              <input autoFocus value={paying.amount} inputMode="decimal" placeholder={`Paid, up to ${INR(e.left)}`}
                                onChange={(ev) => setPaying((x) => ({ ...x, amount: ev.target.value.replace(/[^\d.]/g, '') }))} className="input text-xs" />
                              <DatePicker value={paying.day} onChange={(v) => setPaying((x) => ({ ...x, day: v }))} />
                              <div className="flex gap-3">
                                <button onClick={savePay} disabled={busy || !(Number(paying.amount) > 0)}
                                  className="text-[11px] font-black text-brand-600 disabled:opacity-50">Save payment</button>
                                <button onClick={() => setPaying(null)} className="text-[11px] font-bold text-gray-400">Cancel</button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td className={`py-1.5 text-right font-bold tabular-nums whitespace-nowrap ${e.paid_on ? 'line-through' : 'text-gray-900'}`}>
                      {INR(!e.paid_on && e.paid_part > 0 ? e.left : e.amount)}
                      {!e.paid_on && e.paid_part > 0 && <span className="block text-[10px] font-normal text-gray-400 line-through">{INR(e.amount)}</span>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums whitespace-nowrap text-gray-600">{INR(e.running)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-amber-200">
                  <td />
                  <td className="pt-2 font-bold text-gray-900">On you now</td>
                  <td />
                  <td className="pt-2 text-right font-black text-gray-900 tabular-nums">{INR(d.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
