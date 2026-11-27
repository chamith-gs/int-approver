/* common.js — shared by index.html, int-purchase-order.html and regulatory.html
   API client, 1-hour idle sign-out, remember-this-browser (OTP), 15-minute password re-confirmation,
   profile/signature dialog, and order notifications (browser pop-ups). */
(() => {
'use strict';

const API = 'https://dark-truth-f3df.chamith-c96.workers.dev/api';
/* Paste your VAPID *public* key here (same value as the Worker secret VAPID_PUBLIC_KEY) to enable background push.
   Leave empty to use in-page pop-ups only (they work while the site is open in a tab). */
const VAPID_PUBLIC_KEY = 'BOLuTwiE9flyfBRWGMuLbWAgpikJOt757aAQeDZjvhYjYvjv5TXnjJPGTZZ2fkfyVHpqnACcJwhC9-do2SpAMzs';

const HOME = 'index.html';
const IDLE_MS = 60 * 60 * 1000;      // sign out after 1 hour without activity
const RECENT_MS = 15 * 60 * 1000;    // password re-confirmation window (matches the Worker)
const POLL_MS = 45 * 1000;           // order check for pop-ups

const ROLE_LABEL = {
  user: 'User', regulatory: 'Regulatory', director_sales: 'Director Sales', director_managing: 'Director Managing',
  director_executive: 'Director Executive', executive_finance: 'Executive Finance', manager_finance: 'Manager Finance',
  director_finance: 'Director Finance', super_admin: 'Super Admin',
};
const REVIEWER_ROLES = ['director_sales', 'director_managing', 'director_executive'];

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const todayKey = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const store = kind => ({
  get: k => { try { return window[kind].getItem(k); } catch { return null; } },
  set: (k, v) => { try { window[kind].setItem(k, v); } catch {} },
  del: k => { try { window[kind].removeItem(k); } catch {} },
});
const ss = store('sessionStorage'), ls = store('localStorage');

/* ---------- styles for the dialogs / toast this file creates ---------- */
const css = document.createElement('style');
css.textContent = `
.cm-back{position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:flex-start;justify-content:center;padding:8vh 12px 12px;z-index:100000;overflow-y:auto;font-family:'Inter',system-ui,sans-serif;font-size:13px;color:#1a2332}
.cm-box{background:#fff;width:min(460px,100%);border-radius:12px;overflow:hidden;box-shadow:0 10px 30px rgba(15,23,42,.3)}
.cm-head{background:linear-gradient(135deg,#1e3a8a,#2563eb);color:#fff;padding:12px 18px;display:flex;justify-content:space-between;align-items:center}
.cm-head h2{margin:0;font-size:14px;text-transform:uppercase;letter-spacing:.6px}
.cm-x{background:transparent;border:0;color:#fff;font-size:22px;cursor:pointer;line-height:1}
.cm-body{padding:16px 18px 18px;display:flex;flex-direction:column;gap:10px}
.cm-body label{display:block;font-size:11px;font-weight:600;color:#5a6675;text-transform:uppercase;margin-bottom:3px}
.cm-body input[type=text],.cm-body input[type=password],.cm-body input[type=email]{width:100%;padding:8px 10px;border:1px solid #b8c2cf;border-radius:6px;font:inherit}
.cm-body input:focus{outline:2px solid #2563eb;outline-offset:-1px}
.cm-warn{background:#fff7ed;border:1px solid #fdba74;color:#9a3412;border-radius:6px;padding:8px 10px;font-size:12px}
.cm-note{color:#5a6675;font-size:12px;margin:0}
.cm-row{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
.cm-btn{font:inherit;font-weight:600;padding:8px 14px;border-radius:6px;border:1px solid #b8c2cf;background:#fff;color:#1a2332;cursor:pointer}
.cm-btn.go{background:#2563eb;border-color:#2563eb;color:#fff}.cm-btn:disabled{opacity:.5;cursor:not-allowed}
.cm-msg{font-size:12px;font-weight:600;min-height:16px}.cm-msg.err{color:#dc2626}.cm-msg.ok{color:#059669}
.cm-sig{border:1px dashed #b8c2cf;border-radius:8px;min-height:70px;display:flex;align-items:center;justify-content:center;background:#fafbfd}
.cm-sig img{max-height:64px;max-width:100%}
.cm-hr{border:0;border-top:1px solid #e5e9f0;margin:6px 0}
.cm-toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#1a2332;color:#fff;padding:10px 18px;border-radius:8px;font:600 13px 'Inter',system-ui,sans-serif;z-index:100001;display:none;max-width:90vw}
.cm-toast.err{background:#dc2626}
.cm-bell{position:fixed;left:14px;bottom:14px;z-index:99990;background:#1e3a8a;color:#fff;border:0;border-radius:999px;padding:8px 14px;font:600 12px 'Inter',system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 12px rgba(15,23,42,.3)}
@media print{.cm-bell,.cm-toast,.cm-back{display:none!important}}`;
document.head.appendChild(css);

function modal(title, html, { closable = true } = {}) {
  const back = document.createElement('div');
  back.className = 'cm-back';
  back.innerHTML = `<div class="cm-box"><div class="cm-head"><h2>${esc(title)}</h2>${closable ? '<button class="cm-x" type="button" aria-label="Close">×</button>' : ''}</div><div class="cm-body">${html}</div></div>`;
  document.body.appendChild(back);
  const close = () => back.remove();
  if (closable) { back.querySelector('.cm-x').onclick = close; back.addEventListener('mousedown', e => { if (e.target === back) close(); }); }
  return { el: back, q: s => back.querySelector(s), close };
}

/* ---------- toast ---------- */
let toastEl = null;
function toast(m, bad) {
  if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'cm-toast'; document.body.appendChild(toastEl); }
  toastEl.textContent = m; toastEl.className = 'cm-toast' + (bad ? ' err' : ''); toastEl.style.display = 'block';
  clearTimeout(toastEl._h); toastEl._h = setTimeout(() => { toastEl.style.display = 'none'; }, 5000);
}

/* ---------- session / idle timeout ---------- */
const getToken = () => ss.get('po_jwt') || '';
const setToken = t => { ss.set('po_jwt', t); touch(true); };
function logout(msg) {
  ss.del('po_jwt'); ss.del('po_recent'); ss.del('po_seen');
  if (msg) ss.set('po_idle', msg);
  location.replace(HOME);
}
async function signOut() {
  try { // stop pop-ups for this person on this browser
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    const sub = reg && await reg.pushManager.getSubscription();
    if (sub) await fetch(API + '/push/subscribe', { method: 'DELETE', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() }, body: JSON.stringify({ endpoint: sub.endpoint }) });
  } catch {}
  logout();
}
let lastTouch = 0;
function touch(force) { const n = Date.now(); if (!force && n - lastTouch < 10000) return; lastTouch = n; ss.set('po_last', String(n)); }
function idleCheck() {
  const t = +ss.get('po_last') || 0;
  if (getToken() && t && Date.now() - t > IDLE_MS) logout('You were signed out after 1 hour of inactivity.');
}
['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(ev => window.addEventListener(ev, () => touch(), { passive: true, capture: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden) idleCheck(); });
setInterval(idleCheck, 30000);
idleCheck(); if (getToken()) touch(true);

/* ---------- remember this browser (skips the e-mailed code until the next calendar day) ---------- */
const devKey = emp => 'po_dev_' + emp;
function getDevice(emp) {
  try { const d = JSON.parse(ls.get(devKey(emp)) || 'null'); if (d && d.t && d.day === todayKey()) return d.t; } catch {}
  ls.del(devKey(emp)); return '';
}
const setDevice = (emp, t) => ls.set(devKey(emp), JSON.stringify({ t, day: todayKey() }));
const clearDevice = emp => ls.del(devKey(emp));

/* ---------- password re-confirmation (valid 15 minutes) ---------- */
const recentAt = () => ss.get('po_recent') || '';
const recentFresh = () => { const a = recentAt(); return !!a && Date.now() - Date.parse(a) < RECENT_MS - 5000; };
let pwPromise = null;
function askPassword() {
  if (pwPromise) return pwPromise;
  pwPromise = new Promise((resolve, reject) => {
    const m = modal('Confirm your password', `
      <p class="cm-note">This action uses your signature or changes protected data. Please confirm your password. You will not be asked again for 15 minutes.</p>
      <div class="cm-warn">⚠ Every signature, approval and change is recorded against your employee number with the date and time. Using another person's account or signature is a disciplinary offence.</div>
      <div><label>Password</label><input type="password" id="cmPw" autocomplete="current-password"></div>
      <div class="cm-msg" id="cmPwMsg"></div>
      <div class="cm-row"><button class="cm-btn" type="button" id="cmPwNo">Cancel</button><button class="cm-btn go" type="button" id="cmPwOk">Confirm</button></div>`, { closable: false });
    const pw = m.q('#cmPw'), msg = m.q('#cmPwMsg'); pw.focus();
    const done = (fn, v) => { m.close(); pwPromise = null; fn(v); };
    m.q('#cmPwNo').onclick = () => done(reject, new Error('Cancelled'));
    const go = async () => {
      if (!pw.value) return;
      m.q('#cmPwOk').disabled = true; msg.textContent = '';
      try { const j = await request('/recent-auth', 'POST', { password: pw.value }); if (!j.r.ok) throw new Error(j.j.error || 'Password incorrect'); ss.set('po_recent', j.j.at || new Date().toISOString()); done(resolve, true); }
      catch (e) { msg.textContent = e.message; msg.className = 'cm-msg err'; m.q('#cmPwOk').disabled = false; pw.select(); }
    };
    m.q('#cmPwOk').onclick = go; pw.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  });
  return pwPromise;
}

/* ---------- API ---------- */
async function request(path, method, payload, headers = {}) {
  const t = getToken();
  const r = await fetch(API + path, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}), ...headers },
    body: payload !== undefined && payload !== null ? JSON.stringify(payload) : undefined,
  });
  return { r, j: await r.json().catch(() => ({})) };
}
/* opt.public: login-type calls (a 401 means "wrong password", not "signed out") */
async function api(path, method = 'GET', payload, opt = {}) {
  const extra = !opt.public && method !== 'GET' && recentFresh() ? { 'X-Recent-Auth': recentAt() } : {};
  let sent = !!extra['X-Recent-Auth'], res;
  const go = async h => {
    try { return await request(path, method, payload, h); }
    catch (e) {
      throw new Error(sent ? 'Could not reach the server. If this only happens after the password prompt, the Worker CORS settings must allow the X-Recent-Auth header.' : 'Could not reach the server. Check your connection.');
    }
  };
  res = await go(extra);
  if (res.r.status === 428 && !opt.public) { await askPassword(); sent = true; res = await go({ 'X-Recent-Auth': recentAt() }); }
  const { r, j } = res;
  if (!opt.public && (r.status === 401 || (r.status === 403 && /password change/i.test(j.error || '')))) {
    if (r.status === 401) logout(); else location.replace(HOME);
    throw new Error(j.error || 'Signed out');
  }
  if (!r.ok) { const e = new Error(j.error || ('Request failed (' + r.status + ')')); e.status = r.status; throw e; }
  return j;
}

/* ---------- profile + signature dialog ---------- */
async function processSig(f) {
  if (f.type !== 'image/png') throw new Error('Please choose a PNG file.');
  if (f.size > 2 * 1024 * 1024) throw new Error('File too large (max 2 MB).');
  const buf = new Uint8Array(await f.arrayBuffer());
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => buf[i] === b)) throw new Error('This is not a valid PNG file.');
  const url = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Could not read the image.')); i.src = url; });
  URL.revokeObjectURL(url);
  const k = Math.min(1, 600 / img.width, 200 / img.height);          // shrink: keeps the database and printouts light
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const d = c.toDataURL('image/png');
  if (d.length > 280000) throw new Error('The signature image is too detailed. Use a simpler PNG.');
  return d;
}
function openProfile({ me, onSaved }) {
  let newSig = null;
  const m = modal('My profile & signature', `
    <div><label>Employee no</label><input type="text" value="${esc(me.emp)}" disabled></div>
    <div><label>Name</label><input type="text" id="pfName" value="${esc(me.name || '')}" maxlength="100"></div>
    <div><label>Designation</label><input type="text" id="pfDes" value="${esc(me.designation || '')}" maxlength="100"></div>
    <div><label>Signature (PNG, transparent background works best)</label>
      <div class="cm-sig" id="pfSig">${me.signature_image ? `<img src="${esc(me.signature_image)}" alt="signature">` : '<span class="cm-note">No signature uploaded</span>'}</div>
      <input type="file" id="pfFile" accept="image/png" style="margin-top:6px"></div>
    <div class="cm-warn">⚠ Your signature is stamped on orders you submit, review, approve or seal. Changing it, or your details, needs your password.</div>
    <div class="cm-msg" id="pfMsg"></div>
    <div class="cm-row"><button class="cm-btn" type="button" id="pfClose">Close</button><button class="cm-btn go" type="button" id="pfSave">Save changes</button></div>
    <hr class="cm-hr">
    <div><label>Change password — current</label><input type="password" id="pwOld" autocomplete="current-password"></div>
    <div><label>New password (8+ characters, letters and numbers)</label><input type="password" id="pwNew" autocomplete="new-password"></div>
    <div><label>Repeat new password</label><input type="password" id="pwNew2" autocomplete="new-password"></div>
    <div class="cm-msg" id="pwMsg"></div>
    <div class="cm-row"><button class="cm-btn go" type="button" id="pwSave">Change password</button></div>`);
  const msg = (id, t, k) => { const e = m.q(id); e.textContent = t || ''; e.className = 'cm-msg ' + (k || ''); };
  m.q('#pfClose').onclick = m.close;
  m.q('#pfFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { newSig = await processSig(f); m.q('#pfSig').innerHTML = `<img src="${newSig}" alt="signature">`; msg('#pfMsg', 'Preview only. Click “Save changes” to keep it.'); }
    catch (err) { newSig = null; e.target.value = ''; msg('#pfMsg', err.message, 'err'); }
  };
  m.q('#pfSave').onclick = async () => {
    const name = m.q('#pfName').value.trim(), designation = m.q('#pfDes').value.trim();
    if (!name) return msg('#pfMsg', 'Name is required.', 'err');
    const patch = { name, designation };
    if (newSig) patch.signature_image = newSig;
    try {
      await api('/me/profile', 'PATCH', patch);
      Object.assign(me, { name, designation }); if (newSig) me.signature_image = newSig; newSig = null;
      msg('#pfMsg', '✓ Saved.', 'ok'); if (onSaved) onSaved(me);
    } catch (e) { msg('#pfMsg', e.message, 'err'); }
  };
  m.q('#pwSave').onclick = async () => {
    const o = m.q('#pwOld').value, n = m.q('#pwNew').value;
    if (n !== m.q('#pwNew2').value) return msg('#pwMsg', 'The new passwords do not match.', 'err');
    if (n.length < 8 || n.length > 72 || !/[A-Za-z]/.test(n) || !/\d/.test(n)) return msg('#pwMsg', 'New password must be 8–72 characters with letters and numbers.', 'err');
    try {
      const j = await api('/change-password', 'POST', { old_password: o, new_password: n }, { public: true });
      setToken(j.token); clearDevice(me.emp); ['#pwOld', '#pwNew', '#pwNew2'].forEach(s => { m.q(s).value = ''; });
      msg('#pwMsg', '✓ Password changed. You will get a new e-mailed code next time you sign in.', 'ok');
    } catch (e) { msg('#pwMsg', e.message, 'err'); }
  };
}

/* ---------- notifications (browser pop-ups) ---------- */
const STATUS_TEXT = { draft: 'returned to draft', pending_regulatory: 'sent to regulatory', in_review: 'sent for review', pending_approval: 'waiting for approval', approved: 'approved', rejected: 'rejected' };
let nCfg = null, nTimer = null;
const b64u = s => Uint8Array.from(atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function pushSubscribe() {
  if (!VAPID_PUBLIC_KEY || !('serviceWorker' in navigator) || !('PushManager' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUBLIC_KEY) });
    await api('/push/subscribe', 'POST', sub.toJSON());
  } catch (e) { console.warn('push subscribe failed', e); }
}
async function notify(title, body, tag) {
  toast(title + (body ? ' — ' + body : ''));
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) await reg.showNotification(title, { body, tag }); else new Notification(title, { body, tag });
  } catch { try { new Notification(title, { body, tag }); } catch {} }
}
function wanted(o, prev) {
  const { me, perm } = nCfg, role = me.role, who = '#' + o.id + (o.supplier ? ' · ' + o.supplier : '');
  if (role === 'user') {
    if (prev === undefined) return o.status === 'draft' && o.reject_reason ? ['Order returned to you', who + ' — ' + o.reject_reason] : null;
    return prev !== o.status ? ['Order ' + (STATUS_TEXT[o.status] || o.status), who] : null;
  }
  if (role === 'regulatory') return o.status === 'pending_regulatory' && prev !== o.status ? ['Regulatory approval needed', who] : null;
  if (REVIEWER_ROLES.includes(role)) return o.status === 'in_review' && prev !== o.status ? ['Review requested', who] : null;
  if (perm && perm.approve) return o.status === 'pending_approval' && prev !== o.status ? ['Approval pending', who] : null;
  return null;
}
async function poll() {
  if (!nCfg || !getToken()) return;
  try {
    const { orders } = await api('/orders');
    const seen = JSON.parse(ss.get('po_seen') || 'null'), next = {}, fresh = [];
    orders.forEach(o => { next[o.id] = o.status; if (seen) { const w = wanted(o, seen[o.id]); if (w) fresh.push([o, w]); } });
    ss.set('po_seen', JSON.stringify(next));
    fresh.slice(0, 5).forEach(([o, w]) => notify(w[0], w[1], 'order-' + o.id + '-' + o.status));
    if (fresh.length && nCfg.onChange) nCfg.onChange();
  } catch { /* offline or signed out: try again next time */ }
}
function startNotifications(cfg) {
  nCfg = cfg; clearInterval(nTimer);
  if ('Notification' in window && Notification.permission === 'default' && !document.querySelector('.cm-bell')) {
    const b = document.createElement('button'); b.className = 'cm-bell'; b.type = 'button'; b.textContent = '🔔 Turn on notifications';
    b.onclick = async () => { const p = await Notification.requestPermission(); b.remove(); if (p === 'granted') pushSubscribe(); };
    document.body.appendChild(b);
  }
  pushSubscribe();
  poll(); nTimer = setInterval(poll, POLL_MS);
}

window.App = { API, ROLE_LABEL, REVIEWER_ROLES, $, esc, todayKey, toast, modal, api, getToken, setToken, logout, signOut, getDevice, setDevice, clearDevice, askPassword, openProfile, startNotifications, home: () => location.replace(HOME) };
})();
