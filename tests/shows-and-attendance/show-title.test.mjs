// The naming convention of show titles (FT-0371): what gets a suggestion, and above all what does not. Every name here is made up.
// Pure functions; no network, no Supabase.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { suggestShowTitle, titleLineup } = await import('../../lib/show-title.ts')

/** "Aurora Vale; Kestrel; -Tin Lantern; Lumenn Drift=Lumen Drift": headliners, "-" for support, "=" for the linked artist's own name. */
const lineup = (text) => titleLineup(text.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
  const support = part.startsWith('-')
  const [artist, linked] = part.replace(/^-/, '').split('=')
  return { artist, position: support ? 'Support' : 'Headliner', artist_id: 'linked', ...(linked ? { artist_name: linked } : {}) }
}))
const suggest = (title, acts = '', groupType = null) => suggestShowTitle({ title, lineup: lineup(acts), groupType })

const SUGGESTED = [
  ['a colon between artist and tour', [
    ['Aurora Vale - Prism Tour', 'Aurora Vale', 'Aurora Vale: Prism Tour'],
    ['Aurora Vale – Prism Tour 2027', 'Aurora Vale', 'Aurora Vale: Prism Tour 2027'],
    ['Aurora Vale | Prism Tour', 'Aurora Vale', 'Aurora Vale: Prism Tour'],
    ['Aurora Vale Prism Tour', 'Aurora Vale; -Kestrel', 'Aurora Vale: Prism Tour'],
    ['Aurora Vale :Prism', 'Aurora Vale', 'Aurora Vale: Prism'],
    ['Aurora Vale:Prism Tour', 'Aurora Vale', 'Aurora Vale: Prism Tour'],
    ['Aurora Vale - Prism Tour', '', 'Aurora Vale: Prism Tour'],
  ]],
  ['"presents" in front of a clear tour name', [
    ['Aurora Vale presents Prism Tour', 'Aurora Vale', 'Aurora Vale: Prism Tour'],
    ['Aurora Vale Presents: Prism Tour', 'Aurora Vale', 'Aurora Vale: Prism Tour'],
    ['Aurora Vale & Kestrel present Echo Tour', 'Aurora Vale; Kestrel', 'Aurora Vale & Kestrel: Echo Tour'],
  ]],
  ['a tour without its artist', [
    ['Prism Tour', 'Aurora Vale; -Kestrel', 'Aurora Vale: Prism Tour'],
    ['Echo Tour', 'Aurora Vale; Kestrel', 'Aurora Vale & Kestrel: Echo Tour'],
    ['Echo Tour 2027 - Night 2', 'Kestrel', 'Kestrel: Echo Tour 2027 (Night 2)'],
  ]],
  ['a tour with a number, a part or an edition', [
    ['Prism Tour 2.0', 'Aurora Vale', 'Aurora Vale: Prism Tour 2.0'],
    ['Prism Tour II', 'Aurora Vale', 'Aurora Vale: Prism Tour II'],
    ['Prism Tour 2', 'Aurora Vale', 'Aurora Vale: Prism Tour 2'],
    ['Prism Tour Part 2', 'Aurora Vale', 'Aurora Vale: Prism Tour Part 2'],
    ['Prism Tour, Pt. Two', 'Aurora Vale', 'Aurora Vale: Prism Tour, Pt. Two'],
    ['Prism Tour Vol. 3', 'Aurora Vale; Kestrel', 'Aurora Vale & Kestrel: Prism Tour Vol. 3'],
    ['Prism Tour (Deluxe Edition)', 'Aurora Vale', 'Aurora Vale: Prism Tour (Deluxe Edition)'],
    ['Prism Tour Extended Edition', 'Aurora Vale', 'Aurora Vale: Prism Tour Extended Edition'],
    ['Prism Tour 2.0 2027', 'Aurora Vale', 'Aurora Vale: Prism Tour 2.0 2027'],
    ['Prism Tour 2027 Part 2', 'Aurora Vale', 'Aurora Vale: Prism Tour 2027 Part 2'],
    ['Aurora Vale - Prism Tour 2.0', 'Aurora Vale', 'Aurora Vale: Prism Tour 2.0'],
    ['Aurora Vale Prism Tour II', 'Aurora Vale', 'Aurora Vale: Prism Tour II'],
    ['Prism Tour 2.0 - Night Two', 'Aurora Vale', 'Aurora Vale: Prism Tour 2.0 (Night 2)'],
    ['Prism Tour 2.0 Night 2', 'Aurora Vale', 'Aurora Vale: Prism Tour 2.0 (Night 2)'],
    ['Prism 2.0 Tour', 'Aurora Vale', 'Aurora Vale: Prism 2.0 Tour'],
  ]],
  ['several artists', [
    ['Aurora Vale, Kestrel', 'Aurora Vale; Kestrel', 'Aurora Vale & Kestrel'],
    ['Aurora Vale + Kestrel: Echo Tour', 'Aurora Vale; Kestrel', 'Aurora Vale & Kestrel: Echo Tour'],
    ['Aurora Vale, Kestrel and Tin Lantern', 'Aurora Vale; Kestrel; Tin Lantern', 'Aurora Vale, Kestrel & Tin Lantern'],
    ['Kestrel x Aurora Vale - Echo Tour', 'Aurora Vale; Kestrel', 'Kestrel x Aurora Vale: Echo Tour'],
  ]],
  ['night and day', [
    ['Kestrel: Echo Tour - Night Two', 'Kestrel', 'Kestrel: Echo Tour (Night 2)'],
    ['Kestrel: Echo Tour Night 2', 'Kestrel', 'Kestrel: Echo Tour (Night 2)'],
    ['Kestrel: Echo Tour [Night 2]', 'Kestrel', 'Kestrel: Echo Tour (Night 2)'],
    ['Kestrel Night 1', 'Kestrel', 'Kestrel (Night 1)'],
    ['Kestrel - Echo Tour (Day One)', 'Kestrel', 'Kestrel: Echo Tour (Day 1)'],
    ['Harbor Fields 2027 - Day 2', '', 'Harbor Fields 2027 (Day 2)', 'festival'],
    ['Harbor Fields 2027 Day 2', 'Aurora Vale; Kestrel', 'Harbor Fields 2027 (Day 2)', 'festival'],
  ]],
  ['the linked artist\'s own name', [
    ['Aurroa Vale', 'Aurora Vale', 'Aurora Vale'],
    ['Aurora Vael: Prism Tour', 'Aurora Vale', 'Aurora Vale: Prism Tour'],
    ['Lumenn Drift (Night 2)', 'Lumenn Drift=Lumen Drift', 'Lumen Drift (Night 2)'],
  ]],
]
for (const [name, rows] of SUGGESTED) {
  test(`suggested: ${name}`, () => {
    for (const [title, acts, expected, group] of rows) {
      assert.equal(suggest(title, acts, group), expected, title)
      assert.equal(suggest(expected, acts, group), null, `${expected}: a suggestion is itself correct`)
    }
  })
}

const SILENT = [
  ['titles that follow the convention', [
    ['Aurora Vale', 'Aurora Vale'], ['Aurora Vale: Prism Tour', 'Aurora Vale'], ['Aurora Vale: Prism', 'Aurora Vale'],
    ['Aurora Vale: Prism Tour (Night 1)', 'Aurora Vale'], ['Aurora Vale & Kestrel: ECHO TOUR', 'Aurora Vale; Kestrel'],
    ['Aurora Vale, Kestrel & Tin Lantern', 'Aurora Vale; Kestrel; Tin Lantern'], ['Aurora Vale b2b Kestrel', 'Aurora Vale; Kestrel'],
    ['Aurora Vale B2B Kestrel: Echo Tour', 'Aurora Vale; Kestrel'], ['Harbor Fields 2027 (Day 2)', 'Aurora Vale; Kestrel', 'festival'],
  ]],
  ['upper and lower case, accents and outer spaces', [
    ['AURORA VALE', 'Aurora Vale'], ['aurora vale: prism tour', 'Aurora Vale'], ['Aurora Vale (night 1)', 'Aurora Vale'],
    ['Áurora Vale', 'Aurora Vale'], ['  Aurora  Vale ', 'Aurora Vale'],
  ]],
  ['events with a name of their own', [
    ['Harbor Fields', 'Aurora Vale; Kestrel'], ['Stay Afloat NYC 2027', 'Aurora Vale'], ['New Year\'s Eve', 'Kestrel'],
    ['Aurora Vale presents Prism', 'Aurora Vale'], ['Aurora Vale presents: Night Garden', 'Aurora Vale'],
    ['Night Garden presents Kestrel', 'Kestrel'], ['Night Garden presents Echo Tour', 'Kestrel'],
    ['Harbor Fields - Prism Tour', '', 'festival'], ['Aurora Vale - Prism Tour', 'Aurora Vale', 'festival'],
  ]],
  ['titles that can be read in more than one way', [
    ['Aurora Vale Harbor Hall', 'Aurora Vale'], ['Aurora Vale - Harbor Hall', 'Aurora Vale'], ['Aurora Vale Open To Close', 'Aurora Vale'],
    ['Aurora Vale - Harbor Hall - Prism Tour', 'Aurora Vale'], ['Aurora Vale presents Kestrel Echo Tour', 'Aurora Vale; -Kestrel'],
    ['Aurora Vale with Kestrel Tour', 'Aurora Vale'], ['Aurora Vale vs Kestrel', 'Aurora Vale; Kestrel'],
    ['Aurora Vale & Friends Tour', 'Aurora Vale'], ['Aurora Vale\'s Prism Tour', 'Aurora Vale'], ['Aurora Vale Tour', 'Aurora Vale'],
    ['Vale World Tour', 'Aurora Vale'], ['Aurorra World Tour', 'Aurora Vale'], ['Tin Lantern Tour', 'Aurora Vale; -Tin Lantern'], ['Tour', 'Aurora Vale'],
    ['Echo Tour', 'Aurora Vale; Kestrel; Tin Lantern; Lumen Drift'], ['Echo Tour', ''], ['Aurora Vale: Day One', 'Aurora Vale'],
    ['Harbor Night 2', 'Aurora Vale'], ['Harbor Fields - Saturday', '', 'festival'],
  ]],
  ['numbers that do not make it a tour with a name, or say something else', [
    ['Aurora Vale: Prism Tour 2.0', 'Aurora Vale'], ['Aurora Vale Tour 2.0', 'Aurora Vale'], ['Aurora Vale - Tour 2', 'Aurora Vale'],
    ['Tour II', 'Aurora Vale'], ['Tour Part 2', 'Aurora Vale'], ['Prism 2.0', 'Aurora Vale'], ['Prism Part 2', 'Aurora Vale'],
    ['Prism Tour: Part 2', 'Aurora Vale'], ['Prism Tour - Part 2', 'Aurora Vale'], ['Prism Tour 25', 'Aurora Vale'], ['Prism Tour 10,000', 'Aurora Vale'],
    ['Prism Tour (Acoustic)', 'Aurora Vale'], ['Prism Tour (Harbor Hall)', 'Aurora Vale'], ['Prism Tour Afterparty', 'Aurora Vale'],
    ['Prism Tour Kickoff 2', 'Aurora Vale'], ['Tin Lantern Tour 2.0', 'Aurora Vale; -Tin Lantern'], ['Vale World Tour II', 'Aurora Vale'],
    ['Prism Tour 2.0', 'Aurora Vale; Kestrel; Tin Lantern; Lumen Drift'], ['Prism Tour 2.0', ''],
  ]],
  ['names of artists that only look alike, or that are the title', [
    ['Kestral', 'Tin Lantern'], ['Tycoh', 'Tycho'], ['Saturday Night 2', 'Saturday Night 2'], ['Glass Tour', 'Glass Tour'],
    ['Aurora Hill', 'Aurora Vale'], ['Aurora Vale - Prism', ''], ['Kestrel, Lumen Drift', 'Kestrel; -Lumen Drift'],
  ]],
  ['nothing to say it about', [['', 'Aurora Vale'], ['   ', ''], ['Aurora Vale', '']]],
]
for (const [name, rows] of SILENT) {
  test(`not suggested: ${name}`, () => {
    for (const [title, acts, group] of rows) assert.equal(suggest(title, acts, group), null, `${title} (${acts})`)
  })
}

test('an artist that is not linked never corrects a spelling', () => {
  const entry = { artist: 'Aurora Vale', position: 'Headliner' }
  assert.equal(suggestShowTitle({ title: 'Aurora Vael', lineup: titleLineup([entry]) }), null)
  assert.equal(suggestShowTitle({ title: 'Aurora Vael', lineup: titleLineup([{ ...entry, artist_id: 'linked' }]) }), 'Aurora Vale')
})

test('a suggestion always fits the title field, and long or odd input is answered at once', () => {
  const long = `${'Prism '.repeat(14)}Tour`
  assert.ok(long.length <= 100)
  assert.equal(suggest(long, 'Aurora Vale and the Extraordinary Harbor Hall Orchestra'), null)
  const started = performance.now()
  for (const title of ['- '.repeat(50), ' '.repeat(100), '('.repeat(100), 'a '.repeat(50), 'night '.repeat(16), ': '.repeat(50)]) suggest(title, 'Aurora Vale; Kestrel; a')
  assert.ok(performance.now() - started < 500)
})

test('advice only: nothing that saves a show knows the rules', () => {
  const root = new URL('../../', import.meta.url)
  const users = ['app', 'components', 'lib'].flatMap((folder) => readdirSync(new URL(folder, root), { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && /\.tsx?$/.test(file.name))
    .map((file) => `${file.parentPath}/${file.name}`.replaceAll('\\', '/'))
    .filter((file) => !file.endsWith('lib/show-title.ts') && readFileSync(file, 'utf8').includes('@/lib/show-title')))
  assert.deepEqual(users.map((file) => file.split('/').at(-1)), ['TitleSuggestion.tsx'])
})
