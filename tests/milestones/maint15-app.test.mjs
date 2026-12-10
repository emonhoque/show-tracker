// MAINT-15 application checks (parts A and D): readable entity addresses, detail-page resolution, and collaborative
// release credits. Synthetic fixtures only; no network and no Supabase. The database side (MIG-041 to MIG-043) is in
// tests/db/milestones/maint15-database.mjs, run by tests/db/baseline.test.mjs.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  'server-only': '',
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.maint15Session',
  'next/navigation': `
    export const redirect = (path) => { throw Object.assign(new Error('redirect'), { redirectTo: path }) }
    export const notFound = () => { throw Object.assign(new Error('not found'), { notFound: true }) }`,
  'next/link': `import { createElement } from ${reactUrl}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  '@/components/ImageModal': 'export const ImageModal = ({ trigger }) => trigger',
  '@/components/ui/button': `import { createElement } from ${reactUrl}
    export const ActionButton = ({ children }) => children
    export const Button = ({ children }) => children`,
  '@/components/ui/badge': `import { createElement } from ${reactUrl}
    export const Badge = ({ children }) => createElement('span', null, children)`,
  '@/components/SpotifyIcon': 'export const SpotifyIcon = () => null',
  '@/components/AppleMusicIcon': 'export const AppleMusicIcon = () => null',
  '@/components/SpotifyArtistDetail': 'export const SpotifyArtistDetail = () => null',
  '@/lib/auth/account': 'export const getAccountIdentity = async () => globalThis.maint15Member',
}
const tsxModules = ['components/ReleaseCard.tsx', 'app/artists/spotify/[spotifyId]/page.tsx', 'app/not-found.tsx'].map((path) => new URL(path, root).href)
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const path = new URL(specifier.slice(2), root).href
      return next(tsxModules.includes(path + '.tsx') ? path + '.tsx' : path + '.ts', context)
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!tsxModules.some((module) => decodeURIComponent(module) === decodeURIComponent(url))) return next(url, context)
    return transpileTsx(url)
  },
})

const entities = await import('../../lib/entities.ts')
const share = await import('../../lib/show-share.ts')
const catalog = await import('../../lib/release-catalog.ts')
const { withReleaseCredits } = await import('../../lib/release-credits.ts')
const { searchGroups } = await import('../../lib/global-search.ts')
const { resolveEntityPage } = await import('../../lib/entity-route.ts')
const { ReleaseCard } = await import('../../components/ReleaseCard.tsx')

const ID = '30000000-0000-4000-8000-000000000003'
const OTHER = '30000000-0000-4000-8000-000000000004'
const SPOTIFY_A = 'A'.repeat(22)
const SPOTIFY_B = 'B'.repeat(22)
const SPOTIFY_C = 'C'.repeat(22)

// ---- Part A: links ----------------------------------------------------------------------------------------------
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
    members: '/members/alex_sample',
  })
})

// ---- Part A: detail-page resolution ----------------------------------------------------------------------------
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
  assert.deepEqual(await outcome(resolveEntityPage('artist', 'the-sample-act')), { id: ID })

  for (const [type, table, base] of [['venue', 'venues', '/venues'], ['show', 'shows', '/shows'], ['group', 'show_series', '/series']]) {
    session({ current: { [`${table}|${ID}`]: 'readable' } })
    assert.deepEqual(await outcome(resolveEntityPage(type, ID, {})), { redirect: `${base}/readable` }, type)
  }
})

test('unknown, malformed and unreadable addresses are not found, and a slug is never a capability', async () => {
  let calls = session()
  assert.deepEqual(await outcome(resolveEntityPage('venue', 'no-such-venue')), { notFound: true })
  assert.deepEqual(calls[0], ['rpc', 'resolve_entity_slug', { p_type: 'venue', p_slug: 'no-such-venue' }])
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

// ---- Part D: release credits -----------------------------------------------------------------------------------
test('each credited artist leads to its profile, else the Spotify artist view, else nowhere; names are never matched', () => {
  const release = { artists: [
    { id: SPOTIFY_A, name: 'Tracked Act' },
    { id: SPOTIFY_B, name: 'Untracked Guest' },
    { id: 'not-a-spotify-id', name: 'Odd Credit' },
    { name: ' Named Only ' },
    { id: SPOTIFY_C, name: '' },
  ] }
  const records = new Map([[SPOTIFY_A, { id: ID, slug: 'tracked-act' }]])
  assert.deepEqual(catalog.releaseCredits(release, records), [
    { name: 'Tracked Act', artistId: ID, slug: 'tracked-act', spotifyId: SPOTIFY_A },
    { name: 'Untracked Guest', artistId: null, slug: null, spotifyId: SPOTIFY_B },
    { name: 'Odd Credit', artistId: null, slug: null, spotifyId: null },
    { name: 'Named Only', artistId: null, slug: null, spotifyId: null },
  ])
  // A credit whose name equals a tracked artist's name, but with another Spotify ID, is not that artist.
  const lookalike = catalog.releaseCredits({ artists: [{ id: SPOTIFY_B, name: 'Tracked Act' }] }, records)
  assert.equal(lookalike[0].artistId, null)
  // Older stored shapes still read.
  assert.deepEqual(catalog.storedCredits(JSON.stringify([{ id: SPOTIFY_A, name: 'Tracked Act' }])), [{ name: 'Tracked Act', spotifyId: SPOTIFY_A }])
  assert.deepEqual(catalog.storedCredits({ artist_name: 'Legacy Shape' }), [{ name: 'Legacy Shape', spotifyId: null }])
  assert.deepEqual(catalog.storedCredits('not json'), [])
  assert.deepEqual(catalog.storedCredits(null), [])
})

test('credits are resolved in one bounded read by exact Spotify ID; a failed read falls back to the Spotify artist view', async () => {
  const reads = []
  let fail = false
  const db = {
    from: (table) => ({
      select: (columns, options) => ({
        in: (column, values) => ({
          order: () => ({
            range: async (from, to) => {
              reads.push({ table, columns, options, column, values: [...values], from, to })
              if (fail) return { data: null, error: { message: 'boom' }, count: null }
              const rows = values.includes(SPOTIFY_A) ? [{ id: ID, spotify_id: SPOTIFY_A, slug: 'tracked-act' }] : []
              return { data: rows, error: null, count: rows.length }
            },
          }),
        }),
      }),
    }),
  }
  const releases = [
    { id: 'r1', artists: [{ id: SPOTIFY_A, name: 'Tracked Act' }, { id: SPOTIFY_B, name: 'Guest' }] },
    { id: 'r2', artists: [{ id: SPOTIFY_A, name: 'Tracked Act' }] },
  ]
  const credited = await withReleaseCredits(db, releases)
  assert.equal(reads.length, 1)
  assert.deepEqual([reads[0].table, reads[0].columns, reads[0].column, reads[0].values.sort()], ['artists', 'id, spotify_id, slug', 'spotify_id', [SPOTIFY_A, SPOTIFY_B]])
  assert.deepEqual(credited.map((release) => release.credits.map((credit) => credit.artistId ?? credit.spotifyId)), [
    [ID, SPOTIFY_B], [ID],
  ])
  assert.equal(credited[0].id, 'r1', 'the release itself is unchanged')

  fail = true
  const quiet = console.error
  console.error = () => {}
  try {
    const fallback = await withReleaseCredits(db, releases)
    assert.deepEqual(fallback[1].credits, [{ name: 'Tracked Act', artistId: null, slug: null, spotifyId: SPOTIFY_A }])
  } finally {
    console.error = quiet
  }
  assert.deepEqual(await withReleaseCredits(db, []), [])
})

test('the release card names every credited artist on its own, with the page\'s own artist as plain text', () => {
  const release = {
    id: 'r1', artist_id: ID, spotify_id: 'x', name: 'Joint Single', release_type: 'single', release_date: '2026-11-20',
    total_tracks: 2, created_at: '2026-11-20T00:00:00Z',
    artists: [{ id: SPOTIFY_A, name: 'Tracked Act' }, { id: SPOTIFY_B, name: 'Other Tracked' }, { id: SPOTIFY_C, name: 'Guest' }, { name: 'Unlinked' }],
    credits: [
      { name: 'Tracked Act', artistId: ID, slug: 'tracked-act', spotifyId: SPOTIFY_A },
      { name: 'Other Tracked', artistId: OTHER, slug: null, spotifyId: SPOTIFY_B },
      { name: 'Guest', artistId: null, slug: null, spotifyId: SPOTIFY_C },
      { name: 'Unlinked', artistId: null, slug: null, spotifyId: null },
    ],
  }
  const html = renderToStaticMarkup(createElement(ReleaseCard, { release }))
  const line = html.match(/<p class="release-artist">(.*?)<\/p>/)[1]
  assert.match(line, /<a href="\/artists\/tracked-act" class="release-artist-link">Tracked Act<\/a>/)
  assert.match(line, new RegExp(`<a href="/artists/${OTHER}" class="release-artist-link">Other Tracked</a>`))
  assert.match(line, new RegExp(`<a href="/artists/spotify/${SPOTIFY_C}" class="release-artist-link">Guest</a>`), 'no profile: the in-app view')
  assert.doesNotMatch(line, /open\.spotify\.com|target=/, 'no credited name leaves the application')
  assert.match(line, /, Unlinked<\/span>$/)
  assert.equal((line.match(/<a /g) ?? []).length, 3, 'one link per linkable credit, never one link for the whole line')

  const own = renderToStaticMarkup(createElement(ReleaseCard, { release, currentArtistId: ID })).match(/<p class="release-artist">(.*?)<\/p>/)[1]
  assert.doesNotMatch(own, /tracked-act/, 'the artist page does not link to itself')
  assert.match(own, /^<span>Tracked Act<\/span>/)
  assert.equal((own.match(/<a /g) ?? []).length, 2)

  const view = renderToStaticMarkup(createElement(ReleaseCard, { release, currentSpotifyId: SPOTIFY_C })).match(/<p class="release-artist">(.*?)<\/p>/)[1]
  assert.doesNotMatch(view, new RegExp(SPOTIFY_C), 'the Spotify artist view does not link to itself')
  assert.equal((view.match(/<a /g) ?? []).length, 2)

  // Without server-resolved credits (an older payload), the stored credits still open the in-app view.
  const bare = renderToStaticMarkup(createElement(ReleaseCard, { release: { ...release, credits: undefined } }))
  assert.match(bare, new RegExp(`href="/artists/spotify/${SPOTIFY_A}"`))
  assert.doesNotMatch(bare, /open\.spotify\.com\/artist/)
  const unknown = renderToStaticMarkup(createElement(ReleaseCard, { release: { ...release, credits: undefined, artists: [] } }))
  assert.match(unknown, /<p class="release-artist">Unknown artist<\/p>/)
})

// DEC-272: the view of a credited artist with no record. A record with the same Spotify ID is the only page for it.
test('the Spotify artist address forwards to the profile once one exists, and rejects anything but a Spotify ID', async () => {
  const { default: SpotifyArtistPage } = await import('../../app/artists/spotify/[spotifyId]/page.tsx')
  const open = async (spotifyId, row, error = null) => {
    const reads = []
    globalThis.maint15Session = { user: { id: OTHER }, supabase: { from: (table) => ({ select: (columns) => ({ eq: (column, value) => ({
      maybeSingle: async () => { reads.push([table, columns, column, value]); return { data: row, error } },
    }) }) }) } }
    const result = await outcome(SpotifyArtistPage({ params: Promise.resolve({ spotifyId }) }))
    return { result, reads }
  }
  const known = await open(SPOTIFY_A, { id: ID, slug: 'tracked-act' })
  assert.deepEqual(known.result, { redirect: '/artists/tracked-act' })
  assert.deepEqual(known.reads, [['artists', 'id, slug', 'spotify_id', SPOTIFY_A]], 'exact Spotify ID, never a name')
  assert.equal((await open(SPOTIFY_B, null)).result.id.props.spotifyId, SPOTIFY_B, 'no record: the view renders')
  assert.equal((await open(SPOTIFY_B, null, { message: 'boom' })).result.id.props.spotifyId, SPOTIFY_B, 'a failed read is left to the page request')
  for (const bad of ['short', 'A'.repeat(23), 'A'.repeat(21) + '-']) {
    const refused = await open(bad, null)
    assert.deepEqual([refused.result, refused.reads], [{ notFound: true }, []], bad)
  }
})

// B-89: a selected RSVP button owns its fill, border and text colour in shows.css. A theme rule that repaints the
// generic outline or secondary controls must leave it alone, otherwise the status text lands on the theme's fill.
test('B-89: no theme repaints a selected RSVP status button, whose colours come from one status token', () => {
  const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }))
  const themes = readdirSync(new URL('../../app/themes/', import.meta.url)).filter((file) => file.endsWith('.css'))
  assert.ok(themes.includes('prism.css'))
  let guarded = 0
  for (const file of themes) {
    for (const { selector, body } of rules(read(`app/themes/${file}`))) {
      if (!/data-variant="(outline|secondary)"/.test(selector) || !/(background|border-color|color)\s*:/.test(body)) continue
      for (const part of selector.split(/,(?![^()]*\))/)) {
        const safe = part.includes(':not([data-status][aria-pressed="true"])')
          || (/\[aria-pressed="true"\]/.test(part.replace(':not([data-status][aria-pressed="true"])', '')) && part.includes(':not([data-status])'))
        assert.ok(safe, `${file}: "${part.trim()}" would repaint a selected RSVP button`)
        guarded++
      }
    }
  }
  assert.ok(guarded >= 4, 'the Prism control rules are still checked')

  // The component rules pair text, border and fill on the same status token, at both widths.
  const shows = read('app/shows/shows.css')
  const selected = rules(shows).filter(({ selector }) => selector === '.show-rsvp-button[aria-pressed="true"]')
  assert.ok(selected.some(({ body }) => /color:\s*var\(--rsvp-active\)/.test(body) && /background:\s*color-mix\(in srgb, var\(--rsvp-active\)/.test(body)))
  assert.ok(selected.some(({ body }) => /background:\s*var\(--rsvp-active\)/.test(body) && /color:\s*var\(--background\)/.test(body)))
  for (const status of ['going', 'maybe', 'not_going']) {
    assert.match(shows, new RegExp(`\\.show-rsvp-button\\[data-status="${status}"\\]\\[aria-pressed="true"\\]\\s*\\{\\s*--rsvp-active:`))
  }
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
