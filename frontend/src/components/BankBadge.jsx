import { useState } from 'react'

/**
 * A bank's mark for a credit card: its logo (public/banks/) with the card's
 * last 4 under it. A bank without a logo here - or one that fails to load -
 * gets its short name on the bank's colour. `bank` is a card_bills.BANKS key
 * ("HDFC Bank", "SBI Card"...). size: 'sm' (table cells) or 'md' (pickers, totals).
 */
const BANKS = [
  [/^sbi/i, 'SBI', '#1a4b9c', 'sbi.svg'],
  [/^hdfc/i, 'HDFC', '#004c8f', 'hdfc.svg'],
  [/^icici/i, 'ICICI', '#b02a30', 'icici.png'],
  [/^axis/i, 'AXIS', '#97144d', 'axis.svg'],
  [/^kotak/i, 'KOTAK', '#ed1c24', 'kotak.png'],
  [/^jupiter/i, 'JUP', '#f26b3a', 'jup.png'],
  [/^union/i, 'UBI', '#e31e24', 'ubi.svg'],
  [/^idfc/i, 'IDFC', '#9c1d26', 'idfc.png'],
  [/^au\b/i, 'AU', '#6d2a85', 'au.png'],
  [/^rbl/i, 'RBL', '#21409a', 'rbl.png'],
  [/^yes/i, 'YES', '#0f4c9a', null],
  [/^indusind/i, 'INDUS', '#98272a', 'indus.png'],
  [/^federal/i, 'FED', '#004a8f', 'fed.png'],
  [/^bank of baroda/i, 'BOB', '#f15a22', 'bob.png'],
  [/^standard/i, 'SC', '#0473ea', 'sc.png'],
  [/^american/i, 'AMEX', '#006fcf', 'amex.png'],
  [/^onecard/i, 'ONE', '#111827', 'one.png'],
  [/^hsbc/i, 'HSBC', '#db0011', 'hsbc.png'],
]

// Every bank there's a mark for, by the name card bills use - for picking one by hand
export const BANK_NAMES = ['SBI Card', 'HDFC Bank', 'ICICI Bank', 'Axis Bank', 'Kotak Mahindra Bank', 'Jupiter (CSB Bank)',
  'Union Bank of India', 'IDFC FIRST Bank', 'AU Small Finance Bank', 'RBL Bank', 'Yes Bank', 'IndusInd Bank', 'Federal Bank',
  'Bank of Baroda (BOBCARD)', 'Standard Chartered', 'American Express', 'OneCard', 'HSBC Bank']

export function bankMark(bank) {
  const hit = BANKS.find(([rx]) => rx.test(bank || ''))
  if (hit) return { code: hit[1], color: hit[2], logo: hit[3] && `/banks/${hit[3]}` }
  const w = String(bank || '?').replace(/bank|card/gi, '').trim()
  return { code: (w.split(/\s+/).map((x) => x[0]).join('') || '?').slice(0, 4).toUpperCase(), color: '#6b7280', logo: null }
}

// The card named in a line of text ("... · SBI Card Reliance Rupay ••1581 · 23 Oct"),
// as { bank, last4, name } - only for a bank listed here; null otherwise
export function cardFromText(text) {
  for (const part of String(text || '').split(/\s+·\s+/)) {
    const m = part.match(/^(.*?)\s*(?:••|\*\*|xx)\s*(\d{4})\b/i)
    if (!m) continue
    const bank = m[1].trim()
    if (BANKS.some(([rx]) => rx.test(bank))) return { bank, last4: m[2], name: `${bank} ••${m[2]}` }
  }
  return null
}

export default function BankBadge({ card, size = 'sm', className = '' }) {
  const [broken, setBroken] = useState(false)
  if (!card) return null
  const { code, color, logo } = bankMark(card.bank)
  const md = size === 'md'
  if (logo && !broken) {
    return (
      <span title={card.name} className={`inline-flex flex-col items-center shrink-0 leading-none ${md ? 'w-12' : 'w-8'} ${className}`}>
        <span className={`flex items-center justify-center bg-white rounded-[4px] border border-gray-200 ${md ? 'w-8 h-8 p-0.5' : 'w-6 h-6 p-px'}`}>
          <img src={logo} alt={code} onError={() => setBroken(true)} className="w-full h-full object-contain" draggable={false} />
        </span>
        {card.last4 && <span className={`font-bold text-gray-500 tabular-nums mt-0.5 ${md ? 'text-[9px]' : 'text-[8px]'}`}>{card.last4}</span>}
      </span>
    )
  }
  return (
    <span title={card.name} className={`inline-flex flex-col items-center justify-center rounded-[3px] text-white font-black leading-none tracking-tight shrink-0 ${md ? 'w-12 h-8 text-[9px]' : 'w-8 h-5 text-[7px]'} ${className}`}
      style={{ background: color }}>
      <span>{code}</span>
      {card.last4 && <span className="font-semibold opacity-80 mt-px">{card.last4}</span>}
    </span>
  )
}
