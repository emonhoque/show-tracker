// The Music page's tracked artists on a narrow screen (FT-0120): the platform logos stand under the name, and the row keeps one
// trailing control, its overflow menu, as the Administration lists do on a narrow panel (DEC-726). Reads the sources only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const view = source('components/TrackedArtistsView.tsx')
const css = source('app/music/music.css')
const narrow = css.slice(css.indexOf('@media (max-width: 759.98px)'), css.indexOf('@media (min-width: 760px)'))

test('the row draws its logos once beside the menu and once under the name, and keeps every action', () => {
  assert.match(view, /<PlatformLinks artist=\{artist\} className="music-artist-links-under" \/>/)
  assert.match(view, /<PlatformLinks artist=\{artist\} className="music-artist-links-beside" \/>/)
  assert.match(view, /label=\{`More actions for \$\{artist\.artist_name\}`\}/, 'the overflow menu stays on every row')
  assert.match(view, /Stop tracking/)
  assert.match(view, /<IdentityThumb src=\{artist\.image_url\} kind="artist" size=\{52\} \/>/, 'the artwork is kept')
  assert.match(view, /\{artist\.artist_name\}\s*<\/Link>/, 'the name still opens the artist page')
})

test('an artist without followers, genres and links has no empty line under the name', () => {
  assert.match(view, /const linked = STREAMING_PLATFORMS\.some\(\(platform\) => platform\.href\(artist\)\)/)
  assert.match(view, /meta=\{\(stats \|\| genres \|\| linked\) && \(/)
})

test('below 760px only the logos under the name show, and the row no longer wraps its actions onto a second line', () => {
  assert.match(narrow, /\.identity-row-actions > \.music-artist-links-beside \{ display: none; \}/)
  assert.match(narrow, /\.music-artist-links-under \{ display: flex;/)
  assert.doesNotMatch(narrow, /flex-wrap: wrap/)
  assert.match(css, /@media \(min-width: 760px\) \{\s*\.music-artist-grid \.music-artist-links-under \{ display: none; \}/, 'wider screens keep the logos beside the menu')
  // The logos keep the shared 44px control; nothing here shrinks them.
  assert.doesNotMatch(narrow, /platform-link[^{]*\{[^}]*(?:inline-size|block-size|width|height):/)
})
