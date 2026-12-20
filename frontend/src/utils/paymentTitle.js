export const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`

export const day = (iso) => {
  const d = iso ? new Date(`${iso.slice(0, 10)}T00:00:00`) : null
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '—'
}

/** "Utkarsh paid you ₹10,000" / "You paid Utkarsh ₹500" / "Set off ₹200" */
export const paymentTitle = (p, name, mine) => (p.netted || isSetOff(p) ? `Set off ${INR(p.amount)}`
  : mine ? `You paid ${name} ${INR(p.amount)}` : `${name} paid you ${INR(p.amount)}`)

/** What a payment paid comes to this; set-off items count against it. */
export const paidNet = (p) => (p.paid_for || []).reduce((s, x) => s + (x.set_off ? -x.amount : x.amount), 0)

/** One debt cancelled against another, no money moved: its two sides come to nothing. */
export function isSetOff(p) { return (p.paid_for || []).some((x) => x.set_off) && Math.abs(paidNet(p)) < 1 }
