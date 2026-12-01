import '../../styles/exports.css'
import { Api, ApiError } from '../../api.ts'
import { goHome, logout, ss, startIdleWatch } from '../../auth.ts'
import { pushUnsubscribe } from '../../notifications.ts'
import { $, debounce, openProfile, roleLabel, toast } from '../../ui.ts'
import type { ExportItemRow, ExportOrderRow, ExportParams, ExportPrintOrder, User } from '../../types.ts'
import type { Meta } from './xlsx.ts'

const EXPORT_ROLES = ['executive_finance', 'manager_finance', 'director_finance', 'super_admin']
const SUMMARY_PAGE = 1000, PRINT_PAGE = 50, PRINT_PER_FILE = 100, PRINT_MAX = 500
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
let me: User, cancelled = false, running = false

const el = <T extends HTMLElement>(id: string) => $<T>(id)
const kind = () => (document.querySelector<HTMLInputElement>('input[name=exKind]:checked')?.value || 'summary') as 'summary' | 'print'
const today = () => new Date().toLocaleDateString('en-CA')
const monthStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString('en-CA') }
const filters = () => ({ from: el<HTMLInputElement>('exFrom').value, to: el<HTMLInputElement>('exTo').value, status: el<HTMLSelectElement>('exStatus').value || undefined, order_ref: el<HTMLInputElement>('exRef').value.trim() || undefined })
const setMsg = (t: string, k = '') => { const m = el('exMsg'); m.textContent = t; m.className = 'ex-msg ' + k }
const setBar = (f: number) => { el('exBar').style.width = Math.round(Math.min(1, Math.max(0, f)) * 100) + '%' }
const params = (extra: Partial<ExportParams>): ExportParams => ({ kind: kind(), scope: kind() === 'summary' ? (el<HTMLSelectElement>('exScope').value as 'orders' | 'items') : undefined, ...filters(), page: 1, page_size: 1, ...extra })

/* how many rows will this export contain? (asked from the server, which also enforces the limits) */
let countSeq = 0
async function refreshCount() {
  const my = ++countSeq, box = el('exCount'), go = el<HTMLButtonElement>('exGo')
  const f = filters()
  if (!f.from || !f.to) { box.textContent = 'Choose the order date range.'; box.className = 'ex-count'; go.disabled = true; return }
  try {
    const r = await Api.exportOrders(params({ page_size: 1 }))
    if (my !== countSeq) return
    const unit = kind() === 'print' ? 'order' : (el<HTMLSelectElement>('exScope').value === 'items' ? 'product line' : 'order')
    const tooMany = kind() === 'print' && r.total > PRINT_MAX
    box.textContent = tooMany ? `${r.total} orders match. The print-style workbook is limited to ${PRINT_MAX} orders. Narrow the dates or add a filter.`
      : `${r.total.toLocaleString()} ${unit}${r.total === 1 ? '' : 's'} will be exported.`
    box.className = 'ex-count' + (tooMany ? ' bad' : ''); go.disabled = r.total === 0 || tooMany
  } catch (e) {
    if (my !== countSeq) return
    box.textContent = (e as Error).message; box.className = 'ex-count bad'; go.disabled = true
  }
}

function offer(files: { name: string; blob: Blob }[]) {
  const host = el('exFiles'); host.innerHTML = ''
  files.forEach((f, i) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(f.blob); a.download = f.name; a.textContent = '⬇ ' + f.name; host.appendChild(a)
    if (i === 0) a.click()
  })
}

async function run() {
  if (running) return
  const f = filters(), k = kind()
  running = true; cancelled = false
  el<HTMLButtonElement>('exGo').disabled = true; el('exCancel').hidden = false; el('exProg').hidden = false; el('exFiles').innerHTML = ''; setBar(0)
  const meta: Meta = { from: f.from, to: f.to, status: f.status, order_ref: f.order_ref, by: `${me.name} (${me.emp})`, scope: k === 'summary' ? (el<HTMLSelectElement>('exScope').value as 'orders' | 'items') : undefined }
  const range = `${f.from}_to_${f.to}`
  try {
    setMsg('Loading Excel library…')
    const X = (await import('exceljs')).default
    const xl = await import('./xlsx.ts')
    if (k === 'summary') {
      const rows: (ExportOrderRow | ExportItemRow)[] = []
      let page = 1, pages = 1
      do {
        if (cancelled) throw new Error('Cancelled')
        const r = await Api.exportOrders(params({ page, page_size: SUMMARY_PAGE }))
        rows.push(...(r.rows || [])); pages = r.total_pages; setBar(page / pages * 0.8); setMsg(`Fetched ${rows.length.toLocaleString()} of ${r.total.toLocaleString()} rows…`)
      } while (++page <= pages)
      setMsg('Building the workbook…'); await new Promise(r => setTimeout(r))
      const wb = xl.buildSummary(X, rows, meta)
      const buf = await wb.xlsx.writeBuffer(); setBar(1)
      offer([{ name: `PO-summary-${meta.scope}_${range}.xlsx`, blob: new Blob([buf], { type: XLSX }) }])
      setMsg(`Done. ${rows.length.toLocaleString()} row${rows.length === 1 ? '' : 's'} exported.`, 'ok')
    } else {
      const orders: ExportPrintOrder[] = []
      let page = 1, pages = 1, total = 0
      do {
        if (cancelled) throw new Error('Cancelled')
        const r = await Api.exportOrders(params({ page, page_size: PRINT_PAGE }))
        const pool = r.signatures || {}
        for (const o of r.orders || []) {          // the server sends each distinct signature once; put the pictures back
          const rec = o as unknown as Record<string, string | null>
          for (const s of ['prepared_sig', 'reviewed_sig', 'approved_sig', 'regulatory_reg_sig', 'regulatory_imp_sig']) if (rec[s]) rec[s] = pool[rec[s] as string] || null
          orders.push(o)
        }
        pages = r.total_pages; total = r.total; setBar(page / pages * 0.4); setMsg(`Fetched ${orders.length} of ${total} orders…`)
      } while (++page <= pages)
      if (total > PRINT_MAX) throw new Error(`Too many orders (${total}). The limit is ${PRINT_MAX}.`)
      const parts = Math.ceil(orders.length / PRINT_PER_FILE), files: { name: string; blob: Blob }[] = []
      for (let p = 0; p < parts; p++) {
        if (cancelled) throw new Error('Cancelled')
        const chunk = orders.slice(p * PRINT_PER_FILE, (p + 1) * PRINT_PER_FILE)
        const wb = await xl.buildPrint(X, chunk, meta, n => { setBar(0.4 + (p + n / chunk.length) / parts * 0.6); setMsg(`Building file ${p + 1} of ${parts}: sheet ${n} of ${chunk.length}…`) })
        const buf = await wb.xlsx.writeBuffer()
        files.push({ name: `PO-print_${range}${parts > 1 ? `_part${p + 1}of${parts}` : ''}.xlsx`, blob: new Blob([buf], { type: XLSX }) })
      }
      setBar(1); offer(files)
      setMsg(`Done. ${orders.length} order${orders.length === 1 ? '' : 's'} in ${files.length} file${files.length > 1 ? 's' : ''}.${files.length > 1 ? ' If a file did not download, use its button below.' : ''}`, 'ok')
    }
  } catch (e) {
    setMsg((e as Error).message === 'Cancelled' ? 'Cancelled.' : (e as Error).message, 'err'); setBar(0)
  } finally {
    running = false; el('exCancel').hidden = true; void refreshCount()
  }
}

async function boot() {
  const m = await Api.me(); me = m.user
  if (m.user.must_change_password || !EXPORT_ROLES.includes(me.role)) return goHome()
  el('who').textContent = `${me.name} · ${roleLabel(me.role)}`
  el<HTMLInputElement>('exFrom').value = monthStart(); el<HTMLInputElement>('exTo').value = today()
  const again = debounce(() => void refreshCount(), 300)
  for (const id of ['exFrom', 'exTo', 'exStatus', 'exScope']) el(id).addEventListener('change', again)
  el('exRef').addEventListener('input', again)
  document.querySelectorAll('input[name=exKind]').forEach(r => r.addEventListener('change', again))
  el('exGo').onclick = () => void run()
  el('exCancel').onclick = () => { cancelled = true }
  el('bBack').onclick = goHome
  el('bOut').onclick = () => { void pushUnsubscribe().finally(() => logout()) }
  el('bProfile').onclick = () => openProfile({ me, onSaved: u => { el('who').textContent = `${u.name} · ${roleLabel(u.role)}` } })
  await refreshCount()
}

startIdleWatch()
if (!ss.get('po_jwt')) goHome()
else boot().catch(e => { if (e instanceof ApiError && e.status !== 0) return; toast((e as Error).message, true) })
