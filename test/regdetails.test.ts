import test from 'node:test'
import assert from 'node:assert/strict'
import { warnings, niceDate, detailsHtml, parseInfo, hasInfo } from '../src/regdetails.ts'

test('date shown as 12-May-2027', () => { assert.equal(niceDate('2027-05-12'), '12-May-2027'); assert.equal(niceDate(''), '') })
test('warns when a licence runs out before the ETA', () => {
  const info = { cor_to: '2027-05-12', il_to: '2026-12-01' }
  assert.deepEqual(warnings(info, '2027-06-01'), ['Registration (COR) valid to 12-May-2027 is before ETA 1-Jun-2027', 'Import License valid to 1-Dec-2026 is before ETA 1-Jun-2027'])
  assert.deepEqual(warnings(info, '2026-11-30'), [])                       // both valid on the ETA
  assert.deepEqual(warnings(info, '2027-05-12'), ['Import License valid to 1-Dec-2026 is before ETA 12-May-2027'])   // valid on the day itself
})
test('without an ETA it compares with today', () => {
  assert.deepEqual(warnings({ il_to: '2026-12-01' }, '', '2026-12-17'), ['Import License valid to 1-Dec-2026 is before today'])
  assert.deepEqual(warnings({ il_to: '2026-12-31' }, null, '2026-12-17'), [])
  assert.deepEqual(warnings(null, '2027-01-01'), [])
})
test('table lists rows with details only and escapes text', () => {
  const items = [{ id: 1, product_code: 'A<b>', eta: '2027-06-01', reg_info: JSON.stringify({ brand: 'Zet<i>', cor_to: '2027-05-12' }) }, { id: 2, product_code: 'B', reg_info: null }, { id: 3, product_code: 'C', removed: 1, reg_info: JSON.stringify({ brand: 'x' }) }] as never
  const h = detailsHtml(items, '2026-12-17')
  assert.match(h, /A&lt;b&gt;/); assert.match(h, /Zet&lt;i&gt;/); assert.doesNotMatch(h, /<td>B<\/td>/); assert.doesNotMatch(h, /<td>C<\/td>/); assert.match(h, /class="bad"/); assert.match(h, /⚠/)
  assert.equal(detailsHtml([{ id: 2, reg_info: null }] as never), '')
})
test('parseInfo copes with junk', () => { assert.equal(parseInfo('not json'), null); assert.equal(hasInfo({}), false); assert.equal(hasInfo({ nmra: 'x' }), true) })
