// Release versions (remix, live, acoustic, edition): each kind matches its own kind only. Pure rules; no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const engine = await import('../../lib/apple-music-release.ts')
const SP = 'AAAAAAAAAAAAAAAAAAAA21'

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
