// "Billing": a festival-style lineup poster for shows without a usable flyer. The names are the artwork,
// sized by billing, on the gradient the show's placeholder has in the application.
import type { ArtworkFormat } from './formats'
import { artGradient } from './generated-show-art'
import type { ArtworkInput } from './input'
import {
  drawBlock, drawFlow, fitAttendees, fitBlock, fitFlow, setType, titleAddsNothing, titleRemainder, writeBrand, type Block, type Flow, type Pen,
} from './text'

/** Four fixed colorways for an artist without a picture and for the companion's accent. Every text pair is 4.5:1 or better. */
export const COLORWAYS = [
  { ground: '#1b128c', hi: '#d9ff43', lo: '#ffffff', on: '#1b128c' },
  { ground: '#0a3a2c', hi: '#ffb2c8', lo: '#f1fff8', on: '#0a3a2c' },
  { ground: '#5a0f22', hi: '#ffc44d', lo: '#fff4ea', on: '#3d0a17' },
  { ground: '#111114', hi: '#ff6a3d', lo: '#f6f6f6', on: '#111114' },
] as const

export function colorwayFor(seed: string) {
  let hash = 0
  for (const character of seed) hash = (hash * 31 + character.codePointAt(0)!) >>> 0
  return COLORWAYS[hash % COLORWAYS.length]
}

const mix = (a: string, b: string, part: number) => `#${[1, 3, 5].map((i) =>
  Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - part) + parseInt(b.slice(i, i + 2), 16) * part).toString(16).padStart(2, '0')).join('')}`

/** The gradient's far end is held back, so that white and the accent stay readable on all of it. */
const REACH = 0.42

/** A show's saved image takes the gradient of its placeholder: `ground` to `end`, `hi` the accent and the band, `on` the text on it. */
export function showColorway(seed: string, title: string) {
  const { from, to, accent } = artGradient(seed, title)
  return { ground: from, end: mix(from, to, REACH), hi: accent, lo: '#ffffff', on: mix(from, '#000000', 0.35) }
}

type Colorway = ReturnType<typeof showColorway>

const PAD = 56
const STACK_GAP = 14

const stackHeight = (blocks: Block[]) => blocks.reduce((sum, block) => sum + block.height + STACK_GAP, -STACK_GAP)

/** The venue band across the foot. Its text ends at the safe line; its color runs to the edge. */
function footerBand(pen: Pen, input: ArtworkInput, format: ArtworkFormat, way: Colorway) {
  const width = format.width - PAD * 2
  const centre = format.width / 2
  const headline = input.venue || input.city
  const venue = headline ? fitBlock(pen, headline.toUpperCase(), {
    width, weight: 900, max: 62, min: 32, floor: 22, maxLines: 3, leading: 1, tracking: -0.01,
  }) : null
  const city = input.venue && input.city ? fitBlock(pen, input.city, {
    width, weight: 700, max: 32, min: 28, maxLines: 2, leading: 1.2,
  }) : null
  const textHeight = (venue?.height ?? 0) + (city ? city.height + 10 : 0)
  const top = format.height - format.safeBottom - textHeight - 100
  pen.ctx.fillStyle = way.hi
  pen.ctx.fillRect(0, top, format.width, format.height - top)
  let y = top + 30
  if (venue) y = drawBlock(pen, venue, centre, y, way.on, 'center')
  if (city) drawBlock(pen, city, centre, y + 10, way.on, 'center')
  setType(pen, 700, 26)
  writeBrand(pen, 'Show Tracker', centre, format.height - format.safeBottom - 4, way.on, 'center')
  return top
}

export function drawBilling(pen: Pen, input: ArtworkInput, format: ArtworkFormat) {
  const { ctx } = pen
  const way = showColorway(input.seed, input.title)
  const width = format.width - PAD * 2
  const centre = format.width / 2
  const square = format.id === 'square'
  // The same direction as the placeholder's gradient.
  const ground = ctx.createLinearGradient(format.width * 0.2, 0, format.width * 0.8, format.height)
  ground.addColorStop(0, way.ground)
  ground.addColorStop(1, way.end)
  ctx.fillStyle = ground
  ctx.fillRect(0, 0, format.width, format.height)
  const bandTop = footerBand(pen, input, format, way)

  // The date heads the poster, always with its year.
  let y: number = format.safeTop
  if (input.date) {
    const { weekday, month, day, year } = input.date
    const date = fitBlock(pen, `${weekday} ${month} ${day}`.toUpperCase(), {
      width, weight: 900, max: square ? 110 : 146, min: 70, maxLines: 1, leading: 1, tracking: -0.02,
    })
    y = drawBlock(pen, date, centre, y, way.hi, 'center')
    const meta = fitBlock(pen, [year, input.time].filter(Boolean).join('  /  '), { width, weight: 700, max: 38, min: 30, maxLines: 1 })
    y = drawBlock(pen, meta, centre, y + 4, way.lo, 'center') + (square ? 14 : 26)
    ctx.fillStyle = way.hi
    ctx.fillRect(PAD, y, width, 6)
    y += 6 + (square ? 18 : 30)
  }

  // The show's own name, unless the billing already says it. Without headliners the title is the billing.
  const { headliners, support, local } = input
  if (headliners.length && !titleAddsNothing(input.title, headliners)) {
    const text = headliners.length === 1 ? titleRemainder(input.title, headliners[0]) : input.title
    const title = fitBlock(pen, text, {
      width, weight: 700, max: square ? 34 : 42, min: 30, floor: 22, maxLines: 3, leading: 1.14,
    })
    y = drawBlock(pen, title, centre, y, way.lo, 'center') + (square ? 14 : 24)
  }

  // The optional line of who is going or went sits last, under the local support, in space set aside before the rest is fitted.
  const goingFlow = fitAttendees(pen, input.attendees, width, 28)
  const goingHeight = goingFlow.rows.length ? goingFlow.height + 18 : 0
  const room = bandTop - y - (square ? 18 : 32) - goingHeight
  const others = support.length + local.length
  const row = 28 * 1.32
  // A short undercard is kept whole: the headliners give up size for it. A long one is counted off instead.
  const heightAtMinimum = (names: string[], weight: number, min: number, lead?: string) =>
    fitFlow(pen, names, { width, weight, max: min, min, lead, leading: 1.32, maxHeight: Infinity }).height
  const needed = (support.length ? heightAtMinimum(support, 700, 28) + 28 : 0)
    + (local.length ? heightAtMinimum(local, 500, 26, 'Local support') + 18 : 0)
  const short = needed <= room * 0.55
  const reserve = short ? needed : (support.length ? row + 28 : 0) + (local.length ? row + 18 : 0)
  const headMin = short ? 40 : 52
  const headRoom = Math.min(others ? room * (others > 10 ? 0.5 : 0.68) : room, room - reserve)

  let blocks: Block[] = []
  let headFlow: Flow | null = null
  if (!headliners.length) {
    blocks = [fitBlock(pen, input.title.toUpperCase(), {
      width, weight: 900, max: 260, min: 52, floor: 24, maxLines: 5, maxHeight: headRoom, leading: 0.94, tracking: -0.025,
    })]
  } else {
    // Each name as wide as the column allows; long names take more lines before they get small. Never cut.
    const stack = (max: number) => headliners.map((name) => fitBlock(pen, name.toUpperCase(), {
      width, weight: 900, max, min: Math.min(52, max), floor: 24, truncate: false, leading: 0.94, tracking: -0.025, balance: false,
      maxLines: name.length > 36 ? 4 : headliners.length <= 2 || name.length > 14 ? 2 : 1,
    }))
    let max = square ? 220 : 300
    blocks = stack(max)
    while (stackHeight(blocks) > headRoom && max > headMin) blocks = stack(max = Math.max(headMin, max - 8))
    if (stackHeight(blocks) > room - reserve) {
      // Too many to stack: every headliner stays, set in rows.
      blocks = []
      headFlow = fitFlow(pen, headliners.map((name) => name.toUpperCase()), {
        width, weight: 900, max: 50, min: 30, maxHeight: room - reserve, keepAll: true,
      })
    }
  }
  const headHeight = headFlow ? headFlow.height : stackHeight(blocks)
  const headSize = headFlow ? headFlow.size : Math.min(...blocks.map((block) => block.size))

  const supportSize = Math.min(54, Math.max(10, headSize - 4))
  const rest = room - headHeight - 28
  const supportFlow = fitFlow(pen, support, {
    width, weight: 700, max: supportSize, min: Math.min(28, supportSize), leading: 1.32,
    noun: support.length === 1 ? 'support act' : 'support acts',
    maxHeight: local.length ? Math.max(row, short ? rest - heightAtMinimum(local, 500, 26, 'Local support') - 18 : Math.min(rest * 0.68, rest - row - 18)) : rest,
  })
  const localSize = Math.min(34, Math.max(10, supportSize - 2))
  const localFlow = fitFlow(pen, local, {
    width, weight: 500, max: localSize, min: Math.min(26, localSize), leading: 1.32, lead: 'Local support',
    noun: local.length === 1 ? 'local act' : 'local acts',
    maxHeight: rest - (supportFlow.height ? supportFlow.height + 18 : 0),
  })

  const total = headHeight + (supportFlow.height ? supportFlow.height + 28 : 0) + (localFlow.height ? localFlow.height + 18 : 0)
  y += Math.max(0, (room - total) / 2)
  if (headFlow) y = drawFlow(pen, headFlow, centre, y, { text: way.lo, dot: way.hi }, 'center') + STACK_GAP
  blocks.forEach((block, i) => {
    y = drawBlock(pen, block, centre, y, i % 2 ? way.hi : way.lo, 'center') + STACK_GAP
  })
  if (supportFlow.height) y = drawFlow(pen, supportFlow, centre, y + 14, { text: way.lo, dot: way.hi }, 'center')
  if (localFlow.height) y = drawFlow(pen, localFlow, centre, y + 18, { text: way.hi, dot: way.lo, lead: way.lo }, 'center')
  if (goingFlow.rows.length) drawFlow(pen, goingFlow, centre, y + 18, { text: way.lo, dot: way.hi, lead: way.hi }, 'center')
}
