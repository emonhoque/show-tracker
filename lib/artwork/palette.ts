// Colors for the Print layout, read from the flyer alone: a deep ground in its dominant hue and an accent
// chosen for vividness rather than area. The same pixels always give the same palette, and lightness is set
// by measured contrast, so text stays readable whatever was sampled. Application themes play no part.

export interface Palette {
  /** Behind the flyer, title and lineup. White text sits on it. */
  ground: string
  /** The date, rules and venue band. */
  accent: string
  /** Text on the accent band. */
  onAccent: string
}

/** For a flyer with no usable color (black and white, grey, unreadable): charcoal and ivory. */
export const NEUTRAL_PALETTE: Palette = { ground: 'rgb(28,28,28)', accent: 'rgb(235,230,219)', onAccent: 'rgb(15,15,15)' }

/** An accent hue must cover this share of the sample, so that stray pixels are ignored. */
const ACCENT_NOISE_FLOOR = 0.008
/** The accent against the ground; text rules ask for 4.5. */
const ACCENT_CONTRAST = 5.5

type RGB = [number, number, number]

function toHsl(r: number, g: number, b: number) {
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
  return { h: (h * 60 + 360) % 360, s, l, chroma: range, value: max }
}

function toRgb(h: number, s: number, l: number): RGB {
  const a = s * Math.min(l, 1 - l)
  const channel = (n: number) => {
    const k = (n + h / 30) % 12
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [channel(0), channel(8), channel(4)]
}

const css = ([r, g, b]: RGB) => `rgb(${r},${g},${b})`

function luminance(rgb: RGB) {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: RGB, b: RGB) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

const hueDistance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))

/** `pixels` is an RGBA sample of the whole flyer. */
export function paletteFromPixels(pixels: ArrayLike<number>): Palette {
  const total = Math.floor(pixels.length / 4)
  const dominant = Array.from({ length: 18 }, () => ({ weight: 0, h: 0, s: 0 }))
  const vivid = Array.from({ length: 24 }, () => ({ count: 0, chroma: 0, h: 0, s: 0 }))

  for (let i = 0; i < total * 4; i += 4) {
    if (pixels[i + 3] < 128) continue
    const p = toHsl(pixels[i], pixels[i + 1], pixels[i + 2])
    const weight = p.s * (1 - Math.abs(2 * p.l - 1))
    const bucket = dominant[Math.floor(p.h / 20) % 18]
    bucket.weight += weight
    bucket.h += p.h * weight
    bucket.s += p.s * weight
    if (p.chroma >= 0.3 && p.value >= 0.45) {
      const candidate = vivid[Math.floor(p.h / 15) % 24]
      candidate.count++
      candidate.chroma += p.chroma
      candidate.h += p.h
      candidate.s += p.s
    }
  }

  // Greys, black and white carry no hue worth taking.
  const top = dominant.reduce((best, bucket) => (bucket.weight > best.weight ? bucket : best))
  const hasHue = top.weight > 0 && top.weight >= total / 1024
  const groundHue = hasHue ? top.h / top.weight : 0
  const groundSat = hasHue ? Math.min(0.62, top.s / top.weight) : 0

  // Vividness leads. Area counts weakly above the noise floor, and hues away from the ground are preferred.
  let accentSource: { score: number; h: number; s: number } | null = null
  for (const candidate of vivid) {
    const share = candidate.count / total
    if (!candidate.count || share < ACCENT_NOISE_FLOOR) continue
    const h = candidate.h / candidate.count
    const score = (candidate.chroma / candidate.count) ** 2
      * (Math.min(share, 0.25) / 0.25) ** 0.3
      * (1 + 0.6 * hueDistance(h, groundHue) / 180)
    if (!accentSource || score > accentSource.score) accentSource = { score, h, s: candidate.s / candidate.count }
  }

  // A muted flyer keeps a soft tint of its own hue; one with no hue at all takes the neutral pair.
  if (!accentSource && groundSat < 0.12) return NEUTRAL_PALETTE
  const ground = toRgb(groundHue, groundSat, 0.11)
  const hue = accentSource ? accentSource.h : groundHue
  const saturation = accentSource ? Math.max(0.72, Math.min(0.95, accentSource.s)) : 0.45
  let lightness = accentSource ? 0.55 : 0.72
  let accent = toRgb(hue, saturation, lightness)
  while (contrast(accent, ground) < ACCENT_CONTRAST && lightness < 0.97) accent = toRgb(hue, saturation, (lightness += 0.01))

  return { ground: css(ground), accent: css(accent), onAccent: css(toRgb(groundHue, groundSat, 0.06)) }
}
