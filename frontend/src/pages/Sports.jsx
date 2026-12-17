import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { badmintonLive, badmintonTournaments, cricketLive, cricketUpcoming, footballLive, hockeyLive, tennisLive, tennisUpcoming } from '../api'
import { MyPicks, Patterns, Players as TennisPlayers, Results as TennisResults, Safe, SetStats, liveLink, matchLink } from './BettingAnalytics'
import Badminton, { B_TABS, ComingUp, bMatchLink } from './Badminton'
import Hockey, { H_TABS } from './Hockey'
import Football from './Football'
import { fMatchLink } from './FootballMatch'
import { CricketPlayers, CricketRecords, CricketResults, cMatchLink } from './CricketMatch'
import { hasBetAccess, useUser } from '../UserContext'

/**
 * /sports - every sport's championships on one page: Live or Pre-match,
 * how soon (pre-match), and under each sport its competitions with how many
 * matches each has. A star keeps a competition at the top (this device).
 * Tap one for its matches; a match opens its own page.
 */
export const SPORTS = [
  ['tennis', '🎾', 'Tennis'], ['badminton', '🏸', 'Badminton'], ['hockey', '🏑', 'Hockey'], ['football', '⚽', 'Football'],
  ['cricket', '🏏', 'Cricket'],
]
const WITHIN = [['all', 'All'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [360, '6 hours'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['later', '2+ days']]
const B_EVENT = { MS: '', WS: 'Women', MD: 'Doubles', WD: 'Women. Doubles', XD: 'Mixed' }
const F_COMP = { PL: 'Premier League', PD: 'LaLiga', SA: 'Serie A', BL1: 'Bundesliga', FL1: 'Ligue 1', CL: 'Champions League',
  ISL: 'Indian Super League', NT: 'Internationals', WC: 'World Cup', EC: 'Euro' }
const FAV_KEY = 'sports.fav'
// tennis_kb.level: G Grand Slam, F tour finals, M Masters 1000 / WTA 1000, A the rest of the tour
const T_LEVEL = { G: 'Grand Slam', F: 'Tour Finals', M: '1000' }

export const readFav = () => { try { return new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]')) } catch { return new Set() } }
export const saveFav = (s) => { try { localStorage.setItem(FAV_KEY, JSON.stringify([...s])) } catch { /* private mode */ } }
const utc = (s) => (s ? new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`) : null)
export const when = (d) => {
  if (!d || Number.isNaN(d.getTime())) return ''
  const today = new Date().toDateString() === d.toDateString()
  return d.toLocaleString('en-IN', today ? { hour: 'numeric', minute: '2-digit', hour12: true }
    : { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
}

// Each sport's live answer, as rows: { key, sport, name, tag, matches: [{ id, state, start, a, b, link }] }
function tennisRows(d) {
  const by = {}
  for (const m of d?.matches || []) {
    const key = `tennis|${m.tour}|${m.tournament}`
    by[key] ||= { key, sport: 'tennis', name: `${m.tournament}${m.tour === 'WTA' ? '. Women' : ''}`, tag: m.tour,
      level: m.level === 'M' ? `${m.tour === 'WTA' ? 'WTA' : 'Masters'} 1000` : T_LEVEL[m.level] || `${m.tour} Tour`, matches: [] }
    by[key].matches.push({ id: m.espn, state: m.state, start: utc(m.start), a: m.players?.[0]?.name, b: m.players?.[1]?.name, link: liveLink(m) })
  }
  return Object.values(by)
}
function badmintonRows(d) {
  const by = {}
  for (const t of d?.tournaments || []) {
    for (const m of t.matches || []) {
      const ev = B_EVENT[m.event] ?? m.event
      const key = `badminton|${t.name}|${m.event}`
      by[key] ||= { key, sport: 'badminton', name: `${t.name}${ev ? `. ${ev}` : ''}`, tag: m.event || 'BWF',
        logo: t.logo || null, level: t.category || null, matches: [] }
      const side = (s) => (s?.players || []).map((p) => p.name).join(' / ')
      by[key].matches.push({ id: `${m.tournament_id}-${m.code}`, state: m.state, start: utc(m.time_utc), a: side(m.side1), b: side(m.side2),
        link: m.tournament_id && m.code ? bMatchLink(m) : '/betting?sport=badminton&btab=live' })
    }
  }
  return Object.values(by)
}
function hockeyRows(d) {
  return (d?.tournaments || []).filter((t) => !t.hidden && t.matches?.length).map((t) => ({
    key: `hockey|${t.id || t.name}`, sport: 'hockey', name: `${t.name}${/wom/i.test(t.gender || '') && !/wom/i.test(t.name) ? '. Women' : ''}`, tag: 'FIH', level: 'FIH',
    matches: t.matches.map((m) => ({ id: m.id, state: m.state, start: utc(m.start), a: m.home?.name, b: m.away?.name, link: m.id ? `/hockey/match?s=${t.id}&m=${m.id}` : '/betting?sport=hockey&htab=live' })),
  }))
}
function footballRows(d) {
  const by = {}
  for (const m of d?.matches || []) {
    const key = `football|${m.comp}`
    by[key] ||= { key, sport: 'football', name: F_COMP[m.comp] || m.comp, tag: m.comp, level: null, matches: [] }
    by[key].matches.push({ id: m.id, state: m.state, start: utc(m.start), a: m.home?.name, b: m.away?.name,
      link: fMatchLink({ comp: m.comp, start: m.start, home: m.home?.full || m.home?.name, away: m.away?.full || m.away?.name,
        homeShort: m.home?.name, awayShort: m.away?.name, id: m.id }) })
  }
  return Object.values(by)
}
function cricketRows(d) {
  return (d?.leagues || []).map((l) => ({
    key: `cricket|${l.id}`, sport: 'cricket', name: l.name, tag: l.format || 'CRIC', level: l.international ? `International · ${l.format}` : l.format || null,
    matches: l.matches.map((m) => ({ id: m.id, state: m.state, start: utc(m.start), a: m.teams[0]?.name, b: m.teams[1]?.name,
      sa: m.teams[0]?.score, sb: m.teams[1]?.score, note: m.status, link: cMatchLink(m) })),
  }))
}
export const LOADERS = { tennis: [() => tennisLive('all'), tennisRows], badminton: [badmintonLive, badmintonRows],
  hockey: [hockeyLive, hockeyRows], football: [footballLive, footballRows], cricket: [cricketLive, cricketRows] }

// Pre-match, within the chosen time from now
export function fits(m, within, now) {
  if (m.state !== 'upcoming' || !m.start) return false
  const mins = (m.start - now) / 60000
  if (mins < -5) return false
  if (within === 'all') return true
  if (within === 'today') return m.start.toDateString() === now.toDateString()
  if (within === 'tomorrow') return m.start.toDateString() === new Date(now.getTime() + 864e5).toDateString()
  if (within === 'later') return mins > 2 * 24 * 60
  return mins <= within
}

export function Star({ on, onClick }) {
  return (
    <button onClick={onClick} aria-label={on ? 'Unstar' : 'Star'} className="p-1 -m-1 shrink-0">
      <svg viewBox="0 0 24 24" className={`w-5 h-5 ${on ? 'fill-amber-400 stroke-amber-500' : 'fill-none stroke-brand-400'}`} strokeWidth={1.8}>
        <path strokeLinejoin="round" d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
      </svg>
    </button>
  )
}

/** The competition's logo, else its tag (ATP, MS, PL…) on a dark square. */
export function Badge({ row, size = 'w-9 h-9' }) {
  const [bad, setBad] = useState(false)
  if (row.logo && !bad) {
    return <img src={row.logo} alt="" onError={() => setBad(true)} className={`${size} shrink-0 object-contain bg-white border border-amber-100 p-0.5`} />
  }
  return (
    <span className={`${size} shrink-0 bg-field-950 text-white text-[9px] font-black tracking-wider flex items-center justify-center`}>
      {row.tag?.slice(0, 4)}
    </span>
  )
}

// Results & stats, as a tab of Championships: each sport's own views, no live ones (Live and Pre-match are those)
const STATS_TABS = {
  tennis: [['results', 'Results'], ['picks', 'My picks'], ['players', 'Players'], ['sets', 'Sets'], ['patterns', 'Patterns']],
  badminton: B_TABS.filter(([k]) => k !== 'live'),
  hockey: H_TABS.filter(([k]) => k !== 'live'),
  football: [['picks', 'My picks'], ['tables', 'Tables'], ['model', 'Model']],
  cricket: [['results', 'Results'], ['players', 'Players'], ['records', 'Records']],
}

function StatsPane({ sport }) {
  const nav = useNavigate()
  const tabs = STATS_TABS[sport]
  const [tab, setTabState] = useState(() => {
    try { const k = sessionStorage.getItem(`sports.stats.${sport}`); return tabs.some((t) => t[0] === k) ? k : tabs[0][0] } catch { return tabs[0][0] }
  })
  useEffect(() => {
    try { const k = sessionStorage.getItem(`sports.stats.${sport}`); setTabState(tabs.some((t) => t[0] === k) ? k : tabs[0][0]) } catch { setTabState(tabs[0][0]) }
  }, [sport])
  const setTab = (k) => { setTabState(k); try { sessionStorage.setItem(`sports.stats.${sport}`, k) } catch { /* private mode */ } }
  const [tSel, setTSel] = useState(null)        // tennis: the player open on Players
  const [bPlayer, setBPlayer] = useState(null)  // badminton: the same
  const tennisPlayer = (tour, id) => { setTSel({ tour, id }); setTab('players') }
  const badmintonPlayer = (id) => { setBPlayer(id); if (id) setTab('players') }
  return (
    <div className="space-y-4">
      <div className={`grid gap-1.5 ${{ 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' }[tabs.length] || 'grid-cols-5'}`}>
        {tabs.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`py-1.5 px-1 text-[11px] font-bold border whitespace-nowrap truncate ${tab === k ? 'bg-field-950 text-white border-field-950' : 'bg-white text-gray-700 border-amber-200'}`}>{l}</button>
        ))}
      </div>
      <Safe what="this tab">
        {sport === 'tennis' && tab === 'results' && <TennisResults tour="all" fresh={0} onPlayer={tennisPlayer} onOpen={(m) => nav(matchLink(m))} />}
        {sport === 'tennis' && tab === 'players' && <TennisPlayers tour="all" sel={tSel} setSel={setTSel} onOpen={(m) => nav(matchLink(m))} />}
        {sport === 'tennis' && tab === 'sets' && <SetStats tour="all" />}
        {sport === 'tennis' && tab === 'patterns' && <Patterns />}
        {sport === 'tennis' && tab === 'picks' && <MyPicks active />}
        {sport === 'badminton' && (tab === 'picks' ? <MyPicks sport="badminton" active />
          : <Badminton tab={tab} active player={bPlayer} setPlayer={badmintonPlayer} />)}
        {sport === 'hockey' && (tab === 'picks' ? <MyPicks sport="hockey" active /> : <Hockey tab={tab} active />)}
        {sport === 'football' && (tab === 'picks' ? <MyPicks sport="football" active /> : <Football tab={tab} active />)}
        {sport === 'cricket' && (tab === 'players' ? <CricketPlayers /> : tab === 'records' ? <CricketRecords /> : <CricketResults />)}
      </Safe>
    </div>
  )
}

function Competition({ row, fav, onFav, live, mode, within }) {
  const nav = useNavigate()
  return (
    <div className="border-t border-amber-100 first:border-0">
      <div className="flex items-center gap-3 py-3 cursor-pointer"
        onClick={() => nav(`/sports/competition?${new URLSearchParams({ key: row.key, mode, within: String(within) })}`)}>
        <Badge row={row} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-900 leading-snug">{row.name}</p>
          {(row.level || row.logo) && (
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mt-0.5">
              {[row.level, row.logo ? row.tag : null].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        {live && <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />}
        <span className="text-sm text-gray-500 tabular-nums w-6 text-right shrink-0">{row.shown.length}</span>
        <Star on={fav} onClick={(e) => { e.stopPropagation(); onFav() }} />
      </div>
    </div>
  )
}

export default function Sports() {
  const me = useUser()
  const nav = useNavigate()
  const [mode, setMode] = useState(() => { try { return sessionStorage.getItem('sports.mode') || 'live' } catch { return 'live' } })
  // kept for the visit, so Back from a competition finds the same choice
  const [within, setWithinState] = useState(() => {
    try { const v = sessionStorage.getItem('sports.within') || 'all'; return /^\d+$/.test(v) ? Number(v) : v } catch { return 'all' }
  })
  const setWithin = (k) => { setWithinState(k); try { sessionStorage.setItem('sports.within', String(k)) } catch { /* private mode */ } }
  const [data, setData] = useState({})         // sport -> raw answer (or 'error')
  const [fav, setFav] = useState(readFav)
  const [now, setNow] = useState(() => new Date())

  const [sport, setSport] = useState(() => {
    try { const k = sessionStorage.getItem('sports.sport'); return SPORTS.some((x) => x[0] === k) ? k : 'tennis' } catch { return 'tennis' }
  })
  // Only the sport on screen is asked for (and every 30 s while it's shown) -
  // it used to ask all five at once, so tennis waited behind football's and
  // cricket's answers. A sport's count shows once it has been opened.
  useEffect(() => {
    let alive = true
    const get = LOADERS[sport][0]
    const load = () => {
      setNow(new Date())
      get().then((r) => { if (alive) setData((d) => ({ ...d, [sport]: r.data })) })
        .catch(() => { if (alive) setData((d) => (d[sport] && d[sport] !== 'error' ? d : { ...d, [sport]: 'error' })) })
    }
    if (mode !== 'stats') load()
    const t = setInterval(() => { if (!document.hidden && mode !== 'stats') load() }, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [sport, mode])
  const pickSport = (k) => { setSport(k); try { sessionStorage.setItem('sports.sport', k) } catch { /* private mode */ } }
  const pickMode = (m) => { setMode(m); try { sessionStorage.setItem('sports.mode', m) } catch { /* private mode */ } }
  const toggleFav = (key) => setFav((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); saveFav(n); return n })

  const bySport = useMemo(() => SPORTS.map(([k, icon, label]) => {
    const raw = data[k]
    const rows = raw && raw !== 'error' ? LOADERS[k][1](raw) : []
    const shown = rows.map((r) => ({ ...r, shown: r.matches.filter((m) => (mode === 'live' ? m.state === 'live' : fits(m, within, now))) }))
      .filter((r) => r.shown.length)
      .sort((a, b) => (fav.has(b.key) - fav.has(a.key)) || b.shown.length - a.shown.length || a.name.localeCompare(b.name))
    return { k, icon, label, loading: raw === undefined, error: raw === 'error', rows: shown }
  }), [data, mode, within, now, fav])
  const showing = bySport.filter((s) => s.k === sport)
  // Badminton's, tennis's and cricket's tournaments still to start - in Pre-match under All and 2+ days
  const [coming, setComing] = useState({})
  const showComing = ['badminton', 'tennis', 'cricket'].includes(sport) && mode === 'pre' && (within === 'all' || within === 'later')
  const bComing = coming[sport]
  useEffect(() => {
    if (!showComing || coming[sport] !== undefined) return
    const k = sport
    const read = k === 'tennis' ? tennisUpcoming() : k === 'cricket' ? cricketUpcoming() : badmintonTournaments(0)
    setComing((c) => ({ ...c, [k]: null }))
    read.then((r) => setComing((c) => ({ ...c, [k]: r.data.upcoming || [] }))).catch(() => setComing((c) => ({ ...c, [k]: [] })))
  }, [showComing, sport, coming])
  const loading = bySport.some((s) => s.k === sport && s.loading)

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-3 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-black tracking-tight flex-1">Championships</h1>
        </div>
        {/* Each sport a section of its own - its icon, and how many matches */}
        <div className="grid grid-cols-5 gap-1.5 mt-2.5">
          {SPORTS.map(([k, icon, label]) => {
            const n = (bySport.find((s) => s.k === k)?.rows || []).reduce((a, r) => a + r.shown.length, 0)
            return (
              <button key={k} onClick={() => pickSport(k)} aria-label={label} title={label}
                className={`h-10 flex items-center justify-center gap-1.5 border ${sport === k ? 'bg-field-950 border-field-950' : 'bg-white border-amber-200'}`}>
                <span className="text-lg leading-none">{icon}</span>
                <span className={`text-[10px] font-bold tabular-nums ${sport === k ? 'text-white/80' : 'text-gray-400'}`}>{data[k] === undefined || data[k] === 'error' ? '' : n}</span>
              </button>
            )
          })}
        </div>
        <div className={`mt-2 grid gap-1.5 ${hasBetAccess(me) ? 'grid-cols-4' : 'grid-cols-2'}`}>
          {[['News', '/tennis/news', true], ['P/L', '/betting/pnl', true], ['My bets', '/my-bets', hasBetAccess(me)], ['1x account', '/1x', hasBetAccess(me)]]
            .filter((x) => x[2]).map(([label, to]) => (
              <button key={label} onClick={() => nav(to)}
                className="h-8 px-1 border border-amber-300 bg-white text-[11px] font-bold text-brand-600 whitespace-nowrap truncate">{label} ›</button>
            ))}
        </div>
        {/* Live, Pre-match - or the sport's own page: results, players, stats, picks */}
        <div className="grid grid-cols-3 mt-2.5 p-0.5 bg-amber-50 border border-amber-200">
          {[['live', 'Live'], ['pre', 'Pre-match'], ['stats', 'Results & stats']].map(([k, l]) => (
            <button key={k} onClick={() => pickMode(k)}
              className={`py-2 px-1 text-[11px] font-black uppercase tracking-wide whitespace-nowrap ${mode === k ? 'bg-brand-400 text-white' : 'text-gray-500'}`}>
              {k === 'live' && <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle ${mode === k ? 'bg-white' : 'bg-red-500'}`} />}{l}
            </button>
          ))}
        </div>
        {mode === 'pre' && (
          <div className="grid grid-cols-4 gap-1.5 mt-2.5">
            {WITHIN.map(([k, l]) => (
              <button key={k} onClick={() => setWithin(k)}
                className={`py-1.5 px-1 text-[11px] font-bold border whitespace-nowrap ${within === k ? 'bg-field-950 text-white border-field-950' : 'bg-white text-gray-700 border-amber-200'}`}>{l}</button>
            ))}
          </div>
        )}
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-5">
        {mode === 'stats' && <StatsPane sport={sport} />}
        {mode !== 'stats' && showing.filter((s) => s.rows.length || sport === s.k).map((s) => (
          <section key={s.k}>
            <p className="flex items-center gap-2 text-sm font-bold text-gray-500 mb-2 px-1"><span className="text-base">{s.icon}</span>{s.label}</p>
            {!s.rows.length && !(showComing && bComing?.length) && (
              <p className="card text-xs text-gray-400">{s.loading || (showComing && bComing == null) ? 'Loading…' : mode === 'live' ? 'Nothing being played right now.' : 'Nothing starts in that time.'}</p>
            )}
            {s.rows.length > 0 && <div className="card py-0">
              {s.rows.map((r) => (
                <Competition key={r.key} row={r} fav={fav.has(r.key)} onFav={() => toggleFav(r.key)} live={mode === 'live'} mode={mode} within={within} />
              ))}
            </div>}
            {showComing && <div className={s.rows.length ? 'mt-3' : ''}><ComingUp list={bComing} /></div>}
          </section>
        ))}
        {mode !== 'stats' && loading && <p className="text-xs text-gray-400 text-center py-2">Loading {bySport.filter((s) => s.k === sport && s.loading).map((s) => s.label).join(', ')}…</p>}
        {mode !== 'stats' && bySport.some((s) => s.k === sport && s.error) && (
          <p className="text-[11px] text-gray-400 text-center">Couldn't reach {bySport.filter((s) => s.k === sport && s.error).map((s) => s.label).join(', ')} just now.</p>
        )}
      </div>
    </div>
  )
}
