import '../../styles/regulatory.css'
import { Api, ApiError } from '../../api.ts'
import { goHome, logout, ss, startIdleWatch } from '../../auth.ts'
import { LIVE_MS } from '../../config.ts'
import { startLive } from '../../live.ts'
import { pushUnsubscribe, startNotifications } from '../../notifications.ts'
import { $, confirmDialog, debounce, esc, openProfile, qsa, roleLabel, safeSig, toast } from '../../ui.ts'
import type { Counts, OrderFull, OrderRow, PageSize, RegTab, User } from '../../types.ts'

const TABS: { key: RegTab; label: string }[] = [
  { key: 'pending', label: 'Pending' }, { key: 'pending_import', label: 'Pending Import' }, { key: 'pending_registration', label: 'Pending Registration' },
  { key: 'approved', label: 'Approved' }, { key: 'rejected', label: 'Rejected' },
]
const NEEDS_ACTION: RegTab[] = ['pending', 'pending_import', 'pending_registration']

let me: User, cur: OrderFull | null = null, baseline = ''
let tab: RegTab = 'pending', page = 1, size: PageSize = 10, query = '', from = '', to = ''
let rows: OrderRow[] = [], total = 0, totalPages = 1, counts: Counts | null = null
let seq = 0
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
function slotCell(o: OrderFull, slot: 'reg' | 'imp'): string {
  const sig = safeSig(o[`regulatory_${slot}_sig`])
  if (sig) return `<td class="seal-sig"><img src="${sig}" alt="seal"></td>`
  if (!canSign() || o.status !== 'pending_regulatory') return '<td class="seal-sig"><span class="ph">pending</span></td>'
  const other = slot === 'reg' ? o.regulatory_imp_by : o.regulatory_reg_by
  const blocked = other === me.emp
  return `<td class="seal-sig"><input type="text" maxlength="200" placeholder="Note (optional, one line)" data-note="${slot}" ${blocked ? 'disabled' : ''}>
    <button data-sign="${slot}" class="btn ok" ${blocked ? 'disabled title="The same person cannot sign both slots"' : ''}>${blocked ? 'Signed the other slot' : 'Sign'}</button></td>`
}
function renderDetail() {
  const o = cur
  if (!o) { $('detail').innerHTML = '<div class="empty">Select an order above.</div>'; return }
  const keep: Record<string, string> = {}
  qsa<HTMLInputElement>('[data-note]').forEach(i => { keep[i.dataset.note || ''] = i.value })
  const ship = o.items.some(i => i.shipping != null)
  const head: [string, unknown, boolean?][] = [['Supplier', o.supplier, true], ['Date', o.order_date], ['Month', o.month], ['Order Ref', o.order_ref], ['INCO', o.inco_term], ['Currency', o.currency],
    ['Payment', (o.payment_method || '') + (o.credit_days ? ' · ' + o.credit_days + ' days' : '')], ['Shipping', o.shipping_method], ['Market', o.market], ['Prepared by', o.created_by_name], ['Reviewer', o.reviewer_assigned_name]]
  $('detail').innerHTML = `
    <div style="margin-bottom:8px"><b>Order #${o.id}</b> <span class="pill ${seals(o) === 2 ? '' : seals(o) ? 'blue' : 'warn'}">${seals(o)}/2 seals</span> <span class="hint">${esc(o.status.replace(/_/g, ' '))}</span></div>
    <div class="grid">${head.map(([l, v, w]) => `<div class="f ${w ? 'wide' : ''}"><label>${l}</label>${fmt(v) || '&nbsp;'}</div>`).join('')}</div>
    <table class="items"><thead><tr><th style="width:9%">Code</th><th style="width:20%">Description</th><th style="width:7%">Packs</th><th style="width:8%">Price</th>${ship ? '<th style="width:7%">Shipping</th>' : ''}<th style="width:8%">Qty</th><th style="width:9%">Total</th><th style="width:7%">AMS</th><th style="width:9%">Free goods</th><th style="width:8%">Urgency</th><th style="width:8%">ETA</th></tr></thead><tbody>
    ${o.items.map(i => `<tr><td>${fmt(i.product_code)}</td><td>${fmt(i.description)}</td><td>${fmt(i.packs)}</td><td class="n">${numFmt(i.price)}</td>${ship ? `<td class="n">${numFmt(i.shipping)}</td>` : ''}<td class="n">${numFmt(i.quantity)}</td><td class="n">${numFmt(i.total)}</td><td class="n">${numFmt(i.ams)}</td><td>${fmt(i.free_goods)}</td><td>${fmt(i.urgency)}</td><td>${fmt(i.eta)}</td></tr>`).join('')}
    </tbody></table>
    <div class="notes"><b style="font-size:9px;text-transform:uppercase;color:var(--muted)">Notes</b> ${fmt(o.notes)}</div>
    <div class="seal"><div class="seal-title">GS HEALTH - REGULATORY CIRCULATION FOR ORDER PROCESSING</div>
      <table class="seal-t"><tr><th>Registration Status</th><th>IMPORT LICENSE STATUS</th></tr>
      <tr>${slotCell(o, 'reg')}${slotCell(o, 'imp')}</tr>
      <tr>${(['reg', 'imp'] as const).map(f => `<td><b>${fmt(o[`regulatory_${f}_by_name`])}</b> <span>${o[`regulatory_${f}_at`] ? esc(String(o[`regulatory_${f}_at`]).slice(0, 16)) : ''}</span> <i>${fmt(o[`regulatory_${f}_note`])}</i></td>`).join('')}</tr></table></div>
    ${o.status === 'pending_regulatory' ? (canSign() ? '<div class="sign-warn">⚠ Signing stamps your signature and the date on this order and is recorded against your employee number. Two different people must sign the two slots.</div>' : '<div class="sign-warn">View only. Only Regulatory users can sign.</div>') : ''}`
  qsa<HTMLInputElement>('[data-note]').forEach(i => { if (keep[i.dataset.note || '']) i.value = keep[i.dataset.note || ''] })
}
async function openOrder(id: number | string) {
  const o = await Api.order(id)
  cur = o; baseline = fingerprint(o); $('changedBanner').hidden = true
  renderDetail(); renderList()
}
const noteTyped = () => qsa<HTMLInputElement>('[data-note]').some(i => i.value.trim())

/* ---------- live: list, counts and the open order — never overwrites a note being typed ---------- */
async function live() {
  await refreshList()
  if (!cur) return
  let o: OrderFull
  try { o = await Api.order(cur.id) } catch { return }
  if (fingerprint(o) === baseline) return
  if (noteTyped()) { $('changedBanner').hidden = false; return }
  cur = o; baseline = fingerprint(o); renderDetail(); renderList()
  toast(`Order #${o.id} was updated`)
}

async function sign(slot: 'reg' | 'imp') {
  if (!cur) return
  if (!me.signature_image) return toast('Upload your PNG signature first (👤 Profile).', true)
  const note = (document.querySelector<HTMLInputElement>(`[data-note="${slot}"]`)?.value || '').trim()
  if (!(await confirmDialog('Sign seal', `Sign the ${slot === 'reg' ? 'Registration Status' : 'Import License Status'} for order #${cur.id}?`, 'Sign'))) return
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
  $('regTabs').addEventListener('click', e => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]'); if (t) { tab = t.dataset.tab as RegTab; page = 1; void load() } })
  $('pgPrev').onclick = () => { if (page > 1) { page--; void load() } }
  $('pgNext').onclick = () => { if (page < totalPages) { page++; void load() } }
  $('pgSize').onchange = e => { size = Number((e.target as HTMLSelectElement).value) as PageSize; page = 1; void load() }
  input('regSearch').addEventListener('input', debounce(() => { query = input('regSearch').value; page = 1; void load() }, 350))
  input('regFrom').addEventListener('change', () => { from = input('regFrom').value; page = 1; void load() })
  input('regTo').addEventListener('change', () => { to = input('regTo').value; page = 1; void load() })
  $('bRefresh').onclick = () => void live().catch(e => toast((e as Error).message, true))
  $('list').addEventListener('click', e => { const r = (e.target as HTMLElement).closest<HTMLElement>('.reg-row'); if (r) openOrder(r.dataset.id!).then(() => window.scrollTo({ top: document.body.scrollHeight / 3, behavior: 'smooth' })).catch(err => toast((err as Error).message, true)) })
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
