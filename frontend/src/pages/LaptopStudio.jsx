import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  askLaptop, deleteAllLaptopJobs, getAudiobooks, listBooks, pickAudiobook, unpickAudiobook, deleteLaptopJob, downloadLaptopJob, laptopOverview, laptopRequest, laptopRequestAudio,
  linkLaptop, pauseLaptopJob, resumeLaptopJob, setLaptopVoiceShown, stopLaptopJob, unlinkLaptop,
} from '../api'
import { bar, eta, paceLine, pct as pctOf } from '../utils/pace'
import { ask } from '../components/ConfirmDialog'
import Dropdown from '../components/Dropdown'

// The owner's laptop as a narrator (backend/routers/laptop.py): whether it's
// up, its voices (hear one, design a new one), and the books it's reading.

const err = (e, fallback) => e?.response?.data?.detail || fallback
const ago = (iso) => {
  if (!iso) return 'never'
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000)
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago`
    : new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}
const LANGS = [{ value: 'Auto', label: 'Any language' }, { value: 'Hindi', label: 'Hindi' }, { value: 'English', label: 'English' }]
const SAMPLE = { Hindi: 'रमजान के पूरे तीस रोजों के बाद आज ईद आयी है।', English: 'It was a bright morning, and the village was waking up.' }

// Ask the laptop for something, wait for its answer (it checks in every ~20 s), and play any audio.
async function asked(body, onState) {
  const r = (await askLaptop(body)).data
  onState('Waiting for your laptop to pick it up…')
  for (let i = 0; i < 600; i++) {
    await new Promise((ok) => setTimeout(ok, 2500))
    const q = (await laptopRequest(r.id)).data
    if (q.status === 'working') onState('Your laptop is making it…')
    if (q.status === 'done' || q.status === 'failed') {
      let url = null
      if (q.result?.audio) url = URL.createObjectURL((await laptopRequestAudio(r.id)).data)
      return { ...q, url }
    }
  }
  throw new Error('Your laptop did not answer')
}

function Status({ o }) {
  if (!o.linked) return null
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-bold px-2 py-1 rounded-md ${o.up ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-gray-100 text-gray-500 border border-gray-200'}`}>
      <span className={`w-2 h-2 rounded-full ${o.up ? 'bg-emerald-500' : 'bg-gray-400'}`} />
      {o.up ? 'Up' : 'Off'} <span className="font-normal">· seen {ago(o.last_seen)}</span>
    </span>
  )
}

function Link({ onDone }) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const make = async () => {
    setBusy(true); setError('')
    try { setToken((await linkLaptop()).data.token) } catch (e) { setError(err(e, 'Could not link the laptop.')) }
    setBusy(false)
  }
  return (
    <div className="bg-white border border-amber-200 rounded-md p-4 space-y-2">
      <p className="text-sm font-bold text-gray-900">Link your laptop</p>
      <p className="text-xs text-gray-500">Your laptop makes the voices with VoiceStudio, then sends the audio here, so it plays on any device - even when the laptop is off.</p>
      {!token ? (
        <button onClick={make} disabled={busy} className="bg-brand-400 hover:bg-brand-500 text-white text-sm font-bold rounded-md px-4 py-2">
          {busy ? 'Linking…' : 'Link this laptop'}
        </button>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-gray-600">Its key - shown only now. Put it in <b>token.txt</b> in the <b>settle-laptop</b> folder on your laptop:</p>
          <div className="flex gap-2">
            <input readOnly autoComplete="off" value={token} onFocus={(e) => e.target.select()}
              className="flex-1 min-w-0 font-mono text-[11px] border border-amber-200 rounded-md px-2 py-1.5 bg-amber-50/40" />
            <button onClick={() => { navigator.clipboard?.writeText(token); setCopied(true) }}
              className="text-xs font-bold border border-amber-200 rounded-md px-3">{copied ? '✓ Copied' : 'Copy'}</button>
          </div>
          <button onClick={onDone} className="text-xs font-bold text-brand-600">Done →</button>
        </div>
      )}
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  )
}

// The ready-made voices' samples (laptop/settle_laptop.py RECIPES), heard at once.
const sampleOf = (v) => (v.id.startsWith('rx:') ? `/books/voice-samples/${v.id.slice(3)}.mp3` : null)

function Voice({ v, up, shown, onShown }) {
  const [state, setState] = useState('')
  const [toggling, setToggling] = useState(false)
  const sample = sampleOf(v)
  const toggle = async () => {
    setToggling(true)
    try { await setLaptopVoiceShown(v.id, !shown); await onShown() } catch { /* shown on next refresh */ }
    setToggling(false)
  }
  const [url, setUrl] = useState(null)
  const [text, setText] = useState('')
  const lang = /hindi/i.test(v.language || '') ? 'Hindi' : 'English'
  const play = async () => {
    setUrl(null); setState('Asking your laptop…')
    try {
      const q = await asked({ kind: 'preview', voice: v.id, text: text.trim() || SAMPLE[lang] }, setState)
      if (q.status === 'failed') setState(q.result?.error || 'It could not make that.')
      else { setState(''); setUrl(q.url) }
    } catch (e) { setState(err(e, e.message || 'Could not ask your laptop.')) }
  }
  return (
    <div className="py-2 border-b border-amber-100 last:border-0">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-bold text-gray-900 truncate">{v.name}</p>
          <p className="text-[10px] text-gray-400">{[v.kind === 'design' ? 'designed' : v.kind === 'clone' ? 'cloned' : v.kind, v.language].filter(Boolean).join(' · ')}</p>
        </div>
        {sample ? (
          <button onClick={toggle} disabled={toggling}
            className={`text-[11px] font-bold shrink-0 rounded-md px-2 py-1 border ${shown ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'text-gray-400 border-gray-200'}`}>
            {shown ? '✓ In the reader' : '+ Show in reader'}
          </button>
        ) : up && <button onClick={play} disabled={!!state} className="text-xs font-bold text-brand-600 shrink-0">▶ Hear it</button>}
      </div>
      {sample && <audio src={sample} controls preload="none" className="w-full h-8 mt-1" />}
      {sample && up && (
        <button onClick={play} disabled={!!state} className="text-[11px] font-bold text-brand-600 mt-1">▶ Hear your own line (made on the laptop)</button>
      )}
      {up && (
        <input autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder={`Line to hear: ${SAMPLE[lang]}`}
          className="mt-1 w-full text-xs border border-amber-100 rounded-md px-2 py-1" />
      )}
      {state && <p className="text-[11px] text-brand-600 mt-1">{state}</p>}
      {url && <audio src={url} controls autoPlay className="w-full h-8 mt-1" />}
    </div>
  )
}

function Design() {
  const [desc, setDesc] = useState('')
  const [name, setName] = useState('')
  const [lang, setLang] = useState('Hindi')
  const [state, setState] = useState('')
  const [out, setOut] = useState(null)
  const go = async () => {
    setOut(null); setState('Asking your laptop…')
    try {
      const q = await asked({ kind: 'design', description: desc, name, language: lang, text: SAMPLE[lang] || SAMPLE.English }, setState)
      setState(''); setOut(q)
    } catch (e) { setState(err(e, e.message || 'Could not ask your laptop.')) }
  }
  return (
    <div className="space-y-2">
      <textarea autoComplete="off" rows={2} value={desc} onChange={(e) => setDesc(e.target.value)}
        placeholder="e.g. a deep male storyteller, middle-aged, low pitch, Indian accent"
        className="w-full text-sm border border-amber-200 rounded-md px-3 py-2" />
      <p className="text-[10px] text-gray-400">It understands clear traits: male / female, young / middle-aged / elderly, low / high pitch, whisper, and accents (Indian, British, American…). Words like "warm" or "calm" aren't picked up.</p>
      <div className="flex gap-2">
        <input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name it, e.g. Dadaji"
          className="flex-1 min-w-0 text-sm border border-amber-200 rounded-md px-3 py-1.5" />
        <Dropdown size="sm" className="w-36" value={lang} options={LANGS} onChange={setLang} />
      </div>
      <button onClick={go} disabled={!desc.trim() || !name.trim() || !!state}
        className="bg-brand-400 hover:bg-brand-500 disabled:opacity-40 text-white text-sm font-bold rounded-md px-4 py-2">Make this voice</button>
      {state && <p className="text-[11px] text-brand-600">{state}</p>}
      {out?.status === 'failed' && <p className="text-xs text-red-600">{out.result?.error || 'It could not make that voice.'}</p>}
      {out?.status === 'done' && (
        <div className="text-xs text-gray-600 space-y-1">
          <p>✓ <b>{out.result?.name}</b> is saved on your laptop{out.result?.traits ? ` - heard as: ${out.result.traits}` : ''}.
            {out.result?.unmatched?.length ? ` Not understood: ${out.result.unmatched.join(', ')}.` : ''}</p>
          {out.url && <audio src={out.url} controls autoPlay className="w-full h-8" />}
          <p className="text-gray-400">It appears in the list above and in the reader's narrator list within a minute.</p>
        </div>
      )}
    </div>
  )
}

function Job({ j, onChange }) {
  const nav = useNavigate()
  const [busy, setBusy] = useState('')
  const pct = pctOf(j.done, j.total)
  const act = async (what, fn) => { setBusy(what); try { await fn() } catch { /* shown on next refresh */ } setBusy(''); onChange() }
  const download = () => act('Downloading…', async () => {
    const blob = (await downloadLaptopJob(j.id)).data
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `${j.title} - ${j.voice_name}.mp3`; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  })
  const remove = async () => {
    if (await ask(`Delete the laptop audio for “${j.title}” (${j.voice_name})? The book itself stays.`, { ok: 'Delete', danger: true }))
      act('Deleting…', () => deleteLaptopJob(j.id))
  }
  return (
    <div className="py-2.5 border-b border-amber-100 last:border-0">
      <div className="flex items-center justify-between gap-2">
        <button onClick={() => nav(`/books/${j.book_id}`)} className="text-left min-w-0">
          <p className="text-sm font-bold text-gray-900 truncate">{j.title}</p>
          <p className="text-[10px] text-gray-400">{j.voice_name} · {j.status === 'making' ? paceLine(j) : `${j.done} of ${j.total} sentences`}{j.failed ? ` · ${j.failed} skipped` : ''}</p>
        </button>
        <span className={`text-[10px] font-bold shrink-0 ${j.status === 'done' ? 'text-emerald-600' : j.status === 'paused' || j.status === 'stopped' ? 'text-gray-400' : 'text-brand-600'}`}>
          {j.status === 'done' ? '✓ Ready' : j.status === 'paused' ? `Paused · ${pct}%` : j.status === 'stopped' ? `Stopped · ${pct}%` : j.now ? `● Making · ${pct}%` : `Waiting · ${pct}%`}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-amber-100 mt-1.5 overflow-hidden">
        <div className={`h-full ${j.status === 'done' ? 'bg-emerald-500' : 'bg-brand-400'}`} style={{ width: `${pct}%`, minWidth: j.done ? 3 : 0 }} />
      </div>
      {j.error && j.status !== 'done' && <p className="text-[10px] text-red-500 mt-1">{j.error}</p>}
      <div className="flex gap-3 mt-1.5 text-[11px] font-bold">
        {j.status === 'making' && <button onClick={() => act('…', () => pauseLaptopJob(j.id))} className="text-gray-500">❚❚ Pause</button>}
        {j.status === 'paused' && <button onClick={() => act('…', () => resumeLaptopJob(j.id))} className="text-brand-600">▶ Resume</button>}
        {(j.status === 'making' || j.status === 'paused') && <button onClick={() => act('…', () => stopLaptopJob(j.id))} className="text-gray-500">■ Stop</button>}
        {j.status === 'stopped' && <button onClick={() => act('…', () => resumeLaptopJob(j.id))} className="text-brand-600">▶ Make the rest</button>}
        {j.done > 0 && <button onClick={download} className="text-brand-600">⬇ Download MP3</button>}
        <button onClick={remove} className="text-gray-400">Delete</button>
        {busy && <span className="text-gray-400 font-normal">{busy}</span>}
      </div>
    </div>
  )
}

// Your own audiobook (a folder of MP3s on the laptop) for one of your
// books: the laptop listens to it, matches it to the text and sends it as
// it is - then the reader plays it with the words lit as they're heard.
const STAGES = { listening: '👂 Listening', matching: '🔗 Matching to the text', sending: '⬆ Sending', done: '✓ Ready', error: '⚠' }
function Audiobooks() {
  const [a, setA] = useState(null)
  const [books, setBooks] = useState([])
  const [folder, setFolder] = useState('')
  const [book, setBook] = useState('')
  const [msg, setMsg] = useState('')
  const load = () => getAudiobooks().then((r) => setA(r.data)).catch(() => {})
  useEffect(() => {
    listBooks().then((r) => setBooks(r.data || [])).catch(() => {})
    load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 5000)
    return () => clearInterval(t)
  }, [])
  // A folder's name suggests its book: "Anna" -> Anna Karenina
  const guess = (f) => {
    const words = (f.name.split(/[\\/]/).pop() || '').toLowerCase().split(/[^a-z\u0900-\u097f]+/).filter((w) => w.length > 2)
    return books.find((b) => words.some((w) => b.title.toLowerCase().includes(w)))
  }
  const pickFolder = (v) => {
    setFolder(v)
    const g = guess(a.folders.find((f) => f.path === v) || { name: '' })
    if (g && !book) setBook(String(g.id))
  }
  const go = async () => {
    setMsg('')
    try { await pickAudiobook(Number(book), folder); setFolder(''); setBook(''); load() }
    catch (e) { setMsg(err(e, "Couldn't pick that.")) }
  }
  const remove = async (w) => {
    if (await ask(`Remove the recording from "${w.title}"? What was sent is deleted from the server; your files on the laptop stay.`, { ok: 'Remove', danger: true })) {
      await unpickAudiobook(w.book_id).catch(() => {}); load()
    }
  }
  if (!a) return null
  const taken = new Set(a.wanted.map((w) => w.folder))
  const folderOptions = a.folders.filter((f) => !taken.has(f.path))
    .map((f) => ({ value: f.path, label: `📁 ${f.name} · ${f.files} files · ${f.mb >= 1000 ? `${(f.mb / 1000).toFixed(1)} GB` : `${Math.round(f.mb)} MB`}` }))
  const bookOptions = books.map((b) => ({ value: String(b.id), label: b.author ? `${b.title} · ${b.author}` : b.title }))
  return (
    <section className="bg-white border border-amber-200 rounded-md p-4 space-y-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Your audiobooks</p>
      <p className="text-[10px] text-gray-400">Have a recording of a book? Pick its folder and the book. The laptop listens to it (about 10× faster than it plays), matches every word to the text, and sends the files as they are - never cut. Then the reader plays it with the words lit as they're heard; tap any word to start there.</p>
      {a.wanted.map((w) => {
        const pr = w.progress
        const stage = w.ready && (!pr || pr.stage === 'done') ? 'done' : pr?.stage
        return (
          <div key={w.book_id} className="border-t border-amber-100 pt-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <p className="font-bold text-gray-800 truncate">🎧 {w.title}</p>
              <button onClick={() => remove(w)} className="text-[11px] font-bold text-red-500 shrink-0">Remove</button>
            </div>
            <p className="text-[10px] text-gray-400 truncate">📁 {w.folder}</p>
            <p className="text-[11px] text-gray-600 mt-0.5">
              {stage === 'done' ? <>✓ Ready - open the book and press play{pr?.note ? ` · ${pr.note}` : ''}</>
                : pr ? <>{STAGES[pr.stage] || pr.stage}{pr.total > 1 ? <>{' '}<span className="font-mono">|{bar(pr.done, pr.total)}|</span> {pctOf(pr.done, pr.total)}% · {pr.done}/{pr.total} tracks</> : ''}{pr.eta_s ? ` · ${eta(pr.eta_s)} left` : ''}{pr.note ? ` · ${pr.note}` : ''}{a.up ? '' : " · laptop off - it carries on when it's on"}</>
                  : a.up ? 'Starting on the laptop…' : "Waiting - it starts when the laptop is on."}
            </p>
          </div>
        )
      })}
      {folderOptions.length ? (
        <div className="space-y-2 border-t border-amber-100 pt-2">
          <Dropdown size="sm" className="w-full" value={folder} options={folderOptions} onChange={pickFolder} placeholder="Pick the recording's folder…" />
          <Dropdown size="sm" className="w-full" value={book} options={bookOptions} onChange={setBook} placeholder="Pick its book…" />
          <button disabled={!folder || !book} onClick={go}
            className="w-full py-2 rounded-md bg-brand-400 text-white text-xs font-bold disabled:opacity-40">Match and send</button>
          {msg && <p className="text-[11px] text-red-600">{msg}</p>}
        </div>
      ) : (
        <p className="text-xs text-gray-500 border-t border-amber-100 pt-2">{a.seen ? 'No other folder of MP3s found in Downloads, Music, Desktop or Documents on the laptop.' : 'The folders appear once the laptop helper is updated and on.'}</p>
      )}
    </section>
  )
}

export default function LaptopStudio() {
  const nav = useNavigate()
  const [o, setO] = useState(null)
  const [error, setError] = useState('')
  const [linking, setLinking] = useState(false)

  const load = () => laptopOverview().then((r) => { setO(r.data); setError('') }).catch((e) => setError(err(e, 'Could not load your laptop.')))
  useEffect(() => {
    let alive = true, t
    const loop = async () => {
      if (document.visibilityState === 'visible') await load()
      if (alive) t = setTimeout(loop, 5000)
    }
    loop()
    return () => { alive = false; clearTimeout(t) }
  }, [])

  const unlink = async () => {
    if (await ask('Unlink this laptop? Audio it already made stays and still plays; it stops making more until you link it again.', { ok: 'Unlink', danger: true })) {
      await unlinkLaptop().catch(() => {}); load()
    }
  }
  const clearAll = async () => {
    if (await ask('Delete every book\'s laptop audio and its place in this list? The books stay; their audio can be made again.', { ok: 'Delete all', danger: true })) {
      await deleteAllLaptopJobs().catch(() => {}); load()
    }
  }
  const studio = o?.studio || {}
  const making = o?.jobs?.filter((j) => j.status === 'making').length || 0
  const ready = (o?.voices || []).filter((v) => v.id.startsWith('rx:'))
  const saved = (o?.voices || []).filter((v) => !v.id.startsWith('rx:'))
  const shown = new Set(o?.shown || [])
  const now = new Set(o?.making_all?.length ? o.making_all : o?.making ? [o.making] : [])

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-black tracking-tight">Laptop studio</h1>
          {o && <Status o={o} />}
        </div>
        <p className="text-xs text-gray-400 mt-1">Your laptop reads your books with its own voices (VoiceStudio) while it's on - overnight is fine - and sends the audio here to play anywhere. To save space, a book's audio is cleared if you haven't opened it in 60 days (the book stays).</p>
      </div>

      <div className="px-5 mt-4 space-y-4 max-w-2xl">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!o && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}

        {o && (!o.linked || linking) && <Link onDone={() => { setLinking(false); load() }} />}

        {o?.linked && !linking && (
          <>
            {!o.up ? (
              <div className="bg-gray-50 border border-gray-200 rounded-md p-4 text-xs text-gray-600 space-y-1">
                <p className="font-bold text-gray-800">Your laptop is off (last seen {ago(o.last_seen)}).</p>
                <p>Audio it has made still plays in the reader. {making ? `${making} book${making > 1 ? 's are' : ' is'} waiting - it carries on when the laptop is on again.` : 'Turn it on to pick voices or make more.'}</p>
                {!o.last_seen && <p className="text-gray-400">If it's on now: check token.txt is in the settle-laptop folder and the helper is running.</p>}
              </div>
            ) : (
              <p className="text-xs text-gray-500">
                {studio.ok
                  ? <>VoiceStudio {studio.version} is ready · {studio.device === 'cpu' ? 'on the processor' : studio.device}{studio.model_ready === false ? ' · its voice model is still downloading' : ''}{o.speed ? ` · makes ${o.speed}× real time` : ''}{now.size ? ` · making ${now.size} book${now.size > 1 ? 's' : ''} now (up to 2 at a time)` : ''}</>
                  : <span className="text-red-600">{studio.msg || "VoiceStudio isn't running on the laptop."}</span>}
              </p>
            )}

            <section className="bg-white border border-amber-200 rounded-md p-4">
              <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Ready-made voices</p>
              <p className="text-[10px] text-gray-400 mt-0.5">Tap a sample to hear it. The ones marked ✓ show in the reader's narrator list - the English voice in English books, the Hindi one in Hindi books. Supertonic is light and fast: about 10 s of speech in 3 s on the laptop.</p>
              {ready.length ? ready.map((v) => <Voice key={v.id} v={v} up={o.up && studio.ok} shown={shown.has(v.id)} onShown={load} />)
                : <p className="text-xs text-gray-400 mt-2">They appear once the laptop's helper is updated and says hello.</p>}
            </section>

            <section className="bg-white border border-amber-200 rounded-md p-4">
              <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Voices saved in VoiceStudio</p>
              {saved.length ? saved.map((v) => <Voice key={v.id} v={v} up={o.up && studio.ok} />)
                : <p className="text-xs text-gray-400 mt-2">None yet{o.up ? ' - design one below.' : '.'}</p>}
            </section>

            {o.up && studio.ok && (
              <section className="bg-white border border-amber-200 rounded-md p-4 space-y-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Design a voice</p>
                <Design />
              </section>
            )}

            <Audiobooks />

            <section className="bg-white border border-amber-200 rounded-md p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">Books on your laptop</p>
                {o.jobs.length > 0 && <button onClick={clearAll} className="text-[11px] font-bold text-red-500">Delete all</button>}
              </div>
              <p className="text-[10px] text-gray-400 mt-0.5">One book is made at a time: starting or resuming one pauses the others. Nothing starts by itself - pick a book here or in the reader.</p>
              {o.jobs.length ? o.jobs.map((j) => <Job key={j.id} j={{ ...j, now: now.has(j.id) }} onChange={load} />) : (
                <p className="text-xs text-gray-500 mt-2">None yet. Open a book → in the narrator list pick a <b>💻 laptop</b> voice → tap <b>Make the rest of the book on your laptop</b>.</p>
              )}
            </section>

            <div className="flex gap-4 text-[11px] font-bold">
              <button onClick={() => setLinking(true)} className="text-gray-500">New key</button>
              <button onClick={unlink} className="text-gray-400">Unlink laptop</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
