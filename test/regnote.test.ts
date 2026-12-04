import test from 'node:test'
import assert from 'node:assert/strict'
import { blankMark, checkMark, composeNote, parseNote } from '../src/regnote.ts'

test('compose and parse round-trip', () => {
  const m = { ...blankMark(), text: 'Licence lapses before ETA', reg: true, regDate: '2027-06-30', imp: true, impDate: '2027-08-05' }
  const s = composeNote(m)
  assert.equal(s, 'Licence lapses before ETA · Registration expiry: 30 Jun 2027 · Import License expiry: 5 Aug 2027')
  assert.deepEqual(parseNote(s), m)
})
test('text only, one type, and a dot inside the text', () => {
  assert.equal(composeNote({ ...blankMark(), text: ' just text ' }), 'just text')
  assert.deepEqual(parseNote('just text'), { ...blankMark(), text: 'just text' })
  const m = { ...blankMark(), text: 'a · b', imp: true, impDate: '2027-01-09' }
  assert.deepEqual(parseNote(composeNote(m)), m)
  assert.deepEqual(parseNote(''), blankMark())
})
test('validation: text required, date required once a type is ticked', () => {
  assert.match(checkMark(blankMark())!, /needs a note/)
  assert.match(checkMark({ ...blankMark(), text: 'x', reg: true })!, /Registration expiry/)
  assert.match(checkMark({ ...blankMark(), text: 'x', imp: true })!, /Import License expiry/)
  assert.equal(checkMark({ ...blankMark(), text: 'x', reg: true, regDate: '2027-01-01' }), null)
  assert.equal(checkMark({ ...blankMark(), text: 'x' }), null)
})
