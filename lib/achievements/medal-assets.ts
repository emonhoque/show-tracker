// ---------------------------------------------------------------------------
// Bundled medal images (MAINT-12 artwork, owner direction 2026-12-07): transparent, lossless WebP images rasterized
// at build time from lib/achievements/medal-svg.ts by scripts/generate-achievement-art.mjs. Nothing is generated or
// optimized at run time; the browser picks the resolution from srcset and sizes.
//
//   public/achievements/medals/<version>/<resolution>/<detail>/<asset>.webp
//     version     MEDAL_ART_VERSION; bump it when the drawing changes: browsers keep these files for a year (next.config.ts)
//     resolution  64, 128, 256 or 512 pixels square
//     detail      compact, standard or detailed (lib/achievements/medal-svg.ts detailFor)
//     asset       <key>-earned and <key>-locked for every active key, secret-locked and secret-earned
//
// Only files something can request are generated (medalFiles): the resolutions the shown sizes need, no standard copy of a
// medal that has no label (its detailed drawing is the same), and the 512 px detailed image of every asset for exports.
// ---------------------------------------------------------------------------

import { medalArtFor } from '@/lib/achievements/artwork'
import { ACTIVE_DEFINITIONS } from '@/lib/achievements/catalogue'
import { detailFor, type MedalDetail, type MedalState } from '@/lib/achievements/medal-svg'

export const MEDAL_ART_VERSION = 'v1'
export const MEDAL_RESOLUTIONS = [64, 128, 256, 512] as const
export type MedalResolution = (typeof MEDAL_RESOLUTIONS)[number]
export const MEDAL_DETAILS: readonly MedalDetail[] = ['compact', 'standard', 'detailed']

/** Every size, in CSS pixels, a medal is shown at. A new size is added here first: the generated files follow. */
export const MEDAL_SIZES = [40, 48, 56, 72, 96, 160] as const
export type MedalSize = (typeof MEDAL_SIZES)[number]

export const MEDAL_BASE = `/achievements/medals/${MEDAL_ART_VERSION}`

/** The asset name of a medal: `<key>-<state>` for a built-in achievement, `secret-<state>` for a secret frame. */
export function medalAssetName(spec: { artKey?: string; state?: MedalState; secret?: 'locked' | 'earned' }): string | null {
  if (spec.secret) return `secret-${spec.secret}`
  return spec.artKey ? `${spec.artKey}-${spec.state ?? 'earned'}` : null
}

/** Every asset the application can request, with the drawing that produces it. */
export const MEDAL_ASSETS: ReadonlyArray<{ name: string; artKey?: string; state?: MedalState; secret?: 'locked' | 'earned' }> = [
  ...ACTIVE_DEFINITIONS.flatMap((definition) => (['earned', 'locked'] as const).map((state) => ({ name: `${definition.key}-${state}`, artKey: definition.key, state }))),
  { name: 'secret-locked', secret: 'locked' },
  { name: 'secret-earned', secret: 'earned' },
]

export const medalAssetUrl = (name: string, detail: MedalDetail, resolution: MedalResolution) =>
  `${MEDAL_BASE}/${resolution}/${detail}/${name}.webp`

/** The assets whose drawing carries a label ("10 SHOWS"), the only thing standard and detailed draw differently. */
const LABELLED = new Set(MEDAL_ASSETS.filter((asset) => asset.artKey && medalArtFor(asset.artKey)?.sub).map((asset) => asset.name))

/** The detail folder that holds an asset's drawing: without a label, the standard size uses the detailed files. */
export const medalVariant = (name: string, detail: MedalDetail): MedalDetail =>
  detail === 'standard' && !LABELLED.has(name) ? 'detailed' : detail

/** The densest screen a medal is drawn sharp for. Beyond it the browser scales the largest listed image up a little. */
export const MAX_DENSITY = 3

/**
 * The resolutions offered for a medal shown at `size` CSS pixels: from the first that covers it at one device pixel to
 * the first that covers it at MAX_DENSITY, so a compact medal never lists a large image. With `sizes` the browser takes
 * the smallest that is sharp enough.
 */
export function medalResolutionsFor(size: MedalSize): MedalResolution[] {
  const first = MEDAL_RESOLUTIONS.findIndex((resolution) => resolution >= size)
  const last = MEDAL_RESOLUTIONS.findIndex((resolution) => resolution >= size * MAX_DENSITY)
  return MEDAL_RESOLUTIONS.slice(first, last === -1 ? MEDAL_RESOLUTIONS.length : last + 1)
}

/** The image of a medal shown at `size`, at `resolution` (by default the smallest offered, for `src`). */
export const medalImageUrl = (name: string, size: MedalSize, resolution: MedalResolution = medalResolutionsFor(size)[0]) =>
  medalAssetUrl(name, medalVariant(name, detailFor(size)), resolution)

export const medalSrcSet = (name: string, size: MedalSize) =>
  medalResolutionsFor(size).map((resolution) => `${medalImageUrl(name, size, resolution)} ${resolution}w`).join(', ')

/** The 512 px detailed image of a medal, for high-resolution exports. */
export const medalExportUrl = (name: string) => medalAssetUrl(name, 'detailed', 512)

/** Every file of one asset: what its shown sizes can request, and its export image. The generator writes exactly these. */
export function medalFiles(name: string): string[] {
  return [...new Set([
    ...MEDAL_SIZES.flatMap((size) => medalResolutionsFor(size).map((resolution) => medalImageUrl(name, size, resolution))),
    medalExportUrl(name),
  ])].sort()
}
