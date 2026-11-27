// src/api.ts
import type {
    Session, User, Caps, OrderListItem, Order, Reviewer,
    Product, AppConfig, ApiError, OrderNote,
} from './types';

const API_BASE = 'https://dark-truth-f3df.chamith-c96.workers.dev/api';

const JWT_KEY = 'po_jwt';
const DEVICE_KEY = 'po_device';
const DEVICE_UNTIL_KEY = 'po_device_until';
const RECENT_KEY = 'po_recent';
const DEVICE_HOURS = 6;
const RECENT_MINUTES = 15;

let recentAuthPrompt: (() => Promise<string>) | null = null;

export function setRecentAuthPrompt(fn: () => Promise<string>): void {
    recentAuthPrompt = fn;
}

export function getToken(): string {
    return sessionStorage.getItem(JWT_KEY) || '';
}

export function setToken(t: string): void {
    sessionStorage.setItem(JWT_KEY, t);
}

export function clearToken(): void {
    sessionStorage.removeItem(JWT_KEY);
    sessionStorage.removeItem(RECENT_KEY);
}

export function getDeviceToken(): string {
    return localStorage.getItem(DEVICE_KEY) || '';
}

export function setDeviceToken(t: string | null): void {
    if (!t) {
        localStorage.removeItem(DEVICE_KEY);
        localStorage.removeItem(DEVICE_UNTIL_KEY);
        return;
    }
    localStorage.setItem(DEVICE_KEY, t);
    const until = new Date(Date.now() + DEVICE_HOURS * 3600 * 1000).toISOString();
    localStorage.setItem(DEVICE_UNTIL_KEY, until);
}

export function deviceStillValid(): boolean {
    const token = getDeviceToken();
    const until = localStorage.getItem(DEVICE_UNTIL_KEY);
    if (!token || !until) return false;
    if (new Date(until) < new Date()) {
        setDeviceToken(null);
        return false;
    }
    return true;
}

export function recentAuthAt(): string {
    return sessionStorage.getItem(RECENT_KEY) || '';
}

export function markRecentAuth(atIso: string): void {
    sessionStorage.setItem(RECENT_KEY, atIso || new Date().toISOString());
}

export function recentAuthFresh(): boolean {
    const at = recentAuthAt();
    if (!at) return false;
    return Date.now() - Date.parse(at) < RECENT_MINUTES * 60000;
}

interface FetchOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    extraHeaders?: Record<string, string>;
}

async function rawFetch<T>(path: string, opts: FetchOptions = {}): Promise<{ ok: boolean; status: number; data: T }> {
    const token = getToken();
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts.extraHeaders || {}),
    };
    const res = await fetch(API_BASE + path, {
        method: opts.method || 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    let data: T;
    try {
        data = (await res.json()) as T;
    } catch {
        data = {} as T;
    }
    return { ok: res.ok, status: res.status, data };
}

function makeError(message: string, status?: number): ApiError {
    const e = new Error(message) as ApiError;
    e.status = status;
    return e;
}

async function api<T>(path: string, opts: FetchOptions = {}): Promise<T> {
    let extra = recentAuthFresh() ? { 'X-Recent-Auth': recentAuthAt() } : {};
    let res = await rawFetch<T>(path, { ...opts, extraHeaders: { ...extra, ...(opts.extraHeaders || {}) } });

    if (res.status === 428 && recentAuthPrompt) {
        await recentAuthPrompt();
        extra = { 'X-Recent-Auth': recentAuthAt() };
        res = await rawFetch<T>(path, { ...opts, extraHeaders: { ...extra, ...(opts.extraHeaders || {}) } });
    }

    if (!res.ok) {
        const msg = (res.data as { error?: string })?.error || `Request failed (${res.status})`;
        if (res.status === 401) {
            clearToken();
            throw makeError('Signed out', 401);
        }
        throw makeError(msg, res.status);
    }
    return res.data;
}

/* ---- Auth ---- */
export async function login(emp: string, password: string): Promise<Session | { otp_required: true; emp: string }> {
    return api('/login', {
        method: 'POST',
        body: { emp, password, device_token: deviceStillValid() ? getDeviceToken() : '' },
    });
}

export async function verifyOtp(emp: string, code: string, rememberDevice: boolean): Promise<Session> {
    const s = await api<Session>('/verify-otp', {
        method: 'POST',
        body: { emp, code, remember_device: rememberDevice },
    });
    if (s.device_token) setDeviceToken(s.device_token);
    return s;
}

export async function changePassword(oldPw: string, newPw: string): Promise<Session> {
    const s = await api<Session>('/change-password', {
        method: 'POST',
        body: { old_password: oldPw, new_password: newPw },
    });
    if (s.device_token) setDeviceToken(s.device_token);
    return s;
}

export async function recentAuth(password: string): Promise<{ at: string }> {
    return api('/recent-auth', { method: 'POST', body: { password } });
}

export async function me(): Promise<{ user: User; caps: Caps }> {
    return api('/me');
}

export async function updateProfile(patch: { name?: string; designation?: string; signature_image?: string | null }): Promise<{ updated: boolean }> {
    return api('/me/profile', { method: 'PATCH', body: patch });
}

export async function appConfig(): Promise<{ apps: AppConfig[] }> {
    return api('/app-config');
}

/* ---- Users ---- */
export async function listUsers(): Promise<{ users: User[] }> {
    return api('/users');
}

export async function createUser(payload: {
    emp: string; name: string; role: string;
    email?: string; designation?: string; division?: string; password: string;
}): Promise<{ created: string }> {
    return api('/users', { method: 'POST', body: payload });
}

export async function updateUser(emp: string, patch: Record<string, unknown>): Promise<{ updated: string }> {
    return api(`/users/${encodeURIComponent(emp)}`, { method: 'PATCH', body: patch });
}

/* ---- Reviewers ---- */
export async function listReviewers(): Promise<{ reviewers: Reviewer[] }> {
    return api('/reviewers');
}

/* ---- Orders ---- */
export interface ListOrdersParams {
    app_id?: string;
    status?: string;
    q?: string;
}

export async function listOrders(params: ListOrdersParams = {}): Promise<{ orders: OrderListItem[] }> {
    const qs = new URLSearchParams();
    if (params.app_id) qs.set('app_id', params.app_id);
    if (params.status) qs.set('status', params.status);
    if (params.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs}` : '';
    return api(`/orders${suffix}`);
}

export async function getOrder(id: number): Promise<{ order: Order }> {
    return api(`/orders/${id}`);
}

export async function createOrder(payload: unknown): Promise<{ id: number; status: string }> {
    return api('/orders', { method: 'POST', body: payload });
}

export async function updateOrder(id: number, payload: unknown): Promise<{ id: number }> {
    return api(`/orders/${id}`, { method: 'PUT', body: payload });
}

export async function deleteOrder(id: number): Promise<{ deleted: number }> {
    return api(`/orders/${id}`, { method: 'DELETE' });
}

export async function submitOrder(id: number, reviewer_assigned: string, regulatory_required: boolean): Promise<{ id: number; status: string }> {
    return api(`/orders/${id}/submit`, {
        method: 'PATCH',
        body: { reviewer_assigned, regulatory_required },
    });
}

export async function reviewOrder(id: number, payload: unknown): Promise<{ id: number; status: string }> {
    await api(`/orders/${id}/review-edit`, { method: 'PUT', body: payload });
    return api(`/orders/${id}/review`, { method: 'PATCH', body: {} });
}

export async function approveOrder(id: number): Promise<{ id: number; status: string }> {
    return api(`/orders/${id}/approve`, { method: 'PATCH', body: {} });
}

export async function rejectOrder(id: number, reason: string): Promise<{ archived_id: number; draft_id: number; status: string }> {
    return api(`/orders/${id}/reject`, { method: 'PATCH', body: { reason } });
}

export async function forceRegulatory(id: number): Promise<{ id: number; status: string }> {
    return api(`/orders/${id}/force-regulatory`, { method: 'PATCH', body: {} });
}

export async function regulatorySign(id: number, slot: 'reg' | 'imp', note: string): Promise<{ id: number; status: string }> {
    return api(`/orders/${id}/regulatory-sign`, { method: 'PATCH', body: { slot, note } });
}

/* ---- Notes ---- */
export async function addOrderNote(id: number, note: string): Promise<{ added: boolean }> {
    return api(`/orders/${id}/notes`, { method: 'POST', body: { note } });
}

export async function getOrderNotes(id: number): Promise<{ notes: OrderNote[] }> {
    return api(`/orders/${id}/notes`);
}

/* ---- Products ---- */
export async function listProducts(): Promise<{ products: Product[] }> {
    return api('/products');
}

export async function upsertProduct(payload: { product_code: string; description: string; pack: string }): Promise<{ saved: string }> {
    return api('/products', { method: 'POST', body: payload });
}

export async function bulkProducts(rows: { product_code: string; description: string; pack: string }[]): Promise<{ upserted: number }> {
    return api('/products/bulk', { method: 'POST', body: { rows } });
}

export async function deleteProduct(code: string): Promise<{ deleted: string }> {
    return api(`/products/${encodeURIComponent(code)}`, { method: 'DELETE' });
}

/* ---- Stock ---- */
export async function uploadStock(stock_date: string, rows: { product_code: string; available_qty: number }[]): Promise<{ replaced: number; stock_date: string }> {
    return api('/stock', { method: 'POST', body: { stock_date, rows } });
}

export async function getLatestStock(): Promise<{ stock_date: string | null; stock: { product_code: string; available_qty: number; stock_date: string }[] }> {
    return api('/stock/latest');
}

/* ---- AMS ---- */
export async function uploadAms(months: string[], rows: { part_no: string; vals: number[] }[]): Promise<{ replaced: number; months: string[] }> {
    return api('/ams', { method: 'POST', body: { months, rows } });
}

export async function getAms(): Promise<{
    months: string[];
    updated_at: string | null;
    ams: { part_no: string; vals: number[]; avg: number }[];
}> {
    return api('/ams');
}

/* ---- Push ---- */
export async function subscribePush(sub: PushSubscriptionJSON): Promise<{ ok: boolean }> {
    return api('/push/subscribe', { method: 'POST', body: sub });
}

export async function unsubscribePush(endpoint: string): Promise<{ ok: boolean }> {
    return api('/push/subscribe', { method: 'DELETE', body: { endpoint } });
}