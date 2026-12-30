// Corrections (V2.3.6, FT-0408): the links a member may paste, how values read, what an administrator can do with a request, and the routes: what they
// refuse before the database is asked, and what its answers become. The rules in the database are tested in tests/db/features/corrections-database.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { t } from '../helpers/app/administration-stubs.mjs'

const lib = await import('../../lib/corrections.ts')
const own = await import('../../app/api/corrections/route.ts')
const one = await import('../../app/api/corrections/[id]/route.ts')
const admin = await import('../../app/api/admin/corrections/route.ts')
const { NextRequest } = await import('next/server.js')
const { PERMISSIONS } = await import('../../lib/permissions.ts')

const ID = '0d220000-0000-4000-8000-00000000c001'
const request = (path, method = 'GET', body) => new NextRequest(`https://show-tracker.test${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) })
const fixture = (over) => Object.assign(t(), { who: 'member', permissions: [], rpcCalls: [], rpc: null }, over)
const answer = async (response) => ({ status: response.status, cache: response.headers.get('Cache-Control'), body: await response.json() })

test('a pasted link becomes one form, so that two members mean the same; a link of another kind is refused with its reason', () => {
  const read = lib.readCorrectionLink
  assert.deepEqual(read('artist', 'apple_music', 'https://music.apple.com/us/artist/some-name/123456'), { value: 'https://music.apple.com/us/artist/123456' })
  assert.deepEqual(read('artist', 'soundcloud', 'https://soundcloud.com/someone'), { value: 'https://soundcloud.com/someone' })
  assert.deepEqual(read('artist', 'spotify', 'spotify:artist:4gzpq5DPGxSnKTe4SA8HAU'), { value: 'https://open.spotify.com/artist/4gzpq5DPGxSnKTe4SA8HAU' })
  assert.match(read('release', 'apple_music', 'https://music.apple.com/us/album/a-record/987654').value, /^https:\/\/music\.apple\.com\/us\/album\/987654$/)
  for (const [kind, topic, link] of [['artist', 'apple_music', 'https://evil.test/us/artist/1'], ['artist', 'soundcloud', 'javascript:alert(1)'], ['artist', 'spotify', 'https://open.spotify.com/album/4gzpq5DPGxSnKTe4SA8HAU'], ['release', 'apple_music', 'x'], ['venue', 'region', 'https://a.test']]) {
    assert.ok(read(kind, topic, link).error, `${kind} ${topic} ${link}`)
  }
})

test('every topic has words, every kind a permission, and an editor opens where the change is made', () => {
  for (const kind of lib.CORRECTION_KINDS) {
    assert.ok(PERMISSIONS.includes(lib.KIND_PERMISSIONS[kind]), kind)
    for (const topic of Object.keys(lib.TOPICS[kind])) {
      const { label, ask } = lib.topicOf(kind, topic)
      assert.ok(label && ask, `${kind}.${topic}`)
      const href = lib.editorHref({ id: ID, kind, topic, record: { slug: 'a-slug', label: 'A name' } })
      assert.match(href, new RegExp(`[?&]correction=${ID}$`), `${kind}.${topic}`)
    }
  }
  assert.match(lib.editorHref({ id: ID, kind: 'release', topic: 'apple_music', record: null }), /\/admin\/releases\?tab=apple-music&/)
  assert.equal(lib.editorHref({ id: ID, kind: 'show', topic: 'details', record: null }), null)
  assert.equal(lib.topicLabel('show', 'nonsense'), 'Other')
})

test('values read in words, a value that changed since is noticed, and a record that is gone can only be closed', () => {
  assert.equal(lib.valueText({ country: 'US', region: 'MA' }), 'MA, United States')
  assert.equal(lib.valueText({ country: null, region: null }), null)
  assert.equal(lib.valueText({ values: ['The Room', 'Old Hall'] }), 'The Room, Old Hall')
  assert.equal(lib.valueText({ value: null }), null)
  assert.equal(lib.changedSince({ seen: { value: 'a' }, current: { value: 'b' } }), true)
  assert.equal(lib.changedSince({ seen: { value: 'a' }, current: { value: 'a' } }), false)
  assert.equal(lib.changedSince({ seen: null, current: { value: 'a' } }), false)
  assert.deepEqual(lib.answersFor({ gone: true, recycled: false, met: false, topic: 'region' }), { edit: false, right: false, decline: true })
  assert.deepEqual(lib.answersFor({ gone: false, recycled: false, met: true, topic: 'region' }), { edit: false, right: true, decline: true })
  assert.deepEqual(lib.answersFor({ gone: false, recycled: false, met: false, topic: 'region' }), { edit: true, right: false, decline: true })
})

test('sending: a signed-in member, a known kind, and the answer of the database in words', async () => {
  const body = { kind: 'venue', id: ID, topic: 'region', proposed: { country: 'US', region: 'MA' }, note: null, source_url: null }
  fixture({ who: 'anonymous' })
  assert.equal((await answer(await own.POST(request('/api/corrections', 'POST', body)))).status, 401)
  assert.deepEqual(t().rpcCalls, [])
  fixture()
  for (const wrong of [null, {}, { ...body, kind: 'member' }, { ...body, id: 'x' }, { ...body, state: 'done' }, { ...body, note: 'x'.repeat(2400) }]) {
    assert.equal((await answer(await own.POST(request('/api/corrections', 'POST', wrong)))).status, 400, JSON.stringify(wrong)?.slice(0, 80))
  }
  assert.deepEqual(t().rpcCalls, [], 'nothing of that reached the database')
  const expected = [['sent', 201], ['not_found', 404], ['same', 409], ['already_yours', 409], ['too_many_open', 409], ['too_many_today', 409]]
  for (const [status, http] of expected) {
    fixture({ rpc: () => ({ data: { status, already_reported: false }, error: null }) })
    const said = await answer(await own.POST(request('/api/corrections', 'POST', body)))
    assert.equal(said.status, http, status)
    if (status !== 'sent') assert.match(said.body.error, /\.$/, status)
    assert.match(said.cache, /no-store/)
  }
  fixture({ rpc: () => ({ data: { status: 'sent', id: ID, already_reported: true }, error: null }) })
  assert.deepEqual((await answer(await own.POST(request('/api/corrections', 'POST', body)))).body, { id: ID, already_reported: true }, 'its id lets the member withdraw it at once')
  fixture({ rpc: () => ({ data: null, error: { code: '22023', message: 'Choose a country from the list.' } }) })
  const refused = await answer(await own.POST(request('/api/corrections', 'POST', body)))
  assert.deepEqual([refused.status, refused.body.error], [400, 'Choose a country from the list.'])
  fixture({ rpc: () => ({ data: null, error: { code: 'XX000', message: 'relation private.correction_requests' } }) })
  const broken = await answer(await own.POST(request('/api/corrections', 'POST', body)))
  assert.equal(broken.status >= 500, true)
  assert.doesNotMatch(JSON.stringify(broken.body), /private\./, 'no word of the database')
})

test('taking one back asks with its id alone', async () => {
  fixture({ rpc: () => ({ data: { status: 'withdrawn' }, error: null }) })
  const done = await one.DELETE(request(`/api/corrections/${ID}`, 'DELETE'), { params: Promise.resolve({ id: ID }) })
  assert.equal(done.status, 200)
  assert.deepEqual(t().rpcCalls.map(([name, args]) => [name, args]), [['withdraw_correction', { p_id: ID }]])
  fixture()
  assert.equal((await one.DELETE(request('/api/corrections/x', 'DELETE'), { params: Promise.resolve({ id: 'x' }) })).status >= 400, true)
  assert.deepEqual(t().rpcCalls, [])
})

test('the queue: only who manages a kind of record; the browser cannot say who answered or what the record is', async () => {
  for (const who of ['anonymous', 'member']) {
    fixture({ who })
    const read = await answer(await admin.GET(request('/api/admin/corrections')))
    const wrote = await answer(await admin.PATCH(request('/api/admin/corrections', 'PATCH', { id: ID, state: 'done', reason: null })))
    assert.deepEqual([read.status, wrote.status], who === 'anonymous' ? [401, 401] : [403, 403])
    assert.deepEqual(t().rpcCalls, [])
  }
  // A permission that manages no kind of record is not enough; any that does is.
  fixture({ permissions: ['badges.manage'] })
  assert.equal((await admin.GET(request('/api/admin/corrections'))).status, 403)
  fixture({ permissions: ['venues.manage'], rpc: () => ({ data: { status: 'done', answered: 2, notified: 1 }, error: null }) })
  assert.deepEqual((await answer(await admin.PATCH(request('/api/admin/corrections', 'PATCH', { id: ID, state: 'done', reason: null })))).body, { status: 'done', answered: 2, notified: 1 })
  assert.deepEqual(t().rpcCalls[0], ['answer_correction', { p_id: ID, p_state: 'done', p_reason: null }])
  t().rpcCalls.length = 0
  for (const wrong of [{ id: ID, state: 'open' }, { id: 'x', state: 'done' }, { id: ID, state: 'done', kind: 'show' }, { id: ID, state: 'declined', reason: 'x'.repeat(1400) }]) {
    assert.equal((await admin.PATCH(request('/api/admin/corrections', 'PATCH', wrong))).status, 400, JSON.stringify(wrong).slice(0, 80))
  }
  assert.deepEqual(t().rpcCalls, [])
  fixture({ who: 'admin', rpc: () => ({ data: { status: 'answered', state: 'done' }, error: null }) })
  assert.equal((await admin.PATCH(request('/api/admin/corrections', 'PATCH', { id: ID, state: 'done', reason: null }))).status, 409)
})
