/**
 * A bank's mark for a credit card: its short name on the bank's colour (no
 * logos are shipped with the app). `bank` is a card_bills.BANKS key
 * ("HDFC Bank", "SBI Card"...). size: 'sm' (table cells) or 'md' (pickers).
 */
const BANKS = [
  [/^sbi/i, 'SBI', '#1a4b9c'],
  [/^hdfc/i, 'HDFC', '#004c8f'],
  [/^icici/i, 'ICICI', '#b02a30'],
  [/^axis/i, 'AXIS', '#97144d'],
  [/^kotak/i, 'KOTAK', '#ed1c24'],
  [/^jupiter/i, 'JUP', '#f26b3a'],
  [/^union/i, 'UBI', '#e31e24'],
  [/^idfc/i, 'IDFC', '#9c1d26'],
  [/^au /i, 'AU', '#6d2a85'],
  [/^rbl/i, 'RBL', '#21409a'],
  [/^yes/i, 'YES', '#0f4c9a'],
  [/^indusind/i, 'INDUS', '#98272a'],
  [/^federal/i, 'FED', '#004a8f'],
  [/^bank of baroda/i, 'BOB', '#f15a22'],
  [/^standard/i, 'SC', '#0473ea'],
  [/^american/i, 'AMEX', '#006fcf'],
  [/^onecard/i, 'ONE', '#111827'],
  [/^hsbc/i, 'HSBC', '#db0011'],
]

export function bankMark(bank) {
  const hit = BANKS.find(([rx]) => rx.test(bank || ''))
  if (hit) return { code: hit[1], color: hit[2] }
  const w = String(bank || '?').replace(/bank|card/gi, '').trim()
  return { code: (w.split(/\s+/).map((x) => x[0]).join('') || '?').slice(0, 4).toUpperCase(), color: '#6b7280' }
}

export default function BankBadge({ card, size = 'sm', className = '' }) {
  if (!card) return null
  const { code, color } = bankMark(card.bank)
  const box = size === 'md' ? 'w-12 h-8 text-[9px]' : 'w-8 h-5 text-[7px]'
  return (
    <span title={card.name} className={`inline-flex flex-col items-center justify-center rounded-[3px] text-white font-black leading-none tracking-tight shrink-0 ${box} ${className}`}
      style={{ background: color }}>
      <span>{code}</span>
      {card.last4 && <span className="font-semibold opacity-80 mt-px">{card.last4}</span>}
    </span>
  )
}
