// Show artwork (MAINT-08.2): what the renderer is given, where it puts every string, and what the Download
// control does with the result. Layout runs against a recording canvas with deliberately wide metrics, so a
// layout that holds here has room to spare with Satoshi. All data is synthetic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { recorder } from '../helpers/ui/canvas-recorder.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { FLYERS, SHOWS } from '../helpers/fixtures/artwork-fixtures.mjs'

const root = new URL('../../', import.meta.url)
const stubs = {
  '@/components/ui/toast': 'export const useToast = () => ({ showToast: (toast) => globalThis.artworkTest.toasts.push(toast) })',
  '@/lib/artwork/create': 'export const createArtwork = (...args) => globalThis.artworkTest.create(...args)',
}
registerHooks({
  resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(
    specifier.startsWith('@/components/ui/')
      ? new URL(`${specifier.slice(2)}.tsx`, root).href : specifier, context),
  load: (url, context, next) => (url.startsWith(new URL('components/', root).href) && url.endsWith('.tsx')
    ? transpileTsx(url, { es2022: true }) : next(url, context)),
})

const load = (path) => import(new URL(path, root).href)
const { artworkInput, artworkFileName } = await load('lib/artwork/input.ts')
const { ARTWORK_FORMATS, DEFAULT_ARTWORK_FORMAT } = await load('lib/artwork/formats.ts')
const { renderArtwork } = await load('lib/artwork/render.ts')
const { NEUTRAL_PALETTE, paletteFromPixels } = await load('lib/artwork/palette.ts')
const { COLORWAYS, colorwayFor, showColorway } = await load('lib/artwork/billing.ts')
const { ART_GRADIENTS, generatedShowArt } = await load('lib/artwork/generated-show-art.ts')

const flyerFor = (show) => {
  const size = FLYERS[show.poster_url?.replace('synthetic:', '')]
  return size ? { image: {}, width: size[0], height: size[1], palette: NEUTRAL_PALETTE } : null
}

// The optional names line (FT-0305): five first names and a count, as the server returns them.
const WITH_NAMES = { names: ['Avery', 'Bea', 'Cal M.', 'Cal R.', 'Dominique'], more: 3 }

function draw(show, formatId, flyer = flyerFor(show), attendees = null) {
  const surface = recorder()
  const layout = renderArtwork(surface.pen, artworkInput(show, attendees), formatId, flyer)
  return { ...surface, band: surface.band, layout, words: surface.texts.map((item) => item.text) }
}

const byId = (id) => SHOWS.find((show) => show.id === id)
const squash = (text) => text.toUpperCase().replace(/[\s·]+/g, '')
const MARK_CLEARANCE = 32
const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5

test('the renderer input is an allow-list: no attendance, ticket, note or member data can reach a layout', () => {
  const secret = 'PRIVATE-SENTINEL'
  const input = artworkInput({
    ...byId('typical'), notes: secret, ticket_url: `https://example.com/${secret}`, ticket_provider: secret, google_photos_url: secret,
    myStatus: secret, myTicket: { status: secret, providerOverride: secret, accessMethod: secret },
    rsvps: { going: [{ userId: null, displayName: secret }], maybe: [], not_going: [] }, expenses: [{ amount: secret }],
    series: { id: 's', name: secret, description: secret },
  })
  assert.deepEqual(Object.keys(input).sort(), ['attendees', 'city', 'date', 'flyerUrl', 'headliners', 'local', 'seed', 'support', 'time', 'title', 'venue'])
  assert.equal(input.attendees, null, 'no names unless the member added them')
  assert.doesNotMatch(JSON.stringify(input), new RegExp(secret))
  assert.deepEqual(input.support, ['Marlow Vance', 'Pallas'])
  assert.deepEqual(input.date, { weekday: 'Fri', month: 'Dec', day: '18', year: '2026' }, 'the show-local date, with its year')
  assert.equal(input.time, '9:00 PM')
})

test('the input tidies optional and repeated data', () => {
  const act = (artist, position) => ({ artist, position })
  const input = artworkInput({
    id: 'x', title: '  Spaced   Out ', date_time: 'not a date', time_local: '20:00', venue: 'Hall', city: null, poster_url: '',
    show_artists: [act('  ', 'Headliner'), act('Twice', 'Support'), act('Twice', 'Headliner'), act('twice', 'Local')],
  })
  assert.equal(input.title, 'Spaced Out')
  assert.deepEqual([input.date, input.time, input.city, input.flyerUrl], [null, '', '', null])
  assert.deepEqual([input.headliners, input.support, input.local], [['Twice'], [], []], 'billed once, at the highest position')
})

test('three formats, portrait first and by default', () => {
  assert.deepEqual(ARTWORK_FORMATS.map((f) => [f.id, f.width, f.height]), [['portrait', 1080, 1350], ['square', 1080, 1080], ['story', 1080, 1920]])
  assert.equal(DEFAULT_ARTWORK_FORMAT, 'portrait')
})

test('every fixture, format and layout: no overlapping text, safe bounds, whole flyer, every headliner, counted omissions', () => {
  let renders = 0
  for (const show of SHOWS) {
    for (const format of ARTWORK_FORMATS) {
      for (const flyer of new Set([flyerFor(show), null])) for (const attendees of [null, WITH_NAMES]) {
        const result = draw(show, format.id, flyer, attendees)
        const input = artworkInput(show, attendees)
        const at = `${show.id}/${format.id}/${result.layout}${attendees ? '/names' : ''}`
        renders++
        assert.equal(result.layout, flyer ? 'print' : 'billing', at)
        assert.equal(result.images.length, flyer ? 1 : 0, `${at}: no placeholder image without a flyer`)

        const safe = { left: 0, right: format.width, top: format.safeTop - 1, bottom: format.height - format.safeBottom + 1 }
        const inside = (box) => box.left >= safe.left && box.right <= safe.right && box.top >= safe.top && box.bottom <= safe.bottom
        result.texts.forEach((a, i) => {
          assert.ok(inside(a), `${at}: "${a.text}" leaves the safe area (${Math.round(a.top)}-${Math.round(a.bottom)})`)
          for (const b of result.texts.slice(i + 1)) assert.ok(!overlaps(a, b), `${at}: "${a.text}" overlaps "${b.text}"`)
          for (const image of result.images) assert.ok(!overlaps(a, image), `${at}: "${a.text}" covers the flyer`)
          if (result.band !== null) assert.ok(a.bottom <= result.band || a.top >= result.band, `${at}: "${a.text}" straddles the band`)
          assert.doesNotMatch(a.text.trim(), /^[/,•]|[/•]$|\s,$/, `${at}: stray separator in "${a.text}"`)
          assert.doesNotMatch(a.text, /undefined|null|Invalid|NaN|Upcoming|Past Event/, at)
        })
        assert.equal(result.marks.length, 1, `${at}: one Tally mark`)
        for (const mark of result.marks) {
          assert.ok(inside(mark), `${at}: the mark leaves the safe area`)
          for (const text of result.texts) assert.ok(!overlaps(mark, text), `${at}: the mark overlaps "${text.text}"`)
          // The mark takes room the name used to leave free: text beside it keeps a clear gap, not just no overlap.
          const clear = { ...mark, left: mark.left - MARK_CLEARANCE }
          for (const text of result.texts) assert.ok(!overlaps(clear, text), `${at}: "${text.text}" crowds the mark`)
          for (const image of result.images) assert.ok(!overlaps(mark, image), `${at}: the mark covers the flyer`)
          if (result.band !== null) assert.ok(mark.top >= result.band, `${at}: the mark sits on the band`)
        }
        for (const image of result.images) {
          assert.ok(inside(image), `${at}: the flyer leaves the safe area`)
          assert.ok(Math.abs(image.w / image.h / (flyer.width / flyer.height) - 1) < 0.01, `${at}: the flyer keeps its ratio`)
          assert.ok(image.w <= flyer.width * 2.4, `${at}: a small flyer is not blown up further`)
        }

        const drawn = squash(result.words.join(''))
        for (const name of input.headliners) assert.ok(drawn.includes(squash(name)), `${at}: headliner ${name} is missing`)
        const left = [...input.support, ...input.local].filter((name) => !drawn.includes(squash(name))).length
        const claimed = result.words.reduce((sum, text) => sum + Number(/^\+(\d+) /.exec(text)?.[1] ?? 0), 0)
        assert.equal(claimed - (attendees?.more ?? 0), left, `${at}: ${left} left out but ${claimed - (attendees?.more ?? 0)} announced`)
        if (attendees) for (const name of attendees.names) assert.ok(result.words.includes(name), `${at}: the name ${name} is drawn`)
        if (attendees) assert.ok(result.words.includes('+3 more') && result.words.some((text) => /^(Going|Went)$/.test(text)), `${at}: label and count`)
        assert.ok(result.words.some((text) => text.includes(input.date.year)), `${at}: the year is printed`)
        assert.deepEqual(result.words.filter((text) => text.endsWith('…')), [], `${at}: nothing is ellipsized`)
      }
    }
  }
  assert.ok(renders > 120, 'the sweep ran')
})

test('headliner, support and local support stay distinct', () => {
  // Billing: sized by rank.
  const billing = draw(byId('triple'), 'portrait', null).texts
  const sized = (text) => billing.find((entry) => entry.text === text)
  assert.ok(sized('VELA').size > sized('Brass Weather').size, 'Billing: headliners are set larger than support')
  assert.ok(sized('Brass Weather').size >= sized('DJ Halcyon').size)
  assert.ok(sized('Local support'), 'Billing: local acts are labelled')
  // Print (MAINT-22, 22F): one inline lineup, headliners bold and support regular, local support on its own labelled line.
  const print = draw(byId('triple'), 'portrait')
  const weightOf = (text) => Number(/^(\d+) /.exec(print.log.find((entry) => entry[0] === 'text' && entry[1] === text)[4])[1])
  const set = (text) => print.texts.find((entry) => entry.text === text)
  for (const name of ['VELA', 'Kaito Ruin', 'Ottoline']) assert.equal(weightOf(name), 900, `Print: headliner ${name} is bold`)
  assert.equal(weightOf('Brass Weather'), 400, 'Print: support is regular weight')
  assert.equal(set('VELA').size, set('Brass Weather').size, 'Print: headliners and support share one inline line size')
  assert.equal(set('VELA').top, set('Kaito Ruin').top, 'Print: headliners sit inline')
  assert.ok(set('Local support'), 'Print: local acts are labelled')
  assert.ok(set('DJ Halcyon').size <= set('Brass Weather').size, 'Print: local support is never larger than the lineup')
  assert.ok(set('DJ Halcyon').top > set('Brass Weather').top, 'Print: local support follows the lineup')
})

test('titles and artist names: Billing does not repeat them; Print always lists every headliner', () => {
  const count = (result, needle) => result.words.filter((text) => squash(text).includes(squash(needle))).length
  assert.equal(count(draw(byId('short'), 'portrait', null), 'KOI'), 1, 'Billing: the headliner is the title')
  const billing = draw(byId('typical'), 'portrait', null)
  assert.ok(billing.words.includes('Afterbloom Tour') && billing.words.includes('NIGHT'), 'Billing: only the tour name sits above the headliner')
  assert.equal(count(billing, 'Night'), 1)
  // Print: the lineup comes from the billing, so a headliner named in the title is still listed, once, in the lineup.
  const print = draw(byId('typical'), 'portrait')
  assert.equal(count(print, 'Night Orchard'), 2, 'Print: title and lineup')
  assert.ok(print.words.includes('Night Orchard'), 'Print: the headliner is listed as billed')
  assert.equal(count(draw(byId('short'), 'portrait'), 'KOI'), 2, 'Print: a title that is only the headliner still has a lineup')
  // A name inside a longer word is not a mention.
  const koinonia = { ...byId('short'), title: 'Koinonia Social' }
  assert.ok(draw(koinonia, 'portrait').words.includes('KOI'), 'Print still lists the headliner')
  // No act appears twice in the lineup, and billing order is kept: headliners, then support.
  const triple = draw(byId('triple'), 'portrait').words
  const order = ['VELA', 'Kaito Ruin', 'Ottoline', 'Brass Weather'].map((name) => triple.indexOf(name))
  assert.deepEqual([...order].sort((x, y) => x - y), order, 'Print: billing order')
  for (const name of ['VELA', 'Kaito Ruin', 'Ottoline', 'Brass Weather', 'DJ Halcyon']) assert.equal(triple.filter((text) => text === name).length, 1, name)
})

test('a very long title is the one thing that may be shortened, and says so', () => {
  const show = { ...byId('short'), title: 'Endless '.repeat(90), show_artists: [{ artist: 'KOI', position: 'Headliner' }] }
  for (const flyer of [undefined, null]) {
    const { words, texts } = draw(show, 'square', flyer)
    assert.ok(words.some((text) => squash(text).includes('KOI')))
    assert.ok(texts.every((item, i) => texts.slice(i + 1).every((other) => !overlaps(item, other))))
  }
})

test('show image names (FT-0305): members who keep their name out are counted, never named; with nobody to count there is no line', () => {
  for (const flyer of [undefined, null]) {
    const all = draw(byId('typical'), 'portrait', flyer, { names: [], more: 4 })
    assert.ok(all.words.includes('4 members') && all.words.some((text) => /^(Going|Went)$/.test(text)), all.words.join('|'))
    assert.ok(!all.words.some((text) => /^\+\d+ more$/.test(text)))
    assert.ok(draw(byId('typical'), 'portrait', flyer, { names: [], more: 1 }).words.includes('1 member'))
    assert.deepEqual(draw(byId('typical'), 'portrait', flyer, { names: [], more: 0 }).log, draw(byId('typical'), 'portrait', flyer).log, 'nobody Going: the plain picture')
  }
})

test('the same show always renders the same way', () => {
  for (const format of ARTWORK_FORMATS) {
    for (const flyer of [undefined, null]) {
      assert.deepEqual(draw(byId('festival'), format.id, flyer).log, draw(byId('festival'), format.id, flyer).log)
    }
  }
  assert.equal(colorwayFor('show-123'), colorwayFor('show-123'))
  assert.equal(new Set(Array.from({ length: 200 }, (_, i) => colorwayFor(`show-${i}`))).size, COLORWAYS.length)
})

function luminance([r, g, b]) {
  const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * x + 0.7152 * y + 0.0722 * z
}
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (high + 0.05) / (low + 0.05)
}
const hex = (value) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16))
function hslRgb(css) {
  const [h, s, l] = /hsl\((\d+) (\d+)% (\d+)%\)/.exec(css).slice(1).map(Number)
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100)
  const f = (n) => 255 * (l / 100 - a * Math.max(-1, Math.min(((n + h / 30) % 12) - 3, 9 - ((n + h / 30) % 12), 1)))
  return [f(0), f(8), f(4)]
}

const channels = (value) => (value.startsWith('#') ? hex(value) : value.match(/\d+/g).map(Number))
/** An RGBA sample made of [color, pixel count] areas. */
const sample = (...areas) => areas.flatMap(([color, count]) => Array.from({ length: count }, () => [...color, 255]).flat())
const hueOf = (value) => {
  const [r, g, b] = channels(value).map((v) => v / 255)
  const max = Math.max(r, g, b)
  const range = max - Math.min(r, g, b)
  const h = max === r ? ((g - b) / range) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  return (h * 60 + 360) % 360
}
const readable = (palette, label) => {
  const [ground, accent, onAccent] = [palette.ground, palette.accent, palette.onAccent].map(channels)
  assert.ok(contrast(accent, ground) >= 4.5, `${label}: accent on ground`)
  assert.ok(contrast(onAccent, accent) >= 4.5, `${label}: band text on accent`)
  // The softest text on the ground is the 84% white of support and local acts.
  assert.ok(contrast(ground.map((channel) => channel * 0.16 + 255 * 0.84), ground) >= 4.5, `${label}: text on ground`)
}

test('the image of a show without a flyer has the colours of its placeholder, and all of its text is readable on them', () => {
  const seen = new Set()
  for (let i = 0; i < 200; i += 1) {
    const { gradient } = generatedShowArt({ id: `show-${i}`, title: 'Any' })
    const way = showColorway(`show-${i}`, 'Any')
    assert.equal(way.ground, gradient.from)
    seen.add(gradient.name)
    for (const [ink, ground] of [[way.hi, way.ground], [way.hi, way.end], [way.lo, way.ground], [way.lo, way.end], [way.on, way.hi]]) {
      assert.ok(contrast(hex(ink), hex(ground)) >= 4.5, `${gradient.name}: ${ink} on ${ground}`)
    }
  }
  assert.equal(seen.size, ART_GRADIENTS.length)
  const { log } = draw(byId('festival'), 'square', null)
  const way = showColorway(byId('festival').id, byId('festival').title)
  assert.deepEqual(log.find(([kind]) => kind === 'rect').at(-1).stops, [[0, way.ground], [1, way.end]])
})

test('text stays readable on any sampled palette and on every colorway', () => {
  readable(NEUTRAL_PALETTE, 'neutral')
  for (let hue = 0; hue < 360; hue += 5) {
    for (const [saturation, lightness] of [[15, 50], [40, 30], [70, 50], [100, 50], [100, 92]]) {
      const color = hslRgb(`hsl(${hue} ${saturation}% ${lightness}%)`).map(Math.round)
      readable(paletteFromPixels(sample([color, 64])), `${hue}/${saturation}/${lightness}`)
      readable(paletteFromPixels(sample([[10, 20, 60], 60], [color, 4])), `navy with ${hue}/${saturation}/${lightness}`)
    }
  }
  for (const way of COLORWAYS) {
    for (const [ink, ground] of [[way.hi, way.ground], [way.lo, way.ground], [way.on, way.hi]]) {
      assert.ok(contrast(hex(ink), hex(ground)) >= 4.5, `${ink} on ${ground}`)
    }
  }
})

test('colour extraction: the accent is the vivid colour, not the largest, with fixed fallbacks', () => {
  const navy = [10, 20, 70]
  const yellow = [250, 200, 20]
  const mostlyNavy = sample([navy, 2160], [yellow, 144])
  const palette = paletteFromPixels(mostlyNavy)
  assert.deepEqual(paletteFromPixels(mostlyNavy), palette, 'the same pixels give the same colours')
  assert.ok(Math.abs(hueOf(palette.accent) - 47) < 8, `a small yellow area is the accent, not ${palette.accent}`)
  assert.ok(Math.abs(hueOf(palette.ground) - 230) < 12, `the ground follows the dominant navy, not ${palette.ground}`)
  const speck = paletteFromPixels(sample([[40, 80, 200], 2298], [yellow, 6]))
  assert.ok(Math.abs(hueOf(speck.accent) - 225) < 12, 'stray pixels are ignored')

  const muted = paletteFromPixels(sample([[150, 130, 108], 2304]))
  assert.notDeepEqual(muted, NEUTRAL_PALETTE)
  assert.ok(Math.abs(hueOf(muted.accent) - 31) < 8, 'a muted flyer keeps a tint of its own hue')
  for (const pixels of [[], sample([[128, 128, 128], 20], [[0, 0, 0], 20], [[255, 255, 255], 20]), [220, 30, 40, 0]]) {
    assert.equal(paletteFromPixels(pixels), NEUTRAL_PALETTE)
  }
})

test('Print: one palette for all three formats, the venue band to the foot, and the flyer leads', () => {
  const palette = paletteFromPixels(sample([[40, 10, 70], 2000], [[255, 60, 140], 304]))
  const flyer = { image: {}, width: 1200, height: 1800, palette }
  for (const format of ARTWORK_FORMATS) {
    const { log, texts, images, band } = draw(byId('typical'), format.id, flyer)
    const rects = log.filter(([kind]) => kind === 'rect')
    assert.ok(rects.some(([, x, y, w, h, fill]) => x === 0 && y === 0 && w === format.width && h === format.height && fill === palette.ground))
    const foot = rects.find(([, x, y, , , fill]) => x === 0 && y > 0 && fill === palette.accent)
    assert.equal(foot[2] + foot[4], format.height, `${format.id}: the band runs to the edge, on a Story too`)
    assert.ok(texts.every((item) => item.bottom <= band || item.top >= band), `${format.id}: no text straddles the band`)
    assert.ok(texts.some((item) => item.text === 'SHOW TRACKER' && item.top > band))
    assert.ok(texts.some((item) => item.color === palette.accent), `${format.id}: the date takes the accent`)
    const usable = format.height - format.safeTop - format.safeBottom
    assert.ok(images[0].h / usable >= 0.5, `${format.id}: the flyer has ${Math.round((images[0].h / usable) * 100)}% of the usable height`)
  }
  // A wide flyer is limited by width alone, so it runs edge to edge.
  assert.equal(draw(byId('typical'), 'portrait', { image: {}, width: 1920, height: 1080, palette }).images[0].w, 1080)
})

test('the product name carries the Tally mark before it, in its colour, without moving its edge (DEC-500 D-7)', () => {
  for (const format of ARTWORK_FORMATS) {
    for (const [show, flyer] of [[byId('typical'), undefined], [byId('typical'), null]]) {
      const result = draw(show, format.id, flyer)
      const name = result.texts.find((item) => /^show tracker$/i.test(item.text))
      const [mark] = result.marks
      const at = `${format.id}/${result.layout}`
      assert.ok(name && mark, `${at}: the name and the mark`)
      assert.equal(mark.strokes.length, 5, `${at}: four beams and the strike`)
      assert.ok(mark.strokes.every((s) => s.cap === 'round' && s.color === name.color && s.points.length === 2), `${at}: one colour, round caps`)
      const cap = name.size * 0.74
      assert.ok(Math.abs(mark.bottom - mark.top - cap * 1.45) < 0.01, `${at}: the mark's ink is 1.45 cap heights`)
      assert.ok(Math.abs(name.left - mark.right - cap * 0.55) < 0.01, `${at}: a 0.55 cap-height gap before the name`)
      assert.ok(Math.abs((mark.top + mark.bottom) / 2 - (name.top + cap / 2)) < 0.01, `${at}: centred on the capitals`)
      if (result.layout === 'print') assert.ok(Math.abs(name.right - (format.width - 56)) < 0.01, `${at}: the name keeps its right edge`)
      else assert.ok(Math.abs((mark.left + name.right) / 2 - format.width / 2) < 0.01, `${at}: mark and name are centred together`)
    }
  }
})

test('a member who leaves the name off gets the mark alone, where the group was (FT-0388)', () => {
  for (const format of ARTWORK_FORMATS) {
    for (const flyer of [undefined, null]) {
      const surface = recorder()
      const layout = renderArtwork({ ...surface.pen, noBrandName: true }, artworkInput(byId('typical'), null), format.id, flyer === null ? null : flyerFor(byId('typical')))
      const at = `${format.id}/${layout}`
      assert.ok(!surface.texts.some((item) => /show tracker/i.test(item.text)), `${at}: no name`)
      assert.equal(surface.marks.length, 1, `${at}: the mark stays`)
      const [mark] = surface.marks
      if (layout === 'print') assert.ok(Math.abs(mark.right - (format.width - 56)) < 0.01, `${at}: at the right edge`)
      else assert.ok(Math.abs((mark.left + mark.right) / 2 - format.width / 2) < 0.01, `${at}: centred`)
    }
  }
})

test('file names keep any script and never collapse to dashes', () => {
  assert.equal(artworkFileName('Night Orchard: Afterbloom Tour!', 'story'), 'Night-Orchard-Afterbloom-Tour-story.png')
  assert.equal(artworkFileName('東京シンドローム', 'portrait'), '東京シンドローム-portrait.png')
  assert.equal(artworkFileName('?!/\\..', 'square'), 'show-square.png')
  assert.ok(artworkFileName('a'.repeat(300), 'square').length < 100)
})

test('a flyer that is missing, corrupt, slow or tiny is not used', async (t) => {
  const { loadFlyer, createArtwork } = await load('lib/artwork/create.ts')
  const { restore } = installDom()
  t.after(restore)
  let behaviour
  const sources = []
  window.Image = class {
    set src(value) { sources.push(value) }
    decode() { return behaviour.fail ? Promise.reject(new Error('bad')) : behaviour.hang ? new Promise(() => {}) : Promise.resolve() }
    get naturalWidth() { return behaviour.width }
    get naturalHeight() { return behaviour.height }
  }
  const canvases = []
  const surface = recorder()
  t.mock.method(window.HTMLCanvasElement.prototype, 'getContext', function () {
    canvases.push(this)
    // The 48px sampling canvas cannot be read: the palette falls back.
    return this.width === 48 ? { drawImage() {}, getImageData() { throw new Error('tainted') } } : surface.pen.ctx
  })
  let encoded
  t.mock.method(window.HTMLCanvasElement.prototype, 'toBlob', function (done) { encoded = [this.width, this.height]; done(new Blob(['png'])) })

  behaviour = { fail: true }
  assert.equal(await loadFlyer('https://example.com/a.jpg'), null)
  assert.equal(sources[0], '/api/image-proxy?url=https%3A%2F%2Fexample.com%2Fa.jpg', 'loaded through the same-origin proxy')
  behaviour = { width: 40, height: 900 }
  assert.equal(await loadFlyer('https://example.com/a.jpg'), null)
  behaviour = { width: 800, height: 1200 }
  assert.equal((await loadFlyer('https://example.com/a.jpg')).palette, NEUTRAL_PALETTE)

  t.mock.timers.enable({ apis: ['setTimeout'] })
  behaviour = { hang: true }
  const slow = loadFlyer('https://example.com/a.jpg')
  t.mock.timers.tick(10_000)
  assert.equal(await slow, null)
  t.mock.timers.reset()

  behaviour = { fail: true }
  const failed = await createArtwork(artworkInput(byId('typical')), 'story')
  assert.deepEqual([failed.layout, failed.flyerFailed, encoded], ['billing', true, [1080, 1920]])
  assert.equal(canvases.at(-1).width, 0, 'the canvas is released')
  const none = await createArtwork(artworkInput(byId('noart')), 'portrait')
  assert.deepEqual([none.layout, none.flyerFailed, encoded], ['billing', false, [1080, 1350]])
})

test('Show image (FC-048, QA-002/QA-010): a preview of the exact PNG, then Download on a desktop or Share alone on a phone', async (t) => {
  const { dom, window, restore } = installDom({
    extraGlobals: { CustomEvent: null, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, navigator: null },
  })
  const nav = { userAgent: 'Desktop' }
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true })
  Object.defineProperty(globalThis, 'CustomEvent', { value: window.CustomEvent, configurable: true })
  Object.defineProperty(globalThis, 'requestAnimationFrame', { value: window.requestAnimationFrame.bind(window), configurable: true })
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: window.cancelAnimationFrame.bind(window), configurable: true })
  Object.defineProperty(globalThis, 'NodeFilter', { value: window.NodeFilter, configurable: true })
  Object.defineProperty(globalThis, 'HTMLInputElement', { value: window.HTMLInputElement, configurable: true })
  const calls = []
  const blobs = []
  const state = { toasts: [], create: async (input, format) => {
    calls.push([input, format])
    const blob = new Blob([`png:${format}`])
    blobs.push(blob)
    return { blob, layout: 'billing', flyerFailed: false }
  } }
  globalThis.artworkTest = state
  const saved = []
  t.mock.method(window.HTMLAnchorElement.prototype, 'click', function () { saved.push(this.download) })
  let objectUrls = 0
  t.mock.method(URL, 'createObjectURL', () => `blob:preview-${++objectUrls}`)
  const revoke = t.mock.method(URL, 'revokeObjectURL')
  const realTimeout = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (run, delay, ...rest) => realTimeout(run, delay === 30_000 ? 0 : delay, ...rest))
  const { createRoot } = await import('react-dom/client')
  const { ShareShowImage } = await load('components/ShareShowImage.tsx')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(() => reactRoot.unmount())
    delete globalThis.artworkTest
    restore()
  })
  const mount = async () => {
    await act(() => reactRoot.render(null))
    await act(() => reactRoot.render(createElement(ShareShowImage, { show: byId('typical') })))
  }
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  // Dialog actions by visible text (the page trigger also reads "Download"); the trigger by its accessible name.
  const button = (name) => [...document.querySelectorAll('[role="dialog"] button')].find((node) => node.textContent.trim() === name)
    ?? [...document.querySelectorAll('button')].find((node) => node.getAttribute('aria-label') === name)
  const click = async (node) => { await act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }); await settle() }
  const preview = () => document.querySelector('.show-artwork-stage img')
  const radio = (label) => [...document.querySelectorAll('input[type="radio"]')].find((input) => input.closest('label')?.textContent.includes(label))

  // Desktop: the trigger opens a preview; nothing is saved until Download.
  await mount()
  await click(button('Download show image'))
  assert.match(document.body.textContent, /Download show image/)
  assert.equal(calls.at(-1)[1], 'portrait', 'the default size is drawn for the preview')
  assert.equal(preview().getAttribute('src'), 'blob:preview-1')
  assert.match(preview().getAttribute('alt'), /Portrait, 1080 by 1350/)
  assert.doesNotMatch(document.body.textContent, /Print|Billing/, 'the layout is not the member\'s choice')
  assert.equal(saved.length, 0)
  // Choosing another size previews that size; going back reuses the PNG already made.
  await act(async () => { radio('Square').click() })
  await settle()
  assert.equal(calls.at(-1)[1], 'square')
  assert.match(document.body.textContent, /1080 × 1080/)
  await act(async () => { radio('Portrait').click() })
  await settle()
  assert.equal(calls.length, 2, 'Portrait is not drawn twice')
  // Cancel saves nothing and releases the previews.
  await click(button('Cancel'))
  assert.equal(saved.length, 0)
  assert.equal(revoke.mock.callCount(), 2, 'both previews are released on close')
  // Download saves the previewed size.
  await click(button('Download show image'))
  await act(async () => { radio('Story').click() })
  await settle()
  await click(button('Download'))
  assert.deepEqual(saved, ['Night-Orchard-Afterbloom-Tour-story.png'])
  assert.equal(state.toasts.at(-1).title, 'Image downloaded')
  assert.equal(document.querySelector('.show-artwork-stage'), null, 'the dialog closes after saving')

  // Phone with file sharing: the trigger and the dialog say Share, there is no Download, and the shared file is the
  // previewed PNG. Cancelling the share sheet keeps the preview open; a refused share still downloads.
  const shared = []
  let failure = null
  Object.assign(nav, { userAgent: 'iPhone', canShare: () => true, share: async ({ files }) => { shared.push(files[0]); if (failure) throw Object.assign(new Error(failure), { name: failure }) } })
  await mount()
  await click(button('Share show image'))
  assert.equal(button('Download'), undefined)
  assert.equal(button('Save image'), undefined)
  await click(button('Share'))
  assert.equal(shared.length, 1)
  assert.equal(await shared[0].text(), await blobs.at(-1).text(), 'the shared file is the preview')
  assert.equal(document.querySelector('.show-artwork-stage'), null)
  failure = 'AbortError'
  await click(button('Share show image'))
  await click(button('Share'))
  assert.ok(document.querySelector('.show-artwork-stage img'), 'cancelling the share sheet keeps the preview')
  failure = 'NotAllowedError'
  await click(button('Share'))
  assert.equal(saved.length, 2, 'a refused share downloads instead')
  assert.match(state.toasts.at(-1).description, /Sharing is not available here/)

  // A phone without file sharing keeps Save image.
  Object.assign(nav, { canShare: () => false })
  await mount()
  await click(button('Download show image'))
  await click(button('Save image'))
  assert.equal(saved.length, 3)

  // Failure is announced in the preview with a retry; nothing is saved.
  t.mock.method(console, 'error', () => {})
  state.create = async () => { throw new Error('boom') }
  await mount()
  await click(button('Download show image'))
  assert.match(document.body.textContent, /The image could not be created\./)
  assert.equal(button('Save image').disabled, true)
  assert.equal(saved.length, 3)
})

test('Copy info text (FT-0207): the menu and the share window copy the same words, in the same order', async () => {
  const { formatShowAsText } = await load('lib/show-share.ts')
  const show = { ...byId('typical'), notes: 'Doors 9 PM.', ticket_url: 'https://tix.example.test/e/1' }
  const text = formatShowAsText(show, 'https://tracker.example.test')
  assert.match(text, /^Night Orchard: Afterbloom Tour\n\n/)
  assert.match(text, /\n\nNotes: Doors 9 PM\.\n\nTickets: https:\/\/tix\.example\.test\/e\/1\n\nLink: https:\/\/tracker\.example\.test\/shows\/[^\n]+$/)
  // Without a ticket page the ticket line is simply absent; the link stays last.
  const bare = formatShowAsText({ ...byId('typical'), ticket_url: null, notes: null }, 'https://tracker.example.test')
  assert.doesNotMatch(bare, /Tickets:|Notes:/)
  assert.match(bare.split('\n').at(-1), /^Link: https:\/\/tracker\.example\.test\/shows\//)
  // Who is going or went is never part of it.
  assert.doesNotMatch(text, /Avery|Bea|Going|Went/)
})

test('the saved image, Copy info and Copy lineup give the day and clock at the venue, and name a zone that is not Eastern (FT-0321)', async () => {
  const { formatShowAsText, formatLineupAsText } = await load('lib/show-share.ts')
  const { formatUserTime, formatShowClock } = await load('lib/time.ts')
  for (const [name, date_time, time_local, venue_time_zone, day, clock] of [
    ['a late show in Los Angeles is still Friday', '2099-06-06T05:00:00Z', '22:00', 'America/Los_Angeles', 'Fri Jun 5 2099', '10:00 PM PDT'],
    ['an after-midnight set belongs to its own date', '2099-06-06T08:30:00Z', '01:30', 'America/Los_Angeles', 'Sat Jun 6 2099', '1:30 AM PDT'],
    ['Tokyo is a day ahead of Boston', '2099-04-01T10:00:00Z', '19:00', 'Asia/Tokyo', 'Wed Apr 1 2099', '7:00 PM GMT+9'],
    ['just past midnight in London, winter', '2099-01-11T00:30:00Z', '00:30', 'Europe/London', 'Sun Jan 11 2099', '12:30 AM GMT'],
    ['New Year in Sydney', '2098-12-31T13:15:00Z', '00:15', 'Australia/Sydney', 'Thu Jan 1 2099', '12:15 AM GMT+11'],
    ['a venue with a half-hour zone', '2099-02-14T15:00:00Z', '20:30', 'Asia/Kolkata', 'Sat Feb 14 2099', '8:30 PM GMT+5:30'],
    ['Eastern has no label', '2099-06-06T02:00:00Z', '22:00', 'America/New_York', 'Fri Jun 5 2099', '10:00 PM'],
    ['no zone stays Eastern', '2099-06-06T02:00:00Z', '22:00', null, 'Fri Jun 5 2099', '10:00 PM'],
    ['an unknown zone stays Eastern', '2099-06-06T02:00:00Z', '22:00', 'Mars/Olympus', 'Fri Jun 5 2099', '10:00 PM'],
    ['no clock entered', '2099-06-06T05:00:00Z', '', 'America/Los_Angeles', 'Fri Jun 5 2099', ''],
  ]) {
    const show = { ...byId('typical'), date_time, time_local, venue_time_zone }
    const { date, time } = artworkInput(show)
    assert.equal(`${date.weekday} ${date.month} ${date.day} ${date.year}`, day, name)
    assert.equal(time, clock, name)
    const when = [formatUserTime(date_time, '', venue_time_zone), formatShowClock(date_time, time_local, venue_time_zone)].filter(Boolean).join(', ')
    assert.equal(when.replace(/[,]/g, ''), [day, clock].filter(Boolean).join(' '), `${name}: the show page says the same`)
    assert.equal(formatShowAsText(show, 'https://tracker.example.test').split('\n')[2], when, name)
    assert.ok(formatLineupAsText(show).split('\n')[1].startsWith(`${when} · `), name)
    for (const format of ARTWORK_FORMATS) for (const flyer of [undefined, null]) {
      const printed = squash(draw(show, format.id, flyer).words.join(' '))
      assert.ok(printed.includes(squash(`${date.weekday} ${date.month} ${date.day}`)), `${name} ${format.id}`)
      if (clock) assert.ok(printed.includes(squash(clock)), `${name} ${format.id}: ${printed.slice(0, 80)}`)
    }
  }
})

test('Show image names (FT-0305) and Copy info (FT-0207) in the share window', async (t) => {
  const { dom, window, restore } = installDom({
    extraGlobals: { CustomEvent: null, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, navigator: null },
  })
  const nav = { userAgent: 'Desktop' }
  Object.defineProperty(globalThis, 'navigator', { value: nav, configurable: true })
  Object.defineProperty(globalThis, 'CustomEvent', { value: window.CustomEvent, configurable: true })
  Object.defineProperty(globalThis, 'requestAnimationFrame', { value: window.requestAnimationFrame.bind(window), configurable: true })
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: window.cancelAnimationFrame.bind(window), configurable: true })
  Object.defineProperty(globalThis, 'NodeFilter', { value: window.NodeFilter, configurable: true })
  Object.defineProperty(globalThis, 'HTMLInputElement', { value: window.HTMLInputElement, configurable: true })
  const calls = []
  const state = { toasts: [], create: async (input, format) => { calls.push([input, format]); return { blob: new Blob([`png:${format}:${input.attendees ? 'names' : 'plain'}`]), layout: 'billing', flyerFailed: false } } }
  globalThis.artworkTest = state
  let objectUrls = 0
  t.mock.method(URL, 'createObjectURL', () => `blob:preview-${++objectUrls}`)
  t.mock.method(URL, 'revokeObjectURL')
  const fetched = []
  let reply = { ok: true, body: { names: ['Avery', 'Cal M.', 'Cal R.'], more: 2 } }
  Object.defineProperty(globalThis, 'fetch', { configurable: true, writable: true, value: async (url) => {
    // The window reads the export name preference each time it opens (FT-0388); it says nothing about the show.
    if (String(url) === '/api/profile/export-brand-name') return { ok: true, json: async () => ({ export_brand_name: true }) }
    fetched.push(String(url))
    return { ok: reply.ok, json: async () => reply.body }
  } })
  const { createRoot } = await import('react-dom/client')
  const { ShareShowImage } = await load('components/ShareShowImage.tsx')
  const reactRoot = createRoot(dom.window.document.getElementById('root'))
  t.after(async () => {
    await act(() => reactRoot.unmount())
    delete globalThis.artworkTest
    restore()
  })
  const upcoming = { ...byId('typical'), date_time: '2099-06-01T02:00:00Z' }
  const past = { ...byId('typical'), date_time: '2001-06-01T02:00:00Z' }
  const mount = async (show) => {
    await act(() => reactRoot.render(null))
    await act(() => reactRoot.render(createElement(ShareShowImage, { show })))
  }
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
  const button = (name) => [...document.querySelectorAll('[role="dialog"] button')].find((node) => node.textContent.trim() === name)
    ?? [...document.querySelectorAll('button')].find((node) => node.getAttribute('aria-label') === name)
  const click = async (node) => { await act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }); await settle() }
  const toggle = () => document.querySelector('[role="dialog"] [role="switch"]')
  const note = () => document.querySelector('[role="dialog"] [role="status"]').textContent

  // Upcoming: off by default, so nothing is requested and the picture carries no names.
  await mount(upcoming)
  await click(button('Download show image'))
  assert.equal(toggle().getAttribute('aria-checked'), 'false')
  assert.match(document.querySelector(`[role="dialog"] label[for="${toggle().id}"]`).textContent, /Show who is going/)
  assert.equal(calls.at(-1)[0].attendees, null)
  assert.deepEqual(fetched, [])
  // On: the names come from the server, once, and the picture is drawn again with them.
  await click(toggle())
  assert.deepEqual(fetched, [`/api/shows/${upcoming.id}/attendee-names`])
  assert.deepEqual(calls.at(-1)[0].attendees, { label: 'Going', names: ['Avery', 'Cal M.', 'Cal R.'], more: 2 })
  assert.equal(toggle().getAttribute('aria-checked'), 'true')
  assert.equal(note(), 'The image will read: Going: Avery Cal M. Cal R. +2 more')
  // Off and on again reuse what was loaded and what was drawn.
  const drawn = calls.length
  await click(toggle())
  assert.equal(calls.length, drawn, 'the plain picture is still there')
  assert.equal(calls.at(-1)[0].attendees !== null, true)
  await click(toggle())
  assert.equal(fetched.length, 1, 'the names are not requested twice')
  assert.equal(calls.length, drawn, 'the picture with names is still there')
  await click(button('Cancel'))

  // Past: the same switch says who went, and the picture says "Went".
  await mount(past)
  await click(button('Download show image'))
  assert.match(document.querySelector(`[role="dialog"] label[for="${toggle().id}"]`).textContent, /Show who went/)
  await click(toggle())
  assert.equal(calls.at(-1)[0].attendees.label, 'Went')
  await click(button('Cancel'))

  // A failed request leaves the names off and says so.
  reply = { ok: false, body: { error: 'x' } }
  await mount({ ...upcoming, id: 'show-2' })
  await click(button('Download show image'))
  await click(toggle())
  assert.equal(toggle().getAttribute('aria-checked'), 'false')
  assert.match(note(), /The names could not be loaded/)
  assert.equal(calls.at(-1)[0].attendees, null)
  await click(button('Cancel'))

  // Everyone Going keeps their name out: the picture counts them and names nobody, and the note says so.
  reply = { ok: true, body: { names: [], more: 3 } }
  await mount({ ...upcoming, id: 'show-4' })
  await click(button('Download show image'))
  await click(toggle())
  assert.deepEqual(calls.at(-1)[0].attendees, { label: 'Going', names: [], more: 3 })
  assert.match(note(), /Nobody marked Going shares their name, so the image shows the count only/)
  await click(button('Cancel'))

  // Nobody is Going: the switch stays on, the picture stays plain, and the note says why.
  reply = { ok: true, body: { names: [], more: 0 } }
  await mount({ ...upcoming, id: 'show-3' })
  await click(button('Download show image'))
  await click(toggle())
  assert.equal(toggle().getAttribute('aria-checked'), 'true')
  assert.match(note(), /No member is marked Going yet/)
  assert.equal(calls.at(-1)[0].attendees, null)

  // Copy info: the clipboard gets the show's own info text (the same function as the actions menu), without names; a refused clipboard falls back, and a refused fallback says so.
  const { formatShowAsText } = await load('lib/show-share.ts')
  const written = []
  nav.clipboard = { writeText: async (text) => { written.push(text) } }
  await click(button('Copy info'))
  assert.deepEqual(written, [formatShowAsText({ ...upcoming, id: 'show-3' }, globalThis.window.location.origin)])
  assert.equal(state.toasts.at(-1).title, 'Show info copied')
  nav.clipboard = { writeText: async () => { throw new Error('denied') } }
  const commands = []
  window.document.execCommand = (name) => { commands.push(name); return true }
  await click(button('Copy info'))
  assert.deepEqual(commands, ['copy'])
  assert.equal(state.toasts.at(-1).title, 'Show info copied')
  window.document.execCommand = () => false
  await click(button('Copy info'))
  assert.equal(state.toasts.at(-1).title, 'Couldn’t copy')
  assert.equal(document.querySelector('[role="dialog"] textarea'), null, 'the fallback field is removed')
})
