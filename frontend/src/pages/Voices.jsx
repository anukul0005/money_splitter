import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { allVoices, audiobookTrack, getAudiobook, speakText } from '../api'
import Dropdown from '../components/Dropdown'

// Every narrator voice in one place, each with a ▶ to hear it: your own
// recordings, the laptop's, the cloud ones (Google's and others - shown even
// before their key is set, with what it takes), and this device's own.

const SAMPLE = {
  en: 'It was a bright morning, and the village was slowly waking up.',
  hi: 'सुबह का समय था, और गाँव धीरे-धीरे जाग रहा था।',
}
const LANGS = [{ value: 'all', label: 'All languages' }, { value: 'en', label: 'English' }, { value: 'hi', label: 'Hindi' }]
const tts = typeof window !== 'undefined' ? window.speechSynthesis : null
const vid = (v) => `${v.name} ${v.voiceURI || ''}`.toLowerCase()
const natural = (v) => /natural|neural|premium|enhanced|wavenet|studio|journey/.test(vid(v))
const google = (v) => /google/.test(vid(v))
const langOf = (code) => ((code || '').toLowerCase().startsWith('hi') ? 'hi' : (code || '').toLowerCase().startsWith('en') ? 'en' : 'other')
const KEY_NOTE = {
  Google: 'Needs GOOGLE_TTS_API_KEY on the server (a Google Cloud key with the Text-to-Speech API turned on).',
  Azure: 'Needs AZURE_SPEECH_KEY and AZURE_SPEECH_REGION on the server.',
  Amazon: 'Needs AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY on the server.',
  ElevenLabs: 'Needs ELEVENLABS_API_KEY on the server.',
}
const big = (n) => (n >= 1e6 ? `${n / 1e6}M` : `${Math.round(n / 1e3)}k`)

function Row({ title, sub, on, playing, onPlay, note }) {
  return (
    <div className="flex items-center gap-3 py-2 border-t border-amber-100 first:border-t-0">
      <button onClick={onPlay} disabled={!on}
        className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-white text-xs ${on ? 'bg-brand-400 hover:bg-brand-500' : 'bg-gray-200'}`}
        aria-label={playing ? 'Stop' : `Hear ${typeof title === 'string' ? title : 'this voice'}`}>
        {playing ? '■' : '▶'}
      </button>
      <div className="min-w-0 flex-1">
        <p className={`text-xs font-bold truncate ${on ? 'text-gray-900' : 'text-gray-400'}`}>{title}</p>
        <p className="text-[10px] text-gray-400 truncate">{sub}</p>
        {note && <p className="text-[10px] text-amber-700">{note}</p>}
      </div>
    </div>
  )
}

function Section({ title, hint, children }) {
  return (
    <section className="bg-white border border-amber-200 rounded-md p-4">
      <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400">{title}</p>
      {hint && <p className="text-[10px] text-gray-400 mt-0.5 mb-1">{hint}</p>}
      {children}
    </section>
  )
}

export default function Voices() {
  const nav = useNavigate()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [device, setDevice] = useState([])
  const [lang, setLang] = useState('all')
  const [text, setText] = useState('')
  const [now, setNow] = useState('')        // the voice playing
  const [note, setNote] = useState({})      // voice -> what happened
  const au = useRef(null)
  const urls = useRef(new Map())

  useEffect(() => {
    allVoices().then((r) => setData(r.data)).catch((e) => setError(e?.response?.data?.detail || 'Could not load the voices.'))
    if (!tts) return
    const load = () => setDevice(tts.getVoices())
    load()
    tts.addEventListener?.('voiceschanged', load)
    return () => { tts.removeEventListener?.('voiceschanged', load); tts.cancel(); au.current?.pause() }
  }, [])

  const sample = (l) => text.trim() || SAMPLE[l === 'hi' ? 'hi' : 'en']
  const stop = () => { tts?.cancel(); au.current?.pause(); setNow('') }
  const playUrl = (key, url, from = 0, upto = 0) => {
    const a = (au.current ||= new Audio())
    a.pause(); a.src = url + (from ? `#t=${from}` : ''); a.onended = () => setNow('')
    a.ontimeupdate = upto ? () => { if (a.currentTime > from + upto) { a.pause(); setNow('') } } : null
    setNow(key)
    a.play().catch(() => setNow(''))
  }
  const toggle = (key, fn) => () => { if (now === key) stop(); else { stop(); fn() } }

  const cloudPlay = (v) => toggle(v.id, async () => {
    setNow(v.id)
    const t = sample(v.lang)
    try {
      const k = `${v.id}|${t}`
      let url = urls.current.get(k)
      if (!url) {
        const r = await speakText(v.id, t)
        url = URL.createObjectURL(r.data)
        urls.current.set(k, url)
        const used = r.headers?.['x-voice-used']
        setNote((n) => ({ ...n, [v.id]: used && used !== v.id ? `Another voice read this: ${r.headers['x-voice-why'] || 'this one is unavailable'}` : '' }))
      }
      playUrl(v.id, url)
    } catch (e) {
      let detail = ''
      try { detail = JSON.parse(await e.response.data.text()).detail } catch { /* not JSON */ }
      setNote((n) => ({ ...n, [v.id]: detail || "Couldn't reach this voice." })); setNow('')
    }
  })
  const devicePlay = (v) => toggle(v.voiceURI, () => {
    const u = new SpeechSynthesisUtterance(sample(langOf(v.lang)))
    u.voice = v; u.lang = v.lang
    u.onend = () => setNow(''); u.onerror = () => setNow('')
    setNow(v.voiceURI); tts.speak(u)
  })
  const laptopPlay = (v) => toggle(v.id, () => {
    const key = v.id.replace(/^lap:rx:/, '')
    if (v.id.startsWith('lap:rx:') && !text.trim()) playUrl(v.id, `/books/voice-samples/${key}.mp3`)
    else cloudPlay({ ...v, lang: v.lang === 'hi' ? 'hi' : 'en' })()
  })
  const recPlay = (r) => toggle(`rec${r.book_id}`, async () => {
    try {
      const j = (await getAudiobook(r.book_id)).data
      const first = j.tracks.find((t) => (j.marks[String(t.n)] || []).length)
      const ms = j.marks[String(first.n)][0][1]
      playUrl(`rec${r.book_id}`, audiobookTrack(j.src, first.n), Math.max(0, ms / 1000 - 0.3), 20)
    } catch { setNote((n) => ({ ...n, [`rec${r.book_id}`]: "Couldn't open the recording." })) }
  })

  const want = (l) => lang === 'all' || l === lang || l === 'both'
  const groups = useMemo(() => {
    const by = {}
    for (const v of data?.cloud || []) if (want(v.lang)) (by[v.provider] ||= []).push(v)
    return by
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, lang])
  const dev = useMemo(() => device.filter((v) => want(langOf(v.lang)) && (lang !== 'all' || ['en', 'hi'].includes(langOf(v.lang))))
    .sort((a, b) => (natural(b) || google(b)) - (natural(a) || google(a)) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [device, lang])

  return (
    <div className="pb-28 md:pb-10">
      <div className="px-5 pt-10 md:pt-6 pb-4 bg-cream sticky top-0 z-10 border-b border-amber-100/60">
        <button onClick={() => nav(-1)} className="text-xs font-bold text-gray-400 mb-2">← Back</button>
        <h1 className="text-xl font-black tracking-tight">Voices</h1>
        <p className="text-xs text-gray-400 mt-1">Every narrator voice, with a ▶ to hear it. Pick one in a book's narrator list.</p>
        <div className="flex gap-2 mt-3">
          <Dropdown size="sm" className="w-40 shrink-0" value={lang} options={LANGS} onChange={setLang} />
          <input value={text} onChange={(e) => setText(e.target.value.slice(0, 300))} autoComplete="off" placeholder="Your own line to hear (optional)"
            className="flex-1 min-w-0 border border-amber-200 rounded-md px-2 py-1 text-xs bg-white" />
        </div>
      </div>

      <div className="px-5 mt-4 space-y-4 max-w-2xl">
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!data && !error && <p className="text-xs text-gray-400 text-center py-10">Loading…</p>}

        {data?.recordings?.length > 0 && (
          <Section title="🎧 Your recordings" hint="Audiobooks you sent from the laptop - the first 20 seconds.">
            {data.recordings.map((r) => (
              <Row key={r.book_id} on title={`${r.title}${r.narrator ? ` · ${r.narrator}` : ''}`} sub={`${r.tracks} tracks · ${r.hours} h`}
                playing={now === `rec${r.book_id}`} onPlay={recPlay(r)} note={note[`rec${r.book_id}`]} />
            ))}
          </Section>
        )}

        {data && (
          <Section title="💻 Your laptop" hint="Made on your laptop ahead of time; a book plays them once that part is made.">
            {data.laptop.filter((v) => want(v.lang)).map((v) => (
              <Row key={v.id} on={v.id.startsWith('lap:rx:')} title={v.label} sub={`${v.lang === 'hi' ? 'Hindi' : v.lang === 'en' ? 'English' : 'Any language'} · ${v.id.startsWith('lap:rx:') ? (v.up ? 'laptop on' : 'laptop off') : 'saved in VoiceStudio - hear it in Laptop studio'}`}
                playing={now === v.id} onPlay={laptopPlay(v)} note={note[v.id]} />
            ))}
            {!data.laptop.length && <p className="text-xs text-gray-400 mt-1">None - link your laptop in Laptop studio.</p>}
          </Section>
        )}

        {Object.entries(groups).map(([provider, vs]) => {
          const on = vs.some((v) => v.ready)
          return (
            <Section key={provider} title={`${provider === 'Google' ? 'Google Cloud' : provider} voices`}
              hint={on ? 'Free each month up to the allowance shown; past it another voice reads.' : `Not set up yet - ${KEY_NOTE[provider]} Until then they can't be heard.`}>
              {vs.map((v) => (
                <Row key={v.id} on={v.ready} title={`${v.gender === 'female' ? '♀' : '♂'} ${v.label}`}
                  sub={`${v.tier} · ${v.voice} · ${big(v.free)} characters free a ${v.per === 'month' ? 'month' : 'total'}${v.left != null ? ` · ${big(v.left)} left` : ''}`}
                  playing={now === v.id} onPlay={cloudPlay(v)} note={note[v.id]} />
              ))}
            </Section>
          )
        })}

        <Section title="📱 This device" hint="Free and offline, built into this phone or browser. ✦ natural and Google voices are the ones the reader uses; the basic ones are shown so you can compare.">
          {dev.length ? dev.map((v) => (
            <Row key={v.voiceURI} on title={`${natural(v) ? '✦ ' : google(v) ? 'G · ' : ''}${v.name}`} sub={`${v.lang}${natural(v) || google(v) ? '' : ' · basic (not used for reading)'}${v.localService ? '' : ' · online'}`}
              playing={now === v.voiceURI} onPlay={devicePlay(v)} />
          )) : <p className="text-xs text-gray-400 mt-1">{tts ? 'No voices for this language on this device.' : "This browser can't speak."}</p>}
        </Section>
      </div>
    </div>
  )
}
