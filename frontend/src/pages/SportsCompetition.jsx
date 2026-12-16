import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Badge, LOADERS, SPORTS, Star, fits, readFav, saveFav, when } from './Sports'

/**
 * /sports/competition?key=… - one competition from Championships, on a page
 * of its own: its matches live now and coming up (the time chosen there
 * first), each opening its match page. Reloads every 30 seconds.
 */
export default function SportsCompetition() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const key = params.get('key') || ''
  const sport = key.split('|')[0]
  const within = /^\d+$/.test(params.get('within') || '') ? Number(params.get('within')) : (params.get('within') || 'all')
  const [raw, setRaw] = useState(null)
  const [err, setErr] = useState(false)
  const [fav, setFav] = useState(readFav)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const L = LOADERS[sport]
    if (!L) return undefined
    let alive = true
    const load = () => { setNow(new Date()); L[0]().then((r) => { if (alive) { setRaw(r.data); setErr(false) } }).catch(() => { if (alive) setErr(true) }) }
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [sport])

  const row = raw ? LOADERS[sport][1](raw).find((r) => r.key === key) : null
  const [, icon, label] = SPORTS.find((s) => s[0] === sport) || []
  const live = (row?.matches || []).filter((m) => m.state === 'live')
  const soon = (row?.matches || []).filter((m) => fits(m, within, now)).sort((a, b) => a.start - b.start)
  const later = (row?.matches || []).filter((m) => m.state === 'upcoming' && !soon.includes(m)).sort((a, b) => (a.start || 0) - (b.start || 0))
  const toggleFav = () => setFav((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); saveFav(n); return n })
  const withinLabel = within === 'all' ? null : within === 'today' ? 'Today' : within === 'tomorrow' ? 'Tomorrow' : within === 'later' ? 'In 2+ days' : within < 60 ? `In ${within} minutes` : `In ${within / 60} hour${within === 60 ? '' : 's'}`

  const list = (title, ms) => ms.length > 0 && (
    <section>
      <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-2 px-1">{title} · {ms.length}</p>
      <div className="space-y-2">
        {ms.map((m) => (
          <button key={m.id} onClick={() => nav(m.link)}
            className="card w-full flex items-center gap-3 py-3 text-left border-2 border-amber-200 hover:border-brand-400 active:bg-amber-50">
            <span className={`w-20 shrink-0 text-[11px] font-bold leading-tight ${m.state === 'live' ? 'text-red-600' : 'text-gray-500'}`}>
              {m.state === 'live' ? '● LIVE' : when(m.start)}
            </span>
            <span className="flex-1 min-w-0 text-sm text-gray-900 leading-snug">
              {[[m.a, m.sa], [m.b, m.sb]].map(([n, s], i) => (
                <span key={i} className="flex items-baseline gap-2">
                  <span className="flex-1 min-w-0 truncate font-semibold">{n || 'TBD'}</span>
                  {s && <span className="shrink-0 text-xs font-bold tabular-nums text-gray-700">{s}</span>}
                </span>
              ))}
              {m.note && <span className="block truncate text-[11px] text-gray-400 mt-0.5">{m.note}</span>}
            </span>
            <span className="text-brand-500 shrink-0">›</span>
          </button>
        ))}
      </div>
    </section>
  )

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav('/sports')} className="text-xs font-bold text-gray-400 mb-2">← Championships</button>
        <div className="flex items-start gap-3">
          {row && <Badge row={row} size="w-12 h-12" />}
          <h1 className="flex-1 min-w-0 text-xl font-black tracking-tight leading-tight">{row?.name || 'Competition'}</h1>
          {row && <span className="pt-1"><Star on={fav.has(key)} onClick={toggleFav} /></span>}
        </div>
        <p className="text-xs text-gray-400 mt-1">{icon} {label}{row?.level ? ` · ${row.level}` : ''}{row?.tag ? ` · ${row.tag}` : ''}</p>
      </div>
      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-5">
        {!raw && !err && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}
        {err && !raw && <p className="text-sm text-red-600 text-center py-10">Couldn't reach {label || 'the scores'} just now.</p>}
        {raw && !row && <p className="text-sm text-gray-400 text-center py-10">No matches left in this competition.</p>}
        {row && (
          <>
            {list('Live now', live)}
            {list(withinLabel ? `Starting · ${withinLabel.toLowerCase()}` : 'Coming up', soon)}
            {withinLabel && list('Later', later)}
            {!live.length && !soon.length && !later.length && (
              <p className="text-sm text-gray-400 text-center py-10">Nothing live or still to play here.</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
