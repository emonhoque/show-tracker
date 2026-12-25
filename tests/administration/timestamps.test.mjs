// Eastern administrative timestamps. Pure functions and source contracts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { formatAdminTimestamp } = await import('../../lib/admin-time.ts')
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

// --- Eastern administrative timestamps ------------------------------------------------------------

const eastern = (value, fallback) => formatAdminTimestamp(value, fallback).replace(/ /g, ' ')

test('administrative timestamps show America/New_York with EST in winter and EDT in summer', () => {
  assert.equal(eastern('2026-01-15T14:30:00Z'), 'Jan 15, 2026, 9:30 AM EST')
  assert.equal(eastern('2026-07-15T14:30:00Z'), 'Jul 15, 2026, 10:30 AM EDT')
  assert.equal(eastern(new Date('2026-07-15T14:30:00Z')), 'Jul 15, 2026, 10:30 AM EDT')
})

test('a UTC instant on the next UTC day shows its Eastern calendar date', () => {
  assert.equal(eastern('2026-07-04T01:15:00Z'), 'Jul 3, 2026, 9:15 PM EDT')
  assert.equal(eastern('2026-01-01T03:00:00Z'), 'Dec 31, 2025, 10:00 PM EST')
})

test('daylight-saving transitions switch the label at the right instant and repeat the fall-back hour', () => {
  assert.equal(eastern('2026-03-08T06:59:00Z'), 'Mar 8, 2026, 1:59 AM EST')
  assert.equal(eastern('2026-03-08T07:00:00Z'), 'Mar 8, 2026, 3:00 AM EDT')
  assert.equal(eastern('2026-11-01T05:30:00Z'), 'Nov 1, 2026, 1:30 AM EDT')
  assert.equal(eastern('2026-11-01T06:30:00Z'), 'Nov 1, 2026, 1:30 AM EST')
})

test('missing or invalid timestamps return the fallback instead of throwing', () => {
  for (const value of [null, undefined, '', 'not a date', new Date('x')]) assert.equal(formatAdminTimestamp(value), 'Unknown')
  assert.equal(formatAdminTimestamp(null, '—'), '—')
})

test('every administrative timestamp uses the shared helper; stored values and date-only conventions are untouched', () => {
  for (const file of ['../../app/profile/settings/registration/RegistrationForm.tsx', '../../app/profile/settings/registration/RegistrationMembers.tsx',
    '../../app/profile/invitations/admin/InvitationsAdmin.tsx']) {
    const source = read(file)
    assert.match(source, /formatAdminTimestamp/, file)
    assert.doesNotMatch(source, /timeZone: 'UTC'|Intl\.DateTimeFormat|toLocale(Date|Time)?String/, file)
    assert.match(source, /<time dateTime=\{/, `${file} keeps the machine-readable instant`)
  }
  assert.match(read('../../lib/admin-time.ts'), /timeZone: ADMIN_TIME_ZONE/, 'the helper converts for display only')
  assert.match(read('../../lib/time.ts'), /BOSTON_TZ = SHOW_TIME_ZONE/, 'event times stay in the show time zone')
})
