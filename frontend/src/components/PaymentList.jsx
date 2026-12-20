import HowSettled, { isSetOff } from './HowSettled'
import { INR, day, paymentTitle } from '../utils/paymentTitle'

/** Every payment with one person, latest first: what each paid, and the
 *  totals each way. `pays`: [{ key, at, data }], already in order. */
export default function PaymentList({ pays, name, byMe }) {
  const cash = pays.filter((t) => !t.data.netted && !isSetOff(t.data))
  const total = (mine) => cash.filter((t) => byMe(t.data) === mine).reduce((s, t) => s + Number(t.data.amount), 0)
  return (
    <div className="pt-1">
      <p className="text-[9.85px] font-bold text-gray-400 uppercase tracking-widest">Payments, latest first</p>
      <p className="text-[10.84px] text-gray-500 mt-1">
        {[total(false) >= 1 && `${name} paid you ${INR(total(false))} in all`, total(true) >= 1 && `you paid ${name} ${INR(total(true))}`]
          .filter(Boolean).join(' · ')}
      </p>
      {pays.map((t) => (
        <div key={t.key} className="text-[10.84px] py-2 px-1.5 border-b border-gray-100">
          <p className="flex items-baseline justify-between gap-2">
            <span className="font-bold text-green-700 text-[0.739rem]">{paymentTitle(t.data, name, byMe(t.data))}</span>
            <span className="text-gray-500 whitespace-nowrap">{day(t.at)}</span>
          </p>
          {t.data.paid_for?.length > 0 && <HowSettled p={t.data} />}
        </div>
      ))}
    </div>
  )
}
