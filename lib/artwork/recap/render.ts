// Recap artwork (MAINT-08.4): one entry point for the three styles.
import { ARTWORK_FORMATS, type ArtworkFormatId } from '../formats'
import type { Palette } from '../palette'
import type { Pen } from '../text'
import { drawFestivalLineup } from './festival-lineup'
import { drawPosterWall, type WallFlyer } from './poster-wall'
import type { RecapArtworkInput } from './input'
import type { Report } from './kit'
import { drawYearNumbers } from './year-numbers'

export const RECAP_STYLES = [
  { id: 'wall', label: 'Poster Wall', line: 'Flyers from your shows' },
  { id: 'numbers', label: 'Year in Numbers', line: 'Totals, months and favorites' },
  { id: 'lineup', label: 'My Festival Lineup', line: 'Artists, billed by times seen' },
] as const
export type RecapStyleId = (typeof RECAP_STYLES)[number]['id']

export interface RecapAssets { flyers: readonly WallFlyer[]; palette: Palette }

/** Why a style cannot be made for this Recap, or '' when it can. */
export function unavailable(style: RecapStyleId, input: RecapArtworkInput, flyers: number): string {
  if (style === 'wall' && !input.flyers.length) return 'None of your shows this year has a flyer'
  if (style === 'wall' && !flyers) return 'Your flyers could not be loaded'
  if (style === 'lineup' && !input.lineup.length) return 'None of your shows this year lists an artist'
  return ''
}

export function renderRecap(pen: Pen, style: RecapStyleId, input: RecapArtworkInput, formatId: ArtworkFormatId,
  assets: RecapAssets): Report {
  const format = ARTWORK_FORMATS.find((candidate) => candidate.id === formatId)!
  pen.ctx.save()
  try {
    if (style === 'wall') return drawPosterWall(pen, input, format, assets.flyers, assets.palette)
    if (style === 'lineup') return drawFestivalLineup(pen, input, format)
    return drawYearNumbers(pen, input, format)
  } finally {
    pen.ctx.restore()
  }
}

export const recapFileName = (year: number, style: RecapStyleId, format: ArtworkFormatId) =>
  `recap-${year}-${{ wall: 'poster-wall', numbers: 'year-in-numbers', lineup: 'festival-lineup' }[style]}-${format}.png`
