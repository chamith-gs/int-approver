// Shared types — mirror the Worker API (Phase 0/1 contract).

export type Role =
  | 'user' | 'regulatory' | 'director_sales' | 'director_managing' | 'director_executive'
  | 'executive_finance' | 'manager_finance' | 'director_finance' | 'super_admin'

export type OrderStatus = 'draft' | 'pending_regulatory' | 'regulatory_returned' | 'in_review' | 'pending_approval' | 'approved' | 'rejected' | 'cancelled'
export type RegTab = 'pending' | 'check' | 'reviewed' | 'returned' | 'actioned' | 'approved' | 'rejected'
export type PageSize = 10 | 20 | 50

export interface User {
  emp: string
  name: string
  designation: string | null
  role: Role
  division: string | null
  email?: string | null
  email_verified?: boolean
  must_change_password?: number
  signature_image?: string | null
}
export interface Caps { prepare: boolean; manage_data: boolean; manage_users: boolean; assignable_roles: Role[] }
export interface MeResponse { user: User; caps: Caps; email_required: boolean }
export interface SessionResponse {
  token: string
  user: User
  caps: Caps
  must_change_password: boolean
  email_required?: boolean
  device_token?: string | null
}
export interface LoginResponse extends Partial<SessionResponse> { otp_required?: boolean; emp?: string }
export interface Perm { review: boolean; approve: boolean }

export interface OrderRow {
  id: number
  app_id: string
  status: OrderStatus
  supplier: string | null
  order_ref: string | null
  order_date: string | null
  month: string | null
  currency: string | null
  total_value: number | null
  created_by: string
  reviewed_by: string | null
  reviewer_assigned: string | null
  regulatory_required: number
  created_at: string
  updated_at: string
  parent_order_id: number | null
  reject_reason: string | null
  rejected_stage: 'regulatory' | 'review' | 'approval' | null
  regulatory_reg_by: string | null
  regulatory_imp_by: string | null
  regulatory_reg_at: string | null
  regulatory_imp_at: string | null
  has_approver_note: number
  approver_note_ack_at: string | null
  created_by_name: string | null
  reviewed_by_name: string | null
  approved_by_name: string | null
  reviewer_assigned_name: string | null
}
export interface PageMeta { total: number; page: number; page_size: number; total_pages: number }
export interface OrdersPage extends PageMeta { orders: OrderRow[] }
export interface Counts { counts: Record<OrderStatus, number>; reg_tabs: Record<RegTab, number> }

export interface OrderItem {
  id?: number
  product_code: string | null
  description: string | null
  packs: string | null
  price: number | null
  shipping: number | null
  on_hand: number | null
  sdq: number | null
  quantity: number | null
  total: number | null
  ams: number | null
  projected_ams?: number | null
  reg_info?: string | null      // JSON of RegInfo, written by Regulatory
  stock_duration: number | null
  free_goods: string | null
  urgency: string | null
  eta: string | null
  // regulatory flag (*n) and what the preparer decided
  reg_flag_no?: number | null
  reg_flag_note?: string | null
  resolution?: 'eta' | 'removed' | null
  resolution_eta_from?: string | null
  resolution_eta_to?: string | null
  removed?: number
}
export interface OrderEvent { action: string; emp: string; name: string; note: string | null; created_at: string }
export interface OrderNote { id: number; order_id: number; author: string; author_name?: string; note: string; created_at: string }
export interface OrderFull extends OrderRow {
  inco_term: string | null
  payment_method: string | null
  credit_days: number | null
  shipping_method: string | null
  market: string | null
  notes: string | null
  prepared_by: string | null
  prepared_sig: string | null
  reviewed_sig: string | null
  approved_sig: string | null
  submitted_at: string | null
  reviewed_at: string | null
  approved_at: string | null
  regulatory_reg_sig: string | null
  regulatory_imp_sig: string | null
  regulatory_reg_note: string | null
  regulatory_imp_note: string | null
  regulatory_reg_by_name: string | null
  regulatory_imp_by_name: string | null
  approver_note: string | null
  approver_note_by: string | null
  approver_note_at: string | null
  approver_note_by_name: string | null
  approver_note_ack_by: string | null
  approver_note_ack_at: string | null
  cancelled_at?: string | null
  cancel_reason?: string | null
  resolve_note?: string | null
  regulatory_return_to?: string | null
  items: OrderItem[]
  events: OrderEvent[]
  order_notes: OrderNote[]
}
export interface OrderHeaderInput {
  supplier: string; order_date: string; month: string; order_ref: string; inco_term: string; currency: string
  payment_method: string; credit_days: number | null; shipping_method: string; market: string; notes: string; total_value: number
}
export interface OrderSave { app_id: string; header: OrderHeaderInput; items: OrderItem[] }

export interface Reviewer { emp: string; name: string; designation: string | null; role: Role }
export interface ManagedUser {
  emp: string; name: string; designation: string | null; role: Role; division: string | null
  email: string | null; is_active: number; locked_until: string | null
}
export interface Product { product_code: string; description: string | null; pack: string | null; cif: number | null; cif_currency: string | null }
export interface AmsResponse { months: string[]; updated_at: string | null; ams: { part_no: string; vals: number[]; avg: number }[] }
export interface StockResponse { stock_date: string | null; stock: { product_code: string; available_qty: number }[] }

/* finance exports */
export interface ExportOrderRow {
  id: number; order_ref: string | null; supplier: string | null; order_date: string | null; month: string | null; status: OrderStatus
  currency: string | null; total_value: number | null; inco_term: string | null; payment_method: string | null; credit_days: number | null
  shipping_method: string | null; market: string | null; notes: string | null; prepared_by: string | null; regulatory_required: number
  created_by_name: string | null; reviewer_assigned_name: string | null; reviewed_by_name: string | null; reviewed_at: string | null
  approved_by_name: string | null; approved_at: string | null; approver_note: string | null; approver_note_at: string | null; approver_note_ack_at: string | null
  regulatory_reg_by_name: string | null; regulatory_reg_at: string | null; regulatory_imp_by_name: string | null; regulatory_imp_at: string | null
}
export interface ExportItemRow extends ExportOrderRow {
  item_id: number; product_code: string | null; description: string | null; packs: string | null; price: number | null; shipping: number | null
  on_hand: number | null; sdq: number | null; quantity: number | null; total: number | null; ams: number | null; projected_ams: number | null; stock_duration: number | null
  free_goods: string | null; urgency: string | null; eta: string | null
}
export type ExportPrintOrder = Omit<OrderFull, 'events' | 'order_notes'>
export interface ExportParams { kind: 'summary' | 'print'; scope?: 'orders' | 'items'; from: string; to: string; status?: string; order_ref?: string; page: number; page_size: number }
export interface ExportPage extends PageMeta { rows?: (ExportOrderRow | ExportItemRow)[]; orders?: ExportPrintOrder[]; signatures?: Record<string, string> }

export interface FlagInput { item_id: number; note: string }
export type Resolution = { item_id: number; action: 'eta'; eta: string } | { item_id: number; action: 'remove' } | { item_id: number; action: 'ignore' }

/** Optional per-product details typed by Regulatory (brand, NMRA, COR and Import License numbers with validity dates) */
export interface RegInfo { brand?: string; nmra?: string; cor_no?: string; cor_from?: string; cor_to?: string; il_no?: string; il_from?: string; il_to?: string }
