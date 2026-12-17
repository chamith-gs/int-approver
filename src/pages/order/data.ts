import { Api } from '../../api.ts'
import { $, esc } from '../../ui.ts'

/* Reference data used by the sheet: products (autocomplete), AMS, stock — and the admin uploads that feed them. */

export interface ProductRef { code: string; description: string; packs: string; cl: string; dl: string; cif: number | null; cif_currency: string | null }
export let PRODUCTS: ProductRef[] = []
let AMS_MAP = new Map<string, { avg: number }>(), AMS_MONTHS: string[] = []
let STK_MAP = new Map<string, { available_qty: number }>(), STK_DATE = ''

export const keyOf = (v: unknown) => String(v == null ? '' : v).trim().toLowerCase()
export const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
export const amsFor = (code: string) => { const e = AMS_MAP.get(keyOf(code)); return e ? { avg: e.avg, title: 'Average of ' + AMS_MONTHS.join(', ') } : null }
export const stockFor = (code: string) => { const e = STK_MAP.get(keyOf(code)); return e ? { qty: e.available_qty, title: 'Available qty' + (STK_DATE ? ' as of ' + STK_DATE : '') } : null }

export async function loadProducts() {
  try {
    PRODUCTS = (await Api.products()).map(p => {
      const code = p.product_code || '', description = p.description || ''
      return { code, description, packs: p.pack || '', cl: code.toLowerCase(), dl: description.toLowerCase(), cif: p.cif ?? null, cif_currency: p.cif_currency || null }
    })
  } catch { PRODUCTS = [] }
}
export async function loadAms() {
  try {
    const j = await Api.ams()
    if (j.months?.length === 3) {
      AMS_MONTHS = j.months
      AMS_MAP = new Map((j.ams || []).map(r => [keyOf(r.part_no), { avg: r.avg }]))
      $('amsInfo').textContent = `AMS loaded: ${j.months.join(' · ')} · ${j.ams.length} parts.`
    }
  } catch { $('amsInfo').textContent = 'AMS not loaded.' }
}
export async function loadStock() {
  try {
    const j = await Api.stock()
    STK_DATE = j.stock_date || ''
    STK_MAP = new Map((j.stock || []).map(r => [keyOf(r.product_code), { available_qty: r.available_qty }]))
    $('stkInfo').textContent = `Stock: ${j.stock.length} products${STK_DATE ? ' as of ' + STK_DATE : ''}.`
  } catch { $('stkInfo').textContent = 'Stock not loaded.' }
}

/* ---------- CSV / Excel reading ---------- */
function parseCSV(text: string): string[][] {
  text = text.replace(/^﻿/, '')
  const rows: string[][] = []; let row: string[] = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c }
    else if (c === '"') q = true
    else if (c === ',') { row.push(cur); cur = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = [] }
    else cur += c
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row) }
  return rows
}
interface XlsxLib { read: (b: ArrayBuffer, o: object) => { SheetNames: string[]; Sheets: Record<string, unknown> }; utils: { sheet_to_json: (s: unknown, o: object) => unknown[][] } }
let xlsxPromise: Promise<XlsxLib> | null = null
function loadXlsx(): Promise<XlsxLib> {
  const w = window as unknown as { XLSX?: XlsxLib }
  if (w.XLSX) return Promise.resolve(w.XLSX)
  xlsxPromise ??= new Promise((ok, no) => {
    const s = document.createElement('script')
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
    s.onload = () => (w.XLSX ? ok(w.XLSX) : no(new Error('Excel reader unavailable. Save as CSV.')))
    s.onerror = () => { xlsxPromise = null; no(new Error('Excel reader unavailable. Save as CSV.')) }
    document.head.appendChild(s)
  })
  return xlsxPromise
}
async function readRows(file: File): Promise<unknown[][]> {
  if (/\.(csv|txt)$/i.test(file.name)) return parseCSV(await file.text())
  const X = await loadXlsx()
  const wb = X.read(await file.arrayBuffer(), { type: 'array' })
  return X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' })
}
const cell = (v: unknown) => String(v == null ? '' : v).trim()
const nonEmpty = (rows: unknown[][]) => rows.filter(r => r.some(c => cell(c) !== ''))
const setMsg = (id: string, text: string, kind = '') => { const m = $(id); m.textContent = text; m.className = 'pm-msg ' + kind }

/* ---------- admin modals ---------- */
const MONTH_RE = /^([A-Za-z]+)[\s_]*invoiced[\s_]*quantity$/i
const openModal = (id: string) => $(id).classList.add('show')

export function wireAdminModals(onChanged: () => void) {
  document.querySelectorAll<HTMLElement>('.modal-backdrop').forEach(m => {
    m.addEventListener('mousedown', e => { if (e.target === m) m.classList.remove('show') })
    m.querySelectorAll<HTMLElement>('[data-close]').forEach(b => { b.onclick = () => m.classList.remove('show') })
  })
  document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('.modal-backdrop.show').forEach(m => m.classList.remove('show')) })

  /* AMS */
  $('bAms').onclick = () => { setMsg('amsMsg', ''); openModal('amsModal') }
  $<HTMLInputElement>('amsFile').addEventListener('change', async e => {
    const inp = e.target as HTMLInputElement, f = inp.files?.[0]; if (!f) return
    setMsg('amsMsg', 'Reading ' + f.name + '…')
    try {
      const all = nonEmpty(await readRows(f))
      if (!all.length) throw new Error('The file is empty.')
      const head = all[0].map(cell); while (head.length && head[head.length - 1] === '') head.pop()
      const months = [1, 2, 3].map(i => (MONTH_RE.exec(head[i] || '') || [])[1])
      if (head.length !== 4 || !/^part\s*no\.?$/i.test(head[0]) || !months.every(Boolean)) throw new Error('Wrong structure. Need Part No + 3 Invoiced Quantity columns.')
      const labels = months.map(m => m.charAt(0).toUpperCase() + m.slice(1).toLowerCase())
      const rows: { part_no: string; vals: number[] }[] = []
      for (const r of all.slice(1)) {
        const part = cell(r[0]); if (!part) continue
        rows.push({ part_no: part, vals: [1, 2, 3].map(i => { const raw = r[i]; if (raw === '' || raw == null) return 0; const v = Number(String(raw).replace(/,/g, '')); return Number.isFinite(v) ? v : 0 }) })
      }
      if (!rows.length) throw new Error('No data rows.')
      setMsg('amsMsg', 'Saving ' + rows.length + ' rows…')
      await Api.amsSave(labels, rows)
      setMsg('amsMsg', `✓ ${rows.length} AMS records saved (${labels.join(', ')}).`, 'ok')
      await loadAms(); onChanged()
    } catch (err) { setMsg('amsMsg', (err as Error).message, 'err') }
    finally { inp.value = '' }
  })

  /* Stock */
  $('bStock').onclick = () => { setMsg('stkMsg', ''); openModal('stkModal') }
  $<HTMLInputElement>('stkFile').addEventListener('change', async e => {
    const inp = e.target as HTMLInputElement, f = inp.files?.[0]; if (!f) return
    setMsg('stkMsg', 'Reading ' + f.name + '…')
    try {
      const all = nonEmpty(await readRows(f))
      if (!all.length) throw new Error('The file is empty.')
      const head = all[0].map(cell)
      if (head.length < 2 || !/^(row\s*labels|product\s*code)$/i.test(head[0])) throw new Error('Wrong structure. Need "Row Labels" and "Sum of Available Qty".')
      const map = new Map<string, number>()
      for (const r of all.slice(1)) {
        const code = cell(r[0]); if (!code || /^grand\s*total$/i.test(code)) continue
        const raw = r[1]; let q = 0
        if (raw !== '' && raw != null) { q = Number(String(raw).replace(/[,\s ]/g, '')); if (!Number.isFinite(q)) q = 0 }
        map.set(code, (map.get(code) || 0) + q)
      }
      const rows = [...map].map(([product_code, available_qty]) => ({ product_code, available_qty }))
      if (!rows.length) throw new Error('No data rows.')
      setMsg('stkMsg', `Saving ${rows.length} rows (batched)…`)
      await Api.stockSave(todayISO(), rows)
      setMsg('stkMsg', `✓ ${rows.length} products saved; previous stock replaced.`, 'ok')
      await loadStock(); onChanged()
    } catch (err) { setMsg('stkMsg', (err as Error).message, 'err') }
    finally { inp.value = '' }
  })

  /* Products */
  let selected: ProductRef | null = null, matches: ProductRef[] = []
  const pmMsg = (t: string, k = '') => setMsg('pmMsg', t, k)
  const inp = (id: string) => $<HTMLInputElement>(id)
  const closeList = () => { $('pmList').style.display = 'none' }
  const form = () => ({ product_code: inp('pmCode').value.trim(), description: inp('pmDesc').value.trim(), pack: inp('pmPacks').value.trim(), cif: inp('pmCif').value.trim(), cif_currency: $<HTMLSelectElement>('pmCur').value })
  const clear = () => { selected = null; for (const id of ['pmSearch', 'pmCode', 'pmDesc', 'pmPacks', 'pmCif']) inp(id).value = ''; $<HTMLSelectElement>('pmCur').value = 'USD'; $<HTMLButtonElement>('pmUpdateBtn').disabled = true; closeList(); pmMsg('') }
  const select = (p: ProductRef) => {
    selected = p; inp('pmSearch').value = p.code; inp('pmCode').value = p.code; inp('pmDesc').value = p.description; inp('pmPacks').value = p.packs
    inp('pmCif').value = p.cif == null ? '' : String(p.cif); if (p.cif_currency) $<HTMLSelectElement>('pmCur').value = p.cif_currency
    $<HTMLButtonElement>('pmUpdateBtn').disabled = false; closeList(); pmMsg('')
  }
  $('bProducts').onclick = () => { clear(); openModal('pmModal'); inp('pmSearch').focus() }
  $('pmClearBtn').onclick = clear
  inp('pmSearch').addEventListener('input', () => {
    const q = inp('pmSearch').value.trim().toLowerCase(); matches = []
    if (q.length >= 2) for (const p of PRODUCTS) { if (p.cl.includes(q) || p.dl.includes(q)) { matches.push(p); if (matches.length >= 50) break } }
    if (!matches.length) return closeList()
    $('pmList').innerHTML = matches.map((p, i) => `<div data-idx="${i}" style="padding:8px 10px;cursor:pointer;font-size:12px;border-bottom:1px solid #f1f3f7"><b>${esc(p.code)}</b> ${esc(p.description)}</div>`).join('')
    $('pmList').style.display = 'block'
  })
  $('pmList').addEventListener('mousedown', e => {
    const d = (e.target as HTMLElement).closest<HTMLElement>('[data-idx]'); if (d) { e.preventDefault(); select(matches[Number(d.dataset.idx)]) }
  })
  $('pmUpdateBtn').onclick = async () => {
    if (!selected) return
    const r = form(); if (!r.product_code) return pmMsg('Code required.', 'err')
    try { await Api.productSave(r); await loadProducts(); pmMsg('✓ Updated.', 'ok') } catch (e) { pmMsg((e as Error).message, 'err') }
  }
  $('pmAddBtn').onclick = async () => {
    const r = form(); if (!r.product_code) return pmMsg('Code required.', 'err')
    try { await Api.productSave(r); await loadProducts(); clear(); pmMsg('✓ Added.', 'ok') } catch (e) { pmMsg((e as Error).message, 'err') }
  }

  /* Products file: Product Code, Description, Packs, CIF, Currency (CIF and Currency optional; a blank CIF keeps the one on file) */
  inp('pmFile').addEventListener('change', async e => {
    const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return
    pmMsg('Reading ' + f.name + '…')
    try {
      const all = nonEmpty(await readRows(f))
      if (all.length < 2) throw new Error('The file has no data rows.')
      const head = all[0].map(c => cell(c).toLowerCase())
      if (!/^product\s*code$/.test(head[0] || '')) throw new Error('Wrong structure. First column must be "Product Code".')
      const at = (re: RegExp) => head.findIndex(h => re.test(h))
      const iD = at(/^desc/), iP = at(/^pack/), iC = at(/^cif/), iU = at(/^cur/)
      const rows = all.slice(1).map(r => ({
        product_code: cell(r[0]), description: iD >= 0 ? cell(r[iD]) : '', pack: iP >= 0 ? cell(r[iP]) : '',
        cif: iC >= 0 ? cell(r[iC]).replace(/,/g, '') : '', cif_currency: iU >= 0 ? cell(r[iU]).toUpperCase() : '',
      })).filter(r => r.product_code)
      if (!rows.length) throw new Error('No data rows.')
      for (let i = 0; i < rows.length; i += 2000) { pmMsg(`Saving ${Math.min(i + 2000, rows.length)} of ${rows.length}…`); await Api.productsBulk(rows.slice(i, i + 2000)) }
      await loadProducts(); pmMsg(`✓ ${rows.length} products saved.`, 'ok')
    } catch (err) { pmMsg((err as Error).message, 'err') }
    finally { (e.target as HTMLInputElement).value = '' }
  })
}
