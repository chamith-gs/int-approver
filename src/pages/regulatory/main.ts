import '../../styles/regulatory.css'
import { Api, ApiError } from '../../api.ts'
import { goHome, logout, ss, startIdleWatch } from '../../auth.ts'
import { LIVE_MS } from '../../config.ts'
import { startLive } from '../../live.ts'
import { regNotesHtml, stampHtml } from '../../stamp.ts'
import { blankMark, checkMark, composeNote, parseNote, type MarkNote } from '../../regnote.ts'
import { pushUnsubscribe, startNotifications } from '../../notifications.ts'
import { $, confirmDialog, debounce, esc, openProfile, promptDialog, qsa, roleLabel, safeSig, sigHtml, toast } from '../../ui.ts'
import { REG_FIELDS, detailsHtml, hasInfo, parseInfo, warnings } from '../../regdetails.ts'
import type { Counts, FlagInput, OrderFull, OrderRow, PageSize, RegInfo, RegTab, User } from '../../types.ts'

const TABS: { key: RegTab; label: string }[] = [
  { key: 'pending', label: 'Pending' }, { key: 'check', label: 'Imports/Registration Check' }, { key: 'reviewed', label: 'Regulatory Cleared' },
  { key: 'returned', label: 'Returned to User' }, { key: 'actioned', label: 'User Actioned' },
  { key: 'approved', label: 'Approved' }, { key: 'rejected', label: 'Rejected' },
]
const NEEDS_ACTION: RegTab[] = ['pending', 'check']

let me: User, cur: OrderFull | null = null, baseline = ''
let tab: RegTab = 'pending', page = 1, size: PageSize = 10, query = '', from = '', to = ''
let rows: OrderRow[] = [], total = 0, totalPages = 1, counts: Counts | null = null
let seq = 0
/* the marks being edited: product row id -> note. Kept outside the DOM so a live refresh can never lose them. */
let marks = new Map<number, MarkNote>(), marksDirty = false
const loadMarks = (o: OrderFull) => { marks = new Map(o.items.filter(i => i.reg_flag_no && !i.removed).map(i => [i.id as number, parseNote(i.reg_flag_note || '')])); marksDirty = false }
/* optional product details being edited: product row id -> info. Kept outside the DOM like the marks. */
let details = new Map<number, RegInfo>(), detailsDirty = false
const openDet = new Set<number>()
const loadDetails = (o: OrderFull) => { details = new Map(); for (const i of o.items) { const x = parseInfo(i.reg_info); if (x && !i.removed) details.set(i.id as number, { ...x }) } detailsDirty = false }
const DET_LABELS: [keyof RegInfo, string, 'text' | 'date'][] = [['brand', 'Brand Name', 'text'], ['nmra', '#NMRA', 'text'], ['cor_no', 'COR #Reg', 'text'], ['cor_from', 'COR valid from', 'date'], ['cor_to', 'COR valid to', 'date'],
  ['il_no', 'Import license no', 'text'], ['il_from', 'IL valid from', 'date'], ['il_to', 'IL valid to', 'date']]
function detailWarn(id: number, o: OrderFull): string {
  const it = o.items.find(i => i.id === id); const w = warnings(details.get(id) || null, it?.eta)
  return w.length ? w.map(x => `⚠ ${esc(x)}`).join('<br>') : ''
}
/** optional details per product (any product on the order); only Regulatory edits them while the seals are pending */
function detailsSection(o: OrderFull): string {
  if (!canMark(o)) return detailsHtml(o.items)
  const rows = o.items.filter(i => !i.removed)
  return `<div class="print-only">${detailsHtml(o.items)}</div><div class="det-box"><div class="rn-h">Product details <span class="hint">(optional: brand, NMRA, COR and Import License)</span></div>${rows.map(i => {
    const id = i.id as number, x = details.get(id) || {}
    return `<details class="det" data-item="${id}" ${openDet.has(id) || hasInfo(x) ? 'open' : ''}><summary>${fmt(i.product_code)}${i.description ? ' · ' + fmt(i.description) : ''}${hasInfo(x) ? ' <span class="pill blue">details added</span>' : ''}</summary>
      <div class="det-grid">${DET_LABELS.map(([k, l, t]) => `<label>${l}<input class="det-in" data-item="${id}" data-f="${k}" type="${t}" maxlength="80" value="${esc(x[k] || '')}"></label>`).join('')}</div>
      <div class="det-warn" data-warn="${id}">${detailWarn(id, o)}</div></details>`
  }).join('')}<div class="mk-bar"><button class="btn" id="bSaveDet" ${detailsDirty ? '' : 'disabled'}>Save details</button></div></div>`
}
const detailsPayload = (o: OrderFull) => o.items.filter(i => !i.removed).map(i => { const x = details.get(i.id as number); return { item_id: i.id as number, info: hasInfo(x) ? Object.fromEntries(REG_FIELDS.filter(k => x?.[k]).map(k => [k, x![k]])) as RegInfo : null } })
async function saveDetails(): Promise<boolean> {
  if (!cur || !canMark(cur) || !detailsDirty) return true
  try { await Api.regulatoryDetails(cur.id, detailsPayload(cur)); detailsDirty = false; const o = await Api.order(cur.id); cur = o; baseline = fingerprint(o); renderDetail(); return true }
  catch (e) { toast((e as Error).message, true); return false }
}
const canMark = (o: OrderFull) => canSign() && o.status === 'pending_regulatory'
/** *n numbers by sheet order among the ticked rows */
const markNo = (o: OrderFull) => { const m = new Map<number, number>(); let n = 0; for (const i of o.items) if (!i.removed && marks.has(i.id as number)) m.set(i.id as number, ++n); return m }
const input = (id: string) => $<HTMLInputElement>(id)
const canSign = () => me.role === 'regulatory'             // super admin can look but not seal
const fmt = (v: unknown) => (v === null || v === undefined || v === '') ? '' : esc(v)
const numFmt = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(+v)) ? '' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })
const seals = (o: { regulatory_reg_by: string | null; regulatory_imp_by: string | null }) => (o.regulatory_reg_by ? 1 : 0) + (o.regulatory_imp_by ? 1 : 0)
const fingerprint = (o: OrderFull) => [o.updated_at, o.status, JSON.stringify(o)].join('|')
const ID_QUERY = /^#?\d+$/

/* ---------- list ---------- */
async function refreshList() {
  const my = ++seq
  const filt = { q: query.trim() && !ID_QUERY.test(query.trim()) ? query.trim() : undefined, from: from || undefined, to: to || undefined }
  const [c, p] = await Promise.all([Api.counts(filt), Api.orders(page, size, { reg_tab: tab, ...filt })])
  if (my !== seq) return
  counts = c; rows = p.orders; total = p.total; totalPages = p.total_pages
  if (page > totalPages) { page = totalPages; return refreshList() }
  renderList()
  $('liveAt').textContent = 'Updated ' + new Date().toLocaleTimeString()
}
const load = () => refreshList().catch(e => toast((e as Error).message, true))

function renderList() {
  $('regTabs').innerHTML = TABS.map(t => {
    const n = counts?.reg_tabs[t.key] ?? 0
    return `<button class="tab ${t.key === tab ? 'on' : ''}" role="tab" data-tab="${t.key}">${t.label}<span class="cnt ${NEEDS_ACTION.includes(t.key) && n > 0 ? 'has' : ''}">${n}</span></button>`
  }).join('')
  const idq = ID_QUERY.test(query.trim()) ? query.trim().replace('#', '') : ''
  const shown = idq ? rows.filter(o => String(o.id) === idq) : rows
  $('list').innerHTML = shown.length ? shown.map(o => {
    const n = seals(o)
    const pill = o.status === 'rejected' ? '<span class="pill off">rejected</span>'
      : o.status === 'cancelled' ? '<span class="pill off">cancelled</span>'
      : o.status === 'regulatory_returned' ? '<span class="pill warn">with preparer</span>'
      : n === 2 ? '<span class="pill">2/2 seals</span>'
      : o.status === 'pending_regulatory' ? `<span class="pill ${n ? 'blue' : 'warn'}">${n ? n + '/2 seals' : 'awaiting seals'}</span>` : `<span class="pill">${n}/2 seals</span>`
    return `<div class="reg-row ${cur && cur.id === o.id ? 'sel' : ''}" data-id="${o.id}"><b>#${o.id}</b>
      <span class="g">${esc(o.supplier || '(no supplier)')}${o.order_ref ? ' · ' + esc(o.order_ref) : ''}</span>
      <span class="g">${esc(o.created_by_name || '')}</span><span class="g">${esc(String(o.order_date || o.created_at || '').slice(0, 10))}</span>
      <span class="g" style="text-align:right">${esc(Number(o.total_value || 0).toFixed(2))} ${esc(o.currency || '')}</span>${pill}</div>`
  }).join('') : `<div class="empty">${tab === 'pending' ? 'Nothing is waiting for regulatory seals.' : 'No orders in this tab.'}</div>`
  const first = total ? (page - 1) * size + 1 : 0, last = Math.min(page * size, total)
  $('pgInfo').textContent = total ? `${first}–${last} of ${total}` : '0 orders'
  $('pgNum').textContent = `Page ${page} / ${totalPages}`
  $<HTMLButtonElement>('pgPrev').disabled = page <= 1; $<HTMLButtonElement>('pgNext').disabled = page >= totalPages
  $<HTMLSelectElement>('pgSize').value = String(size)
  const p = new URLSearchParams({ tab }); if (page > 1) p.set('page', String(page)); if (size !== 10) p.set('size', String(size)); if (query) p.set('q', query)
  history.replaceState(null, '', '?' + p.toString())
}

/* ---------- order detail ---------- */
function signBox(o: OrderFull, slot: 'reg' | 'imp'): string {
  const title = slot === 'reg' ? 'Registration Status' : 'Import License Status'
  if (o[`regulatory_${slot}_by`]) return `<div class="sign-box"><h4>${title}</h4><div class="done">✔ Signed by ${fmt(o[`regulatory_${slot}_by_name`])}</div></div>`
  if (!canSign() || o.status !== 'pending_regulatory') return `<div class="sign-box"><h4>${title}</h4><div class="hint">Not signed</div></div>`
  const other = slot === 'reg' ? o.regulatory_imp_by : o.regulatory_reg_by
  const blocked = other === me.emp
  return `<div class="sign-box"><h4>${title}</h4>
    <input type="text" maxlength="200" placeholder="Note (optional, one line)" data-note="${slot}" ${blocked ? 'disabled' : ''}>
    <button data-sign="${slot}" class="btn ok" ${blocked ? 'disabled title="The same person cannot sign both slots"' : ''}>${blocked ? 'You signed the other slot' : 'Sign'}</button></div>`
}
/** note text + optional Registration / Import License expiry dates for one ticked product */
function markFields(id: number): string {
  const m = marks.get(id) || blankMark()
  return `<textarea class="mk-note" data-item="${id}" rows="2" maxlength="400" placeholder="Required — e.g. registration expires before the ETA">${esc(m.text)}</textarea>
    <div class="mk-types"><label><input type="checkbox" class="mk-type" data-item="${id}" data-kind="reg" ${m.reg ? 'checked' : ''}> Registration</label>${m.reg ? `<input type="date" class="mk-date" data-item="${id}" data-kind="reg" value="${esc(m.regDate)}" aria-label="Registration expiry date">` : ''}
    <label><input type="checkbox" class="mk-type" data-item="${id}" data-kind="imp" ${m.imp ? 'checked' : ''}> Import License</label>${m.imp ? `<input type="date" class="mk-date" data-item="${id}" data-kind="imp" value="${esc(m.impDate)}" aria-label="Import License expiry date">` : ''}</div>`
}
/** the red box: one mandatory note per ticked product, in sheet order */
function markBox(o: OrderFull, nos: Map<number, number>): string {
  const rows = o.items.filter(i => nos.has(i.id as number))
  if (!rows.length) return '<div class="reg-notes empty-n"><div class="rn-h">Regulatory notes</div><div class="rn-t" style="font-weight:400">No products marked. If nothing is marked, the order goes on to the reviewer after both seals.</div></div>'
  return `<div class="reg-notes"><div class="rn-h">Regulatory notes</div>${rows.map(i => `<div class="rn"><b class="rn-no">*${nos.get(i.id as number)}</b><div style="flex:1"><div class="rn-p">${fmt(i.product_code)}${i.description ? ' · ' + fmt(i.description) : ''}</div>
    ${markFields(i.id as number)}</div></div>`).join('')}</div>`
}
/** who prepared / reviewed / approved: same sign-off boxes as the order sheet, so the printout is complete */
function signOff(o: OrderFull): string {
  const one = (t: string, sig: unknown, name: unknown, at: unknown) => {
    const g = safeSig(sig)
    return `<div class="so"><div class="so-t">${t}</div><div class="so-b">${g ? sigHtml(g, `PO #${o.id} · ${String(at || '').slice(0, 10)}`) : '<span class="ph">—</span>'}</div><div class="so-n">${fmt(name)} <span class="ph">${g && at ? esc(String(at).slice(0, 16)) : ''}</span></div></div>`
  }
  return `<div class="signoff">${one('Prepared by', o.prepared_sig, o.created_by_name || o.prepared_by, o.submitted_at)}${one('Reviewed by', o.reviewed_sig, o.reviewed_by_name, o.reviewed_at)}${one('Approved by', o.approved_sig, o.approved_by_name, o.approved_at)}</div>`
}
function renderDetail() {
  const o = cur
  if (!o) { $('detail').innerHTML = '<div class="empty">Select an order above.</div>'; return }
  const keep: Record<string, string> = {}
  qsa<HTMLInputElement>('[data-note]').forEach(i => { keep[i.dataset.note || ''] = i.value })
  const mk = canMark(o), nos = markNo(o)
  const live = o.items.filter(i => !i.removed || i.reg_flag_no)
  const ship = o.items.some(i => i.shipping != null)
  const head: [string, unknown, boolean?][] = [['Supplier', o.supplier, true], ['Date', o.order_date], ['Month', o.month], ['Order Ref', o.order_ref], ['INCO', o.inco_term], ['Currency', o.currency],
    ['Payment', (o.payment_method || '') + (o.credit_days ? ' · ' + o.credit_days + ' days' : '')], ['Shipping', o.shipping_method], ['Market', o.market], ['Prepared by', o.created_by_name], ['Reviewer', o.reviewer_assigned_name]]
  $('detail').innerHTML = `
    <div style="margin-bottom:8px"><b>Order #${o.id}</b> <span class="pill ${seals(o) === 2 ? '' : seals(o) ? 'blue' : 'warn'}">${seals(o)}/2 seals</span> <span class="hint">${esc(o.status.replace(/_/g, ' '))}</span></div>
    <div class="grid">${head.map(([l, v, w]) => `<div class="f ${w ? 'wide' : ''}"><label>${l}</label>${fmt(v) || '&nbsp;'}</div>`).join('')}</div>
    <div class="items-wrap"><table class="items"><thead><tr>${mk ? '<th style="width:4%" title="Does not meet requirements">✓</th>' : ''}<th style="width:9%">Code</th><th style="width:20%">Description</th><th style="width:7%">Packs</th><th style="width:8%">Price</th>${ship ? '<th style="width:7%">Shipping</th>' : ''}<th style="width:8%">Qty</th><th style="width:9%">Total</th><th style="width:7%">AMS</th><th style="width:9%">Free goods</th><th style="width:8%">Urgency</th><th style="width:8%">ETA</th></tr></thead><tbody>
    ${live.map(i => { const no = mk ? nos.get(i.id as number) : i.reg_flag_no
      return `<tr class="${i.removed ? 'rm' : ''}">${mk ? `<td><input type="checkbox" class="mk" data-item="${i.id}" ${marks.has(i.id as number) ? 'checked' : ''} aria-label="Does not meet requirements"></td>` : ''}<td>${no ? `<b class="flag-mark">*${no}</b> ` : ''}${fmt(i.product_code)}</td><td>${fmt(i.description)}</td><td>${fmt(i.packs)}</td><td class="n">${numFmt(i.price)}</td>${ship ? `<td class="n">${numFmt(i.shipping)}</td>` : ''}<td class="n">${numFmt(i.quantity)}</td><td class="n">${numFmt(i.total)}</td><td class="n">${numFmt(i.ams)}</td><td>${fmt(i.free_goods)}</td><td>${fmt(i.urgency)}</td><td>${fmt(i.eta)}</td></tr>` }).join('')}
    </tbody></table></div>
    ${detailsSection(o)}
    <div class="notes"><b style="font-size:9px;text-transform:uppercase;color:var(--muted)">Notes</b> ${fmt(o.notes)}</div>
    ${o.resolve_note ? `<div class="rn-resolve"><b>Preparer’s note after the return:</b> ${esc(o.resolve_note)}</div>` : ''}
    <div class="stamp-row" style="margin-top:12px">${stampHtml(o)}${mk ? markBox(o, nos) : regNotesHtml(o)}<div class="sign-panel">${signBox(o, 'reg')}${signBox(o, 'imp')}</div></div>
    ${signOff(o)}
    ${mk ? `<div class="mk-bar"><span class="hint">Tick every product that does not meet the requirements. A note is required for each; tick Registration and/or Import License to add the expiry date to the note.</span><button class="btn" id="bSaveMarks" ${marksDirty ? '' : 'disabled'}>Save marks</button>${o.items.length ? '<button class="btn bad" id="bRejectAll">Reject whole order…</button>' : ''}</div>` : ''}
    ${o.status === 'pending_regulatory' ? (canSign() ? '<div class="sign-warn">⚠ Signing stamps your signature and the date on this order and is recorded against your employee number. Two different people must sign the two slots.</div>' : '<div class="sign-warn">View only. Only Regulatory users can sign.</div>') : ''}`
  qsa<HTMLInputElement>('[data-note]').forEach(i => { if (keep[i.dataset.note || '']) i.value = keep[i.dataset.note || ''] })
}
async function openOrder(id: number | string) {
  const o = await Api.order(id)
  cur = o; baseline = fingerprint(o); $('changedBanner').hidden = true; loadMarks(o); loadDetails(o); openDet.clear()
  renderDetail(); renderList()
}
const noteTyped = () => marksDirty || detailsDirty || qsa<HTMLInputElement>('[data-note]').some(i => i.value.trim())

/* ---------- live: list, counts and the open order — never overwrites a note being typed ---------- */
async function live() {
  await refreshList()
  if (!cur) return
  let o: OrderFull
  try { o = await Api.order(cur.id) } catch { return }
  if (fingerprint(o) === baseline) return
  if (noteTyped()) { $('changedBanner').hidden = false; return }
  cur = o; baseline = fingerprint(o); loadMarks(o); loadDetails(o); renderDetail(); renderList()
  toast(`Order #${o.id} was updated`)
}

const flagInputs = (o: OrderFull): FlagInput[] => o.items.filter(i => !i.removed && marks.has(i.id as number)).map(i => ({ item_id: i.id as number, note: composeNote(marks.get(i.id as number) || blankMark()) }))
function marksValid(o: OrderFull): boolean {
  for (const i of o.items) {
    if (i.removed || !marks.has(i.id as number)) continue
    const e = checkMark(marks.get(i.id as number) || blankMark())
    if (e) { toast(e, true); document.querySelector<HTMLElement>(`.mk-note[data-item="${i.id}"]`)?.focus(); return false }
  }
  return true
}
async function saveMarks(): Promise<boolean> {
  if (!cur || !canMark(cur)) return true
  if (!marksValid(cur)) return false
  try { await Api.regulatoryFlags(cur.id, flagInputs(cur)); marksDirty = false; const o = await Api.order(cur.id); cur = o; baseline = fingerprint(o); renderDetail(); return true }
  catch (e) { toast((e as Error).message, true); return false }
}
async function rejectAll() {
  if (!cur) return
  const tpl = 'Regulatory approval is not required for any product on this order, so Regulatory cannot pass it. Please resubmit and choose "No" for regulatory approval.'
  const reason = await promptDialog('Reject whole order', 'Reason (the preparer gets a new draft with this message)', { required: true, okLabel: 'Reject', danger: true, value: tpl, max: 500 })
  if (!reason) return
  try { const r = await Api.reject(cur.id, reason); toast(`Order #${cur.id} rejected. Draft #${r.draft_id} returned to the preparer.`); cur = null; marks.clear(); renderDetail(); await load() }
  catch (e) { toast((e as Error).message, true) }
}
async function sign(slot: 'reg' | 'imp') {
  if (!cur) return
  if (!me.signature_image) return toast('Upload your PNG signature first (👤 Profile).', true)
  const note = (document.querySelector<HTMLInputElement>(`[data-note="${slot}"]`)?.value || '').trim()
  if (canMark(cur) && !marksValid(cur)) return
  const nf = canMark(cur) ? flagInputs(cur).length : 0
  const extra = nf ? ` ${nf} product${nf === 1 ? ' is' : 's are'} marked: once both seals are signed the order goes back to the preparer.` : ' No products are marked: after both seals the order moves on.'
  if (!(await confirmDialog('Sign seal', `Sign the ${slot === 'reg' ? 'Registration Status' : 'Import License Status'} for order #${cur.id}?${canMark(cur) ? extra : ''}`, 'Sign'))) return
  if (canMark(cur) && !(await saveDetails())) return
  if (canMark(cur) && !(await saveMarks())) return
  try {
    const r = await Api.regulatorySign(cur.id, slot, note)
    toast(r.status === 'pending_regulatory' ? 'Signed. Waiting for the second regulatory signature.' : 'Both seals complete. The order has moved on.')
    await load(); await openOrder(cur.id)
  } catch (err) {
    toast((err as Error).message, true)
    if ((err as ApiError).status === 409) { await load(); try { await openOrder(cur.id) } catch { /* gone */ } }
  }
}

function wire() {
  $('regTabs').addEventListener('click', e => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]'); if (t) { tab = t.dataset.tab as RegTab; page = 1; cur = null; marks.clear(); marksDirty = false; $('changedBanner').hidden = true; renderDetail(); void load() } })
  $('pgPrev').onclick = () => { if (page > 1) { page--; void load() } }
  $('pgNext').onclick = () => { if (page < totalPages) { page++; void load() } }
  $('pgSize').onchange = e => { size = Number((e.target as HTMLSelectElement).value) as PageSize; page = 1; void load() }
  input('regSearch').addEventListener('input', debounce(() => { query = input('regSearch').value; page = 1; void load() }, 350))
  input('regFrom').addEventListener('change', () => { from = input('regFrom').value; page = 1; void load() })
  input('regTo').addEventListener('change', () => { to = input('regTo').value; page = 1; void load() })
  $('bRefresh').onclick = () => void live().catch(e => toast((e as Error).message, true))
  $('list').addEventListener('click', e => { const r = (e.target as HTMLElement).closest<HTMLElement>('.reg-row'); if (r) openOrder(r.dataset.id!).then(() => window.scrollTo({ top: document.body.scrollHeight / 3, behavior: 'smooth' })).catch(err => toast((err as Error).message, true)) })
  $('detail').addEventListener('change', e => {
    const t = e.target as HTMLInputElement
    if (t.classList?.contains('mk-type') || t.classList?.contains('mk-date')) {                  // Registration / Import License tick, or an expiry date
      const m = marks.get(Number(t.dataset.item)); if (!m) return
      const k = t.dataset.kind as 'reg' | 'imp'
      if (t.classList.contains('mk-type')) { m[k] = t.checked; marksDirty = true; renderDetail() } else { m[k === 'reg' ? 'regDate' : 'impDate'] = t.value; marksDirty = true; const b = document.getElementById('bSaveMarks') as HTMLButtonElement | null; if (b) b.disabled = false }
      return
    }
    if (!t.classList?.contains('mk') || !cur) return
    const id = Number(t.dataset.item); if (t.checked) marks.set(id, marks.get(id) || blankMark()); else marks.delete(id)
    marksDirty = true; renderDetail(); if (t.checked) document.querySelector<HTMLTextAreaElement>(`.mk-note[data-item="${id}"]`)?.focus()
  })
  $('detail').addEventListener('input', e => {
    const d = e.target as HTMLInputElement
    if (d.classList?.contains('det-in') && cur) {                                              // product details typed or picked
      const id = Number(d.dataset.item), x = details.get(id) || {}; openDet.add(id); x[d.dataset.f as keyof RegInfo] = d.value; details.set(id, x)
      detailsDirty = true; (document.getElementById('bSaveDet') as HTMLButtonElement | null)?.removeAttribute('disabled')
      const w = document.querySelector<HTMLElement>(`[data-warn="${id}"]`); if (w) w.innerHTML = detailWarn(id, cur)
      return
    }
    const t = e.target as HTMLTextAreaElement; if (!t.classList?.contains('mk-note')) return
    const mk = marks.get(Number(t.dataset.item)); if (mk) mk.text = t.value; if (!marksDirty) { marksDirty = true; const b = document.getElementById('bSaveMarks') as HTMLButtonElement | null; if (b) b.disabled = false }
  })
  $('detail').addEventListener('click', e => { const el = e.target as HTMLElement
    if (el.closest('#bSaveMarks')) void saveMarks().then(ok => { if (ok) toast('Marks saved') })
    if (el.closest('#bRejectAll')) void rejectAll()
    if (el.closest('#bSaveDet')) void saveDetails().then(ok => { if (ok) toast('Details saved') })
  })
  $('detail').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-sign]'); if (b) void sign(b.dataset.sign as 'reg' | 'imp') })
  $('bReload').onclick = async () => { if (cur) try { await openOrder(cur.id) } catch (e) { toast((e as Error).message, true) } }
  $('bBack').onclick = goHome
  $('bOut').onclick = () => { void pushUnsubscribe().finally(() => logout()) }
  $('bPrint').onclick = () => window.print()
  $('bProfile').onclick = () => openProfile({ me, onSaved: u => { $('who').textContent = `${u.name} · ${roleLabel(u.role)}` } })
}

async function boot() {
  const m = await Api.me(); me = m.user
  if (me.must_change_password || !['regulatory', 'super_admin'].includes(me.role)) return goHome()
  $('who').textContent = `${me.name} · ${roleLabel(me.role)}`
  const p = new URLSearchParams(location.search)
  const t = p.get('tab') as RegTab | null; if (t && TABS.some(x => x.key === t)) tab = t
  const explicitTab = !!t
  page = Math.max(1, Number(p.get('page')) || 1); const sz = Number(p.get('size')); if ([10, 20, 50].includes(sz)) size = sz as PageSize
  query = p.get('q') || ''; input('regSearch').value = query
  wire()
  await load()
  if (!explicitTab && counts && !counts.reg_tabs[tab]) {          // nothing in Pending: open the first tab that needs action
    const next = NEEDS_ACTION.find(k => (counts?.reg_tabs[k] ?? 0) > 0)
    if (next) { tab = next; await load() }
  }
  startLive(live, LIVE_MS)
  startNotifications({ me, perm: { review: false, approve: false } })
  if (!me.signature_image && canSign()) toast('Upload your PNG signature (👤 Profile) before signing.')
}

startIdleWatch()
if (!ss.get('po_jwt')) goHome()
else boot().catch(e => { if (e instanceof ApiError && e.status !== 0) return; toast((e as Error).message, true) })
