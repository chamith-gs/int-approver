import { detailsHtml } from '../../regdetails.ts'
import '../../styles/order.css'
import { Api, ApiError } from '../../api.ts'
import { goHome, logout, ss, startIdleWatch } from '../../auth.ts'
import { ORDER_LIVE_MS } from '../../config.ts'
import { startLive } from '../../live.ts'
import { pushUnsubscribe, startNotifications } from '../../notifications.ts'
import { stampHtml, regNotesHtml } from '../../stamp.ts'
import logoUrl from '../../assets/gsh-logo.png'
import { $, confirmDialog, esc, modal, openProfile, promptDialog, qsa, roleLabel, safeSig, showIf, sigHtml, toast } from '../../ui.ts'
import type { Caps, OrderFull, OrderStatus, Perm, Resolution, User } from '../../types.ts'
import { loadAms, loadProducts, loadStock, wireAdminModals } from './data.ts'
import { addRow, collect, exportCSV, fill, growAll, initSheet, reapplyReference } from './sheet.ts'

let me: User, caps: Caps, perm: Perm = { review: false, approve: false }
let cur: OrderFull | null = null            // the order as last loaded from the server (null = new, unsaved)
let dirty = false                           // the form has edits that are not saved yet
let busy = false
let baseline = ''                           // fingerprint of `cur`, used to notice changes made by other people

const STAGE_LABEL: Record<OrderStatus, string> = {
  draft: 'Draft', pending_regulatory: 'Regulatory', regulatory_returned: 'Returned from Regulatory', cancelled: 'Cancelled', in_review: 'In Review', pending_approval: 'Pending Approval', approved: 'Approved', rejected: 'Rejected',
}
const isFin = () => ['executive_finance', 'manager_finance', 'super_admin'].includes(me.role)
const canReadNotes = () => ['director_finance', 'super_admin'].includes(me.role)
const sealsDone = (o: OrderFull | null) => !!(o && o.regulatory_reg_by && o.regulatory_imp_by)
const fingerprint = (o: OrderFull) => [o.updated_at, o.status, o.approver_note_ack_at || '', o.regulatory_reg_by || '', o.regulatory_imp_by || '', JSON.stringify(o)].join('|')   // full content, so edits inside the same second are still noticed
const listUrl = (tab?: string) => {
  if (tab) return 'orders.html?tab=' + tab
  return 'orders.html' + (ss.get('po_list_qs') || '')
}
const leaveTo = (url: string, flash?: string) => { dirty = false; if (flash) ss.set('po_flash', flash); location.href = url }

/* ---------- editability ---------- */
const returned = () => !!cur && cur.status === 'regulatory_returned' && cur.created_by === me.emp
const mine = () => !cur || cur.created_by === me.emp
const canEdit = () => caps.prepare && mine() && (!cur || cur.status === 'draft')
const canReviewNow = () => !!cur && cur.status === 'in_review' && perm.review && cur.reviewer_assigned === me.emp && cur.created_by !== me.emp
const editable = () => canEdit() || canReviewNow()

function refreshUi() {
  const st = cur ? cur.status : 'new'
  const edit = canEdit(), rev = canReviewNow()
  const apr = !!cur && st === 'pending_approval' && perm.approve && cur.created_by !== me.emp && cur.reviewed_by !== me.emp && (!cur.regulatory_required || sealsDone(cur))
  const rejApr = !!cur && st === 'pending_approval' && perm.approve && cur.created_by !== me.emp
  const force = !!cur && st === 'pending_approval' && isFin() && !sealsDone(cur)
  showIf($('bNew'), caps.prepare && !!cur)
  showIf($('bSave'), edit); showIf($('bSubmit'), edit); showIf($('bAddRow'), edit || rev)
  showIf($('bReview'), rev); showIf($('bApprove'), apr); showIf($('bReject'), rev || rejApr); showIf($('bForceReg'), force)
  showIf($('bProducts'), !!caps.manage_data); showIf($('bAms'), !!caps.manage_data); showIf($('bStock'), !!caps.manage_data)
  $('loadingHint').hidden = true; $('sheetBody').hidden = false
  $('stChip').textContent = cur ? `#${cur.id} · ${STAGE_LABEL[cur.status] || cur.status}` : 'New order'
  $('sheetBody').classList.toggle('ro', !(edit || rev))
  let hint = ''
  if (cur && st === 'in_review' && !rev) hint = 'Assigned reviewer: ' + (cur.reviewer_assigned_name || '—')
  else if (cur && st === 'pending_regulatory') hint = `Waiting for the two regulatory seals (${(cur.regulatory_reg_by ? 1 : 0) + (cur.regulatory_imp_by ? 1 : 0)}/2)`
  else if (cur && st === 'pending_approval' && cur.regulatory_required && !sealsDone(cur)) hint = 'Regulatory seals incomplete'
  $('stHint').textContent = hint
  paintReturn(); paintSigs(cur); paintSeal(cur); paintAdvisory(); paintApprovalNote()
  growAll()
}

function paintSigs(o: OrderFull | null) {
  const set = (k: string, sig: unknown, name: string | null | undefined, at: string | null | undefined) => {
    const s = safeSig(sig)
    $('sig' + k).innerHTML = s ? sigHtml(s, `PO #${o?.id ?? ''} · ${(at || '').slice(0, 10)}`) : '<span class="sig-ph">—</span>'
    $('sig' + k + 'N').textContent = name || ''
    $('sig' + k + 'D').textContent = s && at ? at.slice(0, 16) : ''
  }
  set('Prep', o?.prepared_sig, o?.created_by_name || o?.prepared_by, o?.submitted_at)
  set('Rev', o?.reviewed_sig, o?.reviewed_by_name, o?.reviewed_at)
  set('App', o?.approved_sig, o?.approved_by_name, o?.approved_at)
  $('approvedSeal').classList.toggle('on', o?.status === 'approved')
}
function paintSeal(o: OrderFull | null) {
  const notes = o ? regNotesHtml(o) : ''
  const on = !!o && !!(o.regulatory_required || o.regulatory_reg_by || o.regulatory_imp_by || notes)
  $('sealBox').style.display = on || o?.status === 'approved' ? 'flex' : 'none'   // an approved order shows the APPROVED seal in this row, regulatory or not
  $('regDetailsHost').innerHTML = o ? detailsHtml(o.items) : ''
  if (!on || !o) { $('stampHost').innerHTML = ''; $('regNotesHost').innerHTML = ''; return }
  $('stampHost').innerHTML = stampHtml(o)
  $('regNotesHost').innerHTML = notes
}

/* banners + the preparer's answer to a regulatory return (kept outside #sheetBody, which is read-only) */
let resolveKey = ''
function paintReturn() {
  const o = cur
  let msg = ''
  if (o && o.status === 'draft' && o.reject_reason) msg = 'Returned: ' + o.reject_reason
  else if (o && o.status === 'cancelled') msg = 'This order was cancelled' + (o.cancel_reason ? ': ' + o.cancel_reason : '.')
  else if (o && o.resolve_note && ['in_review', 'pending_approval'].includes(o.status)) msg = 'Preparer’s note after the regulatory review: ' + o.resolve_note
  else if (o && o.status === 'regulatory_returned' && !returned()) msg = 'Returned from Regulatory — waiting for the preparer to change the ETA or remove the flagged products.'
  $('returnBanner').hidden = !msg; $('returnText').textContent = msg
  const box = $('resolvePanel')
  if (!o || !returned()) { box.hidden = true; box.innerHTML = ''; resolveKey = ''; return }
  const key = String(o.id) + '|' + o.updated_at
  if (key === resolveKey && !box.hidden) return                     // keep what the preparer has typed
  resolveKey = key; box.hidden = false
  const toApprover = o.regulatory_return_to === 'pending_approval'
  const fl = o.items.filter(i => i.reg_flag_no && !i.removed).sort((a, b) => (a.reg_flag_no || 0) - (b.reg_flag_no || 0))
  box.innerHTML = `<h3>Returned from Regulatory</h3><p>For each flagged product, change the ETA (the new date must differ), remove it, or ignore the note and proceed as is. Nothing else on the order can be changed. The order then goes to ${toApprover ? 'the approver' : 'the reviewer'}.</p>` +
    fl.map(it => `<div class="fl-card" data-id="${it.id}"><div class="fl-head"><b>*${it.reg_flag_no}</b>${esc(it.product_code || '')} <span>${esc(it.description || '')} · current ETA ${esc(it.eta || '—')}</span></div>
      <div class="fl-note">${esc(it.reg_flag_note || '')}</div>
      <div class="fl-opts"><label><input type="radio" name="fl${it.id}" value="eta"> Change ETA to <input type="date" class="fl-date" value="${esc(it.eta || '')}"></label>
      <label><input type="radio" name="fl${it.id}" value="remove"> Remove this product</label>
      <label><input type="radio" name="fl${it.id}" value="ignore"> Ignore and proceed (no change)</label></div></div>`).join('') +
    `<label class="fl-nl" for="flNote">Note (required) — kept for Regulatory and seen by the ${toApprover ? 'approver' : 'reviewer'}</label><textarea class="fl-text" id="flNote" rows="2" maxlength="500" placeholder="e.g. Supplier confirmed the new shipment date"></textarea><div class="fl-msg" id="flMsg"></div><div class="fl-actions"><button class="go" id="flGo" type="button">Send to ${toApprover ? 'approver' : 'reviewer'}…</button><button class="cancel" id="flCancel" type="button">Cancel this order…</button></div>`
  box.querySelectorAll<HTMLInputElement>('.fl-date').forEach(d => { d.onfocus = () => { const r = d.closest('.fl-card')!.querySelector<HTMLInputElement>('input[value=eta]'); if (r) r.checked = true } })
  $('flGo').onclick = () => void resolveNow()
  $('flCancel').onclick = () => void cancelNow()
}
async function resolveNow() {
  if (!cur || busy) return
  const out: Resolution[] = []
  for (const card of qsa<HTMLElement>('#resolvePanel .fl-card')) {
    const id = Number(card.dataset.id), pick = card.querySelector<HTMLInputElement>('input[type=radio]:checked')
    const no = card.querySelector('.fl-head b')?.textContent
    if (!pick) { $('flMsg').textContent = `Choose an action for ${no}.`; return }
    if (pick.value === 'remove') out.push({ item_id: id, action: 'remove' })
    else if (pick.value === 'ignore') out.push({ item_id: id, action: 'ignore' })
    else {
      const eta = card.querySelector<HTMLInputElement>('.fl-date')!.value
      if (!eta) { $('flMsg').textContent = `Pick the new ETA for ${no}.`; return }
      out.push({ item_id: id, action: 'eta', eta })
    }
  }
  const note = ($('flNote') as HTMLTextAreaElement).value.trim()
  if (!note) { $('flMsg').textContent = 'Add a note for Regulatory about your decisions.'; return }
  $('flMsg').textContent = ''
  const all = out.length === qsa('#resolvePanel .fl-card').length && out.every(r => r.action === 'remove') && cur.items.filter(i => !i.removed).length === out.length
  const ok = all
    ? await confirmDialog('Cancel order', 'Every product on this order would be removed, so the whole order will be cancelled and archived.', 'Cancel order', true)
    : await confirmDialog(cur.regulatory_return_to === 'pending_approval' ? 'Send to approver' : 'Send to reviewer', `Your decisions and note are recorded and the order goes to the ${cur.regulatory_return_to === 'pending_approval' ? 'approver' : 'reviewer'}. It will not return to Regulatory. Your password is needed.`, 'Send')
  if (!ok) return
  busy = true
  try { const r = await Api.resolveRegulatory(cur.id, out, note); leaveTo(listUrl(r.status === 'cancelled' ? 'cancelled' : r.status), r.status === 'cancelled' ? `Order #${cur.id} cancelled` : `Order #${cur.id} sent to the ${r.status === 'pending_approval' ? 'approver' : 'reviewer'}`) }
  catch (e) { toast((e as Error).message, true) } finally { busy = false }
}
async function cancelNow() {
  if (!cur || busy) return
  const reason = await promptDialog('Cancel order', 'Reason for cancelling (required)', { required: true, okLabel: 'Cancel order', danger: true }); if (!reason) return
  busy = true
  try { await Api.cancel(cur.id, reason); leaveTo(listUrl('cancelled'), `Order #${cur.id} cancelled`) }
  catch (e) { toast((e as Error).message, true) } finally { busy = false }
}

/* notes for the Director Finance: written by executive/manager finance, read only by Director Finance (and super admin) */
function paintAdvisory() {
  const st = cur?.status, writer = !!cur && isFin() && st === 'pending_approval', reader = !!cur && canReadNotes()
  $('advisory').hidden = !(writer || reader); $('advAdd').hidden = !writer
  const notes = reader && cur ? cur.order_notes : []
  $('advList').innerHTML = reader ? (notes.length ? notes.map(n =>
    `<div class="adv-n"><b>${esc(n.author_name || n.author)}</b> <span>${esc(String(n.created_at || '').slice(0, 16))}</span><div>${esc(n.note)}</div></div>`).join('')
    : '<div class="empty" style="padding:8px">No notes on this order.</div>') : ''
}

/* the approver's instruction note: the order itself is never changed — this note is what travels with it */
function paintApprovalNote() {
  const o = cur, has = !!o && !!o.approver_note
  $('noteBanner').hidden = !has
  const pr = $('apprNotePrint'); pr.classList.toggle('on', has)
  if (!has || !o) { pr.textContent = ''; return }
  const who = o.approver_note_by_name || o.approver_note_by || 'Approver', at = String(o.approver_note_at || '').slice(0, 16)
  $('noteText').innerHTML = `<b>Approval note</b> — ${esc(who)}, ${esc(at)}<br>${esc(o.approver_note)}` +
    (o.approver_note_ack_at ? `<br><i>Acknowledged ${esc(String(o.approver_note_ack_at).slice(0, 16))}${o.approver_note_ack_by === o.created_by ? ' by ' + esc(o.created_by_name || '') : ''}</i>` : '')
  showIf($('bAck'), o.created_by === me.emp && !o.approver_note_ack_at)
  pr.textContent = `APPROVAL NOTE (${who}, ${at}): ${o.approver_note}`
}

/* ---------- loading ---------- */
function show(o: OrderFull | null) {
  cur = o; dirty = false
  fill(o || {}); baseline = o ? fingerprint(o) : ''
  $('changedBanner').hidden = true
  refreshUi()
}
async function openOrder(id: number | string) { show(await Api.order(id)); history.replaceState(null, '', 'order.html?id=' + id) }

/* ---------- live check on the open order ---------- */
async function checkOrder() {
  if (!cur || busy) return
  const o = await Api.order(cur.id)
  $('liveAt').textContent = 'Checked ' + new Date().toLocaleTimeString()
  if (fingerprint(o) === baseline) return
  if (editable() && dirty) {             // never overwrite a form that is being edited
    $('changedText').textContent = 'This order was changed by someone else while you are editing. Your edits are kept. Reload to see the latest (your unsaved edits will be lost).'
    $('changedBanner').hidden = false
    return
  }
  const statusChanged = o.status !== cur.status
  show(o)
  toast(statusChanged ? `Order moved to ${STAGE_LABEL[o.status]}` : 'Order updated')
}

/* ---------- dialogs ---------- */
async function submitDialog(): Promise<{ reviewer: string; reg: boolean } | null> {
  let reviewers
  try { reviewers = await Api.reviewers() } catch (e) { toast((e as Error).message, true); return null }
  if (!reviewers.length) { toast('No active reviewer accounts found. Ask your manager to add them.', true); return null }
  return new Promise(resolve => {
    const m = modal('Submit order', `
      <div><label>Send to reviewer</label>
        ${reviewers.map(r => `<label class="cm-radio"><input type="radio" name="smRev" value="${esc(r.emp)}"> <span><b>${esc(r.name)}</b> <span style="color:#5a6675">— ${esc(roleLabel(r.role))}</span></span></label>`).join('')}</div>
      <div><label>Does this order need regulatory approval?</label>
        <label class="cm-radio"><input type="radio" name="smReg" value="1"> Yes — send to Regulatory first, then to the reviewer</label>
        <label class="cm-radio"><input type="radio" name="smReg" value="0"> No — send straight to the reviewer</label></div>
      <div class="cm-warn">⚠ Your signature will be stamped on this order. It is your responsibility to state correctly whether regulatory approval is needed. All submissions are recorded against your employee number.</div>
      <div class="cm-msg err" id="smMsg"></div>
      <div class="cm-row"><button class="cm-btn" type="button" id="smNo">Cancel</button><button class="cm-btn go" type="button" id="smOk">Submit</button></div>`, { closable: false })
    m.q('#smNo').onclick = () => { m.close(); resolve(null) }
    m.q('#smOk').onclick = () => {
      const rv = m.el.querySelector<HTMLInputElement>('input[name=smRev]:checked'), rg = m.el.querySelector<HTMLInputElement>('input[name=smReg]:checked')
      if (!rv) { m.q('#smMsg').textContent = 'Choose a reviewer.'; return }
      if (!rg) { m.q('#smMsg').textContent = 'Say whether regulatory approval is needed.'; return }
      m.close(); resolve({ reviewer: rv.value, reg: rg.value === '1' })
    }
  })
}
function approveDialog(): Promise<string | null> {
  return new Promise(resolve => {
    const m = modal('Approve order', `
      <p class="cm-note" style="color:var(--text);font-size:13px">Your signature will be applied. This is recorded against your employee number.</p>
      <div><label>Approval note (optional)</label>
        <textarea id="apNote" rows="3" maxlength="1000" placeholder="e.g. Change quantity 100 → 80 when ordering from the supplier"></textarea></div>
      <div class="cm-warn">The order itself is not changed. If you attach a note it is saved with the approval, cannot be edited afterwards, is printed in red under the sign-off, and the preparer is asked to acknowledge it.</div>
      <div class="cm-row"><button class="cm-btn" type="button" id="apNo">Cancel</button><button class="cm-btn go" type="button" id="apOk">Approve</button></div>`, { closable: false })
    m.q('#apNo').onclick = () => { m.close(); resolve(null) }
    m.q('#apOk').onclick = () => { const v = m.q<HTMLTextAreaElement>('#apNote').value.trim(); m.close(); resolve(v) }
  })
}

/* ---------- actions ---------- */
type Kind = 'save' | 'submit' | 'review' | 'approve' | 'reject' | 'forcereg'
async function act(kind: Kind) {
  if (busy) return
  const needSig = ['submit', 'review', 'approve'].includes(kind)
  if (needSig && !me.signature_image) return toast('Upload your PNG signature first (👤 Profile).', true)
  busy = true; qsa<HTMLButtonElement>('.actionbar button').forEach(b => { b.disabled = true })
  try {
    if (kind === 'save' || kind === 'submit') {
      const data = collect()
      if (cur?.id) await Api.update(cur.id, data)
      else { const r = await Api.create(data); history.replaceState(null, '', 'order.html?id=' + r.id); cur = { id: r.id, status: 'draft', created_by: me.emp } as OrderFull }
      const id = cur!.id
      if (kind === 'submit') {
        const d = await submitDialog()
        if (!d) { await openOrder(id); return toast('Draft saved. Not submitted.') }
        const r = await Api.submit(id, d.reviewer, d.reg)
        return leaveTo(listUrl(r.status === 'pending_regulatory' ? 'pending_regulatory' : 'in_review'),
          r.status === 'pending_regulatory' ? `Order #${id} submitted: sent to Regulatory` : `Order #${id} submitted: sent to the reviewer`)
      }
      await openOrder(id); toast('Draft saved')
    } else if (cur) {
      const id = cur.id
      if (kind === 'review') {
        await Api.reviewEdit(id, collect()); await Api.review(id)
        leaveTo(listUrl('pending_approval'), `Order #${id} reviewed: sent for approval`)
      } else if (kind === 'approve') {
        const note = await approveDialog(); if (note === null) return
        const r = await Api.approve(id, note)
        leaveTo(listUrl('approved'), r.note ? `Order #${id} approved, with your note` : `Order #${id} approved`)
      } else if (kind === 'forcereg') {
        if (!(await confirmDialog('Send to Regulatory', 'Send this order to Regulatory approval? After both seals it returns here for approval.', 'Send'))) return
        await Api.forceRegulatory(id); leaveTo(listUrl('pending_regulatory'), `Order #${id} sent to Regulatory`)
      } else if (kind === 'reject') {
        const reason = await promptDialog('Reject order', 'Reason for rejection (required)', { required: true, okLabel: 'Reject', danger: true }); if (!reason) return
        const r = await Api.reject(id, reason)
        leaveTo(listUrl('rejected'), `Order #${id} rejected. Draft #${r.draft_id} returned to the preparer.`)
      }
    }
  } catch (e) {
    toast((e as Error).message, true)
    if (cur?.id && (e as ApiError).status === 409) void checkOrder().catch(() => {})
  } finally { busy = false; if (!document.hidden) { qsa<HTMLButtonElement>('.actionbar button').forEach(b => { b.disabled = false }); refreshUi() } }
}

function wire() {
  const guardLeave = async (go: () => void) => {
    if (dirty && !(await confirmDialog('Unsaved changes', 'You have unsaved changes on this order. Leave without saving?', 'Leave', true))) return
    dirty = false; go()
  }
  $('bBack').onclick = () => void guardLeave(() => { location.href = listUrl() })
  $('bNew').onclick = () => void guardLeave(() => { location.href = 'order.html' })
  $('bOut').onclick = () => void guardLeave(() => { void pushUnsubscribe().finally(() => logout()) })
  $('bSig').onclick = () => openProfile({ me, onSaved: u => { $('whoChip').textContent = `${u.name} · ${roleLabel(u.role)}` } })
  $('bAddRow').onclick = () => { addRow(); dirty = true }
  $('bCsv').onclick = exportCSV
  $('bPrint').onclick = () => window.print()
  for (const [id, k] of [['bSave', 'save'], ['bSubmit', 'submit'], ['bReview', 'review'], ['bApprove', 'approve'], ['bReject', 'reject'], ['bForceReg', 'forcereg']] as const)
    $(id).onclick = () => void act(k)
  $('bRefresh').onclick = () => void checkOrder().catch(e => toast((e as Error).message, true))
  $('bReload').onclick = async () => { if (cur) try { await openOrder(cur.id) } catch (e) { toast((e as Error).message, true) } }
  $('bAck').onclick = async () => {
    if (!cur) return
    try { await Api.ackNote(cur.id); toast('Thank you — acknowledged'); await openOrder(cur.id) } catch (e) { toast((e as Error).message, true) }
  }
  $('advBtn').onclick = async () => {
    const t = $<HTMLInputElement>('advText').value.trim(); if (!t || !cur) return
    try { await Api.addNote(cur.id, t); $<HTMLInputElement>('advText').value = ''; toast('Note sent to the Director Finance'); if (canReadNotes()) await openOrder(cur.id) }
    catch (e) { toast((e as Error).message, true) }
  }
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = '' } })
}

async function boot() {
  ($('printLogo') as HTMLImageElement).src = logoUrl
  const m = await Api.me()
  me = m.user; caps = m.caps
  if (me.must_change_password) return goHome()
  if (me.role === 'regulatory') { location.replace('regulatory.html'); return }
  perm = await Api.appConfig()
  $('whoChip').textContent = `${me.name} · ${roleLabel(me.role)}`
  initSheet(() => { if (editable()) dirty = true })
  wireAdminModals(reapplyReference)
  wire()
  const id = new URLSearchParams(location.search).get('id')
  const [order] = await Promise.all([id ? Api.order(id).catch((e: Error) => { toast(e.message, true); return null }) : Promise.resolve(null), loadProducts(), loadAms(), loadStock()])
  if (id && !order) { $('loadingHint').textContent = 'This order could not be opened. Use “← Orders” to go back.'; return }
  show(order)
  if (!id && !caps.prepare) { $('loadingHint').hidden = false; $('loadingHint').textContent = 'Open an order from the list.'; $('sheetBody').hidden = true }
  startLive(checkOrder, ORDER_LIVE_MS)
  startNotifications({ me, perm })
  if (!me.signature_image && (caps.prepare || perm.review || perm.approve)) toast('Upload your PNG signature (👤 Profile) before submitting, reviewing or approving.')
}

startIdleWatch()
if (!ss.get('po_jwt')) goHome()
else boot().catch(e => { if (e instanceof ApiError && e.status !== 0) return; toast((e as Error).message, true) })
