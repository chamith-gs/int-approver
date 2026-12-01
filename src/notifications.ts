import { Api } from './api.ts'
import { getToken, ss } from './auth.ts'
import { VAPID_PUBLIC_KEY } from './config.ts'
import { startLive } from './live.ts'
import { REVIEWER_ROLES, toast } from './ui.ts'
import type { OrderRow, OrderStatus, Perm, RegTab, User } from './types.ts'

/** Which statuses are "for me": new orders appearing there trigger a pop-up. */
export function watched(me: User, perm: Perm): OrderStatus[] {
  if (me.role === 'user') return ['approved', 'rejected', 'regulatory_returned']
  if (me.role === 'regulatory') return ['pending_regulatory']
  if (REVIEWER_ROLES.includes(me.role)) return ['in_review']
  if (perm.approve) return ['pending_approval']
  return []
}
/** regulatory also hears when a preparer has answered the flags (or cancelled) */
const watchedRegTabs = (me: User): RegTab[] => me.role === 'regulatory' ? ['actioned'] : []
function describe(me: User, o: OrderRow, feed = ''): [string, string] {
  const who = '#' + o.id + (o.supplier ? ' · ' + o.supplier : '')
  if (feed === 'reg:actioned') return [o.status === 'cancelled' ? 'Order cancelled by the preparer' : 'Preparer answered your flags', who]
  switch (o.status) {
    case 'regulatory_returned': return ['Regulatory returned your order', who + ' — change the ETA, remove the product(s), or cancel']
    case 'approved': return [o.has_approver_note ? 'Order approved — with a note' : 'Order approved', who]
    case 'rejected': return ['Order rejected', who + (o.reject_reason ? ' — ' + o.reject_reason : '')]
    case 'pending_regulatory': return ['Regulatory approval needed', who]
    case 'in_review': return ['Review requested', who]
    case 'pending_approval': return ['Approval pending', who]
    default: return ['Order update', me.role + ' ' + who]
  }
}

const b64u = (s: string) => Uint8Array.from(atob((s + '='.repeat((4 - s.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
async function pushSubscribe() {
  if (!VAPID_PUBLIC_KEY || !('serviceWorker' in navigator) || !('PushManager' in window) || Notification.permission !== 'granted') return
  try {
    const reg = await navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js'); await navigator.serviceWorker.ready
    const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID_PUBLIC_KEY) })
    await Api.pushSubscribe(sub.toJSON())
  } catch (e) { console.warn('push subscribe failed', e) }
}
export async function pushUnsubscribe() {
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined
    const sub = reg && await reg.pushManager.getSubscription()
    if (sub) await fetch((await import('./config.ts')).API_BASE + '/push/subscribe', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() }, body: JSON.stringify({ endpoint: sub.endpoint }),
    })
  } catch { /* best effort */ }
}

async function notify(title: string, body: string, tag: string) {
  toast(title + (body ? ' — ' + body : ''))
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined
    if (reg) await reg.showNotification(title, { body, tag }); else new Notification(title, { body, tag })
  } catch { try { new Notification(title, { body, tag }) } catch { /* ignore */ } }
}

export function startNotifications(cfg: { me: User; perm: Perm; onChange?: () => void }) {
  const statuses = watched(cfg.me, cfg.perm)
  if ('Notification' in window && Notification.permission === 'default' && !document.querySelector('.cm-bell')) {
    const b = document.createElement('button'); b.className = 'cm-bell'; b.type = 'button'; b.textContent = '🔔 Turn on notifications'
    b.onclick = async () => { const p = await Notification.requestPermission(); b.remove(); if (p === 'granted') void pushSubscribe() }
    document.body.appendChild(b)
  }
  void pushSubscribe()
  const regTabs = watchedRegTabs(cfg.me)
  if (!statuses.length && !regTabs.length) return
  const key = 'po_seen_ids'
  return startLive(async () => {
    if (!getToken()) return
    const seen: Record<string, number[]> | null = JSON.parse(ss.get(key) || 'null')
    const next: Record<string, number[]> = {}, fresh: OrderRow[] = []
    for (const s of statuses) {
      const { orders } = await Api.orders(1, 10, { status: s })
      next[s] = orders.map(o => o.id)
      if (seen && seen[s]) for (const o of orders) if (!seen[s].includes(o.id)) fresh.push(o)
    }
    const feeds = new Map<number, string>()
    for (const t of regTabs) {
      const feed = 'reg:' + t, { orders } = await Api.orders(1, 10, { reg_tab: t })
      next[feed] = orders.map(o => o.id)
      if (seen && seen[feed]) for (const o of orders) if (!seen[feed].includes(o.id)) { fresh.push(o); feeds.set(o.id, feed) }
    }
    ss.set(key, JSON.stringify(next))
    for (const o of fresh.slice(0, 5)) { const [t, b] = describe(cfg.me, o, feeds.get(o.id)); void notify(t, b, `order-${o.id}-${o.status}`) }
    if (fresh.length) cfg.onChange?.()
  }, 30_000)
}
