import { useEffect, useState } from 'react'

/**
 * The app's own "are you sure?" box, in place of the browser's confirm():
 *
 *   if (!(await ask('Delete this expense?'))) return
 *
 * ask() resolves true for the action button, false for Cancel, a tap
 * outside or Escape. The action button is named after the question's
 * first word ("Delete", "Remove", "Sign out"...) and is red when it
 * removes something. <ConfirmHost /> is mounted once, in App.
 */
let show = null

const VERB = /^(delete all \d+|delete|remove|forget|disconnect|stop|sign out|set off)\b/i
const DANGER = /^(delete|remove|forget|disconnect|stop)/i

export function ask(message, { ok, danger } = {}) {
  if (!show) return Promise.resolve(window.confirm(message))     // not mounted yet
  const verb = String(message).match(VERB)?.[0]
  return new Promise((resolve) => show({
    message: String(message),
    ok: ok || (verb ? verb[0].toUpperCase() + verb.slice(1).toLowerCase() : 'OK'),
    danger: danger ?? DANGER.test(String(message)),
    resolve,
  }))
}

export default function ConfirmHost() {
  const [q, setQ] = useState(null)
  useEffect(() => { show = setQ; return () => { show = null } }, [])
  useEffect(() => {
    if (!q) return undefined
    const onKey = (e) => { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [q])
  if (!q) return null
  function done(v) { q.resolve(v); setQ(null) }
  return (
    <div className="fixed inset-0 bg-field-950/70 flex items-center justify-center z-[70] px-6" onClick={() => done(false)}>
      <div role="alertdialog" aria-modal="true" className="card w-full max-w-sm p-4" onClick={(e) => e.stopPropagation()}>
        <p className="text-sm text-gray-900 leading-snug whitespace-pre-line break-words">{q.message}</p>
        <div className="flex gap-2 mt-4">
          <button type="button" onClick={() => done(false)}
            className="flex-1 py-2.5 text-xs font-bold border border-amber-200 bg-white text-gray-600 active:scale-[0.98]">Cancel</button>
          <button type="button" autoFocus onClick={() => done(true)}
            className={`flex-1 py-2.5 text-xs font-black text-white active:scale-[0.98] ${q.danger ? 'bg-red-600' : 'bg-brand-500'}`}>{q.ok}</button>
        </div>
      </div>
    </div>
  )
}
