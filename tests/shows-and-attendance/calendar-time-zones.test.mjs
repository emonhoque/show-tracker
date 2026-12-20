// Calendar files in the venue's own time zone (FT-0321): TZID with a matching VTIMEZONE, the same instant, UTC when the zone is unknown.
// Pure serializer tests; the database column and the feed projection are covered in tests/db/features/venue-time-zones-database.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { serializeCalendar, showEventUid } = await import('../../lib/calendar.ts')
const { isCalendarTimeZone, localCalendarStamp, zoneOffsetMinutes, vtimezoneLines } = await import('../../lib/calendar-time-zone.ts')
const { suggestTimeZone, normalizeTimeZoneInput } = await import('../../lib/venue-time-zone.ts')

const NOW = new Date('2026-12-20T12:00:00Z')
const event = (overrides = {}) => ({
  uid: showEventUid('11111111-1111-4111-8111-111111111111'), title: 'Synthetic Show', location: 'Hall, Austin',
  start: new Date('2026-07-10T01:30:00Z'), end: new Date('2026-07-10T04:30:00Z'), ...overrides,
})
const unfold = (text) => text.replace(/\r\n /g, '')
const lines = (text) => unfold(text).split('\r\n')

test('an event with no zone, a null zone or an invalid zone is written exactly as before, in UTC, with no VTIMEZONE', () => {
  const before = serializeCalendar([event()], NOW)
  for (const timeZone of [undefined, null, '', 'EST', 'Mars/Olympus', 'America/Not_A_Place', '../etc/passwd']) {
    const text = serializeCalendar([event({ timeZone })], NOW)
    assert.equal(text, before, `zone ${JSON.stringify(timeZone)} must not change the file`)
  }
  assert.match(before, /DTSTART:20260710T013000Z/)
  assert.doesNotMatch(before, /VTIMEZONE|TZID/)
})

test('an event in a zone gets TZID local times, a VTIMEZONE, and keeps its UID and instant', () => {
  const text = lines(serializeCalendar([event({ timeZone: 'America/Chicago' })], NOW))
  assert.ok(text.includes('DTSTART;TZID=America/Chicago:20260709T203000'), 'July 9, 8:30 PM CDT is 01:30 UTC on July 10')
  assert.ok(text.includes('DTEND;TZID=America/Chicago:20260709T233000'))
  assert.ok(text.includes('UID:show-11111111-1111-4111-8111-111111111111'))
  assert.ok(text.includes('BEGIN:VTIMEZONE') && text.includes('TZID:America/Chicago'))
  assert.ok(text.indexOf('BEGIN:VTIMEZONE') < text.indexOf('BEGIN:VEVENT'), 'the zone is defined before it is used')
})

test('daylight saving follows the zone: the same wall time is a different instant offset in winter and in summer', () => {
  assert.equal(zoneOffsetMinutes('America/Chicago', Date.UTC(2026, 6, 10)), -300)
  assert.equal(zoneOffsetMinutes('America/Chicago', Date.UTC(2026, 0, 10)), -360)
  assert.equal(localCalendarStamp('America/Chicago', new Date('2027-01-10T02:00:00Z')), '20270109T200000')
  const zone = vtimezoneLines('America/Chicago', 2026, 2027).join('\n')
  assert.match(zone, /BEGIN:DAYLIGHT[\s\S]*?TZOFFSETFROM:-0600\nTZOFFSETTO:-0500/)
  assert.match(zone, /BEGIN:STANDARD[\s\S]*?TZOFFSETFROM:-0500\nTZOFFSETTO:-0600/)
  assert.match(zone, /DTSTART:20260308T020000/, 'spring forward 2026 happens at 2:00 local')
  assert.match(zone, /DTSTART:20261101T020000/, 'fall back 2026 happens at 2:00 local (daylight time)')
})

test('an overnight show ends on the next local day and the end instant is unchanged', () => {
  const overnight = event({ timeZone: 'America/Los_Angeles', start: new Date('2026-07-11T05:00:00Z'), end: new Date('2026-07-11T09:00:00Z') })
  const text = lines(serializeCalendar([overnight], NOW))
  assert.ok(text.includes('DTSTART;TZID=America/Los_Angeles:20260710T220000'))
  assert.ok(text.includes('DTEND;TZID=America/Los_Angeles:20260711T020000'))
})

test('half-hour, southern-hemisphere and no-daylight zones are written correctly', () => {
  assert.equal(zoneOffsetMinutes('Asia/Kolkata', Date.UTC(2026, 6, 1)), 330)
  assert.equal(localCalendarStamp('Asia/Kolkata', new Date('2026-07-01T00:00:00Z')), '20260701T053000')
  const sydney = vtimezoneLines('Australia/Sydney', 2026, 2026).join('\n')
  assert.match(sydney, /BEGIN:DAYLIGHT[\s\S]*?TZOFFSETTO:\+1100/, 'daylight is the summer offset in the south')
  assert.match(sydney, /BEGIN:STANDARD[\s\S]*?TZOFFSETTO:\+1000/)
  const phoenix = vtimezoneLines('America/Phoenix', 2026, 2026)
  assert.deepEqual(phoenix.filter((line) => /^(BEGIN|END):(DAYLIGHT)/.test(line)), [], 'a zone with no daylight saving has no daylight observance')
  assert.ok(phoenix.includes('TZOFFSETTO:-0700'))
})

test('several zones in one feed each get one VTIMEZONE, in a stable order', () => {
  const text = lines(serializeCalendar([
    event({ uid: 'show-a', timeZone: 'America/New_York' }), event({ uid: 'show-b', timeZone: 'America/Chicago' }),
    event({ uid: 'show-c', timeZone: 'America/New_York' }), event({ uid: 'show-d', timeZone: null }),
  ], NOW, { name: 'Test', refreshHours: 1 }))
  assert.deepEqual(text.filter((line) => line.startsWith('TZID:')), ['TZID:America/Chicago', 'TZID:America/New_York'])
  assert.equal(text.filter((line) => line.startsWith('DTSTART;TZID=')).length, 3)
  assert.equal(text.filter((line) => /^DTSTART:\d{8}T\d{6}Z$/.test(line)).length, 1, 'the unknown-zone show stays in UTC')
})

test('lines are folded at 75 bytes and the file keeps CRLF line endings', () => {
  const text = serializeCalendar([event({ timeZone: 'America/Chicago' })], NOW)
  assert.ok(text.split('\r\n').every((line) => new TextEncoder().encode(line).length <= 75))
  assert.ok(!/[^\r]\n/.test(text))
})

test('zone names are validated and a city suggestion is only a suggestion', () => {
  assert.equal(isCalendarTimeZone('America/Chicago'), true)
  assert.equal(isCalendarTimeZone('America/Argentina/Buenos_Aires'), true)
  for (const bad of ['EST', 'utc', 'Chicago', '', null, 5, 'America/Chicago;x', 'Etc/../x']) assert.equal(isCalendarTimeZone(bad), false, String(bad))
  assert.equal(suggestTimeZone('Austin, TX'), 'America/Chicago')
  assert.equal(suggestTimeZone('Boston'), 'America/New_York')
  assert.equal(suggestTimeZone('El Paso, TX'), null, 'a state that spans two zones is not guessed')
  assert.equal(suggestTimeZone('Nowheresville'), null)
  assert.equal(normalizeTimeZoneInput('  '), null)
  assert.equal(normalizeTimeZoneInput('America/Chicago'), 'America/Chicago')
  assert.equal(normalizeTimeZoneInput('Mars'), undefined)
})

// ---- Entering a show's time in the venue's zone -------------------------------------------------------------------------------------

const { showLocalToUTC, bostonToUTC, formatUserTime, formatShowClock, showZoneLabel } = await import('../../lib/time.ts')

test('a typed date and clock are read in the venue zone when it has one, and in the show zone when it has none', () => {
  assert.equal(showLocalToUTC('2026-07-10', '20:00', 'America/Chicago').toISOString(), '2026-07-11T01:00:00.000Z')
  assert.equal(showLocalToUTC('2026-07-10', '21:30', 'America/Los_Angeles').toISOString(), '2026-07-11T04:30:00.000Z')
  for (const zone of [null, undefined, '', 'EST', 'Mars/Olympus']) {
    assert.equal(showLocalToUTC('2026-07-10', '20:00', zone).toISOString(), bostonToUTC('2026-07-10', '20:00').toISOString(), String(zone))
  }
  assert.equal(showLocalToUTC('2026-07-10', '20:00', null).toISOString(), '2026-07-11T00:00:00.000Z', 'Eastern daylight time, as always')
})

test('a Pacific evening show shows its own day and clock with the zone named, never the next Eastern day', () => {
  const instant = showLocalToUTC('2026-07-10', '21:30', 'America/Los_Angeles').toISOString()
  assert.equal(formatUserTime(instant, '21:30', 'America/Los_Angeles'), 'Fri Jul 10, 2026, 9:30 PM'.replace(', 2026', new Date().getFullYear() === 2026 ? '' : ', 2026'))
  assert.equal(formatShowClock(instant, '21:30', 'America/Los_Angeles'), '9:30 PM PDT')
  assert.match(formatUserTime(instant, '', null), /Sat Jul 11/, 'without a zone the day stays the Eastern day, as before')
  assert.equal(formatShowClock(instant, '21:30', null), '9:30 PM')
  assert.equal(showZoneLabel(instant, 'America/New_York'), '')
})
