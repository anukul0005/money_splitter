import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { badmintonGame, badmintonLive, badmintonModel, sportPick } from '../api'
import { BookOdds, useBookOdds, useSportPicks } from '../components/SportPick'
import { Crest, TeamFlag } from '../components/Flags'
import { Detail, EVENT, Match, ROUND, fmtDate } from './Badminton'

/**
 * /betting/badminton-match - one badminton match on a page of its own, as
 * tennis has: the score (refreshed while it's live), its point flow and
 * numbers, the two sides' head-to-head and their last ten going in
 * (routers/badminton.py game).
 */
const short = (side) => side.players.map((p) => p.name.split(' ').slice(-1)[0]).join('/')
const TABS = [['details', 'Details'], ['stats', 'Statistics'], ['h2h', 'H2H'], ['odds', 'Odds']]
const startOf = (m) => (m.time_utc ? new Date(`${m.time_utc.replace(' ', 'T')}Z`) : m.day ? new Date(`${m.day}T00:00:00`) : null)

/** A player's photo in a circle - their initials when BWF has none. */
function Photo({ p, size = 'w-16 h-16' }) {
  const [bad, setBad] = useState(false)
  const initials = (p.name || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  return (
    <span className={`${size} rounded-full bg-white/10 border-2 border-white/40 overflow-hidden flex items-center justify-center text-sm font-black text-white/80 shrink-0`}>
      {p.avatar && !bad ? <img src={p.avatar} alt="" className="w-full h-full object-cover object-top" onError={() => setBad(true)} /> : initials}
    </span>
  )
}

/** One side on the dark header: the player's photo (a pair side by side),
 *  their country's flag in a small square below, then the name(s). */
function HeadSide({ side, dim, onPlayer }) {
  const pair = side.players.length > 1
  return (
    <div className="flex-1 min-w-0 flex flex-col items-center gap-1.5 text-center">
      <div className={`flex ${pair ? '-space-x-3' : ''}`}>
        {side.players.map((p, i) => <Photo key={i} p={p} size={pair ? 'w-14 h-14' : 'w-16 h-16'} />)}
      </div>
      <Crest code={side.country} size="w-7 h-5 text-[8px] border" />
      <div className={`text-[13px] font-black leading-tight ${dim ? 'text-white/50' : 'text-white'}`}>
        {side.players.map((p, i) => (
          <button key={i} onClick={() => p.id && onPlayer(p.id)} className="block w-full truncate">{p.name}</button>
        ))}
        {side.seed && <span className="block text-[10px] font-bold text-white/50">seed {side.seed}</span>}
      </div>
    </div>
  )
}

function Header({ m, tm, onBack, onPlayer }) {
  const st = startOf(m)
  const won = [0, 0]
  ;(m.games || []).forEach(([a, b], k) => { if (m.state !== 'live' || k < m.games.length - 1) { if (a > b) won[0] += 1; else if (b > a) won[1] += 1 } })
  const pill = st ? st.toLocaleString('en-IN', m.time_utc ? { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }
    : { day: 'numeric', month: 'short', year: 'numeric' }) : ''
  return (
    <div className="bg-field-950 text-white px-5 pt-10 md:pt-6 pb-5">
      <button onClick={onBack} className="text-xs font-bold text-white/60 mb-3">← Back</button>
      {pill && <p className="mx-auto w-fit text-[11px] font-bold text-white/80 bg-white/10 rounded-full px-3 py-1 mb-3">{pill}</p>}
      <div className="flex items-center gap-3">
        <HeadSide side={m.side1} dim={m.state === 'finished' && m.winner === 2} onPlayer={onPlayer} />
        <div className="w-24 shrink-0 text-center">
          {m.state === 'upcoming' ? (
            <p className="text-xl font-black text-white/80">vs</p>
          ) : (
            <>
              <p className="text-4xl font-black tabular-nums leading-none">{won[0]} – {won[1]}</p>
              <p className={`text-[11px] font-black mt-1.5 ${m.state === 'live' ? 'text-red-400' : 'text-white/60'}`}>
                {m.state === 'live' ? '● LIVE' : 'Finished'}
              </p>
            </>
          )}
        </div>
        <HeadSide side={m.side2} dim={m.state === 'finished' && m.winner === 1} onPlayer={onPlayer} />
      </div>
      <p className="text-[10px] text-white/50 text-center mt-3">
        {tm?.name || m.tournament}{m.event ? ` · ${EVENT[m.event] || m.event}` : ''}{m.round ? ` · ${ROUND[m.round] || m.round}` : ''}
      </p>
    </div>
  )
}

/** The games, set by set, as a small table. */
function Games({ m }) {
  if (!m.games?.length) return null
  const cols = Math.max(3, m.games.length)
  return (
    <div className="card">
      <div className="grid text-center text-[11px] font-bold text-gray-400 border-b border-gray-100 pb-1.5" style={{ gridTemplateColumns: `minmax(0,1.4fr) repeat(${cols}, minmax(0,1fr))` }}>
        <span />
        {Array.from({ length: cols }, (_, k) => <span key={k}>{['1st', '2nd', '3rd', '4th', '5th'][k]}</span>)}
      </div>
      {[m.side1, m.side2].map((s, i) => (
        <div key={i} className="grid items-center text-center py-1.5" style={{ gridTemplateColumns: `minmax(0,1.4fr) repeat(${cols}, minmax(0,1fr))` }}>
          <span className="flex items-center gap-1.5 text-left text-[11px] font-bold text-gray-700 truncate"><TeamFlag code={s.country} />{short(s)}</span>
          {Array.from({ length: cols }, (_, k) => {
            const g = m.games[k]
            if (!g) return <span key={k} />
            const mine = g[i], theirs = g[1 - i]
            const now = m.state === 'live' && k === m.games.length - 1
            return <span key={k} className={`text-base tabular-nums ${now ? 'text-red-600 font-black' : mine > theirs ? 'font-black text-gray-900' : 'text-gray-400'}`}>{mine}</span>
          })}
        </div>
      ))}
    </div>
  )
}

/** Who will win: two big buttons - the same pick as on Championships' lists. */
function WhoWins({ m, mkey, pick, onSaved }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const st = startOf(m)
  const open = m.state === 'upcoming' && !!m.time_utc && st > new Date()
  if (!open && !pick) return null
  const save = (side) => {
    setBusy(true); setErr('')
    sportPick({ sport: 'badminton', key: mkey, side }).then((r) => onSaved(r.data))
      .catch((e) => setErr(e?.response?.data?.detail || "Couldn't save"))
      .finally(() => setBusy(false))
  }
  return (
    <div className="card space-y-3">
      <div>
        <p className="text-sm font-black text-gray-900">Who will win?</p>
        <p className="text-[11px] text-gray-400">{open ? 'Your pick goes to My picks' : 'Picks closed at the start'}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[m.side1, m.side2].map((s, i) => {
          const mine = pick?.side === i + 1
          return (
            <button key={i} disabled={!open || busy} onClick={() => save(i + 1)}
              className={`h-11 border-2 text-[13px] font-black truncate px-2 flex items-center justify-center gap-1.5 ${mine ? 'bg-brand-400 border-brand-400 text-white' : 'bg-white border-amber-300 text-gray-800'} disabled:opacity-80`}>
              {mine ? '✓ ' : <TeamFlag code={s.country} />}{short(s)}
            </button>
          )
        })}
      </div>
      {err && <p className="text-[11px] text-red-600">{err}</p>}
    </div>
  )
}

/** The head-to-head: wins each, then the meetings as chips (or the full list). */
function H2H({ m, h2h, full, onPlayer }) {
  const singles = m.side1.players.length === 1
  if (full) {
    return (
      <div className="card py-2">
        <p className="text-xs font-black text-gray-800 mb-1">Head-to-head{singles ? '' : ' (as these pairs)'}</p>
        {h2h.matches.map((x) => <Match key={x.id} m={x} onPlayer={onPlayer} showWhen showEvent />)}
        {h2h.matches.length === 0 && <p className="text-xs text-gray-400 py-1">They haven't met in BWF matches since 2018.</p>}
      </div>
    )
  }
  const sideOf = (x) => (x.side1.players.some((p) => p.id && p.id === m.side1.players[0]?.id) ? 1 : 2)
  return (
    <div className="card space-y-3">
      <p className="text-sm font-black text-gray-900 text-center">Pre-game H2H</p>
      <div className="flex items-center justify-center gap-4">
        <span className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500"><TeamFlag code={m.side1.country} />{short(m.side1)}</span>
        <span className="text-2xl font-black tabular-nums">{h2h.wins[0]}</span>
        <span className="text-gray-300">|</span>
        <span className="text-2xl font-black tabular-nums">{h2h.wins[1]}</span>
        <span className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500">{short(m.side2)}<TeamFlag code={m.side2.country} /></span>
      </div>
      {h2h.matches.length === 0 && <p className="text-[11px] text-gray-400 text-center">They haven't met in BWF matches since 2018.</p>}
      {h2h.matches.length > 0 && (
        <div className="flex gap-2 overflow-x-auto -mx-1 px-1 pb-1">
          {h2h.matches.slice(0, 8).map((x) => {
            const flip = sideOf(x) === 2                   // shown from this match's side 1 first
            const g = (x.games || []).map(([a, b]) => (flip ? [b, a] : [a, b]))
            const w = x.winner ? (flip ? 3 - x.winner : x.winner) : 0
            return (
              <div key={x.id} className="shrink-0 bg-amber-50 border border-amber-100 px-3 py-2 text-center">
                <p className="text-[12px] font-black tabular-nums whitespace-nowrap">
                  <span className={w === 1 ? 'text-gray-900' : 'text-gray-400'}>{short(m.side1)}</span>
                  {' '}{g.filter(([a, b]) => a > b).length}–{g.filter(([a, b]) => b > a).length}{' '}
                  <span className={w === 2 ? 'text-gray-900' : 'text-gray-400'}>{short(m.side2)}</span>
                </p>
                <p className="text-[9px] text-gray-400 whitespace-nowrap">{fmtDate(x.day)}{x.tournament ? ` · ${x.tournament}` : ''}</p>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Both sides' last results going in, side by side. */
function FormCard({ m, form }) {
  return (
    <div className="card space-y-3">
      <p className="text-sm font-black text-gray-900 text-center">Form</p>
      <div className="flex gap-4">
        {form.map((f, i) => {
          const s = i ? m.side2 : m.side1
          return (
            <div key={i} className="flex-1 min-w-0 space-y-1.5">
              <p className="flex items-center gap-1.5 text-[11px] font-black text-gray-700 truncate"><TeamFlag code={s.country} />{short(s)} · {f.w}–{f.l}</p>
              <div className="flex flex-wrap gap-0.5">
                {f.results.map((r, k) => (
                  <span key={k} className={`w-5 h-5 text-[10px] font-black flex items-center justify-center text-white ${r === 'W' ? 'bg-green-600' : 'bg-red-600'}`}>{r}</span>
                ))}
              </div>
              {f.results.length === 0 && <p className="text-[10px] text-gray-400">Nothing on file before this.</p>}
            </div>
          )
        })}
      </div>
      <p className="text-[10px] text-gray-400">Last matches going in, newest first.</p>
    </div>
  )
}

export default function BadmintonMatch() {
  const nav = useNavigate()
  const [q, setQ] = useSearchParams()
  const t = q.get('t'), code = q.get('code')
  const tab = q.get('tab') || 'details'
  const setTab = (v) => setQ((p) => { const x = new URLSearchParams(p); x.set('tab', v); return x }, { replace: true })
  const [d, setD] = useState(null)
  const [live, setLive] = useState(null)
  useEffect(() => {
    setD(null); setLive(null)
    badmintonGame(t, code).then((r) => setD(r.data)).catch(() => setD({ error: true }))
  }, [t, code])
  // While it's on (or about to be), the score comes from the live feed every 30 seconds
  const on = d?.match && d.match.state !== 'finished'
  useEffect(() => {
    if (!on) return undefined
    let alive = true
    const load = () => badmintonLive().then((r) => {
      const m = r.data.tournaments.flatMap((x) => x.matches).find((x) => String(x.tournament_id) === t && x.code === code)
      if (alive && m) setLive(m)
    }).catch(() => {})
    load()
    const id = setInterval(() => { if (!document.hidden) load() }, 30000)
    return () => { alive = false; clearInterval(id) }
  }, [on, t, code])

  // My pick of the winner - the same one as on Championships' lists (by the live feed's match id)
  const [picks, setPick] = useSportPicks('badminton', !!on)
  const onPlayer = (pid) => nav(`/betting?sport=badminton&btab=players&bp=${pid}`)
  const back = () => (window.history.length > 1 ? nav(-1) : nav('/sports'))
  if (!d || d.error) {
    return (
      <div className="pb-28">
        <div className="bg-field-950 px-5 pt-10 pb-5"><button onClick={back} className="text-xs font-bold text-white/60">← Back</button></div>
        <p className={`text-sm text-center py-10 ${d?.error ? 'text-red-600' : 'text-gray-400'}`}>{d?.error ? "Couldn't find this match." : 'Loading…'}</p>
      </div>
    )
  }
  // the live feed has no photos - keep the stored ones by player id
  const pics = Object.fromEntries([d.match.side1, d.match.side2].flatMap((s) => s.players).map((p) => [p.id, p.avatar]))
  const withPics = (s) => ({ ...s, players: s.players.map((p) => ({ ...p, avatar: p.avatar || pics[p.id] })) })
  const m0 = live ? { ...d.match, ...live, tournament: d.match.tournament } : d.match
  const m = { ...m0, side1: withPics(m0.side1), side2: withPics(m0.side2) }
  const tm = d.tournament
  return (
    <div className="pb-28 md:pb-10">
      <Header m={m} tm={tm} onBack={back} onPlayer={onPlayer} />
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
              {tm?.logo ? <img src={tm.logo} alt="" className="w-7 h-7 object-contain" onError={(e) => { e.currentTarget.style.display = 'none' }} /> : <span className="text-base">🏸</span>}
              <span className="flex-1 min-w-0">
                <span className="block font-bold text-gray-800 truncate">{tm?.name || m.tournament}</span>
                <span className="block text-[10px] text-gray-400 truncate">
                  {[EVENT[m.event] || m.event, ROUND[m.round] || m.round, tm?.category?.replace(/^(HSBC )?BWF (World )?Tour (?=Super)/, '')].filter(Boolean).join(' · ')}
                </span>
              </span>
            </div>
            <Games m={m} />
            {m.model && (
              <div className="card space-y-2">
                <div className="flex items-baseline justify-between">
                  <p className="text-sm font-black text-gray-900">{m.state === 'finished' ? 'Our odds before the match' : 'Full-time'}</p>
                  <button onClick={() => setTab('odds')} className="text-[10px] font-bold text-brand-600">more ›</button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {[m.side1, m.side2].map((s, i) => (
                    <div key={i} className="border border-amber-200 px-3 py-2 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[11px] font-bold text-gray-500 truncate"><TeamFlag code={s.country} />{short(s)}</span>
                      <span className="text-base font-black tabular-nums text-gray-900">{m.model.odds[i].toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {live && picks && m.side1.players[0]?.name !== 'TBD' && m.side2.players[0]?.name !== 'TBD' && (
              <WhoWins m={m} mkey={String(live.id)} pick={picks[String(live.id)]} onSaved={setPick} />
            )}
            <H2H m={m} h2h={d.h2h} onPlayer={onPlayer} />
            <FormCard m={m} form={d.form} />
          </>
        )}
        {tab === 'stats' && (
          m.state === 'upcoming' ? <p className="card text-[11px] text-gray-400">The numbers come in once it starts.</p>
            : <div className="card py-2"><Detail m={m} /></div>
        )}
        {tab === 'h2h' && (
          <>
            <H2H m={m} h2h={d.h2h} full onPlayer={onPlayer} />
            {d.form.map((f, i) => (
              <div key={i} className="card py-2">
                <p className="flex items-center gap-1.5 text-xs font-black text-gray-800 mb-1"><TeamFlag code={(i ? m.side2 : m.side1).country} />{short(i ? m.side2 : m.side1)} - last {f.results.length}</p>
                {f.matches.map((x) => <Match key={x.id} m={x} showWhen showEvent />)}
                {f.matches.length === 0 && <p className="text-xs text-gray-400 py-1">Nothing on file before this.</p>}
              </div>
            ))}
          </>
        )}
        {tab === 'odds' && (m.model ? <OurOdds m={m} /> : <p className="card text-[11px] text-gray-400">No model price for this match.</p>)}
      </div>
    </div>
  )
}

/** Our own odds for the match (backend badminton_model): each side's chance
 *  and fair price, and whether it goes to 3 games - from before the match
 *  once it's played - with how the model has done on past matches. */
function OurOdds({ m }) {
  const [rec, setRec] = useState(null)
  const [books, setBook] = useBookOdds('badminton', true)
  useEffect(() => { badmintonModel().then((r) => setRec(r.data)).catch(() => {}) }, [])
  const o = m.model
  const bk = books?.[String(m.id)]
  const bp = bk ? (1 / bk.odds[0]) / (1 / bk.odds[0] + 1 / bk.odds[1]) : null
  const name = (s) => s.players.map((p) => p.name.split(' ').slice(-1)[0]).join(' / ')
  const pct = (p) => `${Math.round(100 * p)}%`
  const done = m.state === 'finished'
  const right = done && m.winner ? (o.p1 >= 0.5) === (m.winner === 1) : null
  const three = done && m.games?.length ? m.games.length === 3 : null
  return (
    <div className="card">
      <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">{done ? 'Our odds before the match' : 'Our odds'}</p>
      <table className="w-full text-xs mt-1.5">
        <thead>
          <tr className="text-[9px] font-black text-gray-500 uppercase tracking-wider">
            <th className="py-1 text-left">Side</th><th className="py-1 text-right">Chance</th><th className="py-1 text-right">Odds</th>
            {bk && <th className="py-1 text-right">{bk.book || 'Book'}</th>}
          </tr>
        </thead>
        <tbody>
          {[m.side1, m.side2].map((s, i) => {
            const p = i ? 1 - o.p1 : o.p1
            return (
              <tr key={i} className="border-t border-gray-100">
                <td className="py-1.5 pl-1 font-bold text-gray-900 truncate max-w-[160px]">
                  {name(s)}{m.winner === i + 1 && <span className="ml-1 text-green-600 font-black">✓</span>}
                </td>
                <td className="py-1.5 text-right tabular-nums text-gray-500">{pct(p)}</td>
                <td className={`py-1.5 text-right tabular-nums ${p >= 0.5 ? 'font-black text-gray-900' : 'font-semibold text-gray-600'}`}>{o.odds[i].toFixed(2)}</td>
                {bk && (
                  <td className="py-1.5 text-right tabular-nums font-semibold text-gray-700">
                    {bk.odds[i].toFixed(2)}
                    <span className="block text-[9px] font-normal text-gray-400">{pct(i ? 1 - bp : bp)}{bk.odds[i] > o.odds[i] ? ' · above ours' : ''}</span>
                  </td>
                )}
              </tr>
            )
          })}
          <tr className="border-t border-gray-100">
            <td className="py-1.5 pl-1 text-gray-800 font-semibold">Goes to 3 games{three != null && <span className={`ml-1 font-black ${three ? 'text-green-600' : 'text-gray-400'}`}>{three ? '✓' : '✗'}</span>}</td>
            <td className="py-1.5 text-right tabular-nums text-gray-500">{pct(o.p3)}</td>
            <td className="py-1.5 text-right tabular-nums font-semibold text-gray-700">{o.three.toFixed(2)} <span className="text-gray-400 font-normal">/ 2 games {o.two.toFixed(2)}</span></td>
            {bk && <td />}
          </tr>
        </tbody>
      </table>
      {o.parts && <Parts parts={o.parts} first={name(m.side1)} />}
      {books && (
        <div className="-ml-9 mt-1">
          <BookOdds sport="badminton" mkey={String(m.id)} entry={bk} onSaved={setBook} ours={o.odds} open={m.state !== 'finished'}
            names={[m.side1, m.side2].map((s) => s.players.map((p) => p.name).join(' / '))} />
        </div>
      )}
      {bk && <p className="text-[10px] text-gray-500 mt-1">Bookmaker's chance is with its {(100 * bk.margin).toFixed(1)}% margin taken out. Where its price is above ours, it's paying more than we think fair.</p>}
      {right != null && (
        <p className={`text-[11px] font-bold mt-2 ${right ? 'text-green-700' : 'text-red-600'}`}>
          {right ? '✓ The favourite won' : '✗ The outsider won'}
        </p>
      )}
      <p className="text-[10px] text-gray-400 mt-2">
        Worked out from every BWF result since 2018: each player's rally strength in this event (a pair as the two together), moved by the share of points won in each match.
        Fair prices - no bookmaker margin, so a bookmaker would offer a little less.
        {o.thin && ' Someone here has under 3 matches on file, so take these with a pinch of salt.'}
        {rec?.matches > 0 && ` Since ${fmtDate(rec.since)} it has picked the winner of ${Math.round(100 * rec.right)}% of ${rec.matches.toLocaleString('en-IN')} matches, and what it calls 75% comes in about ${Math.round(100 * (rec.bands.find((b) => b.from === 70)?.came_in || 0.75))}% of the time.`}
      </p>
    </div>
  )
}

/** How side 1's chance was built up, factor by factor (backend badminton_model.predict). */
function Parts({ parts, first }) {
  const steps = [['Rating (results since 2018)', parts.rating], ['+ home country', parts.home], ['+ tiredness at this event', parts.fatigue],
    ['+ world ranking', parts.ranking], ['+ recent form', parts.form],
    ...(parts.h2h != null ? [['+ head-to-head', parts.h2h]] : [])]
  const hh = parts.h2h_info
  const pts = (x) => (x == null ? 'outside top 200' : `${Math.round(x).toLocaleString('en-IN')} pts`)
  const fm = (x) => `${x > 0 ? '+' : ''}${Math.round(100 * x)}%`
  return (
    <div className="mt-2 border-t border-gray-100 pt-1.5">
      <p className="text-[9px] font-black text-gray-500 uppercase tracking-wider">How {first}'s chance is built</p>
      {steps.map(([k, v], i) => {
        const d = i ? v - steps[i - 1][1] : null
        return (
          <div key={k} className="flex text-[11px] py-0.5">
            <span className="flex-1 text-gray-600">{k}</span>
            {d != null && <span className={`w-12 text-right tabular-nums ${Math.abs(d) < 0.0005 ? 'text-gray-300' : d > 0 ? 'text-green-700' : 'text-red-600'}`}>{d > 0 ? '+' : ''}{(100 * d).toFixed(1)}</span>}
            <span className="w-12 text-right tabular-nums font-bold text-gray-900">{Math.round(100 * v)}%</span>
          </div>
        )
      })}
      <p className="text-[10px] text-gray-400 mt-0.5">
        Ranking points {pts(parts.points[0])} v {pts(parts.points[1])}. Form, last 10 matches - won beyond what was expected: {fm(parts.form_sides[0])} v {fm(parts.form_sides[1])}.
      </p>
      {hh && (
        <p className="text-[10px] text-gray-400 mt-0.5">
          {hh.meetings
            ? <>Head-to-head (since 2018): {first} {hh.wins[0]}-{hh.wins[1]} in {hh.meetings} meetings, {fm(hh.beyond)} wins a meeting beyond what we expected. </>
            : 'Not met before (since 2018). '}
          {hh.applied ? <b className="text-gray-600">A consistent pattern over 6+ meetings - counted.</b>
            : hh.meetings >= 6 ? 'No consistent pattern - not counted.'
              : hh.meetings ? 'Under 6 meetings - not counted.' : ''}
        </p>
      )}
    </div>
  )
}
