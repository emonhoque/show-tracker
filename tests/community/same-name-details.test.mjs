// Two people with one name in a list of people to choose from (FT-0029): the People filter on Shows.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { sameNameDetails, memberIdentityKey } = await import('../../lib/rsvp-attendance.ts')
const member = (userId, displayName, username) => ({ userId, displayName, avatarUrl: null, ...(username === undefined ? {} : { username }) })
const details = (...members) => { const found = sameNameDetails(members); return members.map((one) => found.get(memberIdentityKey(one)) ?? null) }

test('a name that is there once gets nothing beside it', () => {
  assert.deepEqual(details(member('1', 'Alex', 'alex'), member('2', 'Priya', 'priya'), member(null, 'Sam')), [null, null, null])
})

test('members with one name are told apart by their usernames, whatever the case and spacing', () => {
  assert.deepEqual(details(member('1', 'Alex  Kim', 'alexk'), member('2', 'alex kim ', 'kim.a'), member('3', 'Priya', 'priya')), ['@alexk', '@kim.a', null])
})

test('a name from before accounts says so; an account without a username stays as it is', () => {
  assert.deepEqual(details(member('1', 'Alex', 'alex'), member(null, 'Alex')), ['@alex', 'no account'])
  assert.deepEqual(details(member('1', 'Alex', null), member('2', 'Alex', 'alex')), [null, '@alex'])
})
