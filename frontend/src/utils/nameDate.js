/** A group named for its day ("27 oct 26", "05 Jun 26", "17 November 2026")
 *  as "2026-10-27"; null for any other name. Such a group sits in the
 *  history on that day - the day people know it by. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
export function nameDate(name) {
  const m = /^\s*(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{2}|\d{4})\s*$/i.exec(name || '')
  const mon = m && MONTHS.indexOf(m[2].toLowerCase())
  if (!m || mon < 0) return null
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  return `${y}-${String(mon + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
}
