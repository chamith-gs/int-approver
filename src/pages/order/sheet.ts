import { APP_ID } from '../../config.ts'
import type { OrderFull, OrderItem, OrderSave } from '../../types.ts'
import { $, esc, fmt2, qs, qsa } from '../../ui.ts'
import { PRODUCTS, amsFor, stockFor, todayISO } from './data.ts'
import type { ProductRef } from './data.ts'

/* The editable order sheet: header fields, product rows, calculations, autocomplete. */

const SHIPPING_TERMS = ['FOB', 'EXW', 'FCA']
const val = (id: string) => $<HTMLInputElement | HTMLSelectElement>(id)
export const getTerm = () => val('incoTerm').value
export const getCurrency = () => val('currency').value
export const hasShipping = () => SHIPPING_TERMS.includes(getTerm())

let dirtyCb: () => void = () => {}
let quiet = 0                                   // >0 while we fill the sheet ourselves (not a user edit)
const markDirty = () => { if (!quiet) dirtyCb() }

/* ---------- header helpers ---------- */
function updatePaymentUI() { $('ttDaysWrap').style.display = val('paymentMethod').value === 'L/C' ? '' : 'none' }
function updateOnHandHeader() { const d = val('orderDate').value; $('onHandTh').textContent = d ? 'On Hand Balance at ' + d : 'On Hand Balance' }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
function syncMonthFromDate() { const m = Number(val('orderDate').value.split('-')[1]); if (m) val('month').value = MONTHS[m - 1] || '' }
export function updateTermUI() {
  const term = getTerm(), cur = getCurrency(), ship = hasShipping()
  $('productTable').classList.toggle('show-ship', ship)
  $('priceTh').textContent = `${term} (${cur})`; $('shipTh').textContent = `Shipping (${cur})`
  $('totalTh').textContent = ship ? `Total ((${term}+Shipping)×Qty) ${cur}` : `Total (${term}×Qty) ${cur}`
  $('totalLabel').textContent = `Total Order Value (${cur})`
  qsa<HTMLTableRowElement>('#productBody tr').forEach(recalcRow)
  recalcTotal()
}

/* ---------- rows ---------- */
export const autoGrow = (el: HTMLElement) => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' }
export const growAll = () => qsa<HTMLTextAreaElement>('#productBody textarea').forEach(autoGrow)

const cellEl = <T extends HTMLElement = HTMLInputElement>(tr: ParentNode, sel: string) => qs<T>(sel, tr)
const numOf = (el: HTMLInputElement) => { const v = parseFloat(el.value); return Number.isFinite(v) ? v : 0 }
const nz = (x: string | null | undefined): number | null => (x === '' || x == null || !Number.isFinite(+x)) ? null : +x

export function addRow(data: { code?: string | null; description?: string | null; packs?: string | null } = {}): HTMLTableRowElement {
  const tr = document.createElement('tr')
  tr.innerHTML = `
    <td class="c-code" data-label="Product Code"><input type="text" class="code-input" autocomplete="off" placeholder="code"></td>
    <td class="c-desc" data-label="Description"><textarea class="desc-input" rows="1" placeholder="description"></textarea></td>
    <td class="c-packs" data-label="Packs"><textarea class="packs-input" rows="1"></textarea></td>
    <td class="num c-price price-td" data-label="Price"><input type="number" step="0.01" class="cif-input num"></td>
    <td class="num c-ship ship-col" data-label="Shipping"><input type="number" step="0.01" class="ship-input num"></td>
    <td class="num c-onhand" data-label="On Hand"><input type="text" class="onhand-input num" readonly tabindex="-1" title="From the uploaded stock; cannot be edited"></td>
    <td class="num c-sdq" data-label="SDQ"><input type="text" class="sdq-input num"></td>
    <td class="num c-qty" data-label="Qty"><input type="number" step="1" class="qty-input num"></td>
    <td class="calc total-cell c-total" data-label="Total">—</td>
    <td class="num c-ams" data-label="AMS"><input type="text" class="ams-input num" readonly tabindex="-1" title="From the uploaded AMS; cannot be edited"></td>
    <td class="num c-pams" data-label="Projected AMS"><input type="number" step="0.01" min="0" class="pams-input num"></td>
    <td class="calc dur-cell c-dur" data-label="Stock Duration">—</td>
    <td class="c-free" data-label="Free Goods"><textarea class="free-goods-input" rows="1"></textarea></td>
    <td class="c-urg" data-label="Urgency">
      <select class="shipment-input"><option value="">—</option><option>Immediate</option><option>Urgent</option><option>Normal</option><option>Low</option><option>On Hold</option><option value="__date__">Pick a date…</option></select>
      <input type="date" class="shipment-date" style="display:none;width:100%;margin-top:4px;font-size:11px">
    </td>
    <td class="c-eta" data-label="ETA"><input type="date" class="eta-input"></td>
    <td class="c-del"><button class="del-btn" type="button" title="Remove row">×</button></td>`
  $('productBody').appendChild(tr)
  tr.querySelectorAll('textarea').forEach(t => t.addEventListener('input', () => autoGrow(t)))
  wireAutocomplete(tr, 'code'); wireAutocomplete(tr, 'desc')
  tr.querySelectorAll('input, textarea, select').forEach(el => el.addEventListener('input', () => { recalcRow(tr); recalcTotal(); markDirty() }))
  cellEl(tr, '.del-btn').addEventListener('click', () => { tr.remove(); if (!document.querySelector('#productBody tr')) addRow(); recalcTotal(); markDirty() })
  cellEl<HTMLSelectElement>(tr, '.shipment-input').addEventListener('change', e => {
    const d = cellEl(tr, '.shipment-date')
    if ((e.target as HTMLSelectElement).value === '__date__') { d.style.display = 'block'; d.focus() } else { d.style.display = 'none'; d.value = '' }
  })
  if (data.code) cellEl(tr, '.code-input').value = data.code
  if (data.description) { const d = cellEl<HTMLTextAreaElement>(tr, '.desc-input'); d.value = data.description; autoGrow(d) }
  if (data.packs) cellEl<HTMLTextAreaElement>(tr, '.packs-input').value = data.packs
  tr.querySelectorAll('textarea').forEach(autoGrow)
  updateTermUI()
  return tr
}

export function recalcRow(tr: HTMLTableRowElement) {
  const price = numOf(cellEl(tr, '.cif-input')), qty = numOf(cellEl(tr, '.qty-input'))
  const ship = hasShipping() ? numOf(cellEl(tr, '.ship-input')) : 0
  const onhand = numOf(cellEl(tr, '.onhand-input')), sdq = numOf(cellEl(tr, '.sdq-input')), ams = numOf(cellEl(tr, '.ams-input'))
  const hasTotal = cellEl(tr, '.cif-input').value !== '' && cellEl(tr, '.qty-input').value !== ''
  cellEl(tr, '.total-cell').textContent = hasTotal ? fmt2((price + ship) * qty) : '—'
  const pams = numOf(cellEl(tr, '.pams-input')), dur = cellEl(tr, '.dur-cell')
  const d1 = ams > 0 ? fmt2((sdq + onhand) / ams) : 'N/A'
  tr.dataset.d1 = ams > 0 ? String((sdq + onhand) / ams) : ''
  /* both numbers when Projected AMS is filled in: "AMS-based | Projected-based"; the projected part stays empty otherwise */
  dur.innerHTML = pams > 0 ? `<span class="d1">${d1}</span> | <span class="d2">${fmt2((sdq + onhand) / pams)}</span>` : d1
}
export function recalcTotal() {
  let sum = 0
  qsa('#productBody tr:not(.removed) .total-cell').forEach(td => { const v = parseFloat(td.textContent || ''); if (Number.isFinite(v)) sum += v })
  $('totalOrderValue').textContent = fmt2(sum)
}

/* ---------- product autocomplete ---------- */
const acList = document.createElement('div'); acList.className = 'ac-list'; document.body.appendChild(acList)
let ac: { input: HTMLInputElement | null; tr: HTMLTableRowElement | null; matches: ProductRef[]; idx: number } = { input: null, tr: null, matches: [], idx: -1 }
const acClose = () => { acList.style.display = 'none'; acList.innerHTML = ''; ac.idx = -1 }
function acPosition() {
  if (!ac.input) return
  const r = ac.input.getBoundingClientRect()
  acList.style.left = r.left + 'px'; acList.style.top = (r.bottom + 4) + 'px'; acList.style.width = Math.max(r.width, 320) + 'px'
}
function acShow(input: HTMLInputElement, tr: HTMLTableRowElement, kind: 'code' | 'desc') {
  const q = input.value.trim().toLowerCase()
  ac = { input, tr, matches: [], idx: -1 }
  if (q.length < 2) return acClose()
  const f = kind === 'code' ? 'cl' : 'dl', m: ProductRef[] = []
  for (const p of PRODUCTS) { if (p[f].includes(q)) { m.push(p); if (m.length >= 50) break } }
  if (!m.length) return acClose()
  ac.matches = m
  acList.innerHTML = m.map((p, i) => `<div data-idx="${i}"><span class="code">${esc(p.code)}</span><span class="desc">${esc(p.description)}</span><span class="packs">${esc(p.packs)}</span></div>`).join('')
  acList.style.display = 'block'; acPosition()
}
/** CIF autofill: only when the order's INCO term is CIF and the product's CIF is in the order currency; the price stays editable */
function applyCif(tr: HTMLTableRowElement, p: ProductRef) {
  if (getTerm() !== 'CIF' || p.cif == null || p.cif_currency !== getCurrency()) return
  const el = cellEl(tr, '.cif-input'); el.value = String(p.cif); el.title = `CIF on file: ${p.cif} ${p.cif_currency}`
}
export function applyAms(tr: HTMLTableRowElement, code: string) {
  const el = cellEl(tr, '.ams-input'), e = amsFor(code)
  if (e) { el.value = String(e.avg); el.title = e.title } else el.title = 'No AMS found for this product'
}
export function applyStock(tr: HTMLTableRowElement, code: string) {
  const el = cellEl(tr, '.onhand-input'), e = stockFor(code)
  if (e) { el.value = String(e.qty); el.title = e.title }
}
function acPick(i: number) {
  const p = ac.matches[i], tr = ac.tr; if (!p || !tr) return
  cellEl(tr, '.code-input').value = p.code
  const d = cellEl<HTMLTextAreaElement>(tr, '.desc-input'); d.value = p.description; autoGrow(d)
  cellEl<HTMLTextAreaElement>(tr, '.packs-input').value = p.packs
  applyAms(tr, p.code); applyStock(tr, p.code)
  tr.querySelectorAll('textarea').forEach(autoGrow)
  applyCif(tr, p)
  acClose(); recalcRow(tr); recalcTotal(); markDirty()
}
function wireAutocomplete(tr: HTMLTableRowElement, kind: 'code' | 'desc') {
  const input = cellEl(tr, '.' + kind + '-input') as HTMLInputElement
  input.addEventListener('input', () => acShow(input, tr, kind))
  input.addEventListener('focus', () => { if (input.value) acShow(input, tr, kind) })
  input.addEventListener('keydown', e => {
    if (ac.input !== input || acList.style.display === 'none') return
    const items = acList.querySelectorAll('div'); if (!items.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      ac.idx = e.key === 'ArrowDown' ? Math.min(ac.idx + 1, items.length - 1) : Math.max(ac.idx - 1, 0)
      items.forEach((d, i) => d.classList.toggle('active', i === ac.idx))
      items[ac.idx].scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' && ac.idx >= 0) { e.preventDefault(); acPick(ac.idx) }
    else if (e.key === 'Escape') acClose()
  })
}
acList.addEventListener('mousedown', e => { const d = (e.target as HTMLElement).closest<HTMLElement>('[data-idx]'); if (d) { e.preventDefault(); acPick(Number(d.dataset.idx)) } })
document.addEventListener('mousedown', e => { if (acList.style.display === 'block' && !acList.contains(e.target as Node) && e.target !== ac.input) acClose() })
window.addEventListener('scroll', () => { if (acList.style.display === 'block') acPosition() }, true)

/* ---------- read / write the whole sheet ---------- */
export function collect(): OrderSave {
  const items: OrderItem[] = qsa<HTMLTableRowElement>('#productBody tr:not(.removed)').map(tr => {
    const sel = cellEl<HTMLSelectElement>(tr, '.shipment-input').value
    const v = (s: string) => (cellEl(tr, s) as HTMLInputElement).value
    return {
      id: tr.dataset.id ? Number(tr.dataset.id) : undefined,     // existing rows keep their id, so Regulatory's flags stay attached
      product_code: v('.code-input').trim(), description: v('.desc-input').trim(), packs: v('.packs-input'),
      price: nz(v('.cif-input')), shipping: hasShipping() ? nz(v('.ship-input')) : null, on_hand: nz(v('.onhand-input')),
      sdq: nz(v('.sdq-input')), quantity: nz(v('.qty-input')), total: nz(cellEl(tr, '.total-cell').textContent),
      ams: nz(v('.ams-input')), projected_ams: nz(v('.pams-input')), stock_duration: nz(tr.dataset.d1), free_goods: v('.free-goods-input'),
      urgency: sel === '__date__' ? v('.shipment-date') : sel, eta: v('.eta-input'),
    }
  }).filter(i => i.product_code || i.description)
  const lc = val('paymentMethod').value === 'L/C'
  return {
    app_id: APP_ID, items,
    header: {
      supplier: val('supplier').value, order_date: val('orderDate').value, month: val('month').value, order_ref: val('orderRef').value,
      inco_term: getTerm(), currency: getCurrency(), payment_method: val('paymentMethod').value, credit_days: lc ? nz(val('ttDays').value) : null,
      shipping_method: val('shippingMethod').value, market: val('market').value, notes: val('notes').value,
      total_value: parseFloat($('totalOrderValue').textContent || '') || 0,   // informational; the server recomputes it
    },
  }
}

export function fill(o: Partial<OrderFull>) {
  quiet++
  try {
    const s = (id: string, x: unknown) => { val(id).value = x == null ? '' : String(x) }
    s('supplier', o.supplier); s('orderDate', o.order_date || todayISO()); s('month', o.month); s('orderRef', o.order_ref)
    s('incoTerm', o.inco_term || 'CIF'); s('currency', o.currency || 'USD'); s('paymentMethod', o.payment_method || 'L/C'); s('ttDays', o.credit_days)
    s('shippingMethod', o.shipping_method || 'Air freight'); s('market', o.market || 'Tender Market'); s('notes', o.notes)
    if (!o.month) syncMonthFromDate()
    updatePaymentUI(); $('productBody').innerHTML = ''
    for (const it of (o.items && o.items.length ? o.items : [{} as OrderItem])) {
      const tr = addRow({ code: it.product_code, description: it.description, packs: it.packs })
      const set = (sel: string, x: unknown) => { cellEl(tr, sel).value = x == null ? '' : String(x) }
      set('.cif-input', it.price); set('.ship-input', it.shipping); set('.onhand-input', it.on_hand); set('.sdq-input', it.sdq); set('.qty-input', it.quantity)
      set('.ams-input', it.ams); set('.pams-input', it.projected_ams); set('.free-goods-input', it.free_goods); set('.eta-input', it.eta)
      tr.querySelectorAll('textarea').forEach(autoGrow)
      if (it.id) tr.dataset.id = String(it.id)
      if (it.reg_flag_no) {                                           // flagged by Regulatory: red *n, and the row cannot be deleted
        cellEl<HTMLElement>(tr, '.c-code').insertAdjacentHTML('afterbegin', `<span class="flag-mark" title="Flagged by Regulatory">*${it.reg_flag_no}</span>`)
        cellEl<HTMLElement>(tr, '.del-btn').style.visibility = 'hidden'
      }
      if (it.removed) {                                               // removed by the preparer after the flag: kept for the record, struck through, not counted or printed
        tr.classList.add('removed')
        tr.querySelectorAll<HTMLInputElement>('input, textarea, select, button').forEach(x => { x.disabled = true })
        cellEl<HTMLElement>(tr, '.c-code').insertAdjacentHTML('beforeend', '<span class="rm-tag">removed</span>')
        cellEl<HTMLElement>(tr, '.total-cell').textContent = '—'
      }
      const sel = cellEl<HTMLSelectElement>(tr, '.shipment-input'), u = it.urgency || ''
      if ([...sel.options].some(op => op.value === u)) sel.value = u
      else if (u) { sel.value = '__date__'; const d = cellEl(tr, '.shipment-date'); d.style.display = 'block'; d.value = u }
    }
    updateTermUI(); updateOnHandHeader(); recalcTotal()
  } finally { quiet-- }
}

/** After a stock/AMS upload: refresh the figures of rows that were already filled in. */
export function reapplyReference() {
  qsa<HTMLTableRowElement>('#productBody tr').forEach(tr => {
    const code = cellEl(tr, '.code-input').value; if (!code) return
    applyAms(tr, code); applyStock(tr, code); recalcRow(tr)
  })
  recalcTotal()
}

/* ---------- CSV export of the sheet (as before) ---------- */
const csvEscape = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
export function exportCSV() {
  const term = getTerm(), cur = getCurrency(), ship = hasShipping(), pay = val('paymentMethod').value
  const rows: string[][] = [['INTERNAL PURCHASE ORDER'], [], ['Supplier', val('supplier').value], ['Month', val('month').value], ['Order Ref No', val('orderRef').value], ['Date', val('orderDate').value],
    ['INCO Terms', term], ['Currency', cur], ['Payment Method', pay + (pay === 'L/C' && val('ttDays').value ? ' [' + val('ttDays').value + ' days]' : '')], ['Shipping Method', val('shippingMethod').value], ['Market', val('market').value], []]
  const head = ['Product Code', 'Description', 'Packs', `${term} (${cur})`]
  if (ship) head.push(`Shipping (${cur})`)
  head.push('On Hand', 'SDQ', 'Qty', $('totalTh').textContent || '', 'AMS', 'Projected AMS', 'Stock Duration (AMS)', 'Stock Duration (Projected)', 'Free Goods', 'Urgency', 'ETA')
  rows.push(head)
  qsa<HTMLTableRowElement>('#productBody tr:not(.removed)').forEach(tr => {
    const sel = cellEl<HTMLSelectElement>(tr, '.shipment-input').value
    const g = (s: string) => (cellEl(tr, s) as HTMLInputElement).value
    const urg = sel === '__date__' ? g('.shipment-date') : sel
    const total = cellEl(tr, '.total-cell').textContent || ''
    const r = [g('.code-input'), g('.desc-input'), g('.packs-input'), g('.cif-input')]
    if (ship) r.push(g('.ship-input'))
    r.push(g('.onhand-input'), g('.sdq-input'), g('.qty-input'), total === '—' ? '' : total, g('.ams-input'), g('.pams-input'), cellEl(tr, '.dur-cell .d1')?.textContent ?? (cellEl(tr, '.dur-cell').textContent || ''), cellEl(tr, '.dur-cell .d2')?.textContent || '', g('.free-goods-input'), urg, g('.eta-input'))
    rows.push(r)
  })
  rows.push([], ['Notes', val('notes').value], [], [`Total Order Value (${cur})`, $('totalOrderValue').textContent || ''])
  const csv = rows.map(r => r.map(csvEscape).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }))
  const a = document.createElement('a'); a.href = url
  a.download = `PurchaseOrder_${val('orderRef').value || 'purchase-order'}_${todayISO()}.csv`; a.click()
  URL.revokeObjectURL(url)
}

export function initSheet(onDirty: () => void) {
  dirtyCb = onDirty
  val('orderDate').addEventListener('input', () => { updateOnHandHeader(); syncMonthFromDate() })
  val('incoTerm').addEventListener('change', updateTermUI)
  val('currency').addEventListener('change', updateTermUI)
  val('paymentMethod').addEventListener('change', updatePaymentUI)
  for (const id of ['supplier', 'orderDate', 'month', 'orderRef', 'incoTerm', 'currency', 'paymentMethod', 'ttDays', 'shippingMethod', 'market', 'notes'])
    val(id).addEventListener('input', markDirty)
  window.addEventListener('resize', growAll); window.addEventListener('beforeprint', growAll)
}
