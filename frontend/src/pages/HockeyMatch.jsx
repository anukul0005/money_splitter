import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { hockeyMatch, sportPick } from '../api'
import { BookOdds, useBookOdds, useSportPicks } from '../components/SportPick'
import { Table } from './Hockey'
import { fmtDate } from './Badminton'
import { flagUrl } from '../utils/flags'

/**
 * /hockey/match?s=<series>&m=<match> - one field-hockey match on a page of its
 * own: the two teams and the time (or score), then Details (prices, my pick,
 * the head-to-head and both teams' form), the Table, the full H2H and Odds.
 * Reloads every 30 seconds while it's on.
 */
export const hMatchLink = (seriesId, matchId) => `/hockey/match?s=${seriesId}&m=${matchId}`

const TABS = [['details', 'Details'], ['table', 'Table'], ['h2h', 'H2H'], ['odds', 'Odds']]

const kickoff = (iso) => {
  const d = new Date(iso)
  if (!iso || Number.isNaN(d.getTime())) return ['', '']
  const now = new Date()
  const tom = new Date(now.getTime() + 864e5)
  const day = d.toDateString() === now.toDateString() ? 'Today' : d.toDateString() === tom.toDateString() ? 'Tomorrow'
    : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  return [d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true }), day]
}

/** A team's badge: its country's flag in a circle - or its code, when there's no flag. */
function Crest({ t, size = 'w-14 h-14 text-sm' }) {
  const [bad, setBad] = useState(false)
  const url = flagUrl(t?.code, t?.name)
  return (
    <span className={`${size} rounded-full bg-white/10 border-2 border-white/30 flex items-center justify-center font-black tracking-wider shrink-0 overflow-hidden`}>
      {url && !bad ? <img src={url} alt={t?.code || ''} className="w-full h-full object-cover" onError={() => setBad(true)} />
        : t?.code || (t?.name || '?').slice(0, 3).toUpperCase()}
    </span>
  )
}

/** A small flag beside a code or name, in the cards. */
export function TeamFlag({ code, name, className = 'w-5 h-3.5' }) {
  const [bad, setBad] = useState(false)
  const url = flagUrl(code, name)
  if (!url || bad) return null
  return <img src={url} alt="" className={`${className} object-cover inline-block shrink-0 border border-gray-200`} onError={() => setBad(true)} />
}

function Header({ m, event, onBack }) {
  const [time, day] = kickoff(m.start)
  const live = m.state === 'live'
  const done = m.state === 'finished'
  const side = (t, no) => (
    <div className="flex-1 min-w-0 flex flex-col items-center gap-2 text-center">
      <Crest t={t} />
      <p className={`text-[13px] font-black leading-tight ${done && m.winner && m.winner !== no ? 'text-white/50' : 'text-white'}`}>{t.name}</p>
    </div>
  )
  return (
    <div className="bg-field-950 text-white px-5 pt-10 md:pt-6 pb-5">
      <button onClick={onBack} className="text-xs font-bold text-white/60 mb-3">← Back</button>
      <div className="flex items-center gap-3">
        {side(m.home, 1)}
        <div className="w-28 shrink-0 text-center">
          {m.state === 'upcoming' ? (
            <>
              <p className="text-2xl font-black tabular-nums leading-none">{time}</p>
              <p className="text-xs text-white/70 mt-1">{day}</p>
            </>
          ) : (
            <>
              <p className="text-3xl font-black tabular-nums leading-none">{m.home.goals ?? 0} – {m.away.goals ?? 0}</p>
              {m.home.so != null && <p className="text-[11px] text-amber-300 font-bold mt-1">Shoot-out {m.home.so}–{m.away.so}</p>}
              <p className={`text-[11px] font-black mt-1 ${live ? 'text-red-400' : 'text-white/60'}`}>
                {live ? `● LIVE${m.status ? ` · ${m.status}` : ''}` : 'Full time'}
              </p>
            </>
          )}
        </div>
        {side(m.away, 2)}
      </div>
      <p className="text-[10px] text-white/50 text-center mt-3">
        {event?.name || m.series}{m.round ? ` · ${m.round}` : ''}{m.pool && m.pool !== 'RR' ? ` · Pool ${m.pool}` : ''}
      </p>
    </div>
  )
}

/** Who will win: two big buttons, my pick saved as on the match lists. */
function WhoWins({ m, seriesId, pick, onSaved }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const open = m.state === 'upcoming' && (!m.start || new Date(m.start) > new Date())
  const save = (side) => {
    setBusy(true); setErr('')
    sportPick({ sport: 'hockey', key: String(m.id), side, series_id: seriesId }).then((r) => onSaved(r.data))
      .catch((e) => setErr(e?.response?.data?.detail || "Couldn't save"))
      .finally(() => setBusy(false))
  }
  if (!open && !pick) return null
  return (
    <div className="card space-y-3">
      <div>
        <p className="text-sm font-black text-gray-900">Who will win?</p>
        <p className="text-[11px] text-gray-400">{open ? 'A draw goes to a shoot-out - pick who wins it all' : 'Picks closed at the start'}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[m.home, m.away].map((t, i) => {
          const mine = pick?.side === i + 1
          return (
            <button key={i} disabled={!open || busy} onClick={() => save(i + 1)}
              className={`h-11 border-2 text-[13px] font-black truncate px-2 ${mine ? 'bg-brand-400 border-brand-400 text-white' : 'bg-white border-amber-300 text-gray-800'} disabled:opacity-80`}>
              {mine ? '✓ ' : ''}{t.name}
            </button>
          )
        })}
      </div>
      {err && <p className="text-[11px] text-red-600">{err}</p>}
    </div>
  )
}

function Prices({ m, model, books, setBook, full }) {
  return (
    <div className="card space-y-2">
      <div className="flex items-baseline justify-between">
        <p className="text-sm font-black text-gray-900">{full ? 'Our model' : 'Full-time'}</p>
        {model && <p className="text-[10px] text-gray-400">our model{model.thin ? ' · few matches to go on' : ''}</p>}
      </div>
      {model ? (
        <div className="grid grid-cols-2 gap-2">
          {[m.home, m.away].map((t, i) => (
            <div key={i} className="border border-amber-200 px-3 py-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 truncate"><TeamFlag code={t.code} name={t.name} />{t.code || t.name}</span>
              <span className="text-base font-black tabular-nums text-gray-900">{model.odds[i].toFixed(2)}</span>
            </div>
          ))}
        </div>
      ) : <p className="text-[11px] text-gray-400">No model price for these two yet.</p>}
      {full && model && (
        <div className="space-y-1.5 pt-1 text-[11px]">
          <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">In normal time</p>
          {[[m.home.name, model.probs[0]], ['Draw', model.probs[2]], [m.away.name, model.probs[1]]].map(([n, p]) => (
            <div key={n} className="flex items-center gap-2">
              <span className="w-28 truncate font-semibold text-gray-700">{n}</span>
              <span className="flex-1 h-1.5 bg-gray-100 overflow-hidden"><span className="block h-full bg-brand-400" style={{ width: `${p * 100}%` }} /></span>
              <span className="w-10 text-right font-black tabular-nums">{Math.round(p * 100)}%</span>
            </div>
          ))}
          <p className="text-[10px] text-gray-400">Expected goals {model.goals[0]} – {model.goals[1]}</p>
        </div>
      )}
      {books && (
        <div className="-ml-9 pt-1 border-t border-amber-50">
          <BookOdds sport="hockey" mkey={String(m.id)} entry={books[String(m.id)]} onSaved={setBook}
            open={m.state !== 'finished'} names={[m.home.name, m.away.name]} />
        </div>
      )}
    </div>
  )
}

const RES = { W: 'bg-green-600', L: 'bg-red-600', D: 'bg-gray-400' }

/** The head-to-head: wins each and drawn, then the meetings as chips. */
function H2HCard({ m, h2h, full }) {
  const [a, b] = h2h.teams
  const list = full ? h2h.matches : h2h.matches.slice(0, 4)
  if (!a && !list.length) return <div className="card text-[11px] text-gray-400">FIH has no head-to-head for these two.</div>
  const aIsHome = !a || a.id === m.home.id
  const [ha, hb] = aIsHome ? [a, b] : [b, a]
  return (
    <div className="card space-y-3">
      <p className="text-sm font-black text-gray-900 text-center">{full ? 'Head-to-head' : 'Pre-game H2H'}</p>
      {ha && hb && (
        <div className="flex items-center justify-center gap-4">
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500"><TeamFlag code={m.home.code} name={m.home.name} />{m.home.code}</span>
          <span className="text-2xl font-black tabular-nums">{ha.won}</span>
          <span className="text-[10px] text-gray-400 text-center leading-tight">{ha.drawn}<br />drawn</span>
          <span className="text-2xl font-black tabular-nums">{hb.won}</span>
          <span className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500">{m.away.code}<TeamFlag code={m.away.code} name={m.away.name} /></span>
        </div>
      )}
      {list.length > 0 && (
        <div className={full ? 'space-y-1.5' : 'flex gap-2 overflow-x-auto -mx-1 px-1 pb-1'}>
          {list.map((x) => full ? (
            <div key={x.id} className="flex items-center gap-2 text-[11px] border border-amber-100 px-2 py-1.5">
              <span className="w-20 text-gray-400 shrink-0">{fmtDate(x.day)}</span>
              <span className={`w-9 font-black ${x.winner === 1 ? 'text-gray-900' : 'text-gray-400'}`}>{x.home.code}</span>
              <span className="font-black tabular-nums">{x.home.goals}–{x.away.goals}</span>
              <span className={`w-9 text-right font-black ${x.winner === 2 ? 'text-gray-900' : 'text-gray-400'}`}>{x.away.code}</span>
              <span className="flex-1 min-w-0 truncate text-[10px] text-gray-400 text-right">{x.series}</span>
            </div>
          ) : (
            <div key={x.id} className="shrink-0 bg-amber-50 border border-amber-100 px-3 py-2 text-center">
              <p className="text-[13px] font-black tabular-nums whitespace-nowrap">
                <span className={x.winner === 1 ? 'text-gray-900' : 'text-gray-400'}>{x.home.code}</span>
                {' '}{x.home.goals}–{x.away.goals}{' '}
                <span className={x.winner === 2 ? 'text-gray-900' : 'text-gray-400'}>{x.away.code}</span>
              </p>
              <p className="text-[9px] text-gray-400">{fmtDate(x.day)}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Both teams' last five results, side by side. */
function Form({ m, form }) {
  if (!form[0].length && !form[1].length) return null
  const col = (rows, t) => (
    <div className="flex-1 min-w-0 space-y-1.5">
      <p className="flex items-center gap-1.5 text-[11px] font-black text-gray-700 truncate"><TeamFlag code={t.code} name={t.name} />{t.name}</p>
      {rows.length === 0 && <p className="text-[10px] text-gray-400">No recent results.</p>}
      {rows.map((r) => (
        <div key={r.id} className="flex items-center gap-1.5">
          <span className={`${RES[r.res]} text-white text-[11px] font-black tabular-nums px-1.5 py-0.5 min-w-[3.25rem] text-center`}>
            {r.gf}–{r.ga}{r.so ? ` (${r.so[0]}–${r.so[1]})` : ''}
          </span>
          <span className="flex items-center gap-1 text-[10px] text-gray-500 truncate">v <TeamFlag code={r.opp_code} name={r.opp} className="w-4 h-3" />{r.opp_code || r.opp}</span>
        </div>
      ))}
    </div>
  )
  return (
    <div className="card space-y-3">
      <p className="text-sm font-black text-gray-900 text-center">Team form</p>
      <div className="flex gap-4">{col(form[0], m.home)}{col(form[1], m.away)}</div>
      <p className="text-[10px] text-gray-400">Newest first · green won, red lost, grey drawn · shoot-out in brackets</p>
    </div>
  )
}

export default function HockeyMatch() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const sid = Number(params.get('s'))
  const mid = Number(params.get('m'))
  const tab = params.get('t') || 'details'
  const setTab = (t) => setParams((p) => { const q = new URLSearchParams(p); q.set('t', t); return q }, { replace: true })
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [picks, setPick] = useSportPicks('hockey', true)
  const [books, setBook] = useBookOdds('hockey', true)

  useEffect(() => {
    let alive = true
    const load = () => hockeyMatch(sid, mid).then((r) => { if (alive) { setD(r.data); setErr('') } })
      .catch((e) => { if (alive) setErr(e?.response?.status === 404 ? 'No such match.' : "Couldn't reach FIH just now.") })
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 30000)
    return () => { alive = false; clearInterval(t) }
  }, [sid, mid])

  const back = () => (window.history.length > 1 ? nav(-1) : nav('/sports'))
  if (!d) {
    return (
      <div className="pb-28">
        <div className="bg-field-950 px-5 pt-10 pb-5"><button onClick={back} className="text-xs font-bold text-white/60">← Back</button></div>
        <p className={`text-sm text-center py-10 ${err ? 'text-red-600' : 'text-gray-400'}`}>{err || 'Loading…'}</p>
      </div>
    )
  }
  const m = d.match
  const groups = (d.standings || []).map((g) => ({ ...g, teams: g.teams.map((t) => ({ ...t, mark: t.id === m.home.id || t.id === m.away.id })) }))
  return (
    <div className="pb-28 md:pb-10">
      <Header m={m} event={d.event} onBack={back} />
      <div className="grid grid-cols-4 bg-field-950 border-t border-white/10">
        {TABS.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`py-2.5 text-[12px] font-black border-b-2 ${tab === k ? 'text-white border-brand-400' : 'text-white/50 border-transparent'}`}>{l}</button>
        ))}
      </div>
      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-3">
        {tab === 'details' && (
          <>
            <div className="card flex items-center gap-2 text-[12px]">
              <span className="text-base">🏑</span>
              <span className="flex-1 min-w-0">
                <span className="block font-bold text-gray-800 truncate">{d.event?.name || m.series}</span>
                <span className="block text-[10px] text-gray-400 truncate">{[m.round, m.venue].filter(Boolean).join(' · ')}</span>
              </span>
            </div>
            <Prices m={m} model={d.model} books={books} setBook={setBook} />
            {picks && m.home.name !== 'TBD' && m.away.name !== 'TBD' && (
              <WhoWins m={m} seriesId={sid} pick={picks[String(m.id)]} onSaved={setPick} />
            )}
            <H2HCard m={m} h2h={d.h2h} />
            <Form m={m} form={d.form} />
          </>
        )}
        {tab === 'table' && <Table groups={groups} />}
        {tab === 'h2h' && <H2HCard m={m} h2h={d.h2h} full />}
        {tab === 'odds' && <Prices m={m} model={d.model} books={books} setBook={setBook} full />}
      </div>
    </div>
  )
}
