// The application's side of the field rules (FT-0297): what a request may hold before it reaches the database, and a timetable entry
// whose stored time is no instant. The database's side is tests/db/features/field-rules-database.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { validateCity, validateDate, validateNotes, validateTitle, validateUrl, validateVenue } = await import('../../lib/validation.ts')
const { sortSchedule, nowAndNext, stagesOf } = await import('../../lib/companion/schedule.ts')

test('a value that is not text is refused with a message and never throws', () => {
  for (const value of [5, true, ['a'], { a: 1 }]) {
    for (const check of [validateTitle, validateVenue, validateCity, validateDate, validateUrl]) {
      const result = check(value)
      assert.equal(result.isValid, false, `${check.name}(${JSON.stringify(value)})`)
      assert.ok(result.error)
    }
    assert.equal(validateNotes(value).sanitizedValue ?? '', '', 'nothing but text is kept as notes')
  }
})

test('an address with a line break or a tab is refused; an ordinary one is kept as typed', () => {
  for (const url of ['https://a.example.test/\nX', 'https://a.example.test/a\tb', 'java\nscript:alert(1)']) assert.equal(validateUrl(url).isValid, false, JSON.stringify(url))
  for (const url of ['https://tickets.example.test/a?b=c#d', 'http://a.example.test/a b']) assert.deepEqual(validateUrl(url), { isValid: true, sanitizedValue: url })
})

test('a timetable entry whose time is no instant is left out and the rest stays in order', () => {
  const entry = (id, starts_at, ends_at = null) => ({ id, show_id: 's', kind: 'set', label: id, entry_id: null, stage: 'Main', starts_at, ends_at })
  const items = [entry('late', '2027-06-12T22:00:00Z'), entry('endless', 'infinity'), entry('no-end', '2027-06-12T21:00:00Z', 'infinity'), entry('early', '2027-06-12T20:00:00Z', '2027-06-12T21:00:00Z')]
  assert.deepEqual(sortSchedule(items).map((item) => item.id), ['early', 'late'])
  assert.deepEqual(stagesOf(items), ['Main'])
  assert.deepEqual(nowAndNext(items, new Date('2027-06-12T20:30:00Z')).current.map((item) => item.id), ['early'])
})
