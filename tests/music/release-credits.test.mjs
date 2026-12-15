// Collaborative release credits: each credited artist by exact Spotify ID, on the release card and the Spotify artist
// address. Synthetic fixtures only; no network and no Supabase. The database side (MIG-043) is in
// tests/db/features/release-credits-database.mjs, run by tests/db/baseline.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import '../helpers/app/entity-page-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const catalog = await import('../../lib/release-catalog.ts')
const { withReleaseCredits } = await import('../../lib/release-credits.ts')
const { ReleaseCard } = await import('../../components/ReleaseCard.tsx')

const ID = '30000000-0000-4000-8000-000000000003'
const OTHER = '30000000-0000-4000-8000-000000000004'
const SPOTIFY_A = 'A'.repeat(22)
const SPOTIFY_B = 'B'.repeat(22)
const SPOTIFY_C = 'C'.repeat(22)
const outcome = async (work) => {
  try {
    return { id: await work }
  } catch (error) {
    if (error.redirectTo) return { redirect: error.redirectTo }
    if (error.notFound) return { notFound: true }
    throw error
  }
}

// ---- Release credits -----------------------------------------------------------------------------------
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
