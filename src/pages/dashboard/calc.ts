/* Dashboard maths. Pure functions, no DOM: they are unit-tested with node.
   Time is measured in WORKING DAYS: Monday to Friday in Sri Lanka time (UTC+5:30). Weekends do not count. Public holidays are not excluded. */

export type Stage = 'regulatory' | 'preparer' | 'reviewer' | 'approver'
export interface Ev { order_id: number; action: string; created_at: string; note: string | null }
export interface Ord {
  id: number; status: string; order_ref: string | null; supplier: string | null; currency: string | null; total_value: number | null
  submitted_at: string | null; regulatory_required: number; rejected_stage: string | null; reject_reason: string | null; cancel_reason: string | null
}
export interface Seg { stage: Stage; from: number; to: number | null }
export interface TSeg extends Seg { days: number; open: boolean }
export interface Timeline {
  id: number; ref: string; supplier: string; status: string; firstSubmit: number; approvedAt: number | null
  segs: TSeg[]; totalDays: number | null; sentReg: boolean; returned: boolean; reviewed: boolean
}
export interface StageStat { stage: Stage; label: string; n: number; median: number; avg: number; max: number }
export interface Analysis {
  kpi: { submitted: number; sentReg: number; returned: number; approved: number; rejected: number; cancelled: number; openNow: number; medianDays: number | null; avgDays: number | null }
  funnel: { label: string; n: number }[]
  periods: { label: string; n: number }[]; periodKind: 'week' | 'month'
  stages: StageStat[]
  slowest: Timeline[]
  aging: { id: number; ref: string; supplier: string; stage: Stage; days: number }[]
  rejections: { byStage: { stage: string; n: number }[]; recent: { id: number; stage: string; reason: string }[] }
  timelines: Timeline[]
}

export const STAGE_LABEL: Record<Stage, string> = { regulatory: 'Regulatory', preparer: 'Preparer (after return)', reviewer: 'Reviewer', approver: 'Approver' }
export const STAGES: Stage[] = ['regulatory', 'preparer', 'reviewer', 'approver']
const OFFSET = 5.5 * 3600e3, DAY = 86400e3
const OPEN = ['pending_regulatory', 'regulatory_returned', 'in_review', 'pending_approval']

export const parseUtc = (s: string) => Date.parse(s.replace(' ', 'T') + 'Z')

/** Milliseconds between two instants that fall on Monday–Friday (Sri Lanka time). */
export function workingMs(from: number, to: number): number {
  if (!(to > from)) return 0
  let t = from, total = 0
  while (t < to) {
    const dayStart = Math.floor((t + OFFSET) / DAY) * DAY
    const end = Math.min(dayStart + DAY - OFFSET, to)
    const dow = new Date(dayStart).getUTCDay()
    if (dow !== 0 && dow !== 6) total += end - t
    t = end
  }
  return total
}
export const workingDays = (from: number, to: number) => workingMs(from, to) / DAY

/** Which stage each stretch of an order's life was in, read from its status events (already in order). */
export function buildSegments(events: Ev[]): Seg[] {
  const out: Seg[] = []
  let cur: Seg | null = null
  const close = (at: number) => { if (cur) { cur.to = at; out.push(cur); cur = null } }
  const open = (stage: Stage, at: number) => { close(at); cur = { stage, from: at, to: null } }
  for (const e of events) {
    const at = parseUtc(e.created_at)
    switch (e.action) {
      case 'submitted': open('reviewer', at); break
      case 'submitted_regulatory': case 'forced_regulatory': open('regulatory', at); break
      case 'regulatory_complete': open(e.note === 'regulatory_returned' ? 'preparer' : e.note === 'pending_approval' ? 'approver' : 'reviewer', at); break
      case 'regulatory_resolved': open('reviewer', at); break
      case 'reviewed': open('approver', at); break
      case 'approved': case 'rejected': case 'cancelled': close(at); break
    }
  }
  if (cur) out.push(cur)                       // still open: to = null
  return out
}

const median = (a: number[]) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0)
const localDate = (ms: number) => new Date(ms + OFFSET).toISOString().slice(0, 10)
const mondayOf = (ms: number) => { const d = new Date(ms + OFFSET), dow = (d.getUTCDay() + 6) % 7; return localDate(ms - dow * DAY) }

export function analyze(orders: Ord[], events: Ev[], fromMs: number, toMs: number, nowMs: number): Analysis {
  const evBy = new Map<number, Ev[]>()
  for (const e of events) (evBy.get(e.order_id) || evBy.set(e.order_id, []).get(e.order_id)!).push(e)

  const timelines: Timeline[] = [], open: Timeline[] = []
  for (const o of orders) {
    const evs = evBy.get(o.id) || []
    const sub = evs.find(e => e.action === 'submitted' || e.action === 'submitted_regulatory')
    const firstSubmit = sub ? parseUtc(sub.created_at) : o.submitted_at ? parseUtc(o.submitted_at) : NaN
    if (Number.isNaN(firstSubmit)) continue
    const appr = [...evs].reverse().find(e => e.action === 'approved')
    const approvedAt = appr ? parseUtc(appr.created_at) : null
    const segs: TSeg[] = buildSegments(evs).map(s => ({ ...s, open: s.to === null, days: workingDays(s.from, s.to ?? nowMs) }))
    const t: Timeline = {
      id: o.id, ref: o.order_ref || '', supplier: o.supplier || '', status: o.status, firstSubmit, approvedAt, segs,
      totalDays: approvedAt ? workingDays(firstSubmit, approvedAt) : null,
      sentReg: evs.some(e => e.action === 'submitted_regulatory' || e.action === 'forced_regulatory'),
      returned: evs.some(e => e.action === 'regulatory_complete' && e.note === 'regulatory_returned'),
      reviewed: evs.some(e => e.action === 'reviewed'),
    }
    if (OPEN.includes(o.status)) open.push(t)
    if (firstSubmit >= fromMs && firstSubmit < toMs) timelines.push(t)
  }
  const ordById = new Map(orders.map(o => [o.id, o]))

  const count = (f: (t: Timeline) => boolean) => timelines.filter(f).length
  const done = timelines.filter(t => t.totalDays !== null).map(t => t.totalDays as number)
  const kpi = {
    submitted: timelines.length, sentReg: count(t => t.sentReg), returned: count(t => t.returned),
    approved: count(t => t.status === 'approved'), rejected: count(t => t.status === 'rejected'), cancelled: count(t => t.status === 'cancelled'),
    openNow: open.length, medianDays: done.length ? median(done) : null, avgDays: done.length ? avg(done) : null,
  }
  const funnel = [
    { label: 'Submitted', n: kpi.submitted }, { label: 'Went to Regulatory', n: kpi.sentReg },
    { label: 'Reviewed', n: count(t => t.reviewed) }, { label: 'Approved', n: kpi.approved },
  ]

  // orders per week (or per month for long ranges)
  const kind: 'week' | 'month' = (toMs - fromMs) / DAY > 100 ? 'month' : 'week'
  const key = (ms: number) => (kind === 'week' ? mondayOf(ms) : localDate(ms).slice(0, 7))
  const buckets = new Map<string, number>()
  for (let t = fromMs; t < toMs; t += (kind === 'week' ? 7 : 28) * DAY) buckets.set(key(t), 0)
  buckets.set(key(toMs - 1), buckets.get(key(toMs - 1)) || 0)
  for (const t of timelines) buckets.set(key(t.firstSubmit), (buckets.get(key(t.firstSubmit)) || 0) + 1)
  const periods = [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, n]) => ({ label, n }))

  // time per stage: per order, total days in that stage (finished stretches only)
  const stages: StageStat[] = STAGES.map(stage => {
    const per = timelines.map(t => t.segs.filter(s => s.stage === stage && !s.open).reduce((x, s) => x + s.days, 0)).filter((_d, i) => timelines[i].segs.some(s => s.stage === stage && !s.open))
    return { stage, label: STAGE_LABEL[stage], n: per.length, median: median(per), avg: avg(per), max: per.length ? Math.max(...per) : 0 }
  })

  const slowest = timelines.filter(t => t.totalDays !== null).sort((a, b) => (b.totalDays as number) - (a.totalDays as number)).slice(0, 10)

  const aging = open.map(t => { const s = t.segs.find(x => x.open); return s ? { id: t.id, ref: t.ref, supplier: t.supplier, stage: s.stage, days: s.days } : null })
    .filter((x): x is NonNullable<typeof x> => !!x).sort((a, b) => b.days - a.days)

  const rej = timelines.filter(t => t.status === 'rejected')
  const byStage = new Map<string, number>()
  for (const t of rej) { const st = ordById.get(t.id)?.rejected_stage || 'unknown'; byStage.set(st, (byStage.get(st) || 0) + 1) }
  const rejections = {
    byStage: [...byStage.entries()].map(([stage, n]) => ({ stage, n })).sort((a, b) => b.n - a.n),
    recent: rej.sort((a, b) => b.id - a.id).slice(0, 8).map(t => ({ id: t.id, stage: ordById.get(t.id)?.rejected_stage || 'unknown', reason: ordById.get(t.id)?.reject_reason || '' })),
  }
  return { kpi, funnel, periods, periodKind: kind, stages, slowest, aging, rejections, timelines: timelines.sort((a, b) => b.id - a.id) }
}
