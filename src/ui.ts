import './styles/base.css'
import { Api, request } from './api.ts'
import { setRecent, setToken, clearDevice } from './auth.ts'
import type { Role, User } from './types.ts'

export const ROLE_LABEL: Record<Role, string> = {
  user: 'User', regulatory: 'Regulatory', director_sales: 'Director Sales', director_managing: 'Director Managing',
  director_executive: 'Director Executive', executive_finance: 'Executive Finance', manager_finance: 'Manager Finance',
  director_finance: 'Director Finance', super_admin: 'Super Admin',
}
export const REVIEWER_ROLES: Role[] = ['director_sales', 'director_managing', 'director_executive']
export const roleLabel = (r: string) => (ROLE_LABEL as Record<string, string>)[r] || String(r || '').replace(/_/g, ' ')

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id)
  if (!el) throw new Error('Missing element #' + id)
  return el as T
}
export function qs<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector(sel)
  if (!el) throw new Error('Missing element ' + sel)
  return el as T
}
export const qsa = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)]
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))
export const safeSig = (s: unknown): string | null => (typeof s === 'string' && /^data:image\/png;base64,/.test(s)) ? s : null
/** Signature image that is hard to copy (no drag, no right-click, not selectable) and watermarked with the order and date, so a copy is tied to one order. */
export const sigHtml = (src: string, wm: string) =>
  `<span class="sigwrap" data-wm="${esc(wm)}"><img src="${src}" alt="signature" draggable="false"></span>`
document.addEventListener('contextmenu', e => { if ((e.target as Element | null)?.closest?.('.sigwrap')) e.preventDefault() })
document.addEventListener('dragstart', e => { if ((e.target as Element | null)?.closest?.('.sigwrap')) e.preventDefault() })
document.addEventListener('copy', e => { if ((e.target as Element | null)?.closest?.('.sigwrap')) e.preventDefault() })
export const fmt2 = (n: number) => (Number.isFinite(n) ? Number(n).toFixed(2) : '0.00')
export const debounce = <A extends unknown[]>(fn: (...a: A) => void, ms: number) => {
  let h: ReturnType<typeof setTimeout> | undefined
  return (...a: A) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms) }
}
export const showIf = (el: HTMLElement, on: boolean) => { el.hidden = !on; el.style.display = '' }

/* ---------- toast ---------- */
let toastEl: HTMLDivElement | null = null
let toastTimer: ReturnType<typeof setTimeout> | undefined
export function toast(m: string, bad = false) {
  if (!toastEl) { toastEl = document.createElement('div'); document.body.appendChild(toastEl) }
  toastEl.textContent = m; toastEl.className = 'cm-toast' + (bad ? ' err' : ''); toastEl.style.display = 'block'
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { if (toastEl) toastEl.style.display = 'none' }, 5000)
}

/* ---------- modal ---------- */
export interface Modal { el: HTMLDivElement; q: <T extends HTMLElement = HTMLElement>(s: string) => T; close: () => void }
export function modal(title: string, html: string, opts: { closable?: boolean; wide?: boolean } = {}): Modal {
  const closable = opts.closable !== false
  const back = document.createElement('div')
  back.className = 'cm-back'
  back.innerHTML = `<div class="cm-box ${opts.wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="cm-head"><h2>${esc(title)}</h2>${closable ? '<button class="cm-x" type="button" aria-label="Close">×</button>' : ''}</div><div class="cm-body">${html}</div></div>`
  document.body.appendChild(back)
  const close = () => back.remove()
  if (closable) {
    qs('.cm-x', back).onclick = close
    back.addEventListener('mousedown', e => { if (e.target === back) close() })
  }
  return { el: back, q: <T extends HTMLElement = HTMLElement>(s: string) => qs<T>(s, back), close }
}

export function confirmDialog(title: string, text: string, okLabel = 'Confirm', danger = false): Promise<boolean> {
  return new Promise(resolve => {
    const m = modal(title, `<p class="cm-note" style="color:var(--text);font-size:13px">${esc(text)}</p>
      <div class="cm-row"><button class="cm-btn" type="button" data-no>Cancel</button><button class="cm-btn ${danger ? 'bad' : 'go'}" type="button" data-ok>${esc(okLabel)}</button></div>`, { closable: false })
    m.q('[data-no]').onclick = () => { m.close(); resolve(false) }
    m.q('[data-ok]').onclick = () => { m.close(); resolve(true) }
    m.q('[data-ok]').focus()
  })
}
export function promptDialog(title: string, label: string, opts: { required?: boolean; okLabel?: string; danger?: boolean; placeholder?: string; max?: number; value?: string } = {}): Promise<string | null> {
  return new Promise(resolve => {
    const m = modal(title, `<div><label>${esc(label)}</label><textarea id="pdText" rows="3" maxlength="${opts.max || 500}" placeholder="${esc(opts.placeholder || '')}"></textarea></div>
      <div class="cm-msg err" id="pdMsg"></div>
      <div class="cm-row"><button class="cm-btn" type="button" data-no>Cancel</button><button class="cm-btn ${opts.danger ? 'bad' : 'go'}" type="button" data-ok>${esc(opts.okLabel || 'OK')}</button></div>`, { closable: false })
    const t = m.q<HTMLTextAreaElement>('#pdText'); if (opts.value) t.value = opts.value; t.focus()
    m.q('[data-no]').onclick = () => { m.close(); resolve(null) }
    m.q('[data-ok]').onclick = () => {
      const v = t.value.trim()
      if (opts.required && !v) { m.q('#pdMsg').textContent = 'This is required.'; return }
      m.close(); resolve(v)
    }
  })
}

/* ---------- password re-confirmation (server-signed token) ---------- */
let pwPromise: Promise<void> | null = null
export function askPassword(): Promise<void> {
  if (pwPromise) return pwPromise
  pwPromise = new Promise<void>((resolve, reject) => {
    const m = modal('Confirm your password', `
      <p class="cm-note">This action uses your signature or changes protected data. Please confirm your password. You will not be asked again for 15 minutes.</p>
      <div class="cm-warn">⚠ Every signature, approval and change is recorded against your employee number with the date and time. Using another person's account or signature is a disciplinary offence.</div>
      <div><label>Password</label><input type="password" id="cmPw" autocomplete="current-password"></div>
      <div class="cm-msg" id="cmPwMsg"></div>
      <div class="cm-row"><button class="cm-btn" type="button" id="cmPwNo">Cancel</button><button class="cm-btn go" type="button" id="cmPwOk">Confirm</button></div>`, { closable: false })
    const pw = m.q<HTMLInputElement>('#cmPw'), msg = m.q('#cmPwMsg'); pw.focus()
    const done = (ok: boolean) => { m.close(); pwPromise = null; ok ? resolve() : reject(new Error('Cancelled')) }
    m.q('#cmPwNo').onclick = () => done(false)
    const go = async () => {
      if (!pw.value) return
      m.q<HTMLButtonElement>('#cmPwOk').disabled = true; msg.textContent = ''
      try {
        const { r, j } = await request('/recent-auth', 'POST', { password: pw.value })
        if (!r.ok) throw new Error(j.error || 'Password incorrect')
        setRecent(j.token || '', j.at)
        done(true)
      } catch (e) {
        msg.textContent = (e as Error).message; msg.className = 'cm-msg err'
        m.q<HTMLButtonElement>('#cmPwOk').disabled = false; pw.select()
      }
    }
    m.q('#cmPwOk').onclick = go
    pw.addEventListener('keydown', e => { if (e.key === 'Enter') void go() })
  })
  return pwPromise
}

/* ---------- profile + signature + e-mail dialog ---------- */
async function processSig(f: File): Promise<string> {
  if (f.type !== 'image/png') throw new Error('Please choose a PNG file.')
  if (f.size > 2 * 1024 * 1024) throw new Error('File too large (max 2 MB).')
  const buf = new Uint8Array(await f.arrayBuffer())
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => buf[i] === b)) throw new Error('This is not a valid PNG file.')
  const url = URL.createObjectURL(new Blob([buf], { type: 'image/png' }))
  const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('Could not read the image.')); i.src = url })
  URL.revokeObjectURL(url)
  const k = Math.min(1, 300 / img.width, 100 / img.height)
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k))
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  const d = c.toDataURL('image/png')
  if (d.length > 100000) throw new Error('The signature image is too detailed. Use a simpler PNG.')
  return d
}

export function openProfile(opts: { me: User; onSaved?: (u: User) => void; focusEmail?: boolean }) {
  const { me } = opts
  let newSig: string | null = null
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
    <div><label>E-mail address ${me.email ? (me.email_verified ? '(verified)' : '') : '(required — used for sign-in codes and password reset)'}</label>
      <input type="email" id="emAddr" value="${esc(me.email || '')}" maxlength="120" autocomplete="email"></div>
    <div id="emCodeWrap" style="display:none"><label>6-digit code sent to the new address</label><input type="text" id="emCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></div>
    <div class="cm-msg" id="emMsg"></div>
    <div class="cm-row"><button class="cm-btn go" type="button" id="emSend">Send code</button><button class="cm-btn go" type="button" id="emVerify" style="display:none">Verify</button></div>
    <hr class="cm-hr">
    <div><label>Change password — current</label><input type="password" id="pwOld" autocomplete="current-password"></div>
    <div><label>New password (8+ characters, letters and numbers)</label><input type="password" id="pwNew" autocomplete="new-password"></div>
    <div><label>Repeat new password</label><input type="password" id="pwNew2" autocomplete="new-password"></div>
    <div class="cm-msg" id="pwMsg"></div>
    <div class="cm-row"><button class="cm-btn go" type="button" id="pwSave">Change password</button></div>`, { wide: true })
  const msg = (id: string, t: string, k = '') => { const e = m.q(id); e.textContent = t; e.className = 'cm-msg ' + k }
  m.q('#pfClose').onclick = m.close
  if (opts.focusEmail) setTimeout(() => m.q('#emAddr').focus(), 0)

  m.q<HTMLInputElement>('#pfFile').onchange = async e => {
    const input = e.target as HTMLInputElement, f = input.files?.[0]; if (!f) return
    try { newSig = await processSig(f); m.q('#pfSig').innerHTML = `<img src="${newSig}" alt="signature">`; msg('#pfMsg', 'Preview only. Click “Save changes” to keep it.') }
    catch (err) { newSig = null; input.value = ''; msg('#pfMsg', (err as Error).message, 'err') }
  }
  m.q('#pfSave').onclick = async () => {
    const name = m.q<HTMLInputElement>('#pfName').value.trim(), designation = m.q<HTMLInputElement>('#pfDes').value.trim()
    if (!name) return msg('#pfMsg', 'Name is required.', 'err')
    const patch: { name: string; designation: string; signature_image?: string } = { name, designation }
    if (newSig) patch.signature_image = newSig
    try {
      await Api.patchProfile(patch)
      Object.assign(me, { name, designation }); if (newSig) me.signature_image = newSig; newSig = null
      msg('#pfMsg', '✓ Saved.', 'ok'); opts.onSaved?.(me)
    } catch (e) { msg('#pfMsg', (e as Error).message, 'err') }
  }

  m.q('#emSend').onclick = async () => {
    const email = m.q<HTMLInputElement>('#emAddr').value.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return msg('#emMsg', 'Enter a valid e-mail address.', 'err')
    try {
      await Api.emailRequest(email)
      m.q('#emCodeWrap').style.display = ''; m.q('#emVerify').style.display = ''; m.q('#emCode').focus()
      msg('#emMsg', 'A code was sent to ' + email + '.', 'ok')
    } catch (e) { msg('#emMsg', (e as Error).message, 'err') }
  }
  m.q('#emVerify').onclick = async () => {
    try {
      const j = await Api.emailVerify(m.q<HTMLInputElement>('#emCode').value.trim())
      me.email = j.email; me.email_verified = true
      m.q('#emCodeWrap').style.display = 'none'; m.q('#emVerify').style.display = 'none'
      msg('#emMsg', '✓ E-mail saved and verified.', 'ok'); opts.onSaved?.(me)
    } catch (e) { msg('#emMsg', (e as Error).message, 'err') }
  }

  m.q('#pwSave').onclick = async () => {
    const o = m.q<HTMLInputElement>('#pwOld').value, n = m.q<HTMLInputElement>('#pwNew').value
    if (n !== m.q<HTMLInputElement>('#pwNew2').value) return msg('#pwMsg', 'The new passwords do not match.', 'err')
    if (n.length < 8 || n.length > 72 || !/[A-Za-z]/.test(n) || !/\d/.test(n)) return msg('#pwMsg', 'New password must be 8–72 characters with letters and numbers.', 'err')
    try {
      const j = await Api.changePassword(o, n)
      setToken(j.token); clearDevice(me.emp)
      for (const s of ['#pwOld', '#pwNew', '#pwNew2']) m.q<HTMLInputElement>(s).value = ''
      msg('#pwMsg', '✓ Password changed. You will get a new e-mailed code next time you sign in.', 'ok')
    } catch (e) { msg('#pwMsg', (e as Error).message, 'err') }
  }
}
