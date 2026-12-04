/** A regulatory note is plain text in the existing note field: "<text> · Registration expiry: 30 Jun 2027 · Import License expiry: 12 Aug 2027".
 *  These two helpers build it from the form and read it back, so nothing on the server changes. */
export interface MarkNote { text: string; reg: boolean; regDate: string; imp: boolean; impDate: string }
export const blankMark = (): MarkNote => ({ text: '', reg: false, regDate: '', imp: false, impDate: '' })

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const REG = 'Registration expiry: ', IMP = 'Import License expiry: '
/** 2027-06-30 → 30 Jun 2027 */
export const fmtDate = (iso: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); if (!m) return iso
  return `${Number(m[3])} ${MON[Number(m[2]) - 1] || m[2]} ${m[1]}`
}
/** 30 Jun 2027 → 2027-06-30 ('' when it is not in that form) */
const toIso = (txt: string): string => {
  const m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(txt.trim()); if (!m) return ''
  const mi = MON.indexOf(m[2]); if (mi < 0) return ''
  return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
}
export function composeNote(m: MarkNote): string {
  const parts = [m.text.trim()]
  if (m.reg && m.regDate) parts.push(REG + fmtDate(m.regDate))
  if (m.imp && m.impDate) parts.push(IMP + fmtDate(m.impDate))
  return parts.filter(Boolean).join(' · ')
}
export function parseNote(note: string): MarkNote {
  const m = blankMark(); const parts = String(note || '').split(' · ')
  for (;;) {
    const last = parts[parts.length - 1] || ''
    if (parts.length > 1 && last.startsWith(IMP) && !m.imp && toIso(last.slice(IMP.length))) { m.imp = true; m.impDate = toIso(last.slice(IMP.length)); parts.pop() }
    else if (parts.length > 1 && last.startsWith(REG) && !m.reg && toIso(last.slice(REG.length))) { m.reg = true; m.regDate = toIso(last.slice(REG.length)); parts.pop() }
    else break
  }
  m.text = parts.join(' · '); return m
}
/** null when fine, otherwise what is wrong */
export function checkMark(m: MarkNote): string | null {
  if (!m.text.trim()) return 'Every marked product needs a note.'
  if (m.reg && !m.regDate) return 'Pick the Registration expiry date.'
  if (m.imp && !m.impDate) return 'Pick the Import License expiry date.'
  if (composeNote(m).length > 500) return 'That note is too long. Shorten it.'
  return null
}
