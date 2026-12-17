import type { OrderItem, RegInfo } from './types.ts'

/* Optional per-product details typed by Regulatory: brand, NMRA no., COR (registration) and Import License numbers with validity dates. */

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)

export const REG_FIELDS: (keyof RegInfo)[] = ['brand', 'nmra', 'cor_no', 'cor_from', 'cor_to', 'il_no', 'il_from', 'il_to']

export function parseInfo(raw: string | null | undefined): RegInfo | null {
  if (!raw) return null
  try { const o = JSON.parse(raw); return o && typeof o === 'object' ? (o as RegInfo) : null } catch { return null }
}
export const hasInfo = (i: RegInfo | null | undefined): i is RegInfo => !!i && REG_FIELDS.some(k => !!i[k])

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** 2027-05-12 → 12-May-2027 */
export const niceDate = (d: string | null | undefined) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${Number(m[3])}-${MON[Number(m[2]) - 1]}-${m[1]}` : (d || '') }
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** A licence that runs out before the goods are due (ETA, or today when there is no ETA) */
export function warnings(info: RegInfo | null, eta: string | null | undefined, today = todayStr()): string[] {
  if (!info) return []
  const ref = eta || today, label = eta ? `ETA ${niceDate(eta)}` : 'today'
  const w: string[] = []
  if (info.cor_to && info.cor_to < ref) w.push(`Registration (COR) valid to ${niceDate(info.cor_to)} is before ${label}`)
  if (info.il_to && info.il_to < ref) w.push(`Import License valid to ${niceDate(info.il_to)} is before ${label}`)
  return w
}

/** Read-only table of every product row that has details, with red warnings. '' when none. */
export function detailsHtml(items: OrderItem[], today?: string): string {
  const rows = items.filter(i => !i.removed).map(i => ({ i, info: parseInfo(i.reg_info) })).filter(r => hasInfo(r.info))
  if (!rows.length) return ''
  const td = (v: string | undefined) => `<td>${esc(v || '')}</td>`
  return `<div class="reg-det"><div class="rd-h">Regulatory product details</div><table><thead><tr><th rowspan="2">Product</th><th rowspan="2">Brand Name</th><th rowspan="2">#NMRA</th><th colspan="3">COR</th><th colspan="3">Import License</th></tr>
    <tr><th>#Reg</th><th>Valid from</th><th>Valid to</th><th>License no</th><th>Valid from</th><th>Valid to</th></tr></thead><tbody>${rows.map(({ i, info }) => {
    const x = info as RegInfo, w = warnings(x, i.eta, today)
    return `<tr><td>${esc(i.product_code || '')}</td>${td(x.brand)}${td(x.nmra)}${td(x.cor_no)}${td(niceDate(x.cor_from))}<td class="${x.cor_to && w.some(s => s.startsWith('Registration')) ? 'bad' : ''}">${esc(niceDate(x.cor_to))}</td>${td(x.il_no)}${td(niceDate(x.il_from))}<td class="${x.il_to && w.some(s => s.startsWith('Import')) ? 'bad' : ''}">${esc(niceDate(x.il_to))}</td></tr>${w.length ? `<tr class="warn"><td colspan="9">⚠ ${w.map(esc).join(' · ')}</td></tr>` : ''}`
  }).join('')}</tbody></table></div>`
}
