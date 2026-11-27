// src/types.ts

export type Role =
    | 'user'
    | 'regulatory'
    | 'director_sales'
    | 'director_managing'
    | 'director_executive'
    | 'executive_finance'
    | 'manager_finance'
    | 'director_finance'
    | 'super_admin';

export interface User {
    emp: string;
    name: string;
    designation: string | null;
    role: Role;
    division: string | null;
    email?: string | null;
    must_change_password?: number;
    signature_image?: string | null;
}

export interface Caps {
    prepare: boolean;
    manage_data: boolean;
    manage_users: boolean;
    assignable_roles: Role[];
}

export interface Session {
    token: string;
    user: User;
    caps: Caps;
    must_change_password: boolean;
    device_token?: string | null;
}

export type OrderStatus =
    | 'draft'
    | 'pending_regulatory'
    | 'in_review'
    | 'pending_approval'
    | 'approved'
    | 'rejected';

export interface OrderItem {
    id?: number;
    product_code: string;
    description: string;
    packs: string;
    price: number | null;
    shipping: number | null;
    on_hand: number | null;
    sdq: number | null;
    quantity: number | null;
    total: number | null;
    ams: number | null;
    stock_duration: number | null;
    free_goods: string;
    urgency: string | null;
    eta: string | null;
}

export interface OrderHeader {
    supplier: string;
    order_date: string;
    month: string;
    order_ref: string;
    inco_term: string;
    currency: string;
    payment_method: string;
    credit_days: number | null;
    shipping_method: string;
    market: string;
    notes: string;
    total_value: number;
    prepared_by?: string;
}

export interface OrderListItem {
    id: number;
    app_id: string;
    status: OrderStatus;
    supplier: string | null;
    order_ref: string | null;
    order_date: string | null;
    month: string | null;
    currency: string | null;
    total_value: number | null;
    created_by: string;
    created_by_name: string | null;
    reviewed_by: string | null;
    reviewed_by_name: string | null;
    approved_by: string | null;
    approved_by_name: string | null;
    reviewer_assigned: string | null;
    reviewer_assigned_name: string | null;
    regulatory_required: number;
    created_at: string;
    updated_at: string;
    parent_order_id: number | null;
    reject_reason: string | null;
}

export interface OrderEvent {
    action: string;
    emp: string;
    name: string;
    note: string | null;
    created_at: string;
}

export interface OrderNote {
    id?: number;
    order_id?: number;
    author: string;
    author_name: string;
    note: string;
    created_at: string;
}

export interface Order extends OrderListItem {
    inco_term: string | null;
    payment_method: string | null;
    credit_days: number | null;
    shipping_method: string | null;
    market: string | null;
    notes: string | null;                    // "Additional Notes / Terms" text
    prepared_by: string | null;
    prepared_sig: string | null;
    submitted_at: string | null;
    reviewed_sig: string | null;
    reviewed_at: string | null;
    approved_sig: string | null;
    approved_at: string | null;
    rejected_by: string | null;
    rejected_at: string | null;
    regulatory_reg_sig: string | null;
    regulatory_reg_by: string | null;
    regulatory_reg_by_name: string | null;
    regulatory_reg_at: string | null;
    regulatory_reg_note: string | null;
    regulatory_imp_sig: string | null;
    regulatory_imp_by: string | null;
    regulatory_imp_by_name: string | null;
    regulatory_imp_at: string | null;
    regulatory_imp_note: string | null;
    items: OrderItem[];
    events: OrderEvent[];
    order_notes: OrderNote[];                // renamed from 'notes'
}

export interface Reviewer {
    emp: string;
    name: string;
    designation: string | null;
    role: Role;
}

export interface Product {
    product_code: string;
    description: string;
    pack: string;
}

export interface AppConfig {
    app_id: string;
    can_review: number;
    can_approve: number;
}

export interface ApiError extends Error {
    status?: number;
}