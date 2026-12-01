import '../../styles/order.css'
import { Api, ApiError } from '../../api.ts'
import { goHome, logout, ss, startIdleWatch } from '../../auth.ts'
import { LIVE_MS } from '../../config.ts'
import { startLive } from '../../live.ts'
import { pushUnsubscribe, startNotifications } from '../../notifications.ts'
import { $, confirmDialog, debounce, esc, openProfile, roleLabel, toast } from '../../ui.ts'
import type { Caps, Counts, OrderRow, OrderStatus, PageSize, Perm, User } from '../../types.ts'

const STAGES: { key: OrderStatus; label: string }[] = [
  { key: 'draft', label: 'Draft' }, { key: 'pending_regulatory', label: 'Regulatory' }, { key: 'regulatory_returned', label: 'Returned' }, { key: 'in_review', label: 'In Review' },
  { key: 'pending_approval', label: 'Pending Approval' }, { key: 'approved', label: 'Approved' }, { key: 'rejected', label: 'Rejected' }, { key: 'cancelled', label: 'Cancelled' },
]
const stageLabel = (k: string) => STAGES.find(s => s.key === k)?.label || k.replace(/_/g, ' ')
const ID_QUERY = /^#?\d+$/

let me: User, caps: Caps, perm: Perm = { review: false, approve: false }
let tab: OrderStatus = 'draft', page = 1, size: PageSize = 10, query = '', from = '', to = ''
let counts: Counts | null = null
let rows: OrderRow[] = [], totalPages = 1, total = 0
let reqSeq = 0

const visibleStages = () => STAGES.filter(s => (s.key !== 'draft' && s.key !== 'regulatory_returned') || caps.prepare)
const isFin = () => ['executive_finance', 'manager_finance', 'super_admin'].includes(me.role)
const input = (id: string) => $<HTMLInputElement>(id)

/* the list state lives in the address bar, so Back / refresh / bookmarks keep your place */
function readUrl() {
  const p = new URLSearchParams(location.search)
  const t = p.get('tab') as OrderStatus | null
  if (t && STAGES.some(s => s.key === t)) tab = t
  page = Math.max(1, Number(p.get('page')) || 1)
  const sz = Number(p.get('size')); if ([10, 20, 50].includes(sz)) size = sz as PageSize
  query = p.get('q') || ''; from = p.get('from') || ''; to = p.get('to') || ''
}
function writeUrl() {
  const p = new URLSearchParams()
  p.set('tab', tab); if (page > 1) p.set('page', String(page)); if (size !== 10) p.set('size', String(size))
  if (query) p.set('q', query); if (from) p.set('from', from); if (to) p.set('to', to)
  const s = '?' + p.toString()
  history.replaceState(null, '', s); ss.set('po_list_qs', s)
}

/** an id search (#12 or 12) is applied on the server through ?q= only for text; ids filter the loaded page locally */
const serverQuery = () => (query.trim() && !ID_QUERY.test(query.trim()) ? query.trim() : undefined)

async function refresh() {
  const seq = ++reqSeq
  const filt = { q: serverQuery(), from: from || undefined, to: to || undefined }
  const [c, p] = await Promise.all([Api.counts(filt), Api.orders(page, size, { status: tab, ...filt })])
  if (seq !== reqSeq) return                         // a newer request already answered
  counts = c; rows = p.orders; total = p.total; totalPages = p.total_pages
  if (page > totalPages) { page = totalPages; return refresh() }
  render()
  $('liveAt').textContent = 'Updated ' + new Date().toLocaleTimeString()
}
const load = () => refresh().catch(e => toast((e as Error).message, true))

function render() {
  const stages = visibleStages()
  $('ordTabs').innerHTML = stages.map(s => {
    const n = counts?.counts[s.key] ?? 0
    const attention = s.key !== 'draft' && s.key !== 'approved' && s.key !== 'rejected' && n > 0
    return `<button class="tab ${s.key === tab ? 'on' : ''}" role="tab" data-tab="${s.key}">${s.label}<span class="cnt ${attention ? 'has' : ''}">${n}</span></button>`
  }).join('')

  const idq = ID_QUERY.test(query.trim()) ? query.trim().replace('#', '') : ''
  const shown = idq ? rows.filter(o => String(o.id) === idq) : rows
  const day = (o: OrderRow) => String(o.order_date || o.created_at || '').slice(0, 10)
  $('ordList').innerHTML = shown.length ? shown.map(o => {
    const who = o.status === 'approved' ? 'Approved by ' + (o.approved_by_name || '—')
      : o.status === 'pending_approval' ? 'Reviewed by ' + (o.reviewed_by_name || '—')
      : o.status === 'in_review' ? 'Reviewer: ' + (o.reviewer_assigned_name || '—')
      : o.status === 'pending_regulatory' ? `Seals ${(o.regulatory_reg_by ? 1 : 0) + (o.regulatory_imp_by ? 1 : 0)}/2` : (o.created_by_name || '')
    const note = o.reject_reason && (o.status === 'draft' || o.status === 'rejected') ? ` <span class="rj" title="${esc(o.reject_reason)}">↩ ${esc(o.reject_reason)}</span>` : ''
    const an = o.status === 'approved' && o.has_approver_note ? ` <span class="nt ${o.approver_note_ack_at ? 'ack' : 'new'}">${o.approver_note_ack_at ? '✓ note acknowledged' : '● approval note' + (o.created_by === me.emp ? ' — please acknowledge' : '')}</span>` : ''
    const del = o.status === 'draft' && caps.prepare && o.created_by === me.emp ? `<button class="del-btn" data-del="${o.id}" title="Delete draft">×</button>` : '<span></span>'
    return `<a class="ord-row" href="order.html?id=${o.id}" data-id="${o.id}"><b>#${o.id}</b>` +
      `<span class="g">${esc(o.supplier || '(no supplier)')}${o.order_ref ? ' · ' + esc(o.order_ref) : ''}${note}${an}</span>` +
      `<span class="g">${esc(who)}</span><span class="g">${esc(day(o))}</span>` +
      `<span class="amt">${esc(Number(o.total_value || 0).toFixed(2))} ${esc(o.currency || '')}</span>${del}</a>`
  }).join('') : `<div class="empty">No ${esc(stageLabel(tab).toLowerCase())} orders${query || from || to ? ' match your search' : ''}.</div>`

  const first = total ? (page - 1) * size + 1 : 0, last = Math.min(page * size, total)
  $('pgInfo').textContent = total ? `${first}–${last} of ${total}` : '0 orders'
  $('pgNum').textContent = `Page ${page} / ${totalPages}`
  $<HTMLButtonElement>('pgPrev').disabled = page <= 1; $<HTMLButtonElement>('pgNext').disabled = page >= totalPages
  $<HTMLSelectElement>('pgSize').value = String(size)
  writeUrl()
}

function wire() {
  $('ordTabs').addEventListener('click', e => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]'); if (!t) return
    tab = t.dataset.tab as OrderStatus; page = 1; void load()
  })
  $('pgPrev').onclick = () => { if (page > 1) { page--; void load() } }
  $('pgNext').onclick = () => { if (page < totalPages) { page++; void load() } }
  $('pgSize').onchange = e => { size = Number((e.target as HTMLSelectElement).value) as PageSize; page = 1; void load() }
  input('ordSearch').addEventListener('input', debounce(() => { query = input('ordSearch').value; page = 1; void load() }, 350))
  input('ordFrom').addEventListener('change', () => { from = input('ordFrom').value; page = 1; void load() })
  input('ordTo').addEventListener('change', () => { to = input('ordTo').value; page = 1; void load() })
  $('bRefresh').onclick = () => void load()
  $('ordList').addEventListener('click', async e => {
    const d = (e.target as HTMLElement).closest<HTMLElement>('[data-del]'); if (!d) return
    e.preventDefault(); e.stopPropagation()
    if (!(await confirmDialog('Delete draft', `Delete draft #${d.dataset.del}?`, 'Delete', true))) return
    try { await Api.remove(Number(d.dataset.del)); toast('Draft deleted'); await load() } catch (err) { toast((err as Error).message, true) }
  })
  $('bNew').onclick = () => { location.href = 'order.html' }
  $('bBack').onclick = goHome
  $('bOut').onclick = () => { void pushUnsubscribe().finally(() => logout()) }
  $('bSig').onclick = () => openProfile({ me, onSaved: u => { $('whoChip').textContent = `${u.name} · ${roleLabel(u.role)}` } })
}

async function boot() {
  const m = await Api.me()
  me = m.user; caps = m.caps
  if (me.must_change_password) return goHome()
  if (me.role === 'regulatory') { location.replace('regulatory.html'); return }
  perm = await Api.appConfig()
  $('whoChip').textContent = `${me.name} · ${roleLabel(me.role)}`
  $('bNew').hidden = !caps.prepare
  readUrl()
  if (!new URLSearchParams(location.search).get('tab'))
    tab = caps.prepare ? 'draft' : perm.review ? 'in_review' : (perm.approve || isFin()) ? 'pending_approval' : 'in_review'
  if (!visibleStages().some(s => s.key === tab)) tab = visibleStages()[0].key
  input('ordSearch').value = query; input('ordFrom').value = from; input('ordTo').value = to
  wire()
  await load()
  const flash = ss.get('po_flash'); if (flash) { ss.del('po_flash'); toast(flash) }
  const live = startLive(refresh, LIVE_MS)
  startNotifications({ me, perm, onChange: () => live.trigger() })
  if (!me.signature_image && (caps.prepare || perm.review || perm.approve)) toast('Upload your PNG signature (👤 Profile) before submitting, reviewing or approving.')
}

startIdleWatch()
if (!ss.get('po_jwt')) goHome()
else boot().catch(e => { if (!(e instanceof ApiError)) toast((e as Error).message, true); else if (e.status === 0) toast(e.message, true) })
