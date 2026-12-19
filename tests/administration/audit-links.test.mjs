// FT-0326: an audit entry opens the record it changed by its stable id, and says so plainly when the record is gone.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { auditEntityGone, auditEntityLink, auditLinkedIds, markPresent } = await import('../../lib/audit-links.ts')

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const change = (entity_type, n, operation = 'updated', extra = {}) => ({ entity_type, entity_id: ID(n), entity_label: `L${n}`, entity_detail: null, operation, changes: {}, replaced: null, ...extra })
const event = (...changes) => ({ id: 1, occurred_at: '2026-12-19T12:00:00Z', actor_kind: 'member', actor_id: null, actor_name: null, actor_username: null, actor_is_admin: true, summary: null, changes })

test('shows, groups, artists and venues link by id; a lineup or timetable change links its show', () => {
  assert.deepEqual(auditEntityLink(change('show', 1)), { href: `/shows/${ID(1)}`, label: 'Open show', noun: 'show' })
  assert.equal(auditEntityLink(change('lineup', 2)).href, `/shows/${ID(2)}`)
  assert.equal(auditEntityLink(change('timetable', 3)).href, `/shows/${ID(3)}`)
  assert.equal(auditEntityLink(change('group', 4)).href, `/series/${ID(4)}`)
  assert.equal(auditEntityLink(change('artist', 5)).href, `/artists/${ID(5)}`)
  assert.equal(auditEntityLink(change('venue', 6)).href, `/venues/${ID(6)}`)
})

test('records with no page of their own, a deleted record, a gone record and a malformed id are not linked', () => {
  for (const type of ['release', 'invitation', 'secret_badge', 'show_import', 'badge_backfill', 'member_history', 'discord_configuration']) {
    assert.equal(auditEntityLink(change(type, 1)), null, type)
    assert.equal(auditEntityGone(change(type, 1, 'deleted')), false, `${type} has no page, so nothing is "gone"`)
  }
  assert.equal(auditEntityLink(change('show', 1, 'deleted')), null)
  assert.equal(auditEntityLink(change('show', 1, 'updated', { entity_present: false })), null)
  assert.equal(auditEntityLink({ ...change('show', 1), entity_id: '../admin' }), null)
  assert.equal(auditEntityGone(change('show', 1, 'deleted')), true)
  assert.equal(auditEntityGone(change('venue', 1, 'updated', { entity_present: false })), true)
  assert.equal(auditEntityGone(change('venue', 1, 'updated', { entity_present: true })), false)
  assert.equal(auditEntityGone(change('venue', 1)), false, 'unchecked is not gone')
})

test('the read route checks each linked table once with the ids of the page, never a deleted one', () => {
  const events = [event(change('show', 1), change('lineup', 1), change('artist', 2)), event(change('show', 3, 'deleted'), change('venue', 4), change('release', 5))]
  const ids = auditLinkedIds(events)
  assert.deepEqual(Object.keys(ids).sort(), ['artists', 'shows', 'venues'])
  assert.deepEqual(ids.shows, [ID(1)])
  assert.deepEqual(ids.venues, [ID(4)])
})

test('presence is marked on every linkable change; an unchecked table and a deletion are left alone', () => {
  const events = [event(change('show', 1), change('show', 2), change('show', 3, 'deleted'), change('artist', 9), change('release', 7))]
  const marked = markPresent(events, { shows: new Set([ID(1)]) })[0].changes
  assert.deepEqual(marked.map((entry) => entry.entity_present), [true, false, undefined, undefined, undefined])
})

test('the route annotates with the administrator\'s own session and survives a failed check; the entry shows the link and the note', () => {
  const route = readFileSync(new URL('../../app/api/audit/admin/route.ts', import.meta.url), 'utf8')
  assert.match(route, /withPresence\(supabase, /)
  assert.match(route, /const \{ supabase \} = await getAuthenticatedUser\(\)/)
  assert.match(route, /catch \{\s*return events/)
  const entry = readFileSync(new URL('../../components/audit/AuditEntry.tsx', import.meta.url), 'utf8')
  assert.match(entry, /<Link href=\{link\.href\}>/)
  assert.match(entry, /is no longer available/)
})
