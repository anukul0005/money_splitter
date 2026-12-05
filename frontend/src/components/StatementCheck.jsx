import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getStatementCheck, unpairExpense, deleteExpense } from '../api'
import LoadingSpinner from './LoadingSpinner'

/**
 * A monthly group's "Check" tab: how the month's PhonePe / bank statement
 * payments landed (backend expenses.statement_check) - which entries of
 * yours each one was merged into, which shared-group expenses it was linked
 * to, and imported payments that look like spending you had already added.
 * A pairing whose payee argues with the entry is flagged, with a way out.
 */
const INR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const FLAG = {
  wrong: { text: 'Wrong pair', cls: 'bg-red-50 text-red-700 border-red-200' },
  check: { text: 'Check', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
}

function Section({ title, sub, children }) {
  return (
    <div className="card px-4 py-3">
      <p className="text-sm font-black text-gray-900">{title}</p>
      {sub && <p className="text-[11px] text-gray-400 mt-0.5">{sub}</p>}
      <div className="mt-2 space-y-2">{children}</div>
    </div>
  )
}

function Pair({ r, busy, onUnpair, shared }) {
  const f = FLAG[r.flag]
  return (
    <div className={`rounded-md border px-3 py-2 ${f ? f.cls : 'border-gray-100'}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-gray-900 truncate">
            {r.title || r.category || 'Expense'}{shared && <span className="text-gray-400 font-normal"> · {r.group}</span>}
          </p>
          <p className="text-[11px] text-gray-500 truncate">
            {r.date}{r.time ? ` ${r.time}` : ''} · paid to <b>{r.payee || '-'}</b>
          </p>
          {r.why && <p className="text-[11px] mt-0.5">{r.why}</p>}
        </div>
        <div className="text-right shrink-0">
          <p className="text-sm font-bold num">{INR(r.amount)}</p>
          {f && <span className="text-[10px] font-bold">{f.text}</span>}
        </div>
      </div>
      {r.flag !== 'ok' && (
        <button disabled={busy} onClick={() => onUnpair(r)}
          className="mt-2 text-[11px] font-bold px-2.5 py-1 rounded-md border border-current bg-white disabled:opacity-50">
          Not the same payment - separate them
        </button>
      )}
    </div>
  )
}

export default function StatementCheck({ groupId, onChanged }) {
  const nav = useNavigate()
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [showOk, setShowOk] = useState(false)
  const load = () => getStatementCheck(groupId).then((r) => setD(r.data))
    .catch((e) => setErr(e.response?.data?.detail || "Couldn't load the check."))
  useEffect(() => { setD(null); load() }, [groupId])

  const act = async (fn) => {
    setBusy(true); setErr('')
    try { await fn(); await load(); onChanged?.() }
    catch (e) { setErr(e.response?.data?.detail || 'Could not do that - try again.') }
    finally { setBusy(false) }
  }
  const unpair = (r) => act(() => unpairExpense(r.id))
  const dropCopy = (x) => {
    if (!window.confirm(`Delete the imported ${x.imported.payee} ${INR(x.imported.amount)}? Your "${x.entry.title}" stays.`)) return
    act(() => deleteExpense(x.imported.id))
  }

  if (err && !d) return <p className="text-sm text-red-500 py-8 text-center">{err}</p>
  if (!d) return <LoadingSpinner />

  const flagged = [...d.merged, ...d.linked].filter((r) => r.flag !== 'ok')
  const okMerged = d.merged.filter((r) => r.flag === 'ok')
  const okLinked = d.linked.filter((r) => r.flag === 'ok')
  const problems = flagged.length + d.duplicates.length
  const sk = d.skipped || {}

  return (
    <div className="space-y-3">
      {err && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{err}</p>}

      <div className={`card px-4 py-3 ${problems ? 'border-amber-200' : 'border-green-200'}`}>
        <p className={`text-sm font-black ${problems ? 'text-amber-700' : 'text-green-700'}`}>
          {problems ? `${problems} thing${problems === 1 ? '' : 's'} to look at` : 'Statement payments look right ✓'}
        </p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 mt-2 text-[11px] text-gray-600">
          <span>Merged into your entries</span><b className="text-right">{d.merged.length}</b>
          <span>Linked to shared groups</span><b className="text-right">{d.linked.length}</b>
          <span>Added from the statement</span><b className="text-right">{d.imported.count} · {INR(d.imported.total)}</b>
          <span>Your entries, no payment</span><b className="text-right">{d.cash.count} · {INR(d.cash.total)}</b>
          {sk.people && <><span>Skipped: to people</span><b className="text-right">{sk.people.count} · {INR(sk.people.total)}</b></>}
          {sk.investment && <><span>Skipped: investments</span><b className="text-right">{sk.investment.count} · {INR(sk.investment.total)}</b></>}
        </div>
        <p className="text-[10px] text-gray-400 mt-2">"No payment" is cash, or spending whose statement isn't synced yet.</p>
      </div>

      {flagged.length > 0 && (
        <Section title="Pairings to check" sub="A statement payment matched to an entry on amount and date, but the payee doesn't look like it">
          {flagged.map((r) => <Pair key={r.id} r={r} busy={busy} onUnpair={unpair} shared={!!r.group} />)}
        </Section>
      )}

      {d.duplicates.length > 0 && (
        <Section title="Possibly counted twice" sub="A payment added from the statement next to your own entry of the same amount">
          {d.duplicates.map((x) => (
            <div key={x.imported.id} className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
              <div className="flex justify-between gap-2 text-[12px]">
                <div className="min-w-0">
                  <p className="truncate"><b>From statement:</b> {x.imported.payee} · {x.imported.date}</p>
                  <p className="truncate"><b>Your entry:</b> {x.entry.title || x.entry.category} · {x.entry.date}
                    {x.entry.group_id !== groupId && <span className="text-gray-500"> · {x.entry.group}</span>}</p>
                </div>
                <p className="font-bold num shrink-0">{INR(x.imported.amount)}</p>
              </div>
              <div className="flex gap-2 mt-2">
                <button disabled={busy} onClick={() => dropCopy(x)}
                  className="text-[11px] font-bold px-2.5 py-1 rounded-md border border-amber-600 text-amber-800 bg-white disabled:opacity-50">
                  Same spending - delete the imported one
                </button>
                {x.entry.group_id !== groupId && (
                  <button onClick={() => nav(`/groups/${x.entry.group_id}`)} className="text-[11px] font-bold text-gray-500">Open group ›</button>
                )}
              </div>
            </div>
          ))}
        </Section>
      )}

      {(okMerged.length + okLinked.length) > 0 && (
        <div className="card px-4 py-3">
          <button onClick={() => setShowOk((v) => !v)} className="w-full flex justify-between text-sm font-black text-gray-900">
            <span>Matched correctly ({okMerged.length + okLinked.length})</span>
            <span className="text-gray-400">{showOk ? '−' : '+'}</span>
          </button>
          {showOk && (
            <div className="mt-2 space-y-2">
              {okMerged.map((r) => <Pair key={r.id} r={r} busy={busy} onUnpair={unpair} />)}
              {okLinked.map((r) => <Pair key={r.id} r={r} busy={busy} onUnpair={unpair} shared />)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
