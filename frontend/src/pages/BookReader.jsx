import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { audiobookTrack, editBook, getAudiobook, getBook, listVoices, pauseLaptopJob, prepareAudio, prepareProgress, resumeLaptopJob, speakText, stopLaptopJob } from '../api'
import { bar, paceLine, pct } from '../utils/pace'
import Dropdown from '../components/Dropdown'

/*
 * Reads a book (routers/books.py) a page at a time and, with the narrator on,
 * reads it aloud, lighting up each word as it is spoken.
 *
 * Two kinds of voice. The app's (backend/tts.py - cloud voices, and ones made
 * on the owner's laptop): a whole sentence at a time, as audio, the next two
 * fetched while one plays; the light moves through the sentence with the
 * audio. Or the device's (speechSynthesis), as below.
 *
 * The voice is given a sentence at a time: browsers cut off or stall on long
 * utterances, and a short one can be stopped and picked up at any word. The
 * word comes from the voice's "boundary" events; a voice that sends none (some
 * network voices) gets an estimate from its speed instead.
 */

const PAGE_CHARS = 2600
const PREFS_KEY = 'settle.books.prefs'
const RATES = [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2].map((r) => ({ value: r, label: `${r}×` }))
const SIZES = ['text-base', 'text-lg', 'text-xl', 'text-2xl']

// How the narrator tells it: pitch, pace (times the chosen speed) and how
// long it rests at each mark - a comma, a dash or semicolon, a sentence's
// end, a paragraph's end, a chapter heading - in ms at 1×.
const STYLES = {
  natural:     { label: 'Natural',     pitch: 0.96, rate: 1,    rest: { comma: 140, mid: 220, stop: 380, para: 700,  head: 1100 } },
  storyteller: { label: 'Storyteller', pitch: 0.92, rate: 0.93, rest: { comma: 260, mid: 380, stop: 650, para: 1100, head: 1600 } },
  bedtime:     { label: 'Bedtime',     pitch: 0.88, rate: 0.85, rest: { comma: 360, mid: 500, stop: 900, para: 1500, head: 2000 } },
  lively:      { label: 'Lively',      pitch: 1.04, rate: 1.07, rest: { comma: 90,  mid: 150, stop: 260, para: 500,  head: 800 } },
}
const STYLE_OPTIONS = Object.entries(STYLES).map(([value, x]) => ({ value, label: x.label }))
const tts = typeof window !== 'undefined' ? window.speechSynthesis : null

// The device's natural (neural) voices, warm storytelling ones first by name.
// Robotic voices are not used at all (see `shown` below). No choice = the best one.
const WARM = ['ava', 'emma', 'andrew', 'brian', 'jenny', 'aria', 'sonia', 'libby', 'neerja', 'prabhat',
  'zoe', 'evan', 'nathan', 'noelle', 'joelle', 'natasha', 'william', 'guy', 'ryan', 'samantha', 'daniel', 'serena', 'arthur', 'moira', 'karen']
// iPhone names a downloaded Premium/Enhanced voice just "Ava" - the kind is
// only in its voiceURI (com.apple.voice.premium.en-US.Ava), so look at both.
const vid = (v) => `${v.name} ${v.voiceURI || ''}`.toLowerCase()
const isNatural = (v) => /natural|neural|premium|enhanced|wavenet|studio|journey/.test(vid(v))
// Google's own voices (Android's, Chrome's) are kept too, marked with Google's G.
const isGoogle = (v) => /google/.test(vid(v))
const GoogleG = () => (
  <svg className="inline-block w-3.5 h-3.5 align-[-2px] shrink-0" viewBox="0 0 48 48" aria-label="Google">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z" />
    <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.8l7.9-6.2z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.2C6.6 42.6 14.6 48 24 48z" />
  </svg>
)
const withG = (google, text) => (google ? { label: <span className="inline-flex items-center gap-1.5"><GoogleG />{text}</span>, text } : { label: text })
const voiceScore = (v, lang = 'en') => {
  const n = vid(v)
  let s = 0
  if (/natural|neural|wavenet|studio|journey/.test(n)) s += 100
  else if (/premium/.test(n)) s += 90
  else if (/enhanced/.test(n)) s += 70
  else if (/google/.test(n)) s += 50
  const w = WARM.findIndex((x) => new RegExp(`\\b${x}\\b`).test(n))
  if (w >= 0) s += 40 - w
  if ((v.lang || '').toLowerCase().startsWith(lang)) s += lang === 'en' ? 30 : 200   // a Hindi book wants a Hindi voice above all
  return s
}
const voiceLabel = (v) => {
  const name = v.name.replace(/^Microsoft /, '').replace(/ Online \(Natural\)/, '').replace(/ - [^-]+$/, '')
  const kind = /premium|enhanced/i.test(v.name) ? '' : /premium/.test(vid(v)) ? ' Premium' : /enhanced/.test(vid(v)) ? ' Enhanced' : ''
  return `${isNatural(v) ? '✦ ' : ''}${name}${kind} (${v.lang})`
}

const loadPrefs = () => {
  try { return { narrator: true, highlight: true, rate: 1, voice: '', size: 1, style: 'storyteller', ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') } }
  catch { return { narrator: true, highlight: true, rate: 1, voice: '', size: 1, style: 'storyteller' } }
}

const tokens = (text) => {
  const out = []
  // A dash between words ("nervous—very") splits them, so each is lit on its own
  const re = /[^\s—–]+[—–]?|[—–]+/g
  let m
  while ((m = re.exec(text))) out.push({ s: m.index, e: m.index + m[0].length })
  return out
}

// The last word starting at or before `off`.
const wordAt = (ws, off) => {
  let lo = 0, hi = ws.length - 1, ans = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (ws[mid].s <= off) { ans = mid; lo = mid + 1 } else hi = mid - 1
  }
  return ans
}

// Where the piece read from `from` ends, and what mark it ends on: the voice
// is handed one phrase at a time - to the next comma, dash, semicolon or
// sentence end - so the narrator can rest there for as long as the style
// says (browsers ignore pause markup). "Mr." and the like don't end anything;
// nor does a comma inside a number ("1,000").
const MARK = /([,])["'”’)\]]*(?=\s)|([;:—–]|\.\.\.|…)["'”’)\]]*|([.!?।॥])["'”’)\]]*(?=\s|$)/g
const ABBR = /\b(mr|mrs|ms|dr|st|jr|sr|vs|no|mt|prof|capt|col|gen|lt|sgt|rev|etc|e\.g|i\.e)$/i
// `whole`: sentences only - the app's voices keep a sentence's own rhythm
// through its commas, and rest only between sentences.
const pieceEnd = (text, from, whole = false) => {
  MARK.lastIndex = Math.min(text.length, from + 4)
  let m
  while ((m = MARK.exec(text)) && m.index < from + 320) {
    if (whole && !m[3]) continue
    if (m[3] === '.' && ABBR.test(text.slice(Math.max(from, m.index - 5), m.index))) continue
    let end = m.index + m[0].length
    while (text[end] === ' ') end++
    if (end >= text.length) break
    return { end, mark: m[1] ? 'comma' : m[2] ? 'mid' : 'stop' }
  }
  if (!m || m.index >= from + 320) {
    if (text.length - from > 320) {
      const sp = text.lastIndexOf(' ', from + 260)
      if (sp > from + 40) return { end: sp + 1, mark: 'none' }
    }
  }
  return { end: text.length, mark: 'para' }
}

// A moment of silence, played on the tap of Play: iPhone lets a page play
// audio later only on an element that first played from a tap.
let silent = null
const silentUrl = () => {
  if (silent) return silent
  const n = 800, b = new ArrayBuffer(44 + n * 2), d = new DataView(b)
  const str = (o, x) => [...x].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); d.setUint32(16, 16, true)
  d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 16000, true); d.setUint32(28, 32000, true)
  d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, n * 2, true)
  silent = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))
  return silent
}

// The app's voice clips, kept while the app is open: "voice|text" -> blob URL
const clips = new Map()
// blob URL -> why another voice read it (a cloud voice past its free allowance)
const standIns = new Map()
const clip = (voice, text) => {
  const key = `${voice}|${text}`
  if (!clips.has(key)) {
    const pr = speakText(voice, text).then((r) => {
      const url = URL.createObjectURL(r.data)
      const used = r.headers?.['x-voice-used']
      if (used && used !== voice) standIns.set(url, r.headers['x-voice-why'] || 'its free allowance is used up')
      return url
    }).catch(async (e) => {
      clips.delete(key)
      let detail = ''
      try { detail = JSON.parse(await e.response.data.text()).detail } catch { /* not JSON */ }
      throw new Error(detail || 'The app voice could not be reached.')
    })
    clips.set(key, pr)
    if (clips.size > 60) {
      const [k, old] = clips.entries().next().value
      clips.delete(k)
      old.then((u) => setTimeout(() => URL.revokeObjectURL(u), 60000)).catch(() => {})
    }
  }
  return clips.get(key)
}

const Para = memo(function Para({ p, text, ws, active, mark, heading, size, night, onWord }) {
  const cls = heading ? `font-black text-center mt-8 mb-4 text-[1.3em] ${night ? 'text-[#f3e8d4]' : 'text-gray-900'}` : 'mb-4 indent-6'
  if (!ws) return <p data-p={p} className={cls}>{text}</p>
  const parts = []
  let at = 0
  ws.forEach((w, i) => {
    if (w.s > at) parts.push(text.slice(at, w.s))
    const on = i === active
    parts.push(
      <span key={i} data-w={i} onClick={() => onWord(p, i)}
        // The word being read: made bolder (a text-shadow, so the line doesn't
        // reflow as it moves) on a soft blue tint - no yellow.
        className={on ? (night ? 'text-white bg-[#5c9ceb]/25 rounded-sm shadow-[0_0_0_2px_rgba(92,156,235,0.25)] [text-shadow:0.4px_0_0_currentColor,-0.4px_0_0_currentColor]'
          : 'text-gray-950 bg-accent-500/15 rounded-sm shadow-[0_0_0_2px_rgba(59,130,246,0.15)] [text-shadow:0.4px_0_0_currentColor,-0.4px_0_0_currentColor]')
          : i === mark ? 'underline decoration-brand-400 decoration-2 underline-offset-4' : 'cursor-pointer'}>
        {text.slice(w.s, w.e)}
      </span>,
    )
    at = w.e
  })
  return <p data-p={p} className={`${cls} ${size}`}>{parts}</p>
})

export default function BookReader() {
  const { id } = useParams()
  const nav = useNavigate()
  const [book, setBook] = useState(null)
  const [error, setError] = useState('')
  const [prefs, setPrefs] = useState(loadPrefs)
  const [page, setPage] = useState(0)
  const [cur, setCur] = useState({ p: 0, w: 0 })
  const [playing, setPlaying] = useState(false)
  const [voices, setVoices] = useState([])
  const [estimated, setEstimated] = useState(false)
  const [appVoices, setAppVoices] = useState(null)      // the app's own voices; [] = none
  const [appDefault, setAppDefault] = useState('')
  const [appDefaultHi, setAppDefaultHi] = useState('')   // one voice for all Hindi books, picked on the laptop
  const [appNote, setAppNote] = useState('')
  const [preparing, setPreparing] = useState('')
  const [prep, setPrep] = useState(null)               // the server making this book's audio ahead
  const prepRef = useRef(null)
  prepRef.current = prep
  const [appSpeed, setAppSpeed] = useState(null)
  const [rec, setRec] = useState(null)                 // your own recording of this book, sent from the laptop
  const recAt = useRef(null)                           // where in it the reading is: { n, ms }
  const nextAu = useRef(null)
  const aheadN = useRef(0)
  const appDown = useRef(false)
  const lapWait = useRef(0)       // tries so far, waiting on the laptop for a sentence
  const audioRef = useRef(null)
  const pieceStart = useRef(null)
  const audio = () => (audioRef.current ||= new Audio())
  const playingRef = useRef(false)
  playingRef.current = playing

  const token = useRef(0)
  const timers = useRef([])
  const curRef = useRef(cur)
  const prefsRef = useRef(prefs)
  const lastSaved = useRef(-1)
  const wake = useRef(null)
  const textRef = useRef(null)
  const after = useRef(null)
  curRef.current = cur
  prefsRef.current = prefs

  const setPref = (k, v) => setPrefs((p) => {
    const n = { ...p, [k]: v }
    localStorage.setItem(PREFS_KEY, JSON.stringify(n))
    return n
  })

  useEffect(() => {
    getBook(id).then((r) => setBook(r.data)).catch((e) => setError(e?.response?.data?.detail || 'Could not open that book.'))
    getAudiobook(id).then((r) => setRec(r.data)).catch(() => setRec(null))
  }, [id])

  // Paragraphs with where each starts in the body; chapter starts mark headings.
  const { paras, pages, chapterParas } = useMemo(() => {
    if (!book) return { paras: [], pages: [], chapterParas: [] }
    const paras = []
    let at = 0
    for (const t of book.body.split('\n\n')) { paras.push({ text: t, start: at }); at += t.length + 2 }
    const byStart = new Map(paras.map((x, i) => [x.start, i]))
    const chapterParas = (book.chapters || []).map((c) => ({ ...c, p: byStart.get(c.start) })).filter((c) => c.p != null)
    const heads = new Set(chapterParas.map((c) => c.p))
    const pages = []
    let from = 0, n = 0
    paras.forEach((x, i) => {
      if (i > from && (n + x.text.length > PAGE_CHARS || heads.has(i))) { pages.push([from, i]); from = i; n = 0 }
      n += x.text.length
    })
    if (paras.length) pages.push([from, paras.length])
    return { paras, pages, chapterParas }
  }, [book])
  const heads = useMemo(() => new Set(chapterParas.filter((c) => c.title === paras[c.p]?.text.slice(0, 120)).map((c) => c.p)), [chapterParas, paras])

  const wordsCache = useRef(new Map())
  const wordsOf = useCallback((p) => {
    let ws = wordsCache.current.get(p)
    if (!ws) { ws = tokens(paras[p]?.text || ''); wordsCache.current.set(p, ws) }
    return ws
  }, [paras])
  const pageOf = useCallback((p) => Math.max(0, pages.findIndex(([a, b]) => p >= a && p < b)), [pages])

  // The recording's map: marks (character in the book, ms in a track), in
  // the book's order. Between two marks the reading is spread evenly.
  const recMap = useMemo(() => {
    if (!rec?.tracks?.length) return null
    const C = [], T = [], M = [], range = {}
    for (const t of rec.tracks) {
      const lo = C.length
      for (const [c, ms] of rec.marks[String(t.n)] || []) { C.push(c); T.push(t.n); M.push(ms) }
      range[t.n] = [lo, C.length]
    }
    if (!C.length) return null
    return { C, T, M, range, order: rec.tracks.map((t) => t.n) }
  }, [rec])
  const lastAtOrBefore = (arr, x, lo, hi) => {        // last index in [lo, hi) with arr[i] <= x, else lo
    let ans = lo
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] <= x) { ans = mid; lo = mid + 1 } else hi = mid }
    return ans
  }
  // Character in the book -> where it's heard
  const recTimeAt = useCallback((pos) => {
    const { C, T, M } = recMap
    const k = lastAtOrBefore(C, pos, 0, C.length)
    let ms = M[k]
    if (pos > C[k] && k + 1 < C.length && T[k + 1] === T[k] && C[k + 1] > C[k]) ms += ((pos - C[k]) / (C[k + 1] - C[k])) * (M[k + 1] - M[k])
    return { n: T[k], ms }
  }, [recMap])
  // Time in a track -> character in the book
  const recCharAt = useCallback((n, ms) => {
    const { C, M, range } = recMap
    const [lo, hi] = range[n] || [0, 0]
    if (lo === hi) return null
    const k = lastAtOrBefore(M, ms, lo, hi)
    if (ms <= M[k] || k + 1 >= hi) return C[k]
    return Math.round(C[k] + ((ms - M[k]) / Math.max(1, M[k + 1] - M[k])) * (C[k + 1] - C[k]))
  }, [recMap])
  const curAtPos = useCallback((pos) => {
    let lo = 0, hi = paras.length - 1, p = 0
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (paras[mid].start <= pos) { p = mid; lo = mid + 1 } else hi = mid - 1 }
    return { p, w: wordAt(wordsOf(p), pos - paras[p].start) }
  }, [paras, wordsOf])


  // Open where it was left: the very word - picked by hand, or where the
  // narrator or your recording stopped. This device's own note of it wins
  // when it is newer than the server's (a save lost as the app closed).
  const opened = useRef(null)
  const showMark = useRef(false)
  const markKey = book ? `book-mark-${book.id}` : ''
  useEffect(() => {
    if (!book || !paras.length) return
    if (opened.current === book.id) { setPage(pageOf(curRef.current.p)); return }   // only re-paged (text size)
    opened.current = book.id
    let pos = book.pos
    try {
      const mine = JSON.parse(localStorage.getItem(markKey) || 'null')
      const theirs = book.read_at ? Date.parse(book.read_at) : 0
      if (mine && mine.t > theirs + 1000 && mine.pos !== book.pos) {
        pos = Math.max(0, Math.min(mine.pos, book.chars))
        editBook(book.id, { pos }).catch(() => {})
      }
    } catch { /* no note */ }
    const c = curAtPos(pos)
    setCur(c); setPage(pageOf(c.p)); lastSaved.current = pos
    showMark.current = true
  }, [book, paras, pageOf, curAtPos, markKey])
  // ...and bring that word into view.
  useEffect(() => {
    if (!showMark.current) return
    const el = textRef.current?.querySelector(`[data-p="${cur.p}"] [data-w="${cur.w}"]`) || textRef.current?.querySelector(`[data-p="${cur.p}"]`)
    if (!el) return
    showMark.current = false
    requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }))
  }, [cur, page])

  // Voices load late in Chrome; list the book's language first.
  useEffect(() => {
    if (!tts) return
    const load = () => setVoices(tts.getVoices())
    load()
    tts.addEventListener?.('voiceschanged', load)
    return () => tts.removeEventListener?.('voiceschanged', load)
  }, [])
  useEffect(() => {
    listVoices().then((r) => { setAppVoices(r.data.voices || []); setAppDefault(r.data.default || ''); setAppDefaultHi(r.data.default_hi || ''); setAppSpeed(r.data.speed) })
      .catch(() => setAppVoices([]))
  }, [])
  // The book's language - Hindi when much of it is Devanagari - picks the
  // voices offered, and its own remembered choice (prefs.voiceHi).
  const bookLang = useMemo(() => {
    const t = (book?.body || '').slice(0, 3000).replace(/\s/g, '')
    return t && (t.match(/[\u0900-\u097F]/g) || []).length / t.length > 0.3 ? 'hi' : 'en'
  }, [book])
  const vk = bookLang === 'hi' ? 'voiceHi' : 'voice'
  const ranked = useMemo(() => [...voices].sort((a, b) => voiceScore(b, bookLang) - voiceScore(a, bookLang) || a.name.localeCompare(b.name)), [voices, bookLang])
  // Only natural (neural) device voices and Google's are ever used - the
  // robotic ones are never offered and never read, not even as a fallback.
  const shown = useMemo(() => ranked.filter((v) => isNatural(v) || isGoogle(v)), [ranked])
  const best = shown[0]
  const appList = useMemo(() => (appVoices || []).filter((v) => v.lang === 'both' || (v.lang || 'en') === bookLang), [appVoices, bookLang])
  const appDflt = bookLang === 'en' && appList.some((v) => v.id === appDefault) ? appDefault
    : bookLang === 'hi' && appList.some((v) => v.id === appDefaultHi) ? appDefaultHi : appList.find((v) => v.provider === 'Settle')?.id || appList.find((v) => v.provider !== 'Laptop')?.id
  const hasApp = !!appList.length
  const voiceOptions = useMemo(() => {
    const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : `${n}`)
    const app = appList.map((v) => ({
      value: `app:${v.id}`,
      ...withG(v.provider === 'Google', v.provider === 'Laptop' ? `💻 ${v.label} · your laptop${v.up ? '' : ' (off)'}`
        : `${v.gender === 'female' ? '♀' : '♂'} ${v.label} · ${v.provider && v.provider !== 'Settle' ? `${v.bucket || v.provider}${v.left != null ? ` (${k(v.left)} free)` : ''}` : v.accent}`),
    }))
    const dflt = appList.find((v) => v.id === appDflt)
    return [
      ...(recMap ? [{ value: 'rec', label: `🎧 ${rec.narrator || 'Your recording'} · your recording` }] : []),
      { value: '', ...(dflt ? withG(dflt.provider === 'Google', `Best: ${dflt.label}`) : best ? withG(isGoogle(best), `Best: ${voiceLabel(best).replace('✦ ', '')}`) : { label: 'Best voice' }) },
      ...app,
      ...shown.map((v) => ({ value: v.voiceURI, ...withG(isGoogle(v), `${app.length ? 'Device · ' : ''}${voiceLabel(v)}`) })),
    ]
  }, [appList, appDflt, shown, best, recMap, rec])
  // Which voice reads: the app's (its id) or the device's (a SpeechSynthesisVoice)
  const recKey = `norec${id}`                           // set when another voice was picked for this book
  const engineOf = useCallback((pv = '') => {
    if (recMap && !prefsRef.current[recKey]) return { rec: true }
    if (hasApp && !appDown.current) {
      if (pv.startsWith('app:') && appList.some((v) => `app:${v.id}` === pv)) return { app: pv.slice(4) }
      if ((!pv || pv.startsWith('app:')) && appDflt) return { app: appDflt }
    }
    return { device: shown.find((x) => x.voiceURI === pv) || best }
  }, [recMap, recKey, hasApp, appList, appDflt, shown, best])

  // The sentences the app's voice will be given, in order, from character
  // `at` of paragraph p - the same pieces speakFrom asks for, so what's made
  // ahead is what gets played.
  const sentencesFrom = useCallback((p, at, limit) => {
    const out = []
    let pp = p, pos = at
    while (pp < paras.length && out.length < limit) {
      const xs = wordsOf(pp)
      const nx = xs.findIndex((x) => x.s >= pos)
      if (nx === -1) { pp++; pos = 0; continue }
      const f = xs[nx].s, e = pieceEnd(paras[pp].text, f, true).end
      out.push(paras[pp].text.slice(f, e).trim())
      pos = e
    }
    return out
  }, [paras, wordsOf])

  const posOf = useCallback(({ p, w }) => (paras[p] ? paras[p].start + (wordsOf(p)[w]?.s || 0) : 0), [paras, wordsOf])
  const save = useCallback((c) => {
    if (!book) return
    const pos = posOf(c)
    try { localStorage.setItem(`book-mark-${book.id}`, JSON.stringify({ pos, t: Date.now() })) } catch { /* full */ }
    if (Math.abs(pos - lastSaved.current) < 1) return
    lastSaved.current = pos
    editBook(book.id, { pos }).catch(() => {})
  }, [book, posOf])

  const clearTimers = () => { timers.current.forEach((x) => { clearInterval(x); clearTimeout(x) }); timers.current = [] }

  const stop = useCallback(() => {
    token.current++
    clearTimers()
    tts?.cancel()
    audioRef.current?.pause()
    setPreparing('')
    setPlaying(false)
    wake.current?.release?.().catch(() => {})
    wake.current = null
  }, [])

  const speakFrom = useCallback((p, w, resume) => {
    const t = ++token.current
    clearTimers()
    after.current = null
    if (p >= paras.length) { stop(); save({ p: paras.length - 1, w: 0 }); return }
    const ws = wordsOf(p)
    if (!ws.length) { speakFrom(p + 1, 0); return }
    w = Math.min(Math.max(0, w), ws.length - 1)
    const text = paras[p].text
    const from = ws[w].s
    const pr = prefsRef.current
    const eng = engineOf(pr[vk])
    const { end, mark } = pieceEnd(text, from, !!eng.app)
    const st = STYLES[pr.style] || STYLES.storyteller
    const rate = pr.rate * st.rate
    const go = (idx) => { if (t === token.current) setCur((c) => (c.p === p && c.w === idx ? c : { p, w: idx })) }

    if (eng.rec) {
      // Your recording, played as it is: from where this word is heard (a
      // moment before, so its first sound isn't lost), the light following
      // the recording's own time, track after track.
      if (tts?.speaking) tts.cancel()
      const au = audio()
      const at = resume || recTimeAt(paras[p].start + from)
      let n = at.n, lastP = p
      setCur({ p, w }); setEstimated(false); setPreparing('')
      const load = (num, ms) => {
        if (t !== token.current) return
        n = num
        const sec = ms / 1000
        au.pause()
        au.src = audiobookTrack(rec.src, num) + (sec > 0 ? `#t=${sec.toFixed(2)}` : '')
        au.preservesPitch = true
        au.onloadedmetadata = () => { if (sec > 0 && Math.abs(au.currentTime - sec) > 0.5) au.currentTime = sec }
        au.onended = () => {
          if (t !== token.current) return
          const i = recMap.order.indexOf(num)
          if (i >= 0 && i + 1 < recMap.order.length) load(recMap.order[i + 1], 0)
          else { stop(); save(curRef.current) }
        }
        au.playbackRate = pr.rate
        au.play().catch(() => { if (t === token.current) { stop(); setAppNote('Tap ▶ to go on.') } })
        // The next track starts loading now, so it follows with no gap
        const i = recMap.order.indexOf(num)
        if (i >= 0 && i + 1 < recMap.order.length) {
          const nx = (nextAu.current ||= new Audio())
          nx.preload = 'auto'
          nx.src = audiobookTrack(rec.src, recMap.order[i + 1])
        }
      }
      load(n, resume ? at.ms : Math.max(0, at.ms - 300))
      const iv = setInterval(() => {
        if (t !== token.current) { clearInterval(iv); return }
        setPreparing(!au.paused && au.readyState < 3 ? 'Loading the recording…' : '')
        const ms = au.currentTime * 1000
        recAt.current = { n, ms }
        const c = recCharAt(n, ms)
        if (c == null) return
        const q = curAtPos(c)
        setCur((x) => (x.p === q.p && x.w === q.w ? x : q))
        if (q.p !== lastP) { lastP = q.p; save(q) }
      }, 120)
      timers.current.push(iv)
      return
    }

    const finish = () => {
      if (t !== token.current) return
      clearTimers()
      const next = ws.findIndex((x) => x.s >= end)
      // Rest at the mark it ended on, then go on.
      const rest = (heads.has(p) || heads.has(p + 1) && next === -1 ? st.rest.head : st.rest[mark] || 0) / pr.rate
      const ahead = next === -1 ? { p: p + 1, w: 0 } : { p, w: next }
      after.current = ahead           // paused while resting: carry on from here
      const goOn = () => {
        if (t !== token.current) return
        if (next === -1) save(ahead)
        speakFrom(ahead.p, ahead.w)
      }
      if (rest > 0) timers.current.push(setTimeout(goOn, rest))
      else goOn()
    }

    if (eng.app) {
      // The app's voice: this sentence as audio, the light moving through it
      // with the audio's time; the next two sentences fetched meanwhile.
      const say = text.slice(from, end).trim()
      setCur({ p, w }); setEstimated(false)
      // Nothing to say ("( 2 )", "* * *", "—"): no voice makes these, so
      // rest a moment and go on, rather than wait for audio that never comes.
      if (!/\p{L}/u.test(say)) { finish(); return }
      pieceStart.current = { p, w }
      if (tts?.speaking) tts.cancel()
      const au = audio()
      au.pause()
      timers.current.push(setTimeout(() => { if (t === token.current) setPreparing('Getting the voice ready…') }, 500))
      timers.current.push(setTimeout(() => { if (t === token.current) setPreparing('Still getting the voice ready…') }, 8000))
      clip(eng.app, say).then((url) => {
        if (t !== token.current) return
        clearTimers(); setPreparing(''); lapWait.current = 0
        if (standIns.has(url)) setAppNote(`This voice isn't available (${standIns.get(url)}) - another voice is reading for now.`)
        au.src = url
        au.preservesPitch = true
        au.playbackRate = rate
        au.onended = finish
        const iv = setInterval(() => {
          if (t !== token.current) { clearInterval(iv); return }
          if (au.duration > 0) go(Math.min(wordAt(ws, from + (au.currentTime / au.duration) * (end - from)), wordAt(ws, end - 1)))
        }, 100)
        timers.current.push(iv)
        au.play().catch(() => { if (t === token.current) { stop(); setAppNote('Tap ▶ to go on.') } })
      }).catch((e) => {
        if (t !== token.current) return
        clearTimers(); setPreparing('')
        if (eng.app.startsWith('lap:') && /made on your laptop yet/.test(e.message) && book) {
          // Not made yet: ask the laptop for this part first, and wait for it.
          const pq = prepRef.current
          if (pq?.paused || pq?.stopped) {
            lapWait.current = 0; stop()
            setAppNote(`This part isn't made yet, and making it on your laptop is ${pq.paused ? 'paused - tap ▶ Resume' : 'stopped - tap ▶ Make the rest'} to carry on.`)
            return
          }
          const n = (lapWait.current += 1)
          if (n === 1) {
            prepareAudio(book.id, eng.app, sentencesFrom(p, from, 30), 'ahead').then((r) => {
              setPrep(r.data)
              if (r.data?.up === false && t === token.current) {
                lapWait.current = 0; clearTimers(); setPreparing(''); stop()
                setAppNote("Your laptop is off, so it can't make this part. Turn it on (VoiceStudio starts by itself), then press play.")
              }
            }).catch(() => {})
          }
          if (n > 90) {
            lapWait.current = 0; stop()
            setAppNote("Your laptop hasn't made this part yet. Check it's on and awake, then press play again.")
            return
          }
          setPreparing(n < 4 ? '💻 Your laptop is making this part - a few seconds…' : '💻 Still making it on your laptop…')
          timers.current.push(setTimeout(() => { if (t === token.current) speakFrom(p, w) }, 3000))
          return
        }
        appDown.current = true
        if (tts && best) { setAppNote(`${e.message} Reading with this device's voice for now.`); speakFrom(p, w) }
        else { setAppNote(`${e.message}`); stop() }
      })
      sentencesFrom(p, end, 2).forEach((x) => clip(eng.app, x).catch(() => {}))
      // And have the server keep making the next few minutes, behind these
      if (aheadN.current++ % 15 === 0 && book) {
        prepareAudio(book.id, eng.app, sentencesFrom(p, end, 40), 'ahead')
          .then((r) => { setPrep(r.data); if (r.data.speed) setAppSpeed(r.data.speed) }).catch(() => {})
      }
      return
    }

    const u = new SpeechSynthesisUtterance(text.slice(from, end))
    u.rate = rate
    u.pitch = st.pitch
    const v = eng.device
    if (!v) { stop(); setAppNote('This device has no natural voice. For a warm, human voice: open the app in Microsoft Edge (Ava, Emma, Andrew), on iPhone download an Enhanced voice in Settings → Accessibility → Spoken Content → Voices, or pick a Settle or laptop voice.'); return }   // never the robotic default
    u.voice = v; u.lang = v.lang
    let heard = false
    u.onboundary = (e) => {
      if (t !== token.current || (e.name && e.name !== 'word')) return
      if (!heard) { heard = true; clearTimers(); setEstimated(false) }
      go(wordAt(ws, from + e.charIndex))
    }
    u.onstart = () => {
      if (t !== token.current) return
      // No word events within a moment: move the light by the voice's speed.
      const began = Date.now()
      const cps = 14.5 * rate
      const iv = setInterval(() => {
        if (heard || t !== token.current) { clearInterval(iv); return }
        const ms = Date.now() - began
        if (ms < 700) return
        setEstimated(true)
        go(Math.min(wordAt(ws, from + (ms / 1000) * cps), wordAt(ws, end - 1)))
      }, 120)
      timers.current.push(iv)
    }
    u.onend = finish
    u.onerror = (e) => {
      if (t !== token.current || e.error === 'interrupted' || e.error === 'canceled') return
      clearTimers(); setPlaying(false)
    }
    audioRef.current?.pause()
    setCur({ p, w })
    const busy = tts.speaking || tts.pending
    if (busy) tts.cancel()
    // Chrome drops a speak() that comes straight after cancel().
    if (busy) setTimeout(() => { if (t === token.current) tts.speak(u) }, 60)
    else tts.speak(u)
  }, [paras, wordsOf, engineOf, heads, save, stop, sentencesFrom, book, vk, best, rec, recMap, recTimeAt, recCharAt, curAtPos])

  const play = () => {
    const eng = engineOf(prefsRef.current[vk])
    if (!eng.app && !tts) return
    if (eng.app || eng.rec) { const au = audio(); au.src = silentUrl(); au.play().catch(() => {}) }
    setAppNote('')
    setPlaying(true)
    navigator.wakeLock?.request?.('screen').then((l) => { wake.current = l }).catch(() => {})
    const at = after.current || curRef.current
    speakFrom(at.p, at.w, eng.rec ? at.rec : undefined)
  }
  const pause = () => {
    // Your recording carries on from the very moment it was paused
    if (engineOf(prefsRef.current[vk]).rec && recAt.current) after.current = { ...curRef.current, rec: recAt.current }
    // The app's voice picks up from the start of its sentence - already made
    else if (engineOf(prefsRef.current[vk]).app && !after.current && pieceStart.current) after.current = pieceStart.current
    stop(); save(curRef.current)
  }

  // A word picked by hand (or a new page) replaces where a pause left off.
  useEffect(() => { if (!playingRef.current) after.current = null }, [cur])

  // Stop speaking when leaving; keep where it was.
  useEffect(() => () => { token.current++; clearTimers(); tts?.cancel(); audioRef.current?.pause(); wake.current?.release?.().catch(() => {}) }, [])
  useEffect(() => () => save(curRef.current), [save])
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') save(curRef.current) }
    document.addEventListener('visibilitychange', onHide)
    return () => document.removeEventListener('visibilitychange', onHide)
  }, [save])

  // A new voice applies from the word being read; a new speed or style too -
  // the app's voice just plays faster or slower, from where it is.
  const firstRun = useRef(0)
  useEffect(() => {
    if (firstRun.current++ < 1) return
    if (!playing) return
    if (engineOf(prefs[vk]).rec && audioRef.current) audioRef.current.playbackRate = prefs.rate
    else if (engineOf(prefs[vk]).app && audioRef.current && !audioRef.current.paused) {
      const st = STYLES[prefs.style] || STYLES.storyteller
      audioRef.current.playbackRate = prefs.rate * st.rate
    } else speakFrom(curRef.current.p, curRef.current.w)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.rate, prefs.style])
  const firstVoice = useRef(0)
  useEffect(() => {
    if (firstVoice.current++ < 1) return
    appDown.current = false; setAppNote('')
    if (playing) speakFrom(curRef.current.p, curRef.current.w)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs[vk], prefs[recKey]])

  // The narrator turns the page, and keeps the lit word in view.
  useEffect(() => {
    if (!playing || !pages.length) return
    const pg = pageOf(cur.p)
    if (pg !== page) { setPage(pg); textRef.current?.scrollIntoView({ block: 'start' }) }
  }, [cur.p, playing, pages, pageOf, page])
  // Each time the reading moves to a new line, the page glides up by that
  // much, so the line being read stays at the same height (about 40% down).
  // It goes by the line's real height, so bigger text scrolls further.
  const lineAt = useRef(null)
  useEffect(() => {
    if (!playing) { lineAt.current = null; return }
    const el = textRef.current?.querySelector(`[data-p="${cur.p}"] [data-w="${cur.w}"]`)
    if (!el) return
    // On phones the page scrolls inside a box, on wider screens the window.
    let box = el.parentElement
    while (box && !(/(auto|scroll)/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement
    const top = box ? box.getBoundingClientRect().top : 0
    const vh = box ? box.clientHeight : window.innerHeight
    const r = el.getBoundingClientRect()
    const y = r.top - top
    const scroller = box || window
    if (y < 60 || r.bottom - top > vh - 150) {          // off screen (e.g. after a jump): bring it back
      scroller.scrollBy({ top: y - vh * 0.4, behavior: 'smooth' })
      lineAt.current = null
      return
    }
    const docY = y + (box ? box.scrollTop : window.scrollY)
    if (lineAt.current != null && Math.abs(docY - lineAt.current) < r.height / 2) return   // same line
    lineAt.current = docY
    if (y > vh * 0.4) scroller.scrollBy({ top: y - vh * 0.4, behavior: 'smooth' })
  }, [cur, playing])

  const onWord = useCallback((p, w) => {
    if (playingRef.current && prefsRef.current.narrator) speakFrom(p, w)
    else { const c = { p, w }; setCur(c); save(c) }
  }, [speakFrom, save])

  const goPage = (n) => {
    const pg = Math.max(0, Math.min(pages.length - 1, n))
    if (playing) stop()
    setPage(pg)
    const c = { p: pages[pg][0], w: 0 }
    setCur(c); save(c)
    textRef.current?.scrollIntoView({ block: 'start' })
  }
  const skip = (d) => {
    const p = Math.max(0, Math.min(paras.length - 1, curRef.current.p + d))
    if (playing) speakFrom(p, 0)
    else { const c = { p, w: 0 }; setCur(c); setPage(pageOf(p)); save(c) }
  }

  // How far the server has got making this book's audio ahead, while it's at it.
  const appNow = book ? engineOf(prefs[vk]).app : null
  const onLaptop = !!appNow && appNow.startsWith('lap:')
  const speaker = useMemo(() => {
    if (!book) return null
    if (engineOf(prefs[vk]).rec) return { icon: '🎧', name: rec?.narrator || 'Your recording' }
    if (appNow) {
      const v = appList.find((x) => x.id === appNow)
      return v ? { icon: v.provider === 'Laptop' ? '💻' : v.provider === 'Google' ? <GoogleG /> : '🔊', name: v.label } : null
    }
    const d = engineOf(prefs[vk]).device
    return d ? { icon: isGoogle(d) ? <GoogleG /> : '🔊', name: voiceLabel(d).replace('✦ ', '').replace(/ \([^)]*\)$/, '') } : null
  }, [book, appNow, appList, engineOf, prefs, vk, rec])
  useEffect(() => {
    if (!book || !appNow) { setPrep(null); return }
    let live = true, timer
    const check = () => prepareProgress(book.id, appNow).then((r) => {
      if (!live) return
      setPrep(r.data)
      if (r.data.speed) setAppSpeed(r.data.speed)
      if (r.data.waiting > 0) timer = setTimeout(check, 4000)
    }).catch(() => {})
    check()
    return () => { live = false; clearTimeout(timer) }
  }, [book, appNow, prep?.book && prep?.waiting > 0])
  const prepareBook = async () => {
    if (!book || !appNow) return
    const c = curRef.current
    const texts = sentencesFrom(c.p, wordsOf(c.p)[c.w]?.s || 0, 100000)
    try {
      let last = null
      for (let i = 0; i < texts.length; i += 1000) last = (await prepareAudio(book.id, appNow, texts.slice(i, i + 1000), 'book')).data
      if (last) setPrep(last)
    } catch { setAppNote('Could not ask the server to prepare the audio.') }
  }
  // Pause, stop or carry on the laptop making this book in the background
  const laptopJob = async (call) => {
    try {
      await call(prep.job)
      setPrep((await prepareProgress(book.id, appNow)).data)
    } catch { setAppNote("Couldn't reach the server - try again.") }
  }
  // Playing in a laptop voice makes only what's about to be heard; the whole
  // book is made only when asked (the button below) - one book at a time.

  // Full-screen reading: only the page, with a slim bar of controls on the
  // right that fades away after 2 seconds and comes back on a touch, swipe or
  // wheel - not on a scroll, since the narrator's own follow-along scrolling
  // would otherwise keep it up for good.
  // The browser's own full screen where it has one (Android, desktop); on an
  // iPhone the page simply covers the screen.
  const [full, setFull] = useState(false)
  const [showBar, setShowBar] = useState(true)
  const barTimer = useRef(0)
  const nudge = useCallback(() => {
    setShowBar(true)
    clearTimeout(barTimer.current)
    barTimer.current = setTimeout(() => setShowBar(false), 2000)
  }, [])
  const enterFull = () => {
    setFull(true); nudge()
    try { document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })?.catch?.(() => {}) } catch { /* not offered */ }
  }
  const exitFull = useCallback(() => {
    setFull(false); clearTimeout(barTimer.current)
    if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {})
  }, [])
  useEffect(() => {
    if (!full) return
    const onChange = () => { if (!document.fullscreenElement && document.fullscreenEnabled) setFull(false) }
    const onKey = (e) => { if (e.key === 'Escape') exitFull() }
    document.addEventListener('fullscreenchange', onChange)
    window.addEventListener('keydown', onKey)
    document.documentElement.classList.add('reader-full')
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      window.removeEventListener('keydown', onKey)
      document.documentElement.classList.remove('reader-full')
    }
  }, [full, exitFull])
  useEffect(() => () => { clearTimeout(barTimer.current); if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {}) }, [])

  if (error) return <div className="px-5 pt-10"><button onClick={() => nav('/books')} className="text-xs font-bold text-gray-400 mb-2">← Books</button><p className="text-sm text-red-600">{error}</p></div>
  if (!book || !pages.length) return <p className="text-xs text-gray-400 text-center py-16">Opening…</p>

  const [a, b] = pages[page]
  const chapterNow = [...chapterParas].reverse().find((c) => c.p <= (playing ? cur.p : a))
  const pct = Math.round((posOf(cur) / Math.max(1, book.chars)) * 100)
  const canSpeak = !!tts || hasApp || !!recMap
  const narrating = prefs.narrator && canSpeak
  const size = SIZES[prefs.size] || SIZES[1]

  // Day or night: night is a dark, warm page for reading with the lights off.
  const night = !!prefs.night
  const T = night
    ? { page: 'bg-[#15120e] text-[#e3d6bf]', bar: 'bg-[#1c1813] border-[#3a3127]', title: 'text-[#f3e8d4]', muted: 'text-[#8f8270]',
        btn: 'border-[#3a3127] bg-[#241f19] text-[#e3d6bf]', on: 'bg-[#e3b45c] text-[#1c1813] border-[#e3b45c]', rule: 'border-[#3a3127]' }
    : { page: 'bg-cream text-gray-800', bar: 'bg-cream border-amber-200', title: 'text-gray-900', muted: 'text-gray-400',
        btn: 'border-amber-200 bg-white text-gray-700', on: 'bg-field-950 text-white border-field-950', rule: 'border-amber-100' }
  const Icon = ({ on, onClick, label, children }) => (
    <button onClick={onClick} aria-label={label} title={label} aria-pressed={on}
      className={`w-8 h-8 rounded-md border flex items-center justify-center ${on ? T.on : T.btn}`}>
      {children}
    </button>
  )
  const svg = 'w-4 h-4'

  return (
    <div className={full ? `fixed inset-0 z-[100] overflow-y-auto overscroll-contain ${T.page}` : `pb-28 md:pb-10 min-h-full flex flex-col ${T.page}`}
      onPointerDown={full ? nudge : undefined} onTouchMove={full ? nudge : undefined} onWheel={full ? nudge : undefined}>
      {full && (
        <>
          <div aria-hidden className={`fixed right-0 top-1/2 -translate-y-1/2 z-[101] w-1 h-16 rounded-l-full transition-opacity duration-500 ${night ? 'bg-[#e3b45c]/40' : 'bg-gray-400/40'} ${showBar ? 'opacity-0' : 'opacity-100'}`} />
          <div className={`fixed right-2 top-1/2 -translate-y-1/2 z-[102] flex flex-col items-center gap-1.5 p-1.5 rounded-xl border shadow-lg transition-all duration-500 ${T.bar} ${showBar ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-6 pointer-events-none'}`}>
            <Icon label="Leave full screen" onClick={exitFull}>
              <svg className={svg} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>
            </Icon>
            {narrating && (
              <button onClick={playing ? pause : play} aria-label={playing ? 'Pause' : 'Read aloud'}
                className="w-8 h-8 rounded-full bg-brand-400 text-white flex items-center justify-center">
                {playing ? <span className="text-[11px] font-black">❚❚</span> : <span className="text-xs">▶</span>}
              </button>
            )}
            <Icon label="Previous page" onClick={() => goPage(page - 1)}><span className="text-sm font-bold">‹</span></Icon>
            <span className={`text-[9px] font-bold tabular-nums ${T.muted}`}>{page + 1}/{pages.length}</span>
            <Icon label="Next page" onClick={() => goPage(page + 1)}><span className="text-sm font-bold">›</span></Icon>
            <Icon label="Smaller text" onClick={() => setPref('size', Math.max(0, prefs.size - 1))}><span className="text-[11px] font-bold">A−</span></Icon>
            <Icon label="Bigger text" onClick={() => setPref('size', Math.min(SIZES.length - 1, prefs.size + 1))}><span className="text-sm font-bold">A+</span></Icon>
            <Icon on={night} label={night ? 'Night mode on' : 'Night mode off'} onClick={() => setPref('night', !night)}>
              <svg className={svg} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" /></svg>
            </Icon>
          </div>
        </>
      )}
      <div className={`px-5 pt-10 md:pt-6 pb-3 sticky top-0 z-10 border-b ${T.bar} ${full ? 'hidden' : ''}`}>
        <button onClick={() => { stop(); nav('/books') }} className={`text-xs font-bold mb-1 ${T.muted}`}>← Books</button>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className={`text-lg font-black tracking-tight leading-tight break-words ${T.title}`}>{book.title}</h1>
            <p className={`text-[11px] truncate ${T.muted}`}>{book.author ? `${book.author} · ` : ''}{chapterNow ? `${chapterNow.title} · ` : ''}{pct}%</p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {canSpeak && (
              <Icon on={prefs.narrator} label={prefs.narrator ? 'Narrator on - tap to turn off' : 'Narrator off - tap to turn on'}
                onClick={() => { if (prefs.narrator) stop(); setPref('narrator', !prefs.narrator) }}>
                <svg className={svg} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M11 5L6 9H2v6h4l5 4V5z" />{prefs.narrator ? <path strokeLinecap="round" d="M15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13" /> : <path strokeLinecap="round" d="M16 9l5 6M21 9l-5 6" />}</svg>
              </Icon>
            )}
            {canSpeak && prefs.narrator && (
              <Icon on={prefs.highlight} label={prefs.highlight ? 'Word highlight on' : 'Word highlight off'} onClick={() => setPref('highlight', !prefs.highlight)}>
                <svg className={svg} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M15 4l5 5-9 9H6v-5l9-9zM4 21h16" /></svg>
              </Icon>
            )}
            <Icon on={night} label={night ? 'Night mode on' : 'Night mode off'} onClick={() => setPref('night', !night)}>
              <svg className={svg} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" /></svg>
            </Icon>
            <Icon label="Smaller text" onClick={() => setPref('size', Math.max(0, prefs.size - 1))}><span className="text-[11px] font-bold">A−</span></Icon>
            <Icon label="Bigger text" onClick={() => setPref('size', Math.min(SIZES.length - 1, prefs.size + 1))}><span className="text-sm font-bold">A+</span></Icon>
            <Icon label="Full-screen reading" onClick={enterFull}>
              <svg className={svg} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
            </Icon>
          </div>
        </div>
        {(chapterParas.length > 1 || (narrating && speaker)) && (
          <div className="mt-2 flex items-center gap-2 min-w-0">
            {chapterParas.length > 1 && <Dropdown size="sm" tone={night ? 'dark' : 'light'} className="w-44" value={chapterNow?.p ?? ''} placeholder="Chapters"
              options={chapterParas.map((c) => ({ value: c.p, label: c.title }))}
              onChange={(v) => {
                const p = Number(v)
                if (playing) speakFrom(p, 0)
                else { const c = { p, w: 0 }; setCur(c); setPage(pageOf(p)); save(c) }
              }} />}
            {narrating && speaker && (
              <span className={`text-xs truncate min-w-0 ${T.muted}`} title={`Read by ${speaker.name}`}>
                <span aria-hidden className="inline-flex align-middle">{speaker.icon}</span> {speaker.name}
              </span>
            )}
          </div>
        )}
      </div>

      <div ref={textRef} className={`px-5 md:px-10 max-w-2xl font-serif leading-relaxed ${size} ${full ? 'mx-auto pt-[max(1.5rem,env(safe-area-inset-top))] pr-12 md:pr-14 pb-[env(safe-area-inset-bottom)]' : 'pt-5'}`}>
        {narrating && !full && page === pageOf(cur.p) && !playing && (
          <p className={`text-[11px] font-sans mb-3 ${T.muted}`}>Tap any word to start reading from there.</p>
        )}
        {paras.slice(a, b).map((x, k) => {
          const p = a + k
          const here = p === cur.p
          return (
            <Para key={p} p={p} text={x.text} heading={heads.has(p)} size={size} night={night}
              ws={wordsOf(p)}
              active={here && playing && narrating && prefs.highlight ? cur.w : -1}
              mark={here && !playing ? cur.w : -1}
              onWord={onWord} />
          )
        })}
        <div className={`flex items-center justify-between font-sans text-xs font-bold py-6 border-t mt-6 ${T.muted} ${T.rule}`}>
          <button onClick={() => goPage(page - 1)} disabled={page === 0} className="px-3 py-2 disabled:opacity-30">‹ Previous</button>
          <span className="tabular-nums">Page {page + 1} of {pages.length}</span>
          <button onClick={() => goPage(page + 1)} disabled={page >= pages.length - 1} className="px-3 py-2 disabled:opacity-30">Next ›</button>
        </div>
      </div>

      {prefs.narrator && !full && (
        <div className={prefs.panel ? `sticky bottom-0 z-20 mt-auto border-t px-4 py-2 shadow-[0_-4px_12px_rgba(0,0,0,0.05)] ${T.bar}`
          : 'sticky bottom-0 z-20 mt-auto px-4 py-2 flex flex-col items-end gap-1 pointer-events-none'}>
          {/* Folded by default: just the arrow and play, side by side in a small pill, no bar. */}
          {!prefs.panel && appNote && <p className={`pointer-events-auto max-w-xs text-[10px] leading-snug border px-2 py-1 ${T.bar} ${T.muted}`}>{appNote}</p>}
          {!prefs.panel && (
            <div className={`pointer-events-auto flex items-center gap-1 rounded-full border p-1 shadow-md ${T.bar}`}>
              <button onClick={() => setPref('panel', true)} aria-expanded={false} aria-label="Show the narrator controls"
                className={`w-9 h-9 rounded-full flex items-center justify-center ${T.muted}`}>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" /></svg>
              </button>
              {canSpeak && (
                <button onClick={playing ? pause : play}
                  className="w-9 h-9 shrink-0 rounded-full bg-brand-400 hover:bg-brand-500 text-white shadow-sm active:scale-95 flex items-center justify-center"
                  aria-label={playing ? 'Pause' : 'Read aloud'}>
                  {playing
                    ? <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>
                    : <svg className="w-4 h-4 ml-0.5" fill="currentColor" viewBox="0 0 24 24"><path d="M7 4v16l13-8z" /></svg>}
                </button>
              )}
            </div>
          )}
          {prefs.panel && (
            <button onClick={() => setPref('panel', false)} aria-expanded aria-label="Hide the narrator controls"
              className="max-w-2xl w-full flex items-center gap-2 text-left py-1 mb-2">
              <svg className={`w-4 h-4 shrink-0 rotate-180 ${T.muted}`} fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M6 15l6-6 6 6" /></svg>
              <span className={`text-[9px] font-bold uppercase tracking-widest ${T.muted}`}>Narrator</span>
            </button>
          )}
          {prefs.panel && (<>
          {!canSpeak ? (
            <p className="text-xs text-gray-500 text-center">This browser can't read aloud - try Chrome, Edge or Safari.</p>
          ) : (
            <div className="max-w-2xl space-y-2">
              {/* Row 1: who reads (the narrator's name, in full) and the controls */}
              <div className="flex items-center gap-2">
                <button onClick={() => skip(-1)} className={`w-9 h-9 shrink-0 rounded-full border flex items-center justify-center ${T.btn}`} aria-label="Previous paragraph">
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14L9 12z" /></svg>
                </button>
                <button onClick={playing ? pause : play}
                  className="w-11 h-11 shrink-0 rounded-full bg-brand-400 hover:bg-brand-500 text-white shadow-sm active:scale-95 flex items-center justify-center"
                  aria-label={playing ? 'Pause' : 'Read aloud'}>
                  {playing
                    ? <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>
                    : <svg className="w-5 h-5 ml-0.5" fill="currentColor" viewBox="0 0 24 24"><path d="M7 4v16l13-8z" /></svg>}
                </button>
                <button onClick={() => skip(1)} className={`w-9 h-9 shrink-0 rounded-full border flex items-center justify-center ${T.btn}`} aria-label="Next paragraph">
                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM4 5v14l11-7z" /></svg>
                </button>
                <div className="flex-1 min-w-0">
                  <Dropdown size="sm" tone={night ? 'dark' : 'light'} wrap className="w-full" value={recMap && !prefs[recKey] ? 'rec' : prefs[vk] || ''} options={voiceOptions}
                    onChange={(v) => { if (v === 'rec') setPref(recKey, false); else { if (recMap) setPref(recKey, true); setPref(vk, v) } }} />
                </div>
              </div>
              {/* Row 2: how it's read */}
              <div className="flex items-center gap-2">
                <Dropdown size="sm" tone={night ? 'dark' : 'light'} className="flex-1 min-w-0" value={prefs.style} options={STYLE_OPTIONS} onChange={(v) => setPref('style', v)} />
                <Dropdown size="sm" tone={night ? 'dark' : 'light'} className="w-20 shrink-0" value={prefs.rate} options={RATES} onChange={(v) => setPref('rate', Number(v))} />
              </div>
            </div>
          )}
          {canSpeak && appNow && (
            <div className={`max-w-2xl flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-1.5 text-[10px] ${T.muted}`}>
              {onLaptop ? (
                prep?.book && prep.whole && prep.total > 0 ? (
                  <span className="font-semibold">
                    {prep.done >= prep.total ? '✓ Made on your laptop - plays any time'
                      : <>💻 Your laptop: <span className="font-mono">|{bar(prep.done, prep.total)}|</span> {paceLine(prep)}{prep.paused ? ' · paused' : prep.up ? '' : " · laptop off - it carries on when it's on"}</>}
                    {prep.done < prep.total && prep.job && (prep.stopped ? (
                      <>{' · stopped · '}<button onClick={() => laptopJob(resumeLaptopJob)} className="font-bold text-brand-600">▶ Make the rest</button></>
                    ) : (
                      <>{' · '}<button onClick={() => laptopJob(prep.paused ? resumeLaptopJob : pauseLaptopJob)} className="font-bold text-brand-600">{prep.paused ? '▶ Resume' : '❚❚ Pause'}</button>
                        {' · '}<button onClick={() => laptopJob(stopLaptopJob)} className="font-bold text-brand-600">■ Stop</button></>
                    ))}
                    {' · '}<button onClick={() => nav('/books/laptop')} className="font-bold text-brand-600">Laptop studio</button>
                  </span>
                ) : (
                  <button onClick={prepareBook} className="font-bold text-brand-600">💻 Make the rest of the book on your laptop</button>
                )
              ) : prep?.book && prep.total > 0 ? (
                <span className="font-semibold">
                  {prep.done >= prep.total ? '✓ Audio ready for the rest of the book' : `Preparing audio: ${pct(prep.done, prep.total)}% (${prep.done} of ${prep.total} sentences)`}
                </span>
              ) : (
                <button onClick={prepareBook} className="font-bold text-brand-600">⬇ Prepare audio for the rest of the book</button>
              )}
              {appSpeed && !onLaptop && (
                <span>· voice {appSpeed}×{appSpeed < 1 ? ' - prepare ahead for no gaps' : ''}</span>
              )}
              {prep?.error && <span className="text-red-500">· {prep.error}</span>}
            </div>
          )}
          {preparing && <p className="text-[11px] text-brand-600 font-semibold mt-1 max-w-2xl">{preparing}</p>}
          {appNote && <p className="text-[10px] text-gray-500 mt-1 max-w-2xl leading-snug">{appNote}</p>}
          {!hasApp && tts && voices.length > 0 && !best && !appNote && (
            <p className="text-[10px] text-gray-400 mt-1 max-w-2xl leading-snug">This device has no natural voice. For a warm, human voice: open the app in Microsoft Edge (Ava, Emma, Andrew), on iPhone download an Enhanced voice in Settings → Accessibility → Spoken Content → Voices, or pick a Settle or laptop voice.</p>
          )}
          {playing && estimated && prefs.highlight && (
            <p className="text-[10px] text-gray-400 mt-1 max-w-2xl">This voice doesn't say which word it's on, so the light follows its pace - pick another voice for an exact match.</p>
          )}
          </>)}
        </div>
      )}
    </div>
  )
}
