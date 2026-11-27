const { $, esc, api, toast, ROLE_LABEL } = App;
let me = null, cur = null, ORDERS = [], mySig = null;
const safeSig = s => (typeof s === 'string' && /^data:image\/png;base64,/.test(s)) ? s : null;
const canSign = () => me.role === 'regulatory';       // super admin can look but not seal
const fmt = v => (v === null || v === undefined || v === '') ? '' : esc(v);
const num = v => (v === null || v === undefined || v === '' || !isFinite(+v)) ? '' : Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 });
const seals = o => (o.regulatory_reg_by ? 1 : 0) + (o.regulatory_imp_by ? 1 : 0);

async function loadList() {
  try { ORDERS = ((await api('/orders')).orders || []).filter(o => o.status === 'pending_regulatory'); }
  catch (e) { ORDERS = []; toast(e.message, true); }
  renderList();
}
function renderList() {
  $('list').innerHTML = ORDERS.length ? ORDERS.map(o => `
    <div class="row ${cur && cur.id === o.id ? 'sel' : ''}" data-id="${o.id}"><b>#${o.id}</b>
      <span class="g">${esc(o.supplier || '(no supplier)')}${o.order_ref ? ' · ' + esc(o.order_ref) : ''}</span>
      <span class="g">${esc(o.created_by_name || '')}</span><span class="g">${esc(String(o.order_date || o.created_at || '').slice(0, 10))}</span>
      <span class="g" style="text-align:right">${esc(Number(o.total_value || 0).toFixed(2))} ${esc(o.currency || '')}</span>
      <span class="pill ${o.seals ? 'half' : ''}" data-seals="${o.id}">awaiting seals</span></div>`).join('')
    : '<div class="empty">Nothing is waiting for regulatory seals.</div>';
}
$('list').addEventListener('click', e => { const r = e.target.closest('.row'); if (r) openOrder(r.dataset.id).catch(err => toast(err.message, true)); });

async function openOrder(id) {
  cur = (await api('/orders/' + id)).order;
  renderDetail(); renderList();
  const pill = document.querySelector(`[data-seals="${id}"]`); if (pill) { pill.textContent = seals(cur) + '/2 seals'; pill.classList.toggle('half', seals(cur) === 1); }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function slotCell(o, slot, f) {
  const sig = safeSig(o[f + '_sig']);
  if (sig) return `<td class="seal-sig"><img src="${sig}" alt="seal"></td>`;
  if (!canSign() || o.status !== 'pending_regulatory') return '<td class="seal-sig"><span class="ph">pending</span></td>';
  const other = slot === 'reg' ? o.regulatory_imp_by : o.regulatory_reg_by;
  const blocked = other === me.emp;
  return `<td class="seal-sig"><input type="text" maxlength="200" placeholder="Note (optional, one line)" data-note="${slot}" ${blocked ? 'disabled' : ''}>
    <button data-sign="${slot}" style="background:var(--success);color:#fff" ${blocked ? 'disabled title="The same person cannot sign both slots"' : ''}>${blocked ? 'Signed the other slot' : 'Sign'}</button></td>`;
}
function renderDetail() {
  const o = cur; if (!o) return;
  const ship = o.items.some(i => i.shipping != null && i.shipping !== '');
  const head = [['Supplier', o.supplier, 1], ['Date', o.order_date], ['Month', o.month], ['Order Ref', o.order_ref], ['INCO', o.inco_term], ['Currency', o.currency],
    ['Payment', (o.payment_method || '') + (o.credit_days ? ' · ' + o.credit_days + ' days' : '')], ['Shipping', o.shipping_method], ['Market', o.market], ['Prepared by', o.created_by_name], ['Reviewer', o.reviewer_assigned_name]];
  $('detail').innerHTML = `
    <div style="margin-bottom:8px"><b>Order #${o.id}</b> <span class="pill ${seals(o) ? 'half' : ''}">${seals(o)}/2 seals</span></div>
    <div class="grid">${head.map(([l, v, w]) => `<div class="f ${w ? 'wide' : ''}"><label>${l}</label>${fmt(v) || '&nbsp;'}</div>`).join('')}</div>
    <table class="items"><thead><tr><th style="width:9%">Code</th><th style="width:20%">Description</th><th style="width:7%">Packs</th><th style="width:8%">Price</th>${ship ? '<th style="width:7%">Shipping</th>' : ''}<th style="width:8%">Qty</th><th style="width:9%">Total</th><th style="width:7%">AMS</th><th style="width:9%">Free goods</th><th style="width:8%">Urgency</th><th style="width:8%">ETA</th></tr></thead><tbody>
    ${o.items.map(i => `<tr><td>${fmt(i.product_code)}</td><td>${fmt(i.description)}</td><td>${fmt(i.packs)}</td><td class="n">${num(i.price)}</td>${ship ? `<td class="n">${num(i.shipping)}</td>` : ''}<td class="n">${num(i.quantity)}</td><td class="n">${num(i.total)}</td><td class="n">${num(i.ams)}</td><td>${fmt(i.free_goods)}</td><td>${fmt(i.urgency)}</td><td>${fmt(i.eta)}</td></tr>`).join('')}
    </tbody></table>
    <div class="notes"><b style="font-size:9px;text-transform:uppercase;color:var(--muted)">Notes</b> ${fmt(o.notes)}</div>
    <div class="seal"><div class="seal-title">GS HEALTH - REGULATORY CIRCULATION FOR ORDER PROCESSING</div>
      <table class="seal-t"><tr><th>Registration Status</th><th>IMPORT LICENSE STATUS</th></tr>
      <tr>${slotCell(o, 'reg', 'regulatory_reg')}${slotCell(o, 'imp', 'regulatory_imp')}</tr>
      <tr>${['regulatory_reg', 'regulatory_imp'].map(f => `<td><b>${fmt(o[f + '_by_name'])}</b> <span>${o[f + '_at'] ? esc(String(o[f + '_at']).slice(0, 16)) : ''}</span> <i>${fmt(o[f + '_note'])}</i></td>`).join('')}</tr></table></div>
    ${canSign() ? '<div class="sign-warn">⚠ Signing stamps your signature and the date on this order and is recorded against your employee number. Two different people must sign the two slots. You will be asked for your password.</div>' : '<div class="sign-warn">View only. Only Regulatory users can sign.</div>'}`;
}

$('detail').addEventListener('click', async e => {
  const b = e.target.closest('[data-sign]'); if (!b || !cur) return;
  if (!mySig) return toast('Upload your PNG signature first (👤 Profile).', true);
  const slot = b.dataset.sign, note = (document.querySelector(`[data-note="${slot}"]`) || {}).value || '';
  if (!confirm(`Sign the ${slot === 'reg' ? 'Registration Status' : 'Import License Status'} for order #${cur.id}?`)) return;
  try {
    const r = await api(`/orders/${cur.id}/regulatory-sign`, 'PATCH', { slot, note: note.trim() });
    toast(r.status === 'pending_regulatory' ? 'Signed. Waiting for the second regulatory signature.' : 'Both seals complete. The order has gone to the reviewer.');
    await loadList();
    if (r.status === 'pending_regulatory') await openOrder(cur.id); else { cur = null; $('detail').innerHTML = '<div class="empty">Select an order above.</div>'; }
  } catch (err) { toast(err.message, true); }
});

$('bBack').onclick = () => App.home();
$('bOut').onclick = () => App.signOut();
$('bPrint').onclick = () => window.print();
$('bProfile').onclick = () => App.openProfile({ me, onSaved: u => { mySig = safeSig(u.signature_image); $('who').textContent = `${u.name} · ${ROLE_LABEL[u.role] || u.role}`; } });

(async () => {
  if (!App.getToken()) return App.home();
  try {
    const r = await api('/me'); me = r.user;
    if (me.must_change_password || !['regulatory', 'super_admin'].includes(me.role)) return App.home();
    mySig = safeSig(me.signature_image);
    $('who').textContent = `${me.name} · ${ROLE_LABEL[me.role] || me.role}`;
    await loadList();
    App.startNotifications({ me, perm: {}, onChange: loadList });
    if (!mySig && canSign()) toast('Upload your PNG signature (👤 Profile) before signing.');
  } catch (e) { toast(e.message, true); }
})();
