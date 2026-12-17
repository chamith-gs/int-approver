import { API_BASE, APP_ID } from './config.ts'
import { getToken, logout, goHome, recentToken, recentFresh } from './auth.ts'
import type {
  AmsResponse, Counts, ExportPage, ExportParams, FlagInput, Resolution, LoginResponse, MeResponse, OrderFull, OrderSave, OrdersPage, Perm, Product, RegInfo, Reviewer,
  SessionResponse, StockResponse, ManagedUser, OrderStatus, RegTab, PageSize,
} from './types.ts'

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

interface Res { r: Response; j: any }
export async function request(path: string, method = 'GET', payload?: unknown, headers: Record<string, string> = {}): Promise<Res> {
  const t = getToken()
  const r = await fetch(API_BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}), ...headers },
    body: payload !== undefined && payload !== null ? JSON.stringify(payload) : undefined,
  })
  return { r, j: await r.json().catch(() => ({})) }
}

/**
 * opt.public: login-type calls — a 401 means "wrong password", not "signed out".
 * A 428 means "confirm your password": we ask once, then retry with the server-signed token.
 */
export async function api<T = any>(path: string, method = 'GET', payload?: unknown, opt: { public?: boolean } = {}): Promise<T> {
  const extra: Record<string, string> = !opt.public && method !== 'GET' && recentFresh() ? { 'X-Recent-Auth': recentToken() } : {}
  const go = async (h: Record<string, string>) => {
    try { return await request(path, method, payload, h) }
    catch { throw new ApiError('Could not reach the server. Check your connection.', 0) }
  }
  let res = await go(extra)
  if (res.r.status === 428 && !opt.public) {
    const { askPassword } = await import('./ui.ts')
    await askPassword()
    res = await go({ 'X-Recent-Auth': recentToken() })
  }
  const { r, j } = res
  if (!opt.public && (r.status === 401 || (r.status === 403 && /password change/i.test(j.error || '')))) {
    if (r.status === 401) logout(); else goHome()
    throw new ApiError(j.error || 'Signed out', r.status)
  }
  if (!r.ok) throw new ApiError(j.error || `Request failed (${r.status})`, r.status)
  return j as T
}

const qs = (o: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? '?' + s : ''
}

export interface ListQuery { status?: OrderStatus; reg_tab?: RegTab; q?: string; from?: string; to?: string }

/* ---------- typed endpoints ---------- */
export const Api = {
  login: (emp: string, password: string, device_token?: string) =>
    api<LoginResponse>('/login', 'POST', { emp, password, device_token }, { public: true }),
  verifyOtp: (emp: string, code: string, remember_device: boolean) =>
    api<SessionResponse>('/verify-otp', 'POST', { emp, code, remember_device }, { public: true }),
  changePassword: (old_password: string, new_password: string) =>
    api<SessionResponse & { updated: boolean }>('/change-password', 'POST', { old_password, new_password }, { public: true }),
  resetRequest: (emp: string) => api<{ ok: boolean; message: string }>('/password-reset/request', 'POST', { emp }, { public: true }),
  resetConfirm: (emp: string, code: string, new_password: string) =>
    api<{ reset: boolean }>('/password-reset/confirm', 'POST', { emp, code, new_password }, { public: true }),

  me: () => api<MeResponse>('/me'),
  appConfig: async (): Promise<Perm> => {
    const j = await api<{ apps: { app_id: string; can_review: number; can_approve: number }[] }>('/app-config')
    const c = j.apps.find(a => a.app_id === APP_ID)
    return { review: c?.can_review === 1, approve: c?.can_approve === 1 }
  },
  patchProfile: (p: { name?: string; designation?: string; signature_image?: string | null }) => api('/me/profile', 'PATCH', p),
  emailRequest: (email: string) => api<{ sent: boolean }>('/me/email/request', 'POST', { email }),
  emailVerify: (code: string) => api<{ email: string; verified: boolean }>('/me/email/verify', 'POST', { code }),

  orders: (page: number, size: PageSize, f: ListQuery = {}) =>
    api<OrdersPage>('/orders' + qs({ app_id: APP_ID, page, page_size: size, ...f })),
  counts: (f: Pick<ListQuery, 'q' | 'from' | 'to'> = {}) => api<Counts>('/orders/counts' + qs({ app_id: APP_ID, ...f })),
  dashboardData: (from: string, to: string) => api<{ orders: import('./pages/dashboard/calc.ts').Ord[]; events: import('./pages/dashboard/calc.ts').Ev[] }>('/dashboard/data' + qs({ from, to })),
  archivePreview: (before: string) => api<{ count: number; oldest: string | null; before: string }>('/archive/preview' + qs({ before })),
  archivePage: (before: string, after_id: number) => api<{ orders: unknown[]; next_after_id: number | null }>('/archive/page' + qs({ before, after_id })),
  archiveDelete: (before: string, expected_count: number) => api<{ deleted: number }>('/archive/delete', 'POST', { before, expected_count, confirm: 'DELETE' }),
  exportOrders: (p: ExportParams) => api<ExportPage>('/exports/orders' + qs({ ...p })),
  order: (id: number | string) => api<{ order: OrderFull }>('/orders/' + id).then(r => r.order),
  create: (d: OrderSave) => api<{ id: number }>('/orders', 'POST', d),
  update: (id: number, d: OrderSave) => api('/orders/' + id, 'PUT', d),
  remove: (id: number) => api('/orders/' + id, 'DELETE'),
  reviewers: () => api<{ reviewers: Reviewer[] }>('/reviewers').then(r => r.reviewers),
  submit: (id: number, reviewer_assigned: string, regulatory_required: boolean) =>
    api<{ status: OrderStatus }>(`/orders/${id}/submit`, 'PATCH', { reviewer_assigned, regulatory_required }),
  reviewEdit: (id: number, d: OrderSave) => api(`/orders/${id}/review-edit`, 'PUT', d),
  review: (id: number) => api(`/orders/${id}/review`, 'PATCH', {}),
  approve: (id: number, note: string) => api<{ status: OrderStatus; note: boolean }>(`/orders/${id}/approve`, 'PATCH', { note }),
  reject: (id: number, reason: string) => api<{ archived_id: number; draft_id: number }>(`/orders/${id}/reject`, 'PATCH', { reason }),
  forceRegulatory: (id: number) => api(`/orders/${id}/force-regulatory`, 'PATCH', {}),
  regulatorySign: (id: number, slot: 'reg' | 'imp', note: string) =>
    api<{ status: OrderStatus }>(`/orders/${id}/regulatory-sign`, 'PATCH', { slot, note }),
  regulatoryFlags: (id: number, flags: FlagInput[]) => api<{ id: number }>(`/orders/${id}/regulatory-flags`, 'PUT', { flags }),
  resolveRegulatory: (id: number, resolutions: Resolution[], note: string) => api<{ status: OrderStatus }>(`/orders/${id}/resolve-regulatory`, 'PATCH', { resolutions, note }),
  cancel: (id: number, reason: string) => api<{ status: OrderStatus }>(`/orders/${id}/cancel`, 'PATCH', { reason }),
  ackNote: (id: number) => api(`/orders/${id}/ack-note`, 'PATCH', {}),
  addNote: (id: number, note: string) => api(`/orders/${id}/notes`, 'POST', { note }),
  notes: (id: number) => api<{ notes: import('./types.ts').OrderNote[] }>(`/orders/${id}/notes`).then(r => r.notes),

  users: () => api<{ users: ManagedUser[] }>('/users').then(r => r.users),
  userCreate: (b: Record<string, unknown>) => api('/users', 'POST', b),
  userPatch: (emp: string, b: Record<string, unknown>) => api('/users/' + encodeURIComponent(emp), 'PATCH', b),

  products: () => api<{ products: Product[] }>('/products').then(r => r.products),
  productSave: (p: { product_code: string; description: string; pack: string; cif?: string; cif_currency?: string }) => api('/products', 'POST', p),
  productsBulk: (rows: { product_code: string; description: string; pack: string; cif?: string | number; cif_currency?: string }[]) => api('/products/bulk', 'POST', { rows }),
  regulatoryDetails: (id: number, details: { item_id: number; info: RegInfo | null }[]) => api(`/orders/${id}/regulatory-details`, 'PATCH', { details }),
  ams: () => api<AmsResponse>('/ams'),
  amsSave: (months: string[], rows: { part_no: string; vals: number[] }[]) => api('/ams', 'POST', { months, rows }),
  stock: () => api<StockResponse>('/stock/latest'),
  stockSave: (stock_date: string, rows: { product_code: string; available_qty: number }[]) => api('/stock', 'POST', { stock_date, rows }),

  pushSubscribe: (sub: unknown) => api('/push/subscribe', 'POST', sub),
}
