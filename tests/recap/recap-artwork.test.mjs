// Recap artwork (MAINT-08.4): what a layout is given, what each style prints and where, how many flyers are loaded,
// and what the export dialog does. Layouts run against a recording canvas with deliberately wide metrics. All data is
// synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { act, createElement } from 'react'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { recorder } from '../helpers/ui/canvas-recorder.mjs'

const root = new URL('../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  '@/components/PressLink': `import { createElement } from ${reactUrl}
    export default function Link({ href, children }) { return createElement('a', { href: String(href) }, children) }`,
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt }) { return createElement('img', { src: String(src), alt }) }`,
  'next/navigation': `export function usePathname() { return '/profile/recap' }`,
  // The dialog's drawing is replaced; the real module is loaded by URL below.
  '@/lib/artwork/recap/create': `
    export const EMPTY_ASSETS = { flyers: [], palette: null, failed: 0, stopped: false }
    export const loadRecapAssets = (...args) => globalThis.recapArtworkTest.assets(...args)
    export const createRecapImage = (...args) => globalThis.recapArtworkTest.create(...args)
    export const drawRecapThumbnail = async (target, style) => { globalThis.recapArtworkTest.thumbnails.push(style) }`,
}
const withExtension = (url) => {
  for (const extension of ['.tsx', '.ts', '/index.ts']) if (existsSync(fileURLToPath(url + extension))) return url + extension
  return url
}
const inRepo = (url) => url.startsWith(root.href) && !url.includes('/node_modules/')
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) return next(withExtension(new URL(specifier.slice(2), root).href), context)
    if (specifier.startsWith('.') && context.parentURL && inRepo(context.parentURL) && !/[.](?:[mc]?[jt]sx?)$/.test(specifier)) {
      return next(withExtension(new URL(specifier, context.parentURL).href), context)
    }
    return next(specifier, context)
  },
  load: (url, context, next) => (inRepo(url) && /[.]tsx?$/.test(url) ? transpileTsx(url, { es2022: true }) : next(url, context)),
})

const load = (path) => import(new URL(path, root).href)
const { buildRecap, buildLifetimeRecap } = await load('lib/recap-stats.ts')
const { blobHostForStore, TRUSTED_BLOB_STORE_IDS } = await load('lib/blob-store.ts')
const { ARTWORK_FORMATS } = await load('lib/artwork/formats.ts')
const { themeRegistry } = await load('lib/theme-registry.ts')
const { RECAP_COLORS } = await load('lib/artwork/recap/colors.ts')
const { recapArtworkInput } = await load('lib/artwork/recap/input.ts')
const { renderRecap, unavailable, recapFileName, recapStyles } = await load('lib/artwork/recap/render.ts')
const { balanceByYear, gatherFlyers, spread, WALL_CAP, WALL_POOL } = await load('lib/artwork/recap/flyers.ts')
const { markedFrom, stepsOf } = await load('lib/artwork/recap/festival-lineup.ts')
const { wallCaption } = await load('lib/artwork/recap/poster-wall.ts')
const { automaticWall, chosenPool, hangPoster, included, keepPosters, keptPosters, movePoster, readKeptPosters, showAllPosters, startSelection, togglePoster, wallPositions } = await load('lib/artwork/recap/selection.ts')

// ---- Synthetic years -----------------------------------------------------------------------------------------------

const ME = '10000000-0000-4000-8000-000000000001'
const OTHER = '10000000-0000-4000-8000-000000000002'
const NOW = new Date('2026-12-06T18:00:00Z')
const poster = (n) => `https://${blobHostForStore(TRUSTED_BLOB_STORE_IDS[0])}/posters/synthetic-${n}.jpg`
const id = (prefix, n) => `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const act_ = (n) => `Act ${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + ((n / 26) | 0) % 26)} ${n}`

/** `lineups[i]` is show i's billed names (or `{ name, artist }` for an identity); every show is attended by two members. */
function year(lineups, { posters = true, venue = (i) => `Hall ${i % 3}`, when = 2025, identities = [], billing = () => 'Headliner' } = {}) {
  const shows = lineups.map((_, i) => ({
    id: id('2', i), title: `PRIVATE-TITLE ${i}`, venue: venue(i), city: 'Boston', venue_id: null, show_artists: [],
    date_time: new Date(Date.UTC(when, i % 12, 1 + (i % 27), 23)).toISOString(), poster_url: posters ? poster(i) : null,
    rsvps: [{ user_id: ME, name: null, status: 'going' }, { user_id: OTHER, name: null, status: 'going' }],
  }))
  return buildRecap({
    year: when, viewerId: ME, now: NOW, shows,
    lineup: lineups.flatMap((names, i) => names.map((entry, slot) => ({
      show_id: shows[i].id, slot, billed_name: entry.name ?? entry, billing: billing(slot, i), artist_id: entry.artist ?? null,
    }))),
    artists: new Map(identities.map((artist) => [artist.id, artist])), venues: new Map(),
    members: new Map([[ME, { display_name: 'Avery' }], [OTHER, { display_name: 'PRIVATE-FRIEND' }]]),
  })
}

const usual = (slot) => (slot === 0 ? 'Headliner' : slot < 3 ? 'Support' : 'Local')
const YEARS = {
  typical: year(Array.from({ length: 24 }, (_, i) => ['Vela', i % 4 ? act_(i) : 'Koi', i % 6 ? act_(i + 40) : 'Pallas', act_(i + 80)])),
  huge: year(Array.from({ length: 160 }, (_, i) => [i % 5 ? act_(i) : 'Vela', act_(i + 200), act_(i + 400)])),
  one: year([['Koi']]),
  long: year([['The Unreasonably Long Orchestra of the Northern Hemisphere and Their Occasional Friends'], ['Antidisestablishmentarianismophonicsoundsystem'], ['Åsa & 東京']],
    { venue: () => 'The Grand Metropolitan Performing Arts Pavilion and Waterfront Amphitheatre at Union Wharf' }),
  unlisted: year([[], []], { venue: () => 'TBA' }),
  // One act seen four times and seven seen twice: the second group is wider than any list.
  partial: year(Array.from({ length: 14 }, (_, i) => [...(i < 4 ? ['Vela'] : []), act_(i % 7)]), { venue: (i) => `Room ${i}` }),
  // Forty-eight acts all seen twice, and twelve venues all visited twice.
  tied: year(Array.from({ length: 24 }, (_, i) => Array.from({ length: i < 12 ? 4 : 0 }, (_, n) => act_(i * 4 + n))
    .concat(Array.from({ length: i >= 12 ? 4 : 0 }, (_, n) => act_((i - 12) * 4 + n)))), { venue: (i) => `Room ${i % 12}` }),
  venueTie: year(Array.from({ length: 9 }, (_, i) => ['Vela', act_(i)]), { venue: (i) => ['The Palladium', 'Big Night Live', 'Roadrunner'][i % 3] }),
  // Four venues tied, as on the README's synthetic data: the second line runs up to the brand.
  wideVenueTie: year(Array.from({ length: 8 }, (_, i) => ['Vela', act_(i)]),
    { venue: (i) => ['Harborline Hall', 'Echo Warehouse', 'The Lantern Room', 'Riverside Pavilion'][i % 4] }),
  longVenueTie: year(Array.from({ length: 8 }, (_, i) => ['Vela', act_(i)]),
    { venue: (i) => `The Grand Metropolitan Performing Arts Pavilion Number ${i % 4} at Union Wharf` }),
  // Same display name, different artists: two identities with notes, then an identity and an unresolved billing.
  twins: year([
    [{ name: 'Echo', artist: id('4', 1) }, { name: 'DJ Nova', artist: id('4', 3) }],
    [{ name: 'Echo', artist: id('4', 2) }, 'dj nova'],
  ], { identities: [
    { id: id('4', 1), artist_name: 'Echo', disambiguation: 'Boston band', image_url: null },
    { id: id('4', 2), artist_name: 'Echo', disambiguation: 'DJ', image_url: null },
    { id: id('4', 3), artist_name: 'DJ Nova', disambiguation: null, image_url: null },
  ] }),
  // Real bills: one headliner, support after it, now and then a local opener.
  billed: year(Array.from({ length: 12 }, (_, i) => ['Vela', act_(i), act_(i % 5 + 20), act_(i + 40)].slice(i % 3 ? 1 : 0)), { billing: usual }),
  dense: year(Array.from({ length: 90 }, (_, i) => [act_(i % 60), act_(i + 200), act_(i % 25 + 400), act_(i + 600)]), { billing: usual }),
  current: year(Array.from({ length: 30 }, (_, i) => ['Vela', act_(i)]), { when: 2026 }),
}
const inputFor = (recap, extra = {}) => recapArtworkInput(recap, { displayName: 'Avery', includeName: true, now: NOW, ...extra })

const SHAPES = [[1080, 1350], [1200, 1800], [1920, 1080], [1400, 1400], [240, 340], [2400, 860]]
const wallFlyers = (input, count = 20) => input.flyers.slice(0, count).map((flyer, i) => {
  const [width, height] = SHAPES[(i * 5) % SHAPES.length]
  return { image: { index: i }, width, height, shows: flyer.shows }
})

function draw(input, style, formatId, flyers = wallFlyers(input), colors = undefined, chosen = false) {
  const surface = recorder()
  const report = renderRecap(surface.pen, style, input, formatId, { flyers, chosen }, colors)
  return { ...surface, report, words: surface.texts.map((item) => item.text), joined: surface.texts.map((item) => item.text).join(' ') }
}
const MARK_CLEARANCE = 32
const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5

// ---- Input and privacy ----------------------------------------------------------------------------------------------

test('input: an allow-list with no other member, title, id, rank, spending or badge', () => {
  const recap = year([['Vela', 'Koi'], ['Vela']])
  const input = inputFor({ ...recap, spending: 'PRIVATE-AMOUNT', personal: { ...recap.personal, secret: 'PRIVATE-BADGE' } })
  assert.deepEqual(Object.keys(input).sort(), ['complete', 'festivalBill', 'flyers', 'lineup', 'monthly', 'monthsCovered', 'name', 'shows',
    'showsWithFlyer', 'through', 'topVenues', 'totals', 'year'])
  for (const artist of input.lineup) assert.deepEqual(Object.keys(artist).sort(), ['count', 'name'])
  for (const artist of input.festivalBill) assert.deepEqual(Object.keys(artist).sort(), ['billing', 'count', 'name'])
  for (const flyer of input.flyers) assert.deepEqual(Object.keys(flyer).sort(), ['shows', 'url'])
  assert.doesNotMatch(JSON.stringify(input), /PRIVATE|0000-4000/)
})

test('input: figures are the Recap\'s unified totals without identity-linkage disclosures', () => {
  const recap = year([['Vela', 'Koi'], ['Vela']])
  assert.deepEqual(inputFor(recap).totals.map((stat) => [stat.value, stat.label]), [['2', 'shows'], ['2', 'artists'], ['2', 'venues']])
  const linked = { ...recap, personal: { ...recap.personal, artists: { ...recap.personal.artists, unique: { confirmed: 5, unresolvedNames: 3, total: 8 } } } }
  assert.deepEqual(inputFor(linked).totals[1], { value: '8', label: 'artists', note: '' })
  assert.deepEqual(inputFor(recap).monthly, recap.personal.monthlyCounts)
})

test('input: no export without attendance; only the first name is used, and it can be left out', () => {
  assert.equal(inputFor(year([])), null)
  assert.equal(inputFor(YEARS.one).name, 'Avery')
  assert.equal(inputFor(YEARS.one, { includeName: false }).name, null)
  const named = (displayName) => inputFor(YEARS.one, { displayName }).name
  assert.deepEqual(['Rowan Ellis', '  Rowan \t Ellis  ', 'Rowan\u00a0Ellis', 'Cher', 'Mary-Jane Watson'].map(named),
    ['Rowan', 'Rowan', 'Rowan', 'Cher', 'Mary-Jane'])
  assert.deepEqual(['someone@example.com', 'Rowan someone@example.com', '   '].map(named), [null, null, null])
})

// ---- Layouts -------------------------------------------------------------------------------------------------------

test('every style and size keeps its text on the page, inside the safe areas, and off other text and flyers', () => {
  for (const [name, recap] of Object.entries(YEARS).flatMap(([key, value]) => [[key, value], [`${key} with rank`, value]])) {
    // FT-0313: every recap is also drawn with the member's own rank, which adds one line to each masthead.
    const input = inputFor(recap, { includeRank: name.endsWith('with rank') })
    for (const style of ['wall', 'numbers', 'lineup']) {
      if (unavailable(style, input, wallFlyers(input).length)) continue
      for (const format of ARTWORK_FORMATS) {
        const at = `${name} ${style} ${format.id}`
        const { texts, images, marks } = draw(input, style, format.id)
        assert.ok(texts.length, at)
        for (const item of texts) {
          assert.ok(item.left >= 0 && item.right <= format.width, `${at}: "${item.text}" leaves the page`)
          assert.ok(item.top >= format.safeTop - 2 && item.bottom <= format.height - format.safeBottom + 2, `${at}: "${item.text}" leaves the safe area`)
          assert.ok(item.size >= 22, `${at}: "${item.text}" is ${item.size}px`)
          for (const image of images) assert.ok(!overlaps(item, image), `${at}: "${item.text}" is over a flyer`)
        }
        texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `${at}: "${a.text}" meets "${b.text}"`)))
        assert.equal(marks.length, 1, `${at}: one Tally mark`)
        for (const mark of marks) {
          assert.ok(mark.left >= 0 && mark.right <= format.width, `${at}: the mark leaves the page`)
          assert.ok(mark.top >= format.safeTop - 2 && mark.bottom <= format.height - format.safeBottom + 2, `${at}: the mark leaves the safe area`)
          for (const item of texts) assert.ok(!overlaps(mark, item), `${at}: the mark meets "${item.text}"`)
          // The mark takes room the name used to leave free: text beside it keeps a clear gap, not just no overlap.
          const clear = { ...mark, left: mark.left - MARK_CLEARANCE }
          for (const item of texts) assert.ok(!overlaps(clear, item), `${at}: "${item.text}" crowds the mark`)
          for (const image of images) assert.ok(!overlaps(mark, image), `${at}: the mark is over a flyer`)
        }
      }
    }
  }
})

test('the Tally mark is the only branding on every style and size: the name is never written (DEC-913)', () => {
  const input = inputFor(YEARS.one)
  for (const style of ['wall', 'numbers', 'lineup']) {
    if (unavailable(style, input, wallFlyers(input).length)) continue
    for (const format of ARTWORK_FORMATS) {
      const at = `${style} ${format.id}`
      const { texts, marks } = draw(input, style, format.id)
      assert.ok(!texts.some((item) => /show tracker/i.test(item.text)), `${at}: no name`)
      assert.equal(marks.length, 1, `${at}: one mark`)
      const [mark] = marks
      assert.equal(mark.strokes.length, 5, `${at}: four beams and the strike`)
      assert.ok(mark.strokes.every((s) => s.cap === 'round' && s.color === mark.strokes[0].color), `${at}: one colour, round caps`)
      if (style === 'lineup') assert.ok(Math.abs((mark.left + mark.right) / 2 - format.width / 2) < 0.01, `${at}: centred`)
      else assert.ok(mark.right < format.width - 40, `${at}: it keeps its margin`)
    }
  }
})

test('every style and size prints the first name only, or the generic heading without it', () => {
  for (const style of ['wall', 'numbers', 'lineup']) {
    for (const format of ARTWORK_FORMATS) {
      const named = draw(inputFor(YEARS.typical, { displayName: 'Rowan Ellis' }), style, format.id).joined
      assert.match(named, /rowan’s/i, `${style} ${format.id}`)
      assert.doesNotMatch(named, /ellis/i, `${style} ${format.id}`)
      const unnamed = draw(inputFor(YEARS.typical, { displayName: 'Rowan Ellis', includeName: false }), style, format.id).joined
      assert.doesNotMatch(unnamed, /rowan|ellis|’s/i, `${style} ${format.id}`)
      assert.match(unnamed, /\bmy\b/i, `${style} ${format.id}`)
    }
  }
})

test('the totals are named in full in every style and size, whatever the label', () => {
  const input = inputFor(YEARS.huge)
  assert.deepEqual(input.totals.map((stat) => stat.label), ['shows', 'artists', 'venues'])
  for (const style of ['wall', 'numbers', 'lineup']) {
    for (const format of ARTWORK_FORMATS) {
      const { joined } = draw(input, style, format.id)
      for (const { value, label } of input.totals) {
        assert.ok(joined.toLowerCase().includes(label), `${style} ${format.id}: "${label}" is cut off`)
        assert.ok(joined.includes(value), `${style} ${format.id}: ${value}`)
      }
    }
  }
})

test('Poster Wall: whole flyers at their own ratios, within the maximum for the size, with an honest caption', () => {
  const input = inputFor(YEARS.typical)
  for (const [format, cap] of Object.entries(WALL_CAP)) {
    const flyers = wallFlyers(input)
    const { images, report, joined } = draw(input, 'wall', format, flyers)
    assert.equal(images.length, Math.min(cap, flyers.length))
    assert.equal(report.showsShown, images.length)
    assert.match(joined, new RegExp(`${images.length} of 24 shows`))
    for (const box of images) {
      const flyer = flyers[box.image.index]
      const off = Math.abs(box.w / box.h / (flyer.width / flyer.height) - 1)
      // Edges are rounded to whole pixels.
      assert.ok(off <= 1.5 / Math.min(box.w, box.h), `a flyer was stretched: ${box.w}×${box.h} for ${flyer.width}×${flyer.height}`)
    }
    assert.equal(new Set(images.map((box) => box.image.index)).size, images.length)
    images.forEach((a, i) => images.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), 'flyers overlap')))
  }
  assert.deepEqual([[24, 8], [1, 1], [2, 2], [5, 5], [2, 1]].map(([shows, pictured]) => wallCaption({ shows }, pictured)),
    ['8 of 24 shows', '', 'Both shows', 'All 5 shows', '1 of 2 shows'])
  const none = inputFor(year([['Koi']], { posters: false }))
  assert.match(unavailable('wall', none, 0), /has a flyer/)
  assert.match(unavailable('wall', input, 0), /could not be loaded/)
})

const NO_RANK = /^=\d+$|^\d+=$/

test('Year in Numbers: every month is labelled, and no rank notation or "Next:" note is printed', () => {
  for (const format of ARTWORK_FORMATS) {
    const { words, joined } = draw(inputFor(YEARS.typical), 'numbers', format.id)
    for (const month of ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']) assert.ok(words.includes(month), `${format.id} ${month}`)
    assert.doesNotMatch(joined, /Next:/)
  }
  for (const recap of Object.values(YEARS)) {
    for (const style of ['numbers', 'lineup']) for (const format of ARTWORK_FORMATS) {
      if (unavailable(style, inputFor(recap), 1)) continue
      assert.deepEqual(draw(inputFor(recap), style, format.id).words.filter((word) => NO_RANK.test(word)), [])
    }
  }
})

test('Year in Numbers: the totals stand in one row across the page, at one size', () => {
  for (const recap of [YEARS.typical, YEARS.huge, YEARS.one]) for (const format of ARTWORK_FORMATS) {
    const input = inputFor(recap)
    const { texts } = draw(input, 'numbers', format.id)
    // The venue band at the foot can carry the same word.
    const labels = input.totals.map(({ label }) => texts.filter((item) => item.text === label.toUpperCase()).sort((a, b) => a.top - b.top)[0])
    const values = input.totals.map(({ value }, i) => texts.find((item) => item.text === value && Math.abs(item.left - labels[i].left) <= 5))
    assert.ok(values.every(Boolean), format.id)
    assert.equal(new Set(values.map((item) => item.size)).size, 1, format.id)
    assert.equal(new Set(labels.map((item) => Math.round(item.top))).size, 1, format.id)
    assert.ok(Math.max(values.at(-1).right, labels.at(-1).right) > format.width - 72, `${format.id}: the row ends at the margin`)
  }
})

test('Year in Numbers: a year of one or two shows sets every artist at one size, down to the foot of the page', () => {
  const few = year([['Vela', 'Koi', 'Pallas'], ['Vela', 'Lumen']])
  for (const format of ARTWORK_FORMATS) {
    const input = inputFor(few)
    const { texts, report, words } = draw(input, 'numbers', format.id)
    const names = input.lineup.map((artist) => texts.find((item) => item.text === artist.name.toUpperCase()))
    assert.deepEqual([report.artistsShown, report.artistsOmitted, new Set(names.map((item) => item.size)).size], [4, 0, 1], format.id)
    assert.ok(names[0].size > 60, `${format.id}: ${names[0].size}px`)
    assert.ok(words.includes('MOST SEEN FIRST'), format.id)
  }
  // Too many names for that keep the usual list, with the rest counted.
  const { report } = draw(inputFor(year([Array.from({ length: 60 }, (_, i) => act_(i))])), 'numbers', 'square')
  assert.ok(report.artistsShown > 0 && report.artistsShown + report.artistsOmitted === 60)
})

test('Year in Numbers: a group of equal counts is listed as far as it fits and the rest of it counted exactly', () => {
  const input = inputFor(YEARS.partial)
  assert.deepEqual(input.lineup.map((artist) => artist.count), [4, 2, 2, 2, 2, 2, 2, 2])
  for (const format of ARTWORK_FORMATS) {
    const { report, words, joined } = draw(input, 'numbers', format.id)
    const listed = input.lineup.filter((artist) => words.includes(artist.name))
    assert.deepEqual(listed, input.lineup.slice(0, report.artistsShown), `${format.id}: a prefix of the shared order`)
    assert.ok(report.artistsShown > 1, `${format.id}: the tied group is not dropped whole`)
    const rest = 8 - report.artistsShown
    assert.equal(report.artistsOmitted, rest, format.id)
    if (rest) assert.ok(joined.includes(`+${rest} more ${rest === 1 ? 'artist' : 'artists'} at 2 shows`), `${format.id}: ${joined}`)
    assert.ok(words.includes('MOST SEEN'), format.id)
  }
})

test('Year in Numbers: a first place too wide to list is named under one frequency heading, with the rest counted', () => {
  const input = inputFor(YEARS.tied)
  for (const format of ARTWORK_FORMATS) {
    const { report, words, joined } = draw(input, 'numbers', format.id)
    assert.ok(words.includes('MOST SEEN · 2 SHOWS EACH'), `${format.id}: ${joined}`)
    assert.equal(input.lineup.filter((artist) => words.includes(artist.name)).length, report.artistsShown)
    assert.equal(report.artistsShown + report.artistsOmitted, 48)
    assert.ok(report.artistsShown > 0, format.id)
    if (report.artistsOmitted) assert.ok(words.includes(`+${report.artistsOmitted} more artists`), `${format.id}: ${joined}`)
    assert.doesNotMatch(joined, /artists tied/i)
  }
})

test('Year in Numbers: tied venues are named, as many as fit, and the others counted', () => {
  for (const format of ARTWORK_FORMATS) {
    const three = draw(inputFor(YEARS.venueTie), 'numbers', format.id)
    assert.ok(three.words.includes('MOST VISITED · 3 VISITS EACH'), `${format.id}: ${three.joined}`)
    for (const name of ['The Palladium', 'Big Night Live', 'Roadrunner']) assert.ok(three.words.includes(name), `${format.id}: ${name}`)
    assert.doesNotMatch(three.joined, /more venue| \/ /i)

    for (const recap of [YEARS.tied, YEARS.longVenueTie]) {
      const input = inputFor(recap)
      const { joined } = draw(input, 'numbers', format.id)
      // A long name is set over several lines, so it is looked for in the running text ("Room 1" is not "Room 11").
      const named = input.topVenues.filter((venue) => new RegExp(`${venue.name}(?![0-9])`).test(joined)).length
      const rest = Number(/\+(\d+) more venues?/.exec(joined)?.[1] ?? 0)
      assert.equal(named + rest, input.topVenues.length, `${format.id}: ${joined}`)
      assert.ok(named > 0, `${format.id}: ${joined}`)
    }
  }
})

test('artwork keeps artists who share a display name apart, with their stored notes where there are any', () => {
  const input = inputFor(YEARS.twins)
  assert.deepEqual(input.lineup.map((artist) => artist.name).sort(), ['DJ Nova', 'Echo (Boston band)', 'Echo (DJ)', 'dj nova'])
  for (const format of ARTWORK_FORMATS) {
    const { report } = draw(input, 'lineup', format.id)
    assert.deepEqual([report.artistsShown, report.artistsOmitted], [4, 0])
  }
  assert.doesNotMatch(JSON.stringify(input), /linked|unresolved/i)
})

const BANDS = ['Headliner', 'Support', 'Local']
const bill = (...entries) => entries.map(([name, count, billing = 'Headliner']) => ({ name, count, billing }))
const LINEUP_YEARS = Object.entries(YEARS).filter(([, recap]) => inputFor(recap).lineup.length)

test('Festival Lineup: a higher billing is always larger, attendance sizes inside it, and equals share one size', () => {
  for (const [name, recap] of LINEUP_YEARS) {
    const input = inputFor(recap)
    for (const format of ARTWORK_FORMATS) {
      const at = `${name} ${format.id}`
      const { report } = draw(input, 'lineup', format.id)
      report.tiers.forEach((step, i) => {
        const above = report.tiers[i - 1]
        assert.ok(step.size >= 28, `${at}: ${step.size}px`)
        if (!above) return
        if (above.band === step.band) {
          assert.ok(above.low > step.high, `${at}: one number of times seen is split`)
          assert.ok(above.size >= step.size, `${at}: seen less, set larger`)
        } else {
          assert.ok(BANDS.indexOf(above.band) < BANDS.indexOf(step.band), `${at}: ${step.band} is above ${above.band}`)
          assert.ok(above.size > step.size, `${at}: ${step.band} is as large as ${above.band}`)
        }
      })
      // Everyone is printed or counted, and every billing keeps its place.
      assert.equal(report.artistsShown + report.artistsOmitted, input.festivalBill.length, at)
      assert.deepEqual([...new Set(report.tiers.map((step) => step.band))], BANDS.filter((band) => input.festivalBill.some((artist) => artist.billing === band)), at)
    }
  }
})

test('Festival Lineup: the highest billing of the period counts, and an artist without one is support', () => {
  const recap = year([['Vela', 'Koi', 'Pallas'], ['Koi', 'Vela', 'Pallas'], ['Koi', 'Vela', 'Pallas']],
    { billing: (slot, i) => (slot === 0 ? 'Headliner' : slot === 1 ? 'Support' : i === 1 ? 'Support' : 'Local') })
  assert.deepEqual(Object.fromEntries(inputFor(recap).festivalBill.map((artist) => [artist.name, artist.billing])), { Vela: 'Headliner', Koi: 'Headliner', Pallas: 'Support' })
  const none = { Headliner: 0, Support: 0, Local: 0 }
  const unknown = { ...recap, personal: { ...recap.personal, artists: { ...recap.personal.artists, ranking: recap.personal.artists.ranking.map((artist) => ({ ...artist, positions: none })) } } }
  assert.ok(inputFor(unknown).festivalBill.every((artist) => artist.billing === 'Support'))
})

test('Festival Lineup: popularity can change the order of equals, never the size of a name', () => {
  const personal = YEARS.billed.personal
  const withPopularity = (popularity) => inputFor({ ...YEARS.billed, personal: { ...personal, artists: { ...personal.artists,
    ranking: personal.artists.ranking.map((artist, i) => ({ ...artist, popularity: popularity(i) })) } } })
  for (const format of ARTWORK_FORMATS) {
    const sizes = (input) => {
      const { texts, report } = draw(input, 'lineup', format.id)
      return [report.tiers.map((step) => [step.band, step.high, step.low, step.size]), texts.filter((item) => /^ACT |^VELA$/.test(item.text)).map((item) => `${item.text} ${item.size}`).sort()]
    }
    assert.deepEqual(sizes(withPopularity((i) => 9e7 - i * 1000)), sizes(withPopularity((i) => i * 1000)), format.id)
  }
  assert.notDeepEqual(withPopularity((i) => 9e7 - i * 1000).festivalBill, withPopularity((i) => i * 1000).festivalBill)
})

test('Festival Lineup: a repeat visit has a small count; a crowded bill keeps only a few of them', () => {
  const marks = (texts) => texts.filter((item) => /^×[0-9,]+$/.test(item.text))
  for (const format of ARTWORK_FORMATS) {
    const input = inputFor(YEARS.billed)
    const { texts } = draw(input, 'lineup', format.id)
    assert.equal(marks(texts).length, input.festivalBill.filter((artist) => artist.count > 1).length, format.id)
    const name = texts.find((item) => item.text === 'VELA')
    const count = marks(texts).find((item) => item.left > name.right && item.top < name.bottom)
    assert.equal(count.text, '×4')
    assert.ok(count.size < name.size * 0.4 && count.color !== name.color, `${format.id}: ${count.size} beside ${name.size}`)

    const dense = draw(inputFor(YEARS.dense), 'lineup', format.id)
    assert.ok(marks(dense.texts).length <= 24, `${format.id}: ${marks(dense.texts).length} counts`)
    assert.match(dense.joined, /\+\d+ MORE|\+\d+ more/)
  }
  // Everyone seen that often is marked, or no one is.
  const eight = Array.from({ length: 8 }, (_, i) => [`A${i}`, i < 2 ? 5 : 2])
  assert.equal(markedFrom(bill(...eight), true), 2)
  assert.equal(markedFrom(bill(...eight, ['B', 2]), true), 5)
  assert.equal(markedFrom(bill(...eight.map(([name]) => [name, 3]), ['B', 3]), true), Infinity)
  assert.equal(markedFrom(bill(['A', 1]), true), Infinity)
})

test('Festival Lineup: past the most steps, the least seen are gathered first', () => {
  const steps = stepsOf(bill(['A', 9], ['B', 5], ['C', 5], ['D', 3], ['E', 2], ['F', 1]), 3)
  assert.deepEqual(steps.map((step) => step.map((artist) => artist.name).join('')), ['A', 'BC', 'DEF'])
})

test('the same Recap draws the same way, and each choice has its own file name', () => {
  const input = inputFor(YEARS.typical)
  for (const style of ['wall', 'numbers', 'lineup']) assert.deepEqual(draw(input, style, 'story').log, draw(input, style, 'story').log)
  assert.deepEqual(['wall', 'numbers', 'lineup'].map((style) => recapFileName(2025, style, 'square')),
    ['recap-2025-poster-wall-square.png', 'recap-2025-year-in-numbers-square.png', 'recap-2025-festival-lineup-square.png'])
})

// ---- Flyer loading -------------------------------------------------------------------------------------------------

const sources = (count) => Array.from({ length: count }, (_, i) => ({ url: `u${String(i).padStart(3, '0')}`, shows: 1 }))

test('flyers: an even spread, bounded requests, failures backfilled, one picture kept once, and loading can stop', async () => {
  assert.deepEqual(spread([1, 2], 9), [1, 2])
  assert.equal(new Set(spread(sources(205), WALL_POOL)).size, WALL_POOL)
  let active = 0
  let most = 0
  const loader = (fails, signature = (url) => url) => async (url) => {
    most = Math.max(most, ++active)
    await new Promise((resolve) => setTimeout(resolve, 2))
    active--
    return fails(url) ? null : { url, signature: signature(url) }
  }
  const some = await gatherFlyers(sources(200), loader((url) => Number(url.slice(1)) % 7 === 0))
  assert.deepEqual([some.flyers.length, some.stopped], [WALL_POOL, false])
  assert.ok(some.requested <= 30 && most <= 4)
  const none = await gatherFlyers(sources(200), loader(() => true))
  assert.deepEqual([none.flyers.length, none.failed, none.requested], [0, 30, 30])
  const same = await gatherFlyers(sources(8), loader(() => false, () => 'same'))
  assert.deepEqual([same.flyers.length, same.flyers[0].shows], [1, 8])
  let batches = 0
  const stopped = await gatherFlyers(sources(40), loader(() => false), { proceed: () => batches++ < 2 })
  assert.deepEqual([stopped.requested, stopped.flyers.length, stopped.stopped], [8, 8, true])
})

test('flyers: only reduced copies are kept, closing the export stops requests, and nothing usable gives no wall', async (t) => {
  const tiles = []
  const previous = globalThis.document
  globalThis.document = {
    createElement: () => {
      const canvas = { width: 0, height: 0, getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(48 * 48 * 4) }) }) }
      tiles.push(canvas)
      return canvas
    },
  }
  t.after(() => { globalThis.document = previous })
  const { loadRecapAssets } = await load('lib/artwork/recap/create.ts')
  let n = 0
  const flyer = async () => ({ image: { src: 'x' }, width: 2000 + n++, height: 3000 })
  const full = await loadRecapAssets(sources(24), { load: flyer })
  assert.equal(full.flyers.length, WALL_POOL)
  for (const item of full.flyers) assert.ok(Math.max(item.image.width, item.image.height) <= 760)
  const sparse = await loadRecapAssets(sources(3), { load: flyer })
  assert.equal(Math.max(sparse.flyers[0].image.width, sparse.flyers[0].image.height), 1440)

  let requests = 0
  await loadRecapAssets(sources(40), { cancelled: () => true, load: async () => { requests++; return null } })
  assert.equal(requests, 0)
  const failed = await loadRecapAssets(sources(2), { load: async () => null })
  assert.deepEqual([failed.flyers.length, failed.failed], [0, 2])
})

// ---- The export dialog ---------------------------------------------------------------------------------------------

test('dialog: choices, the preview guard, failures, the phone actions and the hero action', async (t) => {
  const { dom, window, restore } = installDom({
    extraGlobals: { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } },
  })
  const nav = { userAgent: 'Desktop' }
  for (const [key, value] of Object.entries({
    navigator: nav, CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, HTMLInputElement: window.HTMLInputElement,
    requestAnimationFrame: window.requestAnimationFrame.bind(window), cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  })) Object.defineProperty(globalThis, key, { value, configurable: true })
  const pending = []
  const state = {
    thumbnails: [],
    assets: async (list) => ({ flyers: list.map(() => ({})), failed: 0, stopped: false }),
    create: (style, input, format, assets) => new Promise((resolve, reject) => pending.push({ style, format, name: input.name, rank: input.rank, flyers: assets.flyers.length, chosen: assets.chosen, resolve: () => resolve(new Blob([`${style} ${format}`])), reject })),
  }
  globalThis.recapArtworkTest = state
  // What the account keeps of the posters (FT-0400).
  const kept = { choice: null, puts: [], fail: false, wanted: null }
  t.mock.method(globalThis, 'fetch', async (address, init) => {
    if (init?.method !== 'PUT') return Response.json({ choice: kept.choice })
    kept.puts.push([address, JSON.parse(init.body)])
    return new Response(null, { status: kept.fail ? 503 : 200 })
  })
  const saved = []
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { saved.push(this.download) })
  t.mock.method(URL, 'createObjectURL', () => `blob:${Math.random()}`)
  t.mock.method(URL, 'revokeObjectURL', () => {})
  // A download revokes its link after 30 s (lib/download.ts). That pending timer would hold this process open for the
  // 30 s after the last test, so a timer that long is unreferenced; every shorter timer is untouched.
  const realSetTimeout = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (callback, delay, ...rest) => {
    const timer = realSetTimeout(callback, delay, ...rest)
    if (delay >= 30_000) timer.unref?.()
    return timer
  })
  t.mock.method(console, 'error', () => {})
  const { createRoot } = await import('react-dom/client')
  const { RecapArtworkDialog } = await load('components/recap/RecapArtworkDialog.tsx')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(() => reactRoot.unmount())
    delete globalThis.recapArtworkTest
    restore()
  })

  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  const open = async (recap, displayName = ' Avery   Quinn Sample ') => {
    pending.length = 0
    await act(() => reactRoot.render(null))
    await act(() => reactRoot.render(createElement(RecapArtworkDialog, { open: true, onOpenChange() {}, recap, displayName })))
    await settle()
  }
  const finish = async () => { await act(async () => pending.at(-1).resolve()); await settle() }
  const button = (label) => [...document.querySelectorAll('button')].find((item) => item.textContent === label)
  const radio = (value) => document.querySelector(`input[type=radio][value="${value}"]`)
  const click = async (element) => { await act(async () => element.click()); await settle() }
  const status = () => document.querySelector('[role=status]').textContent
  const toggle = () => document.querySelector('[role=switch]')

  // Opens on Poster Wall, Portrait, name on; nothing can be saved before the picture exists.
  await open(YEARS.typical)
  assert.deepEqual([radio('wall').checked, radio('portrait').checked, toggle().getAttribute('aria-checked')], [true, true, 'true'])
  // Only the first name is offered, shown and drawn.
  assert.match(document.body.textContent, /Include first nameAvery(?!\s*Quinn)/)
  assert.doesNotMatch(document.body.textContent, /Quinn|Include display name/)
  assert.equal(pending.at(-1).name, 'Avery')
  assert.equal(button('Download').disabled, true)
  await finish()
  assert.equal(button('Download').disabled, false)
  assert.match(status(), /Check the preview/)

  // A new choice disables saving until its own picture arrives; a late earlier one cannot stand in for it.
  await click(radio('story'))
  const stale = pending.at(-1)
  assert.equal(button('Download').disabled, true)
  await click(radio('lineup'))
  await act(async () => stale.resolve())
  await settle()
  assert.equal(button('Download').disabled, true)
  await finish()
  await click(button('Download'))
  assert.deepEqual(saved, ['recap-2025-festival-lineup-story.png'])
  assert.match(status(), /Saved recap-2025-festival-lineup-story\.png/)
  await click(toggle())
  assert.equal(pending.at(-1).name, null)

  // A drawing failure is stated and can be retried.
  await act(async () => pending.at(-1).reject(new Error('boom')))
  await settle()
  assert.match(document.body.textContent, /could not be created/)
  assert.equal(button('Download').disabled, true)
  await click(button('Try again'))
  await finish()
  assert.equal(button('Download').disabled, false)

  // No flyers: Year in Numbers, with Poster Wall disabled and explained.
  await open(year([['Koi']], { posters: false }), 'someone@example.com')
  assert.deepEqual([radio('numbers').checked, radio('wall').disabled], [true, true])
  assert.match(document.body.textContent, /Poster Wall: none of your shows this year has a flyer\./)
  assert.deepEqual([toggle().disabled, toggle().getAttribute('aria-checked')], [true, 'false'])
  assert.doesNotMatch(document.body.textContent, /someone@example\.com/)

  // Flyers that all fail fall back the same way, and say so.
  state.assets = async (list) => ({ flyers: [], failed: list.length, stopped: false })
  await open(YEARS.typical)
  assert.deepEqual([radio('numbers').checked, radio('wall').disabled], [true, true])
  assert.match(status(), /None of your flyers could be loaded/)

  // Some fail: the wall is still offered, and the member is told.
  state.assets = async () => ({ flyers: [{}], failed: 3, stopped: false })
  await open(YEARS.typical)
  await finish()
  assert.match(status(), /3 flyers could not be loaded and were left out\./)

  // FT-0313 and FT-0210 in the dialog: the rank is off until asked for; the posters are the member's own choice.
  state.assets = async (list, options) => {
    kept.wanted = options.wanted
    return { flyers: list.map(({ url }, i) => ({ url, width: 1000, height: 1500, shows: 1, year: undefined, index: i })), failed: 0, stopped: false }
  }
  await open(YEARS.typical)
  await finish()
  const rankSwitch = () => document.querySelector('[aria-labelledby="recap-export-rank-label"]')
  assert.deepEqual([rankSwitch().getAttribute('aria-checked'), pending.at(-1).rank], ['false', undefined])
  assert.match(document.body.textContent, /Never spending, tickets, badges, rank or other members\./)
  await click(rankSwitch())
  assert.deepEqual(pending.at(-1).rank, { position: 1, total: 2, tied: true })
  assert.match(document.body.textContent, /Community rank: tied 1st of 2\. Only your own place, no one else\./)
  assert.match(document.body.textContent, /and your own community rank\. Never spending, tickets, badges or other members\./)
  await finish()
  await click(rankSwitch())
  assert.equal(pending.at(-1).rank, undefined)
  await finish()

  assert.equal(document.querySelectorAll('.recap-gallery-item').length, 0, 'the gallery is closed until asked for')
  assert.match(document.body.textContent, /16 of 24 flyers on this size, chosen for you\./)
  assert.equal(pending.at(-1).chosen, undefined)
  // FT-0400: a gallery beside the wall, every poster with its show's name.
  await click(button('Choose posters'))
  const rows = () => [...document.querySelectorAll('.recap-gallery-item')]
  const states = () => ['hung', 'waiting', 'left'].map((state) => rows().filter((row) => row.dataset.state === state).length)
  const tap = (row) => click(row.querySelector('[data-poster$=":tap"]'))
  assert.equal(rows().length, 24)
  assert.deepEqual(states(), [16, 8, 0])
  assert.match(rows()[0].textContent, /PRIVATE-TITLE \d+.*(Jan|Feb) \d+/, 'the show is named to its own member')
  assert.equal(button('Reset'), undefined, 'nothing to reset until something changes')
  assert.deepEqual(kept.puts, [], 'looking saves nothing')
  // Taking one off hands its place to the next poster, the picture is made again and the choice is kept with the account, by show.
  await tap(rows()[0])
  assert.deepEqual([pending.at(-1).chosen, pending.at(-1).flyers], [true, 23])
  assert.match(document.body.textContent, /16 of 24 on the portrait wall, 7 waiting, 1 left out\. Kept for this Recap\./)
  assert.deepEqual([kept.puts.length, kept.puts[0][0], kept.puts[0][1].choice.left.length, kept.puts[0][1].choice.order.length], [1, '/api/profile/recap-posters?recap=2025', 1, 24])
  // One that waits is hung in the last place.
  const waiting = rows().find((row) => row.dataset.state === 'waiting' && row !== rows().find((other) => other.dataset.state === 'waiting'))
  const wanted = waiting.querySelector('.recap-gallery-name').textContent
  await tap(waiting)
  const place = (name) => rows().find((row) => row.querySelector('.recap-gallery-name').textContent === name)?.querySelector('.recap-gallery-mark')?.textContent
  assert.equal(place(wanted), '16')
  // Moving a poster keeps keyboard focus on the same control, and reset returns to the automatic wall.
  const sample = rows()[2].querySelector('[data-poster$=":down"]')
  const marker = sample.dataset.poster
  await click(sample)
  assert.equal(document.activeElement?.dataset.poster, marker)
  await finish()
  // The same Recap opened again has the same wall; the posters chosen are asked for before the others.
  kept.choice = kept.puts.at(-1)[1].choice
  await open(YEARS.typical)
  await click(button('Choose posters'))
  assert.deepEqual([states(), place(wanted)], [[16, 7, 1], '16'])
  assert.equal(kept.wanted.length, 24)
  // A failed save says so and the picture still follows.
  kept.fail = true
  await click(button('Reset'))
  assert.match(document.body.textContent, /could not be saved and holds for this picture only/)
  kept.fail = false
  await tap(rows()[1])
  await click(button('Reset'))
  assert.deepEqual([pending.at(-1).chosen, pending.at(-1).flyers, kept.puts.at(-1)[1]], [undefined, 24, { choice: null }])
  assert.deepEqual(states(), [16, 8, 0])
  await finish()
  await click(button('Done'))
  assert.equal(document.activeElement?.textContent, 'Choose posters', 'focus is back on the button')
  // A narrower wall takes fewer of the same list.
  await click(radio('square'))
  assert.match(document.body.textContent, /9 of 24 flyers on this size/)
  state.assets = async () => ({ flyers: [{}], failed: 3, stopped: false })

  // Phone with file sharing: Share alone, because the share sheet offers Save Image (FC-048, QA-010).
  const shared = []
  Object.assign(nav, { userAgent: 'iPhone', canShare: () => true, share: async ({ files }) => { shared.push(files[0].name) } })
  await open(YEARS.typical)
  assert.equal(button('Download'), undefined)
  assert.equal(button('Save image'), undefined, 'no separate download beside Share')
  assert.match(document.body.textContent, /Share artwork/)
  assert.equal(button('Share').disabled, true)
  await finish()
  await click(button('Share'))
  assert.deepEqual([shared, saved.length], [['recap-2025-poster-wall-portrait.png'], 1])

  // A phone whose share sheet cannot take files keeps a way to save.
  Object.assign(nav, { canShare: () => false })
  await open(YEARS.typical)
  await finish()
  assert.equal(button('Share'), undefined)
  await click(button('Save image'))
  assert.deepEqual(saved.slice(1), ['recap-2025-poster-wall-portrait.png'])

  // The Recap hero offers artwork only when there is a year to draw.
  const { RecapHero } = await load('components/recap/RecapPersonal.tsx')
  const noop = () => {}
  for (const [recap, offered] of [[YEARS.typical, true], [year([]), false]]) {
    await act(() => reactRoot.render(createElement(RecapHero, { data: recap, copied: false, onPlay: noop, onCopy: noop, onDownload: noop })))
    assert.equal(Boolean(button('Download artwork')), offered)
  }
})

// ---- MAINT-14: All-time artwork, theme palettes, year balancing and Story venue fix --------------------------------

test('palettes: all five themes cover every style, pass 4.5:1 contrast, and keep identical layout', () => {
  const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)
  const luminance = (hex) => {
    const [r, g, b] = [0, 1, 2].map((i) => {
      const s = channel(hex, i) / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }
  const themes = Object.keys(themeRegistry)
  assert.deepEqual(Object.keys(RECAP_COLORS).sort(), themes.sort())
  for (const theme of themes) {
    const c = RECAP_COLORS[theme]
    // Poster Wall: dark ground with white text; accent on ground; onAccent on accent
    assert.ok(luminance(c.wall.ground) < 0.1, `${theme} wall ground is dark`)
    assert.ok(contrast('#ffffff', c.wall.ground) >= 4.5, `${theme} wall white on ground`)
    assert.ok(contrast(c.wall.accent, c.wall.ground) >= 4.5, `${theme} wall accent on ground`)
    assert.ok(contrast(c.wall.onAccent, c.wall.accent) >= 4.5, `${theme} wall onAccent on accent`)
    // Year / Life in Numbers: ink/accent/muted on paper; paper on accent; paper/onBand on ink
    assert.ok(contrast(c.numbers.ink, c.numbers.paper) >= 4.5, `${theme} numbers ink on paper`)
    assert.ok(contrast(c.numbers.accent, c.numbers.paper) >= 4.5, `${theme} numbers accent on paper`)
    assert.ok(contrast(c.numbers.muted, c.numbers.paper) >= 4.5, `${theme} numbers muted on paper`)
    assert.ok(contrast(c.numbers.paper, c.numbers.accent) >= 4.5, `${theme} numbers paper on accent`)
    assert.ok(contrast(c.numbers.paper, c.numbers.ink) >= 4.5, `${theme} numbers paper on ink`)
    assert.ok(contrast(c.numbers.onBand, c.numbers.ink) >= 4.5, `${theme} numbers onBand on ink`)
    // Festival Lineup: lo/hi/alt on ground; on on hi
    assert.ok(contrast(c.lineup.lo, c.lineup.ground) >= 4.5, `${theme} lineup lo on ground`)
    assert.ok(contrast(c.lineup.hi, c.lineup.ground) >= 4.5, `${theme} lineup hi on ground`)
    assert.ok(contrast(c.lineup.alt, c.lineup.ground) >= 4.5, `${theme} lineup alt on ground`)
    assert.ok(contrast(c.lineup.on, c.lineup.hi) >= 4.5, `${theme} lineup on on hi`)
  }
  const input = inputFor(YEARS.typical)
  const base = (style, format) => draw(input, style, format, wallFlyers(input), RECAP_COLORS.monochrome).log.map((e) => (e[0] === 'image' ? e : e.slice(0, -1)))
  for (const theme of themes.slice(1)) {
    for (const style of ['wall', 'numbers', 'lineup']) {
      for (const format of ARTWORK_FORMATS) {
        const current = draw(input, style, format.id, wallFlyers(input), RECAP_COLORS[theme]).log.map((e) => (e[0] === 'image' ? e : e.slice(0, -1)))
        assert.deepEqual(current, base(style, format.id), `${theme} ${style} ${format.id} keeps identical layout`)
      }
    }
  }
})

test('balanceByYear: fits, spreads >= count years, and allocates proportional remainders in date order', async () => {
  const items = [
    ...[1, 2].map((i) => ({ year: 2019, id: `19-${i}` })),
    ...[1, 2, 3, 4, 5, 6].map((i) => ({ year: 2022, id: `22-${i}` })),
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ year: 2025, id: `25-${i}` })),
  ]
  assert.equal(balanceByYear(items, 20).length, items.length)
  const picked9 = balanceByYear(items, 9)
  assert.equal(picked9.length, 9)
  assert.deepEqual(
    [2019, 2022, 2025].map((y) => picked9.filter((x) => x.year === y).length),
    [1, 3, 5],
    '1 each + 6 spare split 1:5:9 (2019=0.4, 2022=2.0, 2025=3.6 -> 2025 gets largest remainder)',
  )
  const manyYears = Array.from({ length: 12 }, (_, i) => ({ year: 2015 + i, id: `${i}` }))
  const spread9 = balanceByYear(manyYears, 9)
  assert.equal(spread9.length, 9)
  assert.equal(new Set(spread9.map((x) => x.year)).size, 9, 'one flyer per selected year')

  const sources = items.map((item, i) => ({ url: `u-${i}`, shows: 1, year: item.year }))
  const gathered = await gatherFlyers(sources, async (url) => ({ url, signature: url }), { pool: 9 })
  assert.equal(gathered.flyers.length, 9)
  assert.deepEqual([2019, 2022, 2025].map((y) => gathered.flyers.filter((f) => f.year === y).length), [1, 3, 5])
})

test('All-time artwork: styles, formats, 4-digit totals, 12+ years, and file names', () => {
  const shows = []
  const lineup = []
  // 14 years (2013..2026), with zero years, long names, and 1,000+ shows? Let's test both normal multi-year and 4-digit totals.
  for (let i = 0; i < 36; i++) {
    const year = 2013 + (i % 4 === 0 ? 0 : (i % 14))
    shows.push({
      id: id('2', i), title: `S${i}`, venue: `Hall ${i % 2}`, city: 'Boston', venue_id: null, show_artists: [],
      date_time: new Date(Date.UTC(year, i % 12, 1 + (i % 27), 23)).toISOString(),
      poster_url: poster(i),
      rsvps: [{ user_id: ME, name: null, status: 'going' }],
    })
    lineup.push({ show_id: shows[i].id, slot: 0, billed_name: i < 10 ? 'Vela' : act_(i), billing: 'Headliner', artist_id: null })
  }
  const life = buildLifetimeRecap({ viewerId: ME, now: NOW, shows, lineup, artists: new Map(), venues: new Map(), members: new Map([[ME, { display_name: 'Avery' }], [OTHER, { display_name: 'PRIVATE-FRIEND' }]]) })
  const input = recapArtworkInput(life, { displayName: 'Avery Lane', includeName: true, now: NOW })
  assert.equal(input.year, 'all')
  assert.equal(input.from, 2013)
  assert.equal(input.to, 2026)
  assert.equal(recapStyles('all')[1].label, 'Life in Numbers')
  assert.deepEqual(['wall', 'numbers', 'lineup'].map((s) => recapFileName('all', s, 'story')), [
    'recap-all-time-poster-wall-story.png',
    'recap-all-time-life-in-numbers-story.png',
    'recap-all-time-festival-lineup-story.png',
  ])

  const flyers = input.flyers.slice(0, 20).map((f, i) => ({
    image: { index: i }, width: SHAPES[(i * 5) % SHAPES.length][0], height: SHAPES[(i * 5) % SHAPES.length][1], shows: f.shows, year: f.year,
  }))
  for (const style of ['wall', 'numbers', 'lineup']) {
    for (const format of ARTWORK_FORMATS) {
      const { texts, images, joined } = draw(input, style, format.id, flyers, RECAP_COLORS.prism)
      assert.ok(texts.length, `all-time ${style} ${format.id}`)
      assert.match(joined, /2013 to 2026, so far/i)
      for (const item of texts) {
        assert.ok(item.left >= 0 && item.right <= format.width, `${style} ${format.id}: "${item.text}" leaves page`)
        assert.ok(item.top >= format.safeTop - 2 && item.bottom <= format.height - format.safeBottom + 2, `${style} ${format.id}: "${item.text}" leaves safe area`)
        for (const img of images) assert.ok(!overlaps(item, img))
      }
      texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `${style} ${format.id}: overlap ${a.text} / ${b.text}`)))
    }
  }
  // Four-digit totals across all styles and formats
  const bigInput = {
    ...input,
    shows: 1250,
    totals: [
      { value: '1,250', label: 'shows', note: '' },
      { value: '1,040', label: 'artists', note: '' },
      { value: '1,000', label: 'venues', note: '' },
    ],
  }
  for (const style of ['wall', 'numbers', 'lineup']) {
    for (const format of ARTWORK_FORMATS) {
      const { texts, joined } = draw(bigInput, style, format.id, flyers, RECAP_COLORS.lemonade)
      assert.ok(joined.includes('1,250') && joined.includes('1,040') && joined.includes('1,000'))
      texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `4-digit ${style} ${format.id}`)))
    }
  }
})

test('Story venue fix: wrapping venue in Story compacts venue band/chart to preserve >=4 artists without changing other formats', () => {
  const input = inputFor(YEARS.longVenueTie)
  const story = draw(input, 'numbers', 'story', [], RECAP_COLORS.crimson)
  assert.ok(story.report.artistsShown >= 2, 'at least two artists fit')
  const singleLine = inputFor(YEARS.typical)
  const storySingle = draw(singleLine, 'numbers', 'story', [], RECAP_COLORS.crimson)
  assert.ok(storySingle.report.artistsShown >= 4)
  // Custom wrapping venue with 6 multi-show artists: Story must list at least 4 while staying in safe area
  const sixActs = year(
    Array.from({ length: 12 }, (_, i) => [act_(i % 6), act_((i + 1) % 6)]),
    { venue: () => 'The Grand Metropolitan Performing Arts Pavilion and Waterfront Amphitheatre at Union Wharf' },
  )
  const wrapped = inputFor(sixActs)
  const wrappedStory = draw(wrapped, 'numbers', 'story', [], RECAP_COLORS.blacklight)
  assert.ok(wrappedStory.report.artistsShown >= 4, `expected >=4 artists in story, got ${wrappedStory.report.artistsShown}`)
  for (const item of wrappedStory.texts) {
    const storyFmt = ARTWORK_FORMATS.find((f) => f.id === 'story')
    assert.ok(item.top >= storyFmt.safeTop - 2 && item.bottom <= storyFmt.height - storyFmt.safeBottom + 2)
  }
})

// ---- FT-0210: choosing and prioritizing posters ----------------------------------------------------------------------

test('posters: the automatic wall is the same choice as before, and a selection starts from it', () => {
  const pool = Array.from({ length: 30 }, (_, i) => ({ i }))
  for (const [format, cap] of Object.entries(WALL_CAP)) {
    assert.deepEqual(automaticWall(pool, cap, false), spread(pool.map((_, i) => i), cap), format)
    const selection = startSelection(pool, cap, false)
    assert.deepEqual(selection.order.slice(0, cap), automaticWall(pool, cap, false), 'the flyers on the wall come first')
    assert.deepEqual([...selection.order].sort((a, b) => a - b), pool.map((_, i) => i), 'every flyer is on the list once')
    assert.deepEqual(wallPositions(pool, null, format, false), automaticWall(pool, cap, false))
  }
  // All time keeps its year balance.
  const years = [2019, 2019, 2022, 2022, 2022, 2022, 2022, 2025, 2025, 2025, 2025, 2025, 2025, 2025, 2025].map((year) => ({ year }))
  assert.deepEqual(automaticWall(years, 9, true).map((i) => years[i].year), balanceByYear(years, 9).map((flyer) => flyer.year))
  assert.deepEqual(automaticWall(years, 9, false), spread(years.map((_, i) => i), 9))
})

test('posters: moving, leaving out and bringing back; the first that fit hang, and the last flyer stays', () => {
  const pool = Array.from({ length: 12 }, (_, i) => ({ i }))
  let selection = startSelection(pool, WALL_CAP.square, false)
  const spare = selection.order[WALL_CAP.square]
  // Prioritizing: a flyer that was not on the wall moves up into it, pushing the last one out.
  for (let at = WALL_CAP.square; at > 0; at--) selection = movePoster(selection, spare, -1)
  assert.equal(wallPositions(pool, selection, 'square', false)[0], spare)
  assert.equal(wallPositions(pool, selection, 'square', false).length, WALL_CAP.square)
  assert.deepEqual(movePoster(selection, spare, -1), selection, 'the first cannot move earlier')
  const last = selection.order.at(-1)
  assert.deepEqual(movePoster(selection, last, 1), selection, 'the last cannot move later')
  // Leaving out hands the place to the next flyer on the list.
  const before = wallPositions(pool, selection, 'square', false)
  selection = togglePoster(selection, before[0])
  const after = wallPositions(pool, selection, 'square', false)
  assert.ok(!after.includes(before[0]))
  assert.equal(after.length, WALL_CAP.square)
  assert.deepEqual(after.slice(0, 8), before.slice(1, 9))
  assert.deepEqual(chosenPool(pool, selection).map((flyer) => flyer.i), included(selection))
  selection = togglePoster(selection, before[0])
  assert.deepEqual(wallPositions(pool, selection, 'square', false), before, 'bringing it back restores its place')
  // A larger wall takes more of the same list; with fewer flyers than places all of them hang.
  assert.equal(wallPositions(pool, selection, 'story', false).length, 12)
  // The last flyer cannot be left out: a wall needs one.
  let single = selection
  for (const index of selection.order) single = togglePoster(single, index)
  assert.equal(included(single).length, 1)
  assert.deepEqual(togglePoster(single, included(single)[0]), single)
})

test('posters: a waiting one takes the last place, one left out is passed over, and a kept choice follows the shows', () => {
  const pool = Array.from({ length: 12 }, (_, i) => ({ i }))
  const shows = pool.map((_, i) => [`show-${i}`, `again-${i}`])
  const start = startSelection(pool, 9, false)
  const [last, next, later] = [start.order[8], start.order[9], start.order[11]]
  const hung = wallPositions(pool, hangPoster(start, later, 9), 'square', false)
  assert.deepEqual([hung[8], hung.includes(last), hangPoster(start, start.order[2], 9)], [later, false, start])
  assert.equal(included(hangPoster(start, later, 9))[9], last, 'the one that gave its place is the next to wait')
  const moved = movePoster(togglePoster(start, start.order[1]), start.order[0], 1)
  assert.deepEqual(included(moved).slice(0, 2), [start.order[2], start.order[0]])

  const chosen = togglePoster(hangPoster(start, later, 9), next)
  const kept = keepPosters(chosen, shows)
  assert.deepEqual(readKeptPosters(keptPosters(JSON.parse(JSON.stringify(kept))), shows), { ...chosen, all: false })
  // A show no longer attended drops out; a new one waits at the end; a flyer is known by any of its shows.
  const today = [['new'], ...shows.slice(1).map(([first, second]) => [second, first])]
  const read = readKeptPosters(kept, today)
  assert.equal(read.order.at(-1), 0)
  assert.deepEqual([...read.order].sort((a, b) => a - b), today.map((_, i) => i))
  assert.deepEqual(read.left, [next])
  assert.equal(readKeptPosters(kept, [['other']]), null, 'nothing of it is left: the automatic wall')
  for (const odd of [null, 3, 'x', {}, { order: [1], left: [] }, { order: ['a'] }]) assert.equal(keptPosters(odd), null)
})

test('flyers: the ones a member chose are loaded before the others', async () => {
  const sources = Array.from({ length: 60 }, (_, i) => ({ url: `u${i}`, shows: 1 }))
  const { flyers } = await gatherFlyers(sources, async (url) => ({ signature: url }), { wanted: [57, 3] })
  assert.equal(flyers.length, WALL_POOL)
  assert.ok(['u57', 'u3'].every((url) => flyers.some((flyer) => flyer.url === url)))
})

test('posters: show all hangs every flyer the member kept, however many, and turning it off returns to what fits', () => {
  const pool = Array.from({ length: 20 }, (_, i) => ({ i }))
  let selection = startSelection(pool, WALL_CAP.square, false)
  assert.equal(wallPositions(pool, selection, 'square', false).length, WALL_CAP.square)
  selection = showAllPosters(selection, true)
  assert.equal(wallPositions(pool, selection, 'square', false).length, 20, 'nothing is dropped to fit')
  selection = togglePoster(selection, selection.order[0])
  assert.equal(wallPositions(pool, selection, 'square', false).length, 19, 'a flyer left out is still left out')
  assert.equal(togglePoster(movePoster(selection, selection.order[3], -1), selection.order[0]).all, true, 'moving and leaving out keep the choice')
  assert.equal(wallPositions(pool, showAllPosters(selection, false), 'square', false).length, WALL_CAP.square)
})

test('posters: a chosen list is drawn as given, within the size, and an untouched wall is unchanged', () => {
  const input = inputFor(YEARS.typical)
  const pool = wallFlyers(input)
  const untouched = draw(input, 'wall', 'square', pool)
  assert.deepEqual(untouched.log, draw(input, 'wall', 'square', pool, undefined, false).log)
  const selection = movePoster(movePoster(startSelection(pool, WALL_CAP.square, false), 19, -1), 19, -1)
  const list = chosenPool(pool, selection)
  const mine = draw(input, 'wall', 'square', list, undefined, true)
  assert.equal(mine.images.length, WALL_CAP.square)
  assert.deepEqual(new Set(mine.images.map((box) => box.image.index)), new Set(wallPositions(pool, selection, 'square', false)))
  // Only the member's own flyers can hang: nothing outside the pool appears.
  for (const box of mine.images) assert.ok(pool.some((flyer) => flyer.image === box.image))
  // Fewer flyers than places: all hang, whatever the size.
  const few = draw(input, 'wall', 'story', list.slice(0, 3), undefined, true)
  assert.equal(few.images.length, 3)
})

// ---- FT-0313: the member's own community rank ---------------------------------------------------------------------

test('rank: off by default, own place only when asked, and never another member or a figure beyond three numbers', () => {
  const recap = YEARS.typical
  assert.equal('rank' in inputFor(recap), false)
  assert.equal('rank' in inputFor(recap, { includeRank: false }), false)
  const withRank = inputFor(recap, { includeRank: true })
  assert.deepEqual(withRank.rank, { position: 1, total: 2, tied: true })
  assert.deepEqual(Object.keys(withRank).sort(), [...Object.keys(inputFor(recap)), 'rank'].sort())
  // Alone in the period there is no place to print, so none is offered or drawn.
  const solo = year([['Koi']])
  assert.equal(inputFor({ ...solo, personal: { ...solo.personal, rank: { position: 1, total: 1, tiedWith: 0 } } }, { includeRank: true }).rank, undefined)
  const lowRank = { ...solo, personal: { ...solo.personal, rank: { position: 3, total: 9, tiedWith: 0 } } }
  assert.deepEqual(inputFor(lowRank, { includeRank: true }).rank, { position: 3, total: 9, tied: false })
  assert.equal(inputFor({ ...solo, personal: { ...solo.personal, rank: null } }, { includeRank: true }).rank, undefined)
  assert.doesNotMatch(JSON.stringify(withRank), /PRIVATE|0000-4000/)
  for (const style of ['wall', 'numbers', 'lineup']) for (const format of ARTWORK_FORMATS) {
    const plain = draw(inputFor(recap), style, format.id).joined
    assert.doesNotMatch(plain, /community rank|\brank\b/i, `${style} ${format.id}: nothing about rank unless asked`)
    const printed = draw(withRank, style, format.id).joined
    assert.match(printed, /community rank: tied 1st of 2/i, `${style} ${format.id}`)
    assert.doesNotMatch(printed, /PRIVATE/, `${style} ${format.id}`)
  }
  assert.match(draw(inputFor(lowRank, { includeRank: true }), 'numbers', 'story').joined, /COMMUNITY RANK: 3RD OF 9/)
})

test('rank: All time prints the lifetime place', () => {
  const shows = Array.from({ length: 6 }, (_, i) => ({
    id: id('2', i), title: `S${i}`, venue: 'Hall', city: 'Boston', venue_id: null, show_artists: [],
    date_time: new Date(Date.UTC(2020 + (i % 3), i, 3, 23)).toISOString(), poster_url: poster(i),
    rsvps: [{ user_id: ME, name: null, status: 'going' }, ...(i < 4 ? [{ user_id: OTHER, name: null, status: 'going' }] : [])],
  }))
  const lineup = shows.map((show) => ({ show_id: show.id, slot: 0, billed_name: 'Vela', billing: 'Headliner', artist_id: null }))
  const life = buildLifetimeRecap({ viewerId: ME, now: NOW, shows, lineup, artists: new Map(), venues: new Map(), members: new Map([[ME, { display_name: 'Avery' }], [OTHER, { display_name: 'PRIVATE-FRIEND' }]]) })
  assert.equal('rank' in recapArtworkInput(life, { displayName: 'Avery', includeName: true, now: NOW }), false)
  const input = recapArtworkInput(life, { displayName: 'Avery', includeName: true, includeRank: true, now: NOW })
  assert.deepEqual(input.rank, { position: 1, total: 2, tied: false })
  for (const style of ['wall', 'numbers', 'lineup']) for (const format of ARTWORK_FORMATS) {
    const { texts, joined } = draw(input, style, format.id, [], RECAP_COLORS.prism)
    assert.match(joined, /community rank: 1st of 2/i, `${style} ${format.id}`)
    for (const item of texts) assert.ok(item.left >= 0 && item.right <= format.width && item.bottom <= format.height - format.safeBottom + 2, `${style} ${format.id}: "${item.text}"`)
    texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => assert.ok(!overlaps(a, b), `${style} ${format.id}: ${a.text} / ${b.text}`)))
  }
})
