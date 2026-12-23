import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { listOutings, createOuting, getOuting, deleteOuting } from '../api'
import { useVoice, canRecord as micWorks } from '../components/useVoice'
import { Typewriter } from '../components/ExpenseChat'
import { ask } from '../components/ConfirmDialog'

/**
 * /outings - plan going out with AI (backend outing_planner.py): eating out,
 * drinks, or a place to visit - and what it will cost. Say where, how many
 * and the budget; the plan runs on the server and its steps show here live.
 * A finished plan: 1-3 options, each with its cost per person and for the
 * group (added up in code), every line marked Source or Estimate - your own
 * past spend there, the menu, the web.
 */
const POLL_MS = 2500
const INR = (n) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`
const CAT = { food: 'Food', drinks: 'Drinks', entry: 'Entry & tickets', activity: 'Activities', transport: 'Getting there', other: 'Other' }
const EXAMPLE = 'Dinner for 4 at SOCIAL Cyber Hub on Saturday, from Sector 56, under ₹1,500 each'
const IDEAS = [
  ['Plan ', 'dinner for 4 at SOCIAL Cyber Hub on Saturday, under ₹1,500 each'],
  ['Plan ', 'a cheap lunch near Nehru Place for 6'],
  ['Plan ', 'bowling and dinner in Gurgaon for 5 friends'],
  ['Plan ', 'drinks in Hauz Khas Village for 3 - somewhere new'],
  ['Or tap the mic and ', 'say where, how many and the budget'],
]
const errText = (e, fallback) => (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : fallback)
const shortDay = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '')

export default function Outings() {
  const nav = useNavigate()
  const [plans, setPlans] = useState(null)
  const [webSearch, setWebSearch] = useState(true)
  const [open, setOpen] = useState(null)
  const [full, setFull] = useState({})
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [focused, setFocused] = useState(false)
  const [micErr, setMicErr] = useState('')
  const voice = useVoice({
    onText: (said) => { setMicErr(''); setPrompt((p) => (p.trim() ? `${p.trim()} ${said}` : said)) },
    onError: setMicErr,
  })

  const loadList = useCallback(async () => {
    try {
      const { data } = await listOutings()
      setPlans(data.plans); setWebSearch(data.web_search)
      return data.plans
    } catch { setErr("Couldn't load the plans.") }
  }, [])
  const loadFull = useCallback(async (id) => {
    try {
      const { data } = await getOuting(id)
      setFull((f) => ({ ...f, [id]: data }))
      return data
    } catch { setErr("Couldn't open that plan.") }
  }, [])

  useEffect(() => {
    loadList().then((ps) => {
      const live = ps?.find((p) => p.status === 'running')
      if (live) { setOpen(live.id); loadFull(live.id) }
    })
  }, [loadList, loadFull])

  const runningId = (plans || []).find((p) => p.status === 'running')?.id
  useEffect(() => {
    if (!runningId) return
    const t = setInterval(async () => {
      const data = await loadFull(runningId)
      if (data && data.status !== 'running') loadList()
    }, POLL_MS)
    return () => clearInterval(t)
  }, [runningId, loadFull, loadList])

  const toggle = (id) => {
    if (open === id) { setOpen(null); return }
    setOpen(id)
    if (!full[id] || full[id].status === 'running') loadFull(id)
  }
  const run = async (text, parentId) => {
    setBusy(true); setErr('')
    try {
      const { data } = await createOuting(text, parentId)
      setPrompt('')
      setFull((f) => ({ ...f, [data.id]: data }))
      setOpen(data.id)
      await loadList()
    } catch (e) { setErr(errText(e, "Couldn't start the plan.")) } finally { setBusy(false) }
  }
  const remove = async (id) => {
    if (!(await ask('Delete this plan?'))) return
    try { await deleteOuting(id); setOpen(null); await loadList() } catch (e) { setErr(errText(e, "Couldn't delete it.")) }
  }
  const running = Boolean(runningId)

  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream border-b border-amber-100/60">
        <button onClick={() => nav('/')} className="text-xs font-bold text-gray-400 mb-2">← Home</button>
        <h1 className="text-xl font-black tracking-tight">Plan an outing</h1>
        <p className="text-xs text-gray-400 mt-1">Eating out, drinks or a place to go - what it will cost, from what you've spent before, menus and the web</p>
      </div>

      <div className="px-4 md:px-5 mt-4 max-w-2xl space-y-3">
        <div className="bg-white border border-amber-200 p-3">
          <div className="relative">
            <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3}
              onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              placeholder={focused ? EXAMPLE : ''} aria-label="What outing to plan" className="input text-xs" />
            {!prompt && !focused && (
              <div className="absolute inset-0 px-4 py-3 pointer-events-none overflow-hidden">
                {voice.recording ? (
                  <p className="text-xs font-bold text-brand-600">● Listening… {voice.seconds}s - tap ■ when you're done</p>
                ) : voice.hearing ? (
                  <p className="text-xs text-gray-400">Writing down what you said…</p>
                ) : (
                  <Typewriter running ideas={IDEAS} className="text-xs leading-relaxed" />
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-3 mt-2">
            <button onClick={() => run(prompt.trim())} disabled={busy || running || prompt.trim().length < 6}
              className="btn-primary text-xs py-1.5 px-4 disabled:opacity-50">{busy ? 'Starting…' : 'Plan it'}</button>
            {micWorks() && (
              <button type="button" onClick={voice.recording ? voice.stop : voice.start} disabled={voice.hearing}
                aria-label={voice.recording ? 'Stop' : 'Say it'}
                className={`w-9 h-9 flex-shrink-0 rounded-md flex items-center justify-center active:scale-95 transition-all disabled:opacity-50 ${voice.recording ? 'bg-red-500' : 'bg-white border border-amber-300 hover:bg-amber-100'}`}>
                {voice.recording ? <span className="w-3 h-3 rounded-sm bg-white" /> : (
                  <svg className="w-4 h-4 text-gray-700" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" viewBox="0 0 24 24">
                    <path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />
                  </svg>
                )}
              </button>
            )}
            {!prompt && !voice.recording && <button onClick={() => setPrompt(EXAMPLE)} className="text-[11px] font-bold text-gray-500">Use the example</button>}
            {running && <span className="text-[11px] text-gray-500">A plan is being made…</span>}
          </div>
          {micErr && <p className="text-[11px] text-red-600 mt-2">{micErr}</p>}
          {!webSearch && <p className="text-[10px] text-gray-400 mt-2">Live web search is off: prices come from your own spends and the menus here; the rest are estimates.</p>}
          {err && <p className="text-[11px] text-red-600 mt-2">{err}</p>}
        </div>

        {plans && !plans.length && <p className="text-xs text-gray-400 text-center py-6">No plans yet - say where you're going above.</p>}
        {plans?.length > 0 && <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wide pt-1">Your plans · {plans.length}</p>}
        {(plans || []).map((p) => (
          <div key={p.id} className="space-y-3">
            <PlanCard p={p} isOpen={open === p.id} onToggle={() => toggle(p.id)}
              onDelete={p.status !== 'running' ? () => remove(p.id) : null} />
            {open === p.id && (full[p.id]
              ? <PlanView p={full[p.id]} onRevise={(t) => run(t, p.id)} onRetry={() => run(p.prompt, p.parent_id)}
                  onDelete={() => remove(p.id)} busy={busy || running} />
              : <p className="text-[11px] text-gray-400 px-1">Opening…</p>)}
          </div>
        ))}
      </div>
    </div>
  )
}

function PlanCard({ p, isOpen, onToggle, onDelete }) {
  const facts = [p.people && `${p.people} ${p.people === 1 ? 'person' : 'people'}`, p.area, p.when].filter(Boolean).join(' · ')
  return (
    <div className={`relative bg-white border ${isOpen ? 'border-gray-900' : 'border-amber-200'}`}>
      {onDelete && (
        <button onClick={onDelete} aria-label="Delete this plan" title="Delete this plan" className="absolute left-2 bottom-2 p-1 text-gray-300 hover:text-red-600">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
          </svg>
        </button>
      )}
      <button onClick={onToggle} aria-expanded={isOpen} className={`w-full text-left p-3 flex gap-3 items-start ${onDelete ? 'pb-8' : ''}`}>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-black text-gray-900 leading-snug">
            {p.title || (p.status === 'running' ? 'Planning…' : p.status === 'failed' ? "Didn't finish" : 'Outing plan')}
            {p.parent_id && <span className="ml-1.5 align-middle text-[9px] font-bold border border-gray-300 text-gray-500 px-1">REVISED</span>}
          </p>
          {facts && <p className="text-[11px] text-gray-600 mt-0.5">{facts}</p>}
          <p className="text-[10px] text-gray-400 italic truncate">“{p.prompt}” · {shortDay(p.created_at)}</p>
        </div>
        <div className="text-right shrink-0">
          {p.status === 'done' && p.group_total != null ? (
            <>
              <p className="text-[9px] font-bold text-gray-400 uppercase tracking-wide">{p.options > 1 ? `${p.options} options, from` : 'In all'}</p>
              <p className="text-lg font-black text-gray-900 tabular-nums leading-tight">{INR(p.group_total)}</p>
              {p.people > 1 && <p className="text-[10px] text-gray-500 tabular-nums">{INR(p.per_person)} each</p>}
              {p.budget_per_person ? (
                <p className={`text-[10px] font-bold ${p.per_person > p.budget_per_person ? 'text-red-600' : 'text-green-700'}`}>
                  {p.per_person > p.budget_per_person ? `${INR(p.per_person - p.budget_per_person)} over each` : 'within budget'}
                </p>
              ) : null}
            </>
          ) : p.status === 'running' ? (
            <p className="text-[11px] font-bold text-brand-600 animate-pulse">making…</p>
          ) : <p className="text-[11px] font-bold text-red-600">failed</p>}
          <p className="text-[10px] text-gray-400 mt-1">{isOpen ? '▾ Hide' : '▸ Details'}</p>
        </div>
      </button>
    </div>
  )
}

function PlanView({ p, onRevise, onRetry, onDelete, busy }) {
  const [change, setChange] = useState('')
  const asked = <p className="text-[11px] text-gray-500 italic border-l-2 border-gray-200 pl-2">“{p.prompt}”</p>

  if (p.status === 'running' || p.status === 'failed') {
    return (
      <div className="bg-white border border-amber-200 p-3 space-y-2">
        {asked}
        <ul className="space-y-1">
          {(p.steps || []).map((s, i) => {
            const last = i === p.steps.length - 1 && p.status === 'running'
            return (
              <li key={i} className="text-[11px] flex gap-2 text-gray-700">
                <span className={last ? 'animate-pulse text-brand-600' : 'text-green-600'}>{last ? '●' : '✓'}</span>{s.text}
              </li>
            )
          })}
          {p.status === 'running' && !p.steps?.length && <li className="text-[11px] text-gray-500 animate-pulse">Starting…</li>}
        </ul>
        {p.status === 'failed' && (
          <div className="flex items-center gap-3">
            <p className="text-[11px] text-red-600 flex-1">{p.error || "It didn't finish."}</p>
            <button onClick={onRetry} disabled={busy} className="text-[11px] font-bold text-brand-600 disabled:opacity-50">Try again</button>
            <button onClick={onDelete} className="text-[11px] font-bold text-gray-400">Delete</button>
          </div>
        )}
      </div>
    )
  }

  const { plan, budget: b } = p
  const src = Object.fromEntries((p.sources || []).map((s) => [s.id, s]))
  const n = b.people || 1
  return (
    <div className="space-y-3">
      <div className="bg-white border border-amber-200 p-3">
        {plan.summary && <p className="text-xs text-gray-700">{plan.summary}</p>}
        {p.legs?.length > 0 && (
          <p className="text-[10px] text-gray-500 mt-1">By road: {p.legs.map((l) => `${l.from} → ${l.to} ${l.km} km (~${Math.round(l.hours * 60)} min)`).join(' · ')}</p>
        )}
        <div className="mt-2">{asked}</div>
      </div>

      {plan.options.map((o, k) => {
        const m = b.options[k] || {}
        const over = b.budget_per_person && m.per_person > b.budget_per_person
        return (
          <div key={k} className="bg-white border border-amber-200">
            <div className="px-3 py-2 border-b border-amber-100 bg-amber-50/50 flex items-start justify-between gap-3">
              <div className="min-w-0">
                {plan.options.length > 1 && <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Option {k + 1}</p>}
                <p className="text-sm font-black text-gray-900">{o.place}</p>
                {o.area && <p className="text-[10px] text-gray-500">{o.area}</p>}
                {o.why && <p className="text-[11px] text-gray-600 mt-0.5">{o.why}</p>}
              </div>
              <div className="text-right shrink-0">
                <p className="text-lg font-black text-gray-900 tabular-nums leading-tight">{INR(m.group_total)}</p>
                {n > 1 && <p className="text-[10px] text-gray-500 tabular-nums">{INR(m.per_person)} each</p>}
                {b.budget_per_person ? (
                  <p className={`text-[10px] font-bold ${over ? 'text-red-600' : 'text-green-700'}`}>
                    {over ? `${INR(m.per_person - b.budget_per_person)} over each` : `${INR(b.budget_per_person - m.per_person)} under each`}
                  </p>
                ) : null}
              </div>
            </div>
            <div className="divide-y divide-amber-100/70">
              {o.items.map((it, i) => {
                const s = it.source === 'found' ? src[it.source_id] : null
                const group = it.per === 'group' ? it.cost : it.cost * n
                return (
                  <div key={i} className="px-3 py-2 flex gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-gray-900">{it.what}</p>
                      <p className="text-[10px] text-gray-400">{CAT[it.category] || it.category}</p>
                      {it.source === 'estimate' && it.basis && <p className="text-[10px] text-gray-400 mt-0.5">Estimate: {it.basis}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-black text-gray-900 tabular-nums">{INR(group)}</p>
                      {n > 1 && <p className="text-[9px] text-gray-400">{INR(it.per_person)} each</p>}
                      {s ? (s.url
                        ? <a href={s.url} target="_blank" rel="noreferrer" title={s.title} className="inline-block mt-0.5 text-[9px] font-bold border border-green-300 text-green-700 px-1">Source ↗</a>
                        : <span title={s.title} className="inline-block mt-0.5 text-[9px] font-bold border border-green-300 text-green-700 px-1">{s.kind === 'menu' ? 'Menu' : 'Your spends'}</span>)
                        : <span className="inline-block mt-0.5 text-[9px] font-bold border border-gray-200 text-gray-400 px-1">Estimate</span>}
                    </div>
                  </div>
                )
              })}
            </div>
            <p className="px-3 py-1.5 text-[10px] text-gray-400 border-t border-amber-100">
              {m.found_share}% of this from a source · added up by the app, not the AI
            </p>
          </div>
        )
      })}

      {(plan.tips?.length > 0 || plan.assumptions?.length > 0) && (
        <div className="bg-white border border-amber-200 p-3 space-y-2">
          {plan.tips?.length > 0 && (
            <div>
              <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Tips</p>
              <ul className="mt-1 space-y-0.5">{plan.tips.map((t, i) => <li key={i} className="text-[11px] text-gray-700">· {t}</li>)}</ul>
            </div>
          )}
          {plan.assumptions?.length > 0 && (
            <div>
              <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Assumed</p>
              <ul className="mt-1 space-y-0.5">{plan.assumptions.map((t, i) => <li key={i} className="text-[11px] text-gray-600">· {t}</li>)}</ul>
            </div>
          )}
        </div>
      )}

      {p.sources?.length > 0 && (
        <div className="bg-white border border-amber-200 p-3">
          <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">What it was worked out from</p>
          <ul className="mt-1 space-y-0.5">
            {p.sources.map((s) => (
              <li key={s.id} className="text-[11px] truncate">
                {s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">{s.title}</a>
                  : <span className="text-gray-700">{s.title}</span>}
              </li>
            ))}
          </ul>
          <p className="text-[10px] text-gray-400 mt-1">Menu prices are from the menus saved here; restaurants add GST and often a service charge. Web prices are what each page showed when it was checked.</p>
        </div>
      )}

      <div className="bg-white border border-amber-200 p-3">
        <p className="text-[10px] font-bold text-gray-500 uppercase tracking-wide">Change something</p>
        <div className="flex gap-2 mt-1">
          <input value={change} onChange={(e) => setChange(e.target.value)} placeholder="e.g. make it 6 people, somewhere cheaper, add drinks"
            className="input text-xs flex-1" />
          <button onClick={() => { onRevise(change.trim()); setChange('') }} disabled={busy || change.trim().length < 4}
            className="btn-primary text-xs py-1.5 px-3 disabled:opacity-50">Revise</button>
        </div>
        <button onClick={onDelete} className="text-[10px] font-bold text-gray-400 mt-2">Delete this plan</button>
      </div>
    </div>
  )
}
