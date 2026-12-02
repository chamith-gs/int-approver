import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, buildSegments, workingDays, parseUtc } from '../src/pages/dashboard/calc.ts'
import type { Ev, Ord } from '../src/pages/dashboard/calc.ts'

const T = (s: string) => parseUtc(s)
const ev = (order_id: number, action: string, created_at: string, note: string | null = null): Ev => ({ order_id, action, created_at, note })
const ord = (id: number, status: string, extra: Partial<Ord> = {}): Ord => ({ id, status, order_ref: 'R' + id, supplier: 'S', currency: 'USD', total_value: 1, submitted_at: '2026-11-02 04:00:00', regulatory_required: 0, rejected_stage: null, reject_reason: null, cancel_reason: null, ...extra })

test('working days skip Saturday and Sunday (Sri Lanka time)', () => {
  // Mon 2026-11-02 09:00 local = 03:30Z ; Tue 11-03 09:00 local
  assert.equal(workingDays(T('2026-11-02 03:30:00'), T('2026-11-03 03:30:00')), 1)
  // Fri 11-06 09:00 -> Mon 11-09 09:00 : only Fri(15h) + Mon(9h) = 24h = 1 day
  assert.equal(workingDays(T('2026-11-06 03:30:00'), T('2026-11-09 03:30:00')), 1)
  // a whole weekend counts as nothing
  assert.equal(workingDays(T('2026-11-07 00:00:00'), T('2026-11-08 12:00:00')), 0)
  assert.equal(workingDays(T('2026-11-03 10:00:00'), T('2026-11-03 10:00:00')), 0)
  assert.equal(workingDays(T('2026-11-04 10:00:00'), T('2026-11-03 10:00:00')), 0)
  // midnight is local: 18:30Z Sunday = Monday 00:00 local, so Monday starts counting at 18:30Z Sunday
  assert.equal(workingDays(T('2026-11-08 18:30:00'), T('2026-11-09 18:30:00')), 1)
})

test('segments follow the events through regulatory, preparer, reviewer and approver', () => {
  const s = buildSegments([
    ev(1, 'submitted_regulatory', '2026-11-02 04:00:00'), ev(1, 'regulatory_reg', '2026-11-02 05:00:00'), ev(1, 'regulatory_imp', '2026-11-03 04:00:00'),
    ev(1, 'regulatory_complete', '2026-11-03 04:00:00', 'regulatory_returned'),
    ev(1, 'regulatory_resolved', '2026-11-04 04:00:00'), ev(1, 'reviewed', '2026-11-05 04:00:00'), ev(1, 'approved', '2026-11-06 04:00:00'),
  ])
  assert.deepEqual(s.map(x => x.stage), ['regulatory', 'preparer', 'reviewer', 'approver'])
  assert.ok(s.every(x => x.to !== null))
  // regulatory passed with no marks and forced regulatory on the approver stage
  const f = buildSegments([ev(2, 'submitted', '2026-11-02 04:00:00'), ev(2, 'reviewed', '2026-11-02 06:00:00'), ev(2, 'forced_regulatory', '2026-11-03 04:00:00'), ev(2, 'regulatory_complete', '2026-11-04 04:00:00', 'pending_approval')])
  assert.deepEqual(f.map(x => x.stage), ['reviewer', 'approver', 'regulatory', 'approver']); assert.equal(f[3].to, null)
})

test('analysis: counts, pipeline time, stage time, aging and rejections', () => {
  const orders = [ord(1, 'approved', { regulatory_required: 1 }), ord(2, 'in_review', { submitted_at: '2026-11-03 04:00:00' }), ord(3, 'rejected', { rejected_stage: 'review', reject_reason: 'wrong price' }), ord(4, 'cancelled')]
  const events = [
    ev(1, 'submitted_regulatory', '2026-11-02 04:00:00'), ev(1, 'regulatory_complete', '2026-11-03 04:00:00', 'in_review'), ev(1, 'reviewed', '2026-11-04 04:00:00'), ev(1, 'approved', '2026-11-06 04:00:00'),
    ev(2, 'submitted', '2026-11-03 04:00:00'),
    ev(3, 'submitted', '2026-11-02 04:00:00'), ev(3, 'rejected', '2026-11-02 08:00:00', 'wrong price'),
    ev(4, 'submitted_regulatory', '2026-11-02 04:00:00'), ev(4, 'regulatory_complete', '2026-11-02 06:00:00', 'regulatory_returned'), ev(4, 'cancelled', '2026-11-03 06:00:00'),
  ]
  const a = analyze(orders, events, T('2026-11-01 00:00:00'), T('2026-11-30 00:00:00'), T('2026-11-10 04:00:00'))
  assert.deepEqual(a.kpi, { submitted: 4, sentReg: 2, returned: 1, approved: 1, rejected: 1, cancelled: 1, openNow: 1, medianDays: 4, avgDays: 4 })
  assert.equal(a.funnel.map(f => f.n).join(), '4,2,1,1')
  const by = Object.fromEntries(a.stages.map(s => [s.stage, s]))
  assert.equal(by.regulatory.n, 2); assert.equal(by.reviewer.n, 2)            // order 1, order 3 (reviewer stretch ended by rejection)
  assert.equal(by.approver.n, 1); assert.equal(by.approver.median, 2)
  assert.equal(by.preparer.n, 1)
  assert.deepEqual(a.aging.map(x => [x.id, x.stage]), [[2, 'reviewer']])
  assert.ok(a.aging[0].days > 4)                                                // Tue 11-03 -> Tue 11-10, minus the weekend: 5 working days
  assert.deepEqual(a.rejections.byStage, [{ stage: 'review', n: 1 }]); assert.equal(a.rejections.recent[0].reason, 'wrong price')
  assert.equal(a.slowest[0].id, 1)
  assert.equal(a.periodKind, 'week'); assert.equal(a.periods.reduce((x, p) => x + p.n, 0), 4)
  // orders submitted outside the range do not count, but an order still open is kept for the aging list
  const b = analyze(orders, events, T('2026-12-01 00:00:00'), T('2026-12-31 00:00:00'), T('2026-12-02 04:00:00'))
  assert.equal(b.kpi.submitted, 0); assert.equal(b.kpi.medianDays, null); assert.equal(b.aging.length, 1)
})
