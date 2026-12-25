// Browser side of the Recap artwork (MAINT-08.4, MAINT-14): load Satoshi and a bounded set of flyers, draw, and
// encode. Flyers come through the same-origin image proxy by the show artwork's loader. Nothing is uploaded or stored.
import { drawToFile, pixelsOf, withCanvas } from '../canvas'
import { loadFlyer, loadFontFamily } from '../create'
import { ARTWORK_FORMATS, type ArtworkFormatId } from '../formats'
import type { Flyer } from '../print'
import type { RecapColors } from './colors'
import { gatherFlyers, type ArtworkFlyer } from './flyers'
import type { RecapArtworkInput } from './input'
import { renderRecap, type RecapAssets, type RecapStyleId } from './render'

/** No further flyer is requested after this long; the wall is made from what has arrived. */
const LOAD_BUDGET_MS = 20_000
/** The side of the square sample the flyer's duplicate-detection signature is read from. */
const SAMPLE = 48

export interface LoadedAssets extends RecapAssets {
  /** Flyers that were requested and could not be used. */
  failed: number
  /** Time ran out before every wanted flyer had been requested. */
  stopped: boolean
}

export const EMPTY_ASSETS: LoadedAssets = { flyers: [], failed: 0, stopped: false }

/** A sparse wall hangs its flyers large, so it keeps larger copies than a dense one. */
const tileSide = (count: number) => (count <= 6 ? 1440 : 760)

/** Keeps a tile-sized copy and a duplicate signature, so the decoded original can be released at once. */
function reduce({ image, width, height }: Flyer, side: number) {
  const scale = Math.min(1, side / Math.max(width, height))
  const tile = document.createElement('canvas')
  tile.width = Math.round(width * scale)
  tile.height = Math.round(height * scale)
  tile.getContext('2d')!.drawImage(image, 0, 0, tile.width, tile.height)
  const pixels = pixelsOf(tile, SAMPLE)
  let hash = 0
  for (let i = 0; i < pixels.length; i++) hash = (hash * 31 + pixels[i]) >>> 0
  if ('src' in image) (image as HTMLImageElement).src = ''
  // The signature spots one picture uploaded under two addresses.
  return { image: tile, width, height, signature: `${width}x${height}:${hash}` }
}

export async function loadRecapAssets(
  sources: readonly ArtworkFlyer[],
  { cancelled = () => false, load = loadFlyer }: { cancelled?: () => boolean; load?: typeof loadFlyer } = {},
): Promise<LoadedAssets> {
  if (!sources.length) return EMPTY_ASSETS
  const side = tileSide(sources.length)
  const until = Date.now() + LOAD_BUDGET_MS
  const { flyers, failed, stopped } = await gatherFlyers(sources, async (url) => {
    const flyer = await load(url)
    return flyer ? reduce(flyer, side) : null
  }, { proceed: () => !cancelled() && Date.now() < until })
  if (!flyers.length) return { ...EMPTY_ASSETS, failed, stopped }
  return { flyers, failed, stopped }
}

/** What a picture of a style needs to be drawn, whatever becomes of it. */
type Drawing = [style: RecapStyleId, input: RecapArtworkInput, formatId: ArtworkFormatId, assets: RecapAssets, colors?: RecapColors, brandName?: boolean]

const formatOf = (id: ArtworkFormatId) => ARTWORK_FORMATS.find((candidate) => candidate.id === id)!

/** The drawing of one style at full size, once the lettering is there. */
async function painter(...[style, input, formatId, assets, colors, brandName = true]: Drawing) {
  const family = await loadFontFamily()
  return (ctx: CanvasRenderingContext2D) => { renderRecap({ ctx, family, noBrandName: !brandName }, style, input, formatId, assets, colors) }
}

export async function createRecapImage(...drawing: Drawing): Promise<Blob> {
  return drawToFile(formatOf(drawing[2]), await painter(...drawing))
}

/** A small picture of a style for the chooser, drawn into `target` at its own width. */
export async function drawRecapThumbnail(target: HTMLCanvasElement, ...drawing: Drawing): Promise<void> {
  const paint = await painter(...drawing)
  await withCanvas(formatOf(drawing[2]), (ctx, canvas) => {
    paint(ctx)
    target.height = Math.round((target.width * canvas.height) / canvas.width)
    target.getContext('2d')?.drawImage(canvas, 0, 0, target.width, target.height)
  })
}
