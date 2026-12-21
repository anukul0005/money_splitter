import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getFoodMeta, getFoodRecommendation, getFriends, searchFood, listPlaceNames, understandRecommend } from '../api'
import { cachedPlaces, loadMyPlaces } from '../components/myPlacesCache'

import Dropdown from '../components/Dropdown'
import LoadingSpinner from '../components/LoadingSpinner'
import PeoplePicker from '../components/PeoplePicker'
import PlaceEditForm from '../components/PlaceEditForm'
import RecommendTabs from '../components/RecommendTabs'
import GooglePlacesSearch from '../components/GooglePlacesSearch'
import AskBox from '../components/AskBox'
import { hasFullAccess, useUser } from '../UserContext'

// A missing number renders as a dash, never as "₹NaN" — see the note in
// Recommend.jsx. Number(undefined) is NaN and went straight onto the card.
const INR = (n) => {
  const v = Number(n)
  return Number.isFinite(v)
    ? `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
    : '—'
}

// Shown if /food/meta can't be reached, so the form is never dead. The server
// is still the authority — a city with no real prices 404s on submit.
const FALLBACK_CITIES = ['Delhi', 'Gurugram', 'Noida']

// Long lists are shown seven deep and the rest folded away — same as drinks.
const TOP_N = 7

// dd-mm-yy. ISO on the wire because it sorts; this is how it is read here.
const fmtDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '')
  return m ? `${m[3]}-${m[2]}-${m[1].slice(2)}` : ''
}

// A restaurant bill moves in hundreds, so the drinks slider's ₹60 minimum span
// would let through a range that matches nothing. Mirrors the server's rule.
const MIN_SPAN   = 200
const BUDGET_MAX = 10000
const BUDGET_STEP = 50

/**
 * Where to eat, for this many people, on this budget.
 *
 * The sister page to the drink recommender and grounded the same way: a cited
 * Delhi NCR price table plus what this exact set of people has actually spent
 * eating out together.
 *
 * Restaurants are priced in "cost for two" because that is the only food
 * number published consistently enough to tabulate — so every total here is
 * called an estimate, and the page says so rather than implying a quote.
 */
// Every place you've paid at, from the knowledge base - a summary that
// opens the full list (/food/places, pages/MyPlaces.jsx).
function YourPlaces() {
  const nav = useNavigate()
  const [places, setPlaces] = useState(cachedPlaces)
  useEffect(() => { loadMyPlaces().then(setPlaces).catch(() => setPlaces((p) => p || [])) }, [])
  if (places && places.length === 0) return null
  if (!places) {
    return (                      // first visit on this device: hold the space rather than pop in later
      <div className="card w-full animate-pulse">
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Places I've eaten at</p>
        <div className="h-3.5 w-40 bg-gray-100 rounded mt-2" />
        <div className="h-3 w-56 bg-gray-100 rounded mt-1.5" />
      </div>
    )
  }
  return (
    <button onClick={() => nav('/food/places')} className="card w-full text-left active:scale-[0.99] transition-transform">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">Places I've eaten at</p>
          <p className="text-sm font-bold text-gray-900 mt-1">{places.length} places, from your expenses</p>
          <p className="text-[11px] text-gray-500 mt-0.5 truncate">{places.slice(0, 4).map((p) => p.name).join(' · ')}</p>
        </div>
        <span className="text-brand-500 text-lg font-bold shrink-0">›</span>
      </div>
    </button>
  )
}

export default function RecommendFood({ tab, setTab }) {
  const nav  = useNavigate()
  const user = useUser()

  const [meta, setMeta]       = useState(null)
  const [friends, setFriends] = useState([])
  const [city, setCity]       = useState('')
  // Held as a string while typing: as a number, clearing the field gave
  // parseInt('') -> 0 and the box refilled itself with a 0 you had to delete.
  const [people, setPeople]   = useState('2')
  const [budgetMin, setBudgetMin] = useState(800)
  const [budgetMax, setBudgetMax] = useState(2000)
  const [cuisine, setCuisine] = useState('any')
  const [kind, setKind]       = useState('any')
  const [veg, setVeg]         = useState(false)
  const [withWho, setWithWho] = useState([])
  const [result, setResult]   = useState(null)
  const [error, setError]     = useState('')
  const [busy, setBusy]       = useState(false)
  // The settings themselves, folded under the chat box - "Edit details" opens them
  const [showForm, setShowForm] = useState(false)
  // Which card's form is open, keyed by the card. `'new'` opens the
  // standalone add form. Only one is ever open at a time.
  const [editing, setEditing] = useState(null)
  const [showAllPicks, setShowAllPicks] = useState(false)
  const [showAllStreet, setShowAllStreet] = useState(false)
  // Finding a specific restaurant is a different question from being
  // recommended one - it needs no budget and no head count, so it gets its
  // own box rather than being folded into the budget-ranked picks above.
  const [query, setQuery]           = useState('')
  const [searchBusy, setSearchBusy] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [searchResult, setSearchResult] = useState(null)
  // Independent of the City field above, and defaults to every city at once
  // for the same reason the drink search defaults to every state: "is there
  // a Karim's" has no natural single city to assume, unlike "where should I
  // eat", which cannot mean anything without one.
  const [searchCity, setSearchCity] = useState('')
  const [nameOptions, setNameOptions] = useState([])
  const [showSuggestions, setShowSuggestions] = useState(false)

  // Two independent calls, loaded independently, so a failure in either says
  // which one broke instead of leaving an empty form with a generic message.
  // Pulled out of the effect so it can be called again after somebody adds a
  // place: a brand-new city has to appear in the selector straight away.
  const loadMeta = () =>
    getFoodMeta()
      .then((m) => {
        // A misrouted /api can return the SPA's index.html with a 200, which
        // axios hands over as a string. Anything not shaped like meta is a
        // failure, not an empty form.
        const cities = m.data?.cities
        if (!Array.isArray(cities) || cities.length === 0) {
          throw Object.assign(new Error('bad meta'), { badShape: true })
        }
        setMeta(m.data)
        setCity((cur) => cur || cities[0])
      })
      .catch((err) => {
        const code = err.response?.status
        setMeta({ cities: FALLBACK_CITIES, cuisines: [], kinds: [], sources: {} })
        setCity((cur) => cur || FALLBACK_CITIES[0])
        setError(
          err.badShape
            ? 'The API returned the web page instead of data — VITE_API_URL is probably not pointing at the backend.'
            : code === 404
              ? 'The backend is running an older build without the food recommender — redeploy it.'
              : `Could not load restaurant prices (${code || 'network error'}).`
        )
      })

  useEffect(() => {
    loadMeta()
    getFriends(user?.name)
      .then((f) => setFriends(f.data.map((x) => x.name)))
      .catch(() => setFriends([]))
  }, [user?.name])

  // Re-fetched whenever the searched city changes. An empty city already
  // means "every place, every city" on the server, so "All cities" needs no
  // special case here. A failed fetch just leaves search without
  // suggestions - typing and pressing Search still works either way.
  useEffect(() => {
    listPlaceNames(searchCity).then((r) => setNameOptions(r.data)).catch(() => setNameOptions([]))
  }, [searchCity])

  const peopleN = Math.max(1, parseInt(people, 10) || 0)
  const loN = budgetMin
  const hiN = budgetMax
  const canRun = city && peopleN >= 1 && hiN - loN >= MIN_SPAN
  const canSearch = query.trim().length >= 2

  // Suggestions as you type, ranked the same way the drink search's are:
  // starts-with first, then anywhere it appears, capped at eight.
  const qLower = query.trim().toLowerCase()
  const suggestions = qLower.length === 0 ? [] : nameOptions
    .filter((p) => p.name.toLowerCase().includes(qLower))
    .sort((a, b) => {
      const aStarts = a.name.toLowerCase().startsWith(qLower)
      const bStarts = b.name.toLowerCase().startsWith(qLower)
      if (aStarts !== bStarts) return aStarts ? -1 : 1
      return a.name.length - b.name.length
    })
    .slice(0, 8)

  // Dragging either thumb pushes the other rather than crossing it, so the
  // minimum span holds without ever refusing the drag.
  const dragLo = (v) => {
    const lo = Math.min(v, BUDGET_MAX - MIN_SPAN)
    setBudgetMin(lo)
    setBudgetMax((hi) => Math.max(hi, lo + MIN_SPAN))
  }
  const dragHi = (v) => {
    const hi = Math.max(v, MIN_SPAN)
    setBudgetMax(hi)
    setBudgetMin((lo) => Math.min(lo, hi - MIN_SPAN))
  }
  const asPct = (v) => (v / BUDGET_MAX) * 100

  // People at the table = you + everyone picked, unless you override the
  // count. PeoplePicker hands back the whole next list, not one name to
  // toggle.
  const setPeopleWith = (next) => {
    setWithWho(next)
    setPeople(String(next.length + 1))
  }

  // Only cuisines this city actually has rows for. Offering "Seafood" in a
  // city with no seafood row is a filter that can only return nothing.
  const cuisineList = meta?.cuisines_by_city?.[city] ?? meta?.cuisines ?? []

  // Changing city can strip the cuisine out from under the filter, which
  // otherwise silently returns nothing for a choice no longer on offer.
  useEffect(() => {
    if (cuisine !== 'any' && cuisineList.length && !cuisineList.includes(cuisine)) {
      setCuisine('any')
    }
  }, [city, cuisine, cuisineList])

  // `over`: settings the chat box just set - state updates haven't landed yet
  const run = async (over = {}) => {
    setError(''); setBusy(true)
    setShowAllPicks(false); setShowAllStreet(false)
    try {
      const r = await getFoodRecommendation({
        city: over.city || city,
        people: over.people ?? peopleN, budget_min: over.lo ?? loN, budget_max: over.hi ?? hiN,
        cuisine: over.cuisine ?? cuisine, kind: over.kind ?? kind, veg: over.veg ?? veg,
        names: (over.withWho ?? withWho).join(','),
      })
      setResult(r.data)
    } catch (err) {
      const code = err.response?.status
      setError(
        err.response?.data?.detail ||
        (code === 404
          ? 'The server does not have the food recommender yet — redeploy the backend.'
          : `Could not work that out (${code || 'network error'}).`)
      )
      setResult(null)
    } finally { setBusy(false) }
  }

  // City is search's own - searchCity, defaulting to every city - not the
  // recommender's City field above. Cuisine, kind and veg are shared, since
  // narrowing a search inside filters already ticked is what people expect.
  const runSearch = async (over = {}) => {
    // Picking a suggestion passes the name straight through rather than
    // relying on the query box's state, which setQuery() just started
    // updating but hasn't actually applied in this same tick yet.
    const q = (over.q ?? query).trim()
    if (q.length < 2) { setSearchError('Type at least 2 letters to search'); return }
    setSearchError(''); setSearchBusy(true)
    try {
      const r = await searchFood({
        city: over.city ?? searchCity, q, cuisine, kind, veg,
      })
      setSearchResult(r.data)
    } catch (err) {
      setSearchError(
        err.response?.data?.detail || `Could not search (${err.response?.status || 'network error'}).`
      )
      setSearchResult(null)
    } finally { setSearchBusy(false) }
  }

  // The chat box: a recommendation fills the settings and runs; a place by
  // name is looked up in the listings (and searched below)
  const askFood = async (text) => {
    const { data: a } = await understandRecommend({
      text, mode: 'food', places: meta?.cities ?? [], friends,
      cuisines: meta?.cuisines ?? [], kinds: meta?.kinds ?? [],
    })
    if (a.intent === 'lookup') {
      setQuery(a.q); setSearchCity(a.where || '')
      runSearch({ q: a.q, city: a.where || '' })
      setTimeout(() => document.getElementById('place-search')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 600)
      return a.answer || a.reply
    }
    const over = {}
    if (a.where) { setCity(a.where); over.city = a.where }
    if (a.with?.length) { setWithWho(a.with); over.withWho = a.with }
    const ppl = a.people || (a.with?.length ? a.with.length + 1 : null)
    if (ppl) { setPeople(String(ppl)); over.people = ppl }
    if (a.budget_min || a.budget_max) {
      let lo = a.budget_min ?? Math.max(0, Math.round((a.budget_max * 0.5) / BUDGET_STEP) * BUDGET_STEP)
      let hi = a.budget_max ?? Math.min(BUDGET_MAX, lo * 1.5)
      lo = Math.min(lo, BUDGET_MAX - MIN_SPAN); hi = Math.max(Math.min(hi, BUDGET_MAX), lo + MIN_SPAN)
      setBudgetMin(lo); setBudgetMax(hi); over.lo = lo; over.hi = hi
    }
    if (a.cuisine) { setCuisine(a.cuisine); over.cuisine = a.cuisine }
    if (a.kind) { setKind(a.kind); over.kind = a.kind }
    if (a.veg) { setVeg(true); over.veg = true }
    await run(over)
    setTimeout(() => document.getElementById('food-results')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300)
    return `${a.reply || 'Here you go.'}\nPlaces below ↓`
  }

  if (!meta) return <LoadingSpinner />

  const hist = result?.history

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <h1 className="text-xl font-black tracking-tight">Where to eat</h1>
        <p className="text-xs text-gray-400 mt-1">
          Delhi NCR, priced for your table and what you actually order
        </p>
        <RecommendTabs tab={tab} setTab={setTab} />
      </div>

      <div className="px-5 mt-4 space-y-4 max-w-2xl">
        <YourPlaces />

        {/* Ask in words - or open the details below */}
        <AskBox title="Where do you want to eat?" ask={askFood} busy={busy}
          placeholder="Veg dinner for 4 around ₹2,000 in Delhi - or: is Nutriobox expensive?"
          ideas={[
            ['Suggest ', 'a veg dinner for 4 around ₹2,000'],
            ['Somewhere ', 'North Indian in Gurgaon for 2, under ₹1,500'],
            ['Is ', 'Nutriobox expensive?'],
            ['Street food ', 'for 3 of us, about ₹600'],
          ]} />

        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-gray-500 min-w-0">
            {[city, `${peopleN} ${peopleN === 1 ? 'person' : 'people'}`, `${INR(loN)}–${INR(hiN)}`,
              cuisine !== 'any' ? cuisine : null, kind !== 'any' ? (meta?.kinds ?? []).find((k) => k.value === kind)?.name : null,
              veg ? 'pure veg' : null, withWho.length ? `with ${withWho.join(', ')}` : null].filter(Boolean).join(' · ')}
          </span>
          <button onClick={() => setShowForm((s) => !s)} className="font-bold text-brand-600 flex-shrink-0">
            {showForm ? 'Hide details ▴' : 'Edit details ▾'}
          </button>
        </div>

        {showForm && <div className="card space-y-3">
          {/* Same compact, inline layout as "Search a restaurant"'s own city
              picker below - one look for every picker of a value on this
              page. */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <label className="label mb-0">City</label>
              <Dropdown
                className="text-xs py-1"
                value={city}
                onChange={setCity}
                options={(meta?.cities ?? []).map((c) => ({ value: c, label: c }))}
              />
            </div>
            <p className="text-[10px] text-gray-400 mt-1">
              Only cities with published prices we could source are listed.
              Restaurant prices are per city and are never borrowed from the
              city next door.
            </p>
          </div>

          <div>
            <label className="label">Eating with</label>
            {/* A type-ahead, not a button per friend - see PeoplePicker's
                own docstring. */}
            <PeoplePicker
              options={friends}
              selected={withWho}
              onChange={setPeopleWith}
              placeholder="Type a name…"
            />
          </div>

          <div>
            <label className="label">People</label>
            <input
              className="input font-bold" type="number" min="1" max="30"
              inputMode="numeric"
              value={people}
              onChange={(e) => setPeople(e.target.value)}
              onBlur={() => setPeople((v) => (parseInt(v, 10) > 0 ? String(parseInt(v, 10)) : '1'))}
            />
          </div>

          {/* A range, not a ceiling — "around 1500" is what people mean. */}
          <div>
            <label className="label">Budget for the table</label>
            <div className="rangepair">
              <span className="track" />
              <span
                className="fill"
                style={{ left: `${asPct(loN)}%`, right: `${100 - asPct(hiN)}%` }}
              />
              <input
                type="range" min={0} max={BUDGET_MAX} step={BUDGET_STEP}
                value={loN}
                aria-label="Minimum budget"
                onChange={(e) => dragLo(Number(e.target.value))}
              />
              <input
                type="range" min={0} max={BUDGET_MAX} step={BUDGET_STEP}
                value={hiN}
                aria-label="Maximum budget"
                onChange={(e) => dragHi(Number(e.target.value))}
              />
            </div>
            <div className="flex items-baseline justify-between mt-1">
              <p className="text-sm font-black text-gray-900">
                {INR(loN)} – {INR(hiN)}
              </p>
              <p className="text-[10px] text-gray-400">
                {INR(Math.round(loN / peopleN))}–{INR(Math.round(hiN / peopleN))} a head
              </p>
            </div>
          </div>

          {/* Side by side rather than one full-width row each - too narrow a
              column to lay the label and select on one line the way the
              single-column pickers above do, so these keep the label-above
              shape but match the same small text every other picker on this
              page now uses. */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Cuisine</label>
              <Dropdown
                value={cuisine}
                onChange={setCuisine}
                options={[{ value: 'any', label: 'Anything' }, ...cuisineList.map((c) => ({ value: c, label: c }))]}
              />
            </div>
            <div>
              <label className="label">Kind of place</label>
              <Dropdown
                value={kind}
                onChange={setKind}
                options={[{ value: 'any', label: 'Anywhere' }, ...(meta?.kinds ?? []).map((k) => ({ value: k.value, label: k.name }))]}
              />
            </div>
          </div>

          {/* Pure-veg is a property of the restaurant, not the diner: this
              narrows to places with no meat on the menu at all, which is a
              much stronger claim than "has veg options". */}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox" className="accent-brand-400"
              checked={veg} onChange={(e) => setVeg(e.target.checked)}
            />
            <span className="text-xs font-bold text-gray-600">Pure veg places only</span>
          </label>

          <button onClick={run} className="btn-primary" disabled={busy || !canRun}>
            {busy ? 'Working it out…' : 'Recommend'}
          </button>

          {/* Adding a place should not require running a search first. If you
              already know the listings are missing somewhere, the moment to
              say so is now. */}
          {editing === 'new-pre' ? (
            <PlaceEditForm
              city={city}
              cities={meta?.cities ?? []}
              cuisines={cuisineList}
              kinds={meta?.kinds ?? []}
              initial={{ city, kind: 'dine-in' }}
              onCancel={() => setEditing(null)}
              onDone={(saved) => {
                setEditing(null)
                loadMeta()
                if (saved?.city && saved.city !== city) setCity(saved.city)
                if (result) run({ city: saved?.city })
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditing('new-pre')}
              className="text-[11px] font-bold text-gray-400 hover:text-brand-600"
            >
              + Add a place we don&apos;t have
            </button>
          )}
        </div>}

        {/* Checking a specific restaurant rather than browsing for one - a
            different question from the budget-ranked picks below, so it gets
            its own box and its own results rather than being folded in. */}
        <div id="place-search" className="card space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="label mb-0">Search a restaurant</label>
            {/* Its own city, defaulting to every city at once - independent
                of the City field above, which has to pick one specific city
                for "where should I eat" to mean anything. */}
            <Dropdown
              className="text-xs py-1"
              value={searchCity}
              onChange={setSearchCity}
              options={[
                { value: '', label: 'All cities' },
                ...(meta?.cities ?? []).map((c) => ({ value: c, label: c })),
              ]}
            />
          </div>
          <div className="relative">
            <button
              type="button" onClick={runSearch}
              disabled={searchBusy || !canSearch}
              aria-label="Search"
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 disabled:opacity-40"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
                   stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                <circle cx="11" cy="11" r="7" />
                <line x1="21" y1="21" x2="16.2" y2="16.2" />
              </svg>
            </button>
            <input
              className="input text-sm pl-10 py-3" value={query}
              placeholder="Search a restaurant — e.g. Karim's, Barbeque Nation"
              onChange={(e) => { setQuery(e.target.value); setShowSuggestions(true) }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              onKeyDown={(e) => { if (e.key === 'Enter') { setShowSuggestions(false); runSearch() } }}
            />

            {/* An in-app dropdown, not the browser's own <datalist> - that
                renders as the phone's own keyboard predictive-text bar on
                iOS rather than a list under the field, with no way to tap an
                option into the box. */}
            {showSuggestions && suggestions.length > 0 && (
              <ul className="absolute left-0 right-0 top-full mt-1 z-20 bg-white border border-amber-200 rounded-md shadow-lg overflow-hidden">
                {suggestions.map((p) => (
                  <li key={`${p.name}-${p.city}`}>
                    <button
                      type="button"
                      onMouseDown={() => {
                        setQuery(p.name)
                        setShowSuggestions(false)
                        runSearch({ q: p.name })
                      }}
                      className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-amber-50 border-b border-amber-50 last:border-0"
                    >
                      {p.name}
                      <span className="text-gray-400 font-normal"> · {p.city}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-[10px] text-gray-400 pl-1">
            {searchCity ? `Searches ${searchCity}` : 'Searches every city'} with whatever cuisine and kind filters are set above.
          </p>

          {searchError && (
            <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{searchError}</p>
          )}

          {searchResult && (
            <div className="space-y-2 pt-1">
              {searchResult.results.length === 0 ? (
                <p className="text-xs text-gray-400 text-center py-3">
                  Nothing called &quot;{searchResult.q}&quot; found{' '}
                  {searchResult.is_all ? 'in any city' : `in ${searchResult.city}`} with these filters.
                </p>
              ) : (
                <>
                  {searchResult.results.map((p, i) => (
                    <div key={`${p.name}-${p.city}-${i}`} className="rounded-md border border-amber-100 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-black text-gray-900 flex-1 min-w-0 break-words">
                          {p.name}
                          {p.veg_only && (
                            <span className="ml-1.5 badge bg-green-50 text-green-700 border border-green-200">
                              pure veg
                            </span>
                          )}
                        </p>
                        <p className="text-sm font-black text-brand-600 flex-shrink-0">
                          ~{INR(p.for_two_max ? (p.for_two + p.for_two_max) / 2 : p.for_two)}
                        </p>
                      </div>
                      <p className="text-[11px] font-bold text-gray-700 mt-0.5">
                        {p.area}
                        <span className="font-normal text-gray-400">
                          {' '}· {p.cuisines.join(', ')}
                          {p.kind !== 'dine-in' && ` · ${p.kind_name}`}
                          {/* Only worth saying in "All cities" mode, where a
                              search can turn up more than one city at once. */}
                          {searchResult.is_all && <> · <span className="font-bold">{p.city}</span></>}
                        </span>
                      </p>
                      <p className="text-[10px] text-gray-400 mt-0.5">
                        {p.for_two_max
                          ? `${INR(p.for_two)}–${INR(p.for_two_max)} for two`
                          : `${INR(p.for_two)} for two`}
                      </p>

                      {p.menu.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-amber-100 space-y-0.5">
                          {p.menu.map((d) => (
                            <div key={d.name} className="flex items-baseline gap-2">
                              <span className="text-[10px] text-gray-500 flex-1 min-w-0 break-words">{d.name}</span>
                              <span className="text-[10px] font-bold text-gray-600 flex-shrink-0">
                                {d.price_max ? `${INR(d.price)}–${INR(d.price_max)}` : INR(d.price)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => setEditing(editing === `s${i}` ? null : `s${i}`)}
                        className="text-[10px] font-bold text-gray-400 hover:text-brand-600 mt-1"
                      >
                        {editing === `s${i}` ? 'Close' : 'Prices changed? Fix it'}
                      </button>

                      {editing === `s${i}` && (
                        <PlaceEditForm
                          city={p.city}
                          cities={meta?.cities ?? []}
                          cuisines={meta?.cuisines_by_city?.[p.city] ?? meta?.cuisines ?? []}
                          kinds={meta?.kinds ?? []}
                          initial={{
                            name: p.name, city: p.city, area: p.area,
                            cuisines: p.cuisines, kind: p.kind,
                            veg_only: p.veg_only, for_two: p.for_two,
                          }}
                          onCancel={() => setEditing(null)}
                          onDone={() => {
                            setEditing(null)
                            loadMeta()
                            // Re-run with whatever searchCity already is,
                            // "All cities" included.
                            runSearch()
                          }}
                        />
                      )}
                    </div>
                  ))}
                  {searchResult.truncated && (
                    <p className="text-[10px] text-gray-400 text-center">
                      Showing the closest {searchResult.results.length} matches — narrow the search to see more precisely.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {/* Places and Food were two tabs; Google's search now sits here. */}
        <GooglePlacesSearch />

        {error && (
          <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{error}</p>
        )}

        {/* Only shown once somebody is named. Without that it is the caller's
            own eating across every group, which would read as "meals
            together" with nobody to have had them with. */}
        {hist?.scoped && (
          <div className="card">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">
              With {hist.with_names.join(', ')}
            </p>
            <p className="text-sm font-bold text-gray-900 mt-1">
              {hist.occasions === 0
                ? 'No meals recorded together yet'
                : `${hist.occasions} meals together · ${INR(hist.avg_per_occasion)} average`}
            </p>
            {hist.favourites.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {hist.favourites.map((c) => (
                  <span key={c} className="badge bg-amber-100 text-gray-700 border border-amber-200">
                    {c} ×{hist.cuisine_counts[c]}
                  </span>
                ))}
              </div>
            )}
            {hist.occasions > 0 && (
              <p className="text-[10px] text-gray-400 mt-2">
                Counted from expenses that name food. Grocery runs are left out —
                they say nothing about where you like to eat.
              </p>
            )}
          </div>
        )}

        {result && (
          <div id="food-results" className="space-y-2">
            <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
              {result.city} · {result.people} people · {INR(result.budget_min)}–{INR(result.budget_max)}
              {result.cuisine !== 'any' && ` · ${result.cuisine}`}
            </p>

            {result.picks.length === 0 && (
              <div className="card text-center py-6">
                <p className="text-sm text-gray-400">
                  {!result.cuisine_available
                    ? `No ${result.cuisine} places priced in ${result.city} yet.`
                    : `Nothing in ${result.city} works out between ${INR(result.budget_min)} and ${INR(result.budget_max)} for ${result.people}.`}
                </p>
                {/* Dead ends are the common case with a narrow range, so say
                    what a table this size actually costs here. */}
                {result.price_band && (
                  <p className="text-xs text-gray-500 mt-1.5">
                    A table for {result.people} runs{' '}
                    <span className="font-bold">
                      {INR(result.price_band.min)}–{INR(result.price_band.max)}
                    </span> here.
                  </p>
                )}
              </div>
            )}

            {(showAllPicks ? result.picks : result.picks.slice(0, TOP_N)).map((p, i) => (
              <div key={`${p.name}-${p.area}-${i}`} className="card p-3.5">
                {/* Full width and free to wrap: a name cut off halfway is no
                    use for telling one place from another. */}
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-black text-gray-900 flex-1 min-w-0 break-words">
                    {p.name}
                    {p.been_before && (
                      <span className="ml-1.5 text-[9px] font-bold text-brand-600 uppercase tracking-wider">
                        you&apos;ve been
                      </span>
                    )}
                  </p>
                  {p.veg_only && (
                    <span className="badge bg-green-50 text-green-700 border border-green-200 flex-shrink-0">
                      pure veg
                    </span>
                  )}
                  <p className="text-sm font-black text-brand-600 flex-shrink-0">
                    {/* A restaurant bill is never exact, so it is never
                        presented as one. */}
                    ~{INR(p.total)}
                  </p>
                </div>

                <p className="text-[11px] font-bold text-gray-700 mt-0.5">
                  {p.area}
                  <span className="font-normal text-gray-400">
                    {' '}· {p.cuisines.join(', ')}
                    {p.kind !== 'dine-in' && ` · ${p.kind_name}`}
                  </span>
                </p>

                <p className="text-[10px] text-gray-400 mt-0.5">
                  {INR(p.per_head)} a head ·{' '}
                  <span className="text-gray-500 font-semibold">
                    {p.for_two_max
                      ? `${INR(p.for_two)}–${INR(p.for_two_max)} for two`
                      : `${INR(p.for_two)} for two`}
                  </span>
                  {p.matched_cuisines.length > 0 &&
                    ` · you eat ${p.matched_cuisines.join(' & ')}`}
                </p>

                {/* When you were last there. A place you went on Friday is
                    not the same suggestion as one you haven't seen in a year. */}
                {p.last_visited && (
                  <p className="text-[10px] text-gray-400 mt-0.5">
                    Been on <span className="font-bold text-gray-500">{fmtDate(p.last_visited)}</span>
                  </p>
                )}

                {/* Real menu prices where we have them, so a pick is more than
                    a number. A sample, never a bill — we don't hold full
                    menus and a part-guessed total would read as a real one. */}
                {p.menu.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-amber-100 space-y-0.5">
                    {p.menu.map((d) => (
                      <div key={d.name} className="flex items-baseline gap-2">
                        {/* Dish names wrap rather than clip — half a dish name
                            doesn't tell you what you'd be ordering. */}
                        <span className="text-[10px] text-gray-500 flex-1 min-w-0 break-words">
                          {d.name}
                        </span>
                        <span className="text-[10px] font-bold text-gray-600 flex-shrink-0">
                          {d.price_max ? `${INR(d.price)}–${INR(d.price_max)}` : INR(d.price)}
                        </span>
                      </div>
                    ))}
                    <p className="text-[9px] text-gray-400 pt-0.5">
                      A few things off the menu — not the whole bill
                    </p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setEditing(editing === `p${i}` ? null : `p${i}`)}
                  className="text-[10px] font-bold text-gray-400 hover:text-brand-600 mt-1"
                >
                  {editing === `p${i}` ? 'Close' : 'Prices changed? Fix it'}
                </button>

                {editing === `p${i}` && (
                  <PlaceEditForm
                    city={result.city}
                    cities={meta?.cities ?? []}
                    cuisines={cuisineList}
                    kinds={meta?.kinds ?? []}
                    initial={{
                      name: p.name, city: result.city, area: p.area,
                      cuisines: p.cuisines, kind: p.kind,
                      veg_only: p.veg_only, for_two: p.for_two,
                    }}
                    onCancel={() => setEditing(null)}
                    onDone={(saved) => {
                      setEditing(null)
                      loadMeta()
                      if (saved?.city && saved.city !== city) setCity(saved.city)
                      run({ city: saved?.city })
                    }}
                  />
                )}
              </div>
            ))}

            {result.picks.length > TOP_N && (
              <button
                type="button"
                onClick={() => setShowAllPicks((v) => !v)}
                className="w-full card py-2 text-xs font-bold text-gray-500 hover:text-brand-600"
              >
                {showAllPicks
                  ? 'Show fewer'
                  : `Show ${result.picks.length - TOP_N} more in this range`}
              </button>
            )}

            {result.learned?.length > 0 && (
              <>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest pt-2">
                  From where you actually eat
                </p>
                {/* Straight out of the knowledge base: every food and drink
                    expense is embedded, and these are the ones whose typical
                    spend lands in this budget. The figure is spend, not a
                    shelf price — one expense can be a round for six or a
                    single bottle, and nothing here can tell which. */}
                {result.learned.map((x) => (
                  <div key={x.label} className="card p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-black text-gray-900 flex-1 min-w-0 break-words">
                        {x.label}
                        {x.matched_brand && (
                          <span className="ml-1.5 text-[9px] font-bold text-brand-600 uppercase tracking-wider">
                            in the listings
                          </span>
                        )}
                      </p>
                      <p className="text-sm font-black text-brand-600 flex-shrink-0">
                        {INR(x.avg_spend)}
                      </p>
                    </div>
                    <p className="text-[11px] font-bold text-gray-700 mt-0.5">
                      {x.times}{x.times === 1 ? ' visit' : ' visits'}
                      <span className="font-normal text-gray-400">
                        {' '}· you spent {INR(x.min_spend)}–{INR(x.max_spend)}
                      </span>
                    </p>
                    {x.last_had && (
                      <p className="text-[10px] text-gray-400 mt-0.5">
                        Last on <span className="font-bold text-gray-500">{fmtDate(x.last_had)}</span>
                      </p>
                    )}
                  </div>
                ))}
                <p className="text-[10px] text-gray-400 px-1">
                  Average spend on the occasions this came up — not a menu price, and it
                  covers whoever was eating.
                </p>
              </>
            )}

            {/* Everything you added for this city, folded away. It exists so an
                entry is never silently missing, not to sit between you and the
                results on every search. */}
            {result.your_places?.length > 0 && (
              <details className="card">
                <summary className="text-[10px] font-bold text-gray-400 uppercase tracking-widest cursor-pointer">
                  Places you added · {result.city} ({result.your_places.length})
                </summary>
                <div className="mt-1.5 space-y-1">
                  {result.your_places.map((e) => (
                    <div key={e.id} className="flex items-baseline gap-2">
                      <span className={`text-[11px] flex-1 min-w-0 break-words ${
                        e.shown ? 'font-bold text-gray-700' : 'text-gray-500'
                      }`}>
                        {e.name}
                        <span className="font-normal text-gray-400">
                          {e.area ? ` · ${e.area}` : ''}
                          {e.cuisines.length ? ` · ${e.cuisines.join(', ')}` : ''}
                          {` · ${e.kind_name}`}
                          {e.added_on ? ` · added ${fmtDate(e.added_on)}` : ''}
                        </span>
                        {!e.shown && (
                          <span className="block text-[10px] text-amber-700">
                            {e.reason}
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] font-black text-brand-600 flex-shrink-0">
                        ~{INR(e.total)}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {/* Somewhere no listing covers. Offered beside the results, since
                noticing a gap is exactly when someone will fill it. */}
            <div className="card">
              {editing === 'new' ? (
                <PlaceEditForm
                  city={result.city}
                  cities={meta?.cities ?? []}
                  cuisines={meta?.cuisines ?? []}
                  kinds={meta?.kinds ?? []}
                  initial={{ city: result.city, kind: 'dine-in' }}
                  onCancel={() => setEditing(null)}
                  onDone={(saved) => {
                      setEditing(null)
                      loadMeta()
                      if (saved?.city && saved.city !== city) setCity(saved.city)
                      run({ city: saved?.city })
                    }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing('new')}
                  className="text-xs font-bold text-gray-500 hover:text-brand-600"
                >
                  + Add a place we don&apos;t have
                </button>
              )}
            </div>

            {/* The small-budget answer. Street staples genuinely have no one
                address, so they are priced by the plate rather than by place. */}
            {result.street?.length > 0 && (
              <>
                <p className="text-xs font-bold text-gray-400 uppercase tracking-widest pt-2">
                  Or eat on the street
                </p>
                {(showAllStreet ? result.street : result.street.slice(0, TOP_N)).map((s) => (
                  <div key={s.name} className="card p-3.5">
                    <div className="flex items-baseline gap-2">
                      <p className="text-sm font-black text-gray-900 flex-1 min-w-0">{s.name}</p>
                      {s.veg && (
                        <span className="badge bg-green-50 text-green-700 border border-green-200 flex-shrink-0">
                          veg
                        </span>
                      )}
                      <p className="text-sm font-black text-brand-600 flex-shrink-0">~{INR(s.total)}</p>
                    </div>
                    <p className="text-[11px] font-bold text-gray-700 mt-0.5">
                      {s.plates} plates · two each
                      <span className="font-normal text-gray-400">
                        {' '}·{' '}
                        {s.price_max ? `${INR(s.price)}–${INR(s.price_max)}` : INR(s.price)} a plate
                      </span>
                    </p>
                    <p className="text-[10px] text-gray-400 mt-0.5">{INR(s.per_head)} a head</p>
                  </div>
                ))}
                {result.street.length > TOP_N && (
                  <button
                    type="button"
                    onClick={() => setShowAllStreet((v) => !v)}
                    className="w-full card py-2 text-xs font-bold text-gray-500 hover:text-brand-600"
                  >
                    {showAllStreet
                      ? 'Show fewer'
                      : `Show ${result.street.length - TOP_N} more`}
                  </button>
                )}
              </>
            )}

            {/* Say plainly where the numbers came from and how stale they are */}
            <details className="card">
              <summary className="text-[11px] font-bold text-gray-500 cursor-pointer">
                Where these prices come from
              </summary>
              <p className="text-[10px] text-gray-500 leading-relaxed mt-2">
                {hasFullAccess(user) ? 'Unlike alcohol, food' : 'Food'} has no legal price — a restaurant sets its
                own menu and changes it whenever it likes. So these are “cost
                for two”, the figure listing sites publish and diners already
                think in, scaled to your head count. It is a typical bill for a
                normal order{hasFullAccess(user) ? ' and excludes alcohol' : ''}. Where two sources disagreed
                the row keeps both ends as a range rather than picking one and
                calling it the price. Every total is an estimate, which is why
                each is shown with a ~. Nothing is scraped from Zomato or
                Swiggy: their prices are per-outlet and change weekly, and
                mirroring their menus here would be a licensing problem rather
                than a technical one.
              </p>
              <ul className="mt-2 space-y-1">
                {Object.entries(result.sources).map(([k, v]) => (
                  <li key={k} className="text-[10px] text-gray-400 break-all">
                    {v.as_of} · <a className="underline" href={v.url} target="_blank" rel="noreferrer">{v.url}</a>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
      </div>
    </div>
  )
}
