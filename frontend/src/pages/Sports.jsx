import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { badmintonLive, footballLive, hockeyLive, tennisLive } from '../api'
import { liveLink } from './BettingAnalytics'
import { bMatchLink } from './Badminton'
import { fMatchLink } from './FootballMatch'
import { hasBetAccess, useUser } from '../UserContext'

/**
 * /sports - every sport's championships on one page: Live or Pre-match,
 * how soon (pre-match), and under each sport its competitions with how many
 * matches each has. A star keeps a competition at the top (this device).
 * Tap one for its matches; a match opens its own page.
 */
const SPORTS = [
  ['tennis', '🎾', 'Tennis'], ['badminton', '🏸', 'Badminton'], ['hockey', '🏑', 'Hockey'], ['football', '⚽', 'Football'],
]
const WITHIN = [['all', 'All'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [360, '6 hours'], ['today', 'Today'], ['tomorrow', 'Tomorrow']]
const B_EVENT = { MS: '', WS: 'Women', MD: 'Doubles', WD: 'Women. Doubles', XD: 'Mixed' }
const F_COMP = { PL: 'Premier League', PD: 'LaLiga', SA: 'Serie A', BL1: 'Bundesliga', FL1: 'Ligue 1', CL: 'Champions League',
  ISL: 'Indian Super League', NT: 'Internationals', WC: 'World Cup', EC: 'Euro' }
const FAV_KEY = 'sports.fav'

const readFav = () => { try { return new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]')) } catch { return new Set() } }
const saveFav = (s) => { try { localStorage.setItem(FAV_KEY, JSON.stringify([...s])) } catch { /* private mode */ } }
const utc = (s) => (s ? new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`) : null)
const when = (d) => {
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
    by[key] ||= { key, sport: 'tennis', name: `${m.tournament}${m.tour === 'WTA' ? '. Women' : ''}`, tag: m.tour, matches: [] }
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
      by[key] ||= { key, sport: 'badminton', name: `${t.name}${ev ? `. ${ev}` : ''}`, tag: m.event || 'BWF', matches: [] }
      const side = (s) => (s?.players || []).map((p) => p.name).join(' / ')
      by[key].matches.push({ id: `${m.tournament_id}-${m.code}`, state: m.state, start: utc(m.time_utc), a: side(m.side1), b: side(m.side2),
        link: m.tournament_id && m.code ? bMatchLink(m) : '/betting?sport=badminton&btab=live' })
    }
  }
  return Object.values(by)
}
function hockeyRows(d) {
  return (d?.tournaments || []).filter((t) => !t.hidden && t.matches?.length).map((t) => ({
    key: `hockey|${t.id || t.name}`, sport: 'hockey', name: `${t.name}${/wom/i.test(t.gender || '') && !/wom/i.test(t.name) ? '. Women' : ''}`, tag: 'FIH',
    matches: t.matches.map((m) => ({ id: m.id, state: m.state, start: utc(m.start), a: m.home?.name, b: m.away?.name, link: '/betting?sport=hockey&htab=live' })),
  }))
}
function footballRows(d) {
  const by = {}
  for (const m of d?.matches || []) {
    const key = `football|${m.comp}`
    by[key] ||= { key, sport: 'football', name: F_COMP[m.comp] || m.comp, tag: m.comp, matches: [] }
    by[key].matches.push({ id: m.id, state: m.state, start: utc(m.start), a: m.home?.name, b: m.away?.name,
      link: fMatchLink({ comp: m.comp, start: m.start, home: m.home?.full || m.home?.name, away: m.away?.full || m.away?.name,
        homeShort: m.home?.name, awayShort: m.away?.name, id: m.id }) })
  }
  return Object.values(by)
}
const LOADERS = { tennis: [() => tennisLive('all'), tennisRows], badminton: [badmintonLive, badmintonRows],
  hockey: [hockeyLive, hockeyRows], football: [footballLive, footballRows] }

// Pre-match, within the chosen time from now
function fits(m, within, now) {
  if (m.state !== 'upcoming' || !m.start) return false
  const mins = (m.start - now) / 60000
  if (mins < -5) return false
  if (within === 'all') return true
  if (within === 'today') return m.start.toDateString() === now.toDateString()
  if (within === 'tomorrow') return m.start.toDateString() === new Date(now.getTime() + 864e5).toDateString()
  return mins <= within
}

function Star({ on, onClick }) {
  return (
    <button onClick={onClick} aria-label={on ? 'Unstar' : 'Star'} className="p-1 -m-1 shrink-0">
      <svg viewBox="0 0 24 24" className={`w-5 h-5 ${on ? 'fill-amber-400 stroke-amber-500' : 'fill-none stroke-brand-400'}`} strokeWidth={1.8}>
        <path strokeLinejoin="round" d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
      </svg>
    </button>
  )
}

function Competition({ row, fav, onFav, open, onOpen, live }) {
  const nav = useNavigate()
  return (
    <div className="border-t border-amber-100 first:border-0">
      <div className="flex items-center gap-3 py-3 cursor-pointer" onClick={onOpen}>
        <span className="w-9 h-9 shrink-0 bg-field-950 text-white text-[9px] font-black tracking-wider flex items-center justify-center">
          {row.tag?.slice(0, 4)}
        </span>
        <p className="flex-1 min-w-0 text-sm font-semibold text-gray-900 leading-snug">{row.name}</p>
        {live && <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />}
        <span className="text-sm text-gray-500 tabular-nums w-6 text-right shrink-0">{row.shown.length}</span>
        <Star on={fav} onClick={(e) => { e.stopPropagation(); onFav() }} />
      </div>
      {open && (
        <div className="pb-2 -mt-1 pl-12">
          {row.shown.map((m) => (
            <button key={m.id} onClick={() => nav(m.link)}
              className="w-full flex items-center gap-2 py-1.5 border-t border-amber-50 text-left">
              <span className={`w-16 shrink-0 text-[10px] font-bold ${m.state === 'live' ? 'text-red-600' : 'text-gray-500'}`}>
                {m.state === 'live' ? '● LIVE' : when(m.start)}
              </span>
              <span className="flex-1 min-w-0 text-xs text-gray-800 leading-snug">
                <span className="block truncate">{m.a || 'TBD'}</span>
                <span className="block truncate">{m.b || 'TBD'}</span>
              </span>
              <span className="text-brand-500 text-xs shrink-0">›</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function Sports() {
  const me = useUser()
  const nav = useNavigate()
  const [mode, setMode] = useState(() => { try { return sessionStorage.getItem('sports.mode') || 'live' } catch { return 'live' } })
  const [within, setWithin] = useState('all')
  const [data, setData] = useState({})         // sport -> raw answer (or 'error')
  const [fav, setFav] = useState(readFav)
  const [open, setOpen] = useState(null)       // the competition shown open
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let alive = true
    const load = () => {
      setNow(new Date())
      Object.entries(LOADERS).forEach(([k, [get]]) => get().then((r) => { if (alive) setData((d) => ({ ...d, [k]: r.data })) })
        .catch(() => { if (alive) setData((d) => (d[k] ? d : { ...d, [k]: 'error' })) }))
    }
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [])

  const [sport, setSport] = useState(() => { try { return sessionStorage.getItem('sports.sport') || 'all' } catch { return 'all' } })
  const pickSport = (k) => { setSport(k); setOpen(null); try { sessionStorage.setItem('sports.sport', k) } catch { /* private mode */ } }
  const pickMode = (m) => { setMode(m); setOpen(null); try { sessionStorage.setItem('sports.mode', m) } catch { /* private mode */ } }
  const toggleFav = (key) => setFav((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); saveFav(n); return n })

  const bySport = useMemo(() => SPORTS.map(([k, icon, label]) => {
    const raw = data[k]
    const rows = raw && raw !== 'error' ? LOADERS[k][1](raw) : []
    const shown = rows.map((r) => ({ ...r, shown: r.matches.filter((m) => (mode === 'live' ? m.state === 'live' : fits(m, within, now))) }))
      .filter((r) => r.shown.length)
      .sort((a, b) => (fav.has(b.key) - fav.has(a.key)) || b.shown.length - a.shown.length || a.name.localeCompare(b.name))
    return { k, icon, label, loading: raw === undefined, error: raw === 'error', rows: shown }
  }), [data, mode, within, now, fav])
  const showing = bySport.filter((s) => sport === 'all' || s.k === sport)
  const favRows = showing.flatMap((s) => s.rows.filter((r) => fav.has(r.key)).map((r) => ({ ...r, icon: s.icon })))
  const total = bySport.reduce((a, s) => a + s.rows.reduce((b, r) => b + r.shown.length, 0), 0)
  const loading = bySport.some((s) => s.loading)

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-3 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-black tracking-tight flex-1">Championships</h1>
        </div>
        {/* Each sport, as a section of its own: all of them, or one */}
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar mt-2.5 -mx-1 px-1">
          {[['all', '🏆', 'All sports'], ...SPORTS].map(([k, icon, label]) => {
            const n = k === 'all' ? total : (bySport.find((s) => s.k === k)?.rows || []).reduce((a, r) => a + r.shown.length, 0)
            return (
              <button key={k} onClick={() => pickSport(k)}
                className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 border text-xs font-bold ${sport === k ? 'bg-field-950 text-white border-field-950' : 'bg-white text-gray-700 border-amber-200'}`}>
                <span className="text-sm leading-none">{icon}</span>{label}
                <span className={`text-[10px] tabular-nums ${sport === k ? 'text-white/70' : 'text-gray-400'}`}>{n}</span>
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
        {/* Live or Pre-match */}
        <div className="grid grid-cols-2 mt-2.5 p-0.5 bg-amber-50 border border-amber-200">
          {[['live', 'Live'], ['pre', 'Pre-match']].map(([k, l]) => (
            <button key={k} onClick={() => pickMode(k)}
              className={`py-2 text-xs font-black uppercase tracking-wider ${mode === k ? 'bg-brand-400 text-white' : 'text-gray-500'}`}>
              {k === 'live' && <span className={`inline-block w-1.5 h-1.5 rounded-full mr-1.5 align-middle ${mode === k ? 'bg-white' : 'bg-red-500'}`} />}{l}
            </button>
          ))}
        </div>
        {mode === 'pre' && (
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar mt-2.5 -mx-1 px-1">
            {WITHIN.map(([k, l]) => (
              <button key={k} onClick={() => { setWithin(k); setOpen(null) }}
                className={`shrink-0 px-3.5 py-1.5 rounded-full text-xs font-bold border ${within === k ? 'bg-field-950 text-white border-field-950' : 'bg-white text-gray-700 border-amber-200'}`}>{l}</button>
            ))}
          </div>
        )}
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-5">
        {favRows.length > 0 && (
          <section>
            <p className="flex items-center gap-2 text-sm font-bold text-gray-500 mb-2 px-1">★ Starred</p>
            <div className="card py-0">
              {favRows.map((r) => (
                <Competition key={`fav-${r.key}`} row={{ ...r, name: `${r.icon} ${r.name}` }} fav onFav={() => toggleFav(r.key)} live={mode === 'live'}
                  open={open === `fav-${r.key}`} onOpen={() => setOpen((o) => (o === `fav-${r.key}` ? null : `fav-${r.key}`))} />
              ))}
            </div>
          </section>
        )}
        {showing.filter((s) => s.rows.length || sport === s.k).map((s) => (
          <section key={s.k}>
            <div className="flex items-center gap-2 mb-2 px-1">
              <p className="flex-1 flex items-center gap-2 text-sm font-bold text-gray-500"><span className="text-base">{s.icon}</span>{s.label}</p>
              {/* the sport's own page: results, players, stats, picks */}
              <button onClick={() => nav(s.k === 'tennis' ? '/betting' : `/betting?sport=${s.k}`)}
                className="text-[11px] font-bold text-brand-600">Results & stats ›</button>
            </div>
            {!s.rows.length && (
              <p className="card text-xs text-gray-400">{s.loading ? 'Loading…' : mode === 'live' ? 'Nothing being played right now.' : 'Nothing starts in that time.'}</p>
            )}
            {s.rows.length > 0 && <div className="card py-0">
              {s.rows.map((r) => (
                <Competition key={r.key} row={r} fav={fav.has(r.key)} onFav={() => toggleFav(r.key)} live={mode === 'live'}
                  open={open === r.key} onOpen={() => setOpen((o) => (o === r.key ? null : r.key))} />
              ))}
            </div>}
          </section>
        ))}
        {!loading && sport === 'all' && total === 0 && (
          <p className="text-sm text-gray-400 text-center py-10">
            {mode === 'live' ? 'Nothing being played right now - see Pre-match.' : 'Nothing starts in that time - try a longer one.'}
          </p>
        )}
        {loading && <p className="text-xs text-gray-400 text-center py-2">Loading {bySport.filter((s) => s.loading).map((s) => s.label).join(', ')}…</p>}
        {bySport.some((s) => s.error) && (
          <p className="text-[11px] text-gray-400 text-center">Couldn't reach {bySport.filter((s) => s.error).map((s) => s.label).join(', ')} just now.</p>
        )}
      </div>
    </div>
  )
}
