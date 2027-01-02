// Presales on a show (FT-0314): the pure helpers, the request schema and the two route files. Nothing here reaches Supabase or
// Discord: the session client is a stub that records the database function it is asked to call. The reminder rules themselves
// (one pending row, no duplicates, locks after the bot claims it) are in the canonical database suite
// (tests/db/features/show-presales-database.mjs).
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const SHOW = '3140c000-0000-4000-8000-0000000000a1'
const PRESALE = '3140c000-0000-4000-8000-0000000000b1'
const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')

globalThis.presaleRoutes = { user: { id: 'u1' }, rpc: null, calls: [], demo: false }
const stubs = {
  'server-only': '',
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.presaleRoutes
    return { user: t.user, supabase: { rpc(name, args) { t.calls.push([name, args]); return Promise.resolve(t.rpc ? t.rpc(name, args) : { data: null, error: null }) } } }
  }`,
  '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.presaleRoutes.demo',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const { presaleInstant, presaleLocalValue, formatPresaleStart } = await import('../../lib/presales.ts')
const { presaleSchema } = await import('../../lib/presale-schemas.ts')
const collection = await import('../../app/api/shows/[id]/presales/route.ts')
const single = await import('../../app/api/shows/[id]/presales/[presaleId]/route.ts')

const valid = { type: 'fan_club', startsLocal: '2027-02-12T10:00', timeZone: 'America/New_York', provider: 'Ticketmaster', link: 'https://example.test/sale', code: 'FAN2027', codeIsShareable: true }
const reset = (over = {}) => { globalThis.presaleRoutes = { user: { id: 'u1' }, rpc: null, calls: [], demo: false, ...over } }
const request = (method, body, path = `/api/shows/${SHOW}/presales`) => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
})
const collectionContext = { params: Promise.resolve({ id: SHOW }) }
const singleContext = { params: Promise.resolve({ id: SHOW, presaleId: PRESALE }) }
const singlePath = `/api/shows/${SHOW}/presales/${PRESALE}`

test('a start is a wall-clock time in an explicit zone, and a time that does not exist there is refused', () => {
  assert.equal(presaleInstant('2027-02-12T10:00', 'America/New_York')?.toISOString(), '2027-02-12T15:00:00.000Z')
  assert.equal(presaleInstant('2027-07-12T10:00', 'America/New_York')?.toISOString(), '2027-07-12T14:00:00.000Z')
  assert.equal(presaleInstant('2027-02-12T10:00', 'Europe/London')?.toISOString(), '2027-02-12T10:00:00.000Z')
  // Clocks go forward at 02:00 on 14 March 2027 in New York: 02:30 is skipped.
  assert.equal(presaleInstant('2027-03-14T02:30', 'America/New_York'), null)
  assert.equal(presaleInstant('2027-02-30T10:00', 'UTC'), null)
  assert.equal(presaleInstant('tomorrow', 'UTC'), null)
  assert.equal(presaleInstant('2027-02-12T10:00', 'Mars/Phobos'), null)
})

test('the stored instant reads back in the presale\'s own zone, with the zone named', () => {
  assert.equal(presaleLocalValue('2027-02-12T15:00:00.000Z', 'America/New_York'), '2027-02-12T10:00')
  assert.equal(presaleLocalValue('2027-02-12T15:00:00.000Z', 'Asia/Tokyo'), '2027-02-13T00:00')
  assert.equal(formatPresaleStart('2027-02-12T15:00:00.000Z', 'America/New_York'), 'Fri, Feb 12, 2027, 10:00 AM EST')
})

test('the request schema keeps to its shape: https links, shareable codes only with a confirmation, no extra fields', () => {
  assert.equal(presaleSchema.safeParse(valid).success, true)
  const parsed = presaleSchema.parse({ ...valid, link: '', code: '', codeIsShareable: undefined })
  assert.equal(parsed.link, null)
  assert.equal(parsed.code, null)
  for (const bad of [
    { link: 'http://example.test/sale' }, { link: 'https://user@example.test/' }, { link: 'javascript:alert(1)' }, { code: 'two words' }, { code: 'x' },
    { codeIsShareable: false }, { codeIsShareable: undefined }, { type: 'vip' }, { provider: '   ' }, { provider: 'x'.repeat(61) },
    { timeZone: 'Mars/Phobos' }, { startsLocal: '2027-02-12' }, { createdBy: 'someone' },
  ]) assert.equal(presaleSchema.safeParse({ ...valid, ...bad }).success, false, JSON.stringify(bad))
})

test('adding a presale sends the validated values to the database function and returns 201', async () => {
  reset()
  const response = await collection.POST(request('POST', valid), collectionContext)
  assert.equal(response.status, 201)
  assert.deepEqual(globalThis.presaleRoutes.calls, [['save_show_presale', {
    p_show_id: SHOW, p_presale_id: null, p_type: 'fan_club', p_starts_at: '2027-02-12T15:00:00.000Z', p_time_zone: 'America/New_York',
    p_provider: 'Ticketmaster', p_link: 'https://example.test/sale', p_code: 'FAN2027',
  }]])
})

test('correcting a presale names the presale and the show, and cancelling goes through the cancel function', async () => {
  reset()
  const put = await single.PUT(request('PUT', { ...valid, code: '', codeIsShareable: undefined }, singlePath), singleContext)
  assert.equal(put.status, 200)
  assert.equal(globalThis.presaleRoutes.calls[0][1].p_presale_id, PRESALE)
  assert.equal(globalThis.presaleRoutes.calls[0][1].p_show_id, SHOW)
  assert.equal(globalThis.presaleRoutes.calls[0][1].p_code, null)
  const del = await single.DELETE(request('DELETE', undefined, singlePath), singleContext)
  assert.equal(del.status, 200)
  assert.deepEqual(globalThis.presaleRoutes.calls[1], ['cancel_show_presale', { p_presale_id: PRESALE }])
})

test('a correction keeps what somebody else changed while the form was open; the same detail changed twice keeps the last save', async () => {
  const opened = { type: 'fan_club', startsLocal: '2027-02-12T10:00', timeZone: 'America/New_York', provider: 'Ticketmaster', link: 'https://example.test/sale', code: 'FAN2027' }
  // Meanwhile the presale was moved by an hour and a half (with its time zone), got another provider and lost its code.
  const now = { id: PRESALE, presale_type: 'fan_club', starts_at: '2027-02-12T17:30:00+00:00', time_zone: 'America/Chicago', provider: 'AXS', link: 'https://example.test/sale', shareable_code: null }
  const save = async (over, stored = [{ ...now, id: SHOW, provider: 'Another presale' }, now]) => {
    reset({ rpc: (name) => ({ data: name === 'list_show_presales' ? stored : PRESALE, error: null }) })
    const response = await single.PUT(request('PUT', { ...valid, opened, ...over }, singlePath), singleContext)
    const written = globalThis.presaleRoutes.calls.find(([name]) => name === 'save_show_presale')?.[1]
    return [response.status, written && [written.p_type, written.p_starts_at, written.p_time_zone, written.p_provider, written.p_link, written.p_code]]
  }
  assert.deepEqual(await save({ link: 'https://example.test/new' }), [200, ['fan_club', now.starts_at, 'America/Chicago', 'AXS', 'https://example.test/new', null]])
  assert.deepEqual(await save({ type: 'venue', link: '' }), [200, ['venue', now.starts_at, 'America/Chicago', 'AXS', null, null]])
  assert.deepEqual(await save({ startsLocal: '2027-02-12T11:00' }), [200, ['fan_club', '2027-02-12T16:00:00.000Z', 'America/New_York', 'AXS', 'https://example.test/sale', null]])
  assert.deepEqual(await save({ provider: 'Venue box office', code: 'NEW2027' }), [200, ['fan_club', now.starts_at, 'America/Chicago', 'Venue box office', 'https://example.test/sale', 'NEW2027']])
  assert.deepEqual(await save({}, []), [404, undefined], 'a presale that is gone is not written')
  assert.deepEqual((await save({ opened: { ...opened, created_by: 'x' } }))[0], 400)
  reset({ rpc: () => ({ data: null, error: { code: 'XX000', message: 'boom' } }) })
  assert.equal((await single.PUT(request('PUT', { ...valid, opened }, singlePath), singleContext)).status, 500)
  assert.deepEqual(globalThis.presaleRoutes.calls.map(([name]) => name), ['list_show_presales'], 'nothing is saved over what could not be read')
})

test('every route refuses a signed-out caller before doing anything', async () => {
  reset({ user: null })
  for (const response of [
    await collection.GET(request('GET'), collectionContext), await collection.POST(request('POST', valid), collectionContext),
    await single.PUT(request('PUT', valid, singlePath), singleContext), await single.DELETE(request('DELETE', undefined, singlePath), singleContext),
  ]) assert.equal(response.status, 401)
  assert.deepEqual(globalThis.presaleRoutes.calls, [])
})

test('bad input is refused before the database is asked', async () => {
  reset()
  assert.equal((await collection.POST(request('POST', '{nope'), collectionContext)).status, 400)
  assert.equal((await collection.POST(request('POST', { ...valid, link: 'http://example.test' }), collectionContext)).status, 400)
  assert.equal((await collection.POST(request('POST', { ...valid, codeIsShareable: false }), collectionContext)).status, 400)
  assert.equal((await collection.POST(request('POST', { ...valid, startsLocal: '2027-03-14T02:30' }), collectionContext)).status, 400)
  assert.equal((await collection.POST(request('POST', valid), { params: Promise.resolve({ id: 'not-a-uuid' }) })).status, 400)
  assert.equal((await single.PUT(request('PUT', valid, singlePath), { params: Promise.resolve({ id: SHOW, presaleId: 'nope' }) })).status, 400)
  assert.equal((await single.DELETE(request('DELETE', undefined, singlePath), { params: Promise.resolve({ id: 'nope', presaleId: PRESALE }) })).status, 400)
  assert.deepEqual(globalThis.presaleRoutes.calls, [])
})

test('the database\'s refusals become the right status without echoing any presale detail', async () => {
  const cases = [
    [{ message: 'presale_too_soon', code: '22023' }, 422], [{ message: 'presale_locked', code: '55000' }, 409], [{ message: 'presale_show_cancelled', code: '55000' }, 409],
    [{ message: 'duplicate key value violates unique constraint', code: '23505' }, 409],
    [{ message: 'Forbidden', code: '42501' }, 403], [{ message: 'Presale not found', code: 'P0002' }, 404], [{ message: 'check', code: '23514' }, 400], [{ message: 'boom', code: 'XX000' }, 500],
  ]
  for (const [error, status] of cases) {
    reset({ rpc: () => ({ data: null, error }) })
    const response = await single.PUT(request('PUT', valid, singlePath), singleContext)
    assert.equal(response.status, status, error.message)
    const body = JSON.stringify(await response.json())
    assert.ok(!body.includes('Ticketmaster') && !body.includes('FAN2027'), 'no presale detail in an error')
  }
})

test('the list is read with the member\'s own session and is never cached', async () => {
  reset({ rpc: () => ({ data: [{ id: PRESALE, can_manage: true }], error: null }) })
  const response = await collection.GET(request('GET'), collectionContext)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await response.json(), { presales: [{ id: PRESALE, can_manage: true }] })
  assert.deepEqual(globalThis.presaleRoutes.calls, [['list_show_presales', { p_show_id: SHOW }]])
})

test('in Demo Mode no presale is added, corrected or cancelled, and reading still works', async () => {
  reset({ demo: true, rpc: () => ({ data: [], error: null }) })
  for (const response of [
    await collection.POST(request('POST', valid), collectionContext), await single.PUT(request('PUT', valid, singlePath), singleContext),
    await single.DELETE(request('DELETE', undefined, singlePath), singleContext),
  ]) {
    assert.equal(response.status, 403)
    assert.equal((await response.json()).demo, true)
  }
  assert.deepEqual(globalThis.presaleRoutes.calls, [])
  assert.equal((await collection.GET(request('GET'), collectionContext)).status, 200)
})

test('the application side of presales never reaches Discord or uses the service-role client', () => {
  for (const file of ['app/api/shows/[id]/presales/route.ts', 'app/api/shows/[id]/presales/[presaleId]/route.ts', 'lib/presale-api.ts', 'lib/presales.ts', 'components/ShowPresales.tsx', 'components/PresaleDialog.tsx']) {
    assert.doesNotMatch(read(file), /supabase\/admin|createSupabaseAdminClient|lib\/discord|discord\.com|DISCORD_/i, file)
  }
})
