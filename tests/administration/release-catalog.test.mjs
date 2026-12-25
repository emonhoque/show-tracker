// The release catalog in Release Management: its route, filters and tabs. Nothing here reaches Supabase, Spotify or Apple.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t, root } from '../helpers/app/administration-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const releaseDir = await import('../../lib/release-directory.ts')
const releaseDirectoryRoute = await import('../../app/api/releases/directory/route.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')
const req = (path, method = 'GET', payload) => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
})

// ---- Generalized Release Management ----------------------------------------------------------------------------------

test('release catalog route: auth, bounded filters, Spotify visibility, metadata inconsistencies and zero Apple requirement', async () => {
  for (const [who, status] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    assert.equal((await releaseDirectoryRoute.GET(req('/api/releases/directory'))).status, status)
    assert.deepEqual(t().rpcCalls, [])
  }
  reset('admin')
  for (const bad of ['type=podcast', 'year=26', 'artist_id=nope', 'sort=random', 'limit=101', 'issues=maybe']) {
    assert.equal((await releaseDirectoryRoute.GET(req(`/api/releases/directory?${bad}`))).status, 400, bad)
  }

  const A1 = '0d220000-0000-4000-8000-000000000a01'
  const A2 = '0d220000-0000-4000-8000-000000000a02'
  const SP1 = 'AAAAAAAAAAAAAAAAAAAA01'
  const SP2 = 'BBBBBBBBBBBBBBBBBBBB02'
  const SP3 = 'CCCCCCCCCCCCCCCCCCCC03'
  const REL1 = '0d220000-0000-4000-8000-000000000b01'
  const REL2 = '0d220000-0000-4000-8000-000000000b02'
  const REL3 = '0d220000-0000-4000-8000-000000000b03'

  t().tables.artists = [
    { id: A1, slug: 'stellan', artist_name: 'Stellan', disambiguation: null, spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, is_active: true, last_checked: '2026-12-08T10:00:00Z' },
    { id: A2, slug: 'motive-nine', artist_name: 'Motive Nine', disambiguation: 'Boston', spotify_id: SP2, spotify_url: `https://open.spotify.com/artist/${SP2}`, is_active: false, last_checked: '2026-11-20T10:00:00Z' },
  ]
  t().tables.releases = [
    {
      id: REL1, artist_id: A1, spotify_id: 'SPOTIFYRELEASE00000001', name: 'Harbor Echoes', release_type: 'album',
      release_date: '2026-11-15', spotify_url: 'https://open.spotify.com/album/SPOTIFYRELEASE00000001',
      image_url: 'https://i.scdn.co/image/ab67616d0000b2730001', total_tracks: 10, created_at: '2026-11-16T00:00:00Z',
      artists: [{ id: SP1, name: 'Stellan' }, { id: SP2, name: 'Motive Nine' }],
      apple_music_id: null, apple_music_url: null, apple_music_kind: null,
    },
    {
      id: REL2, artist_id: A2, spotify_id: 'SPOTIFYRELEASE00000002', name: 'Lantern Dawn', release_type: 'single',
      release_date: '2025-07-04', spotify_url: 'https://open.spotify.com/album/SPOTIFYRELEASE00000002',
      image_url: null, total_tracks: null, created_at: '2025-07-05T00:00:00Z',
      artists: [{ id: SP2, name: 'Motive Nine' }, { id: SP3, name: 'Guest Act' }],
      apple_music_id: '12345678', apple_music_url: 'https://music.apple.com/us/album/lantern-dawn/12345678', apple_music_kind: 'album',
    },
    {
      id: REL3, artist_id: A1, spotify_id: 'SPOTIFYRELEASE00000003', name: 'Meridian Nights', release_type: 'ep',
      release_date: '2026-03-01', spotify_url: 'https://open.spotify.com/album/SPOTIFYRELEASE00000003',
      image_url: 'https://i.scdn.co/image/ab67616d0000b2730003', total_tracks: 4, created_at: '2026-03-02T00:00:00Z',
      artists: [{ id: SP1, name: 'Stellan' }],
      apple_music_id: null, apple_music_url: null, apple_music_kind: null,
    },
  ]

  const allRes = await releaseDirectoryRoute.GET(req('/api/releases/directory?limit=2&offset=0'))
  assert.equal(allRes.status, 200)
  const allData = await allRes.json()
  assert.equal(allData.total, 3)
  assert.equal(allData.total_all, 3)
  assert.equal(allData.releases.length, 2, 'paged to limit')
  assert.deepEqual(allData.releases.map((r) => r.id), [REL1, REL3], 'newest release date first, including releases without Apple Music')
  assert.deepEqual(allData.releases[0].inconsistencies, [], 'missing Apple Music is never flagged as an inconsistency')
  assert.deepEqual(allData.years, ['2026', '2025'])
  assert.deepEqual(allData.type_counts, { all: 3, album: 1, single: 1, ep: 1, compilation: 0 })
  assert.equal(allData.inconsistency_total, 1, 'only REL2 has metadata notes')
  assert.equal(allData.spotify.tracked_artists, 1)
  assert.equal(allData.spotify.newest_check, '2026-12-08T10:00:00Z')

  // Collaboration filtering: filtering by A2 matches REL2 (owner) AND REL1 (credited collaboration).
  const byA2 = await (await releaseDirectoryRoute.GET(req(`/api/releases/directory?artist_id=${A2}`))).json()
  assert.deepEqual(byA2.releases.map((r) => r.id), [REL1, REL2])

  // Search by credited artist, Spotify ID, and release type / year.
  const bySearch = await (await releaseDirectoryRoute.GET(req('/api/releases/directory?search=Guest%20Act'))).json()
  assert.deepEqual(bySearch.releases.map((r) => r.id), [REL2])
  const bySpotifyId = await (await releaseDirectoryRoute.GET(req('/api/releases/directory?search=SPOTIFYRELEASE00000003'))).json()
  assert.deepEqual(bySpotifyId.releases.map((r) => r.id), [REL3])
  const byYear = await (await releaseDirectoryRoute.GET(req('/api/releases/directory?year=2026&type=ep'))).json()
  assert.deepEqual(byYear.releases.map((r) => r.id), [REL3])
  const issuesOnly = await (await releaseDirectoryRoute.GET(req('/api/releases/directory?issues=only'))).json()
  assert.deepEqual(issuesOnly.releases.map((r) => r.id), [REL2])
  assert.deepEqual(issuesOnly.releases[0].inconsistencies, ['missing_artwork', 'missing_track_count'],
    'a guest without a record and an artist with tracking off are ordinary, not notes (FT-0361)')

  // An "appears on" release: its credits name another act. Ordinary too.
  const appearsOn = releaseDir.buildReleaseCatalogRow(
    { ...t().tables.releases[0], artists: [{ id: SP3, name: 'Guest Act' }] },
    new Map([[A1, t().tables.artists[0]]]), new Map([[SP1, t().tables.artists[0]]]))
  assert.deepEqual(appearsOn.inconsistencies, [])

  // Client-safe module sanity check.
  assert.equal(releaseDir.isSpotifyAlbumUrl('https://open.spotify.com/album/SPOTIFYRELEASE00000001'), true)
  assert.equal(releaseDir.isSpotifyAlbumUrl('https://evil.example/album/SPOTIFYRELEASE00000001'), false)
})

test('UI & operational split: ReleaseManagement tabs, Integrations & Jobs controls, Data Management link', () => {
  const rm = source('components/releases/ReleaseManagement.tsx')
  assert.match(rm, /<Tabs value=\{tab\}/)
  assert.match(rm, /<TabsTrigger value="catalog">Catalog<\/TabsTrigger>/)
  assert.match(rm, /<TabsTrigger value="spotify">Spotify<\/TabsTrigger>/)
  assert.match(rm, /<TabsTrigger value="apple-music">Apple Music<\/TabsTrigger>/)
  const catalogTab = source('components/releases/ReleaseCatalogTab.tsx')
  const spotifyTab = source('components/releases/SpotifyVisibilityTab.tsx')
  const appleTab = source('components/releases/AppleMusicTab.tsx')
  assert.match(rm, /<CatalogDirectory/)
  assert.match(rm, /<SpotifyVisibilityTab/)
  assert.match(rm, /<AppleMusicDirectory/)
  assert.match(catalogTab, /\/api\/releases\/directory/)
  assert.match(spotifyTab, /\/api\/releases\/directory/)
  assert.match(appleTab, /\/api\/releases\/apple-music/)
  for (const tab of [catalogTab, spotifyTab, appleTab]) {
    assert.doesNotMatch(tab, /method:\s*'(POST|PATCH|DELETE)'[^}]*\/api\/releases\/directory/)
  }

  const ij = source('components/admin/IntegrationsJobs.tsx')
  assert.match(ij, /<ReleaseMatchingCard/)
  const card = source('components/admin/ReleaseMatchingCard.tsx')
  for (const control of [/toggle\(true\)/, /toggle\(false\)/, /void run\(\)/, /void retry\(\)/, /ProgressBar/, /Shared Apple budget/, /Schedule pace/]) assert.match(card, control)
  // V2.2 UI audit: the full controls are in one place; Releases keeps a line, a batch, a retry and the way there.
  const summary = source('components/releases/MatchingSummary.tsx')
  assert.match(appleTab, /<MatchingSummary/)
  assert.match(summary, /void run\(\)/)
  assert.match(summary, /void retry\(\)/)
  assert.match(summary, /integrationTabHref\('music'/)
  assert.doesNotMatch(summary, /toggle|ConfirmDialog/, 'the switch is on Integrations & Jobs only')

  const dm = source('components/admin/DataManagement.tsx')
  assert.match(dm, /\/profile\/settings\/admin\/releases\?tab=spotify/)
})
