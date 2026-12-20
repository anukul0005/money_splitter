const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

/** "8 Nov 26" from "2026-11-08" */
const shortDate = (iso) => {
  const d = iso ? new Date(`${iso}T00:00:00`) : null
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : iso || ''
}

const paidNet = (p) => (p.paid_for || []).reduce((s, x) => s + (x.set_off ? -x.amount : x.amount), 0)
// One debt cancelled against another, no money moved: its two sides come to nothing
export const isSetOff = (p) => (p.paid_for || []).some((x) => x.set_off) && Math.abs(paidNet(p)) < 1

/** What one payment paid, a bold point each: loans (cleared, or what was left
 *  right after it), bill shares, groups, and any extra - adding up to it. */
export default function HowSettled({ p }) {
  const month = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
  const point = (x) => {
    if (x.kind === 'loan') {
      const done = x.left != null && x.left < 1
      return {
        what: `Loan of ${shortDate((x.date || '').slice(0, 10))}`,
        state: done ? 'cleared' : x.left == null ? 'part paid' : `part paid, ${INR(x.left)} left`, done,
        more: [x.note, !done && x.emis?.length > 0 && `EMI${x.emis.length > 1 ? 's' : ''} of ${x.emis.map(shortDate).join(', ')} cleared`].filter(Boolean).join(' · '),
      }
    }
    if (x.kind === 'bill') {
      const done = x.share - x.amount < 1
      return { what: `${x.title}, ${month(x.period)}`, state: done ? 'bill share cleared' : `towards a ${INR(x.share)} bill share`, done }
    }
    if (x.kind === 'extra') return { what: 'Extra', state: 'more than was owed, now a loan' }
    return { what: x.title, state: 'group' }
  }
  const gap = isSetOff(p) ? 0 : p.amount - paidNet(p)
  return (
    <span className="block my-1">
      <span className="block text-gray-500">{isSetOff(p) ? 'Cancelled against each other, no money moved:' : `How this ${INR(p.amount)} settled:`}</span>
      {p.paid_for.map((x, i) => {
        const { what, state, done, more } = point(x)
        return (
          <span key={i} className="flex items-start gap-1.5 mt-0.5">
            <span className="text-gray-700 font-bold">•</span>
            <span className="flex-1 min-w-0 break-words">
              <b className="text-gray-800">{what}</b>
              <b className={done && !x.set_off ? 'text-green-700' : 'text-gray-500'}> · {x.set_off ? 'set off' : state}</b>
              {more && <span className="block text-gray-400">{more}</span>}
            </span>
            <b className="text-gray-800 tabular-nums whitespace-nowrap">{x.set_off ? '−' : ''}{INR(x.amount)}</b>
          </span>
        )
      })}
      {Math.abs(gap) >= 1 && <span className="block mt-0.5 text-gray-400">{INR(Math.abs(gap))} was on something since changed or deleted</span>}
    </span>
  )
}
