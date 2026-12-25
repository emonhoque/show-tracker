// "Print": the flyer is the artwork, shown whole and framed like a poster. The date heads it in an accent
// taken from the flyer, the title and lineup follow, and the venue sits in an accent band at the foot.
import { SHOW_IMAGE_FORMAT as format } from './formats'
import type { ArtworkInput } from './input'
import type { Palette } from './palette'
import {
  brandMarkRoom, drawBlock, drawBrand, drawFlow, fitAttendees, fitBlock, fitFlow, setType, type Pen,
} from './text'

export interface Flyer {
  image: CanvasImageSource
  width: number
  height: number
  palette: Palette
}

const PAD = 56
const WHITE = '#ffffff'
const SOFT = 'rgba(255,255,255,0.84)'
/** Never drawn: the letters the Tally mark takes its size from. */
const BRAND = 'SHOW TRACKER'
/** A small flyer is not enlarged past this. */
const MAX_UPSCALE = 2.4
/** A flyer at least this wide runs edge to edge: width is all that limits its size. */
const BLEED_RATIO = 1.3
const SHORT_UNDERCARD = 4
/** Past this many support and local acts the header and title tighten, so the names keep their room. */
const LONG_BILL = 12

const upper = (text: string) => text.toLocaleUpperCase('en-US')
const longBill = (input: ArtworkInput) => input.support.length + input.local.length > LONG_BILL

function contain(flyer: Flyer, boxWidth: number, boxHeight: number) {
  const scale = Math.min(boxWidth / flyer.width, boxHeight / flyer.height, MAX_UPSCALE)
  return { w: Math.max(1, Math.floor(flyer.width * scale)), h: Math.max(1, Math.floor(flyer.height * scale)) }
}

function drawFlyer({ ctx }: Pen, flyer: Flyer, x: number, y: number, w: number, h: number) {
  x = Math.round(x)
  y = Math.round(y)
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.5)'
  ctx.shadowBlur = 48
  ctx.shadowOffsetY = 22
  ctx.fillStyle = '#000'
  ctx.fillRect(x, y, w, h)
  ctx.restore()
  ctx.imageSmoothingQuality = 'high'
  // The whole file, at its own ratio: nothing is cropped or stretched.
  ctx.drawImage(flyer.image, x, y, w, h)
}

interface Part { gap: number; height: number; draw: (x: number, y: number) => void }

/** Pieces set one under another. The first piece's gap is ignored. */
function column() {
  const parts: Part[] = []
  const height = () => parts.reduce((sum, part, i) => sum + (i ? part.gap : 0) + part.height, 0)
  return {
    height,
    add: (gap: number, h: number, draw: Part['draw']) => { parts.push({ gap, height: h, draw }) },
    draw(x: number, y: number) {
      parts.forEach((part, i) => {
        if (i) y += part.gap
        part.draw(x, y)
        y += part.height
      })
    },
  }
}

interface Sizes { title: number; head: number; rest: number }

interface CaptionOptions {
  width: number
  maxHeight: number
  sizes: Sizes
}

/** The weights of the inline lineup (MAINT-22, 22F): headliners bold, support and local support regular. */
const HEAD_WEIGHT = 900
const NAME_WEIGHT = 400

/**
 * Title, then one inline lineup, then local support. The lineup lists every headliner first, in bold and in billing
 * order, then the support acts in regular weight, separated by accent dots ("Harbor Lights · Marlow Vance · Pallas"). Every
 * headliner is listed even when the title already names them: the lineup comes from the billing, never from the
 * title. Headliners are never omitted; support and local acts that cannot fit are counted.
 */
function caption(pen: Pen, input: ArtworkInput, palette: Palette, { width, maxHeight, sizes }: CaptionOptions) {
  const title = fitBlock(pen, upper(input.title), {
    width, weight: 900, max: sizes.title, min: 40, floor: 24, maxLines: 3,
    maxHeight: Math.max(90, maxHeight * 0.55), leading: 0.98, tracking: -0.02,
  })
  const lines = column()
  lines.add(0, title.height, (x, y) => drawBlock(pen, title, x, y, WHITE, 'center'))

  const { headliners, support, local } = input
  const billed = [...headliners, ...support]
  const row = 26 * 1.35
  // A short local list has all its height set aside; a long one is guaranteed a row and counted off.
  const short = support.length + local.length <= SHORT_UNDERCARD
  const localReserve = !local.length ? 0 : 10 + (short
    ? fitFlow(pen, local, { width, weight: NAME_WEIGHT, max: 26, min: 26, lead: 'Local support', maxHeight: Infinity }).height : row)
  // The optional line of who is going or went: one fixed size, its height set aside first, so the lineup yields to it.
  const goingFlow = fitAttendees(pen, input.attendees, width, Math.min(26, sizes.rest - 2))
  const goingReserve = goingFlow.rows.length ? 10 + goingFlow.height : 0
  const colors = { text: SOFT, strong: WHITE, dot: palette.accent, lead: palette.accent }
  /** Height left for the next group, after its gap. */
  const room = (gap: number) => maxHeight - lines.height() - gap
  let lineupSize = Math.min(sizes.head, 38)
  let omitted = 0

  if (billed.length) {
    const flow = fitFlow(pen, billed, {
      width, weight: NAME_WEIGHT, strong: headliners.length, strongWeight: HEAD_WEIGHT, leading: 1.3,
      max: sizes.head, min: headliners.length ? 28 : 26,
      noun: headliners.length ? 'more' : support.length === 1 ? 'support act' : 'support acts',
      maxHeight: Math.max(row, room(18) - localReserve - goingReserve),
    })
    lineupSize = flow.size
    omitted += flow.omitted
    lines.add(18, flow.height, (x, y) => drawFlow(pen, flow, x, y, colors, 'center'))
  }
  if (local.length) {
    // Local support stays its own labelled line, never larger than the lineup above it.
    const size = Math.min(sizes.rest - 2, Math.max(10, lineupSize - 4))
    const flow = fitFlow(pen, local, {
      width, weight: NAME_WEIGHT, max: size, min: Math.min(26, size), lead: 'Local support',
      noun: local.length === 1 ? 'local act' : 'local acts', maxHeight: Math.max(row, room(10) - goingReserve),
    })
    omitted += flow.omitted
    lines.add(billed.length ? 10 : 18, flow.height, (x, y) => drawFlow(pen, flow, x, y, colors, 'center'))
  }
  if (goingFlow.rows.length) {
    lines.add(billed.length || local.length ? 10 : 18, goingFlow.height, (x, y) => drawFlow(pen, goingFlow, x, y, colors, 'center'))
  }

  return {
    height: lines.height(),
    draw: lines.draw,
    omitted,
    truncated: title.truncated,
    headSize: headliners.length ? lineupSize : Infinity,
  }
}

type Caption = ReturnType<typeof caption>

/** Everyone is named, at sizes that still read. */
const complete = (info: Caption) => !info.omitted && !info.truncated && info.headSize >= 28

/** The venue band: venue and city left, brand right. Its text ends at the safe line; its color runs to the edge. */
function footerBand(pen: Pen, input: ArtworkInput, palette: Palette) {
  setType(pen, 900, 22, 0.14)
  // The room at the right end of the band, so the venue keeps its distance from the Tally mark.
  const width = format.width - PAD * 2 - 230 - brandMarkRoom(pen, BRAND)
  const headline = input.venue || input.city
  const venue = headline ? fitBlock(pen, upper(headline), {
    width, weight: 900, max: 48, min: 30, floor: 22, maxLines: 3, leading: 1, tracking: -0.01,
  }) : null
  const city = input.venue && input.city ? fitBlock(pen, input.city, {
    width, weight: 700, max: 28, min: 26, maxLines: 2, leading: 1.2,
  }) : null
  const textHeight = (venue?.height ?? 0) + (city ? city.height + 8 : 0)
  const bottom = format.height - format.safeBottom
  const top = bottom - Math.max(textHeight, 30) - 36
  pen.ctx.fillStyle = palette.accent
  pen.ctx.fillRect(0, top, format.width, format.height - top)
  let y = top + 28
  if (venue) y = drawBlock(pen, venue, PAD, y, palette.onAccent)
  if (city) drawBlock(pen, city, PAD, y + 8, palette.onAccent)
  setType(pen, 900, 22, 0.14)
  drawBrand(pen, BRAND, format.width - PAD, bottom - 6, palette.onAccent, 'right')
  return top
}

/** The date, always with its year, and the accent rule under it. Returns where the flyer may start. */
function dateHeader(pen: Pen, input: ArtworkInput, palette: Palette) {
  if (!input.date) return format.safeTop
  const { ctx } = pen
  const { weekday, month, day, year } = input.date
  const width = format.width - PAD * 2
  const centre = format.width / 2
  const date = fitBlock(pen, upper(`${weekday} ${month} ${day}`), {
    width, weight: 900, max: longBill(input) ? 76 : 120, min: 60,
    maxLines: 1, leading: 0.94, tracking: -0.025,
  })
  let y: number = format.safeTop
  y = drawBlock(pen, date, centre, y, palette.accent, 'center')
  const meta = fitBlock(pen, [year, input.time].filter(Boolean).join('  /  '), { width, weight: 700, max: 32, min: 26, maxLines: 1 })
  y = drawBlock(pen, meta, centre, y, WHITE, 'center') + 14
  ctx.fillStyle = palette.accent
  ctx.fillRect(PAD, y, width, 6)
  return y + 30
}

/** Flyer above title and lineup, between the date header and the venue band. */
function stacked(pen: Pen, input: ArtworkInput, flyer: Flyer, top: number, bottom: number) {
  const width = format.width - PAD * 2
  const gap = 22
  const available = bottom - top
  const boxWidth = flyer.width / flyer.height >= BLEED_RATIO ? format.width : width
  /** The flyer's height when only its width limits it. */
  const natural = contain(flyer, boxWidth, Infinity).h
  /** The share of the height the flyer keeps unless the lineup needs more. */
  const preferred = 0.66
  const base: Sizes = { title: longBill(input) ? 48 : 60, head: 40, rest: 28 }
  const make = (maxHeight: number, scale = 1) => caption(pen, input, flyer.palette, {
    width, maxHeight,
    sizes: { title: Math.round(base.title * scale), head: Math.round(base.head * scale), rest: Math.round(base.rest * scale) },
  })
  const keeping = (share: number) => make(available - gap - Math.min(natural, Math.round(available * share)))

  let info: Caption | null = null
  // A wide flyer cannot use all the height, so the type grows into what is left.
  if (natural < available * preferred) {
    for (const scale of [1.4, 1.2]) {
      const trial = make(available - gap - natural, scale)
      if (complete(trial) && trial.height <= available - gap - natural) { info = trial; break }
    }
  }
  if (!info) {
    info = keeping(preferred)
    // The flyer gives up height only when names would be cut or headliners would become small.
    for (const share of [0.5, 0.42]) if (!complete(info)) info = keeping(share)
    if (info.omitted || info.headSize < 24) info = keeping(0.36)
    if (info.omitted && input.support.length + input.local.length <= SHORT_UNDERCARD) info = keeping(0.32)
  }

  let art = contain(flyer, boxWidth, available - gap - info.height)
  // Edge to edge or inside the margins, never a sliver short of the edge.
  if (art.w > width && art.w < format.width) art = contain(flyer, width, available - gap - info.height)
  const spare = Math.max(0, available - art.h - gap - info.height)
  const artY = top + spare * 0.4
  drawFlyer(pen, flyer, (format.width - art.w) / 2, artY, art.w, art.h)
  info.draw(format.width / 2, artY + art.h + gap + spare * 0.2)
}

export function drawPrint(pen: Pen, input: ArtworkInput, flyer: Flyer) {
  const { ctx } = pen
  ctx.fillStyle = flyer.palette.ground
  ctx.fillRect(0, 0, format.width, format.height)
  const bandTop = footerBand(pen, input, flyer.palette)
  const top = dateHeader(pen, input, flyer.palette)
  stacked(pen, input, flyer, top, bandTop - 22)
}
