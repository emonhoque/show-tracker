// Event Companion redesign: the poster accent (lib/companion/accent.ts) and what the big "now" block says
// (lib/companion/board.ts). Pure rules, synthetic pixels and a synthetic show; nothing reaches a network or a database.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const load = (path) => import(new URL(path, root).href)
const { accentFrom, accentVariables, contrastOf, fitRole, fromHsl, huesFromPixels, parseColor, toHsl } = await load('lib/companion/accent.ts')
const { boardOf, clockParts } = await load('lib/companion/board.ts')
const { showWindow } = await load('lib/companion/lifecycle.ts')

/** RGBA data: `parts` is a list of [r, g, b, pixelCount]. */
const poster = (parts) => Uint8ClampedArray.from(parts.flatMap(([r, g, b, count]) => Array.from({ length: count }, () => [r, g, b, 255]).flat()))
const DARK_CARD = [30, 30, 30]
const LIGHT_CARD = [246, 246, 246]
const hue = (rgb) => toHsl(rgb)[0]
const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

test('a poster gives its most vivid hue first and a distinct second hue', () => {
  const { primary, secondary } = huesFromPixels(poster([[200, 30, 40, 400], [30, 70, 200, 150], [20, 20, 20, 450]]))
  assert.ok(primary && secondary)
  assert.ok(apart(hue(primary), 355) < 20, `primary is red, got hue ${hue(primary)}`)
  assert.ok(apart(hue(secondary), 225) < 25, `secondary is blue, got hue ${hue(secondary)}`)
})

test('a greyscale, black-and-white or empty poster has no colour', () => {
  assert.deepEqual(huesFromPixels(poster([[128, 128, 128, 300], [0, 0, 0, 300], [255, 255, 255, 300]])), { primary: null, secondary: null })
  assert.deepEqual(huesFromPixels(new Uint8ClampedArray(0)), { primary: null, secondary: null })
  // Transparent pixels never count.
  assert.deepEqual(huesFromPixels(Uint8ClampedArray.from([200, 30, 40, 0, 200, 30, 40, 10])), { primary: null, secondary: null })
})

test('stray pixels below the noise floor are ignored', () => {
  const { primary } = huesFromPixels(poster([[20, 20, 20, 5000], [30, 200, 60, 3]]))
  assert.equal(primary, null)
})

test('a poster with one clear hue still gets a second, 40 degrees along', () => {
  const hues = huesFromPixels(poster([[200, 30, 40, 500], [15, 15, 15, 500]]))
  assert.equal(hues.secondary, null)
  const accent = accentFrom(hues, DARK_CARD)
  assert.ok(accent)
  assert.notEqual(accent.primary.fill, accent.secondary.fill)
})

test('every hue, on a dark and a light card, is text-safe, a visible fill, and has readable ink', () => {
  for (const card of [DARK_CARD, LIGHT_CARD, [0, 0, 0], [255, 255, 255]]) {
    for (let h = 0; h < 360; h += 5) {
      for (const [s, l] of [[0.4, 0.3], [0.7, 0.5], [0.95, 0.5], [0.9, 0.8], [0.5, 0.2]]) {
        const role = fitRole(fromHsl(h, s, l), card)
        const [text, fill, ink] = [role.text, role.fill, role.ink].map(parseColor)
        assert.ok(contrastOf(text, card) >= 4.5, `text ${role.text} on ${card}: ${contrastOf(text, card).toFixed(2)} (hue ${h}, s ${s}, l ${l})`)
        assert.ok(contrastOf(fill, card) >= 3, `fill ${role.fill} on ${card}: ${contrastOf(fill, card).toFixed(2)} (hue ${h}, s ${s}, l ${l})`)
        assert.ok(contrastOf(fill, ink) >= 4.5, `ink ${role.ink} on ${role.fill}: ${contrastOf(fill, ink).toFixed(2)} (hue ${h}, s ${s}, l ${l})`)
      }
    }
  }
})

test('the same pixels and card always give the same accent, and no accent leaves the variables unset', () => {
  const pixels = poster([[230, 190, 60, 300], [20, 90, 70, 200]])
  assert.deepEqual(accentFrom(huesFromPixels(pixels), DARK_CARD), accentFrom(huesFromPixels(pixels), DARK_CARD))
  assert.deepEqual(accentVariables(null), {})
  assert.deepEqual(Object.keys(accentVariables(accentFrom(huesFromPixels(pixels), DARK_CARD))).sort(),
    ['--show', '--show-2', '--show-2-fill', '--show-2-ink', '--show-fill', '--show-ink'])
})

test('computed colours parse; anything else does not', () => {
  assert.deepEqual(parseColor('rgb(30, 30, 30)'), [30, 30, 30])
  assert.deepEqual(parseColor('rgba(246 246 246 / 1)'), [246, 246, 246])
  assert.deepEqual(parseColor('#1e1e1e'), [30, 30, 30])
  assert.equal(parseColor('oklch(0.2 0 0)'), null)
})

// ---- The board ----------------------------------------------------------------------------------------------------------

const START = '2026-12-18T02:00:00.000Z' // 9:00 PM show time
const at = (iso) => new Date(iso)
const item = (id, kind, label, starts, ends = null, stage = null) => ({ id, show_id: 's', kind, label, entry_id: null, stage, starts_at: starts, ends_at: ends })
const TIMETABLE = [
  item('d', 'doors', 'Doors', '2026-12-18T01:00:00.000Z'),
  item('a', 'set', 'The Quiet Fires', '2026-12-18T02:00:00.000Z', '2026-12-18T02:40:00.000Z'),
  item('b', 'set', 'Coral Arcade', '2026-12-18T03:00:00.000Z', '2026-12-18T03:50:00.000Z'),
]
const WINDOW = showWindow(START, TIMETABLE)

test('before the day there is no countdown, and after the window it has ended', () => {
  assert.deepEqual(boardOf(START, WINDOW, TIMETABLE, at('2026-12-16T12:00:00.000Z')), { kind: 'upcoming' })
  assert.deepEqual(boardOf(START, WINDOW, TIMETABLE, at('2026-12-18T09:00:00.000Z')), { kind: 'ended' })
})

test('on the day it counts to the doors, then to the show, and names the first set', () => {
  const beforeDoors = boardOf(START, WINDOW, TIMETABLE, at('2026-12-18T00:30:00.000Z'))
  assert.equal(beforeDoors.kind, 'countdown')
  assert.equal(beforeDoors.target, 'doors')
  assert.equal(beforeDoors.minutes, 30)
  assert.equal(beforeDoors.next?.label, 'The Quiet Fires')
  const doorsOpen = boardOf(START, WINDOW, TIMETABLE, at('2026-12-18T01:20:00.000Z'))
  assert.equal(doorsOpen.target, 'show')
  assert.equal(doorsOpen.minutes, 40)
  assert.match(doorsOpen.label, /^Doors are open/)
})

test('without a timetable the countdown is to the start and nothing is invented', () => {
  const none = boardOf(START, showWindow(START, []), [], at('2026-12-18T00:00:00.000Z'))
  assert.equal(none.kind, 'countdown')
  assert.equal(none.target, 'show')
  assert.equal(none.label, 'The show starts in')
  assert.equal(none.next, null)
})

test('while a set is on it gives the minutes played and the length, then what is next', () => {
  const live = boardOf(START, WINDOW, TIMETABLE, at('2026-12-18T02:15:00.000Z'))
  assert.equal(live.kind, 'live')
  assert.deepEqual(live.current.map(({ label, elapsed, total }) => [label, elapsed, total]), [['The Quiet Fires', 15, 40]])
  assert.equal(live.next?.label, 'Coral Arcade')
})

test('between sets the show is on and the next set is named; a set with no end has no meter', () => {
  const between = boardOf(START, WINDOW, TIMETABLE, at('2026-12-18T02:50:00.000Z'))
  assert.equal(between.kind, 'between')
  assert.equal(between.next?.label, 'Coral Arcade')
  const open = [item('x', 'set', 'Headliner', '2026-12-18T02:00:00.000Z')]
  const live = boardOf(START, showWindow(START, open), open, at('2026-12-18T02:10:00.000Z'))
  assert.equal(live.kind, 'live')
  assert.deepEqual([live.current[0].elapsed, live.current[0].total], [null, null])
})

test('the clock splits hours from minutes', () => {
  assert.deepEqual(clockParts(40), { hours: 0, minutes: 40 })
  assert.deepEqual(clockParts(125), { hours: 2, minutes: 5 })
})

// ---- Who last edited the times, and the grid geometry --------------------------------------------------------------------

const { editedText, editedWhen } = await load('lib/companion/edited.ts')
const { layoutGrid, MIN_CELL_WIDTH, PX_PER_MINUTE } = await load('lib/companion/grid.ts')

test('the last-edited line names the member and says when, and never invents a name', () => {
  const now = at('2026-12-18T15:00:00.000Z') // 10:00 AM show time
  assert.equal(editedWhen('2026-12-18T14:59:40.000Z', now), 'just now')
  assert.equal(editedWhen('2026-12-18T14:48:00.000Z', now), '12 min ago')
  assert.equal(editedWhen('2026-12-18T05:30:00.000Z', now), 'today')
  assert.equal(editedWhen('2026-12-17T20:00:00.000Z', now), 'yesterday')
  assert.equal(editedWhen('2026-12-10T20:00:00.000Z', now), 'Dec 10')
  assert.equal(editedText({ by: 'Eli Brooks', at: '2026-12-17T20:00:00.000Z' }, now), 'Times last edited by Eli Brooks · yesterday')
  assert.equal(editedText({ by: null, at: '2026-12-17T20:00:00.000Z' }, now), 'Times last edited by a former member · yesterday')
  assert.equal(editedText({ by: '  ', at: '2026-12-17T20:00:00.000Z' }, now), 'Times last edited by a former member · yesterday')
})

const set = (id, label, stage, starts, ends = null) => ({ id, show_id: 's', kind: 'set', label, entry_id: null, stage, starts_at: starts, ends_at: ends })

test('the grid puts every stage in a lane, widths follow set length, and the axis covers whole hours', () => {
  const items = [
    set('a', 'Glass Pilots', 'Sun', '2026-12-19T21:30:00.000Z', '2026-12-19T22:30:00.000Z'),
    set('b', 'Lowtide Kids', 'Tide', '2026-12-19T23:00:00.000Z', '2026-12-20T00:00:00.000Z'),
    set('c', 'Brick & Tide', 'Sun', '2026-12-20T00:30:00.000Z', '2026-12-20T01:15:00.000Z'),
  ]
  const grid = layoutGrid(items, ['Sun', 'Tide'])
  assert.deepEqual(grid.lanes.map((lane) => [lane.stage, lane.cells.length, lane.rows]), [['Sun', 2, 1], ['Tide', 1, 1]])
  assert.equal(grid.from, Date.parse('2026-12-19T21:00:00.000Z'))
  assert.equal(grid.to, Date.parse('2026-12-20T02:00:00.000Z'))
  assert.equal(grid.hours.length, 5)
  const [glass] = grid.lanes[0].cells
  assert.equal(glass.left, 30 * PX_PER_MINUTE)
  assert.equal(glass.width, 60 * PX_PER_MINUTE)
  assert.equal(grid.at(Date.parse('2026-12-19T22:00:00.000Z')), 60 * PX_PER_MINUTE)
  assert.equal(grid.at(Date.parse('2026-12-19T20:00:00.000Z')), null)
})

test('sets that overlap on one stage stack into rows, an open-ended set is an hour, and doors are not drawn', () => {
  const items = [
    { ...set('d', 'Gates', null, '2026-12-19T19:00:00.000Z'), kind: 'doors' },
    set('a', 'Early', 'Sun', '2026-12-19T21:00:00.000Z', '2026-12-19T22:00:00.000Z'),
    set('b', 'Clashing', 'Sun', '2026-12-19T21:30:00.000Z', '2026-12-19T22:15:00.000Z'),
    set('c', 'Open ended', 'Sun', '2026-12-19T22:30:00.000Z'),
  ]
  const grid = layoutGrid(items, ['Sun'])
  const [lane] = grid.lanes
  assert.equal(lane.rows, 2)
  assert.deepEqual(lane.cells.map((cell) => [cell.item.id, cell.row, cell.openEnded]), [['a', 0, false], ['b', 1, false], ['c', 0, true]])
  assert.equal(lane.cells[2].width, 60 * PX_PER_MINUTE)
  assert.ok(lane.cells.every((cell) => cell.width >= MIN_CELL_WIDTH))
  assert.equal(grid.from, Date.parse('2026-12-19T21:00:00.000Z'))
})

test('a timetable that names no stage is one lane', () => {
  const grid = layoutGrid([set('a', 'Only', null, '2026-12-19T21:00:00.000Z', '2026-12-19T22:00:00.000Z')], [null])
  assert.equal(grid.lanes.length, 1)
  assert.equal(grid.lanes[0].stage, null)
  assert.equal(layoutGrid([], [null]).lanes[0].cells.length, 0)
})
