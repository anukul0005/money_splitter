import { isSetOff } from '../components/HowSettled'

export const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

export const day = (iso) => {
  const d = iso ? new Date(`${iso.slice(0, 10)}T00:00:00`) : null
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—'
}

/** "Utkarsh paid you ₹10,000" / "You paid Utkarsh ₹500" / "Set off ₹200" */
export const paymentTitle = (p, name, mine) => (p.netted || isSetOff(p) ? `Set off ${INR(p.amount)}`
  : mine ? `You paid ${name} ${INR(p.amount)}` : `${name} paid you ${INR(p.amount)}`)
