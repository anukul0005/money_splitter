import { useEffect, useRef } from 'react'
import { INR, day } from '../utils/paymentTitle'

/** Groups with one person from the start, as a statement: date, change,
 *  balance after it. + they owe you, − you owe them.
 *  rows: { key, at, label, small, amt, pay, onClick, pencil }, oldest first;
 *  focus: the payment arrived at (scrolled to); mark: what that payment did
 *  to this group. amt null = it changed nothing between the two. `now`: today's balance,
 *  null while it can't be checked against the rows. */
export default function GroupsTable({ rows, now, name }) {
  const balance = (v) => (Math.abs(v) < 0.5 ? { text: 'Square', cls: 'text-gray-500' }
    : v < 0 ? { text: `You owe ${INR(-v)}`, cls: 'text-red-700' } : { text: `${name} owes ${INR(v)}`, cls: 'text-green-700' })
  const change = (v) => (v == null || Math.abs(v) < 0.5 ? '—' : `${v < 0 ? '−' : '+'}${INR(Math.abs(v))}`)
  const at = useRef(null)
  const focused = rows.find((r) => r.focus)?.key
  useEffect(() => { at.current?.scrollIntoView({ block: 'center' }) }, [focused])
  let run = 0
  const shown = rows.map((r) => { run = Math.round((run + (r.amt || 0)) * 100) / 100; return { ...r, after: run } })
  const other = now == null ? 0 : now - run                              // settled through other people in a shared group
  if (Math.abs(other) >= 3) shown.push({ key: 'other', at: null, label: 'Settled through others in these groups', amt: other, after: now })
  const cell = 'py-2.5 px-3 align-top'
  return (
    <div className="card p-0 overflow-hidden">
      <table className="w-full table-fixed text-xs tabular-nums">
        <colgroup><col /><col className="w-[22%]" /><col className="w-[31%]" /></colgroup>
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-widest text-gray-400 border-b border-gray-200">
            <th className="py-2 px-3 font-bold">Date</th>
            <th className="py-2 px-3 font-bold text-right">Change</th>
            <th className="py-2 px-3 font-bold text-right">Balance</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const b = balance(r.after)
            return (
              <tr key={r.key} ref={r.focus ? at : undefined} onClick={r.onClick}
                className={`border-b border-gray-100 last:border-b-0 ${r.focus ? 'bg-green-100 ring-2 ring-inset ring-green-600' : r.mark ? 'bg-amber-50' : r.pay ? 'bg-green-50' : ''} ${r.onClick ? 'cursor-pointer active:bg-amber-50' : ''}`}>
                <td className={`${cell} break-words`}>
                  {r.at && <span className="block font-bold text-gray-900">{day(r.at)}</span>}
                  {r.label && <span className={`block ${r.pay ? 'font-semibold text-green-700' : 'text-gray-600'}`}>{r.label}</span>}
                  {r.small && <span className="block text-[10px] text-gray-400 leading-snug mt-0.5">{r.small}</span>}
                  {r.mark && <span className="block text-[10px] font-bold text-amber-700 mt-0.5">{r.mark}</span>}
                  {r.pencil && <span className="block text-[10px] font-bold text-brand-600 mt-0.5">Edit</span>}
                </td>
                <td className={`${cell} text-right font-semibold text-gray-700 whitespace-nowrap`}>{change(r.amt)}</td>
                <td className={`${cell} text-right font-bold ${b.cls}`}>{b.text}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
