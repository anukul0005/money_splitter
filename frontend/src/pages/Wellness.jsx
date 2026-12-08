import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Chart, BarElement, BarController, CategoryScale, LinearScale, Tooltip, LineElement, LineController, PointElement,
} from 'chart.js'
import { Bar } from 'react-chartjs-2'
import {
  getWellness, addWater, undoWater, setWellnessProfile, logDrink, unlogDrink, addDry, removeDry, setWaterDay, setWaterReminders,
} from '../api'
import { pushSupported, getExistingSubscription, enablePush } from '../push'
import DatePicker from '../components/DatePicker'
import LoadingSpinner from '../components/LoadingSpinner'
import WaterCompare from '../components/WaterCompare'

Chart.register(BarElement, BarController, CategoryScale, LinearScale, Tooltip, LineElement, LineController, PointElement)

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const day = (iso) => `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}`
const L = (ml) => (ml >= 1000 ? `${(ml / 1000).toFixed(ml % 1000 ? (ml % 100 ? 2 : 1) : 0)} L` : `${ml} ml`)
const time = (ts) => (ts ? new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '')
const FONT = { size: 10, family: "Num, 'IBM Plex Sans'" }

// How a day's water reads - the same bands for everyone, light to dark blue
const BANDS = [
  { min: 2500, label: 'Good', note: '2.5 L and up', color: '#0369a1', text: 'text-sky-800' },
  { min: 2000, label: 'Okay', note: '2 - 2.5 L', color: '#0ea5e9', text: 'text-sky-600' },
  { min: 1500, label: 'Less', note: '1.5 - 2 L', color: '#7dd3fc', text: 'text-amber-700' },
  { min: 0, label: 'Too little', note: 'under 1.5 L', color: '#bae6fd', text: 'text-red-600' },
]
const band = (ml) => BANDS.find((b) => ml >= b.min)
const t12 = (t) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const range = (a, b) => (a === b ? day(a) : `${day(a)} - ${day(b)}`)

/** A drop that fills up to the day's share of the goal. */
function Drop({ pct }) {
  const p = Math.max(0, Math.min(1, pct))
  const y = 8 + (1 - p) * 88
  return (
    <svg viewBox="0 0 80 100" className="w-24 h-28 shrink-0" aria-hidden="true">
      <defs>
        <clipPath id="drop-clip">
          <path d="M40 4 C40 4 8 44 8 64 a32 32 0 0 0 64 0 C72 44 40 4 40 4 Z" />
        </clipPath>
      </defs>
      <path d="M40 4 C40 4 8 44 8 64 a32 32 0 0 0 64 0 C72 44 40 4 40 4 Z" fill="#e0f2fe" />
      <rect x="0" y={y} width="80" height="100" fill="#0284c7" clipPath="url(#drop-clip)" style={{ transition: 'y .4s' }} />
      <path d="M40 4 C40 4 8 44 8 64 a32 32 0 0 0 64 0 C72 44 40 4 40 4 Z" fill="none" stroke="#0369a1" strokeWidth="2" />
    </svg>
  )
}

function Tile({ label, value, sub }) {
  return (
    <div className="border border-gray-200 rounded-md px-3 py-2 bg-white min-w-0">
      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{label}</p>
      <p className="text-lg font-black text-gray-900 leading-tight num">{value}</p>
      {sub && <p className="text-[10px] text-gray-500">{sub}</p>}
    </div>
  )
}

/**
 * Opened from a water reminder (/wellness?add=water): how much has been
 * drunk, in one tap - an amount since last time, or today's total so far
 * (which adds the difference). On iPhone this is what the reminder offers,
 * as its notifications can't carry buttons.
 */
function QuickWater({ d, busy, run, onClose }) {
  const [since, setSince] = useState('')
  const [sofar, setSofar] = useState('')
  const [done, setDone] = useState('')
  const now = d.today_ml ?? 0
  const glass = d.glass_ml || 250
  const add = async (ml) => {
    if (!ml || ml < 10) return
    if (await run(() => addWater(ml, d.today))) { setDone(`Added ${L(ml)}`); setSince('') }
  }
  // "2" or "1.5" means litres, "750" millilitres
  const toMl = (v) => { const n = Number(v); return !n ? 0 : Math.round(n < 20 ? n * 1000 : n) }
  const setTotal = async () => {
    const ml = toMl(sofar)
    if (!ml || ml === now) return
    const diff = ml - now
    const ok = diff > 0 && diff <= 3000 ? await run(() => addWater(diff, d.today)) : await run(() => setWaterDay(d.today, ml))
    if (ok) { setDone(`Today is now ${L(ml)}`); setSofar('') }
  }
  return (
    <div className="card border-sky-200 bg-sky-50/60">
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-black text-gray-900">How much water have you had?</p>
          <p className="text-xs text-gray-500 mt-0.5">{L(now)} logged today · goal {L(d.goal_ml)}</p>
        </div>
        <button onClick={onClose} aria-label="Close" className="text-gray-400 text-lg leading-none px-1">×</button>
      </div>
      {done && <p className="mt-2 text-xs font-bold text-green-700">{done} ✓</p>}
      <p className="mt-3 text-[10px] font-bold text-gray-400 uppercase tracking-wider">Since last time</p>
      <div className="grid grid-cols-4 gap-1.5 mt-1">
        {[...new Set([glass, 500, 750, 1000])].slice(0, 4).map((ml) => (
          <button key={ml} disabled={busy} onClick={() => add(ml)}
            className="py-2 text-xs font-bold rounded-md bg-sky-600 text-white active:scale-[0.98] disabled:opacity-50">+ {L(ml)}</button>
        ))}
      </div>
      <div className="flex gap-2 mt-2">
        <input value={since} onChange={(e) => setSince(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric"
          placeholder="Other amount, ml" className="input text-xs py-2 flex-1" onKeyDown={(e) => e.key === 'Enter' && add(Number(since))} />
        <button disabled={busy || !since} onClick={() => add(Number(since))}
          className="px-4 text-xs font-bold rounded-md border border-sky-600 text-sky-700 bg-white disabled:opacity-40">Add</button>
      </div>
      <p className="mt-3 text-[10px] font-bold text-gray-400 uppercase tracking-wider">Or your total today so far</p>
      <div className="flex gap-2 mt-1">
        <input value={sofar} onChange={(e) => setSofar(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal"
          placeholder="e.g. 1.5 (L) or 1500 (ml)" className="input text-xs py-2 flex-1" onKeyDown={(e) => e.key === 'Enter' && setTotal()} />
        <button disabled={busy || !sofar} onClick={setTotal}
          className="px-4 text-xs font-bold rounded-md border border-sky-600 text-sky-700 bg-white disabled:opacity-40">Set</button>
      </div>
    </div>
  )
}

export default function Wellness() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const quick = params.get('add') === 'water'
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [custom, setCustom] = useState('')
  const [span, setSpan] = useState(14)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ weight: '', goal: '', glass: '' })
  const [otherDay, setOtherDay] = useState('')
  const [dryFrom, setDryFrom] = useState('')
  const [dryTo, setDryTo] = useState('')
  const [total, setTotal] = useState('')         // a past day's total, in L
  const [devicePush, setDevicePush] = useState(null)

  useEffect(() => {
    getWellness().then((r) => setD(r.data))
      .catch((e) => setErr(e.response?.data?.detail || "Couldn't load your water and alcohol."))
    if (pushSupported()) getExistingSubscription().then((s) => setDevicePush(!!s)).catch(() => setDevicePush(false))
    else setDevicePush(false)
  }, [])

  const run = async (fn) => {
    setBusy(true); setErr('')
    try { const r = await fn(); setD(r.data); return true }
    catch (e) { setErr(e.response?.data?.detail || 'Could not save that - try again.'); return false }
    finally { setBusy(false) }
  }

  if (!d) {
    return err
      ? <div className="p-5"><button onClick={() => nav('/')} className="text-xs font-bold text-gray-400 mb-2">← Home</button><p className="text-sm text-red-600">{err}</p></div>
      : <LoadingSpinner />
  }

  // the day being filled in - today, or a past day picked
  const s = d.sel
  const isToday = s.day === d.today
  const pick = (iso) => { setTotal(''); run(() => getWellness(iso || d.today)) }
  const pct = d.goal_ml ? s.ml / d.goal_ml : 0
  const left = Math.max(0, d.goal_ml - s.ml)
  const a = d.alcohol
  const shown = d.days.slice(-span)

  const waterData = {
    labels: shown.map((x) => day(x.day)),
    datasets: [
      {
        type: 'line', label: 'Goal', data: shown.map(() => d.goal_ml),
        borderColor: '#94a3b8', borderWidth: 1.5, borderDash: [4, 4], pointRadius: 0, pointHitRadius: 0, order: 0,
      },
      {
        type: 'bar', label: 'Water', data: shown.map((x) => x.ml),
        backgroundColor: shown.map((x) => band(x.ml).color),
        borderColor: shown.map((x) => (x.day === s.day ? '#0f172a' : 'transparent')), borderWidth: 1.5,
        borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', maxBarThickness: 18, order: 1,
      },
    ],
  }
  const waterOpts = {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    // tap a day to fill it in
    onClick: (_, els) => { if (els.length) pick(shown[els[0].index].day) },
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        filter: (c) => c.dataset.type === 'bar',
        callbacks: {
          title: (items) => day(shown[items[0].dataIndex].day),
          label: (c) => {
            const ml = shown[c.dataIndex].ml
            return ` ${L(ml)} · ${band(ml).label}${ml >= d.goal_ml ? ' · goal met' : ` · ${L(d.goal_ml - ml)} short of goal`}`
          },
        },
      },
    },
    scales: {
      x: { ticks: { font: FONT, maxRotation: 0, autoSkip: true, maxTicksLimit: 7 }, grid: { display: false } },
      y: { beginAtZero: true, suggestedMax: d.goal_ml * 1.15,
           ticks: { maxTicksLimit: 5, font: FONT, callback: (v) => (v >= 1000 ? `${v / 1000}L` : v) }, grid: { color: '#f1f5f9' } },
    },
  }

  const weekData = {
    labels: a.weeks.map((w) => day(w.week)),
    datasets: [{
      data: a.weeks.map((w) => w.days), backgroundColor: '#f97316',
      borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', maxBarThickness: 18,
    }],
  }
  const weekOpts = {
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        callbacks: {
          title: (items) => `Week of ${day(a.weeks[items[0].dataIndex].week)}`,
          label: (c) => ` ${c.raw} day${c.raw === 1 ? '' : 's'} with a drink`,
        },
      },
    },
    scales: {
      x: { ticks: { font: FONT, maxRotation: 0, autoSkip: true, maxTicksLimit: 6 }, grid: { display: false } },
      y: { beginAtZero: true, suggestedMax: 3, ticks: { stepSize: 1, font: FONT }, grid: { color: '#f1f5f9' } },
    },
  }

  const openEdit = () => {
    setForm({ weight: d.weight_kg ?? '', goal: d.own_goal_ml ? d.own_goal_ml / 1000 : '', glass: d.glass_ml })
    setEditing(true)
  }
  const saveEdit = async () => {
    const ok = await run(() => setWellnessProfile({
      weight_kg: form.weight === '' ? null : Number(form.weight),
      goal_ml: form.goal === '' ? null : Math.round(Number(form.goal) * 1000),
      glass_ml: form.glass === '' ? null : Number(form.glass),
    }))
    if (ok) setEditing(false)
  }
  const addCustom = async () => {
    const ml = Math.round(Number(custom))
    if (!ml) return
    if (await run(() => addWater(ml, s.day))) setCustom('')
  }
  const saveTotal = async () => {
    const ml = Math.round(Number(total) * 1000)
    if (Number.isNaN(ml)) return
    if (await run(() => setWaterDay(s.day, ml))) setTotal('')
  }
  const remind = async (on, times = d.reminder_times) => {
    if (on && !devicePush) {
      try { await enablePush(); setDevicePush(true) }
      catch (e) { setErr(`${e.message || 'Notifications are blocked.'} Reminders need notifications on this device.`); return }
    }
    run(() => setWaterReminders(on, times))
  }
  const flipTime = (t) => {
    const next = d.reminder_times.includes(t) ? d.reminder_times.filter((x) => x !== t) : [...d.reminder_times, t]
    if (!next.length) return setErr('Keep at least one time - or turn reminders off.')
    remind(d.reminders, next)
  }

  return (
    <div className="pb-24 md:pb-8">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav('/')} className="text-xs font-bold text-gray-400 mb-2">← Home</button>
        <h1 className="text-xl font-black tracking-tight">Water & alcohol</h1>
        <p className="text-xs text-gray-400 mt-1">{day(d.today)} · goal {L(d.goal_ml)} a day</p>
      </div>

      <div className="px-4 md:px-5 pt-4 space-y-4">
        {err && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{err}</p>}
        {quick && <QuickWater d={d} busy={busy} run={run} onClose={() => setParams({}, { replace: true })} />}

        {/* ── today ── */}
        <div className="card">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-[11px] font-bold text-gray-500 shrink-0">Filling in</span>
            <div className="flex-1 min-w-0"><DatePicker value={s.day} onChange={pick} /></div>
            {!isToday && <button onClick={() => pick(d.today)} className="text-xs font-bold text-brand-600 shrink-0">Back to today</button>}
          </div>
          <div className="flex items-center gap-4">
            <Drop pct={pct} />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{isToday ? 'Today' : day(s.day)}</p>
              <p className="text-3xl font-black text-gray-900 leading-none num">{L(s.ml)}</p>
              <p className="text-xs text-gray-500 mt-1">of {L(d.goal_ml)} · {Math.round(pct * 100)}% · <b className={band(s.ml).text}>{band(s.ml).label}</b></p>
              <p className={`text-xs font-bold mt-1 ${left ? 'text-sky-700' : 'text-green-700'}`}>
                {left ? `${L(left)} ${isToday ? 'to go' : 'short'} - about ${Math.ceil(left / (d.glass_ml || 250))} glass${Math.ceil(left / (d.glass_ml || 250)) === 1 ? '' : 'es'}` : `Goal met ${isToday ? 'for today' : 'that day'} ✓`}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 mt-4">
            <button disabled={busy} onClick={() => run(() => addWater(d.glass_ml || 250, s.day))}
              className="py-2.5 text-sm font-bold rounded-md bg-sky-600 text-white active:scale-[0.98] disabled:opacity-50">
              + 1 glass ({L(d.glass_ml || 250)})
            </button>
            <button disabled={busy} onClick={() => run(() => addWater(500, s.day))}
              className="py-2.5 text-sm font-bold rounded-md border border-sky-600 text-sky-700 bg-white active:scale-[0.98] disabled:opacity-50">
              + 500 ml bottle
            </button>
          </div>
          <div className="flex gap-2 mt-2">
            <input value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d]/g, ''))} inputMode="numeric"
              placeholder="Other amount, ml" className="input text-xs py-2 flex-1"
              onKeyDown={(e) => e.key === 'Enter' && addCustom()} />
            <button disabled={busy || !custom} onClick={addCustom}
              className="px-4 text-xs font-bold rounded-md border border-gray-300 bg-white text-gray-700 disabled:opacity-40">Add</button>
            <button disabled={busy || !s.entries.length} onClick={() => run(() => undoWater(s.day))}
              className="px-3 text-xs font-bold rounded-md text-gray-500 disabled:opacity-40">Undo last</button>
          </div>
          {s.entries.length > 0 && (
            <p className="text-[10px] text-gray-400 mt-2 break-words">
              {isToday ? s.entries.map((e) => `${time(e.at)} ${L(e.ml)}`).join(' · ')
                : `${s.entries.length} entr${s.entries.length === 1 ? 'y' : 'ies'}: ${s.entries.map((e) => L(e.ml)).join(' + ')}`}
            </p>
          )}
          {!isToday && (
            <div className="flex gap-2 mt-3 pt-3 border-t border-gray-100 items-center">
              <span className="text-[11px] font-bold text-gray-600 shrink-0">Or the day's total</span>
              <input value={total} onChange={(e) => setTotal(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal"
                placeholder="e.g. 2.5" className="input text-xs py-2 flex-1 min-w-0" onKeyDown={(e) => e.key === 'Enter' && saveTotal()} />
              <span className="text-xs text-gray-500">L</span>
              <button disabled={busy || total === ''} onClick={saveTotal}
                className="px-3 py-2 text-xs font-bold rounded-md bg-sky-600 text-white disabled:opacity-40">Set</button>
            </div>
          )}
          {!isToday && <p className="text-[10px] text-gray-400 mt-1">Setting a total replaces what's logged for {day(s.day)}. Tap a bar in the chart to pick a day too.</p>}
        </div>

        {/* ── reminders ── */}
        <div className="card">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-gray-800">Reminders to drink & log</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {d.reminders ? `On - ${d.reminder_times.length} a day` : 'A notification at each time below, with how much you have left.'}
              </p>
            </div>
            <button type="button" role="switch" aria-checked={d.reminders} aria-label="Water reminders" disabled={busy || devicePush === null}
              onClick={() => remind(!d.reminders)}
              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50 ${d.reminders ? 'bg-sky-600' : 'bg-gray-300'}`}>
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${d.reminders ? 'translate-x-5' : ''}`} />
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 mt-3">
            {d.all_times.map((t) => {
              const on = d.reminder_times.includes(t)
              return (
                <button key={t} disabled={busy} onClick={() => flipTime(t)}
                  className={`px-2.5 py-1 text-[11px] font-bold border rounded-md num ${on ? 'border-sky-600 bg-sky-50 text-sky-800' : 'border-gray-300 bg-white text-gray-400 line-through'}`}>
                  {t12(t)}
                </button>
              )
            })}
          </div>
          <p className="text-[10px] text-gray-400 mt-2">
            9:30 AM, then 3, 5 and 3 hours apart - none after 10:30 PM. Tap a time to skip it.
            {devicePush === false && pushSupported() && ' Turning this on asks to allow notifications on this device.'}
            {!pushSupported() && " This browser can't show notifications - on iPhone, add Settle to the Home Screen first."}
          </p>
        </div>

        {/* ── goal ── */}
        <div className="card">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-gray-800">Daily goal: {L(d.goal_ml)}</h2>
              <p className="text-xs text-gray-500 mt-0.5">From {d.goal_basis}.</p>
            </div>
            {!editing && <button onClick={openEdit} className="text-xs font-bold text-brand-600 shrink-0">Change</button>}
          </div>
          {editing && (
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <label className="text-[11px] font-bold text-gray-600">Weight, kg
                  <input value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} inputMode="decimal"
                    className="input text-xs py-1.5 mt-1" placeholder="e.g. 70" />
                </label>
                <label className="text-[11px] font-bold text-gray-600">Own goal, L
                  <input value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} inputMode="decimal"
                    className="input text-xs py-1.5 mt-1" placeholder="optional" />
                </label>
                <label className="text-[11px] font-bold text-gray-600">Glass, ml
                  <input value={form.glass} onChange={(e) => setForm({ ...form, glass: e.target.value })} inputMode="numeric"
                    className="input text-xs py-1.5 mt-1" placeholder="250" />
                </label>
              </div>
              <p className="text-[10px] text-gray-400">
                With a weight, the goal is 35 ml for each kg (kept between 1.5 and 4 L). An own goal overrides it.
                Drink more on hot days, when you exercise, or if a doctor says so.
              </p>
              <div className="flex gap-3">
                <button disabled={busy} onClick={saveEdit} className="btn-primary !w-auto text-xs px-4 py-2 disabled:opacity-50">Save</button>
                <button onClick={() => setEditing(false)} className="text-xs font-bold text-gray-500">Cancel</button>
              </div>
            </div>
          )}
        </div>

        {/* ── water over time ── */}
        <div className="card">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h3 className="text-xs font-bold text-gray-500">Water each day</h3>
            <div className="flex gap-1">
              {[7, 14, 30].map((n) => (
                <button key={n} onClick={() => setSpan(n)}
                  className={`px-2 py-0.5 text-[11px] font-bold border rounded ${span === n ? 'border-sky-600 bg-sky-600 text-white' : 'border-gray-300 text-gray-600 bg-white'}`}>
                  {n} days
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 mb-3">
            <Tile label="7-day average" value={L(d.avg7_ml)} sub="before today" />
            <Tile label="Streak" value={`${d.streak} day${d.streak === 1 ? '' : 's'}`} sub="goal met in a row" />
            <Tile label="Good days" value={`${d.days.filter((x) => x.ml >= 2500).length} / 30`} sub="2.5 L or more" />
          </div>
          <div className="h-48"><Bar data={waterData} options={waterOpts} /></div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[10px] text-gray-500">
            {BANDS.map((b) => (
              <span key={b.label} className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: b.color }} /><b className="text-gray-700">{b.label}</b> {b.note}
              </span>
            ))}
            <span className="flex items-center gap-1"><span className="w-4 border-t border-dashed border-slate-400" />Your goal</span>
          </div>
        </div>

        <WaterCompare refreshKey={d.today_ml} />

        {/* ── alcohol ── */}
        <div className="card">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Days since your last drink</p>
          {a.days_since === null ? (
            <p className="text-sm text-gray-600 mt-1">No drinks on record - no Alcohol expenses you shared, and none logged.</p>
          ) : (
            <>
              <p className="text-5xl font-black text-gray-900 leading-none mt-1 num">{a.days_since}</p>
              <p className="text-xs text-gray-500 mt-1">
                {a.days_since === 0 ? 'You had a drink today' : `Last: ${day(a.last_day)}`} · {a.what}
              </p>
              {a.longest_dry > 0 && (
                <p className="text-xs text-gray-500">Longest stretch without one this year: <b className="text-gray-800">{a.longest_dry} days</b></p>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-2 mt-3">
            {a.logged_today ? (
              <button disabled={busy} onClick={() => run(() => unlogDrink(d.today))}
                className="px-3 py-2 text-xs font-bold rounded-md border border-gray-300 bg-white text-gray-700 disabled:opacity-50">
                Take back today's drink
              </button>
            ) : (
              <button disabled={busy} onClick={() => run(() => logDrink())}
                className="px-3 py-2 text-xs font-bold rounded-md bg-brand-500 text-white disabled:opacity-50">
                I had a drink today
              </button>
            )}
            <div className="flex gap-2 items-center flex-1 min-w-[200px]">
              <DatePicker value={otherDay} onChange={setOtherDay} placeholder="Another day" className="flex-1" />
              <button disabled={busy || !otherDay} onClick={async () => { if (await run(() => logDrink(otherDay))) setOtherDay('') }}
                className="px-3 py-2 text-xs font-bold rounded-md border border-gray-300 bg-white text-gray-700 disabled:opacity-40">Log</button>
            </div>
          </div>
          <p className="text-[10px] text-gray-400 mt-2">
            Counts the days you log and the Alcohol expenses you had a share of in your groups - except in stretches you mark as dry below.
          </p>

          <div className="mt-4 border border-gray-200 rounded-md p-3">
            <h3 className="text-xs font-bold text-gray-700">Dry stretches</h3>
            <p className="text-[10px] text-gray-500 mt-0.5 mb-2">
              No drink between these days - Alcohol expenses in them (a bottle for someone else, a ledger import) don't count.
            </p>
            {a.dry?.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 py-1 text-xs border-b border-amber-100 last:border-0">
                <span className="text-gray-800 font-semibold">{range(r.start, r.end)}</span>
                <button disabled={busy} onClick={() => run(() => removeDry(r.id))} className="text-[11px] font-bold text-gray-400">Remove</button>
              </div>
            ))}
            <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center mt-2">
              <DatePicker value={dryFrom} onChange={setDryFrom} placeholder="From" />
              <DatePicker value={dryTo} onChange={setDryTo} placeholder="To" />
              <button disabled={busy || !dryFrom} onClick={async () => { if (await run(() => addDry(dryFrom, dryTo || dryFrom))) { setDryFrom(''); setDryTo('') } }}
                className="px-3 py-2 text-xs font-bold rounded-md border border-gray-300 bg-white text-gray-700 disabled:opacity-40">Add</button>
            </div>
          </div>

          <h3 className="text-xs font-bold text-gray-500 mt-4 mb-2">Days with a drink, by week</h3>
          <div className="h-36"><Bar data={weekData} options={weekOpts} /></div>

          {a.recent.length > 0 && (
            <div className="mt-3">
              <h3 className="text-xs font-bold text-gray-500 mb-1">Recent</h3>
              {a.recent.map((r) => (
                <div key={r.day} className="flex items-center justify-between gap-2 py-1.5 border-b border-amber-100 last:border-0 text-xs">
                  <span className="min-w-0">
                    <b className="text-gray-800">{day(r.day)}</b> <span className="text-gray-500 break-words">· {r.what}</span>
                  </span>
                  {r.logged ? (
                    <button disabled={busy} onClick={() => run(() => unlogDrink(r.day))} className="text-[11px] font-bold text-gray-400 shrink-0">Remove</button>
                  ) : (
                    <button disabled={busy} onClick={() => run(() => addDry(r.day))} title="I didn't drink that day - a bottle for someone else, say"
                      className="text-[11px] font-bold text-gray-400 shrink-0">Not me</button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── how long you usually go without one, this year ── */}
        {a.year && (
          <div className="card">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Days without a drink, on average</p>
            {a.year.avg_stretch === null ? (
              <p className="text-sm text-gray-600 mt-1">A drink every day since 1 Jan - no stretch without one yet.</p>
            ) : (
              <>
                <p className="text-5xl font-black text-gray-900 leading-none mt-1 num">
                  {a.year.avg_stretch}<span className="text-base font-bold text-gray-400 ml-1">days</span>
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  How long you usually go between drinks since 1 Jan {a.year.since.slice(0, 4)}
                  {' '}- {a.year.stretches} stretch{a.year.stretches === 1 ? '' : 'es'} without one
                </p>
                <div className="grid grid-cols-3 gap-2 mt-3 text-center">
                  <div className="rounded-md bg-gray-50 border border-gray-100 py-2">
                    <p className="text-lg font-black text-gray-900 num">{a.year.dry_days}</p>
                    <p className="text-[10px] text-gray-500">of {a.year.days} days dry</p>
                  </div>
                  <div className="rounded-md bg-gray-50 border border-gray-100 py-2">
                    <p className="text-lg font-black text-gray-900 num">{a.year.dry_pct}%</p>
                    <p className="text-[10px] text-gray-500">of the year</p>
                  </div>
                  <div className="rounded-md bg-gray-50 border border-gray-100 py-2">
                    <p className="text-lg font-black text-gray-900 num">{a.year.dry_per_week}</p>
                    <p className="text-[10px] text-gray-500">dry days a week</p>
                  </div>
                </div>
                <p className="text-[10px] text-gray-400 mt-2">
                  {a.year.drink_days} day{a.year.drink_days === 1 ? '' : 's'} with a drink this year · the same days as above, dry stretches respected
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
