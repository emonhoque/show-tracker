// MAINT-21 final integration: the parallel UX corrections (UX-A artist releases by count, UX-B My Shows link) combined with the
// Apple Music release links, and the release-version matching rules. Nothing here reaches Supabase, Apple or Spotify.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { chainRel } from '../helpers/database/migration-source.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  'server-only': '',
  'next/link': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
  'next/image': `import { createElement } from ${JSON.stringify(import.meta.resolve('react'))}
    export default function Image({ src, alt, width, height, ...rest }) { return createElement('img', { src, alt, width, height, ...rest }) }`,
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) {
      const base = fileURLToPath(new URL(specifier.slice(2), root))
      if (existsSync(base + '.tsx')) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx') || !url.startsWith(root.href)) return next(url, context)
    return transpileTsx(url)
  },
})

const read = (path) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8')
const engine = await import('../../lib/apple-music-release.ts')
const { ArtistReleases } = await import('../../components/ArtistReleases.tsx')

const ARTIST = '31000000-0000-4000-8000-000000000001'
const SP = 'AAAAAAAAAAAAAAAAAAAA21'
const APPLE = (id) => `https://music.apple.com/us/album/release/${id}`

/** Releases newest first, one week apart, so most are far older than 90 days. Releases 1, 3 and 6 carry an Apple Music link. */
const releases = (count, linked = [1, 3, 6]) => Array.from({ length: count }, (_, i) => {
  const date = new Date(Date.UTC(2026, 11, 9) - (3 + i * 7) * 86400000).toISOString().slice(0, 10)
  const apple = linked.includes(i + 1) ? { apple_music_id: String(1000000 + i), apple_music_url: APPLE(1000000 + i), apple_music_kind: 'album' } : {}
  return {
    id: `31000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, artist_id: ARTIST, spotify_id: `sp${i}`, name: `Release ${i + 1}`,
    release_type: 'single', release_date: date, spotify_url: `https://open.spotify.com/album/sp${i}`, image_url: null, total_tracks: 1,
    artists: [{ id: SP, name: 'Example Act' }], created_at: date, ...apple,
  }
})

async function mount(element, run) {
  const { window, restore } = installDom()
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  try {
    const rootNode = createRoot(window.document.getElementById('root'))
    await act(() => rootNode.render(element))
    await run({ act, document: window.document })
    await act(() => rootNode.unmount())
  } finally {
    restore()
  }
}
const cards = (document) => [...document.querySelectorAll('.entity-releases > *')]
const appleLinks = (card) => [...card.querySelectorAll('a[href^="https://music.apple.com/"]')]

// ---- UX-A with the Apple Music links --------------------------------------------------------------------------------------------

test('integration A: Apple icons appear on linked releases only; unlinked releases are complete, with no placeholder or warning', async () => {
  await mount(createElement(ArtistReleases, { releases: releases(8), artistId: ARTIST }), async ({ act, document }) => {
    const shown = cards(document)
    assert.equal(shown.length, 5)
    assert.deepEqual(shown.map((card) => appleLinks(card).length), [1, 0, 1, 0, 0], 'releases 1 and 3 of the first five are linked')
    for (const index of [1, 3, 4]) {
      assert.match(shown[index].textContent, new RegExp(`Release ${index + 1}\\b`), 'the unlinked release is fully visible')
      assert.ok(shown[index].querySelector('a[href^="https://open.spotify.com/"]'), 'its Spotify action is unchanged')
      assert.doesNotMatch(shown[index].textContent, /apple|unmatched|not linked|no link|pending|warning/i, 'no Apple placeholder or status')
    }
    assert.equal(appleLinks(shown[0])[0].getAttribute('aria-label'), 'Open Release 1 on Apple Music')
    assert.equal(appleLinks(shown[0])[0].getAttribute('rel'), 'noopener noreferrer')
    await act(() => document.querySelector('button.detail-more').click())
    const all = cards(document)
    assert.equal(all.length, 8)
    assert.deepEqual(all.map((card) => appleLinks(card).length), [1, 0, 1, 0, 0, 1, 0, 0], 'the expanded releases keep their own state')
    assert.match(all[7].textContent, /Release 8\b/, 'older releases are included')
  })
})

test('integration A: a release with no Apple Music data and no Spotify link still shows, and a broken stored link shows no icon', async () => {
  const list = releases(3, [])
  list[1] = { ...list[1], spotify_url: null }
  list[2] = { ...list[2], apple_music_id: '1000099', apple_music_url: 'https://evil.example/x', apple_music_kind: 'album' }
  await mount(createElement(ArtistReleases, { releases: list, artistId: ARTIST }), ({ document }) => {
    assert.equal(cards(document).length, 3)
    assert.equal(document.querySelectorAll('a[href*="apple.com"], a[href*="evil.example"]').length, 0)
  })
})

test('integration A: the Spotify-only artist page uses the same section, by count, and the profile route still reads stored records only', () => {
  const page = read('components/SpotifyArtistDetail.tsx')
  assert.match(page, /<ArtistReleases releases=\{releases\} unavailable=\{releasesUnavailable\} spotifyId=\{artist\.spotifyId\} \/>/)
  const spotifyRoute = read('app/api/artists/spotify/[spotifyId]/route.ts')
  assert.match(spotifyRoute, /creditedReleases\(\)\.limit\(ARTIST_RELEASES_MAX\)/)
  assert.doesNotMatch(spotifyRoute, /ARTIST_RELEASE_WEEKS|setDate|gte\(/)
  const profileRoute = read('app/api/artists/[id]/route.ts')
  assert.match(profileRoute, /withReleaseCredits\(supabase, \(releases \?\? \[\]\) as Release\[\]\)/, 'the credited rows keep every column, including the Apple fields')
  assert.match(read(chainRel('20261208120000_release_credits.sql')), /returns setof public\.releases/, 'artist_releases returns whole release rows')
  assert.doesNotMatch(read(chainRel('20261209170000_release_apple_music.sql')), /create or replace function public\.artist_releases|drop function public\.artist_releases/, 'MIG-051 does not redefine it')
})

test('integration A: the Spotify-only page shows older releases, the rest of the page is unchanged', async () => {
  await mount(createElement(ArtistReleases, { releases: releases(7), spotifyId: SP }), ({ document }) => {
    assert.equal(cards(document).length, 5)
    assert.match(document.querySelector('button.detail-more').textContent, /Show 2 more/)
  })
})

// ---- UX-B kept with MAINT-19 ------------------------------------------------------------------------------------------------------

test('integration B: the My Shows card keeps the MAINT-19 editor and the title link together', () => {
  const card = read('components/CostsComponents.tsx')
  assert.match(card, /<Link href=\{showPath\(show\.id\)\}/)
  assert.match(card, /ExpenseList/)
  assert.match(card, /onCostsChanged/)
  // The artist and member chips (UX-B extension) are links too; what must stay single is the link to the show page.
  assert.equal((card.match(/showPath\(/g) ?? []).length, 1, 'one link to the show page per card')
})

// ---- Release-version matching (owner clarification) ----------------------------------------------------------------------------

const rel = (name, { type = 'single', tracks = 1 } = {}) => ({
  name, release_type: type, release_date: '2026-11-20', total_tracks: tracks, artists: [{ id: SP, name: 'Example Act' }], artist_name: 'Example Act', apple_artists: [],
})
const cand = (name, { tracks = 1 } = {}) => ({
  kind: 'album', id: '1000020', name, artistName: 'Example Act', artistId: '5000001', appleType: tracks > 6 ? 'album' : 'single', releaseDate: '2026-11-20',
  trackCount: tracks, url: 'https://music.apple.com/us/album/x/1000020', explicitness: 'explicit', collection: null,
})
const verdict = (ours, theirs, options) => engine.decideMatch(rel(ours, options), [cand(theirs, options)]).decision

test('version matching: each kind of release matches its own kind (never excluded as a category)', () => {
  const same = [
    ['Golden Hour', 'Golden Hour - Single'],
    ['Golden Hour (Alpha Remix)', 'Golden Hour (Alpha Remix) - Single'],
    ['Golden Hour - Alpha Remix', 'Golden Hour (Alpha Remix) - Single'],
    ['Golden Hour (Extended Mix)', 'Golden Hour (Extended Mix) - Single'],
    ['Golden Hour (VIP Mix)', 'Golden Hour (VIP Mix) - Single'],
    ['Golden Hour (Live at Red Rocks)', 'Golden Hour - Live at Red Rocks - Single'],
    ['Golden Hour (Acoustic)', 'Golden Hour (Acoustic) - Single'],
    ['Golden Hour (Instrumental)', 'Golden Hour (Instrumental) - Single'],
    ['Golden Hour (Sped Up)', 'Golden Hour (Sped Up) - Single'],
  ]
  for (const [ours, theirs] of same) assert.equal(verdict(ours, theirs), 'match', `${ours} / ${theirs}`)
  for (const [ours, theirs] of [['Long Story (Deluxe Edition)', 'Long Story (Deluxe Edition)'], ['Long Story (Deluxe)', 'Long Story (Deluxe Edition)'], ['Long Story (Live)', 'Long Story (Live)'], ['Long Story', 'Long Story']]) {
    assert.equal(verdict(ours, theirs, { type: 'album', tracks: 12 }), 'match', `${ours} / ${theirs}`)
  }
})

test('version matching: incompatible versions are never linked automatically, including a different remixer, venue or year', () => {
  const different = [
    ['Golden Hour', 'Golden Hour (Alpha Remix) - Single'], ['Golden Hour (Alpha Remix)', 'Golden Hour - Single'],
    ['Golden Hour (Alpha Remix)', 'Golden Hour (Beta Remix) - Single'], ['Golden Hour (VIP Mix)', 'Golden Hour (Alpha Remix) - Single'],
    ['Golden Hour (Extended Mix)', 'Golden Hour (Radio Edit) - Single'], ['Golden Hour (Live at Red Rocks)', 'Golden Hour (Live at Wembley) - Single'],
    ['Golden Hour (Live)', 'Golden Hour - Single'], ['Golden Hour (Remastered 2011)', 'Golden Hour (Remastered 2015) - Single'],
    ['Golden Hour (Acoustic)', 'Golden Hour (Instrumental) - Single'], ['Golden Hour (Sped Up)', 'Golden Hour (Slowed) - Single'],
  ]
  for (const [ours, theirs] of different) assert.equal(verdict(ours, theirs), 'none', `${ours} / ${theirs}`)
  for (const [ours, theirs] of [['Long Story', 'Long Story (Deluxe Edition)'], ['Long Story (Deluxe)', 'Long Story'], ['Long Story (Deluxe)', 'Long Story (Super Deluxe)'], ['Long Story (Live)', 'Long Story']]) {
    assert.equal(verdict(ours, theirs, { type: 'album', tracks: 12 }), 'none', `${ours} / ${theirs}`)
  }
  const result = engine.decideMatch(rel('Golden Hour (Alpha Remix)'), [cand('Golden Hour (Beta Remix) - Single')])
  assert.match(result.candidates[0].rejected, /^Different version/)
})

test('version matching: the right remix is chosen among several, and the confidence rules are unchanged', () => {
  const result = engine.decideMatch(rel('Golden Hour (Beta Remix)'), [
    { ...cand('Golden Hour (Alpha Remix) - Single'), id: '1000021', url: 'https://music.apple.com/us/album/x/1000021' },
    { ...cand('Golden Hour (Beta Remix) - Single'), id: '1000022', url: 'https://music.apple.com/us/album/x/1000022' },
    { ...cand('Golden Hour - Single'), id: '1000023', url: 'https://music.apple.com/us/album/x/1000023' },
  ])
  assert.equal(result.decision, 'match')
  assert.equal(result.best.candidate.id, '1000022')
  assert.deepEqual([engine.MATCH.threshold, engine.MATCH.margin, engine.MATCH.maxDays], [70, 8, 400])
  assert.deepEqual(engine.qualifierIdentity(['alpha remix']), 'alpha')
  assert.equal(engine.qualifierIdentity(['deluxe']), engine.qualifierIdentity(['deluxe edition']))
})
