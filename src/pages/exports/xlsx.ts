import type ExcelJS from 'exceljs'
import type { ExportItemRow, ExportOrderRow, ExportPrintOrder } from '../../types.ts'

type WB = ExcelJS.Workbook
const RED = 'FFDC2626', GREY = 'FFEEF1F6', DARK = 'FF1E3A8A', LABEL = 'FF5A6675'
const MONEY = '#,##0.00', QTY = '#,##0.##'
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const dt = (s?: string | null) => (s && /^\d{4}-\d{2}-\d{2}/.test(s)) ? new Date(s.slice(0, 10) + 'T00:00:00Z') : (s || null)
const stamp = (s?: string | null) => s ? String(s).slice(0, 16).replace('T', ' ') : null
const yn = (v: unknown) => v ? 'Yes' : 'No'
const label = (st: string) => st.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())

export interface Meta { from: string; to: string; status?: string; order_ref?: string; by: string; scope?: 'orders' | 'items' }

/* ---------------- summary workbook ---------------- */
type Col = { header: string; key: string; width: number; fmt?: string }
const ORDER_HEAD: Col[] = [
  { header: 'Order #', key: 'id', width: 9 }, { header: 'Order Ref', key: 'order_ref', width: 16 }, { header: 'Supplier', key: 'supplier', width: 26 },
  { header: 'Order Date', key: 'order_date', width: 12, fmt: 'yyyy-mm-dd' }, { header: 'Month', key: 'month', width: 11 }, { header: 'Status', key: 'status', width: 18 },
  { header: 'Currency', key: 'currency', width: 9 },
]
const ORDER_ONLY: Col[] = [
  { header: 'Total Value', key: 'total_value', width: 15, fmt: MONEY }, { header: 'INCO Term', key: 'inco_term', width: 10 }, { header: 'Payment', key: 'payment_method', width: 12 },
  { header: 'Credit Days', key: 'credit_days', width: 10 }, { header: 'Shipping', key: 'shipping_method', width: 14 }, { header: 'Market', key: 'market', width: 14 },
  { header: 'Prepared By', key: 'created_by_name', width: 16 }, { header: 'Reviewer Assigned', key: 'reviewer_assigned_name', width: 18 },
  { header: 'Reviewed By', key: 'reviewed_by_name', width: 16 }, { header: 'Reviewed At', key: 'reviewed_at', width: 17 },
  { header: 'Approved By', key: 'approved_by_name', width: 16 }, { header: 'Approved At', key: 'approved_at', width: 17 },
  { header: 'Regulatory Required', key: 'regulatory_required', width: 11 },
  { header: 'Registration Sealed By', key: 'regulatory_reg_by_name', width: 18 }, { header: 'Registration Sealed At', key: 'regulatory_reg_at', width: 17 },
  { header: 'Import Sealed By', key: 'regulatory_imp_by_name', width: 18 }, { header: 'Import Sealed At', key: 'regulatory_imp_at', width: 17 },
  { header: 'Approval Note', key: 'approver_note', width: 36 }, { header: 'Note Acknowledged At', key: 'approver_note_ack_at', width: 17 }, { header: 'Notes', key: 'notes', width: 30 },
]
const ITEM_ONLY: Col[] = [
  { header: 'Order Total', key: 'total_value', width: 14, fmt: MONEY },
  { header: 'Product Code', key: 'product_code', width: 14 }, { header: 'Description', key: 'description', width: 34 }, { header: 'Packs', key: 'packs', width: 10 },
  { header: 'Price', key: 'price', width: 11, fmt: MONEY }, { header: 'Shipping', key: 'shipping', width: 11, fmt: MONEY }, { header: 'On Hand', key: 'on_hand', width: 10, fmt: QTY },
  { header: 'SDQ', key: 'sdq', width: 9, fmt: QTY }, { header: 'Quantity', key: 'quantity', width: 10, fmt: QTY }, { header: 'Line Total', key: 'total', width: 14, fmt: MONEY },
  { header: 'AMS', key: 'ams', width: 9, fmt: QTY }, { header: 'Projected AMS', key: 'projected_ams', width: 10, fmt: QTY }, { header: 'Stock Duration', key: 'stock_duration', width: 10, fmt: '0.0' }, { header: 'Free Goods', key: 'free_goods', width: 14 },
  { header: 'Urgency', key: 'urgency', width: 12 }, { header: 'ETA', key: 'eta', width: 12, fmt: 'yyyy-mm-dd' },
]
const DATE_KEYS = new Set(['order_date', 'eta']), STAMP_KEYS = new Set(['reviewed_at', 'approved_at', 'regulatory_reg_at', 'regulatory_imp_at', 'approver_note_ack_at'])

export function buildSummary(X: typeof ExcelJS, rows: (ExportOrderRow | ExportItemRow)[], meta: Meta): WB {
  const wb = new X.Workbook(); wb.creator = meta.by; wb.created = new Date()
  const items = meta.scope === 'items'
  const ws = wb.addWorksheet(items ? 'Order items' : 'Orders', { views: [{ state: 'frozen', ySplit: 1 }] })
  const cols = items ? [...ORDER_HEAD, ...ITEM_ONLY] : [...ORDER_HEAD, ...ORDER_ONLY]
  ws.columns = cols.map(c => ({ header: c.header, key: c.key, width: c.width }))
  for (const r of rows) {
    const rec = r as unknown as Record<string, unknown>, out: Record<string, unknown> = {}
    for (const c of cols) {
      const v = rec[c.key]
      out[c.key] = DATE_KEYS.has(c.key) ? dt(v as string) : STAMP_KEYS.has(c.key) ? stamp(v as string) : c.key === 'status' ? label(String(v)) : c.key === 'regulatory_required' ? yn(v) : v ?? null
    }
    ws.addRow(out)
  }
  cols.forEach((c, i) => { if (c.fmt) ws.getColumn(i + 1).numFmt = c.fmt })
  const head = ws.getRow(1); head.height = 30
  head.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill(DARK); c.alignment = { vertical: 'middle', wrapText: true } })
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }
  if (rows.length) {                              // SUBTOTAL, so the total follows whatever filter the finance user applies
    const tr = ws.addRow({}); tr.font = { bold: true }; tr.getCell(1).value = 'Total (visible rows)'
    for (const k of items ? ['quantity', 'total'] : ['total_value']) {
      const ci = cols.findIndex(c => c.key === k) + 1, L = ws.getColumn(ci).letter
      tr.getCell(ci).value = { formula: `SUBTOTAL(109,${L}2:${L}${rows.length + 1})`, result: rows.reduce((s, r) => s + Number((r as unknown as Record<string, number>)[k] || 0), 0) }
      tr.getCell(ci).numFmt = k === 'quantity' ? QTY : MONEY
    }
    tr.eachCell({ includeEmpty: true }, c => { c.border = { top: { style: 'thin' } } })
  }
  ws.pageSetup = { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }

  const seen = new Set<number>(), uniq: ExportOrderRow[] = []     // item rows repeat their order: count each order once
  for (const r of rows) if (!seen.has(r.id)) { seen.add(r.id); uniq.push(r) }
  const sm = wb.addWorksheet('Summary', { properties: { tabColor: { argb: DARK } } }); sm.columns = [{ width: 24 }, { width: 22 }, { width: 12 }, { width: 18 }]
  sm.addRow(['Internal Purchase Orders — finance export']).font = { bold: true, size: 14 }
  sm.addRow(['Order date range', `${meta.from} to ${meta.to}`]); sm.addRow(['Status filter', meta.status ? label(meta.status) : 'All (drafts are never exported)'])
  if (meta.order_ref) sm.addRow(['Order ref contains', meta.order_ref])
  sm.addRow(['Exported by', meta.by]); sm.addRow(['Exported at', new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC']); sm.addRow(['Orders', uniq.length]); sm.addRow([])
  const hr = sm.addRow(['Currency', 'Status', 'Orders', 'Total value']); hr.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  hr.eachCell(c => { c.fill = fill(DARK) })
  const groups = new Map<string, { n: number; v: number }>()
  for (const o of uniq) { const k = `${o.currency || '—'}\u0000${o.status}`; const g = groups.get(k) || { n: 0, v: 0 }; g.n++; g.v += Number(o.total_value || 0); groups.set(k, g) }
  for (const [k, g] of [...groups].sort()) { const [cur, st] = k.split('\u0000'); sm.addRow([cur, label(st), g.n, g.v]).getCell(4).numFmt = MONEY }
  return wb
}

/* ---------------- stamp image: drawn on a canvas so it is exactly 2.5in x 2in (240 x 192 px at 96 dpi) ---------------- */
const loadImg = (src: string) => new Promise<HTMLImageElement | null>(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src })
export const STAMP_PX = { w: 240, h: 192 }
export async function drawStamp(o: ExportPrintOrder): Promise<string> {
  const S = 3, W = STAMP_PX.w, H = STAMP_PX.h
  const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S
  const g = cv.getContext('2d')!; g.scale(S, S); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H)
  const P = '#6b21a8', F = 'Inter, Arial, sans-serif'; g.strokeStyle = P; g.fillStyle = P; g.textAlign = 'center'
  g.lineWidth = 1.1
  for (const [i, r] of [[1, 11.5], [4, 9]] as const) { g.beginPath(); g.roundRect(i, i, W - 2 * i, H - 2 * i, r); g.stroke() }
  g.font = `800 9.6px ${F}`; g.fillText('GS HEALTH', W / 2, 18)
  g.font = `700 7px ${F}`; g.fillText('REGULATORY CIRCULATION FOR ORDER PROCESSING', W / 2, 27)
  g.lineWidth = 1.5
  for (const [x1, y1, x2, y2] of [[8, 31, W - 8, 31], [W / 2, 31, W / 2, H - 22], [8, H - 22, W - 8, H - 22]]) { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke() }
  const slots: ['reg' | 'imp', string, number][] = [['reg', 'REGISTRATION STATUS', W / 4 + 2], ['imp', 'IMPORT LICENSE STATUS', 3 * W / 4 - 2]]
  for (const [f, title, cx] of slots) {
    g.fillStyle = P; g.font = `800 6.6px ${F}`; g.fillText(title, cx, 41)
    const sig = o[`regulatory_${f}_sig`], by = o[`regulatory_${f}_by_name`] || o[`regulatory_${f}_by`]
    const img = sig ? await loadImg(sig) : null
    if (img) { const k = Math.min(100 / img.width, 52 / img.height, 1.2), w = img.width * k, h = img.height * k; g.globalCompositeOperation = 'multiply'; g.drawImage(img, cx - w / 2, 46 + (56 - h) / 2, w, h); g.globalCompositeOperation = 'source-over' }
    else { g.save(); g.translate(cx, 74); g.rotate(-0.1); g.globalAlpha = .35; g.font = `700 8px ${F}`; g.setLineDash([2, 2]); g.strokeRect(-30, -9, 60, 16); g.fillText('PENDING', 0, 3); g.restore() }
    g.fillStyle = P; g.font = `800 7.4px ${F}`; g.fillText(by ? String(by).slice(0, 22) : '', cx, 112)
    g.font = `600 6.6px ${F}`; g.fillText(o[`regulatory_${f}_at`] ? String(o[`regulatory_${f}_at`]).slice(0, 16) : '', cx, 122)
    g.font = `italic 500 6.4px ${F}`
    const lines: string[] = []; let cur = ''
    for (const w of String(o[`regulatory_${f}_note`] || '').split(/\s+/)) { if (cur && g.measureText((cur + ' ' + w).trim()).width > 104) { lines.push(cur); cur = w } else cur = (cur + ' ' + w).trim() }
    if (cur) lines.push(cur)
    lines.slice(0, 2).forEach((l, i) => g.fillText(l + (i === 1 && lines.length > 2 ? '…' : ''), cx, 133 + i * 8))
  }
  const n = (o.regulatory_reg_by ? 1 : 0) + (o.regulatory_imp_by ? 1 : 0)
  g.fillStyle = P; g.font = `800 6.8px ${F}`; g.fillText((n === 2 ? '✔ CLEARED' : `AWAITING SEALS ${n}/2`) + ` · ORDER #${o.id}`, W / 2, H - 9)
  return cv.toDataURL('image/png')
}

/* ---------------- print-style workbook: one sheet per order ---------------- */
function pngSize(dataUrl: string): { w: number; h: number } {
  try {
    const at = dataUrl.indexOf(',') + 1, b = atob(dataUrl.slice(at, at + 44))
    const u = (i: number) => ((b.charCodeAt(i) << 24) | (b.charCodeAt(i + 1) << 16) | (b.charCodeAt(i + 2) << 8) | b.charCodeAt(i + 3)) >>> 0
    return { w: u(16), h: u(20) }
  } catch { return { w: 200, h: 80 } }
}
const sheetName = (o: ExportPrintOrder, used: Set<string>) => {
  const base = (`#${o.id} ${o.order_ref || o.supplier || ''}`.replace(/[\\/?*[\]:]/g, '-').trim().slice(0, 28)) || `#${o.id}`
  let n = base, i = 2
  while (used.has(n.toLowerCase())) n = base.slice(0, 26) + '-' + i++
  used.add(n.toLowerCase()); return n
}
const sigOf = (v: string | null) => (typeof v === 'string' && /^data:image\/png;base64,/.test(v)) ? v : null
const thin = (argb?: string): Partial<ExcelJS.Border> => (argb ? { style: 'thin', color: { argb } } : { style: 'thin' })

export async function buildPrint(X: typeof ExcelJS, orders: ExportPrintOrder[], meta: Meta, onProgress?: (n: number) => void): Promise<WB> {
  const wb = new X.Workbook(); wb.creator = meta.by; wb.created = new Date()
  const imgIds = new Map<string, number>(), used = new Set<string>()
  const imgId = (url: string) => { let id = imgIds.get(url); if (id === undefined) { id = wb.addImage({ base64: url, extension: 'png' }); imgIds.set(url, id) } return id }
  let done = 0
  for (const o of orders) {
    const ws = wb.addWorksheet(sheetName(o, used), {
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: .3, right: .3, top: .3, bottom: .3, header: .1, footer: .1 } },
      views: [{ showGridLines: false }],
    })
    const showShip = o.items.some(i => i.shipping != null)
    const heads = ['Product Code', 'Description', 'Packs', 'Price', ...(showShip ? ['Shipping'] : []), 'On Hand', 'SDQ', 'Quantity', 'Total', 'AMS', 'Projected AMS', 'Stock Duration', 'Free Goods', 'Urgency', 'ETA']
    ws.columns = [14, 34, 10, 11, ...(showShip ? [11] : []), 10, 9, 10, 14, 9, 10, 14, 12, 12].map(w => ({ width: w }))
    const NC = heads.length, col = (k: string) => heads.indexOf(k) + 1
    ws.mergeCells(1, 1, 1, NC)
    const t = ws.getCell(1, 1); t.value = `INTERNAL PURCHASE ORDER   ·   #${o.id}   ·   ${label(o.status)}`
    t.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } }; t.fill = fill(DARK); t.alignment = { vertical: 'middle' }; ws.getRow(1).height = 26

    const grids: [string, unknown, number][][] = [
      [['Supplier', o.supplier, 3], ['Order Date', dt(o.order_date), 2], ['Month', o.month, 2], ['Order Ref', o.order_ref, 2], ['INCO Term', o.inco_term, 2], ['Currency', o.currency, 1]],
      [['Payment Method', (o.payment_method || '') + (o.credit_days ? ` · ${o.credit_days} days` : ''), 3], ['Shipping Method', o.shipping_method, 2], ['Market', o.market, 2], ['Prepared By', o.created_by_name, 2], ['Reviewer', o.reviewed_by_name || o.reviewer_assigned_name, 2], ['Approved By', o.approved_by_name, 1]],
    ]
    let row = 3
    for (const grid of grids) {
      let c = 1
      for (const [lab, val, span] of grid) {
        const c2 = Math.min(NC, c + span - 1)
        if (c2 > c) { ws.mergeCells(row, c, row, c2); ws.mergeCells(row + 1, c, row + 1, c2) }
        const lc = ws.getCell(row, c); lc.value = lab.toUpperCase(); lc.font = { size: 8, bold: true, color: { argb: LABEL } }; lc.fill = fill(GREY)
        const vc = ws.getCell(row + 1, c); vc.value = (val ?? '') as ExcelJS.CellValue; vc.font = { bold: true, size: 11 }; vc.alignment = { horizontal: 'left' }
        if (val instanceof Date) vc.numFmt = 'yyyy-mm-dd'
        for (let k = c; k <= c2; k++) {
          ws.getCell(row, k).border = { top: thin(), left: k === c ? thin() : undefined, right: k === c2 ? thin() : undefined }
          ws.getCell(row + 1, k).border = { bottom: thin(), left: k === c ? thin() : undefined, right: k === c2 ? thin() : undefined }
        }
        c = c2 + 1
      }
      row += 2
    }
    row++
    const hr = ws.getRow(row); hr.height = 26
    heads.forEach((h, i) => { const c = hr.getCell(i + 1); c.value = h; c.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } }; c.fill = fill(DARK); c.alignment = { wrapText: true, vertical: 'middle', horizontal: i > 2 ? 'center' : 'left' } })
    const firstItem = row + 1
    for (const it of o.items) {
      row++
      const vals = [it.product_code, it.description, it.packs, it.price, ...(showShip ? [it.shipping] : []), it.on_hand, it.sdq, it.quantity, it.total, it.ams, it.projected_ams, it.stock_duration, it.free_goods, it.urgency, dt(it.eta)]
      const r = ws.getRow(row)
      vals.forEach((v, i) => { const c = r.getCell(i + 1); c.value = (v ?? null) as ExcelJS.CellValue; c.border = { bottom: { style: 'hair' }, left: { style: 'hair' }, right: { style: 'hair' } }; c.alignment = { vertical: 'top', wrapText: i === 1 || i === col('Free Goods') - 1 } })
      if (it.reg_flag_no) r.getCell(1).value = { richText: [{ text: `*${it.reg_flag_no} `, font: { bold: true, color: { argb: 'FFDC2626' } } }, { text: String(it.product_code ?? '') }] }
      for (const k of ['Price', 'Shipping', 'Total']) if (col(k)) r.getCell(col(k)).numFmt = MONEY
      for (const k of ['On Hand', 'SDQ', 'Quantity', 'AMS']) r.getCell(col(k)).numFmt = QTY
      r.getCell(col('Stock Duration')).numFmt = '0.0'; r.getCell(col('ETA')).numFmt = 'yyyy-mm-dd'
    }
    row++
    const L = ws.getColumn(col('Total')).letter
    const tl = ws.getCell(row, col('Total') - 1); tl.value = `TOTAL ORDER VALUE (${o.currency || ''})`; tl.font = { bold: true }; tl.alignment = { horizontal: 'right' }
    const tv = ws.getCell(row, col('Total'))
    tv.value = o.items.length ? { formula: `SUM(${L}${firstItem}:${L}${row - 1})`, result: Number(o.total_value || 0) } : Number(o.total_value || 0)
    tv.numFmt = MONEY; tv.font = { bold: true, size: 12 }; tv.border = { top: { style: 'double' }, bottom: thin() }
    row += 2
    if (o.notes) { ws.mergeCells(row, 1, row, NC); const c = ws.getCell(row, 1); c.value = 'Notes: ' + o.notes; c.alignment = { wrapText: true, vertical: 'top' }; row += 2 }

    // bottom block: the stamp (an image of exactly 240x192 px = 2.5in x 2in) and the three sign-off boxes
    const top = row, BLOCK = 8
    for (let i = 0; i < BLOCK; i++) ws.getRow(top + i).height = 24
    if (o.regulatory_required || o.regulatory_reg_by || o.regulatory_imp_by)
      ws.addImage(wb.addImage({ base64: await drawStamp(o), extension: 'png' }), { tl: { col: 0.1, row: top - 1 + 0.1 }, ext: { width: STAMP_PX.w, height: STAMP_PX.h } })
    const flagged = o.items.filter(i => i.reg_flag_no).sort((x, y) => (x.reg_flag_no || 0) - (y.reg_flag_no || 0))
    if (flagged.length) {                                            // the red regulatory notes, beside the stamp
      const c1 = 4, c2 = Math.max(c1, NC - 9)
      ws.mergeCells(top, c1, top + BLOCK - 1, c2)
      const nc = ws.getCell(top, c1); nc.alignment = { wrapText: true, vertical: 'top' }
      nc.border = { top: { style: 'medium', color: { argb: 'FFDC2626' } }, bottom: { style: 'medium', color: { argb: 'FFDC2626' } }, left: { style: 'medium', color: { argb: 'FFDC2626' } }, right: { style: 'medium', color: { argb: 'FFDC2626' } } }
      const red = { color: { argb: 'FFDC2626' }, size: 9 }
      nc.value = { richText: [{ text: 'REGULATORY NOTES\n', font: { ...red, bold: true } }, ...flagged.map(i => ({
        text: `*${i.reg_flag_no} ${i.product_code ?? ''}: ${i.reg_flag_note ?? ''}${i.resolution === 'eta' ? ` [ETA changed ${i.resolution_eta_from || '—'} → ${i.resolution_eta_to || i.eta || '—'}]` : i.resolution === 'removed' ? ' [product removed]' : ''}\n`, font: red }))] }
    }
    const signs: [string, string | null, string | null, string | null][] = [
      ['PREPARED BY', sigOf(o.prepared_sig), o.created_by_name || o.prepared_by, o.submitted_at],
      ['REVIEWED BY', sigOf(o.reviewed_sig), o.reviewed_by_name, o.reviewed_at],
      ['APPROVED BY', sigOf(o.approved_sig), o.approved_by_name, o.approved_at],
    ]
    const startCol = NC - 8
    signs.forEach(([lab, sig, who, at], k) => {
      const cA = startCol + k * 3, cB = cA + 2
      ws.mergeCells(top, cA, top, cB); ws.mergeCells(top + 1, cA, top + 3, cB); ws.mergeCells(top + 4, cA, top + 4, cB)
      const lc = ws.getCell(top, cA); lc.value = lab; lc.font = { size: 8, bold: true, color: { argb: LABEL } }; lc.fill = fill(GREY)
      const wc = ws.getCell(top + 4, cA); wc.value = who ? `${who}${at ? '   ' + String(at).slice(0, 16) : ''}` : ''; wc.font = { size: 9, bold: true }
      for (let r = top; r <= top + 4; r++) for (let c = cA; c <= cB; c++)
        ws.getCell(r, c).border = { top: r === top ? thin() : undefined, bottom: r === top + 4 ? thin() : undefined, left: c === cA ? thin() : undefined, right: c === cB ? thin() : undefined }
      if (sig) {
        const { w, h } = pngSize(sig), k2 = Math.min(150 / w, 70 / h, 1.5)
        ws.addImage(imgId(sig), { tl: { col: cA - 1 + 0.1, row: top + 0.15 }, ext: { width: Math.max(10, w * k2), height: Math.max(10, h * k2) } })
      }
    })
    row = top + BLOCK + 1
    if (o.approver_note) {
      ws.mergeCells(row, 1, row, NC); const c = ws.getCell(row, 1)
      c.value = `APPROVAL NOTE (${o.approver_note_by_name || o.approver_note_by || ''}${o.approver_note_at ? ', ' + String(o.approver_note_at).slice(0, 16) : ''}): ${o.approver_note}`
      c.font = { bold: true, color: { argb: RED } }; c.alignment = { wrapText: true, vertical: 'top' }; ws.getRow(row).height = 32
      for (let k = 1; k <= NC; k++) ws.getCell(row, k).border = { top: thin(RED), bottom: thin(RED), left: k === 1 ? thin(RED) : undefined, right: k === NC ? thin(RED) : undefined }
    }
    ws.pageSetup.printArea = `A1:${ws.getColumn(NC).letter}${row}`
    onProgress?.(++done)
    if (done % 10 === 0) await new Promise(r => setTimeout(r))
  }
  return wb
}
