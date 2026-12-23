import { Fragment, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { listOnMe, addOnMe, editOnMe, deleteOnMe, linkOnMe, unlinkOnMe, deleteOnMePlan, makeOnMeEmi } from '../api'
import DatePicker from '../components/DatePicker'
import Dropdown from '../components/Dropdown'
import { ask } from '../components/ConfirmDialog'
import BankBadge from '../components/BankBadge'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '')
const today = () => new Date().toLocaleDateString('en-CA')
const BLANK = { title: '', amount: '', day: '', emi: false, count: '', card_id: null }
// "1795*6 - QI SPINE" / "1795 x 6": an EMI and how many, read off a name
const emiInName = (t) => {
  const m = String(t || '').match(/(\d+(?:\.\d+)?)\s*[*x×]\s*(\d{1,3})\b/i)
  return m && Number(m[2]) >= 2 ? { amount: m[1], count: m[2] } : null
}
// The EMIs of a plan: the 1st on its due date, each next one 30 days on
const emiDays = (first, n) => Array.from({ length: n }, (_, i) => {
  const t = new Date(`${first}T00:00:00`); t.setDate(t.getDate() + 30 * i); return t.toLocaleDateString('en-CA')
})

/**
 * /on-me - spends you bear yourself, not split or passed on: added here by
 * hand or from a card bill's line ("Keep on me"). A running total of what's
 * still on you; one paid off is marked paid and stays, struck through.
 * Read as a statement: spends add on their day, "paid off" comes off on
 * the day it was paid. "Link" ties a card spend to the older one it paid
 * off: that one closes and the balance moves by the difference that day.
 * An EMI plan ("₹100 x 6") adds every EMI at once, each due 30 days after
 * the one before - all of it is on you; each is marked paid on its own.
 */
export default function OnMe() {
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState(null)          // the add form, open
  const [editing, setEditing] = useState(null)    // { id, title, amount, day }
  const [linking, setLinking] = useState(null)    // { id, to } - picking the spend this one paid off
  const [cardPick, setCardPick] = useState(null)  // id of the row whose card is being picked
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
    const emi = form.emi ? { emi_count: Number(form.count) } : {}
    const card = form.card_id ? { card_id: form.card_id } : {}
    if (await run(() => addOnMe({ title: form.title, amount: Number(form.amount), day: form.day || today(), ...emi, ...card }))) setForm(null)
  }
  // Names already on file matching what's typed (nothing until you type) - just the name, so the
  // same thing is written the same way each time (amount and date are yours)
  const suggest = (q) => {
    const t = q.trim().toLowerCase()
    const seen = new Set(), names = []
    for (const x of [...(d?.entries || [])].sort((a, b) => b.day.localeCompare(a.day))) {
      const k = x.title.toLowerCase()
      if (!seen.has(k) && t && k.includes(t) && k !== t) { seen.add(k); names.push(x.title) }
    }
    return names.slice(0, 8)
  }
  const [titleFocus, setTitleFocus] = useState(false)
  const saveLink = async () => {
    if (await run(() => linkOnMe(linking.id, Number(linking.to)))) setLinking(null)
  }
  const saveEmi = async () => {
    if (await run(() => makeOnMeEmi(editing.id, Number(editing.emiCount), Number(editing.emiAmt)))) setEditing(null)
  }
  const saveCard = async (e, id) => {
    if (await run(() => editOnMe(e.id, { card_id: id || 0 }))) setCardPick(null)
  }
  const saveEdit = async () => {
    if (await run(() => editOnMe(editing.id, { title: editing.title, amount: Number(editing.amount), day: editing.day }))) setEditing(null)
  }

  // The statement, newest first on screen; the running balance is worked out oldest first (server)
  const rows = d ? [...(d.statement || [])].reverse() : []
  const byId = Object.fromEntries((d?.entries || []).map((e) => [e.id, e]))
  // What a spend can be linked to: another open spend, not itself linked to it
  const linkable = (e) => (d?.entries || []).filter((o) => o.id !== e.id && !o.paid_on && o.rolled_from !== e.id && o.day <= e.day)

  // The cards to pick from, as their banks' marks; "No card" clears it
  const CardRow = ({ value, onPick }) => (
    <div className="flex flex-wrap gap-1.5 items-center">
      {(d?.cards || []).map((c) => (
        <button key={c.id} type="button" onClick={() => onPick(c.id)} title={c.name}
          className={`rounded p-0.5 ${value === c.id ? 'ring-2 ring-brand-500' : 'opacity-80 hover:opacity-100'}`}>
          <BankBadge card={c} size="md" />
        </button>
      ))}
      <button type="button" onClick={() => onPick(null)}
        className={`h-8 px-2 rounded border border-dashed text-[10px] font-bold ${!value ? 'border-brand-500 text-brand-600' : 'border-gray-300 text-gray-400'}`}>No card</button>
    </div>
  )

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
            {(d.by_card || []).some((b) => b.card) && (
              <div className="mt-3 pt-2.5 border-t border-amber-100 space-y-2">
                {d.by_card.map((b) => (
                  <div key={b.card?.id ?? 'none'} className="flex items-center gap-2.5">
                    {b.card ? <BankBadge card={b.card} size="md" />
                      : <span className="w-12 h-8 rounded-[3px] border border-dashed border-gray-300 text-[9px] font-bold text-gray-400 flex items-center justify-center shrink-0">None</span>}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-gray-800 truncate">{b.card ? b.card.name : 'No card'}</p>
                      <p className="text-[10px] text-gray-500">
                        {b.emi > 0 && <>EMIs {INR(b.emi)} ({b.emis} left)</>}
                        {b.emi > 0 && b.spends > 0 && ' · '}
                        {b.spends > 0 && <>spends {INR(b.spends)}</>}
                      </p>
                    </div>
                    <p className="text-sm font-black text-gray-900 tabular-nums">{INR(b.total)}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {d && !form && (
          <button onClick={() => setForm({ ...BLANK, day: today() })} className="btn-primary py-2.5 text-xs w-full">+ Add a spend</button>
        )}
        {form && (
          <form onSubmit={add} className="card space-y-2">
            <div className="flex gap-1 bg-amber-100/60 rounded-lg p-0.5">
              {[[false, 'One-off'], [true, 'EMI']].map(([v, label]) => (
                <button key={label} type="button" onClick={() => setForm((f) => ({ ...f, emi: v }))}
                  className={`flex-1 rounded-md py-1.5 text-xs font-bold ${form.emi === v ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>{label}</button>
              ))}
            </div>
            <div className="relative">
              <input autoFocus value={form.title} maxLength={200} placeholder="What it was" autoComplete="off"
                onFocus={() => setTitleFocus(true)} onBlur={() => setTitleFocus(false)}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} className="input text-sm" />
              {titleFocus && suggest(form.title).length > 0 && (
                <ul className="absolute z-30 left-0 right-0 mt-1 bg-white border border-amber-200 shadow-lg max-h-64 overflow-y-auto">
                  {suggest(form.title).map((n) => (
                    <li key={n}>
                      <button type="button" onMouseDown={(ev) => { ev.preventDefault(); setForm((f) => ({ ...f, title: n })); setTitleFocus(false) }}
                        className="w-full px-3 py-2 text-left text-sm text-gray-800 break-words hover:bg-amber-50 border-b border-amber-50">{n}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex gap-2">
              <input value={form.amount} inputMode="decimal" placeholder={form.emi ? 'Each EMI' : 'Amount'}
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') }))} className="input text-sm flex-1 min-w-0" />
              {form.emi && (
                <input value={form.count} inputMode="numeric" placeholder="No. of EMIs"
                  onChange={(e) => setForm((f) => ({ ...f, count: e.target.value.replace(/\D/g, '').slice(0, 3) }))} className="input text-sm flex-1 min-w-0" />
              )}
              {!form.emi && <DatePicker className="flex-1" value={form.day} onChange={(v) => setForm((f) => ({ ...f, day: v }))} />}
            </div>
            {form.emi && (
              <div>
                <p className="text-[10px] font-bold text-gray-500 mb-1">1st EMI due on</p>
                <DatePicker value={form.day} onChange={(v) => setForm((f) => ({ ...f, day: v }))} />
              </div>
            )}
            {form.emi && Number(form.amount) > 0 && Number(form.count) >= 2 && Number(form.count) <= 120 && form.day && (() => {
              const days = emiDays(form.day, Number(form.count))
              return (
                <p className="text-[11px] text-gray-600 bg-amber-50 border border-amber-100 px-2.5 py-2">
                  {form.count} × {INR(Number(form.amount))} = <b className="text-gray-900">{INR(Number(form.amount) * Number(form.count))}</b> on you.
                  {' '}Due {day(days[0])}, then every 30 days - last on {day(days[days.length - 1])}.
                </p>
              )
            })()}
            {(d?.cards || []).length > 0 && (
              <div>
                <p className="text-[10px] font-bold text-gray-500 mb-1">Paid with{form.emi ? ' (all its EMIs)' : ''}</p>
                <CardRow value={form.card_id} onPick={(id) => setForm((f) => ({ ...f, card_id: id }))} />
              </div>
            )}
            <div className="flex gap-2">
              <button type="submit" disabled={busy || !form.title.trim() || !(Number(form.amount) > 0) || (form.emi && !(Number(form.count) >= 2 && Number(form.count) <= 120))} className="btn-primary py-2 text-xs flex-1 disabled:opacity-50">Add</button>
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
              <colgroup><col className="w-[3.75rem]" /><col className="w-[2.5rem]" /><col /><col className="w-[5.25rem]" /><col className="w-[5.75rem]" /></colgroup>
              <thead>
                <tr className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                  <th className="text-left font-bold pb-1">Date</th>
                  <th className="text-left font-bold pb-1">Card</th>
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
                    <td className="py-1.5 pr-1 text-[10px] font-semibold text-gray-500">
                      <span className="whitespace-nowrap">{day(r.day)}</span>
                      {/* what can be done with it, under the date - the What column keeps its room */}
                      {actions && (
                        <div className="flex flex-col items-start gap-1 mt-1.5">
                          {!e.paid_by && (
                            <button onClick={() => run(() => editOnMe(e.id, { paid: !e.paid_on, paid_on: today() }))}
                              aria-label={e.paid_on ? 'Not paid' : 'Mark paid'} title={e.paid_on ? 'Paid - tap to undo' : 'Mark paid'}
                              className={`w-4 h-4 flex items-center justify-center border ${e.paid_on ? 'bg-green-600 border-green-600 text-white' : 'border-gray-400 text-gray-400 hover:border-green-600 hover:text-green-600'} relative before:absolute before:-inset-2 before:content-['']`}>
                              <svg viewBox="0 0 12 12" className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.2l2.3 2.3 4.7-5" /></svg>
                            </button>
                          )}
                          {e.rolled_from ? (
                            <button onClick={() => run(() => unlinkOnMe(e.id))} className="font-bold text-brand-500">Unlink</button>
                          ) : !e.paid_on && linkable(e).length > 0 && (
                            <button onClick={() => { setEditing(null); setCardPick(null); setLinking({ id: e.id, to: '' }) }} className="font-bold text-brand-500">Link</button>
                          )}
                          <button onClick={() => { setLinking(null); setCardPick(null); setEditing({ id: e.id, title: e.title, amount: String(e.amount), day: e.day, emiOpen: false, emiAmt: emiInName(e.title)?.amount || String(e.amount), emiCount: emiInName(e.title)?.count || '' }) }}
                            className="font-bold text-gray-500">Edit</button>
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 pr-1">
                      {e?.card ? (
                        <button type="button" disabled={!actions} onClick={() => { setEditing(null); setLinking(null); setCardPick(cardPick === r.id ? null : r.id) }}>
                          <BankBadge card={e.card} />
                        </button>
                      ) : actions && !e.paid_on && (d.cards || []).length > 0 ? (
                        <button type="button" onClick={() => { setEditing(null); setLinking(null); setCardPick(cardPick === r.id ? null : r.id) }}
                          className="w-8 h-5 rounded-[3px] border border-dashed border-gray-300 text-gray-400 text-xs leading-none flex items-center justify-center" title="Which card?">+</button>
                      ) : null}
                    </td>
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
                            {[
                              e.emi_no ? <b key="emi" className="text-gray-600">EMI {e.emi_no} of {e.emi_count}{!e.paid_on && e.day > today() ? ` · due ${day(e.day)}` : ''}</b> : null,
                              e.emi_no ? null : e.source || (e.card_ref ? 'card bill' : 'added by hand'),
                              e.paid_on && !e.paid_by ? `paid ${day(e.paid_on)}` : null,
                            ].filter(Boolean).reduce((acc, x, i) => (i ? [...acc, ' · ', x] : [x]), [])}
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
                  {((editing?.id === r.id && actions) || (linking?.id === r.id && actions) || (cardPick === r.id && actions)) && (
                    <tr>
                      <td colSpan={5} className="pb-2.5 pt-1">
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
                            <button onClick={async () => (await ask(`Delete "${e.title}"?${e.rolled_from ? ' The spend it paid off goes back on you.' : ''}`)) && run(() => deleteOnMe(e.id)).then(() => setEditing(null))}
                              className="text-[11px] font-bold text-red-500 ml-auto">Delete</button>
                            {e.emi_group && (
                              <button onClick={async () => (await ask(`Delete all ${e.emi_count} EMIs of "${e.title}"?`)) && run(() => deleteOnMePlan(e.emi_group)).then(() => setEditing(null))}
                                className="text-[11px] font-bold text-red-500">Delete all {e.emi_count}</button>
                            )}
                          </div>
                          {!e.emi_group && (
                            !editing.emiOpen ? (
                              <button onClick={() => setEditing((x) => ({ ...x, emiOpen: true }))} className="text-[11px] font-bold text-brand-600">
                                Make it EMI{emiInName(e.title) ? ` (${emiInName(e.title).count} × ${INR(Number(emiInName(e.title).amount))}?)` : ''}
                              </button>
                            ) : (
                              <div className="border-t border-amber-100 pt-2 space-y-1.5">
                                <p className="text-[10px] font-bold text-gray-500">Make it EMI - this is the 1st, on {day(e.day)}; the rest every 30 days after</p>
                                <div className="flex gap-2">
                                  <input value={editing.emiAmt} inputMode="decimal" placeholder="Each EMI"
                                    onChange={(ev) => setEditing((x) => ({ ...x, emiAmt: ev.target.value.replace(/[^\d.]/g, '') }))} className="input text-xs flex-1 min-w-0" />
                                  <input value={editing.emiCount} inputMode="numeric" placeholder="No. of EMIs"
                                    onChange={(ev) => setEditing((x) => ({ ...x, emiCount: ev.target.value.replace(/\D/g, '').slice(0, 3) }))} className="input text-xs flex-1 min-w-0" />
                                </div>
                                {Number(editing.emiAmt) > 0 && Number(editing.emiCount) >= 2 && Number(editing.emiCount) <= 120 && (
                                  <p className="text-[11px] text-gray-600">
                                    {editing.emiCount} × {INR(Number(editing.emiAmt))} = <b className="text-gray-900">{INR(Number(editing.emiAmt) * Number(editing.emiCount))}</b> on you
                                    {' '}- last due {day(emiDays(e.day, Number(editing.emiCount)).pop())}
                                  </p>
                                )}
                                <div className="flex gap-3">
                                  <button onClick={saveEmi} disabled={busy || !(Number(editing.emiAmt) > 0) || !(Number(editing.emiCount) >= 2 && Number(editing.emiCount) <= 120)}
                                    className="text-[11px] font-black text-brand-600 disabled:opacity-50">Make it EMI</button>
                                  <button onClick={() => setEditing((x) => ({ ...x, emiOpen: false }))} className="text-[11px] font-bold text-gray-400">Cancel</button>
                                </div>
                              </div>
                            )
                          )}
                        </div>
                        ) : cardPick === r.id ? (
                            <div className="space-y-1.5">
                              <p className="text-[10px] text-gray-500">Paid with which card?{e.emi_group ? ` Goes for all ${e.emi_count} EMIs.` : ''}</p>
                              <CardRow value={e.card_id} onPick={(id) => saveCard(e, id)} />
                              <button onClick={() => setCardPick(null)} className="text-[11px] font-bold text-gray-400">Cancel</button>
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
