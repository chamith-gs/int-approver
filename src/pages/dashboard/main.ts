import '../../styles/exports.css'
import '../../styles/dashboard.css'
import { Api, ApiError } from '../../api.ts'
import { goHome, logout, ss, startIdleWatch } from '../../auth.ts'
import { pushUnsubscribe } from '../../notifications.ts'
import { $, debounce, esc, openProfile, roleLabel, toast } from '../../ui.ts'
import type { User } from '../../types.ts'
import { analyze, STAGE_LABEL, STAGES } from './calc.ts'
import type { Analysis, Stage, Timeline } from './calc.ts'

const OFFSET = 5.5 * 3600e3, DAY = 86400e3
const COL: Record<Stage, string> = { regulatory: '#7c3aed', preparer: '#f59e0b', reviewer: '#2563eb', approver: '#16a34a' }
const FONT = 'Inter, system-ui, -apple-system, Segoe UI, Arial, sans-serif'
let me: User, A: Analysis | null = null, shown = 25, rangeLabel = '', seq = 0

const todayLocal = () => new Date().toLocaleDateString('en-CA')
const localMidnightMs = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d) - OFFSET }
const sqlTs = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
const fmtDays = (d: number | null) => (d === null ? '—' : d < 0.1 ? '<0.1' : d.toFixed(1))
const fmtLocal = (ms: number) => new Date(ms + OFFSET).toISOString().slice(0, 16).replace('T', ' ')
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/* ---------- the chart: ONE svg, so the PNG is exactly what is on screen ---------- */
const W = 1200, M = 24
const T = (x: number, y: number, s: string, o: { size?: number; w?: number; fill?: string; anchor?: string } = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 12}" font-weight="${o.w ?? 400}" fill="${o.fill ?? '#1f2937'}" text-anchor="${o.anchor ?? 'start'}">${esc(s)}</text>`
const R = (x: number, y: number, w: number, h: number, fill: string, rx = 3, extra = '') => `<rect x="${x}" y="${y}" width="${Math.max(0, w)}" height="${h}" rx="${rx}" fill="${fill}" ${extra}/>`
const panel = (x: number, y: number, w: number, h: number, title: string) =>
  `${R(x, y, w, h, '#ffffff', 10, 'stroke="#e5e7eb"')}${T(x + 16, y + 26, title, { size: 13, w: 700 })}`

function tile(x: number, y: number, w: number, label: string, value: string, sub: string, color: string) {
  return `${R(x, y, w, 84, '#ffffff', 10, 'stroke="#e5e7eb"')}${R(x, y, 5, 84, color, 2)}
    ${T(x + 18, y + 26, label.toUpperCase(), { size: 10.5, w: 700, fill: '#6b7280' })}${T(x + 18, y + 58, value, { size: 30, w: 800, fill: color })}${T(x + 18, y + 76, sub, { size: 10.5, fill: '#6b7280' })}`
}
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) + '%' : '—')

function chartSvg(a: Analysis): string {
  const k = a.kpi, parts: string[] = []
  let y = 0
  parts.push(T(M, 36, 'Purchase order dashboard', { size: 22, w: 800 }), T(M, 58, `${rangeLabel}  ·  generated ${fmtLocal(Date.now())} Sri Lanka time`, { size: 12, fill: '#6b7280' }))
  y = 76
  const tw = (W - 2 * M - 3 * 16) / 4
  const tiles: [string, string, string, string][] = [
    ['Total submitted', String(k.submitted), 'orders sent in this period', '#2563eb'],
    ['Sent to Regulatory', String(k.sentReg), pct(k.sentReg, k.submitted) + ' of submitted', '#7c3aed'],
    ['Returned from Regulatory', String(k.returned), k.sentReg ? pct(k.returned, k.sentReg) + ' of those sent' : '—', '#f59e0b'],
    ['Approved', String(k.approved), pct(k.approved, k.submitted) + ' of submitted', '#16a34a'],
    ['Rejected', String(k.rejected), pct(k.rejected, k.submitted) + ' of submitted', '#dc2626'],
    ['Cancelled', String(k.cancelled), 'by preparer after a regulatory return', '#6b7280'],
    ['Open right now', String(k.openNow), 'in any stage (all dates)', '#0ea5e9'],
    ['Median days to approve', fmtDays(k.medianDays), k.avgDays === null ? 'no approved orders' : `average ${fmtDays(k.avgDays)} working days`, '#0f766e'],
  ]
  tiles.forEach((t, i) => parts.push(tile(M + (i % 4) * (tw + 16), y + Math.floor(i / 4) * 98, tw, ...t)))
  y += 2 * 98 + 6

  const half = (W - 2 * M - 16) / 2, xr = M + half + 16
  // funnel
  let h = 210
  parts.push(panel(M, y, half, h, 'Funnel: how far orders get'))
  const fmax = Math.max(1, ...a.funnel.map(f => f.n))
  a.funnel.forEach((f, i) => {
    const by = y + 44 + i * 38, bw = ((half - 260) * f.n) / fmax
    parts.push(T(M + 16, by + 16, f.label, { size: 12 }), R(M + 150, by, bw, 24, ['#2563eb', '#7c3aed', '#0ea5e9', '#16a34a'][i], 4), T(M + 150 + bw + 8, by + 17, `${f.n}  (${pct(f.n, a.funnel[0].n)})`, { size: 12, w: 700 }))
  })
  // orders per period
  parts.push(panel(xr, y, half, h, `Orders submitted per ${a.periodKind}`))
  const per = a.periods.slice(-26), pmax = Math.max(1, ...per.map(p => p.n)), gw = (half - 40) / per.length, ch = h - 90
  per.forEach((p, i) => {
    const bh = (ch * p.n) / pmax, bx = xr + 20 + i * gw
    parts.push(R(bx + 2, y + 52 + ch - bh, Math.max(2, gw - 4), bh, '#2563eb', 2))
    if (p.n && gw > 16) parts.push(T(bx + gw / 2, y + 48 + ch - bh, String(p.n), { size: 10, anchor: 'middle', fill: '#374151' }))
    if (per.length <= 13 || i % Math.ceil(per.length / 10) === 0) parts.push(T(bx + gw / 2, y + h - 12, a.periodKind === 'week' ? p.label.slice(5) : p.label, { size: 9.5, anchor: 'middle', fill: '#6b7280' }))
  })
  y += h + 16

  // time per role
  h = 250
  parts.push(panel(M, y, half, h, 'Time spent with each role (working days per order)'))
  const smax = Math.max(0.5, ...a.stages.map(s => Math.max(s.avg, s.median)))
  a.stages.forEach((s, i) => {
    const by = y + 48 + i * 48, bw1 = ((half - 250) * s.median) / smax, bw2 = ((half - 250) * s.avg) / smax
    parts.push(T(M + 16, by + 14, s.label, { size: 12, w: 600 }), T(M + 16, by + 30, s.n ? `${s.n} orders · slowest ${fmtDays(s.max)}` : 'no data', { size: 10, fill: '#6b7280' }),
      R(M + 180, by, bw1, 16, COL[s.stage], 3), T(M + 180 + bw1 + 6, by + 12, `median ${fmtDays(s.n ? s.median : null)}`, { size: 11, w: 700 }),
      R(M + 180, by + 20, bw2, 12, COL[s.stage], 3, 'opacity="0.45"'), T(M + 180 + bw2 + 6, by + 30, `avg ${fmtDays(s.n ? s.avg : null)}`, { size: 10.5, fill: '#6b7280' }))
  })
  // aging
  parts.push(panel(xr, y, half, h, 'Waiting longest right now'))
  if (!a.aging.length) parts.push(T(xr + 16, y + 60, 'Nothing is waiting.', { fill: '#6b7280' }))
  a.aging.slice(0, 8).forEach((g, i) => {
    const ry = y + 46 + i * 24, c = g.days > 5 ? '#dc2626' : g.days > 2 ? '#d97706' : '#16a34a'
    parts.push(R(xr + 16, ry, 8, 8, COL[g.stage], 4), T(xr + 32, ry + 9, `#${g.id}  ${cut(g.supplier || g.ref, 26)}`, { size: 12 }), T(xr + half - 170, ry + 9, STAGE_LABEL[g.stage].replace(' (after return)', ''), { size: 11, fill: '#6b7280' }),
      T(xr + half - 16, ry + 9, `${fmtDays(g.days)} d`, { size: 12, w: 700, fill: c, anchor: 'end' }))
  })
  if (a.aging.length > 8) parts.push(T(xr + 16, y + h - 12, `+ ${a.aging.length - 8} more`, { size: 10.5, fill: '#6b7280' }))
  y += h + 16

  // slowest + rejections
  h = 215
  parts.push(panel(M, y, half, h, 'Slowest orders to approval (working days)'))
  if (!a.slowest.length) parts.push(T(M + 16, y + 60, 'No approved orders in this period.', { fill: '#6b7280' }))
  const lmax = Math.max(0.5, ...a.slowest.map(t => t.totalDays || 0))
  a.slowest.slice(0, 8).forEach((t, i) => {
    const ry = y + 44 + i * 24; let bx = M + 210
    parts.push(T(M + 16, ry + 13, `#${t.id}  ${cut(t.supplier || t.ref, 22)}`, { size: 12 }))
    for (const s of t.segs.filter(s => !s.open)) { const w = (((half - 290) * s.days) / lmax); parts.push(R(bx, ry, w, 16, COL[s.stage], 2)); bx += w }
    parts.push(T(bx + 6, ry + 13, fmtDays(t.totalDays), { size: 12, w: 700 }))
  })
  parts.push(panel(xr, y, half, h, 'Rejections'))
  if (!a.rejections.byStage.length) parts.push(T(xr + 16, y + 60, 'No rejected orders in this period.', { fill: '#6b7280' }))
  const rn = { regulatory: 'By Regulatory', review: 'By reviewer', approval: 'By approver' } as Record<string, string>
  a.rejections.byStage.forEach((s, i) => parts.push(T(xr + 16, y + 54 + i * 22, rn[s.stage] || s.stage, { size: 12 }), R(xr + 130, y + 41 + i * 22, Math.min(half - 220, 30 * s.n), 14, '#dc2626', 3), T(xr + 136 + Math.min(half - 220, 30 * s.n), y + 53 + i * 22, String(s.n), { size: 12, w: 700 })))
  a.rejections.recent.slice(0, 5).forEach((r, i) => parts.push(T(xr + 16, y + 138 + i * 20, `#${r.id}  ${cut(r.reason, 78)}`, { size: 11, fill: '#4b5563' })))
  if (a.rejections.recent.length) parts.push(T(xr + 16, y + 124, 'Latest reasons', { size: 10.5, w: 700, fill: '#6b7280' }))
  y += h + 16

  // legend
  STAGES.forEach((s, i) => parts.push(R(M + i * 210, y, 12, 12, COL[s], 3), T(M + i * 210 + 18, y + 11, STAGE_LABEL[s], { size: 11, fill: '#4b5563' })))
  y += 28
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${y}" width="${W}" height="${y}" font-family="${FONT}" role="img" aria-label="Purchase order dashboard">${R(0, 0, W, y, '#f3f4f6', 0)}${parts.join('')}</svg>`
}

function downloadPng() {
  const host = $('dbChart'), svg = host.querySelector('svg'); if (!svg) return
  const w = svg.viewBox.baseVal.width, h = svg.viewBox.baseVal.height, scale = 2
  const img = new Image()
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = w * scale; c.height = h * scale
    const g = c.getContext('2d')!; g.fillStyle = '#f3f4f6'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height)
    c.toBlob(b => { if (!b) return toast('Could not create the image', true); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `dashboard-${todayLocal()}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000) }, 'image/png')
  }
  img.onerror = () => toast('Could not create the image', true)
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg))
}

/* ---------- per-order table ---------- */
const filtered = () => { const q = ($('dbSearch') as HTMLInputElement).value.trim().toLowerCase(); return !A ? [] : A.timelines.filter(t => !q || `#${t.id} ${t.id} ${t.ref} ${t.supplier}`.toLowerCase().includes(q)) }
function miniBar(t: Timeline, max: number) {
  const sc = 260 / Math.max(0.5, max); let x = 0
  const rects = t.segs.map(s => { const w = Math.max(s.days * sc, s.days > 0 ? 2 : 0), r = `<rect x="${x}" y="0" width="${w}" height="14" fill="${COL[s.stage]}" ${s.open ? 'opacity="0.45"' : ''}><title>${esc(STAGE_LABEL[s.stage])}: ${fmtDays(s.days)} working days${s.open ? ' (still waiting)' : ''}</title></rect>`; x += w; return r }).join('')
  return `<svg width="${Math.ceil(x) + 2}" height="14" role="img" aria-label="time per stage">${rects}</svg>`
}
function detail(t: Timeline) {
  return `<table class="db-seg"><thead><tr><th>With</th><th>From</th><th>To</th><th>Working days</th></tr></thead><tbody>${t.segs.map(s =>
    `<tr><td><i style="background:${COL[s.stage]}"></i>${esc(STAGE_LABEL[s.stage])}</td><td>${fmtLocal(s.from)}</td><td>${s.to ? fmtLocal(s.to) : '<b>still waiting</b>'}</td><td>${fmtDays(s.days)}</td></tr>`).join('')}</tbody></table>`
}
function renderOrders() {
  const rows = filtered(), max = Math.max(0.5, ...rows.map(t => t.segs.reduce((x, s) => x + s.days, 0)))
  $('dbOrders').innerHTML = rows.length ? `<table class="db-ord"><thead><tr><th>#</th><th>Supplier / ref</th><th>Status</th><th>Submitted</th><th>To approval</th><th>Time per role</th></tr></thead><tbody>${rows.slice(0, shown).map(t =>
    `<tr class="o" data-id="${t.id}"><td>${t.id}</td><td>${esc(cut(t.supplier, 32))}<br><small>${esc(t.ref)}</small></td><td><span class="st st-${t.status}">${esc(t.status.replace(/_/g, ' '))}</span></td><td>${fmtLocal(t.firstSubmit).slice(0, 10)}</td><td>${t.totalDays === null ? '—' : fmtDays(t.totalDays) + ' d'}</td><td>${miniBar(t, max)}</td></tr>`).join('')}</tbody></table>` : '<p class="db-note">No orders match.</p>'
  ;($('dbMore') as HTMLButtonElement).hidden = rows.length <= shown
}

async function load() {
  const my = ++seq, from = ($('dbFrom') as HTMLInputElement).value, to = ($('dbTo') as HTMLInputElement).value
  const msg = $('dbMsg'); ($('dbPng') as HTMLButtonElement).disabled = true
  if (!from || !to || from > to) { msg.textContent = 'Choose a valid date range.'; msg.className = 'db-msg bad'; return }
  msg.textContent = 'Loading…'; msg.className = 'db-msg'
  try {
    const fromMs = localMidnightMs(from), toMs = localMidnightMs(to) + DAY
    const d = await Api.dashboardData(sqlTs(fromMs), sqlTs(toMs)); if (my !== seq) return
    rangeLabel = `${from} to ${to}`
    A = analyze(d.orders, d.events, fromMs, toMs, Date.now()); shown = 25
    $('dbChart').innerHTML = chartSvg(A); renderOrders()
    msg.textContent = ''; ($('dbPng') as HTMLButtonElement).disabled = false
  } catch (e) { if (my !== seq) return; msg.textContent = (e as Error).message; msg.className = 'db-msg bad'; $('dbChart').innerHTML = ''; A = null; renderOrders() }
}

async function boot() {
  const m = await Api.me(); me = m.user
  if (m.user.must_change_password || me.role !== 'super_admin') return goHome()
  $('who').textContent = `${me.name} · ${roleLabel(me.role)}`
  const setDays = (n: number) => { const d = new Date(); ($('dbTo') as HTMLInputElement).value = d.toLocaleDateString('en-CA'); d.setDate(d.getDate() - n + 1); ($('dbFrom') as HTMLInputElement).value = d.toLocaleDateString('en-CA') }
  setDays(90)
  const again = debounce(() => void load(), 300)
  $('dbFrom').addEventListener('change', again); $('dbTo').addEventListener('change', again)
  document.querySelectorAll<HTMLButtonElement>('[data-days]').forEach(b => { b.onclick = () => { setDays(Number(b.dataset.days)); void load() } })
  $('dbPng').onclick = downloadPng
  $('dbSearch').addEventListener('input', debounce(() => { shown = 25; renderOrders() }, 200))
  $('dbMore').onclick = () => { shown += 25; renderOrders() }
  $('dbOrders').addEventListener('click', e => {
    const tr = (e.target as HTMLElement).closest<HTMLTableRowElement>('tr.o'); if (!tr) return
    const nx = tr.nextElementSibling
    if (nx?.classList.contains('dt')) { nx.remove(); return }
    const t = A?.timelines.find(x => x.id === Number(tr.dataset.id)); if (!t) return
    tr.insertAdjacentHTML('afterend', `<tr class="dt"><td colspan="6">${detail(t)}</td></tr>`)
  })
  $('dbLegend').innerHTML = STAGES.map(s => `<span class="lg"><i style="background:${COL[s]}"></i>${esc(STAGE_LABEL[s])}</span>`).join('')
  $('bBack').onclick = goHome
  $('bOut').onclick = () => { void pushUnsubscribe().finally(() => logout()) }
  $('bProfile').onclick = () => openProfile({ me, onSaved: u => { $('who').textContent = `${u.name} · ${roleLabel(u.role)}` } })
  await load()
}
startIdleWatch()
if (!ss.get('po_jwt')) goHome()
else boot().catch(e => { if (e instanceof ApiError && e.status !== 0) return; toast((e as Error).message, true) })
