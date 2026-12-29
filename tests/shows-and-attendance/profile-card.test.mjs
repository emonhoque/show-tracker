// The profile card (FT-0213): what a card may hold and what it never holds, the member's choices, private parts off by default, the three
// designs on the artwork engine's recording canvas (long names, missing pictures, both sizes, what did not fit), and the reader on the
// member's own session. Synthetic data only.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { recorder } from '../helpers/ui/canvas-recorder.mjs'

registerHooks({ resolve: (specifier, context, next) => (specifier === 'server-only' ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)) })

const { CARD_BLOCKS, availableBlocks, cardFileName, cardInput, defaultChoices, withoutHidden, initialsOf, passportLine } = await import('../../lib/artwork/profile-card/input.ts')
const { CARD_STYLES, NO_PICTURES, renderCard } = await import('../../lib/artwork/profile-card/render.ts')
const { RECAP_COLORS } = await import('../../lib/artwork/recap/colors.ts')
const { themeRegistry } = await import('../../lib/theme-registry.ts')

const show = (n) => ({ id: `s${n}`, title: `Show ${n}`, poster_url: null })
const source = (over = {}) => ({
  member: { displayName: 'Rowan Vale', username: 'rowan', avatarUrl: null },
  figures: { shows: 214, artists: 388, venues: 61, sets: 402, since: 2017 },
  shows: { favorites: false, list: [show(1), show(2), show(3)] },
  artists: [['Aurora', 12], ['Night Signal', 9], ['Copper Tide', 7], ['Glass Orchard', 5], ['Low Sun', 4], ['Hollow Bloom', 3]].map(([name, times]) => ({ name, times })),
  badges: { names: ['Debut', 'Home Turf'], total: 14 },
  passport: { venues: 61, cities: 19, countries: 4, places: ['United States', 'Canada', 'Netherlands'] },
  goals: [{ label: 'Attend 25 shows', current: 14, target: 25 }],
  bucketList: ['Velvet Static', 'Paper Kites Club'],
  ...over,
})
const textOf = (rec) => rec.texts.map((entry) => entry.text).join(' | ')
const drawn = (style, input, format = 'portrait', pictures = NO_PICTURES, colors = RECAP_COLORS.monochrome) => {
  const rec = recorder()
  return { rec, report: renderCard(rec.pen, style, input, format, pictures, colors), text: textOf(rec) }
}

test('what only the member sees in the app starts off, and is in no design until it is turned on', () => {
  const choices = defaultChoices()
  assert.deepEqual(Object.keys(choices).filter((block) => !choices[block]), ['passport', 'goals', 'bucketList'])
  const input = cardInput(source(), choices)
  assert.deepEqual([input.passport, input.goals, input.bucketList], [null, [], []])
  for (const { id } of CARD_STYLES) assert.doesNotMatch(drawn(id, input).text, /Netherlands|61 venues.*Canada|Attend 25|Velvet Static/i, id)
  const all = drawn('pass', cardInput(source(), { ...choices, artists: false, badges: false, shows: false, passport: true, goals: true, bucketList: true })).text
  assert.match(all, /Netherlands[\s\S]*14\/25[\s\S]*Velvet Static/)
})

test('a block that is off is in no design; a block with nothing in it is not offered', () => {
  const input = cardInput(source(), { ...defaultChoices(), identity: false, artists: false })
  for (const { id } of CARD_STYLES) assert.doesNotMatch(drawn(id, input).text, /rowan|aurora/i, id)
  const empty = source({ artists: [], badges: null, goals: [], bucketList: [], passport: null, figures: null })
  assert.deepEqual(availableBlocks(empty), ['identity', 'shows'])
  assert.deepEqual(CARD_BLOCKS.map(({ id }) => id).filter((id) => /spend|cost|money|email|ticket|journal|secret/i.test(id)), [])
})

test('a feature the member hides is not offered, and is not drawn even when its block was on', () => {
  const all = Object.fromEntries(CARD_BLOCKS.map(({ id }) => [id, true]))
  const hidden = withoutHidden(source(), { goals: false, bucket_list: false })
  assert.deepEqual(availableBlocks(source()).filter((block) => !availableBlocks(hidden).includes(block)), ['goals', 'bucketList'])
  const input = cardInput(hidden, all)
  for (const { id } of CARD_STYLES) assert.doesNotMatch(drawn(id, input).text, /Attend 25|Velvet Static/i, id)
  assert.deepEqual(withoutHidden(source(), {}), source(), 'nothing is left out while the member hides nothing')
})

test('a display name that is an email address is never printed', () => {
  const input = cardInput(source({ member: { displayName: 'rowan@example.invalid', username: 'rowan', avatarUrl: null } }), defaultChoices())
  assert.equal(input.name, null)
  for (const { id } of CARD_STYLES) assert.doesNotMatch(drawn(id, input).text, /example|invalid/i, id)
  assert.match(drawn('pass', input).text, /@rowan/)
})

test('the show block says what it is: favorites from the Hall of Fame, or recent shows', () => {
  for (const { id } of CARD_STYLES) {
    assert.match(drawn(id, cardInput(source(), defaultChoices())).text, /recent shows/i, id)
    assert.match(drawn(id, cardInput(source({ shows: { favorites: true, list: [show(4), show(5)] } }), defaultChoices())).text, /favorite shows/i, id)
    assert.match(drawn(id, cardInput(source({ shows: { favorites: true, list: [show(4)] } }), defaultChoices())).text, /favorite show(?!s)/i, id)
  }
})

test('initials stand in for a photo, and the passport line leads with what there is most of', () => {
  assert.equal(initialsOf('Rowan Vale'), 'RV')
  assert.equal(initialsOf('  émile  '), 'É')
  assert.equal(initialsOf(''), '♪')
  assert.equal(passportLine({ venues: 61, cities: 19, countries: 4, places: [] }), '4 countries · 19 cities · 61 venues')
  assert.equal(passportLine({ venues: 1, cities: 1, countries: 1, places: [] }), '1 venue')
})

test('every design draws on both sizes in every theme, inside the frame, with the Tally mark and no product name', () => {
  for (const theme of Object.keys(themeRegistry)) {
    for (const style of CARD_STYLES.map((option) => option.id)) {
      for (const format of ['portrait', 'square']) {
        const rec = recorder()
        renderCard(rec.pen, style, cardInput(source(), defaultChoices()), format, NO_PICTURES, RECAP_COLORS[theme])
        const height = format === 'square' ? 1080 : 1350
        assert.ok(rec.texts.length > 0)
        assert.ok(rec.texts.every((entry) => entry.left >= 0 && entry.right <= 1080 && entry.top >= 0 && entry.bottom <= height), `${theme} ${style} ${format} stays inside`)
        assert.ok(rec.marks.length >= 1, 'the Tally mark is the branding')
        assert.doesNotMatch(textOf(rec), /SHOW TRACKER|Show Tracker/)
      }
    }
  }
})

test('no two texts lie on each other, and no name of a list is broken over two rows', () => {
  const everything = Object.fromEntries(CARD_BLOCKS.map(({ id }) => [id, true]))
  const long = source({ artists: [['Grandfather Clock Orchestra', 21], ['The Quiet Fires of Winter', 14], ['Aurora Vale', 12], ['Glass Pilots', 9], ['Midnight Ferry', 7], ['Lowtide Kids', 5]].map(([name, times]) => ({ name, times })) })
  for (const { id } of CARD_STYLES) for (const format of ['portrait', 'square']) for (const from of [source(), long, source({ figures: { shows: 1204, artists: 2388, venues: 361, sets: 0, since: 2017 } })]) {
    const { texts } = drawn(id, cardInput(from, everything), format).rec
    texts.forEach((one, index) => texts.slice(index + 1).forEach((two) => assert.ok(
      one.right <= two.left + 1 || two.right <= one.left + 1 || one.bottom <= two.top + 1 || two.bottom <= one.top + 1, `${id} ${format}: "${one.text}" and "${two.text}" lie on each other`)))
    if (id === 'pass' && format === 'portrait') for (const { name, times } of from.artists.slice(0, 5)) assert.ok(texts.some(({ text }) => text === `${name} ×${times}` || text.startsWith('+')), name)
  }
})

test('a very long name is fitted or cut, never drawn past the edge', () => {
  const long = source({ member: { displayName: 'Maximiliana Alexandrovna Wolfeschlegelsteinhausenbergerdorff the Third of Somewhere', username: 'a_very_long_handle_indeed', avatarUrl: null } })
  for (const style of CARD_STYLES.map((option) => option.id)) {
    const rec = recorder()
    renderCard(rec.pen, style, cardInput(long, defaultChoices()), 'square', NO_PICTURES, RECAP_COLORS.prism)
    assert.ok(rec.texts.every((entry) => entry.right <= 1080 - 40), `${style}: nothing runs off the card`)
  }
})

test('missing pictures: a photo becomes initials, a poster becomes a titled panel; a loaded picture is drawn', () => {
  const input = cardInput(source({ member: { displayName: 'Rowan Vale', username: null, avatarUrl: 'https://example.invalid/a.jpg' } }), defaultChoices())
  const bare = recorder()
  renderCard(bare.pen, 'pass', input, 'portrait', NO_PICTURES, RECAP_COLORS.crimson)
  assert.match(textOf(bare), /RV/)
  assert.equal(bare.images.length, 0)
  const wall = recorder()
  renderCard(wall.pen, 'wall', input, 'portrait', NO_PICTURES, RECAP_COLORS.crimson)
  assert.match(textOf(wall), /SHOW 1/)
  const picture = { image: {}, width: 600, height: 800 }
  const full = recorder()
  renderCard(full.pen, 'wall', input, 'portrait', { avatar: picture, posters: new Map([['s1', picture]]) }, RECAP_COLORS.crimson)
  assert.equal(full.images.length, 2, 'the photo and the one poster that loaded')
  assert.doesNotMatch(textOf(full), /RV/)
})

test('what does not fit is reported, not squeezed: the square pass leaves out the last parts first', () => {
  const everything = cardInput(source(), { ...defaultChoices(), passport: true, goals: true, bucketList: true })
  const rec = recorder()
  const report = renderCard(rec.pen, 'pass', everything, 'square', NO_PICTURES, RECAP_COLORS.lemonade)
  assert.ok(report.omitted.length > 0 && !report.omitted.includes('shows'), 'the last parts go first')
  const tall = renderCard(recorder().pen, 'pass', everything, 'portrait', NO_PICTURES, RECAP_COLORS.lemonade)
  assert.ok(tall.omitted.length <= report.omitted.length, 'the portrait holds at least as much as the square')
  assert.equal(cardFileName('pass', 'square'), 'profile-card-pass-square.png')
})

