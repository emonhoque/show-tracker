// The artist link dialogs, checked at the source level (their Radix dialogs render in a portal, so what matters is what they
// ask the server and what they refuse to offer) plus the one list component that shows a matched artist.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const source = (path) => readFileSync(new URL(path, root), 'utf8')
const reactUrl = JSON.stringify(pathToFileURL(createRequire(import.meta.url).resolve('react')).href)
// The two pickers are transpiled for Node; the shared controls they draw are plain stand-ins (their own tests cover them).
const stubs = {
  '@/components/ui/badge': `import { createElement } from ${reactUrl}; export const Badge = ({ children }) => createElement('span', null, children)`,
  '@/components/ui/button': `import { createElement } from ${reactUrl}; export const Button = ({ children, asChild }) => (asChild ? children : createElement('button', null, children))`,
  '@/components/ui/input': 'export const Input = () => null',
  '@/components/ui/form': 'export const Field = ({ children }) => children',
  '@/components/AppleMusicIcon': 'export const AppleMusicIcon = () => null',
  'lucide-react': 'export const ExternalLink = () => null; export const Music2 = () => null',
}
const tsxModules = ['components/SpotifyArtistPicker.tsx', 'components/AppleMusicArtistPicker.tsx'].map((path) => new URL(path, root).href)
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!tsxModules.some((module) => decodeURIComponent(module) === decodeURIComponent(url))) return next(url, context)
    return transpileTsx(url)
  },
})
const { SpotifyCandidateList } = await import('../../components/SpotifyArtistPicker.tsx')
const { AppleCandidateList } = await import('../../components/AppleMusicArtistPicker.tsx')

test('the matched Spotify artist shows its name, genres, followers and who already holds it; followers are optional', () => {
  const candidate = { id: 'AAAAAAAAAAAAAAAAAAAAA1', name: 'Sully', genres: ['dubstep'], image_url: 'https://i.scdn.co/image/x', profile_url: 'https://open.spotify.com/artist/AAAAAAAAAAAAAAAAAAAAA1', followers: 12345, show_tracker: null }
  const withFollowers = renderToStaticMarkup(SpotifyCandidateList({ name: 'Sully', candidates: [candidate], value: candidate.id, groupName: 'g', legend: 'l', onChange: () => undefined }))
  assert.match(withFollowers, /Sully/)
  assert.match(withFollowers, /dubstep/)
  assert.match(withFollowers, /12,345 followers/)
  assert.match(withFollowers, /Same name/)
  const without = renderToStaticMarkup(SpotifyCandidateList({ name: 'Sully', candidates: [{ ...candidate, followers: undefined, genres: [] }], value: null, groupName: 'g', legend: 'l', onChange: () => undefined }))
  assert.match(without, /No genre listed/)
  assert.doesNotMatch(without, /followers/)
  const held = renderToStaticMarkup(SpotifyCandidateList({ name: 'Other', candidates: [{ ...candidate, show_tracker: { id: 'x', artist_name: 'COSTA', is_active: true } }], value: null, groupName: 'g', legend: 'l', onChange: () => undefined }))
  assert.match(held, /In Show Tracker as “COSTA”/)
})

test('the matched Apple Music artist is shown with its genre, a link to open it and who already holds it, and a held profile cannot be chosen', () => {
  const candidate = { id: '697833299', name: 'Phoebe Bridgers', genre: 'Alternative', profile_url: 'https://music.apple.com/us/artist/phoebe-bridgers/697833299', show_tracker: { id: 'other', artist_name: 'Another Artist' } }
  const html = renderToStaticMarkup(AppleCandidateList({ name: 'Phoebe', candidates: [candidate], value: null, groupName: 'g', legend: 'l', ownerId: 'mine', onChange: () => undefined }))
  assert.match(html, /Alternative/)
  assert.match(html, /Already linked to “Another Artist”/)
  assert.match(html, /disabled/)
  assert.match(html, /href="https:\/\/music\.apple\.com\/us\/artist\/phoebe-bridgers\/697833299"/)
})

test('the Spotify dialog can paste a link or ID, checks it with the server before saving, and offers removal only to whoever manages artists', () => {
  const dialog = source('components/ArtistSpotifyDialog.tsx')
  assert.match(dialog, /label: 'Paste link'/)
  assert.match(dialog, /parseSpotifyArtistInput\(pasted\)/, 'what was understood is shown at once, from the same parser the server uses')
  assert.match(dialog, /\/api\/artists\/\$\{artist\.id\}\/spotify\/preview/)
  assert.match(dialog, /submit\(\{ spotify_id: selected\.id \}, false\)/, 'what is saved is the ID the server returned for the preview')
  assert.match(dialog, /mayManage && <Button[\s\S]*?Remove Spotify link<\/Button>/, 'the removal button is for whoever manages artists')
  assert.match(dialog, /ConfirmDialog[\s\S]*Only the Spotify link is removed/, 'removal asks for confirmation and says what stays')
  assert.match(dialog, /\/api\/artists\/\$\{artist\.id\}\/spotify\/unlink/)
  assert.doesNotMatch(dialog, /open\.spotify\.com\/artist\/\$\{|fetch\(pasted|fetch\(`\$\{pasted/, 'the pasted text is never requested by the browser')
  assert.doesNotMatch(dialog, /is_active:\s*true|startTracking|\/tracking/, 'linking never turns tracking on')
})

test('the Apple Music dialog can paste a link or number, checks it with the server before saving, and keeps its removal confirmation', () => {
  const dialog = source('components/ArtistAppleMusicDialog.tsx')
  assert.match(dialog, /label: 'Paste link'/)
  assert.match(dialog, /parseAppleMusicArtistInput\(url\)/)
  assert.match(dialog, /\/api\/artists\/\$\{artist\.id\}\/apple-music\/preview/)
  assert.match(dialog, /pasted\.id === previewed\.id/, 'the saved link is the one that was previewed')
  assert.match(dialog, /Remove Apple Music link/)
  assert.match(dialog, /releases already stored/, 'the removal says that stored releases stay')
  assert.doesNotMatch(dialog, /startTracking|\/tracking|is_active/, 'the dialog never touches release tracking')
})

test('the member-visible Spotify link surfaces keep working for members, and removal never appears outside the dialog', () => {
  const edit = source('components/EntityDialogs.tsx')
  assert.match(edit, /<StreamingProfiles/, 'Edit artist opens the Streaming profiles section (WS-G), whose Spotify row opens that step for any member')
  assert.match(source('components/artists/StreamingProfiles.tsx'), /<ArtistSpotifyPanel/)
  assert.doesNotMatch(edit + source('components/ArtistDetail.tsx') + source('components/artists/ArtistManagement.tsx'), /spotify\/unlink/, 'the unlink route is called from one place')
})

test('a service is a step inside the open window, not a window on top of it (DR-493)', () => {
  const list = source('components/artists/StreamingProfiles.tsx')
  assert.doesNotMatch(list, /<Artist(Spotify|AppleMusic|SoundCloud)Dialog/, 'the list and Edit artist open no second dialog')
  assert.match(list, /step \? \(\s*<StreamingServicePanel/, 'the chosen service takes the place of the list')
  assert.match(source('components/EntityDialogs.tsx'), /<form onSubmit=\{submit\} hidden=\{Boolean\(step\)\}>/, 'unsaved edits of the artist stay behind the step')
  assert.match(source('components/artists/ServiceWindow.tsx'), /aria-label="Back to streaming profiles"/)
  for (const sheet of ['components/spotify-picker.css', 'components/apple-music-picker.css']) {
    assert.doesNotMatch(source(sheet), /candidate \{[^}]*minmax\(0, 1fr\) auto/, `${sheet}: the name has the whole width of the card`)
  }
})
