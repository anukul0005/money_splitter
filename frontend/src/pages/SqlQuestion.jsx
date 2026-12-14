import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { sqlLabQuestion, sqlLabRun, sqlLabSolution, sqlLabOutput } from '../api'
import { loadOverview, DataTab } from './SqlLab'

// v2: question ids moved when the repeated questions were replaced - older drafts belong to other questions
const draftKey = (qid) => `sqllab.draft.v2.${qid}`
const readDraft = (qid) => { try { return localStorage.getItem(draftKey(qid)) } catch { return null } }
const writeDraft = (qid, v) => { try { localStorage.setItem(draftKey(qid), v) } catch { /* private mode */ } }
const dropDraft = (qid) => { try { localStorage.removeItem(draftKey(qid)) } catch { /* private mode */ } }

const cell = (v) => {
  if (v === null || v === undefined) return <span className="text-gray-300 italic">NULL</span>
  if (typeof v === 'number') return Number.isInteger(v) ? v : Math.round(v * 10000) / 10000
  return String(v)
}

/**
 * /sql-lab/q/:qid - one practice question: write SQL, Run (or Ctrl/Cmd +
 * Enter), see the rows and whether they match the answer. Hint and the
 * solution on request; the tables a tap away. What you type is kept per
 * question on this device until it's solved; the server keeps your last run.
 */
export default function SqlQuestion() {
  const { qid } = useParams()
  const nav = useNavigate()
  const [q, setQ] = useState(null)
  const [sql, setSql] = useState('')
  const [res, setRes] = useState(null)        // { columns, rows, more, count, ms, verdict }
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState(false)
  const [sol, setSol] = useState(null)
  const [askSol, setAskSol] = useState(false)
  const [tables, setTables] = useState(false)
  const [o, setO] = useState(null)
  const [want, setWant] = useState(null)       // the answer's output, once asked for
  const [showWant, setShowWant] = useState(false)
  const box = useRef(null)

  useEffect(() => {
    setQ(null); setRes(null); setErr(''); setHint(false); setSol(null); setAskSol(false); setTables(false)
    setWant(null); setShowWant(false)
    let live = true
    sqlLabQuestion(qid).then((r) => {
      if (!live) return
      setQ(r.data)
      setSol(r.data.solution || null)
      const draft = readDraft(qid)
      setSql(draft ?? r.data.last_sql ?? '')
      // coming back to a question: show what the last run returned (not counted as a try)
      if (r.data.last_sql && draft == null) {
        sqlLabRun(r.data.last_sql, qid, false).then((x) => { if (live) setRes(x.data) }).catch(() => {})
      }
    }).catch((e) => setErr(e.response?.status === 404 ? 'No such question.' : 'Could not load.'))
    return () => { live = false }
  }, [qid])
  const toggleWant = () => {
    setShowWant((s) => !s)
    if (!want) sqlLabOutput(qid).then((r) => setWant(r.data)).catch(() => setErr('Could not load the expected output.'))
  }
  useEffect(() => { if (tables && !o) loadOverview().then(setO).catch(() => {}) }, [tables, o])

  // grow the editor with what's typed
  useEffect(() => {
    const el = box.current
    if (el) { el.style.height = 'auto'; el.style.height = `${Math.max(120, el.scrollHeight + 2)}px` }
  }, [sql, q])

  const edit = (v) => { setSql(v); writeDraft(qid, v) }
  const run = async () => {
    if (busy || !sql.trim()) return
    setBusy(true); setErr('')
    try {
      const r = await sqlLabRun(sql, qid)
      setRes(r.data)
      if (r.data.verdict?.ok) { dropDraft(qid); setQ((x) => ({ ...x, solved: true })) }
    } catch (e) {
      setRes(null); setErr(e.response?.data?.detail || 'Could not run that.')
    } finally { setBusy(false) }
  }
  const reveal = async () => {
    try { const r = await sqlLabSolution(qid); setSol(r.data.solution); setAskSol(false) } catch { setErr('Could not load the solution.') }
  }
  const onKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run() }
    if (e.key === 'Tab' && !e.shiftKey) {      // a tab key that indents instead of leaving the box
      e.preventDefault()
      const el = e.target, a = el.selectionStart, b = el.selectionEnd
      const v = `${sql.slice(0, a)}  ${sql.slice(b)}`
      edit(v)
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 2 })
    }
  }

  const v = res?.verdict
  // stepping between questions replaces the page, so Back returns to the level's list
  const go = (id) => id && nav(`/sql-lab/q/${id}`, { replace: true })
  const arrow = 'w-9 h-9 rounded-md border border-gray-200 bg-white text-lg font-bold text-gray-700 flex items-center justify-center disabled:opacity-30'
  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream border-b border-amber-100/60">
        <button onClick={() => nav(q ? `/sql-lab/level/${q.level}` : '/sql-lab')} className="text-xs font-bold text-gray-400 mb-2">
          ← {q ? `Level ${q.level} · ${q.level_title}` : 'SQL practice'}
        </button>
        <div className="flex items-center gap-3">
          <button aria-label="Previous question" disabled={!q?.prev} onClick={() => go(q.prev)} className={arrow}>‹</button>
          <p className="flex-1 text-center text-[11px] font-bold uppercase tracking-widest text-gray-500 tabular-nums">
            {q ? <>Question {q.level}.{q.n}{q.solved && <span className="ml-2 text-green-700">✓ Solved</span>}</> : ' '}
          </p>
          <button aria-label="Next question" disabled={!q?.next} onClick={() => go(q.next)} className={arrow}>›</button>
        </div>
        {q && (
          <>
            <p className="text-sm font-bold text-gray-900 leading-snug mt-3">{q.text}</p>
            {q.ordered && <p className="text-[11px] text-orange-700 mt-1">Row order counts for this one.</p>}
          </>
        )}
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-3">
        {!q && !err && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}
        {q && (
          <>
            <textarea ref={box} value={sql} onChange={(e) => edit(e.target.value)} onKeyDown={onKey}
              spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off"
              placeholder="SELECT ..."
              className="w-full font-mono text-[13px] leading-relaxed p-3 rounded-md border border-gray-300 bg-white focus:border-orange-500 focus:outline-none resize-none" />
            <div className="grid grid-cols-3 gap-2">
              <button onClick={run} disabled={busy || !sql.trim()} className="col-span-3 btn-primary py-2.5 text-xs disabled:opacity-50">
                {busy ? 'Running…' : 'Run ▸'}
              </button>
              <button onClick={() => setHint((h) => !h)} disabled={!q.hint}
                className={`py-2.5 text-xs font-bold rounded-md border ${hint ? 'bg-amber-50 border-amber-300 text-amber-800' : 'bg-white border-gray-200 text-gray-600'} disabled:opacity-40`}>
                Hint
              </button>
              <button onClick={() => setTables((t) => !t)}
                className={`py-2.5 text-xs font-bold rounded-md border ${tables ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-600'}`}>
                Tables
              </button>
              <button onClick={toggleWant}
                className={`py-2.5 text-xs font-bold rounded-md border ${showWant ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-600'}`}>
                Expected
              </button>
            </div>
            <p className="text-[10px] text-gray-400 hidden md:block">Ctrl / ⌘ + Enter runs it.</p>
            {hint && q.hint && <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">{q.hint}</p>}
            {tables && (o ? <DataTab o={o} compact /> : <p className="text-xs text-gray-400">Loading the tables…</p>)}

            {err && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2 font-mono whitespace-pre-wrap break-words">{err}</p>}
            {v && (
              <p className={`text-xs font-bold rounded-md px-3 py-2 border ${v.ok ? 'bg-green-50 border-green-200 text-green-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
                {v.ok ? '✓ ' : '✗ '}{v.why}
              </p>
            )}
            {res && <Result res={res} title="Your output" />}
            {showWant && (want ? <Result res={want} title="Expected output" /> : <p className="text-xs text-gray-400">Loading the expected output…</p>)}

            <div className="card">
              {sol ? (
                <>
                  <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">One solution</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">Any query that returns the same rows counts.</p>
                  <pre className="mt-2 text-[12px] font-mono whitespace-pre-wrap break-words bg-gray-50 border border-gray-100 rounded-md p-2 text-gray-800">{sol}</pre>
                  <button onClick={() => edit(sol)} className="mt-2 text-xs font-bold text-orange-600">Put it in the editor</button>
                </>
              ) : askSol ? (
                <div className="flex items-center gap-3">
                  <p className="text-xs text-gray-600 flex-1">Show the solution? It's marked as seen on this question.</p>
                  <button onClick={reveal} className="text-xs font-bold text-orange-600">Show</button>
                  <button onClick={() => setAskSol(false)} className="text-xs font-bold text-gray-400">Not yet</button>
                </div>
              ) : (
                <button onClick={() => setAskSol(true)} className="text-xs font-bold text-gray-500">Stuck? See a solution</button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button disabled={!q.prev} onClick={() => go(q.prev)}
                className="py-2.5 text-xs font-bold rounded-md border border-gray-200 bg-white text-gray-600 disabled:opacity-40">‹ Previous</button>
              <button disabled={!q.next} onClick={() => go(q.next)}
                className={`py-2.5 text-xs font-bold rounded-md border disabled:opacity-40 ${q.solved ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-600'}`}>Next ›</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** The rows a query returned (up to 200 shown), scrolling sideways inside its own box when wide. */
function Result({ res, title }) {
  const n = res.count
  return (
    <div className="card p-0 overflow-hidden">
      <p className="px-3 py-2 text-[11px] text-gray-500 border-b border-gray-100">
        {title && <span className="font-bold text-gray-700 uppercase tracking-widest text-[10px] mr-2">{title}</span>}
        {n == null ? 'More than 100,000 rows' : `${n.toLocaleString('en-IN')} row${n === 1 ? '' : 's'}`}
        {n != null && n > res.rows.length ? ` · showing the first ${res.rows.length}` : ''}{title === 'Your output' || !title ? ` · ${res.ms} ms` : ''}
      </p>
      <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
        <table className="text-[11px] font-mono min-w-full">
          <thead className="bg-gray-50 sticky top-0">
            <tr>{res.columns.map((c, i) => <th key={i} className="px-2 py-1.5 text-left font-bold text-gray-600 whitespace-nowrap">{c}</th>)}</tr>
          </thead>
          <tbody>
            {res.rows.map((r, i) => (
              <tr key={i} className="border-t border-gray-100">
                {r.map((x, j) => <td key={j} className={`px-2 py-1 whitespace-nowrap ${typeof x === 'number' ? 'text-right tabular-nums' : ''}`}>{cell(x)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
