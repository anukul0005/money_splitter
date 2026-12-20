import HowSettled, { isSetOff } from './HowSettled'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const day = (iso) => {
  const d = iso ? new Date(`${iso.slice(0, 10)}T00:00:00`) : null
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—'
}

/** How the figure with one person came about, from the start (oldest first):
 *   1. groups as a table - date, change, balance after it. Payments are in it
 *      only for the part that went on groups ("₹208 of the ₹6,467").
 *   2. every payment, and what each one paid.
 * `timeline` rows: { key, kind: 'group'|'payment'|'loanpay', at, named, data,
 * amt, after } - amt/after in the card's direction (+ adds to its figure).
 * `groupsNow`: what groups come to today, same direction. */
export default function BalanceHistory({ timeline, groupsNow, owing, name, byMe, onGroup }) {
  const balance = (v) => (Math.abs(v) < 0.5 ? { text: 'Square', cls: 'text-gray-500' }
    : (v > 0) === owing ? { text: `You owe ${INR(Math.abs(v))}`, cls: 'text-red-700' }
      : { text: `${name} owes ${INR(Math.abs(v))}`, cls: 'text-green-700' })
  const change = (v) => `${v < 0 ? '−' : '+'}${INR(Math.abs(v))}`
  const title = (p) => (p.netted || isSetOff(p) ? `Set off ${INR(p.amount)}`
    : byMe(p) ? `You paid ${name} ${INR(p.amount)}` : `${name} paid you ${INR(p.amount)}`)

  const inGroups = timeline.filter((t) => t.kind === 'group' || (t.kind === 'payment' && Math.abs(t.amt) >= 0.5))
  const pays = timeline.filter((t) => t.kind !== 'group')
  const end = inGroups.length ? inGroups[inGroups.length - 1].after : 0
  const other = groupsNow - end                        // settled through other people in a shared group
  const cash = pays.filter((t) => !t.data.netted && !isSetOff(t.data))
  const total = (mine) => cash.filter((t) => byMe(t.data) === mine).reduce((s, t) => s + Number(t.data.amount), 0)
  const head = 'text-[9.85px] font-bold text-gray-400 uppercase tracking-widest'
  const cell = 'py-1.5 px-1.5 align-top'

  return (
    <div className="space-y-4 pt-1">
      {inGroups.length > 0 && (
        <div>
          <p className={head}>Groups, from the start</p>
          <table className="w-full table-fixed text-[10.84px] tabular-nums mt-1">
            <colgroup><col /><col className="w-[23%]" /><col className="w-[35%]" /></colgroup>
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-300">
                <th className="py-1 px-1.5 font-bold">Date</th>
                <th className="py-1 px-1.5 font-bold text-right">Change</th>
                <th className="py-1 px-1.5 font-bold text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {inGroups.map((t) => {
                const b = balance(t.after)
                const pay = t.kind === 'payment'
                return (
                  <tr key={t.key} onClick={pay ? undefined : () => onGroup(t.data.group_id)}
                    className={`border-b border-gray-100 ${pay ? 'bg-green-50' : 'cursor-pointer hover:bg-gray-50'}`}>
                    <td className={`${cell} break-words`}>
                      <span className="font-semibold text-gray-800">{day(t.at)}</span>
                      {pay ? (
                        <span className="block text-green-700">
                          {Math.abs(Math.abs(t.amt) - t.data.amount) < 1 ? title(t.data)
                            : <>{INR(Math.abs(t.amt))} of the {INR(t.data.amount)} {byMe(t.data) ? 'you' : name} paid</>}
                        </span>
                      ) : !t.named && <span className="block text-gray-500">{t.data.name}</span>}
                    </td>
                    <td className={`${cell} text-right font-semibold text-gray-700 whitespace-nowrap`}>{change(t.amt)}</td>
                    <td className={`${cell} text-right font-bold ${b.cls}`}>{b.text}</td>
                  </tr>
                )
              })}
              {Math.abs(other) >= 3 && (
                <tr className="border-b border-gray-100">
                  <td className={`${cell} text-gray-500`}>Settled through others in these groups</td>
                  <td className={`${cell} text-right font-semibold text-gray-700`}>{change(other)}</td>
                  <td className={`${cell} text-right font-bold ${balance(groupsNow).cls}`}>{balance(groupsNow).text}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {pays.length > 0 && (
        <div>
          <p className={head}>Payments, from the start</p>
          <p className="text-[10.84px] text-gray-500 mt-1">
            {[total(false) >= 1 && `${name} paid you ${INR(total(false))} in all`, total(true) >= 1 && `you paid ${name} ${INR(total(true))}`]
              .filter(Boolean).join(' · ')}
          </p>
          {pays.map((t) => (
            <div key={t.key} className="text-[10.84px] py-2 px-1.5 border-b border-gray-100">
              <p className="flex items-baseline justify-between gap-2">
                <span className="font-bold text-green-700 text-[0.739rem]">{title(t.data)}</span>
                <span className="text-gray-500 whitespace-nowrap">{day(t.at)}</span>
              </p>
              {t.data.paid_for?.length > 0 && <HowSettled p={t.data} />}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
