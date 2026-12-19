// The phone's festival grid (FT-0174, V2.1.3): time runs down the page and every stage is a column. Pure geometry over a
// synthetic timetable: heights follow the set length, sets that overlap on one stage sit side by side, doors are not drawn.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const grid = await import(new URL('../../lib/companion/grid.ts', import.meta.url).href)

const at = (hhmm) => `2027-06-12T${hhmm}:00.000Z`
const item = (id, start, end, stage, kind = 'set') => ({
  id, kind, label: id, artist_id: null, stage, starts_at: at(start), ends_at: end ? at(end) : null, source: 'member', updated_by: null, updated_at: at('00:00'),
})

test('a stage is a column and a set is as tall as it is long', () => {
  const g = grid.layoutTallGrid([item('a', '20:00', '22:00', 'Main'), item('b', '20:30', '23:30', 'Tent')], ['Main', 'Tent'])
  assert.deepEqual(g.lanes.map((lane) => lane.stage), ['Main', 'Tent'])
  const [main, tent] = g.lanes
  assert.equal(main.cells[0].height, 120 * grid.TALL_PX_PER_MINUTE)
  assert.equal(tent.cells[0].height, 180 * grid.TALL_PX_PER_MINUTE)
  assert.equal(tent.cells[0].top, 30 * grid.TALL_PX_PER_MINUTE)
  assert.equal(main.columns, 1)
  assert.equal(g.hours.length, 4)
})

test('a short set keeps a height tall enough for its name, time and who is going', () => {
  const g = grid.layoutTallGrid([item('a', '20:00', '20:10', 'Main')], ['Main'])
  assert.equal(g.lanes[0].cells[0].height, grid.MIN_CELL_HEIGHT)
})

test('sets that overlap on one stage sit side by side; a later set reuses the freed column', () => {
  const g = grid.layoutTallGrid([item('a', '20:00', '22:00', 'Main'), item('b', '21:00', '22:30', 'Main'), item('c', '22:30', '23:30', 'Main')], ['Main'])
  const cells = g.lanes[0].cells
  assert.deepEqual(cells.map((cell) => cell.column), [0, 1, 0])
  assert.equal(g.lanes[0].columns, 2)
})

test('doors are not drawn, a set without an end is open-ended, and the clock maps onto the axis', () => {
  const g = grid.layoutTallGrid([item('d', '19:00', null, null, 'doors'), item('a', '20:00', null, 'Main')], ['Main'])
  assert.equal(g.lanes[0].cells.length, 1)
  assert.equal(g.lanes[0].cells[0].openEnded, true)
  assert.equal(g.at(Date.parse(at('20:30'))), 30 * grid.TALL_PX_PER_MINUTE)
  assert.equal(g.at(Date.parse(at('03:00'))), null)
})
