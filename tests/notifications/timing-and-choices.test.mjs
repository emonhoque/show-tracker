// Notifications: the pure rules (FT-0226, FT-0227). When a push may be sent (quiet hours, urgent), when a show reminder is due,
// what a member's saved choices resolve to, what a request must contain, what the text says (and does not say), whether this
// device can receive push, and which push services a device may register. No database, no network, no clock: every answer is
// computed from the instant and the settings it is given.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const timing = await import('../../lib/notifications/timing.ts')
const prefs = await import('../../lib/notifications/preferences.ts')
const request = await import('../../lib/notifications/request.ts')
const templates = await import('../../lib/notifications/templates.ts')
const support = await import('../../lib/notifications/push-support.ts')
const endpoint = await import('../../lib/notifications/push-endpoint.ts')
const categories = await import('../../lib/notifications/categories.ts')

const NY = { enabled: true, start: '22:00', end: '08:00', timezone: 'America/New_York' }
const USER = 'a0000000-0000-4000-8000-000000000001'
const at = (iso) => new Date(iso)

// ---- Quiet hours -----------------------------------------------------------------------------------------------------

test('quiet hours cross midnight, use the member\'s zone, and hold a push until they end', () => {
  // 02:00 UTC in July is 22:00 Eastern: quiet starts. 12:00 UTC is 08:00 Eastern: quiet is over.
  assert.equal(timing.isQuiet(at('2027-07-10T02:00:00Z'), NY), true)
  assert.equal(timing.isQuiet(at('2027-07-10T11:59:00Z'), NY), true)
  assert.equal(timing.isQuiet(at('2027-07-10T12:00:00Z'), NY), false)
  assert.equal(timing.isQuiet(at('2027-07-10T01:59:00Z'), NY), false)
  assert.equal(timing.pushableAt(at('2027-07-10T05:30:00Z'), NY).toISOString(), '2027-07-10T12:00:00.000Z')
  assert.equal(timing.pushableAt(at('2027-07-10T15:00:00Z'), NY).toISOString(), '2027-07-10T15:00:00.000Z')
  // London is an hour ahead of UTC in summer: 21:30 there is 20:30 UTC, still awake; 22:30 there is 21:30 UTC, quiet.
  assert.equal(timing.isQuiet(at('2027-07-10T20:30:00Z'), { ...NY, timezone: 'Europe/London' }), false)
  assert.equal(timing.isQuiet(at('2027-07-10T21:30:00Z'), { ...NY, timezone: 'Europe/London' }), true)
})

test('an urgent notification and a member with quiet hours off are never held; a same-day span works', () => {
  const night = at('2027-07-10T05:30:00Z')
  assert.equal(timing.pushableAt(night, NY, true).toISOString(), night.toISOString())
  assert.equal(timing.pushableAt(night, { ...NY, enabled: false }).toISOString(), night.toISOString())
  const lunch = { enabled: true, start: '12:00', end: '14:00', timezone: 'UTC' }
  assert.equal(timing.isQuiet(at('2027-07-10T13:00:00Z'), lunch), true)
  assert.equal(timing.pushableAt(at('2027-07-10T13:00:00Z'), lunch).toISOString(), '2027-07-10T14:00:00.000Z')
})

test('quiet hours stay correct across a daylight-saving change and fail open on bad settings', () => {
  // Clocks in New York go forward at 02:00 on 14 March 2027. Midnight (EST) to 08:00 (EDT) is seven hours, so quiet ends at 12:00 UTC.
  assert.equal(timing.pushableAt(at('2027-03-14T05:00:00Z'), NY).toISOString(), '2027-03-14T12:00:00.000Z')
  // The evening before the change, the span that crosses it ends at the same wall-clock time next morning.
  assert.equal(timing.pushableAt(at('2027-03-14T03:30:00Z'), NY).toISOString(), '2027-03-14T12:00:00.000Z')
  // Clocks go back on 7 November 2027: midnight (EDT) to 08:00 (EST) is nine hours.
  assert.equal(timing.pushableAt(at('2027-11-07T04:00:00Z'), NY).toISOString(), '2027-11-07T13:00:00.000Z')
  assert.equal(timing.isQuiet(at('2027-07-10T05:00:00Z'), { ...NY, timezone: 'Not/AZone' }), false)
  assert.equal(timing.isQuiet(at('2027-07-10T05:00:00Z'), { ...NY, start: '22:00', end: '22:00' }), false)
  assert.equal(timing.isQuiet(at('2027-07-10T05:00:00Z'), { ...NY, start: '25:00' }), false)
})

// ---- Reminders -------------------------------------------------------------------------------------------------------

test('the evening-before reminder is 6 PM the day before in the member\'s zone; the morning-of is 9 AM or two hours before an earlier start', () => {
  const show = at('2027-07-11T00:00:00Z') // 8:00 PM Eastern on Saturday 10 July
  assert.equal(timing.reminderDue(show, 'evening_before', 'America/New_York').toISOString(), '2027-07-09T22:00:00.000Z')
  assert.equal(timing.reminderDue(show, 'morning_of', 'America/New_York').toISOString(), '2027-07-10T13:00:00.000Z')
  assert.equal(timing.reminderDue(at('2027-07-10T14:00:00Z'), 'morning_of', 'America/New_York').toISOString(), '2027-07-10T12:00:00.000Z')
  assert.equal(timing.reminderDue(show, 'off', 'America/New_York'), null)
  assert.equal(timing.reminderDue(show, 'evening_before', 'garbage').toISOString(), '2027-07-09T22:00:00.000Z')
})

test('a reminder is created inside its look-ahead, late but not after the member just decided, and never for a started or imminent show', () => {
  const showStart = at('2027-07-11T00:00:00Z')
  const base = { showStart, lead: 'evening_before', timeZone: 'America/New_York', rsvpUpdatedAt: null, horizonHours: 36 }
  const early = timing.decideReminder({ ...base, now: at('2027-07-05T12:00:00Z') })
  assert.deepEqual(early, { send: false, reason: 'not_yet' })
  const upcoming = timing.decideReminder({ ...base, now: at('2027-07-09T12:00:00Z') })
  assert.equal(upcoming.send, true)
  assert.equal(upcoming.visibleAt.toISOString(), '2027-07-09T22:00:00.000Z')
  const late = timing.decideReminder({ ...base, now: at('2027-07-10T12:00:00Z') })
  assert.equal(late.send, true)
  assert.equal(late.visibleAt.toISOString(), '2027-07-10T12:00:00.000Z')
  assert.equal(timing.decideReminder({ ...base, now: at('2027-07-10T12:00:00Z'), rsvpUpdatedAt: at('2027-07-10T10:00:00Z') }).reason, 'just_decided')
  assert.equal(timing.decideReminder({ ...base, now: at('2027-07-10T23:30:00Z') }).reason, 'too_late')
  assert.equal(timing.decideReminder({ ...base, now: at('2027-07-11T00:30:00Z') }).reason, 'show_started')
  assert.equal(timing.decideReminder({ ...base, lead: 'off', now: at('2027-07-09T12:00:00Z') }).reason, 'off')
})

// ---- Choices ---------------------------------------------------------------------------------------------------------

test('a member who chose nothing gets the registry defaults; their own rows win; reserved and unknown categories are ignored', () => {
  const defaults = prefs.effectiveChoices([])
  assert.deepEqual(defaults.show_changes, { inApp: true, push: true })
  assert.deepEqual(defaults.show_reminders, { inApp: true, push: true })
  assert.deepEqual(defaults.achievements, { inApp: true, push: false })
  const own = prefs.effectiveChoices([{ category: 'show_changes', in_app: true, push: false }, { category: 'nonsense', in_app: false, push: false }])
  assert.deepEqual(own.show_changes, { inApp: true, push: false })
  assert.equal('nonsense' in own, false)
  assert.deepEqual(defaults.attendance_review, { inApp: true, push: false }, 'the post-show review is in-app only unless the member chooses push')
  assert.deepEqual(categories.MEMBER_CATEGORIES.map((c) => c.id), ['show_changes', 'show_reminders', 'presales', 'achievements', 'attendance_review', 'festival_schedule', 'bucket_list', 'new_shows', 'corrections'])
  assert.equal(categories.categoryDefinition('bucket_list').status, 'active')
  // An answered correction stays in the Center: no stored choice and no request can have it pushed.
  assert.deepEqual(prefs.effectiveChoices([{ category: 'corrections', in_app: false, push: true }]).corrections, { inApp: false, push: false })
  assert.equal(prefs.saveSchema.safeParse({ categories: [{ id: 'corrections', inApp: true, push: true }] }).success, false)
  assert.equal(prefs.saveSchema.safeParse({ categories: [{ id: 'corrections', inApp: false, push: false }] }).success, true)
})

test('settings fall back to the defaults field by field when a stored value is malformed', () => {
  assert.deepEqual(prefs.effectiveSettings(null), prefs.DEFAULT_SETTINGS)
  const settings = prefs.effectiveSettings({ quiet_enabled: false, quiet_start: '23:15:00', quiet_end: 'late', timezone: 'Mars/Base', reminder_lead: 'whenever', lock_screen_details: false })
  assert.deepEqual(settings, { enabled: false, start: '23:15', end: '08:00', timezone: 'America/New_York', reminderLead: 'morning_of', lockScreenDetails: false, festivalLeadMinutes: 15 })
})

test('the save request is strict: known categories only, valid times and zones, different quiet start and end', () => {
  const settings = { quietEnabled: true, quietStart: '22:00', quietEnd: '08:00', timezone: 'America/Chicago', reminderLead: 'morning_of', lockScreenDetails: true }
  assert.equal(prefs.saveSchema.safeParse({ categories: [{ id: 'show_changes', inApp: true, push: false }], settings }).success, true)
  for (const bad of [
    { categories: [{ id: 'bucket_list', inApp: 'yes', push: true }] }, // not a switch
    { categories: [{ id: 'unknown', inApp: true, push: true }] },
    { categories: [{ id: 'show_changes', inApp: true, push: true, extra: 1 }] },
    { settings: { ...settings, quietStart: '22:60' } },
    { settings: { ...settings, quietEnd: '22:00' } },
    { settings: { ...settings, timezone: 'Mars/Base' } },
    { settings: { ...settings, reminderLead: 'sometime' } },
    { settings, surprise: true },
  ]) assert.equal(prefs.saveSchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 80))
})

// ---- Requests, text, privacy -----------------------------------------------------------------------------------------

const valid = { userId: USER, category: 'show_changes', kind: 'show.changed', title: 'A show moved', url: '/shows/1', reason: 'You are going to this show.', dedupKey: 'k' }

test('a request needs a member id, a known category, a kind, a title, a reason and an in-app link', () => {
  assert.equal(request.checkRequest(valid).ok, true)
  assert.equal(request.checkRequest({ ...valid, category: 'system' }).ok, true)
  for (const bad of [
    { userId: 'nobody' }, { category: 'marketing' }, { kind: 'Show Changed' }, { title: '   ' }, { reason: '' }, { dedupKey: '' },
    { url: 'https://example.test/x' }, { url: '//example.test/x' }, { url: 'shows/1' }, { url: '/a b' }, { url: '/a\\b' },
  ]) assert.equal(request.checkRequest({ ...valid, ...bad }).ok, false, JSON.stringify(bad))
})

test('long fields are shortened to the database limits, and a long dedup key stays short and stable', () => {
  const checked = request.checkRequest({ ...valid, title: 'T'.repeat(500), body: 'B'.repeat(900), reason: 'R'.repeat(500) })
  assert.ok(checked.ok)
  assert.ok(checked.value.title.length <= 120 && checked.value.body.length <= 300 && checked.value.reason.length <= 200)
  const long = request.dedupKey('show-changed', 'x'.repeat(400))
  assert.ok(long.length <= 200)
  assert.equal(long, request.dedupKey('show-changed', 'x'.repeat(400)))
  assert.notEqual(long, request.dedupKey('show-changed', 'x'.repeat(401)))
})

test('a show change names what changed and nothing private; a reminder says today, tomorrow or the date', () => {
  const after = { title: 'Fixture Fest', date_time: '2027-07-12T00:00:00Z', venue: 'Main Hall', city: 'Brooklyn' }
  const moved = templates.showChangeContent({ date_time: '2027-07-11T00:00:00Z' }, after, 'going')
  assert.match(moved.title, /Fixture Fest moved to Sun, Jul 11/)
  assert.match(moved.body, /Starts Sun, Jul 11, 8:00 PM \(was Sat, Jul 10, 8:00 PM\)/)
  assert.equal(moved.reason, 'You are going to this show.')
  assert.equal(templates.showChangeContent({ venue: 'Old Hall' }, after, 'maybe').title, 'Fixture Fest has a new venue')
  assert.equal(templates.showChangeContent({ date_time: '2027-07-12T01:00:00Z' }, after, 'going').title, 'Fixture Fest has a new start time')
  assert.equal(templates.showChangeContent({ venue: 'Old Hall', date_time: '2027-07-11T00:00:00Z' }, after, 'going').title, 'Fixture Fest has changed')
  assert.equal(templates.showChangeContent({ venue: 'Old Hall' }, after, 'maybe').reason, 'You answered Maybe for this show.')
  assert.match(templates.showReminderContent(after, at('2027-07-10T22:00:00Z')).title, /is tomorrow at 8:00 PM/)
  assert.match(templates.showReminderContent(after, at('2027-07-11T12:00:00Z')).title, /is today at 8:00 PM/)
  assert.match(templates.showReminderContent(after, at('2027-07-01T12:00:00Z')).title, /is on Sun, Jul 11 at 8:00 PM/)
})

test('a push says what the notification says, or with lock-screen details off only a generic line for its category', () => {
  const note = { category: 'show_changes', title: 'Fixture Fest moved to Sun, Jul 11', body: 'Starts Sun, Jul 11, 8:00 PM (was Sat, Jul 10, 8:00 PM).' }
  assert.deepEqual(templates.pushText(note, true), { title: note.title, body: note.body })
  const generic = templates.pushText(note, false)
  assert.deepEqual(generic, { title: 'Show Tracker', body: 'A show you are going to has changed.' })
  assert.equal(JSON.stringify(generic).includes('Fixture'), false)
  assert.equal(templates.pushText({ category: 'something_new', title: 'x', body: 'y' }, false).body, 'You have a new notification.')
})

// ---- This device -----------------------------------------------------------------------------------------------------

test('push support explains each situation: not configured, iPhone in a tab, blocked, ready, on', () => {
  const facts = { configured: true, hasApis: true, ios: false, installedMode: false, permission: 'default', subscribed: false }
  assert.equal(support.pushState({ ...facts, configured: false }), 'unavailable')
  assert.equal(support.pushState({ ...facts, ios: true, installedMode: false }), 'ios_install')
  assert.equal(support.pushState({ ...facts, ios: true, installedMode: true }), 'ready')
  assert.equal(support.pushState({ ...facts, hasApis: false }), 'unsupported')
  assert.equal(support.pushState({ ...facts, permission: 'denied' }), 'denied')
  assert.equal(support.pushState({ ...facts, permission: 'granted', subscribed: false }), 'ready')
  assert.equal(support.pushState({ ...facts, permission: 'granted', subscribed: true }), 'enabled')
  assert.match(support.PUSH_COPY.ios_install.detail, /Add to Home Screen/)
  assert.match(support.PUSH_COPY.ios_install.detail, /16\.4/)
})

test('only the push services of supported browsers may be registered or called', () => {
  for (const good of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://web.push.apple.com/abc', 'https://wns2-par02p.notify.windows.com/w/?token=abc'])
    assert.equal(endpoint.isAllowedPushEndpoint(good), true, good)
  for (const bad of ['http://fcm.googleapis.com/x', 'https://example.test/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evilfcm.googleapis.com.test/x', 'https://user:pw@fcm.googleapis.com/x',
    'https://fcm.googleapis.com:8443/x', 'https://127.0.0.1/x', 'https://localhost/x', 'ftp://fcm.googleapis.com/x', '', null, 'https://' + 'a'.repeat(3000) + '.fcm.googleapis.com/x'])
    assert.equal(endpoint.isAllowedPushEndpoint(bad), false, String(bad).slice(0, 60))
})

// ---- What works today (V2.1 acceptance C-1, C-3) ------------------------------------------------------------------------
const availability = await import('../../lib/notifications/availability.ts')

test('availability: badges work without the scheduler; the job-made categories and push wait for it; push without keys is unavailable', () => {
  const off = Object.fromEntries(availability.availabilityRows(false, 'ready').map((row) => [row.id, row]))
  assert.equal(off.in_app.status, 'working')
  assert.equal(off.scheduled.status, 'waiting')
  assert.match(off.scheduled.label, /Coming soon/)
  assert.equal(off.push.status, 'waiting', 'a device that could receive push still gets nothing until the job runs')
  assert.match(off.push.label, /Coming soon/)

  const noKeys = Object.fromEntries(availability.availabilityRows(false, 'unavailable').map((row) => [row.id, row]))
  assert.equal(noKeys.push.status, 'unavailable')
  assert.match(noKeys.push.label, /Unavailable/)
  assert.equal(noKeys.push.detail, 'Push notifications are currently unavailable.')

  const on = Object.fromEntries(availability.availabilityRows(true, 'enabled').map((row) => [row.id, row]))
  assert.equal(on.scheduled.status, 'working')
  assert.equal(on.scheduled.label, 'Enabled')
  assert.equal(on.push.status, 'working')
  assert.equal(availability.availabilityRows(true, 'ios_install').find((row) => row.id === 'push').label, 'Needs the installed app')
  for (const state of Object.keys(support.PUSH_COPY)) assert.ok(availability.availabilityRows(true, state).every((row) => row.label && row.detail), state)
})

test('availability: the scheduled categories are exactly the ones the job creates, and achievements are not among them', () => {
  assert.deepEqual([...availability.SCHEDULED_CATEGORIES].sort(), ['attendance_review', 'show_changes', 'show_reminders'])
  assert.ok(!availability.SCHEDULED_CATEGORIES.includes('achievements'))
  for (const id of availability.SCHEDULED_CATEGORIES) assert.ok(categories.NOTIFICATION_CATEGORIES.some((category) => category.id === id && category.status === 'active'), id)
})

test('availability: the empty Center names only what can arrive', () => {
  assert.doesNotMatch(availability.emptyCenterText(false), /reminder is due|appear here\. You choose/)
  assert.match(availability.emptyCenterText(false), /Badges you earn appear here\. Show changes and reminders will appear here once they become available/)
  assert.match(availability.emptyCenterText(true), /Show changes, reminders and badges you earn appear here/)
})
