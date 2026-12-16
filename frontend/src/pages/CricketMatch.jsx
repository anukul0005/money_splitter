import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { cricketLive, cricketMatch, cricketPlayer } from '../api'

/**
 * Cricket, from ESPN (backend cricket.py):
 *  /cricket/match?l=<league>&e=<event> - one match: both sides and their
 *    scores up top, then Scorecard (each innings' batting and bowling),
 *    Ball by ball, Squads and Info. Reloads every 20 seconds while it's on.
 *  /cricket/player/:id - a player's profile and career numbers.
 *  CricketResults - today's finished matches, for Sports' Results & stats.
 */
export const cMatchLink = (m) => `/cricket/match?l=${m.league_id}&e=${m.id}`

const TABS = [['card', 'Scorecard'], ['balls', 'Ball by ball'], ['squads', 'Squads'], ['info', 'Info']]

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
        <div className="grid grid-cols-4 gap-1.5">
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
  useEffect(() => {
    setP(null)
    cricketPlayer(id).then((r) => setP(r.data)).catch((x) => setErr(x?.response?.data?.detail || "Couldn't load this player"))
  }, [id])
  const back = () => (window.history.length > 1 ? nav(-1) : nav('/sports'))
  const show = (v) => (v == null || String(v).trim() === '' || String(v).trim() === '-' ? '–' : String(v).trim())
  return (
    <div className="pb-28 md:pb-10">
      <div className="bg-field-950 text-white px-5 pt-10 md:pt-6 pb-5">
        <button onClick={back} className="text-xs font-bold text-white/60 mb-3">← Back</button>
        {p && (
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
        {p && !p.stats && <p className="card text-xs text-gray-400">ESPN's statistics service is busy - career numbers will show when you open this again in a couple of minutes.</p>}
        {p?.stats && STAT_ROWS.map(([title, rows]) => (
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
