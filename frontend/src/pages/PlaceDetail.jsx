import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { getGPlace, getPlaceByName } from '../api'
import LoadingSpinner from '../components/LoadingSpinner'
import PlacesUsage from '../components/PlacesUsage'

const INR = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
const fmtDate = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '')
const PRICE = ['Free', 'Inexpensive', 'Moderate', 'Expensive', 'Very expensive']
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * /places/:pid - one Google place (backend routers/gplaces.py /place):
 * rating, price, hours, contact, and your own visits there - how often,
 * what it cost you, what you ordered. Details are saved for two weeks, so
 * opening a place again costs no Google call.
 *
 * /places/name/:name - a place from "Places I've eaten at": found on Google
 * by name and opened as above (?as=name keeps your visits matched by your
 * own name for it); when Google has no such place, your visits and the
 * price list's menu alone, with Google's nearest results to pick from.
 */
export default function PlaceDetail() {
  const { pid, name } = useParams()
  const asName = useSearchParams()[0].get('as') || ''
  const nav = useNavigate()
  const [p, setP] = useState(null)
  const [error, setError] = useState('')
  const [showHours, setShowHours] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const fail = (e) => setError(e.response?.data?.detail || 'Could not load this place')
  const load = (refresh) => getGPlace(pid, refresh, asName).then((r) => setP(r.data)).catch(fail)
  useEffect(() => {
    setP(null); setError('')
    if (pid) { load(false); return }
    getPlaceByName(name).then((r) => {
      if (r.data.place_id) nav(`/places/${encodeURIComponent(r.data.place_id)}?as=${encodeURIComponent(name)}`, { replace: true })
      else setP(r.data)
    }).catch(fail)
  }, [pid, name])

  if (error && !p) return (
    <div className="px-5 pt-10">
      <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
      <p className="text-sm text-red-600">{error}</p>
    </div>
  )
  if (!p) return <LoadingSpinner />

  const h = p.history || { visits: 0 }
  const today = DAYS[new Date().getDay()]
  const todayHours = (p.hours || []).find((x) => x.startsWith(today))
  const visits = showAll ? h.list || [] : (h.list || []).slice(0, 5)
  const fetched = p.fetched_at ? new Date(p.fetched_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : ''

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <h1 className="text-xl font-black tracking-tight break-words">{p.name}</h1>
        {p.address && <p className="text-xs text-gray-500 mt-1 break-words">{p.address}</p>}
      </div>

      <div className="px-5 mt-4 space-y-4 max-w-2xl">
        {/* Google's side - or, for a place Google doesn't know by this name, its nearest results */}
        {!p.place_id ? (
          <div className="card">
            <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">On Google</p>
            {p.candidates?.length ? (
              <>
                <p className="text-[11px] text-gray-500 mt-1">No place called this on Google. Is it one of these?</p>
                <div className="mt-2 space-y-1.5">
                  {p.candidates.map((c) => (
                    <button key={c.place_id} onClick={() => nav(`/places/${encodeURIComponent(c.place_id)}?as=${encodeURIComponent(p.name)}`)}
                      className="w-full text-left">
                      <p className="text-xs font-bold text-gray-800">{c.name}</p>
                      <p className="text-[10px] text-gray-400 truncate">{c.address}</p>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-[11px] text-gray-500 mt-1">Not found on Google - a stall or a small place, likely.</p>
            )}
          </div>
        ) : (
        <div className="card space-y-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {p.rating != null && (
              <span className="text-lg font-black text-gray-900">★ {p.rating}
                <span className="text-[11px] font-normal text-gray-500"> ({Number(p.ratings || 0).toLocaleString('en-IN')} ratings)</span>
              </span>
            )}
            {p.price_level != null && <span className="text-xs font-bold text-gray-600">{'₹'.repeat(Math.max(p.price_level, 1))} · {PRICE[p.price_level]}</span>}
            {p.type && <span className="text-xs text-gray-500">{p.type}</span>}
          </div>
          {(p.open_now != null || todayHours) && (
            <p className="text-xs">
              {p.open_now === true && <span className="font-bold text-green-700">Open now · </span>}
              {p.open_now === false && <span className="font-bold text-red-600">Closed now · </span>}
              <span className="text-gray-600">{todayHours ? `Today ${todayHours.slice(today.length + 1).trim()}` : ''}</span>
            </p>
          )}
          {p.hours?.length > 0 && (
            <div>
              <button onClick={() => setShowHours((s) => !s)} className="text-[11px] font-bold text-brand-600">
                {showHours ? 'Hide hours' : 'All hours'}
              </button>
              {showHours && (
                <ul className="mt-1 space-y-0.5">
                  {p.hours.map((x) => <li key={x} className={`text-[11px] ${x.startsWith(today) ? 'font-bold text-gray-900' : 'text-gray-600'}`}>{x}</li>)}
                </ul>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {p.maps_url && <a href={p.maps_url} target="_blank" rel="noreferrer" className="px-3 py-1.5 text-xs font-bold bg-brand-500 text-white">Open in Maps</a>}
            {p.phone && <a href={`tel:${p.phone.replace(/\s/g, '')}`} className="px-3 py-1.5 text-xs font-bold border border-amber-200 bg-amber-50 text-gray-700">Call {p.phone}</a>}
            {p.website && <a href={p.website} target="_blank" rel="noreferrer" className="px-3 py-1.5 text-xs font-bold border border-amber-200 bg-amber-50 text-gray-700">Website</a>}
          </div>
          <p className="text-[10px] text-gray-400">
            From Google{fetched ? `, ${fetched}` : ''}{p.from_cache ? ' · saved copy, no Google call' : ''}
            {' · '}
            <button disabled={refreshing} onClick={() => { setRefreshing(true); load(true).finally(() => setRefreshing(false)) }}
              className="font-bold text-brand-600">{refreshing ? 'Refreshing…' : 'Refresh'}</button>
          </p>
        </div>
        )}

        {/* Yours */}
        <div className="card">
          <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">You here</p>
          {h.visits === 0 ? (
            <p className="text-sm text-gray-500 mt-1">No visits in your expenses yet. Add one with the place's name in the description and it shows here.</p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2 mt-2">
                <div><p className="text-lg font-black text-gray-900">{h.visits}×</p><p className="text-[10px] text-gray-500">visits</p></div>
                <div><p className="text-lg font-black text-brand-600">{INR(h.avg_per_head)}</p><p className="text-[10px] text-gray-500">avg per person</p></div>
                <div><p className="text-lg font-black text-gray-900">{INR(h.spent_share)}</p><p className="text-[10px] text-gray-500">your share, all visits</p></div>
              </div>
              <p className="text-[11px] text-gray-500 mt-2">
                Last {fmtDate(h.last_visit)}{h.first_visit && h.first_visit !== h.last_visit ? ` · first ${fmtDate(h.first_visit)}` : ''} · avg bill {INR(h.avg_bill)}
              </p>

              {h.ordered?.length > 0 && (
                <div className="mt-3">
                  <p className="text-[11px] font-bold text-gray-700">What you've ordered</p>
                  <div className="flex flex-wrap gap-1.5 mt-1">
                    {h.ordered.map((o) => (
                      <span key={o.item} className="px-2 py-0.5 text-[11px] bg-amber-50 border border-amber-200 text-gray-700">
                        {o.item}{o.times > 1 ? <b className="text-gray-900"> ×{o.times}</b> : ''}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-3 pt-2 border-t border-amber-100 space-y-1.5">
                {visits.map((v) => (
                  <button key={v.id} onClick={() => nav(`/groups/${v.group_id}`)} className="w-full text-left flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-gray-800 break-words">{v.title || 'No description'}</p>
                      <p className="text-[10px] text-gray-400">{fmtDate(v.date)} · {v.group}</p>
                    </div>
                    <p className="text-xs font-bold text-gray-900 shrink-0">
                      {INR(v.amount)}{v.per_head !== v.amount && <span className="font-normal text-gray-400"> · {INR(v.per_head)} each</span>}
                    </p>
                  </button>
                ))}
                {(h.list?.length || 0) > 5 && (
                  <button onClick={() => setShowAll((s) => !s)} className="text-[11px] font-bold text-brand-600">
                    {showAll ? 'Show fewer' : `All ${h.list.length} visits`}
                  </button>
                )}
              </div>
              <p className="text-[10px] text-gray-400 mt-2">Matched by name across your expenses, so it covers every branch.</p>
            </>
          )}
        </div>

        {p.menu && <MenuCard menu={p.menu} />}

        {p.usage && <PlacesUsage usage={p.usage} />}
      </div>
    </div>
  )
}

/** The price list's menu for this place, by the menu's own sections, with
 *  a search and a veg-only switch - shown whenever the place is in the list. */
function MenuCard({ menu }) {
  const [q, setQ] = useState('')
  const [veg, setVeg] = useState(false)
  const [open, setOpen] = useState(() => new Set([menu.sections[0]?.name]))
  const term = q.trim().toLowerCase()
  const sections = menu.sections
    .map((s) => ({ ...s, items: s.items.filter((i) => (!veg || i.veg) && (!term || i.name.toLowerCase().includes(term))) }))
    .filter((s) => s.items.length)
  const toggle = (n) => setOpen((o) => { const x = new Set(o); x.has(n) ? x.delete(n) : x.add(n); return x })
  const src = menu.sources?.[0]
  return (
    <div className="card">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">Menu</p>
        <p className="text-[10px] text-gray-400">{menu.count} item{menu.count === 1 ? '' : 's'}</p>
      </div>
      <p className="text-[11px] text-gray-500 mt-0.5">
        {menu.place}, {menu.area}{menu.same_branch ? '' : ` - prices from that branch, this one may differ`}
      </p>
      <div className="flex items-center gap-2 mt-2">
        <input className="input !py-1.5 text-xs flex-1 min-w-0" placeholder="Search the menu" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" onClick={() => setVeg((v) => !v)}
          className={`px-2.5 py-1.5 text-[11px] font-bold border shrink-0 ${veg ? 'bg-green-600 text-white border-green-600' : 'bg-white text-gray-600 border-gray-200'}`}>
          Veg only
        </button>
      </div>
      <div className="mt-2 divide-y divide-amber-100">
        {sections.map((s) => {
          const shown = term || open.has(s.name)
          return (
            <div key={s.name}>
              <button type="button" onClick={() => toggle(s.name)} className="w-full flex items-center justify-between py-2 text-left">
                <span className="text-[12px] font-bold text-gray-800">{s.name} <span className="font-normal text-gray-400">· {s.items.length}</span></span>
                <span className="text-gray-400 text-xs">{shown ? '▴' : '▾'}</span>
              </button>
              {shown && (
                <table className="w-full text-[11px] mb-2">
                  <tbody>
                    {s.items.map((i) => (
                      <tr key={i.name} className="border-t border-gray-50">
                        <td className="py-1 pr-2 w-4 align-top">
                          <span className={`inline-block w-2.5 h-2.5 border mt-0.5 ${i.veg ? 'border-green-600' : 'border-red-600'} relative`}>
                            <span className={`absolute inset-[2px] rounded-full ${i.veg ? 'bg-green-600' : 'bg-red-600'}`} />
                          </span>
                        </td>
                        <td className="py-1 pr-2 text-gray-800">
                          {i.name}
                          {i.note && <span className="block text-[10px] text-gray-400 leading-snug">{i.note}</span>}
                        </td>
                        <td className="py-1 text-right font-bold tabular-nums whitespace-nowrap">
                          {INR(i.price)}{i.price_max && i.price_max !== i.price ? `–${INR(i.price_max)}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )
        })}
        {sections.length === 0 && <p className="text-xs text-gray-400 py-3">Nothing on the menu matches.</p>}
      </div>
      {src && (
        <p className="text-[10px] text-gray-400 mt-2">
          Prices from <a href={src.url} target="_blank" rel="noreferrer" className="underline">{src.note || 'the source'}</a>{src.as_of ? `, ${src.as_of}` : ''}.
        </p>
      )}
    </div>
  )
}
