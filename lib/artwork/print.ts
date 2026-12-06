// "Print": the flyer is the artwork, shown whole on a ground taken from its own dominant hue, with a caption.
import type { ArtworkFormat } from './formats'
import type { ArtworkInput } from './input'
import { drawBlock, drawFlow, fitBlock, fitFlow, setType, titleNamesAll, write, type Align, type Pen } from './text'

export interface Palette { ground: string; tint: string }

export interface Flyer {
  image: CanvasImageSource
  width: number
  height: number
  palette: Palette
}

/** Used when no hue can be read from the flyer. */
export const NEUTRAL_PALETTE: Palette = { ground: 'hsl(0 0% 11%)', tint: 'hsl(0 0% 82%)' }

function hsl(r: number, g: number, b: number) {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const range = max - min
  const l = (max + min) / 2
  const s = range ? range / (1 - Math.abs(2 * l - 1)) : 0
  let h = 0
  if (range) h = max === r ? ((g - b) / range) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4
  return { h: (h * 60 + 360) % 360, s, l }
}

/**
 * A deep ground and a pale tint in the dominant hue of RGBA `pixels`. Lightness is fixed (11% and 82%),
 * so text contrast does not depend on what was sampled.
 */
export function paletteFromPixels(pixels: ArrayLike<number>): Palette {
  const buckets = Array.from({ length: 18 }, () => ({ weight: 0, h: 0, s: 0 }))
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue
    const p = hsl(pixels[i], pixels[i + 1], pixels[i + 2])
    const weight = p.s * (1 - Math.abs(2 * p.l - 1))
    const bucket = buckets[Math.floor(p.h / 20) % 18]
    bucket.weight += weight
    bucket.h += p.h * weight
    bucket.s += p.s * weight
  }
  const top = buckets.reduce((best, bucket) => (bucket.weight > best.weight ? bucket : best))
  // Greys, black and white carry no usable hue.
  if (top.weight < 1) return NEUTRAL_PALETTE
  const h = Math.round(top.h / top.weight)
  const s = Math.round(Math.min(0.62, top.s / top.weight) * 100)
  return { ground: `hsl(${h} ${s}% 11%)`, tint: `hsl(${h} ${Math.max(s, 35)}% 82%)` }
}

const PAD = 72
const GAP = 32
const FOOTER = 48
const WHITE = '#ffffff'
const SOFT = 'rgba(255,255,255,0.78)'
const FAINT = 'rgba(255,255,255,0.6)'
/** The flyer keeps at least this share of the height, however long the bill is. */
const FLYER_SHARE = 0.46
/** A little less, to keep a short undercard of long names whole. */
const FLYER_SHARE_TIGHT = 0.36
const SHORT_UNDERCARD = 4
/** A small flyer is not enlarged past this. */
const MAX_UPSCALE = 2.4

function contain(flyer: Flyer, boxWidth: number, boxHeight: number) {
  const scale = Math.min(boxWidth / flyer.width, boxHeight / flyer.height, MAX_UPSCALE)
  return { w: Math.floor(flyer.width * scale), h: Math.floor(flyer.height * scale) }
}

function caption(pen: Pen, input: ArtworkInput, palette: Palette,
  { width, maxHeight, align, titleMax }: { width: number; maxHeight: number; align: Align; titleMax: number }) {
  const narrow = width < 600
  const parts: { gap: number; height: number; draw: (x: number, y: number) => void }[] = []
  const used = () => parts.reduce((sum, part) => sum + part.gap + part.height, 0)

  const title = fitBlock(pen, input.title, {
    width, weight: 900, max: titleMax, min: narrow ? 32 : 40, floor: 24, maxLines: narrow ? 6 : 3, leading: 1.04, tracking: -0.02,
  })
  parts.push({ gap: 0, height: title.height, draw: (x, y) => drawBlock(pen, title, x, y, WHITE, align) })

  if (input.date) {
    const { weekday, month, day, year } = input.date
    const when = `${weekday}, ${month} ${day}, ${year}`
    const options = { width, weight: 700, max: 36, min: 28, maxLines: 1, truncate: false, balance: false }
    let lines = [fitBlock(pen, [when, input.time].filter(Boolean).join('  /  '), options)]
    // Too wide for one line: date and time each take their own, so no separator is left hanging.
    if (lines[0].lines.length > 1) lines = [when, input.time].filter(Boolean).map((text) => fitBlock(pen, text, options))
    lines.forEach((line, i) => parts.push({
      gap: i ? 0 : 16, height: line.height, draw: (x, y) => drawBlock(pen, line, x, y, palette.tint, align),
    }))
  }

  const place = [input.venue, input.city].filter(Boolean).join(', ')
  if (place) {
    const block = fitBlock(pen, place, { width, weight: 500, max: 34, min: 28, floor: 22, maxLines: narrow ? 5 : 3, leading: 1.2 })
    parts.push({ gap: 6, height: block.height, draw: (x, y) => drawBlock(pen, block, x, y, SOFT, align) })
  }

  // A title that already names every headliner is not repeated underneath.
  const heads = !title.truncated && titleNamesAll(input.title, input.headliners) ? [] : input.headliners
  const row = 26 * 1.35
  // A short undercard has all its height set aside; a long one is guaranteed a row and counted off.
  const short = input.support.length + input.local.length <= SHORT_UNDERCARD
  const reserve = (names: string[], gap: number, lead?: string) => !names.length ? 0 : gap + (short
    ? fitFlow(pen, names, { width, weight: 500, max: 26, min: 26, lead, maxHeight: Infinity }).height : row)
  const supportReserve = reserve(input.support, 14)
  const localReserve = reserve(input.local, 8, 'Local support')
  let headSize = 36
  let omitted = 0

  if (heads.length) {
    const flow = fitFlow(pen, heads, {
      width, weight: 700, max: 36, min: 28, keepAll: true,
      maxHeight: Math.max(row, maxHeight - used() - 18 - supportReserve - localReserve),
    })
    headSize = flow.size
    parts.push({ gap: 18, height: flow.height, draw: (x, y) => drawFlow(pen, flow, x, y, { text: WHITE, dot: FAINT }, align) })
  }

  // Support and local stay smaller than the headliners, even when a huge bill shrinks those.
  const size = Math.min(28, Math.max(10, headSize - 2))
  if (input.support.length) {
    const room = maxHeight - used() - 14
    const flow = fitFlow(pen, input.support, {
      width, weight: 500, max: size, min: Math.min(26, size), noun: input.support.length === 1 ? 'support act' : 'support acts',
      maxHeight: Math.max(row, input.local.length ? Math.min(room - localReserve, short ? room : room * 0.72) : room),
    })
    omitted += flow.omitted
    parts.push({ gap: 14, height: flow.height, draw: (x, y) => drawFlow(pen, flow, x, y, { text: SOFT, dot: FAINT }, align) })
  }
  if (input.local.length) {
    const flow = fitFlow(pen, input.local, {
      width, weight: 500, max: Math.min(26, size), min: Math.min(26, size), lead: 'Local support',
      noun: input.local.length === 1 ? 'local act' : 'local acts', maxHeight: Math.max(row, maxHeight - used() - 8),
    })
    omitted += flow.omitted
    parts.push({ gap: 8, height: flow.height, draw: (x, y) => drawFlow(pen, flow, x, y, { text: SOFT, dot: FAINT, lead: palette.tint }, align) })
  }

  return {
    height: used(),
    omitted,
    titleTruncated: title.truncated,
    titleSize: title.size,
    draw(x: number, y: number) {
      for (const part of parts) {
        y += part.gap
        part.draw(x, y)
        y += part.height
      }
    },
  }
}

function print({ ctx }: Pen, flyer: Flyer, x: number, y: number, w: number, h: number) {
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.55)'
  ctx.shadowBlur = 60
  ctx.shadowOffsetY = 28
  ctx.fillStyle = '#000'
  ctx.fillRect(x, y, w, h)
  ctx.restore()
  ctx.imageSmoothingQuality = 'high'
  // The whole file, at its own ratio: nothing is cropped or stretched.
  ctx.drawImage(flyer.image, x, y, w, h)
}

export function drawPrint(pen: Pen, input: ArtworkInput, format: ArtworkFormat, flyer: Flyer) {
  const { ctx } = pen
  const { palette } = flyer
  ctx.fillStyle = palette.ground
  ctx.fillRect(0, 0, format.width, format.height)
  const top = format.safeTop
  const available = format.height - format.safeTop - format.safeBottom - FOOTER
  const mark = (x: number, align: Align) => {
    setType(pen, 700, 26)
    write(pen, 'Show Tracker', x, format.height - format.safeBottom - 4, FAINT, align)
  }

  // Square with an upright flyer: side by side, provided the column holds everyone at a title size that
  // still leads the caption.
  if (format.id === 'square' && flyer.width / flyer.height < 0.9) {
    const art = contain(flyer, 520, available + FOOTER)
    const artX = 60
    const x = artX + art.w + 48
    const info = caption(pen, input, palette, { width: format.width - x - 56, maxHeight: available, align: 'left', titleMax: 60 })
    if (info.height <= available && !info.omitted && !info.titleTruncated && info.titleSize >= 40) {
      print(pen, flyer, artX, top + (available + FOOTER - art.h) / 2, art.w, art.h)
      info.draw(x, top + (available - info.height) / 2)
      mark(x, 'left')
      return
    }
  }

  const width = format.width - PAD * 2
  const fit = (share: number) => caption(pen, input, palette, {
    width, align: 'center', titleMax: format.id === 'square' ? 48 : 56,
    maxHeight: available - GAP - Math.min(contain(flyer, width, Infinity).h, Math.round(available * share)),
  })
  let info = fit(FLYER_SHARE)
  if (info.omitted && input.support.length + input.local.length <= SHORT_UNDERCARD) info = fit(FLYER_SHARE_TIGHT)
  const art = contain(flyer, width, available - GAP - info.height)
  const y = top + Math.max(0, (available - art.h - GAP - info.height) / 2)
  print(pen, flyer, Math.round((format.width - art.w) / 2), y, art.w, art.h)
  info.draw(format.width / 2, y + art.h + GAP)
  mark(format.width / 2, 'center')
}
