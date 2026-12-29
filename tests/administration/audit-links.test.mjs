// FT-0326: an audit entry opens the record it changed by its stable id, and says so plainly when the record is gone.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { auditEntityGone, auditEntityLink } = await import('../../lib/audit-links.ts')

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const change = (entity_type, n, operation = 'updated', extra = {}) => ({ entity_type, entity_id: ID(n), entity_label: `L${n}`, entity_detail: null, operation, changes: {}, replaced: null, ...extra })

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

test('the route reads on the administrator\'s own session, in one read however long the page is; the entry shows the link and the note', () => {
  const route = readFileSync(new URL('../../app/api/audit/admin/route.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(route, /\.from\(/, 'the database says which records still exist')
  assert.match(route, /const \{ supabase \} = await getAuthenticatedUser\(\)/)
  const entry = readFileSync(new URL('../../components/audit/AuditEntry.tsx', import.meta.url), 'utf8')
  assert.match(entry, /<Link href=\{link\.href\}>/)
  assert.match(entry, /is no longer available/)
})
