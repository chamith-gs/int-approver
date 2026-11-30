import { HOME, IDLE_MS, RECENT_MS } from './config.ts'

const store = (kind: 'sessionStorage' | 'localStorage') => ({
  get: (k: string): string | null => { try { return window[kind].getItem(k) } catch { return null } },
  set: (k: string, v: string) => { try { window[kind].setItem(k, v) } catch { /* private mode */ } },
  del: (k: string) => { try { window[kind].removeItem(k) } catch { /* ignore */ } },
})
export const ss = store('sessionStorage')
export const ls = store('localStorage')

const pad = (n: number) => String(n).padStart(2, '0')
export const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

/* ---------- session token ---------- */
export const getToken = () => ss.get('po_jwt') || ''
export const setToken = (t: string) => { ss.set('po_jwt', t); touch(true) }

export function logout(msg?: string): void {
  ss.del('po_jwt'); ss.del('po_recent'); ss.del('po_recent_at'); ss.del('po_seen')
  if (msg) ss.set('po_idle', msg)
  location.replace(HOME)
}
export const goHome = () => location.replace(HOME)

/* ---------- idle sign-out ---------- */
let lastTouch = 0
function touch(force = false) {
  const n = Date.now()
  if (!force && n - lastTouch < 10_000) return
  lastTouch = n; ss.set('po_last', String(n))
}
function idleCheck() {
  const t = Number(ss.get('po_last')) || 0
  if (getToken() && t && Date.now() - t > IDLE_MS) logout('You were signed out after 1 hour of inactivity.')
}
let idleStarted = false
export function startIdleWatch() {
  if (idleStarted) return
  idleStarted = true
  for (const ev of ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'])
    window.addEventListener(ev, () => touch(), { passive: true, capture: true })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) idleCheck() })
  setInterval(idleCheck, 30_000)
  idleCheck(); if (getToken()) touch(true)
}

/* ---------- remember this browser (trusted device token) ---------- */
const devKey = (emp: string) => 'po_dev_' + emp
export function getDevice(emp: string): string {
  try {
    const d = JSON.parse(ls.get(devKey(emp)) || 'null')
    if (d && d.t && d.day === todayKey()) return d.t
  } catch { /* corrupt entry */ }
  ls.del(devKey(emp)); return ''
}
export const setDevice = (emp: string, t: string) => ls.set(devKey(emp), JSON.stringify({ t, day: todayKey() }))
export const clearDevice = (emp: string) => ls.del(devKey(emp))

/* ---------- password re-confirmation (server-signed token) ---------- */
export const recentToken = () => ss.get('po_recent') || ''
export const recentFresh = () => {
  const a = ss.get('po_recent_at')
  return !!recentToken() && !!a && Date.now() - Date.parse(a) < RECENT_MS - 5000
}
export const setRecent = (token: string, at?: string) => { ss.set('po_recent', token); ss.set('po_recent_at', at || new Date().toISOString()) }

/** Show the "signed out because of inactivity" message once. */
export function takeIdleMessage(): string {
  const m = ss.get('po_idle') || ''
  if (m) ss.del('po_idle')
  return m
}
