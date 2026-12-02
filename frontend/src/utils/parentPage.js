// The page a page sits under - where "back" leads when the app was opened
// straight onto it (a restored last page, a notification, a refresh) and
// there is nothing behind it in the history. See RememberPage.
const RULES = [
  [/^\/groups\/(new|monthly)$/, () => '/groups'],
  [/^\/groups\/[^/]+\/(edit|ledger)$/, (p) => p.replace(/\/(edit|ledger)$/, '')],
  [/^\/groups\/[^/]+$/, () => '/groups'],
  [/^\/master\//, () => '/groups'],
  [/^\/(discuss|notes)\/[^/]+$/, () => '/discuss'],
  [/^\/credit-cards\/card\//, () => '/loans?tab=cards'],
  [/^\/1x$/, () => '/my-bets'],
  [/^\/my-bets$/, () => '/betting'],
  [/^\/(betting|football)\/[^/]+/, () => '/betting'],
  [/^\/tennis\/news\/[^/]+$/, () => '/tennis/news'],
  [/^\/recipes\//, () => '/recommend?tab=recipes'],
  [/^\/(places|food|drinks)\//, () => '/recommend'],
  [/^\/insights$/, () => '/ml-analysis'],
]

export function parentPage(path) {
  const p = path.split('?')[0].replace(/\/+$/, '') || '/'
  if (p === '/') return null
  for (const [re, to] of RULES) if (re.test(p)) return to(p)
  return '/'
}

/** Every page above `path`, top first: /groups/12/edit -> ['/', '/groups', '/groups/12'] */
export function pagesAbove(path) {
  const out = []
  for (let p = parentPage(path); p && out.length < 6; p = parentPage(p)) out.unshift(p)
  return out
}
