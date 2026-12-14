import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { onBackInView, tennisEarlyBreak, tennisFanVote, tennisFans, tennisLive, tennisOdds, tennisOddsLive, tennisLiveFeed, tennisMatchup } from '../api'
import { LiveRow, MatchRow, ROUND_NAME, SURFACE, Safe, ScoreText, fmtShort, matchLink, parseScore, startTime, useLivePoints, withPoints } from './BettingAnalytics'
import { Crest } from '../components/Flags'

/**
 * /betting/match - one match: the result (or the live score, refreshed),
 * then the head-to-head, the two players side by side - records, and how
 * their sets go (over 8.5 games, tie-breaks) on this surface - and each
 * one's last ten matches. ?id= for a match in the results; ?espn= with the
 * players' ids (a, b) and names (an, bn) for a live or upcoming one.
 */
const pct = (n, d) => (d ? Math.round((100 * n) / d) : null)
const THIN = 20                                     // fewer tour-level matches than this: the numbers are thin

function Side({ label, a, b, fmt = (v) => v, better = 'high' }) {
  const na = typeof a === 'number' ? a : null, nb = typeof b === 'number' ? b : null
  const lead = na != null && nb != null && na !== nb ? ((na > nb) === (better === 'high') ? 'a' : 'b') : null
  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 py-1.5 border-t border-gray-100 first:border-t-0">
      <p className={`text-sm tabular-nums ${lead === 'a' ? 'font-black text-gray-900' : 'font-semibold text-gray-500'}`}>{a == null ? '—' : fmt(a, 'a')}</p>
      <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest text-center max-w-[120px] leading-tight">{label}</p>
      <p className={`text-sm tabular-nums text-right ${lead === 'b' ? 'font-black text-gray-900' : 'font-semibold text-gray-500'}`}>{b == null ? '—' : fmt(b, 'b')}</p>
    </div>
  )
}

/** A player's ranking now, beside their name. */
const Rank = ({ r }) => (r ? <span className="ml-1 text-[10px] font-semibold text-gray-400">#{r}</span> : null)

const rec = (r) => (r && r.won + r.lost ? `${r.won}–${r.lost}` : null)
const recPct = (r) => (r && r.won + r.lost ? r.pct : null)

function Form({ p, name, nav }) {
  if (!p?.last?.length) return null
  return (
    <div className="card">
      <div className="flex items-center gap-2">
        <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest flex-1">{name} · last {p.last.length}</p>
        <div className="flex gap-0.5">
          {[...p.last].reverse().map((x) => (
            <span key={x.id} className={`w-4 h-4 rounded-sm text-[9px] font-black text-white flex items-center justify-center ${x.won ? 'bg-green-600' : 'bg-red-500'}`}>{x.won ? 'W' : 'L'}</span>
          ))}
        </div>
      </div>
      {p.last.map((x) => (
        <button key={x.id} onClick={() => nav(matchLink(x))} className="w-full text-left flex items-baseline gap-2 py-1 border-t border-gray-100 first:border-t-0 mt-1 text-[11px]">
          <span className={`w-3 font-black ${x.won ? 'text-green-700' : 'text-red-600'}`}>{x.won ? 'W' : 'L'}</span>
          <span className="flex-1 min-w-0">
            <span className="font-bold text-gray-800">{x.opponent}</span>
            {x.opp_rank && <span className="text-[9px] text-gray-400"> #{x.opp_rank}</span>}
            <span className="block text-[10px] text-gray-400 truncate">{fmtShort(x.date)} · {x.tournament} · {ROUND_NAME[x.round] || x.round}</span>
          </span>
          <span className="tabular-nums text-gray-600 whitespace-nowrap"><ScoreText score={x.score} won={x.won} /></span>
        </button>
      ))}
    </div>
  )
}

const LINE = {
  break: 'text-red-600 font-black', set: 'text-gray-900 font-black bg-amber-50 -mx-2 px-2 rounded',
  end: 'text-gray-900 font-black bg-amber-50 -mx-2 px-2 rounded', game: 'text-gray-900 font-bold',
  bp: 'text-amber-700 font-bold', ace: 'text-green-700 font-bold', df: 'text-red-500 font-semibold',
  point: 'text-gray-600', info: 'text-gray-400 italic',
}

/** Live text commentary, point by point (WTA only: built from the WTA's live scoring), every 5 seconds. */
function Commentary({ espn, tour, names }) {
  const [f, setF] = useState(null)
  const [all, setAll] = useState(false)
  useEffect(() => {
    if (tour !== 'WTA') return undefined
    let alive = true
    const load = () => tennisLiveFeed(espn).then((r) => { if (alive) setF(r.data) }).catch(() => {})
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 5000)
    const off = onBackInView(() => load())
    return () => { alive = false; clearInterval(t); off() }
  }, [espn, tour])
  const head = <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Commentary</p>
  if (tour !== 'WTA') {
    return <div className="card">{head}<p className="text-[11px] text-gray-400 mt-1">Point-by-point commentary is for WTA matches only - no open source carries the ATP's points.</p></div>
  }
  if (!f) return <div className="card">{head}<p className="text-[11px] text-gray-400 mt-1">Loading…</p></div>
  const st = f.stats || {}
  const lines = all ? f.lines : f.lines.slice(0, 25)
  const stat = (label, k, fmt = (v) => v) => st[k] && (
    <div className="grid grid-cols-[1fr_auto_1fr] text-[11px] tabular-nums">
      <span className="font-bold text-gray-900">{st[k][0] != null ? fmt(st[k][0]) : '–'}</span>
      <span className="text-gray-400 text-center px-2">{label}</span>
      <span className="font-bold text-gray-900 text-right">{st[k][1] != null ? fmt(st[k][1]) : '–'}</span>
    </div>
  )
  return (
    <div className="card">
      <div className="flex items-center">{head}{f.live !== false && f.found && <span className="ml-auto flex items-center gap-1 text-[9px] font-black text-red-600"><span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse" />LIVE</span>}</div>
      {f.found && Object.keys(st).length > 0 && (
        <div className="mt-2 mb-2 pb-2 border-b border-gray-100 space-y-0.5">
          <div className="grid grid-cols-[1fr_auto_1fr] text-[10px] font-black text-gray-500"><span className="truncate">{names[0]}</span><span /><span className="truncate text-right">{names[1]}</span></div>
          {stat('Aces', 'aces')}
          {stat('Double faults', 'dfs')}
          {stat('1st-serve points won', 'first_won', (v) => `${v}%`)}
          {stat('Break points won', 'bp', (v) => `${v[0]}/${v[1]}`)}
        </div>
      )}
      {!f.found && <p className="text-[11px] text-gray-400 mt-1">Commentary starts with the first point the WTA's live scoring shows for this match.</p>}
      {lines.map((l, i) => (
        <div key={f.lines.length - i} className={`flex gap-2 py-1 border-t border-gray-50 first:border-t-0 text-[12px] ${LINE[l.kind] || 'text-gray-600'}`}>
          <span className="w-12 shrink-0 text-[10px] font-normal text-gray-400 tabular-nums pt-px">
            {new Date(l.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' }).replace(/\s?[ap]m$/i, '')}
          </span>
          <span className="flex-1">{l.text}</span>
        </div>
      ))}
      {f.lines.length > 25 && !all && (
        <button onClick={() => setAll(true)} className="mt-2 text-[11px] font-bold text-brand-600">Show all {f.lines.length} lines</button>
      )}
    </div>
  )
}

/**
 * Where the set being played stands: the games, the leader, and how many breaks
 * up they are - worked out from who serves now (players alternate serve, so the
 * games each has served are known; every break moves the gap by two from that).
 */
function setState(live) {
  const [p0, p1] = live.players
  const g0 = p0.games?.[p0.games.length - 1] ?? 0, g1 = p1.games?.[p1.games.length - 1] ?? 0
  const hi = Math.max(g0, g1), lo = Math.min(g0, g1)
  const setNo = Math.max(p0.games?.length || 0, 1)
  if ((hi >= 6 && hi - lo >= 2) || (hi === 7 && lo === 6)) return { done: true, setNo }
  const g = g0 + g1
  const srv = p0.serving ? 0 : p1.serving ? 1 : null
  let net = null                                    // breaks player 0 is up in this set
  if (srv != null && !(g0 === 6 && g1 === 6)) {
    const first = g % 2 === 0 ? srv : 1 - srv       // who served the set's first game
    const served = [0, 0]
    served[first] = Math.ceil(g / 2); served[1 - first] = Math.floor(g / 2)
    const x = (g0 - g1 - (served[0] - served[1])) / 2
    if (Number.isInteger(x)) net = x
  }
  const leader = g0 > g1 ? 0 : g1 > g0 ? 1 : null
  const breaks = net == null || leader == null ? null : Math.abs(net) * (Math.sign(net) === (leader === 0 ? 1 : -1) ? 1 : -1)
  return { g0, g1, hi, lo, g, setNo, leader, breaks, tiebreak: g0 === 6 && g1 === 6 }
}

const P = (n, d) => (d ? (100 * n) / d : null)
const fmtPct = (v) => (v == null ? '—' : `${Math.round(v)}%`)

/** One line of a player's side: theirs, the tour's, and the gap. */
function PSide({ label, mine, avg, i }) {
  const p = mine ? P(mine[i], mine[0]) : null, t = avg ? P(avg[i], avg[0]) : null
  const few = !mine?.[0] || mine[0] < 5
  const diff = p != null && t != null && !few ? p - t : null
  return (
    <div className="grid grid-cols-[1fr_auto_auto] items-baseline gap-2 py-1 border-t border-gray-100 first:border-t-0">
      <span className="text-[11px] text-gray-700">{label}</span>
      <span className={`text-sm font-black tabular-nums text-right ${few ? 'text-gray-300' : 'text-gray-900'}`}>
        {fmtPct(p)}<span className="text-[9px] font-semibold text-gray-400"> {mine?.[0] ? `${mine[i]}/${mine[0]}` : ''}</span>
      </span>
      <span className="text-[10px] font-bold tabular-nums text-gray-500 w-20 text-right">
        tour {fmtPct(t)}{diff != null && <span className={diff >= 5 ? ' text-green-600' : diff <= -5 ? ' text-red-500' : ' text-gray-400'}> {diff > 0 ? '+' : ''}{Math.round(diff)}</span>}
      </span>
    </div>
  )
}

/**
 * The live set's score, read against the stats: how often sets at this exact
 * score (and breaks up) ended under / over 8.5 games, and the leader's and the
 * trailer's own early-break record from their side (Match Charting Project).
 */
function ScoreStats({ live, eb, players, names }) {
  const st = setState(live)
  const T = eb?.tours?.[live.tour]
  if (!T) return null
  const head = <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">At this score · set {st.setNo}</p>
  if (st.done) return null
  const last = (n) => n.split(' ').slice(-1)[0]
  const avg = players.find((x) => x?.early_break?.avg)?.early_break?.avg
  const surfaceOver = (pl) => {
    const x = pl?.sets_surface_12_months?.sets ? pl.sets_surface_12_months : pl?.sets_12_months
    return x?.sets ? { p: P(x.over, x.sets), n: x.sets, surface: x === pl?.sets_surface_12_months } : null
  }

  if (st.leader == null) {
    return (
      <div className="card">
        {head}
        <p className="text-sm font-bold text-gray-900 mt-1">Level at {st.g0}-{st.g1}{st.tiebreak ? ' - tie-break' : ''}</p>
        <p className="text-[11px] text-gray-500 mt-0.5">
          {st.g >= 9 || st.tiebreak ? 'The set is already over 8.5 games.' : 'No one is ahead yet - the scoreline stats start once a player leads.'}
        </p>
        {[0, 1].map((i) => {
          const o = surfaceOver(players[i])
          return o && <p key={i} className="text-[11px] text-gray-600 mt-1"><b>{last(names[i])}</b>: {Math.round(o.p)}% of their sets over 8.5 ({o.n} sets, 12 months{o.surface ? ', this surface' : ''})</p>
        })}
      </div>
    )
  }

  const L = st.leader, Tr = 1 - L
  const k = `${st.hi}-${st.lo}`
  const kb = st.breaks != null && st.breaks >= 0 ? `${k}/${st.breaks}` : null
  const exact = (kb && T.by_score?.[kb]?.n >= 30) ? T.by_score[kb] : null
  const any = T.by_score?.[k]
  const c = exact || any
  const under = c?.n ? P(c.under, c.n) : null
  const overDone = st.g >= 9
  const lead = players[L]?.early_break?.player, trail = players[Tr]?.early_break?.player
  const breakUp = st.breaks != null && st.breaks > 0
  const odds = (v) => (v ? (100 / v).toFixed(2) : '—')
  return (
    <div className="card">
      {head}
      <p className="text-sm font-black text-gray-900 mt-1">
        {last(names[L])} leads {st.hi}-{st.lo}
        <span className="text-[11px] font-bold text-gray-500">
          {' · '}{st.breaks == null ? 'breaks not known' : st.breaks === 0 ? 'on serve' : `${st.breaks} break${st.breaks > 1 ? 's' : ''} up`}
        </span>
      </p>

      {/* the set at this score, on the whole tour */}
      {overDone ? (
        <p className="text-[11px] text-gray-500 mt-1">{st.g} games played - the set is already over 8.5.</p>
      ) : c?.n ? (
        <div className="grid grid-cols-2 gap-2 mt-2">
          <div className="bg-green-50 border border-green-200 px-2.5 py-2">
            <p className="text-[9px] font-black text-green-800 uppercase tracking-widest">Set under 8.5</p>
            <p className="text-xl font-black text-green-800 tabular-nums">{fmtPct(under)}</p>
            <p className="text-[10px] text-green-900/70">break-even odds {odds(under)}</p>
          </div>
          <div className="bg-amber-50 border border-amber-200 px-2.5 py-2">
            <p className="text-[9px] font-black text-amber-800 uppercase tracking-widest">Set over 8.5</p>
            <p className="text-xl font-black text-amber-800 tabular-nums">{fmtPct(under == null ? null : 100 - under)}</p>
            <p className="text-[10px] text-amber-900/70">break-even odds {odds(under == null ? null : 100 - under)}</p>
          </div>
          <p className="col-span-2 text-[10px] text-gray-400">
            {live.tour} sets that were at {k}{exact ? ` with the leader ${st.breaks === 0 ? 'on serve' : `${st.breaks} break${st.breaks > 1 ? 's' : ''} up`}` : ''}: {c.n.toLocaleString('en-IN')} charted sets
            {exact && any && any.n !== c.n ? ` (any ${k}: ${fmtPct(P(any.under, any.n))} under)` : ''}.
          </p>
        </div>
      ) : (
        <p className="text-[11px] text-gray-400 mt-1">Too few charted sets at {k} to say.</p>
      )}

      {/* the leader, from their side */}
      <div className="mt-3">
        <p className="text-[10px] font-black text-green-700 uppercase tracking-widest">▲ {names[L]} - ahead</p>
        {lead ? (
          breakUp ? (
            <>
              <p className="text-[10px] text-gray-400">Sets where they broke early ({lead.broke[0]} charted):</p>
              <PSide label="Set ends under 8.5" mine={lead.broke} avg={avg?.broke} i={1} />
              <PSide label="They win the set" mine={lead.broke} avg={avg?.broke} i={2} />
              <PSide label="They close it 6-2 or better" mine={lead.broke} avg={avg?.broke} i={3} />
            </>
          ) : (
            <>
              <p className="text-[10px] text-gray-400">All their charted sets ({lead.all[0]}):</p>
              <PSide label="Set ends under 8.5" mine={lead.all} avg={avg?.all} i={1} />
              <PSide label="They win the set" mine={lead.all} avg={avg?.all} i={2} />
            </>
          )
        ) : <p className="text-[11px] text-gray-400">Too few of their sets are charted - the tour's figure above stands for them.</p>}
        {(() => { const o = surfaceOver(players[L]); return o && <p className="text-[10px] text-gray-500 mt-1">Their sets over 8.5: {Math.round(o.p)}% of {o.n} (12 months{o.surface ? ', this surface' : ''})</p> })()}
      </div>

      {/* the one behind */}
      <div className="mt-3">
        <p className="text-[10px] font-black text-red-600 uppercase tracking-widest">▼ {names[Tr]} - behind</p>
        {trail ? (
          breakUp ? (
            <>
              <p className="text-[10px] text-gray-400">Sets where they were broken early ({trail.broken[0]} charted):</p>
              <PSide label="Set ends under 8.5" mine={trail.broken} avg={avg?.broken} i={1} />
              <PSide label="They still win the set" mine={trail.broken} avg={avg?.broken} i={2} />
            </>
          ) : (
            <>
              <p className="text-[10px] text-gray-400">All their charted sets ({trail.all[0]}):</p>
              <PSide label="Set ends under 8.5" mine={trail.all} avg={avg?.all} i={1} />
              <PSide label="They win the set" mine={trail.all} avg={avg?.all} i={2} />
            </>
          )
        ) : <p className="text-[11px] text-gray-400">Too few of their sets are charted - the tour's figure above stands for them.</p>}
        {(() => { const o = surfaceOver(players[Tr]); return o && <p className="text-[10px] text-gray-500 mt-1">Their sets over 8.5: {Math.round(o.p)}% of {o.n} (12 months{o.surface ? ', this surface' : ''})</p> })()}
      </div>

      <p className="text-[10px] text-gray-400 mt-2">
        Under 8.5 = the set ends 6-2 or wider. "Broke early" = a break in the set's first 4 games. Match Charting Project, {eb.from_year} on;
        break-even odds are 100 ÷ the % - a price above them pays if the rate holds. Updates with the score.
      </p>
    </div>
  )
}

/** 5-4 and 4-5 (backend tennis_pressure): serving for the set, and serving
 *  to stay in it - how often each player was broken there, side by side
 *  with the tour. Shown all match, quietly; when a set reaches one of the
 *  two scores the card comes forward and reads the row out. */
const PRESSURE_ROWS = [
  ['s54', 'Ahead 5-4, serving to win the set', 'hold = set won · broken = back to 5-5'],
  ['s45', 'Behind 4-5, serving to stay in the set', 'hold = 5-5 · broken = set lost 4-6'],
]
function PressureCard({ players, names, live }) {
  const data = players.map((p) => p?.pressure)
  if (!data.some((x) => x?.player)) return null
  const avg = data.find((x) => x?.avg)?.avg || {}
  const last = (n) => (n || '').split(' ').slice(-1)[0]
  const pct = (c) => (c?.[0] ? (100 * (c[0] - c[1])) / c[0] : null)    // [games served, held] -> % broken
  // live: which of these games is being played now, and by whom
  let now = null
  if (live?.state === 'live') {
    const st = setState(live)
    const srv = live.players[0].serving ? 0 : live.players[1].serving ? 1 : null
    if (!st.done && srv != null) {
      const mine = srv === 0 ? [st.g0, st.g1] : [st.g1, st.g0]
      const key = { '5-4': 's54', '4-5': 's45' }[mine.join('-')]
      if (key) now = { key, srv, score: mine.join('-') }
    }
  }
  const Cell = ({ c, k, strong }) => {
    const p = pct(c, k), t = pct(avg[k], k)
    const few = !c?.[0] || c[0] < 5
    const diff = p != null && t != null && !few ? p - t : null
    const good = diff != null && diff <= -5           // broken less than the tour
    const bad = diff != null && diff >= 5
    return (
      <td className="px-1 py-1.5 text-center">
        <p className={`tabular-nums ${strong ? 'text-[15px]' : 'text-[13px]'} font-black ${few ? 'text-gray-300' : good ? 'text-green-700' : bad ? 'text-red-600' : 'text-gray-900'}`}>
          {p == null ? '—' : `${Math.round(p)}%`}
        </p>
        <p className="text-[9px] text-gray-500 tabular-nums">{c?.[0] ? `${c[0] - c[1]}/${c[0]}` : 'not charted'}</p>
      </td>
    )
  }
  return (
    // quiet until a set is at 5-4 / 4-5, then forward
    <div className={`card ${now ? 'border-amber-400 ring-1 ring-amber-300' : 'opacity-70'}`}>
      <p className={`text-[10px] font-black uppercase tracking-widest ${now ? 'text-amber-700' : 'text-gray-400'}`}>Pressure · 5-4 and 4-5</p>
      {now && (() => {
        const c = data[now.srv]?.player?.[now.key], p = pct(c, now.key), t = pct(avg[now.key], now.key)
        return (
          <p className="text-sm font-black text-gray-900 mt-1">
            {last(names[now.srv])} serving at {now.score}
            <span className="block text-[11px] font-semibold text-gray-600">
              broken {p == null ? '— (too few charted)' : `${Math.round(p)}% (${c[0] - c[1]} of ${c[0]})`} · tour {t == null ? '—' : `${Math.round(t)}%`}
              {now.key === 's45' ? ' - a break ends the set' : ' - a hold wins the set'}
            </span>
          </p>
        )
      })()}
      <table className="w-full text-xs mt-1">
        <thead>
          <tr className="text-[9px] font-black text-gray-500 uppercase tracking-wider">
            <th className="py-1 text-left font-semibold normal-case tracking-normal text-gray-400">% of these games broken</th>
            <th className="py-1">{last(names[0])}</th><th className="py-1">{last(names[1])}</th><th className="py-1">Tour</th>
          </tr>
        </thead>
        <tbody>
          {PRESSURE_ROWS.map(([k, label, sub]) => {
            const lit = now?.key === k
            return (
              <tr key={k} className={`border-t ${lit ? 'bg-amber-50 border-amber-300' : 'border-gray-100'}`}>
                <td className="py-1.5 pl-1 text-gray-800 font-semibold">
                  {label}<span className="block text-[9px] font-normal text-gray-400">{sub}</span>
                </td>
                <Cell c={data[0]?.player?.[k]} k={k} strong={lit && now.srv === 0} />
                <Cell c={data[1]?.player?.[k]} k={k} strong={lit && now.srv === 1} />
                <td className="px-1 py-1.5 text-center text-[12px] font-bold text-gray-500 tabular-nums">
                  {pct(avg[k], k) == null ? '—' : `${Math.round(pct(avg[k], k))}%`}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="text-[10px] text-gray-400 mt-2">
        Lower is better - 2/15 = broken in 2 of the 15 such games charted.Green / red: 5+ points better / worse for that player than the tour; grey = under 5 games charted.
        Match Charting Project, {data.find((x) => x)?.from_year} on.
      </p>
    </div>
  )
}

// as tennis_kb.norm - the fan picks come back under these keys
const norm = (s) => (s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[-'’.]/g, ' ').split(/\s+/).filter(Boolean).join(' ')

/** Pre-match odds and picks, as one table: each player's bookmaker price
 *  (backend tennis_odds - read now before the start, the kept pre-match one
 *  after), the chance it implies, how many fans picked them and my pick -
 *  made here up to the first ball. Then the total lines, and once played,
 *  how my pick did as a mock bet at the My picks stake. */
const STAKE_KEY = 'tennis.mockStake'

/** In play: what the bookmakers offer now (backend tennis_odds.live), beside
 *  the pre-match price, and the total-games line they've moved to. */
function LiveOdds({ now, names, pre }) {
  const last = (n) => (n || '').split(' ').slice(-1)[0]
  const find = (list, n) => (list || []).find((w) => norm(last(w.name)) === norm(last(n)))
  const hhmm = (s) => (s ? new Date(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
  const t = (now?.totals || [])[0]
  return (
    <div className="mt-3 border-t border-gray-100 pt-2">
      <p className="text-[10px] font-black text-red-600 uppercase tracking-widest">● Live odds</p>
      {!now ? <p className="text-[11px] text-gray-400 mt-1">Reading…</p>
        : now.quota ? <p className="text-[11px] text-gray-400 mt-1">Live odds are paused for today - the free plan's requests are kept for pre-match prices.</p>
        : !now.winner?.length && !t ? <p className="text-[11px] text-gray-400 mt-1">No bookmaker has in-play prices for this match right now.</p>
        : (
          <>
            {now.winner?.length > 0 && (
              <table className="w-full text-xs mt-1">
                <thead>
                  <tr className="text-[9px] font-black text-gray-500 uppercase tracking-wider">
                    <th className="py-1 text-left">Player</th><th className="py-1 text-right">Now</th>
                    <th className="py-1 text-right">Chance</th><th className="py-1 text-right">Pre-match</th>
                  </tr>
                </thead>
                <tbody>
                  {names.map((x) => {
                    const p = find(now.winner, x), b = find(pre?.winner, x)
                    const move = p && b ? (p.median < b.median ? 'text-green-700' : p.median > b.median ? 'text-red-600' : 'text-gray-900') : 'text-gray-900'
                    return (
                      <tr key={x} className="border-t border-gray-100">
                        <td className="py-1.5 pl-1 font-bold text-gray-900 truncate max-w-[120px]">{last(x)}</td>
                        <td className={`py-1.5 text-right tabular-nums font-black ${move}`}>
                          {p ? p.median.toFixed(2) : '—'}
                          {p && p.books > 1 && <span className="block text-[9px] font-normal text-gray-400">best {p.best.toFixed(2)}</span>}
                        </td>
                        <td className="py-1.5 text-right tabular-nums text-gray-500">{p ? `${Math.round(100 / p.median)}%` : '—'}</td>
                        <td className="py-1.5 text-right tabular-nums text-gray-500">{b ? b.median.toFixed(2) : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {t && (
              <p className="text-[11px] text-gray-700 mt-1.5">
                Total games now <b>{t.line}</b>: over <b className="tabular-nums">{t.over?.median.toFixed(2) ?? '—'}</b> · under <b className="tabular-nums">{t.under?.median.toFixed(2) ?? '—'}</b>
              </p>
            )}
            <p className="text-[10px] text-gray-400 mt-1">
              Median of {Math.max(0, ...(now.winner || []).map((w) => w.books || 0))} bookmakers' in-play prices
              {now.updated ? `, last moved ${hhmm(now.updated)}` : ''} - refreshed every few minutes. Green = shorter than before the start.
            </p>
          </>
        )}
    </div>
  )
}
function FanVote({ tour, names, date, espn, open, winner, tournament, inPlay }) {
  const [f, setF] = useState(null)
  const [odds, setOdds] = useState(null)
  const [now, setNow] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!date || !names[0] || !names[1]) return
    tennisFans({ tour, a: names[0], b: names[1], date }).then((r) => setF(r.data)).catch(() => {})
  }, [tour, names[0], names[1], date])
  useEffect(() => {
    if (!names[0] || !names[1]) return
    tennisOdds({ tour, a: names[0], b: names[1], tournament: tournament || '', start: date || '' }).then((r) => setOdds(r.data)).catch(() => {})
  }, [open, tour, names[0], names[1], date])
  useEffect(() => {          // in play: the current prices, every few minutes while the page is open
    if (!inPlay || !names[0] || !names[1]) return
    let alive = true
    const load = () => tennisOddsLive({ tour, a: names[0], b: names[1] }).then((r) => { if (alive) setNow(r.data) }).catch(() => {})
    load()
    const t = setInterval(load, 4 * 60_000)
    return () => { alive = false; clearInterval(t) }
  }, [inPlay, tour, names[0], names[1]])
  const has = odds?.winner?.length > 0
  if (!f || (!open && !inPlay && !f.total && !has)) return null
  const vote = (name) => {
    setBusy(true); setErr('')
    tennisFanVote({ tour, espn, pick: name }).then((r) => setF(r.data))
      .catch((e) => setErr(e?.response?.data?.detail || "Couldn't save your pick"))
      .finally(() => setBusy(false))
  }
  const last = (n) => (n || '').split(' ').slice(-1)[0]
  const priceOf = (n) => (has ? odds.winner.find((w) => norm(last(w.name)) === norm(last(n))) : null)
  const favPrice = has ? Math.min(...odds.winner.map((w) => w.median)) : null
  const fans = (x) => f.counts[norm(x)] || 0
  const won = (x) => winner && norm(x) === norm(winner)
  let stake = 100
  try { stake = Number(localStorage.getItem(STAKE_KEY)) || 100 } catch { /* private mode */ }
  const mine = names.find((x) => f.mine === norm(x))
  const minePrice = mine && priceOf(mine)
  const books = has ? Math.max(...odds.winner.map((w) => w.books || 0)) : 0
  return (
    <div className="card">
      <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Pre-match odds &amp; picks</p>
      <table className="w-full text-xs mt-1.5">
        <thead>
          <tr className="text-[9px] font-black text-gray-500 uppercase tracking-wider">
            <th className="py-1 text-left">Player</th><th className="py-1 text-right">Odds</th><th className="py-1 text-right">Chance</th>
            <th className="py-1 text-center">Fans</th><th className="py-1 text-center">My pick</th>
          </tr>
        </thead>
        <tbody>
          {names.map((x) => {
            const p = priceOf(x), isMine = f.mine === norm(x)
            return (
              <tr key={x} className={`border-t border-gray-100 ${isMine ? 'bg-amber-50' : ''}`}>
                <td className="py-2 pl-1 font-bold text-gray-900 truncate max-w-[120px]">
                  {last(x)}{won(x) && <span className="ml-1 text-green-600 font-black">✓</span>}
                </td>
                <td className={`py-2 text-right tabular-nums ${p && p.median === favPrice ? 'font-black text-gray-900' : 'font-semibold text-gray-600'}`}>
                  {p ? p.median.toFixed(2) : '—'}
                  {p && p.books > 1 && <span className="block text-[9px] font-normal text-gray-400">best {p.best.toFixed(2)}</span>}
                </td>
                <td className="py-2 text-right tabular-nums text-gray-500">{p ? `${Math.round(100 / p.median)}%` : '—'}</td>
                <td className="py-2 text-center tabular-nums text-gray-600">{fans(x) || '—'}</td>
                <td className="py-2 text-center">
                  {open
                    ? <button disabled={busy} onClick={() => vote(x)}
                        className={`rounded-md border px-2 py-1 text-[11px] font-black ${isMine ? 'bg-brand-600 border-brand-600 text-white' : 'border-gray-300 text-gray-500'}`}>
                        {isMine ? '✓ Picked' : 'Pick'}
                      </button>
                    : isMine ? <span className={`font-black ${winner ? (won(x) ? 'text-green-700' : 'text-red-600') : 'text-gray-900'}`}>✓</span> : ''}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {has && [].concat(odds.totals || []).length > 0 && (
        <table className="w-full text-xs mt-2">
          <thead>
            <tr className="text-[9px] font-black text-gray-500 uppercase tracking-wider">
              <th className="py-1 text-left">Total in the match</th><th className="py-1 text-right">Over</th><th className="py-1 text-right">Under</th>
            </tr>
          </thead>
          <tbody>
            {[].concat(odds.totals).map((t) => (
              <tr key={t.unit} className="border-t border-gray-100">
                <td className="py-1.5 pl-1 text-gray-800 font-semibold">
                  {t.line} {t.unit || 'games'}
                  <span className="block text-[9px] font-normal text-gray-400">{t.source}{t.over?.books > 1 ? `, ${t.over.books} bookmakers` : ''}</span>
                </td>
                <td className="py-1.5 text-right tabular-nums font-bold">{t.over ? t.over.median.toFixed(2) : '—'}</td>
                <td className="py-1.5 text-right tabular-nums font-bold">{t.under ? t.under.median.toFixed(2) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {inPlay && <LiveOdds now={now} names={names} pre={has ? odds : null} />}
      {winner && mine && (
        <p className={`text-[11px] font-bold mt-2 ${won(mine) ? 'text-green-700' : 'text-red-600'}`}>
          {won(mine) ? '✓' : '✗'} My pick {last(mine)}{minePrice ? ` at ${minePrice.median.toFixed(2)}` : ''} {won(mine) ? 'won' : 'lost'}
          {minePrice && ` · ₹${stake} stake: ${won(mine) ? `+₹${Math.round(stake * (minePrice.median - 1))}` : `−₹${stake}`}`}
        </p>
      )}
      {err && <p className="text-[11px] text-red-600 mt-1">{err}</p>}
      <p className="text-[10px] text-gray-400 mt-2">
        {open ? (f.mine ? 'You can change your pick until the match starts.' : 'Pick before the first ball - picking closes when the match starts.') : 'Picking closed.'}
        {has ? ` Decimal odds, ${odds.kept ? 'last read before the start' : 'now'} - median of ${books} bookmaker${books === 1 ? '' : 's'} (${odds.source}).` : odds?.missing_key ? ' No odds key on the server.' : ' No bookmaker odds for this match.'}
        {f.voters.length > 0 && ` Picks: ${f.voters.map((v) => `${v.name} ${last(names.find((x) => norm(x) === v.pick) || v.pick)}`).join(', ')}.`}
      </p>
    </div>
  )
}

const headshot = (espnId) => (espnId && /^\d+$/.test(String(espnId)) ? `https://a.espncdn.com/i/headshots/tennis/players/full/${espnId}.png` : null)

/** A player's photo in a square (ESPN's headshot) - their initials when there's none. */
function Photo({ name, espnId }) {
  const [bad, setBad] = useState(false)
  const url = headshot(espnId)
  const initials = (name || '?').split(' ').filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  return (
    <span className="w-16 h-16 rounded-md bg-white/10 border-2 border-white/40 overflow-hidden flex items-center justify-center text-sm font-black text-white/80 shrink-0">
      {url && !bad ? <img src={url} alt="" className="w-full h-full object-cover object-top" onError={() => setBad(true)} /> : initials}
    </span>
  )
}

/** One player on the dark header: photo, a small square flag below, name and ranking. */
function HeadSide({ p, dim, onOpen }) {
  return (
    <div className="flex-1 min-w-0 flex flex-col items-center gap-1.5 text-center">
      <Photo name={p.name} espnId={p.espn} />
      <Crest code={p.ioc} size="w-7 h-5 text-[8px] border" />
      <button onClick={onOpen} disabled={!onOpen} className={`text-[13px] font-black leading-tight w-full truncate ${dim ? 'text-white/50' : 'text-white'}`}>{p.name}</button>
      {(p.rank || p.seed) && <span className="text-[10px] font-bold text-white/50">{p.rank ? `#${p.rank}` : ''}{p.rank && p.seed ? ' · ' : ''}{p.seed ? `seed ${p.seed}` : ''}</span>}
    </div>
  )
}

/** Sets won from a final score, winner first. */
const setsWon = (score) => {
  const { sets, end } = parseScore(score)
  const w = sets.filter((s) => s.w > s.l).length, l = sets.filter((s) => s.l > s.w).length
  return { w, l, end }
}
/** Sets won so far live: a set counts once a side has 6+ and leads by 2, or won a tie-break (7-6). */
const liveSets = (ps) => {
  const g = ps.map((p) => p.games || [])
  const n = Math.max(g[0].length, g[1].length)
  const won = [0, 0]
  for (let k = 0; k < n; k++) {
    const a = g[0][k] ?? 0, b = g[1][k] ?? 0
    if ((a >= 6 && a - b >= 2) || (a === 7 && b === 6)) won[0] += 1
    else if ((b >= 6 && b - a >= 2) || (b === 7 && a === 6)) won[1] += 1
  }
  return won
}
const TABS = [['details', 'Details'], ['stats', 'Stats'], ['h2h', 'H2H']]

export default function TennisMatch() {
  const nav = useNavigate()
  const [q, setQ] = useSearchParams()
  const id = q.get('id'), espn = q.get('espn')
  const tab = q.get('tab') || 'details'
  const setTab = (v) => setQ((p) => { const x = new URLSearchParams(p); x.set('tab', v); return x }, { replace: true })
  const [d, setD] = useState(null)
  const [live, setLive] = useState(null)          // the live / upcoming match from ESPN, refreshed
  useEffect(() => {
    setD(null)
    const params = id ? { tour: 'ATP', match_id: id } : { tour: q.get('tour'), a: q.get('a') || undefined, b: q.get('b') || undefined, surface: q.get('surface') || '' }
    tennisMatchup(params).then((r) => setD(r.data)).catch(() => setD({ error: true }))
  }, [id, espn])
  useEffect(() => {
    if (!espn) return undefined
    let alive = true
    const load = (fresh) => tennisLive(q.get('tour'), fresh).then((r) => {
      if (alive) setLive(r.data.matches.find((m) => m.espn === espn) || { gone: true })
    }).catch(() => {})
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 10000)
    const off = onBackInView(load)
    return () => { alive = false; clearInterval(t); off() }
  }, [espn])

  const pts = useLivePoints(live?.tour === 'WTA' && live?.state === 'live')
  const [eb, setEb] = useState(null)               // the scoreline stats (tennis_early_break)
  useEffect(() => { if (live?.state === 'live' && !eb) tennisEarlyBreak().then((r) => setEb(r.data)).catch(() => {}) }, [live?.state])
  const m = d?.match
  const A = d?.players?.a, B = d?.players?.b
  const nameA = m?.winner.name || A?.info?.name || q.get('an') || 'Player 1'
  const nameB = m?.loser.name || B?.info?.name || q.get('bn') || 'Player 2'
  const surface = d?.surface || m?.surface || q.get('surface')
  const title = m ? m.tournament : live?.tournament
  const round = m ? m.round : live?.round
  const s = (p) => p?.sets_surface_12_months
  const sAll = (p) => p?.sets_12_months
  const openPlayer = (tour, pid) => nav(`/betting?tab=players&player=${tour}:${pid}`)
  const tour = m?.tour || d?.tour || q.get('tour')
  const onLive = !m && live && !live.gone
  const lp = onLive ? live.players : null
  const sides = [0, 1].map((i) => {
    const P = i ? B : A
    const x = m ? (i ? m.loser : m.winner) : lp?.[i]
    return { name: (m ? x?.name : lp?.[i]?.name) || (i ? nameB : nameA), ioc: x?.ioc || P?.info?.ioc,
             espn: (lp?.[i]?.espn_id) || P?.info?.espn_id, rank: P?.rank, seed: lp?.[i]?.seed }
  })
  let result = null
  if (m) {
    const r = setsWon(m.score)
    result = { sets: [r.w, r.l], loser: 1, label: r.end || 'Finished' }
  } else if (onLive && live.state !== 'upcoming') {
    const w = liveSets(lp)
    const fin = live.state === 'finished' || lp.some((p) => p.winner)
    result = { sets: w, live: !fin, loser: fin ? (lp[0].winner ? 1 : lp[1].winner ? 0 : null) : null, label: fin ? 'Finished' : '● LIVE' }
  }
  const when = m ? fmtShort(m.date) : onLive && live.start ? startTime(live.start) : ''

  return (
    <div className="pb-28 md:pb-10">
      <div className="bg-field-950 text-white px-5 pt-10 md:pt-6 pb-5">
        <button onClick={() => (window.history.length > 1 ? nav(-1) : nav('/sports'))} className="text-xs font-bold text-white/60 mb-3">← Back</button>
        {when && <p className="mx-auto w-fit text-[11px] font-bold text-white/80 bg-white/10 rounded-full px-3 py-1 mb-3">{when}</p>}
        <div className="flex items-center gap-3">
          <HeadSide p={sides[0]} dim={result?.loser === 0} onOpen={A ? () => openPlayer(tour, A.info.player_id) : null} />
          <div className="w-24 shrink-0 text-center">
            {result ? (
              <>
                <p className="text-4xl font-black tabular-nums leading-none">{result.sets[0]} – {result.sets[1]}</p>
                <p className={`text-[11px] font-black mt-1.5 ${result.live ? 'text-red-400' : 'text-white/60'}`}>{result.label}</p>
              </>
            ) : <p className="text-xl font-black text-white/80">vs</p>}
          </div>
          <HeadSide p={sides[1]} dim={result?.loser === 1} onOpen={B ? () => openPlayer(tour, B.info.player_id) : null} />
        </div>
        <p className="text-[10px] text-white/50 text-center mt-3">
          {[tour, title, ROUND_NAME[round] || round, surface].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="grid grid-cols-3 bg-field-950 border-t border-white/10">
        {TABS.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            className={`py-2.5 text-[12px] font-black border-b-2 ${tab === k ? 'text-white border-brand-400' : 'text-white/50 border-transparent'}`}>{l}</button>
        ))}
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-3">
        {!d && <p className="text-xs text-gray-400 text-center py-8">Loading…</p>}
        {d?.error && <p className="text-sm text-red-600 text-center py-8">Couldn't load this match.</p>}
        {d && !d.error && (
          <Safe what="this match">
            {tab === 'details' && (
              <>
            {/* the match: final score, or live / upcoming from ESPN */}
            <div className="card">
              {m && <MatchRow m={m} onPlayer={openPlayer} />}
              {!m && live && !live.gone && <LiveRow m={withPoints(live, pts)} onOpen={() => {}} plain />}
              {!m && (!live || live.gone) && (
                <div className="py-2 text-sm font-bold text-gray-900">
                  {nameA} <span className="text-gray-400 font-medium">vs</span> {nameB}
                  {live?.gone && <p className="text-[10px] font-normal text-gray-400 mt-1">Finished or no longer listed - its result shows in Results once it's in.</p>}
                </div>
              )}
            </div>

            <Safe what="the fans' picks">
              {m ? (
                <FanVote tour={tour} names={[m.winner.name, m.loser.name]} date={m.date} winner={m.winner.name} />
              ) : live && !live.gone && live.start && (
                <FanVote tour={live.tour} names={live.players.map((p) => p.name)} date={live.start} espn={espn} tournament={live.tournament}
                  inPlay={live.state === 'live'} open={live.state === 'upcoming' && new Date(live.start) > new Date()} />
              )}
            </Safe>

            {!m && live && !live.gone && live.state === 'live' && eb && (
              <Safe what="the stats at this score">
                <ScoreStats live={withPoints(live, pts)} eb={eb} players={[A, B]} names={live.players.map((p) => p.name)} />
              </Safe>
            )}

            {!m && live && !live.gone && live.state === 'live' && (
              <Commentary espn={espn} tour={live.tour} names={live.players.map((p) => p.name)} />
            )}

            {!A && !B && !m && (
              <p className="text-[11px] text-gray-500 bg-gray-100 rounded-md px-3 py-2">
                Neither player is in the results yet (a qualifier or a newcomer), so there's no form or head-to-head to show.
              </p>
            )}

              </>
            )}
            {tab === 'stats' && (
              <>
            <Safe what="the pressure pattern">
              <PressureCard players={[A, B]} live={!m && live && !live.gone ? withPoints(live, pts) : null}
                names={!m && live?.players ? live.players.map((p) => p.name) : [nameA, nameB]} />
            </Safe>

            {/* side by side */}
            {(A || B) && (
              <div className="card">
                <div className="grid grid-cols-[1fr_auto_1fr] gap-2 pb-1">
                  <button disabled={!A} onClick={() => A && openPlayer(tour, A.info.player_id)} className="text-left text-xs font-black text-brand-600 truncate">{nameA} ›</button>
                  <span />
                  <button disabled={!B} onClick={() => B && openPlayer(tour, B.info.player_id)} className="text-right text-xs font-black text-brand-600 truncate">{nameB} ›</button>
                </div>
                <Side label={`${tour} ranking now`} a={A?.rank ?? null} b={B?.rank ?? null} fmt={(v) => `#${v}`} better="low" />
                <Side label="Career" a={rec(A?.career)} b={rec(B?.career)} />
                <Side label="Win % · 12 months" a={recPct(A?.last_12_months)} b={recPct(B?.last_12_months)} fmt={(v) => `${v}%`} />
                {surface && <Side label={`${surface} · 12 months`} a={recPct(A?.surface_12_months)} b={recPct(B?.surface_12_months)}
                  fmt={(v, k) => `${v}% (${rec((k === 'a' ? A : B).surface_12_months)})`} />}
                {surface && <Side label={`${surface} · career`} a={recPct(A?.surface)} b={recPct(B?.surface)} fmt={(v) => `${v}%`} />}
                <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest mt-3 mb-1">
                  Their sets · last 12 months{surface ? ` on ${surface.toLowerCase()}` : ''}
                </p>
                <Side label="Sets over 8.5 games" a={pct(s(A)?.over, s(A)?.sets)} b={pct(s(B)?.over, s(B)?.sets)}
                  fmt={(v, k) => `${v}% of ${s(k === 'a' ? A : B).sets}`} />
                <Side label="1st set over 8.5" a={pct(s(A)?.first_over, s(A)?.matches)} b={pct(s(B)?.first_over, s(B)?.matches)} fmt={(v) => `${v}%`} />
                <Side label="Tie-break sets" a={pct(s(A)?.tb, s(A)?.sets)} b={pct(s(B)?.tb, s(B)?.sets)} fmt={(v) => `${v}%`} />
                <Side label="Over 8.5 · all surfaces" a={pct(sAll(A)?.over, sAll(A)?.sets)} b={pct(sAll(B)?.over, sAll(B)?.sets)} fmt={(v) => `${v}%`} />
                <p className="text-[10px] text-gray-400 mt-2">Bold = the better of the two. Sets over 8.5 = 6-3 or closer.</p>
              </div>
            )}
            {/* a player new to the tour: most of their tennis is below it (WTA 125, Challengers, ITF,
                qualifying), which the results don't hold - say how thin the numbers are */}
            {[[A, nameA], [B, nameB]].filter(([p]) => p && p.career.won + p.career.lost < THIN).map(([p, n]) => (
              <p key={n} className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                <b>{n}</b> has played only <b>{p.career.won + p.career.lost}</b> tour-level match{p.career.won + p.career.lost === 1 ? '' : 'es'}.
                Most of their tennis is probably below tour level (WTA 125, Challengers, ITF, qualifying), which isn't in this data,
                so their numbers here rest on very few matches.
              </p>
            ))}
              </>
            )}
            {tab === 'h2h' && (
              <>
            {/* head to head */}
            {d.h2h && (
              <div className="card">
                <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Head to head</p>
                <div className="flex items-center justify-between mt-1">
                  <span className="text-sm font-bold flex-1 min-w-0 truncate">{nameA}<Rank r={A?.rank} /></span>
                  <span className="text-2xl font-black text-brand-600 px-3 tabular-nums">{d.h2h.a_wins} – {d.h2h.b_wins}</span>
                  <span className="text-sm font-bold flex-1 min-w-0 truncate text-right">{nameB}<Rank r={B?.rank} /></span>
                </div>
                {d.h2h.matches.length === 0 && <p className="text-[11px] text-gray-400 mt-1">They haven't met at tour level.</p>}
                {d.h2h.matches.filter((x) => x.id !== m?.id).map((x) => (
                  <div key={x.id}>
                    <p className="text-[10px] text-gray-400 mt-2">{fmtShort(x.date)} · {x.tournament} · {ROUND_NAME[x.round] || x.round}{x.surface ? ` · ${x.surface}` : ''}</p>
                    <MatchRow m={x} onPlayer={openPlayer} onOpen={(y) => nav(matchLink(y))} />
                  </div>
                ))}
              </div>
            )}

            <Form p={A} name={nameA} nav={nav} />
            <Form p={B} name={nameB} nav={nav} />
              </>
            )}
          </Safe>
        )}
      </div>
    </div>
  )
}
