// What a Notification Center row says besides its title and message (lib/notifications/row-text.ts): nothing it already says. Every
// reason and message the producers write today is classified here, so a new template cannot quietly bring the clutter back.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
const { contextLine, messageLine } = await import('../../lib/notifications/row-text.ts')
const { presaleReminderContent, achievementContent, attendanceReviewContent, showReminderContent, TEST_CONTENT, showChangeContent } = await import('../../lib/notifications/templates.ts')

const show = { title: 'Fixture Fest', date_time: '2027-07-10T23:00:00Z', venue: 'The Venue', city: 'Austin' }

test('a reason that only restates the notification is not shown, in any category', () => {
  const reasons = [
    showReminderContent(show, new Date('2027-07-09T12:00:00Z')).reason,
    attendanceReviewContent([show], false).reason,
    attendanceReviewContent([show, show], true).reason,
    achievementContent({ name: 'Ten shows', accomplishment: 'Seen ten shows.' }).reason,
    TEST_CONTENT.reason,
    presaleReminderContent({ title: 'A', presale_type: 'artist', provider: 'P', starts_at: '2027-07-09T14:00:00Z', time_zone: 'America/New_York', answer: 'going' }).reason,
    showChangeContent({ date_time: '2027-07-09T23:00:00Z' }, show, 'going').reason,
  ].filter(Boolean)
  assert.equal(reasons.length, 7)
  for (const reason of reasons) assert.equal(contextLine({ reason }), null, reason)
})

test('a reason that adds context is shown: a change to a show the member only answered Maybe to; an unknown reason is never hidden', () => {
  assert.equal(contextLine({ reason: 'You answered Maybe for this show.' }), 'You answered Maybe for this show.')
  assert.equal(contextLine({ reason: 'A friend added you to this group.' }), 'A friend added you to this group.')
  assert.equal(contextLine({ reason: showChangeContent({ venue: 'Elsewhere' }, show, 'maybe').reason }), 'You answered Maybe for this show.', 'straight from the template')
  assert.equal(contextLine({ reason: '  ' }), null)
})

test('a place abroad carries its country, as on the pages; the earlier place of a moved show stays as it was typed (FT-0368)', () => {
  const toronto = { ...show, city: 'Toronto', venue_place: { region: 'ON', country: 'CA' } }
  assert.equal(showReminderContent(toronto, new Date('2027-07-09T12:00:00Z')).body, 'The Venue, Toronto, Canada')
  assert.equal(showReminderContent({ ...show, venue_place: { region: 'TX', country: 'US' } }, new Date('2027-07-09T12:00:00Z')).body, 'The Venue, Austin, TX')
  assert.equal(showReminderContent(show, new Date('2027-07-09T12:00:00Z')).body, 'The Venue, Austin')
  assert.equal(showChangeContent({ venue: 'The Hall', city: 'Montreal' }, toronto, 'going').body, 'At The Venue, Toronto, Canada (was The Hall, Montreal).')
})

test('a notification names the time on the clock of the venue, and its zone only when it is not Eastern (DR-519)', () => {
  const chicago = { ...show, date_time: '2027-07-11T04:30:00Z', venue_time_zone: 'America/Chicago' } // 11:30 PM on the 10th there, half past midnight Eastern
  const at = new Date('2027-07-10T20:00:00Z')
  assert.match(showReminderContent(chicago, at).title, /is today at 11:30 PM CDT$/)
  assert.match(showReminderContent({ ...chicago, venue_time_zone: null }, at).title, /is tomorrow at 12:30 AM$/)
  const moved = showChangeContent({ date_time: '2027-07-11T03:30:00Z' }, chicago, 'going')
  assert.match(moved.body, /Starts Sat, Jul 10, 11:30 PM CDT \(was Sat, Jul 10, 10:30 PM CDT\)\./)
  assert.doesNotMatch(moved.title, /moved to/, 'the same night at the venue')
})

test('a message is shown unless it is empty or only filler', () => {
  assert.equal(messageLine({ body: null }), null)
  assert.equal(messageLine({ body: '   ' }), null)
  assert.equal(messageLine({ body: 'Open the show for details.' }), null)
  assert.equal(messageLine({ body: 'Starts 8:00 PM (was 7:00 PM).' }), 'Starts 8:00 PM (was 7:00 PM).')
  assert.equal(messageLine({ body: showReminderContent({ ...show, venue: null, city: null }, new Date('2027-07-09T12:00:00Z')).body }), null)
})
