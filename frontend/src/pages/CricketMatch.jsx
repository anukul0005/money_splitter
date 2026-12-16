import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { cricketCareer, cricketH2H, cricketHistory, cricketLive, cricketMatch, cricketPlayer, cricketRecords, cricketSearch } from '../api'

/**
 * Cricket, from ESPN (backend cricket.py):
 *  /cricket/match?l=<league>&e=<event> - one match: both sides and their
 *    scores up top, then Scorecard (each innings' batting and bowling),
 *    Ball by ball, Squads and Info. Reloads every 20 seconds while it's on.
 *  /cricket/player/:id - a player's profile and career numbers.
 *  CricketResults - today's finished matches, for Sports' Results & stats.
 */
export const cMatchLink = (m) => `/cricket/match?l=${m.league_id}&e=${m.id}`

const TABS = [['card', 'Scorecard'], ['balls', 'Balls'], ['h2h', 'H2H'], ['squads', 'Squads'], ['info', 'Info']]

const startsAt = (iso) => {
  const d = new Date(iso)
  if (!iso || Number.isNaN(d.getTime())) return ''
  const now = new Date()
  const day = d.toDateString() === now.toDateString() ? 'Today'
    : d.toDateString() === new Date(now.getTime() + 864e5).toDateString() ? 'Tomorrow'
      : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  return `${day}, ${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })}`
}

function Logo({ src, name, size = 'w-12 h-12' }) {
  const [bad, setBad] = useState(false)
  if (!src || bad) {
    return <span className={`${size} shrink-0 bg-white/10 text-white text-xs font-black flex items-center justify-center`}>{(name || '?').slice(0, 3).toUpperCase()}</span>
  }
  return <img src={src} alt="" onError={() => setBad(true)} className={`${size} shrink-0 object-contain bg-white p-1`} />
}

function Header({ m, onBack }) {
  const live = m.state === 'live'
  return (
    <div className="bg-field-950 text-white px-5 pt-10 md:pt-6 pb-5">
      <button onClick={onBack} className="text-xs font-bold text-white/60 mb-3">← Back</button>
      <p className="text-[10px] font-black text-white/50 uppercase tracking-widest mb-3">
        {[m.format, m.league].filter(Boolean).join(' · ')}
      </p>
      <div className="space-y-3">
        {m.teams.map((t) => (
          <div key={t.id} className="flex items-center gap-3">
            <Logo src={t.logo} name={t.abbr || t.name} size="w-10 h-10" />
            <p className={`flex-1 min-w-0 truncate text-[15px] font-black ${m.state === 'finished' && !t.winner ? 'text-white/60' : ''}`}>{t.name}</p>
            <p className="shrink-0 text-right text-[15px] font-black tabular-nums">{t.score || ''}</p>
          </div>
        ))}
      </div>
      <p className={`text-xs font-bold mt-4 ${live ? 'text-red-400' : 'text-amber-300'}`}>
        {live && '● LIVE · '}{m.state === 'upcoming' && !m.status ? startsAt(m.start) : m.status}
      </p>
      {m.title && <p className="text-[10px] text-white/50 mt-1">{m.title}</p>}
    </div>
  )
}

const th = 'px-1.5 py-1.5 text-[10px] font-black text-gray-400 uppercase tracking-wider'
const td = 'px-1.5 py-1.5 tabular-nums text-right'

function Innings({ inn, onPlayer }) {
  const name = (p, extra) => (
    <button onClick={() => onPlayer(p.id)} className="text-left font-bold text-gray-900 hover:text-brand-600">{p.name}{extra}</button>
  )
  return (
    <div className="card p-0 overflow-hidden">
      <div className="flex items-baseline gap-2 px-3 py-2.5 bg-amber-50 border-b border-amber-200">
        <p className="flex-1 text-sm font-black text-gray-900">{inn.team_name}{inn.current && <span className="ml-2 text-[10px] text-red-600">● batting</span>}</p>
        <p className="text-sm font-black tabular-nums">{inn.score || `${inn.runs ?? ''}/${inn.wickets ?? ''}`}</p>
      </div>
      <table className="w-full text-xs">
        <thead><tr className="border-b border-amber-100">
          <th className={`${th} text-left`}>Batting</th><th className={`${th} text-right`}>R</th><th className={`${th} text-right`}>B</th>
          <th className={`${th} text-right`}>4s</th><th className={`${th} text-right`}>6s</th><th className={`${th} text-right`}>SR</th>
        </tr></thead>
        <tbody>
          {inn.bat.map((b) => (
            <tr key={b.id} className="border-b border-amber-50 align-top">
              <td className="px-1.5 py-1.5">
                {name(b, b.captain ? ' (c)' : '')}
                <span className={`block text-[10px] ${b.out ? 'text-gray-400' : 'text-green-700 font-bold'}`}>{b.how}</span>
              </td>
              <td className={`${td} font-black text-gray-900`}>{b.runs}</td>
              <td className={`${td} text-gray-500`}>{b.balls}</td>
              <td className={`${td} text-gray-500`}>{b.fours}</td>
              <td className={`${td} text-gray-500`}>{b.sixes}</td>
              <td className={`${td} text-gray-500`}>{b.sr}</td>
            </tr>
          ))}
          {inn.extras != null && inn.extras > 0 && (
            <tr className="border-b border-amber-50"><td className="px-1.5 py-1.5 text-gray-500">Extras</td><td className={`${td} font-bold`}>{inn.extras}</td><td colSpan={4} /></tr>
          )}
          <tr className="bg-amber-50/60">
            <td className="px-1.5 py-1.5 font-black">Total{inn.overs != null ? <span className="font-normal text-gray-500"> ({inn.overs} ov)</span> : ''}</td>
            <td className={`${td} font-black`} colSpan={5}>{inn.runs ?? ''}{inn.wickets != null && inn.wickets < 10 ? `/${inn.wickets}` : ''}</td>
          </tr>
        </tbody>
      </table>
      {inn.bowl.length > 0 && (
        <table className="w-full text-xs mt-1">
          <thead><tr className="border-b border-amber-100">
            <th className={`${th} text-left`}>Bowling</th><th className={`${th} text-right`}>O</th><th className={`${th} text-right`}>M</th>
            <th className={`${th} text-right`}>R</th><th className={`${th} text-right`}>W</th><th className={`${th} text-right`}>Econ</th>
          </tr></thead>
          <tbody>
            {inn.bowl.map((w) => (
              <tr key={w.id} className="border-b border-amber-50 last:border-0">
                <td className="px-1.5 py-1.5">{name(w)}</td>
                <td className={`${td} text-gray-500`}>{w.overs}</td>
                <td className={`${td} text-gray-500`}>{w.maidens}</td>
                <td className={`${td} text-gray-500`}>{w.runs}</td>
                <td className={`${td} font-black text-gray-900`}>{w.wickets}</td>
                <td className={`${td} text-gray-500`}>{w.econ}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function Balls({ balls }) {
  if (!balls.length) return <p className="card text-xs text-gray-400">No ball-by-ball for this match yet.</p>
  const chip = (b) => (b.wicket ? ['W', 'bg-red-600 text-white'] : b.runs >= 6 ? ['6', 'bg-violet-600 text-white']
    : b.runs >= 4 ? ['4', 'bg-blue-600 text-white'] : [String(b.runs ?? 0), 'bg-amber-50 text-gray-700 border border-amber-200'])
  return (
    <div className="card p-0 divide-y divide-amber-100">
      {balls.map((b) => {
        const [label, cls] = chip(b)
        return (
          <div key={b.id} className="flex gap-3 px-3 py-2.5">
            <div className="w-10 shrink-0 text-center">
              <p className="text-[11px] font-bold text-gray-500 tabular-nums">{b.over}</p>
              <span className={`inline-flex w-7 h-7 mt-0.5 items-center justify-center text-xs font-black rounded-full ${cls}`}>{label}</span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-gray-900">{b.short}</p>
              {b.wicket && <p className="text-[11px] font-bold text-red-600 mt-0.5">{b.wicket}</p>}
              {b.text && <p className="text-[11px] text-gray-500 mt-0.5 leading-snug">{b.text}</p>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Squads({ squads, onPlayer }) {
  return (
    <div className="grid md:grid-cols-2 gap-3">
      {squads.map((s) => (
        <div key={s.team} className="card p-0">
          <p className="px-3 py-2.5 text-sm font-black text-gray-900 bg-amber-50 border-b border-amber-200">{s.team}</p>
          <div className="divide-y divide-amber-50">
            {s.players.map((p) => (
              <button key={p.id} onClick={() => onPlayer(p.id)} className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-amber-50/60">
                {p.photo ? <img src={p.photo} alt="" className="w-9 h-9 object-cover bg-gray-100 shrink-0" onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />
                  : <span className="w-9 h-9 bg-gray-100 shrink-0" />}
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-bold text-gray-900 truncate">{p.name}{p.captain ? ' (c)' : ''}{p.keeper ? ' (wk)' : ''}</span>
                  <span className="block text-[10px] text-gray-400 truncate">{[p.role, p.bat, p.bowl].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function Info({ m }) {
  const rows = [['Match', m.title], ['Venue', m.venue], ['Starts', startsAt(m.start)], ['Umpires & referee', m.officials.join(', ')]].filter((r) => r[1])
  return (
    <div className="card space-y-2.5">
      {rows.map(([k, v]) => (
        <div key={k}><p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{k}</p><p className="text-xs text-gray-800">{v}</p></div>
      ))}
      {m.notes.length > 0 && (
        <div><p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Notes</p>
          <ul className="text-xs text-gray-700 space-y-0.5 mt-0.5">{m.notes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>
      )}
    </div>
  )
}

export default function CricketMatch() {
  const nav = useNavigate()
  const [sp] = useSearchParams()
  const l = sp.get('l')
  const e = sp.get('e')
  const [m, setM] = useState(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState('card')

  useEffect(() => {
    let alive = true
    let t
    const load = () => cricketMatch(l, e).then((r) => {
      if (!alive) return
      setM(r.data); setErr('')
      if (r.data.state !== 'finished') t = setTimeout(() => { if (!document.hidden) load(); else t = setTimeout(load, 20000) }, 20000)
    }).catch((x) => { if (alive) setErr(x?.response?.data?.detail || "Couldn't load this match") })
    load()
    return () => { alive = false; clearTimeout(t) }
  }, [l, e])
  useEffect(() => { if (m && m.state === 'upcoming' && tab === 'card') setTab('squads') }, [m?.state])

  const back = () => (window.history.length > 1 ? nav(-1) : nav('/sports'))
  const onPlayer = (id) => id && nav(`/cricket/player/${id}`)
  if (!m) {
    return (
      <div className="pb-28">
        <div className="bg-field-950 text-white px-5 pt-10 md:pt-6 pb-8"><button onClick={back} className="text-xs font-bold text-white/60">← Back</button></div>
        <p className={`text-sm text-center py-10 ${err ? 'text-red-600' : 'text-gray-400'}`}>{err || 'Loading…'}</p>
      </div>
    )
  }
  return (
    <div className="pb-28 md:pb-10">
      <Header m={m} onBack={back} />
      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-4">
        <div className="grid grid-cols-5 gap-1.5">
          {TABS.map(([k, lbl]) => (
            <button key={k} onClick={() => setTab(k)}
              className={`py-1.5 px-1 text-[11px] font-bold border whitespace-nowrap truncate ${tab === k ? 'bg-field-950 text-white border-field-950' : 'bg-white text-gray-700 border-amber-200'}`}>{lbl}</button>
          ))}
        </div>
        {tab === 'card' && (m.innings.length ? [...m.innings].reverse().map((i) => <Innings key={i.number} inn={i} onPlayer={onPlayer} />)
          : <p className="card text-xs text-gray-400">No scorecard yet{m.state === 'upcoming' ? ' - the match hasn\'t started.' : '.'}</p>)}
        {tab === 'balls' && <Balls balls={m.balls} />}
        {tab === 'squads' && (m.squads.some((s) => s.players.length) ? <Squads squads={m.squads} onPlayer={onPlayer} />
          : <p className="card text-xs text-gray-400">The teams aren't announced yet.</p>)}
        {tab === 'info' && <Info m={m} />}
        {tab === 'h2h' && <H2H l={l} e={e} />}
        {err && <p className="text-[11px] text-gray-400 text-center">{err}</p>}
      </div>
    </div>
  )
}

const STAT_ROWS = [
  ['Batting', [['matches', 'Matches'], ['runs', 'Runs'], ['battingAverage', 'Average'], ['highScore', 'Highest'], ['battingStrikeRate', 'Strike rate']]],
  ['Bowling', [['wickets', 'Wickets'], ['bowlingAverage', 'Average'], ['bestBowlingFigures', 'Best'], ['economyRate', 'Economy'], ['bowlingStrikeRate', 'Strike rate']]],
]

export function CricketPlayer() {
  const nav = useNavigate()
  const { id } = useParams()
  const [p, setP] = useState(null)
  const [err, setErr] = useState('')
  const [c, setC] = useState(null)
  const fromCs = id?.startsWith('cs-')
  useEffect(() => {
    setP(null); setC(null); setErr('')
    if (fromCs) setP({})
    else cricketPlayer(id).then((r) => setP(r.data)).catch((x) => setErr(x?.response?.data?.detail || "Couldn't load this player"))
    cricketCareer(id).then((r) => setC(r.data)).catch(() => setC({ formats: [], recent: [] }))
  }, [id])
  const back = () => (window.history.length > 1 ? nav(-1) : nav('/sports'))
  const show = (v) => (v == null || String(v).trim() === '' || String(v).trim() === '-' ? '–' : String(v).trim())
  return (
    <div className="pb-28 md:pb-10">
      <div className="bg-field-950 text-white px-5 pt-10 md:pt-6 pb-5">
        <button onClick={back} className="text-xs font-bold text-white/60 mb-3">← Back</button>
        {p && fromCs && c?.name && <p className="text-lg font-black">{c.name}<span className="block text-xs font-normal text-white/70 mt-1">{c.team}</span></p>}
        {p && !fromCs && (
          <div className="flex items-center gap-4">
            {p.photo ? <img src={p.photo} alt="" className="w-20 h-20 object-cover bg-white/10 shrink-0" onError={(e) => { e.currentTarget.style.display = 'none' }} />
              : <span className="w-20 h-20 bg-white/10 shrink-0" />}
            <div className="min-w-0">
              <p className="text-lg font-black leading-tight">{p.name}</p>
              <p className="text-xs text-white/70 mt-1">{[p.country, p.role].filter(Boolean).join(' · ')}</p>
              <p className="text-[11px] text-white/50 mt-0.5">{[p.age ? `${p.age} years` : null, p.bat, p.bowl].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
        )}
      </div>
      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-4">
        {!p && <p className={`text-sm text-center py-10 ${err ? 'text-red-600' : 'text-gray-400'}`}>{err || 'Loading…'}</p>}
        {c?.formats?.length > 0 && <Career c={c} />}
        {p && !fromCs && !p.stats && !c?.formats?.length && <p className="card text-xs text-gray-400">ESPN's statistics service is busy - career numbers will show when you open this again in a couple of minutes.</p>}
        {p?.stats && !c?.formats?.length && STAT_ROWS.map(([title, rows]) => (
          <div key={title} className="card">
            <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-2">{title} · career (ESPN)</p>
            <div className="grid grid-cols-5 gap-2 text-center">
              {rows.map(([k, l]) => (
                <div key={k}><p className="text-base font-black tabular-nums text-gray-900">{show(p.stats[k])}</p><p className="text-[10px] text-gray-400">{l}</p></div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Today's finished matches, newest first - Results under Sports' Results & stats. */
export function CricketResults() {
  const nav = useNavigate()
  const [d, setD] = useState(null)
  useEffect(() => { cricketLive().then((r) => setD(r.data)).catch(() => setD({ leagues: [] })) }, [])
  if (!d) return <p className="card text-xs text-gray-400">Loading…</p>
  const done = d.leagues.flatMap((l) => l.matches.filter((m) => m.state === 'finished'))
  if (!done.length) return <p className="card text-xs text-gray-400">No finished matches today yet.</p>
  return (
    <div className="space-y-2">
      {done.map((m) => (
        <button key={m.id} onClick={() => nav(cMatchLink(m))} className="card w-full text-left border-2 border-amber-200 hover:border-brand-400">
          <p className="text-[10px] font-black text-gray-400 uppercase tracking-wider truncate">{[m.format, m.league].filter(Boolean).join(' · ')}</p>
          {m.teams.map((t) => (
            <p key={t.id} className="flex items-baseline gap-2 mt-1 text-sm">
              <span className={`flex-1 truncate ${t.winner ? 'font-black text-gray-900' : 'font-semibold text-gray-500'}`}>{t.name}</span>
              <span className="text-xs font-bold tabular-nums text-gray-700">{t.score}</span>
            </p>
          ))}
          <p className="text-[11px] text-brand-600 font-bold mt-1">{m.status}</p>
        </button>
      ))}
    </div>
  )
}

const FMT_NAME = { Test: 'Tests', ODI: 'ODIs', T20I: 'T20 internationals', T20: 'T20 leagues', FC: 'first-class', LA: 'List A' }
const dash = (v) => (v == null || v === '' ? '–' : v)
const shortDay = (s) => (s ? new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '')

/** Careers by format (Cricsheet), and the last dozen matches. */
function Career({ c }) {
  const nav = useNavigate()
  const grid = (title, cols, f) => (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead><tr className="border-b border-amber-100">
          <th className={`${th} text-left`}>{title}</th>{cols.map(([, l]) => <th key={l} className={`${th} text-right`}>{l}</th>)}
        </tr></thead>
        <tbody>
          {c.formats.filter(f).map((x) => (
            <tr key={x.format} className="border-b border-amber-50 last:border-0">
              <td className="px-1.5 py-1.5 font-bold text-gray-900 whitespace-nowrap">{x.format}</td>
              {cols.map(([get, l]) => <td key={l} className={`${td} ${l === 'Runs' || l === 'Wkts' ? 'font-black text-gray-900' : 'text-gray-600'}`}>{dash(get(x))}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
  const bowled = (x) => x.bowl.balls > 0
  return (
    <>
      <div className="card p-0 py-1">
        <p className="px-3 pt-2 pb-1 text-[10px] font-black text-gray-400 uppercase tracking-widest">Batting</p>
        {grid('', [[(x) => x.matches, 'M'], [(x) => x.bat.inns, 'Inns'], [(x) => x.bat.runs, 'Runs'], [(x) => x.bat.hs, 'HS'], [(x) => x.bat.avg, 'Avg'],
          [(x) => x.bat.sr, 'SR'], [(x) => x.bat.hundreds, '100'], [(x) => x.bat.fifties, '50']], () => true)}
      </div>
      {c.formats.some(bowled) && (
        <div className="card p-0 py-1">
          <p className="px-3 pt-2 pb-1 text-[10px] font-black text-gray-400 uppercase tracking-widest">Bowling</p>
          {grid('', [[(x) => x.bowl.overs, 'Overs'], [(x) => x.bowl.wickets, 'Wkts'], [(x) => x.bowl.best, 'Best'], [(x) => x.bowl.avg, 'Avg'],
            [(x) => x.bowl.econ, 'Econ'], [(x) => x.bowl.five_w, '5w']], bowled)}
        </div>
      )}
      <div className="card p-0 py-1">
        <p className="px-3 pt-2 pb-1 text-[10px] font-black text-gray-400 uppercase tracking-widest">Fielding</p>
        {grid('', [[(x) => x.field.catches, 'Catches'], [(x) => x.field.stumpings, 'Stumpings'], [(x) => x.bat.fours, '4s'], [(x) => x.bat.sixes, '6s'], [(x) => x.bat.ducks, 'Ducks']], () => true)}
      </div>
      {c.recent.length > 0 && (
        <div className="card p-0">
          <p className="px-3 pt-3 pb-1 text-[10px] font-black text-gray-400 uppercase tracking-widest">Recent matches</p>
          <div className="divide-y divide-amber-50">
            {c.recent.map((r) => (
              <div key={r.match_id} className="flex items-center gap-2 px-3 py-2 text-xs">
                <span className="w-16 shrink-0 text-gray-400">{shortDay(r.day)}</span>
                <span className="flex-1 min-w-0">
                  <span className="block truncate font-semibold text-gray-900">v {r.opp} <span className="font-normal text-gray-400">· {r.format}</span></span>
                  <span className="block truncate text-[10px] text-gray-400">{r.competition}</span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  {r.bat && <span className="block font-black text-gray-900">{r.bat}</span>}
                  {r.bowl && <span className="block text-gray-600">{r.bowl}</span>}
                </span>
                <span className={`w-4 shrink-0 text-center text-[10px] font-black ${r.won === true ? 'text-green-700' : r.won === false ? 'text-red-600' : 'text-gray-300'}`}>
                  {r.won === true ? 'W' : r.won === false ? 'L' : '–'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      <p className="text-[10px] text-gray-400 text-center">Careers from Cricsheet ({c.formats.map((x) => `${FMT_NAME[x.format]} since ${new Date(x.since).getFullYear()}`).join(', ')})</p>
    </>
  )
}

/** The match's two sides: past meetings in this format and each one's form. */
function H2H({ l, e }) {
  const [d, setD] = useState(null)
  useEffect(() => { cricketH2H(l, e).then((r) => setD(r.data)).catch(() => setD({ available: false })) }, [l, e])
  if (!d) return <p className="card text-xs text-gray-400">Loading…</p>
  if (!d.available) return <p className="card text-xs text-gray-400">No history kept for this kind of match - only Tests, ODIs, T20Is and the big T20 leagues.</p>
  const pill = (won) => <span className={`inline-flex w-5 h-5 items-center justify-center text-[10px] font-black ${won === true ? 'bg-green-600 text-white' : won === false ? 'bg-red-500 text-white' : 'bg-gray-200 text-gray-500'}`}>{won === true ? 'W' : won === false ? 'L' : '–'}</span>
  return (
    <>
      <div className="card">
        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{d.format} meetings · {d.played}</p>
        <div className="grid grid-cols-3 text-center mt-2">
          <div><p className="text-2xl font-black tabular-nums">{d.wins[d.a]}</p><p className="text-[11px] text-gray-500 truncate">{d.a}</p></div>
          <div><p className="text-2xl font-black tabular-nums text-gray-400">{d.other}</p><p className="text-[11px] text-gray-400">draw / tie / NR</p></div>
          <div><p className="text-2xl font-black tabular-nums">{d.wins[d.b]}</p><p className="text-[11px] text-gray-500 truncate">{d.b}</p></div>
        </div>
      </div>
      <div className="card space-y-2">
        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Form · last {d.format} matches, newest first</p>
        {Object.entries(d.form).map(([team, list]) => (
          <div key={team} className="flex items-center gap-2">
            <span className="w-24 shrink-0 truncate text-xs font-bold">{team}</span>
            <span className="flex gap-1 flex-wrap">{list.map((x) => <span key={x.id} title={`v ${x.opp} ${x.result || ''}`}>{pill(x.won)}</span>)}</span>
          </div>
        ))}
      </div>
      {d.matches.length > 0 && (
        <div className="card p-0 divide-y divide-amber-50">
          {d.matches.map((m) => (
            <div key={m.id} className="px-3 py-2.5">
              <p className="text-[10px] text-gray-400">{shortDay(m.day)} · {m.competition}</p>
              <p className="text-xs font-bold text-gray-900 mt-0.5">{m.winner ? `${m.winner} won ${m.result || ''}` : (m.result || 'No result')}</p>
              {m.scores && <p className="text-[11px] text-gray-500 mt-0.5">{m.scores}</p>}
            </div>
          ))}
        </div>
      )}
    </>
  )
}

const playerLink = (x) => (x.cricinfo ? `/cricket/player/${x.cricinfo}` : `/cricket/player/cs-${x.person}`)

/** Players: find anyone in the history by name. */
export function CricketPlayers() {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [list, setList] = useState(null)
  useEffect(() => {
    if (q.trim().length < 3) { setList(null); return undefined }
    const t = setTimeout(() => cricketSearch(q.trim()).then((r) => setList(r.data)).catch(() => setList([])), 300)
    return () => clearTimeout(t)
  }, [q])
  return (
    <div className="space-y-3">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a player - e.g. Kohli, Bumrah, Mandhana"
        className="w-full border border-amber-300 bg-white px-3 py-2.5 text-sm" />
      {list && !list.length && <p className="card text-xs text-gray-400">No one by that name.</p>}
      {list?.length > 0 && (
        <div className="card p-0 divide-y divide-amber-50">
          {list.map((x) => (
            <button key={x.person} onClick={() => nav(playerLink(x))} className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-amber-50/60">
              <span className="flex-1 min-w-0"><span className="block text-sm font-bold text-gray-900 truncate">{x.name}</span>
                <span className="block text-[11px] text-gray-400 truncate">{x.team}</span></span>
              <span className="text-xs text-gray-500 tabular-nums">{x.matches} matches</span>
            </button>
          ))}
        </div>
      )}
      <HistoryNote />
    </div>
  )
}

function HistoryNote() {
  const [h, setH] = useState(null)
  useEffect(() => { cricketHistory().then((r) => setH(r.data)).catch(() => {}) }, [])
  if (!h) return null
  const total = Object.values(h.formats).reduce((a, f) => a + f.matches, 0)
  const s = h.sync || {}
  return (
    <p className="text-[10px] text-gray-400 text-center">
      {total.toLocaleString('en-IN')} matches on file (Cricsheet){Object.entries(h.formats).map(([f, x]) => ` · ${f} ${x.matches.toLocaleString('en-IN')}`).join('')}
      {s.stage && s.stage !== 'idle' && s.stage !== 'waiting' ? ` · still reading ${s.dataset || ''}…` : ''}
    </p>
  )
}

/** Records: most runs and wickets in a format since a year. */
export function CricketRecords() {
  const nav = useNavigate()
  const [fmt, setFmt] = useState('Test')
  const [gender, setGender] = useState('M')
  const [since, setSince] = useState(2015)
  const [league, setLeague] = useState('ipl')
  const [d, setD] = useState(null)
  useEffect(() => {
    setD(null)
    cricketRecords({ format: fmt, gender, since, ...(fmt === 'T20' ? { league: (gender === 'F' ? ['wpl', 'wbb'] : ['ipl', 'bbl']).includes(league) ? league : (gender === 'F' ? 'wpl' : 'ipl') } : {}) }).then((r) => setD(r.data)).catch(() => setD({ batting: [], bowling: [] }))
  }, [fmt, gender, since, league])
  const btn = (on, onClick, label) => (
    <button key={label} onClick={onClick} className={`py-1.5 px-1 text-[11px] font-bold border whitespace-nowrap ${on ? 'bg-field-950 text-white border-field-950' : 'bg-white text-gray-700 border-amber-200'}`}>{label}</button>
  )
  const LG = gender === 'F' ? [['wpl', 'WPL'], ['wbb', 'WBBL']] : [['ipl', 'IPL'], ['bbl', 'BBL']]
  const list = (title, rows, main, rest) => (
    <div className="card p-0">
      <p className="px-3 pt-3 pb-1 text-[10px] font-black text-gray-400 uppercase tracking-widest">{title}</p>
      {!rows.length ? <p className="px-3 pb-3 text-xs text-gray-400">Nothing on file yet.</p> : (
        <div className="divide-y divide-amber-50">
          {rows.map((x, i) => (
            <button key={x.person} onClick={() => nav(playerLink(x))} className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-amber-50/60">
              <span className="w-5 text-[11px] font-bold text-gray-400 tabular-nums">{i + 1}</span>
              <span className="flex-1 min-w-0"><span className="block text-sm font-bold text-gray-900 truncate">{x.name}</span>
                <span className="block text-[10px] text-gray-400">{x.matches} matches · {rest(x)}</span></span>
              <span className="text-base font-black tabular-nums">{main(x)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-4 gap-1.5">{['Test', 'ODI', 'T20I', 'T20'].map((f) => btn(fmt === f, () => setFmt(f), f === 'T20' ? 'Leagues' : f))}</div>
      <div className="grid grid-cols-2 gap-1.5">{[['M', 'Men'], ['F', 'Women']].map(([k, l]) => btn(gender === k, () => setGender(k), l))}</div>
      <div className="grid grid-cols-5 gap-1.5">{[[2000, '2000+'], [2010, '2010+'], [2015, '2015+'], [2020, '2020+'], [new Date().getFullYear() - 1, 'Last 2 yrs']].map(([y, l]) => btn(since === y, () => setSince(y), l))}</div>
      {fmt === 'T20' && <div className="grid grid-cols-2 gap-1.5">{LG.map(([k, l]) => btn(league === k, () => setLeague(k), l))}</div>}
      {!d ? <p className="card text-xs text-gray-400">Loading…</p> : (
        <>
          {list('Most runs', d.batting, (x) => x.runs.toLocaleString('en-IN'), (x) => `avg ${dash(x.avg)} · SR ${dash(x.sr)} · ${x.hundreds}×100 · ${x.fifties}×50`)}
          {list('Most wickets', d.bowling, (x) => x.wickets, (x) => `avg ${dash(x.avg)} · econ ${dash(x.econ)}`)}
        </>
      )}
      <HistoryNote />
    </div>
  )
}
