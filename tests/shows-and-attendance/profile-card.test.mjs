// The profile card (FT-0213): what a card may hold and what it never holds, the member's choices, private parts off by default, the three
// designs on the artwork engine's recording canvas (everything on at once, long names, missing pictures), and the reader on the
// member's own session. Synthetic data only.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { recorder } from '../helpers/ui/canvas-recorder.mjs'

registerHooks({ resolve: (specifier, context, next) => (specifier === 'server-only' ? { shortCircuit: true, url: 'data:text/javascript,' } : next(specifier, context)) })

const { CARD_BLOCKS, availableBlocks, cardFileName, cardInput, defaultChoices, withoutHidden, initialsOf, passportLine } = await import('../../lib/artwork/profile-card/input.ts')
const { CARD, CARD_STYLES, NO_PICTURES, renderCard } = await import('../../lib/artwork/profile-card/render.ts')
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
const drawn = (style, input, pictures = NO_PICTURES, colors = RECAP_COLORS.monochrome) => {
  const rec = recorder()
  renderCard(rec.pen, style, input, pictures, colors)
  return { rec, text: textOf(rec) }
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

const apart = (one, two) => one.right <= two.left + 1 || two.right <= one.left + 1 || one.bottom <= two.top + 1 || two.bottom <= one.top + 1
const picture = { image: {}, width: 600, height: 800 }
/** Everything is inside the frame, large enough to read, and nothing lies on anything else: texts, the Tally mark and the posters. */
function assertReadable({ rec }, label) {
  assert.ok(rec.texts.length > 0, label)
  const boxes = [...rec.texts.map((entry) => ({ ...entry, name: entry.text })), ...rec.marks.map((mark) => ({ ...mark, name: 'the Tally mark' })), ...rec.images.map((image) => ({ ...image, name: 'a picture' }))]
  for (const box of boxes) assert.ok(box.left >= 0 && box.right <= 1080 && box.top >= 0 && box.bottom <= 1350, `${label}: "${box.name}" is inside the card`)
  for (const { text, size } of rec.texts) assert.ok(size >= 22, `${label}: "${text}" is ${size} px`)
  boxes.forEach((one, index) => boxes.slice(index + 1).forEach((two) => assert.ok(apart(one, two), `${label}: "${one.name}" and "${two.name}" lie on each other`)))
}
const LONG = 'The Grandfather Clock Orchestra and the Quiet Fires of an Unusually Long Winter: Farewell Tour Finale'
/** Every list as long as the source ever makes it (source.server.ts), and nothing in it short. */
const fullest = source({
  member: { displayName: 'Maximiliana Alexandrovna Wolfeschlegelsteinhausenbergerdorff', username: 'a_very_long_handle_indeed_30ch', avatarUrl: 'https://example.invalid/a.jpg' },
  figures: { shows: 12004, artists: 23188, venues: 3961, sets: 41220, since: 2007 },
  shows: { favorites: true, list: [1, 2, 3].map((n) => ({ ...show(n), title: `${LONG} ${n}` })) },
  artists: Array.from({ length: 8 }, (_, n) => ({ name: `Grandfather Clock Orchestra ${n}`, times: 40 - n })),
  badges: { names: ['Fifty Nights in One Single Year', 'Home Turf Hero of the Harbor', 'Festival Marathon Finisher', 'Around the World in Venues'], total: 143 },
  passport: { venues: 3961, cities: 419, countries: 44, places: ['Bosnia and Herzegovina', 'Saint Vincent and the Grenadines', 'United Kingdom of Great Britain'] },
  goals: [1, 2, 3].map((n) => ({ label: `See The Grandfather Clock Orchestra and Friends ${n} times`, current: 1200 + n, target: 2500 })),
  bucketList: [1, 2, 3, 4].map((n) => `Paper Kites Club and the Velvet Static ${n}`),
})
const usual = source({ artists: [['Grandfather Clock Orchestra', 21], ['The Quiet Fires of Winter', 14], ['Aurora Vale', 12], ['Glass Pilots', 9], ['Midnight Ferry', 7], ['Lowtide Kids', 5]].map(([name, times]) => ({ name, times })) })
/** What of each block must be readable on a card, whatever else is on it. */
const SIGNS = {
  identity: /@/, figures: /venues/i, shows: /(?:favorite|recent) shows/i, badges: /\d+ badges/i, passport: /passport/i, goals: /goal/i, bucketList: /still to see/i,
}
const signOf = (block, style, from) => (block !== 'artists' ? SIGNS[block] : style === 'bill' ? new RegExp(from.artists[0].name.split(' ')[0], 'i') : /seen most/i)

test('whatever the member turns on is on the card: every combination, in every design, readable and apart', () => {
  const ids = CARD_BLOCKS.map(({ id }) => id)
  for (const [kind, from] of Object.entries({ usual, fullest })) for (const { id: style } of CARD_STYLES) for (let bits = 0; bits < 2 ** ids.length; bits++) {
    const choices = Object.fromEntries(ids.map((id, index) => [id, Boolean(bits & (1 << index))]))
    const on = ids.filter((id) => choices[id])
    const card = drawn(style, cardInput(from, choices), { avatar: picture, posters: new Map([['s1', picture]]) })
    const label = `${kind} ${style} [${on.join(' ')}]`
    assertReadable(card, label)
    for (const id of on) assert.match(card.text, signOf(id, style, from), `${label}: ${id}`)
  }
})

test('with everything on, ordinary names are all there and whole; only lists of very long ones end in a count', () => {
  const everything = Object.fromEntries(CARD_BLOCKS.map(({ id }) => [id, true]))
  for (const { id: style } of CARD_STYLES) {
    const { text } = drawn(style, cardInput(usual, everything))
    assert.doesNotMatch(text, /…|\+\d+ more/, style)
    for (const name of ['Show 1', 'Show 2', 'Show 3', 'Grandfather Clock Orchestra', 'The Quiet Fires of Winter', 'Midnight Ferry', 'Debut', 'Home Turf', 'Netherlands', 'Attend 25 shows 14/25', 'Velvet Static', 'Paper Kites Club']) {
      assert.ok(text.toLowerCase().includes(name.toLowerCase()), `${style}: ${name}`)
    }
  }
})

test('the more there is on a card, the closer it is set; a card with little on it keeps its comfortable sizes', () => {
  const everything = Object.fromEntries(CARD_BLOCKS.map(({ id }) => [id, true]))
  for (const { id: style } of CARD_STYLES) {
    const sizeOf = (choices) => drawn(style, cardInput(usual, choices)).rec.texts.find(({ text }) => text === 'Debut').size
    assert.ok(sizeOf({ ...defaultChoices(), artists: false }) >= 30, style)
    assert.ok(sizeOf(everything) <= sizeOf({ ...defaultChoices(), artists: false }), style)
  }
})

test('every design draws in every theme with the Tally mark and no product name, as one 1080 by 1350 picture', () => {
  assert.deepEqual([CARD.width, CARD.height], [1080, 1350])
  assert.equal(cardFileName('pass'), 'profile-card-pass.png')
  for (const theme of Object.keys(themeRegistry)) for (const { id: style } of CARD_STYLES) {
    const card = drawn(style, cardInput(source(), defaultChoices()), NO_PICTURES, RECAP_COLORS[theme])
    assertReadable(card, `${theme} ${style}`)
    assert.ok(card.rec.marks.length >= 1, 'the Tally mark is the branding')
    assert.doesNotMatch(card.text, /show tracker/i)
  }
})

test('trying a layout out leaves no mark: the picture is the same each time it is drawn', () => {
  const everything = cardInput(fullest, Object.fromEntries(CARD_BLOCKS.map(({ id }) => [id, true])))
  for (const { id: style } of CARD_STYLES) {
    const once = drawn(style, everything).rec
    assert.deepEqual(drawn(style, everything).rec.log, once.log)
    assert.equal(once.log.filter(([kind, x, y, w, h]) => kind === 'rect' && x === 0 && y === 0 && w === 1080 && h === 1350).length, 1, 'the ground is painted once')
  }
})

test('missing pictures: a photo becomes initials, a poster becomes a titled panel; a loaded picture is drawn', () => {
  const input = cardInput(source({ member: { displayName: 'Rowan Vale', username: null, avatarUrl: 'https://example.invalid/a.jpg' } }), defaultChoices())
  const bare = recorder()
  renderCard(bare.pen, 'pass', input, NO_PICTURES, RECAP_COLORS.crimson)
  assert.match(textOf(bare), /RV/)
  assert.equal(bare.images.length, 0)
  const wall = recorder()
  renderCard(wall.pen, 'wall', input, NO_PICTURES, RECAP_COLORS.crimson)
  assert.match(textOf(wall), /SHOW 1/)
  const full = recorder()
  renderCard(full.pen, 'wall', input, { avatar: picture, posters: new Map([['s1', picture]]) }, RECAP_COLORS.crimson)
  assert.equal(full.images.length, 2, 'the photo and the one poster that loaded')
  assert.doesNotMatch(textOf(full), /RV/)
})
