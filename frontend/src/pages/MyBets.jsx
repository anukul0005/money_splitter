import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { betsConnectUrl, betsDeletePromo, betsList, betsProgress, betsPromos, betsSavePromo, betsStatus, betsSummary, betsSync } from '../api'

/**
 * /my-bets - your 1xbet bets, read from the history emails 1xbet sends to
 * the Gmail inbox connected here (backend bet_history.py / routers/bets.py).
 * Profit, ROI and win rate overall, by month, sport, market, odds, stake
 * and - for tennis - tour and set; every bet with its legs and results.
 */
const inr = (n, d = 0) => (n == null ? '—' : `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: d })}`)
const pl = (n) => (n == null ? 'text-gray-400' : n >= 0 ? 'text-green-700' : 'text-red-600')
const fmtD = (s) => (s ? new Date(s.replace(' ', 'T')).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '')
const STATUS = {
  won: ['Won', 'bg-green-100 text-green-800'], lost: ['Lost', 'bg-red-100 text-red-700'],
  returned: ['Refund', 'bg-gray-100 text-gray-700'], partial: ['Part', 'bg-amber-100 text-amber-800'],
  cashout: ['Cash-out', 'bg-sky-100 text-sky-800'], open: ['Open', 'bg-purple-100 text-purple-800'],
}

function Stat({ label, value, sub, cls = 'text-gray-900' }) {
  return (
    <div className="flex-1 min-w-[100px] rounded-md bg-white border border-amber-100 px-3 py-2">
      <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">{label}</p>
      <p className={`text-base font-black ${cls}`}>{value}</p>
      {sub && <p className="text-[10px] text-gray-500">{sub}</p>}
    </div>
  )
}

/** Profit in 10-day blocks from `start` (bars green / red, the running
 * total as a line); tap a block to see its 10 days one by one. */
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

function ProfitChart({ points, start }) {
  const [block, setBlock] = useState(null)      // index of the 10-day block opened day by day
  const [hover, setHover] = useState(null)
  useEffect(() => { setBlock(null); setHover(null) }, [start, points])
  if (!points?.length) return null
  const first = start || points[0].date
  const byDay = Object.fromEntries(points.map((p) => [p.date, p.profit]))
  const lastDay = points[points.length - 1].date
  // 10-day blocks from `first` up to the last day with a bet
  const blocks = []
  let cum = 0
  for (let i = 0; addDays(first, i * 10) <= lastDay; i += 1) {
    const from = addDays(first, i * 10), to = addDays(from, 9)
    const days = Array.from({ length: 10 }, (_, k) => addDays(from, k))
    let p = 0
    const dayRows = days.map((d) => { const v = byDay[d] || 0; p += v; return { date: d, profit: v, cumulative: cum + p, bet: d in byDay } })
    cum += p
    blocks.push({ from, to, profit: p, cumulative: cum, days: dayRows, betDays: dayRows.filter((r) => r.bet).length })
  }
  if (!blocks.length) return null                 // nothing on or after `start`
  const lead = points.filter((p) => p.date < first).reduce((a, p) => a + p.profit, 0)   // anything before `first`
  const inBlock = block != null && blocks[block]
  const bars = inBlock ? blocks[block].days.map((d) => ({ ...d, cumulative: d.cumulative + lead }))
    : blocks.map((b) => ({ date: b.from, to: b.to, profit: b.profit, cumulative: b.cumulative + lead }))
  const end = cum + lead

  // drawn at about phone width so the labels show at real size; taller than wide-screen charts
  const W = 380, H = 300, L = 46, R = 8, T = 18, B = 30
  const vals = [0, ...bars.map((b) => b.profit), ...bars.map((b) => b.cumulative)]
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1
  const y = (v) => T + ((hi - v) * (H - T - B)) / span
  const step = (W - L - R) / bars.length
  const x = (i) => L + step * i + step / 2
  const bw = Math.max(3, step * (inBlock ? 0.6 : 0.72))
  // ₹0 first, so it always keeps its label; a gridline too close to it is dropped
  const ticks = [0, hi, lo, (hi + lo) / 2].filter((v, i, a) => a.findIndex((w) => Math.abs(w - v) < span * 0.1) === i)
  const short = (v) => `${v < 0 ? '−' : ''}₹${Math.abs(v) >= 1000 ? `${(Math.abs(v) / 1000).toFixed(1)}k` : Math.round(Math.abs(v))}`
  const dlab = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  const every = Math.max(1, Math.ceil(bars.length / 5))          // keep the date labels readable
  const line = bars.map((b, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(b.cumulative).toFixed(1)}`).join(' ')
  const best = bars.reduce((a, b) => (b.profit > a.profit ? b : a), bars[0])
  const worst = bars.reduce((a, b) => (b.profit < a.profit ? b : a), bars[0])
  const up = bars.filter((b) => b.profit > 0).length, down = bars.filter((b) => b.profit < 0).length
  const h = hover != null ? bars[hover] : null
  const label = (b) => (inBlock ? dlab(b.date) : `${dlab(b.date)} – ${dlab(b.to)}`)
  const tap = (i) => { if (inBlock) setHover(i); else { setBlock(i); setHover(null) } }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">
          {inBlock ? `${dlab(blocks[block].from)} – ${dlab(blocks[block].to)} · day by day` : 'Profit every 10 days'}
        </p>
        <p className={`text-sm font-black ${pl(end)}`}>{end >= 0 ? '+' : ''}{inr(end)} total</p>
      </div>
      <div className="flex items-center gap-2 min-h-[18px]">
        {inBlock && (
          <button onClick={() => { setBlock(null); setHover(null) }} className="text-[11px] font-bold text-brand-600">‹ 10-day view</button>
        )}
        <p className="text-[10px] text-gray-400 flex-1">
          {h ? (
            <>{label(h)}: <b className={pl(h.profit)}>{h.profit >= 0 ? '+' : ''}{inr(h.profit)}</b> · running total <b className={pl(h.cumulative)}>{inr(h.cumulative)}</b></>
          ) : inBlock ? (
            <>This block <b className={pl(blocks[block].profit)}>{blocks[block].profit >= 0 ? '+' : ''}{inr(blocks[block].profit)}</b> · bets on {blocks[block].betDays} of 10 days · tap a day</>
          ) : 'Bars: each 10 days’ profit or loss · line: running total. Tap a block for its days.'}
        </p>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none" onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? '#374151' : '#eef0f3'} strokeWidth={v === 0 ? 1.5 : 1}
              strokeDasharray={v === 0 ? '' : '3 3'} />
            <text x={L - 5} y={y(v) + 4} textAnchor="end" fontSize="11" fontWeight={v === 0 ? 800 : 400}
              fill={v === 0 ? '#111827' : '#6b7280'}>{v === 0 ? '₹0' : short(v)}</text>
          </g>
        ))}
        {bars.map((b, i) => (
          <g key={b.date}>
            <rect x={x(i) - bw / 2} width={bw} y={Math.min(y(b.profit), y(0))} height={Math.max(1, Math.abs(y(b.profit) - y(0)))}
              rx="2" fill={b.profit >= 0 ? '#86efac' : '#fca5a5'} opacity={hover == null || hover === i ? 1 : 0.45} />
            {!inBlock && bars.length <= 14 && b.profit !== 0 && (
              <text x={x(i)} y={b.profit >= 0 ? y(b.profit) - 4 : y(b.profit) + 12} textAnchor="middle" fontSize="10" fontWeight="700"
                fill={b.profit >= 0 ? '#15803d' : '#b91c1c'}>{short(b.profit)}</text>
            )}
          </g>
        ))}
        <path d={line} fill="none" stroke={end >= 0 ? '#15803d' : '#b91c1c'} strokeWidth="2" strokeLinejoin="round" />
        {bars.map((b, i) => <circle key={`c${b.date}`} cx={x(i)} cy={y(b.cumulative)} r="2.6" fill={end >= 0 ? '#15803d' : '#b91c1c'} />)}
        {bars.map((b, i) => (i % every === 0 || i === bars.length - 1) && (
          <text key={`t${b.date}`} x={x(i)} y={H - 10} textAnchor="middle" fontSize="10" fill="#6b7280">{dlab(b.date)}</text>
        ))}
        {bars.map((b, i) => (
          <rect key={`h${b.date}`} x={L + step * i} width={step} y={T} height={H - T - B} fill="transparent" style={{ cursor: 'pointer' }}
            onMouseEnter={() => setHover(i)} onClick={() => tap(i)} />
        ))}
      </svg>
      <div className="grid grid-cols-3 gap-2 mt-1 text-center">
        <div>
          <p className="text-[9px] font-bold text-gray-400 uppercase">Best {inBlock ? 'day' : '10 days'}</p>
          <p className="text-xs font-black text-green-700">{inr(best.profit)}</p>
          <p className="text-[10px] text-gray-400">{label(best)}</p>
        </div>
        <div>
          <p className="text-[9px] font-bold text-gray-400 uppercase">Worst {inBlock ? 'day' : '10 days'}</p>
          <p className="text-xs font-black text-red-600">{inr(worst.profit)}</p>
          <p className="text-[10px] text-gray-400">{label(worst)}</p>
        </div>
        <div>
          <p className="text-[9px] font-bold text-gray-400 uppercase">{inBlock ? 'Days' : 'Blocks'} up / down</p>
          <p className="text-xs font-black text-gray-800"><span className="text-green-700">{up}</span> / <span className="text-red-600">{down}</span></p>
          <p className="text-[10px] text-gray-400">of {bars.length} {inBlock ? 'days' : 'blocks of 10 days'}</p>
        </div>
      </div>
    </div>
  )
}

// ₹28,257 -> ₹28.3k, so a table row fits a phone's width
const kInr = (n) => (n == null ? '—' : Math.abs(n) >= 1000
  ? `${n < 0 ? '−' : ''}₹${(Math.abs(n) / 1000).toFixed(Math.abs(n) >= 100000 ? 0 : 1)}k` : inr(n))

function Breakdown({ title, rows, note, fmt, onRow, bare }) {
  if (!rows?.length) return null
  return (
    <div className={bare ? 'mt-3' : 'card'}>
      <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">{title}</p>
      {note && <p className="text-[10px] text-gray-400">{note}</p>}
      {/* fits the card's width - no sideways scrolling: fixed columns, short amounts */}
      <table className="w-full table-fixed mt-1 text-[10.5px]">
        <colgroup>
          <col className="w-[27%]" /><col className="w-[10%]" /><col className="w-[13%]" /><col className="w-[11%]" />
          <col className="w-[14%]" /><col className="w-[14%]" /><col className="w-[11%]" />
        </colgroup>
        <thead>
          <tr className="text-[8px] font-black text-gray-500 uppercase tracking-wide">
            <th className="py-1 text-left"></th><th className="py-1">Bets</th><th className="py-1">W–L</th>
            <th className="py-1">Win</th><th className="py-1">Staked</th><th className="py-1">P/L</th><th className="py-1">ROI</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} onClick={onRow ? () => onRow(r.label) : undefined}
              className={`border-t border-gray-100 ${onRow ? 'cursor-pointer hover:bg-amber-50' : ''}`}>
              <td className="py-1.5 pr-1 font-bold text-gray-800 leading-tight break-words">{fmt ? fmt(r.label) : r.label}{onRow ? ' ›' : ''}</td>
              <td className="py-1.5 text-center tabular-nums">{r.bets}</td>
              <td className="py-1.5 text-center tabular-nums text-gray-600 whitespace-nowrap">{r.won}–{r.lost}</td>
              <td className="py-1.5 text-center tabular-nums">{r.win_rate == null ? '—' : `${Math.round(r.win_rate)}%`}</td>
              <td className="py-1.5 text-center tabular-nums text-gray-600 whitespace-nowrap">{kInr(r.staked)}</td>
              <td className={`py-1.5 text-center tabular-nums font-black whitespace-nowrap ${pl(r.profit)}`}>{kInr(r.profit)}</td>
              <td className={`py-1.5 text-center tabular-nums font-bold whitespace-nowrap ${pl(r.roi)}`}>{r.roi == null ? '—' : `${r.roi > 0 ? '+' : ''}${Math.round(r.roi)}%`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function BetRow({ b }) {
  const [open, setOpen] = useState(false)
  const [label, cls] = STATUS[b.status] || [b.status, 'bg-gray-100 text-gray-700']
  return (
    <div className="py-2 border-t border-gray-100 first:border-t-0">
      <button onClick={() => setOpen(!open)} className="w-full text-left">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <p className="text-[10px] text-gray-400">{fmtD(b.placed_at)} · {b.sport}{b.legs > 1 ? ` · ${b.legs} legs` : ''}</p>
            <p className="text-[13px] font-bold text-gray-900 truncate">{b.legs > 1 ? `Accumulator: ${b.detail?.legs?.map((l) => l.event).join(' · ')}` : b.event}</p>
            <p className="text-[11px] text-gray-500">{b.market ? `${b.market} @ ` : '@ '}{b.odds} · stake {inr(b.stake)}</p>
          </div>
          <div className="text-right">
            <span className={`text-[9px] font-black px-1.5 py-0.5 rounded ${cls}`}>{label}</span>
            <p className={`text-sm font-black tabular-nums mt-0.5 ${pl(b.profit)}`}>{b.profit == null ? '' : `${b.profit > 0 ? '+' : ''}${inr(b.profit, 2)}`}</p>
          </div>
        </div>
      </button>
      {open && (
        <div className="mt-1.5 ml-2 pl-2 border-l-2 border-amber-200 space-y-1.5">
          {(b.detail?.legs || []).map((l, i) => (
            <div key={i} className="text-[11px]">
              <p className="text-gray-400">{l.sport}{l.league ? ` · ${l.league}` : ''} · {fmtD(l.start)}</p>
              <p className="font-bold text-gray-800">{l.event}</p>
              <p className="text-gray-600">{l.pick} @ {l.odds} · <b>{l.status}</b>{l.result ? ` · ${l.result}` : ''}</p>
            </div>
          ))}
          <p className="text-[10px] text-gray-400">Bet slip №{b.id} · returned {inr(b.payout, 2)}{b.detail?.payout_estimated ? ' (cash-out, estimated: stake × odds)' : ''}</p>
        </div>
      )}
    </div>
  )
}

function BetList({ period, bare }) {
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const [d, setD] = useState(null)
  const timer = useRef(null)
  useEffect(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => betsList({ status, q, page, frm: period?.from || '', to: period?.to || '' })
      .then((r) => setD(r.data)).catch(() => setD({ bets: [], count: 0 })), 250)
    return () => clearTimeout(timer.current)
  }, [status, q, page, period?.from, period?.to])
  useEffect(() => setPage(0), [period?.from, period?.to])
  return (
    <div className={bare ? 'mt-2' : 'card'}>
      {!bare && <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest mb-2">Every bet</p>}
      <div className="flex gap-2 flex-wrap mb-2">
        <input className="input flex-1 min-w-[160px]" placeholder="Search a match or player" value={q}
          onChange={(e) => { setQ(e.target.value); setPage(0) }} />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }}
          className="px-2 py-1.5 rounded-md border border-amber-300 bg-white text-xs font-bold">
          <option value="">All results</option>
          {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      {!d ? <p className="text-xs text-gray-400 py-4 text-center">Loading…</p> : (
        <>
          <p className="text-[10px] text-gray-400">{d.count} bets</p>
          {d.bets.map((b) => <BetRow key={b.id} b={b} />)}
          {d.count > 50 && (
            <div className="flex items-center justify-between mt-2">
              <button disabled={page === 0} onClick={() => setPage(page - 1)} className="text-xs font-bold text-brand-600 disabled:opacity-30">‹ Newer</button>
              <span className="text-[10px] text-gray-400">{page * 50 + 1}–{Math.min((page + 1) * 50, d.count)} of {d.count}</span>
              <button disabled={(page + 1) * 50 >= d.count} onClick={() => setPage(page + 1)} className="text-xs font-bold text-brand-600 disabled:opacity-30">Older ›</button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

const connectGmail = (onErr) => betsConnectUrl().then((r) => { window.location = r.data.url })
  .catch(() => onErr("Couldn't start the Gmail connection."))

/** The small sync icon at the top right: checks Gmail for new 1xbet history
 * (connects it first if it isn't); spins while reading, then says what came in. */
function SyncButton({ st, onSynced, autoStart }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)          // [text, tone]
  const [reconnect, setReconnect] = useState(false)
  const poll = useRef(null)
  const started = useRef(false)
  useEffect(() => () => clearInterval(poll.current), [])
  // the last check found Google's access gone (kept by the server until the next check)
  // (not when just back from reconnecting: that flag is from before, and the check below clears it)
  useEffect(() => { if (st?.progress?.reconnect && !autoStart) { setReconnect(true); setMsg(['Reconnect Gmail', 'err']) } }, [st?.progress?.reconnect])
  const connect = () => { setMsg(['Opening Google…', '']); connectGmail((e) => setMsg([e, 'err'])) }
  const sync = () => {
    if (busy) return
    if (!st.connected || reconnect) { connect(); return }
    setMsg(['Checking mail…', '']); setBusy(true)
    betsSync().then(() => {
      poll.current = setInterval(() => betsProgress().then((r) => {
        const p = r.data
        if (p.status === 'running') { setMsg([`Reading ${p.done || 0} of ${p.total || '…'} emails`, '']); return }
        clearInterval(poll.current); setBusy(false)
        if (p.status === 'error') {
          // an error stays until it is dealt with; "access gone" turns the icon into Reconnect
          if (p.reconnect) { setReconnect(true); setMsg(['Gmail access expired · tap to reconnect', 'err']) } else setMsg([p.error || "Couldn't read the mail", 'err'])
          return
        }
        setMsg([p.bets_new ? `${p.bets_new} new bet${p.bets_new === 1 ? '' : 's'}` : 'Up to date', 'ok']); onSynced()
        setTimeout(() => setMsg(null), 6000)
      }).catch(() => { clearInterval(poll.current); setBusy(false); setMsg(["Couldn't check progress", 'err']) }), 1500)
    }).catch((e) => { setBusy(false); setMsg([e.response?.data?.detail || "Couldn't start", 'err']) })
  }
  // straight back from Google's consent screen: read the mail at once
  useEffect(() => { if (autoStart && st?.connected && !started.current) { started.current = true; sync() } }, [autoStart, st?.connected])
  if (!st) return null
  const needs = !st.connected || reconnect
  const title = !st.connected ? 'Connect Gmail to read new bets' : reconnect ? 'Reconnect Gmail'
    : `Check Gmail for new bets${st.last_synced_at ? ` · last ${syncedAt(st.last_synced_at)}` : ''}`
  return (
    <div className="flex flex-col items-end gap-0.5 max-w-[150px]">
      <button onClick={sync} title={title} aria-label={title}
        className={`relative w-9 h-9 rounded-full border flex items-center justify-center bg-white ${reconnect ? 'border-red-400 text-red-600' : needs ? 'border-brand-400 text-brand-600' : 'border-amber-300 text-brand-600'}`}>
        <svg viewBox="0 0 24 24" className={`w-[18px] h-[18px] ${busy ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 3v5h5" /><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 21v-5h-5" />
        </svg>
        {needs && <span className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border border-white ${reconnect ? 'bg-red-500' : 'bg-brand-400'}`} />}
      </button>
      <p className={`text-[9px] font-bold text-right leading-tight ${msg?.[1] === 'err' ? 'text-red-600' : msg?.[1] === 'ok' ? 'text-green-700' : 'text-gray-400'}`}>
        {msg ? msg[0] : st.connected ? (st.last_synced_at ? `synced ${syncedAt(st.last_synced_at)}` : 'sync') : 'connect Gmail'}
      </p>
    </div>
  )
}

// last_synced_at is a UTC timestamp ("2026-10-29T15:50:36.959241+00:00"): shown in the phone's time
const syncedAt = (iso) => {
  const d = new Date(String(iso).replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1'))
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

const GMAIL_ERRORS = {
  access_denied: 'Google access was not allowed - tap Connect and choose Allow.',
  expired: 'That took too long - try connecting again.',
  no_refresh_token: "Google didn't give lasting access - remove this app at myaccount.google.com/permissions, then connect again.",
  token_exchange: "Google's answer couldn't be used - try connecting again.",
}

/** Every bet of the stretch shown - behind a button, closed until asked for. */
function AllBets({ period, count }) {
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [period?.from, period?.to])
  return (
    <div className="card">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center gap-2 text-left">
        <span className="text-[10px] font-black text-gray-500 uppercase tracking-widest flex-1">Every bet</span>
        <span className="text-xs font-black text-brand-600">{open ? 'Hide ▴' : `See all${count ? ` ${count}` : ''} bets ▾`}</span>
      </button>
      {open && <BetList period={period} bare />}
    </div>
  )
}

function MailCard({ st }) {
  const [err, setErr] = useState('')
  return (
    <div className="card">
      {!st.connected ? (
        <>
          <p className="text-sm font-black text-gray-900">Read new history from Gmail</p>
          <p className="text-[11px] text-gray-500 mt-0.5">
            Connect the inbox 1xbet sends your betting history to (anukul2597@gmail.com), read-only. Then the sync icon at the
            top checks it whenever you ask 1xbet for your history - it's also checked every day. Bets already here are skipped.
          </p>
          <button onClick={() => connectGmail(setErr)} className="btn-primary mt-2 text-sm">Connect Gmail</button>
        </>
      ) : (
        <>
          <p className="text-[11px] text-gray-500">
            Reading from <b className="text-gray-800 break-all">{st.gmail_address}</b> ·{' '}
            {st.last_synced_at ? `last checked ${syncedAt(st.last_synced_at)}` : 'not checked yet'} · also every day.
            Tap ⟳ at the top to check now.
          </p>
          <button onClick={() => connectGmail(setErr)}
            className={`mt-2 text-[11px] font-bold px-2.5 py-1 rounded-md border ${st.progress?.reconnect && st.progress?.status === 'error' ? 'border-red-400 text-red-600' : 'border-amber-300 text-brand-600'}`}>
            {st.progress?.reconnect && st.progress?.status === 'error' ? 'Gmail access expired · reconnect' : 'Reconnect or switch inbox'}
          </button>
        </>
      )}
      {err && <p className="text-[11px] text-red-600 mt-1">{err}</p>}
      {st.imports?.length > 0 && (
        <div className="mt-2 pt-2 border-t border-gray-100">
          <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-1">History read · newest period first</p>
          {[...st.imports].sort((a, b) => ((b.periods || [])[0]?.[0] || '').localeCompare((a.periods || [])[0]?.[0] || '')).map((i, k) => {
            const p = (i.periods || []).filter(Boolean)[0]
            const day = (s) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
            return (
              <div key={k} className="flex items-baseline gap-2 py-0.5 text-[11px]">
                <span className="flex-1 min-w-0 font-bold text-gray-700">{p ? `${day(p[0])} – ${day(p[1])}` : i.subject}</span>
                {i.error ? <span className="text-red-600">{i.error}</span> : (
                  <span className="text-gray-500 tabular-nums whitespace-nowrap">
                    {i.bets_found} bets · {i.bets_new ? <b className="text-green-700">{i.bets_new} new</b> : 'already had'}
                  </span>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** One Friday waiting for an answer: stake, then won / lost / didn't use it. */
function PromoAsk({ day, max, onSave }) {
  const [stake, setStake] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const save = (result) => {
    setErr('')
    if (result !== 'skipped' && !(+stake > 0 && +stake <= max)) { setErr(`Stake between ₹1 and ₹${max.toLocaleString('en-IN')}`); return }
    setBusy(true)
    onSave(day, +stake || 0, result).catch((e) => setErr(e.response?.data?.detail || "Couldn't save")).finally(() => setBusy(false))
  }
  return (
    <div className="py-2 border-t border-amber-200 first:border-t-0">
      <div className="flex items-center gap-2">
        <span className="w-20 text-xs font-black text-gray-800">{friLabel(day)}</span>
        <input className="flex-1 min-w-0 px-2 py-1.5 rounded-md border border-amber-300 bg-white text-sm" type="number"
          inputMode="decimal" min="1" max={max} placeholder="Stake ₹" value={stake} onChange={(e) => setStake(e.target.value)} />
      </div>
      <div className="flex gap-1.5 mt-1.5 pl-[88px]">
        <button disabled={busy} onClick={() => save('won')} className="flex-1 py-1.5 rounded-md bg-green-600 text-white text-xs font-black disabled:opacity-50">
          Won{+stake > 0 ? ` +${inr(Math.min(+stake, max))}` : ''}
        </button>
        <button disabled={busy} onClick={() => save('lost')} className="flex-1 py-1.5 rounded-md bg-red-500 text-white text-xs font-black disabled:opacity-50">Lost</button>
        <button disabled={busy} onClick={() => save('skipped')} className="px-2 py-1.5 rounded-md border border-amber-300 bg-white text-[10px] font-bold text-gray-600 disabled:opacity-50">Didn't use</button>
      </div>
      {err && <p className="text-[10px] text-red-600 mt-1 pl-[88px]">{err}</p>}
    </div>
  )
}

const friLabel = (s) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '')

/** 1xbet's Friday no-risk bet: every Friday since the current stretch began
 * is asked for until answered - the stake (up to ₹27k) and whether it won.
 * A win adds the stake as profit; a loss costs nothing. One line until
 * tapped open; a Friday waiting for an answer shows on that line. */
function FridayPromo({ onSaved }) {
  const [d, setD] = useState(null)
  const [open, setOpen] = useState(false)
  const [extra, setExtra] = useState('')        // another Friday to add by hand
  const load = () => betsPromos().then((r) => setD(r.data)).catch(() => setD(null))
  useEffect(() => { load() }, [])
  if (!d) return null
  const save = (day, stake, result) => betsSavePromo({ day, stake, result }).then(() => { setExtra(''); load(); onSaved() })
  const remove = (x) => betsDeletePromo(x).then(() => { load(); onSaved() })
  const asks = [...d.pending, ...(extra && !d.pending.includes(extra) ? [extra] : [])]
  const waiting = d.pending.length
  return (
    <div className={`rounded-md border ${waiting ? 'border-brand-400 bg-amber-50' : 'border-amber-200 bg-cream'}`}>
      <button onClick={() => setOpen(!open)} className="w-full flex items-center gap-2 px-3 py-2 text-left">
        <span className="text-xs font-black text-gray-900">Friday no-risk bet</span>
        {waiting > 0 && (
          <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-brand-400 text-white">
            {waiting === 1 ? `${friLabel(d.pending[0])} to fill in` : `${waiting} to fill in`}
          </span>
        )}
        <span className="flex-1" />
        {d.entries.length > 0 && (
          <span className="text-[11px] text-gray-500 whitespace-nowrap">
            <b className={pl(d.profit)}>+{inr(d.profit)}</b> · {d.won}W {d.lost}L
          </span>
        )}
        <span className="text-gray-400 text-xs">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="px-3 pb-3">
          <p className="text-[10px] text-gray-500">
            Stake up to ₹{d.max.toLocaleString('en-IN')}: a win adds the stake as profit, a loss costs nothing.
          </p>
          {asks.length > 0 && <div className="mt-1">{asks.map((day) => <PromoAsk key={day} day={day} max={d.max} onSave={save} />)}</div>}
          <div className="flex items-center gap-2 mt-2">
            <span className="text-[10px] font-bold text-gray-400">Another Friday:</span>
            <input type="date" value={extra} onChange={(e) => setExtra(e.target.value)}
              className="px-2 py-1 rounded-md border border-amber-300 bg-white text-[11px] font-bold" />
          </div>
          {d.entries.length > 0 && (
            <div className="mt-2 pt-2 border-t border-gray-200">
              {d.entries.map((x) => (
                <div key={x.day} className="flex items-center gap-2 py-0.5 text-[11px]">
                  <span className="w-20 font-bold text-gray-700">{friLabel(x.day)}</span>
                  <span className={`flex-1 ${x.result === 'won' ? 'text-green-700' : x.result === 'lost' ? 'text-red-600' : 'text-gray-500'}`}>
                    {x.result === 'skipped' ? "didn't use it" : `${x.result}${x.stake ? ` · ₹${x.stake.toLocaleString('en-IN')}` : ''}`}
                  </span>
                  <span className={`font-black tabular-nums ${x.profit ? 'text-green-700' : 'text-gray-400'}`}>{x.profit ? `+${inr(x.profit)}` : '₹0'}</span>
                  <button onClick={() => remove(x.day)} className="text-gray-300 hover:text-red-500 px-1" aria-label="Remove">×</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const shortDay = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '')
const longDay = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const blockLabel = (lbl) => { const [a, b] = (lbl || '').split('|'); return `${shortDay(a)} – ${shortDay(b)}` }

/** Current stretch (default) · its weeks · the past, in the page. */
function ViewPicker({ views, view, setView }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])
  if (!views?.current) return null
  const key = (v) => `${v.from}|${v.to}`
  const picked = view ? key(view) : key(views.current)
  const since = shortDay(views.current.from)
  const items = [
    { v: views.current, label: `Since ${since}`, sub: `current · ${views.current.bets} bets` },
    ...(views.past ? [{ v: views.past, label: 'Past', sub: `before ${since} · ${views.past.bets} bets` }] : []),
    ...(views.blocks || []).map((b) => ({ v: b, label: `${shortDay(b.from)} – ${shortDay(b.to)}`, week: true })),
  ]
  const cur = items.find((x) => key(x.v) === picked) || items[0]
  const pick = (v) => { setView(v); setOpen(false) }
  const row = (x) => {
    const on = key(x.v) === picked
    return (
      <button key={key(x.v)} onClick={() => pick(x.v)}
        className={`w-full flex items-center gap-2 px-3 py-2 text-left ${on ? 'bg-amber-50' : 'hover:bg-gray-50'}`}>
        <span className={`w-3 text-[11px] font-black ${on ? 'text-brand-600' : 'text-transparent'}`}>✓</span>
        <span className={`text-[11px] ${on ? 'font-black text-gray-900' : 'font-bold text-gray-700'}`}>{x.label}</span>
        {x.sub && <span className="text-[9px] text-gray-400 truncate">{x.sub}</span>}
      </button>
    )
  }
  return (
    <div className="card flex items-center gap-3 relative z-20" ref={box}>
      <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">Showing</p>
      <div className="flex-1 min-w-0 relative">
        <button onClick={() => setOpen(!open)}
          className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md border bg-white text-left ${open ? 'border-brand-400' : 'border-amber-300'}`}>
          <span className="text-[11px] font-black text-gray-900 whitespace-nowrap">{cur.label}</span>
          <span className="text-[9px] text-gray-400 truncate flex-1">{cur.sub || 'week · Fri – Thu'}</span>
          <span className="text-[10px] text-gray-500">{open ? '▴' : '▾'}</span>
        </button>
        {open && (
          <div className="absolute left-0 right-0 top-full mt-1 rounded-md border border-amber-200 bg-white shadow-lg max-h-72 overflow-y-auto py-1">
            {items.filter((x) => !x.week).map(row)}
            {items.some((x) => x.week) && (
              <p className="px-3 pt-2 pb-1 mt-1 border-t border-gray-100 text-[9px] font-black text-gray-400 uppercase tracking-widest">
                Weeks since {since} · Fri – Thu
              </p>
            )}
            {items.filter((x) => x.week).map(row)}
          </div>
        )}
      </div>
    </div>
  )
}

/** What the numbers say: the odds that won, the odds range that made money,
 * and when betting went best. */
function Insights({ s }) {
  const i = s.insights || {}
  const enough = (r) => r.bets >= 3 && r.roi != null
  const odds = (s.by_odds || []).filter(enough)
  const sweet = odds.length ? odds.reduce((a, b) => (b.roi > a.roi ? b : a)) : null
  const sour = odds.length > 1 ? odds.reduce((a, b) => (b.roi < a.roi ? b : a)) : null
  const times = (s.by_time || []).filter(enough)
  const bestTime = times.length > 1 ? times.reduce((a, b) => (b.profit > a.profit ? b : a)) : null
  const tiles = [
    i.avg_odds_won != null && {
      label: 'Odds you won at', value: `${i.avg_odds_won}`, cls: 'text-green-700',
      sub: <>lost at {i.avg_odds_lost ?? '—'} on average · longest won {i.max_odds_won ?? '—'}</>,
    },
    sweet && {
      label: 'Sweet spot (odds)', value: sweet.label, cls: pl(sweet.roi),
      sub: <>ROI {sweet.roi > 0 ? '+' : ''}{sweet.roi}% over {sweet.bets} bets{sour && sour.label !== sweet.label ? <> · worst {sour.label} ({sour.roi > 0 ? '+' : ''}{sour.roi}%)</> : ''}</>,
    },
    bestTime && {
      label: 'Best time to bet', value: bestTime.label.split(' · ')[0], cls: pl(bestTime.profit),
      sub: <>{bestTime.label.split(' · ')[1]} · {inr(bestTime.profit)} over {bestTime.bets} bets</>,
    },
  ].filter(Boolean)
  if (!tiles.length) return null
  return (
    <div className="grid grid-cols-2 gap-2 mt-3">
      {tiles.map((x) => (
        <div key={x.label} className="rounded-md bg-white border border-amber-100 px-2.5 py-2">
          <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">{x.label}</p>
          <p className={`text-sm font-black ${x.cls}`}>{x.value}</p>
          <p className="text-[10px] text-gray-500 leading-snug">{x.sub}</p>
        </div>
      ))}
    </div>
  )
}

function TopBets({ title, rows }) {
  if (!rows?.length) return null
  return (
    <div className="mt-3">
      <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest">{title}</p>
      {rows.map((b, k) => (
        <div key={k} className="flex items-start gap-2 py-1 border-t border-gray-100 first:border-t-0 text-[11px]">
          <div className="flex-1 min-w-0">
            <p className="font-bold text-gray-800 truncate">{b.legs > 1 ? `Accumulator · ${b.legs} legs` : b.event}</p>
            <p className="text-gray-400">{fmtD(b.placed_at)} · {b.market ? `${b.market} ` : ''}@ {b.odds} · {inr(b.stake)}</p>
          </div>
          <p className={`font-black tabular-nums ${pl(b.profit)}`}>{b.profit > 0 ? '+' : ''}{inr(b.profit)}</p>
        </div>
      ))}
    </div>
  )
}

/** One day, or 3 or 5 days, ending on a chosen day: net profit, the days'
 * bars (tap one to drill into that day), insights, where it was won and
 * lost, the best and worst bets, and the bets themselves. */
const SPANS = [[1, '1 day'], [3, '3 days'], [5, '5 days']]

function DayDash({ min, max }) {
  const [span, setSpan] = useState(1)
  const [end, setEnd] = useState(max)
  const [d, setD] = useState(null)
  const [showBets, setShowBets] = useState(false)
  useEffect(() => { setEnd(max) }, [min, max])
  const from = addDays(end, 1 - span) < min ? min : addDays(end, 1 - span)
  useEffect(() => {
    setD(null)
    betsSummary({ frm: from, to: end }).then((r) => setD(r.data)).catch(() => setD({ total: null }))
  }, [from, end])
  const go = (n) => setEnd((e) => { const x = addDays(e, n * span); return x > max ? max : x < min ? min : x })
  const t = d?.total
  const days = Array.from({ length: Math.round((new Date(end) - new Date(from)) / 864e5) + 1 }, (_, k) => addDays(from, k))
  const byDay = Object.fromEntries((d?.by_day || []).map((r) => [r.label, r]))
  const peak = Math.max(1, ...days.map((x) => Math.abs(byDay[x]?.profit || 0)))
  const range = span === 1 ? friLabel(end) : `${shortDay(from)} – ${shortDay(end)}`
  return (
    <div className="card">
      <div className="flex items-center gap-2">
        <p className="text-[10px] font-black text-gray-500 uppercase tracking-widest flex-1">Day by day</p>
        <div className="flex rounded-md border border-amber-300 overflow-hidden">
          {SPANS.map(([n, l]) => (
            <button key={n} onClick={() => setSpan(n)}
              className={`px-2 py-1 text-[10px] font-black ${span === n ? 'bg-field-950 text-white' : 'bg-white text-gray-600'}`}>{l}</button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between mt-2">
        <button onClick={() => go(-1)} disabled={end <= min} className="w-8 h-8 rounded-full border border-amber-300 text-brand-600 font-black disabled:opacity-30">‹</button>
        <div className="text-center">
          <p className="text-sm font-black text-gray-900">{range}</p>
          <input type="date" value={end} min={min} max={max} onChange={(e) => e.target.value && setEnd(e.target.value)}
            className="text-[10px] text-gray-400 bg-transparent text-center" />
        </div>
        <button onClick={() => go(1)} disabled={end >= max} className="w-8 h-8 rounded-full border border-amber-300 text-brand-600 font-black disabled:opacity-30">›</button>
      </div>

      {!d && <p className="text-xs text-gray-400 text-center py-6">Loading…</p>}
      {d && !t && <p className="text-sm text-gray-400 text-center py-6">No bets {span === 1 ? 'this day' : 'these days'}.</p>}
      {t && (
        <>
          <div className="text-center mt-2">
            <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Net</p>
            <p className={`text-3xl font-black ${pl(t.profit)}`}>{t.profit >= 0 ? '+' : ''}{inr(t.profit, 2)}</p>
            <p className="text-[11px] text-gray-500">
              {t.bets} bets · <span className="text-green-700 font-bold">{t.won} W</span>–<span className="text-red-600 font-bold">{t.lost} L</span>
              {t.win_rate != null && ` · ${t.win_rate}%`} · staked {inr(t.staked)} · ROI <b className={pl(t.roi)}>{t.roi > 0 ? '+' : ''}{t.roi}%</b>
            </p>
            {t.promo?.profit > 0 && <p className="text-[10px] text-green-700">incl. Friday no-risk +{inr(t.promo.profit)}</p>}
          </div>

          {span > 1 && (
            <div className="mt-3">
              <p className="text-[9px] text-gray-400 mb-1">Tap a day to open it on its own.</p>
              <div className="flex items-stretch gap-1.5">
                {days.map((x) => {
                  const r = byDay[x], p = r?.profit || 0
                  return (
                    <button key={x} onClick={() => { setSpan(1); setEnd(x) }}
                      className="flex-1 min-w-0 rounded-md border border-amber-100 bg-white px-1 py-1.5 flex flex-col items-center hover:bg-amber-50">
                      <div className="h-36 w-full flex flex-col justify-center items-center">
                        <div className="w-3/5 max-w-[44px] flex flex-col justify-end h-1/2">
                          {p > 0 && <div className="bg-green-600" style={{ height: `${(100 * p) / peak}%` }} />}
                        </div>
                        <div className="w-full border-t border-gray-400" />
                        <div className="w-3/5 max-w-[44px] h-1/2">
                          {p < 0 && <div className="bg-red-600" style={{ height: `${(-100 * p) / peak}%` }} />}
                        </div>
                      </div>
                      <p className={`text-[10px] font-black tabular-nums ${r ? pl(p) : 'text-gray-300'}`}>{r ? `${p >= 0 ? '+' : '−'}${Math.abs(p) >= 1000 ? `${(Math.abs(p) / 1000).toFixed(1)}k` : Math.round(Math.abs(p))}` : '—'}</p>
                      <p className="text-[9px] text-gray-500">{new Date(`${x}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' })} {+x.slice(8)}</p>
                      {r && <p className="text-[9px] text-gray-400">{r.won}–{r.lost}</p>}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <Insights s={d} />
          <TopBets title="Best wins" rows={d.insights?.top_wins} />
          <TopBets title="Worst losses" rows={d.insights?.top_losses} />
          <Breakdown bare title="By odds" rows={d.by_odds} />
          <Breakdown bare title="By sport" rows={d.by_sport} />
          <Breakdown bare title="By market" rows={d.by_market} />
          <Breakdown bare title="Time of day" rows={d.by_time} note="When the bet was placed." />
          <button onClick={() => setShowBets(!showBets)} className="mt-3 w-full text-center text-xs font-black text-brand-600 py-1.5 rounded-md border border-amber-200">
            {showBets ? 'Hide the bets ▴' : `See the ${t.bets} bets ▾`}
          </button>
          {showBets && <BetList period={{ from, to: end }} bare />}
        </>
      )}
    </div>
  )
}

/* ---- the page as a story: each chapter answers one question, its findings
   first (worked out from the numbers), the tables and charts behind them after ---- */
const MIN_BETS = 5                                  // a row needs this many bets to be called best / worst

// best = the row that made the most, if any made money; worst = the one
// that lost the most, if any lost - a "best" that lost money isn't a finding
const bestWorst = (rows, min = MIN_BETS, skip = []) => {
  const ok = (rows || []).filter((r) => r.bets >= min && r.label !== '—' && !skip.includes(r.label))
  if (ok.length < 2) return [null, null]
  const best = ok.reduce((a, b) => (b.profit > a.profit ? b : a))
  const worst = ok.reduce((a, b) => (b.profit < a.profit ? b : a))
  return [best.profit > 0 ? best : null, worst !== best && worst.profit < 0 ? worst : null]
}
const signed = (n) => `${n >= 0 ? '+' : '−'}${kInr(Math.abs(n))}`
const roiTxt = (r) => (r.roi == null ? '' : ` · ROI ${r.roi > 0 ? '+' : ''}${Math.round(r.roi)}%`)

/** "Best sport: Tennis +₹7.6k · ROI +3% · 497 bets" - a finding about one row. */
function rowLine(what, r, tone, fmt) {
  if (!r) return null
  return { tone, text: <><b>{what}:</b> {fmt ? fmt(r.label) : r.label} <b className={pl(r.profit)}>{signed(r.profit)}</b>{roiTxt(r)} · {r.bets} bets</> }
}

function Chapter({ title, lines, children }) {
  const shown = (lines || []).filter(Boolean)
  return (
    <section className="space-y-3 pt-3">
      <div className="px-1">
        <h2 className="text-lg font-black text-gray-900 leading-tight">{title}</h2>
        {shown.length > 0 && (
          <ul className="mt-1.5 space-y-1">
            {shown.map((l, i) => (
              <li key={i} className="flex gap-2 text-[11px] text-gray-700 leading-snug">
                <span className={`mt-[5px] w-1.5 h-1.5 rounded-full flex-shrink-0 ${l.tone === 'good' ? 'bg-green-600' : l.tone === 'bad' ? 'bg-red-500' : 'bg-gray-400'}`} />
                <span>{l.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {children}
    </section>
  )
}

/** Chapter 2's findings: the low point of the running total and how far it has come back, and the share of periods in profit. */
function trendLines(s, isPast) {
  const c = s.curve || []
  if (!c.length) return []
  const low = c.reduce((a, b) => (b.cumulative < a.cumulative ? b : a))
  const high = c.reduce((a, b) => (b.cumulative > a.cumulative ? b : a))
  const end = c[c.length - 1].cumulative
  const out = []
  if (low.cumulative < 0 && low.date !== c[c.length - 1].date && end - low.cumulative > Math.abs(low.cumulative) * 0.1) {
    out.push({ tone: end > low.cumulative ? 'good' : 'bad', text: <>Lowest point <b className="text-red-600">{signed(low.cumulative)}</b> on {shortDay(low.date)}; <b className={pl(end - low.cumulative)}>{signed(end - low.cumulative)}</b> since then, to <b className={pl(end)}>{signed(end)}</b> now.</> })
  }
  if (high.cumulative > 0 && high.date !== c[c.length - 1].date && high.cumulative - end > Math.abs(high.cumulative) * 0.1) {
    out.push({ tone: 'bad', text: <>Peak <b className="text-green-700">{signed(high.cumulative)}</b> on {shortDay(high.date)} - {kInr(high.cumulative - end)} given back since.</> })
  }
  const per = isPast ? s.by_month : s.by_block
  if (per?.length > 1) {
    const up = per.filter((r) => r.profit > 0).length
    out.push({ tone: up * 2 >= per.length ? 'good' : 'bad', text: <><b>{up} of {per.length}</b> {isPast ? 'months' : 'weeks'} ended in profit.</> })
    const last3 = per.slice(-3)
    if (!isPast && last3.length === 3) {
      const sum = last3.reduce((a, r) => a + r.profit, 0)
      out.push({ tone: sum >= 0 ? 'good' : 'bad', text: <>Last 3 weeks: <b className={pl(sum)}>{signed(sum)}</b>.</> })
    }
  }
  return out
}

export default function MyBets() {
  const nav = useNavigate()
  const loc = useLocation()
  const [st, setSt] = useState(null)
  const [loaded, setLoaded] = useState(null)    // {key, data}: the summary and the stretch it is for
  const [view, setView] = useState(null)        // {from, to}; null = the current stretch
  const [bump, setBump] = useState(0)           // a Friday answer changes the numbers: reload them
  const views = st?.views
  const shown = view || views?.current || null
  const isPast = !!(views?.past && shown && shown.from === views.past.from && shown.to === views.past.to)
  const shownKey = `${shown?.from}|${shown?.to}|${bump}`
  // only the summary for the stretch picked now - never the last one's numbers
  // with the new dates (that crashed the chart switching Past -> current), and a
  // slow answer for a stretch since left can't land on the page
  const s = loaded?.key === shownKey ? loaded.data : null
  const load = () => betsStatus().then((r) => setSt(r.data)).catch(() => setSt({ connected: false, views: null }))
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (!st) return
    const key = shownKey
    betsSummary(shown ? { frm: shown.from, to: shown.to } : {})
      .then((r) => setLoaded({ key, data: r.data })).catch(() => setLoaded({ key, data: { total: null } }))
  }, [st, shownKey])
  const pickBlock = (lbl) => { const [from, to] = lbl.split('|'); setView({ from, to }); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const gmail = new URLSearchParams(loc.search).get('gmail')
  const t = s?.total
  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-3 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h1 className="text-xl font-black tracking-tight">My bets</h1>
            <p className="text-[11px] text-gray-400 mt-0.5">
              1xbet · {isPast ? 'Past · ' : ''}{shown ? `${longDay(shown.from)} – ${longDay(shown.to)}` : ''}{t ? ` · ${t.bets} bets` : ''}
            </p>
          </div>
          <button onClick={() => nav('/1x')} className="px-2.5 py-1.5 rounded-md border border-amber-300 bg-white text-[11px] font-bold text-brand-600 whitespace-nowrap">
            1x account
          </button>
          <SyncButton st={st} onSynced={() => { setView(null); load() }} autoStart={gmail === 'connected'} />
        </div>
      </div>
      <div className="px-5 mt-4 max-w-2xl space-y-3">
        {gmail === 'connected' && <p className="text-xs font-bold text-green-700">Gmail connected - reading your 1xbet history now.</p>}
        {gmail === 'error' && (
          <p className="text-xs font-bold text-red-600">
            Gmail didn't connect. {GMAIL_ERRORS[new URLSearchParams(loc.search).get('reason')] || 'Try again with the ⟳ icon.'}
          </p>
        )}
        <ViewPicker views={views} view={shown} setView={setView} />
        {isPast && (
          <p className="text-[11px] text-gray-600 bg-gray-100 rounded-md px-3 py-2">
            Past: every bet before {shortDay(views.current.from)} in one view, kept apart from the current numbers.
          </p>
        )}
        {!s && <p className="text-xs text-gray-400 text-center py-6">Loading…</p>}
        {s && !t && <p className="text-sm text-gray-400 text-center py-8">No bets in this stretch.</p>}
        {t && (() => {
          const ins = s.insights || {}
          const promo = t.promo?.profit || 0
          const [sportB, sportW] = bestWorst(s.by_sport)
          const [mktB, mktW] = bestWorst(s.by_market, MIN_BETS, ['Accumulator'])   // accumulators have their own finding
          const [tourB, tourW] = bestWorst(s.tennis_tour)
          const oddsOk = (s.by_odds || []).filter((r) => r.bets >= MIN_BETS && r.roi != null)
          const top = oddsOk.length > 1 ? oddsOk.reduce((a, b) => (b.roi > a.roi ? b : a)) : null
          const sweet = top && top.roi > 0 ? top : null                 // only a range that made money
          // worst = the range that lost the most money (by ROI a handful of long shots would win it)
          const sour = oddsOk.length > 1 ? oddsOk.reduce((a, b) => (b.profit < a.profit ? b : a)) : null
          const single = (s.by_type || []).find((r) => r.label === 'Single'), acca = (s.by_type || []).find((r) => r.label === 'Accumulator')
          const [stakeB, stakeW] = bestWorst(s.by_stake)
          const [timeB, timeW] = bestWorst(s.by_time)
          const [dayB, dayW] = bestWorst(s.by_weekday)
          return (
            <>
              <Chapter title="Bottom line" lines={[
                { tone: t.profit >= 0 ? 'good' : 'bad', text: <>{t.profit >= 0 ? 'Up' : 'Down'} <b className={pl(t.profit)}>{inr(Math.abs(t.profit))}</b> on {inr(t.staked)} staked - every ₹100 bet came back as <b>₹{(100 + (t.roi || 0)).toFixed(1)}</b>.</> },
                { tone: 'info', text: <>Won <b>{t.won}</b> of {t.won + t.lost} settled bets ({t.win_rate}%) at average odds of <b>{t.avg_odds}</b>, staking {inr(t.avg_stake)} a bet.</> },
                promo > 0 && { tone: t.profit - promo >= 0 ? 'good' : 'bad', text: <>The Friday no-risk bet added <b className="text-green-700">+{inr(promo)}</b>; without it the bets alone are <b className={pl(t.profit - promo)}>{signed(t.profit - promo)}</b>.</> },
              ]}>
                <div className="card">
                  <p className={`text-3xl font-black ${pl(t.profit)}`}>{t.profit >= 0 ? '+' : ''}{inr(t.profit, 2)}</p>
                  <p className="text-[11px] text-gray-500">
                    ROI <b className={pl(t.roi)}>{t.roi > 0 ? '+' : ''}{t.roi}%</b> · staked {inr(t.staked)} · returned {inr(t.returned)}
                  </p>
                  <div className="flex gap-2 flex-wrap mt-3">
                    <Stat label="Won – lost" value={`${t.won} – ${t.lost}`} sub={`${t.win_rate}% of settled`} />
                    <Stat label="Average odds" value={t.avg_odds} sub={`avg stake ${inr(t.avg_stake)}`} />
                  </div>
                  <p className="text-[10px] text-gray-400 mt-2">
                    {Object.entries(t.statuses || {}).map(([k, v]) => `${(STATUS[k] || [k])[0]} ${v}`).join(' · ')}
                  </p>
                </div>
                <FridayPromo onSaved={() => setBump((b) => b + 1)} />
              </Chapter>

              <Chapter title="How it went" lines={trendLines(s, isPast)}>
                <div className="card -mx-3 px-3 py-4"><ProfitChart points={s.curve} start={shown?.from} /></div>
                {!isPast && s.by_block?.length > 1 && (
                  <Breakdown title="Week by week" rows={[...s.by_block].reverse()} fmt={blockLabel} onRow={pickBlock}
                    note="Friday to Thursday · newest first · tap a week to see just those days." />
                )}
                {isPast && <Breakdown title="By month" rows={s.by_month} />}
              </Chapter>

              <Chapter title="Recent days">
                <DayDash min={(t.first || shown.from).slice(0, 10)} max={(t.last || shown.to).slice(0, 10)} />
              </Chapter>

              <Chapter title="Where the money is made and lost" lines={[
                rowLine('Best sport', sportB, 'good'), rowLine('Worst sport', sportW, 'bad'),
                single && acca && { tone: (acca.roi ?? 0) > (single.roi ?? 0) ? 'good' : 'bad', text: <><b>Singles</b> {signed(single.profit)}{roiTxt(single)} vs <b>accumulators</b> {signed(acca.profit)}{roiTxt(acca)}.</> },
                rowLine('Best market', mktB, 'good'), rowLine('Worst market', mktW, 'bad'),
                sweet && { tone: 'good', text: <><b>Odds sweet spot:</b> {sweet.label} <b className={pl(sweet.profit)}>{signed(sweet.profit)}</b>{roiTxt(sweet)} · {sweet.bets} bets{sour && sour !== sweet && sour.profit < 0 ? <> - worst <b>{sour.label}</b> {signed(sour.profit)}{roiTxt(sour)}</> : null}.</> },
                !sweet && sour && sour.profit < 0 && { tone: 'bad', text: <><b>No odds range made money.</b> Worst: {sour.label} <b className="text-red-600">{signed(sour.profit)}</b>{roiTxt(sour)} · {sour.bets} bets.</> },
                ins.avg_odds_won != null && { tone: 'info', text: <>Your wins come at average odds of <b>{ins.avg_odds_won}</b>, your losses at <b>{ins.avg_odds_lost}</b>; the longest odds you've won at are {ins.max_odds_won}.</> },
                rowLine('Best tennis tour', tourB, 'good'), rowLine('Worst tennis tour', tourW, 'bad'),
              ]}>
                <Breakdown title="By sport" rows={s.by_sport} />
                <Breakdown title="Single vs accumulator" rows={s.by_type} />
                <Breakdown title="By market" rows={s.by_market} note="Singles; accumulators on their own line." />
                <Breakdown title="By odds" rows={s.by_odds} />
                <Breakdown title="Tennis · by tour" rows={s.tennis_tour} note="Tennis singles." />
                <Breakdown title="Tennis · whole match or set" rows={s.tennis_part} />
                <Breakdown title="Tennis · tournaments" rows={s.tennis_events} note="Most bet on." />
              </Chapter>

              <Chapter title="How you bet" lines={[
                rowLine('Best stake size', stakeB, 'good'), rowLine('Worst stake size', stakeW, 'bad'),
                rowLine('Best time of day', timeB, 'good', (l) => l.replace(' · ', ' ')), rowLine('Worst time of day', timeW, 'bad', (l) => l.replace(' · ', ' ')),
                rowLine('Best day', dayB, 'good'), rowLine('Worst day', dayW, 'bad'),
                { tone: 'info', text: <>Longest runs: <b className="text-green-700">{t.longest_win_streak} wins</b> and <b className="text-red-600">{t.longest_loss_streak} losses</b> in a row. Biggest win <b className="text-green-700">{inr(t.best_win)}</b>, biggest loss <b className="text-red-600">{inr(t.worst_loss)}</b>.</> },
              ]}>
                <Breakdown title="By stake" rows={s.by_stake} />
                <Breakdown title="Time of day" rows={s.by_time} note="When the bet was placed." />
                <Breakdown title="Day of the week" rows={s.by_weekday} />
                <div className="card">
                  <TopBets title="Best wins" rows={ins.top_wins} />
                  <TopBets title="Worst losses" rows={ins.top_losses} />
                </div>
              </Chapter>
            </>
          )
        })()}
        {(!t) && <FridayPromo onSaved={() => setBump((b) => b + 1)} />}
        <Chapter title="Every bet">
          <AllBets period={shown} count={t?.bets} />
          {st && <MailCard st={st} />}
        </Chapter>
      </div>
    </div>
  )
}
