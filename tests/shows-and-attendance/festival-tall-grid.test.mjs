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

// A real festival day (found by pushing the editor with a three-stage, thirty-set timetable): sets run back to back, each stage is
// busy all day, and most posters print start times only.
const dayOf = (stage, starts, last, withEnds = true) => starts.map((start, i) => item(`${stage}${i}`, start, withEnds ? (starts[i + 1] ?? last) : null, stage))
const BACK_TO_BACK = ['15:00', '15:50', '16:35', '17:20', '18:10', '19:00', '19:50', '20:40', '21:30', '22:30']

test('back-to-back sets of any ordinary length stay in one column on both grids, entered with ends or start times only', () => {
  for (const withEnds of [true, false]) {
    const items = [...dayOf('Canyon', BACK_TO_BACK, '23:30', withEnds), ...dayOf('Hilltop', BACK_TO_BACK, '23:30', withEnds)]
    const tall = grid.layoutTallGrid(items, ['Canyon', 'Hilltop'])
    assert.deepEqual(tall.lanes.map((lane) => lane.columns), [1, 1], `tall, ends ${withEnds}`)
    const wide = grid.layoutGrid(items, ['Canyon', 'Hilltop'], 1.8)
    assert.deepEqual(wide.lanes.map((lane) => lane.rows), [1, 1], `wide at a fitted scale, ends ${withEnds}`)
    for (const lane of tall.lanes) for (const [i, cell] of lane.cells.entries()) {
      const next = lane.cells[i + 1]
      if (next) assert.ok(cell.top + cell.height <= next.top + 0.001, `${cell.item.label} never draws over ${next.item.label}`)
    }
  }
})

test('a short set immediately before another gets enough room on both grids without overlapping, changing tracks, or matching longer sets', () => {
  const items = [item('a', '20:00', '20:15', 'Main'), item('b', '20:15', '21:30', 'Main'), item('c', '22:00', '22:15', 'Main')]
  const g = grid.layoutTallGrid(items, ['Main'])
  const [a, b, c] = g.lanes[0].cells
  assert.equal(a.height, grid.MIN_SQUEEZED_HEIGHT, 'short set before another gets readable height')
  assert.ok(a.top + a.height <= b.top + 0.001, 'short set never overlaps the following set')
  assert.ok(a.height < b.height && a.height < grid.MIN_CELL_HEIGHT, 'stays shorter than normal sets')
  assert.equal(a.short, true)
  assert.equal(b.short, false)
  assert.equal(c.height, grid.MIN_CELL_HEIGHT, 'with free space after it, a short set is drawn at the minimum')
  assert.equal(g.lanes[0].columns, 1)

  const wide = grid.layoutGrid(items, ['Main'])
  const [wa, wb, wc] = wide.lanes[0].cells
  assert.equal(wa.width, grid.MIN_SQUEEZED_WIDTH, 'short set before another gets readable width on desktop')
  assert.ok(wa.left + wa.width <= wb.left + 0.001, 'short set never overlaps the following set on desktop')
  assert.ok(wa.width < wb.width && wa.width < grid.MIN_CELL_WIDTH, 'stays narrower than longer sets')
  assert.equal(wa.short, true)
  assert.equal(wb.short, false)
  assert.equal(wc.width, grid.MIN_CELL_WIDTH, 'with free space after it, a short set is drawn at the minimum')
  assert.equal(wide.lanes[0].rows, 1)
})

test('a set with no end runs to the next set on its stage on both grids; the last one is an hour', () => {
  const items = [item('a', '20:00', null, 'Main'), item('b', '20:50', null, 'Main')]
  const tall = grid.layoutTallGrid(items, ['Main'])
  assert.equal(tall.lanes[0].cells[0].height, 50 * grid.TALL_PX_PER_MINUTE)
  assert.equal(tall.lanes[0].cells[1].height, 60 * grid.TALL_PX_PER_MINUTE)
  const wide = grid.layoutGrid(items, ['Main'])
  assert.equal(wide.lanes[0].cells[0].width, 50 * grid.PX_PER_MINUTE)
  assert.equal(wide.lanes[0].cells[1].width, 60 * grid.PX_PER_MINUTE)
})

test('sets that truly overlap on one stage still take two tracks on the wide grid', () => {
  const wide = grid.layoutGrid([item('a', '20:00', '21:30', 'Main'), item('b', '21:00', '22:00', 'Main')], ['Main'])
  assert.deepEqual(wide.lanes[0].cells.map((cell) => cell.row), [0, 1])
})

test('a set names its stage when there is room for it: a name on two lines or a row of people needs a longer set', () => {
  const minutes = (length) => length * grid.TALL_PX_PER_MINUTE
  assert.equal(grid.stageFits(minutes(75), 2, true), true)
  assert.equal(grid.stageFits(grid.MIN_CELL_HEIGHT, 1, false), true)
  assert.equal(grid.stageFits(grid.MIN_CELL_HEIGHT, 2, true), false)
  assert.equal(grid.stageFits(minutes(15), 1, false), false, 'a squeezed short set keeps its name and time')
})

// ---- Long empty stretches (V2.3.2): drawn short, on both grids, without moving anything else out of proportion -------------------
const quiet = [
  item('open', '14:00', '15:00', 'Main'), item('tent', '14:30', '15:20', 'Tent'),
  item('late', '18:00', '19:30', 'Main'), item('last', '18:30', '20:00', 'Tent'),
]
const instant = (hhmm) => Date.parse(at(hhmm))

test('only a stretch of an hour or more with nothing on anywhere is a break: every stage, entry and door time counts', () => {
  const idle = (items) => grid.idleTimes(items).map((gap) => [new Date(gap.from).toISOString().slice(11, 16), new Date(gap.to).toISOString().slice(11, 16)])
  assert.deepEqual(idle(quiet), [['15:20', '18:00']], 'from the end of the last set on any stage')
  assert.deepEqual(idle([...quiet, item('fire', '16:00', '16:10', null, 'other')]), [['16:10', '18:00']], 'fireworks are something on; 40 minutes before them is no break')
  assert.deepEqual(idle([...quiet, item('doors', '17:00', null, null, 'doors')]), [['15:20', '17:00'], ['17:00', '18:00']], 'doors are a moment that is never hidden')
  assert.deepEqual(idle([item('a', '14:00', '15:00', 'Main'), item('b', '15:59', '17:00', 'Main')]), [], '59 minutes')
  assert.deepEqual(idle([item('a', '14:00', '15:00', 'Main'), item('b', '16:00', '17:00', 'Main')]), [['15:00', '16:00']], '60 minutes')
  assert.deepEqual(idle([item('a', '14:00', null, 'Main'), item('b', '18:00', '19:00', 'Main')]), [], 'a set with no published end runs to the next on its stage')
  assert.deepEqual(idle([]), [])
})

test('a break is drawn short on both grids; sets keep their proportions, and the clock keeps its place', () => {
  const idle = grid.idleTimes(quiet)
  for (const [name, layout, scale, side, length] of [['wide', grid.layoutGrid, grid.PX_PER_MINUTE, 'left', 'width'], ['tall', grid.layoutTallGrid, grid.TALL_PX_PER_MINUTE, 'top', 'height']]) {
    const whole = layout(quiet, ['Main', 'Tent'])
    const short = layout(quiet, ['Main', 'Tent'], undefined, idle)
    assert.deepEqual(whole.gaps, [], `${name}: nothing is shortened unasked`)
    assert.equal(short.gaps.length, 1)
    assert.ok(short[length] < whole[length] - 100, `${name}: the day is shorter`)
    const cells = (g) => g.lanes.flatMap((lane) => lane.cells)
    assert.deepEqual(cells(short).map((cell) => Math.round(cell[length] * 1000)), cells(whole).map((cell) => Math.round(cell[length] * 1000)), `${name}: every set keeps its length`)
    const [gap] = short.gaps
    for (const cell of cells(short)) assert.ok(cell[side] + cell[length] <= gap.at + 0.001 || cell[side] >= gap.at + gap.size - 0.001, `${name}: ${cell.item.id} is never under the band`)
    assert.ok(Math.abs(short.at(instant('19:00')) - short.at(instant('18:00')) - 60 * scale) < 0.001, `${name}: an hour after it is an hour`)
    assert.equal(short.at(instant('15:00')), whole.at(instant('15:00')), `${name}: nothing before it moves`)
    // The clock line passes through the band without a jump, and never runs backwards.
    let before = -1
    for (let time = instant('14:00'); time <= instant('20:00'); time += 60_000) { const now = short.at(time); assert.ok(now > before && now - before < 8, `${name} ${new Date(time).toISOString()}`); before = now }
    // No hour is named where it does not stand.
    assert.deepEqual(short.hours.map((hour) => new Date(hour).toISOString().slice(11, 13)), ['14', '15', '18', '19'])
  }
})

test('a short set before a break is drawn larger than it lasts, and the band leaves it that room', () => {
  const items = [item('brief', '14:50', '15:00', 'Main'), item('late', '18:00', '19:00', 'Main')]
  const g = grid.layoutTallGrid(items, ['Main'], undefined, grid.idleTimes(items))
  const [brief, late] = g.lanes[0].cells
  assert.equal(brief.height, grid.MIN_CELL_HEIGHT)
  assert.ok(brief.top + brief.height <= g.gaps[0].at + 0.001)
  assert.ok(late.top >= g.gaps[0].at + g.gaps[0].size - 0.001)
  assert.equal(g.lanes[0].columns, 1)
})

test('one stage on its own does not turn the time others play into a break', () => {
  const items = [item('a', '14:00', '15:00', 'Main'), item('b', '15:00', '18:00', 'Tent'), item('c', '18:00', '19:00', 'Main')]
  assert.deepEqual(grid.layoutGrid(items, ['Main'], undefined, grid.idleTimes(items)).gaps, [])
})

test('an entry left behind on a far date stretches the axis but not the number of hour marks', () => {
  const near = item('a', '20:00', '21:00', 'Main')
  const far = { ...item('b', '20:00', '21:00', 'Main'), starts_at: '2099-01-01T20:00:00.000Z', ends_at: '2099-01-01T21:00:00.000Z' }
  for (const layout of [grid.layoutGrid, grid.layoutTallGrid]) {
    const g = layout([near, far], ['Main'])
    assert.ok(g.hours.length <= 85, `${g.hours.length} hour marks`)
    assert.deepEqual(g.lanes[0].cells.map((cell) => cell.item.id), ['a', 'b'], 'both entries are still drawn')
  }
  const day = grid.layoutGrid([near, item('c', '22:30', '23:30', 'Main')], ['Main'])
  assert.deepEqual(day.hours, [20, 21, 22, 23].map((hour) => Date.parse(at(`${hour}:00`))), 'an ordinary day keeps every hour')
})
