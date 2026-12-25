// Browser side of the show artwork: load Satoshi and the flyer, draw, and encode a PNG.
import { ARTWORK_FORMATS, type ArtworkFormatId } from './formats'
import type { ArtworkInput } from './input'
import { NEUTRAL_PALETTE, paletteFromPixels, type Palette } from './palette'
import type { Flyer } from './print'
import { renderArtwork, type ArtworkLayout } from './render'

const FLYER_TIMEOUT_MS = 10_000
const FONT_TIMEOUT_MS = 4_000
/** Anything smaller on its short side is an icon or a broken file, not a flyer. */
const MIN_FLYER_SIDE = 150
/** The side of the square sample the flyer's colors are read from. */
const SAMPLE = 48
const FALLBACK_FAMILY = 'system-ui, sans-serif'

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms)
    promise.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** The application's own Satoshi (next/font), loaded at the weights the layouts use before anything is measured. */
export async function loadFontFamily(): Promise<string> {
  const satoshi = getComputedStyle(document.body).getPropertyValue('--font-satoshi').trim()
  if (!satoshi || !document.fonts) return FALLBACK_FAMILY
  try {
    await within(Promise.all([400, 500, 700, 900].map((weight) => document.fonts.load(`${weight} 40px ${satoshi}`))), FONT_TIMEOUT_MS)
  } catch {
    return FALLBACK_FAMILY
  }
  return `${satoshi}, ${FALLBACK_FAMILY}`
}

function samplePalette(image: HTMLImageElement): Palette {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SAMPLE
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0, SAMPLE, SAMPLE)
    return paletteFromPixels(context.getImageData(0, 0, SAMPLE, SAMPLE).data)
  } catch {
    return NEUTRAL_PALETTE
  }
}

/** Null when the flyer cannot be used: not loaded, not decodable, too slow or too small. */
export async function loadFlyer(url: string): Promise<Flyer | null> {
  const image = new window.Image()
  // Same-origin through the proxy, so the canvas stays exportable.
  image.src = `/api/image-proxy?url=${encodeURIComponent(url)}`
  try {
    await within(image.decode(), FLYER_TIMEOUT_MS)
  } catch {
    image.src = ''
    return null
  }
  const { naturalWidth: width, naturalHeight: height } = image
  if (Math.min(width, height) < MIN_FLYER_SIDE) return null
  return { image, width, height, palette: samplePalette(image) }
}

export interface Artwork {
  blob: Blob
  layout: ArtworkLayout
  /** The show has a flyer, but it could not be used. */
  flyerFailed: boolean
}

export async function createArtwork(input: ArtworkInput, formatId: ArtworkFormatId, brandName = true): Promise<Artwork> {
  const format = ARTWORK_FORMATS.find((candidate) => candidate.id === formatId)!
  const [family, flyer] = await Promise.all([loadFontFamily(), input.flyerUrl ? loadFlyer(input.flyerUrl) : null])
  const canvas = document.createElement('canvas')
  canvas.width = format.width
  canvas.height = format.height
  try {
    // A software canvas rasterizes the same way every time; a GPU one varies the anti-aliasing of large type.
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Canvas is unavailable')
    const layout = renderArtwork({ ctx: context, family, noBrandName: !brandName }, input, formatId, flyer)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Could not encode the image')
    return { blob, layout, flyerFailed: Boolean(input.flyerUrl) && !flyer }
  } finally {
    // Release the backing store now rather than at the next collection.
    canvas.width = canvas.height = 0
  }
}
