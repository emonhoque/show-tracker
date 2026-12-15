// Apple Music on the release card, and the rule that it never blocks: member pages, sync and notifications make no Apple
// request. Nothing here reaches Apple or Supabase: every one is stubbed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { R1, SP_ACT, root } from '../helpers/app/apple-music-release-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { ReleaseCard } = await import('../../components/ReleaseCard.tsx')

const source = (path) => readFileSync(new URL(path, root), 'utf8')

// ---- And the non-blocking rule ------------------------------------------------------------------------------------------

const card = (over = {}) => renderToStaticMarkup(createElement(ReleaseCard, { release: {
  id: R1, artist_id: 'a1', spotify_id: 'x', name: 'Golden Hour', release_type: 'single', release_date: '2026-11-20', total_tracks: 1,
  created_at: '2026-11-20T00:00:00Z', spotify_url: 'https://open.spotify.com/album/x', artists: [{ id: SP_ACT, name: 'Example Act' }], ...over,
} }))

test('release card: a stored link is a compact icon-only Apple Music action beside Spotify, with an accessible name', () => {
  const html = card({ apple_music_id: '1000001', apple_music_url: 'https://music.apple.com/us/album/golden-hour/1000001', apple_music_kind: 'album' })
  assert.match(html, /<a href="https:\/\/music\.apple\.com\/us\/album\/golden-hour\/1000001" target="_blank" rel="noopener noreferrer" aria-label="Open Golden Hour on Apple Music" title="Open on Apple Music">/)
  assert.ok(html.indexOf('on Spotify') < html.indexOf('on Apple Music'), 'Spotify first, then Apple Music')
  const song = card({ apple_music_id: '2000001', apple_music_url: 'https://music.apple.com/us/album/golden-hour/1000001?i=2000001', apple_music_kind: 'song' })
  assert.match(song, /\?i=2000001" target="_blank"/)
})

test('non-blocking: without a valid stored link the card is exactly as before, with no placeholder or status', () => {
  const before = card()
  assert.doesNotMatch(before, /apple/i)
  for (const over of [
    { apple_music_id: null, apple_music_url: null, apple_music_kind: null },
    { apple_music_id: '1000002', apple_music_url: 'https://music.apple.com/us/album/golden-hour/1000001', apple_music_kind: 'album' },
    { apple_music_id: '5000001', apple_music_url: 'https://music.apple.com/us/artist/example-act/5000001', apple_music_kind: 'album' },
    { apple_music_id: '1000001', apple_music_url: 'javascript:alert(1)//1000001', apple_music_kind: 'album' },
  ]) assert.equal(card(over), before, JSON.stringify(over))
})

test('non-blocking: member pages, Spotify sync, notifications and Discord never call Apple; Home reads stored links only', () => {
  for (const path of ['components/ReleaseCard.tsx', 'components/ReleasesFeed.tsx', 'app/api/releases/route.ts', 'app/api/artists/[id]/route.ts', 'lib/dashboard/queries.ts',
    'lib/release-refresh.ts', 'app/api/cron/check-releases/route.ts']) {
    const text = source(path)
    assert.doesNotMatch(text, /apple-music\.server|release-apple-music\.server|itunes\.apple\.com/, `${path} never asks Apple`)
  }
  for (const path of ['lib/release-refresh.ts', 'app/api/cron/check-releases/route.ts']) {
    assert.doesNotMatch(source(path), /apple/i, `${path}: Spotify sync knows nothing of Apple Music`)
  }
  const home = source('lib/dashboard/queries.ts')
  assert.match(home, /if \(result\.error\?\.code === '42703'\) result = await read\(releaseColumns\)/, 'Home still shows New Music where the Apple columns do not exist yet')
})
