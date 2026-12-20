// The pasted Spotify and Apple Music artist references: what is read out of a link, a URI or a bare ID, and what is refused.
// Pure functions, no network. The point of the hostile cases: only a plain identifier ever leaves this module.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { parseSpotifyArtistInput, parseAppleMusicArtistInput } = await import('../../lib/artist-link-input.ts')

const ID = '4Z8W4fKeB5YxbusRsdQVPb'
const accepted = (input) => { const r = parseSpotifyArtistInput(input); assert.equal(r.ok, true, `${input}: ${r.error}`); return r.id }
const refused = (input) => { const r = parseSpotifyArtistInput(input); assert.equal(r.ok, false, `${JSON.stringify(input)} was accepted`); assert.ok(r.error.length > 10); return r.error }

test('spotify: the artist ID is read from every supported form', () => {
  for (const input of [
    ID,
    `  ${ID}\n`,
    `https://open.spotify.com/artist/${ID}`,
    `https://open.spotify.com/artist/${ID}/`,
    `https://open.spotify.com/artist/${ID}?si=0123456789abcdef`,
    `https://open.spotify.com/artist/${ID}?si=abc&utm_source=copy-link#top`,
    `https://open.spotify.com/intl-de/artist/${ID}`,
    `https://open.spotify.com/intl-pt-br/artist/${ID}?si=x`,
    `https://OPEN.SPOTIFY.COM/artist/${ID}`,
    `spotify:artist:${ID}`,
    `SPOTIFY:ARTIST:${ID}`,
  ]) assert.equal(accepted(input), ID, input)
})

test('spotify: other Spotify pages name what they are and are never accepted as artists', () => {
  assert.match(refused(`https://open.spotify.com/album/${ID}`), /album/)
  assert.match(refused(`https://open.spotify.com/track/${ID}`), /song/)
  assert.match(refused(`https://open.spotify.com/playlist/${ID}`), /playlist/)
  assert.match(refused(`https://open.spotify.com/intl-fr/user/${ID}`), /user/)
  assert.match(refused(`spotify:album:${ID}`), /album/)
  assert.match(refused(`spotify:playlist:${ID}`), /playlist/)
  assert.match(refused('https://open.spotify.com/'), /artist/i)
  assert.match(refused('https://open.spotify.com/search/phoebe'), /artist/i)
})

test('spotify: hostile, ambiguous and malformed input is refused, and never yields an ID from a lookalike address', () => {
  for (const input of [
    `https://open.spotify.com.evil.example/artist/${ID}`,
    `https://evil.example/open.spotify.com/artist/${ID}`,
    `https://evil.example/artist/${ID}`,
    `https://open.spotify.com@evil.example/artist/${ID}`,
    `https://user:pass@open.spotify.com/artist/${ID}`,
    `https://open.spotify.com:8443/artist/${ID}`,
    `http://open.spotify.com/artist/${ID}`,
    `ftp://open.spotify.com/artist/${ID}`,
    `javascript:alert(1)//open.spotify.com/artist/${ID}`,
    `data:text/html,<a href="https://open.spotify.com/artist/${ID}">`,
    `//open.spotify.com/artist/${ID}`,
    `open.spotify.com/artist/${ID}`,
    `https://open.spotify.com/artist/${ID}/extra`,
    `https://open.spotify.com/artist/${ID}/..`,
    `https://open.spotify.com/%61rtist/${ID}`,
    `https://open.spotify.com/intl-xx-yy-zz/artist/${ID}`,
    `https://open.spotify.com/artist/${ID}x`,
    `https://open.spotify.com/artist/${ID.slice(1)}`,
    `https://open.spotify.com/artist/${ID.slice(0, 21)}-`,
    `https://оpen.spotify.com/artist/${ID}`,
    `https://open.spotify.com/artist/${ID}\nhttps://evil.example`,
    `${ID} ${ID}`,
    `${ID}${ID}`,
    `spotify:artist:${ID}:extra`,
    `spotify:artist:${ID.slice(1)}`,
    `spotify:artist:${ID}\u0000`,
    `https://spotify.link/abc123`,
    `https://spoti.fi/abc123`,
    `https://music.apple.com/us/artist/x/12345`,
    `x`.repeat(501),
    `https://open.spotify.com/artist/${ID}?${'a'.repeat(500)}`,
    '', '   ', '\n',
    null, undefined, 5, {}, [], [ID], true,
  ]) refused(input)
})

test('spotify: a shortened link and an Apple Music link get a message that says what to do', () => {
  assert.match(refused('https://spotify.link/abc123'), /shortened|full link/i)
  assert.match(refused('https://music.apple.com/us/artist/x/12345'), /Apple Music/)
})

test('apple music: the artist number and storefront are read from a link or a bare number', () => {
  const ok = (input) => { const r = parseAppleMusicArtistInput(input); assert.equal(r.ok, true, `${input}: ${r.error}`); return [r.id, r.storefront] }
  assert.deepEqual(ok('697833299'), ['697833299', 'us'])
  assert.deepEqual(ok('  697833299 '), ['697833299', 'us'])
  assert.deepEqual(ok('https://music.apple.com/us/artist/phoebe-bridgers/697833299'), ['697833299', 'us'])
  assert.deepEqual(ok('https://music.apple.com/gb/artist/phoebe-bridgers/697833299?l=en&uo=4#x'), ['697833299', 'gb'])
  assert.deepEqual(ok('https://music.apple.com/JP/artist/697833299'), ['697833299', 'jp'])
})

test('apple music: albums, other hosts, lookalikes, odd numbers and non-text are refused', () => {
  for (const input of [
    'https://music.apple.com/us/album/x/1537676681',
    'https://music.apple.com/us/artist/x/abc',
    'https://music.apple.com.evil.example/us/artist/x/1',
    'https://evil.example/music.apple.com/us/artist/x/1',
    'https://music.apple.com@evil.example/us/artist/x/1',
    'https://u:p@music.apple.com/us/artist/x/1',
    'https://music.apple.com:444/us/artist/x/1',
    'http://music.apple.com/us/artist/x/1',
    'https://music.apple.com/us/artist/x/1/extra',
    'https://music.apple.com/usa/artist/x/1',
    'https://apple.co/abc',
    'https://itunes.apple.com/us/artist/x/id1',
    'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
    'spotify:artist:4Z8W4fKeB5YxbusRsdQVPb',
    '0', '012345', '1234567890123456', '12 34', '1e5', '-5', '0x10', '１２３４',
    'x'.repeat(501), '', '  ',
    null, undefined, 12345, {}, ['1'],
  ]) {
    const r = parseAppleMusicArtistInput(input)
    assert.equal(r.ok, false, `${JSON.stringify(input)} was accepted`)
    assert.ok(r.error.length > 10)
  }
  assert.match(parseAppleMusicArtistInput('https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb').error, /Spotify/)
})
