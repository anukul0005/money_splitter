import { useEffect, useState } from 'react'
import { getFoodSuggestions } from '../api'

// Fetched once per app load and shared by every box.
let cache = null
const loadSuggestions = () => {
  if (!cache) cache = getFoodSuggestions().then((r) => r.data).catch(() => { cache = null; return { places: [], titles: [] } })
  return cache
}

/** A description box that suggests, as you type, the places and
 *  descriptions already used on food and drink expenses - so the same place
 *  is written the same way each time.
 *  "dinner at Pun" suggests places and fills in only the part after "at";
 *  anything else suggests whole descriptions and places and replaces it. */
export default function SuggestInput({ value, onChange, className = 'input', ...rest }) {
  const [data, setData] = useState({ places: [], titles: [] })
  const [focused, setFocused] = useState(false)
  useEffect(() => { let on = true; loadSuggestions().then((d) => on && setData(d)); return () => { on = false } }, [])

  const m = (value || '').match(/^(.*\b(?:at|from)\s+)(.*)$/i)
  const head = m ? m[1] : ''
  const token = (m ? m[2] : value || '').trim().toLowerCase()
  let list = []
  if (token.length >= 2) {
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
      .slice(0, 6)
  }
  const pick = (name) => onChange({ target: { value: m ? head + name : name } })

  return (
    <div className="relative">
      <input {...rest} className={className} value={value} autoComplete="off"
        onChange={onChange} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
      {focused && list.length > 0 && (
        <ul className="absolute z-30 left-0 right-0 mt-1 bg-white border border-amber-200 shadow-lg max-h-56 overflow-y-auto">
          {list.map((x) => (
            <li key={x.name}>
              {/* mousedown, so the box keeps focus and the tap lands */}
              <button type="button" onMouseDown={(e) => { e.preventDefault(); pick(x.name) }}
                className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-amber-50 border-b border-amber-50">
                <span className="flex-1 min-w-0 truncate text-gray-800">{x.name}</span>
                <span className="text-[10px] text-gray-400 flex-shrink-0">{x.n}×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
