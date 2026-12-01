export const API_BASE: string = import.meta.env.VITE_API_BASE || 'https://dark-truth-f3df.chamith-c96.workers.dev/api'
/** Web Push public key. Empty = in-page pop-ups only (they work while the site is open in a tab). */
export const VAPID_PUBLIC_KEY: string = import.meta.env.VITE_VAPID_PUBLIC_KEY || ''
export const APP_ID = 'int_purchase_order'

export const HOME = 'index.html'
export const IDLE_MS = 60 * 60 * 1000     // sign out after 1 hour without activity
export const RECENT_MS = 15 * 60 * 1000   // password re-confirmation window (matches the Worker)
export const LIVE_MS = 45 * 1000          // list / counts refresh
export const ORDER_LIVE_MS = 45 * 1000    // open order check
export const PAGE_SIZES = [10, 20, 50] as const
