import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  addClassic, bookCover, bookTrailer, classicCover, classicTrailerUrl, clearBookCover, clearBookTrailer, setBookTrailer, deleteBook, editBook, importBook, laptopOverview, listBooks,
  listClassics, pasteBook, setBookCover,
} from '../api'
import { ask } from '../components/ConfirmDialog'

const TABS = [
  { value: 'all', label: 'All' },
  { value: 'book', label: 'Books' },
  { value: 'story', label: 'Short stories' },
]
// The server's reason, else what went wrong on the way (so it can be fixed)
const err = (e, fallback) => {
  const d = e?.response?.data?.detail
  if (d) return typeof d === 'string' ? d : fallback
  const st = e?.response?.status
  if (st === 413) return `${fallback} It's too big to upload.`
  if (st) return `${fallback} (the server said ${st})`
  if (e?.code === 'ECONNABORTED') return `${fallback} It took too long - try again on a better connection.`
  return `${fallback} (${e?.message || 'no connection'})`
}

// Reading ~230 words a minute; a narrator at normal speed ~160.
const mins = (words, wpm) => {
  const m = Math.max(1, Math.round(words / wpm))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim()
}
const ago = (iso) => {
  if (!iso) return ''
  const d = (Date.now() - new Date(iso)) / 86400000
  return d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 30 ? `${Math.floor(d)} days ago`
    : new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

// A book's cover: its image when it has one (fetched with the sign-in, kept
// for the visit), else its first letter on a plain colour.
const covers = new Map()
function Cover({ id, load, letter, dark }) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    if (!id) { setUrl(null); return }
    let live = true
    if (!covers.has(id)) covers.set(id, load().then((r) => URL.createObjectURL(r.data)).catch(() => null))
    covers.get(id).then((u) => { if (live) setUrl(u) })
    return () => { live = false }
  }, [id])
  if (url) return <img src={url} alt="" className="w-14 h-20 shrink-0 rounded-sm object-cover shadow-sm bg-gray-100" />
  return (
    <span className={`w-14 h-20 shrink-0 rounded-sm flex items-center justify-center text-xl font-black shadow-sm ${dark ? 'bg-gradient-to-br from-gray-700 to-gray-900 text-amber-200 font-serif' : 'bg-gradient-to-br from-brand-300 to-brand-500 text-white'}`}>
      {letter}
    </span>
  )
}

// The owner's laptop as a narrator: up or off, and what it's making (pages/LaptopStudio.jsx).
function LaptopCard() {
  const nav = useNavigate()
  const [o, setO] = useState(null)
  useEffect(() => {
    let alive = true, t
    const loop = () => laptopOverview().then((r) => { if (alive) setO(r.data) }).catch(() => {})
      .finally(() => { if (alive) t = setTimeout(loop, 20000) })
    loop()
    return () => { alive = false; clearTimeout(t) }
  }, [])
  const making = o?.jobs?.filter((j) => j.status === 'making') || []
  return (
    <button onClick={() => nav('/books/laptop')}
      className="w-full bg-white border border-amber-200 hover:border-brand-300 rounded-md px-3 py-2.5 text-left flex items-center justify-between gap-2">
      <span className="min-w-0">
        <span className="block text-sm font-bold text-gray-900">💻 Laptop studio</span>
        <span className="block text-[10px] text-gray-500 truncate">
          {!o ? 'Your laptop reads books with its own voices' : !o.linked ? 'Link your laptop to read books with its voices (VoiceStudio)'
            : making.length ? `Making ${making.map((j) => `${j.title} ${j.total ? Math.floor((j.done / j.total) * 100) : 0}%`).join(' · ')}`
              : `${o.voices.length} voice${o.voices.length === 1 ? '' : 's'} · ${o.jobs.filter((j) => j.status === 'done').length} book${o.jobs.filter((j) => j.status === 'done').length === 1 ? '' : 's'} ready`}
        </span>
      </span>
      {o?.linked && (
        <span className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-bold ${o.up ? 'text-emerald-700' : 'text-gray-400'}`}>
          <span className={`w-2 h-2 rounded-full ${o.up ? 'bg-emerald-500' : 'bg-gray-300'}`} />{o.up ? 'Up' : 'Off'}
        </span>
      )}
    </button>
  )
}

function Kind({ value, onChange }) {
  return (
    <div className="flex gap-1">
      {[['book', 'Book'], ['story', 'Short story']].map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)}
          className={`px-3 py-1.5 rounded-md text-xs font-bold border ${value === v ? 'bg-brand-400 text-white border-brand-400' : 'bg-white text-gray-600 border-amber-200'}`}>
          {l}
        </button>
      ))}
    </div>
  )
}

function Paste({ onDone, onCancel }) {
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [kind, setKind] = useState('story')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    if (!title.trim() || !text.trim()) { setError('Give it a title and paste the text.'); return }
    setBusy(true); setError('')
    try { onDone((await pasteBook({ title, author, kind, text })).data) }
    catch (e) { setError(err(e, 'Could not keep that.')) }
    finally { setBusy(false) }
  }
  return (
    <div className="card space-y-2">
      <p className="text-sm font-bold text-gray-900">Paste a story</p>
      <input className="input" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" />
      <input className="input" placeholder="Author (optional)" value={author} onChange={(e) => setAuthor(e.target.value)} autoComplete="off" />
      <Kind value={kind} onChange={setKind} />
      <textarea className="input min-h-[10rem] font-serif" placeholder="Paste the text here - a blank line between paragraphs"
        value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button onClick={save} disabled={busy} className="btn-primary py-2 text-sm">{busy ? 'Keeping…' : 'Keep it'}</button>
        <button onClick={onCancel} className="btn-ghost px-4 text-sm font-semibold">Cancel</button>
      </div>
    </div>
  )
}

// A classic's teaser: it takes the whole app, and the phone's full screen
// where the browser allows it; at the end, read the book or watch again.
// A classic's trailer streams from its open address; your own book's is
// fetched with your sign-in (`load`) and played from memory.
function Trailer({ slug, load, title, onClose, onRead }) {
  const box = useRef(null)
  const vid = useRef(null)
  const [ended, setEnded] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [src, setSrc] = useState(slug ? classicTrailerUrl(slug) : null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (slug || !load) return
    let url = null, live = true
    load().then((r) => { url = URL.createObjectURL(r.data); if (live) setSrc(url) }).catch(() => live && setFailed(true))
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (src && !slug) vid.current?.play().catch(() => setBlocked(true)) }, [src, slug])
  const close = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    onClose()
  }
  useEffect(() => {
    box.current?.requestFullscreen?.().catch(() => {})
    vid.current?.play().catch(() => setBlocked(true))
    const k = (e) => { if (e.key === 'Escape' && !document.fullscreenElement) onClose() }
    window.addEventListener('keydown', k)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev }
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps
  const again = () => { setEnded(false); vid.current.currentTime = 0; vid.current.play().catch(() => setBlocked(true)) }
  return (
    <div ref={box} className="fixed inset-0 z-[60] bg-black flex items-center justify-center" style={{ height: '100dvh' }}>
      {!src && !failed && <p className="absolute text-white/70 text-sm">Loading the trailer…</p>}
      {failed && <p className="absolute text-white/80 text-sm px-8 text-center">Couldn't load the trailer - check your connection.</p>}
      <video ref={vid} src={src || undefined} playsInline controls={!ended} preload="auto"
        onPlay={() => setBlocked(false)} onEnded={() => setEnded(true)}
        className="w-full h-full object-contain bg-black" aria-label={`${title} - trailer`} />
      <button onClick={close} aria-label="Close"
        className="absolute right-3 w-10 h-10 rounded-full bg-black/60 text-white text-lg font-bold border border-white/30"
        style={{ top: 'max(0.75rem, env(safe-area-inset-top))' }}>✕</button>
      {blocked && !ended && (
        <button onClick={again} className="absolute inset-0 m-auto w-20 h-20 rounded-full bg-white/90 text-3xl text-gray-900" aria-label="Play">▶</button>
      )}
      {ended && (
        <div className="absolute inset-x-0 bottom-0 p-6 pb-10 flex flex-col items-center gap-3 bg-gradient-to-t from-black via-black/80 to-transparent">
          {onRead && <button onClick={() => { close(); onRead() }} className="btn-primary px-8 py-3 text-base">Read {title} ›</button>}
          <button onClick={again} className="text-sm font-bold text-white/80">↻ Watch again</button>
        </div>
      )}
    </div>
  )
}

function Row({ b, nav, onChange, onGone }) {
  const [edit, setEdit] = useState(false)
  const [title, setTitle] = useState(b.title)
  const [author, setAuthor] = useState(b.author || '')
  const [kind, setKind] = useState(b.kind)
  const [error, setError] = useState('')
  const [coverV, setCoverV] = useState(0)
  const [trailer, setTrailer] = useState(false)
  const [trailerBusy, setTrailerBusy] = useState('')
  const coverRef = useRef(null)
  const trailerRef = useRef(null)
  const pickTrailer = async (file) => {
    if (!file) return
    setError('')
    if (file.size > 30 * 1024 * 1024) { setError('That video is over 30 MB.'); return }
    setTrailerBusy('Uploading the trailer…')
    try { onChange((await setBookTrailer(b.id, file)).data) }
    catch (e) { setError(err(e, 'Could not use that video.')) }
    finally { setTrailerBusy('') }
  }
  const dropTrailer = async () => {
    if (!(await ask(`Remove the trailer from “${b.title}”?`, { ok: 'Remove', danger: true }))) return
    try { onChange((await clearBookTrailer(b.id)).data) } catch (e) { setError(err(e, 'Could not remove the trailer.')) }
  }
  const pickCover = async (file) => {
    if (!file) return
    setError('')
    try { onChange((await setBookCover(b.id, file)).data); setCoverV((v) => v + 1) }
    catch (e) { setError(err(e, 'Could not use that image.')) }
  }
  const dropCover = async () => {
    try { onChange((await clearBookCover(b.id)).data); setCoverV((v) => v + 1) } catch (e) { setError(err(e, 'Could not remove the cover.')) }
  }
  const save = async () => {
    try { onChange((await editBook(b.id, { title, author, kind })).data); setEdit(false) }
    catch (e) { setError(err(e, 'Could not save.')) }
  }
  const remove = async () => {
    if (!(await ask(`Delete “${b.title}”? Its text and where you were are gone for good.`))) return
    try { await deleteBook(b.id); onGone(b.id) } catch (e) { setError(err(e, 'Could not delete.')) }
  }
  const pct = Math.round((b.progress || 0) * 100)
  return (
    <div className="card">
      <button onClick={() => nav(`/books/${b.id}`)} className="w-full text-left flex items-start gap-3">
        <Cover id={b.has_cover ? `b${b.id}.${coverV}` : null} load={() => bookCover(b.id)} letter={[...(b.title || '?')][0].toUpperCase()} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-bold text-gray-900 break-words">{b.title}</span>
          <span className="block text-[11px] text-gray-500 mt-0.5">
            {b.author ? `${b.author} · ` : ''}{b.kind === 'story' ? 'Short story' : 'Book'} · {b.words.toLocaleString('en-IN')} words
          </span>
          <span className="block text-[10px] text-gray-400 mt-0.5">
            ~{mins(b.words, 230)} to read · ~{mins(b.words, 160)} to listen{b.read_at ? ` · read ${ago(b.read_at)}` : ''}
          </span>
          <span className="flex items-center gap-2 mt-1.5">
            <span className="flex-1 h-1.5 bg-amber-100 rounded-full overflow-hidden">
              <span className="block h-full bg-brand-400" style={{ width: `${pct}%` }} />
            </span>
            <span className="text-[10px] font-bold text-gray-500 tabular-nums w-14 text-right">{pct ? `${pct}%` : 'Not started'}</span>
          </span>
        </span>
      </button>
      {!edit && (
        <div className="flex gap-4 mt-2 pl-[4.25rem] text-[11px] font-bold">
          {(b.trailer || b.own_trailer) && <button onClick={() => setTrailer(true)} className="text-brand-600">▶ Trailer</button>}
          <button onClick={() => setEdit(true)} className="text-gray-500">Edit</button>
          <button onClick={remove} className="text-red-500">Delete</button>
        </div>
      )}
      {trailer && <Trailer slug={b.trailer} load={b.trailer ? null : () => bookTrailer(b.id)} title={b.title} onClose={() => setTrailer(false)} onRead={() => nav(`/books/${b.id}`)} />}
      {edit && (
        <div className="mt-3 pt-3 border-t border-amber-100 space-y-2">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" autoComplete="off" />
          <input className="input" value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Author" autoComplete="off" />
          <Kind value={kind} onChange={setKind} />
          <input ref={coverRef} type="file" className="hidden" accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg"
            onChange={(e) => { pickCover(e.target.files?.[0]); e.target.value = '' }} />
          <div className="flex items-center gap-3 text-xs font-bold">
            <button type="button" onClick={() => coverRef.current?.click()} className="text-brand-600">🖼 {b.has_cover ? 'Change cover' : 'Add a cover'}</button>
            {b.has_cover && b.source !== 'classic' && <button type="button" onClick={dropCover} className="text-gray-400">Remove cover</button>}
            <span className="font-normal text-gray-400">PNG, JPEG, WebP or SVG, up to 2 MB</span>
          </div>
          {b.source !== 'classic' && (
            <>
              <input ref={trailerRef} type="file" className="hidden" accept="video/mp4,.mp4"
                onChange={(e) => { pickTrailer(e.target.files?.[0]); e.target.value = '' }} />
              <div className="flex items-center gap-3 text-xs font-bold">
                <button type="button" disabled={!!trailerBusy} onClick={() => trailerRef.current?.click()} className="text-brand-600">
                  🎬 {trailerBusy || (b.own_trailer ? 'Change trailer' : 'Add a trailer')}
                </button>
                {b.uploaded_trailer && !trailerBusy && <button type="button" onClick={dropTrailer} className="text-gray-400">Remove trailer</button>}
                <span className="font-normal text-gray-400">MP4 video, up to 30 MB</span>
              </div>
            </>
          )}
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button onClick={save} className="btn-primary py-2 text-sm">Save</button>
            <button onClick={() => setEdit(false)} className="btn-ghost px-4 text-sm font-semibold">Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function Books() {
  const nav = useNavigate()
  const [rows, setRows] = useState(null)
  const [tab, setTab] = useState('all')
  const [paste, setPaste] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [classics, setClassics] = useState([])
  const [trailerOf, setTrailerOf] = useState(null)
  const fileRef = useRef(null)

  useEffect(() => {
    listBooks().then((r) => setRows(r.data)).catch((e) => setError(err(e, 'Could not load your books.')))
    listClassics().then((r) => setClassics(r.data)).catch(() => {})
  }, [])

  const onFile = async (file) => {
    if (!file) return
    setBusy(`Reading “${file.name}”…`); setError('')
    // Read it on the phone first: an iPhone can hand over a file it can't
    // actually open (still in iCloud, or an .epub that's really a folder),
    // which otherwise fails as a bare "Network Error".
    let data
    try {
      const buf = await file.arrayBuffer()
      if (!buf.byteLength) throw new Error('empty')
      data = new File([buf], file.name, { type: file.type || 'application/octet-stream' })
    } catch {
      setBusy(''); if (fileRef.current) fileRef.current.value = ''
      setError(`Your phone couldn't open “${file.name}”. If it's in iCloud, open it once in the Files app so it downloads, then try again. An .epub from Apple Books or a Mac is really a folder - share it as a file (or zip it) first.`)
      return
    }
    if (data.size > 80 * 1024 * 1024) { setBusy(''); if (fileRef.current) fileRef.current.value = ''; setError('That file is over 80 MB - the most Settle takes for a book.'); return }
    if (data.size > 15 * 1024 * 1024) setBusy(`Uploading “${file.name}” (${Math.round(data.size / 1048576)} MB) - this can take a minute or two…`)
    try {
      const b = (await importBook(data)).data
      setRows((r) => [b, ...(r || [])])
    } catch (e) { setError(err(e, 'Could not import that file.')) }
    finally { setBusy(''); if (fileRef.current) fileRef.current.value = '' }
  }

  const shown = (rows || []).filter((b) => tab === 'all' || b.kind === tab)
  const ids = new Set((rows || []).map((b) => b.id))
  const notYet = classics.filter((c) => !(c.book_id && ids.has(c.book_id)) && (tab === 'all' || c.kind === tab))
  const openClassic = async (c) => {
    setBusy(`Opening “${c.title}”…`); setError('')
    try { nav(`/books/${(await addClassic(c.slug)).data.id}`) }
    catch (e) { setError(err(e, 'Could not open that story.')); setBusy('') }
  }

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-black tracking-tight">Books</h1>
          <button onClick={() => nav('/books/usage')}
            className="text-[11px] font-bold text-gray-600 bg-white border border-amber-200 rounded-md px-2 py-1">▮▮▯ Narrator usage</button>
        </div>
        <p className="text-xs text-gray-400 mt-1">Novels and short stories - read them, or have them read to you with each word lit up as it's spoken. Only you see these.</p>
        <div className="flex gap-1 mt-3">
          {TABS.map((t) => (
            <button key={t.value} onClick={() => setTab(t.value)}
              className={`px-3 py-1.5 rounded-md text-xs font-bold ${tab === t.value ? 'bg-field-950 text-white' : 'bg-white border border-amber-200 text-gray-600'}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="px-5 mt-4 space-y-3 max-w-2xl">
        <input ref={fileRef} type="file" className="hidden" accept=".txt,.epub,.pdf,text/plain,application/epub+zip,application/pdf"
          onChange={(e) => onFile(e.target.files?.[0])} />
        {!paste && (
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => fileRef.current?.click()} disabled={!!busy}
              className="bg-white border border-amber-200 hover:border-brand-300 rounded-md px-3 py-3 text-left">
              <span className="block text-sm font-bold text-gray-900">＋ Import a file</span>
              <span className="block text-[10px] text-gray-500">.epub, .pdf or .txt</span>
            </button>
            <button onClick={() => setPaste(true)} disabled={!!busy}
              className="bg-white border border-amber-200 hover:border-brand-300 rounded-md px-3 py-3 text-left">
              <span className="block text-sm font-bold text-gray-900">✎ Paste text</span>
              <span className="block text-[10px] text-gray-500">A story you copied</span>
            </button>
          </div>
        )}
        <LaptopCard />
        {paste && <Paste onCancel={() => setPaste(false)} onDone={(b) => { setRows((r) => [b, ...(r || [])]); setPaste(false) }} />}
        {busy && <p className="text-xs text-brand-600 font-semibold">{busy}</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!rows && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}
        {rows?.length === 0 && (
          <p className="text-sm text-gray-400 text-center py-10">
            Nothing here yet. Import an .epub, .pdf or .txt, or paste a story. Locked (DRM) e-books and scanned PDFs can't be read.
          </p>
        )}
        {rows?.length > 0 && shown.length === 0 && (
          <p className="text-sm text-gray-400 text-center py-6">No {tab === 'story' ? 'short stories' : 'books'} yet.</p>
        )}
        {notYet.length > 0 && (
          <div>
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Classics to start with</p>
            <div className="space-y-2">
              {notYet.map((c) => (
                <div key={c.slug} role="button" tabIndex={0} onClick={() => !busy && openClassic(c)}
                  onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !busy) { e.preventDefault(); openClassic(c) } }}
                  className="w-full text-left bg-white border border-amber-200 hover:border-brand-300 rounded-md px-3 py-3 flex items-start gap-3 cursor-pointer">
                  <Cover id={c.cover ? `c${c.slug}` : null} load={() => classicCover(c.slug)} letter={[...c.title.replace(/^The /, '')][0]} dark />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-bold text-gray-900">{c.title}</span>
                    <span className="block text-[11px] text-gray-500">{c.author}{c.year ? ` · ${c.year}` : ''} · {c.kind === 'story' ? 'Short story' : 'Book'}</span>
                    <span className="block text-[11px] text-gray-500 mt-1 leading-snug">{c.blurb}</span>
                    {c.trailer && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); setTrailerOf(c) }}
                        className="mt-1.5 text-[11px] font-bold text-brand-600 border border-brand-200 rounded-full px-2.5 py-0.5">▶ Watch the trailer · 42 s</button>
                    )}
                  </span>
                  <span className="text-xs font-bold text-brand-600 shrink-0 self-center">Read ›</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {trailerOf && <Trailer slug={trailerOf.slug} title={trailerOf.title} onClose={() => setTrailerOf(null)} onRead={() => openClassic(trailerOf)} />}
        {shown.map((b) => (
          <Row key={b.id} b={b} nav={nav}
            onChange={(n) => setRows((r) => r.map((x) => (x.id === n.id ? n : x)))}
            onGone={(id) => setRows((r) => r.filter((x) => x.id !== id))} />
        ))}
      </div>
    </div>
  )
}
