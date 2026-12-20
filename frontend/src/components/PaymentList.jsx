import { Fragment } from 'react'
import { INR, day, isSetOff, paidNet, paymentTitle } from '../utils/paymentTitle'

const month = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })

/** What one payment paid, as table rows: each loan and bill share, then its
 *  groups as one line - what went to them, and which were set off. */
function partsOf(p) {
  const rows = []
  for (const x of (p.paid_for || []).filter((y) => y.kind !== 'group')) {
    const amt = x.set_off ? -x.amount : x.amount
    if (x.kind === 'loan') {
      const done = x.left != null && x.left < 1
      rows.push({
        what: `Loan · ${day(x.date)}`, cls: 'bg-orange-100/70', to: `/loans?tab=loans&loan=${x.id}`, amt, good: done && !x.set_off,
        state: x.set_off ? 'set off' : done ? 'cleared' : x.left == null ? 'part paid' : `${INR(x.left)} left`,
        // the loan's note up to its first dot - the rest is on the loan itself
        more: [(x.note || '').split(' · ')[0], !done && x.emis?.length > 0 && `${x.emis.map(day).join(', ')} EMI cleared`].filter(Boolean).join(' · '),
      })
    } else if (x.kind === 'bill') {
      const done = x.share - x.amount < 1
      rows.push({ what: `Bill · ${x.title}`, cls: 'bg-orange-50', to: `/loans?tab=bills&bill=${x.id}`, amt, good: done && !x.set_off,
                  state: x.set_off ? 'set off' : done ? 'cleared' : `part of ${INR(x.share)}`, more: month(x.period) })
    } else rows.push({ what: 'Extra', cls: 'bg-orange-100/70', to: `/loans?tab=loans&loan=${x.id}`, amt, state: 'more than was owed, now a loan' })
  }
  const groups = (p.paid_for || []).filter((y) => y.kind === 'group')
  if (groups.length) {
    const names = (gs) => gs.map((g) => g.title).join(', ')
    const off = groups.filter((g) => g.set_off)
    rows.push({
      what: groups.length > 1 ? 'Groups' : 'Group', cls: 'bg-green-50', to: groups.length === 1 ? `/groups/${groups[0].id}` : null,
      amt: groups.reduce((s, g) => s + (g.set_off ? -g.amount : g.amount), 0),
      plain: names(groups.filter((g) => !g.set_off)), more: off.length ? `Set off: ${names(off)}` : '',
    })
  }
  const gap = isSetOff(p) ? 0 : p.amount - paidNet(p)
  if (p.paid_for?.length && Math.abs(gap) >= 2) rows.push({ what: 'Other', cls: 'bg-gray-50', amt: gap, plain: 'since changed or deleted' })
  return rows
}

/** Every payment with one person, latest first, as one table like "What
 *  makes up" above it: a line for the payment, then what it paid - each row
 *  opening its loan, bill or group. `pays`: [{ key, at, data }], in order. */
export default function PaymentList({ pays, name, byMe, nav }) {
  const cash = pays.filter((t) => !t.data.netted && !isSetOff(t.data))
  const total = (mine) => cash.filter((t) => byMe(t.data) === mine).reduce((s, t) => s + Number(t.data.amount), 0)
  const th = 'font-bold py-1 px-2 border-b border-gray-200'
  return (
    <div className="pt-1">
      <p className="text-[9.85px] font-bold text-gray-400 uppercase tracking-widest">Payments, latest first</p>
      <table className="w-full table-fixed border-collapse text-[10.84px] tabular-nums mt-1">
        <colgroup><col className="w-[36%]" /><col /><col className="w-[22%]" /></colgroup>
        <thead>
          <tr className="text-[8.87px] uppercase tracking-widest text-gray-400 text-left">
            <th className={th}>What</th><th className={th}>Details</th><th className={`${th} text-right`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {pays.map((t) => {
            const off = t.data.netted || isSetOff(t.data)
            return (
              <Fragment key={t.key}>
                <tr className="align-baseline">
                  <td colSpan={2} className="pt-3.5 pb-1.5 px-2">
                    <span className="font-bold text-gray-900">{day(t.at)}</span>
                    <span className={`font-bold ${off ? 'text-gray-500' : byMe(t.data) ? 'text-red-700' : 'text-green-700'}`}> · {
                      off ? 'Set off, no money moved' : byMe(t.data) ? `You paid ${name}` : `${name} paid you`}</span>
                  </td>
                  <td className={`pt-3.5 pb-1.5 px-2 text-right font-black whitespace-nowrap ${off ? 'text-gray-500' : byMe(t.data) ? 'text-red-700' : 'text-green-700'}`}>{INR(t.data.amount)}</td>
                </tr>
                {partsOf(t.data).map((r, i) => (
                  <tr key={i} onClick={r.to ? () => nav(r.to) : undefined} className={`${r.cls} align-top border-t-2 border-white ${r.to ? 'cursor-pointer' : ''}`}>
                    <td className="py-1.5 px-2 font-semibold text-gray-800 break-words">{r.what}</td>
                    <td className="py-1.5 px-2 text-gray-500 break-words">
                      {r.state && <b className={r.good ? 'text-green-700' : 'text-gray-700'}>{r.state}</b>}
                      {r.plain}
                      {r.more && <span className="block">{r.more}</span>}
                    </td>
                    <td className="py-1.5 px-2 text-right font-bold text-gray-800 whitespace-nowrap">{r.amt < 0 ? '−' : ''}{INR(Math.abs(r.amt))}</td>
                  </tr>
                ))}
              </Fragment>
            )
          })}
          {[[false, `${name} paid you in all`, 'text-green-700'], [true, `You paid ${name} in all`, 'text-red-700']].filter(([m]) => total(m) >= 1).map(([m, label, c], i) => (
            <tr key={label}>
              <td colSpan={2} className={`py-1.5 px-2 font-bold text-gray-700 ${i ? '' : 'border-t-2 border-gray-300'}`}>{label}</td>
              <td className={`py-1.5 px-2 text-right font-black whitespace-nowrap ${c} ${i ? '' : 'border-t-2 border-gray-300'}`}>= {INR(total(m))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
