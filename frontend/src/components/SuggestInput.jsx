import { useEffect, useState } from 'react'
import { getFoodSuggestions } from '../api'

// Fetched once per app load and shared by every box.
let cache = null
const loadSuggestions = () => {
  if (!cache) cache = getFoodSuggestions().then((r) => r.data).catch(() => { cache = null; return { places: [], titles: [] } })
  return cache
}

/** What to suggest for `value`: [list, pick]. pick(name) gives the new text.
 *  placesOnly (the chat box, a whole sentence): only a place after "at" /
 *  "from" is completed, and the rest of the sentence kept. */
export function useFoodSuggestions(value, { placesOnly = false } = {}) {
  const [data, setData] = useState({ places: [], titles: [] })
  useEffect(() => { let on = true; loadSuggestions().then((d) => on && setData(d)); return () => { on = false } }, [])
  const m = (value || '').match(/^([\s\S]*\b(?:at|from)\s+)(.*)$/i)
  const head = m ? m[1] : ''
  const token = (m ? m[2] : placesOnly ? '' : value || '').trim().toLowerCase()
  let list = []
  // from the first letter; every letter more narrows it (matched anywhere in the name)
  if (token.length >= 1) {
    const pool = m ? data.places : [...data.places, ...data.titles]
    const seen = new Set()
    list = pool
      .filter((x) => {
        const k = x.name.toLowerCase()
        if (seen.has(k) || k === token || !k.includes(token)) return false
        seen.add(k)
        return true
      })
      .sort((a, b) => (b.name.toLowerCase().startsWith(token) - a.name.toLowerCase().startsWith(token)) || b.n - a.n)
      .slice(0, 8)
  }
  return [list, (name) => (m ? head + name : name)]
}

/** The list itself - tapped with mousedown, so the box keeps focus. */
export function SuggestList({ list, onPick, className = '' }) {
  if (!list.length) return null
  return (
    <ul className={`absolute z-30 left-0 right-0 bg-white border border-amber-200 shadow-lg max-h-56 overflow-y-auto ${className}`}>
      {list.map((x) => (
        <li key={x.name}>
          <button type="button" onMouseDown={(e) => { e.preventDefault(); onPick(x.name) }}
            className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-amber-50 border-b border-amber-50">
            <span className="flex-1 min-w-0 truncate text-gray-800">{x.name}</span>
            <span className="text-[10px] text-gray-400 flex-shrink-0">{x.n}×</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** A description box that suggests, as you type, the places and
 *  descriptions already used on food and drink expenses - so the same place
 *  is written the same way each time.
 *  "dinner at Pun" suggests places and fills in only the part after "at";
 *  anything else suggests whole descriptions and places and replaces it. */
export default function SuggestInput({ value, onChange, className = 'input', ...rest }) {
  const [focused, setFocused] = useState(false)
  const [list, pick] = useFoodSuggestions(value)
  return (
    <div className="relative">
      <input {...rest} className={className} value={value} autoComplete="off"
        onChange={onChange} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
      {focused && <SuggestList list={list} className="mt-1" onPick={(n) => onChange({ target: { value: pick(n) } })} />}
    </div>
  )
}
