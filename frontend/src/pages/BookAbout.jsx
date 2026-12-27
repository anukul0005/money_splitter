import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { bookAbout, bookCover, bookTrailer } from '../api'
import { Cover, Trailer, ago, mins, pctText } from './Books'

// A book's own page (/books/:id/about): its cover and trailer, the story in
// short, how far you've read, and how much of it has audio made in the
// background - and whether that's the whole book yet.
const err = (e, fallback) => e?.response?.data?.detail || fallback

function Bar({ pct, done }) {
  return (
    <span className="block h-2 bg-amber-100 rounded-full overflow-hidden">
      <span className={`block h-full ${done ? 'bg-emerald-500' : 'bg-brand-400'}`} style={{ width: `${pct > 0 ? Math.max(1, pct) : 0}%` }} />
    </span>
  )
}

function Audio({ a, nav }) {
  const state = a.complete ? '✓ Ready for the whole book - plays on any device'
    : a.status === 'paused' ? 'Paused'
    : a.status === 'stopped' ? 'Stopped - what’s made still plays'
    : a.status === 'done' ? 'Done with the part handed over'
    : a.laptop_up ? 'Making now on your laptop' : 'Waiting - carries on when your laptop is on'
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-bold text-gray-900 truncate">💻 {a.voice_name}</span>
        <span className={`text-sm font-black tabular-nums ${a.complete ? 'text-emerald-600' : 'text-gray-900'}`}>{a.book_pct}%</span>
      </div>
      <Bar pct={a.book_pct} done={a.complete} />
      <p className={`text-[11px] font-semibold ${a.complete ? 'text-emerald-600' : 'text-gray-500'}`}>{state}</p>
      <p className="text-[10px] text-gray-400">
        {a.made_sentences.toLocaleString('en-IN')} of {a.sentences.toLocaleString('en-IN')} sentences handed to the laptop are made ({a.queue_pct}%)
        {a.queued_pct < 97 && ` - it was given the book from where you pressed play (${a.queued_pct}% of it)`}.
        {' '}<button onClick={() => nav('/books/laptop')} className="font-bold text-brand-600">Laptop studio</button>
      </p>
    </div>
  )
}

export default function BookAbout() {
  const { id } = useParams()
  const nav = useNavigate()
  const [b, setB] = useState(null)
  const [error, setError] = useState('')
  const [trailer, setTrailer] = useState(false)
  useEffect(() => {
    let live = true
    const load = () => bookAbout(id).then((r) => live && setB(r.data)).catch((e) => live && setError(err(e, 'Could not open this book.')))
    load()
    const t = setInterval(load, 30000)                  // the laptop keeps going - keep the numbers fresh
    return () => { live = false; clearInterval(t) }
  }, [id])

  if (error) return <div className="px-5 pt-10"><button onClick={() => nav('/books')} className="text-xs font-bold text-gray-400 mb-2">← Books</button><p className="text-sm text-red-600">{error}</p></div>
  if (!b) return <p className="text-xs text-gray-400 text-center py-16">Opening…</p>
  const read = pctText(b.progress)
  const hasTrailer = b.trailer || b.own_trailer
  return (
    <div className="px-5 pt-10 md:pt-6 pb-28 max-w-2xl space-y-4">
      <button onClick={() => nav('/books')} className="text-xs font-bold text-gray-400">← Books</button>

      <div className="flex gap-4 items-start">
        <Cover big id={b.has_cover ? `b${b.id}.0` : null} load={() => bookCover(b.id)} letter={[...(b.title || '?')][0].toUpperCase()} />
        <div className="min-w-0 flex-1 space-y-1">
          <h1 className="text-xl font-black text-gray-900 leading-tight break-words">{b.title}</h1>
          {b.author && <p className="text-sm text-gray-600">{b.author}</p>}
          <p className="text-[11px] text-gray-400">
            {b.kind === 'story' ? 'Short story' : 'Book'} · {b.words.toLocaleString('en-IN')} words · ~{mins(b.words, 230)} to read · ~{mins(b.words, 160)} to listen
          </p>
          <div className="flex flex-col gap-2 pt-2">
            <button onClick={() => nav(`/books/${b.id}`)} className="btn-primary py-2 text-sm">{read ? 'Continue reading ›' : 'Start reading ›'}</button>
            {hasTrailer && <button onClick={() => setTrailer(true)} className="btn-ghost py-2 text-sm font-bold text-brand-600 border border-brand-200">▶ Watch the trailer</button>}
          </div>
        </div>
      </div>

      <div className="card space-y-1.5">
        <div className="flex items-baseline justify-between">
          <p className="text-xs font-bold uppercase tracking-widest text-gray-400">Your reading</p>
          <span className="text-sm font-black tabular-nums text-gray-900">{read ? `${read}%` : 'Not started'}</span>
        </div>
        <Bar pct={(b.progress || 0) * 100} done={(b.progress || 0) >= 0.995} />
        {b.read_at && <p className="text-[11px] text-gray-400">Last read {ago(b.read_at)}</p>}
      </div>

      <div className="card space-y-2">
        <p className="text-xs font-bold uppercase tracking-widest text-gray-400">The story</p>
        {b.synopsis
          ? <p className="text-sm text-gray-700 leading-relaxed">{b.synopsis}</p>
          : <p className="text-sm text-gray-400">No synopsis for this book yet.</p>}
      </div>

      <div className="card space-y-3">
        <p className="text-xs font-bold uppercase tracking-widest text-gray-400">Audio made in the background</p>
        {b.audio?.length
          ? b.audio.map((a) => <Audio key={a.job} a={a} nav={nav} />)
          : <p className="text-sm text-gray-400">None yet. Pick a laptop voice in the reader and press play - your laptop then makes the rest in the background.</p>}
      </div>

      {trailer && <Trailer slug={b.trailer} load={b.trailer ? null : () => bookTrailer(b.id)} title={b.title}
        onClose={() => setTrailer(false)} onRead={() => nav(`/books/${b.id}`)} />}
    </div>
  )
}
