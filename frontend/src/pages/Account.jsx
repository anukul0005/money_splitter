import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  changePassword, setRecovery, getRecoveryQuestion, getMe, setMyEmail, setMyBirthday,
  setMyDailySummary, setMyNewsAlerts, setMySalary, listMyUpiIds, addUpiId, deleteUpiId, listDrinksAccess, setDrinksAccess, listBetAccess, setBetAccess, listHealthAccess, setHealthAccess, listNewMembers,
  lessonsList, sqlLabMe,
} from '../api'
import { useUser, isAdmin, hasFullAccess } from '../UserContext'
import UnlockAccess from '../components/UnlockAccess'
import FullNameCard from '../components/FullNameCard'
import FontCard from '../components/FontCard'
import { ALL_QUESTIONS, RECOVERY_QUESTIONS, KEY_QUESTION, generateKey } from '../utils/security'
import { pushSupported, getExistingSubscription, enablePush, disablePush } from '../push'

const SALARY_DAYS = [
  { value: 'last_working', label: 'Last working day of the month' },
  { value: 'last', label: 'Last day of the month' },
  ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `On the ${i + 1}${[, 'st', 'nd', 'rd'][(i + 1) % 10 > 3 || [11, 12, 13].includes(i + 1) ? 0 : (i + 1) % 10] || 'th'}` })),
]
import Dropdown from '../components/Dropdown'

/**
 * /account — everything about your own login, in one place.
 *
 * Two independent things, deliberately kept as separate cards: your security
 * answer (how you get back in if you forget your password) and your password
 * itself. Proving identity for the first accepts either credential, so losing
 * one never locks you out of changing the other.
 */
export default function Account() {
  const nav  = useNavigate()
  const user = useUser()

  const [existing, setExisting] = useState(null)   // current question, or null

  // ── Security answer ──
  const [question, setQuestion] = useState(RECOVERY_QUESTIONS[0])   // a real question, not the passkey
  const [answer, setAnswer]     = useState('')
  const [proofKind, setProof]   = useState('password')   // password | answer
  const [proof, setProofValue]  = useState('')
  const [secError, setSecError] = useState('')
  const [secDone, setSecDone]   = useState('')
  const [secBusy, setSecBusy]   = useState(false)

  // ── Password ──
  const [current, setCurrent]   = useState('')
  const [next, setNext]         = useState('')
  const [confirm, setConfirm]   = useState('')
  const [showPw, setShowPw]     = useState(false)
  const [pwError, setPwError]   = useState('')
  const [pwDone, setPwDone]     = useState('')
  const [pwBusy, setPwBusy]     = useState(false)

  // ── Email (login code + notifications go here) ──
  const [email, setEmail]       = useState('')
  const [emailInput, setEmailInput] = useState('')
  const [emailError, setEmailError] = useState('')
  const [emailDone, setEmailDone]   = useState('')
  const [emailBusy, setEmailBusy]   = useState(false)

  // ── Birthday (day + month — see backend models.User.birthday; year is
  // optional and only unlocks the "you turn X today" line in the email) ──
  const [birthday, setBirthday]         = useState('')   // "MM-DD" as last saved
  const [bdayMonth, setBdayMonth]       = useState('')
  const [bdayDay, setBdayDay]           = useState('')
  const [birthYear, setBirthYear]       = useState('')   // last saved, as a string
  const [bdayYearInput, setBdayYearInput] = useState('')
  const [bdayError, setBdayError]       = useState('')
  const [bdayDone, setBdayDone]         = useState('')
  const [bdayBusy, setBdayBusy]         = useState(false)

  // ── Nightly summary of yesterday's spending ──
  const [summaryOn, setSummaryOn]       = useState(false)
  const [news, setNews]                 = useState({ tennis: true, football: true, badminton: true, hockey: true, telecom: true, politics: false })
  const newsOf = (u) => ({ tennis: u.news_tennis !== false, football: u.news_football !== false,
    badminton: u.news_badminton !== false, hockey: u.news_hockey !== false, telecom: u.news_telecom !== false, politics: u.news_politics === true })

  const [newsErr, setNewsErr]           = useState('')
  const [summaryBusy, setSummaryBusy]   = useState(false)
  const [summaryError, setSummaryError] = useState('')

  // ── Salary (for the spending analysis: does spending rise after payday?) ──
  const [salaryInput, setSalaryInput] = useState('')
  const [salaryDay, setSalaryDay]     = useState('')
  const [salarySaved, setSalarySaved] = useState(null)   // { amount, day } as last saved
  const [salaryBusy, setSalaryBusy]   = useState(false)
  const [salaryMsg, setSalaryMsg]     = useState('')
  const [salaryErr, setSalaryErr]     = useState('')

  // ── Push notifications ──
  const [pushOn, setPushOn]       = useState(false)
  const [pushBusy, setPushBusy]   = useState(false)
  const [pushError, setPushError] = useState('')

  // ── UPI IDs (where someone paying you off a loan/bill actually sends it) ──
  const [upiIds, setUpiIds]       = useState([])
  const [upiInput, setUpiInput]   = useState('')
  const [upiLabel, setUpiLabel]   = useState('')
  const [upiError, setUpiError]   = useState('')
  const [upiBusy, setUpiBusy]     = useState(false)

  const loadUpi = () => listMyUpiIds().then((r) => setUpiIds(r.data)).catch(() => {})

  useEffect(() => {
    if (!user?.name) return
    getRecoveryQuestion(user.name)
      .then((r) => {
        setExisting(r.data.has_recovery ? r.data.question : null)
        if (r.data.has_recovery) setQuestion(r.data.question)
      })
      .catch(() => setExisting(null))
    getMe()
      .then((r) => {
        setEmail(r.data.email || '')
        setEmailInput(r.data.email || '')
        setBirthday(r.data.birthday || '')
        if (r.data.birthday) {
          const [m, d] = r.data.birthday.split('-')
          setBdayMonth(m)
          setBdayDay(d)
        }
        setBirthYear(r.data.birth_year ? String(r.data.birth_year) : '')
        setBdayYearInput(r.data.birth_year ? String(r.data.birth_year) : '')
        setSummaryOn(!!r.data.daily_summary)
        setNews(newsOf(r.data))
        setSalaryInput(r.data.monthly_salary ? String(r.data.monthly_salary) : '')
        setSalaryDay(r.data.salary_day || '')
        setSalarySaved(r.data.monthly_salary ? { amount: r.data.monthly_salary, day: r.data.salary_day } : null)
      })
      .catch(() => {})
    if (pushSupported()) {
      getExistingSubscription().then((sub) => setPushOn(!!sub)).catch(() => {})
    }
    loadUpi()
  }, [user?.name])

  const handleAddUpi = async (e) => {
    e.preventDefault()
    setUpiError('')
    const vpa = upiInput.trim()
    if (!vpa) return setUpiError('Enter a UPI ID.')
    setUpiBusy(true)
    try {
      await addUpiId({ upi_id: vpa, label: upiLabel.trim() || undefined })
      setUpiInput(''); setUpiLabel('')
      loadUpi()
    } catch (err) {
      setUpiError(err.response?.data?.detail || 'Could not save that UPI ID.')
    } finally {
      setUpiBusy(false)
    }
  }

  const handleDeleteUpi = async (id) => {
    setUpiBusy(true)
    try { await deleteUpiId(id); loadUpi() }
    finally { setUpiBusy(false) }
  }

  const handleSalary = async (e) => {
    e.preventDefault()
    setSalaryErr(''); setSalaryMsg('')
    const amount = parseFloat(String(salaryInput).replace(/,/g, ''))
    if (!amount || amount <= 0) return setSalaryErr('Enter your monthly salary.')
    if (!salaryDay) return setSalaryErr('Pick when it is credited.')
    setSalaryBusy(true)
    try {
      const res = await setMySalary({ monthly_salary: amount, salary_day: salaryDay })
      setSalarySaved({ amount: res.data.monthly_salary, day: res.data.salary_day })
      setSalaryMsg('Saved.')
    } catch (err) {
      setSalaryErr(err.response?.data?.detail || 'Could not save your salary.')
    } finally {
      setSalaryBusy(false)
    }
  }

  const handleToggleSummary = async () => {
    setSummaryError(''); setSummaryBusy(true)
    try {
      const res = await setMyDailySummary(!summaryOn)
      setSummaryOn(!!res.data.daily_summary)
    } catch (err) {
      setSummaryError(err.response?.data?.detail || 'Could not change the daily summary.')
    } finally {
      setSummaryBusy(false)
    }
  }

  const toggleNews = async (sport) => {
    setNewsErr('')
    const next = !news[sport]
    setNews((n) => ({ ...n, [sport]: next }))         // flips at once; put back if the server says no
    try {
      const r = await setMyNewsAlerts(sport, next)
      setNews(newsOf(r.data))
    } catch (err) {
      setNews((n) => ({ ...n, [sport]: !next }))
      setNewsErr(err.response?.data?.detail || 'Could not change that.')
    }
  }

  const handleTogglePush = async () => {
    setPushError(''); setPushBusy(true)
    try {
      if (pushOn) {
        await disablePush()
        setPushOn(false)
      } else {
        await enablePush()
        setPushOn(true)
      }
    } catch (err) {
      setPushError(err.message || 'Could not change notification settings.')
    } finally {
      setPushBusy(false)
    }
  }

  const handleEmail = async (e) => {
    e.preventDefault()
    setEmailError(''); setEmailDone('')
    if (!emailInput.trim()) return setEmailError('Enter an email address.')
    setEmailBusy(true)
    try {
      const res = await setMyEmail({ email: emailInput.trim() })
      setEmail(res.data.email || '')
      setEmailDone('Saved')
    } catch (err) {
      setEmailError(err.response?.data?.detail || 'Could not save that email.')
    } finally {
      setEmailBusy(false)
    }
  }

  const MONTHS = [
    ['01', 'January'], ['02', 'February'], ['03', 'March'], ['04', 'April'],
    ['05', 'May'], ['06', 'June'], ['07', 'July'], ['08', 'August'],
    ['09', 'September'], ['10', 'October'], ['11', 'November'], ['12', 'December'],
  ]
  // Day 31 offered for every month, Feb included — a birthday is stored as
  // "MM-DD" with no year (models.User.birthday), so there's no real year to
  // check Feb 29 against here; the backend treats Feb 29 as Feb 28 on
  // non-leap years when it sends the wish.
  const daysInMonth = (m) => (m === '02' ? 29 : ['04', '06', '09', '11'].includes(m) ? 30 : 31)

  const handleBirthday = async (e) => {
    e.preventDefault()
    setBdayError(''); setBdayDone('')
    if (!bdayMonth || !bdayDay) return setBdayError('Pick a month and day.')
    const yearTrimmed = bdayYearInput.trim()
    if (yearTrimmed && !/^\d{4}$/.test(yearTrimmed)) return setBdayError('Birth year should be 4 digits, e.g. 1997.')
    const value = `${bdayMonth}-${bdayDay}`
    setBdayBusy(true)
    try {
      const res = await setMyBirthday({
        birthday: value,
        ...(yearTrimmed ? { birth_year: Number(yearTrimmed) } : {}),
      })
      setBirthday(res.data.birthday || '')
      setBirthYear(res.data.birth_year ? String(res.data.birth_year) : '')
      setBdayDone('Saved')
    } catch (err) {
      setBdayError(err.response?.data?.detail || 'Could not save that birthday.')
    } finally {
      setBdayBusy(false)
    }
  }

  const isKey = question === KEY_QUESTION

  const handleSecurity = async (e) => {
    e.preventDefault()
    setSecError(''); setSecDone('')
    if (answer.trim().length < 3) return setSecError('Answer must be at least 3 characters.')
    if (!proof) return setSecError(proofKind === 'password' ? 'Enter your current password.' : 'Enter your current security answer.')
    setSecBusy(true)
    try {
      await setRecovery(user.id, {
        question,
        answer,
        ...(proofKind === 'password' ? { current_password: proof } : { current_answer: proof }),
      })
      setExisting(question)
      setSecDone('Saved')
      setAnswer('')
      setProofValue('')
    } catch (err) {
      setSecError(err.response?.data?.detail || 'Could not save that.')
    } finally {
      setSecBusy(false)
    }
  }

  const handlePassword = async (e) => {
    e.preventDefault()
    setPwError(''); setPwDone('')
    if (!current || !next || !confirm) return setPwError('All fields are required.')
    if (next !== confirm) return setPwError('New passwords do not match.')
    if (next === current) return setPwError('New password must be different.')
    setPwBusy(true)
    try {
      await changePassword(user.id, { current_password: current, new_password: next })
      setPwDone('Saved')
      setCurrent(''); setNext(''); setConfirm('')
    } catch (err) {
      setPwError(err.response?.data?.detail || 'Failed to change password.')
    } finally {
      setPwBusy(false)
    }
  }

  return (
    <div className="pb-24 md:pb-8">
      <div className="bg-gradient-to-br from-field-800 to-field-950 text-white px-5 pt-10 md:pt-8 pb-6 md:rounded-b-3xl border-b border-field-700">
        <button onClick={() => nav('/')} className="text-xs font-bold text-white/50 mb-2">← Home</button>
        <h1 className="text-2xl font-bold tracking-tight capitalize">{user?.name}</h1>
        <p className="text-slate-300/40 text-xs mt-1 font-medium">
          {isAdmin(user) ? 'Administrator' : 'Account settings'}
        </p>
      </div>

      <div className="px-5 mt-5 space-y-4 max-w-lg">

        {/* ── Full name (shown on Home) ── */}
        <FullNameCard />

        {/* ── Full access (only shown until it's unlocked) ── */}
        {!hasFullAccess(user) && <UnlockAccess />}

        {/* ── The app's font ── */}
        <FontCard />

        {/* ── Lessons (only for the people the backend shows them to) ── */}
        <LessonsCard />

        {/* ── Security question ── */}
        <div className="card">
          <h2 className="text-sm font-bold text-gray-800">Security question</h2>
          <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
            This is what lets you reset your own password if you forget it. Without
            one, you'd have to ask an admin for a one-time code.
          </p>

          <div
            className={`text-xs rounded-md px-3 py-2 mb-4 border ${
              existing
                ? 'bg-green-50 border-green-200 text-green-800'
                : 'bg-amber-50 border-amber-300 text-gray-600'
            }`}
          >
            {existing
              ? <>Currently set to: <span className="font-semibold">{existing}</span></>
              : 'Not set yet — set one now so you can recover your own account.'}
          </div>

          <form onSubmit={handleSecurity} className="space-y-3">
            <div>
              <label className="label">Question</label>
              <Dropdown
                value={question}
                onChange={(v) => { setQuestion(v); setAnswer('') }}
                options={[
                  ...ALL_QUESTIONS.map((q) => ({ value: q, label: q })),
                  ...(existing && !ALL_QUESTIONS.includes(existing) ? [{ value: existing, label: existing }] : []),
                ]}
              />
            </div>

            <div>
              <label className="label">{existing ? 'New answer' : 'Your answer'}</label>
              <div className="flex gap-2">
                <input
                  className={`input flex-1 ${isKey ? 'tracking-[0.3em] font-bold' : ''}`}
                  placeholder={isKey ? '000000' : 'Type your answer'}
                  inputMode={isKey ? 'numeric' : 'text'}
                  maxLength={isKey ? 6 : undefined}
                  value={answer}
                  onChange={(e) => setAnswer(isKey ? e.target.value.replace(/\D/g, '') : e.target.value)}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
                {/* Only offered for the passkey option, so it can never overwrite
                    an answer you typed to a real question. */}
                {isKey && (
                  <button
                    type="button"
                    onClick={() => setAnswer(generateKey())}
                    className="px-3 bg-amber-100 border border-amber-300 rounded-md text-[11px] font-bold text-gray-600 hover:bg-amber-200 flex-shrink-0"
                    title="Generate a random 6-digit passkey"
                  >
                    Generate
                  </button>
                )}
              </div>
              <p className="text-[10px] text-gray-400 mt-1 leading-relaxed">
                {isKey
                  ? "Write the code down before saving — it's stored hashed, so nobody, including you, can read it back later."
                  : "Your answer is hashed before it's stored, so nobody can read it back — remember it exactly. Capitalisation and extra spaces don't matter."}
              </p>
            </div>

            {/* Either credential proves it's you */}
            <div className="border-t border-amber-200 pt-3">
              <label className="label">Confirm it's you</label>
              <div className="flex gap-1 mb-2 bg-amber-100 rounded-md p-1">
                {[['password', 'Current password'], ['answer', 'Current answer']].map(([v, l]) => (
                  <button
                    key={v}
                    type="button"
                    disabled={v === 'answer' && !existing}
                    onClick={() => { setProof(v); setProofValue(''); setSecError('') }}
                    className={`flex-1 py-1.5 text-[11px] font-bold rounded transition-colors disabled:opacity-40 ${
                      proofKind === v ? 'bg-cream text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {l}
                  </button>
                ))}
              </div>
              <input
                className="input"
                type={proofKind === 'password' ? 'password' : 'text'}
                placeholder={proofKind === 'password' ? 'Your current password' : 'Your current answer / passkey'}
                value={proof}
                onChange={(e) => setProofValue(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>

            {secError && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{secError}</p>}
            {secDone && (
              <p className="text-sm font-bold text-green-700 bg-green-50 border border-green-200 rounded-md px-3 py-2 text-center">
                ✓ {secDone}
              </p>
            )}

            <button type="submit" className="btn-primary" disabled={secBusy}>
              {secBusy ? 'Saving…' : existing ? 'Update answer' : 'Save answer'}
            </button>
          </form>
        </div>

        {/* ── Email ── */}
        <div className="card">
          <h2 className="text-sm font-bold text-gray-800">Email</h2>
          <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
            Where a login code goes when you sign in with "Email me a code" instead
            of a password, and where every expense, edit or group you're added to
            gets emailed to.
          </p>

          <div
            className={`text-xs rounded-md px-3 py-2 mb-4 border ${
              email
                ? 'bg-green-50 border-green-200 text-green-800'
                : 'bg-amber-50 border-amber-300 text-gray-600'
            }`}
          >
            {email
              ? <>Currently set to: <span className="font-semibold">{email}</span></>
              : 'Not set yet — set one to unlock email login and notifications.'}
          </div>

          <form onSubmit={handleEmail} className="space-y-3">
            <div>
              <label className="label">{email ? 'New email' : 'Your email'}</label>
              <input
                className="input"
                type="email"
                placeholder="you@example.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>

            {emailError && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{emailError}</p>}
            {emailDone && (
              <p className="text-sm font-bold text-green-700 bg-green-50 border border-green-200 rounded-md px-3 py-2 text-center">
                ✓ {emailDone}
              </p>
            )}

            <button type="submit" className="btn-primary" disabled={emailBusy}>
              {emailBusy ? 'Saving…' : email ? 'Update email' : 'Save email'}
            </button>
          </form>
        </div>

        {/* ── UPI IDs ── */}
        <div className="card">
          <h2 className="text-sm font-bold text-gray-800">UPI IDs</h2>
          <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
            Where someone settling up with you actually sends the money - shown with
            "copy and open your UPI app" buttons wherever someone owes you. Not a
            secret; it's the same thing you'd hand out to get paid anyway, so add
            as many as you use (PhonePe, your bank's own app...).
          </p>

          {upiIds.length > 0 && (
            <div className="space-y-1.5 mb-3">
              {upiIds.map((u) => (
                <div key={u.id} className="flex items-center justify-between text-xs bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                  <div>
                    <span className="font-bold text-gray-700">{u.upi_id}</span>
                    {u.label && <span className="text-gray-400 ml-2">{u.label}</span>}
                  </div>
                  <button
                    onClick={() => handleDeleteUpi(u.id)}
                    disabled={upiBusy}
                    className="text-gray-400 hover:text-red-500 font-bold"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleAddUpi} className="space-y-2">
            <input
              className="input text-sm" placeholder="yourname@bank"
              value={upiInput} onChange={(e) => setUpiInput(e.target.value)}
              autoCapitalize="none" autoCorrect="off" spellCheck={false}
            />
            <input
              className="input text-sm" placeholder="Label (optional, e.g. PhonePe)"
              value={upiLabel} onChange={(e) => setUpiLabel(e.target.value)}
            />
            {upiError && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{upiError}</p>}
            <button type="submit" className="btn-primary" disabled={upiBusy}>
              {upiBusy ? 'Saving…' : 'Add UPI ID'}
            </button>
          </form>
        </div>

        {/* ── Push notifications ── */}
        <div className="card">
          <h2 className="text-sm font-bold text-gray-800">Push notifications</h2>
          <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
            Get a notification on this device for the same things that email
            you — new expenses, being added to a group, birthdays and
            monthly reminders — even when Settle isn't open.
            {' '}On iPhone, this only works after you've added Settle to
            your Home Screen (Safari's Share button → Add to Home Screen);
            a regular Safari tab can't receive them at all.
          </p>

          {!pushSupported() ? (
            <p className="text-xs text-gray-500 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
              This browser doesn't support push notifications.
            </p>
          ) : (
            <>
              <button
                type="button"
                onClick={handleTogglePush}
                disabled={pushBusy}
                className={`w-full py-2.5 text-xs font-bold rounded-md transition-all active:scale-[0.98] disabled:opacity-50 ${
                  pushOn
                    ? 'bg-amber-100 border border-amber-300 text-amber-800 hover:bg-amber-200'
                    : 'btn-primary'
                }`}
              >
                {pushBusy ? 'Working…' : pushOn ? 'Turn off notifications on this device' : 'Enable notifications on this device'}
              </button>
              {pushError && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2 mt-2">{pushError}</p>}
            </>
          )}
        </div>

        {/* ── Salary ── */}
        <div className="card">
          <h2 className="text-sm font-bold text-gray-800">Salary</h2>
          <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
            Your monthly take-home pay and when it's credited. Used only for
            your own spending analysis - for example, whether you spend more
            in the days after payday. Nobody else sees it.
          </p>
          {salarySaved && (
            <p className="text-xs text-gray-600 mb-3">
              Saved: <span className="font-bold">₹{Number(salarySaved.amount).toLocaleString('en-IN')}</span> a month,{' '}
              {SALARY_DAYS.find((d) => d.value === salarySaved.day)?.label.toLowerCase() || 'day not set'}
            </p>
          )}
          <form onSubmit={handleSalary} className="space-y-3">
            <div>
              <label className="label">Monthly salary (₹)</label>
              <input
                className="input" type="number" inputMode="decimal" min="1"
                placeholder="e.g. 93500" value={salaryInput}
                onChange={(e) => setSalaryInput(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Credited</label>
              <Dropdown value={salaryDay} onChange={setSalaryDay} placeholder="Choose a day" options={SALARY_DAYS} />
            </div>
            {salaryErr && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{salaryErr}</p>}
            {salaryMsg && <p className="text-xs text-green-700">{salaryMsg}</p>}
            <button type="submit" className="btn-primary" disabled={salaryBusy}>
              {salaryBusy ? 'Saving…' : salarySaved ? 'Update salary' : 'Save salary'}
            </button>
          </form>
        </div>

        {/* ── Daily spending summary ── */}
        <div className="card">
          <h2 className="text-sm font-bold text-gray-800">Daily spending summary</h2>
          <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
            Every day around 12:30 PM, get yesterday's spending — your share of
            every expense, what it went on, how it compares with your
            30-day average, and the month so far. Sent by email
            {email ? '' : ' (add an email above)'} and as a notification
            if they're on for this device.
          </p>
          <button
            type="button"
            onClick={handleToggleSummary}
            disabled={summaryBusy}
            className={`w-full py-2.5 text-xs font-bold rounded-md transition-all active:scale-[0.98] disabled:opacity-50 ${
              summaryOn
                ? 'bg-amber-100 border border-amber-300 text-amber-800 hover:bg-amber-200'
                : 'btn-primary'
            }`}
          >
            {summaryBusy ? 'Working…' : summaryOn ? 'Turn off the daily summary' : 'Send me a daily summary'}
          </button>
          {summaryError && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2 mt-2">{summaryError}</p>}
        </div>

        {/* ── Admin: who sees the Drinks section of Recommend ── */}
        {isAdmin(user) && <DrinksAccess />}
        {isAdmin(user) && <AccessList list={listBetAccess} save={setBetAccess} title="Who sees My bets"
          about="Turn on the people who should see My bets - real bookmaker bets read from their email. Everyone has the rest of Sports, mock picks and their P&L included. Admins always see it."
          onText="sees My bets" offText="mock picks only" what="My bets" />}
        {isAdmin(user) && <AccessList list={listHealthAccess} save={setHealthAccess} title="Who sees Water & alcohol"
          about="Turn on the people who should get the water tracker (the drop on Home) and the days-since-a-drink counter. Admins always see it."
          onText="has Water & alcohol" offText="off" what="Water & alcohol" />}

        {/* ── Sports news notifications ── */}
        {(
          <div className="card">
            <h2 className="text-sm font-bold text-gray-800">News notifications</h2>
            <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-2">
              A notification with the headline when a new story lands in the news - each section on or off.
            </p>
            {[['tennis', '🎾 Tennis'], ['football', '⚽ Football'], ['badminton', '🏸 Badminton'], ['hockey', '🏑 Hockey'], ['telecom', '📡 Telecom sector'], ['politics', '🏛️ Politics']].map(([k, label]) => (
              <div key={k} className="flex items-center justify-between py-2 border-b border-amber-100 last:border-0">
                <span className="text-sm font-semibold text-gray-800">{label}</span>
                <button type="button" role="switch" aria-checked={news[k]} onClick={() => toggleNews(k)}
                  className={`relative w-11 h-6 rounded-full transition-colors ${news[k] ? 'bg-brand-500' : 'bg-gray-300'}`}>
                  <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${news[k] ? 'translate-x-5' : ''}`} />
                </button>
              </div>
            ))}
            {newsErr && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2 mt-2">{newsErr}</p>}
          </div>
        )}

        {/* ── Birthday ── */}
        <div className="card">
          <h2 className="text-sm font-bold text-gray-800">Birthday</h2>
          <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
            Day and month send you a birthday email and a nudge to give your
            best friends a party. Add your birth year too and that email will
            also say what age you're turning — leave it blank to skip that.
          </p>

          <div
            className={`text-xs rounded-md px-3 py-2 mb-4 border ${
              birthday
                ? 'bg-green-50 border-green-200 text-green-800'
                : 'bg-amber-50 border-amber-300 text-gray-600'
            }`}
          >
            {birthday
              ? <>Currently set to: <span className="font-semibold">
                  {MONTHS.find(([m]) => m === birthday.split('-')[0])?.[1]} {birthday.split('-')[1]}
                  {birthYear ? `, ${birthYear}` : ''}
                </span></>
              : 'Not set yet — set it so we know when to wish you a happy birthday.'}
          </div>

          <form onSubmit={handleBirthday} className="space-y-3">
            <div className="flex gap-2">
              <div className="flex-[2]">
                <label className="label">Month</label>
                <Dropdown
                  value={bdayMonth}
                  onChange={(v) => { setBdayMonth(v); if (Number(bdayDay) > daysInMonth(v)) setBdayDay('') }}
                  options={MONTHS.map(([v, l]) => ({ value: v, label: l }))}
                />
              </div>
              <div className="flex-1">
                <label className="label">Day</label>
                <Dropdown
                  value={bdayDay}
                  disabled={!bdayMonth}
                  onChange={setBdayDay}
                  placeholder="–"
                  options={bdayMonth ? Array.from({ length: daysInMonth(bdayMonth) }, (_, i) => {
                    const d = String(i + 1).padStart(2, '0')
                    return { value: d, label: String(i + 1) }
                  }) : []}
                />
              </div>
            </div>

            <div>
              <label className="label">Birth year (optional)</label>
              <input
                className="input"
                type="text"
                inputMode="numeric"
                maxLength={4}
                placeholder="e.g. 1997"
                value={bdayYearInput}
                onChange={(e) => setBdayYearInput(e.target.value.replace(/\D/g, ''))}
              />
            </div>

            {bdayError && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{bdayError}</p>}
            {bdayDone && (
              <p className="text-sm font-bold text-green-700 bg-green-50 border border-green-200 rounded-md px-3 py-2 text-center">
                ✓ {bdayDone}
              </p>
            )}

            <button type="submit" className="btn-primary" disabled={bdayBusy}>
              {bdayBusy ? 'Saving…' : birthday ? 'Update birthday' : 'Save birthday'}
            </button>
          </form>
        </div>

        {/* ── Change password ── */}
        <div className="card">
          <h2 className="text-sm font-bold text-gray-800">Change password</h2>
          <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
            Requires the password you use today. Forgotten it? Sign out and use
            Forgot password with your security answer.
          </p>

          <form onSubmit={handlePassword} className="space-y-3">
            <div>
              <label className="label">Current password</label>
              <div className="relative">
                <input
                  className="input pr-14"
                  type={showPw ? 'text' : 'password'}
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                  autoCapitalize="none"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-gray-400 hover:text-gray-600 tracking-widest"
                >
                  {showPw ? 'HIDE' : 'SHOW'}
                </button>
              </div>
            </div>

            <div>
              <label className="label">New password</label>
              <input
                className="input"
                type={showPw ? 'text' : 'password'}
                value={next}
                onChange={(e) => setNext(e.target.value)}
                autoCapitalize="none"
              />
            </div>

            <div>
              <label className="label">Confirm new password</label>
              <input
                className="input"
                type={showPw ? 'text' : 'password'}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoCapitalize="none"
              />
            </div>

            {pwError && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2">{pwError}</p>}
            {pwDone && (
              <p className="text-sm font-bold text-green-700 bg-green-50 border border-green-200 rounded-md px-3 py-2 text-center">
                ✓ {pwDone}
              </p>
            )}

            <button type="submit" className="btn-primary" disabled={pwBusy}>
              {pwBusy ? 'Updating…' : 'Update password'}
            </button>
          </form>
        </div>

        {/* ── Admin tools ── */}
        {isAdmin(user) && (
          <div className="card">
            <h2 className="text-sm font-bold text-gray-800">Admin</h2>
            <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-3">
              Issue a one-time code so a locked-out user can set a new password and
              their own security question.
            </p>
            <button
              onClick={() => nav('/admin/codes')}
              className="w-full py-2.5 text-xs font-bold text-gray-700 bg-amber-100 border border-amber-300 rounded-md hover:bg-amber-200 active:scale-[0.98] transition-all"
            >
              One-time codes →
            </button>
            <button
              onClick={() => nav('/admin/speed')}
              className="w-full mt-2 py-2.5 text-xs font-bold text-gray-700 bg-white border border-amber-300 rounded-md hover:bg-amber-50 active:scale-[0.98] transition-all"
            >
              Server speed →
            </button>
          </div>
        )}

        {/* ── Admin: who joined the app most recently ── */}
        {isAdmin(user) && <NewMembers />}
      </div>
    </div>
  )
}


/**
 * Admin only: the latest people to join the app, newest first - when they
 * joined, how many groups they're in, and when they last did anything.
 */
function NewMembers() {
  const [rows, setRows] = useState(null)
  const [all, setAll] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    listNewMembers(all ? 50 : 5).then((r) => setRows(r.data)).catch(() => setErr("Couldn't load the members."))
  }, [all])
  const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-')
  const ago = (d) => {
    if (!d) return 'never'
    const days = Math.floor((Date.now() - new Date(d).getTime()) / 86400000)
    return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
  }
  return (
    <div className="card">
      <h2 className="text-sm font-bold text-gray-800">Newest members</h2>
      <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-2">Who joined the app most recently - admins only.</p>
      {err && <p className="text-xs text-red-600">{err}</p>}
      {!rows && !err && <p className="text-xs text-gray-400">Loading…</p>}
      {rows && (
        <div className="divide-y divide-amber-100">
          {rows.map((u, i) => (
            <div key={u.name} className="py-2 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-gray-900">
                  {u.name}{u.full_name && <span className="font-normal text-gray-500"> · {u.full_name}</span>}
                  {i === 0 && <span className="ml-1.5 text-[9px] font-black text-white bg-brand-400 rounded px-1.5 py-0.5 align-middle">LATEST</span>}
                </p>
                <p className="text-[11px] text-gray-500">Joined {when(u.joined)}</p>
              </div>
              <div className="text-right flex-shrink-0">
                <p className="text-[11px] font-bold text-gray-700">{u.groups} group{u.groups === 1 ? '' : 's'}</p>
                <p className="text-[10px] text-gray-400">active {ago(u.last_active)}</p>
              </div>
            </div>
          ))}
        </div>
      )}
      {rows && <button onClick={() => setAll((a) => !a)} className="text-[11px] font-bold text-brand-600 mt-1">{all ? 'Show the latest 5' : 'Show more →'}</button>}
    </div>
  )
}

/**
 * Admin only: every user, with a switch for the drinks side - the Drinks
 * section of Recommend and the party forecast (full access). Admins always
 * have it.
 */
function DrinksAccess() {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => { listDrinksAccess().then((r) => setRows(r.data)).catch(() => setErr("Couldn't load the users.")) }, [])
  const flip = async (u) => {
    const next = !u.on
    setBusy(u.name); setErr('')
    setRows((rs) => rs.map((x) => (x.name === u.name ? { ...x, on: next } : x)))
    try { await setDrinksAccess(u.name, next) }
    catch (e) {
      setRows((rs) => rs.map((x) => (x.name === u.name ? { ...x, on: !next } : x)))
      setErr(e.response?.data?.detail || 'Could not change that.')
    } finally { setBusy('') }
  }
  const term = q.trim().toLowerCase()
  const shown = (rows || []).filter((u) => !term || u.name.toLowerCase().includes(term) || (u.full_name || '').toLowerCase().includes(term))
  const onCount = (rows || []).filter((u) => u.on && !u.admin).length
  return (
    <div className="card">
      <h2 className="text-sm font-bold text-gray-800">Who sees Drinks</h2>
      <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-2">
        Turn on the people who should see the Drinks section of Recommend (and the party forecast). Everyone else gets
        food only. Admins always see it.{rows ? ` ${onCount} turned on.` : ''}
      </p>
      {rows && rows.length > 8 && (
        <input value={q} onChange={(e) => setQ(e.target.value)} className="input text-xs py-2 mb-2" placeholder="Search people…" />
      )}
      {!rows && !err && <p className="text-xs text-gray-400">Loading…</p>}
      <div className="max-h-80 overflow-y-auto -mx-1 px-1">
        {shown.map((u) => (
          <div key={u.name} className="flex items-center justify-between py-2 border-b border-amber-100 last:border-0">
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-gray-800 truncate">{u.full_name && u.full_name !== u.name ? u.full_name : u.name}</span>
              <span className="block text-[10px] text-gray-400">{u.full_name && u.full_name !== u.name ? `${u.name} · ` : ''}{u.admin ? 'admin - always on' : u.on ? 'sees Drinks' : 'food only'}</span>
            </span>
            <button type="button" role="switch" aria-checked={u.on} onClick={() => flip(u)} disabled={u.admin || busy === u.name}
              aria-label={`Drinks for ${u.name}`}
              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50 ${u.on ? 'bg-brand-500' : 'bg-gray-300'}`}>
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${u.on ? 'translate-x-5' : ''}`} />
            </button>
          </div>
        ))}
        {rows && shown.length === 0 && <p className="text-xs text-gray-400 py-2">No one matches.</p>}
      </div>
      {err && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2 mt-2">{err}</p>}
    </div>
  )
}

/** Admin only: every user, with an on/off switch (here: the betting side of Sports). */
function AccessList({ list, save, title, about, onText, offText, what }) {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  useEffect(() => { list().then((r) => setRows(r.data)).catch(() => setErr("Couldn't load the users.")) }, [])
  const flip = async (u) => {
    const next = !u.on
    setBusy(u.name); setErr('')
    setRows((rs) => rs.map((x) => (x.name === u.name ? { ...x, on: next } : x)))
    try { await save(u.name, next) }
    catch (e) {
      setRows((rs) => rs.map((x) => (x.name === u.name ? { ...x, on: !next } : x)))
      setErr(e.response?.data?.detail || 'Could not change that.')
    } finally { setBusy('') }
  }
  const term = q.trim().toLowerCase()
  const shown = (rows || []).filter((u) => !term || u.name.toLowerCase().includes(term) || (u.full_name || '').toLowerCase().includes(term))
  const onCount = (rows || []).filter((u) => u.on && !u.admin).length
  return (
    <div className="card">
      <h2 className="text-sm font-bold text-gray-800">{title}</h2>
      <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-2">
        {about}{rows ? ` ${onCount} turned on.` : ''}
      </p>
      {rows && rows.length > 8 && (
        <input value={q} onChange={(e) => setQ(e.target.value)} className="input text-xs py-2 mb-2" placeholder="Search people…" />
      )}
      {!rows && !err && <p className="text-xs text-gray-400">Loading…</p>}
      <div className="max-h-80 overflow-y-auto -mx-1 px-1">
        {shown.map((u) => (
          <div key={u.name} className="flex items-center justify-between py-2 border-b border-amber-100 last:border-0">
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-gray-800 truncate">{u.full_name && u.full_name !== u.name ? u.full_name : u.name}</span>
              <span className="block text-[10px] text-gray-400">{u.full_name && u.full_name !== u.name ? `${u.name} · ` : ''}{u.admin ? 'admin - always on' : u.on ? onText : offText}</span>
            </span>
            <button type="button" role="switch" aria-checked={u.on} onClick={() => flip(u)} disabled={u.admin || busy === u.name}
              aria-label={`${what} for ${u.name}`}
              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50 ${u.on ? 'bg-brand-500' : 'bg-gray-300'}`}>
              <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${u.on ? 'translate-x-5' : ''}`} />
            </button>
          </div>
        ))}
        {rows && shown.length === 0 && <p className="text-xs text-gray-400 py-2">No one matches.</p>}
      </div>
      {err && <p className="text-xs text-red-600 bg-red-50 border border-red-100 rounded-md px-3 py-2 mt-2">{err}</p>}
    </div>
  )
}

/** Lessons: the interactive learning pages (backend routers/lessons.py) - hidden when there are none for me. */
function LessonsCard() {
  const nav = useNavigate()
  const [items, setItems] = useState([])
  const [lab, setLab] = useState(null)       // SQL practice: { solved, total } when it's open to me
  useEffect(() => { lessonsList().then((r) => setItems(r.data || [])).catch(() => setItems([])) }, [])
  useEffect(() => { sqlLabMe().then((r) => setLab(r.data)).catch(() => setLab(null)) }, [])
  if (!items.length && !lab) return null
  return (
    <div className="card">
      <h2 className="text-sm font-bold text-gray-800">Lessons</h2>
      <p className="text-xs text-gray-500 leading-relaxed mt-1 mb-2">Interactive pages to learn, on your own data.</p>
      {lab && (
        <button onClick={() => nav('/sql-lab')}
          className="w-full text-left flex items-center gap-3 py-2.5 border-t border-gray-100 first:border-t-0">
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-bold text-gray-800">SQL practice</span>
            <span className="block text-[11px] text-gray-500 leading-snug">500 questions on ATP tennis data, beginner to advanced · {lab.solved}/{lab.total} solved</span>
          </span>
          <span className="text-gray-300 text-lg">›</span>
        </button>
      )}
      {items.map((x) => (
        <button key={x.slug} onClick={() => nav(`/lessons/${x.slug}`)}
          className="w-full text-left flex items-center gap-3 py-2.5 border-t border-gray-100 first:border-t-0">
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-bold text-gray-800">{x.title}</span>
            <span className="block text-[11px] text-gray-500 leading-snug">{x.about}</span>
          </span>
          <span className="text-gray-300 text-lg">›</span>
        </button>
      ))}
    </div>
  )
}
