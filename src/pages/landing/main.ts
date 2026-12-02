import '../../styles/landing.css'
import { Api, ApiError } from '../../api.ts'
import { clearDevice, getDevice, getToken, logout, setDevice, setToken, startIdleWatch, takeIdleMessage } from '../../auth.ts'
import { startLive } from '../../live.ts'
import { pushUnsubscribe, startNotifications, watched } from '../../notifications.ts'
import { $, openProfile, roleLabel } from '../../ui.ts'
import type { Caps, LoginResponse, Perm, User } from '../../types.ts'
import { openUsers, wireUsers } from './users.ts'

let pendingEmp = '', lastPw = ''
const input = (id: string) => $<HTMLInputElement>(id)
const msg = (t: string, k = '') => { $('msg').textContent = t; $('msg').className = 'msg ' + k }
const step = (n: number) => {
  ;['step1', 'step2', 'step3', 'step4'].forEach((id, i) => { $(id).hidden = i !== n - 1 })
  $('loginSub').textContent = n === 3 ? 'Set a new password to continue' : n === 4 ? 'Reset your password' : 'Sign in with your employee number'
}

/* ---------- apps page ---------- */
async function showApps(me: User, caps: Caps, emailRequired: boolean) {
  $('loginScreen').hidden = true; $('home').hidden = false
  $('who').textContent = `${me.name} · ${roleLabel(me.role)}`
  const cards: string[] = []
  const link = (href: string, icon: string, name: string, desc: string, id: string) =>
    cards.push(`<a class="app" id="${id}" href="${href}"><span class="badge" hidden></span><div class="ico">${icon}</div><h3>${name}</h3><p>${desc}</p></a>`)
  const btn = (id: string, icon: string, name: string, desc: string) =>
    cards.push(`<button class="app" id="${id}"><div class="ico">${icon}</div><h3>${name}</h3><p>${desc}</p></button>`)
  if (me.role !== 'regulatory') link('orders.html', '🧾', 'Internal Purchase Order', 'Prepare, review and approve internal purchase orders.', 'cardPo')
  if (me.role === 'regulatory' || me.role === 'super_admin') link('regulatory.html', '🛡️', 'Regulatory Approval', 'Seal orders: registration status and import licence status.', 'cardReg')
  if (me.role === 'super_admin') link('dashboard.html', '📊', 'Dashboard', 'Orders, regulatory flow, and how long each stage takes. Download as PNG.', 'cardDb')
  if (['executive_finance', 'manager_finance', 'director_finance', 'super_admin'].includes(me.role)) link('exports.html', '📥', 'Finance exports', 'Download orders as Excel: summary tables and print-style workbooks.', 'cardEx')
  if (caps.manage_users) btn('openUsers', '👥', 'User management', 'Add users and manage roles, passwords and access.')
  btn('openProfile', '✍️', 'My profile & signature', 'Update your signature, e-mail, details and password.')
  cards.push('<div class="app off"><div class="ico">📊</div><h3>Tender Costing</h3><p>Coming soon.</p></div>')
  cards.push('<div class="app off"><div class="ico">⛽</div><h3>Tour Fuel</h3><p>Coming soon.</p></div>')
  $('apps').innerHTML = cards.join('')
  document.getElementById('openUsers')?.addEventListener('click', () => void openUsers(caps))
  $('openProfile').onclick = () => openProfile({ me, onSaved: u => { $('who').textContent = `${u.name} · ${roleLabel(u.role)}` } })

  let perm: Perm = { review: false, approve: false }
  try { perm = await Api.appConfig() } catch { /* badges are optional */ }
  startNotifications({ me, perm })
  const act = watched(me, perm).filter(s => s !== 'approved' && s !== 'rejected')
  if (act.length || me.role === 'regulatory') {
    startLive(async () => {
      const c = await Api.counts()
      const n = me.role === 'regulatory'
        ? c.reg_tabs.pending + c.reg_tabs.pending_import + c.reg_tabs.pending_registration
        : act.reduce((s, k) => s + (c.counts[k] || 0), 0)
      const card = document.getElementById(me.role === 'regulatory' ? 'cardReg' : 'cardPo')
      const b = card?.querySelector<HTMLElement>('.badge')
      if (b) { b.textContent = String(n); b.hidden = n === 0; b.title = n + ' waiting for you' }
    }, 30_000).trigger()
  }
  if (emailRequired) openProfile({ me, focusEmail: true, onSaved: u => { $('who').textContent = `${u.name} · ${roleLabel(u.role)}` } })
}

async function enter() {
  const m = await Api.me()
  if (m.user.must_change_password) { step(3); msg(''); return }
  await showApps(m.user, m.caps, m.email_required)
}
async function afterAuth(j: Partial<{ token: string; must_change_password: boolean }>) {
  setToken(j.token || '')
  if (j.must_change_password) { step(3); msg('') } else await enter()
}

/* ---------- sign-in ---------- */
function wireLogin() {
  $('aGo').onclick = async () => {
    try {
      msg('Signing in…'); lastPw = input('aPw').value
      const emp = input('aEmp').value.trim()
      const j: LoginResponse = await Api.login(emp, lastPw, getDevice(emp) || undefined)
      if (j.otp_required) { clearDevice(emp); pendingEmp = j.emp || emp; step(2); input('aOtp').focus(); msg('A one-time code was emailed to you.', 'ok') }
      else { input('aOld').value = lastPw; await afterAuth(j) }
    } catch (e) { msg((e as Error).message, 'err') }
  }
  $('aVerify').onclick = async () => {
    try {
      const j = await Api.verifyOtp(pendingEmp, input('aOtp').value.trim(), input('aRemember').checked)
      if (j.device_token) setDevice(pendingEmp, j.device_token)
      input('aOld').value = lastPw; await afterAuth(j)
    } catch (e) { msg((e as Error).message, 'err') }
  }
  $('aChange').onclick = async () => {
    try {
      const j = await Api.changePassword(input('aOld').value, input('aNew').value)
      setToken(j.token); clearDevice(pendingEmp || input('aEmp').value.trim()); await enter()
    } catch (e) { msg((e as Error).message, 'err') }
  }
  for (const [i, b] of [['aEmp', 'aGo'], ['aPw', 'aGo'], ['aOtp', 'aVerify'], ['aNew', 'aChange'], ['rCode', 'rDone'], ['rNew', 'rDone']] as const)
    $(i).addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') $(b).click() })

  /* self-service password reset */
  $('aForgot').onclick = () => { input('rEmp').value = input('aEmp').value; $('rCodeWrap').hidden = true; $('rDone').hidden = true; $('rSend').hidden = false; step(4); msg('') }
  $('rBack').onclick = () => { step(1); msg('') }
  $('rSend').onclick = async () => {
    const emp = input('rEmp').value.trim()
    if (!/^\d{6}$/.test(emp)) return msg('Enter your 6-digit employee number.', 'err')
    try {
      const j = await Api.resetRequest(emp)
      $('rCodeWrap').hidden = false; $('rDone').hidden = false; input('rCode').focus()
      msg(j.message, 'ok')
    } catch (e) { msg((e as Error).message, 'err') }
  }
  $('rDone').onclick = async () => {
    try {
      await Api.resetConfirm(input('rEmp').value.trim(), input('rCode').value.trim(), input('rNew').value)
      clearDevice(input('rEmp').value.trim())
      input('aEmp').value = input('rEmp').value; input('aPw').value = ''; step(1); msg('✓ Password changed. Sign in with the new password.', 'ok')
    } catch (e) { msg((e as Error).message, 'err') }
  }
  $('bOut').onclick = () => { void pushUnsubscribe().finally(() => logout()) }
}

startIdleWatch()
wireLogin(); wireUsers()
const idle = takeIdleMessage()
if (idle) msg(idle, 'err')
if (getToken()) enter().catch(e => { if (!(e instanceof ApiError) || e.status !== 0) logout(); else msg((e as Error).message, 'err') })
