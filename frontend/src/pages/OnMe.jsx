import { Fragment, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { listOnMe, addOnMe, editOnMe, deleteOnMe, linkOnMe, unlinkOnMe } from '../api'
import DatePicker from '../components/DatePicker'
import Dropdown from '../components/Dropdown'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '')
const today = () => new Date().toLocaleDateString('en-CA')
const BLANK = { title: '', amount: '', day: '' }

/**
 * /on-me - spends you bear yourself, not split or passed on: added here by
 * hand or from a card bill's line ("Keep on me"). A running total of what's
 * still on you; one paid off is marked paid and stays, struck through.
 * Read as a statement: spends add on their day, "paid off" comes off on
 * the day it was paid. "Link" ties a card spend to the older one it paid
 * off: that one closes and the balance moves by the difference that day.
 */
export default function OnMe() {
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState(null)          // the add form, open
  const [editing, setEditing] = useState(null)    // { id, title, amount, day }
  const [linking, setLinking] = useState(null)    // { id, to } - picking the spend this one paid off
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
    if (await run(async () => {
      const r = await addOnMe({ title: form.title, amount: Number(form.amount), day: form.day || today() })
      if (form.paysOff) await linkOnMe(r.data.id, form.paysOff)       // picked an open spend: this pays it off
    })) setForm(null)
  }
  // What's typed, matched against what's on file: open spends first (with
  // their date and amount - picking one makes this a payment of it), then
  // names used before, so the same thing is written the same way each time
  const suggest = (q) => {
    const t = q.trim().toLowerCase()
    const all = d?.entries || []
    const hit = (x) => !t || x.title.toLowerCase().includes(t)
    const open = all.filter((x) => !x.paid_on && hit(x)).sort((a, b) => b.day.localeCompare(a.day))
    const seen = new Set(open.map((x) => x.title.toLowerCase()))
    const names = []
    for (const x of [...all].sort((a, b) => b.day.localeCompare(a.day))) {
      const k = x.title.toLowerCase()
      if (!seen.has(k) && hit(x) && k !== t) { seen.add(k); names.push(x.title) }
    }
    return { open: open.slice(0, 6), names: names.slice(0, 4) }
  }
  const [titleFocus, setTitleFocus] = useState(false)
  const saveLink = async () => {
    if (await run(() => linkOnMe(linking.id, Number(linking.to)))) setLinking(null)
  }
  const saveEdit = async () => {
    if (await run(() => editOnMe(editing.id, { title: editing.title, amount: Number(editing.amount), day: editing.day }))) setEditing(null)
  }

  // The statement, newest first on screen; the running balance is worked out oldest first (server)
  const rows = d ? [...(d.statement || [])].reverse() : []
  const byId = Object.fromEntries((d?.entries || []).map((e) => [e.id, e]))
  // What a spend can be linked to: another open spend, not itself linked to it
  const linkable = (e) => (d?.entries || []).filter((o) => o.id !== e.id && !o.paid_on && o.rolled_from !== e.id && o.day <= e.day)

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
            <div className="relative">
              <input autoFocus value={form.title} maxLength={200} placeholder="What it was" autoComplete="off"
                onFocus={() => setTitleFocus(true)} onBlur={() => setTitleFocus(false)}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value, paysOff: null }))} className="input text-sm" />
              {titleFocus && (() => {
                const { open, names } = suggest(form.title)
                if (!open.length && !names.length) return null
                return (
                  <ul className="absolute z-30 left-0 right-0 mt-1 bg-white border border-amber-200 shadow-lg max-h-72 overflow-y-auto">
                    {open.length > 0 && <li className="px-3 pt-2 pb-1 text-[10px] font-bold text-gray-400 uppercase tracking-widest">On you now - pick to pay it off</li>}
                    {open.map((x) => (
                      <li key={x.id}>
                        <button type="button" onMouseDown={(ev) => { ev.preventDefault(); setForm((f) => ({ ...f, title: x.title, paysOff: x.id })); setTitleFocus(false) }}
                          className="w-full flex items-start gap-2 px-3 py-2 text-left hover:bg-amber-50 border-b border-amber-50">
                          <span className="flex-1 min-w-0 text-sm text-gray-800 break-words">{x.title}</span>
                          <span className="text-[11px] text-gray-500 shrink-0 text-right">{day(x.day)}<b className="block text-gray-900">{INR(x.amount)}</b></span>
                        </button>
                      </li>
                    ))}
                    {names.length > 0 && <li className="px-3 pt-2 pb-1 text-[10px] font-bold text-gray-400 uppercase tracking-widest">Used before</li>}
                    {names.map((n) => (
                      <li key={n}>
                        <button type="button" onMouseDown={(ev) => { ev.preventDefault(); setForm((f) => ({ ...f, title: n, paysOff: null })); setTitleFocus(false) }}
                          className="w-full px-3 py-2 text-left text-sm text-gray-800 break-words hover:bg-amber-50 border-b border-amber-50">{n}</button>
                      </li>
                    ))}
                  </ul>
                )
              })()}
            </div>
            {form.paysOff && byId[form.paysOff] && (
              <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 px-2.5 py-2">
                <p className="flex-1 text-[11px] text-gray-700">
                  Pays off <b>{byId[form.paysOff].title}</b> of {day(byId[form.paysOff].day)} ({INR(byId[form.paysOff].amount)}) - it closes, and this amount is on you instead
                </p>
                <button type="button" onClick={() => setForm((f) => ({ ...f, paysOff: null }))} className="text-[11px] font-bold text-gray-400" aria-label="Not a payment of it">✕</button>
              </div>
            )}
            <div className="flex gap-2">
              <input value={form.amount} inputMode="decimal" placeholder={form.paysOff ? 'Paid by card' : 'Amount'}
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
                {rows.map((r) => {
                  const e = byId[r.id]
                  const actions = r.kind !== 'paid' && e
                  const minus = r.amount < 0
                  return (
                  <Fragment key={`${r.kind}-${r.id}`}>
                  <tr className={`align-top border-t border-amber-100 ${r.kind === 'spend' && e?.paid_on ? 'text-gray-400' : ''}`}>
                    <td className="py-1.5 pr-1 text-[10px] font-semibold text-gray-500 whitespace-nowrap">{day(r.day)}</td>
                    <td className="py-1.5 pr-2 break-words">
                      {r.kind === 'paid' ? (
                        <>
                          <p className="font-semibold text-green-700">Paid off</p>
                          <p className="text-[10px] text-gray-400">{r.title} of {day(e?.day)}</p>
                        </>
                      ) : (
                        <>
                          <p className={`font-semibold ${r.kind === 'spend' && e?.paid_on ? 'line-through' : 'text-gray-800'}`}>{r.title}</p>
                          {r.kind === 'link' && (
                            <p className="text-[10px] text-gray-600">
                              Paid by card {INR(r.spend)} for {r.replaces.title} of {day(r.replaces.day)} ({INR(r.replaces.amount)})
                              {' · '}<b className={minus ? 'text-green-700' : 'text-red-600'}>{INR(Math.abs(r.amount))} {minus ? 'less' : 'more'} on you</b>
                            </p>
                          )}
                          {r.kind === 'spend' && e?.paid_by && (
                            <p className="text-[10px] text-gray-500">paid by card {day(e.paid_by.day)} - {INR(e.paid_by.amount)} now on you instead</p>
                          )}
                          <p className="text-[10px] text-gray-400">
                            {e.source ? `${e.source} · ` : e.card_ref ? 'card bill · ' : 'added by hand · '}
                            {e.paid_on && !e.paid_by ? `paid ${day(e.paid_on)} · ` : ''}
                            {!e.paid_by && (
                              <>
                                <button onClick={() => run(() => editOnMe(e.id, { paid: !e.paid_on, paid_on: today() }))}
                                  className="font-bold text-brand-500">{e.paid_on ? 'Not paid' : 'Mark paid'}</button>
                                {' · '}
                              </>
                            )}
                            {e.rolled_from ? (
                              <button onClick={() => run(() => unlinkOnMe(e.id))} className="font-bold text-brand-500">Unlink</button>
                            ) : !e.paid_on && linkable(e).length > 0 && (
                              <button onClick={() => { setEditing(null); setLinking({ id: e.id, to: '' }) }} className="font-bold text-brand-500">Link</button>
                            )}
                            {(e.rolled_from || (!e.paid_on && linkable(e).length > 0)) && ' · '}
                            <button onClick={() => { setLinking(null); setEditing({ id: e.id, title: e.title, amount: String(e.amount), day: e.day }) }}
                              className="font-bold text-gray-500">Edit</button>
                          </p>
                        </>
                      )}
                    </td>
                    <td className={`py-1.5 text-right font-bold tabular-nums whitespace-nowrap ${minus ? 'text-green-700' : r.kind === 'spend' && e?.paid_on ? '' : 'text-gray-900'}`}>
                      {minus ? '−' : r.kind === 'link' ? '+' : ''}{INR(Math.abs(r.amount))}
                    </td>
                    <td className="py-1.5 text-right tabular-nums whitespace-nowrap text-gray-600">{INR(r.running)}</td>
                  </tr>
                  {/* the edit form and the link picker get the table's whole width */}
                  {((editing?.id === r.id && actions) || (linking?.id === r.id && actions)) && (
                    <tr>
                      <td colSpan={4} className="pb-2.5 pt-1">
                        <div className="bg-amber-50/60 border border-amber-100 p-2.5">
                        {editing?.id === r.id ? (
                        <div className="space-y-1.5">
                          <input value={editing.title} onChange={(ev) => setEditing((x) => ({ ...x, title: ev.target.value }))} className="input text-xs" />
                          <input value={editing.amount} inputMode="decimal"
                            onChange={(ev) => setEditing((x) => ({ ...x, amount: ev.target.value.replace(/[^\d.]/g, '') }))} className="input text-xs" />
                          <DatePicker value={editing.day} onChange={(v) => setEditing((x) => ({ ...x, day: v }))} />
                          <div className="flex gap-3">
                            <button onClick={saveEdit} disabled={busy} className="text-[11px] font-black text-brand-600">Save</button>
                            <button onClick={() => setEditing(null)} className="text-[11px] font-bold text-gray-400">Cancel</button>
                            <button onClick={() => window.confirm(`Delete "${e.title}"?${e.rolled_from ? ' The spend it paid off goes back on you.' : ''}`) && run(() => deleteOnMe(e.id)).then(() => setEditing(null))}
                              className="text-[11px] font-bold text-red-500 ml-auto">Delete</button>
                          </div>
                        </div>
                        ) : (
                            <div className="mt-1.5 space-y-1.5">
                              <p className="text-[10px] text-gray-500">This pays off which spend? That one closes, and this one stands in for it.</p>
                              <Dropdown wrap value={linking.to} placeholder="Pick a spend" onChange={(v) => setLinking((x) => ({ ...x, to: v }))}
                                options={linkable(e).map((o) => ({ value: String(o.id), label: `${day(o.day)} · ${o.title} · ${INR(o.amount)}${o.rolled_from ? ' (card payment)' : ''}` }))} />
                              <div className="flex gap-3">
                                <button onClick={saveLink} disabled={busy || !linking.to} className="text-[11px] font-black text-brand-600 disabled:opacity-50">Link</button>
                                <button onClick={() => setLinking(null)} className="text-[11px] font-bold text-gray-400">Cancel</button>
                              </div>
                            </div>
                        )}
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                  )
                })}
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
