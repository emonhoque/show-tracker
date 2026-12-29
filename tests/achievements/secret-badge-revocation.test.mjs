// Secret badge revocation and reactivation: the routes, counts, catalog and audit wording. Nothing here reaches Supabase: the
// clients are stubbed. The rules of MIG-048 and MIG-049 are in the canonical database suite
// (tests/db/features/secret-badge-revocation-database.mjs).
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const ADMIN = '0c000000-0000-4000-8000-000000000001'
const BADGE = '0c000000-0000-4000-8000-0000000000b1'
const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
// The gate itself is the real one (lib/admin.ts): the session answers what the person may do, as public.my_admin_access does. The secret-key client may not
// even be created (DR-475).
const ACCESS = { admin: { administrator: true, permissions: [] }, member: { administrator: false, permissions: [] }, manager: { administrator: false, permissions: ['badges.manage'] },
  revoker: { administrator: false, permissions: ['badges.manage', 'badges.revoke'] }, other: { administrator: false, permissions: ['artists.manage', 'venues.manage'] } }
globalThis.m19 = { who: 'admin', rpc: null, rpcCalls: [], definition: null, readError: null }
const stubs = {
  'server-only': '',
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': `export const getActiveMember = async () => ({ user: globalThis.m19.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m19Client() })`,
  '@/lib/supabase/admin': "export function createSupabaseAdminClient() { throw new Error('the secret-key client is not used here') }",
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
globalThis.m19Client = () => ({
  async rpc(name, args) {
    const t = globalThis.m19
    if (name === 'my_admin_access') return t.who === 'unknown' ? { data: null, error: { message: 'down' } } : { data: ACCESS[t.who], error: null }
    if (name === 'admin_secret_badges') return t.readError ? { data: null, error: t.readError } : { data: t.definition ? [t.definition] : [], error: null }
    t.rpcCalls.push([name, args])
    return t.rpc ? t.rpc(name, args) : { data: null, error: null }
  },
})

function reset(overrides = {}) {
  Object.assign(globalThis.m19, { who: 'admin', rpc: null, rpcCalls: [], definition: null, readError: null }, overrides)
}
const audit = await import('../../lib/audit.ts')
const revocation = await import('../../app/api/badges/admin/revocation/route.ts')
const reactivation = await import('../../app/api/badges/admin/reactivation/route.ts')
const catalog = await import('../../app/api/badges/admin/route.ts')

// ---- Revocation -----------------------------------------------------------------------------------------------------
const definition = { id: BADGE, key: 'secret_halcyon', name: 'Halcyon Nights', revoked_at: null, awards: 2, members: 2 }
const revoke = (body) => revocation.POST(new NextRequest('http://localhost/api/badges/admin/revocation',
  { method: 'POST', body: JSON.stringify(body) }))
const confirmBody = { id: BADGE, reason: 'Awarded by mistake', confirmation: '  halcyon nights ', expected_awards: 2, expected_members: 2 }

test('route: only full administrators and whoever may revoke badges read counts or revoke', async () => {
  for (const who of ['anonymous', 'member', 'manager', 'other']) {
    reset({ who, definition })
    const get = await revocation.GET(new NextRequest(`http://localhost/api/badges/admin/revocation?id=${BADGE}`))
    assert.equal(get.status, who === 'anonymous' ? 401 : 403)
    assert.equal((await revoke(confirmBody)).status, who === 'anonymous' ? 401 : 403)
    assert.deepEqual(globalThis.m19.rpcCalls, [])
  }
  reset({ who: 'unknown', definition })
  assert.equal((await revoke(confirmBody)).status, 503, 'a check that could not be made is no refusal and no permission')
  assert.deepEqual(globalThis.m19.rpcCalls, [])
  reset({ who: 'revoker', definition, rpc: () => ({ data: { awards: 2, members: 2 }, error: null }) })
  assert.equal((await revoke(confirmBody)).status, 200)
})

test('route: the confirmation reads current counts', async () => {
  reset({ definition })
  const response = await revocation.GET(new NextRequest(`http://localhost/api/badges/admin/revocation?id=${BADGE}`))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { id: BADGE, name: 'Halcyon Nights', revoked: false, awards: 2, members: 2 })
  assert.equal((await revocation.GET(new NextRequest('http://localhost/api/badges/admin/revocation?id=x'))).status, 400)
  reset()
  assert.equal((await revocation.GET(new NextRequest(`http://localhost/api/badges/admin/revocation?id=${BADGE}`))).status, 404)
})

test('route: a missing reason or a name that does not match revokes nothing', async () => {
  reset({ definition })
  for (const body of [{ ...confirmBody, reason: ' x ' }, { ...confirmBody, confirmation: '' }, { ...confirmBody, expected_awards: -1 }]) {
    assert.equal((await revoke(body)).status, 400)
  }
  const mismatch = await revoke({ ...confirmBody, confirmation: 'Halcyon' })
  assert.equal(mismatch.status, 400)
  assert.match((await mismatch.json()).error, /does not match/)
  assert.deepEqual(globalThis.m19.rpcCalls, [])
})

test('route: the database function receives the counts the administrator saw, on their own session', async () => {
  reset({ definition, rpc: () => ({ data: { already_revoked: false, awards: 2, members: 2, revoked_at: '2026-12-09T12:00:00Z' }, error: null }) })
  const response = await revoke(confirmBody)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { already_revoked: false, awards: 2, members: 2, revoked_at: '2026-12-09T12:00:00Z' })
  assert.deepEqual(globalThis.m19.rpcCalls, [['revoke_secret_badge', { p_id: BADGE, p_reason: 'Awarded by mistake', p_expected_awards: 2, p_expected_members: 2 }]])
})

test('route: changed counts return a 409 with the current figures so the confirmation can be shown again', async () => {
  reset({ definition: { ...definition, awards: 3, members: 3 }, rpc: () => ({ data: null, error: { code: 'PT409', message: 'revocation_changed' } }) })
  const response = await revoke(confirmBody)
  assert.equal(response.status, 409)
  const body = await response.json()
  assert.equal(body.stale, true)
  assert.equal(body.awards, 3)
  assert.equal(body.members, 3)
  for (const [code, status] of [['42501', 403], ['P0002', 404], ['22023', 400]]) {
    reset({ definition, rpc: () => ({ data: null, error: { code, message: 'refused' } }) })
    assert.equal((await revoke(confirmBody)).status, status, code)
  }
})

test('audit: a revocation reads as one sentence with its counts, and its fields have labels', () => {
  const change = {
    entity_type: 'secret_badge', entity_id: BADGE, entity_label: 'Halcyon Nights', entity_detail: null, operation: 'updated', replaced: null,
    changes: { archived_at: { to: '2026-12-09T12:00:00Z' }, revoked_at: { to: '2026-12-09T12:00:00Z' }, revoked_reason: { to: 'Awarded by mistake' },
      revoked_awards: { to: 5 }, revoked_members: { to: 1 } },
  }
  const event = { id: 1, occurred_at: '2026-12-09T12:00:00Z', actor_kind: 'member', actor_id: ADMIN, actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes: [change] }
  assert.deepEqual(audit.auditHeadline(event), { title: 'Revoked secret badge “Halcyon Nights”', detail: '5 awards removed from 1 member', kind: 'deleted' })
  const labels = audit.auditFieldRows(change).map((row) => row.label)
  for (const label of ['Revoked', 'Reason', 'Awards removed', 'Members affected']) assert.ok(labels.includes(label), label)
})

test('a revoked badge cannot be restored through the catalog route, and the catalog reports revocation', () => {
  const route = read('app/api/badges/admin/route.ts')
  assert.match(route, /secret_badge_revoked/)
  assert.match(route, /cannot be restored/)
  const ui = read('app/profile/badges/admin/BadgesAdmin.tsx')
  assert.match(ui, /Revoke from all members…/)
  assert.match(ui, /Reactivate badge…/, 'a revoked badge offers Reactivate, not Restore')
  assert.match(read('app/profile/badges/admin/BadgeDialogs.tsx'), /\/api\/badges\/admin\/revocation/)
})

// ---- MIG-049: reactivation of a revoked badge (acceptance correction) -----------------------------------------------------
const reactivate = (body) => reactivation.POST(new NextRequest('http://localhost/api/badges/admin/reactivation',
  { method: 'POST', body: JSON.stringify(body) }))
const reactivateBody = { id: BADGE, reason: ' Revoked by mistake ' }

test('reactivation route: only full administrators and whoever may revoke badges can reactivate, and nothing reaches the database for anyone else', async () => {
  for (const who of ['anonymous', 'member', 'manager', 'other']) {
    reset({ who })
    assert.equal((await reactivate(reactivateBody)).status, who === 'anonymous' ? 401 : 403)
    assert.deepEqual(globalThis.m19.rpcCalls, [])
  }
})

test('reactivation route: a missing reason or an invalid id reactivates nothing', async () => {
  reset()
  for (const body of [{ id: BADGE, reason: ' x ' }, { id: BADGE }, { id: 'not-a-uuid', reason: 'Revoked by mistake' }, { id: BADGE, reason: 'x'.repeat(301) }]) {
    assert.equal((await reactivate(body)).status, 400, JSON.stringify(body).slice(0, 40))
  }
  assert.equal((await reactivation.POST(new NextRequest('http://localhost/api/badges/admin/reactivation', { method: 'POST', body: 'nope' }))).status, 400)
  assert.deepEqual(globalThis.m19.rpcCalls, [])
})

test('reactivation route: the database function receives the trimmed reason, as the signed-in administrator, and a repeat is harmless', async () => {
  reset({ rpc: () => ({ data: { reactivated: true, revoked_at: '2026-12-09T12:00:00Z' }, error: null }) })
  const response = await reactivate(reactivateBody)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { reactivated: true }, 'the revoked timestamp and reason are not echoed')
  assert.deepEqual(globalThis.m19.rpcCalls, [['reactivate_secret_badge', { p_id: BADGE, p_reason: 'Revoked by mistake' }]])
  reset({ rpc: () => ({ data: { reactivated: false }, error: null }) })
  const repeat = await reactivate(reactivateBody)
  assert.equal(repeat.status, 200)
  assert.deepEqual(await repeat.json(), { reactivated: false })
})

test('reactivation route: database refusals keep their meaning and details stay out of the response', async () => {
  for (const [code, status] of [['42501', 403], ['P0002', 404], ['22023', 400], ['XX000', 500]]) {
    reset({ rpc: () => ({ data: null, error: { code, message: 'internal detail Halcyon' } }) })
    const response = await reactivate(reactivateBody)
    assert.equal(response.status, status, code)
    assert.doesNotMatch(JSON.stringify(await response.json()), /internal detail|Halcyon/)
  }
})

test('reactivation audit: it reads as its own event, apart from the revocation, with a labelled reason', () => {
  const change = {
    entity_type: 'secret_badge', entity_id: BADGE, entity_label: 'Halcyon Nights', entity_detail: null, operation: 'updated', replaced: null,
    changes: { archived_at: { from: '2026-12-09T12:00:00Z' }, revoked_at: { from: '2026-12-09T12:00:00Z' }, revoked_reason: { from: 'Awarded by mistake' },
      reactivation_reason: { to: 'Revoked in error' } },
  }
  const event = { id: 2, occurred_at: '2026-12-09T13:00:00Z', actor_kind: 'member', actor_id: ADMIN, actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes: [change] }
  const headline = audit.auditHeadline(event)
  assert.equal(headline.title, 'Reactivated secret badge “Halcyon Nights”')
  assert.equal(headline.kind, 'updated')
  assert.ok(audit.auditFieldRows(change).map((row) => row.label).includes('Reactivation reason'))
})

test('catalog route: only full administrators and whoever may manage secret badges list, create, edit, archive or delete, and nothing reaches the database for anyone else', async () => {
  const call = (method, body) => catalog[method](new NextRequest('http://localhost/api/badges/admin', { method, ...(body ? { body: JSON.stringify(body) } : {}) }))
  for (const who of ['anonymous', 'member', 'other']) {
    reset({ who })
    for (const [method, body] of [['GET'], ['POST', { spotify_id: '0123456789ABCDEFGHIJKL', name: 'Probe', description: 'Synthetic' }], ['PATCH', { id: BADGE, name: 'Changed' }],
      ['PATCH', { id: BADGE, archived: true }], ['DELETE', { id: BADGE }]]) {
      assert.equal((await call(method, body)).status, who === 'anonymous' ? 401 : 403, `${who} ${method}`)
    }
    assert.deepEqual(globalThis.m19.rpcCalls, [])
  }
})

test('catalog route: creating a badge for an artist whose badge was revoked names that badge so it is reactivated, not duplicated', async () => {
  const create = () => catalog.POST(new NextRequest('http://localhost/api/badges/admin', { method: 'POST',
    body: JSON.stringify({ spotify_id: '4Z8W4fKeB5YxbusRsdQVPb', name: 'Halcyon Nights', description: 'Saw them live' }) }))
  const exists = (revoked) => ({ who: 'manager', rpc: () => ({ data: { status: 'exists', existing: { id: BADGE, name: 'Halcyon Nights', revoked } }, error: null }) })
  reset(exists(true))
  const revoked = await create()
  assert.equal(revoked.status, 409)
  const body = await revoked.json()
  assert.deepEqual(body.existing, { id: BADGE, name: 'Halcyon Nights', revoked: true })
  assert.match(body.error, /Reactivate it/)
  reset(exists(false))
  const active = await (await create()).json()
  assert.equal(active.existing.revoked, false)
  assert.doesNotMatch(active.error, /Reactivate/)
})

test('catalog route: a delegate changes what is sent and nothing else, and each refusal of the database keeps its meaning', async () => {
  const patch = (body) => catalog.PATCH(new NextRequest('http://localhost/api/badges/admin', { method: 'PATCH', body: JSON.stringify(body) }))
  reset({ who: 'manager', rpc: () => ({ data: { ...definition, name: 'New' }, error: null }) })
  assert.deepEqual(await (await patch({ id: BADGE, name: ' New ' })).json(), { definition: { ...definition, name: 'New' } })
  assert.deepEqual(globalThis.m19.rpcCalls, [['change_secret_badge', { p_id: BADGE, p_name: 'New', p_description: null, p_scope: null, p_archived: null }]])
  assert.equal((await patch({ id: BADGE })).status, 400)
  for (const [error, status, words] of [[{ code: '23514', message: 'secret_badge_locked' }, 409, /locked/], [{ code: '23514', message: 'secret_badge_revoked' }, 409, /Reactivate badge/], [{ code: 'P0002', message: 'x' }, 404, /not found/],
    [{ code: '42501', message: 'x' }, 403, /no longer have the permission/], [{ code: '22023', message: 'x', hint: 'picture' }, 400, /from Spotify/], [{ code: 'XX000', message: 'internal detail' }, 500, /Could not update/]]) {
    reset({ who: 'manager', rpc: () => ({ data: null, error }) })
    const response = await patch({ id: BADGE, archived: true }), body = await response.json()
    assert.equal(response.status, status, error.message)
    assert.match(body.error, words)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  }
})

test('reactivation UI: a distinct Reactivate badge action with confirmation and reason, offered when creating for a revoked artist', () => {
  const ui = read('app/profile/badges/admin/BadgeDialogs.tsx')
  assert.match(ui, /function ReactivateBadgeDialog/)
  assert.match(ui, /\/api\/badges\/admin\/reactivation/)
  assert.match(ui, /This is not Restore/)
  assert.match(ui, /not restored/, 'the dialog says awards are not restored')
  assert.match(ui, /including members whose awards were revoked/)
  assert.match(ui, /Reason \(kept in the audit log\)/)
  assert.match(ui, /was revoked\. \{mayRevoke \? 'Reactivate it/, 'the Create dialog points a revoked artist to Reactivate')
  const catalog = read('app/profile/badges/admin/BadgesAdmin.tsx')
  assert.match(catalog, /Reactivate badge…/, 'a revoked row offers it in the overflow menu')
  assert.match(catalog, /status === 'revoked' && mayRevoke && <DropdownMenuItem onSelect=\{onReactivate\}/)
  assert.doesNotMatch(ui, /cannot be undone here|Restore is not available\.<\/li>/, 'the Revoke dialog no longer claims it is final')
})
