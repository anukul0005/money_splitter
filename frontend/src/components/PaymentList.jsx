import { INR, day, isSetOff, paidNet, paymentTitle } from '../utils/paymentTitle'

const month = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })

/** What one payment paid, as table rows: each loan and bill share, then its
 *  groups as one line: their names when they're few, else how many. It opens
 *  the running balance at this payment, where each of them is marked. */
function partsOf(p, person) {
  const rows = []
  for (const x of (p.paid_for || []).filter((y) => y.kind !== 'group')) {
    const amt = x.set_off ? -x.amount : x.amount
    if (x.kind === 'loan') {
      const done = x.left != null && x.left < 1
      rows.push({
        what: `Loan · ${day(x.date)}`, cls: 'bg-orange-100/70', to: `/loans?tab=loans&loan=${x.id}`, amt, good: done && !x.set_off,
        state: x.set_off ? 'set off' : done ? 'cleared' : x.left == null ? 'part paid' : `${INR(x.left)} left`,
        // the loan's note up to its first dot - the rest is on the loan itself
        more: [(x.note || '').split(' · ')[0], x.set_off && x.left != null && (done ? 'cleared' : `${INR(x.left)} left`), !done && x.emis?.length > 0 && `${x.emis.map(day).join(', ')} EMI cleared`].filter(Boolean).join(' · '),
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
      what: groups.length > 1 ? 'Groups' : 'Group', cls: 'bg-green-50', to: `/friends/${encodeURIComponent(person)}?payment=${p.id}`,
      amt: groups.reduce((s, g) => s + (g.set_off ? -g.amount : g.amount), 0),
      ...(groups.length <= 4
        ? { plain: names(groups.filter((g) => !g.set_off)), more: off.length ? `Set off: ${names(off)}` : '' }
        : { plain: `${groups.length} groups${off.length ? `, ${off.length} of them set off` : ''}` }),
      link: 'Running balance ›',
    })
  }
  const gap = isSetOff(p) ? 0 : p.amount - paidNet(p)
  if (p.paid_for?.length && Math.abs(gap) >= 2) rows.push({ what: 'Other', cls: 'bg-gray-50', amt: gap, plain: 'since changed or deleted' })
  return rows
}

/** When debts the other way were cancelled too, what the money did in one
 *  line: "Settled ₹12,458 = ₹1,410 paid + ₹11,048 you owed Anjali (set off)". */
function inShort(p, rows, name, mine) {
  const sum = (f) => rows.filter((x) => f(x.amt)).reduce((s, x) => s + Math.abs(x.amt), 0)
  const back = sum((v) => v < 0)
  if (back < 1 || p.netted || isSetOff(p)) return null
  return `Settled ${INR(sum((v) => v > 0))} = ${INR(p.amount)} paid + ${INR(back)} ${mine ? `${name} owed you` : `you owed ${name}`} (set off)`
}

/** Every payment with one person, latest first, in the columns of "What
 *  makes up" above it: a bordered box each, the payment on top and what it
 *  settled underneath - each row
 *  opening its loan, bill or group. `pays`: [{ key, at, data }], in order. */
export default function PaymentList({ pays, name, person, byMe, nav }) {
  const cash = pays.filter((t) => !t.data.netted && !isSetOff(t.data))
  const total = (mine) => cash.filter((t) => byMe(t.data) === mine).reduce((s, t) => s + Number(t.data.amount), 0)
  return (
    <div className="pt-1">
      <p className="text-[9.85px] font-bold text-gray-400 uppercase tracking-widest">Payments, latest first</p>
      <div className="flex text-[8.87px] uppercase tracking-widest text-gray-400 font-bold px-2 pt-1.5 pb-1">
        <span className="w-[36%]">What</span><span className="flex-1 pl-1.5">Details</span><span>Amount</span>
      </div>
      <div className="space-y-2.5">
          {pays.map((t) => {
            const off = t.data.netted || isSetOff(t.data)
            const rows = partsOf(t.data, person)
            const short = inShort(t.data, rows, name, byMe(t.data))
            return (
              <div key={t.key} className="border border-gray-300">
              <table className="w-full table-fixed border-collapse text-[10.84px] tabular-nums">
                <colgroup><col className="w-[36%]" /><col /><col className="w-[22%]" /></colgroup>
                <tbody>
                <tr className="align-baseline bg-white">
                  <td colSpan={2} className="py-2 px-2">
                    <span className="font-bold text-gray-900">{day(t.at)}</span>
                    <span className={`font-bold ${off ? 'text-gray-500' : byMe(t.data) ? 'text-red-700' : 'text-green-700'}`}> · {
                      off ? 'Set off, no money moved' : byMe(t.data) ? `You paid ${name}` : `${name} paid you`}</span>
                    {short && <span className="block text-gray-600 mt-0.5">{short}</span>}
                  </td>
                  <td className={`py-2 px-2 text-right font-black whitespace-nowrap ${off ? 'text-gray-500' : byMe(t.data) ? 'text-red-700' : 'text-green-700'}`}>{INR(t.data.amount)}</td>
                </tr>
                {rows.map((r, i) => (
                  <tr key={i} onClick={r.to ? () => nav(r.to) : undefined} className={`${r.cls} align-top border-t-2 border-white ${r.to ? 'cursor-pointer' : ''}`}>
                    <td className="py-1.5 px-2 font-semibold text-gray-800 break-words">{r.what}</td>
                    <td className="py-1.5 px-2 text-gray-500 break-words">
                      {r.state && <b className={r.good ? 'text-green-700' : 'text-gray-700'}>{r.state}</b>}
                      {r.plain}
                      {r.more && <span className="block">{r.more}</span>}
                      {r.link && <span className="block font-bold text-brand-600">{r.link}</span>}
                    </td>
                    <td className="py-1.5 px-2 text-right font-bold text-gray-800 whitespace-nowrap">{r.amt < 0 ? '−' : ''}{INR(Math.abs(r.amt))}</td>
                  </tr>
                ))}
                </tbody>
              </table>
              </div>
            )
          })}
      </div>
      <div className="mt-2.5 text-[10.84px] tabular-nums">
        {[[false, `${name} paid you in all`, 'text-green-700'], [true, `You paid ${name} in all`, 'text-red-700']].filter(([m]) => total(m) >= 1).map(([m, label, c]) => (
          <p key={label} className="flex justify-between px-2 py-1">
            <span className="font-bold text-gray-700">{label}</span>
            <span className={`font-black ${c}`}>= {INR(total(m))}</span>
          </p>
        ))}
      </div>
    </div>
  )
}
