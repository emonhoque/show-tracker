// Readable entity addresses and detail-page resolution. Synthetic fixtures only; no network and no Supabase. The database
// side (slugs, MIG-041) is in tests/db/features/entity-slugs-database.mjs, run by tests/db/baseline.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import '../helpers/app/entity-page-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const entities = await import('../../lib/entities.ts')
const share = await import('../../lib/show-share.ts')
const { searchGroups } = await import('../../lib/global-search.ts')
const { resolveEntityPage } = await import('../../lib/entity-route.ts')

const ID = '30000000-0000-4000-8000-000000000003'
const OTHER = '30000000-0000-4000-8000-000000000004'

// ---- Links ----------------------------------------------------------------------------------------------
test('links use the readable slug when the data carries a well-formed one, and the UUID otherwise', () => {
  assert.equal(entities.artistPath(ID), `/artists/${ID}`)
  assert.equal(entities.artistPath({ id: ID, slug: 'the-sample-act' }), '/artists/the-sample-act')
  assert.equal(entities.venuePath({ id: ID, slug: 'sample-hall-boston' }), '/venues/sample-hall-boston')
  assert.equal(share.showPath({ id: ID, slug: 'sample-night-2026-11-14' }), '/shows/sample-night-2026-11-14')
  assert.equal(share.seriesPath({ id: ID, slug: 'sample-tour' }), '/series/sample-tour')
  assert.equal(share.showUrl('https://example.test', { id: ID, slug: 'sample-night-2026-11-14' }), 'https://example.test/shows/sample-night-2026-11-14')
  // Missing, empty or malformed slugs never reach a link: the UUID is always a working address.
  for (const slug of [null, undefined, '', 'Upper-Case', 'two--dashes', '-lead', 'trail-', 'with space', 'a/b', '../x', 'x'.repeat(101)]) {
    assert.equal(entities.artistPath({ id: ID, slug }), `/artists/${ID}`, String(slug))
  }
  assert.equal(entities.isEntitySlug('the-sample-act'), true)
  assert.equal(entities.isEntitySlug('the_sample_act'), false)
})

test('Global Search results lead to the readable address, members keep their username address', () => {
  const groups = searchGroups({
    shows: [{ id: ID, rank: 1, slug: 'sample-night-2026-11-14', title: 'Sample Night', venue: 'Sample Hall', city: 'Boston', date_time: '2026-11-15T01:00:00Z', poster_url: null }],
    artists: [{ id: ID, rank: 2, slug: 'the-sample-act', name: 'The Sample Act', disambiguation: null, on_spotify: false, show_count: 1 }],
    venues: [{ id: ID, rank: 3, slug: 'sample-hall', name: 'Sample Hall', city: 'Boston', show_count: 1 }],
    series: [{ id: ID, rank: 4, name: 'Sample Tour', show_count: 1 }],
    members: [{ id: OTHER, rank: 5, name: 'Alex', username: 'alex_sample' }],
  })
  const hrefs = Object.fromEntries(groups.map((group) => [group.type, group.results[0].href]))
  assert.deepEqual(hrefs, {
    shows: '/shows/sample-night-2026-11-14',
    artists: '/artists/the-sample-act',
    venues: '/venues/sample-hall',
    series: `/series/${ID}`, // a row without a slug (an older deployment's answer) still links by UUID
    members: '/member/alex_sample',
  })
})

// ---- Detail-page resolution ----------------------------------------------------------------------------
/** A session double: `slugs` maps type|slug to an id (the resolver), `current` maps table|id to the stored slug. */
function session({ user = { id: OTHER }, slugs = {}, current = {}, rpcError = null, readError = null } = {}) {
  const calls = []
  const supabase = {
    rpc: async (name, args) => {
      calls.push(['rpc', name, args])
      return rpcError ? { data: null, error: rpcError } : { data: slugs[`${args.p_type}|${args.p_slug}`] ?? null, error: null }
    },
    from: (table) => ({
      select: (columns) => ({
        eq: (column, value) => ({
          maybeSingle: async () => {
            calls.push(['read', table, columns, column, value])
            if (readError) return { data: null, error: readError }
            if (column === 'slug') {
              // A read by the current slug: the row whose stored slug it is, if this session can read one.
              const key = Object.keys(current).find((entry) => entry.startsWith(`${table}|`) && current[entry] === value)
              return { data: key ? { id: key.slice(table.length + 1), slug: value } : null, error: null }
            }
            const slug = current[`${table}|${value}`]
            return { data: slug === undefined ? null : { slug }, error: null }
          },
        }),
      }),
    }),
  }
  globalThis.maint15Session = { supabase, user }
  return calls
}
const outcome = async (work) => {
  try {
    return { id: await work }
  } catch (error) {
    if (error.redirectTo) return { redirect: error.redirectTo }
    if (error.notFound) return { notFound: true }
    throw error
  }
}

test('a UUID or an earlier slug redirects to the current slug, keeping the query; the current slug renders', async () => {
  session({ slugs: { 'artist|the-old-name': ID, 'artist|the-sample-act': ID }, current: { [`artists|${ID}`]: 'the-sample-act' } })
  assert.deepEqual(await outcome(resolveEntityPage('artist', ID, { history: 'mine' })), { redirect: '/artists/the-sample-act?history=mine' })
  assert.deepEqual(await outcome(resolveEntityPage('artist', 'the-old-name')), { redirect: '/artists/the-sample-act' })
  assert.deepEqual(await outcome(resolveEntityPage('artist', 'The-Sample-Act')), { redirect: '/artists/the-sample-act' }, 'one canonical spelling')
  let calls = session({ slugs: { 'artist|the-sample-act': ID }, current: { [`artists|${ID}`]: 'the-sample-act' } })
  assert.deepEqual(await outcome(resolveEntityPage('artist', 'the-sample-act')), { id: ID })
  assert.deepEqual(calls, [['read', 'artists', 'id, slug, artist_name', 'slug', 'the-sample-act']], 'the current slug costs one read')

  for (const [type, table, base] of [['venue', 'venues', '/venues'], ['show', 'shows', '/shows'], ['group', 'show_series', '/series']]) {
    session({ current: { [`${table}|${ID}`]: 'readable' } })
    assert.deepEqual(await outcome(resolveEntityPage(type, ID, {})), { redirect: `${base}/readable` }, type)
  }
})

test('unknown, malformed and unreadable addresses are not found, and a slug is never a capability', async () => {
  let calls = session()
  assert.deepEqual(await outcome(resolveEntityPage('venue', 'no-such-venue')), { notFound: true })
  assert.deepEqual(calls.slice(0, 2), [
    ['read', 'venues', 'id, slug, name', 'slug', 'no-such-venue'],
    ['rpc', 'resolve_entity_slug', { p_type: 'venue', p_slug: 'no-such-venue' }],
  ], 'not the current slug of a readable venue, so the resolver is asked')
  calls = session()
  for (const bad of ['bad slug', 'x'.repeat(101), '--', 'a_b', '%2e%2e']) {
    assert.deepEqual(await outcome(resolveEntityPage('show', bad)), { notFound: true }, bad)
  }
  assert.equal(calls.length, 0, 'a malformed address never reaches the database')

  // Without a session nothing is resolved; a UUID passes through to the page, which then handles the session itself.
  calls = session({ user: null })
  assert.deepEqual(await outcome(resolveEntityPage('artist', 'the-sample-act')), { notFound: true })
  assert.deepEqual(await outcome(resolveEntityPage('artist', ID)), { id: ID })
  assert.equal(calls.length, 0)

  // A record that is deleted, never existed or is not readable has no row: the same 404 as an unknown address, by UUID
  // or by an address it once had, for every entity type.
  for (const type of ['artist', 'venue', 'show', 'group']) {
    session({ slugs: { [`${type}|once-issued`]: OTHER } })
    assert.deepEqual(await outcome(resolveEntityPage(type, OTHER)), { notFound: true }, type)
    assert.deepEqual(await outcome(resolveEntityPage(type, 'once-issued')), { notFound: true }, type)
  }
  // A record without a slug still renders under its UUID.
  session({ current: { [`show_series|${OTHER}`]: null } })
  assert.deepEqual(await outcome(resolveEntityPage('group', OTHER)), { id: OTHER })
})

test('a failed slug lookup is an error, a failed current-slug read still renders the page', async () => {
  session({ rpcError: { message: 'unavailable' } })
  await assert.rejects(resolveEntityPage('artist', 'the-sample-act'), /Could not resolve the address/)
  session({ readError: { message: 'column does not exist' } })
  assert.deepEqual(await outcome(resolveEntityPage('artist', ID)), { id: ID }, 'before MIG-043 is applied, UUID pages keep working')
})

// DEC-274: one page for everything missing. Members are offered the shows list; a signed-out visitor is not.
test('not found: the same ticket page for every address, with member actions only for members', async () => {
  const { default: NotFound } = await import('../../app/not-found.tsx')
  const render = async (member) => {
    globalThis.maint15Member = member
    return renderToStaticMarkup(await NotFound())
  }
  const signedIn = await render({ displayName: 'Alex', avatarUrl: null })
  const signedOut = await render(null)
  for (const markup of [signedIn, signedOut]) {
    assert.match(markup, /<h1[^>]*>This page missed the show\.<\/h1>/)
    assert.match(markup, /role="img" aria-label="Concert ticket marked 404"/)
    assert.match(markup, /<a href="\/">Back to Home<\/a>/)
  }
  assert.match(signedIn, /<a href="\/shows">Browse shows<\/a>/)
  assert.doesNotMatch(signedOut, /Browse shows|href="\/shows"/)
})
