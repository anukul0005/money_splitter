import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { sqlLabOverview, sqlLabLevel } from '../api'

const ss = {
  get: (k, d) => { try { const v = sessionStorage.getItem(k); return v == null ? d : JSON.parse(v) } catch { return d } },
  set: (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)) } catch { /* private mode */ } },
}
const num = (n) => Number(n).toLocaleString('en-IN')

// the overview (levels, schema, glossary) is the same all session - kept for the question page too
let cached = null
export const loadOverview = (fresh = false) =>
  (!fresh && cached ? Promise.resolve(cached) : sqlLabOverview().then((r) => (cached = r.data)))

/**
 * /sql-lab - SQL practice: 500 questions on the ATP data (2000 to now),
 * ten levels from SELECT to gaps-and-islands. Pick a level, open a
 * question, write SQL; the server runs it on its own read-only copy and
 * says whether it returns the answer's rows. "The data" tab: every table,
 * its rows, columns and how many NULLs each column has.
 */
export default function SqlLab() {
  const nav = useNavigate()
  const [o, setO] = useState(cached)
  const [error, setError] = useState('')
  const [tab, setTab] = useState(() => ss.get('sqllab.tab', 'questions'))

  useEffect(() => { loadOverview(true).then(setO).catch(() => setError('Could not load.')) }, [])
  const pickTab = (t) => { setTab(t); ss.set('sqllab.tab', t) }

  const pct = o ? Math.round((100 * o.solved) / o.total) : 0

  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream border-b border-amber-100/60">
        <button onClick={() => nav('/account')} className="text-xs font-bold text-gray-400 mb-2">← Account</button>
        <h1 className="text-xl font-black tracking-tight">SQL practice</h1>
        <p className="text-xs text-gray-400 mt-1">500 questions on ATP men's tennis, 2000 to now · beginner to advanced</p>
        {o && (
          <div className="mt-3">
            <div className="flex items-baseline justify-between text-[11px] font-bold text-gray-500">
              <span>{o.solved} of {o.total} solved</span><span className="tabular-nums">{pct}%</span>
            </div>
            <div className="h-1.5 bg-amber-100 rounded-full mt-1 overflow-hidden">
              <div className="h-full bg-orange-500 rounded-full" style={{ width: `${pct}%` }} />
            </div>
            {o.last && (
              <button onClick={() => nav(`/sql-lab/q/${o.last}`)} className="mt-3 text-xs font-bold text-orange-600">
                Carry on with question {o.last} →
              </button>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2 mt-4">
          {[['questions', 'Questions'], ['data', 'The data']].map(([k, label]) => (
            <button key={k} onClick={() => pickTab(k)}
              className={`py-2 text-xs font-bold rounded-md border ${tab === k ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-4">
        {error && <p className="text-xs text-red-600 bg-red-50 border border-red-100 px-3 py-2">{error}</p>}
        {!o && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}

        {o && tab === 'questions' && (
          <div className="grid grid-cols-2 gap-2">
            {o.levels.map((x) => (
              <button key={x.n} onClick={() => nav(`/sql-lab/level/${x.n}`)}
                className="text-left px-3 py-2 rounded-md border border-gray-200 bg-white active:bg-orange-50">
                <span className="block text-[10px] font-bold uppercase tracking-widest text-gray-400">Level {x.n}</span>
                <span className="block text-xs font-bold text-gray-800 leading-tight">{x.title}</span>
                <span className={`block text-[11px] tabular-nums mt-0.5 ${x.solved === x.count ? 'text-green-700 font-bold' : 'text-gray-500'}`}>
                  {x.solved}/{x.count}
                </span>
              </button>
            ))}
          </div>
        )}

        {o && tab === 'data' && <DataTab o={o} />}
      </div>
    </div>
  )
}

/**
 * /sql-lab/level/:n - one level's 50 questions; ‹ › step to the level
 * before / after. Tapping a question opens it on its own page.
 */
export function SqlLevel() {
  const nav = useNavigate()
  const n = Number(useParams().n)
  const [o, setO] = useState(cached)
  const [qs, setQs] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => { loadOverview(true).then(setO).catch(() => {}) }, [])
  useEffect(() => {
    setQs(null); setError('')
    sqlLabLevel(n).then((r) => setQs(r.data))
      .catch((e) => setError(e.response?.status === 404 ? 'No such level.' : 'Could not load the questions.'))
  }, [n])

  const level = o?.levels.find((x) => x.n === n)
  const last = o ? o.levels.length : 10
  const solved = qs ? qs.filter((q) => q.solved).length : level?.solved
  const arrow = 'w-9 h-9 rounded-md border border-gray-200 bg-white text-lg font-bold text-gray-700 flex items-center justify-center disabled:opacity-30'

  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream border-b border-amber-100/60">
        <button onClick={() => nav('/sql-lab')} className="text-xs font-bold text-gray-400 mb-2">← SQL practice</button>
        <div className="flex items-center gap-3">
          <button aria-label="Previous level" disabled={n <= 1} onClick={() => nav(`/sql-lab/level/${n - 1}`, { replace: true })} className={arrow}>‹</button>
          <div className="flex-1 min-w-0 text-center">
            <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400">Level {n} of {last}</p>
            <h1 className="text-lg font-black tracking-tight leading-tight">{level?.title || ' '}</h1>
          </div>
          <button aria-label="Next level" disabled={n >= last} onClick={() => nav(`/sql-lab/level/${n + 1}`, { replace: true })} className={arrow}>›</button>
        </div>
        {level && <p className="text-xs text-gray-500 mt-2 text-center">{level.about}</p>}
        {qs && <p className="text-[11px] font-bold text-gray-500 mt-1 text-center tabular-nums">{solved} of {qs.length} solved</p>}
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl">
        {error && <p className="text-xs text-red-600 bg-red-50 border border-red-100 px-3 py-2">{error}</p>}
        {!qs && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}
        {qs && (
          <div className="card">
            {qs.map((q) => (
              <button key={q.id} onClick={() => nav(`/sql-lab/q/${q.id}`)}
                className="w-full text-left flex gap-3 py-2.5 border-t border-gray-100 first:border-t-0">
                <span className={`shrink-0 w-7 h-7 rounded-md flex items-center justify-center text-[11px] font-bold tabular-nums ${
                  q.solved ? 'bg-green-600 text-white' : q.attempts ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-500'}`}>
                  {q.solved ? '✓' : q.n}
                </span>
                <span className="flex-1 min-w-0 text-xs text-gray-700 leading-snug line-clamp-2">{q.text}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** Every table and view: rows, columns with type and NULL count; then the glossary. */
export function DataTab({ o, compact = false }) {
  return (
    <div className="space-y-3">
      {!compact && (
        <div className="card">
          <p className="text-xs text-gray-600 leading-relaxed">
            SQLite. Dates are text like <code className="font-mono">'2024-01-15'</code>, so <code className="font-mono">strftime</code>,{' '}
            <code className="font-mono">julianday</code> and <code className="font-mono">date</code> work on them. A comparison is 1 or 0, so{' '}
            <code className="font-mono">SUM(x = 'y')</code> counts. The NULLs are real: unknown heights, hands, minutes and ranks.
          </p>
        </div>
      )}
      {o.schema.map((t) => (
        <div key={t.name} className="card">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-sm font-bold text-gray-800 font-mono">{t.name}{t.kind === 'view' && <span className="ml-2 text-[10px] font-sans font-bold uppercase tracking-widest text-orange-600">view</span>}</p>
            <p className="text-[11px] text-gray-500 tabular-nums">{num(t.rows)} rows · {t.columns.length} cols</p>
          </div>
          <table className="w-full mt-2 text-[11px]">
            <tbody>
              {t.columns.map((c) => (
                <tr key={c.name} className="border-t border-gray-100">
                  <td className="py-1 pr-2 font-mono text-gray-800 break-all">{c.name}</td>
                  <td className="py-1 pr-2 text-gray-400">{c.type.toLowerCase()}</td>
                  <td className={`py-1 text-right tabular-nums whitespace-nowrap ${c.nulls ? 'text-amber-700' : 'text-gray-300'}`}>
                    {c.nulls ? `${num(c.nulls)} null${t.rows ? ` (${Math.round((100 * c.nulls) / t.rows)}%)` : ''}` : 'no nulls'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <div className="card">
        <p className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-1">Words the questions use</p>
        {o.glossary.map((g) => (
          <p key={g.term} className="text-xs text-gray-700 py-1 border-t border-gray-100 first:border-t-0">
            <span className="font-bold">{g.term}</span> - {g.meaning}
          </p>
        ))}
      </div>
    </div>
  )
}
