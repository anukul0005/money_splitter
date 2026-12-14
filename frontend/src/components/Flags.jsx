import { useState } from 'react'
import { flagUrl } from '../utils/flags'

/** A side's badge on a match page's dark header: its country's flag in a
 *  square - or its code, when there's no flag. */
export function Crest({ code, name, size = 'w-16 h-12 text-sm' }) {
  const [bad, setBad] = useState(false)
  const url = flagUrl(code, name)
  return (
    <span className={`${size} rounded-md bg-white/10 border-2 border-white/30 flex items-center justify-center font-black tracking-wider shrink-0 overflow-hidden`}>
      {url && !bad ? <img src={url} alt={code || ''} className="w-full h-full object-cover" onError={() => setBad(true)} />
        : code || (name || '?').slice(0, 3).toUpperCase()}
    </span>
  )
}

/** A small flag beside a code or name, in the cards and lists. */
export function TeamFlag({ code, name, className = 'w-5 h-3.5' }) {
  const [bad, setBad] = useState(false)
  const url = flagUrl(code, name)
  if (!url || bad) return null
  return <img src={url} alt="" className={`${className} object-cover inline-block shrink-0 border border-gray-200`} onError={() => setBad(true)} />
}
