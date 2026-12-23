import { useEffect, useState } from 'react'
import { listOnMe } from '../api'
import BankBadge, { BANK_NAMES } from './BankBadge'

// Your cards, fetched once for every picker on the page
let mine = null
const loadMine = () => (mine ||= listOnMe().then((r) => r.data.cards || []).catch(() => { mine = null; return [] }))

/**
 * Pick the card a loan went out on: your own cards first (with their last 4),
 * then any bank. onPick({ bank, last4 }) or onPick(null) for "No card".
 */
export default function CardPicker({ hasCard, onPick, onCancel, error }) {
  const [cards, setCards] = useState(null)
  useEffect(() => { loadMine().then(setCards) }, [])
  return (
    <div className="bg-white border border-amber-200 p-2 space-y-2" onClick={(e) => e.stopPropagation()}>
      <p className="text-[10px] font-bold text-gray-500">Which card did it go out on?</p>
      {cards === null ? <p className="text-[10px] text-gray-400">Loading…</p> : cards.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {cards.map((c) => (
            <button key={c.id} type="button" onClick={() => onPick({ bank: c.bank, last4: c.last4 || null })} title={c.name}>
              <BankBadge card={c} size="md" />
            </button>
          ))}
        </div>
      )}
      <p className="text-[10px] font-bold text-gray-500">{cards?.length ? 'Or just the bank' : 'The bank'}</p>
      <div className="flex flex-wrap gap-1.5">
        {BANK_NAMES.map((b) => (
          <button key={b} type="button" onClick={() => onPick({ bank: b, last4: null })} title={b}>
            <BankBadge card={{ bank: b, name: b }} size="md" />
          </button>
        ))}
      </div>
      {error && <p className="text-[10px] text-red-600">{error}</p>}
      <div className="flex gap-3">
        {hasCard && <button type="button" onClick={() => onPick(null)} className="text-[11px] font-bold text-red-500">No card</button>}
        <button type="button" onClick={onCancel} className="text-[11px] font-bold text-gray-400">Cancel</button>
      </div>
    </div>
  )
}

// A loan's card: picked by hand, else the one its note names
export const cardLabel = (bank, last4) => ({ bank, last4: last4 || null, name: last4 ? `${bank} ••${last4}` : bank })
